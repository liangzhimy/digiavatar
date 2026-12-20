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
  appendGnmStickerItems,
  batchGenerateGnmStickerGifs,
  deleteGnmStickerItem,
  deleteGnmStickerPack,
  generateGnmStickerComboGif,
  generateGnmStickerItemGif,
  generateGnmStickerPackGif,
  getGnmProductsOverview,
  getGnmStickerPackJob,
  listPublicCameraAngles,
  listPublicExpressionPresets,
  planCustomStickerScript,
  regenerateGnmStickerItem,
  renderAnimatedStickerGif,
  renderComboExpressionGif,
  renderStickerCardPng,
  renderStickerPosterPng,
  reorderGnmStickerItems,
  rewriteGnmStickerPackCaptions,
  runGnmMirrorSession,
  runGnmPoseStealShoot,
  runGnmStickerPack,
  savePoseStealToPhotoShoot,
  saveStickerPackToPhotoShoot,
  startGnmStickerPackJob,
  stealMemeToSticker,
  STICKER_CAPTION_REWRITE_THEMES,
  STICKER_GIF_MOTIONS,
  STICKER_SCRIPTS,
  STICKER_STYLES,
  suggestDecalForMood,
  suggestGifMotionForMood,
  suggestStickerCaptions,
  toggleGnmStickerItemFavorite,
  updateGnmStickerItem,
  updateGnmStickerPoster,
  type BuiltinGnmStickerScriptId,
  type StickerCaptionStyle,
  type StickerComboGifRhythm,
  type StickerCutoutShape,
  type StickerDecalId,
  type StickerGifMotion,
  type StickerPosterTheme,
} from '../gnmLab/gnmProductsService.js';
import { GNM_ALLOWED_EXPRESSIONS } from '../gnmLab/stickerScriptPlanner.js';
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

    // 概览查询正常（10 款内置剧本：7 单人 + 3 双人 + 7 画风 + 10 款 GIF 动效）
    const prodOv = getGnmProductsOverview(deps);
    assert.equal(prodOv.poseSteals.length, 1);
    assert.equal(prodOv.stickerPacks.length, 1);
    assert.equal(prodOv.mirrorSessions.length, 1);
    assert.equal(prodOv.catalogs.stickerScripts.length, 10);
    const scriptIds = new Set(prodOv.catalogs.stickerScripts.map((s) => s.id));
    for (const id of [
      'office',
      'romance',
      'blogger',
      'festival',
      'gossip',
      'unhinged',
      'livestream',
      'duo-couple',
      'duo-bestie',
      'duo-office',
    ]) {
      assert.equal(scriptIds.has(id as never), true, `内置剧本目录应包含 ${id}`);
    }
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

test('GNM 表情包工厂 Iter2 门禁：AI剧本策划师 + 2款新画风Overlay + 6动效单枚GIF与合集变脸GIF', async () => {
  // 1. 校验 2 款新画风 + AI 剧本策划师 Overlay .md 全部从磁盘动态加载
  const crayonPrompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-sticker-crayon-doodle',
    slots: {
      YAW_DEG: '-18',
      PITCH_DEG: '4',
      ROLL_DEG: '6',
      EXPRESSION_DESC: 'warm cozy crayon smile',
      CAPTION_TEXT: '贴贴求抱抱',
    },
  });
  assert.match(crayonPrompt, /#FFFFFF/);
  assert.match(crayonPrompt, /crayon/i);
  assert.match(crayonPrompt, /yaw -18°/);

  const pixelPrompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-sticker-retro-pixel',
    slots: {
      YAW_DEG: '22',
      PITCH_DEG: '-5',
      ROLL_DEG: '-4',
      EXPRESSION_DESC: 'retro arcade wink grin',
      CAPTION_TEXT: '已通关！',
    },
  });
  assert.match(pixelPrompt, /pixel-art/i);
  assert.match(pixelPrompt, /#FFFFFF/);
  assert.match(pixelPrompt, /yaw 22°/);

  const plannerPrompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-sticker-script-planner',
    slots: {
      IDEA: '猫奴吸猫日常',
      COUNT: '4',
      PERSONA_CONTEXT: '小甜甜',
      ALLOWED_EXPRESSIONS: GNM_ALLOWED_EXPRESSIONS.join(', '),
      ALLOWED_DECALS: 'none, sparkle, heart',
    },
  });
  assert.match(plannerPrompt, /猫奴吸猫日常/);
  assert.match(plannerPrompt, /SMILE_WIDE/);

  // 2. 校验 AI 剧本策划师：LLM 模式（含非法角度与枚举清洗）+ 无密钥 Fallback 模式
  const allowedExprSet = new Set<string>(GNM_ALLOWED_EXPRESSIONS);
  const llmPlan = await planCustomStickerScript(
    { idea: '打工人周末咖啡探店', count: 4, personaId: 'p-xt' },
    {
      loadStoreFn: () => makeMockStore(),
      llmCallFn: async (renderedPrompt) => {
        assert.match(renderedPrompt, /小甜甜/, '绑定 personaId 时应注入人设上下文');
        return [
          '```json',
          JSON.stringify({
            title: '周末咖啡探店实录',
            subtitle: '早C续命与甜品狂喜',
            slots: [
              {
                caption: '早C续命成功',
                moodLabel: '元气绽放',
                exprDesc: 'bright energized morning smile',
                expressionPreset: 'SMILE_WIDE',
                yawDeg: 18,
                pitchDeg: -6,
                rollDeg: 5,
                expressionIntensity: 1.05,
                decal: 'sparkle',
              },
              {
                caption: '这杯绝了！',
                moodLabel: '惊艳睁眼',
                exprDesc: 'wide-eyed impressed reaction',
                expressionPreset: 'TOTALLY_INVALID_PRESET',
                yawDeg: 999,
                pitchDeg: -99,
                rollDeg: 80,
                expressionIntensity: 9.9,
                decal: 'invalid-decal',
              },
              {
                caption: '减肥明天再说',
                moodLabel: '调皮吐舌',
                exprDesc: 'cheeky playful tongue peek',
                expressionPreset: 'TONGUE_CENTER',
                yawDeg: -22,
                pitchDeg: 4,
                rollDeg: -8,
                expressionIntensity: 0.95,
                decal: 'music',
              },
              {
                caption: '再来一杯！',
                moodLabel: '俏皮眨眼',
                exprDesc: 'cheerful playful wink',
                expressionPreset: 'WINK_LEFT',
                yawDeg: -16,
                pitchDeg: 2,
                rollDeg: 6,
                expressionIntensity: 1.0,
                decal: 'fire',
              },
            ],
          }),
          '```',
        ].join('\n');
      },
    }
  );
  assert.equal(llmPlan.source, 'llm');
  assert.equal(llmPlan.title, '周末咖啡探店实录');
  assert.equal(llmPlan.slots.length, 4);
  assert.equal(allowedExprSet.has(llmPlan.slots[1]!.expressionPreset), true, '非法枚举应被清洗为合法 GNM 预设');
  assert.equal(llmPlan.slots[1]!.yawDeg, 35, 'yawDeg 超界应夹紧至 35');
  assert.equal(llmPlan.slots[1]!.pitchDeg, -15, 'pitchDeg 超界应夹紧至 -15');
  assert.equal(llmPlan.slots[1]!.rollDeg, 12, 'rollDeg 超界应夹紧至 12');
  assert.equal(llmPlan.slots[1]!.expressionIntensity, 1.3, 'intensity 超界应夹紧至 1.3');

  const fallbackPlan = await planCustomStickerScript(
    { idea: '猫奴铲屎官吸猫日常', count: 8 },
    {
      getSettingsFn: () =>
        ({
          agentProvider: 'openai',
          openaiApiKey: '',
          openaiBaseUrl: '',
          openaiModel: '',
          deepseekApiKey: '',
          deepseekBaseUrl: '',
          deepseekModel: '',
        }) as unknown as ProviderSettings,
    }
  );
  assert.equal(fallbackPlan.source, 'fallback');
  assert.equal(fallbackPlan.slots.length, 8);
  assert.match(fallbackPlan.title, /铲屎官|吸宠/);
  for (const slot of fallbackPlan.slots) {
    assert.equal(allowedExprSet.has(slot.expressionPreset), true);
  }

  // 3. 校验全部 6 种动效的单枚动图 GIF 均输出真多帧动画 GIF
  const syntheticPortraitSvg = Buffer.from(
    `<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg">
      <rect width="256" height="256" fill="#FFFFFF"/>
      <ellipse cx="128" cy="116" rx="56" ry="66" fill="#F2C6A0"/>
      <ellipse cx="128" cy="204" rx="72" ry="36" fill="#E07A5F"/>
    </svg>`
  );
  const portraitBuf = await sharp(syntheticPortraitSvg).png().toBuffer();
  const dieCutSticker = await renderStickerCardPng(portraitBuf, '早C续命成功', {
    cutoutShape: 'die-cut',
    captionStyle: 'meme-pop',
    decal: 'sparkle',
  });

  assert.equal(STICKER_GIF_MOTIONS.length, 10);
  const allMotions: StickerGifMotion[] = [
    'bounce',
    'wiggle',
    'shake',
    'pulse',
    'pop-in',
    'party',
    'zoom-drama',
    'headbang',
    'float-spin',
    'glitch-vibe',
  ];
  for (const motion of allMotions) {
    const gifBuf = await renderAnimatedStickerGif(dieCutSticker, motion, 240);
    const meta = await sharp(gifBuf, { animated: true }).metadata();
    assert.equal(meta.format, 'gif', `motion=${motion} 应输出标准 GIF`);
    assert.equal(meta.width, 240);
    assert.equal(meta.pageHeight, 240);
    assert.ok((meta.pages ?? 0) >= 8, `motion=${motion} 应包含 >=8 帧，实际=${meta.pages}`);
    assert.ok(gifBuf.length < 500_000, `motion=${motion} 体积应 <500KB 符合微信规范，实际=${gifBuf.length}`);
  }

  // 4. 端到端链路：AI 定制剧本 + 手绘蜡笔新画风生成套装 + 单枚动图 GIF + 合集变脸 GIF
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-stk-iter2-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  const tunnelFile = path.join(tmpDir, 'current_gnm_tunnel_url.txt');
  saveGnmWorkerBaseUrl('http://mock-gnm.local:8190', tunnelFile);

  const mockStore = makeMockStore();
  const capturedPrompts: string[] = [];
  let genSeq = 0;

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/gnm/fit-identity')) {
      return new Response(
        JSON.stringify({
          quality: 'fast',
          identity: Array.from({ length: 253 }, () => 0.04),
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
          timingSec: 1.2,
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
          effectiveIdentity: Array.from({ length: 253 }, () => 0.04),
          openxr: { top: [], weights68: Array(68).fill(0) },
          timingSec: 0.2,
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
      genSeq += 1;
      capturedPrompts.push(params.prompt);
      return {
        imageUrl: `/media/iter2-${genSeq}.png`,
        modelLabel: 'mock-iter2',
        aspectRatio: params.aspectRatio,
      };
    },
  };

  try {
    const customPack = await runGnmStickerPack(
      {
        personaId: 'p-xt',
        scriptId: 'custom',
        styleId: 'crayon-doodle',
        count: 4,
        customTitle: llmPlan.title,
        customSlots: llmPlan.slots,
      },
      deps
    );
    assert.equal(customPack.scriptId, 'custom');
    assert.equal(customPack.scriptTitle, '周末咖啡探店实录');
    assert.equal(customPack.styleId, 'crayon-doodle');
    assert.equal(customPack.styleTitle, '手绘蜡笔涂鸦');
    assert.equal(customPack.items.length, 4);
    assert.equal(customPack.items[0]?.caption, '早C续命成功');
    assert.equal(customPack.items[2]?.caption, '减肥明天再说');
    assert.match(capturedPrompts[0] || '', /crayon/i, '应动态加载 crayon-doodle 外带模板');

    // 单枚动图 GIF（0 GPU）
    const genCountBeforeGif = genSeq;
    const itemGifRes = await generateGnmStickerItemGif(
      {
        packId: customPack.id,
        itemId: customPack.items[0]!.id,
        motion: 'party',
      },
      deps
    );
    assert.equal(genSeq, genCountBeforeGif, '合成动图 GIF 必须 0 次生图调用');
    assert.match(itemGifRes.gifUrl, /^\/gnm-lab-media\/stickers\/.+-party-.+\.gif$/);
    assert.equal(itemGifRes.item.gifMotion, 'party');
    const itemGifPath = path.join(labDir, itemGifRes.gifUrl.replace('/gnm-lab-media/', ''));
    assert.equal(fs.existsSync(itemGifPath), true);
    const itemGifMeta = await sharp(fs.readFileSync(itemGifPath), { animated: true }).metadata();
    assert.equal(itemGifMeta.format, 'gif');
    assert.ok((itemGifMeta.pages ?? 0) >= 6, `单枚动图应为多帧 GIF，实际=${itemGifMeta.pages}`);

    // 合集变脸 GIF（0 GPU）
    const packGifRes = await generateGnmStickerPackGif(
      {
        packId: customPack.id,
        frameDelayMs: 640,
      },
      deps
    );
    assert.equal(genSeq, genCountBeforeGif, '合成合集 GIF 必须 0 次生图调用');
    assert.match(packGifRes.packGifUrl, /^\/gnm-lab-media\/stickers\/.+-pack-.+\.gif$/);
    assert.equal(packGifRes.pack.packGifUrl, packGifRes.packGifUrl);
    const packGifPath = path.join(labDir, packGifRes.packGifUrl.replace('/gnm-lab-media/', ''));
    assert.equal(fs.existsSync(packGifPath), true);
    const packGifMeta = await sharp(fs.readFileSync(packGifPath), { animated: true }).metadata();
    assert.equal(packGifMeta.format, 'gif');
    assert.ok((packGifMeta.pages ?? 0) >= 4, `合集变脸 GIF 应包含 >=4 帧，实际=${packGifMeta.pages}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GNM 表情包工厂 Iter3 门禁：单枚收藏持久化 + 一键存入IP素材库（含自拍包绑定）+ V1旧包一键升级自动配情绪贴纸', async () => {
  const syntheticPortraitSvg = Buffer.from(
    `<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg">
      <rect width="256" height="256" fill="#FFFFFF"/>
      <ellipse cx="128" cy="116" rx="56" ry="66" fill="#F2C6A0"/>
      <ellipse cx="128" cy="204" rx="72" ry="36" fill="#3B6EA5"/>
    </svg>`
  );
  const portraitBuf = await sharp(syntheticPortraitSvg).png().toBuffer();

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-stk-iter3-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  const tunnelFile = path.join(tmpDir, 'current_gnm_tunnel_url.txt');
  saveGnmWorkerBaseUrl('http://mock-gnm.local:8190', tunnelFile);

  const mockStore = makeMockStore();
  let genSeq = 0;

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/gnm/fit-identity')) {
      return new Response(
        JSON.stringify({
          quality: 'fast',
          identity: Array.from({ length: 253 }, () => 0.05),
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
          timingSec: 1.0,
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
          effectiveIdentity: Array.from({ length: 253 }, () => 0.05),
          openxr: { top: [], weights68: Array(68).fill(0) },
          timingSec: 0.2,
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
      genSeq += 1;
      return {
        imageUrl: `/media/iter3-${genSeq}.png`,
        modelLabel: 'mock-iter3',
        aspectRatio: params.aspectRatio,
      };
    },
  };

  try {
    // 1. 生成绑定数字人的 4 枚表情包，测试单枚收藏切换 + 持久化
    const personaPack = await runGnmStickerPack(
      {
        personaId: 'p-xt',
        scriptId: 'office',
        styleId: 'realistic',
        count: 4,
      },
      deps
    );
    const targetItemId = personaPack.items[1]!.id;

    // 默认切换：undefined -> true
    const favOn = toggleGnmStickerItemFavorite({ packId: personaPack.id, itemId: targetItemId }, deps);
    assert.equal(favOn.item.favorited, true);
    assert.equal(
      getGnmProductsOverview(deps).stickerPacks.find((p) => p.id === personaPack.id)?.items[1]?.favorited,
      true,
      '收藏状态必须持久化到 products-state.json'
    );

    // 再次切换：true -> false
    const favOff = toggleGnmStickerItemFavorite({ packId: personaPack.id, itemId: targetItemId }, deps);
    assert.equal(favOff.item.favorited, false);
    assert.equal(
      getGnmProductsOverview(deps).stickerPacks.find((p) => p.id === personaPack.id)?.items[1]?.favorited,
      false
    );

    // 显式指定 favorited: true
    const favExplicit = toggleGnmStickerItemFavorite(
      { packId: personaPack.id, itemId: targetItemId, favorited: true },
      deps
    );
    assert.equal(favExplicit.item.favorited, true);
    assert.throws(
      () => toggleGnmStickerItemFavorite({ packId: 'not-exist', itemId: targetItemId }, deps),
      /未找到/
    );
    assert.throws(
      () => toggleGnmStickerItemFavorite({ packId: personaPack.id, itemId: 'not-exist' }, deps),
      /未找到/
    );

    // 2. 一键存入 IP 素材库 / 场景写真（绑定角色包）
    const { shoot: personaShoot, pack: savedPersonaPack } = saveStickerPackToPhotoShoot(
      { packId: personaPack.id },
      deps
    );
    assert.equal(personaShoot.personaId, 'p-xt');
    assert.equal(personaShoot.personaName, '小甜甜');
    assert.equal(personaShoot.sceneId, 'gnm-sticker-pack');
    assert.equal(personaShoot.sceneName, '表情包工厂');
    assert.equal(personaShoot.aspectRatio, '1:1');
    assert.equal(personaShoot.generationStatus, 'ready');
    assert.equal(personaShoot.title, `表情包套包 · ${personaPack.subjectLabel} · ${personaPack.scriptTitle}`);
    assert.equal(personaShoot.candidates.length, 1 + personaPack.items.length, '应包含 1 张炫耀海报 + 全部贴纸');
    assert.equal(personaShoot.candidates[0]?.imageUrl, personaPack.posterUrl);
    assert.equal(personaShoot.candidates[0]?.shotTitle, `${personaPack.scriptTitle} · 炫耀海报`);
    assert.equal(personaShoot.selectedCandidateId, personaShoot.candidates[0]?.id);
    assert.equal(personaShoot.candidates[1]?.imageUrl, personaPack.items[0]?.stickerUrl);
    assert.equal(
      personaShoot.candidates[1]?.shotTitle,
      `${personaPack.items[0]!.caption} (${personaPack.items[0]!.moodLabel})`
    );
    assert.equal(savedPersonaPack.savedShootId, personaShoot.id);
    assert.equal(
      getGnmProductsOverview(deps).stickerPacks.find((p) => p.id === personaPack.id)?.savedShootId,
      personaShoot.id,
      'savedShootId 必须持久化'
    );
    assert.equal(mockStore.photoShoots?.[0]?.id, personaShoot.id);

    // 3. 自拍表情包（无 pack.personaId）使用 personaIdOverride 存入指定数字人素材库
    const selfiePack = await runGnmStickerPack(
      {
        selfieDataUrl: `data:image/png;base64,${TINY_PNG_B64}`,
        subjectName: '自拍小红',
        scriptId: 'romance',
        styleId: 'film-anime',
        count: 4,
      },
      deps
    );
    assert.equal(selfiePack.personaId, undefined);
    const { shoot: selfieShoot, pack: savedSelfiePack } = saveStickerPackToPhotoShoot(
      { packId: selfiePack.id, personaIdOverride: 'p-sy' },
      deps
    );
    assert.equal(selfieShoot.personaId, 'p-sy');
    assert.equal(selfieShoot.personaName, '沈砚秋');
    assert.equal(selfieShoot.candidates.length, 5);
    assert.equal(savedSelfiePack.savedShootId, selfieShoot.id);

    // 无数字人时应抛出友好中文提示
    const emptyStore = makeMockStore();
    emptyStore.personas = [];
    assert.throws(
      () =>
        saveStickerPackToPhotoShoot(
          { packId: selfiePack.id },
          { ...deps, loadStoreFn: () => emptyStore }
        ),
      /请先选择或创建一位数字人再存入 IP 素材库/
    );

    // 4. V1 旧包升级：删除 styleConfig 后调用 updateGnmStickerItem(applyStyleToAll: true, 无 decal) 应为每枚自动匹配情绪小贴纸
    const statePath = path.join(labDir, 'products-state.json');
    const persisted = JSON.parse(fs.readFileSync(statePath, 'utf8')) as {
      stickerPacks: Array<{ id: string; defaultStyleConfig?: unknown; items: Array<{ styleConfig?: unknown }> }>;
    };
    const legacyPack = persisted.stickerPacks.find((p) => p.id === personaPack.id)!;
    delete legacyPack.defaultStyleConfig;
    for (const it of legacyPack.items) {
      delete it.styleConfig;
    }
    fs.writeFileSync(statePath, JSON.stringify(persisted, null, 2), 'utf8');

    const upgraded = await updateGnmStickerItem(
      {
        packId: personaPack.id,
        itemId: personaPack.items[0]!.id,
        styleConfig: { cutoutShape: 'die-cut', captionStyle: 'meme-pop' },
        applyStyleToAll: true,
      },
      deps
    );
    // office 前 4 枚: 微笑面对(HAPPY->sparkle), 已老实 求放过(CORNERS_DOWN->sweat), 暗中观察(SQUINT->question), 下班狂喜！(SMILE_WIDE->fire)
    assert.equal(upgraded.pack.items[0]?.styleConfig?.decal, 'sparkle');
    assert.equal(upgraded.pack.items[1]?.styleConfig?.decal, 'sweat');
    assert.equal(upgraded.pack.items[2]?.styleConfig?.decal, 'question');
    assert.equal(upgraded.pack.items[3]?.styleConfig?.decal, 'fire');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GNM 表情包工厂 Iter4 门禁：8大戏精视角 + 32款表情图鉴 + 眼球视线 + 12枚套包 + 追加新表情 + 单枚删除', async () => {
  // 1. 校验 8 大戏精视角 & 32 款表情图鉴完整性和合法性
  const publicAngles = listPublicCameraAngles();
  assert.equal(publicAngles.length, 8, '必须提供 8 大戏精镜头视角');
  assert.equal(
    'cameraNote' in (publicAngles[0] as unknown as Record<string, unknown>),
    false,
    '公开视角列表不应泄露内部英文生图提示词'
  );

  const publicPresets = listPublicExpressionPresets();
  assert.ok(publicPresets.length >= 32, `应包含至少 32 款表情预设，实际=${publicPresets.length}`);
  const allowedExprSet = new Set<string>(GNM_ALLOWED_EXPRESSIONS);
  const usedExprs = new Set<string>();
  const usedAngles = new Set<string>();
  for (const preset of publicPresets) {
    assert.equal(
      allowedExprSet.has(preset.expressionPreset),
      true,
      `预设 ${preset.id} 使用了非法 GNM 表情枚举: ${preset.expressionPreset}`
    );
    usedExprs.add(preset.expressionPreset);
    usedAngles.add(preset.cameraAngle);
    assert.ok(preset.cameraAngleLabel.length > 0);
    assert.ok(preset.gestureProp.length > 0);
  }
  assert.equal(usedExprs.size, 21, '32 款表情图鉴应完整覆盖 GNM 全部 21 种真实 3D 表情枚举');
  assert.equal(usedAngles.size, 8, '32 款表情图鉴应完整覆盖 8 大戏精视角');

  // 2. 校验 7 大单人内置剧本（各 12 枚）+ 3 大双人内置剧本（各 8 枚），且前 4 枚均包含 4 种不同戏精视角
  const builtinIds = Object.keys(STICKER_SCRIPTS) as BuiltinGnmStickerScriptId[];
  assert.equal(builtinIds.length, 10);
  const soloIds = builtinIds.filter((id) => !STICKER_SCRIPTS[id].isDuo);
  const duoIds = builtinIds.filter((id) => Boolean(STICKER_SCRIPTS[id].isDuo));
  assert.equal(soloIds.length, 7);
  assert.equal(duoIds.length, 3);
  for (const scriptId of soloIds) {
    const script = STICKER_SCRIPTS[scriptId];
    assert.equal(script.slots.length, 12, `单人内置剧本 ${scriptId} 必须包含 12 枚槽位`);
    const first4Angles = new Set(script.slots.slice(0, 4).map((s) => s.cameraAngle));
    assert.equal(first4Angles.size, 4, `内置剧本 ${scriptId} 前 4 枚必须展示 4 种不同镜头视角`);
    const allAngles = new Set(script.slots.map((s) => s.cameraAngle));
    assert.ok(allAngles.size >= 6, `内置剧本 ${scriptId} 12 枚应涵盖至少 6 种视角`);
  }
  for (const scriptId of duoIds) {
    const script = STICKER_SCRIPTS[scriptId];
    assert.equal(script.slots.length, 8, `双人内置剧本 ${scriptId} 必须包含 8 枚槽位`);
    const first4Angles = new Set(script.slots.slice(0, 4).map((s) => s.cameraAngle));
    assert.equal(first4Angles.size, 4, `双人剧本 ${scriptId} 前 4 枚必须展示 4 种不同镜头视角`);
    for (const slot of script.slots) {
      assert.ok(slot.duoInteraction && slot.duoInteraction.length > 12, `双人剧本 ${scriptId} 槽位必须带 duoInteraction`);
    }
  }

  // 3. 校验 12 枚与 16 枚炫耀海报（含小红书 3:4 竖版封面）稳定高清渲染
  const syntheticPortraitSvg = Buffer.from(
    `<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg">
      <rect width="256" height="256" fill="#FFFFFF"/>
      <ellipse cx="128" cy="116" rx="56" ry="66" fill="#F2C6A0"/>
      <ellipse cx="128" cy="204" rx="72" ry="36" fill="#3B6EA5"/>
    </svg>`
  );
  const portraitBuf = await sharp(syntheticPortraitSvg).png().toBuffer();
  const sampleSticker = await renderStickerCardPng(portraitBuf, '吃瓜第一线', {
    cutoutShape: 'die-cut',
    captionStyle: 'meme-pop',
    decal: 'question',
  });

  const sample12 = Array.from({ length: 12 }, () => sampleSticker);
  const sample16 = Array.from({ length: 16 }, () => sampleSticker);
  for (const theme of ['cream-journal', 'wechat-pop', 'dark-neon', 'xhs-cover'] as StickerPosterTheme[]) {
    const p12 = await renderStickerPosterPng(sample12, '12枚戏精大合集', '全套 12 枚测试', theme);
    const m12 = await sharp(p12).metadata();
    assert.ok((m12.width || 0) >= 900 && (m12.height || 0) >= 800, `12枚 ${theme} 海报尺寸应合理`);
    const p16 = await renderStickerPosterPng(sample16, '16枚满配大合集', '全套 16 枚测试', theme);
    const m16 = await sharp(p16).metadata();
    assert.ok((m16.width || 0) >= 900 && (m16.height || 0) >= 1000, `16枚 ${theme} 海报尺寸应合理`);
    if (theme === 'xhs-cover') {
      assert.equal(m12.width, 1080);
      assert.equal(m12.height, 1440);
      assert.equal(m16.width, 1080);
      assert.equal(m16.height, 1440);
    }
  }

  // 4. 端到端链路：眼球视线透传 + Overlay 视角与手势槽位 + 12枚套包 + 追加2枚变6枚 + 单枚重拍换预设 + 单枚删除与最后1枚拦截
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-stk-iter4-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  const tunnelFile = path.join(tmpDir, 'current_gnm_tunnel_url.txt');
  saveGnmWorkerBaseUrl('http://mock-gnm.local:8190', tunnelFile);

  const mockStore = makeMockStore();
  const renderPriorPayloads: Array<Record<string, unknown>> = [];
  const capturedPrompts: string[] = [];
  let genSeq = 0;

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (url.endsWith('/gnm/fit-identity')) {
      return new Response(
        JSON.stringify({
          quality: 'fast',
          identity: Array.from({ length: 253 }, () => 0.06),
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
          timingSec: 1.0,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/gnm/render-prior')) {
      renderPriorPayloads.push(body);
      return new Response(
        JSON.stringify({
          clayPngBase64: TINY_PNG_B64,
          depthPngBase64: TINY_PNG_B64,
          normalPngBase64: TINY_PNG_B64,
          effectiveIdentity: Array.from({ length: 253 }, () => 0.06),
          openxr: { top: [], weights68: Array(68).fill(0) },
          timingSec: 0.2,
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
      genSeq += 1;
      capturedPrompts.push(params.prompt);
      return {
        imageUrl: `/media/iter4-${genSeq}.png`,
        modelLabel: 'mock-iter4',
        aspectRatio: params.aspectRatio,
      };
    },
  };

  try {
    // 4a. 生成 4 枚打工人套包，验证眼球视线与 4 种不同机位/手势通过 Overlay 注入
    const pack4 = await runGnmStickerPack(
      {
        personaId: 'p-xt',
        scriptId: 'office',
        styleId: 'realistic',
        angleMode: 'cinematic-mix',
        count: 4,
      },
      deps
    );
    assert.equal(pack4.items.length, 4);
    assert.equal(pack4.angleMode, 'cinematic-mix');
    // 第 2 枚（俯拍仰望）应传 eyePitchDeg: -16；第 3 枚（暗中观察）应传 eyeYawDeg: -22
    assert.equal(renderPriorPayloads[1]?.eyePitchDeg, -16, '俯拍仰望应向 GNM 透传 eyePitchDeg');
    assert.equal(renderPriorPayloads[2]?.eyeYawDeg, -22, '探头偷看应向 GNM 透传 eyeYawDeg');
    // 提示词应已注入 CAMERA_ANGLE_NOTE 和 GESTURE_PROP_NOTE（且不残留未替换占位符）
    assert.equal(capturedPrompts[1]?.includes('{{CAMERA_ANGLE_NOTE}}'), false);
    assert.equal(capturedPrompts[1]?.includes('{{GESTURE_PROP_NOTE}}'), false);
    assert.match(capturedPrompts[1] || '', /High-angle camera looking down/i);
    assert.match(capturedPrompts[1] || '', /hands clasped politely/i);
    assert.match(capturedPrompts[2] || '', /peeking-in composition/i);
    assert.equal(pack4.items[1]?.cameraAngle, 'top-down-puppy');
    assert.equal(pack4.items[2]?.cameraAngle, 'peek-corner');
    assert.equal(pack4.items[2]?.eyeYawDeg, -22);

    // 4b. 追加 2 枚来自 32 款图鉴的新表情 -> 4 枚变为 6 枚，海报同步刷新
    const oldPosterUrl = pack4.posterUrl;
    const appended = await appendGnmStickerItems(
      {
        packId: pack4.id,
        slots: [
          { presetId: 'gossip-watermelon' },
          { presetId: 'angry-eye-roll', caption: '别太离谱了' },
        ],
      },
      deps
    );
    assert.equal(appended.addedItems.length, 2);
    assert.equal(appended.pack.items.length, 6, '追加 2 枚后应变为 6 枚套包');
    assert.equal(appended.addedItems[0]?.caption, '吃瓜第一线');
    assert.equal(appended.addedItems[0]?.cameraAngle, 'prop-vibe');
    assert.equal(appended.addedItems[1]?.caption, '别太离谱了');
    assert.equal(appended.addedItems[1]?.cameraAngle, 'low-angle-boss');
    assert.equal(appended.addedItems[1]?.eyePitchDeg, -20);
    assert.notEqual(appended.pack.posterUrl, oldPosterUrl, '追加后海报 URL 应刷新');
    assert.equal(
      fs.existsSync(path.join(labDir, appended.pack.posterUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    // 校验追加数量非法（0枚或5枚）拦截
    await assert.rejects(
      () => appendGnmStickerItems({ packId: pack4.id, slots: [] }, deps),
      /单次追加需选择 1~4 枚表情/
    );
    await assert.rejects(
      () =>
        appendGnmStickerItems(
          {
            packId: pack4.id,
            slots: Array.from({ length: 5 }, () => ({ presetId: 'happy-finger-heart' })),
          },
          deps
        ),
      /单次追加需选择 1~4 枚表情/
    );

    // 4c. 单枚重拍切换为 32 款图鉴预设（含 cameraAngle / eyeYawDeg / gestureProp 更新）
    const regenTargetId = appended.pack.items[0]!.id;
    const regened = await regenerateGnmStickerItem(
      {
        packId: pack4.id,
        itemId: regenTargetId,
        presetId: 'angry-boss-glare',
      },
      deps
    );
    assert.equal(regened.item.caption, '微笑警告');
    assert.equal(regened.item.cameraAngle, 'low-angle-boss');
    assert.equal(regened.item.eyeYawDeg, -18);
    assert.equal(regened.item.eyePitchDeg, 14);

    // 4d. 删除 1 枚表情 -> 6 枚变为 5 枚，海报同步刷新
    const posterBeforeDel = regened.pack.posterUrl;
    const deletedRes = await deleteGnmStickerItem(
      { packId: pack4.id, itemId: appended.addedItems[0]!.id },
      deps
    );
    assert.equal(deletedRes.deletedItemId, appended.addedItems[0]!.id);
    assert.equal(deletedRes.pack.items.length, 5, '删除 1 枚后应剩余 5 枚');
    assert.notEqual(deletedRes.pack.posterUrl, posterBeforeDel, '删除后海报 URL 应刷新');

    // 4e. 连续删除至只剩 1 枚时，继续删除应被拦截
    for (let i = 0; i < 4; i += 1) {
      const current = getGnmProductsOverview(deps).stickerPacks.find((p) => p.id === pack4.id)!;
      await deleteGnmStickerItem({ packId: pack4.id, itemId: current.items[0]!.id }, deps);
    }
    const onlyOnePack = getGnmProductsOverview(deps).stickerPacks.find((p) => p.id === pack4.id)!;
    assert.equal(onlyOnePack.items.length, 1);
    await assert.rejects(
      () => deleteGnmStickerItem({ packId: pack4.id, itemId: onlyOnePack.items[0]!.id }, deps),
      /套包至少需要保留 1 枚表情包/
    );

    // 4f. 校验 12 枚满配内置套包生成 + overview 暴露 8 视角与 32 表情目录
    const pack12 = await runGnmStickerPack(
      {
        personaId: 'p-xt',
        scriptId: 'gossip',
        styleId: 'film-anime',
        count: 12,
      },
      deps
    );
    assert.equal(pack12.items.length, 12);
    assert.equal(
      fs.existsSync(path.join(labDir, pack12.posterUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    // 4g. 校验自由混搭 mix-pick 模式（从 32 款图鉴直接传 presetId）
    const mixPack = await runGnmStickerPack(
      {
        personaId: 'p-xt',
        scriptId: 'mix-pick',
        styleId: 'chibi-3d',
        count: 4,
        customSlots: [
          { presetId: 'happy-finger-heart' },
          { presetId: 'gossip-watermelon' },
          { presetId: 'slacking-facepalm' },
          { presetId: 'angry-boss-glare' },
        ],
      },
      deps
    );
    assert.equal(mixPack.scriptId, 'mix-pick');
    assert.equal(mixPack.items.length, 4);
    assert.equal(mixPack.items[1]?.caption, '吃瓜第一线');
    assert.equal(mixPack.items[2]?.cameraAngle, 'hand-gesture');

    const overview = getGnmProductsOverview(deps);
    assert.equal(overview.catalogs.stickerCameraAngles.length, 8);
    assert.equal(overview.catalogs.stickerExpressions.length, 32);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GNM 表情包工厂 Iter5 门禁：爆款图偷神态转贴纸（新建&追加）+ AI 0算力换梗', async () => {
  // 1. 校验 gnm-sticker-caption-remix 外带 Overlay 模板从磁盘动态加载
  const remixPrompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-sticker-caption-remix',
    slots: {
      CURRENT_CAPTION: '微笑面对',
      MOOD_LABEL: '优雅翻白眼',
      EXPRESSION_PRESET: 'DISGUST',
      CAMERA_ANGLE: 'low-angle-boss (低机位大佬俯视)',
      PERSONA_CONTEXT: '姓名：小甜甜；性格反差：自然松弛',
    },
  });
  assert.match(remixPrompt, /微笑面对/);
  assert.match(remixPrompt, /优雅翻白眼/);
  assert.match(remixPrompt, /DISGUST/);
  assert.match(remixPrompt, /low-angle-boss/);
  assert.equal(remixPrompt.includes('{{CURRENT_CAPTION}}'), false);
  assert.equal(remixPrompt.includes('{{MOOD_LABEL}}'), false);
  assert.equal(remixPrompt.includes('{{EXPRESSION_PRESET}}'), false);
  assert.equal(remixPrompt.includes('{{CAMERA_ANGLE}}'), false);
  assert.equal(remixPrompt.includes('{{PERSONA_CONTEXT}}'), false);

  // 2. 校验 suggestStickerCaptions：LLM 正常返回 JSON（自动去重 + 排除原配文 + 截断 12 字）
  const mockStore = makeMockStore();
  let capturedLlmPrompt = '';
  const llmRemix = await suggestStickerCaptions(
    {
      currentCaption: '我真的会谢',
      moodLabel: '优雅翻白眼',
      expressionPreset: 'DISGUST',
      cameraAngle: 'low-angle-boss',
      personaId: 'p-xt',
    },
    {
      loadStoreFn: () => mockStore,
      llmCallFn: async (prompt) => {
        capturedLlmPrompt = prompt;
        return JSON.stringify({
          captions: [
            '我真的会谢',
            '  1. 微笑中带点杀气 ',
            '微笑中带点杀气',
            '别太荒谬了家人们',
            '气到质壁分离',
            '优雅翻个白眼',
            '已读乱回警告超长截断测试字数超过十二字',
          ],
        });
      },
    }
  );
  assert.equal(llmRemix.source, 'llm');
  assert.match(capturedLlmPrompt, /小甜甜/);
  assert.equal(llmRemix.captions.length, 5);
  assert.equal(llmRemix.captions.includes('我真的会谢'), false, '必须排除当前已有配文');
  assert.equal(new Set(llmRemix.captions).size, 5, '必须返回 5 条不重复配文');
  assert.equal(llmRemix.captions[0], '微笑中带点杀气');
  assert.ok(
    llmRemix.captions.every((c) => c.length > 0 && c.length <= 12),
    '每条配文必须非空且不超过 12 字'
  );

  // 3. 校验 suggestStickerCaptions：未配置 LLM 或调用报错时优雅回退 mood-tailored 兜底词库
  const fallbackNoLlm = await suggestStickerCaptions(
    {
      currentCaption: '已老实求放过',
      moodLabel: '委屈求饶',
      expressionPreset: 'CORNERS_DOWN',
      cameraAngle: 'top-down-puppy',
    },
    {
      getSettingsFn: () => ({} as ProviderSettings),
    }
  );
  assert.equal(fallbackNoLlm.source, 'fallback');
  assert.equal(fallbackNoLlm.captions.length, 5);
  assert.equal(fallbackNoLlm.captions.includes('已老实求放过'), false);
  assert.equal(new Set(fallbackNoLlm.captions).size, 5);

  const fallbackOnErr = await suggestStickerCaptions(
    {
      currentCaption: '笑发财了家人们',
      moodLabel: '仰头大笑',
      expressionPreset: 'SMILE_WIDE',
    },
    {
      llmCallFn: async () => {
        throw new Error('simulated llm error');
      },
    }
  );
  assert.equal(fallbackOnErr.source, 'fallback');
  assert.equal(fallbackOnErr.captions.length, 5);
  assert.equal(fallbackOnErr.captions.includes('笑发财了家人们'), false);

  // 4. 校验 stealMemeToSticker：调用 /gnm/transfer-pose + generateImageFn（新建套包 + 追加进已有套包 + 16 枚上限拦截）
  const syntheticPortraitSvg = Buffer.from(
    `<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg">
      <rect width="256" height="256" fill="#FFFFFF"/>
      <ellipse cx="128" cy="116" rx="56" ry="66" fill="#F2C6A0"/>
      <ellipse cx="128" cy="204" rx="72" ry="36" fill="#3B6EA5"/>
    </svg>`
  );
  const portraitBuf = await sharp(syntheticPortraitSvg).png().toBuffer();

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-stk-iter5-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  const tunnelFile = path.join(tmpDir, 'current_gnm_tunnel_url.txt');
  saveGnmWorkerBaseUrl('http://mock-gnm.local:8190', tunnelFile);

  let transferCallCount = 0;
  let fitCallCount = 0;
  let genCallCount = 0;
  const capturedTransferBodies: Array<Record<string, unknown>> = [];
  const capturedGenPrompts: string[] = [];

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    if (url.endsWith('/gnm/fit-identity')) {
      fitCallCount += 1;
      return new Response(
        JSON.stringify({
          quality: 'fast',
          identity: Array.from({ length: 253 }, () => 0.08),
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
          timingSec: 1.0,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/gnm/transfer-pose')) {
      transferCallCount += 1;
      capturedTransferBodies.push(body);
      return new Response(
        JSON.stringify({
          poseDeg: { yaw: -22.5, pitch: 8.3, roll: -11.2 },
          tags: ['左侧脸 22°', '夸张翻白眼', '嘴角上挑'],
          openxr: { top: [{ index: 38, label: '翻白眼', value: 0.88 }], weights68: Array(68).fill(0) },
          clayPngBase64: TINY_PNG_B64,
          depthPngBase64: TINY_PNG_B64,
          normalPngBase64: TINY_PNG_B64,
          timingSec: 1.4,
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
      genCallCount += 1;
      capturedGenPrompts.push(params.prompt);
      assert.equal(params.aspectRatio, '1:1');
      assert.equal(params.referenceUrls?.length, 3, '应传入人物图 + 3D 灰模 + 深度图三图引导');
      return {
        imageUrl: `/media/iter5-steal-${genCallCount}.png`,
        modelLabel: 'mock-iter5',
        aspectRatio: params.aspectRatio,
      };
    },
  };

  try {
    // 4a. 非法参考图格式应被拦截
    await assert.rejects(
      () =>
        stealMemeToSticker(
          { personaId: 'p-xt', referenceImageDataUrl: 'not-a-data-url' },
          deps
        ),
      /格式无效/
    );

    // 4b. 不传 packId：新建「爆款偷表情专辑」套包（1 枚贴纸 + 海报落盘）
    const created = await stealMemeToSticker(
      {
        personaId: 'p-xt',
        referenceImageDataUrl: `data:image/png;base64,${TINY_PNG_B64}`,
        caption: '别太离谱了',
        styleId: 'film-anime',
        cameraAngle: 'wide-05x',
        gestureProp: 'holding a cup of iced coffee dramatically',
        expressionScale: 1.15,
      },
      deps
    );
    assert.equal(transferCallCount, 1);
    assert.equal(genCallCount, 1);
    assert.equal(fitCallCount, 1);
    assert.equal(capturedTransferBodies[0]?.expressionScale, 1.15);
    assert.equal(capturedTransferBodies[0]?.width, 512);
    assert.equal(capturedTransferBodies[0]?.height, 512);
    assert.deepEqual(created.stolenPoseDeg, { yaw: -22.5, pitch: 8.3, roll: -11.2 });
    assert.deepEqual(created.stolenTags, ['左侧脸 22°', '夸张翻白眼', '嘴角上挑']);
    assert.equal(created.pack.scriptId, 'custom');
    assert.equal(created.pack.scriptTitle, '爆款偷表情专辑');
    assert.equal(created.pack.styleId, 'film-anime');
    assert.equal(created.pack.items.length, 1);
    assert.equal(created.item.caption, '别太离谱了');
    assert.equal(created.item.moodLabel, '左侧脸 22° · 夸张翻白眼');
    assert.equal(created.item.cameraAngle, 'wide-05x');
    assert.equal(created.item.yawDeg, -22.5);
    assert.equal(created.item.pitchDeg, 8.3);
    assert.equal(created.item.rollDeg, -11.2);
    assert.match(capturedGenPrompts[0] || '', /yaw -22\.5°/);
    assert.match(capturedGenPrompts[0] || '', /别太离谱了/);
    assert.match(capturedGenPrompts[0] || '', /holding a cup of iced coffee dramatically/);
    assert.equal(
      fs.existsSync(path.join(labDir, created.item.clayUrl.replace('/gnm-lab-media/', ''))),
      true
    );
    assert.equal(
      fs.existsSync(path.join(labDir, created.item.stickerUrl.replace('/gnm-lab-media/', ''))),
      true
    );
    assert.equal(
      fs.existsSync(path.join(labDir, created.pack.posterUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    // 4c. 传入已有 packId：直接复用套包身份追加第 2 枚贴纸并刷新海报
    const prevPosterUrl = created.pack.posterUrl;
    const appended = await stealMemeToSticker(
      {
        packId: created.pack.id,
        referenceImageDataUrl: `data:image/png;base64,${TINY_PNG_B64}`,
        caption: '我真的会谢',
        cameraAngle: 'peek-corner',
      },
      deps
    );
    assert.equal(transferCallCount, 2);
    assert.equal(genCallCount, 2);
    assert.equal(fitCallCount, 1, '追加到已有角色套包应复用缓存骨相，不重复拟合');
    assert.equal(appended.pack.id, created.pack.id);
    assert.equal(appended.pack.items.length, 2, '追加后套包应包含 2 枚贴纸');
    assert.equal(appended.item.caption, '我真的会谢');
    assert.equal(appended.item.cameraAngle, 'peek-corner');
    assert.notEqual(appended.pack.posterUrl, prevPosterUrl, '追加后海报 URL 应同步刷新');
    assert.equal(
      fs.existsSync(path.join(labDir, appended.pack.posterUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    const persistedPack = getGnmProductsOverview(deps).stickerPacks.find(
      (p) => p.id === created.pack.id
    );
    assert.equal(persistedPack?.items.length, 2, '追加后的套包必须持久化到 products-state.json');

    // 4d. 校验满 16 枚套包时拦截追加
    const statePath = path.join(labDir, 'products-state.json');
    const rawState = JSON.parse(fs.readFileSync(statePath, 'utf8')) as {
      stickerPacks: Array<{ id: string; items: unknown[] }>;
    };
    const fullTarget = rawState.stickerPacks.find((p) => p.id === created.pack.id)!;
    while (fullTarget.items.length < 16) {
      fullTarget.items.push({ ...(fullTarget.items[0] as Record<string, unknown>), id: `pad-${fullTarget.items.length}` });
    }
    fs.writeFileSync(statePath, JSON.stringify(rawState, null, 2), 'utf8');

    await assert.rejects(
      () =>
        stealMemeToSticker(
          {
            packId: created.pack.id,
            referenceImageDataUrl: `data:image/png;base64,${TINY_PNG_B64}`,
          },
          deps
        ),
      /当前套包已满 16 枚/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GNM 表情包工厂 Iter6 门禁：2款新画风 + 双人CP合体 + 6新矢量贴纸&2新花字 + 批量/鬼畜合体GIF + 全套换梗与排序', async () => {
  // 1. 校验 2 款新单人画风 & 全部 7 款双人 Duo 模板从磁盘动态渲染（Skill-First 零硬编码）
  assert.equal(STICKER_STYLES.length, 7);
  assert.ok(STICKER_STYLES.some((s) => s.id === 'plush-felt' && s.title === '毛毡公仔'));
  assert.ok(STICKER_STYLES.some((s) => s.id === 'ink-meme' && s.title === '沙雕简笔'));

  const feltPrompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-sticker-plush-felt',
    slots: {
      YAW_DEG: '-12',
      PITCH_DEG: '4',
      ROLL_DEG: '6',
      EXPRESSION_DESC: 'cozy happy plush smile',
      CAMERA_ANGLE_NOTE: 'Medium close-up',
      GESTURE_PROP_NOTE: 'holding a tiny felt heart',
      CAPTION_TEXT: '毛毡贴贴',
    },
  });
  assert.match(feltPrompt, /wool-felt|needle-felted/i);
  assert.match(feltPrompt, /#FFFFFF/);
  assert.equal(feltPrompt.includes('{{'), false);

  const inkPrompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-sticker-ink-meme',
    slots: {
      YAW_DEG: '16',
      PITCH_DEG: '-4',
      ROLL_DEG: '-6',
      EXPRESSION_DESC: 'hilarious deadpan ink glare',
      CAMERA_ANGLE_NOTE: 'Wide 0.5x close-up',
      GESTURE_PROP_NOTE: 'pointing dramatically',
      CAPTION_TEXT: '离大谱',
    },
  });
  assert.match(inkPrompt, /black-ink|caricature/i);
  assert.match(inkPrompt, /#FFFFFF/);
  assert.equal(inkPrompt.includes('{{'), false);

  const duoTemplates = [
    'gnm-sticker-duo-realistic',
    'gnm-sticker-duo-film-anime',
    'gnm-sticker-duo-chibi-3d',
    'gnm-sticker-duo-crayon-doodle',
    'gnm-sticker-duo-retro-pixel',
    'gnm-sticker-duo-plush-felt',
    'gnm-sticker-duo-ink-meme',
  ] as const;

  for (const tpl of duoTemplates) {
    const rendered = renderGnmLabPromptFromDisk({
      templateName: tpl,
      slots: {
        YAW_DEG: '18',
        PITCH_DEG: '4',
        ROLL_DEG: '6',
        EXPRESSION_DESC: 'sweet affectionate duo smile',
        CAMERA_ANGLE_NOTE: 'Close-up duo framing',
        GESTURE_PROP_NOTE: 'forming a shared heart together',
        DUO_INTERACTION_NOTE: 'Person A leans happily onto Person B shoulder',
        CAPTION_TEXT: '贴贴求抱',
      },
    });
    assert.match(rendered, /<Picture 1>/, `${tpl} 必须包含 <Picture 1>`);
    assert.match(rendered, /<Picture 2>/, `${tpl} 必须包含 <Picture 2>`);
    assert.match(rendered, /<Picture 3>/, `${tpl} 必须包含 <Picture 3>`);
    assert.match(rendered, /#FFFFFF/, `${tpl} 必须锁定纯白棚拍底`);
    assert.match(rendered, /Person A leans happily onto Person B shoulder/);
    assert.equal(rendered.includes('{{'), false, `${tpl} 不应残留未替换占位符`);
  }

  // 2. 校验 6 款新纯矢量贴纸 + 2 款新花字（wechat-classic / neon-glow）稳定输出 512x512 RGBA PNG
  const syntheticPortraitSvg = Buffer.from(
    `<svg width="256" height="256" xmlns="http://www.w3.org/2000/svg">
      <rect width="256" height="256" fill="#FFFFFF"/>
      <ellipse cx="128" cy="112" rx="54" ry="64" fill="#F2C6A0"/>
      <ellipse cx="128" cy="204" rx="70" ry="38" fill="#5A7D9A"/>
    </svg>`
  );
  const portraitBuf = await sharp(syntheticPortraitSvg).png().toBuffer();

  const newDecals: StickerDecalId[] = ['tears', 'lightning', 'crown', 'blush', 'dizzy', 'star-eyes'];
  for (const decal of newDecals) {
    const png = await renderStickerCardPng(portraitBuf, '新贴纸测试', {
      cutoutShape: 'die-cut',
      captionStyle: 'wechat-classic',
      decal,
    });
    const meta = await sharp(png).metadata();
    assert.equal(meta.width, 512);
    assert.equal(meta.height, 512);
    assert.equal(meta.channels, 4);
  }

  const newCaptionStyles: StickerCaptionStyle[] = ['wechat-classic', 'neon-glow'];
  for (const captionStyle of newCaptionStyles) {
    const png = await renderStickerCardPng(portraitBuf, '微信斗图核武器', {
      cutoutShape: 'die-cut',
      captionStyle,
      decal: 'lightning',
      textPosition: captionStyle === 'neon-glow' ? 'top' : 'bottom',
    });
    const meta = await sharp(png).metadata();
    assert.equal(meta.width, 512);
    assert.equal(meta.height, 512);
    assert.equal(meta.channels, 4);
  }

  assert.equal(suggestDecalForMood('CORNERS_DOWN', '破防爆哭'), 'tears');
  assert.equal(suggestDecalForMood('SURPRISE', 'CPU裂开'), 'lightning');
  assert.equal(suggestDecalForMood('SMILE_WIDE', '姐就是女王'), 'crown');
  assert.equal(suggestDecalForMood('HAPPY', '害羞脸红'), 'blush');
  assert.equal(suggestDecalForMood('SUCK', '灵魂出窍晕了'), 'dizzy');
  assert.equal(suggestDecalForMood('SMILE_WIDE', '真香爱了'), 'star-eyes');

  // 3. 校验智能动效推荐 + 多表情鬼畜合体 GIF（3 种节奏）输出真多帧动图且体积 < 500KB
  assert.equal(suggestGifMotionForMood('SURPRISE', '真的假的'), 'zoom-drama');
  assert.equal(suggestGifMotionForMood('PLATYSMA', 'CPU烧干'), 'glitch-vibe');
  assert.equal(suggestGifMotionForMood('SUCK', '灵魂出窍'), 'float-spin');
  assert.equal(suggestGifMotionForMood('HAPPY', '收到必须冲'), 'headbang');

  const cardA = await renderStickerCardPng(portraitBuf, '贴贴求抱', {
    cutoutShape: 'die-cut',
    captionStyle: 'wechat-classic',
    decal: 'heart',
  });
  const cardB = await renderStickerCardPng(portraitBuf, '互相甩锅', {
    cutoutShape: 'die-cut',
    captionStyle: 'neon-glow',
    decal: 'lightning',
  });
  const cardC = await renderStickerCardPng(portraitBuf, '下班快跑', {
    cutoutShape: 'die-cut',
    captionStyle: 'meme-pop',
    decal: 'fire',
  });

  const rhythms: StickerComboGifRhythm[] = ['rapid-ghost', 'contrast-flip', 'dramatic-combo'];
  for (const rhythm of rhythms) {
    const comboBuf = await renderComboExpressionGif([cardA, cardB, cardC], rhythm, 240);
    const meta = await sharp(comboBuf, { animated: true }).metadata();
    assert.equal(meta.format, 'gif', `rhythm=${rhythm} 应输出 GIF`);
    assert.equal(meta.width, 240);
    assert.equal(meta.pageHeight, 240);
    assert.ok((meta.pages ?? 0) >= 6, `rhythm=${rhythm} 应包含 >=6 帧，实际=${meta.pages}`);
    assert.ok(comboBuf.length < 500_000, `rhythm=${rhythm} 体积应 <500KB，实际=${comboBuf.length}`);
  }

  // 4. 端到端链路：双人 Duo 套装生成 + 重拍/追加继续保持双人3图引用 + 批量GIF + 鬼畜合体GIF + 全套换梗 + 排序
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-stk-iter6-'));
  const labDir = path.join(tmpDir, 'gnm-lab');
  const tunnelFile = path.join(tmpDir, 'current_gnm_tunnel_url.txt');
  saveGnmWorkerBaseUrl('http://mock-gnm.local:8190', tunnelFile);

  const mockStore = makeMockStore();
  const capturedGenCalls: Array<{ prompt: string; referenceUrls: string[] }> = [];
  let genSeq = 0;

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/gnm/fit-identity')) {
      return new Response(
        JSON.stringify({
          quality: 'fast',
          identity: Array.from({ length: 253 }, () => 0.07),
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
          timingSec: 1.0,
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
          effectiveIdentity: Array.from({ length: 253 }, () => 0.07),
          openxr: { top: [], weights68: Array(68).fill(0) },
          timingSec: 0.2,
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
      genSeq += 1;
      capturedGenCalls.push({
        prompt: params.prompt,
        referenceUrls: params.referenceUrls || [],
      });
      return {
        imageUrl: `/media/iter6-${genSeq}.png`,
        modelLabel: 'mock-iter6',
        aspectRatio: params.aspectRatio,
      };
    },
  };

  try {
    // 4a. 双人 CP 套装（数字人 p-xt + 搭子数字人 p-sy，毛毡公仔新画风）
    const duoPack = await runGnmStickerPack(
      {
        personaId: 'p-xt',
        partnerPersonaId: 'p-sy',
        scriptId: 'duo-couple',
        styleId: 'plush-felt',
        count: 4,
      },
      deps
    );
    assert.equal(duoPack.isDuo, true);
    assert.equal(duoPack.partnerPersonaId, 'p-sy');
    assert.equal(duoPack.partnerLabel, '沈砚秋');
    assert.equal(duoPack.subjectLabel, '小甜甜 × 沈砚秋');
    assert.equal(duoPack.partnerSourceImageUrl, '/media/p-sy-master.png');
    assert.equal(duoPack.styleId, 'plush-felt');
    assert.equal(duoPack.styleTitle, '毛毡公仔');
    assert.equal(duoPack.items.length, 4);
    assert.equal(capturedGenCalls.length, 4);
    assert.equal(capturedGenCalls[0]!.referenceUrls.length, 3, '双人模式必须传 [PersonA, PersonB, ClayA] 三图');
    assert.equal(capturedGenCalls[0]!.referenceUrls[0], '/media/p-xt-master.png');
    assert.equal(capturedGenCalls[0]!.referenceUrls[1], '/media/p-sy-master.png');
    assert.match(capturedGenCalls[0]!.referenceUrls[2]!, /^data:image\//);
    assert.match(capturedGenCalls[0]!.prompt, /wool-felt|needle-felted/i);
    assert.match(capturedGenCalls[0]!.prompt, /<Picture 2>/);
    assert.match(capturedGenCalls[0]!.prompt, /Person A on the left/);

    // 4b. 双人套包内单枚重拍与追加新表情均自动延续双人模板 + 3 图引用
    const regenDuo = await regenerateGnmStickerItem(
      {
        packId: duoPack.id,
        itemId: duoPack.items[0]!.id,
        caption: '超甜摸头杀',
      },
      deps
    );
    assert.equal(regenDuo.item.caption, '超甜摸头杀');
    const regenCall = capturedGenCalls[capturedGenCalls.length - 1]!;
    assert.equal(regenCall.referenceUrls.length, 3);
    assert.equal(regenCall.referenceUrls[1], '/media/p-sy-master.png');
    assert.match(regenCall.prompt, /<Picture 2>/);

    const appendDuo = await appendGnmStickerItems(
      {
        packId: duoPack.id,
        slots: [{ presetId: 'happy-finger-heart', caption: '双人比心心' }],
      },
      deps
    );
    assert.equal(appendDuo.pack.items.length, 5);
    const appendCall = capturedGenCalls[capturedGenCalls.length - 1]!;
    assert.equal(appendCall.referenceUrls.length, 3);
    assert.equal(appendCall.referenceUrls[1], '/media/p-sy-master.png');
    assert.match(appendCall.prompt, /<Picture 2>/);

    // 4c. 0-GPU 批量合成全套动图 GIF（auto 智能匹配 + overwriteExisting: false）
    const genCountBeforeZeroGpu = genSeq;
    const batchAuto = await batchGenerateGnmStickerGifs(
      { packId: duoPack.id, motion: 'auto' },
      deps
    );
    assert.equal(genSeq, genCountBeforeZeroGpu, '批量动图 GIF 必须 0 次生图调用');
    assert.equal(batchAuto.generatedCount, 5);
    assert.equal(
      batchAuto.pack.items.every((it) => Boolean(it.gifUrl && it.gifMotion)),
      true,
      '每枚贴纸应全部写入 gifUrl 与 gifMotion'
    );
    const firstGifPath = path.join(labDir, batchAuto.pack.items[0]!.gifUrl!.replace('/gnm-lab-media/', ''));
    assert.equal(fs.existsSync(firstGifPath), true);

    const batchSkip = await batchGenerateGnmStickerGifs(
      { packId: duoPack.id, motion: 'zoom-drama', overwriteExisting: false },
      deps
    );
    assert.equal(batchSkip.generatedCount, 0, 'overwriteExisting=false 时已有动图应跳过');

    // 4d. 0-GPU 多表情鬼畜合体 GIF（自选 3 枚 + 非法数量拦截）
    const selectedIds = [
      batchAuto.pack.items[0]!.id,
      batchAuto.pack.items[2]!.id,
      batchAuto.pack.items[4]!.id,
    ];
    const comboRes = await generateGnmStickerComboGif(
      { packId: duoPack.id, itemIds: selectedIds, rhythm: 'contrast-flip' },
      deps
    );
    assert.equal(genSeq, genCountBeforeZeroGpu, '多表情合体 GIF 必须 0 次生图调用');
    assert.equal(comboRes.rhythm, 'contrast-flip');
    assert.deepEqual(comboRes.itemIds, selectedIds);
    assert.ok(comboRes.sizeBytes > 100 && comboRes.sizeBytes < 500_000);
    assert.equal(comboRes.pack.comboGifUrl, comboRes.comboGifUrl);
    assert.equal(
      fs.existsSync(path.join(labDir, comboRes.comboGifUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    await assert.rejects(
      () =>
        generateGnmStickerComboGif(
          { packId: duoPack.id, itemIds: [batchAuto.pack.items[0]!.id], rhythm: 'rapid-ghost' },
          deps
        ),
      /需选择 2~6 枚贴纸/
    );

    // 4e. 0-GPU 一键全套换梗（粤语港风 fallback 模式 + PNG 与海报同步重绘）
    const oldCaptions = comboRes.pack.items.map((it) => it.caption);
    const oldStickerUrls = comboRes.pack.items.map((it) => it.stickerUrl);
    const oldPosterBeforeRewrite = comboRes.pack.posterUrl;
    const rewritten = await rewriteGnmStickerPackCaptions(
      { packId: duoPack.id, themeId: 'cantonese' },
      deps
    );
    assert.equal(genSeq, genCountBeforeZeroGpu, '全套换梗必须 0 次生图调用');
    assert.equal(rewritten.source, 'fallback');
    assert.equal(rewritten.themeLabel, '粤语港风');
    assert.equal(rewritten.pack.items.length, 5);
    assert.notDeepEqual(
      rewritten.pack.items.map((it) => it.caption),
      oldCaptions,
      '换梗后配文应更新为新主题词'
    );
    assert.notEqual(rewritten.pack.items[0]!.stickerUrl, oldStickerUrls[0], '贴纸 PNG 应同步重绘');
    assert.notEqual(rewritten.pack.posterUrl, oldPosterBeforeRewrite, '炫耀海报应同步刷新');
    assert.equal(
      fs.existsSync(path.join(labDir, rewritten.pack.items[0]!.stickerUrl.replace('/gnm-lab-media/', ''))),
      true
    );

    // 4f. 0-GPU 拖拽排序（仅传前 3 枚 ID，剩余 2 枚应安全追加在末尾不丢失）
    const origIds = rewritten.pack.items.map((it) => it.id);
    const reordered = await reorderGnmStickerItems(
      {
        packId: duoPack.id,
        itemIds: [origIds[2]!, origIds[0]!, origIds[4]!],
      },
      deps
    );
    assert.equal(genSeq, genCountBeforeZeroGpu, '排序刷新海报必须 0 次生图调用');
    assert.deepEqual(
      reordered.pack.items.map((it) => it.id),
      [origIds[2], origIds[0], origIds[4], origIds[1], origIds[3]],
      '未列入的贴纸应按原相对顺序安全保留在末尾'
    );

    // 4g. 概览暴露完整 Iter6 目录（isDuo、7 画风、10 动效、6 换梗主题）
    const ov = getGnmProductsOverview(deps);
    assert.equal(ov.catalogs.stickerStyles.length, 7);
    assert.equal(ov.catalogs.stickerGifMotions.length, 10);
    assert.equal(ov.catalogs.stickerCaptionRewriteThemes.length, 6);
    assert.equal(STICKER_CAPTION_REWRITE_THEMES.length, 6);
    assert.equal(
      ov.catalogs.stickerScripts.filter((s) => s.isDuo).length,
      3,
      '概览目录应标记 3 款双人剧本 isDuo=true'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
