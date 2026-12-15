import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildIpAssetHub, formatPostPublishCopyText } from '../ip/assetHubService.js';
import { createPersonaEntity, mutateStore } from '../store.js';
import { buildZipArchive, computeCrc32 } from '../../src/utils/zipPackBuilder.js';

test('IP 素材库 1：跨工坊资产自动汇聚（定妆 + 场景写真 + 爆款图文 + 视频 + 主播成片）与多维筛选', () => {
  const tmpStore = path.join(os.tmpdir(), `avator-asset-hub-${Date.now()}.json`);
  try {
    const p1 = createPersonaEntity({
      name: '林知夏',
      initialImageUrl: '/media/lin-face.png',
    });
    const p2 = createPersonaEntity({
      name: '其他角色',
      initialImageUrl: '/media/other-face.png',
    });
    const now = new Date().toISOString();

    mutateStore((s) => {
      s.personas = [p1, p2];
      s.photoShoots = [
        {
          id: 'shoot-1',
          personaId: p1.id,
          personaName: p1.name,
          title: '咖啡馆办公 · 小红书',
          sceneId: 'cafe-work',
          sceneName: '咖啡馆办公',
          platformId: 'xiaohongshu',
          platformName: '小红书',
          aspectRatio: '3:4',
          directorPrompt: 'INTERNAL_PHOTO_PROMPT_SECRET',
          directorSummary: '窗边自然光抓拍',
          candidates: [
            {
              id: 'c1',
              imageUrl: '/media/cafe-1.png',
              prompt: 'INTERNAL_CAND_PROMPT',
              viewSpec: '3:4',
              aspectRatio: '3:4',
              skillIdUsed: 'photo-scene:cafe-work',
              skillHashSignature: 'sig123',
              modelLabel: 'secret-img',
              referenceUrls: [],
              createdAt: now,
            },
          ],
          selectedCandidateId: 'c1',
          starred: true,
          generationStatus: 'ready',
          createdAt: now,
          updatedAt: now,
        },
      ];
      s.ipPosts = [
        {
          id: 'post-1',
          personaId: p1.id,
          personaName: p1.name,
          platformId: 'wechat-official',
          platformName: '微信公众号',
          aspectRatio: '16:9',
          topic: '空间留白美学',
          title: '越住越舒服的家，都懂这 3 处留白',
          titleOptions: ['越住越舒服的家，都懂这 3 处留白'],
          body: '正文内容示例',
          hashtags: ['家居美学', '建筑师日常'],
          spokenScript: '今天聊聊家里最显高级的 3 处留白。',
          contentSignature: 'post-sig-secret',
          slides: [
            {
              id: 'sl-1',
              index: 0,
              role: 'cover',
              visualBrief: '客厅窗光封面',
              imagePrompt: 'INTERNAL_POST_SLIDE_SECRET',
              imageUrl: '/media/post-cover.png',
              generationStatus: 'ready',
              overlayTemplate: 'wechat-banner',
              overlayTheme: 'obsidian-gold',
              overlayPosition: 'left',
              overlayBadge: '空间美学',
              overlayHeadline: '3 处高级留白',
              overlaySubline: '建筑师亲测有效',
              overlayFontScale: 1,
            },
          ],
          starred: false,
          createdAt: now,
          updatedAt: now,
        },
      ];
      s.videoClips = [
        {
          id: 'vclip-1',
          title: '林知夏 · 午后书房 Vlog',
          synopsis: '翻书喝茶',
          primaryPersonaId: p1.id,
          referencedPersonaIds: [p1.id],
          aspectRatio: '9:16',
          durationSec: 5,
          resolution: '720p',
          referenceSlots: [],
          storyBeats: [],
          directorSummary: '自然光线慢推镜头',
          enginePrompt: 'INTERNAL_VIDEO_SECRET',
          committedVideoUrl: '/media/vlog-1.mp4',
          candidates: [
            {
              id: 'vc1',
              videoUrl: '/media/vlog-1.mp4',
              coverImageUrl: '/media/vlog-1.jpg',
              enginePrompt: 'INTERNAL_VIDEO_SECRET',
              storyBeats: [],
              durationSec: 5,
              aspectRatio: '9:16',
              resolution: '720p',
              providerUsed: 'volcengine-seedance',
              modelLabel: 'seedance-secret',
              skillIdUsed: 'custom_video',
              skillHashSignature: 'vsig',
              referenceUrls: [],
              createdAt: now,
            },
          ],
          generationStatus: 'ready',
          directorMessages: [],
          createdAt: now,
          updatedAt: now,
        },
      ];
      s.avatarStages = [
        {
          id: 'stage-1',
          name: '林知夏直播间',
          personaId: p1.id,
          personaName: p1.name,
          voiceDescriptor: '温润女声',
          aspectRatio: '9:16',
          resolution: '720p',
          defaultSceneId: 'sc-1',
          scenes: [],
          clips: [
            {
              id: 'sclip-1',
              kind: 'talking_script',
              title: '30秒知识干货',
              commandKey: 'talk_1',
              commandLabel: '知识口播',
              sceneId: 'sc-1',
              durationSec: 15,
              resolution: '720p',
              synopsis: '知识口播',
              speechScript: '今天分享 3 个空间留白技巧',
              strictFirstLastFrame: true,
              autoPolishEdges: true,
              storyBeats: [],
              directorSummary: '',
              enginePrompt: 'INTERNAL_STAGE_SECRET',
              videoUrl: '/media/stage-talk.mp4',
              generationStatus: 'ready',
              createdAt: now,
              updatedAt: now,
            },
          ],
          exports: [],
          createdAt: now,
          updatedAt: now,
        },
      ];
    }, tmpStore);

    const hub = buildIpAssetHub(p1.id, {}, tmpStore)!;
    assert.ok(hub);
    assert.equal(hub.counts.anchor, 1);
    assert.equal(hub.counts.photo, 1);
    assert.equal(hub.counts.post, 1);
    assert.equal(hub.counts.video, 2, '应同时汇聚视频工作台与数字主播台的成片');
    assert.equal(hub.counts.total, 5);

    // 严格脱敏防泄露检查
    const serialized = JSON.stringify(hub);
    for (const secret of [
      'INTERNAL_PHOTO_PROMPT_SECRET',
      'INTERNAL_CAND_PROMPT',
      'INTERNAL_POST_SLIDE_SECRET',
      'INTERNAL_VIDEO_SECRET',
      'INTERNAL_STAGE_SECRET',
      'post-sig-secret',
    ]) {
      assert.equal(serialized.includes(secret), false, `素材库响应绝不能泄露 ${secret}`);
    }

    // 多维筛选：按平台、按类型、按收藏、按关键词
    const xhsOnly = buildIpAssetHub(p1.id, { platformId: 'xiaohongshu' }, tmpStore)!;
    assert.equal(xhsOnly.items.length, 1);
    assert.equal(xhsOnly.items[0]?.kind, 'photo');

    const videosOnly = buildIpAssetHub(p1.id, { kind: 'video' }, tmpStore)!;
    assert.equal(videosOnly.items.length, 2);

    const starredOnly = buildIpAssetHub(p1.id, { starredOnly: true }, tmpStore)!;
    assert.ok(starredOnly.items.every((i) => i.starred));
    assert.ok(starredOnly.items.some((i) => i.sourceId === 'shoot-1'));

    const searchRes = buildIpAssetHub(p1.id, { query: '留白' }, tmpStore)!;
    assert.ok(searchRes.items.some((i) => i.sourceId === 'post-1'));

    // 发布包文案格式化检查
    const copyTxt = formatPostPublishCopyText(
      buildIpAssetHub(p1.id, {}, tmpStore) ? (JSON.parse(fs.readFileSync(tmpStore, 'utf8')).ipPosts[0]) : null
    );
    assert.ok(copyTxt.includes('越住越舒服的家'));
    assert.ok(copyTxt.includes('#家居美学'));
    assert.ok(copyTxt.includes('配套口播短视频脚本'));
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});

test('IP 素材库 2：零依赖 ZIP 打包器生成标准 UTF-8 中文归档并通过 Python zipfile 完整性校验', () => {
  const enc = new TextEncoder();
  const textPayload = enc.encode('【发布标题】秋冬通勤穿搭指南\n#职场穿搭 #个人IP\n');
  const fakePngPayload = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

  assert.equal(computeCrc32(enc.encode('123456789')), 0xcbf43926, 'CRC32 必须匹配 IEEE 标准校验值');

  const zipBytes = buildZipArchive([
    { name: '00_发布文案与标签.txt', data: textPayload },
    { name: '01_cover.png', data: fakePngPayload },
  ]);

  const tmpZip = path.join(os.tmpdir(), `avator-pack-${Date.now()}.zip`);
  try {
    fs.writeFileSync(tmpZip, zipBytes);
    const pyOut = execFileSync(
      'python3',
      [
        '-c',
        `import zipfile, sys
with zipfile.ZipFile(sys.argv[1], 'r') as zf:
    bad = zf.testzip()
    assert bad is None, f"CRC mismatch: {bad}"
    names = zf.namelist()
    txt = zf.read('00_发布文案与标签.txt').decode('utf-8')
    png = zf.read('01_cover.png')
    assert '秋冬通勤穿搭指南' in txt
    assert png[:4] == b'\\x89PNG'
    print('|'.join(names))`,
        tmpZip,
      ],
      { encoding: 'utf8' }
    ).trim();
    assert.equal(pyOut, '00_发布文案与标签.txt|01_cover.png');
  } finally {
    fs.rmSync(tmpZip, { force: true });
  }
});
