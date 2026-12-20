import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { app } from '../index.js';
import {
  buildMultiShotPhotoDirectorContext,
  buildPhotoShootDirectorContext,
  buildPhotoShootReferenceSlots,
} from '../agents/photoShootAgent.js';
import {
  createAndGeneratePhotoShoot,
  previewPhotoIdeaShots,
} from '../ip/photoShootService.js';
import {
  clearDailyPhotoPicksCache,
  cleanFeedPhotoTitle,
  deriveChinesePhotoQueryFromDna,
  findSimilarRealPhotosByImage,
  getDailyPhotoPicksForPersona,
  isBlockedNonRealPhotoTitle,
  buildPersonaFeedProfile,
} from '../ip/realPhotoFeedService.js';
import {
  computePhotoShootContentSignature,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import { createPersonaEntity, mutateStore } from '../store.js';
import type { PhotoReferenceDna, RealPhotoFeedSearchResult } from '../types.js';

function createTestPersona(gender: 'female' | 'male' = 'female') {
  const persona = createPersonaEntity({
    name: gender === 'female' ? '林晚棠' : '周砚深',
    tagline: gender === 'female' ? '法式生活与胶片探店博主' : '都市极简建筑与咖啡主理人',
    roleBadge: gender === 'female' ? '生活方式博主' : '设计师主理人',
    profile: {
      gender,
      ageAndIdentity: gender === 'female' ? '27岁上海独立生活方式博主' : '30岁都市建筑设计师',
      archetype: gender === 'female' ? '松弛感轻熟女主' : '沉稳极简质感男主',
      temperamentAndAppeal: gender === 'female' ? '法式松弛、胶片光影感' : '克制沉稳、现代质感',
      tags: gender === 'female' ? ['法式咖啡馆', '胶片街拍', '日常穿搭'] : ['极简办公', '建筑街拍', '手冲咖啡'],
      outfitSummary: gender === 'female' ? ['米色廓形风衣', '白衬衫配直筒牛仔裤'] : ['炭灰羊绒针织', '休闲西装外套'],
    },
  });
  const existingMaster =
    persona.variants.find((v) => v.isFaceLockMaster) || persona.variants[0];
  if (existingMaster) {
    existingMaster.isFaceLockMaster = true;
    existingMaster.committedImageUrl = '/media/test-face-lock.png';
    persona.faceLockVariantId = existingMaster.id;
  }
  persona.coverImageUrl = '/media/test-face-lock.png';
  return persona;
}

async function startTestHttpServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

test('1. ip-photo-moodboard.md 与 ip-photo-storyline.md 动态扫描、按 scope 筛选与内容哈希联动', () => {
  const moodboardOverlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['moodboard'],
  });
  assert.ok(
    moodboardOverlays.some((o) => o.id === 'ip-photo-moodboard'),
    '应动态扫描到 ip-photo-moodboard.md'
  );

  const storylineOverlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['storyline'],
  });
  assert.ok(
    storylineOverlays.some((o) => o.id === 'ip-photo-storyline'),
    '应动态扫描到 ip-photo-storyline.md'
  );

  // 未开启 moodboard / storyline 时与开启时签名应有区分，且热编辑 .md 文件立即触发签名变更
  const tmpOverlayDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-mb-story-ov-'));
  try {
    const mbPath = path.join(tmpOverlayDir, 'custom-moodboard.md');
    const stPath = path.join(tmpOverlayDir, 'custom-storyline.md');
    fs.writeFileSync(
      mbPath,
      '---\nid: custom-moodboard\nname: 测试情绪板规范\nstage: photo-shoot\nscope: moodboard\nappliesTo: ["*"]\nenabled: true\n---\n规则 v1',
      'utf8'
    );
    fs.writeFileSync(
      stPath,
      '---\nid: custom-storyline\nname: 测试故事线规范\nstage: photo-shoot\nscope: storyline\nappliesTo: ["*"]\nenabled: true\n---\n故事线规则 v1',
      'utf8'
    );

    const sigBase = computePhotoShootContentSignature({
      sceneId: 'custom',
      hasStyleReference: true,
      hasMoodboardRefs: false,
      storylineMode: false,
      overlayDir: tmpOverlayDir,
    });
    const sigWithMb = computePhotoShootContentSignature({
      sceneId: 'custom',
      hasStyleReference: true,
      hasMoodboardRefs: true,
      storylineMode: false,
      overlayDir: tmpOverlayDir,
    });
    const sigWithBoth = computePhotoShootContentSignature({
      sceneId: 'custom',
      hasStyleReference: true,
      hasMoodboardRefs: true,
      storylineMode: true,
      overlayDir: tmpOverlayDir,
    });

    assert.notEqual(sigBase, sigWithMb, '开启多图情绪板必须改变内容签名');
    assert.notEqual(sigWithMb, sigWithBoth, '开启一日生活故事线必须改变内容签名');

    fs.writeFileSync(
      mbPath,
      '---\nid: custom-moodboard\nname: 测试情绪板规范\nstage: photo-shoot\nscope: moodboard\nappliesTo: ["*"]\nenabled: true\n---\n规则 v2 更新',
      'utf8'
    );
    const sigAfterMbEdit = computePhotoShootContentSignature({
      sceneId: 'custom',
      hasStyleReference: true,
      hasMoodboardRefs: true,
      storylineMode: true,
      overlayDir: tmpOverlayDir,
    });
    assert.notEqual(sigWithBoth, sigAfterMbEdit, '编辑 moodboard .md 必须立即触发签名变更');

    fs.writeFileSync(
      stPath,
      '---\nid: custom-storyline\nname: 测试故事线规范\nstage: photo-shoot\nscope: storyline\nappliesTo: ["*"]\nenabled: true\n---\n故事线规则 v2 更新',
      'utf8'
    );
    const sigAfterStEdit = computePhotoShootContentSignature({
      sceneId: 'custom',
      hasStyleReference: true,
      hasMoodboardRefs: true,
      storylineMode: true,
      overlayDir: tmpOverlayDir,
    });
    assert.notEqual(sigAfterMbEdit, sigAfterStEdit, '编辑 storyline .md 必须立即触发签名变更');
  } finally {
    fs.rmSync(tmpOverlayDir, { recursive: true, force: true });
  }
});

test('2. buildPhotoShootReferenceSlots 挂载主图 + 2 张情绪板图（共 3 张）并防重复与越界截断', () => {
  const persona = createTestPersona('female');
  const slots = buildPhotoShootReferenceSlots({
    persona,
    styleReferenceImageUrl: '/media/style-main.jpg',
    extraStyleReferenceUrls: [
      '/media/style-main.jpg', // 与主图重复，应跳过
      '/media/test-face-lock.png', // 与锁脸图重复，应跳过
      '/media/moodboard-2.jpg',
      '/media/moodboard-2.jpg', // 自重复，应跳过
      '/media/moodboard-3.jpg',
      '/media/moodboard-4-overflow.jpg', // 第 3 张补充图，应被截断
    ],
    styleReferenceMode: 'original',
    productImageUrl: '/media/product-cup.jpg',
    productName: '手冲咖啡杯',
  });

  // face_lock(1) + style_ref(2) + moodboard_ref(3) + moodboard_ref(4) + product(5)
  assert.equal(slots.length, 5);
  assert.deepEqual(
    slots.map((s) => ({ index: s.index, kind: s.kind, url: s.imageUrl })),
    [
      { index: 1, kind: 'face_lock', url: '/media/test-face-lock.png' },
      { index: 2, kind: 'style_ref', url: '/media/style-main.jpg' },
      { index: 3, kind: 'moodboard_ref', url: '/media/moodboard-2.jpg' },
      { index: 4, kind: 'moodboard_ref', url: '/media/moodboard-3.jpg' },
      { index: 5, kind: 'product', url: '/media/product-cup.jpg' },
    ]
  );
  assert.equal(
    slots.some((s) => s.imageUrl === '/media/moodboard-4-overflow.jpg'),
    false,
    '超过 2 张补充情绪板参考图必须截断'
  );
});

test('3. storylineMode 与多图情绪板按需注入导演上下文，且生图链路持久化并透传情绪板参考图', async () => {
  const persona = createTestPersona('female');
  const singleSlots = buildPhotoShootReferenceSlots({
    persona,
    styleReferenceImageUrl: '/media/style-main.jpg',
  });
  const moodboardSlots = buildPhotoShootReferenceSlots({
    persona,
    styleReferenceImageUrl: '/media/style-main.jpg',
    extraStyleReferenceUrls: ['/media/mb-2.jpg', '/media/mb-3.jpg'],
  });

  // 未开启情绪板与故事线时，不应加载 ip-photo-moodboard / ip-photo-storyline
  const plainCtx = buildMultiShotPhotoDirectorContext({
    persona,
    aspectRatio: '3:4',
    shotCount: 4,
    slots: singleSlots,
  });
  assert.equal(plainCtx.loadedOverlays.includes('ip-photo-moodboard'), false);
  assert.equal(plainCtx.loadedOverlays.includes('ip-photo-storyline'), false);

  // 开启多图情绪板 + 故事线模式时，单镜与多镜导演上下文都应动态注入对应 .md 规范
  const multiCtx = buildMultiShotPhotoDirectorContext({
    persona,
    aspectRatio: '3:4',
    shotCount: 4,
    storylineMode: true,
    slots: moodboardSlots,
  });
  assert.equal(multiCtx.loadedOverlays.includes('ip-photo-moodboard'), true);
  assert.equal(multiCtx.loadedOverlays.includes('ip-photo-storyline'), true);
  assert.ok(multiCtx.instructions.includes('多图情绪板有机融合'));
  assert.ok(multiCtx.instructions.includes('一日生活故事线'));
  const parsedInput = JSON.parse(multiCtx.input) as Record<string, any>;
  assert.equal(parsedInput.storylineMode, true);
  assert.equal(parsedInput.styleReferenceFusion.moodboardCount, 3);

  const singleCtx = buildPhotoShootDirectorContext({
    persona,
    aspectRatio: '3:4',
    storylineMode: true,
    slots: moodboardSlots,
  });
  assert.equal(singleCtx.loadedOverlays.includes('ip-photo-moodboard'), true);
  assert.equal(singleCtx.loadedOverlays.includes('ip-photo-storyline'), true);

  // 端到端服务层测试：previewPhotoIdeaShots + createAndGeneratePhotoShoot 持久化并透传给 imageProvider
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-mb-shoot-store-'));
  const storePath = path.join(tmpDir, 'store.json');
  try {
    mutateStore((s) => {
      s.personas.push(persona);
    }, storePath);

    let capturedPreviewStoryline: boolean | undefined;
    let capturedPreviewSlotKinds: string[] = [];
    await previewPhotoIdeaShots(
      {
        personaId: persona.id,
        ideaBrief: '秋日街角咖啡半日生活',
        styleReferenceImageUrl: '/media/style-main.jpg',
        extraStyleReferenceUrls: ['/media/mb-2.jpg'],
        storylineMode: true,
        shotCount: 2,
      },
      {
        customStorePath: storePath,
        extractReferenceDnaFn: async () => null,
        planMultiShotFn: async (p) => {
          capturedPreviewStoryline = p.storylineMode;
          capturedPreviewSlotKinds = p.slots.map((s) => s.kind);
          return {
            seriesTitle: '秋日咖啡半日切片',
            directorSummary: '故事线预览',
            shots: [
              {
                id: 's1',
                shotTitle: '午后抵达街角',
                shotType: '全身抓拍',
                sceneDetail: '街角阳光抵达',
                poseAndMood: '自然迈步',
                imagePrompt: 'Scene with <Picture 1> <Picture 2> <Picture 3>',
              },
              {
                id: 's2',
                shotTitle: '窗边小憩',
                shotType: '中景坐姿',
                sceneDetail: '室内窗边拿咖啡',
                poseAndMood: '低头浅笑',
                imagePrompt: 'Scene 2 with <Picture 1> <Picture 2> <Picture 3>',
              },
            ],
          };
        },
      }
    );
    assert.equal(capturedPreviewStoryline, true);
    assert.deepEqual(capturedPreviewSlotKinds, ['face_lock', 'style_ref', 'moodboard_ref']);

    const capturedImageRefUrls: string[][] = [];
    const out = await createAndGeneratePhotoShoot(
      {
        personaId: persona.id,
        styleReferenceImageUrl: '/media/style-main.jpg',
        extraStyleReferenceUrls: ['/media/mb-2.jpg', '/media/mb-3.jpg'],
        storylineMode: true,
        batchCount: 2,
      },
      {
        customStorePath: storePath,
        extractReferenceDnaFn: async () => null,
        planMultiShotFn: async (p) => {
          assert.equal(p.storylineMode, true);
          assert.equal(p.slots.filter((s) => s.kind === 'moodboard_ref').length, 2);
          return {
            seriesTitle: '情绪板一日故事线',
            directorSummary: '同一套穿搭的一日生活切片',
            shots: [
              {
                id: 'sh1',
                shotTitle: '抵达街角',
                shotType: '全身抓拍',
                sceneDetail: '街角自然光',
                poseAndMood: '松弛漫步',
                imagePrompt: 'Shot 1 using <Picture 1>, <Picture 2>, <Picture 3>, <Picture 4>',
              },
              {
                id: 'sh2',
                shotTitle: '傍晚回眸',
                shotType: '半身侧颜',
                sceneDetail: '傍晚暖光回眸',
                poseAndMood: '松弛回眸',
                imagePrompt: 'Shot 2 using <Picture 1>, <Picture 2>, <Picture 3>, <Picture 4>',
              },
            ],
          };
        },
        generateImageFn: async (req) => {
          capturedImageRefUrls.push(req.referenceUrls || []);
          return {
            imageUrl: `/media/gen-${capturedImageRefUrls.length}.png`,
            aspectRatio: req.aspectRatio,
            modelLabel: 'mock-image',
          };
        },
        runQaFn: async () => ({
          status: 'pass',
          summary: 'ok',
          issues: [],
          checkedAt: new Date().toISOString(),
          rubricSource: 'ip-photo-qa',
        }),
      }
    );

    assert.equal(out.shoot.storylineMode, true);
    assert.deepEqual(out.shoot.extraStyleReferenceUrls, ['/media/mb-2.jpg', '/media/mb-3.jpg']);
    assert.equal(capturedImageRefUrls.length, 2);
    for (const refs of capturedImageRefUrls) {
      assert.ok(refs.includes('/media/style-main.jpg'), '生图请求必须包含主参考图');
      assert.ok(refs.includes('/media/mb-2.jpg'), '生图请求必须包含情绪板参考图 2');
      assert.ok(refs.includes('/media/mb-3.jpg'), '生图请求必须包含情绪板参考图 3');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('4. findSimilarRealPhotosByImage 准确推导中文摄影关键词并返回同类真拍（含降级）', async () => {
  const persona = createTestPersona('female');
  const mockDna: PhotoReferenceDna = {
    lightingAndColor: '午后暖调自然光透过落地窗斜射，带轻微柯达胶片颗粒感',
    cameraAndLens: '35mm 胶片实拍中景，自然景深',
    environmentTexture: '法式木质咖啡馆窗边桌面与绿植背景',
    poseAndMood: '侧坐托腮松弛抓拍，自然垂眸浅笑',
    sourceRealismRisk: 'real_candid',
  };

  const profile = buildPersonaFeedProfile(persona);
  const directQuery = deriveChinesePhotoQueryFromDna(mockDna, profile);
  assert.ok(directQuery.includes('女生'), `应结合女性人设前缀，实际：${directQuery}`);
  assert.ok(directQuery.includes('咖啡馆'), `应提取咖啡馆场景词，实际：${directQuery}`);
  assert.ok(directQuery.includes('窗边'), `应提取窗边场景词，实际：${directQuery}`);
  assert.ok(directQuery.includes('自然光'), `应提取自然光词，实际：${directQuery}`);
  assert.ok(directQuery.includes('胶片人像'), `应包含胶片人像后缀，实际：${directQuery}`);

  let receivedQuery = '';
  const mockFeedResult: RealPhotoFeedSearchResult = {
    items: [
      {
        id: 'baidu-sim-1',
        title: '女生咖啡馆窗边自然光胶片人像',
        previewUrl: '/api/photo-feed/proxy-image?url=https%3A%2F%2Fimg.example.com%2Fsim-1.jpg',
        sourceUrl: 'https://img.example.com/sim-1.jpg',
        width: 900,
        height: 1200,
        aspectRatio: 0.75,
        sourceEngine: 'baidu',
        topicLabel: '同类实拍',
      },
    ],
    page: 1,
    hasMore: false,
    source: 'baidu',
    activeQuery: directQuery,
    activeLabel: directQuery,
  };

  const res = await findSimilarRealPhotosByImage(
    {
      imageUrl: '/media/sample-cafe.jpg',
      persona,
      limit: 12,
    },
    {
      extractReferenceDnaFn: async () => mockDna,
      searchFeedFn: async (input) => {
        receivedQuery = input.query || '';
        return mockFeedResult;
      },
    }
  );

  assert.equal(res.derivedQuery, receivedQuery);
  assert.ok(res.derivedQuery.includes('咖啡馆'));
  assert.ok(res.dnaSummary && res.dnaSummary.length > 0);
  assert.equal(res.items.length, 1);
  assert.equal(res.source, 'baidu');

  // 当视觉模型不可用（返回 null）时优雅降级到人设默认高审美关键词
  const fallbackRes = await findSimilarRealPhotosByImage(
    {
      imageUrl: '/media/sample-cafe.jpg',
      persona,
      limit: 6,
    },
    {
      extractReferenceDnaFn: async () => null,
      searchFeedFn: async (input) => ({
        ...mockFeedResult,
        activeQuery: input.query || '',
      }),
    }
  );
  assert.ok(fallbackRes.derivedQuery.includes('女生'));
  assert.equal(fallbackRes.items.length, 1);

  // 原图外链失败时，应透传 fallbackImageUrl 给 importFromUrlFn 兜底解析 DNA
  let capturedFallbackUrls: string[] | undefined;
  await findSimilarRealPhotosByImage(
    {
      imageUrl: 'https://p3-pc-sign.douyinpic.com/expired.webp',
      fallbackImageUrl:
        '/api/photo-feed/proxy-image?url=' +
        encodeURIComponent('https://img0.baidu.com/it/u=123,456'),
      persona,
      limit: 6,
    },
    {
      importFromUrlFn: async (inArg) => {
        capturedFallbackUrls = inArg.fallbackUrls;
        return {
          imageUrl: '/media/ref-fallback-sim.jpg',
          sourceUrl: 'https://img0.baidu.com/it/u=123,456',
          width: 800,
          height: 1067,
          usedFallback: true,
        };
      },
      extractReferenceDnaFn: async () => mockDna,
      searchFeedFn: async (input) => ({
        ...mockFeedResult,
        activeQuery: input.query || '',
      }),
    }
  );
  assert.deepEqual(capturedFallbackUrls, ['https://img0.baidu.com/it/u=123,456']);
});

test('5. getDailyPhotoPicksForPersona 稳定返回 3 张今日推荐卡并验证当日内存缓存复用', async () => {
  clearDailyPhotoPicksCache();
  const persona = createTestPersona('male');

  let searchCallCount = 0;
  const mockSearch = async (input: { query?: string }): Promise<RealPhotoFeedSearchResult> => {
    searchCallCount += 1;
    const idx = searchCallCount;
    return {
      items: [
        {
          id: `baidu-daily-${idx}`,
          title: `今日实拍封面 ${idx}`,
          previewUrl: `/api/photo-feed/proxy-image?url=https%3A%2F%2Fimg.example.com%2Fdaily-${idx}.jpg`,
          sourceUrl: `https://img.example.com/daily-${idx}.jpg`,
          width: 900,
          height: 1200,
          aspectRatio: 0.75,
          sourceEngine: 'baidu',
        },
      ],
      page: 1,
      hasMore: false,
      source: 'baidu',
      activeQuery: input.query || '',
      activeLabel: '今日推荐',
    };
  };

  const first = await getDailyPhotoPicksForPersona(persona, {
    searchFeedFn: mockSearch,
    nowDate: '2026-12-20',
  });

  assert.equal(first.date, '2026-12-20');
  assert.equal(first.picks.length, 3, '应稳定返回 3 张今日推荐卡');
  assert.equal(searchCallCount, 3, '首次拉取应并行检索 3 个差异化主题');
  assert.equal(new Set(first.picks.map((p) => p.topicLabel)).size, 3, '3 张卡主题必须差异化');
  assert.equal(first.picks[0]?.storylineMode, true, '第 1 张默认推荐一日生活故事线');
  assert.equal(
    first.picks[0]?.title,
    first.picks[0]?.topicLabel,
    '今日故事线卡标题直接使用精炼短主题名，不带冗余后缀'
  );
  assert.equal(cleanFeedPhotoTitle('咖啡馆\\n窗边\\r\\t自然光实拍'), '咖啡馆 窗边 自然光实拍');
  assert.equal(isBlockedNonRealPhotoTitle('女生戴口罩街头实拍'), true);
  for (const card of first.picks) {
    assert.ok(card.id && card.title && card.tagline && card.query);
    assert.ok(card.previewUrl && card.sourceUrl);
    assert.ok([2, 4, 6].includes(card.recommendedShots));
  }

  // 同人设同一天再次请求：必须直接命中当日内存缓存，不重复触发搜图
  const second = await getDailyPhotoPicksForPersona(persona, {
    searchFeedFn: mockSearch,
    nowDate: '2026-12-20',
  });
  assert.equal(searchCallCount, 3, '同日重复请求应命中缓存，不得额外搜图');
  assert.deepEqual(
    second.picks.map((p) => p.id),
    first.picks.map((p) => p.id)
  );

  // 换一天后应重新计算并刷新缓存
  const nextDay = await getDailyPhotoPicksForPersona(persona, {
    searchFeedFn: mockSearch,
    nowDate: '2026-12-21',
  });
  assert.equal(nextDay.date, '2026-12-21');
  assert.equal(nextDay.picks.length, 3);
  assert.equal(searchCallCount, 6);
  clearDailyPhotoPicksCache();
});

test('6. HTTP 路由验证：GET /api/photo-feed/daily-picks 与 POST /api/photo-feed/similar-by-image', async () => {
  clearDailyPhotoPicksCache();
  const { baseUrl, close } = await startTestHttpServer();
  try {
    // 1) POST /api/photo-feed/similar-by-image 缺少 imageUrl 应返回 400
    const badRes = await fetch(`${baseUrl}/api/photo-feed/similar-by-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(badRes.status, 400);

    // 2) POST /api/photo-feed/similar-by-image SSRF 内网地址应被安全拦截并返回 400
    const ssrfRes = await fetch(`${baseUrl}/api/photo-feed/similar-by-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl: 'http://127.0.0.1:8080/secret.png' }),
    });
    assert.equal(ssrfRes.status, 400);

    // 3) POST /api/photo-feed/similar-by-image 合法本地图应返回 200 及规范结构
    const simRes = await fetch(`${baseUrl}/api/photo-feed/similar-by-image`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageUrl: '/lookbook/non-existent-graceful.jpg', limit: 6 }),
    });
    assert.equal(simRes.status, 200);
    const simJson = (await simRes.json()) as {
      items: unknown[];
      derivedQuery: string;
      source: string;
    };
    assert.ok(Array.isArray(simJson.items));
    assert.ok(typeof simJson.derivedQuery === 'string' && simJson.derivedQuery.length > 0);
    assert.ok(typeof simJson.source === 'string' && simJson.source.length > 0);

    // 4) GET /api/photo-feed/daily-picks 应返回 200 与 3 张今日推荐卡
    const dailyRes = await fetch(`${baseUrl}/api/photo-feed/daily-picks`);
    assert.equal(dailyRes.status, 200);
    const dailyJson = (await dailyRes.json()) as {
      date: string;
      picks: Array<{ id: string; title: string; previewUrl: string; sourceUrl: string }>;
    };
    assert.match(dailyJson.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(dailyJson.picks.length, 3);
    for (const p of dailyJson.picks) {
      assert.ok(p.id && p.title && p.previewUrl && p.sourceUrl);
    }
  } finally {
    await close();
    clearDailyPhotoPicksCache();
  }
});
