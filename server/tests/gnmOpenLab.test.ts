import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import {
  buildGnmGlbBinary,
  renderOfflineGnmMultiPass,
  saveOfflineExpressionRig,
} from '../gnmLab/gnmOfflineRenderer.js';
import {
  buildOpenLabGlb,
  directOpenLabPoseWithAi,
  exportOpenLabControlNetPack,
  getOpenLabRigMeta,
  shootFromOpenLabPose,
} from '../gnmLab/gnmOpenLabService.js';
import { registerGnmLabRoutes } from '../gnmLab/gnmLabRoutes.js';
import type { AppStoreData, AspectRatio, PersonaEntity } from '../types.js';
import type { GnmLabDeps } from '../gnmLab/gnmLabService.js';
import {
  buildVisemeTimelineFromText,
  extractHeadPoseFromMatrix4,
  mapArkit52ToGnmWeights,
  mapAudioSpectrumToGnmWeights,
  sampleVisemeTimeline,
} from '../../src/utils/gnmOpenLabDrivers.js';

/**
 * Generates a synthetic UV-sphere head mesh (>100 vertices & >100 faces)
 * in canonical GNM head coordinates (y in ~[0.06, 0.38]) for fast deterministic tests.
 */
function buildSyntheticHeadMesh(latSteps = 12, lonSteps = 16): {
  vertices: Float32Array;
  faces: Uint32Array;
} {
  const verts: number[] = [];
  const faces: number[] = [];
  const radiusX = 0.09;
  const radiusY = 0.13;
  const radiusZ = 0.105;
  const cy = 0.23;

  for (let i = 0; i <= latSteps; i += 1) {
    const phi = (i / latSteps) * Math.PI;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    for (let j = 0; j <= lonSteps; j += 1) {
      const theta = (j / lonSteps) * Math.PI * 2;
      const x = Math.sin(theta) * sinP * radiusX;
      const y = cy + cosP * radiusY;
      const z = Math.cos(theta) * sinP * radiusZ;
      verts.push(x, y, z);
    }
  }

  const stride = lonSteps + 1;
  for (let i = 0; i < latSteps; i += 1) {
    for (let j = 0; j < lonSteps; j += 1) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      faces.push(a, c, b);
      faces.push(b, c, d);
    }
  }

  return {
    vertices: Float32Array.from(verts),
    faces: Uint32Array.from(faces),
  };
}

function createMockStore(): AppStoreData {
  const now = new Date().toISOString();
  const persona = {
    id: 'persona-open-lab-test',
    name: '测试星瞳',
    tagline: '开源 3D 实验室测试人设',
    roleBadge: '测试模特',
    coverImageUrl:
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    faceLockVariantId: 'var-face',
    profile: {
      archetype: '时尚博主',
      gender: 'female',
      ageAndIdentity: '22岁',
      tags: ['测试'],
    },
    variants: [
      {
        id: 'var-face',
        label: '锁脸母版',
        kind: 'face-lock',
        isFaceLockMaster: true,
        summary: '锁脸',
        candidates: [],
        committedImageUrl:
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        createdAt: now,
        updatedAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  } as unknown as PersonaEntity;

  return {
    personas: [persona],
    photoShoots: [],
    ipPosts: [],
    videoClips: [],
    avatarStages: [],
    settings: {},
  } as unknown as AppStoreData;
}

test('Open 3D Lab 1：buildGnmGlbBinary 产出合法 glTF 2.0 二进制并内嵌全部 Morph Targets', () => {
  const mesh = buildSyntheticHeadMesh();
  const happyDelta = new Float32Array(mesh.vertices.length).fill(0.002);
  const winkDelta = new Float32Array(mesh.vertices.length).fill(-0.0015);

  const built = buildGnmGlbBinary({
    name: 'TestGnmHead',
    baseVertices: mesh.vertices,
    faces: mesh.faces,
    deltas: { HAPPY: happyDelta, WINK_LEFT: winkDelta },
  });

  assert.equal(built.vertexCount, mesh.vertices.length / 3);
  assert.equal(built.faceCount, mesh.faces.length / 3);
  assert.deepEqual(built.targetNames, ['HAPPY', 'WINK_LEFT']);

  // Verify GLB header magic & version & length
  const buf = built.buffer;
  assert.equal(buf.readUInt32LE(0), 0x46546c67, 'GLB magic 必须为 glTF');
  assert.equal(buf.readUInt32LE(4), 2, 'GLB version 必须为 2');
  assert.equal(buf.readUInt32LE(8), buf.byteLength, 'GLB totalLength 必须与字节数一致');

  // Parse JSON chunk
  const jsonLen = buf.readUInt32LE(12);
  assert.equal(buf.readUInt32LE(16), 0x4e4f534a, '第一块必须为 JSON chunk');
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as {
    asset: { version: string };
    meshes: Array<{
      primitives: Array<{ targets?: Array<{ POSITION: number }> }>;
      extras?: { targetNames?: string[] };
      weights?: number[];
    }>;
  };
  assert.equal(gltf.asset.version, '2.0');
  assert.equal(gltf.meshes[0]?.primitives[0]?.targets?.length, 2);
  assert.deepEqual(gltf.meshes[0]?.extras?.targetNames, ['HAPPY', 'WINK_LEFT']);
  assert.deepEqual(gltf.meshes[0]?.weights, [0, 0]);

  // Verify BIN chunk header
  const binOff = 20 + jsonLen;
  assert.equal(buf.readUInt32LE(binOff + 4), 0x004e4942, '第二块必须为 BIN chunk');
});

test('Open 3D Lab 2：renderOfflineGnmMultiPass 支持多表情加权并一次性渲染 Clay/Depth/Normal/Mask 四件套', async () => {
  const mesh = buildSyntheticHeadMesh();
  const deltas = new Map<string, Float32Array>([
    ['HAPPY', new Float32Array(mesh.vertices.length).fill(0.002)],
    ['SURPRISE', new Float32Array(mesh.vertices.length).fill(0.001)],
  ]);

  const res = await renderOfflineGnmMultiPass({
    baseVertices: mesh.vertices,
    faces: mesh.faces,
    deltas,
    expressionWeights: { HAPPY: 0.75, SURPRISE: 0.4 },
    yawDeg: 25,
    pitchDeg: -8,
    rollDeg: 5,
    width: 192,
    height: 240,
  });

  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  assert.equal(res.clayPng.subarray(0, 4).equals(pngMagic), true);
  assert.equal(res.depthPng.subarray(0, 4).equals(pngMagic), true);
  assert.equal(res.normalPng.subarray(0, 4).equals(pngMagic), true);
  assert.equal(res.maskPng.subarray(0, 4).equals(pngMagic), true);
  assert.ok(res.bbox.coverageRatio > 0.05 && res.bbox.coverageRatio < 0.95);
  assert.ok(res.keypoints.crown[1] < res.keypoints.chin[1], '头顶 Y 坐标应小于下巴 Y 坐标');
});

test('Open 3D Lab 3：服务层 Meta / GLB 导出 / ControlNet 四件套 / Skill-First 写实出图 + HTTP 路由闭环', async () => {
  const tmpLabDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-open-lab-'));
  try {
    const mesh = buildSyntheticHeadMesh();
    saveOfflineExpressionRig({
      labDir: tmpLabDir,
      neutralVertices: mesh.vertices,
      faces: mesh.faces,
      deltas: {
        HAPPY: new Float32Array(mesh.vertices.length).fill(0.002),
        PUCKER: new Float32Array(mesh.vertices.length).fill(-0.001),
      },
    });

    const mockStore = createMockStore();
    let capturedPrompt = '';
    let capturedRefs: string[] = [];

    const deps: GnmLabDeps = {
      labDir: tmpLabDir,
      loadStoreFn: () => mockStore,
      generateImageFn: async (req) => {
        capturedPrompt = req.prompt;
        capturedRefs = req.referenceUrls || [];
        return {
          imageUrl: '/media/mock-open-lab-shoot.png',
          modelLabel: 'mock-studio',
          aspectRatio: (req.aspectRatio || '3:4') as AspectRatio,
        };
      },
    };

    // 1. Meta
    const meta = getOpenLabRigMeta('persona-open-lab-test', deps);
    assert.equal(meta.ready, true);
    assert.equal(meta.rigReady, true);
    assert.equal(meta.meshSource, 'offline-neutral');
    assert.equal(meta.expressions.length, 2);

    // 2. GLB binary
    const glb = buildOpenLabGlb('persona-open-lab-test', deps);
    assert.equal(glb.buffer.readUInt32LE(0), 0x46546c67);
    assert.deepEqual(glb.targetNames, ['HAPPY', 'PUCKER']);

    // 3. ControlNet 4-pack files on disk
    const pack = await exportOpenLabControlNetPack(
      {
        personaId: 'persona-open-lab-test',
        yawDeg: -22,
        pitchDeg: 6,
        rollDeg: 0,
        expressionWeights: { HAPPY: 0.8 },
        width: 256,
        height: 320,
      },
      deps
    );
    assert.ok(pack.clayUrl.endsWith('/clay.png'));
    assert.ok(pack.normalUrl.endsWith('/normal.png'));
    assert.ok(pack.maskUrl.endsWith('/mask.png'));
    assert.ok(fs.existsSync(path.join(tmpLabDir, 'open-lab-exports', pack.id, 'pose.json')));

    // 4. Pose-guided realistic shoot (Skill-First .md prompt + 3 references)
    const shot = await shootFromOpenLabPose(
      {
        personaId: 'persona-open-lab-test',
        yawDeg: -22,
        pitchDeg: 6,
        rollDeg: 0,
        expressionWeights: { HAPPY: 0.8 },
        sceneNote: 'sunlit window cafe',
      },
      deps
    );
    assert.equal(shot.imageUrl, '/media/mock-open-lab-shoot.png');
    assert.equal(capturedRefs.length, 3, '应传入锁脸图 + 灰模图 + 深度图三路参考');
    assert.ok(capturedPrompt.includes('-22'), '提示词应由磁盘 .md 模板渲染并注入 yawDeg');

    // 5. HTTP Routes smoke check
    const app = express();
    app.use(express.json());
    registerGnmLabRoutes(app, deps);
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const base = `http://127.0.0.1:${port}`;

      const metaResp = await fetch(`${base}/api/labs/gnm/open-lab/meta?personaId=persona-open-lab-test`);
      assert.equal(metaResp.status, 200);
      const metaJson = (await metaResp.json()) as { ready: boolean; expressions: unknown[] };
      assert.equal(metaJson.ready, true);
      assert.equal(metaJson.expressions.length, 2);

      const glbResp = await fetch(`${base}/api/labs/gnm/open-lab/rig.glb?personaId=persona-open-lab-test&download=1`);
      assert.equal(glbResp.status, 200);
      assert.equal(glbResp.headers.get('content-type'), 'model/gltf-binary');
      const glbBytes = Buffer.from(await glbResp.arrayBuffer());
      assert.equal(glbBytes.readUInt32LE(0), 0x46546c67);

      // Verify MediaPipe WASM assets served under /api/labs/gnm/open-lab/mediapipe-wasm/*
      const wasmJsResp = await fetch(
        `${base}/api/labs/gnm/open-lab/mediapipe-wasm/vision_wasm_internal.js`
      );
      assert.equal(wasmJsResp.status, 200);
      assert.match(wasmJsResp.headers.get('content-type') || '', /javascript/);
      const wasmJsText = await wasmJsResp.text();
      assert.ok(wasmJsText.includes('ModuleFactory'), 'WASM loader 必须包含 ModuleFactory 定义');

      const badWasmResp = await fetch(
        `${base}/api/labs/gnm/open-lab/mediapipe-wasm/..%2Fpackage.json`
      );
      assert.equal(badWasmResp.status, 400);
    } finally {
      server.close();
    }
  } finally {
    fs.rmSync(tmpLabDir, { recursive: true, force: true });
  }
});

test('Open 3D Lab 4：驱动算法单测（MediaPipe ARKit-52 映射 / 旋转矩阵 / 文本 Viseme / 音频频谱）', () => {
  // ARKit-52 -> GNM
  const mapped = mapArkit52ToGnmWeights(
    [
      { categoryName: 'mouthSmileLeft', score: 0.8 },
      { categoryName: 'mouthSmileRight', score: 0.8 },
      { categoryName: 'eyeBlinkLeft', score: 0.9 },
      { categoryName: 'jawOpen', score: 0.5 },
      { categoryName: 'mouthPucker', score: 0.6 },
    ],
    1.0
  );
  assert.ok((mapped.HAPPY ?? 0) > 0.7);
  assert.ok((mapped.WINK_LEFT ?? 0) > 0.8);
  assert.ok((mapped.PUCKER ?? 0) > 0.5);

  // Identity 4x4 matrix -> 0 deg pose
  const identityMat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const pose0 = extractHeadPoseFromMatrix4(identityMat, true);
  assert.deepEqual(pose0, { yawDeg: 0, pitchDeg: 0, rollDeg: 0 });

  // Viseme timeline
  const timeline = buildVisemeTimelineFromText('你好呀，我是测试角色！', 1.0, 1.0);
  assert.ok(timeline.keyframes.length >= 8);
  assert.ok(timeline.totalSec > 1.0);
  const sample = sampleVisemeTimeline(timeline.keyframes, 0.35);
  assert.ok(Object.keys(sample.weights).length >= 1);

  // Audio spectrum lip-sync
  const loudBins = new Uint8Array(64).fill(180);
  const audioSample = mapAudioSpectrumToGnmWeights(loudBins, 1.0, 0.5);
  assert.ok(audioSample.rms > 0.5);
  assert.ok((audioSample.weights.SURPRISE ?? 0) > 0.4);
});

test('Open 3D Lab 5：LivePortrait 实时真人分身 Worker 健康探测、地址持久化与人设源图预加载路由', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-lp-test-'));
  const tunnelFile = path.join(tmpDir, 'current_liveportrait_tunnel_url.txt');
  try {
    const mockStore = createMockStore();
    let preparedImageB64 = '';
    const mockFetch = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({
            ok: true,
            engine: 'KwaiVGI/LivePortrait-FP16',
            gpu: 'NVIDIA A100-SXM4-40GB',
            vramMb: 40960,
            modelLoaded: true,
            cachedSources: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.endsWith('/prepare-source')) {
        const body = JSON.parse(String(init?.body || '{}')) as {
          sourceId?: string;
          imageBase64?: string;
        };
        preparedImageB64 = body.imageBase64 || '';
        return new Response(
          JSON.stringify({
            ok: true,
            sourceId: body.sourceId,
            width: 768,
            height: 1024,
            timingMs: 145.2,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const app = express();
    app.use(express.json());
    registerGnmLabRoutes(app, {
      labDir: tmpDir,
      loadStoreFn: () => mockStore,
      livePortraitTunnelFile: tunnelFile,
      livePortraitFetchFn: mockFetch,
    });

    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const base = `http://127.0.0.1:${port}`;

      // 1. Before config -> unreachable
      const h0 = await fetch(`${base}/api/labs/gnm/open-lab/liveportrait/health`);
      assert.equal(h0.status, 200);
      const h0Json = (await h0.json()) as { health: { reachable: boolean } };
      assert.equal(h0Json.health.reachable, false);

      // 2. Save tunnel URL -> reachable + wss URL generated
      const cfgResp = await fetch(`${base}/api/labs/gnm/open-lab/liveportrait/config`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ baseUrl: 'https://demo-a100.trycloudflare.com/' }),
      });
      assert.equal(cfgResp.status, 200);
      const cfgJson = (await cfgResp.json()) as {
        health: { reachable: boolean; gpu: string; wsBaseUrl: string };
      };
      assert.equal(cfgJson.health.reachable, true);
      assert.equal(cfgJson.health.gpu, 'NVIDIA A100-SXM4-40GB');
      assert.equal(cfgJson.health.wsBaseUrl, 'wss://demo-a100.trycloudflare.com/ws/drive');

      // 3. Prepare persona face-lock image
      const prepResp = await fetch(`${base}/api/labs/gnm/open-lab/liveportrait/prepare`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ personaId: 'persona-open-lab-test' }),
      });
      assert.equal(prepResp.status, 200);
      const prepJson = (await prepResp.json()) as {
        prepared: { ok: boolean; sourceId: string; wsUrl: string };
      };
      assert.equal(prepJson.prepared.ok, true);
      assert.equal(prepJson.prepared.sourceId, 'persona-open-lab-test');
      assert.equal(
        prepJson.prepared.wsUrl,
        'wss://demo-a100.trycloudflare.com/ws/drive?sourceId=persona-open-lab-test'
      );
      assert.ok(preparedImageB64.length > 20);
    } finally {
      server.close();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Open 3D Lab 6：一句话 AI 控全脸表情（Skill-First .md 规范驱动 + LLM JSON 校验限幅 + 离线关键词兜底 + HTTP 路由）', async () => {
  const tmpLabDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-ai-pose-'));
  try {
    const mesh = buildSyntheticHeadMesh();
    saveOfflineExpressionRig({
      labDir: tmpLabDir,
      neutralVertices: mesh.vertices,
      faces: mesh.faces,
      deltas: {
        HAPPY: new Float32Array(mesh.vertices.length).fill(0.002),
        SNARL: new Float32Array(mesh.vertices.length).fill(0.001),
        SQUINT: new Float32Array(mesh.vertices.length).fill(-0.001),
        WINK_LEFT: new Float32Array(mesh.vertices.length).fill(0.0015),
        TONGUE_CENTER: new Float32Array(mesh.vertices.length).fill(0.003),
      },
    });

    let capturedPrompt = '';
    const llmRes = await directOpenLabPoseWithAi(
      { instruction: '微微向右歪头，左眼微眯带一点冷笑' },
      {
        labDir: tmpLabDir,
        loadStoreFn: () => createMockStore(),
        chatCompletionFn: async ({ prompt }) => {
          capturedPrompt = prompt;
          return {
            modelLabel: 'mock-director-llm',
            content: JSON.stringify({
              yawDeg: 18,
              pitchDeg: -6,
              rollDeg: -10,
              expressionWeights: {
                SNARL: 0.72,
                SQUINT: 0.45,
                NON_EXISTENT_CHANNEL: 0.9,
              },
              summaryZh: '右转微眯冷笑',
              sceneSuggestion: 'moody rim studio lighting',
            }),
          };
        },
      }
    );

    assert.equal(llmRes.source, 'llm');
    assert.equal(llmRes.yawDeg, 18);
    assert.equal(llmRes.pitchDeg, -6);
    assert.equal(llmRes.rollDeg, -10);
    assert.equal(llmRes.expressionWeights.SNARL, 0.72);
    assert.equal(llmRes.expressionWeights.SQUINT, 0.45);
    assert.equal(llmRes.expressionWeights.NON_EXISTENT_CHANNEL, undefined, '未注册通道应被过滤');
    assert.ok(capturedPrompt.includes('SNARL'), '应从磁盘 .md 模板动态注入可用通道列表');

    // Offline keyword fallback when LLM fails
    const fbRes = await directOpenLabPoseWithAi(
      { instruction: '向左看，俏皮眨左眼吐舌头' },
      {
        labDir: tmpLabDir,
        loadStoreFn: () => createMockStore(),
        chatCompletionFn: async () => {
          throw new Error('offline');
        },
      }
    );
    assert.equal(fbRes.source, 'offline-fallback');
    assert.ok(fbRes.yawDeg < 0, '向左看应为负 yawDeg');
    assert.ok((fbRes.expressionWeights.WINK_LEFT ?? 0) > 0.5);
    assert.ok((fbRes.expressionWeights.TONGUE_CENTER ?? 0) > 0.5);

    // HTTP route check
    const app = express();
    app.use(express.json());
    registerGnmLabRoutes(app, {
      labDir: tmpLabDir,
      loadStoreFn: () => createMockStore(),
      chatCompletionFn: async () => ({
        content: JSON.stringify({
          yawDeg: -15,
          pitchDeg: 5,
          rollDeg: 8,
          expressionWeights: { HAPPY: 0.85 },
          summaryZh: '温柔歪头微笑',
        }),
      }),
    });
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const resp = await fetch(`http://127.0.0.1:${port}/api/labs/gnm/open-lab/ai-pose`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ instruction: '温柔歪头微笑' }),
      });
      assert.equal(resp.status, 200);
      const json = (await resp.json()) as {
        directed: { yawDeg: number; summaryZh: string; expressionWeights: Record<string, number> };
      };
      assert.equal(json.directed.yawDeg, -15);
      assert.equal(json.directed.summaryZh, '温柔歪头微笑');
      assert.equal(json.directed.expressionWeights.HAPPY, 0.85);
    } finally {
      server.close();
    }
  } finally {
    fs.rmSync(tmpLabDir, { recursive: true, force: true });
  }
});
