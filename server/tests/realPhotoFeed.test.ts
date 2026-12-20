import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { app } from '../index.js';
import { MEDIA_DIR } from '../paths.js';
import {
  getPhotoChannelsForClient,
  loadPhotoChannels,
  scanAllSkills,
} from '../skills/skillRegistry.js';
import {
  buildPersonaFeedProfile,
  clearDailyPhotoPicksCache,
  clearProxyImageCache,
  clearRealPhotoFeedCache,
  filterAndRankRealPhotoItems,
  findSimilarRealPhotosByImage,
  getDailyPhotoPicksForPersona,
  getPhotoFeedChannelsForPersona,
  isBlockedNonRealPhotoTitle,
  proxyFeedImage,
  ProxyFeedImageError,
  searchRealPhotoFeed,
} from '../ip/realPhotoFeedService.js';
import {
  assertSafeExternalUrl,
  buildFriendlyRefererForUrl,
  importReferenceImageFromUrl,
} from '../ip/photoReferenceService.js';
import { createPersonaEntity } from '../store.js';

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

test('1. photo-channels/*.md 零白名单动态加载、脱敏投影与热插拔验证', () => {
  const channels = loadPhotoChannels();
  assert.equal(channels.length, 6, '内置应扫描到 6 大流行场景频道 .md');

  const expectedIds = [
    'vibe-portrait',
    'city-lifestyle',
    'ootd-fashion',
    'sport-relax',
    'travel-escape',
    'work-product',
  ];
  assert.deepEqual(
    channels.map((c) => c.id),
    expectedIds,
    '应按 order 顺序加载 6 个流行场景频道'
  );

  for (const ch of channels) {
    assert.ok(ch.name, `${ch.id} 缺少 name`);
    assert.ok(ch.tagline, `${ch.id} 缺少 tagline`);
    assert.ok(ch.topics.length >= 5, `${ch.id} 至少包含 5 个拍摄主题`);
    for (const topic of ch.topics) {
      assert.ok(topic.id && topic.label && topic.query, `${ch.id}/${topic.id} 字段不完整`);
    }
  }

  // 不得被主 Skill 扫描器误识别为角色/视频 Skill
  assert.equal(
    scanAllSkills().some((s) => s.id === 'photo-channels'),
    false,
    'photo-channels 目录必须在 IGNORED_DROPIN_DIRS 中被忽略'
  );

  // 客户端脱敏目录严禁暴露 filePath 与 contentHash
  const publicChannels = getPhotoChannelsForClient();
  assert.equal(publicChannels.length, 6);
  const serialized = JSON.stringify(publicChannels);
  assert.equal(serialized.includes('filePath'), false, '客户端脱敏频道严禁包含 filePath');
  assert.equal(serialized.includes('contentHash'), false, '客户端脱敏频道严禁包含 contentHash');
  assert.equal(serialized.includes('.md'), false, '客户端脱敏频道严禁泄露磁盘文件名');

  // 零白名单热插拔验证（新增 + enabled: false 过滤）
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-photo-channels-hotplug-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'campus-youth.md'),
      [
        '---',
        'id: campus-youth',
        'name: 校园青春',
        'tagline: 操场夕阳与图书馆窗边的清透校园实拍',
        'order: 1',
        'enabled: true',
        '---',
        '',
        '## Topics',
        '',
        '```json',
        JSON.stringify([
          {
            id: 'playground-sunset',
            label: '操场日落',
            query: '操场 日落 校园 青春 人像 实拍',
            femaleQuery: '女生 操场 日落 校园 氛围感 实拍',
            maleQuery: '男生 操场 日落 校园 阳光 实拍',
          },
        ]),
        '```',
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'disabled-channel.md'),
      [
        '---',
        'id: disabled-channel',
        'name: 已关闭频道',
        'order: 2',
        'enabled: false',
        '---',
      ].join('\n'),
      'utf8'
    );

    const loaded = loadPhotoChannels(tmpDir);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0]?.id, 'campus-youth');
    assert.equal(loaded[0]?.topics[0]?.label, '操场日落');

    const clientHot = getPhotoChannelsForClient(tmpDir);
    assert.equal(clientHot.length, 1);
    assert.equal('filePath' in (clientHot[0] as unknown as Record<string, unknown>), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('2. buildPersonaFeedProfile：女性 IP vs 男性 IP 千人千面差异化主题与检索词', () => {
  const femalePersona = createPersonaEntity({
    name: '苏晚晴',
    tagline: '法式轻熟穿搭与咖啡生活博主',
    roleBadge: '时尚主理人',
    profile: {
      gender: 'female',
      ageAndIdentity: '28岁轻熟法式时尚设计师',
      archetype: '都市轻熟气质女主',
      temperamentAndAppeal: '优雅知性、法式松弛感',
      tags: ['法式穿搭', '咖啡探店', '氛围人像'],
      outfitSummary: ['羊绒针织开衫', '廓形长风衣'],
      ipStrategy: {
        identitySource: 'virtual_ip',
        bioOneLiner: '记录上海法式日常与轻奢衣橱',
        niche: '法式穿搭/都市生活方式',
        targetAudience: '25-35岁都市女性',
        voiceTone: '松弛优雅',
        catchphrases: [],
        contentPillars: ['秋冬风衣穿搭', '周末咖啡馆探店', '法式胶片人像'],
        primaryPlatforms: ['xiaohongshu'],
        forbiddenWords: [],
      },
    },
  });

  const malePersona = createPersonaEntity({
    name: '陆景深',
    tagline: '科技创业者与播客主理人',
    roleBadge: '科技博主',
    profile: {
      gender: 'male',
      ageAndIdentity: '31岁科技创业者',
      archetype: '理性商务科技极客男主',
      temperamentAndAppeal: '沉稳质感、理性克制',
      tags: ['科技数码', '播客对谈', '商务质感'],
      outfitSummary: ['深灰羊绒高领毛衣', '极简修身西装'],
      ipStrategy: {
        identitySource: 'virtual_ip',
        bioOneLiner: '聊 AI 产品、播客幕后与高效率办公美学',
        niche: '科技数码/商业播客',
        targetAudience: '科技从业者与职场男性',
        voiceTone: '克制干练',
        catchphrases: [],
        contentPillars: ['播客录播幕后', '高空极简办公', '数码好物开箱'],
        primaryPlatforms: ['xiaohongshu'],
        forbiddenWords: [],
      },
    },
  });

  const femaleFeed = buildPersonaFeedProfile(femalePersona);
  const maleFeed = buildPersonaFeedProfile(malePersona);

  assert.equal(femaleFeed.gender, 'female');
  assert.equal(maleFeed.gender, 'male');
  assert.ok(femaleFeed.subjectQualifier.includes('女生'), '女性人设限定词应包含女生');
  assert.ok(maleFeed.subjectQualifier.includes('男生'), '男性人设限定词应包含男生');
  assert.notEqual(femaleFeed.subjectQualifier, maleFeed.subjectQualifier);

  assert.equal(femaleFeed.personalizedChannel.id, 'for-you');
  assert.equal(femaleFeed.personalizedChannel.name, '✨ 为 苏晚晴 推荐');
  assert.equal(maleFeed.personalizedChannel.name, '✨ 为 陆景深 推荐');

  assert.ok(
    femaleFeed.personalizedChannel.topics.length >= 6 &&
      femaleFeed.personalizedChannel.topics.length <= 8,
    '女性专属推荐频道应包含 6~8 个主题'
  );
  assert.ok(
    maleFeed.personalizedChannel.topics.length >= 6 &&
      maleFeed.personalizedChannel.topics.length <= 8,
    '男性专属推荐频道应包含 6~8 个主题'
  );

  // 检验绝不千篇一律：两个不同性别/赛道 IP 的推荐主题词与检索词必须显著区分
  const femaleQueries = femaleFeed.personalizedChannel.topics.map((t) => t.query).join(' | ');
  const maleQueries = maleFeed.personalizedChannel.topics.map((t) => t.query).join(' | ');
  assert.notEqual(femaleQueries, maleQueries);
  assert.ok(femaleQueries.includes('女生'));
  assert.ok(maleQueries.includes('男生'));
  assert.ok(/法式|风衣|咖啡/.test(femaleQueries));
  assert.ok(/科技|播客|办公|数码/.test(maleQueries));

  // 完整频道响应首项必须是 for-you + 6 大频道 = 7
  const fullChannels = getPhotoFeedChannelsForPersona(malePersona);
  assert.equal(fullChannels.defaultChannelId, 'for-you');
  assert.equal(fullChannels.channels.length, 7);
  assert.equal(fullChannels.channels[0]?.id, 'for-you');
  assert.equal(fullChannels.personaSummary?.personaId, malePersona.id);
});

test('3. 真人实拍过滤与竖屏排序：剔除漫画/插画/壁纸/海报/低清小图，保留高清实拍', () => {
  const filtered = filterAndRankRealPhotoItems(
    [
      {
        title: '<em>港风</em> 复古胶片女生咖啡馆实拍 - 小红书',
        sourceUrl: 'https://img.example.com/real-portrait-1.jpg',
        previewTargetUrl: 'https://img.example.com/thumb-real-portrait-1.jpg',
        width: 900,
        height: 1200,
        sourceEngine: 'baidu',
      },
      {
        title: '二次元漫画女生咖啡馆插画壁纸',
        sourceUrl: 'https://img.example.com/anime-1.jpg',
        previewTargetUrl: 'https://img.example.com/anime-1.jpg',
        width: 1080,
        height: 1440,
        sourceEngine: 'baidu',
      },
      {
        title: '咖啡馆宣传海报PSD模板素材',
        sourceUrl: 'https://img.example.com/poster-1.jpg',
        previewTargetUrl: 'https://img.example.com/poster-1.jpg',
        width: 1000,
        height: 1500,
        sourceEngine: 'baidu',
      },
      {
        title: '女生海边日落抓拍人像实拍（低清缩略图）',
        sourceUrl: 'https://img.example.com/tiny-1.jpg',
        previewTargetUrl: 'https://img.example.com/tiny-1.jpg',
        width: 300,
        height: 360,
        sourceEngine: 'baidu',
      },
      {
        title: '海边日落风景街拍横屏实拍',
        sourceUrl: 'https://img.example.com/real-landscape-2.jpg',
        previewTargetUrl: 'https://img.example.com/thumb-real-landscape-2.jpg',
        width: 1400,
        height: 900,
        sourceEngine: 'baidu',
      },
      {
        // 与第一条重复的 URL 应被去重
        title: '港风复古重复图',
        sourceUrl: 'http://img.example.com/real-portrait-1.jpg',
        previewTargetUrl: 'http://img.example.com/thumb-real-portrait-1.jpg',
        width: 900,
        height: 1200,
        sourceEngine: 'baidu',
      },
      {
        title: '搞笑表情包截图二维码广告',
        sourceUrl: 'https://img.example.com/meme-1.jpg',
        previewTargetUrl: 'https://img.example.com/meme-1.jpg',
        width: 800,
        height: 800,
        sourceEngine: 'baidu',
      },
    ],
    { limit: 10, topicLabel: '港风复古' }
  );

  assert.equal(filtered.length, 2, '应只保留 2 张合法高清真人实拍图');
  // 竖图优先排在横图之前
  assert.equal(filtered[0]?.sourceUrl, 'https://img.example.com/real-portrait-1.jpg');
  assert.equal(filtered[0]?.title, '港风 复古胶片女生咖啡馆实拍');
  assert.ok(
    filtered[0]?.previewUrl.startsWith('/api/photo-feed/proxy-image?url='),
    '外部图预览 URL 必须走安全代理'
  );
  assert.equal(filtered[0]?.topicLabel, '港风复古');
  assert.equal(filtered[1]?.sourceUrl, 'https://img.example.com/real-landscape-2.jpg');

  // 扩展高审美过滤：拦截豆包/即梦/AI美女/穿搭教程/拼图/博彩/乱码，并按核心标题去重
  const strictFiltered = filterAndRankRealPhotoItems(
    [
      {
        title: '女生窗边咖啡胶片自然光实拍图1',
        sourceUrl: 'https://img.example.com/clean-1.jpg',
        previewTargetUrl: 'https://img.example.com/clean-1.jpg',
        width: 900,
        height: 1200,
        sourceEngine: 'baidu',
      },
      {
        // 同组重复标题（仅末尾编号不同）应被去重
        title: '女生窗边咖啡胶片自然光实拍图2',
        sourceUrl: 'https://img.example.com/clean-1-dup.jpg',
        previewTargetUrl: 'https://img.example.com/clean-1-dup.jpg',
        width: 900,
        height: 1200,
        sourceEngine: 'baidu',
      },
      {
        title: '豆包AI美女写真生成效果',
        sourceUrl: 'https://img.example.com/doubao-ai.jpg',
        previewTargetUrl: 'https://img.example.com/doubao-ai.jpg',
        width: 1024,
        height: 1536,
        sourceEngine: 'baidu',
      },
      {
        title: '微胖女生秋冬怎么穿显瘦穿搭教程四格拼图',
        sourceUrl: 'https://img.example.com/guide-grid.jpg',
        previewTargetUrl: 'https://img.example.com/guide-grid.jpg',
        width: 1080,
        height: 1440,
        sourceEngine: 'baidu',
      },
      {
        title: '即梦Midjourney 3D建模CG风格人像',
        sourceUrl: 'https://img.example.com/cg-3d.jpg',
        previewTargetUrl: 'https://img.example.com/cg-3d.jpg',
        width: 960,
        height: 1280,
        sourceEngine: 'baidu',
      },
      {
        title: '娱乐平台网页版app下载博彩彩票',
        sourceUrl: 'https://img.example.com/spam.jpg',
        previewTargetUrl: 'https://img.example.com/spam.jpg',
        width: 960,
        height: 1280,
        sourceEngine: 'baidu',
      },
      {
        title: '女生街拍实拍\uFFFD乱码标题',
        sourceUrl: 'https://img.example.com/garbled.jpg',
        previewTargetUrl: 'https://img.example.com/garbled.jpg',
        width: 960,
        height: 1280,
        sourceEngine: 'baidu',
      },
    ],
    { limit: 10, topicLabel: '窗边咖啡' }
  );
  assert.equal(strictFiltered.length, 1, '应过滤 AI/攻略/拼图/博彩/乱码并对同组近重复标题去重');
  assert.equal(strictFiltered[0]?.sourceUrl, 'https://img.example.com/clean-1.jpg');

  // 高审美词转换：含「性感」「舞蹈」「熟龄明艳」的人设不得把「性感」裸词拼进检索，且第 1 推荐主题为高成片率频道真拍
  const dancerPersona = createPersonaEntity({
    name: '盛晚晴',
    tagline: '熟龄明艳舞蹈博主',
    profile: {
      gender: 'female',
      tags: ['性感', '舞蹈', '明艳熟龄'],
      ipStrategy: {
        identitySource: 'virtual_ip',
        bioOneLiner: '舞蹈室与都市生活',
        niche: '性感舞蹈/熟龄明艳',
        targetAudience: '都市女性',
        voiceTone: '松弛自信',
        catchphrases: [],
        contentPillars: ['爵士舞蹈日常'],
        primaryPlatforms: ['xiaohongshu'],
        forbiddenWords: [],
      },
    },
  });
  const dancerFeed = buildPersonaFeedProfile(dancerPersona);
  const allDancerQueries = dancerFeed.personalizedChannel.topics.map((t) => t.query).join(' | ');
  assert.equal(allDancerQueries.includes('性感'), false, '禁止将「性感」泛词直接拼进搜图检索');
  assert.ok(
    dancerFeed.personalizedChannel.topics[0]?.id.startsWith('for-you-'),
    '默认第 1 位应为高成片率真实生活人像频道主题'
  );
  assert.ok(
    dancerFeed.personalizedChannel.topics
      .slice(1, 3)
      .some((t) => t.id.startsWith('persona-custom-') && /舞蹈室|轻熟气质/.test(t.query)),
    '赛道定制主题应经高审美改写并排在第 2~3 位'
  );
});

test('4. 多源实拍检索：Baidu 解析 → 失败自动切 Bing → 双失败优雅回退本地 Lookbook', async () => {
  clearRealPhotoFeedCache();

  // 场景 A：Baidu 正常返回高清实拍（含脏数据与分页验证）
  const requestedBaiduUrls: string[] = [];
  const baiduResult = await searchRealPhotoFeed(
    {
      channelId: 'vibe-portrait',
      topicId: 'hk-retro',
      page: 2,
      limit: 6,
    },
    {
      fetchFn: async (inputUrl) => {
        const urlStr = String(inputUrl);
        requestedBaiduUrls.push(urlStr);
        assert.ok(urlStr.includes('image.baidu.com/search/acjson'));
        assert.ok(urlStr.includes('pn='), '应传递分页偏移 pn');
        return new Response(
          JSON.stringify({
            data: [
              {
                thumbURL: 'https://img1.baidu.com/it/u=1001&fm=253',
                middleURL: 'https://img1.baidu.com/it/u=1001_mid&fm=253',
                replaceUrl: [{ ObjURL: 'https://cdn.example.com/hk-1.jpg' }],
                width: 960,
                height: 1280,
                fromPageTitleEnc: '<em>港风</em>复古街拍人像实拍',
              },
              {
                thumbURL: 'https://img1.baidu.com/it/u=1002&fm=253',
                middleURL: 'https://img1.baidu.com/it/u=1002_mid&fm=253',
                replaceUrl: [{ ObjURL: 'https://cdn.example.com/hk-2.jpg' }],
                width: 800,
                height: 1066,
                fromPageTitleEnc: '夜色霓虹港风胶片质感抓拍',
              },
              {
                thumbURL: 'https://img1.baidu.com/it/u=1003&fm=253',
                middleURL: 'https://img1.baidu.com/it/u=1003_mid&fm=253',
                replaceUrl: [{ ObjURL: 'https://cdn.example.com/hk-3.jpg' }],
                width: 900,
                height: 1200,
                fromPageTitleEnc: '复古茶餐厅氛围人像实拍',
              },
              {
                thumbURL: 'https://img1.baidu.com/it/u=1004&fm=253',
                middleURL: 'https://img1.baidu.com/it/u=1004_mid&fm=253',
                replaceUrl: [{ ObjURL: 'https://cdn.example.com/hk-4.jpg' }],
                width: 1080,
                height: 1440,
                fromPageTitleEnc: '香港街头复古胶片人像',
              },
              {
                // 漫画低质条目应被过滤
                thumbURL: 'https://img1.baidu.com/it/u=bad&fm=253',
                width: 1000,
                height: 1000,
                fromPageTitleEnc: '港风二次元动漫插画头像',
              },
              {},
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      },
    }
  );

  assert.equal(baiduResult.source, 'baidu');
  assert.equal(baiduResult.page, 2);
  assert.equal(baiduResult.items.length, 4);
  assert.equal(baiduResult.activeLabel, '港风复古');
  assert.equal(baiduResult.items[0]?.sourceEngine, 'baidu');
  assert.ok(requestedBaiduUrls[0]?.includes('pn=36'), '第 2 页 pn 偏移应正确递增');

  // 场景 B：Baidu 失败自动无缝切换至 Bing 实拍图库
  const bingHtml = [
    `<a class="iusc" m="{&quot;murl&quot;:&quot;https://photos.example.com/bing-cafe-1.jpg&quot;,&quot;turl&quot;:&quot;https://tse1.mm.bing.net/th?id=1&quot;,&quot;t&quot;:&quot;咖啡馆窗边自然光实拍人像&quot;,&quot;mw&quot;:900,&quot;mh&quot;:1200}"></a>`,
    `<a class="iusc" m="{&quot;murl&quot;:&quot;https://photos.example.com/bing-cafe-2.jpg&quot;,&quot;turl&quot;:&quot;https://tse1.mm.bing.net/th?id=2&quot;,&quot;t&quot;:&quot;都市女生手冲咖啡氛围抓拍&quot;,&quot;mw&quot;:1080,&quot;mh&quot;:1350}"></a>`,
    `<a class="iusc" m="{&quot;murl&quot;:&quot;https://photos.example.com/bing-anime.jpg&quot;,&quot;turl&quot;:&quot;https://tse1.mm.bing.net/th?id=3&quot;,&quot;t&quot;:&quot;咖啡馆手绘漫画壁纸&quot;,&quot;mw&quot;:1080,&quot;mh&quot;:1440}"></a>`,
  ].join('\n');

  const bingFallbackRes = await searchRealPhotoFeed(
    { query: '精品咖啡馆 窗边', limit: 6 },
    {
      fetchFn: async (inputUrl) => {
        const urlStr = String(inputUrl);
        if (urlStr.includes('image.baidu.com')) {
          throw new Error('baidu timeout');
        }
        assert.ok(urlStr.includes('www.bing.com/images/async'));
        return new Response(bingHtml, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      },
    }
  );

  assert.equal(bingFallbackRes.source, 'bing');
  assert.equal(bingFallbackRes.items.length, 2, 'Bing 解析应剔除漫画壁纸，保留 2 张实拍');
  assert.equal(bingFallbackRes.items[0]?.sourceEngine, 'bing');
  assert.ok(bingFallbackRes.items[0]?.previewUrl.startsWith('/api/photo-feed/proxy-image?url='));

  // 场景 C：Baidu + Bing 全部异常时优雅回退至本地 Lookbook（不抛错、不白屏）
  const localFallbackRes = await searchRealPhotoFeed(
    { query: '东京 街头 胶片', limit: 4 },
    {
      fetchFn: async () => {
        throw new Error('offline');
      },
    }
  );

  assert.equal(localFallbackRes.source, 'local_fallback');
  assert.equal(localFallbackRes.hasMore, false);
  assert.ok(localFallbackRes.items.length >= 1);
  assert.equal(localFallbackRes.items[0]?.sourceEngine, 'local');
  assert.ok(localFallbackRes.items[0]?.previewUrl.startsWith('/lookbook/'));
});

test('5. proxyFeedImage & importReferenceImageFromUrl：SSRF 防护、智能 Referer 与 WebP 压缩代理', async () => {
  clearProxyImageCache();

  // 确认共享 SSRF 校验导出且有效
  assert.equal(typeof assertSafeExternalUrl, 'function');
  assert.equal(
    buildFriendlyRefererForUrl(new URL('https://img1.baidu.com/it/u=1.jpg')),
    'https://image.baidu.com/'
  );
  assert.equal(
    buildFriendlyRefererForUrl(new URL('https://tse1.mm.bing.net/th?id=abc')),
    'https://www.bing.com/'
  );

  // 拦截回环、云元数据、私网与非 http(s) 协议（statusCode === 400）
  const blockedUrls = [
    'http://127.0.0.1/secret.jpg',
    'http://169.254.169.254/latest/meta-data/',
    'file:///etc/passwd',
    'http://localhost:3456/media/a.jpg',
    'http://10.0.0.2/internal.png',
    'http://192.168.1.10/lan.jpg',
  ];
  for (const badUrl of blockedUrls) {
    await assert.rejects(
      () => proxyFeedImage(badUrl),
      (err: unknown) => err instanceof ProxyFeedImageError && err.statusCode === 400,
      `proxyFeedImage 应以 400 拦截危险地址: ${badUrl}`
    );
  }

  // 重定向至云元数据地址必须逐跳 SSRF 拦截
  await assert.rejects(
    () =>
      proxyFeedImage('https://img1.baidu.com/redirect.jpg', {
        dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async () =>
          new Response(null, {
            status: 302,
            headers: { location: 'http://169.254.169.254/latest' },
          }),
      }),
    (err: unknown) => err instanceof ProxyFeedImageError && err.statusCode === 400
  );

  // 正常公网大图经代理压缩至 <= 560px WebP，且自动携带百度 Referer
  const sampleJpg = await sharp({
    create: { width: 1000, height: 1400, channels: 3, background: { r: 205, g: 175, b: 150 } },
  })
    .jpeg({ quality: 90 })
    .toBuffer();

  let capturedReferer = '';
  let capturedUa = '';
  const proxied = await proxyFeedImage('https://img2.baidu.com/it/u=9999&fm=253', {
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: async (_url, init) => {
      const headers = new Headers(init?.headers);
      capturedReferer = headers.get('referer') || '';
      capturedUa = headers.get('user-agent') || '';
      return new Response(new Uint8Array(sampleJpg), {
        status: 200,
        headers: { 'content-type': 'image/jpeg' },
      });
    },
  });

  assert.equal(capturedReferer, 'https://image.baidu.com/');
  assert.ok(capturedUa.includes('Mozilla/5.0'));
  assert.equal(proxied.contentType, 'image/webp');
  assert.equal(proxied.width, 560);
  assert.ok(proxied.buffer.byteLength > 0);

  // 验证 importReferenceImageFromUrl 采入百度原图时同样携带智能 Referer
  let importReferer = '';
  let createdFilePath: string | null = null;
  try {
    const imported = await importReferenceImageFromUrl(
      { url: 'https://img0.baidu.com/it/u=12345&fm=253', saveToCollection: false },
      {
        dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async (_url, init) => {
          const headers = new Headers(init?.headers);
          importReferer = headers.get('referer') || '';
          return new Response(new Uint8Array(sampleJpg), {
            status: 200,
            headers: { 'content-type': 'image/jpeg' },
          });
        },
      }
    );
    assert.equal(importReferer, 'https://image.baidu.com/');
    assert.ok(imported.imageUrl.startsWith('/media/ref-url-'));
    createdFilePath = path.join(MEDIA_DIR, path.basename(imported.imageUrl));
  } finally {
    if (createdFilePath && fs.existsSync(createdFilePath)) {
      fs.rmSync(createdFilePath, { force: true });
    }
  }
});

test('6. HTTP 路由验证：/api/photo-feed/channels、/api/photo-feed/search 与 /api/photo-feed/proxy-image', async () => {
  clearRealPhotoFeedCache();
  clearProxyImageCache();
  const { baseUrl, close } = await startTestHttpServer();
  const origFetch = globalThis.fetch;

  try {
    // (a) GET /api/photo-feed/channels
    const chResp = await origFetch(`${baseUrl}/api/photo-feed/channels`);
    assert.equal(chResp.status, 200);
    const chJson = (await chResp.json()) as {
      channels: Array<{ id: string; name: string; topics: unknown[] }>;
      defaultChannelId: string;
    };
    assert.equal(chJson.defaultChannelId, 'for-you');
    assert.equal(chJson.channels.length, 7);
    assert.equal(chJson.channels[0]?.id, 'for-you');
    assert.ok(chJson.channels[0]!.topics.length >= 6);

    // (b) GET /api/photo-feed/proxy-image SSRF 拦截返回 400
    for (const bad of [
      'http://127.0.0.1/a.jpg',
      'http://169.254.169.254/latest/meta-data/',
      'file:///etc/passwd',
    ]) {
      const pResp = await origFetch(
        `${baseUrl}/api/photo-feed/proxy-image?url=${encodeURIComponent(bad)}`
      );
      assert.equal(pResp.status, 400, `路由应以 400 拦截: ${bad}`);
    }

    // 缺少 url 参数返回 400
    const missingUrlResp = await origFetch(`${baseUrl}/api/photo-feed/proxy-image`);
    assert.equal(missingUrlResp.status, 400);

    // (c) GET /api/photo-feed/search（拦截外部百度请求为 mock，本地环回走真实路由）
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.startsWith(baseUrl)) {
        return origFetch(input, init);
      }
      if (u.includes('image.baidu.com/search/acjson')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                middleURL: 'https://img1.baidu.com/it/u=route1&fm=253',
                replaceUrl: [{ ObjURL: 'https://cdn.example.com/route-1.jpg' }],
                width: 900,
                height: 1200,
                fromPageTitleEnc: '精品咖啡窗边人像实拍',
              },
              {
                middleURL: 'https://img1.baidu.com/it/u=route2&fm=253',
                replaceUrl: [{ ObjURL: 'https://cdn.example.com/route-2.jpg' }],
                width: 960,
                height: 1280,
                fromPageTitleEnc: '午后拿铁自然光人像抓拍',
              },
              {
                middleURL: 'https://img1.baidu.com/it/u=route3&fm=253',
                replaceUrl: [{ ObjURL: 'https://cdn.example.com/route-3.jpg' }],
                width: 850,
                height: 1130,
                fromPageTitleEnc: '窗边逆光胶片咖啡抓拍',
              },
              {
                middleURL: 'https://img1.baidu.com/it/u=route4&fm=253',
                replaceUrl: [{ ObjURL: 'https://cdn.example.com/route-4.jpg' }],
                width: 1000,
                height: 1333,
                fromPageTitleEnc: '都市生活日常咖啡探店实拍',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      throw new Error(`unexpected external url in test: ${u}`);
    }) as typeof fetch;

    const searchResp = await origFetch(
      `${baseUrl}/api/photo-feed/search?channelId=city-lifestyle&topicId=specialty-cafe-window&page=1&limit=12`
    );
    assert.equal(searchResp.status, 200);
    const searchJson = (await searchResp.json()) as {
      items: Array<{ id: string; previewUrl: string; sourceUrl: string; sourceEngine: string }>;
      page: number;
      hasMore: boolean;
      source: string;
      activeQuery: string;
      activeLabel: string;
    };
    assert.equal(searchJson.source, 'baidu');
    assert.equal(searchJson.page, 1);
    assert.equal(searchJson.activeLabel, '精品咖啡窗边');
    assert.equal(searchJson.items.length, 4);
    assert.ok(searchJson.items[0]?.previewUrl.startsWith('/api/photo-feed/proxy-image?url='));
  } finally {
    globalThis.fetch = origFetch;
    await close();
  }
});

test('7. 回归：娱乐八卦杂图过滤 + Baidu/DailyPicks fallbackUrl + proxyFeedImage 兼容 octet-stream/403重试 + similar-by-image 透传 fallbackUrl', async () => {
  clearRealPhotoFeedCache();
  clearProxyImageCache();
  clearDailyPhotoPicksCache();

  // (a) 娱乐八卦 / 资讯杂图标题过滤
  const gossipTitles = [
    '刘亦菲咖啡馆路透最新剧照',
    '某明星离异内娱热搜八卦曝光',
    '农村相亲新闻素颜哭现场实拍',
    '热门综艺幕后剧照',
  ];
  for (const t of gossipTitles) {
    assert.equal(isBlockedNonRealPhotoTitle(t), true, `应过滤杂图标题: ${t}`);
  }
  assert.equal(isBlockedNonRealPhotoTitle('午后精品咖啡馆窗边自然光抓拍人像'), false);

  // (b) 百度搜图将稳定 middleURL 写入 fallbackUrl，并透传到 DailyPhotoPickCard
  const feedRes = await searchRealPhotoFeed(
    { query: '咖啡馆', limit: 4 },
    {
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                middleURL: 'https://img1.baidu.com/it/u=cafe1_mid&fm=253',
                thumbURL: 'https://img1.baidu.com/it/u=cafe1_thumb&fm=253',
                replaceUrl: [{ ObjURL: 'https://external-blog.example.com/cafe1-hd.jpg' }],
                width: 900,
                height: 1200,
                fromPageTitleEnc: '午后咖啡馆窗边自然光女生实拍',
              },
              {
                middleURL: 'https://img1.baidu.com/it/u=gossip&fm=253',
                replaceUrl: [{ ObjURL: 'https://external-blog.example.com/gossip.jpg' }],
                width: 900,
                height: 1200,
                fromPageTitleEnc: '刘亦菲咖啡馆偶遇明星热搜曝光',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        ),
    }
  );
  assert.equal(feedRes.items.length, 1, '应剔除娱乐八卦杂图');
  assert.equal(feedRes.items[0]?.sourceUrl, 'https://external-blog.example.com/cafe1-hd.jpg');
  assert.equal(feedRes.items[0]?.fallbackUrl, 'https://img1.baidu.com/it/u=cafe1_mid&fm=253');

  const daily = await getDailyPhotoPicksForPersona(null, {
    bypassCache: true,
    nowDate: '2026-12-20',
    searchFeedFn: async () => ({
      items: feedRes.items,
      page: 1,
      hasMore: false,
      source: 'baidu',
      activeQuery: '咖啡馆',
      activeLabel: '咖啡馆',
    }),
  });
  assert.equal(daily.picks.length, 3);
  assert.equal(daily.picks[0]?.fallbackUrl, 'https://img1.baidu.com/it/u=cafe1_mid&fm=253');

  // (c) proxyFeedImage 兼容 application/octet-stream 真实 JPEG + 403 无 Referer 重试 + 拒绝伪装 HTML
  const sampleJpg = await sharp({
    create: { width: 800, height: 1000, channels: 3, background: { r: 190, g: 165, b: 145 } },
  })
    .jpeg({ quality: 85 })
    .toBuffer();

  let proxyAttempts = 0;
  const proxied = await proxyFeedImage('https://strict-cdn.example.com/pic.bin', {
    dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchFn: async (_u, init) => {
      proxyAttempts += 1;
      const ref = new Headers(init?.headers).get('referer');
      if (ref) return new Response('forbidden', { status: 403 });
      return new Response(new Uint8Array(sampleJpg), {
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      });
    },
  });
  assert.equal(proxyAttempts, 2);
  assert.equal(proxied.contentType, 'image/webp');
  assert.equal(proxied.width, 560);

  await assert.rejects(
    () =>
      proxyFeedImage('https://strict-cdn.example.com/not-image.bin', {
        dnsLookupFn: async () => [{ address: '93.184.216.34', family: 4 }],
        fetchFn: async () =>
          new Response('<html><body>blocked</body></html>', {
            status: 200,
            headers: { 'content-type': 'application/octet-stream' },
          }),
      }),
    (err: unknown) => err instanceof ProxyFeedImageError && err.statusCode === 502
  );

  // (d) findSimilarRealPhotosByImage 透传 fallbackUrl 给 importFromUrlFn
  const capturedImportInputs: Array<{ url?: string; fallbackUrl?: string; fallbackUrls?: string[] }> = [];
  await findSimilarRealPhotosByImage(
    {
      imageUrl: 'https://external-blog.example.com/cafe1-hd.jpg',
      fallbackUrl: 'https://img1.baidu.com/it/u=cafe1_mid&fm=253',
      limit: 4,
    },
    {
      importFromUrlFn: async (inp) => {
        capturedImportInputs.push({
          url: inp.url,
          fallbackUrl: inp.fallbackUrl,
          fallbackUrls: inp.fallbackUrls,
        });
        return {
          imageUrl: '/media/mock-imported.jpg',
          sourceUrl: inp.url,
          width: 800,
          height: 1000,
        };
      },
      extractReferenceDnaFn: async () => ({
        lightingAndColor: '午后自然光暖调',
        cameraAndLens: '35mm 胶片',
        environmentTexture: '咖啡馆窗边木桌',
        poseAndMood: '松弛抓拍',
        sourceRealismRisk: 'real_candid',
      }),
      searchFeedFn: async () => ({
        items: feedRes.items,
        page: 1,
        hasMore: false,
        source: 'baidu',
        activeQuery: '咖啡馆',
        activeLabel: '咖啡馆',
      }),
    }
  );
  assert.equal(capturedImportInputs[0]?.fallbackUrl, 'https://img1.baidu.com/it/u=cafe1_mid&fm=253');
  assert.deepEqual(capturedImportInputs[0]?.fallbackUrls, [
    'https://img1.baidu.com/it/u=cafe1_mid&fm=253',
  ]);
});
