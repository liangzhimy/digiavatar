import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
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
  deleteGnmStickerPack,
  getGnmProductsOverview,
  getGnmStickerPackJob,
  regenerateGnmStickerItem,
  renderStickerCardPng,
  renderStickerPosterPng,
  runGnmMirrorSession,
  runGnmPoseStealShoot,
  runGnmStickerPack,
  savePoseStealToPhotoShoot,
  startGnmStickerPackJob,
  suggestDecalForMood,
  updateGnmStickerItem,
  updateGnmStickerPoster,
  type StickerCaptionStyle,
  type StickerCutoutShape,
  type StickerDecalId,
  type StickerPosterTheme,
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

test('GNM 表情包工厂 V2 门禁：真透明白边抠图 + 6花字实时精修 + 4海报皮肤 + 单枚重拍 + 流式任务 + 删除', async () => {
  // 1. 构造 256x256 纯白棚拍底 + 居中人像轮廓合成图，验证真透明 RGBA 异形白边抠图
  const syntheticPortraitSvg = Buffer.from(
    `<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg">
      <rect width="256" height="256" fill="#FFFFFF"/>
      <ellipse cx="128" cy="112" rx="54" ry="64" fill="#F2C6A0"/>
      <path d="M74 102 C74 52 182 52 182 102 C174 72 82 72 74 102 Z" fill="#2E231D"/>
      <ellipse cx="128" cy="202" rx="70" ry="38" fill="#3B6EA5"/>
    </svg>`
  );
  const portraitBuf = await sharp(syntheticPortraitSvg).png().toBuffer();

  const dieCutPng = await renderStickerCardPng(portraitBuf, '下班狂喜！', {
    cutoutShape: 'die-cut',
    captionStyle: 'meme-pop',
    decal: 'sparkle',
    textPosition: 'bottom',
    textSize: 'normal',
  });
  const dieCutMeta = await sharp(dieCutPng).metadata();
  assert.equal(dieCutMeta.width, 512);
  assert.equal(dieCutMeta.height, 512);
  assert.equal(dieCutMeta.channels, 4);

  const { data: rgba } = await sharp(dieCutPng).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const alphaAt = (x: number, y: number) => rgba[(y * 512 + x) * 4 + 3]!;
  // 四角必须真正透明 (alpha === 0)，中心人物必须完全不透明 (alpha === 255)
  assert.equal(alphaAt(0, 0), 0, '左上角必须为真透明');
  assert.equal(alphaAt(511, 0), 0, '右上角必须为真透明');
  assert.equal(alphaAt(0, 511), 0, '左下角必须为真透明');
  assert.equal(alphaAt(511, 511), 0, '右下角必须为真透明');
  assert.equal(alphaAt(256, 256), 255, '居中人物主体必须完全不透明');

  // 2. 验证 6 种花字样式 + 3 种外框形态 + 全部 9 种贴纸装饰均稳定输出 512x512 PNG
  const allCaptionStyles: StickerCaptionStyle[] = [
    'meme-pop',
    'candy-bubble',
    'ink-pill',
    'cinema-sub',
    'stamp-bold',
    'clean-none',
  ];
  for (const captionStyle of allCaptionStyles) {
    const buf = await renderStickerCardPng(portraitBuf, '已老实求放过', {
      cutoutShape: 'die-cut',
      captionStyle,
      decal: 'none',
      textPosition: captionStyle === 'candy-bubble' ? 'top' : 'bottom',
      textSize: captionStyle === 'meme-pop' ? 'large' : 'normal',
    });
    const m = await sharp(buf).metadata();
    assert.equal(m.width, 512);
    assert.equal(m.height, 512);
  }

  const allShapes: StickerCutoutShape[] = ['die-cut', 'rounded-card', 'polaroid'];
  for (const cutoutShape of allShapes) {
    const buf = await renderStickerCardPng(portraitBuf, '测试形态', {
      cutoutShape,
      captionStyle: 'ink-pill',
      decal: 'heart',
    });
    const m = await sharp(buf).metadata();
    assert.equal(m.width, 512);
    assert.equal(m.height, 512);
  }

  const allDecals: StickerDecalId[] = [
    'none',
    'sparkle',
    'anger',
    'sweat',
    'heart',
    'fire',
    'question',
    'music',
    'clover',
  ];
  for (const decal of allDecals) {
    const buf = await renderStickerCardPng(portraitBuf, '贴纸测试', {
      cutoutShape: 'die-cut',
      captionStyle: 'meme-pop',
      decal,
    });
    assert.ok(buf.length > 500, `decal=${decal} 应渲染有效 PNG`);
  }

  // 验证情绪自动贴纸推荐
  assert.equal(suggestDecalForMood('SMILE_WIDE', '恭喜发财！'), 'clover');
  assert.equal(suggestDecalForMood('CORNERS_DOWN', '已老实'), 'sweat');
  assert.equal(suggestDecalForMood('DISGUST', '避雷'), 'anger');
  assert.equal(suggestDecalForMood('SURPRISE', '震惊'), 'question');
  assert.equal(suggestDecalForMood('PUCKER', '贴贴'), 'heart');

  // 3. 验证 4 种海报皮肤均有效渲染，且 xhs-cover 为 3:4 竖版 (height > width)
  const sample4 = [dieCutPng, dieCutPng, dieCutPng, dieCutPng];
  const allThemes: StickerPosterTheme[] = ['cream-journal', 'wechat-pop', 'dark-neon', 'xhs-cover'];
  for (const theme of allThemes) {
    const posterBuf = await renderStickerPosterPng(sample4, '小甜甜 · 打工人精神状态', '测试副标题', theme);
    const pm = await sharp(posterBuf).metadata();
    assert.ok((pm.width || 0) >= 600 && (pm.height || 0) >= 600, `theme=${theme} 应输出高清海报`);
    if (theme === 'xhs-cover') {
      assert.ok((pm.height || 0) > (pm.width || 0), 'xhs-cover 4枚海报必须为竖版 (height > width)');
      assert.equal(pm.width, 900);
      assert.equal(pm.height, 1200);
    }
  }
  const xhs8 = await renderStickerPosterPng([...sample4, ...sample4], '8枚合集', '全套测试', 'xhs-cover');
  const xhs8Meta = await sharp(xhs8).metadata();
  assert.equal(xhs8Meta.width, 1080);
  assert.equal(xhs8Meta.height, 1440);

  // 4. 端到端测试：流式任务启动与轮询 + 0 GPU 实时精修 + 海报换肤 + 单枚重拍 + 删除套装
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-stk-v2-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  const tunnelFile = path.join(tmpDir, 'current_gnm_tunnel_url.txt');
  saveGnmWorkerBaseUrl('http://mock-gnm.local:8190', tunnelFile);

  const mockStore = makeMockStore();
  let renderPriorCount = 0;
  let genCount = 0;

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/gnm/fit-identity')) {
      return new Response(
        JSON.stringify({
          quality: 'fast',
          identity: Array.from({ length: 253 }, () => 0.03),
          expression: Array.from({ length: 383 }, () => 0),
          rotations: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]],
          translation: [0, 0, 0.65],
          poseDeg: { yaw: 0, pitch: 0, roll: 0 },
          vertexCount: 17821,
          overlayPngBase64: TINY_PNG_B64,
          landmarksPngBase64: TINY_PNG_B64,
          canonicalClayPngBase64: TINY_PNG_B64,
          canonicalDepthPngBase64: TINY_PNG_B64,
          objText: 'v 0 0 0\nf 1 1 1\n',
          openxr: { top: [], weights68: Array(68).fill(0) },
          timingSec: 1.5,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/gnm/render-prior')) {
      renderPriorCount += 1;
      return new Response(
        JSON.stringify({
          clayPngBase64: TINY_PNG_B64,
          depthPngBase64: TINY_PNG_B64,
          normalPngBase64: TINY_PNG_B64,
          effectiveIdentity: Array.from({ length: 253 }, () => 0.03),
          openxr: { top: [], weights68: Array(68).fill(0) },
          timingSec: 0.25,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected mock URL: ${url}`);
  }) as typeof fetch;

  const deps: GnmLabDeps = {
    labDir,
    tunnelFile,
    fetchFn: mockFetch,
    loadStoreFn: () => mockStore,
    mutateStoreFn: (mutator) => mutator(mockStore),
    getSettingsFn: () => ({} as ProviderSettings),
    loadImageBufferFn: async () => portraitBuf,
    generateImageFn: async (params) => {
      genCount += 1;
      return {
        imageUrl: `/media/stk-v2-${genCount}.png`,
        modelLabel: 'mock-sunburst-v2',
        aspectRatio: params.aspectRatio,
      };
    },
  };

  try {
    // 4a. 启动流式任务并轮询至完成
    const startedJob = startGnmStickerPackJob(
      {
        personaId: 'p-xt',
        scriptId: 'office',
        styleId: 'realistic',
        count: 4,
        customCaptions: ['自定义早安', '', '吃瓜暗中观察'],
        styleConfig: { cutoutShape: 'die-cut', captionStyle: 'meme-pop' },
        posterTheme: 'wechat-pop',
      },
      deps
    );
    assert.ok(startedJob.jobId.startsWith('stkjob-'));

    let finalJob = getGnmStickerPackJob(startedJob.jobId);
    for (let wait = 0; wait < 100 && finalJob?.status === 'running'; wait += 1) {
      await new Promise((r) => setTimeout(r, 25));
      finalJob = getGnmStickerPackJob(startedJob.jobId);
    }
    assert.equal(finalJob?.status, 'completed', `任务应成功完成，实际错误: ${finalJob?.error}`);
    assert.equal(finalJob?.phase, 'done');
    assert.equal(finalJob?.completedMolds, 4);
    assert.equal(finalJob?.completedItems, 4);
    assert.ok(finalJob?.pack);
    const pack = finalJob.pack!;
    assert.equal(pack.items.length, 4);
    assert.equal(pack.items[0]?.caption, '自定义早安');
    assert.equal(pack.items[1]?.caption, '已老实 求放过');
    assert.equal(pack.items[2]?.caption, '吃瓜暗中观察');
    assert.equal(pack.posterTheme, 'wechat-pop');
    assert.ok(pack.items[0]?.expressionPreset, '应记录 expressionPreset 供单枚重拍复用');
    assert.ok(pack.items[0]?.styleConfig?.decal && pack.items[0].styleConfig.decal !== 'none');
    assert.equal(genCount, 4);
    assert.equal(renderPriorCount, 4);

    // 4b. 0 GPU 实时精修文案并全套应用新花字风格
    const genCountBeforeEdit = genCount;
    const oldStickerUrl0 = pack.items[0]!.stickerUrl;
    const oldPosterUrl = pack.posterUrl;
    const edited = await updateGnmStickerItem(
      {
        packId: pack.id,
        itemId: pack.items[0]!.id,
        caption: '打工人绝不认输',
        styleConfig: {
          captionStyle: 'candy-bubble',
          cutoutShape: 'polaroid',
          decal: 'fire',
          textSize: 'large',
        },
        applyStyleToAll: true,
      },
      deps
    );
    assert.equal(genCount, genCountBeforeEdit, '实时精修必须 0 次生图 GPU 调用');
    assert.equal(edited.item.caption, '打工人绝不认输');
    assert.notEqual(edited.item.stickerUrl, oldStickerUrl0, '应生成新 revision 文件名防止缓存');
    assert.notEqual(edited.pack.posterUrl, oldPosterUrl, '海报应同步刷新为新 revision');
    assert.equal(edited.pack.items.every((it) => it.styleConfig?.captionStyle === 'candy-bubble'), true);
    assert.equal(
      fs.existsSync(path.join(labDir, edited.item.stickerUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    // 4c. 0 GPU 切换海报皮肤为 dark-neon
    const posterBeforeTheme = edited.pack.posterUrl;
    const themed = await updateGnmStickerPoster(
      {
        packId: pack.id,
        posterTheme: 'dark-neon',
        titleOverride: '深夜加班实录',
      },
      deps
    );
    assert.equal(genCount, genCountBeforeEdit, '切换海报皮肤必须 0 次生图调用');
    assert.equal(themed.pack.posterTheme, 'dark-neon');
    assert.equal(themed.pack.scriptTitle, '深夜加班实录');
    assert.notEqual(themed.pack.posterUrl, posterBeforeTheme);
    assert.equal(
      fs.existsSync(path.join(labDir, themed.pack.posterUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    // 4d. 单枚重拍：只调用 1 次生图 + 1 次 render-prior，仅替换第 2 枚，其它枚 rawImageUrl 保持不变
    const raw0Before = themed.pack.items[0]!.rawImageUrl;
    const raw1Before = themed.pack.items[1]!.rawImageUrl;
    const regen = await regenerateGnmStickerItem(
      {
        packId: pack.id,
        itemId: themed.pack.items[1]!.id,
        caption: '重新拍的委屈',
        expressionPreset: 'SURPRISE',
        yawDeg: 18,
        pitchDeg: -6,
        rollDeg: 5,
      },
      deps
    );
    assert.equal(genCount, genCountBeforeEdit + 1, '单枚重拍必须且仅调用 1 次 generateImageFn');
    assert.equal(renderPriorCount, 5, '单枚重拍必须且仅调用 1 次 render-prior');
    assert.equal(regen.item.caption, '重新拍的委屈');
    assert.equal(regen.item.expressionPreset, 'SURPRISE');
    assert.equal(regen.item.yawDeg, 18);
    assert.notEqual(regen.item.rawImageUrl, raw1Before, '目标槽位应更新为新原图');
    assert.equal(regen.pack.items[0]!.rawImageUrl, raw0Before, '其他槽位原图不得被改动');
    assert.equal(
      fs.existsSync(path.join(labDir, regen.pack.posterUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    // 4e. 删除表情包套装
    const delRes = deleteGnmStickerPack(pack.id, deps);
    assert.deepEqual(delRes, { ok: true, packId: pack.id });
    assert.equal(getGnmProductsOverview(deps).stickerPacks.length, 0);
    assert.throws(() => deleteGnmStickerPack(pack.id, deps), /未找到/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
