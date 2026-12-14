import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { MEDIA_DIR } from '../paths.js';
import { createPersonaEntity, getEffectiveSettings, mutateStore } from '../store.js';
import {
  getStageActionTemplateById,
  listPublicStageActionTemplates,
  scanStageActionTemplates,
} from '../skills/skillRegistry.js';
import {
  addAvatarStageScene,
  addClipFromStageTemplate,
  cloneAvatarStageToPersona,
  createAvatarStage,
  generateSceneAnchorImage,
  getPersonaTurnaroundImageUrl,
  updateAvatarStageScene,
} from '../video/avatarStageService.js';
import { sanitizeAvatarStageForClient } from '../index.js';
import { resolveFfmpegBin } from '../video/frameExtractor.js';
import {
  analyzeClipSeamQuality,
  synthesizeSeamlessPreviewClip,
} from '../video/mediaPipeline.js';

const execFileAsync = promisify(execFile);

function makeTempStore(): { storePath: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-reusable-'));
  return {
    storePath: path.join(dir, 'store.json'),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('热插拔动作模板库：零文件名白名单动态扫描 + 严格脱敏不泄露路径与哈希', () => {
  const builtin = scanStageActionTemplates();
  assert.ok(builtin.length >= 10, `应内置至少 10 个动作模板，当前为 ${builtin.length}`);
  const cats = new Set(builtin.map((t) => t.category));
  assert.equal(cats.has('general'), true);
  assert.equal(cats.has('ecommerce'), true);
  assert.equal(cats.has('fashion-full'), true);
  assert.equal(cats.has('knowledge'), true);
  assert.equal(cats.has('transition'), true);

  const pub = listPublicStageActionTemplates();
  assert.equal(pub.length, builtin.length);
  for (const item of pub as unknown as Array<Record<string, unknown>>) {
    assert.equal('filePath' in item, false, '公开动作模板目录严禁泄露 filePath');
    assert.equal('contentHash' in item, false, '公开动作模板目录严禁泄露 contentHash');
    assert.equal('directorNotes' in item, false, '公开动作模板目录严禁泄露 directorNotes');
  }

  // 零改代码热插拔验证
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-tpl-hotplug-'));
  try {
    const customFile = path.join(tmpDir, 'custom-bow-thanks.md');
    fs.writeFileSync(
      customFile,
      [
        '---',
        'id: tpl-custom-bow',
        'name: 全身致谢 · 优雅微鞠躬',
        'category: fashion-full',
        'kind: action_clip',
        'commandKey: bow_thanks',
        'commandLabel: 优雅致谢',
        'durationSec: 6',
        'recommendedFramings: ["standing-full"]',
        'tags: ["致谢", "全身"]',
        'order: 5',
        '---',
        '全身站姿下微笑轻颔首致谢，双脚稳踩地面，随后柔和回到起始站姿。',
      ].join('\n'),
      'utf8'
    );

    const discovered = scanStageActionTemplates(tmpDir);
    assert.equal(discovered.length, 1);
    assert.equal(discovered[0]?.id, 'tpl-custom-bow');
    assert.equal(discovered[0]?.commandKey, 'bow_thanks');
    assert.deepEqual(discovered[0]?.recommendedFramings, ['standing-full']);

    const hit = getStageActionTemplateById('tpl-custom-bow', tmpDir);
    assert.ok(hit, '新拖入的 .md 模板必须零改代码直接可按 ID 查询');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('指定背景图 + 全身站播景别三图融图锚点 & 模板插片 & 跨人物一键克隆复用', async () => {
  const { storePath, cleanup } = makeTempStore();
  try {
    const personaA = createPersonaEntity({
      name: '林知夏',
      tagline: '温暖质感带货与知识主播',
      roleBadge: '带货主播',
      initialImageUrl: '/media/test-face-lin.png',
    });
    const personaB = createPersonaEntity({
      name: '顾行舟',
      tagline: '理性科技与数码男主播',
      roleBadge: '知识讲师',
      initialImageUrl: '/media/test-face-gu.png',
    });
    mutateStore((s) => {
      s.personas.push(personaA, personaB);
    }, storePath);

    const stageA = createAvatarStage(
      { personaId: personaA.id, resolution: '720p', aspectRatio: '9:16' },
      storePath
    );
    const primaryScene = stageA.scenes[0]!;
    // 先为主场景设置独立锚点图
    updateAvatarStageScene(
      stageA.id,
      primaryScene.id,
      { anchorImageUrl: '/media/test-main-anchor-lin.png', anchorSource: 'generated' },
      storePath
    );

    // 新增全身站播场景并指定真实背景空景图
    const withFullScene = addAvatarStageScene(
      stageA.id,
      {
        name: '全身穿搭展厅',
        description: '真实法式木地板穿搭试衣间，全身镜与柔和落地窗光',
        framingPreset: 'standing-full',
        backgroundRefUrl: '/media/test-real-showroom-bg.jpg',
      },
      storePath
    );
    assert.ok(withFullScene);
    const fullScene = withFullScene.scenes.find((s) => s.name === '全身穿搭展厅');
    assert.ok(fullScene);
    assert.equal(fullScene.framingPreset, 'standing-full');
    assert.equal(fullScene.backgroundRefUrl, '/media/test-real-showroom-bg.jpg');

    // 验证生成全身锚点图时同时传入 [锁脸照, 主场景穿搭锚点, 指定背景空景图] 与 framingPreset
    const captured: { framingPreset?: string; backgroundRefUrl?: string } = {};
    let capturedRefUrls: string[] = [];
    const afterAnchorGen = await generateSceneAnchorImage({
      stageId: stageA.id,
      sceneId: fullScene.id,
      customStorePath: storePath,
      settings: { ...getEffectiveSettings(), enableVisionQa: false },
      promptBuilder: async (p) => {
        captured.framingPreset = p.framingPreset;
        captured.backgroundRefUrl = p.backgroundRefUrl;
        return { prompt: 'mock fused full-body anchor prompt', overlayHash: 'mockhash' };
      },
      imageGenerator: async (req) => {
        capturedRefUrls = req.referenceUrls || [];
        return {
          imageUrl: '/media/test-fused-fullbody-anchor.png',
          modelLabel: 'mock-img',
          aspectRatio: req.aspectRatio,
        };
      },
    });
    assert.equal(captured.framingPreset, 'standing-full');
    assert.equal(captured.backgroundRefUrl, '/media/test-real-showroom-bg.jpg');
    assert.deepEqual(capturedRefUrls, [
      '/media/test-face-lin.png',
      '/media/test-main-anchor-lin.png',
      '/media/test-real-showroom-bg.jpg',
    ]);
    assert.equal(
      afterAnchorGen.scenes.find((s) => s.id === fullScene.id)?.anchorImageUrl,
      '/media/test-fused-fullbody-anchor.png'
    );

    // 从热插拔动作库添加「360° 全身转身」与「桌前半身切全身转场」，并验证重名 commandKey 自动去重
    const added1 = addClipFromStageTemplate({
      stageId: stageA.id,
      templateId: 'tpl-action-fullbody-turn',
      sceneId: fullScene.id,
      customStorePath: storePath,
    });
    assert.equal(added1.clip.commandKey, 'fullbody_turn');
    assert.equal(added1.clip.sceneId, fullScene.id);

    const added2 = addClipFromStageTemplate({
      stageId: stageA.id,
      templateId: 'tpl-action-fullbody-turn',
      sceneId: fullScene.id,
      customStorePath: storePath,
    });
    assert.equal(added2.clip.commandKey, 'fullbody_turn_2', '重复添加同模板必须自动去重 commandKey');

    const addedTransition = addClipFromStageTemplate({
      stageId: stageA.id,
      templateId: 'tpl-transition-standup-fullbody',
      sceneId: primaryScene.id,
      targetSceneId: fullScene.id,
      customStorePath: storePath,
    });
    assert.equal(addedTransition.clip.kind, 'scene_transition');
    assert.equal(addedTransition.clip.sceneId, primaryScene.id);
    assert.equal(addedTransition.clip.targetSceneId, fullScene.id);

    // 一键跨人物克隆整套主播台到顾行舟
    const cloned = cloneAvatarStageToPersona({
      sourceStageId: stageA.id,
      targetPersonaId: personaB.id,
      copyBackgroundRefs: true,
      customStorePath: storePath,
    });
    assert.equal(cloned.personaId, personaB.id);
    assert.equal(cloned.personaName, '顾行舟');
    assert.equal(cloned.scenes.length, addedTransition.stage.scenes.length);
    assert.equal(cloned.clips.length, addedTransition.stage.clips.length);

    const clonedFullScene = cloned.scenes.find((s) => s.name === '全身穿搭展厅');
    assert.ok(clonedFullScene);
    assert.equal(clonedFullScene.framingPreset, 'standing-full');
    assert.equal(clonedFullScene.backgroundRefUrl, '/media/test-real-showroom-bg.jpg');
    assert.notEqual(clonedFullScene.id, fullScene.id, '克隆场景必须分配全新 sceneId');

    // 验证所有克隆片段的 sceneId / targetSceneId 均精准重映射到新场景，且不串播源人物旧视频
    const clonedSceneIds = new Set(cloned.scenes.map((s) => s.id));
    for (const c of cloned.clips) {
      assert.equal(clonedSceneIds.has(c.sceneId), true);
      if (c.targetSceneId) {
        assert.equal(clonedSceneIds.has(c.targetSceneId), true);
      }
      assert.equal(c.videoUrl, undefined, '克隆给新人物后不得残留源人物旧视频');
      assert.equal(c.generationStatus, 'idle');
    }
    const clonedTurn = cloned.clips.find((c) => c.commandKey === 'fullbody_turn');
    assert.equal(clonedTurn?.sceneId, clonedFullScene.id);
    const clonedStandup = cloned.clips.find((c) => c.commandKey === 'to_fullbody');
    assert.equal(clonedStandup?.targetSceneId, clonedFullScene.id);
  } finally {
    cleanup();
  }
});

test('全分辨率像素位移自动门禁：精准通过 0px 零跳帧视频并自动拦截 8px 位移跳变', async () => {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  const createdFiles: string[] = [];
  const cleanupFiles = () => {
    for (const f of createdFiles) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  };

  try {
    // 生成带清晰高对比几何条纹的测试锚点图（便于精确检测像素垂直位移）
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640">
      <rect width="360" height="640" fill="#f3ede4"/>
      <rect x="30" y="60" width="300" height="24" fill="#2c3e50"/>
      <rect x="60" y="120" width="240" height="18" fill="#c0392b"/>
      <circle cx="180" cy="310" r="65" fill="#d9a066"/>
      <rect x="40" y="520" width="280" height="26" fill="#27ae60"/>
      <rect x="70" y="575" width="220" height="18" fill="#34495e"/>
    </svg>`;
    const anchorName = `test-seam-gate-anchor-${Date.now()}.png`;
    const anchorPath = path.join(MEDIA_DIR, anchorName);
    await sharp(Buffer.from(svg)).png().toFile(anchorPath);
    createdFiles.push(anchorPath);
    const anchorUrl = `/media/${anchorName}`;

    // 1) 正向样本：首尾完全对齐的无缝视频应回报 0px 位移与 high PSNR
    const goodClip = await synthesizeSeamlessPreviewClip({
      startAnchorUrl: anchorUrl,
      endAnchorUrl: anchorUrl,
      kind: 'idle_loop',
      durationSec: 2,
      aspectRatio: '9:16',
    });
    createdFiles.push(path.join(MEDIA_DIR, path.basename(goodClip.videoUrl)));
    if (goodClip.coverImageUrl) {
      createdFiles.push(path.join(MEDIA_DIR, path.basename(goodClip.coverImageUrl)));
    }

    const goodReport = await analyzeClipSeamQuality({
      videoUrl: goodClip.videoUrl,
      expectedStartAnchorUrl: anchorUrl,
      expectedEndAnchorUrl: anchorUrl,
    });
    assert.equal(goodReport.grade, 'seamless');
    assert.ok((goodReport.maxPixelShiftPx ?? 99) <= 1, `对齐样本位移应 <=1px，实际 ${goodReport.maxPixelShiftPx}`);
    assert.ok((goodReport.fullResPsnrDb ?? 0) >= 30, `对齐样本 PSNR 应 >=30dB，实际 ${goodReport.fullResPsnrDb}`);

    // 2) 负向样本：构造尾帧垂直下移 8px 的跳变视频，验证门禁自动捕获并标黄牌 noticeable
    const shiftedAnchorName = `test-seam-gate-shifted-${Date.now()}.png`;
    const shiftedPath = path.join(MEDIA_DIR, shiftedAnchorName);
    const shiftedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="360" height="640">
      <rect width="360" height="640" fill="#f3ede4"/>
      <g transform="translate(0, 8)">
        <rect x="30" y="60" width="300" height="24" fill="#2c3e50"/>
        <rect x="60" y="120" width="240" height="18" fill="#c0392b"/>
        <circle cx="180" cy="310" r="65" fill="#d9a066"/>
        <rect x="40" y="520" width="280" height="26" fill="#27ae60"/>
        <rect x="70" y="575" width="220" height="18" fill="#34495e"/>
      </g>
    </svg>`;
    await sharp(Buffer.from(shiftedSvg)).png().toFile(shiftedPath);
    createdFiles.push(shiftedPath);

    const ffmpeg = await resolveFfmpegBin();
    const badVidName = `test-seam-gate-bad-${Date.now()}.mp4`;
    const badVidPath = path.join(MEDIA_DIR, badVidName);
    createdFiles.push(badVidPath);
    await execFileAsync(ffmpeg, [
      '-y',
      '-loop',
      '1',
      '-t',
      '1',
      '-i',
      anchorPath,
      '-loop',
      '1',
      '-t',
      '1',
      '-i',
      shiftedPath,
      '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1:a=0,fps=24,format=yuv420p[v]',
      '-map',
      '[v]',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '18',
      badVidPath,
    ]);

    const badReport = await analyzeClipSeamQuality({
      videoUrl: `/media/${badVidName}`,
      expectedStartAnchorUrl: anchorUrl,
      expectedEndAnchorUrl: anchorUrl,
    });
    assert.ok(
      (badReport.maxPixelShiftPx ?? 0) >= 6,
      `应准确检测到约 8px 垂直跳变，实际检测为 ${badReport.maxPixelShiftPx}px`
    );
    assert.equal(badReport.grade, 'noticeable', '检测到明显像素位移时必须降级为 noticeable 预警');
    assert.ok(badReport.note.includes('px'), '预警说明应包含实测像素位移数值');
  } finally {
    cleanupFiles();
  }
});

test('新建全身站播主播 + 客户端脱敏保留 framingPreset/backgroundRefUrl + 自动继承人物全身标准定妆照', async () => {
  const { storePath, cleanup } = makeTempStore();
  try {
    const persona = createPersonaEntity({
      name: '沈砚秋',
      tagline: '古风红衣气质女主',
      roleBadge: '古风主播',
      initialImageUrl: '/media/test-face-shen.png',
    });
    // 模拟用户已为该人物生成并定稿 16:9 全身标准定妆照（三视图）
    const lookVariant = persona.variants.find((v) => !v.isFaceLockMaster);
    assert.ok(lookVariant);
    lookVariant.committedImageUrl = '/media/test-turnaround-shen-hanfu.png';
    lookVariant.generationStatus = 'ready';

    assert.equal(
      getPersonaTurnaroundImageUrl(persona),
      '/media/test-turnaround-shen-hanfu.png',
      '应正确识别人物已定稿的全身标准定妆照'
    );

    mutateStore((s) => {
      s.personas.push(persona);
    }, storePath);

    // 1) 新建主播时直接指定 standing-full 全身站播景别
    const stage = createAvatarStage(
      {
        personaId: persona.id,
        aspectRatio: '9:16',
        resolution: '480p',
        framingPreset: 'standing-full',
      },
      storePath
    );
    assert.equal(stage.scenes[0]?.framingPreset, 'standing-full');
    assert.equal(stage.scenes[1]?.framingPreset, 'standing-full');
    assert.equal(
      stage.clips[0]?.synopsis.includes('全身站播'),
      true,
      '全身站播新建主播的默认待机描述应为全身站姿'
    );

    // 2) 挂载指定背景图并验证 sanitizeAvatarStageForClient 不再丢弃 framingPreset 与 backgroundRefUrl
    const withBg = updateAvatarStageScene(
      stage.id,
      stage.scenes[0]!.id,
      {
        framingPreset: 'standing-full',
        backgroundRefUrl: '/media/test-custom-stage-bg.jpg',
      },
      storePath
    );
    assert.ok(withBg);
    const clientView = sanitizeAvatarStageForClient(withBg);
    assert.equal(
      clientView.scenes[0]?.framingPreset,
      'standing-full',
      'sanitizeAvatarStageForClient 必须保留 framingPreset 供前端下拉框回显'
    );
    assert.equal(
      clientView.scenes[0]?.backgroundRefUrl,
      '/media/test-custom-stage-bg.jpg',
      'sanitizeAvatarStageForClient 必须保留 backgroundRefUrl 供前端预览背景图'
    );

    // 3) 生成场景定妆照时必须自动把人物全身标准定妆照传入参考图、提示词构建器与视觉审片
    let capturedPromptTurnaround: string | undefined;
    let capturedRefUrls: string[] = [];
    let capturedQaParams: { turnaroundImageUrl?: string; framingPreset?: string } | null = null;
    let resolveQaDone!: () => void;
    const qaDone = new Promise<void>((resolve) => {
      resolveQaDone = resolve;
    });

    await generateSceneAnchorImage({
      stageId: stage.id,
      sceneId: stage.scenes[0]!.id,
      customStorePath: storePath,
      settings: { ...getEffectiveSettings(), enableVisionQa: true },
      promptBuilder: async (p) => {
        capturedPromptTurnaround = p.turnaroundImageUrl;
        return { prompt: 'mock standing-full with turnaround prompt', overlayHash: 'mockhash' };
      },
      imageGenerator: async (req) => {
        capturedRefUrls = req.referenceUrls || [];
        return {
          imageUrl: '/media/test-shen-fullbody-anchor.png',
          modelLabel: 'mock-img',
          aspectRatio: req.aspectRatio,
        };
      },
      qaRunner: async (qaP) => {
        capturedQaParams = {
          turnaroundImageUrl: qaP.turnaroundImageUrl,
          framingPreset: qaP.framingPreset,
        };
        resolveQaDone();
        return {
          status: 'pass',
          summary: '全身构图完整且延续红衣定妆造型',
          issues: [],
          checkedAt: new Date().toISOString(),
          rubricSource: 'video-avatar-stage-qa',
        };
      },
    });
    await qaDone;

    assert.equal(
      capturedPromptTurnaround,
      '/media/test-turnaround-shen-hanfu.png',
      'promptBuilder 必须收到人物全身标准定妆照'
    );
    assert.deepEqual(
      capturedRefUrls,
      [
        '/media/test-face-shen.png',
        '/media/test-turnaround-shen-hanfu.png',
        '/media/test-custom-stage-bg.jpg',
      ],
      '生图参考图顺序应为 [锁脸照, 人物全身定妆照, 指定背景图]'
    );
    assert.deepEqual(capturedQaParams, {
      turnaroundImageUrl: '/media/test-turnaround-shen-hanfu.png',
      framingPreset: 'standing-full',
    });
  } finally {
    cleanup();
  }
});
