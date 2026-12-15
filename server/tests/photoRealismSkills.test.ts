import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  computeIpPostContentSignature,
  computePhotoShootContentSignature,
  getDefaultPhotoRealismSkill,
  listPublicPhotoRealismSkills,
  PHOTO_REALISM_NONE_ID,
  resolvePhotoRealismSkill,
  scanAllSkills,
  scanPhotoRealismSkills,
} from '../skills/skillRegistry.js';
import {
  buildMultiShotPhotoDirectorContext,
  buildPhotoShootDirectorContext,
} from '../agents/photoShootAgent.js';
import { buildIpPostPlannerContext } from '../agents/ipPostAgent.js';
import { createAndGeneratePhotoShoot } from '../ip/photoShootService.js';
import { createPlannedIpPost, generateIpPostSlideImages } from '../ip/ipPostService.js';
import { createPersonaEntity, mutateStore } from '../store.js';
import { sanitizeIpPostForClient, sanitizePhotoShootForClient } from '../index.js';
import type { PersonaEntity, ProviderSettings } from '../types.js';

function makeTestPersona(stylePresetId?: string): PersonaEntity {
  const persona = createPersonaEntity({
    name: '林知夏',
    tagline: '极简生活与效率博主',
    roleBadge: '知识博主',
    profile: {
      gender: 'female',
      ageAndIdentity: '28岁独立产品设计师',
      archetype: '松弛感都市青年',
      temperamentAndAppeal: '自然温和、真实亲和',
      facialAndBodyAnchor: '鹅蛋脸、自然弯眉、温和眼神',
      hairstyleSummary: ['自然锁骨中短发'],
      outfitSummary: ['燕麦色针织开衫配米白直筒裤'],
      colorPaletteNotes: '低饱和大地色系',
      visualStyle: stylePresetId
        ? { category: stylePresetId.startsWith('cg-') ? 'cg' : 'realistic', presetId: stylePresetId }
        : { category: 'realistic', presetId: 'realistic-film' },
      ipStrategy: {
        identitySource: 'virtual_ip',
        primaryPlatforms: ['xiaohongshu', 'wechat-official'],
        niche: '职场效率与极简生活',
        targetAudience: '25-35岁都市职场人',
        voiceTone: '真诚务实',
        catchphrases: ['少即是多'],
        contentPillars: ['效率工具', '职场复盘'],
        forbiddenWords: ['全网第一'],
        bioOneLiner: '用真实记录讲透效率与生活',
      },
    },
  });
  persona.coverImageUrl = '/media/face-lock-test.png';
  return persona;
}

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

test('去 AI 感摄影 Skill 目录：内置 4 套高星开源 Skill 可自动扫描且不被误识别为主 Skill', () => {
  const skills = scanPhotoRealismSkills();
  const ids = skills.map((s) => s.id);
  assert.ok(ids.includes('de-slop-candid'), '缺少默认 De-Slop 实拍 Skill');
  assert.ok(ids.includes('iphone-friend-snap'), '缺少 iPhone 朋友随手抓拍 Skill');
  assert.ok(ids.includes('pinterest-ootd-influencer'), '缺少高质感博主 OOTD Skill');
  assert.ok(ids.includes('single-moment-director'), '缺少单一瞬间摄影导演 Skill');

  const def = getDefaultPhotoRealismSkill();
  assert.equal(def?.id, 'de-slop-candid', '默认去 AI 感 Skill 应为 de-slop-candid');

  // 不应被主 Skill 扫描器误当作角色/视频 Skill
  assert.equal(scanAllSkills().some((s) => s.id === 'photo-realism'), false);

  // 公开列表严禁泄露磁盘路径与规则正文
  const publicList = listPublicPhotoRealismSkills();
  assert.equal(publicList.length, skills.length);
  const serialized = JSON.stringify(publicList);
  assert.equal(serialized.includes('de-slop-candid.md'), false, '严禁泄露磁盘文件名');
  assert.equal(serialized.includes('禁用催生 AI 感的'), false, '严禁泄露提示词规则正文');
});

test('去 AI 感摄影 Skill：零文件名白名单热插拔 + 内容哈希联动变更', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-realism-hotplug-'));
  try {
    const customPath = path.join(tmpDir, 'leica-street-bw.md');
    fs.writeFileSync(
      customPath,
      [
        '---',
        'id: leica-street-bw',
        'name: 徕卡街头纪实',
        'shortLabel: 徕卡纪实',
        'tagline: 街头黑白纪实抓拍质感',
        'sourceLabel: custom-test',
        'order: 10',
        'isDefault: true',
        'enabled: true',
        '---',
        '# 徕卡街头纪实',
        '规则版本 v1：保留自然暗部颗粒。',
      ].join('\n'),
      'utf8'
    );

    const scanned = scanPhotoRealismSkills(tmpDir);
    assert.equal(scanned.length, 1);
    assert.equal(scanned[0]?.id, 'leica-street-bw');

    // 默认解析命中新热插拔文件；显式 'none' 则关闭
    assert.equal(resolvePhotoRealismSkill(undefined, tmpDir)?.id, 'leica-street-bw');
    assert.equal(resolvePhotoRealismSkill(PHOTO_REALISM_NONE_ID, tmpDir), null);

    const shootSig1 = computePhotoShootContentSignature({
      sceneId: 'cafe-work',
      platformId: 'xiaohongshu',
      realismSkillId: 'leica-street-bw',
      realismSkillDir: tmpDir,
    });
    const postSig1 = computeIpPostContentSignature({
      platformId: 'xiaohongshu',
      realismSkillId: 'leica-street-bw',
      realismSkillDir: tmpDir,
    });

    // 修改 .md 正文后，写真与图文两处内容签名必须立即改变
    fs.writeFileSync(
      customPath,
      [
        '---',
        'id: leica-street-bw',
        'name: 徕卡街头纪实',
        'shortLabel: 徕卡纪实',
        'tagline: 街头黑白纪实抓拍质感',
        'sourceLabel: custom-test',
        'order: 10',
        'isDefault: true',
        'enabled: true',
        '---',
        '# 徕卡街头纪实',
        '规则版本 v2：增强自然反差与街头真实路人层次。',
      ].join('\n'),
      'utf8'
    );

    const shootSig2 = computePhotoShootContentSignature({
      sceneId: 'cafe-work',
      platformId: 'xiaohongshu',
      realismSkillId: 'leica-street-bw',
      realismSkillDir: tmpDir,
    });
    const postSig2 = computeIpPostContentSignature({
      platformId: 'xiaohongshu',
      realismSkillId: 'leica-street-bw',
      realismSkillDir: tmpDir,
    });
    const shootSigNone = computePhotoShootContentSignature({
      sceneId: 'cafe-work',
      platformId: 'xiaohongshu',
      realismSkillId: PHOTO_REALISM_NONE_ID,
      realismSkillDir: tmpDir,
    });

    assert.notEqual(shootSig1, shootSig2, '修改去 AI 感 Skill .md 必须更新写真签名');
    assert.notEqual(postSig1, postSig2, '修改去 AI 感 Skill .md 必须更新图文签名');
    assert.notEqual(shootSig2, shootSigNone, '开启与关闭去 AI 感 Skill 必须产出不同签名');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('场景写真与图文工坊上下文构建：默认启用、切换 Skill、关闭对比与非写实画风自动跳过', () => {
  const realPersona = makeTestPersona('realistic-film');
  const cgPersona = makeTestPersona('cg-guoman-3d');

  // 1. 单镜写真默认自动加载 de-slop-candid
  const defaultPhotoCtx = buildPhotoShootDirectorContext({
    persona: realPersona,
    sceneId: 'cafe-work',
    platformId: 'xiaohongshu',
    aspectRatio: '3:4',
    slots: [{ index: 1, kind: 'face_lock', label: '锁脸母版', imageUrl: '/media/face.png' }],
  });
  assert.equal(defaultPhotoCtx.realismSkillId, 'de-slop-candid');
  assert.ok(defaultPhotoCtx.loadedOverlays.includes('realism:de-slop-candid'));
  assert.ok(defaultPhotoCtx.instructions.includes('De-Slop 去 AI 塑料感实拍规范'));

  // 2. 多镜头写真切换到 iphone-friend-snap
  const iphoneMultiCtx = buildMultiShotPhotoDirectorContext({
    persona: realPersona,
    ideaBrief: '周末去咖啡馆和旧书店闲逛',
    platformId: 'xiaohongshu',
    aspectRatio: '3:4',
    shotCount: 4,
    realismSkillId: 'iphone-friend-snap',
    slots: [{ index: 1, kind: 'face_lock', label: '锁脸母版', imageUrl: '/media/face.png' }],
  });
  assert.equal(iphoneMultiCtx.realismSkillId, 'iphone-friend-snap');
  assert.ok(iphoneMultiCtx.loadedOverlays.includes('realism:iphone-friend-snap'));
  assert.ok(iphoneMultiCtx.instructions.includes('iPhone 朋友随手抓拍实拍规范'));

  // 3. 显式 'none' 关闭去 AI 感 Skill（用于 A/B 对比）
  const offPhotoCtx = buildPhotoShootDirectorContext({
    persona: realPersona,
    sceneId: 'cafe-work',
    platformId: 'xiaohongshu',
    aspectRatio: '3:4',
    realismSkillId: PHOTO_REALISM_NONE_ID,
    slots: [],
  });
  assert.equal(offPhotoCtx.realismSkillId, undefined);
  assert.equal(offPhotoCtx.loadedOverlays.some((x) => x.startsWith('realism:')), false);

  // 4. 非写实画风（3D CG）自动跳过写实去 AI 感规则，不破坏 3D 画风
  const cgPhotoCtx = buildPhotoShootDirectorContext({
    persona: cgPersona,
    sceneId: 'cafe-work',
    platformId: 'xiaohongshu',
    aspectRatio: '3:4',
    realismSkillId: 'de-slop-candid',
    slots: [],
  });
  assert.equal(cgPhotoCtx.realismSkillId, undefined);
  assert.equal(cgPhotoCtx.loadedOverlays.some((x) => x.startsWith('realism:')), false);

  // 5. 图文工坊默认加载去 AI 感 Skill，且支持切换 pinterest-ootd-influencer
  const defaultPostCtx = buildIpPostPlannerContext({
    persona: realPersona,
    platformId: 'xiaohongshu',
    topic: '秋冬通勤显贵穿搭',
    slideCount: 3,
    aspectRatio: '3:4',
  });
  assert.equal(defaultPostCtx.realismSkillId, 'de-slop-candid');
  assert.ok(defaultPostCtx.instructions.includes('De-Slop 去 AI 塑料感实拍规范'));

  const ootdPostCtx = buildIpPostPlannerContext({
    persona: realPersona,
    platformId: 'xiaohongshu',
    topic: '秋冬通勤显贵穿搭',
    slideCount: 3,
    aspectRatio: '3:4',
    realismSkillId: 'pinterest-ootd-influencer',
  });
  assert.equal(ootdPostCtx.realismSkillId, 'pinterest-ootd-influencer');
  assert.ok(ootdPostCtx.instructions.includes('高质感博主 OOTD 实拍规范'));
});

test('服务层端到端：场景写真持久化所选去 AI 感 Skill，图文工坊切换 Skill 重绘时自动重算提示词', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-realism-svc-'));
  const storePath = path.join(tmpDir, 'store.json');
  try {
    const persona = makeTestPersona('realistic-film');
    mutateStore((s) => {
      s.personas.push(persona);
    }, storePath);

    let capturedPhotoRealismId: string | undefined;
    const shootResult = await createAndGeneratePhotoShoot(
      {
        personaId: persona.id,
        sceneId: 'cafe-work',
        platformId: 'xiaohongshu',
        aspectRatio: '3:4',
        batchCount: 1,
        realismSkillId: 'iphone-friend-snap',
      },
      {
        customStorePath: storePath,
        settingsOverride: FAKE_SETTINGS,
        planPromptFn: async (params) => {
          capturedPhotoRealismId = params.realismSkillId;
          return {
            directorSummary: 'iPhone 朋友视角咖啡馆抓拍',
            imagePrompt: '朋友持 iPhone 随手抓拍窗边喝咖啡瞬间，深景深无虚化',
          };
        },
        generateImageFn: async () => ({
          imageUrl: '/media/test-snap-1.png',
          modelLabel: 'mock-img',
          aspectRatio: '3:4',
        }),
      }
    );

    assert.equal(capturedPhotoRealismId, 'iphone-friend-snap');
    assert.equal(shootResult.shoot.realismSkillId, 'iphone-friend-snap');
    assert.equal(shootResult.shoot.realismSkillName, 'iPhone 抓拍');

    const safeShoot = sanitizePhotoShootForClient(shootResult.shoot);
    assert.equal(safeShoot.realismSkillId, 'iphone-friend-snap');
    assert.equal(safeShoot.realismSkillName, 'iPhone 抓拍');
    assert.equal('directorPrompt' in safeShoot, false, '脱敏投影严禁透传 directorPrompt');

    // 图文工坊：先用默认 Skill 策划，再切换为 single-moment-director 重绘底图，验证触发重新写词
    let capturedPostPlanRealismId: string | undefined;
    const plannedPost = await createPlannedIpPost(
      {
        personaId: persona.id,
        platformId: 'xiaohongshu',
        topic: '极简办公桌改造',
        slideCount: 1,
        aspectRatio: '3:4',
      },
      {
        customStorePath: storePath,
        settingsOverride: FAKE_SETTINGS,
        planPostFn: async (params) => {
          capturedPostPlanRealismId = params.realismSkillId;
          return {
            title: '极简办公桌 3 个细节',
            titleOptions: ['极简办公桌 3 个细节'],
            body: '正文内容',
            hashtags: ['极简办公'],
            spokenScript: '口播脚本',
            slides: [
              {
                id: 'slide-1',
                index: 0,
                role: 'cover',
                sceneId: 'desk-knowledge',
                visualBrief: '书桌前自然光整理笔记',
                imagePrompt: '旧的默认提示词',
                generationStatus: 'idle',
                overlayTemplate: 'xhs-bold',
                overlayTheme: 'obsidian-gold',
                overlayPosition: 'top',
                overlayBadge: '01',
                overlayHeadline: '极简办公桌',
                overlaySubline: '3 个立竿见影的细节',
                overlayFontScale: 1,
              },
            ],
          };
        },
      }
    );

    assert.equal(capturedPostPlanRealismId, 'de-slop-candid');
    assert.equal(plannedPost.realismSkillId, 'de-slop-candid');
    assert.equal(plannedPost.realismSkillName, 'De-Slop 实拍');

    let replannedWithRealismId: string | undefined;
    let promptSentToImageModel = '';
    const genRes = await generateIpPostSlideImages(
      {
        postId: plannedPost.id,
        slideIds: ['slide-1'],
        realismSkillId: 'single-moment-director',
      },
      {
        customStorePath: storePath,
        settingsOverride: FAKE_SETTINGS,
        planSlidePromptFn: async (params) => {
          replannedWithRealismId = params.realismSkillId;
          return {
            directorSummary: '导演瞬间重算提示词',
            imagePrompt: '上午十点斜阳洒在木桌，刚翻开笔记本停住抬头的单一瞬间',
          };
        },
        generateImageFn: async (params) => {
          promptSentToImageModel = params.prompt;
          return {
            imageUrl: '/media/test-post-slide-1.png',
            modelLabel: 'mock-img',
            aspectRatio: '3:4',
          };
        },
      }
    );

    assert.equal(
      replannedWithRealismId,
      'single-moment-director',
      '切换去 AI 感 Skill 后生成配图必须按新 Skill 重算提示词'
    );
    assert.ok(promptSentToImageModel.includes('单一瞬间'));
    assert.equal(genRes.post.realismSkillId, 'single-moment-director');
    assert.equal(genRes.post.realismSkillName, '导演瞬间');

    const safePost = sanitizeIpPostForClient(genRes.post);
    assert.equal(safePost.realismSkillId, 'single-moment-director');
    assert.equal(safePost.realismSkillName, '导演瞬间');
    assert.equal(
      JSON.stringify(safePost).includes('单一瞬间'),
      false,
      '图文脱敏投影严禁泄露底层 imagePrompt'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
