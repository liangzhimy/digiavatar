import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import sharp from 'sharp';
import {
  BillingService,
  getVideoGenerationCreditBreakdown,
  getVideoGenerationCreditCost,
  getVideoGenerationCreditCostForDuration,
} from '../billing/billingStore.js';
import { MEDIA_DIR } from '../paths.js';
import { computeSkillAndOverlayContentSignature } from '../skills/skillRegistry.js';
import {
  createPersonaEntity,
  getEffectiveSettings,
  mutateStore,
  saveStore,
} from '../store.js';
import { resolveActiveVideoSkillId } from '../agents/videoDirectorAgent.js';
import {
  addAvatarStageClip,
  createAvatarStage,
  getAvatarStageById,
  recoverOrphanAvatarStageJobs,
  updateAvatarStageScene,
} from '../video/avatarStageService.js';
import {
  resolveFfmpegBin,
  resolveFfprobeBin,
} from '../video/frameExtractor.js';
import { resolveLocalMediaFilePath } from '../video/mediaPipeline.js';
import {
  cancelStageBatch,
  cancelStageBatchItem,
  clampStageBatchConcurrency,
  estimateStageBatchGeneration,
  getStageBatchStatus,
  scanAndCleanOrphanStageMedia,
  startStageBatchGeneration,
  updateStageBatchConcurrency,
  uploadAvatarStageVoiceSample,
} from '../video/stageBatchQueue.js';
import {
  buildStageSequenceSrt,
  exportPackagedAvatarStageSequence,
  formatSrtTimestamp,
  resolveHighestResolution,
  saveStageBgmUpload,
  splitSpeechIntoSubtitleChunks,
} from '../video/stagePackagingPipeline.js';

const execFileAsync = promisify(execFile);

function createTempStageEnv(): {
  dir: string;
  storePath: string;
  personaId: string;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-stage-prod-'));
  const storePath = path.join(dir, 'store.json');
  const p = createPersonaEntity({
    name: '林雾',
    initialImageUrl: '/media/test-prod-face.png',
    profile: {
      gender: 'female',
      visualStyle: { category: 'realistic', presetId: 'realistic-film' },
    },
  });
  saveStore(
    {
      version: 1,
      personas: [p],
      videoClips: [],
      avatarStages: [],
      favoriteYoliokuIds: [],
      settings: {},
      updatedAt: new Date().toISOString(),
    },
    storePath
  );
  return { dir, storePath, personaId: p.id };
}

function createFakeWavDataUrl(durationBytes = 512): string {
  // 最小合法 RIFF/WAVE 头 + 静音 PCM 字节
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + durationBytes, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(durationBytes, 40);
  const body = Buffer.alloc(durationBytes, 0);
  const wav = Buffer.concat([header, body]);
  return `data:audio/wav;base64,${wav.toString('base64')}`;
}

test('按分辨率 × 时长分档计费：兼容旧接口并按阶梯精确折算积分', () => {
  // 保持原函数完全兼容
  assert.equal(getVideoGenerationCreditCost('480p'), 5);
  assert.equal(getVideoGenerationCreditCost('720p'), 10);
  assert.equal(getVideoGenerationCreditCost('1080p'), 20);

  // <=6s / 未传时长 -> 1x
  assert.equal(getVideoGenerationCreditCostForDuration('480p'), 5);
  assert.equal(getVideoGenerationCreditCostForDuration('480p', 4), 5);
  assert.equal(getVideoGenerationCreditCostForDuration('480p', 6), 5);
  assert.equal(getVideoGenerationCreditCostForDuration('720p', 5), 10);
  assert.equal(getVideoGenerationCreditCostForDuration('1080p', 6), 20);

  // 7~12s -> 1.5x 向上取整
  assert.equal(getVideoGenerationCreditCostForDuration('480p', 8), 8); // ceil(7.5) = 8
  assert.equal(getVideoGenerationCreditCostForDuration('720p', 10), 15);
  assert.equal(getVideoGenerationCreditCostForDuration('1080p', 12), 30);

  // 13~20s -> 2x
  assert.equal(getVideoGenerationCreditCostForDuration('480p', 15), 10);
  assert.equal(getVideoGenerationCreditCostForDuration('720p', 20), 20);
  assert.equal(getVideoGenerationCreditCostForDuration('1080p', 15), 40);

  // >20s -> 3x
  assert.equal(getVideoGenerationCreditCostForDuration('480p', 30), 15);
  assert.equal(getVideoGenerationCreditCostForDuration('720p', 25), 30);
  assert.equal(getVideoGenerationCreditCostForDuration('1080p', 30), 60);

  const bd = getVideoGenerationCreditBreakdown('720p', 15);
  assert.equal(bd.baseCost, 10);
  assert.equal(bd.multiplier, 2);
  assert.equal(bd.totalCost, 20);
  assert.match(bd.explanation, /720P/);
});

test('批量生产队列：积分预估、进度追踪、单段失败自动继续与取消剩余任务', async () => {
  const { dir, storePath, personaId } = createTempStageEnv();
  const billing = new BillingService(path.join(dir, 'billing.json'));
  const createdMediaFiles: string[] = [];

  try {
    const reg = billing.registerOrLogin({
      username: `batch_u_${Date.now()}`,
      password: 'password123',
      mode: 'register',
      agreedCopyright: true,
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;
    billing.refundCredit(reg.user.id, 200, '批量测试发券');

    // 创建真实测试锚点图 + 极短测试视频供 mock renderer 返回
    await fs.promises.mkdir(MEDIA_DIR, { recursive: true });
    const anchorName = `stage-test-batch-anchor-${Date.now()}.png`;
    const anchorPath = path.join(MEDIA_DIR, anchorName);
    createdMediaFiles.push(anchorPath);
    await sharp({
      create: { width: 240, height: 320, channels: 3, background: { r: 210, g: 185, b: 155 } },
    })
      .png()
      .toFile(anchorPath);

    const mockVidName = `stage-test-batch-src-${Date.now()}.mp4`;
    const mockVidPath = path.join(MEDIA_DIR, mockVidName);
    createdMediaFiles.push(mockVidPath);
    const ffmpeg = await resolveFfmpegBin();
    await execFileAsync(ffmpeg, [
      '-y',
      '-loop',
      '1',
      '-t',
      '1.5',
      '-i',
      anchorPath,
      '-f',
      'lavfi',
      '-t',
      '1.5',
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      mockVidPath,
    ]);

    let stage = createAvatarStage({ personaId, resolution: '480p' }, storePath);
    stage = updateAvatarStageScene(
      stage.id,
      stage.scenes[0]!.id,
      { anchorImageUrl: `/media/${anchorName}` },
      storePath
    )!;

    // 挑选 3 条主场景片段（对齐活人默认时长：8s=8分, 6s=5分, 15s=10分 -> 合计 23 分）
    const clip1 = stage.clips.find((c) => c.commandKey === 'idle_main_a')!; // 8s 480p -> 8
    const clip2 = stage.clips.find((c) => c.commandKey === 'heart')!; // 6s 480p -> 5
    const clip3 = stage.clips.find((c) => c.commandKey === 'product_pitch')!; // 15s 480p -> 10

    const settings = getEffectiveSettings();
    const skillId = resolveActiveVideoSkillId(settings);
    const sig = computeSkillAndOverlayContentSignature(skillId, {
      stage: 'video',
      scopes: ['generation', 'avatar-stage'],
      stylePresetId: stage.visualStyle?.presetId,
    });

    // 预填 enginePrompt 并关闭边缘重编码以加速单测
    mutateStore((s) => {
      const st = s.avatarStages?.find((x) => x.id === stage.id);
      if (!st) return;
      for (const c of st.clips) {
        c.enginePrompt = `【测试】${c.commandLabel}`;
        c.enginePromptHashSignature = sig;
        c.skillIdUsed = skillId;
        c.autoPolishEdges = false;
      }
    }, storePath);

    // 1) 预估检查
    const est = estimateStageBatchGeneration({
      stageId: stage.id,
      clipIds: [clip1.id, clip2.id, clip3.id],
      userId: reg.user.id,
      billing,
      customStorePath: storePath,
    });
    assert.equal(est.clipCount, 3);
    assert.equal(est.estimatedTotalCredits, 23);
    assert.equal(est.sufficientCredits, true);

    const balanceBefore = billing.getOrDefaultUser(reg.user.id).creditsRemaining;

    // 2) 运行批量队列：第 2 段抛出渲染失败，必须不影响第 3 段继续执行，且第 2 段自动退费
    let callCount = 0;
    const batchRes = await startStageBatchGeneration({
      stageId: stage.id,
      userId: reg.user.id,
      clipIds: [clip1.id, clip2.id, clip3.id],
      concurrency: 1,
      settings,
      customStorePath: storePath,
      billing,
      awaitCompletion: true,
      renderer: {
        render: async (req) => {
          callCount += 1;
          if (req.prompt.includes(clip2.commandLabel)) {
            throw new Error('模拟第 2 段上游渲染超时');
          }
          return {
            videoUrl: `/media/${mockVidName}`,
            providerUsed: 'volcengine-seedance',
            modelUsed: 'dreamina-seedance-2-5-260628',
            resolutionUsed: req.resolution,
            durationSecUsed: req.durationSec,
          };
        },
      },
    });

    assert.equal(callCount, 3, '单段失败后必须继续跑完其余片段');
    assert.equal(batchRes.batch.status, 'completed');
    assert.equal(batchRes.batch.completed, 2);
    assert.equal(batchRes.batch.failed, 1);
    assert.equal(batchRes.batch.spentCredits, 18, '实际净扣应为 clip1(8) + clip3(10) = 18 分');
    assert.equal(
      billing.getOrDefaultUser(reg.user.id).creditsRemaining,
      balanceBefore - 18,
      '失败片段必须退费，用户余额应仅扣成功片段'
    );
    const failedItem = batchRes.batch.items.find((i) => i.clipId === clip2.id);
    assert.equal(failedItem?.status, 'failed');
    assert.match(failedItem?.error || '', /超时/);

    // 记录自动抽取的封面图以便清理
    const liveStageAfterBatch = mutateStore(
      (s) => s.avatarStages?.find((x) => x.id === stage.id),
      storePath
    );
    for (const c of liveStageAfterBatch?.clips || []) {
      const covFp = resolveLocalMediaFilePath(c.coverImageUrl);
      if (covFp && covFp !== anchorPath && !createdMediaFiles.includes(covFp)) {
        createdMediaFiles.push(covFp);
      }
    }

    // 3) 测试取消剩余任务（在执行第 1 段期间触发 cancelStageBatch）
    let cancelRunCalls = 0;
    const cancelRes = await startStageBatchGeneration({
      stageId: stage.id,
      userId: reg.user.id,
      clipIds: [clip1.id, clip2.id, clip3.id],
      includeReady: true,
      concurrency: 1,
      settings,
      customStorePath: storePath,
      billing,
      awaitCompletion: true,
      renderer: {
        render: async (req) => {
          cancelRunCalls += 1;
          // 在第一段运行中立即取消后续剩余任务
          const midStatus = getStageBatchStatus(stage.id);
          assert.equal(midStatus?.status, 'running');
          cancelStageBatch(stage.id);
          return {
            videoUrl: `/media/${mockVidName}`,
            providerUsed: 'volcengine-seedance',
            modelUsed: 'dreamina-seedance-2-5-260628',
            resolutionUsed: req.resolution,
            durationSecUsed: req.durationSec,
          };
        },
      },
    });

    assert.equal(cancelRunCalls, 1, '取消后不应继续执行后续 pending 片段');
    assert.equal(cancelRes.batch.status, 'cancelled');
    assert.equal(cancelRes.batch.completed, 1);
    assert.equal(cancelRes.batch.cancelled, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const fp of createdMediaFiles) {
      fs.rmSync(fp, { force: true });
    }
  }
});

test('SRT 自动分段、时间戳累加与最高分辨率选择器', () => {
  assert.equal(formatSrtTimestamp(0), '00:00:00,000');
  assert.equal(formatSrtTimestamp(65.345), '00:01:05,345');

  const chunks = splitSpeechIntoSubtitleChunks(
    '家人们看过来，今天这款质感真的非常细腻，日常通勤或者周末约会背出门都很百搭，喜欢的宝子点下方小黄车直接带回家！',
    18
  );
  assert.ok(chunks.length >= 4, '应按标点拆分为多条短句');
  for (const line of chunks) {
    assert.ok(Array.from(line).length <= 18, `单屏字幕超长（>18字）: ${line}`);
  }

  const srt = buildStageSequenceSrt(
    [
      { durationSec: 4, speechScript: '' }, // 静音待机，无字幕
      { durationSec: 6, speechScript: '谢谢宝子们的喜欢，比个小心心送给你们！' },
      { durationSec: 5, speechScript: '今天福利直接拉满！' },
    ],
    { transitionOverlapSec: 0.12, maxCharsPerLine: 18 }
  );

  assert.equal(srt.cues.length, 3);
  assert.ok(srt.cues[0]!.startSec >= 3.88, '第 2 段字幕起点应累加第 1 段时长（扣除转场重叠）');
  assert.ok(srt.cues[2]!.startSec >= 9.76, '第 3 段字幕起点应继续精准累加');
  assert.match(srt.srtContent, /00:00:04,000 --> 00:00:06,\d{3}/);
  assert.match(srt.srtContent, /00:00:09,880 --> 00:00:14,\d{3}/);

  const highest = resolveHighestResolution([
    { width: 480, height: 854 },
    { width: 1080, height: 1920 },
    { width: 720, height: 1280 },
  ]);
  assert.equal(highest.width, 1080);
  assert.equal(highest.height, 1920);
  assert.match(highest.resolutionLabel, /1080P/);
});

test('真实 ffmpeg 离线成片包装：最高分辨率混拼 + SRT 字幕 + BGM 侧链闪避 + 缺滤镜降级提示', async () => {
  const { dir, storePath, personaId } = createTempStageEnv();
  const createdMediaFiles: string[] = [];

  try {
    await fs.promises.mkdir(MEDIA_DIR, { recursive: true });
    const ffmpeg = await resolveFfmpegBin();
    const ffprobe = await resolveFfprobeBin();
    assert.ok(ffprobe, '需要 ffprobe 验证输出分辨率与音轨');

    // 创建两段不同分辨率的真实 MP4（第一段低清 360x640，第二段高清 720x1280 且带人声模拟音轨）
    const lowResName = `stage-pack-low-${Date.now()}.mp4`;
    const highResName = `stage-pack-high-${Date.now()}.mp4`;
    const lowResPath = path.join(MEDIA_DIR, lowResName);
    const highResPath = path.join(MEDIA_DIR, highResName);
    createdMediaFiles.push(lowResPath, highResPath);

    await execFileAsync(ffmpeg, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0xE2C19B:s=360x640:d=2:r=24',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-t',
      '2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      lowResPath,
    ]);

    await execFileAsync(ffmpeg, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x78A5D7:s=720x1280:d=3:r=24',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=44100:duration=3',
      '-t',
      '3',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      highResPath,
    ]);

    const stage = createAvatarStage({ personaId, aspectRatio: '9:16' }, storePath);
    const clipLow = stage.clips.find((c) => c.commandKey === 'idle_main_a')!;
    const clipHigh = stage.clips.find((c) => c.commandKey === 'heart')!;

    mutateStore((s) => {
      const st = s.avatarStages?.find((x) => x.id === stage.id);
      if (!st) return;
      const c1 = st.clips.find((c) => c.id === clipLow.id);
      const c2 = st.clips.find((c) => c.id === clipHigh.id);
      if (c1) {
        c1.videoUrl = `/media/${lowResName}`;
        c1.generationStatus = 'ready';
      }
      if (c2) {
        c2.videoUrl = `/media/${highResName}`;
        c2.speechScript = '谢谢宝子们的喜欢，比个小心心送给你们！';
        c2.generationStatus = 'ready';
      }
    }, storePath);

    // 1) 完整包装导出（SRT + 尝试烧录 + 内置柔和钢琴 BGM 侧链闪避 + 混拼统一最高分辨率 720x1280）
    const packed = await exportPackagedAvatarStageSequence({
      stageId: stage.id,
      clipIds: [clipLow.id, clipHigh.id],
      title: '高清带BGM与字幕包装成片',
      transitionMode: 'direct',
      generateSubtitles: true,
      burnSubtitles: true,
      bgmPreset: 'soft_piano',
      bgmVolume: 0.2,
      customStorePath: storePath,
    });

    const outVidFp = resolveLocalMediaFilePath(packed.exportItem.videoUrl)!;
    const outSrtFp = resolveLocalMediaFilePath(packed.subtitleUrl)!;
    createdMediaFiles.push(outVidFp, outSrtFp);

    assert.equal(fs.existsSync(outVidFp), true, '导出视频文件必须存在');
    assert.equal(fs.existsSync(outSrtFp), true, '自动生成的 .srt 文件必须存在');
    assert.equal(packed.targetWidth, 720, '混拼必须取最高分辨率宽 720（而非第一段 360）');
    assert.equal(packed.targetHeight, 1280, '混拼必须取最高分辨率高 1280');
    assert.equal(packed.bgmTitle, '柔和钢琴氛围');
    assert.ok(packed.subtitleCueCount >= 2);
    assert.equal(packed.exportItem.subtitleUrl, packed.subtitleUrl);
    assert.equal(packed.exportItem.bgmTitle, '柔和钢琴氛围');
    assert.match(packed.exportItem.resolutionLabel || '', /720×1280/);

    // 用 ffprobe 实测成片分辨率与音轨
    const { stdout: dimsOut } = await execFileAsync(ffprobe, [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height',
      '-of',
      'csv=p=0:s=x',
      outVidFp,
    ]);
    assert.equal(dimsOut.trim(), '720x1280', 'ffprobe 实测输出分辨率必须为最高清 720x1280');

    const { stdout: audioOut } = await execFileAsync(ffprobe, [
      '-v',
      'error',
      '-select_streams',
      'a:0',
      '-show_entries',
      'stream=codec_type',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      outVidFp,
    ]);
    assert.equal(audioOut.trim(), 'audio', '混音输出必须包含完整音轨');

    const srtDisk = fs.readFileSync(outSrtFp, 'utf8');
    assert.match(srtDisk, /谢谢宝子们的喜欢/);
    assert.match(srtDisk, /-->/);

    // 2) 验证缺 subtitles 滤镜时的优雅降级（不炸流程 + 输出清晰警告 + 依然生成外挂 .srt）
    const fallbackPacked = await exportPackagedAvatarStageSequence({
      stageId: stage.id,
      clipIds: [clipHigh.id],
      title: '字幕滤镜降级测试',
      generateSubtitles: true,
      burnSubtitles: true,
      bgmPreset: 'upbeat_live',
      forceDisableSubtitlesFilter: true,
      customStorePath: storePath,
    });
    const fbVidFp = resolveLocalMediaFilePath(fallbackPacked.exportItem.videoUrl)!;
    const fbSrtFp = resolveLocalMediaFilePath(fallbackPacked.subtitleUrl)!;
    createdMediaFiles.push(fbVidFp, fbSrtFp);

    assert.equal(fallbackPacked.hasBurnedSubtitles, false);
    assert.ok(fallbackPacked.subtitleBurnWarning, '缺 libass 滤镜时必须返回清晰警告');
    assert.equal(fs.existsSync(fbVidFp), true);
    assert.equal(fs.existsSync(fbSrtFp), true);
    assert.equal(fallbackPacked.bgmTitle, '轻快直播节奏');

    // 3) 验证自定义 BGM 上传落盘
    const uploadedBgm = await saveStageBgmUpload({
      dataUrl: createFakeWavDataUrl(1024),
      fileName: 'my-custom-bgm.wav',
    });
    const bgmFp = resolveLocalMediaFilePath(uploadedBgm.bgmUrl)!;
    createdMediaFiles.push(bgmFp);
    assert.match(uploadedBgm.bgmUrl, /^\/media\/stage-bgm-.*\.wav$/);
    assert.equal(uploadedBgm.bgmTitle, 'my-custom-bgm');
    assert.equal(fs.existsSync(bgmFp), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const fp of createdMediaFiles) {
      fs.rmSync(fp, { force: true });
    }
  }
});

test('参考音色样本上传校验落盘与孤儿媒体垃圾回收（dryRun 预览与真实清理不误删引用文件）', async () => {
  const { dir, storePath, personaId } = createTempStageEnv();
  const isolatedMediaDir = path.join(dir, 'media');
  fs.mkdirSync(isolatedMediaDir, { recursive: true });

  try {
    const stage = createAvatarStage({ personaId }, storePath);

    // 1) 非法格式必须被拦截
    await assert.rejects(
      () =>
        uploadAvatarStageVoiceSample({
          stageId: stage.id,
          dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
          fileName: 'fake.png',
          customStorePath: storePath,
          mediaDir: isolatedMediaDir,
        }),
      /不支持的音频格式/
    );

    // 2) 合法 WAV 样本落盘并写入 stage 音色槽位
    const uploaded = await uploadAvatarStageVoiceSample({
      stageId: stage.id,
      dataUrl: createFakeWavDataUrl(2048),
      fileName: 'linwu-studio-voice.wav',
      voiceCloneProvider: 'volcengine-tts',
      voiceCloneId: 'S_linwu_001',
      customStorePath: storePath,
      mediaDir: isolatedMediaDir,
    });
    assert.match(uploaded.voiceSampleUrl, /^\/media\/stage-voice-.*\.wav$/);
    assert.equal(uploaded.stage.voiceSampleName, 'linwu-studio-voice.wav');
    assert.equal(uploaded.stage.voiceCloneProvider, 'volcengine-tts');
    assert.equal(uploaded.stage.voiceCloneId, 'S_linwu_001');

    const voiceFileName = path.basename(uploaded.voiceSampleUrl);
    assert.equal(fs.existsSync(path.join(isolatedMediaDir, voiceFileName)), true);

    // 3) 准备受引用文件 + 孤儿 stage-* 文件 + 非 stage-* 其他模块文件
    const refClipName = 'stage-keep-clip.mp4';
    const refSubName = 'stage-keep-sub.srt';
    const orphan1 = 'stage-orphan-1.mp4';
    const orphan2 = 'stage-orphan-2.png';
    const nonStageFile = 'persona-keep-avatar.png';

    fs.writeFileSync(path.join(isolatedMediaDir, refClipName), Buffer.alloc(4096, 1));
    fs.writeFileSync(path.join(isolatedMediaDir, refSubName), '1\n00:00:00,000 --> 00:00:02,000\n测试\n');
    fs.writeFileSync(path.join(isolatedMediaDir, orphan1), Buffer.alloc(8192, 2));
    fs.writeFileSync(path.join(isolatedMediaDir, orphan2), Buffer.alloc(2048, 3));
    fs.writeFileSync(path.join(isolatedMediaDir, nonStageFile), Buffer.alloc(4096, 4));

    mutateStore((s) => {
      const st = s.avatarStages?.find((x) => x.id === stage.id);
      if (!st) return;
      st.clips[0]!.videoUrl = `/media/${refClipName}`;
      st.exports.push({
        id: 'exp-ref-1',
        title: '受引用成片',
        clipIds: [st.clips[0]!.id],
        videoUrl: `/media/${refClipName}`,
        subtitleUrl: `/media/${refSubName}`,
        durationSec: 4,
        transitionMode: 'direct',
        createdAt: new Date().toISOString(),
      });
    }, storePath);

    // 4) dryRun 预览：精确识别 2 个孤儿文件，不删除任何文件
    const preview = await scanAndCleanOrphanStageMedia({
      dryRun: true,
      customStorePath: storePath,
      mediaDir: isolatedMediaDir,
    });
    assert.equal(preview.dryRun, true);
    assert.equal(preview.scannedStageFileCount, 5); // voice + refClip + refSub + orphan1 + orphan2
    assert.equal(preview.orphanCount, 2);
    assert.equal(preview.deletedCount, 0);
    assert.equal(preview.reclaimableBytes, 8192 + 2048);
    assert.equal(fs.existsSync(path.join(isolatedMediaDir, orphan1)), true);
    assert.equal(fs.existsSync(path.join(isolatedMediaDir, orphan2)), true);

    // 5) 真实清理：仅删除 2 个孤儿 stage-* 文件，受引用文件与非 stage-* 文件 100% 完好
    const cleaned = await scanAndCleanOrphanStageMedia({
      dryRun: false,
      customStorePath: storePath,
      mediaDir: isolatedMediaDir,
    });
    assert.equal(cleaned.dryRun, false);
    assert.equal(cleaned.deletedCount, 2);
    assert.equal(cleaned.freedBytes, 8192 + 2048);
    assert.equal(fs.existsSync(path.join(isolatedMediaDir, orphan1)), false);
    assert.equal(fs.existsSync(path.join(isolatedMediaDir, orphan2)), false);
    assert.equal(fs.existsSync(path.join(isolatedMediaDir, voiceFileName)), true);
    assert.equal(fs.existsSync(path.join(isolatedMediaDir, refClipName)), true);
    assert.equal(fs.existsSync(path.join(isolatedMediaDir, refSubName)), true);
    assert.equal(fs.existsSync(path.join(isolatedMediaDir, nonStageFile)), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('并发队列升级：3~5 并行限流、运行中动态追加去重、单条取消排队、在线提速并发与孤儿 queued 恢复', async () => {
  assert.equal(clampStageBatchConcurrency(undefined), 3);
  assert.equal(clampStageBatchConcurrency(0), 1);
  assert.equal(clampStageBatchConcurrency(4), 4);
  assert.equal(clampStageBatchConcurrency(5), 5);
  assert.equal(clampStageBatchConcurrency(9), 5);

  const { dir, storePath, personaId } = createTempStageEnv();
  const billing = new BillingService(path.join(dir, 'billing.json'));
  const createdMediaFiles: string[] = [];

  try {
    const reg = billing.registerOrLogin({
      username: `queue_u_${Date.now()}`,
      password: 'password123',
      mode: 'register',
      agreedCopyright: true,
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;
    billing.refundCredit(reg.user.id, 500, '并发队列测试发券');

    await fs.promises.mkdir(MEDIA_DIR, { recursive: true });
    const anchorName = `stage-test-q-anchor-${Date.now()}.png`;
    const anchorPath = path.join(MEDIA_DIR, anchorName);
    createdMediaFiles.push(anchorPath);
    await sharp({
      create: { width: 240, height: 320, channels: 3, background: { r: 205, g: 180, b: 160 } },
    })
      .png()
      .toFile(anchorPath);

    const mockVidName = `stage-test-q-src-${Date.now()}.mp4`;
    const mockVidPath = path.join(MEDIA_DIR, mockVidName);
    createdMediaFiles.push(mockVidPath);
    const ffmpeg = await resolveFfmpegBin();
    await execFileAsync(ffmpeg, [
      '-y',
      '-loop',
      '1',
      '-t',
      '1.0',
      '-i',
      anchorPath,
      '-f',
      'lavfi',
      '-t',
      '1.0',
      '-i',
      'anullsrc=channel_layout=stereo:sample_rate=44100',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      mockVidPath,
    ]);

    let stage = createAvatarStage({ personaId, resolution: '480p' }, storePath);
    const mainSceneId = stage.scenes[0]!.id;
    stage = updateAvatarStageScene(
      stage.id,
      mainSceneId,
      { anchorImageUrl: `/media/${anchorName}` },
      storePath
    )!;

    // 准备 7 条主场景 5s 片段用于高并发测试
    const testClipIds: string[] = [];
    for (let i = 1; i <= 7; i++) {
      stage = addAvatarStageClip(
        stage.id,
        {
          kind: 'action_clip',
          title: `队列压测动作 #${i}`,
          commandKey: `q_act_${i}`,
          commandLabel: `动作#${i}`,
          sceneId: mainSceneId,
          durationSec: 5,
          resolution: '480p',
          synopsis: `自然测试动作 #${i}`,
        },
        storePath
      )!;
      testClipIds.push(stage.clips[stage.clips.length - 1]!.id);
    }

    const settings = getEffectiveSettings();
    const skillId = resolveActiveVideoSkillId(settings);
    const sig = computeSkillAndOverlayContentSignature(skillId, {
      stage: 'video',
      scopes: ['generation', 'avatar-stage'],
      stylePresetId: stage.visualStyle?.presetId,
    });

    mutateStore((s) => {
      const st = s.avatarStages?.find((x) => x.id === stage.id);
      if (!st) return;
      for (const c of st.clips) {
        c.enginePrompt = `【并发测试】${c.commandLabel}`;
        c.enginePromptHashSignature = sig;
        c.skillIdUsed = skillId;
        c.autoPolishEdges = false;
      }
    }, storePath);

    // 门控渲染器：精确控制每个并发槽位何时释放，以验证 3 并发上限 + 动态追加 + 单条取消 + 在线调大到 5 并发
    let activeNow = 0;
    let peakActive = 0;
    const resolvers: Array<() => void> = [];
    const startedPrompts: string[] = [];

    const controlledRenderer = {
      render: async (req: {
        prompt: string;
        resolution: '480p' | '720p' | '1080p';
        durationSec: number;
      }) => {
        activeNow += 1;
        peakActive = Math.max(peakActive, activeNow);
        startedPrompts.push(req.prompt);
        await new Promise<void>((resolve) => {
          resolvers.push(resolve);
        });
        activeNow -= 1;
        return {
          videoUrl: `/media/${mockVidName}`,
          providerUsed: 'volcengine-seedance' as const,
          modelUsed: 'dreamina-seedance-2-5-260628',
          resolutionUsed: req.resolution,
          durationSecUsed: req.durationSec,
        };
      },
    };

    const waitTicks = () => new Promise((r) => setTimeout(r, 40));

    // 1) 提交前 5 条，concurrency=3：应立即并行启动 3 条，其余 2 条为 queued/pending
    const first = await startStageBatchGeneration({
      stageId: stage.id,
      userId: reg.user.id,
      clipIds: testClipIds.slice(0, 5),
      concurrency: 3,
      settings,
      customStorePath: storePath,
      billing,
      renderer: controlledRenderer,
      awaitCompletion: false,
    });
    await waitTicks();

    assert.equal(first.appendedCount, 5);
    assert.equal(activeNow, 3, 'concurrency=3 时应精确并行启动 3 个任务');
    assert.equal(peakActive, 3);

    const midStage = getAvatarStageById(stage.id, storePath)!;
    assert.equal(
      midStage.clips.find((c) => c.id === testClipIds[3])?.generationStatus,
      'queued',
      '第 4 条超出并发槽位的片段应标记为 queued'
    );
    assert.equal(
      midStage.clips.find((c) => c.id === testClipIds[4])?.generationStatus,
      'queued',
      '第 5 条超出并发槽位的片段应标记为 queued'
    );

    // 2) 运行中追加：包含 1 条重复（已在排队中）+ 2 条新片段（#6、#7），应自动去重并追加 2 条
    const appended = await startStageBatchGeneration({
      stageId: stage.id,
      userId: reg.user.id,
      clipIds: [testClipIds[3]!, testClipIds[5]!, testClipIds[6]!],
      concurrency: 3,
      append: true,
      settings,
      customStorePath: storePath,
      billing,
      renderer: controlledRenderer,
      awaitCompletion: false,
    });
    assert.equal(appended.skippedCount, 1, '已在队列中的片段应自动去重跳过');
    assert.equal(appended.appendedCount, 2, '新增的 2 条片段应成功追加至队尾');
    assert.equal(appended.batch.total, 7);
    assert.equal(activeNow, 3, '并发上限仍为 3，不会超发');

    // 3) 单条取消仍在排队的第 7 条（testClipIds[6]），并验证正在运行中的第 1 条不可单条取消
    assert.throws(
      () => cancelStageBatchItem(stage.id, testClipIds[0]!),
      /已开始渲染/
    );
    const afterSingleCancel = cancelStageBatchItem(stage.id, testClipIds[6]!);
    assert.equal(
      afterSingleCancel?.items.find((i) => i.clipId === testClipIds[6])?.status,
      'cancelled'
    );
    assert.equal(
      getAvatarStageById(stage.id, storePath)?.clips.find((c) => c.id === testClipIds[6])
        ?.generationStatus,
      'idle',
      '取消排队后片段状态应恢复为 idle'
    );

    // 4) 运行中将并发度从 3 动态提升到 5：应立刻唤醒 2 条排队任务，实时并发达到 5！
    const scaled = updateStageBatchConcurrency(stage.id, 5);
    assert.equal(scaled?.concurrency, 5);
    await waitTicks();
    assert.equal(activeNow, 5, '并发度调至 5 后应立刻补启 2 条排队任务达到 5 并发');
    assert.equal(peakActive, 5);

    // 放行所有任务直到全部结束（含真实 ffmpeg 无缝检测与首帧抽取收尾）
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      while (resolvers.length > 0) {
        resolvers.shift()!();
      }
      const st = getStageBatchStatus(stage.id);
      if (st && st.status !== 'running' && st.status !== 'queued') break;
      await waitTicks();
    }

    const finalBatch = getStageBatchStatus(stage.id);
    assert.equal(finalBatch?.status, 'completed');
    assert.equal(finalBatch?.completed, 6, '除被单条取消的第 7 条外，其余 6 条应全部完成');
    assert.equal(finalBatch?.cancelled, 1);
    assert.equal(finalBatch?.failed, 0);
    assert.equal(startedPrompts.length, 6, '被取消的第 7 条绝不应触发渲染与扣费');

    // 收集生成的封面图清理
    const finalStage = getAvatarStageById(stage.id, storePath)!;
    for (const c of finalStage.clips) {
      const covFp = resolveLocalMediaFilePath(c.coverImageUrl);
      if (covFp && covFp !== anchorPath && !createdMediaFiles.includes(covFp)) {
        createdMediaFiles.push(covFp);
      }
    }

    // 5) 模拟服务重启遗留 queued 片段，验证 recoverOrphanAvatarStageJobs 自动恢复
    mutateStore((s) => {
      const st = s.avatarStages?.find((x) => x.id === stage.id);
      const target = st?.clips.find((c) => c.id === testClipIds[6]);
      if (target) {
        target.generationStatus = 'queued';
        target.generationProgressStage = '遗留排队状态';
      }
    }, storePath);

    const rec = recoverOrphanAvatarStageJobs(storePath, billing);
    assert.equal(rec.recoveredClips, 1);
    assert.equal(
      getAvatarStageById(stage.id, storePath)?.clips.find((c) => c.id === testClipIds[6])
        ?.generationStatus,
      'idle'
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const fp of createdMediaFiles) {
      fs.rmSync(fp, { force: true });
    }
  }
});
