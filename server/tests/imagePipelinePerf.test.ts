import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import {
  clearRefPrepareCache,
  getImageConcurrencyStats,
  prepareRefImageBuffer,
  prepareRefPngBuffer,
  runWithImageConcurrencySlot,
  setImageMaxConcurrencyOverride,
} from '../providers/imageProvider.js';
import {
  getPhotoShootById,
  startPhotoShootBackgroundJob,
} from '../ip/photoShootService.js';
import {
  createPlannedIpPost,
  generateIpPostSlideImages,
  getIpPostById,
} from '../ip/ipPostService.js';
import { createPersonaEntity, mutateStore } from '../store.js';
import type { ProviderSettings } from '../types.js';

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
  enableVisionQa: false,
  theme: 'atelier-light',
};

test('生图提速 1：无透明通道参考图自动转为 1024px 高画质 JPEG + 内存缓存复用 + 透明图保留 PNG', async () => {
  clearRefPrepareCache();

  // 1) 构造 1080x1440 高熵不透明 PNG（模拟真实人物锁脸母版）
  const w = 1080;
  const h = 1440;
  const rgb = crypto.randomBytes(w * h * 3);
  const opaquePng = await sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
    .png({ compressionLevel: 6 })
    .toBuffer();

  const prepared1 = await prepareRefImageBuffer(opaquePng);
  const meta1 = await sharp(prepared1.buffer).metadata();
  assert.equal(prepared1.mime, 'image/jpeg');
  assert.equal(prepared1.ext, 'jpg');
  assert.equal(meta1.format, 'jpeg');
  assert.ok((meta1.height || 0) <= 1024 && (meta1.width || 0) <= 1024, '长边应缩放到 <= 1024');
  assert.ok(
    prepared1.buffer.length < opaquePng.length / 4,
    `JPEG 体积(${prepared1.buffer.length})应远小于原 PNG(${opaquePng.length})`
  );

  // 同图二次调用命中缓存（零重复 sharp 编码）
  const prepared2 = await prepareRefImageBuffer(opaquePng);
  assert.equal(prepared2, prepared1, '相同参考图应直接命中预处理缓存');

  // 2) RGBA 但 alpha 全为 255 的不透明 PNG 也应自动转为 JPEG
  const rgbaOpaque = Buffer.alloc(400 * 400 * 4, 255);
  for (let i = 0; i < 400 * 400; i++) {
    rgbaOpaque[i * 4] = i % 251;
    rgbaOpaque[i * 4 + 1] = (i * 3) % 251;
    rgbaOpaque[i * 4 + 2] = (i * 7) % 251;
  }
  const rgbaOpaquePng = await sharp(rgbaOpaque, {
    raw: { width: 400, height: 400, channels: 4 },
  })
    .png()
    .toBuffer();
  const preparedOpaqueRgba = await prepareRefImageBuffer(rgbaOpaquePng);
  assert.equal(preparedOpaqueRgba.mime, 'image/jpeg', '全不透明 RGBA PNG 也应压缩为 JPEG');

  // 3) 真正带透明像素的抠图商品 PNG 必须保留 PNG
  const rgbaTransparent = Buffer.from(rgbaOpaque);
  rgbaTransparent[3] = 0;
  const transparentPng = await sharp(rgbaTransparent, {
    raw: { width: 400, height: 400, channels: 4 },
  })
    .png()
    .toBuffer();
  const preparedTrans = await prepareRefImageBuffer(transparentPng);
  assert.equal(preparedTrans.mime, 'image/png');
  assert.equal(preparedTrans.ext, 'png');

  // 4) 兼容旧接口 prepareRefPngBuffer 仍返回 PNG
  const legacyPng = await prepareRefPngBuffer(opaquePng, { maxEdge: 512 });
  const legacyMeta = await sharp(legacyPng).metadata();
  assert.equal(legacyMeta.format, 'png');
});

test('生图提速 2：进程级全局并发信号量严控峰并发、异常释放槽位并支持排队中取消', async () => {
  setImageMaxConcurrencyOverride(2);
  try {
    let active = 0;
    let peak = 0;

    const jobs = Array.from({ length: 6 }, (_, i) =>
      runWithImageConcurrencySlot(async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 25));
        active -= 1;
        if (i === 1) throw new Error('simulated-error');
        return i;
      })
    );

    const settled = await Promise.allSettled(jobs);
    assert.equal(peak, 2, '全局生图并发峰值不得超过上限 2');
    assert.equal(settled.filter((r) => r.status === 'fulfilled').length, 5);
    assert.equal(settled.filter((r) => r.status === 'rejected').length, 1);
    assert.deepEqual(getImageConcurrencyStats(), { active: 0, queued: 0, limit: 2 });

    // 排队期间 AbortSignal 取消必须立刻拒绝且不泄漏槽位
    let releaseBlocker!: () => void;
    const blocker = new Promise<void>((r) => {
      releaseBlocker = r;
    });
    setImageMaxConcurrencyOverride(1);
    const first = runWithImageConcurrencySlot(async () => {
      await blocker;
      return 'first';
    });
    const ac = new AbortController();
    const queued = runWithImageConcurrencySlot(async () => 'should-not-run', ac.signal);
    assert.equal(getImageConcurrencyStats().queued, 1);
    ac.abort(new Error('USER_CANCELLED'));
    await assert.rejects(queued, /USER_CANCELLED/);
    assert.equal(getImageConcurrencyStats().queued, 0);
    releaseBlocker();
    assert.equal(await first, 'first');
    assert.equal(getImageConcurrencyStats().active, 0);
  } finally {
    setImageMaxConcurrencyOverride(null);
  }
});

test('生图提速 3：已规划多镜写真采用单镜并行扩写→立即生图流水线（首镜不等待其余镜位写词）', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-pipeline-shoot-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({
      name: '沈砚秋',
      initialImageUrl: '/media/face-lock.png',
    });
    mutateStore((s) => {
      s.personas = [persona];
    }, tmpStore);

    let releaseSlowPrompts!: () => void;
    const slowPromptsGate = new Promise<void>((r) => {
      releaseSlowPrompts = r;
    });
    let shot1PersistedBeforeOthersPlanned = false;

    const job = await startPhotoShootBackgroundJob(
      {
        personaId: persona.id,
        campaignTitle: '旧图书馆的无声主场',
        sceneSetting: '老图书馆安静开架区',
        batchCount: 3,
        plannedShots: [
          {
            id: 's1',
            shotTitle: '书架尽头停步',
            shotType: '28mm远景',
            sceneDetail: '书架通道纵深',
            poseAndMood: '夹书停步',
          },
          {
            id: 's2',
            shotTitle: '抽出旧书',
            shotType: '50mm中景',
            sceneDetail: '斜侧抽书',
            poseAndMood: '手指轻托书脊',
          },
          {
            id: 's3',
            shotTitle: '高窗抬眼',
            shotType: '85mm近景',
            sceneDetail: '高窗侧光',
            poseAndMood: '抬眼看镜头',
          },
        ],
      },
      {},
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        planPromptFn: async (p) => {
          const title = p.shotBrief?.shotTitle || 'unknown';
          if (title !== '书架尽头停步') {
            await slowPromptsGate;
          }
          return {
            directorSummary: `${title}实拍方案`,
            imagePrompt: `PROMPT_FOR_${title} <Picture 1>`,
          };
        },
        generateImageFn: async (args) => {
          const url = `/media/pipe-${args.prompt.slice(11, 15)}.png`;
          return {
            imageUrl: url,
            modelLabel: 'gpt-image-2.6',
            aspectRatio: '3:4',
          };
        },
      }
    );

    // 轮询等待第 1 镜在其余镜位仍阻塞写词期间就已出图落盘
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const snap = getPhotoShootById(job.shoot.id, tmpStore);
      if (snap && snap.candidates.length >= 1) {
        shot1PersistedBeforeOthersPlanned = true;
        assert.equal(snap.candidates[0]?.shotTitle, '书架尽头停步');
        break;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(
      shot1PersistedBeforeOthersPlanned,
      true,
      '首镜出词后必须立刻出图并落盘，不能被其余镜位写词阻塞'
    );

    releaseSlowPrompts();
    await job.completionPromise;

    const finalShoot = getPhotoShootById(job.shoot.id, tmpStore)!;
    assert.equal(finalShoot.generationStatus, 'ready');
    assert.equal(finalShoot.candidates.length, 3);
    assert.deepEqual(
      finalShoot.candidates.map((c) => c.shotTitle),
      ['书架尽头停步', '抽出旧书', '高窗抬眼']
    );
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});

test('生图提速 4：爆款图文配图支持单张完成即实时落盘（不必等整组最慢的一张）', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-pipeline-post-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({
      name: '林知夏',
      initialImageUrl: '/media/lin-face.png',
    });
    mutateStore((s) => {
      s.personas = [persona];
    }, tmpStore);

    const post = await createPlannedIpPost(
      {
        personaId: persona.id,
        platformId: 'xiaohongshu',
        topic: '效率复盘',
        slideCount: 2,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        planPostFn: async () => ({
          title: '效率复盘',
          titleOptions: ['效率复盘'],
          body: '正文',
          hashtags: ['效率'],
          spokenScript: '口播',
          slides: [
            {
              id: 'sl-fast',
              index: 0,
              role: 'cover',
              visualBrief: '封面',
              imagePrompt: 'FAST_PROMPT <Picture 1>',
              generationStatus: 'idle',
              overlayTemplate: 'xhs-bold',
              overlayTheme: 'warm-ivory',
              overlayPosition: 'top',
              overlayBadge: '01',
              overlayHeadline: '快图',
              overlaySubline: '首图先落盘',
              overlayFontScale: 1,
            },
            {
              id: 'sl-slow',
              index: 1,
              role: 'point',
              visualBrief: '内页',
              imagePrompt: 'SLOW_PROMPT <Picture 1>',
              generationStatus: 'idle',
              overlayTemplate: 'minimal-card',
              overlayTheme: 'warm-ivory',
              overlayPosition: 'bottom',
              overlayBadge: '02',
              overlayHeadline: '慢图',
              overlaySubline: '次图随后完成',
              overlayFontScale: 1,
            },
          ],
        }),
      }
    );

    let releaseSlowSlide!: () => void;
    const slowSlideGate = new Promise<void>((r) => {
      releaseSlowSlide = r;
    });

    const genPromise = generateIpPostSlideImages(
      { postId: post.id },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        generateImageFn: async (args) => {
          if (args.prompt.includes('SLOW_PROMPT')) {
            await slowSlideGate;
            return { imageUrl: '/media/slide-slow.png', modelLabel: 'test', aspectRatio: '3:4' };
          }
          return { imageUrl: '/media/slide-fast.png', modelLabel: 'test', aspectRatio: '3:4' };
        },
      }
    );

    let fastSlidePersistedEarly = false;
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const snap = getIpPostById(post.id, tmpStore);
      const fast = snap?.slides.find((s) => s.id === 'sl-fast');
      const slow = snap?.slides.find((s) => s.id === 'sl-slow');
      if (fast?.generationStatus === 'ready' && slow?.generationStatus === 'generating') {
        fastSlidePersistedEarly = true;
        assert.equal(fast.imageUrl, '/media/slide-fast.png');
        break;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(
      fastSlidePersistedEarly,
      true,
      '图文配图首张完成后必须立刻写回 store，供前端轮询先行展示'
    );

    releaseSlowSlide();
    const res = await genPromise;
    assert.equal(res.succeededCount, 2);
    assert.equal(res.failedCount, 0);
    assert.deepEqual(res.generatedSlideIds, ['sl-fast', 'sl-slow']);
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});
