import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  attachPerShotGnmReferenceSlots,
  buildMultiShotPhotoDirectorContext,
  buildPhotoShootReferenceSlots,
  enforcePhotoShootSlotCap,
  validatePromptReferenceTagsAgainstSlots,
  type PhotoShootReferenceSlot,
} from '../agents/photoShootAgent.js';
import {
  adjustPhotoShootCandidateExpression,
  buildPhotoShootImageRequest,
  createAndGeneratePhotoShoot,
  getPhotoShootById,
  isStyleRefFullBodyOrSmallFace,
} from '../ip/photoShootService.js';
import {
  buildPersonaGnmIdentityPack,
  derivePhotogenicAngleProfile,
  getIdentityPackJsonPath,
  getPersonaGnmIdentityPack,
  getPersonaGnmIdentityPackStatus,
  GNM_EXPRESSION_PRIOR_SPECS,
  GNM_MULTIVIEW_SPECS,
  sanitizeGnmIdentityPackForClient,
} from '../gnmLab/gnmIdentityPackService.js';
import { evaluatePhotoShoot3dPoseDiversity } from '../gnmLab/gnmPoseDiversityQa.js';
import { computeGnmLabOverlaySignature } from '../gnmLab/gnmPromptOverlay.js';
import { computePhotoShootContentSignature } from '../skills/skillRegistry.js';
import { createPersonaEntity, mutateStore } from '../store.js';
import { sanitizePhotoShootForClient } from '../index.js';
import { OVERLAYS_DIR } from '../paths.js';
import {
  loadImageUrlAsBuffer,
  resolveGnmLabMediaPath,
} from '../providers/imageProvider.js';
import type { ProviderSettings } from '../types.js';

const TINY_PNG_BUF = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const TINY_PNG_B64 = TINY_PNG_BUF.toString('base64');

const MOCK_SETTINGS: ProviderSettings = {
  agentProvider: 'openai',
  openaiBaseUrl: 'https://api.openai.com/v1',
  openaiApiKey: 'test-key',
  openaiModel: 'gpt-5.4',
  deepseekBaseUrl: 'https://api.deepseek.com/v1',
  deepseekApiKey: '',
  deepseekModel: 'deepseek-chat',
  imageBaseUrl: 'https://api.openai.com/v1',
  imageApiKey: 'test-key',
  imageModel: 'gpt-image-2.6',
  videoProvider: 'volcengine-seedance',
  seedanceBaseUrl: 'https://example.com',
  seedanceApiKey: '',
  seedanceModel: 'test',
  seedanceApiFormat: 'auto',
  minimaxBaseUrl: '',
  minimaxSteps: 8,
  defaultVideoResolution: '480p',
  defaultBatchCount: 4,
  enableVisionQa: true,
  theme: 'atelier-light',
};

function createTestWorkspace() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-ps-'));
  const storePath = path.join(tmpRoot, 'store.json');
  const labDir = path.join(tmpRoot, 'gnm-lab');
  fs.mkdirSync(labDir, { recursive: true });

  const persona = createPersonaEntity({
    name: '林晚晚',
    tagline: '松弛感都市生活博主',
    roleBadge: '生活美学',
    initialImageUrl: '/media/face-lock-lin.png',
    profile: {
      gender: 'female',
      ageAndIdentity: '25岁生活方式博主',
      facialAndBodyAnchor: '鹅蛋脸，鼻梁精致，柔和自然唇形',
    },
  });

  mutateStore((s) => {
    s.personas.push(persona);
  }, storePath);

  return {
    tmpRoot,
    storePath,
    labDir,
    persona,
    cleanup: () => fs.rmSync(tmpRoot, { recursive: true, force: true }),
  };
}

function createMockGnmFetch(counters?: { fit: number; render: number }) {
  return (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/health')) {
      return new Response(JSON.stringify({ status: 'ok', gpu: 'Mock-A100' }), { status: 200 });
    }
    if (url.endsWith('/gnm/fit-identity')) {
      if (counters) counters.fit += 1;
      return new Response(
        JSON.stringify({
          quality: 'fast',
          identity: Array.from({ length: 253 }, (_, i) => Number((Math.sin(i) * 0.2).toFixed(4))),
          expression: Array.from({ length: 383 }, () => 0),
          rotations: [[1, 0, 0]],
          translation: [0, 0, 0],
          poseDeg: { yaw: -6, pitch: 2, roll: 0 },
          vertexCount: 5023,
          faceMetrics: {
            faceShape: '柔和鹅蛋脸',
            profileLabel: '立体微翘鼻梁',
            faceAspectRatio: 1.22,
            jawTaperRatio: 0.86,
            profileDepthRatio: 0.61,
            recommendedHairstyles: ['法式慵懒长发'],
            avoidHairstyles: ['厚重齐刘海'],
            summary: '骨相立体柔和，微俯与左侧颜极上镜',
          },
          overlayPngBase64: TINY_PNG_B64,
          landmarksPngBase64: TINY_PNG_B64,
          canonicalClayPngBase64: TINY_PNG_B64,
          canonicalDepthPngBase64: TINY_PNG_B64,
          objText: 'v 0 0 0\n',
          openxr: { top: [], weights68: [] },
          timingSec: 1.2,
        }),
        { status: 200 }
      );
    }
    if (url.endsWith('/gnm/render-prior')) {
      if (counters) counters.render += 1;
      return new Response(
        JSON.stringify({
          clayPngBase64: TINY_PNG_B64,
          depthPngBase64: TINY_PNG_B64,
          normalPngBase64: TINY_PNG_B64,
          effectiveIdentity: Array.from({ length: 253 }, () => 0.1),
          openxr: { top: [], weights68: [] },
          timingSec: 0.4,
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ error: `unexpected url ${url}` }), { status: 404 });
  }) as typeof fetch;
}

test('模块 1：离线 3D 骨相资产包构建、落盘、幂等复用与上镜角度偏好推导', async () => {
  const ws = createTestWorkspace();
  try {
    // 1. 纯函数推导上镜角度偏好
    const roundFacePref = derivePhotogenicAngleProfile({
      faceShape: '圆润幼态脸',
      profileLabel: '柔和侧颜',
      faceAspectRatio: 1.18,
      jawTaperRatio: 0.88,
      profileDepthRatio: 0.52,
      recommendedHairstyles: [],
      avoidHairstyles: [],
      summary: '',
    });
    assert.equal(roundFacePref.recommendedPitch, 'slight_high');
    assert.ok(roundFacePref.avoidAngles.some((x) => x.includes('仰拍')));

    const longFacePref = derivePhotogenicAngleProfile({
      faceShape: '修长高级脸',
      profileLabel: '立体骨相',
      faceAspectRatio: 1.48,
      jawTaperRatio: 0.74,
      profileDepthRatio: 0.62,
      recommendedHairstyles: [],
      avoidHairstyles: [],
      summary: '',
    });
    assert.equal(longFacePref.recommendedPitch, 'eye_level');

    // 2. 构建并落盘离线骨相包
    const counters = { fit: 0, render: 0 };
    let genCount = 0;
    const mockFetch = createMockGnmFetch(counters);

    const buildDeps = {
      labDir: ws.labDir,
      customStorePath: ws.storePath,
      fetchFn: mockFetch,
      getSettingsFn: () => MOCK_SETTINGS,
      loadImageBufferFn: async () => TINY_PNG_BUF,
      generateImageFn: (async () => {
        genCount += 1;
        return {
          imageUrl: `/media/gen-mv-${genCount}.png`,
          modelLabel: 'mock-image-model',
        };
      }) as any,
    };

    const pack1 = await buildPersonaGnmIdentityPack({ personaId: ws.persona.id }, buildDeps);
    assert.equal(pack1.status, 'ready');
    assert.equal(pack1.identity.length, 253);
    assert.equal(pack1.multiview.length, GNM_MULTIVIEW_SPECS.length);
    assert.equal(pack1.priors.length, GNM_EXPRESSION_PRIOR_SPECS.length);
    assert.equal(counters.fit, 1);
    assert.equal(genCount, GNM_MULTIVIEW_SPECS.length);
    assert.equal(fs.existsSync(getIdentityPackJsonPath(ws.persona.id, ws.labDir)), true);

    // 验证写实底图和先验均真实落盘至本地 multiview/ 与 priors/
    for (const mv of pack1.multiview) {
      assert.ok(mv.realisticImageUrl.includes('/multiview/'));
      const diskFile = path.join(ws.labDir, mv.realisticImageUrl.replace('/gnm-lab-media/', ''));
      assert.equal(fs.existsSync(diskFile), true, `应落盘本地写实底图: ${diskFile}`);
    }
    for (const pr of pack1.priors) {
      assert.ok(pr.clayUrl.includes('/priors/'));
      const clayFile = path.join(ws.labDir, pr.clayUrl.replace('/gnm-lab-media/', ''));
      assert.equal(fs.existsSync(clayFile), true, `应落盘本地表情模具: ${clayFile}`);
    }

    // 3. 幂等复用：再次调用不重新拟合也不重新生图
    const pack2 = await buildPersonaGnmIdentityPack({ personaId: ws.persona.id }, buildDeps);
    assert.equal(pack2.builtAt, pack1.builtAt);
    assert.equal(counters.fit, 1, '幂等复用不应重复调用 fit-identity');
    assert.equal(genCount, GNM_MULTIVIEW_SPECS.length, '幂等复用不应重复生成 multiview 底图');

    // 4. 公开脱敏投影不得泄露 253 维 raw identity 向量
    const pub = sanitizeGnmIdentityPackForClient(ws.persona.id, ws.persona.name, pack1);
    assert.equal(pub.status, 'ready');
    assert.equal(pub.multiview.length, GNM_MULTIVIEW_SPECS.length);
    assert.equal(pub.priorCount, GNM_EXPRESSION_PRIOR_SPECS.length);
    assert.equal('identity' in (pub as unknown as Record<string, unknown>), false);

    const statusResp = getPersonaGnmIdentityPackStatus(ws.persona.id, {
      labDir: ws.labDir,
      customStorePath: ws.storePath,
    });
    assert.equal(statusResp.pack.status, 'ready');
    assert.equal(statusResp.building, false);
  } finally {
    ws.cleanup();
  }
});

test('模块 2：纯离线场景写真链路（Worker 完全断网）自动路由本地写实底图、全身镜零灰模、≤6 上限与连续抓拍微剧情', async () => {
  const ws = createTestWorkspace();
  try {
    // 先构建离线包
    await buildPersonaGnmIdentityPack(
      { personaId: ws.persona.id },
      {
        labDir: ws.labDir,
        customStorePath: ws.storePath,
        fetchFn: createMockGnmFetch(),
        getSettingsFn: () => MOCK_SETTINGS,
        loadImageBufferFn: async () => TINY_PNG_BUF,
        generateImageFn: (async () => ({
          imageUrl: '/media/gen-mv.png',
          modelLabel: 'mock',
        })) as any,
      }
    );

    const offlinePack = getPersonaGnmIdentityPack(ws.persona.id, ws.labDir);
    assert.ok(offlinePack);

    // 1. 验证全身/环境镜头绝不注入灰模，只挂 multiview 写实底图
    const baseSlots = buildPhotoShootReferenceSlots({
      persona: ws.persona,
      outfitVariantId: undefined,
      productImageUrl: '/media/coffee-cup.png',
      productName: '手冲咖啡',
    });
    const fullBodyRouted = attachPerShotGnmReferenceSlots({
      baseSlots,
      pack: offlinePack,
      shot: {
        shotTitle: '街角全身侧颜抓拍',
        shotType: '24mm 全身环境抓拍',
        sceneDetail: '斜阳砖墙街道行走留白全身构图',
        poseAndMood: '左脸 35° 侧颜微瞥',
        angleIntent: 'left_profile',
      },
      useGnm3dGuidance: true,
    });
    assert.equal(fullBodyRouted.attachedAngleRef, true);
    assert.equal(fullBodyRouted.attachedExpressionPrior, false, '全身镜头严禁挂载 3D 灰模先验');
    assert.equal(
      fullBodyRouted.slots.some((s) => s.kind === 'gnm_pose_prior'),
      false
    );
    assert.equal(
      fullBodyRouted.slots.some((s) => s.kind === 'face_angle_ref' && s.imageUrl.includes('left_profile.png')),
      true
    );

    // 2. 验证特写大表情镜头按需挂本地 priors/，且总数严格 ≤ 6
    const closeupRouted = attachPerShotGnmReferenceSlots({
      baseSlots,
      pack: offlinePack,
      shot: {
        shotTitle: '俏皮眨眼特写',
        shotType: '面部近景特写',
        sceneDetail: '窗边柔光怼脸人像',
        poseAndMood: '俏皮 Wink 浅笑',
        angleIntent: 'closeup_expression',
        expressionPreset: 'playful_wink',
      },
      useGnm3dGuidance: true,
    });
    assert.equal(closeupRouted.attachedExpressionPrior, true);
    assert.ok(closeupRouted.slots.length <= 6);

    // 3. 验证超 6 张槽位优先级裁剪永不越界
    const overflowSlots: PhotoShootReferenceSlot[] = [
      { index: 1, kind: 'face_lock', label: 'face', imageUrl: '/m/1.png' },
      { index: 2, kind: 'style_ref', label: 'style', imageUrl: '/m/2.png' },
      { index: 3, kind: 'outfit_look', label: 'outfit', imageUrl: '/m/3.png' },
      { index: 4, kind: 'product', label: 'prod', imageUrl: '/m/4.png' },
      { index: 5, kind: 'face_angle_ref', label: 'mv', imageUrl: '/m/5.png' },
      { index: 6, kind: 'gnm_pose_prior', label: 'clay', imageUrl: '/m/6.png' },
      { index: 7, kind: 'gnm_pose_prior', label: 'depth', imageUrl: '/m/7.png' },
    ];
    const capped = enforcePhotoShootSlotCap(overflowSlots, 6);
    assert.equal(capped.length, 6);
    assert.equal(capped[0]?.kind, 'face_lock');
    assert.equal(capped.some((s) => s.kind === 'product'), true);
    assert.equal(capped.some((s) => s.kind === 'style_ref'), true);
    assert.equal(capped.some((s) => s.kind === 'face_angle_ref'), true);

    // 4. 验证导演上下文在连续抓拍微剧情模式下自动加载 ip-photo-gnm-guidance
    const dirCtx = buildMultiShotPhotoDirectorContext({
      persona: ws.persona,
      ideaBrief: '周末咖啡馆松弛午后',
      aspectRatio: '3:4',
      shotCount: 4,
      gnmAngleProfile: offlinePack.anglePreference,
      candidStoryMode: true,
      availableMultiviewAngles: offlinePack.multiview.map((m) => m.angleKey),
      slots: baseSlots,
    });
    assert.ok(dirCtx.loadedOverlays.includes('ip-photo-gnm-guidance'));
    assert.ok(dirCtx.input.includes('"candidStoryMode": true'));
    assert.ok(dirCtx.input.includes('gnmAngleProfile'));

    // 5. 端到端纯离线 4 连拍（GNM Worker 完全断网，任何 worker 请求直接抛错）
    const capturedRequests: Array<{ referenceUrls: string[]; prompt: string }> = [];
    const offlineBrokenProbe = async () => ({
      reachable: false,
      baseUrl: 'http://127.0.0.1:8190',
      error: 'ECONNREFUSED',
      checkedAt: new Date().toISOString(),
    });

    const out = await createAndGeneratePhotoShoot(
      {
        personaId: ws.persona.id,
        customPromptNote: '秋日午后街道连续抓拍微剧情',
        candidStoryMode: true,
        useGnm3dGuidance: true,
        batchCount: 4,
      },
      {
        customStorePath: ws.storePath,
        gnmLabDir: ws.labDir,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        probeGnmWorkerFn: offlineBrokenProbe,
        planMultiShotFn: async () => ({
          seriesTitle: '秋日午后 4 镜抓拍',
          directorSummary: '低头专注到抬头笑场的自然 4 镜微剧情',
          shots: [
            {
              id: 's1',
              shotTitle: '低头整理袖口',
              shotType: '24mm 略俯中景抓拍',
              sceneDetail: '街角梧桐树下',
              poseAndMood: '低头避镜专注整理袖口',
              angleIntent: 'high_angle',
              imagePrompt: 'Candid outdoor photo of <Picture 1> looking down at sleeves in autumn sunlight.',
            },
            {
              id: 's2',
              shotTitle: '回眸察觉镜头',
              shotType: '35mm 半身回眸抓拍',
              sceneDetail: '转身经过咖啡馆橱窗',
              poseAndMood: '右 45° 自然回眸',
              angleIntent: 'right_profile',
              imagePrompt: 'Candid mid-shot of <Picture 1> turning back naturally toward camera.',
            },
            {
              id: 's3',
              shotTitle: '自然笑场互动',
              shotType: '50mm 面部近景特写',
              sceneDetail: '柔光午后树影',
              poseAndMood: '露齿大笑自然松弛',
              angleIntent: 'closeup_expression',
              expressionPreset: 'bright_laugh',
              imagePrompt: 'Warm close-up portrait of <Picture 1> laughing candidly.',
            },
            {
              id: 's4',
              shotTitle: '左侧颜全身收尾',
              shotType: '26mm 全身街拍',
              sceneDetail: '傍晚街角留白',
              poseAndMood: '左 35° 侧颜步行',
              angleIntent: 'left_profile',
              imagePrompt: 'Full-body street candid of <Picture 1> walking in side profile.',
            },
          ],
        }),
        generateImageFn: (async (req: any) => {
          capturedRequests.push({
            referenceUrls: req.referenceUrls || [],
            prompt: req.prompt,
          });
          assert.ok((req.referenceUrls || []).length <= 6, '参考图总数不得超过 6');
          return {
            imageUrl: `/media/ps-out-${capturedRequests.length}.png`,
            modelLabel: 'mock-image',
          };
        }) as any,
      }
    );

    await out.qaPromise;
    assert.equal(out.succeededCount, 4);
    assert.equal(out.shoot.candidStoryMode, true);
    assert.equal(out.shoot.gnmGuidanceApplied, true);

    // 校验第 1 镜（微俯中景）挂了 high_angle.png 且无灰模
    assert.equal(
      capturedRequests[0]!.referenceUrls.some((u) => u.includes('high_angle.png')),
      true
    );
    assert.equal(
      capturedRequests[0]!.referenceUrls.some((u) => u.includes('/priors/')),
      false
    );
    // 校验第 2 镜（右回眸）挂了 right_profile.png
    assert.equal(
      capturedRequests[1]!.referenceUrls.some((u) => u.includes('right_profile.png')),
      true
    );
    // 校验第 3 镜（特写大笑）挂了 bright_laugh 先验
    assert.equal(
      capturedRequests[2]!.referenceUrls.some((u) => u.includes('bright_laugh-clay.png')),
      true
    );
    // 校验第 4 镜（全身左侧颜）挂了 left_profile.png 且严禁挂灰模
    assert.equal(
      capturedRequests[3]!.referenceUrls.some((u) => u.includes('left_profile.png')),
      true
    );
    assert.equal(
      capturedRequests[3]!.referenceUrls.some((u) => u.includes('/priors/')),
      false
    );

    // 验证 buildPhotoShootImageRequest 对合法槽位通过校验
    const reqCheck = buildPhotoShootImageRequest({
      prep: {
        aspectRatio: '3:4',
        isRealisticStyle: true,
        slots: fullBodyRouted.slots,
      },
      prompt: 'Portrait of <Picture 1> holding <Picture 2> matching angle of <Picture 3>.',
      settings: MOCK_SETTINGS,
    });
    assert.equal(reqCheck.referenceUrls?.length, fullBodyRouted.slots.length);
    assert.equal(
      validatePromptReferenceTagsAgainstSlots(reqCheck.prompt, fullBodyRouted.slots).valid,
      true
    );
  } finally {
    ws.cleanup();
  }
});

test('模块 3：爆款实拍参考图在线 0 串脸偷神态 + 离线/全身小脸图静默降级', async () => {
  const ws = createTestWorkspace();
  try {
    await buildPersonaGnmIdentityPack(
      { personaId: ws.persona.id },
      {
        labDir: ws.labDir,
        customStorePath: ws.storePath,
        fetchFn: createMockGnmFetch(),
        getSettingsFn: () => MOCK_SETTINGS,
        loadImageBufferFn: async () => TINY_PNG_BUF,
        generateImageFn: (async () => ({ imageUrl: '/media/mv.png', modelLabel: 'mock' })) as any,
      }
    );

    // 1. 全身小脸检测辅助函数
    assert.equal(
      isStyleRefFullBodyOrSmallFace({
        lightingAndColor: '自然晴天',
        cameraAndLens: '24mm 大远景全身街拍',
        environmentTexture: '街道远景',
        poseAndMood: '背影行走',
      }),
      true
    );
    assert.equal(
      isStyleRefFullBodyOrSmallFace({
        lightingAndColor: '暖窗光',
        cameraAndLens: '50mm 半身近景人像',
        environmentTexture: '咖啡馆桌面',
        poseAndMood: '托腮浅笑',
      }),
      false
    );

    // 2. 在线近景参考图 -> 成功触发 0 串脸偷神态
    let transferCalls = 0;
    let onlineRefUrls: string[] = [];
    const onlineOut = await createAndGeneratePhotoShoot(
      {
        personaId: ws.persona.id,
        styleReferenceImageUrl: '/media/hot-ref-closeup.png',
        styleReferenceMode: 'close_vibe',
        customPromptNote: '咖啡馆窗边午后氛围',
        batchCount: 1,
      },
      {
        customStorePath: ws.storePath,
        gnmLabDir: ws.labDir,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        loadImageBufferFn: async () => TINY_PNG_BUF,
        extractReferenceDnaFn: async () => ({
          lightingAndColor: '柔和午后窗光',
          cameraAndLens: '50mm 半身近景抓拍',
          environmentTexture: '木桌咖啡馆',
          poseAndMood: '微侧头托腮浅笑',
        }),
        probeGnmWorkerFn: async () => ({
          reachable: true,
          baseUrl: 'http://127.0.0.1:8190',
          checkedAt: new Date().toISOString(),
        }),
        transferGnmPoseFn: async () => {
          transferCalls += 1;
          return {
            poseDeg: { yaw: 24, pitch: -4, roll: 3 },
            tags: ['右侧颜', '自然浅笑'],
            openxr: { top: [], weights68: [] },
            clayPngBase64: TINY_PNG_B64,
            depthPngBase64: TINY_PNG_B64,
            normalPngBase64: TINY_PNG_B64,
            timingSec: 0.6,
          };
        },
        planPromptFn: async (p) => {
          assert.equal(
            p.slots.some((s) => s.kind === 'gnm_pose_prior'),
            true,
            '在线偷神态应向导演槽位注入 gnm_pose_prior'
          );
          return {
            directorSummary: '窗边半身氛围',
            imagePrompt: 'Portrait of <Picture 1> with atmosphere from <Picture 2> and pose from <Picture 3>.',
          };
        },
        generateImageFn: (async (req: any) => {
          onlineRefUrls = req.referenceUrls || [];
          return { imageUrl: '/media/steal-res.png', modelLabel: 'mock' };
        }) as any,
      }
    );
    await onlineOut.qaPromise;
    assert.equal(transferCalls, 1);
    assert.equal(onlineOut.shoot.gnmPoseStealApplied, true);
    assert.ok(onlineRefUrls.some((u) => u.includes('photoshoot-pose-priors')));
    assert.ok(onlineRefUrls.length <= 6);

    // 3. 离线 Worker -> 静默降级不报错
    let offlineTransferCalls = 0;
    const offlineOut = await createAndGeneratePhotoShoot(
      {
        personaId: ws.persona.id,
        styleReferenceImageUrl: '/media/hot-ref-closeup.png',
        styleReferenceMode: 'original',
        customPromptNote: '咖啡馆窗边午后氛围',
        batchCount: 1,
      },
      {
        customStorePath: ws.storePath,
        gnmLabDir: ws.labDir,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        extractReferenceDnaFn: async () => ({
          lightingAndColor: '柔和窗光',
          cameraAndLens: '50mm 半身近景',
          environmentTexture: '咖啡馆',
          poseAndMood: '微笑',
        }),
        probeGnmWorkerFn: async () => ({
          reachable: false,
          baseUrl: 'http://127.0.0.1:8190',
          checkedAt: new Date().toISOString(),
        }),
        transferGnmPoseFn: async () => {
          offlineTransferCalls += 1;
          throw new Error('should not call when offline');
        },
        planPromptFn: async () => ({
          directorSummary: '离线回退',
          imagePrompt: 'Candid portrait of <Picture 1> inspired by <Picture 2>.',
        }),
        generateImageFn: (async () => ({ imageUrl: '/media/fallback-res.png', modelLabel: 'mock' })) as any,
      }
    );
    await offlineOut.qaPromise;
    assert.equal(offlineTransferCalls, 0);
    assert.equal(offlineOut.shoot.gnmPoseStealApplied, undefined);
    assert.equal(offlineOut.succeededCount, 1);

    // 4. 全身远景参考图 -> 即使 Worker 在线也静默跳过偷神态
    let fullBodyTransferCalls = 0;
    const fullBodyOut = await createAndGeneratePhotoShoot(
      {
        personaId: ws.persona.id,
        styleReferenceImageUrl: '/media/hot-ref-fullbody.png',
        customPromptNote: '街头远景氛围',
        batchCount: 1,
      },
      {
        customStorePath: ws.storePath,
        gnmLabDir: ws.labDir,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        extractReferenceDnaFn: async () => ({
          lightingAndColor: '斜阳',
          cameraAndLens: '24mm 全身远景街拍',
          environmentTexture: '宽阔街道',
          poseAndMood: '远景步行',
        }),
        probeGnmWorkerFn: async () => ({
          reachable: true,
          baseUrl: 'http://127.0.0.1:8190',
          checkedAt: new Date().toISOString(),
        }),
        transferGnmPoseFn: async () => {
          fullBodyTransferCalls += 1;
          throw new Error('should skip full body ref');
        },
        planPromptFn: async () => ({
          directorSummary: '全身氛围',
          imagePrompt: 'Full-body street shot of <Picture 1> inspired by <Picture 2>.',
        }),
        generateImageFn: (async () => ({ imageUrl: '/media/fb-res.png', modelLabel: 'mock' })) as any,
      }
    );
    await fullBodyOut.qaPromise;
    assert.equal(fullBodyTransferCalls, 0);
    assert.equal(fullBodyOut.shoot.gnmPoseStealApplied, undefined);
  } finally {
    ws.cleanup();
  }
});

test('模块 4：成片后置「微调神态」在在线 3D 增量与离线本地两种模式下的生成、父子溯源与异步 QA', async () => {
  const ws = createTestWorkspace();
  try {
    await buildPersonaGnmIdentityPack(
      { personaId: ws.persona.id },
      {
        labDir: ws.labDir,
        customStorePath: ws.storePath,
        fetchFn: createMockGnmFetch(),
        getSettingsFn: () => MOCK_SETTINGS,
        loadImageBufferFn: async () => TINY_PNG_BUF,
        generateImageFn: (async () => ({ imageUrl: '/media/mv.png', modelLabel: 'mock' })) as any,
      }
    );

    const baseShoot = await createAndGeneratePhotoShoot(
      {
        personaId: ws.persona.id,
        customPromptNote: '午后书店抓拍',
        batchCount: 1,
      },
      {
        customStorePath: ws.storePath,
        gnmLabDir: ws.labDir,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        probeGnmWorkerFn: async () => ({
          reachable: false,
          baseUrl: 'http://127.0.0.1:8190',
          checkedAt: new Date().toISOString(),
        }),
        planPromptFn: async () => ({
          directorSummary: '书店抓拍',
          imagePrompt: 'Candid photo of <Picture 1> in bookstore.',
        }),
        generateImageFn: (async () => ({ imageUrl: '/media/orig-cand.png', modelLabel: 'mock' })) as any,
      }
    );
    await baseShoot.qaPromise;
    const origCand = baseShoot.executedCandidates[0]!;

    // 1. 在线模式：反推原图头姿 + 渲染 3D 增量先验 + 触发异步 QA
    let onlineQaCalled = 0;
    let renderedYaw = 0;
    const onlineAdj = await adjustPhotoShootCandidateExpression(
      {
        shootId: baseShoot.shoot.id,
        candidateId: origCand.id,
        preset: 'gentle_tilt',
      },
      {
        customStorePath: ws.storePath,
        gnmLabDir: ws.labDir,
        settingsOverride: MOCK_SETTINGS,
        loadImageBufferFn: async () => TINY_PNG_BUF,
        probeGnmWorkerFn: async () => ({
          reachable: true,
          baseUrl: 'http://127.0.0.1:8190',
          checkedAt: new Date().toISOString(),
        }),
        analyzeGnmPoseFn: async () => ({
          items: [
            {
              id: origCand.id,
              label: 'orig',
              detected: true,
              poseDeg: { yaw: 5, pitch: 0, roll: 0 },
              timingSec: 0.2,
            },
          ],
          timingSec: 0.2,
        }),
        renderGnmPriorFn: async (req) => {
          renderedYaw = req.yawDeg || 0;
          return {
            clayPngBase64: TINY_PNG_B64,
            depthPngBase64: TINY_PNG_B64,
            normalPngBase64: TINY_PNG_B64,
            effectiveIdentity: [],
            openxr: { top: [], weights68: [] },
            timingSec: 0.3,
          };
        },
        generateImageFn: (async (req: any) => {
          assert.ok(req.referenceUrls.includes('/media/orig-cand.png'));
          assert.ok(req.referenceUrls.some((u: string) => u.includes('ps-tweak-')));
          return { imageUrl: '/media/tweaked-online.png', modelLabel: 'mock' };
        }) as any,
        runQaFn: async () => {
          onlineQaCalled += 1;
          return {
            status: 'pass',
            summary: '微调后五官与构图保持一致',
            issues: [],
            checkedAt: new Date().toISOString(),
            rubricSource: 'ip-photo-qa',
          };
        },
      }
    );
    await onlineAdj.qaPromise;
    assert.equal(onlineAdj.mode, 'gnm_3d_online');
    assert.equal(renderedYaw, -15, '原图 yaw 5° + gentle_tilt 增量 -20° 应为 -15°');
    assert.equal(onlineAdj.adjustedCandidate.parentCandidateId, origCand.id);
    assert.equal(onlineAdj.adjustedCandidate.editScope, 'whole_image_constrained');
    assert.equal(onlineAdj.adjustedCandidate.expressionTweakPreset, 'gentle_tilt');
    assert.equal(onlineQaCalled, 1);

    // 2. 离线模式（Worker 断网）：复用本地离线包 + 约束重绘 Overlay + 父子溯源 + 异步 QA
    let offlineQaCalled = 0;
    let offlineRefs: string[] = [];
    const offlineAdj = await adjustPhotoShootCandidateExpression(
      {
        shootId: baseShoot.shoot.id,
        candidateId: origCand.id,
        preset: 'more_smile',
      },
      {
        customStorePath: ws.storePath,
        gnmLabDir: ws.labDir,
        settingsOverride: MOCK_SETTINGS,
        probeGnmWorkerFn: async () => ({
          reachable: false,
          baseUrl: 'http://127.0.0.1:8190',
          checkedAt: new Date().toISOString(),
        }),
        generateImageFn: (async (req: any) => {
          offlineRefs = req.referenceUrls || [];
          return { imageUrl: '/media/tweaked-offline.png', modelLabel: 'mock' };
        }) as any,
        runQaFn: async () => {
          offlineQaCalled += 1;
          return {
            status: 'pass',
            summary: '离线微调质检通过',
            issues: [],
            checkedAt: new Date().toISOString(),
            rubricSource: 'ip-photo-qa',
          };
        },
      }
    );
    await offlineAdj.qaPromise;
    assert.equal(offlineAdj.mode, 'offline_local');
    assert.equal(offlineAdj.adjustedCandidate.parentCandidateId, origCand.id);
    assert.equal(offlineAdj.adjustedCandidate.expressionTweakPreset, 'more_smile');
    assert.ok(
      offlineRefs.some((u) => u.includes('natural_smile-clay.png')),
      '离线微调应自动复用本地 priors/ 表情先验'
    );
    assert.equal(offlineQaCalled, 1);
  } finally {
    ws.cleanup();
  }
});

test('模块 5：拍后 3D 导演组图多样性体检（识别全正脸套娃挂黄牌 + 离线静默跳过）', async () => {
  // 1. 纯算法验证：全正脸同角度套娃应挂黄牌
  const cloneResult = evaluatePhotoShoot3dPoseDiversity([
    { candidateId: 'c1', detected: true, poseDeg: { yaw: 2, pitch: 1, roll: 0 }, topOpenxr: [{ label: 'LIP_CORNER_PULLER_L', value: 0.5 }] },
    { candidateId: 'c2', detected: true, poseDeg: { yaw: -3, pitch: 2, roll: 1 }, topOpenxr: [{ label: 'LIP_CORNER_PULLER_L', value: 0.45 }] },
    { candidateId: 'c3', detected: true, poseDeg: { yaw: 4, pitch: -1, roll: 0 } },
    { candidateId: 'c4', detected: true, poseDeg: { yaw: -1, pitch: 0, roll: 0 } },
  ]);
  assert.ok(cloneResult.groupQa);
  assert.equal(cloneResult.groupQa.status, 'warning');
  assert.equal(cloneResult.groupQa.isFrontalCloneRisk, true);
  assert.ok(cloneResult.groupQa.summary.includes('套娃'));
  assert.ok(cloneResult.candidateSummaries.get('c1')?.summary.includes('正脸平视'));

  // 2. 纯算法验证：角度错落有致应通过
  const diverseResult = evaluatePhotoShoot3dPoseDiversity([
    { candidateId: 'c1', detected: true, poseDeg: { yaw: -34, pitch: 10, roll: 0 } },
    { candidateId: 'c2', detected: true, poseDeg: { yaw: 40, pitch: -4, roll: 2 } },
    { candidateId: 'c3', detected: true, poseDeg: { yaw: 4, pitch: 2, roll: 0 } },
  ]);
  assert.ok(diverseResult.groupQa);
  assert.equal(diverseResult.groupQa.status, 'pass');
  assert.equal(diverseResult.groupQa.isFrontalCloneRisk, false);

  // 3. 端到端写入 shoot.poseDiversityQa 与 cand.gnm3dPoseSummary，并验证客户端脱敏投影
  const ws = createTestWorkspace();
  try {
    const out = await createAndGeneratePhotoShoot(
      {
        personaId: ws.persona.id,
        customPromptNote: '咖啡馆四连拍',
        batchCount: 3,
      },
      {
        customStorePath: ws.storePath,
        gnmLabDir: ws.labDir,
        settingsOverride: MOCK_SETTINGS,
        loadImageBufferFn: async () => TINY_PNG_BUF,
        probeGnmWorkerFn: async () => ({
          reachable: true,
          baseUrl: 'http://127.0.0.1:8190',
          checkedAt: new Date().toISOString(),
        }),
        analyzeGnmPoseFn: async (req) => ({
          items: req.images.map((im) => ({
            id: im.id,
            label: im.label,
            detected: true,
            poseDeg: { yaw: 2, pitch: 1, roll: 0 },
            tags: ['正脸'],
            topOpenxr: [{ index: 1, label: 'LIP_CORNER_PULLER_L', value: 0.4 }],
            timingSec: 0.1,
          })),
          timingSec: 0.3,
        }),
        planMultiShotFn: async () => ({
          seriesTitle: '咖啡馆测试组',
          directorSummary: '三连拍',
          shots: [1, 2, 3].map((i) => ({
            id: `sh-${i}`,
            shotTitle: `镜 ${i}`,
            shotType: '半身',
            sceneDetail: '窗边',
            poseAndMood: '微笑',
            imagePrompt: `Photo ${i} of <Picture 1>.`,
          })),
        }),
        generateImageFn: (async () => ({ imageUrl: '/media/c.png', modelLabel: 'mock' })) as any,
        runQaFn: async () => ({
          status: 'pass',
          summary: '画质通过',
          issues: [],
          checkedAt: new Date().toISOString(),
          rubricSource: 'ip-photo-qa',
        }),
      }
    );
    await out.qaPromise;

    const reloaded = getPhotoShootById(out.shoot.id, ws.storePath);
    assert.ok(reloaded?.poseDiversityQa);
    assert.equal(reloaded.poseDiversityQa.status, 'warning');
    assert.equal(reloaded.poseDiversityQa.isFrontalCloneRisk, true);
    assert.ok(reloaded.candidates[0]?.gnm3dPoseSummary?.detected);

    // 验证脱敏投影透出 3D 体检结果且严禁泄露 directorPrompt / contentSignature
    const clientShoot = sanitizePhotoShootForClient(reloaded);
    assert.equal(clientShoot.poseDiversityQa?.isFrontalCloneRisk, true);
    assert.ok(clientShoot.candidates[0]?.gnm3dPoseSummary?.summary);
    assert.equal('directorPrompt' in (clientShoot as unknown as Record<string, unknown>), false);
    assert.equal('contentSignature' in (clientShoot as unknown as Record<string, unknown>), false);

    // 4. 离线静默跳过 3D 体检，但原有视觉 QA 仍正常运行
    const offlineOut = await createAndGeneratePhotoShoot(
      {
        personaId: ws.persona.id,
        customPromptNote: '离线测试组',
        batchCount: 2,
      },
      {
        customStorePath: ws.storePath,
        gnmLabDir: ws.labDir,
        settingsOverride: MOCK_SETTINGS,
        probeGnmWorkerFn: async () => ({
          reachable: false,
          baseUrl: 'http://127.0.0.1:8190',
          checkedAt: new Date().toISOString(),
        }),
        analyzeGnmPoseFn: async () => {
          throw new Error('offline should not call analyze');
        },
        planMultiShotFn: async () => ({
          seriesTitle: '离线组',
          directorSummary: '两连拍',
          shots: [1, 2].map((i) => ({
            id: `off-${i}`,
            shotTitle: `离线镜 ${i}`,
            shotType: '半身',
            sceneDetail: '室外',
            poseAndMood: '自然',
            imagePrompt: `Offline photo ${i} of <Picture 1>.`,
          })),
        }),
        generateImageFn: (async () => ({ imageUrl: '/media/off.png', modelLabel: 'mock' })) as any,
        runQaFn: async () => ({
          status: 'pass',
          summary: '视觉 QA 正常通过',
          issues: [],
          checkedAt: new Date().toISOString(),
          rubricSource: 'ip-photo-qa',
        }),
      }
    );
    await offlineOut.qaPromise;
    const reloadedOffline = getPhotoShootById(offlineOut.shoot.id, ws.storePath);
    assert.equal(reloadedOffline?.poseDiversityQa, undefined);
    assert.equal(reloadedOffline?.candidates[0]?.qaReview?.status, 'pass');
  } finally {
    ws.cleanup();
  }
});

test('Skill-First 门禁联动：新增 3 份磁盘 Overlay .md 修改后立即触发内容哈希变化', () => {
  const tmpOv = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-ov-hash-'));
  try {
    const names = [
      'gnm-photoshoot-multiview.md',
      'ip-photo-gnm-guidance.md',
      'ip-photo-expression-tweak.md',
    ];
    for (const name of names) {
      const src = path.join(OVERLAYS_DIR, name);
      assert.equal(fs.existsSync(src), true, `缺少磁盘 Overlay: ${name}`);
      fs.copyFileSync(src, path.join(tmpOv, name));
    }

    const gnmSig1 = computeGnmLabOverlaySignature(tmpOv);
    fs.appendFileSync(path.join(tmpOv, 'gnm-photoshoot-multiview.md'), '\n<!-- v2 -->\n', 'utf8');
    const gnmSig2 = computeGnmLabOverlaySignature(tmpOv);
    assert.notEqual(gnmSig1, gnmSig2, '修改 gnm-photoshoot-multiview.md 必须立即改变签名');

    const psGuidance1 = computePhotoShootContentSignature({
      sceneId: 'custom',
      useGnm3dGuidance: true,
      candidStoryMode: true,
      overlayDir: tmpOv,
    });
    fs.appendFileSync(path.join(tmpOv, 'ip-photo-gnm-guidance.md'), '\n<!-- v2 -->\n', 'utf8');
    const psGuidance2 = computePhotoShootContentSignature({
      sceneId: 'custom',
      useGnm3dGuidance: true,
      candidStoryMode: true,
      overlayDir: tmpOv,
    });
    assert.notEqual(psGuidance1, psGuidance2, '修改 ip-photo-gnm-guidance.md 必须立即改变签名');

    const psTweak1 = computePhotoShootContentSignature({
      sceneId: 'custom',
      includeExpressionTweak: true,
      overlayDir: tmpOv,
    });
    fs.appendFileSync(path.join(tmpOv, 'ip-photo-expression-tweak.md'), '\n<!-- v2 -->\n', 'utf8');
    const psTweak2 = computePhotoShootContentSignature({
      sceneId: 'custom',
      includeExpressionTweak: true,
      overlayDir: tmpOv,
    });
    assert.notEqual(psTweak1, psTweak2, '修改 ip-photo-expression-tweak.md 必须立即改变签名');
  } finally {
    fs.rmSync(tmpOv, { recursive: true, force: true });
  }
});

test('图片加载门禁：resolveGnmLabMediaPath 与 loadImageUrlAsBuffer 支持 /gnm-lab-media/ 多级子路径并拦截路径穿越', async () => {
  const tmpLab = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-gnm-media-'));
  try {
    const mvDir = path.join(tmpLab, 'identity-packs', 'p-1', 'multiview');
    fs.mkdirSync(mvDir, { recursive: true });
    const mvFile = path.join(mvDir, 'left_profile.png');
    fs.writeFileSync(mvFile, TINY_PNG_BUF);

    const okPath = resolveGnmLabMediaPath(
      '/gnm-lab-media/identity-packs/p-1/multiview/left_profile.png?v=1',
      tmpLab
    );
    assert.equal(okPath, mvFile);

    // 路径穿越、反斜杠、隐藏文件全部拦截
    assert.equal(resolveGnmLabMediaPath('/gnm-lab-media/../secrets.png', tmpLab), null);
    assert.equal(resolveGnmLabMediaPath('/gnm-lab-media/a/../../etc/passwd', tmpLab), null);
    assert.equal(resolveGnmLabMediaPath('/gnm-lab-media/.hidden/a.png', tmpLab), null);
    assert.equal(resolveGnmLabMediaPath('/gnm-lab-media/foo\\bar.png', tmpLab), null);

    // 真实 loadImageUrlAsBuffer 读取不存在文件返回 null 而不抛错
    const missing = await loadImageUrlAsBuffer('/gnm-lab-media/nonexistent-smoke-check.png');
    assert.equal(missing, null);
  } finally {
    fs.rmSync(tmpLab, { recursive: true, force: true });
  }
});
