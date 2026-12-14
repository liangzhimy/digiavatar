import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { loadStageVisionQaRubric } from '../agents/stageVisionQa.js';
import { resolveActiveVideoSkillId } from '../agents/videoDirectorAgent.js';
import { BillingService } from '../billing/billingStore.js';
import { sanitizeAvatarStageForClient } from '../index.js';
import { MEDIA_DIR, PROJECT_ROOT } from '../paths.js';
import {
  computeSkillAndOverlayContentSignature,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import {
  createPersonaEntity,
  getEffectiveSettings,
  mutateStore,
  saveStore,
} from '../store.js';
import {
  addAvatarStageScene,
  createAvatarStage,
  generateSceneAnchorImage,
  getAvatarStageById,
  MAX_STAGE_CLIP_CANDIDATES,
  recoverOrphanAvatarStageJobs,
  selectAvatarStageClipCandidate,
  startAvatarStageClipGeneration,
  updateAvatarStageScene,
} from '../video/avatarStageService.js';
import { resolveFfmpegBin, resolveFfprobeBin } from '../video/frameExtractor.js';
import {
  polishSeamlessVideoClip,
  resolveLocalMediaFilePath,
} from '../video/mediaPipeline.js';

const execFileAsync = promisify(execFile);

function createTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-stage-quality-'));
  const storePath = path.join(dir, 'store.json');
  const billingPath = path.join(dir, 'billing.json');
  const persona = createPersonaEntity({
    name: '林雾眠',
    initialImageUrl: '/media/test-face-lock.png',
    profile: {
      gender: 'female',
      visualStyle: { category: 'realistic', presetId: 'realistic-film' },
    },
  });
  saveStore(
    {
      version: 1,
      personas: [persona],
      videoClips: [],
      avatarStages: [],
      favoriteYoliokuIds: [],
      settings: {},
      updatedAt: new Date().toISOString(),
    },
    storePath
  );
  const billing = new BillingService(billingPath);
  const reg = billing.registerOrLogin({
    username: `qtest_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    password: 'password123',
    mode: 'register',
    agreedCopyright: true,
  });
  assert.equal(reg.ok, true);
  if (!reg.ok) throw new Error('注册测试账号失败');
  billing.refundCredit(reg.user.id, 100, '测试初始化积分');
  return { dir, storePath, billing, userId: reg.user.id, personaId: persona.id };
}

test('孤儿任务自动恢复：恢复 generating 片段与锚点状态、兼容旧数据并精确退还积分', () => {
  const { dir, storePath, billing, userId, personaId } = createTempEnv();
  try {
    const stage = createAvatarStage({ personaId }, storePath);
    const clipNoVideo = stage.clips[0]!;
    const clipWithVideo = stage.clips[1]!;
    const clipLegacy = stage.clips[2]!;
    const sceneWithAnchor = stage.scenes[0]!;
    const sceneNoAnchor = stage.scenes[1]!;

    // 先模拟扣费
    const debit1 = billing.consumeCredit(userId, 5, '模拟孤儿任务1');
    const debit2 = billing.consumeCredit(userId, 8, '模拟孤儿任务2');
    assert.equal(debit1.ok, true);
    assert.equal(debit2.ok, true);
    const balanceBeforeRecovery = billing.getOrDefaultUser(userId).creditsRemaining;

    mutateStore((s) => {
      const st = s.avatarStages!.find((x) => x.id === stage.id)!;
      const c1 = st.clips.find((c) => c.id === clipNoVideo.id)!;
      c1.generationStatus = 'generating';
      c1.generationProgressStage = '渲染中…';
      c1.pendingJobUserId = userId;
      c1.pendingJobCredits = 5;

      const c2 = st.clips.find((c) => c.id === clipWithVideo.id)!;
      c2.videoUrl = '/media/existing-prev.mp4';
      c2.generationStatus = 'generating';
      c2.pendingJobUserId = userId;
      c2.pendingJobCredits = 8;

      // 兼容旧数据：无 pendingJobUserId / pendingJobCredits 字段
      const c3 = st.clips.find((c) => c.id === clipLegacy.id)!;
      c3.generationStatus = 'generating';

      st.scenes.find((sc) => sc.id === sceneWithAnchor.id)!.anchorStatus = 'generating';
      st.scenes.find((sc) => sc.id === sceneNoAnchor.id)!.anchorStatus = 'generating';
    }, storePath);

    const res = recoverOrphanAvatarStageJobs(storePath, billing);
    assert.equal(res.recoveredClips, 3);
    assert.equal(res.recoveredScenes, 2);
    assert.equal(res.refundedCredits, 13);

    const balanceAfter = billing.getOrDefaultUser(userId).creditsRemaining;
    assert.equal(balanceAfter, balanceBeforeRecovery + 13, '应精确退还 5 + 8 = 13 积分');

    const latest = getAvatarStageById(stage.id, storePath)!;
    const r1 = latest.clips.find((c) => c.id === clipNoVideo.id)!;
    const r2 = latest.clips.find((c) => c.id === clipWithVideo.id)!;
    const r3 = latest.clips.find((c) => c.id === clipLegacy.id)!;
    assert.equal(r1.generationStatus, 'error');
    assert.equal(
      r1.generationError,
      '服务重启中断了上次渲染，已自动恢复并退还积分，可重新生成'
    );
    assert.equal(r1.pendingJobUserId, undefined);
    assert.equal(r1.pendingJobCredits, undefined);

    assert.equal(r2.generationStatus, 'ready', '已有旧 videoUrl 的孤儿任务应回退 ready');
    assert.equal(r2.pendingJobCredits, undefined);

    assert.equal(r3.generationStatus, 'error', '无退费字段的旧数据孤儿任务应安全恢复');

    assert.equal(
      latest.scenes.find((sc) => sc.id === sceneWithAnchor.id)?.anchorStatus,
      'ready'
    );
    assert.equal(
      latest.scenes.find((sc) => sc.id === sceneNoAnchor.id)?.anchorStatus,
      'idle'
    );

    // 幂等校验：二次执行不应重复退费
    const resAgain = recoverOrphanAvatarStageJobs(storePath, billing);
    assert.equal(resAgain.recoveredClips, 0);
    assert.equal(resAgain.refundedCredits, 0);
    assert.equal(billing.getOrDefaultUser(userId).creditsRemaining, balanceAfter);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('多版本候选历史：追加到顶部、8条上限裁剪、一键切换回滚与前端脱敏防泄露', async () => {
  const { dir, storePath, billing, userId, personaId } = createTempEnv();
  const createdMedia: string[] = [];
  try {
    await fs.promises.mkdir(MEDIA_DIR, { recursive: true });
    const anchorName = `test-cand-anchor-${Date.now()}.png`;
    const anchorPath = path.join(MEDIA_DIR, anchorName);
    createdMedia.push(anchorPath);
    await sharp({
      create: { width: 320, height: 560, channels: 3, background: { r: 210, g: 185, b: 165 } },
    })
      .png()
      .toFile(anchorPath);

    let stage = createAvatarStage({ personaId }, storePath);
    const mainScene = stage.scenes[0]!;
    stage = updateAvatarStageScene(
      stage.id,
      mainScene.id,
      { anchorImageUrl: `/media/${anchorName}`, anchorSource: 'generated' },
      storePath
    )!;

    const targetClip = stage.clips.find((c) => c.commandKey === 'heart')!;
    const settings = { ...getEffectiveSettings(), enableVisionQa: true };
    const skillId = resolveActiveVideoSkillId(settings);
    const sig = computeSkillAndOverlayContentSignature(skillId, {
      stage: 'video',
      scopes: ['generation', 'avatar-stage'],
      stylePresetId: stage.visualStyle?.presetId,
    });

    mutateStore((s) => {
      const target = s.avatarStages
        ?.find((x) => x.id === stage.id)
        ?.clips.find((c) => c.id === targetClip.id);
      if (target) {
        target.enginePrompt = '测试比心提示词';
        target.enginePromptHashSignature = sig;
        target.skillIdUsed = skillId;
        target.autoPolishEdges = false;
      }
    }, storePath);

    // 连续生成 10 个版本，验证自动保留最新 8 个
    for (let i = 1; i <= 10; i++) {
      const mockVideoUrl = `/media/nonexistent-mock-v${i}.mp4`;
      const res = await startAvatarStageClipGeneration({
        stageId: stage.id,
        clipId: targetClip.id,
        userId,
        settings,
        customStorePath: storePath,
        billing,
        awaitCompletion: true,
        renderer: {
          render: async () => ({
            videoUrl: mockVideoUrl,
            providerUsed: 'volcengine-seedance',
            modelUsed: 'dreamina-seedance-2-5-260628',
            resolutionUsed: '480p',
            durationSecUsed: 6,
          }),
        },
        qaRunner: async () => ({
          status: i === 9 ? 'warning' : 'pass',
          summary: i === 9 ? '中帧存在轻微闭眼' : '三帧审片通过',
          issues:
            i === 9
              ? [
                  {
                    category: '眼神表情',
                    severity: 'medium',
                    description: '中帧短暂闭眼偏长',
                    fixHint: '保持双眼自然睁开交流',
                  },
                ]
              : [],
          suggestedFixPrompt: i === 9 ? '机密重策建议：保持双眼清亮睁开' : undefined,
          checkedAt: new Date().toISOString(),
          rubricSource: 'video-avatar-stage-qa',
        }),
      });
      stage = res.stage;
    }

    // 等待异步 QA 写入完成
    await new Promise((r) => setTimeout(r, 80));

    const latest = getAvatarStageById(stage.id, storePath)!;
    const clip = latest.clips.find((c) => c.id === targetClip.id)!;
    assert.equal(
      clip.candidates?.length,
      MAX_STAGE_CLIP_CANDIDATES,
      '候选列表应裁剪至最多 8 个'
    );
    assert.equal(clip.candidates?.[0]?.videoUrl, '/media/nonexistent-mock-v10.mp4');
    assert.equal(clip.candidates?.[7]?.videoUrl, '/media/nonexistent-mock-v3.mp4');
    assert.equal(clip.selectedCandidateId, clip.candidates?.[0]?.id);
    assert.equal(clip.videoUrl, '/media/nonexistent-mock-v10.mp4');

    // 回滚到倒数第 2 个版本（mock-v9，带 warning QA）
    const v9Cand = clip.candidates!.find(
      (c) => c.videoUrl === '/media/nonexistent-mock-v9.mp4'
    )!;
    assert.ok(v9Cand);
    const rolled = selectAvatarStageClipCandidate(stage.id, targetClip.id, v9Cand.id, storePath)!;
    const rolledClip = rolled.clips.find((c) => c.id === targetClip.id)!;
    assert.equal(rolledClip.selectedCandidateId, v9Cand.id);
    assert.equal(rolledClip.videoUrl, '/media/nonexistent-mock-v9.mp4');
    assert.equal(rolledClip.qaReview?.status, 'warning');

    // 验证前端脱敏不泄露 suggestedFixPrompt / rubricSource / pendingJobCredits
    const safe = sanitizeAvatarStageForClient(rolled);
    const serialized = JSON.stringify(safe);
    assert.equal(serialized.includes('机密重策建议'), false, '严禁向前端泄露 suggestedFixPrompt');
    assert.equal(serialized.includes('video-avatar-stage-qa'), false, '严禁向前端泄露 rubricSource');
    assert.equal(serialized.includes('pendingJobUserId'), false);
    const safeClip = safe.clips.find((c) => c.id === targetClip.id)!;
    assert.equal(safeClip.qaReview?.hasAutoFix, true);
    assert.equal(safeClip.candidates.length, 8);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const fp of createdMedia) fs.rmSync(fp, { force: true });
  }
});

test('默认蓝图时长对齐 & 副场景生成锚点同时传入锁脸照与主场景锚点图', async () => {
  const { dir, storePath, personaId } = createTempEnv();
  try {
    let stage = createAvatarStage({ personaId }, storePath);
    const mainScene = stage.scenes[0]!;
    const studyScene = stage.scenes[1]!;

    // 主场景初始使用锁脸照兜底标记
    assert.equal(mainScene.anchorSource, 'persona_face');

    // 蓝图默认时长严格对齐 video-avatar-stage.md
    assert.equal(stage.clips.find((c) => c.commandKey === 'idle_main_a')?.durationSec, 8);
    assert.equal(stage.clips.find((c) => c.commandKey === 'idle_main_b')?.durationSec, 9);
    assert.equal(stage.clips.find((c) => c.commandKey === 'heart')?.durationSec, 6);
    assert.equal(stage.clips.find((c) => c.commandKey === 'to_study')?.durationSec, 7);
    assert.equal(stage.clips.find((c) => c.commandKey === 'to_main_studio')?.durationSec, 7);
    assert.equal(stage.clips.find((c) => c.commandKey === 'idle_study')?.durationSec, 8);
    assert.equal(stage.clips.find((c) => c.commandKey === 'heart_study')?.durationSec, 6);

    // 新增场景默认待机 8s、转场 7s
    stage = addAvatarStageScene(
      stage.id,
      { name: '日光花房', description: '暖阳玻璃花房' },
      storePath
    )!;
    const thirdScene = stage.scenes[2]!;
    const thirdIdle = stage.clips.find(
      (c) => c.sceneId === thirdScene.id && c.kind === 'idle_loop'
    );
    const toThird = stage.clips.find(
      (c) => c.targetSceneId === thirdScene.id && c.kind === 'scene_transition'
    );
    assert.equal(thirdIdle?.durationSec, 8);
    assert.equal(toThird?.durationSec, 7);

    // 先将主场景更新为已生成的真实直播间锚点图（不同于锁脸照）
    const primaryAnchorUrl = '/media/generated-main-studio-anchor.png';
    stage = updateAvatarStageScene(
      stage.id,
      mainScene.id,
      { anchorImageUrl: primaryAnchorUrl, anchorSource: 'generated' },
      storePath
    )!;

    // 为副场景（书房）生成锚点：必须同时传入 [锁脸照, 主场景锚点图]
    let capturedPromptPrimaryRef: string | undefined;
    let capturedImageRefs: string[] = [];
    let qaCalledWithPrimary: string | undefined;

    stage = await generateSceneAnchorImage({
      stageId: stage.id,
      sceneId: studyScene.id,
      settings: { ...getEffectiveSettings(), enableVisionQa: true },
      customStorePath: storePath,
      promptBuilder: async (p) => {
        capturedPromptPrimaryRef = p.primarySceneAnchorUrl;
        return { prompt: 'mock anchor prompt', overlayHash: 'abc' };
      },
      imageGenerator: async (p) => {
        capturedImageRefs = p.referenceUrls || [];
        return {
          imageUrl: '/media/generated-study-anchor.png',
          modelLabel: 'mock-image',
          aspectRatio: p.aspectRatio,
        };
      },
      qaRunner: async (p) => {
        qaCalledWithPrimary = p.primarySceneAnchorUrl;
        return {
          status: 'pass',
          summary: '跨场景穿搭与比例一致',
          issues: [],
          checkedAt: new Date().toISOString(),
          rubricSource: 'video-avatar-stage-qa',
        };
      },
    });

    assert.equal(capturedPromptPrimaryRef, primaryAnchorUrl);
    assert.deepEqual(capturedImageRefs, ['/media/test-face-lock.png', primaryAnchorUrl]);
    const updatedStudy = stage.scenes.find((s) => s.id === studyScene.id)!;
    assert.equal(updatedStudy.anchorSource, 'generated');
    assert.equal(updatedStudy.anchorStatus, 'ready');

    // 等待异步 QA 回写
    await new Promise((r) => setTimeout(r, 60));
    const afterQa = getAvatarStageById(stage.id, storePath)!;
    assert.equal(qaCalledWithPrimary, primaryAnchorUrl);
    assert.equal(afterQa.scenes.find((s) => s.id === studyScene.id)?.qaReview?.status, 'pass');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('mediaPipeline: polishSeamlessVideoClip 对带音轨视频执行 loudnorm 响度归一化并输出 44.1kHz 立体声', async () => {
  const createdMedia: string[] = [];
  try {
    await fs.promises.mkdir(MEDIA_DIR, { recursive: true });
    const ffmpeg = await resolveFfmpegBin();
    const ffprobe = await resolveFfprobeBin();
    const srcName = `test-loudnorm-src-${Date.now()}.mp4`;
    const srcPath = path.join(MEDIA_DIR, srcName);
    createdMedia.push(srcPath);

    // 合成一条 2 秒带 440Hz 正弦波音轨的测试视频
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x88aacc:s=360x640:r=24:d=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-shortest',
        srcPath,
      ],
      { timeout: 30_000 }
    );

    const polished = await polishSeamlessVideoClip({
      videoUrl: `/media/${srcName}`,
    });
    const outPath = resolveLocalMediaFilePath(polished.videoUrl);
    assert.ok(outPath);
    createdMedia.push(outPath!);
    assert.equal(fs.existsSync(outPath!), true);
    assert.ok(polished.durationSec >= 1.8 && polished.durationSec <= 2.3);

    if (ffprobe) {
      const { stdout } = await execFileAsync(
        ffprobe,
        [
          '-v',
          'error',
          '-select_streams',
          'a:0',
          '-show_entries',
          'stream=sample_rate,channels,codec_name',
          '-of',
          'csv=p=0',
          outPath!,
        ],
        { timeout: 6_000 }
      );
      assert.ok(stdout.includes('aac'), `应输出 AAC 音频，实际: ${stdout}`);
      assert.ok(stdout.includes('44100'), `loudnorm 后应重采样回 44100Hz，实际: ${stdout}`);
      assert.ok(stdout.includes('2'), `应输出立体声双声道，实际: ${stdout}`);
    }
  } finally {
    for (const fp of createdMedia) fs.rmSync(fp, { force: true });
  }
});

test('Skill-First 审片外带规范：video-avatar-stage-qa.md 动态扫描、scope 隔离与热更新哈希联动', () => {
  const rubric = loadStageVisionQaRubric();
  assert.ok(
    rubric.overlayIds.includes('video-avatar-stage-qa'),
    '应动态扫描到 video-avatar-stage-qa.md'
  );
  assert.ok(rubric.text.includes('闭眼'), '审片规范正文应从磁盘动态读取');

  // 确认不会污染常规视频生成 scope
  const genOverlays = scanDiskOverlays({
    stage: 'video',
    scopes: ['generation', 'avatar-stage'],
  });
  assert.equal(
    genOverlays.some((o) => o.id === 'video-avatar-stage-qa'),
    false,
    '审片规范仅限 avatar-stage-qa scope，不应混入生视频提示词'
  );

  // 验证热替换 .md 即刻改变 contentHash
  const tmpOvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-stage-qa-ov-'));
  try {
    const ovFile = path.join(tmpOvDir, 'custom-stage-qa.md');
    fs.writeFileSync(
      ovFile,
      '---\nid: custom-stage-qa\nname: 自定义审片\nstage: video\nscope: avatar-stage-qa\nappliesTo: ["*"]\nenabled: true\n---\n规则版本 1',
      'utf8'
    );
    const r1 = loadStageVisionQaRubric(tmpOvDir);
    fs.writeFileSync(
      ovFile,
      '---\nid: custom-stage-qa\nname: 自定义审片\nstage: video\nscope: avatar-stage-qa\nappliesTo: ["*"]\nenabled: true\n---\n规则版本 2 增强检查',
      'utf8'
    );
    const r2 = loadStageVisionQaRubric(tmpOvDir);
    assert.notEqual(r1.contentHash, r2.contentHash);
    assert.ok(r2.text.includes('增强检查'));
  } finally {
    fs.rmSync(tmpOvDir, { recursive: true, force: true });
  }

  // 验证 videoDirectorAgent.ts 已移除与 character-stage-anchor.md 冲突的“正面平视”硬编码
  const directorSrc = fs.readFileSync(
    path.join(PROJECT_ROOT, 'server', 'agents', 'videoDirectorAgent.ts'),
    'utf8'
  );
  assert.equal(
    directorSrc.includes('正面平视'),
    false,
    'buildSceneAnchorImagePrompt 不应硬编码与 character-stage-anchor.md 冲突的「正面平视」'
  );
});
