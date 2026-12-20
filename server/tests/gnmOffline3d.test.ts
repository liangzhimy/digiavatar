import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import sharp from 'sharp';
import {
  computeExpressionDelta,
  loadOfflineExpressionRig,
  parseObjFile,
  parseObjText,
  renderOfflineGnmPrior,
  saveOfflineExpressionRig,
  type ParsedObjMesh,
} from '../gnmLab/gnmOfflineRenderer.js';
import {
  findPersonaLocalObjPath,
  inspectOfflineEngineStatus,
  normalizeGnmMoldMode,
  resolveOfflineFirstMoldPrior,
} from '../gnmLab/gnmOfflineMoldHub.js';
import {
  cancelOfflineBakeJob,
  EXPECTED_GNM_VERTEX_COUNT,
  getOfflineBakeStatus,
  GNM_REMOTE_UNREACHABLE_ERROR,
  startOfflineMoldsBakeJob,
  startOfflineRigBakeJob,
} from '../gnmLab/gnmOfflineBakeService.js';
import { registerGnmLabRoutes } from '../gnmLab/gnmLabRoutes.js';
import { renderGnmLabPromptFromDisk } from '../gnmLab/gnmPromptOverlay.js';
import {
  appendGnmStickerItems,
  getGnmProductsOverview,
  regenerateGnmStickerItem,
  runGnmMirrorSession,
  runGnmStickerPack,
  stealMemeToSticker,
} from '../gnmLab/gnmProductsService.js';
import { GNM_ALLOWED_EXPRESSIONS } from '../gnmLab/stickerScriptPlanner.js';
import {
  generateRealisticFromGnmPrior,
  getGnmLabOverview,
  renderGnmPriorView,
  runGnmStudioPack,
  type GnmLabDeps,
} from '../gnmLab/gnmLabService.js';
import { adjustPhotoShootCandidateExpression } from '../ip/photoShootService.js';
import { mutateStore } from '../store.js';
import type { callGnmRenderPrior, GnmRenderPriorRequest } from '../gnmLab/gnmWorkerClient.js';
import type { AppStoreData, PersonaEntity, ProviderSettings } from '../types.js';

const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2f8AAAAASUVORK5CYII=';

/**
 * Generates a valid synthetic 3D bust-like ellipsoid mesh in canonical GNM meter coordinates
 * (x in [-0.11, 0.11], y in [0.06, 0.40], z in [-0.07, 0.13]) for CI environments where
 * local real `.obj` files are absent.
 */
function buildSyntheticGnmHeadObj(rings = 16, segs = 24): { objText: string; mesh: ParsedObjMesh } {
  const lines: string[] = ['# synthetic gnm head bust'];
  const verts: Array<[number, number, number]> = [];

  for (let r = 0; r <= rings; r += 1) {
    const phi = (r / rings) * Math.PI; // 0 (top) -> PI (bottom)
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    for (let s = 0; s < segs; s += 1) {
      const theta = (s / segs) * Math.PI * 2;
      const sinT = Math.sin(theta);
      const cosT = Math.cos(theta);
      // Slight nose protrusion at front (+Z, near equator) so yaw/pitch produce strong asymmetry
      const frontBump =
        cosT > 0.6 && Math.abs(cosP) < 0.35 ? 0.035 * Math.pow(cosT - 0.6, 1.2) : 0;
      const x = 0.105 * sinP * sinT;
      const y = 0.23 + 0.17 * cosP;
      const z = 0.02 + (0.095 + frontBump) * sinP * cosT;
      verts.push([x, y, z]);
      lines.push(`v ${x.toFixed(6)} ${y.toFixed(6)} ${z.toFixed(6)}`);
    }
  }

  for (let r = 0; r < rings; r += 1) {
    for (let s = 0; s < segs; s += 1) {
      const sNext = (s + 1) % segs;
      const a = r * segs + s + 1;
      const b = r * segs + sNext + 1;
      const c = (r + 1) * segs + s + 1;
      const d = (r + 1) * segs + sNext + 1;
      // CCW outward winding
      lines.push(`f ${a} ${c} ${b}`);
      lines.push(`f ${b} ${c} ${d}`);
    }
  }

  const objText = lines.join('\n') + '\n';
  return { objText, mesh: parseObjText(objText) };
}

function loadRealOrSyntheticGnmMesh(): { mesh: ParsedObjMesh; objText: string; isReal: boolean } {
  const candidates = [
    path.resolve(process.cwd(), 'data/gnm-lab/identities/persona-111ab8b8-mxv690pa.obj'),
    path.resolve(process.cwd(), '../../data/gnm-lab/identities/persona-111ab8b8-mxv690pa.obj'),
  ];
  for (const fp of candidates) {
    if (fs.existsSync(fp)) {
      return {
        mesh: parseObjFile(fp),
        objText: fs.readFileSync(fp, 'utf8'),
        isReal: true,
      };
    }
  }
  const synth = buildSyntheticGnmHeadObj();
  return { mesh: synth.mesh, objText: synth.objText, isReal: false };
}

function makePersona(id: string, name: string): PersonaEntity {
  const now = new Date().toISOString();
  return {
    id,
    name,
    tagline: `${name} tagline`,
    roleBadge: '测试角色',
    faceLockVariantId: `${id}-face`,
    profile: {
      archetype: '时尚博主',
      gender: 'female',
      ageAndIdentity: '23岁',
      countryAndEthnicity: '中国',
      backgroundAndOrigin: '上海',
      personalityAndTension: '自然松弛',
      temperamentAndAppeal: '真实',
      facialAndBodyAnchor: '鹅蛋脸',
      hairstyleSummary: ['自然长发'],
      outfitSummary: ['简约针织'],
      tags: ['测试'],
    },
    variants: [
      {
        id: `${id}-face`,
        personaId: id,
        name: `${name} · 锁脸母版`,
        variantLabel: '锁脸母版',
        isFaceLockMaster: true,
        characterStandard: 'tt-face-master',
        preferredSkillId: 'custom_character_face_lock_skill',
        aspectRatio: '3:4',
        viewSpec: 'front',
        contextNote: '',
        prompt: '',
        committedImageUrl: `/media/${id}-master.png`,
        candidates: [],
        generationStatus: 'ready',
        createdAt: now,
        updatedAt: now,
      },
    ],
    chatMessages: [],
    createdAt: now,
    updatedAt: now,
  };
}

function makeMockStore(): AppStoreData {
  const now = new Date().toISOString();
  return {
    version: 1,
    settings: {} as ProviderSettings,
    favoriteYoliokuIds: [],
    personas: [makePersona('p-offline-a', '林小满'), makePersona('p-offline-b', '周子期')],
    photoShoots: [],
    photoCampaigns: [],
    ipPosts: [],
    videoClips: [],
    avatarStages: [],
    updatedAt: now,
  };
}

async function computeMeanAbsDiff(pngA: Buffer, pngB: Buffer): Promise<number> {
  const [a, b] = await Promise.all([
    sharp(pngA).raw().toBuffer({ resolveWithObject: true }),
    sharp(pngB).raw().toBuffer({ resolveWithObject: true }),
  ]);
  assert.equal(a.data.length, b.data.length);
  let sum = 0;
  for (let i = 0; i < a.data.length; i += 1) {
    sum += Math.abs(a.data[i]! - b.data[i]!);
  }
  return sum / a.data.length;
}

test('Offline 3D 门禁 1：纯 CPU 软件光栅化器 6 视角渲染（512×640、轮廓区分度、深度映射与性能）', async () => {
  const { mesh, isReal } = loadRealOrSyntheticGnmMesh();
  assert.ok(mesh.vertexCount >= 300, `顶点数应 >=300，实际=${mesh.vertexCount}`);
  assert.ok(mesh.faceCount >= 500, `三角面数应 >=500，实际=${mesh.faceCount}`);
  if (isReal) {
    assert.equal(mesh.vertexCount, 17_821, '真实 GNM 网格顶点数应为 17,821');
    assert.equal(mesh.faceCount, 35_324, '真实 GNM 网格三角面数应为 35,324');
  }

  const angles = [
    { label: 'yaw-45', yawDeg: -45, pitchDeg: 0, rollDeg: 0 },
    { label: 'front', yawDeg: 0, pitchDeg: 0, rollDeg: 0 },
    { label: 'yaw+45', yawDeg: 45, pitchDeg: 0, rollDeg: 0 },
    { label: 'pitch-18', yawDeg: 0, pitchDeg: -18, rollDeg: 0 },
    { label: 'pitch+20', yawDeg: 0, pitchDeg: 20, rollDeg: 0 },
    { label: 'roll+16', yawDeg: 0, pitchDeg: 0, rollDeg: 16 },
  ];

  const renders: Array<{ label: string; clayPng: Buffer; depthPng: Buffer; timingMs: number }> = [];

  for (const ang of angles) {
    const res = await renderOfflineGnmPrior({
      baseVertices: mesh.vertices,
      faces: mesh.faces,
      yawDeg: ang.yawDeg,
      pitchDeg: ang.pitchDeg,
      rollDeg: ang.rollDeg,
      width: 512,
      height: 640,
    });
    assert.ok(res.timingMs < 3000, `${ang.label} CPU 渲染过慢：${res.timingMs}ms`);

    const clayMeta = await sharp(res.clayPng).metadata();
    const depthMeta = await sharp(res.depthPng).metadata();
    assert.equal(clayMeta.width, 512);
    assert.equal(clayMeta.height, 640);
    assert.equal(depthMeta.width, 512);
    assert.equal(depthMeta.height, 640);

    // Check background & depth range [36..225]
    const rawClay = await sharp(res.clayPng).raw().toBuffer();
    assert.equal(rawClay[0], 0x7e, 'Clay 背景 R 应为 #7E8085');
    assert.equal(rawClay[1], 0x80, 'Clay 背景 G 应为 #7E8085');
    assert.equal(rawClay[2], 0x85, 'Clay 背景 B 应为 #7E8085');

    const rawDepth = await sharp(res.depthPng).raw().toBuffer();
    assert.equal(rawDepth[0], 0, 'Depth 背景应为 #000000');
    let fgPixels = 0;
    let minFg = 255;
    let maxFg = 0;
    for (let i = 0; i < rawDepth.length; i += 3) {
      const v = rawDepth[i]!;
      if (v > 0) {
        fgPixels += 1;
        if (v < minFg) minFg = v;
        if (v > maxFg) maxFg = v;
      }
    }
    assert.ok(fgPixels > 20_000, `${ang.label} 应包含足够前景像素，实际=${fgPixels}`);
    assert.ok(minFg >= 35 && minFg <= 40, `${ang.label} 深度最远前景应接近 36，实际=${minFg}`);
    assert.ok(maxFg >= 220 && maxFg <= 225, `${ang.label} 深度最近前景应接近 225，实际=${maxFg}`);

    renders.push({ label: ang.label, clayPng: res.clayPng, depthPng: res.depthPng, timingMs: res.timingMs });
  }

  // Every pair of distinct angles must produce clearly distinct depth silhouettes
  for (let i = 0; i < renders.length; i += 1) {
    for (let j = i + 1; j < renders.length; j += 1) {
      const diff = await computeMeanAbsDiff(renders[i]!.depthPng, renders[j]!.depthPng);
      assert.ok(
        diff > 0.8,
        `${renders[i]!.label} 与 ${renders[j]!.label} 深度轮廓应明显不同，实际 MAD=${diff.toFixed(3)}`
      );
    }
  }
});

test('Offline 3D 门禁 2：Binary 表情骨架（.f32/.u32）读写回环与 Blendshape 表情形变渲染', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-rig-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  try {
    const { mesh } = buildSyntheticGnmHeadObj(14, 20);
    // Construct a pronounced SMILE_WIDE deformed mesh (lower jaw drops, cheeks widen)
    const smileVerts = new Float32Array(mesh.vertices);
    for (let i = 0; i < mesh.vertexCount; i += 1) {
      const i3 = i * 3;
      const x = smileVerts[i3]!;
      const y = smileVerts[i3 + 1]!;
      const z = smileVerts[i3 + 2]!;
      if (z > 0.04 && y < 0.22) {
        smileVerts[i3] = x * 1.18;
        smileVerts[i3 + 1] = y - 0.025;
        smileVerts[i3 + 2] = z + 0.012;
      }
    }

    const delta = computeExpressionDelta(mesh.vertices, smileVerts);
    assert.equal(delta.length, mesh.vertices.length);

    const saved = saveOfflineExpressionRig({
      labDir,
      neutralVertices: mesh.vertices,
      faces: mesh.faces,
      deltas: { SMILE_WIDE: delta },
      sourceUrl: 'http://mock-bake.local',
    });
    assert.equal(saved.version, 1);
    assert.equal(saved.vertexCount, mesh.vertexCount);
    assert.equal(saved.faceCount, mesh.faceCount);
    assert.deepEqual(saved.expressions, ['SMILE_WIDE']);

    const loaded = loadOfflineExpressionRig(labDir);
    assert.ok(loaded, '应能成功从磁盘加载二进制离线表情骨架');
    assert.equal(loaded.manifest.vertexCount, mesh.vertexCount);
    assert.ok(loaded.deltas.has('SMILE_WIDE'));
    const loadedDelta = loaded.deltas.get('SMILE_WIDE')!;
    assert.equal(loadedDelta.length, delta.length);

    const neutralRender = await renderOfflineGnmPrior({
      baseVertices: loaded.neutralVertices,
      faces: loaded.faces,
      expressionDelta: null,
      yawDeg: -15,
      pitchDeg: 4,
      rollDeg: 0,
      width: 256,
      height: 320,
    });
    const smileRender = await renderOfflineGnmPrior({
      baseVertices: loaded.neutralVertices,
      faces: loaded.faces,
      expressionDelta: loadedDelta,
      expressionIntensity: 1.0,
      yawDeg: -15,
      pitchDeg: 4,
      rollDeg: 0,
      width: 256,
      height: 320,
    });

    const clayDiff = await computeMeanAbsDiff(neutralRender.clayPng, smileRender.clayPng);
    const depthDiff = await computeMeanAbsDiff(neutralRender.depthPng, smileRender.depthPng);
    assert.ok(clayDiff > 0.5, `形变后 Clay 像素应与 Neutral 明显不同，实际 MAD=${clayDiff.toFixed(3)}`);
    assert.ok(depthDiff > 0.5, `形变后 Depth 像素应与 Neutral 明显不同，实际 MAD=${depthDiff.toFixed(3)}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Offline 3D 门禁 3：4 级 Offline-First 模具路由（Plan 2 Rig → Plan 1 Static → Pose-Only → Direct，0 远端调用）', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-hub-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  fs.mkdirSync(labDir, { recursive: true });

  let remoteCallCount = 0;
  const neverCalledRemote = (async () => {
    remoteCallCount += 1;
    throw new Error('Remote L4 MUST NOT be called when remoteOnline=false');
  }) as unknown as typeof import('../gnmLab/gnmWorkerClient.js').callGnmRenderPrior;

  try {
    assert.equal(normalizeGnmMoldMode('invalid'), 'auto-offline');
    assert.equal(normalizeGnmMoldMode('offline-3d-rig'), 'offline-3d-rig');

    // Stage 0: Empty labDir -> Tier 4B direct-no-mold
    const st0 = inspectOfflineEngineStatus(labDir, false);
    assert.equal(st0.ready, true);
    assert.equal(st0.rigReady, false);
    assert.equal(st0.staticMoldCount, 0);

    const res4b = await resolveOfflineFirstMoldPrior({
      labDir,
      personaId: 'p-offline-a',
      expressionPreset: 'SMILE_WIDE',
      yawDeg: -20,
      pitchDeg: 5,
      rollDeg: 0,
      remoteOnline: false,
      renderPriorFn: neverCalledRemote,
    });
    assert.equal(res4b.source, 'direct-no-mold');
    assert.equal(res4b.hasExpressionLock, false);
    assert.equal(remoteCallCount, 0);

    // Stage 1: Add persona local .obj -> Tier 4A offline-3d-pose-only
    const { objText, mesh } = buildSyntheticGnmHeadObj(12, 16);
    const idDir = path.join(labDir, 'identities');
    fs.mkdirSync(idDir, { recursive: true });
    fs.writeFileSync(path.join(idDir, 'p-offline-a-abc.obj'), objText, 'utf8');
    assert.ok(findPersonaLocalObjPath(labDir, 'p-offline-a'), '应自动发现本地 persona .obj');

    const res4a = await resolveOfflineFirstMoldPrior({
      labDir,
      personaId: 'p-offline-a',
      expressionPreset: 'SURPRISE',
      yawDeg: 32,
      pitchDeg: -10,
      rollDeg: 6,
      remoteOnline: false,
      width: 256,
      height: 320,
      renderPriorFn: neverCalledRemote,
    });
    assert.equal(res4a.source, 'offline-3d-pose-only');
    assert.equal(res4a.hasExpressionLock, false);
    assert.ok(res4a.clayPng && res4a.clayPng.length > 200);
    assert.ok(res4a.depthPng && res4a.depthPng.length > 200);
    assert.equal(remoteCallCount, 0);

    // Stage 2: Add Plan 1 static library -> Tier 2 static-library (matched within <= 28°)
    const presetDir = path.join(labDir, 'preset-molds');
    fs.mkdirSync(presetDir, { recursive: true });
    const dummyPng = Buffer.from(TINY_PNG_B64, 'base64');
    fs.writeFileSync(path.join(presetDir, 'wink_left30-clay.jpg'), dummyPng);
    fs.writeFileSync(path.join(presetDir, 'wink_left30-depth.png'), dummyPng);
    fs.writeFileSync(
      path.join(presetDir, 'manifest.json'),
      JSON.stringify({
        version: 1,
        builtAt: new Date().toISOString(),
        entries: [
          {
            id: 'wink_left30',
            expressionPreset: 'WINK_LEFT',
            yawDeg: -30,
            pitchDeg: 0,
            rollDeg: 0,
            clayFile: 'wink_left30-clay.jpg',
            depthFile: 'wink_left30-depth.png',
          },
        ],
      }),
      'utf8'
    );

    const resTier2 = await resolveOfflineFirstMoldPrior({
      labDir,
      personaId: 'p-offline-a',
      expressionPreset: 'WINK_LEFT',
      yawDeg: -22,
      pitchDeg: 4,
      rollDeg: -4,
      remoteOnline: false,
      renderPriorFn: neverCalledRemote,
    });
    assert.equal(resTier2.source, 'static-library');
    assert.equal(resTier2.hasExpressionLock, true);
    assert.equal(remoteCallCount, 0);

    // Out-of-range angle (> 28° away) falls through static-library to Tier 4A pose-only
    const resTier2Miss = await resolveOfflineFirstMoldPrior({
      labDir,
      personaId: 'p-offline-a',
      expressionPreset: 'WINK_LEFT',
      yawDeg: 35,
      pitchDeg: 0,
      rollDeg: 0,
      remoteOnline: false,
      width: 256,
      height: 320,
      renderPriorFn: neverCalledRemote,
    });
    assert.equal(resTier2Miss.source, 'offline-3d-pose-only');
    assert.equal(remoteCallCount, 0);

    // Stage 3: Add Plan 2 Offline Expression Rig -> Tier 1 offline-3d-rig wins first!
    const delta = new Float32Array(mesh.vertices.length);
    for (let i = 0; i < delta.length; i += 3) delta[i + 1] = 0.005;
    saveOfflineExpressionRig({
      labDir,
      neutralVertices: mesh.vertices,
      faces: mesh.faces,
      deltas: { WINK_LEFT: delta, SMILE_WIDE: delta },
    });

    const stRig = inspectOfflineEngineStatus(labDir, false);
    assert.equal(stRig.rigReady, true);
    assert.equal(stRig.rigExpressionCount, 2);
    assert.equal(stRig.recommendedMode, 'offline-3d-rig');

    const resTier1 = await resolveOfflineFirstMoldPrior({
      labDir,
      personaId: 'p-offline-a',
      expressionPreset: 'WINK_LEFT',
      yawDeg: 42,
      pitchDeg: -14,
      rollDeg: 10,
      remoteOnline: false,
      width: 256,
      height: 320,
      renderPriorFn: neverCalledRemote,
    });
    assert.equal(resTier1.source, 'offline-3d-rig');
    assert.equal(resTier1.hasExpressionLock, true);
    assert.equal(remoteCallCount, 0);

    // Explicit direct-no-mold bypasses all local 3D assets
    const resExplicitDirect = await resolveOfflineFirstMoldPrior({
      labDir,
      personaId: 'p-offline-a',
      expressionPreset: 'WINK_LEFT',
      yawDeg: 0,
      pitchDeg: 0,
      rollDeg: 0,
      moldMode: 'direct-no-mold',
      remoteOnline: false,
      renderPriorFn: neverCalledRemote,
    });
    assert.equal(resExplicitDirect.source, 'direct-no-mold');
    assert.equal(remoteCallCount, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Offline 3D 门禁 4：全离线端到端表情包工厂（Solo / Duo / 单枚重拍 / 追加 / 爆款偷表情 / 预览路由，云端全断零崩溃）', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-e2e-offline-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  fs.mkdirSync(labDir, { recursive: true });

  // Verify Skill-First overlay templates load cleanly from disk
  for (const style of [
    'realistic',
    'film-anime',
    'chibi-3d',
    'crayon-doodle',
    'retro-pixel',
    'plush-felt',
    'ink-meme',
  ] as const) {
    const spec = renderGnmLabPromptFromDisk({
      templateName: `gnm-sticker-style-spec-${style}`,
      slots: {},
    });
    assert.ok(spec.length > 30, `style-spec-${style} 应从磁盘正常读取`);
  }
  const visionTpl = renderGnmLabPromptFromDisk({
    templateName: 'gnm-sticker-meme-steal-vision',
    slots: {
      ALLOWED_EXPRESSIONS: GNM_ALLOWED_EXPRESSIONS.join(', '),
      ALLOWED_CAMERA_ANGLES: 'classic-bust, peek-corner',
    },
  });
  assert.match(visionTpl, /0 串脸/);

  // Place persona local OBJ on disk (NO remote Colab needed!)
  const { objText, mesh } = buildSyntheticGnmHeadObj(12, 16);
  const idDir = path.join(labDir, 'identities');
  fs.mkdirSync(idDir, { recursive: true });
  fs.writeFileSync(path.join(idDir, 'p-offline-a-local.obj'), objText, 'utf8');

  const portraitBuf = await sharp(
    Buffer.from(
      `<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg">
        <rect width="256" height="256" fill="#FFFFFF"/>
        <circle cx="128" cy="116" r="56" fill="#F2C6A0"/>
        <rect x="64" y="176" width="128" height="64" rx="24" fill="#3B6EA5"/>
      </svg>`
    )
  )
    .png()
    .toBuffer();

  const mockStore = makeMockStore();
  const capturedGenCalls: Array<{ prompt: string; referenceUrls: string[] }> = [];
  let genSeq = 0;

  // Remote L4 is COMPLETELY UNREACHABLE (throws immediately if called!)
  const deadRemoteFetch = (async () => {
    throw new Error('ECONNREFUSED: Remote Colab L4 is turned OFF');
  }) as unknown as typeof fetch;

  const deps: GnmLabDeps = {
    labDir,
    fetchFn: deadRemoteFetch,
    loadStoreFn: () => mockStore,
    mutateStoreFn: (mutator) => mutator(mockStore),
    getSettingsFn: () => ({} as ProviderSettings),
    loadImageBufferFn: async () => portraitBuf,
    generateImageFn: async (params) => {
      genSeq += 1;
      capturedGenCalls.push({
        prompt: params.prompt,
        referenceUrls: params.referenceUrls || [],
      });
      return {
        imageUrl: `/media/offline-stk-${genSeq}.png`,
        modelLabel: 'mock-offline-gen',
        aspectRatio: params.aspectRatio,
      };
    },
    visionLlmCallFn: async ({ prompt, imageDataUrl }) => {
      assert.match(prompt, /SMILE_WIDE/);
      assert.match(imageDataUrl, /^data:image\/jpeg;base64,/);
      return JSON.stringify({
        yawDeg: -26,
        pitchDeg: 10,
        rollDeg: -8,
        expressionPreset: 'SQUINT',
        exprDesc: 'mischievous narrowed squinting eyes with playful sly grin',
        moodLabel: '暗中观察',
        cameraAngle: 'peek-corner',
        gestureProp: 'one hand raised slyly near chin',
        suggestedCaption: '让我看看',
        stolenTags: ['左侧脸 26°', '斜眼暗中观察'],
      });
    },
  };

  try {
    // 1. Solo offline sticker pack with local persona .obj -> Tier 4A offline-3d-pose-only
    const soloPack = await runGnmStickerPack(
      {
        personaId: 'p-offline-a',
        scriptId: 'office',
        styleId: 'film-anime',
        count: 4,
      },
      deps
    );
    assert.equal(soloPack.items.length, 4);
    assert.equal(soloPack.moldMode, 'auto-offline');
    for (const it of soloPack.items) {
      assert.ok(
        it.moldSource === 'offline-3d-pose-only' || it.moldSource === 'offline-3d-rig',
        `应走本地 3D 离线引擎，实际=${it.moldSource}`
      );
      assert.ok(it.clayUrl.startsWith('/gnm-lab-media/stickers/'));
    }
    // Pose-only prompt must explicitly instruct fresh vivid expression override
    const firstNonNeutralIdx = soloPack.items.findIndex((it) => it.moldSource === 'offline-3d-pose-only');
    if (firstNonNeutralIdx >= 0) {
      assert.match(capturedGenCalls[firstNonNeutralIdx]!.prompt, /do NOT copy a neutral closed mouth/i);
      assert.equal(capturedGenCalls[firstNonNeutralIdx]!.referenceUrls.length, 3);
    }

    // 2. Offline regenerate & append on existing pack
    const regened = await regenerateGnmStickerItem(
      { packId: soloPack.id, itemId: soloPack.items[0]!.id, caption: '离线重拍成功' },
      deps
    );
    assert.equal(regened.item.caption, '离线重拍成功');
    assert.ok(regened.item.moldSource);

    const appended = await appendGnmStickerItems(
      { packId: soloPack.id, slots: [{ presetId: 'happy-finger-heart', caption: '离线追加' }] },
      deps
    );
    assert.equal(appended.pack.items.length, 5);

    // 3. Duo offline sticker pack in direct-no-mold mode (0 clay, 2 person refs)
    const beforeDuoCalls = capturedGenCalls.length;
    const duoPack = await runGnmStickerPack(
      {
        personaId: 'p-offline-a',
        partnerPersonaId: 'p-offline-b',
        scriptId: 'duo-couple',
        styleId: 'chibi-3d',
        moldMode: 'direct-no-mold',
        count: 4,
      },
      deps
    );
    assert.equal(duoPack.isDuo, true);
    assert.equal(duoPack.items.length, 4);
    assert.equal(duoPack.moldMode, 'direct-no-mold');
    for (const it of duoPack.items) {
      assert.equal(it.moldSource, 'direct-no-mold');
      assert.equal(it.clayUrl, '');
    }
    const duoCall = capturedGenCalls[beforeDuoCalls]!;
    assert.equal(duoCall.referenceUrls.length, 2, '双人纯图直出应只传 [PersonA, PersonB]');
    assert.match(duoCall.prompt, /DUAL IDENTITY LOCK/);

    // 4. Offline stealMemeToSticker (remote L4 dead -> Vision LLM + Offline 3D pose-only + 0 face leak!)
    const memeDataUrl = `data:image/png;base64,${portraitBuf.toString('base64')}`;
    const beforeStealCalls = capturedGenCalls.length;
    const stolen = await stealMemeToSticker(
      {
        personaId: 'p-offline-a',
        referenceImageDataUrl: memeDataUrl,
        styleId: 'ink-meme',
      },
      deps
    );
    assert.equal(stolen.stolenPoseDeg.yaw, -26);
    assert.equal(stolen.stolenPoseDeg.pitch, 10);
    assert.equal(stolen.item.caption, '让我看看');
    assert.equal(stolen.item.cameraAngle, 'peek-corner');
    assert.equal(stolen.item.moldSource, 'offline-3d-pose-only');
    const stealCall = capturedGenCalls[beforeStealCalls]!;
    assert.equal(
      stealCall.referenceUrls.includes(memeDataUrl),
      false,
      '严禁把爆款原图直接传给生图模型（0 串脸铁律）'
    );

    // 5. Overview includes offlineEngine status
    const overview = getGnmProductsOverview(deps, { remoteOnline: false });
    assert.equal(overview.offlineEngine.ready, true);
    assert.equal(overview.offlineEngine.remoteOnline, false);
    assert.ok(overview.offlineEngine.personaObjIds.includes('p-offline-a-local'));

    // 6. Test Express route POST /api/labs/gnm/offline/render-preview
    const delta = new Float32Array(mesh.vertices.length);
    saveOfflineExpressionRig({
      labDir,
      neutralVertices: mesh.vertices,
      faces: mesh.faces,
      deltas: { HAPPY: delta },
    });

    const app = express();
    app.use(express.json());
    registerGnmLabRoutes(app, deps);

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address();
      assert.ok(addr && typeof addr === 'object');
      const resp = await fetch(`http://127.0.0.1:${addr.port}/api/labs/gnm/offline/render-preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personaId: 'p-offline-a',
          yawDeg: -25,
          pitchDeg: 12,
          rollDeg: -6,
          expressionPreset: 'HAPPY',
          expressionIntensity: 1.0,
        }),
      });
      assert.equal(resp.status, 200);
      const data = (await resp.json()) as {
        clayUrl: string;
        depthUrl: string;
        timingMs: number;
        source: string;
        vertexCount: number;
        hasExpressionDelta: boolean;
      };
      assert.match(data.clayUrl, /^\/gnm-lab-media\/offline-previews\/.+-clay\.png$/);
      assert.match(data.depthUrl, /^\/gnm-lab-media\/offline-previews\/.+-depth\.png$/);
      assert.equal(data.source, 'offline-3d-rig');
      assert.equal(data.hasExpressionDelta, true);
      assert.equal(data.vertexCount, mesh.vertexCount);
      assert.equal(
        fs.existsSync(path.join(labDir, data.clayUrl.replace('/gnm-lab-media/', ''))),
        true
      );
      assert.equal(
        fs.existsSync(path.join(labDir, data.depthUrl.replace('/gnm-lab-media/', ''))),
        true
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

/**
 * Generates a lightweight 17,821-vertex Wavefront .obj string for testing the exact
 * GNM topology verification (`EXPECTED_GNM_VERTEX_COUNT === 17_821`) and blendshape deltas.
 */
function buildSynthetic17821ObjText(yOffset = 0): string {
  const lines: string[] = new Array(EXPECTED_GNM_VERTEX_COUNT + 101);
  let idx = 0;
  for (let i = 0; i < EXPECTED_GNM_VERTEX_COUNT; i += 1) {
    const x = ((i % 133) - 66) * 0.0015;
    const y = 0.08 + Math.floor(i / 133) * 0.0024 + (i < 600 ? yOffset : 0);
    const z = 0.02 + Math.sin(i * 0.01) * 0.06;
    lines[idx++] = `v ${x.toFixed(5)} ${y.toFixed(5)} ${z.toFixed(5)}`;
  }
  for (let f = 0; f < 100; f += 1) {
    const a = f * 3 + 1;
    lines[idx++] = `f ${a} ${a + 1} ${a + 2}`;
  }
  return lines.slice(0, idx).join('\n') + '\n';
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 15_000,
  intervalMs = 15
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`waitForCondition timed out after ${timeoutMs}ms`);
}

test('Offline 3D 门禁 5：Web 一键烘焙 20 款表情骨架（异步增量保存、并发去重、断点续烘、断网中文报错）', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-web-bake-rig-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  fs.mkdirSync(labDir, { recursive: true });

  try {
    const neutralObj = buildSynthetic17821ObjText(0);
    const exprObjCache = new Map<string, string>();
    const calledPresets: string[] = [];

    const mockRenderPrior: typeof callGnmRenderPrior = async (payload: GnmRenderPriorRequest) => {
      const preset = String(payload.expressionPreset || 'NEUTRAL').toUpperCase();
      calledPresets.push(preset);
      assert.equal(payload.includeObj, true);
      assert.equal(payload.yawDeg, 0);
      assert.equal(payload.pitchDeg, 0);
      assert.equal(payload.rollDeg, 0);

      let objText = neutralObj;
      if (preset !== 'NEUTRAL') {
        if (!exprObjCache.has(preset)) {
          const offset = 0.004 + (calledPresets.length % 7) * 0.001;
          exprObjCache.set(preset, buildSynthetic17821ObjText(offset));
        }
        objText = exprObjCache.get(preset)!;
      }

      // Small async yield so concurrent dedupe check observes running state
      await new Promise((r) => setTimeout(r, 2));
      return {
        clayPngBase64: TINY_PNG_B64,
        depthPngBase64: TINY_PNG_B64,
        normalPngBase64: TINY_PNG_B64,
        effectiveIdentity: [],
        openxr: { top: [], weights68: [] },
        objText,
        timingSec: 0.01,
      };
    };

    assert.equal(inspectOfflineEngineStatus(labDir, false).rigReady, false);

    // 1. Start non-blocking rig bake job & verify concurrent call returns same running job
    const job1 = startOfflineRigBakeJob({ resume: true }, { labDir, renderPriorFn: mockRenderPrior });
    assert.equal(job1.kind, 'rig');
    assert.equal(job1.status, 'running');
    assert.equal(job1.total, 20);

    const jobDup = startOfflineRigBakeJob(
      { resume: true },
      { labDir, renderPriorFn: mockRenderPrior }
    );
    assert.equal(jobDup.status, 'running');
    assert.equal(jobDup.startedAt, job1.startedAt, '并发重复触发应复用同一个运行中任务');

    await waitForCondition(() => getOfflineBakeStatus({ labDir }).rigJob.status !== 'running');

    const finalStatus = getOfflineBakeStatus({ labDir });
    assert.equal(finalStatus.rigJob.status, 'completed', `期望完成，实际 error=${finalStatus.rigJob.error}`);
    assert.equal(finalStatus.rigJob.completed, 20);
    assert.equal(finalStatus.rigJob.skipped, 0);
    assert.equal(finalStatus.offlineEngine.rigReady, true);
    assert.equal(finalStatus.offlineEngine.rigExpressionCount, 20);
    assert.equal(inspectOfflineEngineStatus(labDir, false).rigReady, true);

    // Verify exact binary format on disk
    const loadedRig = loadOfflineExpressionRig(labDir);
    assert.ok(loadedRig, '应能从磁盘加载烘焙好的二进制离线骨架');
    assert.equal(loadedRig.manifest.vertexCount, EXPECTED_GNM_VERTEX_COUNT);
    assert.equal(loadedRig.deltas.size, 20);
    const happyDelta = loadedRig.deltas.get('HAPPY');
    assert.ok(happyDelta && happyDelta.length === EXPECTED_GNM_VERTEX_COUNT * 3);
    assert.ok(Math.abs(happyDelta[1]!) > 0.001, '表情 Delta 应为非零形变向量');

    // 2. Resume run skips all 20 cached expressions with zero remote calls
    const callCountBeforeResume = calledPresets.length;
    startOfflineRigBakeJob({ resume: true }, { labDir, renderPriorFn: mockRenderPrior });
    await waitForCondition(() => getOfflineBakeStatus({ labDir }).rigJob.status !== 'running');
    const resumeStatus = getOfflineBakeStatus({ labDir });
    assert.equal(resumeStatus.rigJob.status, 'completed');
    assert.equal(resumeStatus.rigJob.skipped, 20);
    assert.equal(calledPresets.length, callCountBeforeResume, '全部命中缓存时不应再调用远端渲染');

    // 3. Remote worker unreachable produces exact friendly Chinese error message
    const deadFetch = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    startOfflineRigBakeJob(
      { force: true, baseUrl: 'http://127.0.0.1:19999' },
      { labDir, fetchFn: deadFetch }
    );
    await waitForCondition(() => getOfflineBakeStatus({ labDir }).rigJob.status !== 'running');
    const errStatus = getOfflineBakeStatus({ labDir });
    assert.equal(errStatus.rigJob.status, 'error');
    assert.equal(errStatus.rigJob.error, GNM_REMOTE_UNREACHABLE_ERROR);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Offline 3D 门禁 6：Web 一键烘焙 100 枚静态模具库（增量落盘、随时取消、断点续烘）', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-web-bake-molds-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  fs.mkdirSync(labDir, { recursive: true });

  try {
    let callCount = 0;
    const mockRenderPrior: typeof callGnmRenderPrior = async (payload: GnmRenderPriorRequest) => {
      callCount += 1;
      assert.equal(payload.includeObj, false);
      await new Promise((r) => setTimeout(r, 4));
      return {
        clayPngBase64: TINY_PNG_B64,
        depthPngBase64: TINY_PNG_B64,
        normalPngBase64: TINY_PNG_B64,
        effectiveIdentity: [],
        openxr: { top: [], weights68: [] },
        timingSec: 0.01,
      };
    };

    const started = startOfflineMoldsBakeJob(
      { resume: true },
      { labDir, renderPriorFn: mockRenderPrior }
    );
    assert.equal(started.kind, 'molds');
    assert.equal(started.status, 'running');
    assert.equal(started.total, 100);

    // Wait until at least 4 molds are persisted incrementally, then cancel cleanly
    await waitForCondition(() => getOfflineBakeStatus({ labDir }).moldsJob.completed >= 4);
    const cancelledJob = cancelOfflineBakeJob('molds');
    assert.equal(cancelledJob.status, 'cancelled');

    // Give any in-flight mock call a brief moment to settle and verify it stays stopped
    await new Promise((r) => setTimeout(r, 30));
    const countAfterCancel = callCount;
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(callCount, countAfterCancel, '取消后不应继续调用远端渲染');

    const preservedCount = inspectOfflineEngineStatus(labDir, false).staticMoldCount;
    assert.ok(preservedCount >= 4 && preservedCount < 100, `应保留已烘焙的模具，实际=${preservedCount}`);

    // Fast resume to finish remaining molds
    let resumeCalls = 0;
    const fastMockRenderPrior = (async () => {
      resumeCalls += 1;
      return {
        clayPngBase64: TINY_PNG_B64,
        depthPngBase64: TINY_PNG_B64,
        normalPngBase64: TINY_PNG_B64,
        effectiveIdentity: [],
        openxr: { top: [], weights68: [] },
        timingSec: 0.01,
      };
    }) as unknown as typeof import('../gnmLab/gnmWorkerClient.js').callGnmRenderPrior;

    startOfflineMoldsBakeJob({ resume: true }, { labDir, renderPriorFn: fastMockRenderPrior });
    await waitForCondition(() => getOfflineBakeStatus({ labDir }).moldsJob.status !== 'running');

    const doneStatus = getOfflineBakeStatus({ labDir });
    assert.equal(doneStatus.moldsJob.status, 'completed');
    assert.equal(doneStatus.moldsJob.completed, 100);
    assert.equal(doneStatus.moldsJob.skipped, preservedCount);
    assert.equal(resumeCalls, 100 - preservedCount, '续烘应只渲染剩余未完成的模具');
    assert.equal(doneStatus.offlineEngine.staticMoldCount, 100);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Offline 3D 门禁 7：Web 烘焙 HTTP 路由（bake-status / bake-rig / bake-molds / bake-cancel）', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-web-bake-http-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  fs.mkdirSync(labDir, { recursive: true });

  const neutralObj = buildSynthetic17821ObjText(0);
  const deformedObj = buildSynthetic17821ObjText(0.008);

  const mockRenderPrior: typeof callGnmRenderPrior = async (payload: GnmRenderPriorRequest) => {
    await new Promise((r) => setTimeout(r, 8));
    const isNeutral = String(payload.expressionPreset || 'NEUTRAL').toUpperCase() === 'NEUTRAL';
    return {
      clayPngBase64: TINY_PNG_B64,
      depthPngBase64: TINY_PNG_B64,
      normalPngBase64: TINY_PNG_B64,
      effectiveIdentity: [],
      openxr: { top: [], weights68: [] },
      objText: payload.includeObj ? (isNeutral ? neutralObj : deformedObj) : undefined,
      timingSec: 0.01,
    };
  };

  const app = express();
  app.use(express.json());
  registerGnmLabRoutes(app, { labDir, renderPriorFn: mockRenderPrior });

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;

    // 1. GET /api/labs/gnm/offline/bake-status
    const statusResp = await fetch(`${base}/api/labs/gnm/offline/bake-status`);
    assert.equal(statusResp.status, 200);
    const statusBody = (await statusResp.json()) as {
      offlineEngine: { ready: boolean; rigReady: boolean };
      rigJob: { kind: string; status: string };
      moldsJob: { kind: string; status: string };
    };
    assert.equal(statusBody.offlineEngine.ready, true);
    assert.equal(statusBody.rigJob.kind, 'rig');
    assert.equal(statusBody.moldsJob.kind, 'molds');

    // 2. POST /api/labs/gnm/offline/bake-rig
    const startResp = await fetch(`${base}/api/labs/gnm/offline/bake-rig`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resume: true }),
    });
    assert.equal(startResp.status, 200);
    const startBody = (await startResp.json()) as {
      job: { kind: string; status: string; total: number };
      offlineEngine: { ready: boolean };
    };
    assert.equal(startBody.job.kind, 'rig');
    assert.equal(startBody.job.status, 'running');
    assert.equal(startBody.job.total, 20);
    assert.equal(startBody.offlineEngine.ready, true);

    // 3. POST /api/labs/gnm/offline/bake-cancel (valid & invalid kind)
    const badCancelResp = await fetch(`${base}/api/labs/gnm/offline/bake-cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'invalid' }),
    });
    assert.equal(badCancelResp.status, 400);

    const cancelResp = await fetch(`${base}/api/labs/gnm/offline/bake-cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'rig' }),
    });
    assert.equal(cancelResp.status, 200);
    const cancelBody = (await cancelResp.json()) as {
      job: { kind: string; status: string };
    };
    assert.equal(cancelBody.job.kind, 'rig');
    assert.equal(cancelBody.job.status, 'cancelled');

    // 4. POST /api/labs/gnm/offline/bake-molds + cancel
    const moldsStartResp = await fetch(`${base}/api/labs/gnm/offline/bake-molds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resume: true }),
    });
    assert.equal(moldsStartResp.status, 200);
    const moldsStartBody = (await moldsStartResp.json()) as {
      job: { kind: string; status: string; total: number };
      offlineEngine: { ready: boolean };
    };
    assert.equal(moldsStartBody.job.kind, 'molds');
    assert.equal(moldsStartBody.job.status, 'running');
    assert.equal(moldsStartBody.job.total, 100);

    const moldsCancelResp = await fetch(`${base}/api/labs/gnm/offline/bake-cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'molds' }),
    });
    assert.equal(moldsCancelResp.status, 200);
    const moldsCancelBody = (await moldsCancelResp.json()) as {
      job: { kind: string; status: string };
    };
    assert.equal(moldsCancelBody.job.status, 'cancelled');

    // Allow background task promises to exit cleanly before rmSync
    await new Promise((r) => setTimeout(r, 30));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Offline 3D 门禁 8：3D 导演棚（getGnmLabOverview.offlineEngine + renderGnmPriorView + runGnmStudioPack）100% 离线可用', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-director-offline-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  fs.mkdirSync(labDir, { recursive: true });

  const { objText, mesh } = buildSyntheticGnmHeadObj(12, 16);
  const idDir = path.join(labDir, 'identities');
  fs.mkdirSync(idDir, { recursive: true });
  fs.writeFileSync(path.join(idDir, 'p-offline-a-local.obj'), objText, 'utf8');

  // Save an offline rig with HAPPY & SMILE_WIDE deltas matching synthetic mesh
  const happyVerts = new Float32Array(mesh.vertices);
  for (let i = 0; i < mesh.vertexCount; i += 1) {
    const i3 = i * 3;
    if (happyVerts[i3 + 2]! > 0.03 && happyVerts[i3 + 1]! < 0.24) {
      happyVerts[i3 + 1] = happyVerts[i3 + 1]! - 0.015;
    }
  }
  const happyDelta = computeExpressionDelta(mesh.vertices, happyVerts);
  saveOfflineExpressionRig({
    labDir,
    neutralVertices: mesh.vertices,
    faces: mesh.faces,
    deltas: { HAPPY: happyDelta, SMILE_WIDE: happyDelta },
  });

  let remoteCallCount = 0;
  const offlineFetch = (async () => {
    remoteCallCount += 1;
    throw new Error('ECONNREFUSED: Colab L4 offline');
  }) as typeof fetch;

  let imgSeq = 0;
  const genRefs: number[] = [];
  const deps: GnmLabDeps = {
    labDir,
    fetchFn: offlineFetch,
    loadStoreFn: () => makeMockStore(),
    getSettingsFn: () => ({} as ProviderSettings),
    loadImageBufferFn: async () => Buffer.from(TINY_PNG_B64, 'base64'),
    generateImageFn: async (req) => {
      imgSeq += 1;
      genRefs.push(req.referenceUrls?.length || 0);
      return {
        imageUrl: `/media/director-offline-${imgSeq}.png`,
        modelLabel: 'mock-offline-director',
        aspectRatio: req.aspectRatio,
      };
    },
  };

  try {
    // 1. getGnmLabOverview exposes offlineEngine even when L4 is unreachable
    const overview = await getGnmLabOverview(deps);
    assert.equal(overview.health.reachable, false);
    assert.equal(overview.offlineEngine.ready, true);
    assert.equal(overview.offlineEngine.rigReady, true);
    assert.equal(overview.offlineEngine.rigExpressionCount, 2);
    assert.ok(overview.offlineEngine.personaObjIds.includes('p-offline-a-local'));

    // Reset counter after /health probe in overview
    remoteCallCount = 0;

    // 2. renderGnmPriorView (director mode) works 100% offline with 0 remote calls
    const directorRender = await renderGnmPriorView(
      {
        mode: 'director',
        personaId: 'p-offline-a',
        yawDeg: 30,
        pitchDeg: -5,
        rollDeg: 2,
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.9,
      },
      deps
    );
    assert.equal(remoteCallCount, 0, '离线 3D 导演棚渲染不得调用远端 L4');
    assert.equal(directorRender.moldSource, 'offline-3d-rig');
    assert.match(directorRender.clayUrl, /^\/gnm-lab-media\/renders\/.+-clay\.png$/);
    assert.match(directorRender.depthUrl, /^\/gnm-lab-media\/renders\/.+-depth\.png$/);
    assert.match(directorRender.normalUrl, /^\/gnm-lab-media\/renders\/.+-normal\.png$/);
    assert.equal(
      fs.existsSync(path.join(labDir, directorRender.clayUrl.replace('/gnm-lab-media/', ''))),
      true
    );
    assert.deepEqual(directorRender.openxr, { top: [], weights68: [] });

    // 3. generateRealisticFromGnmPrior works offline without state.identities entry
    const shotUpdated = await generateRealisticFromGnmPrior(
      { renderId: directorRender.id, sceneNote: '离线咖啡馆', includeBaseline: false },
      deps
    );
    assert.equal(shotUpdated.generatedShots?.guidedImageUrl, '/media/director-offline-1.png');
    assert.equal(genRefs[0], 3, '应传入锁脸母版 + 本地 Clay + 本地 Depth 共 3 图');

    // 4. runGnmStudioPack (小红书 4 连拍) works 100% offline with 0 remote calls
    const xhsPack = await runGnmStudioPack(
      { personaId: 'p-offline-a', packType: 'xhs-4shot', sceneNote: '离线夕阳四连拍' },
      deps
    );
    assert.equal(remoteCallCount, 0, '离线小红书 4 连拍不得调用远端 L4');
    assert.equal(xhsPack.shots.length, 4);
    for (const shot of xhsPack.shots) {
      assert.ok(shot.clayUrl.endsWith('-clay.png'));
      assert.ok(shot.depthUrl.endsWith('-depth.png'));
      assert.ok(shot.guidedImageUrl.startsWith('/media/director-offline-'));
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Offline 3D 门禁 9：3D 形象魔镜（runGnmMirrorSession）100% 离线三视角（本地 3D 骨架 + 零资产直出双路径）', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-mirror-offline-'));
  const labDirWithRig = path.join(tmpDir, 'lab-with-rig');
  const labDirEmpty = path.join(tmpDir, 'lab-empty');
  fs.mkdirSync(labDirWithRig, { recursive: true });
  fs.mkdirSync(labDirEmpty, { recursive: true });

  const { objText, mesh } = buildSyntheticGnmHeadObj(12, 16);
  const idDir = path.join(labDirWithRig, 'identities');
  fs.mkdirSync(idDir, { recursive: true });
  fs.writeFileSync(path.join(idDir, 'p-offline-a-local.obj'), objText, 'utf8');
  const happyDelta = new Float32Array(mesh.vertices.length);
  happyDelta[1] = -0.01;
  saveOfflineExpressionRig({
    labDir: labDirWithRig,
    neutralVertices: mesh.vertices,
    faces: mesh.faces,
    deltas: { HAPPY: happyDelta },
  });

  // Verify direct-no-mold overlay template loads cleanly from disk
  const directPrompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-mirror-3view-direct',
    slots: {
      VIEW_LABEL: '左侧颜 30° 轮廓',
      YAW_DEG: '-30',
      PITCH_DEG: '-2',
      CATEGORY_LABEL: '发型与发色定制',
      TRYON_INSTRUCTION: '法式八字刘海',
    },
  });
  assert.match(directPrompt, /yaw -30°/);
  assert.match(directPrompt, /法式八字刘海/);

  let remoteCallCount = 0;
  const offlineFetch = (async () => {
    remoteCallCount += 1;
    throw new Error('ECONNREFUSED: Colab L4 offline');
  }) as typeof fetch;

  const validPngBuf = await sharp({
    create: { width: 64, height: 80, channels: 4, background: { r: 220, g: 215, b: 210, alpha: 1 } },
  })
    .png()
    .toBuffer();

  try {
    // Path A: With local offline 3D rig + persona .obj -> 3 views with [subject, clay, depth]
    const rigRefCounts: number[] = [];
    let seqA = 0;
    const mirrorWithRig = await runGnmMirrorSession(
      {
        personaId: 'p-offline-a',
        category: 'hairstyle',
        presetId: 'french-bangs-wave',
        customNote: '自然蓬松',
      },
      {
        labDir: labDirWithRig,
        fetchFn: offlineFetch,
        loadStoreFn: () => makeMockStore(),
        getSettingsFn: () => ({} as ProviderSettings),
        loadImageBufferFn: async () => validPngBuf,
        generateImageFn: async (req) => {
          seqA += 1;
          rigRefCounts.push(req.referenceUrls?.length || 0);
          return {
            imageUrl: `/media/mirror-rig-${seqA}.png`,
            modelLabel: 'mock-mirror-rig',
            aspectRatio: req.aspectRatio,
          };
        },
      }
    );

    assert.equal(remoteCallCount, 0, '本地 3D 骨架就绪时魔镜不得请求远端 L4');
    assert.deepEqual(
      mirrorWithRig.views.map((v) => v.angleKey),
      ['front', 'left30', 'right45']
    );
    assert.deepEqual(rigRefCounts, [3, 3, 3], '本地 3D 模具路径每视角应传 3 张参考图（原图+Clay+Depth）');
    assert.equal(mirrorWithRig.views[0]?.moldSource, 'offline-3d-rig');
    assert.ok(mirrorWithRig.faceMetrics.faceShape.length > 0);
    assert.match(mirrorWithRig.tonyCardUrl, /^\/gnm-lab-media\/mirror\/.+-tony-card\.png$/);
    assert.equal(
      fs.existsSync(path.join(labDirWithRig, mirrorWithRig.tonyCardUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    // Path B: Brand-new persona with zero .obj / rig and L4 offline -> direct-no-mold fallback
    const directRefCounts: number[] = [];
    let seqB = 0;
    const mirrorDirect = await runGnmMirrorSession(
      {
        personaId: 'p-offline-b',
        category: 'makeup',
        customNote: '清透伪素颜',
      },
      {
        labDir: labDirEmpty,
        fetchFn: offlineFetch,
        loadStoreFn: () => makeMockStore(),
        getSettingsFn: () => ({} as ProviderSettings),
        loadImageBufferFn: async () => validPngBuf,
        generateImageFn: async (req) => {
          seqB += 1;
          directRefCounts.push(req.referenceUrls?.length || 0);
          return {
            imageUrl: `/media/mirror-direct-${seqB}.png`,
            modelLabel: 'mock-mirror-direct',
            aspectRatio: req.aspectRatio,
          };
        },
      }
    );

    assert.deepEqual(
      mirrorDirect.views.map((v) => v.angleKey),
      ['front', 'left30', 'right45']
    );
    assert.deepEqual(directRefCounts, [1, 1, 1], '纯图直出路径每视角应仅传 1 张原图');
    assert.equal(mirrorDirect.views[0]?.moldSource, 'direct-no-mold');
    assert.ok(mirrorDirect.faceMetrics.recommendedHairstyles.length > 0);
    assert.match(mirrorDirect.tonyCardUrl, /^\/gnm-lab-media\/mirror\/.+-tony-card\.png$/);
    assert.equal(
      fs.existsSync(path.join(labDirEmpty, mirrorDirect.tonyCardUrl.replace('/gnm-lab-media/', ''))),
      true
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Offline 3D 门禁 10：场景写真 3D 角度/表情微调（adjustPhotoShootCandidateExpression）离线回退本地 CPU 3D 引擎', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-ps-offline-tweak-'));
  const storePath = path.join(tmpDir, 'store.json');
  const labDir = path.join(tmpDir, 'gnm-lab');
  fs.mkdirSync(labDir, { recursive: true });

  const { objText, mesh } = buildSyntheticGnmHeadObj(12, 16);
  const idDir = path.join(labDir, 'identities');
  fs.mkdirSync(idDir, { recursive: true });
  fs.writeFileSync(path.join(idDir, 'p-offline-a-local.obj'), objText, 'utf8');
  const happyDelta = new Float32Array(mesh.vertices.length);
  happyDelta[1] = -0.012;
  saveOfflineExpressionRig({
    labDir,
    neutralVertices: mesh.vertices,
    faces: mesh.faces,
    deltas: { HAPPY: happyDelta },
  });

  const mockStore = makeMockStore();
  const now = new Date().toISOString();
  mockStore.photoShoots = [
    {
      id: 'shoot-offline-1',
      personaId: 'p-offline-a',
      personaName: '林小满',
      title: '离线微调测试组',
      sceneId: 'cafe',
      sceneName: '咖啡馆',
      aspectRatio: '3:4',
      generationStatus: 'ready',
      candidates: [
        {
          id: 'cand-offline-1',
          imageUrl: '/media/p-offline-a-shot1.png',
          prompt: 'Original shot',
          viewSpec: '3:4',
          aspectRatio: '3:4',
          skillIdUsed: 'photo-shoot',
          skillHashSignature: 'mock',
          modelLabel: 'mock',
          referenceUrls: ['/media/p-offline-a-master.png'],
          shotTitle: '窗边半身',
          createdAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];
  mutateStore((s) => {
    s.personas = mockStore.personas;
    s.photoShoots = mockStore.photoShoots;
  }, storePath);

  let capturedRefs: string[] = [];
  let capturedPrompt = '';
  try {
    const tweaked = await adjustPhotoShootCandidateExpression(
      {
        shootId: 'shoot-offline-1',
        candidateId: 'cand-offline-1',
        preset: 'more_smile',
      },
      {
        customStorePath: storePath,
        gnmLabDir: labDir,
        settingsOverride: { enableVisionQa: false } as ProviderSettings,
        probeGnmWorkerFn: async () => ({
          reachable: false,
          baseUrl: 'http://127.0.0.1:8190',
          error: 'ECONNREFUSED',
          checkedAt: new Date().toISOString(),
        }),
        renderGnmPriorFn: async () => {
          throw new Error('Remote L4 must not be called when offline');
        },
        generateImageFn: (async (req: any) => {
          capturedRefs = req.referenceUrls || [];
          capturedPrompt = req.prompt || '';
          return {
            imageUrl: '/media/ps-tweaked-offline-3d.png',
            modelLabel: 'mock-offline-tweak',
          };
        }) as any,
      }
    );
    await tweaked.qaPromise;

    assert.equal(tweaked.mode, 'offline_local');
    assert.equal(tweaked.adjustedCandidate.imageUrl, '/media/ps-tweaked-offline-3d.png');
    assert.ok(
      capturedRefs.some((u) => u.includes('ps-tweak-offline-') && u.endsWith('-clay.png')),
      `应自动使用本地 CPU 3D 渲染的 clay 先验，实际 refs=${JSON.stringify(capturedRefs)}`
    );
    assert.ok(
      capturedRefs.some((u) => u.includes('ps-tweak-offline-') && u.endsWith('-depth.png')),
      `应自动使用本地 CPU 3D 渲染的 depth 先验，实际 refs=${JSON.stringify(capturedRefs)}`
    );
    assert.match(capturedPrompt, /<Picture 3>/, '3D 先验微调模板应引用本地渲染的 3D 模具槽位');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
