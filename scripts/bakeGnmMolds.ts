import fs from 'node:fs';
import path from 'node:path';
import { GNM_LAB_DIR } from '../server/paths.js';
import {
  getStaticMoldLibraryDir,
  type StaticMoldEntry,
  type StaticMoldManifest,
} from '../server/gnmLab/gnmOfflineMoldHub.js';
import {
  callGnmRenderPrior,
  probeGnmWorkerHealth,
  resolveGnmWorkerBaseUrl,
} from '../server/gnmLab/gnmWorkerClient.js';
import { GNM_ALLOWED_EXPRESSIONS } from '../server/gnmLab/stickerScriptPlanner.js';

const GOLDEN_ANGLES: ReadonlyArray<{
  key: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
}> = [
  { key: 'front', yawDeg: 0, pitchDeg: 0, rollDeg: 0 },
  { key: 'left30', yawDeg: -30, pitchDeg: 0, rollDeg: 0 },
  { key: 'right30', yawDeg: 30, pitchDeg: 0, rollDeg: 0 },
  { key: 'high18', yawDeg: -12, pitchDeg: 18, rollDeg: -6 },
  { key: 'low15', yawDeg: 14, pitchDeg: -15, rollDeg: 4 },
];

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

function saveManifest(outDir: string, entriesMap: Map<string, StaticMoldEntry>): void {
  const entries = Array.from(entriesMap.values()).sort((a, b) => a.id.localeCompare(b.id));
  const manifest: StaticMoldManifest = {
    version: 1,
    builtAt: new Date().toISOString(),
    count: entries.length,
    entries,
  };
  const manifestPath = path.join(outDir, 'manifest.json');
  const tmp = `${manifestPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmp, manifestPath);
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const baseUrl = resolveGnmWorkerBaseUrl(opts.url);
  const outDir = getStaticMoldLibraryDir(opts.labDir);
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`[gnm:bake-molds] Target GNM Worker: ${baseUrl}`);
  console.log(`[gnm:bake-molds] Output directory:  ${outDir}`);
  console.log(`[gnm:bake-molds] Resume mode:       ${opts.resume ? 'ON (skip existing)' : 'OFF (rebuild all)'}`);

  const health = await probeGnmWorkerHealth({ baseUrl });
  if (!health.reachable) {
    console.error(`[gnm:bake-molds] ERROR: GNM Worker unreachable at ${baseUrl}`);
    if (health.error) console.error(`  Detail: ${health.error}`);
    console.error('  Tip: Start Colab GNM worker or pass --url https://<tunnel>.trycloudflare.com');
    process.exit(1);
  }
  console.log(
    `[gnm:bake-molds] Connected to GNM Worker (GPU: ${health.gpu || 'unknown'})`
  );

  const entriesMap = new Map<string, StaticMoldEntry>();
  const manifestPath = path.join(outDir, 'manifest.json');
  if (opts.resume && fs.existsSync(manifestPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<StaticMoldManifest>;
      if (Array.isArray(existing.entries)) {
        for (const e of existing.entries) {
          if (
            e &&
            e.id &&
            fs.existsSync(path.join(outDir, e.clayFile)) &&
            fs.existsSync(path.join(outDir, e.depthFile))
          ) {
            entriesMap.set(e.id, e);
          }
        }
      }
      console.log(`[gnm:bake-molds] Resuming with ${entriesMap.size} already-baked mold pairs`);
    } catch {
      // ignore corrupted manifest
    }
  }

  // 20 non-neutral expressions × 5 golden angles = 100 static pairs
  const expressions = GNM_ALLOWED_EXPRESSIONS.filter((e) => e !== 'NEUTRAL');
  const total = expressions.length * GOLDEN_ANGLES.length;
  let seq = 0;
  let bakedNow = 0;
  let skipped = 0;

  for (const expressionPreset of expressions) {
    for (const angle of GOLDEN_ANGLES) {
      seq += 1;
      const id = `${expressionPreset.toLowerCase()}_${angle.key}`;
      const clayFile = `${id}-clay.jpg`;
      const depthFile = `${id}-depth.png`;
      const clayPath = path.join(outDir, clayFile);
      const depthPath = path.join(outDir, depthFile);

      if (
        opts.resume &&
        !opts.force &&
        entriesMap.has(id) &&
        fs.existsSync(clayPath) &&
        fs.existsSync(depthPath)
      ) {
        skipped += 1;
        console.log(`[gnm:bake-molds] [${seq}/${total}] SKIP ${id}`);
        continue;
      }

      const t0 = Date.now();
      const resp = await callGnmRenderPrior(
        {
          yawDeg: angle.yawDeg,
          pitchDeg: angle.pitchDeg,
          rollDeg: angle.rollDeg,
          expressionPreset,
          expressionIntensity: 1.0,
          width: 512,
          height: 640,
          includeObj: false,
        },
        { baseUrl }
      );

      fs.writeFileSync(clayPath, Buffer.from(resp.clayPngBase64, 'base64'));
      fs.writeFileSync(depthPath, Buffer.from(resp.depthPngBase64, 'base64'));

      entriesMap.set(id, {
        id,
        expressionPreset,
        yawDeg: angle.yawDeg,
        pitchDeg: angle.pitchDeg,
        rollDeg: angle.rollDeg,
        clayFile,
        depthFile,
      });
      saveManifest(outDir, entriesMap);
      bakedNow += 1;

      const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
      console.log(
        `[gnm:bake-molds] [${seq}/${total}] BAKED ${id} (${elapsedSec}s, total=${entriesMap.size}/${total})`
      );
    }
  }

  saveManifest(outDir, entriesMap);
  console.log(
    `\n[gnm:bake-molds] DONE! Baked=${bakedNow}, Skipped=${skipped}, Total pairs=${entriesMap.size}`
  );
  console.log(`[gnm:bake-molds] Manifest saved to ${manifestPath}`);
}

main().catch((err) => {
  console.error('[gnm:bake-molds] FATAL:', err instanceof Error ? err.message : err);
  process.exit(1);
});
