import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { app } from '../index.js';
import { MEDIA_DIR } from '../paths.js';
import { createPersonaEntity, loadStore, mutateStore } from '../store.js';
import {
  applyPhotoShootQaFix,
  fixPhotoShootCandidateWithQa,
  getPhotoShootById,
  refinePhotoShootCandidateRealism,
} from '../ip/photoShootService.js';
import { createIpPostFromPhotoShoot } from '../ip/ipPostService.js';
import { scanDiskOverlays } from '../skills/skillRegistry.js';
import type { IpPhotoShootEntity, ProviderSettings } from '../types.js';
import {
  buildCrossShootZipArchive,
  buildPhotoShootZipArchive,
  buildZipArchive,
  detectImageExtension,
  sanitizeZipEntrySegment,
} from '../../src/utils/zipPackBuilder.js';

async function makeValidTestPngBuffer(): Promise<Buffer> {
  return sharp({
    create: {
      width: 64,
      height: 64,
      channels: 3,
      background: { r: 226, g: 212, b: 196 },
    },
  })
    .png()
    .toBuffer();
}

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

function parseZipEntryNamesAndBodies(zipBytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  const map = new Map<string, Uint8Array>();
  let offset = 0;

  while (offset + 4 <= zipBytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;
    const flags = view.getUint16(offset + 6, true);
    assert.equal((flags & 0x0800) !== 0, true, 'ZIP 条目必须设置 UTF-8 文件名标志 0x0800');
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const name = decoder.decode(zipBytes.subarray(nameStart, nameStart + nameLen));
    const dataStart = nameStart + nameLen + extraLen;
    const data = zipBytes.subarray(dataStart, dataStart + compSize);
    map.set(name, data);
    offset = dataStart + compSize;
  }

  // 校验末尾 EOCD 签名
  const eocdSig = view.getUint32(zipBytes.length - 22, true);
  assert.equal(eocdSig, 0x06054b50, 'ZIP 尾部必须包含合法 EOCD 签名');
  return map;
}

test('暗房交付 1：无 QA 警告（undefined / pending / pass）的正常成片均可凭一句话 extraInstruction 定向微调并保留原图', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-darkroom-touchup-${Date.now()}.json`);
  try {
    // 验证磁盘外带 Overlay ip-photo-touchup.md 自动被扫描
    const touchUpOverlays = scanDiskOverlays({ stage: 'photo-shoot', scopes: ['touchup'] });
    assert.ok(
      touchUpOverlays.some((o) => o.id === 'ip-photo-touchup'),
      '应从 server/skills/overlays/ 动态扫描到 ip-photo-touchup.md'
    );

    const persona = createPersonaEntity({
      name: '苏晚晴',
      initialImageUrl: '/media/su-face-lock.png',
    });

    const shootId = 'shoot-darkroom-normal-1';
    const now = new Date().toISOString();
    const seedShoot: IpPhotoShootEntity = {
      id: shootId,
      personaId: persona.id,
      personaName: persona.name,
      title: '清晨窗边拿铁日常',
      sceneId: 'cafe-work',
      sceneName: '咖啡馆办公',
      platformId: 'xiaohongshu',
      platformName: '小红书',
      aspectRatio: '3:4',
      generationStatus: 'ready',
      selectedCandidateId: 'cand-undef',
      candidates: [
        {
          id: 'cand-undef',
          imageUrl: '/media/orig-undef.png',
          prompt: 'orig prompt 1',
          viewSpec: '咖啡馆办公 (3:4)',
          aspectRatio: '3:4',
          skillIdUsed: 'photo-shoot-director',
          skillHashSignature: 'test-sig',
          modelLabel: 'test-model',
          referenceUrls: ['/media/su-face-lock.png'],
          shotTitle: '清晨窗边拿铁',
          shotType: '近景抓拍',
          sceneDetail: '晨光斜射木桌',
          qaReview: undefined,
          createdAt: now,
        },
        {
          id: 'cand-pass',
          imageUrl: '/media/orig-pass.png',
          prompt: 'orig prompt 2',
          viewSpec: '咖啡馆办公 (3:4)',
          aspectRatio: '3:4',
          skillIdUsed: 'photo-shoot-director',
          skillHashSignature: 'test-sig',
          modelLabel: 'test-model',
          referenceUrls: ['/media/su-face-lock.png'],
          shotTitle: '书架旁回眸',
          shotType: '中景',
          sceneDetail: '独立书店光影',
          qaReview: {
            status: 'pass',
            summary: '画面自然无缺陷',
            issues: [],
            checkedAt: now,
            rubricSource: 'ip-photo-qa',
          },
          createdAt: now,
        },
        {
          id: 'cand-pending',
          imageUrl: '/media/orig-pending.png',
          prompt: 'orig prompt 3',
          viewSpec: '咖啡馆办公 (3:4)',
          aspectRatio: '3:4',
          skillIdUsed: 'photo-shoot-director',
          skillHashSignature: 'test-sig',
          modelLabel: 'test-model',
          referenceUrls: ['/media/su-face-lock.png'],
          shotTitle: '窗台侧影',
          shotType: '半身',
          sceneDetail: '逆光暖调',
          qaReview: {
            status: 'pending',
            summary: '质检中',
            issues: [],
            checkedAt: now,
            rubricSource: 'ip-photo-qa',
          },
          createdAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    mutateStore((s) => {
      s.personas.push(persona);
      s.photoShoots = [seedShoot];
    }, tmpStore);

    // 1) qa === undefined 传入 extraInstruction 成功微调
    const capturedPrompts: string[] = [];
    const qaCalledFor: string[] = [];
    const res1 = await fixPhotoShootCandidateWithQa(
      {
        shootId,
        candidateId: 'cand-undef',
        extraInstruction: '把桌上的纸巾去掉，光线更暖更有氛围',
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        generateImageFn: async (args) => {
          capturedPrompts.push(args.prompt);
          assert.equal(args.referenceUrls?.[0], '/media/orig-undef.png');
          assert.equal(args.requireAllReferences, true);
          return {
            imageUrl: '/media/touchup-1.png',
            modelLabel: 'test-model',
            aspectRatio: '3:4',
          };
        },
        runQaFn: async (args) => {
          qaCalledFor.push(args.candidateImageUrl);
          return {
            status: 'pass',
            summary: '微调后背景干净且光线自然',
            issues: [],
            checkedAt: new Date().toISOString(),
            rubricSource: 'ip-photo-qa',
          };
        },
      }
    );
    await res1.qaPromise;

    assert.equal(res1.fixedCandidate.editScope, 'whole_image_constrained');
    assert.equal(res1.fixedCandidate.parentCandidateId, 'cand-undef');
    assert.equal(res1.fixedCandidate.imageUrl, '/media/touchup-1.png');
    assert.ok(capturedPrompts[0]?.includes('把桌上的纸巾去掉'));
    assert.ok(
      capturedPrompts[0]?.includes('<Picture 1>'),
      '应自动附加来自 ip-photo-touchup.md 的约束指引'
    );
    assert.deepEqual(qaCalledFor, ['/media/touchup-1.png']);

    const after1 = getPhotoShootById(shootId, tmpStore)!;
    assert.equal(after1.candidates.length, 4, '应保留全部原图并将微调版前置');
    assert.equal(after1.candidates[0]?.id, res1.fixedCandidate.id);
    assert.equal(after1.selectedCandidateId, res1.fixedCandidate.id);
    assert.ok(after1.candidates.some((c) => c.id === 'cand-undef'));
    assert.equal(after1.candidates[0]?.qaReview?.status, 'pass');

    // 2) qa.status === 'pass' 且无 suggestedFixPrompt 时传入 extraInstruction 正常微调
    const res2 = await applyPhotoShootQaFix(
      {
        shootId,
        candidateId: 'cand-pass',
        extraInstruction: '神态更松弛自然',
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        generateImageFn: async () => ({
          imageUrl: '/media/touchup-2.png',
          modelLabel: 'test-model',
          aspectRatio: '3:4',
        }),
        runQaFn: async () => ({
          status: 'pass',
          summary: '神态更自然',
          issues: [],
          checkedAt: new Date().toISOString(),
          rubricSource: 'ip-photo-qa',
        }),
      }
    );
    await res2.qaPromise;
    assert.equal(res2.fixedCandidate.parentCandidateId, 'cand-pass');
    assert.equal(res2.fixedCandidate.editScope, 'whole_image_constrained');

    // 3) qa.status === 'pending' 传入 extraInstruction 正常微调
    const res3 = await applyPhotoShootQaFix(
      {
        shootId,
        candidateId: 'cand-pending',
        extraInstruction: '镜头略拉远留白',
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        generateImageFn: async () => ({
          imageUrl: '/media/touchup-3.png',
          modelLabel: 'test-model',
          aspectRatio: '3:4',
        }),
        runQaFn: async () => ({
          status: 'pass',
          summary: '构图留白更舒适',
          issues: [],
          checkedAt: new Date().toISOString(),
          rubricSource: 'ip-photo-qa',
        }),
      }
    );
    await res3.qaPromise;
    assert.equal(res3.fixedCandidate.parentCandidateId, 'cand-pending');

    // 4) FLUX 精修亦写入 parentCandidateId 以支持对比滑杆
    const resFlux = await refinePhotoShootCandidateRealism(
      {
        shootId,
        candidateId: 'cand-pass',
        strength: 'standard',
      },
      {
        customStorePath: tmpStore,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: false },
        refineRealismFn: async () => ({
          imageUrl: '/media/flux-refined.png',
          modelLabel: 'flux1-dev',
          meta: {
            provider: 'colab-comfyui',
            strength: 'standard',
            denoise: 0.36,
            guidance: 2.2,
            steps: 20,
            checkpointName: 'flux1-dev-fp8.safetensors',
            loraNames: ['amateur.safetensors'],
            sourceCandidateId: 'cand-pass',
            elapsedMs: 1200,
            refinedAt: now,
          },
        }),
      }
    );
    await resFlux.qaPromise;
    assert.equal(resFlux.refinedCandidate.parentCandidateId, 'cand-pass');
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});

test('暗房交付 2：HTTP POST /api/photo-shoots/:id/candidates/:candId/qa-fix 无 QA 警告时仅传 extraInstruction 返回 200', async () => {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  const testPngBuf = await makeValidTestPngBuffer();
  const testPngBase64 = testPngBuf.toString('base64');
  const tempMediaFilename = `test-darkroom-orig-${Date.now()}.png`;
  const tempMediaPath = path.join(MEDIA_DIR, tempMediaFilename);
  fs.writeFileSync(tempMediaPath, testPngBuf);

  // 启动本地 Mock 生图服务，拦截 /images/edits 与 /images/generations
  const mockImgServer = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: testPngBase64 }] }));
    });
  });
  await new Promise<void>((resolve) => mockImgServer.listen(0, '127.0.0.1', () => resolve()));
  const imgAddr = mockImgServer.address();
  const imgPort = typeof imgAddr === 'object' && imgAddr ? imgAddr.port : 0;

  const appServer = app.listen(0);
  const appAddr = appServer.address();
  const appPort = typeof appAddr === 'object' && appAddr ? appAddr.port : 0;
  const base = `http://127.0.0.1:${appPort}`;

  const prevSettings = structuredClone(loadStore().settings);
  const testPersona = createPersonaEntity({
    name: 'HTTP暗房微调测试IP',
    initialImageUrl: `/media/${tempMediaFilename}`,
  });
  const testShootId = `shoot-http-touchup-${Date.now()}`;
  const testCandId = `cand-http-pass-${Date.now()}`;
  const createdMediaUrls: string[] = [];

  try {
    const now = new Date().toISOString();
    mutateStore((s) => {
      s.settings = {
        ...s.settings,
        imageBaseUrl: `http://127.0.0.1:${imgPort}`,
        imageApiKey: 'mock-local-key',
        imageModel: 'gpt-image-2.6',
        imageChannels: [
          {
            id: 'mock-local-channel',
            baseUrl: `http://127.0.0.1:${imgPort}`,
            apiKey: 'mock-local-key',
            model: 'gpt-image-2.6',
          },
        ],
        enableVisionQa: false,
      };
      s.personas.push(testPersona);
      if (!Array.isArray(s.photoShoots)) s.photoShoots = [];
      s.photoShoots.unshift({
        id: testShootId,
        personaId: testPersona.id,
        personaName: testPersona.name,
        title: 'HTTP 微调冒烟组',
        sceneId: 'cafe-work',
        sceneName: '咖啡馆办公',
        aspectRatio: '3:4',
        generationStatus: 'ready',
        selectedCandidateId: testCandId,
        candidates: [
          {
            id: testCandId,
            imageUrl: `/media/${tempMediaFilename}`,
            prompt: 'seed',
            viewSpec: '咖啡馆办公 (3:4)',
            aspectRatio: '3:4',
            skillIdUsed: 'photo-shoot-director',
            skillHashSignature: 'test-sig',
            modelLabel: 'mock',
            referenceUrls: [],
            shotTitle: '窗边拿铁',
            qaReview: {
              status: 'pass',
              summary: '正常成片无告警',
              issues: [],
              checkedAt: now,
              rubricSource: 'ip-photo-qa',
            },
            createdAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      });
    });

    const resp = await fetch(
      `${base}/api/photo-shoots/${encodeURIComponent(testShootId)}/candidates/${encodeURIComponent(testCandId)}/qa-fix`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ extraInstruction: '把背景路人清理干净，光线偏暖' }),
      }
    );

    const rawBody = await resp.text();
    assert.equal(resp.status, 200, `无 QA 警告时仅传 extraInstruction 必须返回 200，实际返回: ${rawBody}`);
    const data = JSON.parse(rawBody) as {
      shoot: IpPhotoShootEntity;
      fixedCandidate: {
        id: string;
        imageUrl: string;
        editScope?: string;
        parentCandidateId?: string;
      };
    };
    assert.equal(data.fixedCandidate.editScope, 'whole_image_constrained');
    assert.equal(data.fixedCandidate.parentCandidateId, testCandId);
    assert.equal(data.shoot.candidates.length, 2, '原图应保留且微调图已加入');
    assert.equal(data.shoot.candidates[0]?.id, data.fixedCandidate.id);
    if (data.fixedCandidate.imageUrl.startsWith('/media/')) {
      createdMediaUrls.push(data.fixedCandidate.imageUrl);
    }
  } finally {
    mutateStore((s) => {
      s.settings = prevSettings;
      s.personas = s.personas.filter((p) => p.id !== testPersona.id);
      s.photoShoots = (s.photoShoots || []).filter((sh) => sh.id !== testShootId);
    });
    fs.rmSync(tempMediaPath, { force: true });
    for (const url of createdMediaUrls) {
      const fp = path.join(MEDIA_DIR, path.basename(url));
      fs.rmSync(fp, { force: true });
    }
    await new Promise<void>((resolve) => appServer.close(() => resolve()));
    await new Promise<void>((resolve) => mockImgServer.close(() => resolve()));
  }
});

test('暗房交付 3：createIpPostFromPhotoShoot 精准按 orderedCandidateIds 筛选并严格保持挑片顺序', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-darkroom-post-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({
      name: '林知夏',
      initialImageUrl: '/media/lin-face.png',
    });
    const now = new Date().toISOString();
    const shootId = 'shoot-pick-order-1';
    mutateStore((s) => {
      s.personas.push(persona);
      s.photoShoots = [
        {
          id: shootId,
          personaId: persona.id,
          personaName: persona.name,
          title: '京都秋日漫游',
          sceneId: 'street-ootd',
          sceneName: '街拍穿搭',
          platformId: 'xiaohongshu',
          platformName: '小红书',
          aspectRatio: '3:4',
          generationStatus: 'ready',
          candidates: [
            {
              id: 'c-1',
              imageUrl: '/media/kyoto-1.png',
              prompt: 'p1',
              viewSpec: '3:4',
              aspectRatio: '3:4',
              skillIdUsed: 'photo-shoot-director',
              skillHashSignature: 'test-sig',
              modelLabel: 'm',
              referenceUrls: [],
              shotTitle: '巷口回头',
              createdAt: now,
            },
            {
              id: 'c-2',
              imageUrl: '/media/kyoto-2.png',
              prompt: 'p2',
              viewSpec: '3:4',
              aspectRatio: '3:4',
              skillIdUsed: 'photo-shoot-director',
              skillHashSignature: 'test-sig',
              modelLabel: 'm',
              referenceUrls: [],
              shotTitle: '鸭川落日',
              createdAt: now,
            },
            {
              id: 'c-3',
              imageUrl: '/media/kyoto-3.png',
              prompt: 'p3',
              viewSpec: '3:4',
              aspectRatio: '3:4',
              skillIdUsed: 'photo-shoot-director',
              skillHashSignature: 'test-sig',
              modelLabel: 'm',
              referenceUrls: [],
              shotTitle: '抹茶拿铁特写',
              createdAt: now,
            },
            {
              id: 'c-4',
              imageUrl: '/media/kyoto-4.png',
              prompt: 'p4',
              viewSpec: '3:4',
              aspectRatio: '3:4',
              skillIdUsed: 'photo-shoot-director',
              skillHashSignature: 'test-sig',
              modelLabel: 'm',
              referenceUrls: [],
              shotTitle: '古寺石阶',
              createdAt: now,
            },
          ],
          createdAt: now,
          updatedAt: now,
        },
      ];
    }, tmpStore);

    // 精选第 4 张作封面、再跟第 2 张和第 1 张（跳过第 3 张）
    const post = await createIpPostFromPhotoShoot(
      {
        shootId,
        orderedCandidateIds: ['c-4', 'c-2', 'c-1'],
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        planPostFn: async ({ slideCount }) => ({
          title: '京都秋日松弛穿搭笔记',
          titleOptions: ['京都秋日松弛穿搭笔记'],
          body: '今天在京都逛了一天，秋日光线太温柔了。',
          hashtags: ['京都秋日', '穿搭日常'],
          spokenScript: '今天带大家看看我在京都拍的三张精选胶片感生活照。',
          slides: Array.from({ length: slideCount }, (_, i) => ({
            id: `sl-${i + 1}`,
            index: i,
            role: i === 0 ? 'cover' : 'scene',
            visualBrief: `第 ${i + 1} 页`,
            generationStatus: 'idle',
            overlayTemplate: 'xhs-bold',
            overlayTheme: 'warm-ivory',
            overlayPosition: 'bottom',
            overlayBadge: '',
            overlayHeadline: `标题 ${i + 1}`,
            overlaySubline: '',
            overlayFontScale: 1,
          })),
        }),
      }
    );

    assert.equal(post.slides.length, 3, '应仅带入精选的 3 张图');
    assert.deepEqual(
      post.slides.map((sl) => sl.imageUrl),
      ['/media/kyoto-4.png', '/media/kyoto-2.png', '/media/kyoto-1.png'],
      '图文配图顺序必须严格遵循 orderedCandidateIds'
    );
    assert.equal(post.slides[0]?.role, 'cover');
    assert.equal(post.slides[0]?.visualBrief.includes('古寺石阶'), true);
    assert.equal(post.slides[1]?.visualBrief.includes('鸭川落日'), true);
    assert.equal(post.slides[2]?.visualBrief.includes('巷口回头'), true);
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});

test('暗房交付 4：buildZipArchive 与 buildPhotoShootZipArchive 精选打包、扩展名识别、路径清洗与中文清单校验', async () => {
  assert.equal(detectImageExtension('image/jpeg', '/media/x.bin'), 'jpg');
  assert.equal(detectImageExtension('image/webp; charset=utf-8', '/media/x.png'), 'webp');
  assert.equal(detectImageExtension(null, '/media/photo.JPEG?v=2'), 'jpg');
  assert.equal(detectImageExtension(null, '/media/photo.png#top'), 'png');
  assert.equal(sanitizeZipEntrySegment('清晨/窗边:拿铁*测试?'), '清晨_窗边_拿铁_测试');

  // 基础 ZIP 字节结构验证
  const rawZip = buildZipArchive([
    { name: '测试中文.txt', data: new TextEncoder().encode('你好暗房') },
  ]);
  const parsedRaw = parseZipEntryNamesAndBodies(rawZip);
  assert.equal(new TextDecoder().decode(parsedRaw.get('测试中文.txt')), '你好暗房');

  // buildPhotoShootZipArchive 精选子集 + 自定义顺序 + 混合 MIME/扩展名 + 拍摄清单.txt
  const now = new Date().toISOString();
  const mockShoot = {
    id: 'shoot-zip-1',
    personaId: 'p-1',
    personaName: '苏晚晴',
    title: '秋日咖啡馆/街拍*合集',
    sceneId: 'cafe-work',
    sceneName: '咖啡馆办公',
    platformId: 'xiaohongshu',
    platformName: '小红书',
    aspectRatio: '3:4',
    directorSummary: '自然窗光抓拍与胶片颗粒感',
    generationStatus: 'ready',
    candidates: [
      {
        id: 'z-1',
        imageUrl: '/media/img-1.jpg',
        aspectRatio: '3:4',
        shotTitle: '清晨/窗边拿铁',
        shotType: '近景',
        sceneDetail: '落地窗侧逆光',
        createdAt: now,
      },
      {
        id: 'z-2',
        imageUrl: '/media/img-2.webp',
        aspectRatio: '3:4',
        shotTitle: '不被选中的第二张',
        shotType: '全景',
        createdAt: now,
      },
      {
        id: 'z-3',
        imageUrl: '/media/img-3.bin',
        aspectRatio: '3:4',
        shotTitle: '翻阅画册:特写',
        shotType: '特写',
        sceneDetail: '手指轻翻杂志页',
        createdAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  } as unknown as Parameters<typeof buildPhotoShootZipArchive>[0]['shoot'];

  const fakeBytes: Record<string, { body: Uint8Array; mime: string }> = {
    '/media/img-1.jpg': { body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), mime: 'image/jpeg' },
    '/media/img-2.webp': { body: new Uint8Array([0x52, 0x49, 0x46, 0x46]), mime: 'image/webp' },
    '/media/img-3.bin': { body: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mime: 'image/png' },
  };

  const fetchedUrls: string[] = [];
  const { blob, filename, count } = await buildPhotoShootZipArchive({
    shoot: mockShoot,
    personaName: '苏晚晴',
    candidateIds: ['z-3', 'z-1'],
    fetchFn: (async (url: string | URL | Request) => {
      const key = String(url);
      fetchedUrls.push(key);
      const hit = fakeBytes[key];
      if (!hit) return new Response(null, { status: 404 });
      return new Response(hit.body.buffer as ArrayBuffer, {
        status: 200,
        headers: { 'content-type': hit.mime },
      });
    }) as typeof fetch,
  });

  assert.equal(count, 2);
  assert.deepEqual(fetchedUrls, ['/media/img-3.bin', '/media/img-1.jpg'], '仅应拉取选中的 candidateIds');
  assert.ok(filename.endsWith('.zip'));
  assert.ok(filename.includes('精选2张'));
  assert.equal(filename.includes('/'), false, 'ZIP 文件名不应含非法斜杠');

  const zipBuffer = new Uint8Array(await blob.arrayBuffer());
  const entries = parseZipEntryNamesAndBodies(zipBuffer);

  assert.deepEqual(
    Array.from(entries.keys()),
    ['01_翻阅画册_特写.png', '02_清晨_窗边拿铁.jpg', '拍摄清单.txt'],
    'ZIP 内条目顺序、清洗后中文名、自动扩展名与拍摄清单必须准确'
  );
  assert.deepEqual(entries.get('01_翻阅画册_特写.png'), fakeBytes['/media/img-3.bin']!.body);
  assert.deepEqual(entries.get('02_清晨_窗边拿铁.jpg'), fakeBytes['/media/img-1.jpg']!.body);

  const manifestText = new TextDecoder('utf-8').decode(entries.get('拍摄清单.txt'));
  assert.ok(manifestText.includes('苏晚晴'));
  assert.ok(manifestText.includes('秋日咖啡馆/街拍*合集'));
  assert.ok(manifestText.includes('小红书'));
  assert.ok(manifestText.includes('3:4'));
  assert.ok(manifestText.includes('01_翻阅画册_特写.png'));
  assert.ok(manifestText.includes('02_清晨_窗边拿铁.jpg'));
  assert.equal(manifestText.includes('不被选中的第二张'), false);
});

test('暗房交付 5：PATCH /api/photo-shoots/:id/candidates/:candId 单张入精选墙持久化、脱敏透传、稳定排序与 404 校验', async () => {
  const appServer = app.listen(0);
  const appAddr = appServer.address();
  const appPort = typeof appAddr === 'object' && appAddr ? appAddr.port : 0;
  const base = `http://127.0.0.1:${appPort}`;

  const testPersona = createPersonaEntity({
    name: '精选墙测试IP',
    initialImageUrl: '/media/picks-face.png',
  });
  const olderShootId = `shoot-fav-older-${Date.now()}`;
  const newerShootId = `shoot-fav-newer-${Date.now()}`;
  const candAId = `cand-fav-a-${Date.now()}`;
  const candBId = `cand-fav-b-${Date.now()}`;
  const olderIso = '2026-01-10T08:00:00.000Z';
  const newerIso = '2026-01-12T08:00:00.000Z';

  try {
    mutateStore((s) => {
      s.personas.push(testPersona);
      if (!Array.isArray(s.photoShoots)) s.photoShoots = [];
      s.photoShoots.unshift(
        {
          id: newerShootId,
          personaId: testPersona.id,
          personaName: testPersona.name,
          title: '周五街拍新组',
          sceneId: 'street-ootd',
          sceneName: '街拍穿搭',
          aspectRatio: '3:4',
          generationStatus: 'ready',
          directorPrompt: 'SECRET_PROMPT_NEWER',
          candidates: [
            {
              id: candBId,
              imageUrl: '/media/fav-b.png',
              prompt: 'SECRET_CAND_PROMPT_B',
              viewSpec: '3:4',
              aspectRatio: '3:4',
              skillIdUsed: 'photo-shoot-director',
              skillHashSignature: 'sig-b',
              modelLabel: 'mock',
              referenceUrls: [],
              shotTitle: '街角回眸',
              createdAt: newerIso,
            },
          ],
          createdAt: newerIso,
          updatedAt: newerIso,
        },
        {
          id: olderShootId,
          personaId: testPersona.id,
          personaName: testPersona.name,
          title: '周二咖啡旧组',
          sceneId: 'cafe-work',
          sceneName: '咖啡馆办公',
          aspectRatio: '3:4',
          generationStatus: 'ready',
          directorPrompt: 'SECRET_PROMPT_OLDER',
          candidates: [
            {
              id: candAId,
              imageUrl: '/media/fav-a.png',
              prompt: 'SECRET_CAND_PROMPT_A',
              viewSpec: '3:4',
              aspectRatio: '3:4',
              skillIdUsed: 'photo-shoot-director',
              skillHashSignature: 'sig-a',
              modelLabel: 'mock',
              referenceUrls: [],
              shotTitle: '窗边手冲',
              createdAt: olderIso,
            },
          ],
          createdAt: olderIso,
          updatedAt: olderIso,
        }
      );
    });

    // 1) 收藏单张 favorite: true
    const favOnResp = await fetch(
      `${base}/api/photo-shoots/${encodeURIComponent(olderShootId)}/candidates/${encodeURIComponent(candAId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ favorite: true }),
      }
    );
    assert.equal(favOnResp.status, 200);
    const favOnText = await favOnResp.text();
    assert.equal(favOnText.includes('SECRET_PROMPT_OLDER'), false, '返回体必须严格脱敏');
    assert.equal(favOnText.includes('SECRET_CAND_PROMPT_A'), false, '候选图提示词必须脱敏');
    const favOnData = JSON.parse(favOnText) as {
      shoot: IpPhotoShootEntity;
      candidate: { id: string; favorite?: boolean };
    };
    assert.equal(favOnData.candidate.id, candAId);
    assert.equal(favOnData.candidate.favorite, true);
    assert.equal(favOnData.shoot.candidates[0]?.favorite, true);
    assert.equal(
      favOnData.shoot.updatedAt,
      olderIso,
      '单张收藏不得覆盖 shoot 主排序时间戳'
    );

    // 验证持久化与重命名不乱跳顺序
    const renameResp = await fetch(
      `${base}/api/photo-shoots/${encodeURIComponent(olderShootId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '周二咖啡旧组（已重命名）', starred: true }),
      }
    );
    assert.equal(renameResp.status, 200);
    const listResp = await fetch(
      `${base}/api/photo-shoots?personaId=${encodeURIComponent(testPersona.id)}`
    );
    const listData = (await listResp.json()) as { shoots: IpPhotoShootEntity[] };
    assert.deepEqual(
      listData.shoots.map((s) => s.id),
      [newerShootId, olderShootId],
      '收藏单张或重命名旧组后，相册卡片顺序必须稳定不跳到第一位'
    );
    assert.equal(listData.shoots[1]?.candidates[0]?.favorite, true);

    // 2) 取消收藏 favorite: false
    const favOffResp = await fetch(
      `${base}/api/photo-shoots/${encodeURIComponent(olderShootId)}/candidates/${encodeURIComponent(candAId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ favorite: false }),
      }
    );
    assert.equal(favOffResp.status, 200);
    const favOffData = (await favOffResp.json()) as {
      shoot: IpPhotoShootEntity;
      candidate: { id: string; favorite?: boolean };
    };
    assert.equal(favOffData.candidate.favorite, false);
    assert.equal(getPhotoShootById(olderShootId)?.candidates[0]?.favorite, false);

    // 3) 不存在的 shootId 或 candId 返回 404
    const missingShootResp = await fetch(
      `${base}/api/photo-shoots/non-existent-shoot/candidates/${encodeURIComponent(candAId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ favorite: true }),
      }
    );
    assert.equal(missingShootResp.status, 404);

    const missingCandResp = await fetch(
      `${base}/api/photo-shoots/${encodeURIComponent(olderShootId)}/candidates/non-existent-cand`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ favorite: true }),
      }
    );
    assert.equal(missingCandResp.status, 404);
  } finally {
    mutateStore((s) => {
      s.personas = s.personas.filter((p) => p.id !== testPersona.id);
      s.photoShoots = (s.photoShoots || []).filter(
        (sh) => sh.id !== olderShootId && sh.id !== newerShootId
      );
    });
    await new Promise<void>((resolve) => appServer.close(() => resolve()));
  }
});

test('暗房交付 6：buildCrossShootZipArchive 跨多组混搭打包 ZIP（含多组照片与 精选清单.txt）', async () => {
  const now = new Date().toISOString();
  const fakeBytes: Record<string, { body: Uint8Array; mime: string }> = {
    '/media/tue-cafe-2.jpg': { body: new Uint8Array([0xff, 0xd8, 0xff, 0xe1]), mime: 'image/jpeg' },
    '/media/fri-street-4.png': { body: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), mime: 'image/png' },
    '/media/sun-beach-1.webp': { body: new Uint8Array([0x52, 0x49, 0x46, 0x46]), mime: 'image/webp' },
  };

  const { blob, filename, count } = await buildCrossShootZipArchive({
    personaName: '苏晚晴',
    items: [
      {
        shootId: 'sh-tue',
        shootTitle: '周二咖啡日常',
        platformName: '小红书',
        aspectRatio: '3:4',
        candidate: {
          id: 'c-tue-2',
          imageUrl: '/media/tue-cafe-2.jpg',
          aspectRatio: '3:4',
          shotTitle: '窗边拿铁侧影',
          shotType: '近景',
          sceneDetail: '斜射晨光木桌',
          favorite: true,
          createdAt: now,
        },
      },
      {
        shootId: 'sh-fri',
        shootTitle: '周五涩谷街拍',
        platformName: '小红书',
        aspectRatio: '3:4',
        candidate: {
          id: 'c-fri-4',
          imageUrl: '/media/fri-street-4.png',
          aspectRatio: '3:4',
          shotTitle: '斑马线回眸',
          shotType: '中景抓拍',
          sceneDetail: '傍晚蓝调街头',
          favorite: true,
          createdAt: now,
        },
      },
      {
        shootId: 'sh-sun',
        shootTitle: '周日海边公路',
        platformName: '朋友圈',
        aspectRatio: '9:16',
        candidate: {
          id: 'c-sun-1',
          imageUrl: '/media/sun-beach-1.webp',
          aspectRatio: '9:16',
          shotTitle: '日落晚风',
          shotType: '半身',
          favorite: true,
          createdAt: now,
        },
      },
    ],
    fetchFn: (async (url: string | URL | Request) => {
      const hit = fakeBytes[String(url)];
      if (!hit) return new Response(null, { status: 404 });
      return new Response(hit.body.buffer as ArrayBuffer, {
        status: 200,
        headers: { 'content-type': hit.mime },
      });
    }) as typeof fetch,
  });

  assert.equal(count, 3);
  assert.ok(filename.endsWith('.zip'));
  assert.ok(filename.includes('跨组精选3张'));

  const zipBytes = new Uint8Array(await blob.arrayBuffer());
  const entries = parseZipEntryNamesAndBodies(zipBytes);

  assert.deepEqual(Array.from(entries.keys()), [
    '01_周二咖啡日常_窗边拿铁侧影.jpg',
    '02_周五涩谷街拍_斑马线回眸.png',
    '03_周日海边公路_日落晚风.webp',
    '精选清单.txt',
  ]);
  assert.deepEqual(entries.get('01_周二咖啡日常_窗边拿铁侧影.jpg'), fakeBytes['/media/tue-cafe-2.jpg']!.body);
  assert.deepEqual(entries.get('02_周五涩谷街拍_斑马线回眸.png'), fakeBytes['/media/fri-street-4.png']!.body);
  assert.deepEqual(entries.get('03_周日海边公路_日落晚风.webp'), fakeBytes['/media/sun-beach-1.webp']!.body);

  const manifestText = new TextDecoder('utf-8').decode(entries.get('精选清单.txt'));
  assert.ok(manifestText.includes('苏晚晴'));
  assert.ok(manifestText.includes('周二咖啡日常'));
  assert.ok(manifestText.includes('周五涩谷街拍'));
  assert.ok(manifestText.includes('周日海边公路'));
  assert.ok(manifestText.includes('窗边拿铁侧影'));
  assert.ok(manifestText.includes('斑马线回眸'));
  assert.ok(manifestText.includes('日落晚风'));
});

test('暗房交付 6（回归）：createIpPostFromPhotoShoot 传入 9 张 orderedCandidateIds 完整保留全部 9 张', async () => {
  const tmpStore = path.join(os.tmpdir(), `avator-darkroom-9grid-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({
      name: '林知夏',
      initialImageUrl: '/media/lin-face.png',
    });
    const now = new Date().toISOString();
    const shootId = 'shoot-9grid-post';
    const candidates = Array.from({ length: 9 }, (_, i) => ({
      id: `c-${i + 1}`,
      imageUrl: `/media/grid-${i + 1}.png`,
      prompt: `p${i + 1}`,
      viewSpec: '3:4',
      aspectRatio: '3:4' as const,
      skillIdUsed: 'photo-shoot-director',
      skillHashSignature: 'sig-9',
      modelLabel: 'mock',
      referenceUrls: [],
      shotTitle: `九宫格镜头 ${i + 1}`,
      createdAt: now,
    }));

    mutateStore((s) => {
      s.personas.push(persona);
      s.photoShoots = [
        {
          id: shootId,
          personaId: persona.id,
          personaName: persona.name,
          title: '九宫格完整测试组',
          sceneId: 'street-ootd',
          sceneName: '街拍穿搭',
          platformId: 'xiaohongshu',
          platformName: '小红书',
          aspectRatio: '3:4',
          generationStatus: 'ready',
          candidates,
          createdAt: now,
          updatedAt: now,
        },
      ];
    }, tmpStore);

    const orderedIds = candidates.map((c) => c.id).reverse();
    const post = await createIpPostFromPhotoShoot(
      {
        shootId,
        orderedCandidateIds: orderedIds,
        layoutMode: 'life_album',
      },
      {
        customStorePath: tmpStore,
        settingsOverride: MOCK_SETTINGS,
        planPostFn: async ({ slideCount }) => ({
          title: '九宫格完整保留测试',
          titleOptions: ['九宫格完整保留测试'],
          body: '完整保留全部 9 张成片。',
          hashtags: ['日常九宫格'],
          spokenScript: '九张生活切片全部上线。',
          slides: Array.from({ length: slideCount }, (_, i) => ({
            id: `sl-${i + 1}`,
            index: i,
            role: i === 0 ? 'cover' : 'scene',
            visualBrief: `第 ${i + 1} 页`,
            generationStatus: 'idle',
            overlayTemplate: 'clean-photo',
            overlayTheme: 'warm-ivory',
            overlayPosition: 'bottom',
            overlayBadge: '',
            overlayHeadline: '',
            overlaySubline: '',
            overlayFontScale: 1,
          })),
        }),
      }
    );

    assert.equal(post.slides.length, 9, '传入 9 张 orderedCandidateIds 必须完整保留全部 9 张，不得截断第 9 张');
    assert.deepEqual(
      post.slides.map((s) => s.imageUrl),
      orderedIds.map((id) => `/media/grid-${id.slice(2)}.png`)
    );
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }
});

test('暗房交付 7（回归）：Colab 离线 refine-realism 返回 503 友好中文提示 + preview-idea 参数错误返回 400 + qaReview 含 runVersion', async () => {
  // 1) refinePhotoShootCandidateRealism 启用 QA 时补齐 runVersion: 1
  const tmpStore = path.join(os.tmpdir(), `avator-refine-runver-${Date.now()}.json`);
  try {
    const persona = createPersonaEntity({ name: '苏晚晴', initialImageUrl: '/media/su-face.png' });
    const now = new Date().toISOString();
    mutateStore((s) => {
      s.personas.push(persona);
      s.photoShoots = [
        {
          id: 'shoot-rv-1',
          personaId: persona.id,
          personaName: persona.name,
          title: '精修 QA 版本测试',
          sceneId: 'cafe',
          sceneName: '咖啡馆',
          aspectRatio: '3:4',
          generationStatus: 'ready',
          candidates: [
            {
              id: 'cand-rv-1',
              imageUrl: '/media/orig.png',
              prompt: 'p',
              viewSpec: '3:4',
              aspectRatio: '3:4',
              skillIdUsed: 'test',
              skillHashSignature: 'sig',
              modelLabel: 'mock',
              referenceUrls: [],
              createdAt: now,
            },
          ],
          createdAt: now,
          updatedAt: now,
        },
      ];
    }, tmpStore);

    const refined = await refinePhotoShootCandidateRealism(
      { shootId: 'shoot-rv-1', candidateId: 'cand-rv-1', strength: 'standard' },
      {
        customStorePath: tmpStore,
        settingsOverride: { ...MOCK_SETTINGS, enableVisionQa: true },
        refineRealismFn: async () => ({
          imageUrl: '/media/refined-rv.png',
          modelLabel: 'mock-flux',
          meta: {
            strength: 'standard',
            denoise: 0.36,
            guidance: 2.2,
            steps: 20,
            checkpointName: 'flux1-dev',
            loraNames: [],
            refinedAt: now,
          },
        }),
        runQaFn: async () => ({
          status: 'pass',
          summary: '精修通过',
          issues: [],
          checkedAt: new Date().toISOString(),
          rubricSource: 'ip-photo-qa',
        }),
      }
    );
    assert.equal(refined.refinedCandidate.qaReview?.runVersion, 1);
    await refined.qaPromise;
  } finally {
    fs.rmSync(tmpStore, { force: true });
  }

  // 2) HTTP 路由：Colab 离线返回 503 + 友好中文提示；preview-idea 缺参数/不存在 IP 返回 400
  const appServer = app.listen(0);
  const appAddr = appServer.address();
  const appPort = typeof appAddr === 'object' && appAddr ? appAddr.port : 0;
  const base = `http://127.0.0.1:${appPort}`;

  const testPersona = createPersonaEntity({
    name: 'Colab离线测试IP',
    initialImageUrl: '/lookbook/cafe-terrace.jpg',
  });
  const testShootId = `shoot-colab-offline-${Date.now()}`;
  const testCandId = `cand-colab-offline-${Date.now()}`;
  const origFetch = globalThis.fetch;

  try {
    const now = new Date().toISOString();
    mutateStore((s) => {
      s.personas.push(testPersona);
      if (!Array.isArray(s.photoShoots)) s.photoShoots = [];
      s.photoShoots.unshift({
        id: testShootId,
        personaId: testPersona.id,
        personaName: testPersona.name,
        title: 'Colab 离线测试组',
        sceneId: 'cafe',
        sceneName: '咖啡馆',
        aspectRatio: '3:4',
        generationStatus: 'ready',
        candidates: [
          {
            id: testCandId,
            imageUrl: '/lookbook/cafe-terrace.jpg',
            prompt: 'p',
            viewSpec: '3:4',
            aspectRatio: '3:4',
            skillIdUsed: 'test',
            skillHashSignature: 'sig',
            modelLabel: 'mock',
            referenceUrls: [],
            createdAt: now,
          },
        ],
        createdAt: now,
        updatedAt: now,
      });
    });

    // 拦截对 Colab ComfyUI 的外部 fetch，模拟 fetch failed / ECONNREFUSED
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input);
      if (u.startsWith(base)) {
        return origFetch(input, init);
      }
      const err = new TypeError('fetch failed');
      (err as TypeError & { cause?: { code: string } }).cause = { code: 'ECONNREFUSED' };
      throw err;
    }) as typeof fetch;

    const refineResp = await origFetch(
      `${base}/api/photo-shoots/${encodeURIComponent(testShootId)}/candidates/${encodeURIComponent(testCandId)}/refine-realism`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strength: 'standard' }),
      }
    );
    assert.equal(refineResp.status, 503, 'Colab 离线时 refine-realism 必须返回 HTTP 503 而非 500');
    const refineJson = (await refineResp.json()) as { error?: string };
    assert.equal(
      refineJson.error,
      'Colab FLUX 算力当前未连接，请先启动 Colab 隧道并在「拍摄偏好」中刷新连接'
    );

    // preview-idea：IP 不存在返回 400
    const badPersonaResp = await origFetch(`${base}/api/photo-shoots/preview-idea`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ personaId: 'nonexistent-ip-id', ideaBrief: '咖啡馆抓拍' }),
    });
    assert.equal(badPersonaResp.status, 400, 'preview-idea IP 不存在应返回 400 而非 500');

    // preview-idea：缺少想法且无参考图/场景返回 400
    const emptyIdeaResp = await origFetch(`${base}/api/photo-shoots/preview-idea`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ personaId: testPersona.id, ideaBrief: '' }),
    });
    assert.equal(emptyIdeaResp.status, 400, 'preview-idea 缺少想法/参考图/场景应返回 400 而非 500');
  } finally {
    globalThis.fetch = origFetch;
    mutateStore((s) => {
      s.personas = s.personas.filter((p) => p.id !== testPersona.id);
      s.photoShoots = (s.photoShoots || []).filter((sh) => sh.id !== testShootId);
    });
    await new Promise<void>((resolve) => appServer.close(() => resolve()));
  }
});
