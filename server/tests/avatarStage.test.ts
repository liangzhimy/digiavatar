import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { BillingService } from '../billing/billingStore.js';
import { MEDIA_DIR } from '../paths.js';
import { buildMiniMaxWorkflow } from '../providers/minimaxComfy.js';
import {
  buildSeedanceContentItems,
  resolveMaxDurationForModel,
} from '../providers/videoProvider.js';
import {
  computeSkillAndOverlayContentSignature,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import {
  createPersonaEntity,
  getEffectiveSettings,
  saveStore,
} from '../store.js';
import {
  addAvatarStageScene,
  createAvatarStage,
  dispatchAvatarStageCommand,
  exportAvatarStageSequence,
  findSceneTransitionPath,
  resolveSeamlessPlaybackPlan,
  startAvatarStageClipGeneration,
  subscribeAvatarStageCommands,
  synthesizeDemoClipForStage,
  updateAvatarStageScene,
} from '../video/avatarStageService.js';
import {
  analyzeClipSeamQuality,
  polishSeamlessVideoClip,
  resolveLocalMediaFilePath,
} from '../video/mediaPipeline.js';

function createTempStoreWithPersona(): {
  dir: string;
  storePath: string;
  personaId: string;
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-stage-test-'));
  const storePath = path.join(dir, 'store.json');
  const p = createPersonaEntity({
    name: '苏念安',
    initialImageUrl: '/media/test-anchor-a.png',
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

test('双引擎协议：Seedance 2.5 支持 30s 上限与纯首尾帧双锁（adaptive ratio），MiniMax-H3 支持 fl2va 与 Ref2V 双 Guide', () => {
  assert.equal(
    resolveMaxDurationForModel('dreamina-seedance-2-5-260628', 'volcengine-seedance'),
    30
  );
  assert.equal(
    resolveMaxDurationForModel('dreamina-seedance-2-0-260128', 'volcengine-seedance'),
    15
  );
  assert.equal(resolveMaxDurationForModel('minimax-h3', 'minimax-h3'), 15);

  // Seedance 2.5 纯首尾帧闭环
  const sdFl2v = buildSeedanceContentItems({
    cleanPrompt: '主播微笑比小心心后回到初始站姿',
    effectiveModel: 'dreamina-seedance-2-5-260628',
    aspectRatio: '9:16',
    firstFrameUri: 'data:image/png;base64,AAA',
    lastFrameUri: 'data:image/png;base64,BBB',
    referenceUris: [],
    strictFirstLastFrame: true,
  });
  assert.equal(sdFl2v.effectiveRatio, 'adaptive');
  assert.equal(sdFl2v.omniTaskType, undefined);
  assert.equal(sdFl2v.contentItems.length, 3);
  assert.equal(sdFl2v.contentItems[1]?.role, 'first_frame');
  assert.equal(sdFl2v.contentItems[2]?.role, 'last_frame');

  // MiniMax-H3 纯 FL2V（同锚点首尾同图复用 LoadImage 节点）
  const wfLoop = buildMiniMaxWorkflow({
    prompt: '待机自然呼吸',
    width: 480,
    height: 864,
    frames: 107,
    steps: 8,
    seed: 12345,
    unetName: 'minimax_h3_fl2va_pruned_fp8_scaled.safetensors',
    loraName: 'pika_h3_flex_fl2va_v1_bf16.safetensors',
    usePikaFlex: true,
    uploadedFirstFrame: 'anchor_a.png',
    uploadedLastFrame: 'anchor_a.png',
    strictFirstLastFrame: true,
    uploadedRefs: ['ignored_in_strict_mode.png'],
  });
  assert.equal(wfLoop['131'].class_type, 'MiniMaxH3ImageToVideo');
  assert.deepEqual(wfLoop['131'].inputs.first_frame, ['141', 0]);
  assert.deepEqual(wfLoop['131'].inputs.last_frame, ['141', 0]);

  // MiniMax-H3 带商品参考图的 Ref2V + 首尾双 AddGuide（frame_idx=0 与 frame_idx=-1）
  const wfRef = buildMiniMaxWorkflow({
    prompt: '主播拿起 <Picture 2> 展示后放回',
    width: 480,
    height: 864,
    frames: 124,
    steps: 4,
    seed: 67890,
    unetName: 'minimax_h3_ref2va_pruned_fp8_scaled.safetensors',
    loraName: 'pika_h3_flex_ref2va_v1_bf16.safetensors',
    usePikaFlex: true,
    uploadedFirstFrame: 'anchor_a.png',
    uploadedLastFrame: 'anchor_b.png',
    strictFirstLastFrame: false,
    uploadedRefs: ['anchor_a.png', 'product.png'],
  });
  assert.equal(wfRef['131'].class_type, 'MiniMaxH3ReferenceToVideo');
  assert.equal(wfRef['142'].class_type, 'MiniMaxH3AddGuide');
  assert.equal(wfRef['142'].inputs.frame_idx, 0);
  assert.equal(wfRef['144'].class_type, 'MiniMaxH3AddGuide');
  assert.equal(wfRef['144'].inputs.frame_idx, -1);
  assert.deepEqual(wfRef['126'].inputs.conditioning, ['144', 0]);
});

test('Skill-First 门禁：主播台外带规范（video-avatar-stage / character-stage-anchor）按 scope 隔离并参与哈希签名', () => {
  const stageOverlays = scanDiskOverlays({ stage: 'video', scopes: ['avatar-stage'] });
  assert.ok(
    stageOverlays.some((o) => o.id === 'video-avatar-stage'),
    '应动态发现 video-avatar-stage.md'
  );
  const regularVideoOverlays = scanDiskOverlays({ stage: 'video', scopes: ['generation'] });
  assert.equal(
    regularVideoOverlays.some((o) => o.id === 'video-avatar-stage'),
    false,
    '普通剧情模式不应误载入主播台固定机位规范'
  );
  const anchorOverlays = scanDiskOverlays({ stage: 'character', scopes: ['anchor'] });
  assert.ok(
    anchorOverlays.some((o) => o.id === 'character-stage-anchor'),
    '应动态发现 character-stage-anchor.md'
  );

  const sigRegular = computeSkillAndOverlayContentSignature('custom_video_sd25_official_skill', {
    stage: 'video',
    scopes: ['generation'],
  });
  const sigAvatar = computeSkillAndOverlayContentSignature('custom_video_sd25_official_skill', {
    stage: 'video',
    scopes: ['generation', 'avatar-stage'],
  });
  assert.notEqual(sigRegular, sigAvatar, '叠加主播台规范后内容签名必须区分');
});

test('多场景主播台状态机：自动初始化全套蓝图、跨场景 BFS 自动寻路与 SSE 远程指令广播', () => {
  const { dir, storePath, personaId } = createTempStoreWithPersona();
  try {
    const stage = createAvatarStage({ personaId }, storePath);
    assert.equal(stage.scenes.length, 2, '默认应初始化 2 个播报场景');
    assert.ok(stage.clips.some((c) => c.commandKey === 'heart'), '应内置比小心心指令');
    assert.ok(
      stage.clips.some((c) => c.kind === 'talking_script' && c.durationSec === 30),
      '应内置 30s 知识口播模板'
    );
    assert.ok(
      stage.clips.filter((c) => c.kind === 'scene_transition').length >= 2,
      '应内置双向跨场景无缝转场'
    );

    // 标记所有片段为已生成视频，验证跨场景自动寻路
    for (const c of stage.clips) {
      c.videoUrl = `/media/mock-${c.id}.mp4`;
    }
    const sceneMain = stage.scenes[0]!;
    const sceneStudy = stage.scenes[1]!;

    // 场景 1 -> 触发场景 2 的「书房比小心心」：必须自动规划 [主->书房转场, 书房比小心心]
    const planCross = resolveSeamlessPlaybackPlan({
      stage,
      currentSceneId: sceneMain.id,
      commandKey: 'heart_study',
    });
    assert.equal(planCross.missingBridge, false);
    assert.equal(planCross.steps.length, 2);
    assert.equal(planCross.steps[0]?.kind, 'scene_transition');
    assert.equal(planCross.steps[0]?.targetSceneId, sceneStudy.id);
    assert.equal(planCross.steps[1]?.commandKey, 'heart_study');
    assert.equal(planCross.finalSceneId, sceneStudy.id);

    // 新增第 3 个场景，验证 3 场景多跳寻路（场景 2 -> 场景 1 -> 场景 3）
    const withThird = addAvatarStageScene(
      stage.id,
      { name: '户外咖啡厅', description: '午后暖阳户外露台' },
      storePath
    )!;
    for (const c of withThird.clips) c.videoUrl = `/media/mock-${c.id}.mp4`;
    const sceneCafe = withThird.scenes[2]!;
    const multiHop = findSceneTransitionPath(withThird, sceneStudy.id, sceneCafe.id, true);
    assert.ok(multiHop && multiHop.length === 2, '应自动规划 书房 -> 主直播间 -> 户外咖啡厅 两跳无缝桥接');

    // 验证实时指令广播总线
    let receivedKey = '';
    const unsub = subscribeAvatarStageCommands(stage.id, (ev) => {
      receivedKey = ev.commandKey || '';
    });
    dispatchAvatarStageCommand({
      stageId: stage.id,
      commandKey: 'heart',
      switchMode: 'beat',
      source: 'unit-test',
    });
    unsub();
    assert.equal(receivedKey, 'heart');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('真实 ffmpeg 全链路：合成零跳帧待机/比心/跨场景转场、像素级无缝度 >= 90、边缘校准与自动插补转场导出完整 MP4', async () => {
  const { dir, storePath, personaId } = createTempStoreWithPersona();
  const createdMediaFiles: string[] = [];

  try {
    await fs.promises.mkdir(MEDIA_DIR, { recursive: true });
    // 用 sharp 创建两张视觉明显区分的测试黄金基准帧（场景 A 暖金、场景 B 清蓝）
    const anchorAName = `test-stage-anchor-a-${Date.now()}.png`;
    const anchorBName = `test-stage-anchor-b-${Date.now()}.png`;
    const anchorAPath = path.join(MEDIA_DIR, anchorAName);
    const anchorBPath = path.join(MEDIA_DIR, anchorBName);
    createdMediaFiles.push(anchorAPath, anchorBPath);

    await sharp({
      create: { width: 360, height: 640, channels: 3, background: { r: 230, g: 195, b: 145 } },
    })
      .png()
      .toFile(anchorAPath);

    await sharp({
      create: { width: 360, height: 640, channels: 3, background: { r: 120, g: 165, b: 215 } },
    })
      .png()
      .toFile(anchorBPath);

    let stage = createAvatarStage({ personaId, aspectRatio: '9:16' }, storePath);
    const sceneA = stage.scenes[0]!;
    const sceneB = stage.scenes[1]!;

    stage = updateAvatarStageScene(
      stage.id,
      sceneA.id,
      { anchorImageUrl: `/media/${anchorAName}` },
      storePath
    )!;
    stage = updateAvatarStageScene(
      stage.id,
      sceneB.id,
      { anchorImageUrl: `/media/${anchorBName}` },
      storePath
    )!;

    const idleA = stage.clips.find((c) => c.commandKey === 'idle_main_a')!;
    const heartA = stage.clips.find((c) => c.commandKey === 'heart')!;
    const bridgeAB = stage.clips.find((c) => c.commandKey === 'to_study')!;
    const heartB = stage.clips.find((c) => c.commandKey === 'heart_study')!;

    for (const clip of [idleA, heartA, bridgeAB, heartB]) {
      stage = await synthesizeDemoClipForStage(
        { stageId: stage.id, clipId: clip.id, customStorePath: storePath }
      );
      const updated = stage.clips.find((c) => c.id === clip.id)!;
      assert.ok(updated.videoUrl, `${clip.commandLabel} 应生成本地视频`);
      const fp = resolveLocalMediaFilePath(updated.videoUrl);
      if (fp) createdMediaFiles.push(fp);
      assert.ok(updated.seamReport, `${clip.commandLabel} 应产出无缝度质检报告`);
      assert.ok(
        updated.seamReport.seamScore >= 90,
        `${clip.commandLabel} 无缝度应 >= 90，实际为 ${updated.seamReport.seamScore}`
      );
      assert.equal(updated.seamReport.grade, 'seamless');
    }

    // 测试首尾像素融回与防爆音校准
    const liveHeartA = stage.clips.find((c) => c.id === heartA.id)!;
    const polished = await polishSeamlessVideoClip({
      videoUrl: liveHeartA.videoUrl!,
      snapStartToAnchorUrl: `/media/${anchorAName}`,
      snapEndToAnchorUrl: `/media/${anchorAName}`,
    });
    const polFp = resolveLocalMediaFilePath(polished.videoUrl);
    if (polFp) createdMediaFiles.push(polFp);
    const polSeam = await analyzeClipSeamQuality({
      videoUrl: polished.videoUrl,
      expectedStartAnchorUrl: `/media/${anchorAName}`,
      expectedEndAnchorUrl: `/media/${anchorAName}`,
    });
    assert.ok(polSeam.seamScore >= 92, `校准后无缝度应 >= 92，实际 ${polSeam.seamScore}`);

    // 测试离线节目单导出（故意跳过桥接，只选 [待机A, 比心A, 书房比心B]，验证自动插入桥接转场并合片成功！）
    const exported = await exportAvatarStageSequence({
      stageId: stage.id,
      clipIds: [idleA.id, heartA.id, heartB.id],
      title: '全自动跨场景无缝合片测试',
      transitionMode: 'direct',
      autoInsertBridges: true,
      customStorePath: storePath,
    });
    const expFp = resolveLocalMediaFilePath(exported.exportItem.videoUrl);
    if (expFp) createdMediaFiles.push(expFp);

    assert.equal(
      exported.exportItem.clipIds.length,
      4,
      '跨场景导出应自动插入 1 条桥接转场，共 4 段'
    );
    assert.equal(exported.exportItem.clipIds[2], bridgeAB.id);
    assert.ok(exported.exportItem.durationSec >= 12, '合片总时长应大于 12 秒');
    assert.equal(fs.existsSync(expFp!), true, '导出 MP4 文件必须真实存在');

    // 测试 AI 渲染流程的积分扣费与首尾帧参数透传（Mock renderer）
    const billing = new BillingService(path.join(dir, 'billing.json'));
    const reg = billing.registerOrLogin({
      username: `stgtest_${Date.now()}`,
      password: 'password123',
      mode: 'register',
      agreedCopyright: true,
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;
    billing.refundCredit(reg.user.id, 30, '测试发券');

    const settings = getEffectiveSettings();
    const { resolveActiveVideoSkillId } = await import('../agents/videoDirectorAgent.js');
    const skillId = resolveActiveVideoSkillId(settings);
    const sig = computeSkillAndOverlayContentSignature(skillId, {
      stage: 'video',
      scopes: ['generation', 'avatar-stage'],
      stylePresetId: stage.visualStyle?.presetId,
    });
    // 预设策划好的提示词避免外部 LLM 调用
    const { mutateStore } = await import('../store.js');
    mutateStore((s) => {
      const target = s.avatarStages
        ?.find((x) => x.id === stage.id)
        ?.clips.find((c) => c.id === bridgeAB.id);
      if (target) {
        target.enginePrompt = '【生成目标】跨场景平滑过渡';
        target.enginePromptHashSignature = sig;
        target.skillIdUsed = skillId;
      }
    }, storePath);

    let capturedReq: { first?: string; last?: string; strict?: boolean } = {};
    const genRes = await startAvatarStageClipGeneration({
      stageId: stage.id,
      clipId: bridgeAB.id,
      userId: reg.user.id,
      settings,
      customStorePath: storePath,
      billing,
      awaitCompletion: true,
      renderer: {
        render: async (req) => {
          capturedReq = {
            first: req.firstFrameUrl,
            last: req.lastFrameUrl,
            strict: req.strictFirstLastFrame,
          };
          return {
            videoUrl: liveHeartA.videoUrl!,
            providerUsed: 'volcengine-seedance',
            modelUsed: 'dreamina-seedance-2-5-260628',
            resolutionUsed: '480p',
            durationSecUsed: 5,
          };
        },
      },
    });
    assert.equal(capturedReq.first, `/media/${anchorAName}`);
    assert.equal(capturedReq.last, `/media/${anchorBName}`);
    assert.equal(capturedReq.strict, true);
    const renderedClip = genRes.stage.clips.find((c) => c.id === bridgeAB.id)!;
    assert.equal(renderedClip.generationStatus, 'ready');
    const finalFp = resolveLocalMediaFilePath(renderedClip.videoUrl);
    if (finalFp && !createdMediaFiles.includes(finalFp)) {
      createdMediaFiles.push(finalFp);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const fp of createdMediaFiles) {
      fs.rmSync(fp, { force: true });
    }
  }
});
