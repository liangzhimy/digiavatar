import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  BillingService,
  getVideoGenerationCreditCost,
} from '../billing/billingStore.js';
import {
  extractVideoUrlFromPollPayload,
  resolveEffectiveVideoProvider,
} from '../providers/videoProvider.js';
import {
  createPersonaEntity,
  getEffectiveSettings,
  mutateStore,
  saveStore,
} from '../store.js';
import {
  commitVideoCandidate,
  createContinuationClip,
  createVideoClip,
  removeVideoReferenceSlotAt,
  reorderVideoReferenceSlots,
  replaceVideoReferenceSlotAt,
  startVideoClipGeneration,
  updateVideoClip,
} from '../video/videoWorkbenchService.js';

function createTempStorePath(): { dir: string; storePath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-vwb-test-'));
  const storePath = path.join(dir, 'store.json');
  const p1 = createPersonaEntity({
    name: '林知夏',
    initialImageUrl: '/media/p1-face.png',
    profile: { visualStyle: { category: 'cg', presetId: 'cg-guoman-3d' } },
  });
  p1.variants[1]!.committedImageUrl = '/media/p1-turnaround.png';

  const p2 = createPersonaEntity({
    name: '顾沉舟',
    initialImageUrl: '/media/p2-face.png',
  });

  saveStore(
    {
      version: 1,
      personas: [p1, p2],
      videoClips: [],
      favoriteYoliokuIds: [],
      settings: {},
      updatedAt: new Date().toISOString(),
    },
    storePath
  );
  return { dir, storePath };
}

test('视频工作台：从人物建片段自动挂载锁脸+三视图并继承画风，支持跨人物追加引用', () => {
  const { dir, storePath } = createTempStorePath();
  try {
    const personas = mutateStore((s) => s.personas, storePath);
    const p1 = personas[0]!;
    const p2 = personas[1]!;

    // 路径 A：以人物 1 创建视频片段
    const clip = createVideoClip(
      {
        personaIds: [p1.id],
        aspectRatio: '9:16',
        durationSec: 5,
        resolution: '480p',
      },
      storePath
    );

    assert.equal(clip.primaryPersonaId, p1.id);
    assert.deepEqual(clip.referencedPersonaIds, [p1.id]);
    assert.equal(clip.visualStyle?.presetId, 'cg-guoman-3d', '应自动继承主角画风');
    assert.equal(clip.referenceSlots.length, 2, '应自动挂载锁脸照 + 三视图');
    assert.equal(clip.referenceSlots[0]?.imageUrl, '/media/p1-face.png');
    assert.equal(clip.referenceSlots[1]?.imageUrl, '/media/p1-turnaround.png');

    // 路径 B：在工作台中追加引用第二位人物
    const updated = updateVideoClip(
      clip.id,
      { addPersonaIds: [p2.id] },
      storePath
    );
    assert.ok(updated);
    assert.equal(updated.referenceSlots.length, 3);
    assert.ok(updated.referencedPersonaIds.includes(p2.id));
    assert.equal(updated.referenceSlots[2]?.imageUrl, '/media/p2-face.png');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('视频工作台：参考图槽位拖拽排序、原位替换（含防重复）与移除', () => {
  const slots = [
    { id: 's1', name: '图1', imageUrl: '/media/a.png', source: 'persona_face' as const },
    { id: 's2', name: '图2', imageUrl: '/media/b.png', source: 'persona_turnaround' as const },
    { id: 's3', name: '图3', imageUrl: '/media/c.png', source: 'upload' as const },
  ];

  const reordered = reorderVideoReferenceSlots(slots, 2, 0);
  assert.deepEqual(
    reordered.map((s) => s.id),
    ['s3', 's1', 's2']
  );

  const dup = replaceVideoReferenceSlotAt(reordered, 0, {
    name: '重复图',
    imageUrl: '/media/a.png',
    source: 'upload',
  });
  assert.equal(dup.changed, false);
  assert.equal(dup.reason, 'duplicate-url');

  const okReplace = replaceVideoReferenceSlotAt(reordered, 0, {
    name: '新场景',
    imageUrl: '/media/d.png',
    source: 'upload',
  });
  assert.equal(okReplace.changed, true);
  assert.equal(okReplace.slots[0]?.id, 's3', '原位替换应保留槽位 ID');
  assert.equal(okReplace.slots[0]?.imageUrl, '/media/d.png');

  const removed = removeVideoReferenceSlotAt(okReplace.slots, 1);
  assert.deepEqual(
    removed.map((s) => s.id),
    ['s3', 's2']
  );
});

test('视频工作台：分级积分扣费（480P=5 / 720P=10 / 1080P=20）、渲染失败自动退费与尾帧接续连拍', async () => {
  assert.equal(getVideoGenerationCreditCost('480p'), 5);
  assert.equal(getVideoGenerationCreditCost('720p'), 10);
  assert.equal(getVideoGenerationCreditCost('1080p'), 20);

  const { dir, storePath } = createTempStorePath();
  const billing = new BillingService(path.join(dir, 'billing.json'));
  try {
    // 创建一个拥有足够积分的测试用户
    const reg = billing.registerOrLogin({
      username: `vtest_${Date.now()}`,
      password: 'password123',
      mode: 'register',
      agreedCopyright: true,
    });
    assert.equal(reg.ok, true);
    if (!reg.ok) return;
    const userId = reg.user.id;
    // 补充 50 积分
    billing.refundCredit(userId, 50, '测试发券');
    const balanceBefore = billing.getOrDefaultUser(userId).creditsRemaining;

    const p1 = mutateStore((s) => s.personas[0]!, storePath);
    const clip = createVideoClip(
      { personaIds: [p1.id], resolution: '720p', durationSec: 5 },
      storePath
    );

    // 预置已策划提示词（避免单测走外部 LLM）
    const settings = getEffectiveSettings();
    const { computeSkillAndOverlayContentSignature } = await import('../skills/skillRegistry.js');
    const { resolveActiveVideoSkillId } = await import('../agents/videoDirectorAgent.js');
    const skillId = resolveActiveVideoSkillId(settings);
    const sig = computeSkillAndOverlayContentSignature(skillId, {
      stage: 'video',
      stylePresetId: clip.visualStyle?.presetId,
    });
    mutateStore((s) => {
      const target = s.videoClips?.find((c) => c.id === clip.id);
      if (target) {
        target.enginePrompt = '【生成目标】测试视频渲染提示词 @图片1';
        target.enginePromptHashSignature = sig;
        target.skillIdUsed = skillId;
      }
    }, storePath);

    // 1) 模拟失败渲染：应扣除 10 积分后自动退回 10 积分，净消耗 0
    const failedRes = await startVideoClipGeneration({
      clipId: clip.id,
      userId,
      settings,
      customStorePath: storePath,
      billing,
      awaitCompletion: true,
      renderer: {
        render: async () => {
          throw new Error('模拟渲染集群超时');
        },
      },
    });
    assert.equal(failedRes.clip.generationStatus, 'error');
    assert.equal(
      billing.getOrDefaultUser(userId).creditsRemaining,
      balanceBefore,
      '渲染失败必须自动退回已扣积分'
    );

    // 2) 模拟成功渲染 720P：净扣除 10 积分并生成候选版本
    const okRes = await startVideoClipGeneration({
      clipId: clip.id,
      userId,
      settings,
      customStorePath: storePath,
      billing,
      awaitCompletion: true,
      renderer: {
        render: async () => ({
          videoUrl: '/media/mock-video-1.mp4',
          providerUsed: 'volcengine-seedance',
          modelUsed: 'dreamina-seedance-2-5-260628',
          resolutionUsed: '720p',
          durationSecUsed: 5,
        }),
      },
    });
    assert.equal(okRes.creditsCost, 10);
    assert.equal(okRes.clip.generationStatus, 'ready');
    assert.equal(okRes.clip.candidates.length, 1);
    assert.equal(
      billing.getOrDefaultUser(userId).creditsRemaining,
      balanceBefore - 10
    );

    // 3) 定稿 + 尾帧接续创建下一段
    const candId = okRes.clip.candidates[0]!.id;
    const committed = commitVideoCandidate(clip.id, candId, storePath);
    assert.equal(committed?.committedCandidateId, candId);

    const cont = await createContinuationClip({
      sourceClipId: clip.id,
      candidateId: candId,
      customStorePath: storePath,
      frameExtractor: async () => ({
        imageUrl: '/media/mock-tail-frame.jpg',
        timestampSec: 4.88,
        durationSec: 5,
      }),
    });
    assert.equal(cont.tailFrameExtracted, true);
    assert.equal(cont.clip.continueFromClipId, clip.id);
    assert.equal(cont.clip.referenceSlots[0]?.source, 'tail_frame');
    assert.equal(cont.clip.referenceSlots[0]?.imageUrl, '/media/mock-tail-frame.jpg');
    assert.ok(cont.clip.referencedPersonaIds.includes(p1.id));
    assert.equal(cont.clip.visualStyle?.presetId, 'cg-guoman-3d');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('视频双引擎路由与轮询响应解析：默认 Seedance，可切换 MiniMax-H3', () => {
  const base = getEffectiveSettings({
    videoProvider: 'volcengine-seedance',
    seedanceApiKey: 'test-key',
  });
  assert.equal(resolveEffectiveVideoProvider(base), 'volcengine-seedance');

  const h3 = getEffectiveSettings({
    videoProvider: 'minimax-h3',
    seedanceApiKey: 'test-key',
  });
  assert.equal(resolveEffectiveVideoProvider(h3), 'minimax-h3');

  const parsedOk = extractVideoUrlFromPollPayload({
    status: 'succeeded',
    content: { video_url: 'https://cdn.example.com/v.mp4' },
  });
  assert.equal(parsedOk.status, 'succeeded');
  assert.equal(parsedOk.videoUrl, 'https://cdn.example.com/v.mp4');

  const parsedFail = extractVideoUrlFromPollPayload({ status: 'failed' });
  assert.equal(parsedFail.status, 'failed');
});
