import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPersonaEntity } from '../store.js';
import { createFixedClock } from '../operation/clock.js';
import { createOperationDb } from '../operation/db.js';
import { PHOTOGRAPHY_METHODS_CATALOG } from '../operation/photographyService.js';
import { createWorkWithInitialRevision } from '../operation/reviewService.js';
import {
  appendSeriesEpisode,
  approveOperationVideoDraft,
  assertParticipantsAuthorized,
  buildRetrospectiveAlbumSummary,
  createOperationRelationship,
  createOperationSeries,
  createOperationSpace,
  createOperationVideoDraftFromWork,
  createWardrobeItem,
  listOperationSeries,
  listOperationSpaces,
  listWardrobeItems,
  renderMissingVideoSegments,
  revokeRelationshipAuthorization,
  revokeSeriesEpisode,
  updateWardrobeItemStatus,
} from '../operation/worldAndVideoService.js';

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-op-phaseb-'));
  const db = createOperationDb(path.join(dir, 'operations.db'));
  const persona = createPersonaEntity({
    name: '林小满',
    initialImageUrl: '/media/lin-face.png',
  });
  return {
    dir,
    db,
    persona,
    userId: 'user-default',
    clock: createFixedClock('2026-12-21T01:00:00.000Z'),
    cleanup: () => {
      try {
        db.close();
      } catch {
        // ignore
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('B01 + B02 + B03：衣橱物品停用不再选用、固定空间多角度档案、关系撤回授权立即拦截、20 种摄影方式完备', () => {
  const env = makeTempEnv();
  try {
    // B01 衣橱与物品库
    const coat = createWardrobeItem(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: env.persona.id,
        name: '米色双面呢羊毛短外套',
        category: 'outfit',
        color: '米白色',
        material: '精纺羊毛',
        seasons: ['秋', '冬'],
        referenceUrls: ['/media/coat-front.png', '/media/coat-side.png'],
        isLocked: true,
      },
      env.clock
    );
    assert.equal(listWardrobeItems(env.db, env.userId, env.persona.id, { activeOnly: true }).length, 1);

    updateWardrobeItemStatus(env.db, env.userId, env.persona.id, coat.id, { active: false }, env.clock);
    assert.equal(
      listWardrobeItems(env.db, env.userId, env.persona.id, { activeOnly: true }).length,
      0,
      '停用后的衣橱物品不得再被新计划选用'
    );

    // B02 固定空间与关系档案
    const room = createOperationSpace(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: env.persona.id,
        name: '上海老洋房画室',
        layoutNote: '北侧落地窗，窗下原木画桌，东墙书架，西角单人床',
        angleRefs: [
          { angle: '窗边正面', imageUrl: '/media/room-a.png' },
          { angle: '画桌斜侧', imageUrl: '/media/room-b.png' },
          { angle: '门口广角', imageUrl: '/media/room-c.png' },
        ],
        fixedItems: ['原木画桌', '复古台灯', '藤编猫窝'],
      },
      env.clock
    );
    assert.equal(listOperationSpaces(env.db, env.userId, env.persona.id)[0]?.angleRefs.length, 3);
    assert.equal(room.fixedItems.length, 3);

    const friend = createOperationRelationship(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: env.persona.id,
        name: '朋友阿梨',
        kind: 'friend',
        relationshipStage: '多年闺蜜',
        appearanceScope: '花市与日常合拍',
        authorized: true,
        referenceImageUrl: '/media/ali-ref.png',
      },
      env.clock
    );
    assert.equal(
      assertParticipantsAuthorized(env.db, env.userId, env.persona.id, ['林小满', '朋友阿梨']).ok,
      true
    );

    revokeRelationshipAuthorization(env.db, env.userId, env.persona.id, friend.id, env.clock);
    const afterRevoke = assertParticipantsAuthorized(env.db, env.userId, env.persona.id, [
      '林小满',
      '朋友阿梨',
    ]);
    assert.equal(afterRevoke.ok, false, '撤回授权后必须禁止继续调用该角色素材');
    assert.deepEqual(afterRevoke.blockedNames, ['朋友阿梨']);

    // B03 摄影方式扩展
    const ids = new Set(PHOTOGRAPHY_METHODS_CATALOG.map((m) => m.id));
    assert.ok(ids.size >= 20);
    assert.equal(ids.has('rear_timer_selfie'), true);
    assert.equal(ids.has('back_view'), true);
    assert.equal(ids.has('fixed_camera'), true);
    assert.equal(ids.has('pet_photo'), true);
    assert.equal(ids.has('group_photo'), true);
    assert.equal(ids.has('video_frame_style'), true);
  } finally {
    env.cleanup();
  }
});

test('B04 + B05：三期插画展连载与撤销第2期联动提示第3期修订 + 跨事件回顾相册 + 未授权声音禁合成与短视频断点续渲', async () => {
  const env = makeTempEnv();
  try {
    // B04 连载与回顾
    const ser = createOperationSeries(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: env.persona.id,
        title: '冬季插画展筹备日记',
        theme: '从配色卡壳到明信片出街',
        openThreads: ['装裱边框未确定'],
      },
      env.clock
    );
    const ep1 = appendSeriesEpisode(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: env.persona.id,
        seriesId: ser.id,
        localDate: '2026-12-22',
        title: '第1期：画桌配色卡壳',
        summary: '试了五组水彩仍不够明快',
        eventId: 'ev-1',
      },
      env.clock
    );
    const ep2 = appendSeriesEpisode(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: env.persona.id,
        seriesId: ser.id,
        localDate: '2026-12-24',
        title: '第2期：花市偶遇鹅黄小雏菊',
        summary: '带回花束作为灵感',
        eventId: 'ev-2',
      },
      env.clock
    );
    const ep3 = appendSeriesEpisode(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: env.persona.id,
        seriesId: ser.id,
        localDate: '2026-12-27',
        title: '第3期：小雏菊配色明信片落地',
        summary: '沿用第2期花束颜色印出明信片',
        eventId: 'ev-3',
      },
      env.clock
    );
    assert.deepEqual([ep1.episodeNumber, ep2.episodeNumber, ep3.episodeNumber], [1, 2, 3]);

    const revRes = revokeSeriesEpisode(env.db, env.userId, env.persona.id, ep2.id, env.clock);
    assert.deepEqual(revRes.flaggedEpisodeIds, [ep3.id], '撤销第 2 期后第 3 期必须提示修订');
    const updatedSeries = listOperationSeries(env.db, env.userId, env.persona.id)[0]!;
    assert.equal(updatedSeries.episodes[2]?.status, 'needs_revision');
    assert.ok(updatedSeries.episodes[2]?.revisionWarning?.includes('第 2 期已撤销'));

    // 创建作品用于 B04 回顾相册与 B05 短视频草稿
    const workRes = createWorkWithInitialRevision(env.db, {
      ownerUserId: env.userId,
      personaId: env.persona.id,
      plan: {
        id: 'plan-b05',
        ownerUserId: env.userId,
        personaId: env.persona.id,
        runId: null,
        localDate: '2026-12-24',
        eventId: 'ev-2',
        revision: 1,
        status: 'produced',
        platformId: 'xiaohongshu',
        pillar: '配色',
        angle: '花市',
        title: '花市寻色日记',
        layoutMode: 'life_album',
        seriesId: ser.id,
        selectedReason: null,
        skipReason: null,
        scoreBreakdown: null,
        candidates: [],
        cameraSignature: 'mix',
        estimatedUnits: 12,
        createdAt: env.clock.now().toISOString(),
        updatedAt: env.clock.now().toISOString(),
      },
      shootId: 'shoot-b05',
      post: {
        id: 'post-b05',
        personaId: env.persona.id,
        personaName: env.persona.name,
        platformId: 'xiaohongshu',
        platformName: '小红书',
        aspectRatio: '3:4',
        topic: '花市寻色',
        title: '花市寻色日记',
        titleOptions: ['花市寻色日记'],
        body: '出门去花市找鹅黄色，带回家插进花瓶。',
        hashtags: ['插画日常', '配色灵感', 'AI虚拟日常'],
        spokenScript: '今天去花市找颜色。挑了一束鹅黄色小雏菊。回家插进花瓶刚好点亮画桌。',
        slides: [
          {
            id: 'sl1',
            index: 0,
            role: 'cover',
            visualBrief: '玄关镜自拍',
            imageUrl: '/media/b05-1.png',
            generationStatus: 'ready',
            overlayTemplate: 'clean-photo',
            overlayTheme: 'warm-ivory',
            overlayPosition: 'top',
            overlayBadge: '',
            overlayHeadline: '',
            overlaySubline: '',
            overlayFontScale: 1,
          },
          {
            id: 'sl2',
            index: 1,
            role: 'scene',
            visualBrief: '花市空镜',
            imageUrl: '/media/b05-2.png',
            generationStatus: 'ready',
            overlayTemplate: 'clean-photo',
            overlayTheme: 'warm-ivory',
            overlayPosition: 'bottom',
            overlayBadge: '',
            overlayHeadline: '',
            overlaySubline: '',
            overlayFontScale: 1,
          },
          {
            id: 'sl3',
            index: 2,
            role: 'summary',
            visualBrief: '花瓶静物',
            imageUrl: '/media/b05-3.png',
            generationStatus: 'ready',
            overlayTemplate: 'clean-photo',
            overlayTheme: 'warm-ivory',
            overlayPosition: 'bottom',
            overlayBadge: '',
            overlayHeadline: '',
            overlaySubline: '',
            overlayFontScale: 1,
          },
        ],
        createdAt: env.clock.now().toISOString(),
        updatedAt: env.clock.now().toISOString(),
      },
      orderedCandidateIds: ['c1', 'c2', 'c3'],
      disclosureText: '本内容由虚拟插画师林小满 AI 创作',
      factSources: [{ type: 'event', id: 'ev-2', summary: '花市' }],
      clock: env.clock,
    });

    const retro = buildRetrospectiveAlbumSummary(
      env.db,
      env.userId,
      env.persona.id,
      '2026-12-21',
      '2026-12-27'
    );
    assert.equal(retro.isRetrospective, true);
    assert.equal(retro.photos.length, 1);
    assert.deepEqual(retro.sourceEventIds, ['ev-2']);

    // B05：未授权声音严禁批准与合成
    const unauthDraft = createOperationVideoDraftFromWork(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: env.persona.id,
        workId: workRes.work.id,
        voiceAuthorized: false,
      },
      env.clock
    );
    assert.throws(
      () => approveOperationVideoDraft(env.db, env.userId, env.persona.id, unauthDraft.id, env.clock),
      /声音素材尚未获得授权/
    );

    // 授权声音 -> 批准 -> 第 2 段中断失败 -> 恢复续渲仅补渲染第 2 段（已渲染片段不重做！）
    const authDraft = createOperationVideoDraftFromWork(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: env.persona.id,
        workId: workRes.work.id,
        voiceAuthorized: true,
        voiceAssetId: 'voice-lin-authorized-01',
      },
      env.clock
    );
    approveOperationVideoDraft(env.db, env.userId, env.persona.id, authDraft.id, env.clock);

    const pass1 = await renderMissingVideoSegments(env.db, {
      ownerUserId: env.userId,
      personaId: env.persona.id,
      draftId: authDraft.id,
      renderSegmentFn: async (seg) => {
        if (seg.segmentIndex === 1) throw new Error('NETWORK_INTERRUPT');
        return `/media/vid-seg-${seg.segmentIndex}.mp4`;
      },
      clock: env.clock,
    });
    assert.equal(pass1.draft.status, 'partial_failed');
    assert.equal(pass1.renderedNowCount, 2);

    const pass2 = await renderMissingVideoSegments(env.db, {
      ownerUserId: env.userId,
      personaId: env.persona.id,
      draftId: authDraft.id,
      renderSegmentFn: async (seg) => `/media/vid-seg-${seg.segmentIndex}-retry.mp4`,
      clock: env.clock,
    });
    assert.equal(pass2.draft.status, 'ready');
    assert.equal(pass2.renderedNowCount, 1, '断点续渲应仅补渲染缺失的 1 段');
    assert.equal(pass2.skippedExistingCount, 2, '已渲染的 2 段绝不重复渲染');
  } finally {
    env.cleanup();
  }
});
