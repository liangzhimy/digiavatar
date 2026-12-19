import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import {
  collectPhotoRealismQaRubrics,
  computeIpPostContentSignature,
  computePhotoShootContentSignature,
  getDefaultPhotoRealismSkill,
  listPublicPhotoRealismSkills,
  PHOTO_REALISM_NONE_ID,
  readPhotoRealismReferenceFile,
  resolvePhotoRealismSkill,
  resolvePhotoShootEffectiveFinish,
  scanAllSkills,
  scanPhotoRealismSkills,
} from '../skills/skillRegistry.js';
import {
  buildMultiShotPhotoDirectorContext,
  buildPhotoShootDirectorContext,
  buildPhotoShootQaContext,
} from '../agents/photoShootAgent.js';
import { createPhotoRealismShelfTools } from '../agents/skillShelfTools.js';
import { applyRealCaptureDegrade } from '../services/photoDegrade.js';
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

test('去 AI 感摄影 Skill 目录：内置 4 套顶级开源目录包 + 4 套经典单文件 Skill 自动扫描且不泄露正文', () => {
  const skills = scanPhotoRealismSkills();
  const ids = skills.map((s) => s.id);
  // 4 套新引入的顶级开源多文件目录包（旗舰去AI化 + 崩す破完美 + 手机自拍 + 原生真实测光）
  assert.ok(ids.includes('photorealistic-prompt'), '缺少旗舰 photorealistic-prompt 目录包');
  assert.ok(ids.includes('photoreal-realness'), '缺少 photoreal-realness 目录包');
  assert.ok(ids.includes('ugc-photo-prompts'), '缺少 ugc-photo-prompts 手机自拍目录包');
  assert.ok(ids.includes('real-light-image-prompts'), '缺少 real-light-image-prompts 真实测光目录包');
  // 保留原有 4 套经典单文件 Skill 向后兼容
  assert.ok(ids.includes('de-slop-candid'), '缺少经典 De-Slop 实拍 Skill');
  assert.ok(ids.includes('iphone-friend-snap'), '缺少 iPhone 朋友随手抓拍 Skill');
  assert.ok(ids.includes('pinterest-ootd-influencer'), '缺少高质感博主 OOTD Skill');
  assert.ok(ids.includes('single-moment-director'), '缺少单一瞬间摄影导演 Skill');

  const def = getDefaultPhotoRealismSkill();
  assert.equal(def?.id, 'photorealistic-prompt', '默认去 AI 感 Skill 应为旗舰 photorealistic-prompt');
  assert.equal(def?.packageFormat, 'directory');
  assert.ok((def?.availableSubfiles.length || 0) >= 4, '旗舰目录包应自动发现多份 references 子文档');
  assert.equal(def?.degradePreset, 'phone');

  const selfieSkill = resolvePhotoRealismSkill('ugc-photo-prompts');
  assert.equal(selfieSkill?.packageFormat, 'directory');
  assert.equal(selfieSkill?.shortLabel, '手机自拍');
  assert.ok(
    selfieSkill?.availableSubfiles.some((f) => f.includes('ugc-selfie-signals.md')),
    '手机自拍目录包应包含 ugc-selfie-signals.md 参考页'
  );

  // 不应被主 Skill 扫描器误当作角色/视频 Skill
  assert.equal(scanAllSkills().some((s) => s.id === 'photo-realism'), false);

  // 公开列表严禁泄露磁盘路径与规则正文
  const publicList = listPublicPhotoRealismSkills();
  assert.equal(publicList.length, skills.length);
  const serialized = JSON.stringify(publicList);
  assert.equal(serialized.includes('de-slop-candid.md'), false, '严禁泄露磁盘文件名');
  assert.equal(serialized.includes('SKILL.md'), false, '严禁泄露目录包文件路径');
  assert.equal(serialized.includes('禁用催生 AI 感的'), false, '严禁泄露提示词规则正文');
  assert.equal(serialized.includes('Standing negative prompt'), false, '严禁泄露开源目录包正文');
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

  // 1. 单镜写真默认自动加载旗舰目录包 photorealistic-prompt（渐进式披露：不把 references/* 全文塞进首轮 instructions）
  const defaultPhotoCtx = buildPhotoShootDirectorContext({
    persona: realPersona,
    sceneId: 'cafe-work',
    platformId: 'xiaohongshu',
    aspectRatio: '3:4',
    slots: [{ index: 1, kind: 'face_lock', label: '锁脸母版', imageUrl: '/media/face.png' }],
  });
  assert.equal(defaultPhotoCtx.realismSkillId, 'photorealistic-prompt');
  assert.ok(defaultPhotoCtx.loadedOverlays.includes('realism:photorealistic-prompt'));
  assert.match(defaultPhotoCtx.instructions, /远景不强调毛孔/);
  assert.match(defaultPhotoCtx.instructions, /杯底接触桌面/);
  assert.doesNotMatch(defaultPhotoCtx.instructions, /crisp true blacks/);
  assert.ok(defaultPhotoCtx.instructions.includes('Photorealistic Prompt'));
  assert.ok(defaultPhotoCtx.instructions.includes('read_realism_reference'));
  assert.ok(defaultPhotoCtx.instructions.includes('references/genres.md'));
  assert.equal(
    defaultPhotoCtx.instructions.includes('A casual phone photo a friend took'),
    false,
    '渐进式披露门禁：references/genres.md 正文严禁在首轮整篇硬塞进 instructions'
  );

  // 2. 切换到手机自拍目录包 ugc-photo-prompts
  const selfieCtx = buildPhotoShootDirectorContext({
    persona: realPersona,
    sceneId: 'cafe-work',
    platformId: 'xiaohongshu',
    aspectRatio: '9:16',
    realismSkillId: 'ugc-photo-prompts',
    slots: [{ index: 1, kind: 'face_lock', label: '锁脸母版', imageUrl: '/media/face.png' }],
  });
  assert.equal(selfieCtx.realismSkillId, 'ugc-photo-prompts');
  assert.equal(selfieCtx.realismSkillName, '手机自拍');
  assert.ok(selfieCtx.instructions.includes('UGC-Style Photo Prompts'));
  assert.ok(selfieCtx.instructions.includes('四大自拍子模式自动分流'));
  assert.ok(selfieCtx.instructions.includes('references/ugc-selfie-signals.md'));
  assert.equal(
    selfieCtx.instructions.includes('The tells of a phone photo'),
    false,
    '自拍目录包子文档必须按需翻阅，不得整包塞入首轮 instructions'
  );

  // 3. 多镜头写真切换到经典单文件 iphone-friend-snap
  const iphoneMultiCtx = buildMultiShotPhotoDirectorContext({
    persona: realPersona,
    ideaBrief: '周末去咖啡馆和旧书店闲逛',
    platformId: 'xiaohongshu',
    aspectRatio: '3:4',
    shotCount: 4,
    realismSkillId: 'iphone-friend-snap',
    slots: [{ index: 1, kind: 'face_lock', label: '锁脸母版', imageUrl: '/media/face.png' }],
  });
  assert.match(iphoneMultiCtx.instructions, /全身看重心与落脚点/);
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

  // 5. 图文工坊默认加载旗舰去 AI 感 Skill，且支持切换 pinterest-ootd-influencer
  const defaultPostCtx = buildIpPostPlannerContext({
    persona: realPersona,
    platformId: 'xiaohongshu',
    topic: '秋冬通勤显贵穿搭',
    slideCount: 3,
    aspectRatio: '3:4',
  });
  assert.equal(defaultPostCtx.realismSkillId, 'photorealistic-prompt');
  assert.ok(defaultPostCtx.instructions.includes('Photorealistic Prompt'));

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

    assert.equal(capturedPostPlanRealismId, 'photorealistic-prompt');
    assert.equal(plannedPost.realismSkillId, 'photorealistic-prompt');
    assert.equal(plannedPost.realismSkillName, '全流程去AI');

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


test('目录包热插拔 + 子文档/外带 Overlay 内容哈希联动 + 渐进式翻阅工具与 QA 缺陷清单自动接入', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-realism-pkg-'));
  try {
    const realismDir = path.join(tmpRoot, 'photo-realism');
    const pkgDir = path.join(realismDir, 'custom-street-pkg');
    const refsDir = path.join(pkgDir, 'references');
    const overlayDir = path.join(tmpRoot, 'overlays');
    fs.mkdirSync(refsDir, { recursive: true });
    fs.mkdirSync(overlayDir, { recursive: true });

    fs.writeFileSync(
      path.join(pkgDir, 'SKILL.md'),
      '---\nname: custom-street-pkg\ndescription: Custom raw street photo package\n---\n# Custom Street Pkg\nMain guidance.',
      'utf8'
    );
    const genresPath = path.join(refsDir, 'genres.md');
    fs.writeFileSync(genresPath, '# Street Genres v1\n28mm waist-level snap', 'utf8');
    const defectsPath = path.join(refsDir, 'defects.md');
    fs.writeFileSync(defectsPath, '# Street Defects\nCheck waxy skin and crooked text', 'utf8');

    const ovPath = path.join(overlayDir, 'photo-realism-custom-street.md');
    fs.writeFileSync(
      ovPath,
      [
        '---',
        'id: photo-realism-custom-street',
        'name: 自定义街头适配',
        'displayName: 街头纪实目录包',
        'shortLabel: 街头目录包',
        'tagline: 零白名单拖入自动生效',
        'order: 1',
        'isDefault: true',
        'degradePreset: film',
        'degradeStrength: 0.55',
        'stage: photo-realism',
        'scope: generation',
        'appliesTo: ["custom-street-pkg"]',
        'enabled: true',
        '---',
        '# 适配规则 v1',
      ].join('\n'),
      'utf8'
    );

    const skill = resolvePhotoRealismSkill('custom-street-pkg', realismDir, overlayDir);
    assert.ok(skill, '目录包必须零白名单自动识别');
    assert.equal(skill.packageFormat, 'directory');
    assert.equal(skill.shortLabel, '街头目录包');
    assert.equal(skill.degradePreset, 'film');
    assert.deepEqual(skill.availableSubfiles, ['references/defects.md', 'references/genres.md']);

    // 渐进式翻阅工具验证（仅暴露给目录包）
    const shelf = createPhotoRealismShelfTools(skill);
    assert.equal(shelf.tools.length, 1);
    const refContent = readPhotoRealismReferenceFile(skill, 'references/genres.md');
    assert.ok(refContent?.includes('28mm waist-level snap'));
    assert.equal(readPhotoRealismReferenceFile(skill, '../SKILL.md'), null, '必须拦截路径穿越');

    // Vision QA 自动发现 defects.md 并注入 rubricSource
    const qaRubrics = collectPhotoRealismQaRubrics(skill);
    assert.equal(qaRubrics.length, 1);
    assert.equal(qaRubrics[0]?.relPath, 'references/defects.md');
    const qaCtx = buildPhotoShootQaContext({
      sceneName: '夜街抓拍',
      aspectRatio: '9:16',
      hasFaceRef: true,
      hasProductRef: false,
      realismSkillId: 'custom-street-pkg',
      realismSkillDir: realismDir,
      overlayDir,
    });
    assert.ok(qaCtx.promptText.includes('Check waxy skin and crooked text'));
    assert.ok(qaCtx.rubricSource.includes('custom-street-pkg:references/defects.md'));

    // 修改子文档和外带 Overlay 均必须立即改变内容签名
    const sig1 = computePhotoShootContentSignature({
      sceneId: 'cafe-work',
      platformId: 'xiaohongshu',
      realismSkillId: 'custom-street-pkg',
      realismSkillDir: realismDir,
      overlayDir,
    });
    fs.writeFileSync(genresPath, '# Street Genres v2\n35mm candid snapshot', 'utf8');
    const sig2 = computePhotoShootContentSignature({
      sceneId: 'cafe-work',
      platformId: 'xiaohongshu',
      realismSkillId: 'custom-street-pkg',
      realismSkillDir: realismDir,
      overlayDir,
    });
    assert.notEqual(sig1, sig2, '修改目录包内 references/*.md 必须改变内容签名');

    fs.writeFileSync(
      ovPath,
      fs.readFileSync(ovPath, 'utf8').replace('适配规则 v1', '适配规则 v2'),
      'utf8'
    );
    const sig3 = computePhotoShootContentSignature({
      sceneId: 'cafe-work',
      platformId: 'xiaohongshu',
      realismSkillId: 'custom-street-pkg',
      realismSkillDir: realismDir,
      overlayDir,
    });
    assert.notEqual(sig2, sig3, '修改外带 photo-realism Overlay 必须改变内容签名');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('纯 Node sharp 物理真实相机微降质管线：尺寸保真、像素去光滑化生效且 off 模式零修改', async () => {
  const synthPng = await sharp({
    create: {
      width: 160,
      height: 240,
      channels: 3,
      background: { r: 210, g: 165, b: 145 },
    },
  })
    .png()
    .toBuffer();

  const offRes = await applyRealCaptureDegrade(synthPng, { preset: 'off', strength: 0.7 });
  assert.equal(offRes.applied, false);
  assert.equal(offRes.buffer.equals(synthPng), true);

  const phoneRes = await applyRealCaptureDegrade(synthPng, {
    preset: 'phone',
    strength: 0.65,
    seed: 42,
  });
  assert.equal(phoneRes.applied, true);
  assert.equal(phoneRes.buffer.equals(synthPng), false, '物理降质后像素缓冲区应有真实成像变化');
  const meta = await sharp(phoneRes.buffer).metadata();
  assert.equal(meta.width, 160);
  assert.equal(meta.height, 240);

  // 同种子可复现
  const phoneRes2 = await applyRealCaptureDegrade(synthPng, {
    preset: 'phone',
    strength: 0.65,
    seed: 42,
  });
  assert.equal(phoneRes.buffer.equals(phoneRes2.buffer), true, '同输入同种子降质结果应稳定可复现');

  // 无损通透度保护门禁：不得抬灰黑位、不得砍灰高光、不得把清晰棋盘格糊平
  const hiContrastPixels = Buffer.alloc(160 * 160 * 3);
  for (let y = 0; y < 160; y++) {
    for (let x = 0; x < 160; x++) {
      const idx = (y * 160 + x) * 3;
      const isWhite = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0;
      const v = isWhite ? 248 : 4;
      hiContrastPixels[idx] = v;
      hiContrastPixels[idx + 1] = v;
      hiContrastPixels[idx + 2] = v;
    }
  }
  const hiContrastPng = await sharp(hiContrastPixels, {
    raw: { width: 160, height: 160, channels: 3 },
  })
    .png()
    .toBuffer();
  const polishedHi = await applyRealCaptureDegrade(hiContrastPng, {
    preset: 'phone',
    strength: 0.6,
    seed: 99,
  });
  const stats = await sharp(polishedHi.buffer).stats();
  assert.ok((stats.channels[0]?.min ?? 255) <= 10, '无损真机收尾不得把纯黑底抬灰成灰雾');
  assert.ok((stats.channels[0]?.max ?? 0) >= 240, '无损真机收尾不得截断清亮高光');
  assert.ok((stats.channels[0]?.stdev ?? 0) >= 110, '无损真机收尾不得糊平原始光学反差与锐度');
});

test('服务端统一计算场景写真后处理方式（photoFinish 单源真相）+ structured_plan Overlay 内容哈希联动', () => {
  const pubSkills = listPublicPhotoRealismSkills();
  const flagship = pubSkills.find((s) => s.id === 'photorealistic-prompt');
  const ugc = pubSkills.find((s) => s.id === 'ugc-photo-prompts');
  assert.ok(flagship);
  assert.ok(ugc);

  // 场景写真下旗舰默认保留原图（off），但图文工坊原 degradePreset='phone' 保持不变
  assert.equal(flagship.degradePreset, 'phone', '图文工坊原行为不得改变');
  assert.equal(flagship.photoShootDegradePreset, 'off', '服务端应直接下发场景写真生效为 off');
  assert.equal(flagship.photoShootFinishMode, 'original');
  assert.equal(resolvePhotoShootEffectiveFinish(resolvePhotoRealismSkill('photorealistic-prompt')).mode, 'original');

  // 非旗舰且启用了微降质的包，场景写真仍按原预设下发
  assert.equal(ugc.photoShootFinishMode, ugc.degradePreset === 'off' ? 'original' : 'degrade');

  // structured_plan 策略与 ip-photo-shot-plan.md 正文修改必须触发内容签名更新
  const tmpOvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-shot-plan-ov-'));
  try {
    const spPath = path.join(tmpOvDir, 'ip-photo-shot-plan.md');
    fs.writeFileSync(
      spPath,
      '---\nid: ip-photo-shot-plan\nname: 计划规范\nstage: photo-shoot\nscope: shot-plan\nappliesTo: ["*"]\nenabled: true\n---\n规则 v1',
      'utf8'
    );
    const sigLegacy = computePhotoShootContentSignature({
      sceneId: 'cafe-work',
      directorStrategy: 'legacy',
      overlayDir: tmpOvDir,
    });
    const sigPlanV1 = computePhotoShootContentSignature({
      sceneId: 'cafe-work',
      directorStrategy: 'structured_plan',
      overlayDir: tmpOvDir,
    });
    fs.writeFileSync(spPath, fs.readFileSync(spPath, 'utf8').replace('v1', 'v2'), 'utf8');
    const sigPlanV2 = computePhotoShootContentSignature({
      sceneId: 'cafe-work',
      directorStrategy: 'structured_plan',
      overlayDir: tmpOvDir,
    });
    assert.notEqual(sigLegacy, sigPlanV1, '开启 structured_plan 必须改变内容签名');
    assert.notEqual(sigPlanV1, sigPlanV2, '编辑 ip-photo-shot-plan.md 必须触发签名更新');
  } finally {
    fs.rmSync(tmpOvDir, { recursive: true, force: true });
  }
});
