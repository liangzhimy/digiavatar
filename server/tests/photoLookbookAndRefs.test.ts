import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { LOOKBOOK_PUBLIC_DIR, MEDIA_DIR, PROJECT_ROOT } from '../paths.js';
import {
  getPhotoLookbookCatalogForClient,
  getPhotoLookbookItem,
  loadPhotoLookbookItems,
  resolvePhotoRealismSkill,
  resolvePhotoShootEffectiveFinish,
  scanAllSkills,
  scanPhotoRealismSkills,
} from '../skills/skillRegistry.js';
import {
  loadImageUrlAsBuffer,
  resolveLookbookImagePath,
} from '../providers/imageProvider.js';
import { resolveLocalMediaFilePath } from '../video/mediaPipeline.js';
import {
  analyzeReferenceImageDna,
  clearWebLookbookSearchCache,
  deletePhotoReference,
  expandWebSearchQuery,
  importReferenceImageFromUrl,
  listPhotoReferences,
  savePhotoReference,
  searchWebLookbookPhotos,
} from '../ip/photoReferenceService.js';
import {
  cancelPhotoShootGeneration,
  canUseParallelShotPipeline,
  getPhotoShootById,
  PhotoShootTimeoutError,
  previewPhotoIdeaShots,
  recoverOrphanGeneratingPhotoShoots,
  startBatchCampaignShoots,
  startPhotoShootBackgroundJob,
} from '../ip/photoShootService.js';
import { createPersonaEntity, loadStore, mutateStore } from '../store.js';
import type { IpPhotoShootEntity, PhotoReferenceDna, ProviderSettings } from '../types.js';

const FAKE_SETTINGS: ProviderSettings = {
  agentProvider: 'openai',
  openaiBaseUrl: 'https://example.invalid/v1',
  openaiApiKey: 'test-key',
  openaiModel: 'gpt-5.4',
  deepseekBaseUrl: 'https://api.deepseek.com/v1',
  deepseekApiKey: '',
  deepseekModel: 'deepseek-chat',
  imageBaseUrl: 'https://example.invalid/v1',
  imageApiKey: 'test-key',
  imageModel: 'gpt-image-2.6',
  videoProvider: 'volcengine-seedance',
  seedanceBaseUrl: 'https://example.invalid',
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

function makeTempStorePath(prefix: string): { dir: string; storePath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return { dir, storePath: path.join(dir, 'store.json') };
}

function seedPersonaInStore(storePath: string) {
  const persona = createPersonaEntity({
    name: '林知夏',
    tagline: '松弛生活博主',
    roleBadge: '核心 IP',
    initialImageUrl: '/lookbook/cafe-terrace.jpg',
    profile: {
      gender: 'female',
      ageAndIdentity: '27岁独立设计师',
      archetype: '都市松弛感女主',
      visualStyle: { category: 'realistic', presetId: 'realistic-film' },
    },
  });
  mutateStore((s) => {
    s.personas = [persona];
  }, storePath);
  return persona;
}

test('Lookbook 12 套 .md 动态扫描、脱敏投影与零白名单热插拔', () => {
  const items = loadPhotoLookbookItems();
  assert.equal(items.length, 12, '内置应扫描到 12 套实拍灵感图墙 .md');

  const expectedIds = [
    'cafe-terrace',
    'cafe-latte-hands',
    'cafe-cathedral-view',
    'paris-street-style',
    'fall-fashion-street',
    'winter-fashion-coat',
    'tokyo-izakaya-night',
    'beach-dusk-breeze',
    'breakfast-in-bed',
    'loft-home-cozy',
    'sunset-picnic-glow',
    'sunlight-forest-walk',
  ];
  assert.deepEqual(
    items.map((i) => i.id),
    expectedIds,
    '应按 order 顺序加载全部 12 张 Lookbook 卡片'
  );

  for (const item of items) {
    assert.ok(item.title, `${item.id} 缺少 title`);
    assert.ok(item.tagline, `${item.id} 缺少 tagline`);
    assert.ok(item.imageUrl.startsWith('/lookbook/'), `${item.id} imageUrl 应指向 /lookbook/`);
    assert.ok(item.vibeTags.length >= 2, `${item.id} 应有多个 vibeTags`);
    assert.ok(item.lightingHint && item.cameraHint && item.sampleIdea && item.outfitHint);
    assert.equal(item.sourceCredit, 'Unsplash CC0');
    const diskPath = resolveLookbookImagePath(item.imageUrl);
    assert.ok(diskPath && fs.existsSync(diskPath), `对应静态图片应存在于磁盘: ${item.imageUrl}`);
  }

  // getPhotoLookbookItem 精确查找
  const hit = getPhotoLookbookItem('tokyo-izakaya-night');
  assert.equal(hit?.category, 'travel');
  assert.equal(hit?.defaultFusionMode, 'close_vibe');

  // 客户端脱敏目录严格剥离 filePath 与 contentHash
  const clientAll = getPhotoLookbookCatalogForClient();
  assert.equal(clientAll.length, 12);
  for (const card of clientAll) {
    assert.equal('filePath' in card, false, '脱敏目录严禁暴露 filePath');
    assert.equal('contentHash' in card, false, '脱敏目录严禁暴露 contentHash');
  }
  const clientCafe = getPhotoLookbookCatalogForClient({ category: 'cafe' });
  assert.equal(clientCafe.length, 3);
  assert.ok(clientCafe.every((c) => c.category === 'cafe'));

  // 不应被主 Skill 扫描器误识别为角色/视频 Skill
  assert.equal(scanAllSkills().some((s) => s.id === 'photo-lookbook'), false);

  // 零白名单热插拔验证
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-lookbook-hotplug-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'kyoto-rainy-alley.md'),
      [
        '---',
        'id: kyoto-rainy-alley',
        'title: 京都雨夜青石巷',
        'category: travel',
        'tagline: 细雨微光倒映青石板路的清冷电影感',
        'imageUrl: /lookbook/tokyo-izakaya-night.jpg',
        'recommendedRatio: 9:16',
        'defaultFusionMode: close_vibe',
        'vibeTags: ["雨夜", "京都", "电影感"]',
        'lightingHint: 暖灯与湿润石板反光',
        'cameraHint: 35mm 手持纪实',
        'sampleIdea: 撑透明雨伞走在京都微雨石板巷口回头看镜头',
        'outfitHint: 浅灰风衣配深色针织',
        'sourceCredit: Unsplash CC0',
        'order: 1',
        'enabled: true',
        '---',
        '微雨石板巷口氛围说明。',
      ].join('\n'),
      'utf8'
    );
    const hotItems = loadPhotoLookbookItems(tmpDir);
    assert.equal(hotItems.length, 1);
    assert.equal(hotItems[0]?.id, 'kyoto-rainy-alley');
    assert.equal(getPhotoLookbookItem('kyoto-rainy-alley', tmpDir)?.title, '京都雨夜青石巷');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Skill-First 纯净解析 photoShootDegradePreset（零代码 ID 特判）', () => {
  const flagship = resolvePhotoRealismSkill('photorealistic-prompt');
  assert.ok(flagship);
  assert.equal(flagship.degradePreset, 'phone');
  assert.equal(flagship.photoShootDegradePreset, 'off');
  const flagshipFinish = resolvePhotoShootEffectiveFinish(flagship);
  assert.equal(flagshipFinish.mode, 'original');
  assert.equal(flagshipFinish.degradePreset, 'off');
  assert.equal(flagshipFinish.realismDegrade, undefined);

  // 确认 skillRegistry.ts 中已消除对 skill.id === 'photorealistic-prompt' 的硬编码特判
  const registrySrc = fs.readFileSync(
    path.join(PROJECT_ROOT, 'server', 'skills', 'skillRegistry.ts'),
    'utf8'
  );
  assert.equal(
    /skill\.id\s*===\s*['"]photorealistic-prompt['"]/.test(registrySrc),
    false,
    'resolvePhotoShootEffectiveFinish 不得硬编码判断 photorealistic-prompt'
  );

  // 任意热插拔 Skill：显式 photoShootDegradePreset: off 覆盖 degradePreset；缺省时回退 degradePreset
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-degrade-frontmatter-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'custom-off.md'),
      [
        '---',
        'id: custom-off',
        'name: 自定义原图保留',
        'degradePreset: film',
        'degradeStrength: 0.7',
        'photoShootDegradePreset: off',
        'enabled: true',
        '---',
        '规则正文',
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'custom-fallback.md'),
      [
        '---',
        'id: custom-fallback',
        'name: 自定义回退降质',
        'degradePreset: film',
        'degradeStrength: 0.65',
        'enabled: true',
        '---',
        '规则正文',
      ].join('\n'),
      'utf8'
    );

    const scanned = scanPhotoRealismSkills(tmpDir);
    const offSkill = scanned.find((s) => s.id === 'custom-off');
    const fbSkill = scanned.find((s) => s.id === 'custom-fallback');
    assert.ok(offSkill && fbSkill);

    assert.equal(resolvePhotoShootEffectiveFinish(offSkill).mode, 'original');
    assert.equal(resolvePhotoShootEffectiveFinish(offSkill).degradePreset, 'off');

    const fbFinish = resolvePhotoShootEffectiveFinish(fbSkill);
    assert.equal(fbFinish.mode, 'degrade');
    assert.equal(fbFinish.degradePreset, 'film');
    assert.equal(fbFinish.degradeStrength, 0.65);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('/lookbook/ 本地路径安全解析、越权拦截与 Buffer 读取', async () => {
  const validPath = resolveLookbookImagePath('/lookbook/cafe-terrace.jpg');
  assert.equal(validPath, path.join(LOOKBOOK_PUBLIC_DIR, 'cafe-terrace.jpg'));

  const validWithQuery = resolveLookbookImagePath('/lookbook/cafe-terrace.jpg?v=2');
  assert.equal(validWithQuery, path.join(LOOKBOOK_PUBLIC_DIR, 'cafe-terrace.jpg'));

  assert.equal(
    resolveLocalMediaFilePath('/lookbook/cafe-terrace.jpg'),
    path.join(LOOKBOOK_PUBLIC_DIR, 'cafe-terrace.jpg')
  );

  // 各类路径穿越与非法输入全部拦截
  const traversalCases = [
    '/lookbook/../package.json',
    '/lookbook/../../etc/passwd',
    '/lookbook/%2e%2e%2fpackage.json',
    '/lookbook/subdir/cafe.jpg',
    '/lookbook/..\\package.json',
    '/lookbook/.env',
    '/lookbook/',
  ];
  for (const bad of traversalCases) {
    assert.equal(resolveLookbookImagePath(bad), null, `应拦截越权路径: ${bad}`);
    assert.equal(resolveLocalMediaFilePath(bad), null, `mediaPipeline 应拦截越权路径: ${bad}`);
    assert.equal(await loadImageUrlAsBuffer(bad), null, `loadImageUrlAsBuffer 应拦截越权路径: ${bad}`);
  }

  // 合法 Lookbook 图像能直接读为 Buffer（供 DNA 拆解、生图参考、视觉 QA 复用）
  const buf = await loadImageUrlAsBuffer('/lookbook/cafe-terrace.jpg');
  assert.ok(buf && buf.byteLength > 1000, '应能直接从磁盘加载 /lookbook/cafe-terrace.jpg');
});

test('importReferenceImageFromUrl：严格 SSRF 防护与正常采集落盘', async () => {
  const { dir, storePath } = makeTempStorePath('avator-ref-import-');
  let createdMediaPath: string | null = null;
  try {
    // 1) 直接拦截回环、云元数据、私网 IP、非 http(s) 协议
    const blockedUrls = [
      'http://127.0.0.1/x.jpg',
      'http://169.254.169.254/latest',
      'file:///etc/passwd',
      'http://localhost:3456/media/a.jpg',
      'http://[::1]/x.jpg',
      'http://192.168.1.5/internal.jpg',
      'http://10.0.0.1/secret.png',
    ];
    for (const u of blockedUrls) {
      await assert.rejects(
        () => importReferenceImageFromUrl({ url: u }, { customStorePath: storePath }),
        /安全拦截|非安全协议/,
        `应拦截不安全 URL: ${u}`
      );
    }

    // 2) DNS 重绑定/解析到私网 IP 时拦截
    await assert.rejects(
      () =>
        importReferenceImageFromUrl(
          { url: 'https://evil-internal.example.com/pic.jpg' },
          {
            customStorePath: storePath,
            dnsLookupFn: async () => [{ address: '10.10.0.8', family: 4 }],
          }
        ),
      /安全拦截/
    );

    // 3) 302 重定向跳转到内网元数据地址时逐跳拦截
    await assert.rejects(
      () =>
        importReferenceImageFromUrl(
          { url: 'https://public.example.com/start.jpg' },
          {
            customStorePath: storePath,
            dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
            fetchFn: async () =>
              new Response(null, {
                status: 302,
                headers: { location: 'http://169.254.169.254/latest/meta-data/' },
              }),
          }
        ),
      /安全拦截/
    );

    // 4) 拒绝 SVG 与 HTML 响应
    await assert.rejects(
      () =>
        importReferenceImageFromUrl(
          { url: 'https://public.example.com/vector.svg' },
          {
            customStorePath: storePath,
            dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
            fetchFn: async () =>
              new Response('<svg></svg>', {
                status: 200,
                headers: { 'content-type': 'image/svg+xml' },
              }),
          }
        ),
      /不支持的响应类型/
    );

    // 5) 正常公网图片安全下载、sharp 压缩转 JPEG 落盘并自动收入灵感夹
    const samplePng = await sharp({
      create: { width: 200, height: 300, channels: 3, background: { r: 180, g: 140, b: 110 } },
    })
      .png()
      .toBuffer();

    const imported = await importReferenceImageFromUrl(
      {
        url: 'https://public.example.com/sunset-cafe.png',
        title: '采集日落咖啡图',
        saveToCollection: true,
        tags: ['日落', '咖啡'],
      },
      {
        customStorePath: storePath,
        dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async () =>
          new Response(new Uint8Array(samplePng), {
            status: 200,
            headers: { 'content-type': 'image/png' },
          }),
      }
    );

    assert.ok(imported.imageUrl.startsWith('/media/ref-url-'));
    assert.ok(imported.imageUrl.endsWith('.jpg'));
    assert.equal(imported.width, 200);
    assert.equal(imported.height, 300);
    assert.ok(imported.reference?.id);
    assert.equal(imported.reference?.title, '采集日落咖啡图');

    createdMediaPath = path.join(MEDIA_DIR, path.basename(imported.imageUrl));
    assert.equal(fs.existsSync(createdMediaPath), true);
  } finally {
    if (createdMediaPath && fs.existsSync(createdMediaPath)) {
      fs.rmSync(createdMediaPath, { force: true });
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('importReferenceImageFromUrl：原链 403/防盗链时自动解包回退 previewUrl，同时坚守 SSRF 红线', async () => {
  const { dir, storePath } = makeTempStorePath('avator-ref-fallback-');
  let createdMediaPath: string | null = null;
  try {
    const sampleJpg = await sharp({
      create: { width: 320, height: 480, channels: 3, background: { r: 196, g: 132, b: 108 } },
    })
      .jpeg({ quality: 88 })
      .toBuffer();

    const requestedUrls: string[] = [];
    const imported = await importReferenceImageFromUrl(
      {
        url: 'https://p3-pc-sign.douyinpic.com/tos-cn-i-0813/expired-403.webp',
        fallbackUrls: [
          '/api/photo-feed/proxy-image?url=' +
            encodeURIComponent('https://img0.baidu.com/it/u=123456,789&fm=253&fmt=auto'),
        ],
        title: '氛围人像原链防盗链回退测试',
        saveToCollection: true,
        sourceType: 'web',
      },
      {
        customStorePath: storePath,
        dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async (input) => {
          const target = String(input);
          requestedUrls.push(target);
          if (target.includes('douyinpic.com')) {
            return new Response('Forbidden', { status: 403 });
          }
          if (target.includes('img0.baidu.com')) {
            return new Response(new Uint8Array(sampleJpg), {
              status: 200,
              headers: { 'content-type': 'image/jpeg' },
            });
          }
          return new Response('Not Found', { status: 404 });
        },
      }
    );

    const uniqueRequestedUrls = Array.from(new Set(requestedUrls));
    assert.equal(uniqueRequestedUrls.length, 2, '原链 403 后应自动尝试解包后的预览回退链');
    assert.ok(uniqueRequestedUrls[0]?.includes('douyinpic.com'));
    assert.ok(uniqueRequestedUrls[1]?.includes('img0.baidu.com'));
    assert.equal(imported.usedFallback, true);
    assert.ok(imported.imageUrl.startsWith('/media/ref-url-'));
    assert.equal(imported.width, 320);
    assert.equal(imported.height, 480);
    assert.ok(imported.reference?.id);
    createdMediaPath = path.join(MEDIA_DIR, path.basename(imported.imageUrl));
    assert.equal(fs.existsSync(createdMediaPath), true);

    // 主 URL 触发 SSRF 时，绝不允许跳过主 URL 去抓 fallbackUrls
    await assert.rejects(
      () =>
        importReferenceImageFromUrl(
          {
            url: 'http://127.0.0.1/secret.jpg',
            fallbackUrls: ['https://img0.baidu.com/it/u=123456,789'],
          },
          {
            customStorePath: storePath,
            dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
            fetchFn: async () =>
              new Response(new Uint8Array(sampleJpg), {
                status: 200,
                headers: { 'content-type': 'image/jpeg' },
              }),
          }
        ),
      /安全拦截/
    );

    // fallbackUrls 含内网地址时同样必须拦截，且返回合理错误
    await assert.rejects(
      () =>
        importReferenceImageFromUrl(
          {
            url: 'https://q2.itc.cn/forbidden.jpg',
            fallbackUrls: ['http://169.254.169.254/latest/meta-data/'],
          },
          {
            customStorePath: storePath,
            dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
            fetchFn: async () => new Response('Forbidden', { status: 403 }),
          }
        ),
      /HTTP 403|安全拦截/
    );

    // 全局提示 .toast-float 层级必须高于 .ps-v3-modal-backdrop，禁止被弹窗遮罩吞没
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/styles/studio.css'), 'utf8');
    const toastMatch = css.match(/\.toast-float\s*\{[^}]*z-index:\s*(\d+)/);
    const modalMatch = css.match(/\.ps-v3-modal-backdrop\s*\{[^}]*z-index:\s*(\d+)/);
    assert.ok(toastMatch && modalMatch, '应能在 studio.css 中找到 .toast-float 与 .ps-v3-modal-backdrop');
    assert.ok(
      Number(toastMatch[1]) > Number(modalMatch[1]),
      `.toast-float z-index(${toastMatch[1]}) 必须大于 .ps-v3-modal-backdrop z-index(${modalMatch[1]})`
    );
  } finally {
    if (createdMediaPath && fs.existsSync(createdMediaPath)) {
      fs.rmSync(createdMediaPath, { force: true });
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('全网实拍搜索：中文关键词扩展、Wikimedia 过滤与本地 Lookbook 优雅回退', async () => {
  clearWebLookbookSearchCache();
  assert.ok(expandWebSearchQuery('东京 夜景').includes('Tokyo'));
  assert.ok(expandWebSearchQuery('东京 夜景').includes('night'));
  assert.ok(expandWebSearchQuery('咖啡馆 下午茶').includes('coffee'));

  // 1) Mock Wikimedia 返回混合结果，只保留高分辨率真实 JPEG
  const wmRes = await searchWebLookbookPhotos(
    { query: '咖啡馆', limit: 6 },
    {
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            query: {
              pages: {
                '101': {
                  pageid: 101,
                  title: 'File:Paris_Cafe_Morning_Light.jpg',
                  imageinfo: [
                    {
                      url: 'https://upload.wikimedia.org/a.jpg',
                      thumburl: 'https://upload.wikimedia.org/thumb/a.jpg',
                      descriptionurl: 'https://commons.wikimedia.org/wiki/File:a.jpg',
                      width: 1600,
                      height: 1200,
                      mime: 'image/jpeg',
                      extmetadata: {
                        Artist: { value: '<b>Alice</b>' },
                        LicenseShortName: { value: 'CC BY-SA 4.0' },
                      },
                    },
                  ],
                },
                '102': {
                  pageid: 102,
                  title: 'File:Tiny_Icon.jpg',
                  imageinfo: [
                    {
                      url: 'https://upload.wikimedia.org/tiny.jpg',
                      width: 300,
                      height: 200,
                      mime: 'image/jpeg',
                    },
                  ],
                },
                '103': {
                  pageid: 103,
                  title: 'File:Diagram.svg',
                  imageinfo: [
                    {
                      url: 'https://upload.wikimedia.org/d.svg',
                      width: 1200,
                      height: 900,
                      mime: 'image/svg+xml',
                    },
                  ],
                },
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    }
  );
  assert.equal(wmRes.source, 'wikimedia');
  assert.equal(wmRes.items.length, 1);
  assert.equal(wmRes.items[0]?.title, 'Paris Cafe Morning Light');
  assert.ok(wmRes.items[0]?.sourceCredit.includes('Alice'));

  // 2) 外部请求失败时自动优雅回退本地 Lookbook
  const fallbackRes = await searchWebLookbookPhotos(
    { query: '东京 胶片', limit: 4 },
    {
      fetchFn: async () => {
        throw new Error('network down');
      },
    }
  );
  assert.equal(fallbackRes.source, 'local_fallback');
  assert.ok(fallbackRes.items.length >= 1);
  assert.equal(fallbackRes.items[0]?.imageUrl, '/lookbook/tokyo-izakaya-night.jpg');
});

test('个人参考图灵感夹 CRUD 去重 + 0 消耗 DNA 预览自动回写缓存', async () => {
  const { dir, storePath } = makeTempStorePath('avator-ref-crud-');
  try {
    assert.deepEqual(listPhotoReferences(storePath), []);

    const first = await savePhotoReference(
      {
        title: '街角咖啡初版',
        imageUrl: '/lookbook/cafe-terrace.jpg',
        sourceType: 'lookbook',
        category: 'cafe',
        tags: ['咖啡', '露台'],
      },
      storePath
    );
    assert.equal(listPhotoReferences(storePath).length, 1);

    // 同 imageUrl 再次收藏应去重更新而非重复插入
    const deduped = await savePhotoReference(
      {
        title: '街角咖啡精选版',
        imageUrl: '/lookbook/cafe-terrace.jpg',
        sourceType: 'lookbook',
        tags: ['咖啡', '松弛感'],
      },
      storePath
    );
    assert.equal(deduped.id, first.id);
    assert.equal(deduped.title, '街角咖啡精选版');
    assert.equal(listPhotoReferences(storePath).length, 1);

    // 0 消耗 DNA 预览，自动更新灵感夹中对应条目的 dna 缓存
    const mockDna: PhotoReferenceDna = {
      lightingAndColor: '午后暖金侧逆光，低饱和暖棕影调',
      cameraAndLens: '35mm 街头抓拍，f/2.2 柔和虚化',
      environmentTexture: '欧式石板露台与金属小圆桌，生活痕迹自然',
      poseAndMood: '微侧身放松坐姿，松弛自然',
      sourceRealismRisk: 'real_candid',
    };
    const analyzed = await analyzeReferenceImageDna(
      { imageUrl: '/lookbook/cafe-terrace.jpg', settings: FAKE_SETTINGS },
      {
        customStorePath: storePath,
        extractReferenceDnaFn: async () => mockDna,
      }
    );
    assert.equal(analyzed.imageUrl, '/lookbook/cafe-terrace.jpg');
    assert.deepEqual(analyzed.dna, mockDna);

    const listedAfterDna = listPhotoReferences(storePath);
    assert.deepEqual(listedAfterDna[0]?.dna, mockDna);

    // 删除记录
    assert.equal(deletePhotoReference(first.id, storePath), true);
    assert.equal(deletePhotoReference(first.id, storePath), false);
    assert.equal(listPhotoReferences(storePath).length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('startBatchCampaignShoots 修复：draftShoot 正确持久化 colabRefinerStrength', async () => {
  const { dir, storePath } = makeTempStorePath('avator-batch-refiner-');
  try {
    const persona = seedPersonaInStore(storePath);
    const batch = await startBatchCampaignShoots(
      {
        personaId: persona.id,
        colabRefinerStrength: 'standard',
        items: [
          {
            campaignTitle: '午后咖啡日常',
            sceneSetting: '阳光窗边咖啡桌',
            shotCount: 1,
          },
        ],
      },
      {},
      {
        customStorePath: storePath,
        settingsOverride: FAKE_SETTINGS,
        planMultiShotFn: async () => ({
          seriesTitle: '午后咖啡日常',
          directorSummary: '窗边松弛抓拍',
          shots: [
            {
              id: 'sh-1',
              shotTitle: '窗边侧颜',
              shotType: '半身抓拍',
              sceneDetail: '木桌咖啡',
              poseAndMood: '放松浅笑',
              imagePrompt: 'Candid cafe portrait using <Picture 1>',
            },
          ],
        }),
        generateImageFn: async () => ({
          imageUrl: '/lookbook/cafe-terrace.jpg',
          modelLabel: 'mock-img',
          aspectRatio: '9:16',
        }),
        refineRealismFn: async ({ sourceImageUrl }) => ({
          imageUrl: sourceImageUrl,
          modelLabel: 'mock-flux',
          meta: {
            strength: 'standard',
            denoise: 0.36,
            guidance: 2.2,
            steps: 20,
            checkpointName: 'flux1-dev',
            loraNames: ['amateur'],
            refinedAt: new Date().toISOString(),
          },
        }),
      }
    );

    assert.equal(batch.shoots[0]?.colabRefinerStrength, 'standard');
    assert.equal(batch.shoots[0]?.effectiveFinishMode, 'colab_refiner');
    await batch.completionPromise;
    const saved = getPhotoShootById(batch.shoots[0]!.id, storePath);
    assert.equal(saved?.colabRefinerStrength, 'standard');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cancelPhotoShootGeneration：中止在途任务、正确更新状态并严格防重复退费', async () => {
  const { dir, storePath } = makeTempStorePath('avator-shoot-cancel-');
  try {
    const persona = seedPersonaInStore(storePath);

    // 场景 A：4 张计划，1 张已落盘时手动取消 → ready + 退回 3 次 + 后台收尾不重复退费
    let firstShotPersistedResolve!: () => void;
    const firstShotPersisted = new Promise<void>((r) => {
      firstShotPersistedResolve = r;
    });
    let genCallIdx = 0;
    let observedAbort = false;
    let totalRefunded = 0;

    const jobA = await startPhotoShootBackgroundJob(
      {
        personaId: persona.id,
        customPromptNote: '咖啡馆连拍测试',
        batchCount: 4,
      },
      {
        onRefund: (count) => {
          totalRefunded += count;
        },
        onFinished: ({ failedCount }) => {
          totalRefunded += failedCount;
        },
        onError: () => {
          totalRefunded += 4;
        },
      },
      {
        customStorePath: storePath,
        settingsOverride: FAKE_SETTINGS,
        planMultiShotFn: async () => ({
          seriesTitle: '咖啡馆连拍',
          directorSummary: '4 机位实拍',
          shots: Array.from({ length: 4 }, (_, i) => ({
            id: `shot-${i + 1}`,
            shotTitle: `机位 ${i + 1}`,
            shotType: '抓拍',
            sceneDetail: '窗边咖啡馆',
            poseAndMood: '松弛',
            imagePrompt: `Shot ${i + 1} with <Picture 1>`,
          })),
        }),
        generateImageFn: async (req) => {
          const myIdx = ++genCallIdx;
          if (myIdx === 1) {
            setTimeout(() => firstShotPersistedResolve(), 20);
            return {
              imageUrl: '/lookbook/cafe-terrace.jpg',
              modelLabel: 'mock-img',
              aspectRatio: '9:16',
            };
          }
          // 其余镜头等待 abort 信号
          await new Promise<void>((_resolve, reject) => {
            if (req.signal?.aborted) {
              observedAbort = true;
              reject(new Error('aborted'));
              return;
            }
            req.signal?.addEventListener(
              'abort',
              () => {
                observedAbort = true;
                reject(new Error('aborted'));
              },
              { once: true }
            );
          });
          return {
            imageUrl: '/lookbook/cafe-latte-hands.jpg',
            modelLabel: 'mock-img',
            aspectRatio: '9:16',
          };
        },
      }
    );

    await firstShotPersisted;
    // 确保第 1 张已写盘
    const deadline = Date.now() + 2000;
    while (
      (getPhotoShootById(jobA.shoot.id, storePath)?.candidates.length || 0) < 1 &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 10));
    }

    const cancelRes1 = cancelPhotoShootGeneration(jobA.shoot.id, { customStorePath: storePath });
    assert.ok(cancelRes1);
    assert.equal(cancelRes1.cancelled, true);
    assert.equal(cancelRes1.refundedCredits, 3);
    assert.equal(cancelRes1.shoot.generationStatus, 'ready');
    assert.equal(cancelRes1.shoot.generationError, '已手动取消拍摄');

    // 二次取消幂等，不重复退费
    const cancelRes2 = cancelPhotoShootGeneration(jobA.shoot.id, { customStorePath: storePath });
    assert.equal(cancelRes2?.cancelled, false);
    assert.equal(cancelRes2?.refundedCredits, 0);

    await jobA.completionPromise;
    assert.equal(observedAbort, true, '应向在途生图请求传播 AbortSignal');
    assert.equal(totalRefunded, 3, '手动取消与后台收尾总退费必须严格等于未完成张数（防重复退费）');

    // 场景 B：0 张完成时手动取消 → error + 退回全部 2 次
    let totalRefundedB = 0;
    const jobB = await startPhotoShootBackgroundJob(
      {
        personaId: persona.id,
        customPromptNote: '0张取消测试',
        batchCount: 2,
      },
      {
        onRefund: (count) => {
          totalRefundedB += count;
        },
        onFinished: ({ failedCount }) => {
          totalRefundedB += failedCount;
        },
        onError: () => {
          totalRefundedB += 2;
        },
      },
      {
        customStorePath: storePath,
        settingsOverride: FAKE_SETTINGS,
        planMultiShotFn: async ({ signal }) => {
          await new Promise<void>((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          });
          throw new Error('unreachable');
        },
      }
    );

    const cancelB = cancelPhotoShootGeneration(jobB.shoot.id, { customStorePath: storePath });
    assert.equal(cancelB?.cancelled, true);
    assert.equal(cancelB?.refundedCredits, 2);
    assert.equal(cancelB?.shoot.generationStatus, 'error');
    assert.equal(cancelB?.shoot.generationError, '已手动取消拍摄');
    await jobB.completionPromise;
    assert.equal(totalRefundedB, 2, '0 张完成取消时退费总额应精确等于 2');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('recoverOrphanGeneratingPhotoShoots：重启残留孤儿写真安全恢复且幂等', () => {
  const { dir, storePath } = makeTempStorePath('avator-orphan-shoot-');
  try {
    const now = new Date().toISOString();
    const orphanWithPhoto: IpPhotoShootEntity = {
      id: 'shoot-orphan-has-img',
      personaId: 'p1',
      personaName: '林知夏',
      title: '有图孤儿组',
      sceneId: 'custom',
      sceneName: '咖啡馆',
      aspectRatio: '9:16',
      plannedShotCount: 4,
      completedShotCount: 1,
      failedShotCount: 0,
      candidates: [
        {
          id: 'cand-1',
          imageUrl: '/lookbook/cafe-terrace.jpg',
          prompt: 'test',
          viewSpec: '9:16',
          aspectRatio: '9:16',
          skillIdUsed: 'test',
          skillHashSignature: 'abc',
          modelLabel: 'mock',
          referenceUrls: [],
          createdAt: now,
        },
      ],
      generationStatus: 'generating',
      createdAt: now,
      updatedAt: now,
    };
    const orphanEmpty: IpPhotoShootEntity = {
      ...orphanWithPhoto,
      id: 'shoot-orphan-empty',
      title: '无图孤儿组',
      completedShotCount: 0,
      candidates: [],
      generationStatus: 'generating',
    };
    const healthyReady: IpPhotoShootEntity = {
      ...orphanWithPhoto,
      id: 'shoot-healthy-ready',
      title: '正常已完成组',
      generationStatus: 'ready',
    };

    mutateStore((s) => {
      s.photoShoots = [orphanWithPhoto, orphanEmpty, healthyReady];
    }, storePath);

    const rec1 = recoverOrphanGeneratingPhotoShoots(storePath);
    assert.equal(rec1.recoveredCount, 2);
    assert.equal(rec1.recoveredReadyCount, 1);
    assert.equal(rec1.recoveredErrorCount, 1);

    const shoots = loadStore(storePath).photoShoots || [];
    const sHasImg = shoots.find((x) => x.id === 'shoot-orphan-has-img');
    const sEmpty = shoots.find((x) => x.id === 'shoot-orphan-empty');
    const sHealthy = shoots.find((x) => x.id === 'shoot-healthy-ready');

    assert.equal(sHasImg?.generationStatus, 'ready');
    assert.equal(sHasImg?.generationError, undefined);
    assert.equal(sEmpty?.generationStatus, 'error');
    assert.equal(sEmpty?.generationError, '服务重启中断了上次拍摄');
    assert.equal(sHealthy?.generationStatus, 'ready');

    // 二次执行幂等
    const rec2 = recoverOrphanGeneratingPhotoShoots(storePath);
    assert.equal(rec2.recoveredCount, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('importReferenceImageFromUrl 回归：octet-stream 真实 JPEG 放行 + 伪装 HTML 拦截 + 403 无 Referer 重试 + fallbackUrls 降级 + 保留原始 sourceUrl 去重', async () => {
  const { dir, storePath } = makeTempStorePath('avator-ref-fallback-');
  const createdFiles: string[] = [];
  const sampleJpg = await sharp({
    create: { width: 320, height: 420, channels: 3, background: { r: 210, g: 185, b: 165 } },
  })
    .jpeg({ quality: 88 })
    .toBuffer();

  try {
    // 1) application/octet-stream 返回真实 JPEG 位图 → 经 sharp 验证放行
    const octetOk = await importReferenceImageFromUrl(
      {
        url: 'https://cdn.example.com/octet-real.jpg',
        saveToCollection: false,
      },
      {
        customStorePath: storePath,
        dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async () =>
          new Response(new Uint8Array(sampleJpg), {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
          }),
      }
    );
    assert.ok(octetOk.imageUrl.startsWith('/media/ref-url-'));
    assert.equal(octetOk.width, 320);
    assert.equal(octetOk.height, 420);
    createdFiles.push(path.join(MEDIA_DIR, path.basename(octetOk.imageUrl)));

    // 2) application/octet-stream 伪装 HTML 内容 → 被 sharp 真实位图校验拦截
    await assert.rejects(
      () =>
        importReferenceImageFromUrl(
          { url: 'https://cdn.example.com/fake-html.bin' },
          {
            customStorePath: storePath,
            dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
            fetchFn: async () =>
              new Response('<html><body>403 Forbidden</body></html>', {
                status: 200,
                headers: { 'content-type': 'application/octet-stream' },
              }),
          }
        ),
      /不支持的响应类型/
    );

    // 3) primary 返回 403（带 Referer 失败，去 Referer 重试成功）
    const seenReferers: Array<string | null> = [];
    const retryOk = await importReferenceImageFromUrl(
      { url: 'https://anti-hotlink.example.com/photo.jpg' },
      {
        customStorePath: storePath,
        dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async (_url, init) => {
          const headers = new Headers(init?.headers);
          const ref = headers.get('referer');
          seenReferers.push(ref);
          if (ref) {
            return new Response('forbidden', { status: 403 });
          }
          return new Response(new Uint8Array(sampleJpg), {
            status: 200,
            headers: { 'content-type': 'image/jpeg' },
          });
        },
      }
    );
    assert.equal(seenReferers.length, 2, '应在首次带 Referer 403 后立即发起一次无 Referer 重试');
    assert.ok(seenReferers[0], '首次请求应带站点友好 Referer');
    assert.equal(seenReferers[1], null, '二次重试应移除 Referer');
    createdFiles.push(path.join(MEDIA_DIR, path.basename(retryOk.imageUrl)));

    // 4) primary 彻底 403 → 自动降级 fallbackUrls 成功，且保留原始 sourceUrl 并按 sourceUrl 去重收藏
    const originalUrl = 'https://strict-origin.example.com/original-hd.jpg';
    const fallbackCdnUrl = 'https://img1.baidu.com/it/u=fallback_mid&fm=253';
    const attemptedUrls: string[] = [];

    const firstSaved = await importReferenceImageFromUrl(
      {
        url: originalUrl,
        fallbackUrls: [fallbackCdnUrl],
        title: '午后咖啡原图',
        saveToCollection: true,
        sourceType: 'web',
      },
      {
        customStorePath: storePath,
        dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async (u) => {
          const s = String(u);
          attemptedUrls.push(s);
          if (s === originalUrl) {
            return new Response('denied', { status: 403 });
          }
          return new Response(new Uint8Array(sampleJpg), {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
          });
        },
      }
    );
    assert.ok(attemptedUrls.includes(originalUrl));
    assert.ok(attemptedUrls.includes(fallbackCdnUrl));
    assert.equal(firstSaved.sourceUrl, originalUrl, '降级后仍须保留原始请求 sourceUrl 以对齐前端收藏态');
    assert.equal(firstSaved.reference?.sourceUrl, originalUrl);
    createdFiles.push(path.join(MEDIA_DIR, path.basename(firstSaved.imageUrl)));

    // 再次导入同一 originalUrl（落盘为新文件名），savePhotoReference 必须按 sourceUrl 去重不产生重复条目
    const secondSaved = await savePhotoReference(
      {
        title: '午后咖啡更新标题',
        imageUrl: '/media/another-local-copy.jpg',
        sourceUrl: originalUrl,
        sourceType: 'web',
      },
      storePath
    );
    assert.equal(secondSaved.id, firstSaved.reference?.id, '相同 sourceUrl 再次收藏应去重更新同一条目');
    assert.equal(listPhotoReferences(storePath).length, 1);

    // 5) 站内 proxy URL 自动解包 + SSRF 防护（loadImageUrlAsBuffer 与 importReferenceImageFromUrl 双重拦截）
    await assert.rejects(
      () =>
        importReferenceImageFromUrl(
          { url: '/api/photo-feed/proxy-image?url=http%3A%2F%2F127.0.0.1%2Fsecret.jpg' },
          { customStorePath: storePath }
        ),
      /安全拦截/
    );
    assert.equal(
      await loadImageUrlAsBuffer('/api/photo-feed/proxy-image?url=http%3A%2F%2F169.254.169.254%2Flatest'),
      null
    );
    assert.equal(await loadImageUrlAsBuffer('http://127.0.0.1:8080/internal.png'), null);
  } finally {
    for (const fp of createdFiles) {
      if (fs.existsSync(fp)) fs.rmSync(fp, { force: true });
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('canUseParallelShotPipeline 与 previewPhotoIdeaShots：2 镜企划要求 4 张时不截断 + LLM 超时保护', async () => {
  const twoDrafts = [
    {
      id: 'd1',
      shotTitle: '镜头1',
      shotType: '近景',
      sceneDetail: '窗边咖啡',
      poseAndMood: '自然微笑',
    },
    {
      id: 'd2',
      shotTitle: '镜头2',
      shotType: '半身',
      sceneDetail: '街头漫步',
      poseAndMood: '松弛回眸',
    },
  ];
  assert.equal(
    canUseParallelShotPipeline({ plannedShots: twoDrafts, batchCount: 4 }, {}),
    false,
    '2 镜企划要求拍 4 张时不得走并行分镜直通截断为 2 张'
  );
  assert.equal(
    canUseParallelShotPipeline({ plannedShots: twoDrafts, batchCount: 2 }, {}),
    true,
    '分镜数 >= 请求张数时允许走并行极速管线'
  );

  const { dir, storePath } = makeTempStorePath('avator-preview-timeout-');
  try {
    const persona = seedPersonaInStore(storePath);
    await assert.rejects(
      () =>
        previewPhotoIdeaShots(
          {
            personaId: persona.id,
            ideaBrief: '傍晚天台看日落',
            shotCount: 4,
          },
          {
            customStorePath: storePath,
            settingsOverride: FAKE_SETTINGS,
            previewTimeoutMs: 500,
            planMultiShotFn: async ({ signal }) => {
              await new Promise<void>((_resolve, reject) => {
                signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
              });
              throw new Error('unreachable');
            },
          }
        ),
      (err: unknown) => err instanceof PhotoShootTimeoutError && /超时/.test(err.message)
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
