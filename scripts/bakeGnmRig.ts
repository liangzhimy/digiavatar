import fs from 'node:fs';
import path from 'node:path';
import { GNM_LAB_DIR } from '../server/paths.js';
import {
  computeExpressionDelta,
  getOfflineRigDir,
  loadOfflineExpressionRig,
  parseObjText,
  saveOfflineExpressionRig,
} from '../server/gnmLab/gnmOfflineRenderer.js';
import {
  callGnmRenderPrior,
  probeGnmWorkerHealth,
  resolveGnmWorkerBaseUrl,
} from '../server/gnmLab/gnmWorkerClient.js';
import { GNM_ALLOWED_EXPRESSIONS } from '../server/gnmLab/stickerScriptPlanner.js';

const EXPECTED_GNM_VERTEX_COUNT = 17_821;

function parseArgs(argv: string[]): {
  url?: string;
  labDir: string;
  resume: boolean;
  force: boolean;
} {
  let url: string | undefined;
  let labDir = GNM_LAB_DIR;
  let resume = true;
  let force = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--url' && argv[i + 1]) {
      url = argv[++i]!;
    } else if (arg.startsWith('--url=')) {
      url = arg.slice('--url='.length);
    } else if (arg === '--out' && argv[i + 1]) {
      labDir = path.resolve(argv[++i]!);
    } else if (arg.startsWith('--out=')) {
      labDir = path.resolve(arg.slice('--out='.length));
    } else if (arg === '--resume') {
      resume = true;
    } else if (arg === '--force' || arg === '--no-resume') {
      force = true;
      resume = false;
    }
  }
  return { url, labDir, resume, force };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const baseUrl = resolveGnmWorkerBaseUrl(opts.url);
  const rigDir = getOfflineRigDir(opts.labDir);

  console.log(`[gnm:bake-rig] Target GNM Worker: ${baseUrl}`);
  console.log(`[gnm:bake-rig] Output directory:  ${rigDir}`);
  console.log(`[gnm:bake-rig] Resume mode:       ${opts.resume ? 'ON (skip existing)' : 'OFF (rebuild all)'}`);

  const health = await probeGnmWorkerHealth({ baseUrl });
  if (!health.reachable) {
    console.error(`[gnm:bake-rig] ERROR: GNM Worker unreachable at ${baseUrl}`);
    if (health.error) console.error(`  Detail: ${health.error}`);
    console.error('  Tip: Start Colab GNM worker or pass --url https://<tunnel>.trycloudflare.com');
    process.exit(1);
  }
  console.log(
    `[gnm:bake-rig] Connected to GNM Worker (GPU: ${health.gpu || 'unknown'}, Mitsuba: ${health.mitsubaVariant || 'unknown'})`
  );

  const existingRig = opts.resume ? loadOfflineExpressionRig(opts.labDir) : null;
  const deltas = new Map<string, Float32Array>();
  let neutralVertices: Float32Array;
  let faces: Uint32Array;

  if (existingRig && existingRig.manifest.vertexCount === EXPECTED_GNM_VERTEX_COUNT) {
    neutralVertices = existingRig.neutralVertices;
    faces = existingRig.faces;
    for (const [k, v] of existingRig.deltas.entries()) {
      deltas.set(k, v);
    }
    console.log(
      `[gnm:bake-rig] Loaded existing NEUTRAL base (${existingRig.manifest.vertexCount} verts) + ${deltas.size} cached deltas`
    );
  } else {
    console.log('[gnm:bake-rig] [0/20] Rendering NEUTRAL canonical head mesh (includeObj=true)...');
    const neutralResp = await callGnmRenderPrior(
      {
        yawDeg: 0,
        pitchDeg: 0,
        rollDeg: 0,
        expressionPreset: 'NEUTRAL',
        expressionIntensity: 1.0,
        width: 512,
        height: 640,
        includeObj: true,
      },
      { baseUrl }
    );
    if (!neutralResp.objText) {
      throw new Error('GNM Worker /gnm/render-prior 未返回 objText');
    }
    const neutralMesh = parseObjText(neutralResp.objText);
    if (neutralMesh.vertexCount !== EXPECTED_GNM_VERTEX_COUNT) {
      throw new Error(
        `NEUTRAL 顶点数校验失败：期望 ${EXPECTED_GNM_VERTEX_COUNT}，实际 ${neutralMesh.vertexCount}`
      );
    }
    neutralVertices = neutralMesh.vertices;
    faces = neutralMesh.faces;
    console.log(
      `[gnm:bake-rig] Verified NEUTRAL topology: ${neutralMesh.vertexCount} vertices, ${neutralMesh.faceCount} faces (${neutralResp.timingSec}s)`
    );
    saveOfflineExpressionRig({
      labDir: opts.labDir,
      neutralVertices,
      faces,
      deltas,
      sourceUrl: baseUrl,
    });
  }

  const exprPresets = GNM_ALLOWED_EXPRESSIONS.filter((e) => e !== 'NEUTRAL');
  let bakedNow = 0;
  let skipped = 0;

  for (let i = 0; i < exprPresets.length; i += 1) {
    const preset = exprPresets[i]!;
    const deltaPath = path.join(rigDir, 'deltas', `${preset}.f32`);
    if (opts.resume && !opts.force && deltas.has(preset) && fs.existsSync(deltaPath)) {
      skipped += 1;
      console.log(`[gnm:bake-rig] [${i + 1}/${exprPresets.length}] SKIP ${preset} (already baked)`);
      continue;
    }

    const t0 = Date.now();
    const resp = await callGnmRenderPrior(
      {
        yawDeg: 0,
        pitchDeg: 0,
        rollDeg: 0,
        expressionPreset: preset,
        expressionIntensity: 1.0,
        width: 512,
        height: 640,
        includeObj: true,
      },
      { baseUrl }
    );
    if (!resp.objText) {
      throw new Error(`表情 ${preset} 未返回 objText`);
    }
    const exprMesh = parseObjText(resp.objText);
    if (exprMesh.vertexCount !== EXPECTED_GNM_VERTEX_COUNT) {
      throw new Error(
        `表情 ${preset} 顶点数不一致：期望 ${EXPECTED_GNM_VERTEX_COUNT}，实际 ${exprMesh.vertexCount}`
      );
    }

    const delta = computeExpressionDelta(neutralVertices, exprMesh.vertices);
    deltas.set(preset, delta);
    bakedNow += 1;

    // Persist incrementally so Ctrl+C / network drops never lose progress
    saveOfflineExpressionRig({
      labDir: opts.labDir,
      neutralVertices,
      faces,
      deltas,
      sourceUrl: baseUrl,
    });

    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
    console.log(
      `[gnm:bake-rig] [${i + 1}/${exprPresets.length}] BAKED ${preset} (${elapsedSec}s, total=${deltas.size})`
    );
  }

  const finalManifest = saveOfflineExpressionRig({
    labDir: opts.labDir,
    neutralVertices,
    faces,
    deltas,
    sourceUrl: baseUrl,
  });

  console.log(
    `\n[gnm:bake-rig] DONE! Baked=${bakedNow}, Skipped=${skipped}, Total expressions=${finalManifest.expressions.length}`
  );
  console.log(`[gnm:bake-rig] Manifest saved to ${path.join(rigDir, 'manifest.json')}`);
}

main().catch((err) => {
  console.error('[gnm:bake-rig] FATAL:', err instanceof Error ? err.message : err);
  process.exit(1);
});
