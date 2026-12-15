import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computeIpPostContentSignature,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import {
  buildIpPostPlannerContext,
  defaultOverlayTemplateForPlatform,
  normalizePlannedIpPost,
} from '../agents/ipPostAgent.js';
import {
  createPlannedIpPost,
  deleteIpPost,
  generateIpPostSlideImages,
  getIpPostById,
  listIpPosts,
  updateIpPost,
} from '../ip/ipPostService.js';
import { createPersonaEntity, loadStore } from '../store.js';
import { sanitizeIpPostForClient } from '../index.js';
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
  enableVisionQa: true,
  theme: 'atelier-light',
};

test('爆款图文 1：图文策划 Overlay 独立隔离 + 平台卡热更新内容哈希联动', () => {
  const planningOverlays = scanDiskOverlays({ stage: 'ip-post', scopes: ['planning'] });
  assert.ok(planningOverlays.some((o) => o.id === 'ip-post-planner'));
  assert.equal(scanDiskOverlays({ stage: 'character' }).some((o) => o.id === 'ip-post-planner'), false);
  assert.equal(scanDiskOverlays({ stage: 'video' }).some((o) => o.id === 'ip-post-planner'), false);

  const tmpPlatDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-post-plat-'));
  try {
    const fp = path.join(tmpPlatDir, 'xiaohongshu.md');
    fs.writeFileSync(
      fp,
      '---\nid: xiaohongshu\nname: 小红书\ndefaultAspectRatio: 3:4\n---\n规则 v1',
      'utf8'
    );
    const sig1 = computeIpPostContentSignature({
      platformId: 'xiaohongshu',
      platformDir: tmpPlatDir,
    });
    fs.writeFileSync(fp, fs.readFileSync(fp, 'utf8').replace('v1', 'v2'), 'utf8');
    const sig2 = computeIpPostContentSignature({
      platformId: 'xiaohongshu',
      platformDir: tmpPlatDir,
    });
    assert.notEqual(sig1, sig2, '目标平台定位卡 .md 修改必须使图文内容哈希变化');
  } finally {
    fs.rmSync(tmpPlatDir, { recursive: true, force: true });
  }
});

test('爆款图文 2：渐进式披露上下文仅加载当前目标平台卡，且不同平台自动匹配对应默认版式', () => {
  const persona = createPersonaEntity({
    name: '林知夏',
    initialImageUrl: '/media/lin-face.png',
  });
  const xhsCtx = buildIpPostPlannerContext({
    persona,
    platformId: 'xiaohongshu',
    topic: '秋冬通勤穿搭 3 个显贵法则',
    slideCount: 3,
    aspectRatio: '3:4',
  });
  assert.ok(xhsCtx.loadedOverlays.includes('ip-post-planner'));
  assert.ok(xhsCtx.instructions.includes('小红书'));
  assert.equal(xhsCtx.instructions.includes('微信公众号 · 平台定位卡'), false, '绝不应把无关平台卡塞入上下文');

  assert.equal(defaultOverlayTemplateForPlatform('xiaohongshu', 0), 'xhs-bold');
  assert.equal(defaultOverlayTemplateForPlatform('wechat-official', 0), 'wechat-banner');
  assert.equal(defaultOverlayTemplateForPlatform('wechat-moments', 0), 'clean-photo');

  const normalized = normalizePlannedIpPost(
    {
      title: '30岁通勤显贵法则',
      titleOptions: ['标题A', '标题B'],
      body: '正文内容',
      hashtags: ['#通勤穿搭', '职场美学'],
      spokenScript: '今天聊聊30岁通勤怎么穿出松弛高级感。',
      slides: [
        { role: 'cover', overlayHeadline: '3个显贵法则', overlayTemplate: 'xhs-bold' },
      ],
    },
    { topic: '通勤穿搭', platformId: 'xiaohongshu', slideCount: 3 }
  );
  assert.equal(normalized.slides.length, 3, '应按目标页数补齐结构');
  assert.deepEqual(normalized.hashtags, ['通勤穿搭', '职场美学'], '应自动剥离前导 #');
  assert.ok(normalized.titleOptions.includes('30岁通勤显贵法则'));
});

test('爆款图文 3：端到端策划→并发锁脸配图→先展示后异步 QA→零成本叠字改字→严格脱敏与旧数据兼容', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-ip-post-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({
      name: '阿岚',
      initialImageUrl: '/media/alan-face.png',
    });
    // 写入不含 ipPosts 字段的旧 store.json
    fs.writeFileSync(
      tmpStore,
      JSON.stringify({
        version: 1,
        personas: [persona],
        videoClips: [],
        photoShoots: [],
        favoriteYoliokuIds: [],
        settings: {},
        updatedAt: new Date().toISOString(),
      }),
      'utf8'
    );
    assert.deepEqual(loadStore(tmpStore).ipPosts, []);

    const planned = await createPlannedIpPost(
      {
        personaId: persona.id,
        platformId: 'xiaohongshu',
        topic: '用 AI 每天省 2 小时的 3 个习惯',
        slideCount: 3,
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        planPostFn: async () => ({
          title: '我用 AI 每天省 2 小时的 3 个习惯',
          titleOptions: ['我用 AI 每天省 2 小时的 3 个习惯', '打工人别硬扛：3 个省时 AI 习惯'],
          body: '很多人用 AI 只是问问题，其实更重要的是把重复流程交给它。',
          hashtags: ['AI效率', '职场成长'],
          spokenScript: '别再把 AI 当搜索引擎了，今天教你 3 个每天稳省两小时的真实用法。',
          slides: [
            {
              id: 'sl-1',
              index: 0,
              role: 'cover',
              sceneId: 'cafe-work',
              visualBrief: '窗边咖啡馆看笔记本微笑封面照',
              imagePrompt: 'SECRET_SLIDE_PROMPT_1 <Picture 1>',
              generationStatus: 'idle',
              overlayTemplate: 'xhs-bold',
              overlayTheme: 'obsidian-gold',
              overlayPosition: 'top',
              overlayBadge: '效率复盘',
              overlayHeadline: '每天稳省 2 小时',
              overlaySubline: '打工人亲测好用的 3 个 AI 习惯',
              overlayFontScale: 1,
            },
            {
              id: 'sl-2',
              index: 1,
              role: 'point',
              sceneId: 'desk-knowledge',
              visualBrief: '书房桌前做笔记中景照',
              imagePrompt: 'SECRET_SLIDE_PROMPT_2 <Picture 1>',
              generationStatus: 'idle',
              overlayTemplate: 'minimal-card',
              overlayTheme: 'warm-ivory',
              overlayPosition: 'bottom',
              overlayBadge: '习惯 01',
              overlayHeadline: '把晨会纪要彻底自动化',
              overlaySubline: '录音转行动清单，5 分钟收工',
              overlayFontScale: 1,
            },
            {
              id: 'sl-3',
              index: 2,
              role: 'summary',
              sceneId: 'home-cozy',
              visualBrief: '傍晚居家喝茶放松收尾照',
              imagePrompt: 'SECRET_SLIDE_PROMPT_3 <Picture 1>',
              generationStatus: 'idle',
              overlayTemplate: 'minimal-card',
              overlayTheme: 'cream-sage',
              overlayPosition: 'bottom',
              overlayBadge: '总结',
              overlayHeadline: '把时间还给真正重要的事',
              overlaySubline: '收藏这篇，明天上班直接用',
              overlayFontScale: 1,
            },
          ],
        }),
      }
    );

    assert.equal(planned.platformId, 'xiaohongshu');
    assert.equal(planned.aspectRatio, '3:4');
    assert.equal(planned.slides.length, 3);
    assert.ok(planned.spokenScript.includes('每天稳省两小时'));

    // 2) 并发出图（模拟第 2 张失败，1 和 3 成功）
    let callIdx = 0;
    let releaseQa!: () => void;
    const qaGate = new Promise<void>((r) => {
      releaseQa = r;
    });

    const genRes = await generateIpPostSlideImages(
      { postId: planned.id },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        generateImageFn: async (args) => {
          callIdx += 1;
          assert.equal(args.referenceUrls?.[0], '/media/alan-face.png', '每页配图必须锁定 <Picture 1> 锁脸母版');
          if (callIdx === 2) throw new Error('模拟单张失败');
          return {
            imageUrl: `/media/post-slide-${callIdx}.png`,
            modelLabel: 'internal-img-model',
            aspectRatio: '3:4',
          };
        },
        runQaFn: async () => {
          await qaGate;
          return {
            status: 'pass',
            summary: '画面构图留白充足，五官一致',
            issues: [],
            checkedAt: new Date().toISOString(),
            rubricSource: 'ip-photo-qa',
          };
        },
      }
    );

    assert.equal(genRes.succeededCount, 2);
    assert.equal(genRes.failedCount, 1);
    assert.equal(genRes.post.slides[0]?.qaReview?.status, 'pending', '出图后立即返回不阻塞 QA');

    releaseQa();
    await genRes.qaPromise;

    const afterQa = getIpPostById(planned.id, tmpStore)!;
    assert.equal(afterQa.slides[0]?.qaReview?.status, 'pass');

    // 3) 零消耗修改叠字文案 + 复用已有写真底图
    const edited = updateIpPost(
      planned.id,
      {
        title: '改后新标题',
        slides: [
          {
            id: 'sl-1',
            overlayHeadline: '每天多睡 2 小时',
            overlayTemplate: 'editorial',
            overlayFontScale: 1.2,
          },
          {
            id: 'sl-2',
            imageUrl: '/media/reused-photo.png',
          },
        ],
      },
      tmpStore
    )!;
    assert.equal(edited.title, '改后新标题');
    assert.equal(edited.slides[0]?.overlayHeadline, '每天多睡 2 小时');
    assert.equal(edited.slides[0]?.overlayTemplate, 'editorial');
    assert.equal(edited.slides[1]?.imageUrl, '/media/reused-photo.png');

    // 4) 脱敏投影检查：严禁泄露内部 imagePrompt 与 contentSignature
    const pub = sanitizeIpPostForClient(edited);
    const json = JSON.stringify(pub);
    assert.equal(json.includes('SECRET_SLIDE_PROMPT_1'), false);
    assert.equal(json.includes('contentSignature'), false);
    assert.equal(listIpPosts(persona.id, tmpStore).length, 1);

    // 5) 删除
    assert.equal(deleteIpPost(planned.id, tmpStore), true);
    assert.equal(listIpPosts(persona.id, tmpStore).length, 0);
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});
