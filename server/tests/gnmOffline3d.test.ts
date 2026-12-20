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
import { registerGnmLabRoutes } from '../gnmLab/gnmLabRoutes.js';
import { renderGnmLabPromptFromDisk } from '../gnmLab/gnmPromptOverlay.js';
import {
  appendGnmStickerItems,
  getGnmProductsOverview,
  regenerateGnmStickerItem,
  runGnmStickerPack,
  stealMemeToSticker,
} from '../gnmLab/gnmProductsService.js';
import { GNM_ALLOWED_EXPRESSIONS } from '../gnmLab/stickerScriptPlanner.js';
import type { GnmLabDeps } from '../gnmLab/gnmLabService.js';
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
