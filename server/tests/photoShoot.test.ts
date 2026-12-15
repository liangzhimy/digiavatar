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
  buildPhotoShootDirectorContext,
  buildPhotoShootQaContext,
  buildPhotoShootReferenceSlots,
} from '../agents/photoShootAgent.js';
import {
  applyPhotoShootQaFix,
  createAndGeneratePhotoShoot,
  deletePhotoShoot,
  getPhotoShootById,
  listPhotoShoots,
  startPhotoShootBackgroundJob,
  updatePhotoShoot,
} from '../ip/photoShootService.js';
import { createVideoClip } from '../video/videoWorkbenchService.js';
import { createPersonaEntity, loadStore, mutateStore } from '../store.js';
import { sanitizePhotoShootForClient } from '../index.js';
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
