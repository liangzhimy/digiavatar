import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { renderGnmLabPromptFromDisk } from '../gnmLab/gnmPromptOverlay.js';
import {
  applyGnmCastingToPersona,
  fitPersonaGnmIdentity,
  generateRealisticFromGnmPrior,
  getGnmLabOverview,
  renderGnmPriorView,
  runGnmCastingShot,
  runGnmPoseAnalysis,
  runGnmStudioPack,
  runGnmVideoTransfer,
  saveGnmPackToPhotoShoot,
  type GnmLabDeps,
} from '../gnmLab/gnmLabService.js';
import {
  getGnmProductsOverview,
  runGnmMirrorSession,
  runGnmPoseStealShoot,
  runGnmStickerPack,
  savePoseStealToPhotoShoot,
} from '../gnmLab/gnmProductsService.js';
import {
  probeGnmWorkerHealth,
  resolveGnmWorkerBaseUrl,
  saveGnmWorkerBaseUrl,
} from '../gnmLab/gnmWorkerClient.js';
import type { AppStoreData, PersonaEntity, ProviderSettings } from '../types.js';

// 1x1 valid PNG pixel
const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2f8AAAAASUVORK5CYII=';
const TINY_PNG_BUF = Buffer.from(TINY_PNG_B64, 'base64');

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
        name: `${name} · 3:4 锁脸母版`,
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
    personas: [makePersona('p-xt', '小甜甜'), makePersona('p-sy', '沈砚秋')],
    photoShoots: [
      {
        id: 'shoot-1',
        personaId: 'p-xt',
        personaName: '小甜甜',
        title: '街拍测试组',
        sceneId: 'street',
        sceneName: '老街街拍',
        aspectRatio: '3:4',
        generationStatus: 'ready',
        candidates: [
          {
            id: 'cand-1',
            imageUrl: '/media/p-xt-shot1.png',
            prompt: '',
            viewSpec: '3:4',
            aspectRatio: '3:4',
            skillIdUsed: 'photo-shoot',
            skillHashSignature: 'mock',
            modelLabel: 'mock',
            referenceUrls: [],
            shotTitle: '转角回眸',
            createdAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      },
    ],
    photoCampaigns: [],
    ipPosts: [],
    videoClips: [],
    avatarStages: [],
    updatedAt: now,
  };
}

test('GNM Lab 门禁 1：外带 Overlay .md 模板动态加载（零硬编码）', () => {
  const guided = renderGnmLabPromptFromDisk({
    templateName: 'gnm-prior-shoot-guided',
    slots: {
      YAW_DEG: '30',
      PITCH_DEG: '-5',
      ROLL_DEG: '0',
      EXPRESSION_DESC: 'warm smile',
      SCENE_NOTE: 'cafe portrait',
    },
  });
  assert.match(guided, /<Picture 1>/);
  assert.match(guided, /<Picture 2>/);
  assert.match(guided, /<Picture 3>/);
  assert.match(guided, /yaw 30°/);

  const blend = renderGnmLabPromptFromDisk({
    templateName: 'gnm-blend-3d-portrait',
    slots: { WEIGHT_A_PCT: '70', WEIGHT_B_PCT: '30', EXTRA_NOTE: '' },
  });
  assert.match(blend, /70% of <Picture 1>/);
  assert.match(blend, /30% of <Picture 2>/);
});

test('GNM Lab 门禁 2：算力未连接时优雅降级不抛错，且独立隧道文件读写正常', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-offline-'));
  const tunnelFile = path.join(tmpDir, 'current_gnm_tunnel_url.txt');
  try {
    const saved = saveGnmWorkerBaseUrl('https://demo-gnm.trycloudflare.com/', tunnelFile);
    assert.equal(saved, 'https://demo-gnm.trycloudflare.com');
    assert.equal(resolveGnmWorkerBaseUrl(undefined, tunnelFile), 'https://demo-gnm.trycloudflare.com');

    const health = await probeGnmWorkerHealth({
      tunnelFile,
      fetchFn: (async () => {
        throw new Error('ECONNREFUSED');
      }) as typeof fetch,
    });
    assert.equal(health.reachable, false);
    assert.match(health.error || '', /无法连接 GNM 3D 算力服务/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GNM Lab 门禁 3：4 个独立实验全链路（建档 / 控头拍片对比 / 3D 融脸与原创 / 视频迁移 / 机位体检）', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-e2e-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  const tunnelFile = path.join(tmpDir, 'current_gnm_tunnel_url.txt');
  saveGnmWorkerBaseUrl('http://mock-gnm.local:8190', tunnelFile);

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};

    if (url.endsWith('/health')) {
      return new Response(
        JSON.stringify({
          ok: true,
          gpu: 'NVIDIA L4',
          vramMb: 23034,
          jaxVersion: '0.11.1',
          jaxDevices: ['cuda:0'],
          mitsubaVariant: 'cuda_ad_rgb',
          modelsLoaded: ['gnm_np', 'gmr'],
          presets: {
            expressions: ['NEUTRAL', 'HAPPY'],
            genders: ['FEMALE', 'MALE'],
            ethnicities: ['ASIAN', 'WHITE'],
            sampleVideos: [{ id: 'video/set_01/clip_01.mp4', label: '示例 1' }],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/gnm/fit-identity')) {
      return new Response(
        JSON.stringify({
          quality: body.quality || 'fast',
          identity: Array.from({ length: 253 }, (_, i) => Number((i * 0.001).toFixed(4))),
          expression: Array.from({ length: 383 }, () => 0),
          rotations: [
            [0, 0, 0],
            [0, 0, 0],
            [0, 0, 0],
            [0, 0, 0],
          ],
          translation: [0, 0, 0.65],
          poseDeg: { yaw: 2.1, pitch: -1.4, roll: 0.3 },
          vertexCount: 17821,
          overlayPngBase64: TINY_PNG_B64,
          landmarksPngBase64: TINY_PNG_B64,
          canonicalClayPngBase64: TINY_PNG_B64,
          canonicalDepthPngBase64: TINY_PNG_B64,
          objText: 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n',
          openxr: { top: [{ index: 38, label: '左嘴角上扬(微笑)', value: 0.42 }], weights68: Array(68).fill(0) },
          timingSec: 2.8,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/gnm/render-prior')) {
      return new Response(
        JSON.stringify({
          clayPngBase64: TINY_PNG_B64,
          depthPngBase64: TINY_PNG_B64,
          normalPngBase64: TINY_PNG_B64,
          effectiveIdentity: Array.from({ length: 253 }, () => 0.1),
          openxr: { top: [{ index: 38, label: '微笑', value: 0.65 }], weights68: Array(68).fill(0) },
          objText: body.includeObj ? 'v 0 0 0\nf 1 1 1\n' : undefined,
          timingSec: 0.48,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/gnm/track-video')) {
      return new Response(
        JSON.stringify({
          frameCount: 18,
          fps: 12,
          comparisonMp4Base64: Buffer.from('FAKE_MP4_BYTES').toString('base64'),
          openxrTimeline: {
            frameCount: 18,
            fps: 12,
            blendshapeCount: 68,
            topChannels: [{ index: 38, label: '左嘴角上扬(微笑)', peak: 0.82, mean: 0.41, series: [0.2, 0.82] }],
            frames: [Array(68).fill(0)],
          },
          poseTimeline: [
            { yaw: -12.5, pitch: 4.0, roll: 0.5 },
            { yaw: 18.2, pitch: -6.1, roll: -1.0 },
          ],
          timingSec: 11.4,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/gnm/analyze-pose')) {
      const items = (body.images || []).map((img: { id: string; label: string }) => ({
        id: img.id,
        label: img.label,
        detected: true,
        poseDeg: { yaw: 28.4, pitch: -3.2, roll: 1.1 },
        meanSigmaPx: 2.35,
        tags: ['右侧脸 28°', '平视机位', '轻度微笑'],
        topOpenxr: [{ index: 38, label: '微笑', value: 0.31 }],
        landmarksPngBase64: TINY_PNG_B64,
        timingSec: 1.9,
      }));
      return new Response(JSON.stringify({ items, timingSec: 3.8 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    throw new Error(`Unexpected mock URL: ${url}`);
  }) as typeof fetch;

  const genCalls: Array<{ refCount: number; prompt: string }> = [];
  const deps: GnmLabDeps = {
    labDir,
    tunnelFile,
    fetchFn: mockFetch,
    loadStoreFn: () => makeMockStore(),
    getSettingsFn: () => ({} as ProviderSettings),
    loadImageBufferFn: async () => TINY_PNG_BUF,
    generateImageFn: async (params) => {
      genCalls.push({ refCount: params.referenceUrls?.length || 0, prompt: params.prompt });
      return {
        imageUrl: `/media/gen-${genCalls.length}.png`,
        modelLabel: 'mock-image-model',
        aspectRatio: params.aspectRatio,
      };
    },
  };

  try {
    // 1. Fit identities for both personas
    const profXt = await fitPersonaGnmIdentity({ personaId: 'p-xt', quality: 'fast' }, deps);
    assert.equal(profXt.personaName, '小甜甜');
    assert.equal(profXt.hasIdentityVector, true);
    assert.equal(fs.existsSync(path.join(labDir, profXt.objUrl.replace('/gnm-lab-media/', ''))), true);

    await fitPersonaGnmIdentity({ personaId: 'p-sy', quality: 'fast' }, deps);

    // 2. Tab 1: Director 3D Prior + A/B realistic generation
    const directorRender = await renderGnmPriorView(
      { mode: 'director', personaId: 'p-xt', yawDeg: 30, expressionPreset: 'HAPPY', includeObj: true },
      deps
    );
    assert.match(directorRender.depthUrl, /^\/gnm-lab-media\/renders\/.+\.png$/);
    const shotUpdated = await generateRealisticFromGnmPrior(
      { renderId: directorRender.id, sceneNote: '午后咖啡馆', includeBaseline: true },
      deps
    );
    assert.equal(shotUpdated.generatedShots?.guidedImageUrl, '/media/gen-1.png');
    assert.equal(shotUpdated.generatedShots?.baselineImageUrl, '/media/gen-2.png');
    assert.equal(genCalls[0]?.refCount, 3); // Face master + Clay + Depth
    assert.equal(genCalls[1]?.refCount, 1); // Baseline: Face master only

    // 3. Tab 2: 3D Blend & Random Original Bone
    const blendRender = await renderGnmPriorView(
      { mode: 'blend', personaId: 'p-xt', personaIdB: 'p-sy', blendWeight: 0.4, includeObj: true },
      deps
    );
    const blendShot = await generateRealisticFromGnmPrior({ renderId: blendRender.id }, deps);
    assert.equal(blendShot.generatedShots?.guidedImageUrl, '/media/gen-3.png');
    assert.equal(genCalls[2]?.refCount, 4); // Face A + Face B + Clay + Depth

    const randomRender = await renderGnmPriorView(
      { mode: 'random', gender: 'FEMALE', ethnicity: 'ASIAN', seed: 1234 },
      deps
    );
    const randomShot = await generateRealisticFromGnmPrior({ renderId: randomRender.id }, deps);
    assert.equal(randomShot.generatedShots?.guidedImageUrl, '/media/gen-4.png');
    assert.equal(genCalls[3]?.refCount, 2); // Clay + Depth only

    // 4. Tab 3: Video performance transfer + OpenXR
    const transfer = await runGnmVideoTransfer(
      { targetPersonaId: 'p-xt', sampleVideoId: 'video/set_01/clip_01.mp4', maxFrames: 18 },
      deps
    );
    assert.equal(transfer.frameCount, 18);
    assert.deepEqual(transfer.poseSummary.yawRange, [-12.5, 18.2]);
    assert.equal(
      fs.existsSync(path.join(labDir, transfer.openxrJsonUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    // 5. Tab 4: Batch pose & expression checkup
    const analysis = await runGnmPoseAnalysis({ personaId: 'p-xt', maxImages: 4 }, deps);
    assert.equal(analysis.items.length, 2); // face-master + shot-1
    assert.equal(analysis.items[0]?.detected, true);
    assert.ok(analysis.items[0]?.tags?.includes('右侧脸 28°'));

    // 6. Overview hides raw 253-D vector array while exposing all persisted records
    const overview = await getGnmLabOverview(deps);
    assert.equal(overview.health.reachable, true);
    assert.equal(overview.identities['p-xt']?.hasIdentityVector, true);
    assert.equal('identity' in (overview.identities['p-xt'] as Record<string, unknown>), false);
    assert.equal(overview.priorRenders.length, 3);
    assert.equal(overview.videoTransfers.length, 1);
    assert.equal(overview.poseAnalyses.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GNM 3D 导演棚门禁 4：静默建档 + 一键 A/B 擂台 / 4 连拍 + 写入场景写真 + 3D 捏骨选角创建新数字人', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-studio-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  const tunnelFile = path.join(tmpDir, 'current_gnm_tunnel_url.txt');
  saveGnmWorkerBaseUrl('http://mock-gnm.local:8190', tunnelFile);

  const mockStore = makeMockStore();
  let fitCount = 0;

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.endsWith('/gnm/fit-identity')) {
      fitCount += 1;
      return new Response(
        JSON.stringify({
          quality: 'fast',
          identity: Array.from({ length: 253 }, () => 0.05 * fitCount),
          expression: Array.from({ length: 383 }, () => 0),
          rotations: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]],
          translation: [0, 0, 0.65],
          poseDeg: { yaw: 1.0, pitch: 0.0, roll: 0.0 },
          vertexCount: 17821,
          overlayPngBase64: TINY_PNG_B64,
          landmarksPngBase64: TINY_PNG_B64,
          canonicalClayPngBase64: TINY_PNG_B64,
          canonicalDepthPngBase64: TINY_PNG_B64,
          objText: 'v 0 0 0\nf 1 1 1\n',
          openxr: { top: [], weights68: Array(68).fill(0) },
          timingSec: 2.1,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/gnm/render-prior')) {
      return new Response(
        JSON.stringify({
          clayPngBase64: TINY_PNG_B64,
          depthPngBase64: TINY_PNG_B64,
          normalPngBase64: TINY_PNG_B64,
          effectiveIdentity: Array.from({ length: 253 }, () => 0.1),
          openxr: { top: [], weights68: Array(68).fill(0) },
          objText: body.includeObj ? 'v 0 0 0\nf 1 1 1\n' : undefined,
          timingSec: 0.3,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected mock URL: ${url}`);
  }) as typeof fetch;

  let imgSeq = 0;
  const deps: GnmLabDeps = {
    labDir,
    tunnelFile,
    fetchFn: mockFetch,
    loadStoreFn: () => mockStore,
    mutateStoreFn: (mutator) => mutator(mockStore),
    getSettingsFn: () => ({} as ProviderSettings),
    loadImageBufferFn: async () => TINY_PNG_BUF,
    generateImageFn: async (params) => {
      imgSeq += 1;
      return {
        imageUrl: `/media/studio-${imgSeq}.png`,
        modelLabel: 'mock-sunburst',
        aspectRatio: params.aspectRatio,
      };
    },
  };

  try {
    // 1. A/B 擂台：无需提前手动建档，自动静默建档 + 并行输出 guided & baseline
    const abPack = await runGnmStudioPack(
      { personaId: 'p-xt', packType: 'ab-arena', sceneNote: '午后咖啡馆' },
      deps
    );
    assert.equal(fitCount, 1, '首次应静默自动建档一次');
    assert.equal(abPack.shots.length, 1);
    assert.ok(abPack.shots[0]?.guidedImageUrl);
    assert.ok(abPack.shots[0]?.baselineImageUrl);

    // 2. 小红书 4 连拍：直接复用已缓存 3D 骨相（不重复建档）+ 一次出 4 张
    const xhsPack = await runGnmStudioPack(
      { personaId: 'p-xt', packType: 'xhs-4shot', sceneNote: '街角夕阳' },
      deps
    );
    assert.equal(fitCount, 1, '第二次应复用已缓存 3D 骨相，不再重复建档');
    assert.equal(xhsPack.shots.length, 4);

    // 3. 一键存入正式「场景写真」
    const { shoot, pack: savedPack } = saveGnmPackToPhotoShoot({ packId: xhsPack.id }, deps);
    assert.equal(shoot.personaId, 'p-xt');
    assert.equal(shoot.candidates.length, 4);
    assert.equal(savedPack.savedShootId, shoot.id);
    assert.equal(mockStore.photoShoots?.[0]?.id, shoot.id);

    // 4. 3D 捏骨选角（双角色融脸自动静默为角色 B 建档 + 一次出 3:4 写实定妆照）
    const castingBlend = await runGnmCastingShot(
      { mode: 'blend', personaIdA: 'p-xt', personaIdB: 'p-sy', blendWeight: 0.4 },
      deps
    );
    assert.equal(fitCount, 2, '应自动为未建档的角色 B 静默建档');
    assert.ok(castingBlend.portraitImageUrl.startsWith('/media/studio-'));
    assert.ok(castingBlend.objUrl);

    // 5. 一键创建为全新数字人（自动锁脸）
    const { persona: createdPersona } = applyGnmCastingToPersona(
      { castingId: castingBlend.id, action: 'create_new', newPersonaName: '林浅' },
      deps
    );
    assert.equal(createdPersona.name, '林浅');
    assert.equal(createdPersona.coverImageUrl, castingBlend.portraitImageUrl);
    assert.equal(mockStore.personas[0]?.id, createdPersona.id);

    // 6. 原创防撞脸随机选角 + 替换现有角色锁脸母版
    const castingRandom = await runGnmCastingShot(
      { mode: 'random', gender: 'FEMALE', ethnicity: 'ASIAN', seed: 8888 },
      deps
    );
    const { persona: updatedXt } = applyGnmCastingToPersona(
      { castingId: castingRandom.id, action: 'replace_current', personaId: 'p-xt' },
      deps
    );
    assert.equal(updatedXt.coverImageUrl, castingRandom.portraitImageUrl);
    assert.equal(updatedXt.variants[0]?.committedImageUrl, castingRandom.portraitImageUrl);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GNM 实验产品 A / B / C 门禁 5：爆款偷神态 + 表情包贴纸海报 + 3D 三视角魔镜沟通卡全链路', async () => {
  // 1. 校验 gnm-lab-products.md 外带模板动态加载（零硬编码）
  const stealPrompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-pose-steal-shoot',
    slots: { YAW_DEG: '32', PITCH_DEG: '-4', ROLL_DEG: '3', SCENE_NOTE: '街角夕阳' },
  });
  assert.match(stealPrompt, /yaw 32°/);
  const mirrorPrompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-mirror-3view',
    slots: {
      VIEW_LABEL: '右侧颜 45°',
      YAW_DEG: '45',
      PITCH_DEG: '-2',
      CATEGORY_LABEL: '发型定制',
      TRYON_INSTRUCTION: '法式八字刘海',
    },
  });
  assert.match(mirrorPrompt, /法式八字刘海/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-abc-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  const tunnelFile = path.join(tmpDir, 'current_gnm_tunnel_url.txt');
  saveGnmWorkerBaseUrl('http://mock-gnm.local:8190', tunnelFile);

  const mockStore = makeMockStore();
  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/gnm/fit-identity')) {
      return new Response(
        JSON.stringify({
          quality: 'fast',
          identity: Array.from({ length: 253 }, () => 0.02),
          expression: Array.from({ length: 383 }, () => 0),
          rotations: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]],
          translation: [0, 0, 0.65],
          poseDeg: { yaw: 1.5, pitch: -0.5, roll: 0.2 },
          vertexCount: 17821,
          faceMetrics: {
            faceShape: '精致心形/瓜子脸',
            profileLabel: '流畅自然东亚侧颜',
            faceAspectRatio: 1.34,
            jawTaperRatio: 0.7,
            profileDepthRatio: 0.51,
            recommendedHairstyles: ['法式八字刘海长卷发', '轻盈层次锁骨发'],
            avoidHairstyles: ['贴头皮中分直发'],
            summary: '3D 头骨测算：精致心形/瓜子脸。',
          },
          overlayPngBase64: TINY_PNG_B64,
          landmarksPngBase64: TINY_PNG_B64,
          canonicalClayPngBase64: TINY_PNG_B64,
          canonicalDepthPngBase64: TINY_PNG_B64,
          objText: 'v 0 0 0\nf 1 1 1\n',
          openxr: { top: [], weights68: Array(68).fill(0) },
          timingSec: 2.2,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/gnm/transfer-pose')) {
      return new Response(
        JSON.stringify({
          poseDeg: { yaw: 34.2, pitch: -5.1, roll: 3.4 },
          tags: ['右侧脸 34°', '平视机位', '明显微笑'],
          openxr: { top: [{ index: 38, label: '微笑', value: 0.72 }], weights68: Array(68).fill(0) },
          clayPngBase64: TINY_PNG_B64,
          depthPngBase64: TINY_PNG_B64,
          normalPngBase64: TINY_PNG_B64,
          timingSec: 1.8,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/gnm/render-prior')) {
      return new Response(
        JSON.stringify({
          clayPngBase64: TINY_PNG_B64,
          depthPngBase64: TINY_PNG_B64,
          normalPngBase64: TINY_PNG_B64,
          effectiveIdentity: Array.from({ length: 253 }, () => 0.02),
          openxr: { top: [], weights68: Array(68).fill(0) },
          timingSec: 0.28,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected mock URL: ${url}`);
  }) as typeof fetch;

  let seq = 0;
  const deps: GnmLabDeps = {
    labDir,
    tunnelFile,
    fetchFn: mockFetch,
    loadStoreFn: () => mockStore,
    mutateStoreFn: (mutator) => mutator(mockStore),
    getSettingsFn: () => ({} as ProviderSettings),
    loadImageBufferFn: async () => TINY_PNG_BUF,
    generateImageFn: async (params) => {
      seq += 1;
      return {
        imageUrl: `/media/abc-${seq}.png`,
        modelLabel: 'mock-sunburst',
        aspectRatio: params.aspectRatio,
      };
    },
  };

  try {
    // 产品 C：爆款图偷机位 & 偷表情 + 存入场景写真
    const steal = await runGnmPoseStealShoot(
      {
        personaId: 'p-xt',
        referenceImageDataUrl: `data:image/png;base64,${TINY_PNG_B64}`,
        sceneNote: '午后咖啡馆',
      },
      deps
    );
    assert.equal(steal.stolenPoseDeg.yaw, 34.2);
    assert.ok(steal.stolenTags.includes('右侧脸 34°'));
    const { shoot: stealShoot } = savePoseStealToPhotoShoot(steal.id, deps);
    assert.equal(stealShoot.personaId, 'p-xt');
    assert.equal(stealShoot.candidates.length, 1);

    // 产品 A：表情包工厂（支持上传自拍 + 4 枚贴纸 + 合成炫耀海报 PNG 落盘）
    const stickerPack = await runGnmStickerPack(
      {
        selfieDataUrl: `data:image/png;base64,${TINY_PNG_B64}`,
        subjectName: '打工人小王',
        scriptId: 'office',
        styleId: 'film-anime',
        count: 4,
      },
      deps
    );
    assert.equal(stickerPack.items.length, 4);
    assert.match(stickerPack.posterUrl, /^\/gnm-lab-media\/stickers\/.+-poster\.png$/);
    assert.equal(
      fs.existsSync(path.join(labDir, stickerPack.posterUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    // 产品 B：3D 多角度魔镜（正面/左30°/右45° 三视角 + 3D 骨相诊断 + 托尼沟通卡落盘）
    const mirror = await runGnmMirrorSession(
      {
        personaId: 'p-xt',
        category: 'hairstyle',
        presetId: 'french-bangs-wave',
        customNote: '刘海轻薄一些',
      },
      deps
    );
    assert.deepEqual(
      mirror.views.map((v) => v.angleKey),
      ['front', 'left30', 'right45']
    );
    assert.equal(mirror.faceMetrics.faceShape, '精致心形/瓜子脸');
    assert.match(mirror.tonyCardUrl, /^\/gnm-lab-media\/mirror\/.+-tony-card\.png$/);
    assert.equal(
      fs.existsSync(path.join(labDir, mirror.tonyCardUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    // 概览查询正常
    const prodOv = getGnmProductsOverview(deps);
    assert.equal(prodOv.poseSteals.length, 1);
    assert.equal(prodOv.stickerPacks.length, 1);
    assert.equal(prodOv.mirrorSessions.length, 1);
    assert.equal(prodOv.catalogs.stickerScripts.length, 4);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
