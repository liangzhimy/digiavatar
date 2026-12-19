import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computePhotoShootContentSignature,
  getPhotoSceneTemplateById,
  listPublicPhotoSceneTemplates,
  scanAllSkills,
  scanDiskOverlays,
  scanPhotoSceneTemplates,
} from '../skills/skillRegistry.js';
import {
  buildMultiShotPhotoDirectorContext,
  buildPhotoCampaignPlannerContext,
  buildPhotoShootDirectorContext,
  buildPhotoShootQaContext,
  buildPhotoShootReferenceSlots,
} from '../agents/photoShootAgent.js';
import {
  applyPhotoShootQaFix,
  createAndGeneratePhotoShoot,
  deletePhotoCampaign,
  deletePhotoShoot,
  generateAndSavePhotoCampaigns,
  getPhotoShootById,
  listPhotoCampaigns,
  listPhotoShoots,
  previewPhotoIdeaShots,
  startBatchCampaignShoots,
  startPhotoShootBackgroundJob,
  updatePhotoShoot,
} from '../ip/photoShootService.js';
import { createIpPostFromPhotoShoot } from '../ip/ipPostService.js';
import { createVideoClip } from '../video/videoWorkbenchService.js';
import { createPersonaEntity, loadStore, mutateStore } from '../store.js';
import { sanitizePhotoShootForClient } from '../index.js';
import { resolveImageApiSize } from '../providers/imageProvider.js';
import { PROJECT_ROOT } from '../paths.js';
import {
  DEFAULT_PHOTO_SHOOT_ASPECT_RATIO,
  PHOTO_SHOOT_RATIO_OPTIONS,
  resolveCampaignShootAspectRatio,
  resolvePhotoShootPlatformDefaultRatio,
} from '../../src/utils/photoShootRatio.js';
import type { ProviderSettings } from '../types.js';

const BUILTIN_SCENE_IDS = [
  'cafe-work',
  'street-ootd',
  'desk-knowledge',
  'home-cozy',
  'product-showcase',
  'travel-airport',
  'outdoor-golden',
  'podcast-talk',
];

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

test('场景写真 1：首批 8 套场景模板从磁盘 .md 动态扫描且不污染 Skill 目录', () => {
  const scenes = scanPhotoSceneTemplates();
  const ids = scenes.map((s) => s.id);
  for (const id of BUILTIN_SCENE_IDS) {
    assert.ok(ids.includes(id), `缺少内置场景模板 ${id}`);
  }
  for (const sc of scenes) {
    assert.ok(sc.recommendedRatios.length > 0);
    assert.ok(sc.directorNotes.length > 80, `${sc.id} 摄影指引正文不应为空`);
  }
  assert.equal(scanAllSkills().some((s) => s.id === 'photo-scenes'), false);

  // 公开目录严格脱敏
  const pub = listPublicPhotoSceneTemplates();
  assert.ok(pub.length >= 8);
  for (const item of pub) {
    const keys = Object.keys(item);
    assert.equal(keys.includes('filePath'), false);
    assert.equal(keys.includes('contentHash'), false);
    assert.equal(keys.includes('directorNotes'), false);
  }
});

test('场景写真 2：零白名单热插拔场景 .md + 内容哈希联动变更 + Overlay 阶段隔离', () => {
  const tmpSceneDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-photo-scene-'));
  try {
    const fp = path.join(tmpSceneDir, 'gym-morning.md');
    fs.writeFileSync(
      fp,
      '---\nid: gym-morning\nname: 晨间健身\ncategory: lifestyle\nrecommendedRatios: ["3:4", "9:16"]\nsupportsProductImage: true\norder: 5\n---\n# 晨间健身指引 v1',
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpSceneDir, 'hidden.md'),
      '---\nid: hidden\nenabled: false\n---\n停用',
      'utf8'
    );

    const discovered = scanPhotoSceneTemplates(tmpSceneDir);
    assert.deepEqual(discovered.map((s) => s.id), ['gym-morning']);
    assert.equal(discovered[0]?.supportsProductImage, true);

    const sigBefore = computePhotoShootContentSignature({
      sceneId: 'gym-morning',
      platformId: 'xiaohongshu',
      sceneDir: tmpSceneDir,
    });
    fs.writeFileSync(fp, fs.readFileSync(fp, 'utf8').replace('v1', 'v2'), 'utf8');
    const sigAfter = computePhotoShootContentSignature({
      sceneId: 'gym-morning',
      platformId: 'xiaohongshu',
      sceneDir: tmpSceneDir,
    });
    assert.notEqual(sigBefore, sigAfter, '场景 .md 正文变更必须触发内容哈希签名变化');

    // Overlay 阶段隔离：photo-shoot 不得污染 character 或 video
    const genOverlays = scanDiskOverlays({ stage: 'photo-shoot', scopes: ['generation'] });
    const qaOverlays = scanDiskOverlays({ stage: 'photo-shoot', scopes: ['qa'] });
    assert.ok(genOverlays.some((o) => o.id === 'ip-photo-realism'));
    assert.ok(qaOverlays.some((o) => o.id === 'ip-photo-qa'));
    assert.equal(scanDiskOverlays({ stage: 'character' }).some((o) => o.id === 'ip-photo-realism'), false);
    assert.equal(scanDiskOverlays({ stage: 'video' }).some((o) => o.id === 'ip-photo-realism'), false);
  } finally {
    fs.rmSync(tmpSceneDir, { recursive: true, force: true });
  }
});

test('场景写真 3：渐进式披露上下文仅加载命中的单场景与单平台 + 多槽位参考图精准编排', () => {
  const persona = createPersonaEntity({
    name: '林知夏',
    initialImageUrl: '/media/face-lock.png',
  });
  const lookVar = persona.variants.find((v) => !v.isFaceLockMaster)!;
  lookVar.committedImageUrl = '/media/look-1.png';

  const slots = buildPhotoShootReferenceSlots({
    persona,
    outfitVariantId: lookVar.id,
    productImageUrl: '/media/product-cup.png',
    productName: '手冲随行杯',
  });
  assert.equal(slots.length, 3);
  assert.equal(slots[0]?.kind, 'face_lock');
  assert.equal(slots[0]?.imageUrl, '/media/face-lock.png');
  assert.equal(slots[1]?.kind, 'outfit_look');
  assert.equal(slots[1]?.imageUrl, '/media/look-1.png');
  assert.equal(slots[2]?.kind, 'product');
  assert.equal(slots[2]?.imageUrl, '/media/product-cup.png');

  const ctx = buildPhotoShootDirectorContext({
    persona,
    sceneId: 'cafe-work',
    platformId: 'xiaohongshu',
    aspectRatio: '3:4',
    slots,
  });
  assert.ok(ctx.loadedOverlays.includes('ip-photo-realism'));
  assert.ok(ctx.instructions.includes('咖啡馆办公'), '应加载当前选中的咖啡馆场景');
  assert.ok(ctx.instructions.includes('小红书'), '应加载当前选中的小红书平台卡');
  assert.equal(ctx.instructions.includes('播客 / 访谈现场'), false, '绝不应把无关场景塞入提示词');
  assert.equal(ctx.instructions.includes('哔哩哔哩'), false, '绝不应把无关平台卡塞入提示词');

  const qaCtx = buildPhotoShootQaContext({
    sceneName: '咖啡馆办公',
    aspectRatio: '3:4',
    hasFaceRef: true,
    hasProductRef: true,
  });
  assert.ok(qaCtx.promptText.includes('五官身份一致'));
  assert.ok(qaCtx.rubricSource.includes('ip-photo-qa'));
});

test('场景写真 4：并发出图先展示原图 + 后台异步 QA 挂黄牌 + 一键重修 + 严格脱敏与旧数据兼容', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-photo-shoot-${Date.now()}.json`);
  try {
    // 写入一份不含 photoShoots 字段的旧 store.json 验证向后兼容
    const persona = createPersonaEntity({
      name: '苏晚晴',
      initialImageUrl: '/media/su-face.png',
    });
    fs.writeFileSync(
      tmpStore,
      JSON.stringify({
        version: 1,
        personas: [persona],
        videoClips: [],
        favoriteYoliokuIds: [],
        settings: {},
        updatedAt: new Date().toISOString(),
      }),
      'utf8'
    );
    const loadedLegacy = loadStore(tmpStore);
    assert.deepEqual(loadedLegacy.photoShoots, []);

    let genCounter = 0;
    let releaseQa!: () => void;
    const qaGate = new Promise<void>((resolve) => {
      releaseQa = resolve;
    });

    const out = await createAndGeneratePhotoShoot(
      {
        personaId: persona.id,
        sceneId: 'product-showcase',
        platformId: 'xiaohongshu',
        aspectRatio: '3:4',
        productImageUrl: '/media/serum.png',
        productName: '发光精华',
        batchCount: 2,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        planPromptFn: async () => ({
          directorSummary: '窗边自然光手持精华液近中景抓拍',
          imagePrompt: 'INTERNAL_SECRET_PROMPT <Picture 1> <Picture 2>',
        }),
        generateImageFn: async () => {
          genCounter += 1;
          return {
            imageUrl: `/media/shoot-${genCounter}.png`,
            modelLabel: 'secret-model-x',
            aspectRatio: '3:4',
          };
        },
        runQaFn: async (p) => {
          await qaGate;
          return {
            status: 'warning',
            summary: '右手握持瓶身略显僵硬',
            issues: [
              {
                category: '手部物理',
                severity: 'medium',
                description: '右手食指略微穿入瓶盖边缘',
                fixHint: '自然舒展手指轻托瓶身底部',
              },
            ],
            suggestedFixPrompt: '保留场景与脸部，修正右手握持瓶身细节',
            checkedAt: new Date().toISOString(),
            rubricSource: 'ip-photo-qa',
          };
        },
      }
    );

    // 1) 先展示后质检：创建接口返回时图片已落盘且 QA 处于 pending（未阻塞等待）
    assert.equal(out.succeededCount, 2);
    assert.equal(out.failedCount, 0);
    assert.equal(out.shoot.candidates.length, 2);
    assert.equal(out.shoot.candidates[0]?.qaReview?.status, 'pending');

    // 2) 放行异步 QA，确认后台自动挂黄牌
    releaseQa();
    await out.qaPromise;

    const refreshed = getPhotoShootById(out.shoot.id, tmpStore)!;
    assert.equal(refreshed.candidates[0]?.qaReview?.status, 'warning');
    assert.equal(refreshed.candidates[0]?.qaReview?.issues.length, 1);

    // 3) 客户端脱敏检查：严禁泄露内部提示词、哈希、模型名与 suggestedFixPrompt 原文
    const pubShoot = sanitizePhotoShootForClient(refreshed);
    const serialized = JSON.stringify(pubShoot);
    assert.equal(serialized.includes('INTERNAL_SECRET_PROMPT'), false);
    assert.equal(serialized.includes('secret-model-x'), false);
    assert.equal(serialized.includes('修正右手握持瓶身细节'), false);
    assert.equal(pubShoot.candidates[0]?.qaReview?.hasAutoFix, true);

    // 4) 一键按黄牌建议重修
    const fixed = await applyPhotoShootQaFix(
      {
        shootId: refreshed.id,
        candidateId: refreshed.candidates[0]!.id,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        generateImageFn: async (args) => {
          assert.equal(args.requireAllReferences, true);
          assert.equal(args.inputFidelity, 'high');
          assert.equal(args.realismDegrade, undefined);
          assert.equal(args.referenceUrls?.[0], refreshed.candidates[0]!.imageUrl);
          assert.ok(args.referenceUrls?.includes('/media/su-face.png'));
          assert.ok(args.referenceUrls?.includes('/media/serum.png'));
          return {
            imageUrl: '/media/shoot-fixed.png',
            modelLabel: 'secret-model-x',
            aspectRatio: '3:4',
          };
        },
        runQaFn: async () => ({
          status: 'pass',
          summary: '手部自然，五官与商品融合良好',
          issues: [],
          checkedAt: new Date().toISOString(),
          rubricSource: 'ip-photo-qa',
        }),
      }
    );
    await fixed.qaPromise;
    const afterFix = getPhotoShootById(refreshed.id, tmpStore)!;
    assert.equal(afterFix.candidates.length, 3);
    assert.equal(afterFix.selectedCandidateId, fixed.fixedCandidate.id);
    assert.equal(afterFix.candidates[0]?.qaReview?.status, 'pass');

    // 5) 收藏、列表与写真→视频无缝带入
    const starred = updatePhotoShoot(afterFix.id, { starred: true }, tmpStore);
    assert.equal(starred?.starred, true);
    assert.equal(listPhotoShoots(persona.id, tmpStore).length, 1);

    const clip = createVideoClip(
      {
        title: '写真转动态',
        personaIds: [persona.id],
        aspectRatio: '3:4',
        extraSlots: [
          {
            id: 'slot-photo-1',
            name: '场景写真首帧',
            imageUrl: fixed.fixedCandidate.imageUrl,
            source: 'upload',
            personaId: persona.id,
            personaName: persona.name,
            roleHint: '首帧场景参考',
          },
        ],
      },
      tmpStore
    );
    assert.equal(clip.referenceSlots[0]?.imageUrl, '/media/shoot-fixed.png');
    assert.ok(clip.referenceSlots.some((s) => s.imageUrl === '/media/su-face.png'));

    // 6) 删除
    assert.equal(deletePhotoShoot(afterFix.id, tmpStore), true);
    assert.equal(listPhotoShoots(persona.id, tmpStore).length, 0);
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});

test('场景写真 5：并发拍摄部分失败时准确统计成功与失败数（用于自动退回未成功次数）', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-photo-partial-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({ name: '陈序', initialImageUrl: '/media/chen.png' });
    mutateStore((s) => {
      s.personas = [persona];
    }, tmpStore);

    let calls = 0;
    const out = await createAndGeneratePhotoShoot(
      {
        personaId: persona.id,
        sceneId: 'cafe-work',
        batchCount: 2,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        planPromptFn: async () => ({
          directorSummary: '咖啡馆办公抓拍',
          imagePrompt: 'prompt',
        }),
        generateImageFn: async () => {
          calls += 1;
          if (calls === 2) throw new Error('模拟单槽超时');
          return {
            imageUrl: '/media/chen-cafe.png',
            modelLabel: 'test',
            aspectRatio: '3:4',
          };
        },
      }
    );
    assert.equal(out.succeededCount, 1);
    assert.equal(out.failedCount, 1);
    assert.equal(out.shoot.candidates.length, 1);
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});

test('场景写真 6：非阻塞后台拍摄任务立即返回 generating 状态并在后台落盘成片与退费回调', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-photo-bg-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({ name: '林知夏', initialImageUrl: '/media/lin.png' });
    mutateStore((s) => {
      s.personas = [persona];
    }, tmpStore);

    let finishedStats: { succeededCount: number; failedCount: number } | null = null;
    const { shoot, completionPromise } = await startPhotoShootBackgroundJob(
      {
        personaId: persona.id,
        sceneId: 'cafe-work',
        batchCount: 1,
      },
      {
        onFinished: (st) => {
          finishedStats = st;
        },
      },
      {
        customStorePath: tmpStore,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        planPromptFn: async () => ({
          directorSummary: '窗边咖啡馆抓拍',
          imagePrompt: 'prompt',
        }),
        generateImageFn: async (args) => {
          assert.equal(args.inputFidelity, 'high');
          assert.equal(args.requireAllReferences, true);
          assert.equal(args.realismDegrade, undefined);
          return {
            imageUrl: '/media/bg-cafe.png',
            modelLabel: 'test',
            aspectRatio: '3:4',
          };
        },
      }
    );

    assert.equal(shoot.generationStatus, 'generating');
    await completionPromise;

    const done = getPhotoShootById(shoot.id, tmpStore)!;
    assert.equal(done.generationStatus, 'ready');
    assert.equal(done.candidates[0]?.imageUrl, '/media/bg-cafe.png');
    assert.deepEqual(finishedStats, { succeededCount: 1, failedCount: 0 });
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});

test('场景写真 7：Agent 运营企划与多镜裂变 Overlay 磁盘扫描、渐进式披露与哈希联动', () => {
  const campaignOverlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['campaign-plan'],
  });
  const multishotOverlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['multishot'],
  });
  assert.ok(
    campaignOverlays.some((o) => o.id === 'ip-photo-campaign-planner'),
    '应动态扫描到 ip-photo-campaign-planner.md'
  );
  assert.ok(
    multishotOverlays.some((o) => o.id === 'ip-photo-multishot-director'),
    '应动态扫描到 ip-photo-multishot-director.md'
  );

  // 修改外带 multishot overlay .md 必须立即改变写真内容签名
  const tmpOverlayDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-photo-multi-ov-'));
  try {
    const ovFile = path.join(tmpOverlayDir, 'ip-photo-multishot-custom.md');
    fs.writeFileSync(
      ovFile,
      '---\nid: ip-photo-multishot-custom\nname: 测试多镜调优\nstage: photo-shoot\nscope: multishot\nappliesTo: ["*"]\nenabled: true\n---\n多镜规则 v1',
      'utf8'
    );
    const sig1 = computePhotoShootContentSignature({
      sceneId: 'custom',
      platformId: 'xiaohongshu',
      overlayDir: tmpOverlayDir,
    });
    fs.writeFileSync(ovFile, fs.readFileSync(ovFile, 'utf8').replace('v1', 'v2'), 'utf8');
    const sig2 = computePhotoShootContentSignature({
      sceneId: 'custom',
      platformId: 'xiaohongshu',
      overlayDir: tmpOverlayDir,
    });
    assert.notEqual(sig1, sig2, '修改 multishot Overlay .md 必须触发签名变化');
  } finally {
    fs.rmSync(tmpOverlayDir, { recursive: true, force: true });
  }

  // 渐进式披露验证：策划上下文只放目录摘要，不塞入具体场景的完整拍摄指引全文
  const persona = createPersonaEntity({ name: '林知夏', initialImageUrl: '/media/lin.png' });
  const campCtx = buildPhotoCampaignPlannerContext({
    persona,
    platformId: 'xiaohongshu',
    directionHint: '秋季城市漫游',
    campaignCount: 5,
    shotsPerCampaign: 4,
    recentShootTitles: ['咖啡馆办公 · 小红书'],
  });
  assert.ok(campCtx.loadedOverlays.includes('ip-photo-campaign-planner'));
  assert.ok(campCtx.input.includes('咖啡馆办公 · 小红书'), '应传入历史已拍标题用于去重');
  assert.equal(
    campCtx.instructions.includes('桌面有打开的轻薄笔记本电脑'),
    false,
    '渐进式披露不得把经典场景正文全文硬塞进策划指令'
  );

  const slots = buildPhotoShootReferenceSlots({ persona });
  const multiCtx = buildMultiShotPhotoDirectorContext({
    persona,
    ideaBrief: '去东京涩谷逛一天',
    platformId: 'xiaohongshu',
    aspectRatio: '3:4',
    shotCount: 4,
    slots,
  });
  assert.ok(multiCtx.loadedOverlays.includes('ip-photo-multishot-director'));
  assert.ok(multiCtx.input.includes('去东京涩谷逛一天'));
  assert.ok(multiCtx.input.includes('"shotCount": 4'));
});

test('场景写真 8：多镜差异化出图（每张独立提示词告别同图抽卡）+ 想法预览零泄露 + 脱敏', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-photo-multishot-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({ name: '苏晚晴', initialImageUrl: '/media/su-face.png' });
    mutateStore((s) => {
      s.personas = [persona];
    }, tmpStore);

    // 1) 自由想法裂变预览：必须严格剥离 imagePrompt
    const preview = await previewPhotoIdeaShots(
      {
        personaId: persona.id,
        ideaBrief: '周末海边公路与咖啡露台放松',
        shotCount: 4,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        planMultiShotFn: async () => ({
          seriesTitle: '周末海边松弛漫游',
          directorSummary: '从清晨木栈道到日落橘子海的四镜连拍',
          shots: [1, 2, 3, 4].map((i) => ({
            id: `shot-${i}`,
            shotTitle: `海边镜头 ${i}`,
            shotType: i === 1 ? '远景环境' : i === 2 ? '中景抓拍' : i === 3 ? '全身动态' : '近景封面',
            sceneDetail: `海边子场景 ${i} 的独特构图`,
            poseAndMood: `自然松弛动作 ${i}`,
            imagePrompt: `TOP_SECRET_MULTISHOT_PROMPT_${i} <Picture 1>`,
          })),
        }),
      }
    );
    assert.equal(preview.shots.length, 4);
    assert.equal(
      JSON.stringify(preview).includes('TOP_SECRET_MULTISHOT_PROMPT'),
      false,
      '想法裂变预览严禁泄露底层 imagePrompt'
    );

    // 2) 真正 4 张差异化并发出图：每张生图请求必须收到不同 prompt
    const capturedPrompts: string[] = [];
    const out = await createAndGeneratePhotoShoot(
      {
        personaId: persona.id,
        campaignTitle: preview.seriesTitle,
        customPromptNote: '周末海边公路与咖啡露台放松',
        plannedShots: preview.shots,
        batchCount: 4,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        planMultiShotFn: async () => ({
          seriesTitle: '周末海边松弛漫游',
          directorSummary: '从清晨木栈道到日落橘子海的四镜连拍',
          shots: [1, 2, 3, 4].map((i) => ({
            id: `shot-${i}`,
            shotTitle: `海边镜头 ${i}`,
            shotType: `景别 ${i}`,
            sceneDetail: `海边子场景 ${i}`,
            poseAndMood: `动作 ${i}`,
            imagePrompt: `UNIQUE_PROMPT_SHOT_${i} <Picture 1>`,
          })),
        }),
        generateImageFn: async (args) => {
          capturedPrompts.push(args.prompt);
          return {
            imageUrl: `/media/sea-${capturedPrompts.length}.png`,
            modelLabel: 'secret-img-model',
            aspectRatio: '3:4',
          };
        },
      }
    );

    assert.equal(out.succeededCount, 4);
    assert.equal(new Set(capturedPrompts).size, 4, '4 张写真必须使用 4 条互不相同的独立提示词');
    assert.equal(out.shoot.candidates[0]?.shotTitle, '海边镜头 1');
    assert.equal(out.shoot.candidates[3]?.shotTitle, '海边镜头 4');

    // 脱敏校验：保留可读镜头名，严禁泄露任何 prompt / modelLabel / contentSignature
    const safe = sanitizePhotoShootForClient(out.shoot);
    const serialized = JSON.stringify(safe);
    assert.equal(safe.candidates[0]?.shotTitle, '海边镜头 1');
    assert.equal(serialized.includes('UNIQUE_PROMPT_SHOT'), false);
    assert.equal(serialized.includes('secret-img-model'), false);
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});

test('场景写真 9：Agent 运营企划持久保存 + 多企划一键批量并发拍 + 整组写真零消耗带去图文工坊', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-photo-campaigns-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({ name: '陈序', initialImageUrl: '/media/chen.png' });
    mutateStore((s) => {
      s.personas = [persona];
    }, tmpStore);

    // 1) 生成并保存 Agent 多场景运营企划
    const campRes = await generateAndSavePhotoCampaigns(
      {
        personaId: persona.id,
        platformId: 'xiaohongshu',
        directionHint: '秋季城市漫游',
        campaignCount: 3,
        shotsPerCampaign: 2,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        planCampaignsFn: async () => ({
          batchTheme: '秋季城市光影三部曲',
          trace: {
            loadedOverlays: ['ip-photo-campaign-planner'],
            readPlatformCards: ['xiaohongshu'],
            readSceneRefs: [],
          },
          campaigns: [1, 2, 3].map((n) => ({
            id: `camp-test-${n}`,
            personaId: persona.id,
            platformId: 'xiaohongshu',
            platformName: '小红书',
            title: `城市企划 ${n}`,
            categoryLabel: '城市漫游',
            hookReason: `适配人设的高点击场景 ${n}`,
            sceneSetting: `不同背景场景 ${n}`,
            outfitSuggestion: `自然穿搭 ${n}`,
            lightingMood: `自然光影 ${n}`,
            recommendedAspectRatio: '3:4',
            shots: [1, 2].map((s) => ({
              id: `c${n}-s${s}`,
              shotTitle: `企划${n}镜头${s}`,
              shotType: s === 1 ? '中景抓拍' : '近景封面',
              sceneDetail: `子场景 ${n}-${s}`,
              poseAndMood: `自然动作 ${n}-${s}`,
            })),
            createdAt: new Date().toISOString(),
          })),
        }),
      }
    );

    assert.equal(campRes.campaigns.length, 3);
    assert.equal(listPhotoCampaigns(persona.id, tmpStore).length, 3);

    // 2) 勾选前 2 套不同场景企划一键批量拍（共 4 张，模拟第 4 张失败验证精准退费统计）
    let imgCall = 0;
    let batchStats: { succeededCount: number; failedCount: number } | null = null;
    const batch = await startBatchCampaignShoots(
      {
        personaId: persona.id,
        platformId: 'xiaohongshu',
        items: campRes.campaigns.slice(0, 2).map((c) => ({
          campaignId: c.id,
          shotCount: 2,
        })),
      },
      {
        onFinished: (st) => {
          batchStats = st;
        },
      },
      {
        customStorePath: tmpStore,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        planMultiShotFn: async (p) => ({
          seriesTitle: p.campaignTitle || '批量企划',
          directorSummary: `${p.campaignTitle}多镜实拍`,
          shots: (p.plannedShots || []).map((sh, idx) => ({
            ...sh,
            imagePrompt: `BATCH_PROMPT_${p.campaignTitle}_${idx}`,
          })),
        }),
        generateImageFn: async () => {
          imgCall += 1;
          if (imgCall === 4) throw new Error('模拟单张超时');
          return {
            imageUrl: `/media/batch-${imgCall}.png`,
            modelLabel: 'test',
            aspectRatio: '3:4',
          };
        },
      }
    );

    assert.equal(batch.shoots.length, 2);
    assert.equal(batch.totalPlannedShots, 4);
    await batch.completionPromise;
    assert.deepEqual(batchStats, { succeededCount: 3, failedCount: 1 });

    // 验证第一套企划已完整出 2 张，且企划卡关联了 generatedShootId
    const firstShoot = getPhotoShootById(batch.shoots[0]!.id, tmpStore)!;
    assert.equal(firstShoot.generationStatus, 'ready');
    assert.equal(firstShoot.candidates.length, 2);
    const updatedCamps = listPhotoCampaigns(persona.id, tmpStore);
    assert.equal(
      updatedCamps.find((c) => c.id === 'camp-test-1')?.generatedShootId,
      firstShoot.id
    );

    // 3) 整组写真零消耗带去图文工坊配文案（直接复用真实写真图，不触发任何生图）
    let postGenImgCalled = 0;
    const post = await createIpPostFromPhotoShoot(
      { shootId: firstShoot.id },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        planPostFn: async (p) => ({
          title: '秋天城市漫游松弛感分享',
          titleOptions: ['秋天城市漫游松弛感分享'],
          body: '今天随手拍了一组秋日街头生活照…',
          hashtags: ['秋日穿搭', '城市漫游'],
          spokenScript: '大家好，今天带大家看我秋天的城市漫游日常…',
          slides: Array.from({ length: p.slideCount }, (_, idx) => ({
            id: `psl-${idx}`,
            index: idx,
            role: idx === 0 ? 'cover' : 'scene',
            visualBrief: `第 ${idx + 1} 张`,
            generationStatus: 'idle',
            overlayTemplate: 'xhs-bold',
            overlayTheme: 'warm-ivory',
            overlayPosition: 'top',
            overlayBadge: `0${idx + 1}`,
            overlayHeadline: `秋日瞬间 ${idx + 1}`,
            overlaySubline: '随手拍出电影感',
            overlayFontScale: 1,
          })),
        }),
        generateImageFn: async () => {
          postGenImgCalled += 1;
          throw new Error('不应触发重新生图');
        },
      }
    );
    assert.equal(postGenImgCalled, 0, '整组写真带去图文工坊必须 0 生图消耗');
    assert.equal(post.slides.length, 2);
    assert.equal(post.slides[0]?.imageUrl, firstShoot.candidates[0]?.imageUrl);
    assert.equal(post.slides[1]?.imageUrl, firstShoot.candidates[1]?.imageUrl);
    assert.equal(post.slides[0]?.generationStatus, 'ready');

    // 4) 删除企划
    assert.equal(deletePhotoCampaign('camp-test-3', tmpStore), true);
    assert.equal(listPhotoCampaigns(persona.id, tmpStore).length, 2);
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});

test('场景写真 10：默认统一 9:16 竖屏 + 切换抖音/视频号不被旧 3:4 企划卡覆盖 + 画幅栏双 Tab 常驻', async () => {
  // 1) 前端画幅默认策略：竖屏/移动端平台统一默认 9:16，仅横屏原生平台（16:9 / 4:3）切横屏
  assert.equal(DEFAULT_PHOTO_SHOOT_ASPECT_RATIO, '9:16');
  assert.equal(PHOTO_SHOOT_RATIO_OPTIONS[0]?.id, '9:16');
  assert.equal(resolvePhotoShootPlatformDefaultRatio({ defaultAspectRatio: '9:16' }), '9:16');
  assert.equal(resolvePhotoShootPlatformDefaultRatio({ defaultAspectRatio: '3:4' }), '9:16');
  assert.equal(resolvePhotoShootPlatformDefaultRatio({ defaultAspectRatio: '1:1' }), '9:16');
  assert.equal(resolvePhotoShootPlatformDefaultRatio({ defaultAspectRatio: '16:9' }), '16:9');
  assert.equal(resolvePhotoShootPlatformDefaultRatio({ defaultAspectRatio: '4:3' }), '4:3');

  // 旧企划卡推荐 3:4 不得覆盖用户当前选中的 9:16（或任意手动选择）
  assert.equal(resolveCampaignShootAspectRatio('9:16', '3:4'), '9:16');
  assert.equal(resolveCampaignShootAspectRatio('1:1', '3:4'), '1:1');
  assert.equal(resolveCampaignShootAspectRatio(undefined, '3:4'), '3:4');

  // 原生 9:16 尺寸必须严格满足 GPT Image 2.5/2.6 16 倍数约束（1024x1824），避免中转站 400 降级为 2:3
  assert.equal(
    resolveImageApiSize('9:16', 'gpt-image-2.6', 'https://relay.example.com/v1').primarySize,
    '1024x1824'
  );
  for (const ratio of ['9:16', '16:9', '3:4', '4:3', '1:1'] as const) {
    const sz = resolveImageApiSize(ratio, 'gpt-image-2.6-sunburst', 'https://relay.example.com/v1').primarySize;
    const [w, h] = sz.split('x').map(Number);
    assert.equal(w % 16, 0, `${ratio} 宽度 ${w} 必须为 16 倍数`);
    assert.equal(h % 16, 0, `${ratio} 高度 ${h} 必须为 16 倍数`);
  }

  // 2) 前端组件回归门禁：不得将画幅栏隐藏在 idea tab，且不得再用旧企划卡比例优先覆盖当前画幅
  const viewCode = fs.readFileSync(
    path.join(PROJECT_ROOT, 'src', 'components', 'PhotoShootView.tsx'),
    'utf8'
  );
  assert.equal(
    /camp\.recommendedAspectRatio\s*\|\|\s*aspectRatio/.test(viewCode),
    false,
    '单套企划拍摄不得让旧企划 recommendedAspectRatio 优先于用户当前画幅'
  );
  assert.equal(
    /c\.recommendedAspectRatio\s*\|\|\s*aspectRatio/.test(viewCode),
    false,
    '批量企划拍摄不得让旧企划 recommendedAspectRatio 优先于用户当前画幅'
  );
  assert.equal(
    /railTab\s*===\s*'idea'\s*&&\s*\(\s*<div\s+className="ps-ratio-row"/.test(viewCode),
    false,
    '画幅切换栏必须在 Agent 运营企划与自由想法裂变两个 Tab 都可见'
  );

  // 3) 后端回归：旧小红书 3:4 企划切换到抖音/视频号拍摄时（无论是否显式传 aspectRatio），都按 9:16 出图
  const tmpStore = path.join(os.tmpdir(), `avator-photo-ratio-9x16-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({ name: '林知夏', initialImageUrl: '/media/lin.png' });
    mutateStore((s) => {
      s.personas = [persona];
      s.photoCampaigns = [
        {
          id: 'camp-legacy-xhs-34',
          personaId: persona.id,
          platformId: 'xiaohongshu',
          platformName: '小红书',
          title: '蓝调洗衣房的等待时间',
          categoryLabel: '氛围大片',
          hookReason: '旧小红书 3:4 企划',
          sceneSetting: '深夜自助洗衣房霓虹微光',
          outfitSuggestion: '宽松针织开衫',
          lightingMood: '蓝调冷暖对比光',
          recommendedAspectRatio: '3:4',
          shots: [
            {
              id: 's1',
              shotTitle: '洗衣机前等待',
              shotType: '中景抓拍',
              sceneDetail: '暖黄顶灯与蓝色滚筒窗对比',
              poseAndMood: '低头看表自然侧颜',
            },
          ],
          createdAt: new Date().toISOString(),
        },
      ];
    }, tmpStore);

    const seenRatios: string[] = [];
    const dyShoot = await createAndGeneratePhotoShoot(
      {
        personaId: persona.id,
        campaignId: 'camp-legacy-xhs-34',
        platformId: 'douyin-channels',
        batchCount: 1,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        planPromptFn: async (p) => {
          seenRatios.push(`plan:${p.aspectRatio}`);
          return {
            directorSummary: '9:16 竖屏蓝调洗衣房抓拍',
            imagePrompt: 'VERTICAL_9_16_PROMPT <Picture 1>',
          };
        },
        generateImageFn: async (p) => {
          seenRatios.push(`gen:${p.aspectRatio}`);
          return {
            imageUrl: '/media/dy-916.png',
            modelLabel: 'test',
            aspectRatio: p.aspectRatio,
          };
        },
      }
    );
    assert.equal(dyShoot.shoot.platformId, 'douyin-channels');
    assert.equal(dyShoot.shoot.aspectRatio, '9:16');
    assert.deepEqual(seenRatios, ['plan:9:16', 'gen:9:16']);

    // 自由想法预览在小红书/抖音默认均走 9:16，公众号走 16:9
    const xhsPreview = await previewPhotoIdeaShots(
      {
        personaId: persona.id,
        ideaBrief: '街头随手抓拍',
        platformId: 'xiaohongshu',
        shotCount: 2,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        planMultiShotFn: async (p) => ({
          seriesTitle: '街头抓拍',
          directorSummary: `比例 ${p.aspectRatio}`,
          shots: [1, 2].map((i) => ({
            id: `sh-${i}`,
            shotTitle: `镜 ${i}`,
            shotType: '中景',
            sceneDetail: '街角',
            poseAndMood: '自然',
            imagePrompt: `P${i}`,
          })),
        }),
      }
    );
    assert.equal(xhsPreview.aspectRatio, '9:16');

    const wxPreview = await previewPhotoIdeaShots(
      {
        personaId: persona.id,
        ideaBrief: '人物专访封面',
        platformId: 'wechat-official',
        shotCount: 2,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        planMultiShotFn: async (p) => ({
          seriesTitle: '人物专访',
          directorSummary: `比例 ${p.aspectRatio}`,
          shots: [1, 2].map((i) => ({
            id: `sh-${i}`,
            shotTitle: `镜 ${i}`,
            shotType: '中景',
            sceneDetail: '书房',
            poseAndMood: '从容',
            imagePrompt: `P${i}`,
          })),
        }),
      }
    );
    assert.equal(wxPreview.aspectRatio, '16:9');
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});
