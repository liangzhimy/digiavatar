import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computePhotoShootContentSignature,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import {
  buildMultiShotPhotoDirectorContext,
  buildPhotoShootDirectorContext,
  buildPhotoShootQaContext,
  buildPhotoShootReferenceSlots,
  buildReferencePhotoDnaContext,
  formatReferenceDnaSummary,
  parseAndValidateShotPlan,
} from '../agents/photoShootAgent.js';
import {
  createAndGeneratePhotoShoot,
  getPhotoShootById,
  previewPhotoIdeaShots,
  startBatchCampaignShoots,
  startPhotoShootBackgroundJob,
} from '../ip/photoShootService.js';
import { createPersonaEntity } from '../store.js';
import { sanitizePhotoShootForClient } from '../index.js';
import type { PhotoReferenceDna, ProviderSettings } from '../types.js';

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
  defaultBatchCount: 1,
  enableVisionQa: true,
  theme: 'atelier-light',
};

const SAMPLE_DNA: PhotoReferenceDna = {
  lightingAndColor: '午后窗边自然侧逆光，暖调微黄环境反光，暗部保留轻颗粒细节',
  cameraAndLens: '手机主摄 28mm 随手平视抓拍，轻微广角透视与自然景深',
  environmentTexture: '街角旧木桌、咖啡纸杯与微杂乱的行人背景，真实生活密度',
  poseAndMood: '低头整理袖口的松弛瞬间，非摆拍自然呼吸感',
  sourceRealismRisk: 'real_candid',
};

test('实拍参考图融图 1：独立 .md 规范渐进式按需加载 + 内容哈希联动（无参考图绝不污染普通拍摄）', () => {
  const persona = createPersonaEntity({
    name: '林知夏',
    initialImageUrl: '/media/face-lock.png',
  });
  const lookVar = persona.variants.find((v) => !v.isFaceLockMaster)!;
  lookVar.committedImageUrl = '/media/look-1.png';

  // 1) 无参考图时：槽位无 style_ref，导演上下文不加载 ip-photo-reference-fusion
  const normalSlots = buildPhotoShootReferenceSlots({
    persona,
    outfitVariantId: lookVar.id,
  });
  assert.equal(normalSlots.some((s) => s.kind === 'style_ref'), false);

  const normalSingleCtx = buildPhotoShootDirectorContext({
    persona,
    sceneId: 'cafe-work',
    aspectRatio: '3:4',
    slots: normalSlots,
  });
  assert.equal(
    normalSingleCtx.loadedOverlays.includes('ip-photo-reference-fusion'),
    false,
    '未传实拍参考图时不得加载融图 Overlay'
  );
  assert.equal(normalSingleCtx.input.includes('styleReferenceFusion'), false);

  const normalMultiCtx = buildMultiShotPhotoDirectorContext({
    persona,
    ideaBrief: '下午在书店翻杂志',
    aspectRatio: '3:4',
    shotCount: 4,
    slots: normalSlots,
  });
  assert.equal(
    normalMultiCtx.loadedOverlays.includes('ip-photo-reference-fusion'),
    false,
    '未传实拍参考图时多镜上下文也不得加载融图 Overlay'
  );

  // 2) 上传实拍参考图后：严格排在 <Picture 2>（face_lock 后、outfit_look 前），自动加载融图 Overlay 与摄影基因
  const fusionSlots = buildPhotoShootReferenceSlots({
    persona,
    styleReferenceImageUrl: '/media/xhs-real-ref.jpg',
    styleReferenceMode: 'close_vibe',
    outfitVariantId: lookVar.id,
    productImageUrl: '/media/cup.png',
    productName: '随行杯',
  });
  assert.deepEqual(
    fusionSlots.map((s) => ({ index: s.index, kind: s.kind, imageUrl: s.imageUrl })),
    [
      { index: 1, kind: 'face_lock', imageUrl: '/media/face-lock.png' },
      { index: 2, kind: 'style_ref', imageUrl: '/media/xhs-real-ref.jpg' },
      { index: 3, kind: 'outfit_look', imageUrl: '/media/look-1.png' },
      { index: 4, kind: 'product', imageUrl: '/media/cup.png' },
    ]
  );
  assert.ok(fusionSlots[1]!.label.includes('贴近氛围模式'));

  const fusionSingleCtx = buildPhotoShootDirectorContext({
    persona,
    aspectRatio: '3:4',
    styleReferenceMode: 'close_vibe',
    styleReferenceDna: SAMPLE_DNA,
    slots: fusionSlots,
  });
  assert.ok(fusionSingleCtx.loadedOverlays.includes('ip-photo-reference-fusion'));
  assert.ok(fusionSingleCtx.instructions.includes('真景贴假脸'));
  assert.ok(fusionSingleCtx.input.includes('"mode": "close_vibe"'));
  assert.ok(fusionSingleCtx.input.includes('手机主摄 28mm'));

  const fusionMultiCtx = buildMultiShotPhotoDirectorContext({
    persona,
    aspectRatio: '3:4',
    shotCount: 4,
    styleReferenceMode: 'original',
    styleReferenceDna: SAMPLE_DNA,
    slots: fusionSlots,
  });
  assert.ok(fusionMultiCtx.loadedOverlays.includes('ip-photo-reference-fusion'));
  assert.ok(fusionMultiCtx.input.includes('"mode": "original"'));

  // 3) 视觉 DNA 拆解规范从磁盘加载，QA 规范包含融图核验提示
  const dnaCtx = buildReferencePhotoDnaContext();
  assert.ok(dnaCtx.loadedOverlays.includes('ip-photo-reference-dna'));
  assert.ok(dnaCtx.promptText.includes('彻底剥离原图人物身份'));

  const qaCtx = buildPhotoShootQaContext({
    sceneName: '实拍参考图重构',
    aspectRatio: '3:4',
    hasFaceRef: true,
    hasStyleRef: true,
    hasProductRef: false,
  });
  assert.ok(qaCtx.promptText.includes('实拍氛围参考图'));
  assert.ok(qaCtx.promptText.includes('真景贴假脸'));
});

test('实拍参考图融图 2：修改融图/拆解 .md 立即改变内容哈希，切换融合模式立即改变签名', () => {
  const tmpOverlayDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-ref-fusion-ov-'));
  try {
    const fusionMd = path.join(tmpOverlayDir, 'ip-photo-reference-fusion.md');
    const dnaMd = path.join(tmpOverlayDir, 'ip-photo-reference-dna.md');
    fs.writeFileSync(
      fusionMd,
      '---\nid: ip-photo-reference-fusion\nname: 融图规范\nstage: photo-shoot\nscope: reference-fusion\nappliesTo: ["*"]\nenabled: true\n---\n规则 v1',
      'utf8'
    );
    fs.writeFileSync(
      dnaMd,
      '---\nid: ip-photo-reference-dna\nname: 拆解规范\nstage: photo-shoot\nscope: reference-dna\nappliesTo: ["*"]\nenabled: true\n---\n拆解 v1',
      'utf8'
    );

    const discovered = scanDiskOverlays({
      stage: 'photo-shoot',
      scopes: ['reference-fusion', 'reference-dna'],
      overlayDir: tmpOverlayDir,
    });
    assert.equal(discovered.length, 2);

    const sigNoRef = computePhotoShootContentSignature({
      sceneId: 'custom',
      hasStyleReference: false,
      overlayDir: tmpOverlayDir,
    });
    const sigOriginal = computePhotoShootContentSignature({
      sceneId: 'custom',
      hasStyleReference: true,
      styleReferenceMode: 'original',
      overlayDir: tmpOverlayDir,
    });
    const sigCloseVibe = computePhotoShootContentSignature({
      sceneId: 'custom',
      hasStyleReference: true,
      styleReferenceMode: 'close_vibe',
      overlayDir: tmpOverlayDir,
    });
    assert.notEqual(sigNoRef, sigOriginal, '启用参考图必须改变内容签名');
    assert.notEqual(sigOriginal, sigCloseVibe, '切换融合模式必须改变内容签名');

    fs.writeFileSync(fusionMd, fs.readFileSync(fusionMd, 'utf8').replace('v1', 'v2'), 'utf8');
    const sigAfterFusionEdit = computePhotoShootContentSignature({
      sceneId: 'custom',
      hasStyleReference: true,
      styleReferenceMode: 'original',
      overlayDir: tmpOverlayDir,
    });
    assert.notEqual(sigOriginal, sigAfterFusionEdit, '编辑融图 .md 必须立即改变内容签名');

    fs.writeFileSync(dnaMd, fs.readFileSync(dnaMd, 'utf8').replace('v1', 'v2'), 'utf8');
    const sigAfterDnaEdit = computePhotoShootContentSignature({
      sceneId: 'custom',
      hasStyleReference: true,
      styleReferenceMode: 'original',
      overlayDir: tmpOverlayDir,
    });
    assert.notEqual(sigAfterFusionEdit, sigAfterDnaEdit, '编辑拆解 .md 必须立即改变内容签名');
  } finally {
    fs.rmSync(tmpOverlayDir, { recursive: true, force: true });
  }
});

test('实拍参考图融图 3：零文字仅传参考图可直接拍多张，DNA 仅拆解 1 次，双图入模且 QA 同步收到参考图', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-ref-fusion-shoot-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({
      name: '苏晚晴',
      initialImageUrl: '/media/su-face.png',
    });
    fs.writeFileSync(
      tmpStore,
      JSON.stringify({
        version: 1,
        personas: [persona],
        photoShoots: [],
        photoCampaigns: [],
        videoClips: [],
        favoriteYoliokuIds: [],
        settings: {},
        updatedAt: new Date().toISOString(),
      }),
      'utf8'
    );

    let dnaCalls = 0;
    const seenGenRefUrls: string[][] = [];
    const seenQaStyleRefs: Array<string | undefined> = [];

    const out = await createAndGeneratePhotoShoot(
      {
        personaId: persona.id,
        styleReferenceImageUrl: '/media/xhs-candid-sample.jpg',
        styleReferenceMode: 'original',
        aspectRatio: '3:4',
        batchCount: 2,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        extractReferenceDnaFn: async (args) => {
          dnaCalls += 1;
          assert.equal(args.imageUrl, '/media/xhs-candid-sample.jpg');
          return SAMPLE_DNA;
        },
        planMultiShotFn: async (args) => {
          assert.equal(args.styleReferenceMode, 'original');
          assert.equal(args.styleReferenceDna?.cameraAndLens, SAMPLE_DNA.cameraAndLens);
          assert.equal(args.slots.length, 2);
          assert.equal(args.slots[0]?.kind, 'face_lock');
          assert.equal(args.slots[1]?.kind, 'style_ref');
          return {
            seriesTitle: '午后窗边松弛实拍',
            directorSummary: '参考实拍侧逆光与 28mm 质感，结合数字人重构两张日常抓拍',
            shots: [
              {
                id: 'sh-1',
                shotTitle: '窗边半身抓拍',
                shotType: '28mm中景',
                sceneDetail: '街角咖啡窗边自然光',
                poseAndMood: '低头轻笑整理袖口',
                imagePrompt: 'SECRET_FUSION_PROMPT_1 <Picture 1> <Picture 2>',
              },
              {
                id: 'sh-2',
                shotTitle: '推门回眸',
                shotType: '35mm近中景',
                sceneDetail: '木质门框自然逆光',
                poseAndMood: '自然回头看镜头',
                imagePrompt: 'SECRET_FUSION_PROMPT_2 <Picture 1> <Picture 2>',
              },
            ],
          };
        },
        generateImageFn: async (args) => {
          seenGenRefUrls.push(args.referenceUrls || []);
          return {
            imageUrl: `/media/fused-${seenGenRefUrls.length}.png`,
            modelLabel: 'gpt-image-2.6',
            aspectRatio: '3:4',
          };
        },
        runQaFn: async (args) => {
          seenQaStyleRefs.push(args.styleReferenceImageUrl);
          return {
            status: 'pass',
            summary: '人脸与自然环境光融合自然，无 AI 塑料感',
            issues: [],
            checkedAt: new Date().toISOString(),
            rubricSource: 'ip-photo-qa',
          };
        },
      }
    );

    assert.equal(dnaCalls, 1, '多镜头连拍时同一张参考图仅做 1 次视觉 DNA 拆解');
    assert.equal(out.succeededCount, 2);
    assert.equal(seenGenRefUrls.length, 2);
    assert.deepEqual(seenGenRefUrls[0], ['/media/su-face.png', '/media/xhs-candid-sample.jpg']);
    assert.deepEqual(seenGenRefUrls[1], ['/media/su-face.png', '/media/xhs-candid-sample.jpg']);

    await out.qaPromise;
    assert.deepEqual(seenQaStyleRefs, [
      '/media/xhs-candid-sample.jpg',
      '/media/xhs-candid-sample.jpg',
    ]);

    const saved = getPhotoShootById(out.shoot.id, tmpStore)!;
    assert.equal(saved.styleReferenceImageUrl, '/media/xhs-candid-sample.jpg');
    assert.equal(saved.styleReferenceMode, 'original');
    assert.ok(saved.styleReferenceSummary?.includes('午后窗边自然侧逆光'));

    // 客户端脱敏：公开参考图与安全基因摘要，严禁泄露内部提示词
    const pub = sanitizePhotoShootForClient(saved);
    assert.equal(pub.styleReferenceImageUrl, '/media/xhs-candid-sample.jpg');
    assert.equal(pub.styleReferenceMode, 'original');
    assert.equal(pub.styleReferenceSummary, saved.styleReferenceSummary);
    assert.equal(JSON.stringify(pub).includes('SECRET_FUSION_PROMPT'), false);

    // 自由想法裂变预览也支持零文字仅凭参考图
    const preview = await previewPhotoIdeaShots(
      {
        personaId: persona.id,
        ideaBrief: '',
        styleReferenceImageUrl: '/media/xhs-candid-sample.jpg',
        styleReferenceMode: 'close_vibe',
        shotCount: 2,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        extractReferenceDnaFn: async () => SAMPLE_DNA,
        planMultiShotFn: async (args) => {
          assert.equal(args.styleReferenceMode, 'close_vibe');
          assert.equal(args.slots[1]?.kind, 'style_ref');
          return {
            seriesTitle: '参考实拍氛围裂变',
            directorSummary: '两张差异化实拍视角',
            shots: [
              {
                id: 'p1',
                shotTitle: '镜头 1',
                shotType: '中景',
                sceneDetail: '自然窗边',
                poseAndMood: '松弛看窗外',
                imagePrompt: 'HIDDEN_PROMPT',
              },
              {
                id: 'p2',
                shotTitle: '镜头 2',
                shotType: '近景',
                sceneDetail: '街角侧光',
                poseAndMood: '轻笑回眸',
                imagePrompt: 'HIDDEN_PROMPT_2',
              },
            ],
          };
        },
      }
    );
    assert.equal(preview.shots.length, 2);
    assert.equal(JSON.stringify(preview).includes('HIDDEN_PROMPT'), false);
  } finally {
    if (fs.existsSync(tmpStore)) fs.unlinkSync(tmpStore);
  }
});

test('实拍参考图融图 4：异步后台拍摄与多企划批量拍摄均共享 1 次视觉拆解并回写摘要', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-ref-fusion-batch-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({
      name: '陈屿',
      initialImageUrl: '/media/chen-face.png',
    });
    fs.writeFileSync(
      tmpStore,
      JSON.stringify({
        version: 1,
        personas: [persona],
        photoShoots: [],
        photoCampaigns: [],
        videoClips: [],
        favoriteYoliokuIds: [],
        settings: {},
        updatedAt: new Date().toISOString(),
      }),
      'utf8'
    );

    let bgDnaCalls = 0;
    const bgJob = await startPhotoShootBackgroundJob(
      {
        personaId: persona.id,
        styleReferenceImageUrl: '/media/real-street-1.jpg',
        styleReferenceMode: 'close_vibe',
        plannedShots: [
          {
            id: 's1',
            shotTitle: '街角步行',
            shotType: '35mm全身',
            sceneDetail: '傍晚蓝调街口',
            poseAndMood: '自然大步走',
          },
          {
            id: 's2',
            shotTitle: '咖啡外摆',
            shotType: '50mm半身',
            sceneDetail: '木桌与玻璃反光',
            poseAndMood: '低头看手机微笑',
          },
        ],
      },
      {},
      {
        customStorePath: tmpStore,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        extractReferenceDnaFn: async () => {
          bgDnaCalls += 1;
          return {
            ...SAMPLE_DNA,
            sourceRealismRisk: 'ai_or_heavy_filter',
            sourceRiskNote: '原图美颜较重，建议换自然随手拍',
          };
        },
        planPromptFn: async (args) => {
          assert.equal(args.styleReferenceMode, 'close_vibe');
          assert.ok(args.styleReferenceDna);
          return {
            directorSummary: '双图重构完成',
            imagePrompt: 'PROMPT <Picture 1> <Picture 2>',
          };
        },
        generateImageFn: async () => ({
          imageUrl: `/media/bg-${Math.random().toString(36).slice(2, 7)}.png`,
          modelLabel: 'gpt-image-2.6',
          aspectRatio: '9:16',
        }),
      }
    );
    await bgJob.completionPromise;
    assert.equal(bgDnaCalls, 1, '并行流水线多张分镜仍只拆解 1 次参考图 DNA');
    const bgSaved = getPhotoShootById(bgJob.shoot.id, tmpStore)!;
    assert.equal(bgSaved.generationStatus, 'ready');
    assert.ok(bgSaved.styleReferenceSummary?.includes('提示：原图美颜较重'));

    // 批量 2 套企划共享同一张参考图时，也只拆解 1 次
    let batchDnaCalls = 0;
    const batch = await startBatchCampaignShoots(
      {
        personaId: persona.id,
        styleReferenceImageUrl: '/media/real-batch-ref.jpg',
        styleReferenceMode: 'original',
        items: [
          { campaignTitle: '企划 A', sceneSetting: '咖啡馆', shotCount: 1 },
          { campaignTitle: '企划 B', sceneSetting: '书店', shotCount: 1 },
        ],
      },
      {},
      {
        customStorePath: tmpStore,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        extractReferenceDnaFn: async () => {
          batchDnaCalls += 1;
          return SAMPLE_DNA;
        },
        planMultiShotFn: async (args) => {
          assert.equal(args.styleReferenceDna?.lightingAndColor, SAMPLE_DNA.lightingAndColor);
          assert.equal(args.styleReferenceMode, 'original');
          return {
            seriesTitle: args.campaignTitle || '批量企划',
            directorSummary: '批量重构完成',
            shots: [
              {
                id: 'bsh-1',
                shotTitle: '自然实拍',
                shotType: '35mm中景',
                sceneDetail: args.sceneSetting || '街角实拍',
                poseAndMood: '松弛微笑',
                imagePrompt: 'BATCH_PROMPT <Picture 1> <Picture 2>',
              },
            ],
          };
        },
        generateImageFn: async () => ({
          imageUrl: `/media/batch-${Math.random().toString(36).slice(2, 7)}.png`,
          modelLabel: 'gpt-image-2.6',
          aspectRatio: '9:16',
        }),
      }
    );
    await batch.completionPromise;
    assert.equal(batchDnaCalls, 1, '批量多套企划共享参考图时仅拆解 1 次');
    for (const sh of batch.shoots) {
      const latest = getPhotoShootById(sh.id, tmpStore)!;
      assert.equal(latest.generationStatus, 'ready');
      assert.equal(latest.styleReferenceImageUrl, '/media/real-batch-ref.jpg');
      assert.ok(latest.styleReferenceSummary?.includes('午后窗边自然侧逆光'));
    }

    assert.equal(formatReferenceDnaSummary(null), undefined);
  } finally {
    if (fs.existsSync(tmpStore)) fs.unlinkSync(tmpStore);
  }
});

test('实拍参考图融图 5：无锁脸图仅有氛围图时严禁借用氛围人物身份', () => {
  const noFacePersona = createPersonaEntity({ name: '无锁脸测试' });
  noFacePersona.coverImageUrl = undefined;
  for (const v of noFacePersona.variants) {
    v.committedImageUrl = undefined;
    v.candidates = [];
  }
  const slots = buildPhotoShootReferenceSlots({
    persona: noFacePersona,
    styleReferenceImageUrl: '/media/vibe-only.jpg',
    styleReferenceMode: 'close_vibe',
  });
  assert.deepEqual(
    slots.map((s) => ({ index: s.index, kind: s.kind })),
    [{ index: 1, kind: 'style_ref' }]
  );

  // 如果模型错误把氛围图 <Picture 1> 当作 face_lock，校验器必须纠正并重建分工
  const reconciled = parseAndValidateShotPlan(
    {
      framing: 'waist_up',
      references: [{ tag: '<Picture 1>', kind: 'face_lock' }],
    },
    slots
  );
  assert.equal(reconciled?.referenceReconciled, true);
  assert.deepEqual(reconciled?.references, [{ tag: '<Picture 1>', kind: 'style_ref' }]);
});
