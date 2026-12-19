import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BillingService } from '../billing/billingStore.js';
import { createPersonaEntity, getEffectiveSettings, mutateStore } from '../store.js';
import { createIpPostFromPhotoShoot } from '../ip/ipPostService.js';
import { createFixedClock } from '../operation/clock.js';
import { createOperationDb } from '../operation/db.js';
import { saveOperationProfile } from '../operation/profileService.js';
import { createLifeEvent } from '../operation/lifeService.js';
import { planDailyContentTopic } from '../operation/contentPlanService.js';
import {
  executeOperationPhotoShoot,
  PHOTOGRAPHY_METHODS_CATALOG,
  planAndSaveOperationShots,
  validateAndRepairShotPlan,
} from '../operation/photographyService.js';
import {
  curateAndTargetedReshoot,
  curateShootCandidates,
} from '../operation/photoEditorService.js';
import {
  detectGroundedPostConflicts,
  generateGroundedOperationPost,
} from '../operation/postEditorService.js';
import type { OperationAiAdapter } from '../agents/operationAgents.js';
import type { CandidateImage } from '../types.js';
import type { PhotographyMethodId } from '../operation/types.js';

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-op-stage2-'));
  const db = createOperationDb(path.join(dir, 'operations.db'));
  const billing = new BillingService(path.join(dir, 'billing.json'));
  const storePath = path.join(dir, 'store.json');
  billing.mutate((d) => {
    d.users[0]!.creditsRemaining = 200;
  });
  const persona = createPersonaEntity({
    name: '林小满',
    tagline: '插画师色彩日记',
    roleBadge: '虚拟插画师',
    initialImageUrl: '/media/linxiaoman-face.png',
    profile: {
      outfitSummary: ['米色羊毛短外套配深灰百褶裙'],
      ipStrategy: {
        identitySource: 'virtual_ip',
        bioOneLiner: '插画师 · 颜色收集者',
        niche: '插画与生活美学',
        targetAudience: '喜欢慢生活与插画的读者',
        voiceTone: '温暖真诚、关注细节',
        catchphrases: ['记在配色本里'],
        contentPillars: ['配色灵感', '插画进度', '日常碎片'],
        primaryPlatforms: ['xiaohongshu'],
        forbiddenWords: ['全网第一'],
      },
    },
  });
  mutateStore((s) => {
    s.personas = [persona];
  }, storePath);
  return {
    dir,
    db,
    billing,
    storePath,
    persona,
    userId: 'user-default',
    settings: getEffectiveSettings({ openaiApiKey: 'test-key', enableVisionQa: true }),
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

test('A07：19 种结构化摄影方式完备 + 独处无支架自动拦截朋友他拍 + 无人空镜绝不传人脸参考', async () => {
  assert.ok(PHOTOGRAPHY_METHODS_CATALOG.length >= 19, '必须支持至少 19 种结构化摄影方式');

  // 1. 独处且无支架反例：不能安排 friend_candid / distant_street
  const soloCheck = validateAndRepairShotPlan(
    [
      {
        shotId: 's1',
        methodId: 'friend_candid' as PhotographyMethodId,
        cameraOwner: 'friend' as 'self' | 'friend' | 'tripod' | 'fixed' | 'none',
        device: '手机后置',
        distance: '远距离',
        angle: '侧拍',
        framing: '全身',
        action: '在公园长椅画速写',
        expression: '专注',
        outfit: '',
        location: '复兴公园',
        lighting: '午后自然光',
        subject: '林小满',
        requiresPerson: true,
        requiresFaceLock: true,
        sceneDetail: '远距离抓拍林小满在长椅画画',
      },
      {
        shotId: 's2',
        methodId: 'empty_environment' as PhotographyMethodId,
        cameraOwner: 'none' as 'self' | 'friend' | 'tripod' | 'fixed' | 'none',
        device: '手机后置',
        distance: '中景',
        angle: '平视',
        framing: '全景',
        action: '静止环境画面',
        expression: '微笑', // 错误填了表情，校验器应自动清空并关掉 requiresPerson/requiresFaceLock
        outfit: '米色外套',
        location: '花市入口',
        lighting: '柔和日光',
        subject: '花市入口鲜花摊位',
        requiresPerson: true,
        requiresFaceLock: true,
        sceneDetail: '花市入口满满鲜花与暖阳',
      },
    ],
    {
      personaName: '林小满',
      participants: ['林小满'],
      props: ['速写本'],
      hasStandOrTripod: false,
      sharedOutfit: '米色羊毛外套',
    }
  );

  assert.equal(soloCheck.shots[0]!.methodId, 'front_selfie', '独处无支架必须禁止朋友他拍并调整为合理自拍');
  assert.equal(soloCheck.shots[0]!.outfit, '米色羊毛外套', '同组人物镜头应补齐统一服装');
  assert.equal(soloCheck.shots[1]!.requiresPerson, false, '环境空镜必须关闭人物要求');
  assert.equal(soloCheck.shots[1]!.requiresFaceLock, false, '环境空镜绝不能强制锁脸');
  assert.equal(soloCheck.adjustments.length, 1);

  // 2. 花市样例：混合视角（镜自拍 + 环境空镜 + 朋友他拍 + 第一视角手部 + 静物），验证空镜零参考图
  const env = makeTempEnv();
  try {
    const clock = createFixedClock('2026-12-24T02:00:00.000Z');
    const profile = saveOperationProfile(
      env.db,
      {
        ownerUserId: env.userId,
        persona: env.persona,
        budget: { perPostUnits: 20, dailyUnits: 25, monthlyUnits: 100 },
        personaExtension: { city: '上海', occupation: '插画师', currentGoal: '准备插画展' },
      },
      clock
    );
    const event = createLifeEvent(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: env.persona.id,
        localDate: '2026-12-24',
        startTime: '14:00',
        endTime: '16:30',
        title: '和阿梨逛复兴路花市找配色灵感',
        location: '复兴路花市',
        participants: ['林小满', '朋友阿梨'],
        props: ['小雏菊花束', '米色外套'],
        actionSummary: '挑选小雏菊记录冬日暖黄配色',
      },
      clock
    );

    const adapter: OperationAiAdapter = {
      planDailyTopics: async () => ({
        shouldCreate: true,
        skipReason: '',
        candidates: [
          {
            candidateKey: 'c1',
            eventId: event.id,
            pillar: '配色灵感',
            angle: '从出门到回家花瓶的完整寻色故事',
            title: '周四去花市偷一点鹅黄色回来',
            cameraSignature: 'mixed_market_story',
            layoutMode: 'life_album',
            rationale: '有出门、市集、互动、第一视角与回家静物完整叙事',
            scores: { personaFit: 9, audienceValue: 9, storyContinuity: 10, visualDiversity: 10, budgetEfficiency: 8 },
            riskFlags: [],
          },
        ],
      }),
      planMixedAlbumShots: async () => ({
        albumTitle: '复兴路花市寻色记',
        directorSummary: '玄关镜自拍出发 → 花市入口空镜 → 朋友抓拍挑花 → 手持小雏菊第一视角 → 回家花瓶静物',
        sharedOutfit: '米色羊毛外套配深灰围巾',
        sharedLighting: '冬日下午三点柔和自然光',
        shots: [
          {
            shotId: 's_mirror',
            methodId: 'mirror_selfie',
            photoStyle: 'natural',
            shotTitle: '出门前玄关镜自拍',
            cameraOwner: 'self',
            device: '手机后置对镜',
            distance: '中距离',
            angle: '平视',
            framing: '半身',
            action: '整理围巾准备出门',
            expression: '轻微笑意',
            outfit: '米色羊毛外套配深灰围巾',
            location: '居家玄关全身镜前',
            lighting: '玄关暖光混自然窗光',
            subject: '林小满对镜自拍',
            requiresPerson: true,
            requiresFaceLock: true,
            assetIds: [],
            narrativeRole: 'opening',
            required: true,
            sceneDetail: '出门前在玄关镜前手持手机对镜记录今日穿搭',
          },
          {
            shotId: 's_empty',
            methodId: 'empty_environment',
            photoStyle: 'natural',
            shotTitle: '花市入口空镜',
            cameraOwner: 'none',
            device: '手机后置',
            distance: '中远景',
            angle: '平视',
            framing: '全景',
            action: '环境定场',
            expression: '',
            outfit: '',
            location: '复兴路花市入口',
            lighting: '柔和冬日斜阳',
            subject: '层层叠叠的鲜花摊位与玻璃棚顶',
            requiresPerson: false,
            requiresFaceLock: false,
            assetIds: [],
            narrativeRole: 'process',
            required: true,
            sceneDetail: '无人正脸的花市入口通道，暖阳穿过棚顶照在白色与鹅黄色鲜花上',
          },
          {
            shotId: 's_friend',
            methodId: 'friend_candid',
            photoStyle: 'natural',
            shotTitle: '朋友抓拍挑花瞬间',
            cameraOwner: 'friend',
            device: '手机后置',
            distance: '中距离',
            angle: '微侧拍',
            framing: '半身',
            action: '低头轻嗅一束小雏菊',
            expression: '自然专注微扬嘴角',
            outfit: '米色羊毛外套配深灰围巾',
            location: '花市鲜花摊位前',
            lighting: '柔和自然散射光',
            subject: '林小满在花摊前挑花',
            requiresPerson: true,
            requiresFaceLock: true,
            assetIds: [],
            narrativeRole: 'climax',
            required: true,
            sceneDetail: '朋友自然抓拍林小满弯腰挑选鹅黄色小雏菊的瞬间',
          },
          {
            shotId: 's_hand',
            methodId: 'hand_pov',
            photoStyle: 'natural',
            shotTitle: '手持小雏菊第一视角',
            cameraOwner: 'self',
            device: '手机后置',
            distance: '近距离',
            angle: '微俯拍',
            framing: '特写',
            action: '单手捧着牛皮纸包裹的小雏菊',
            expression: '',
            outfit: '',
            location: '花市出口林荫道',
            lighting: '暖阳透过树影',
            subject: '牛皮纸小雏菊花束与手部袖口',
            requiresPerson: false,
            requiresFaceLock: false,
            assetIds: [],
            narrativeRole: 'detail',
            required: false,
            sceneDetail: '第一人称俯拍手捧鹅黄色小雏菊，米色袖口微微入画',
          },
          {
            shotId: 's_still',
            methodId: 'still_life',
            photoStyle: 'natural',
            shotTitle: '回家花瓶静物',
            cameraOwner: 'none',
            device: '手机后置',
            distance: '近中景',
            angle: '微俯拍',
            framing: '静物中景',
            action: '花瓶静置桌面',
            expression: '',
            outfit: '',
            location: '窗边画桌',
            lighting: '傍晚室内柔和侧窗光',
            subject: '透明玻璃花瓶里的小雏菊与水彩本',
            requiresPerson: false,
            requiresFaceLock: false,
            assetIds: [],
            narrativeRole: 'closing',
            required: true,
            sceneDetail: '刚插进玻璃瓶的小雏菊静静立在画桌旁，旁边摊开水彩配色本',
          },
        ],
      }),
    };

    const plan = await planDailyContentTopic(env.db, {
      ownerUserId: env.userId,
      persona: env.persona,
      profile,
      localDate: '2026-12-24',
      remainingDailyUnits: 25,
      remainingMonthlyUnits: 100,
      settings: env.settings,
      aiAdapter: adapter,
      clock,
    });

    const shotPlanRes = await planAndSaveOperationShots(env.db, {
      ownerUserId: env.userId,
      persona: env.persona,
      profile,
      contentPlan: plan,
      event,
      shotCount: 5,
      settings: env.settings,
      aiAdapter: adapter,
      clock,
    });

    const distinctMethods = new Set(shotPlanRes.shots.map((s) => s.methodId));
    assert.ok(distinctMethods.size >= 4, '花市样例应包含至少 4 种摄影方式');
    assert.ok(shotPlanRes.shots.some((s) => !s.requiresPerson), '必须包含无人画面');

    const recordedCalls: Array<{ prompt: string; refCount: number }> = [];
    const exec = await executeOperationPhotoShoot(
      env.db,
      env.billing,
      {
        ownerUserId: env.userId,
        persona: env.persona,
        profile,
        contentPlan: plan,
        shots: shotPlanRes.shots,
        clock,
      },
      {
        customStorePath: env.storePath,
        settingsOverride: env.settings,
        planPromptFn: async ({ customPromptNote }) => ({
          directorSummary: '测试导演',
          imagePrompt: `PERSON_SHOT: ${customPromptNote}`,
        }),
        generateImageFn: async ({ prompt, referenceUrls, aspectRatio }) => {
          recordedCalls.push({ prompt, refCount: referenceUrls?.length || 0 });
          return {
            imageUrl: `/media/mock-shot-${recordedCalls.length}.png`,
            modelLabel: 'mock-image',
            aspectRatio,
          };
        },
        runQaFn: async () => ({
          status: 'pass',
          summary: '自然可信',
          issues: [],
          checkedAt: clock.now().toISOString(),
          rubricSource: 'ip-photo-qa',
        }),
      }
    );

    assert.equal(exec.generatedCount, 5);
    assert.equal(exec.totalSettledUnits, 5);
    // 核实：2 张人物镜带了锁脸参考(refCount=1)，3 张无人镜参考图严格为 0！
    assert.equal(recordedCalls[0]?.refCount, 1, '镜子自拍应带锁脸参考');
    assert.equal(recordedCalls[1]?.refCount, 0, '花市入口空镜严禁强制附加锁脸参考');
    assert.equal(recordedCalls[2]?.refCount, 1, '朋友他拍应带锁脸参考');
    assert.equal(recordedCalls[3]?.refCount, 0, '手部第一视角严禁强制附加锁脸参考');
    assert.equal(recordedCalls[4]?.refCount, 0, '花瓶静物严禁强制附加锁脸参考');

    // 断点续拍：再次调用 executeOperationPhotoShoot，已完成 5 张全部复用，0 重复生图、0 重复扣费
    const rerun = await executeOperationPhotoShoot(
      env.db,
      env.billing,
      {
        ownerUserId: env.userId,
        persona: env.persona,
        profile,
        contentPlan: plan,
        shots: exec.shots,
        existingShootId: exec.shoot.id,
        clock,
      },
      {
        customStorePath: env.storePath,
        settingsOverride: env.settings,
      }
    );
    assert.equal(rerun.generatedCount, 0);
    assert.equal(rerun.reusedCount, 5);
    assert.equal(rerun.totalSettledUnits, 0);
  } finally {
    env.cleanup();
  }
});

test('A08 / T08 / T09：八张候选精准选片（手选第7张为封面、淘汰坏图第1张和重复图第8张、空镜不因无人脸失败）+ 质检超时转人工与补拍上限 1 次', async () => {
  const env = makeTempEnv();
  try {
    const clock = createFixedClock('2026-12-24T03:00:00.000Z');
    const makeCand = (
      id: string,
      url: string,
      title: string,
      qaReview: CandidateImage['qaReview']
    ): CandidateImage => ({
      id,
      imageUrl: url,
      prompt: 'p',
      viewSpec: 'v',
      aspectRatio: '3:4',
      skillIdUsed: 'test',
      skillHashSignature: '',
      modelLabel: 'mock',
      referenceUrls: [],
      shotTitle: title,
      sceneDetail: title,
      qaReview,
      createdAt: clock.now().toISOString(),
    });

    const passQa = {
      status: 'pass' as const,
      summary: '通过',
      issues: [],
      checkedAt: clock.now().toISOString(),
      rubricSource: 'ip-photo-qa',
    };

    // T08：构造 8 张候选 —— c1 坏图（手部畸形）、c3 无人空镜带误报“无人脸”但仍应合格、c7 手选封面、c8 与 c2 重复
    const candidates = [
      {
        candidate: makeCand('c1', '/media/1.png', '坏图自拍', {
          status: 'warning',
          summary: '手部严重多指畸形',
          issues: [{ category: '肢体', severity: 'high', description: '右手多指畸形', fixHint: '重修' }],
          checkedAt: clock.now().toISOString(),
          rubricSource: 'ip-photo-qa',
        }),
        shotPlan: {
          shotId: 's1',
          requiresPerson: true,
          narrativeRole: 'opening' as const,
          shotIndex: 0,
        } as any,
      },
      {
        candidate: makeCand('c2', '/media/2.png', '朋友拍挑花', passQa),
        shotPlan: { shotId: 's2', requiresPerson: true, narrativeRole: 'process' as const, shotIndex: 1 } as any,
      },
      {
        candidate: makeCand('c3', '/media/3.png', '花市入口空镜', {
          status: 'warning',
          summary: '画面中无人脸',
          issues: [{ category: '人脸', severity: 'high', description: '未检出人物人脸', fixHint: '' }],
          checkedAt: clock.now().toISOString(),
          rubricSource: 'ip-photo-qa',
        }),
        shotPlan: { shotId: 's3', requiresPerson: false, narrativeRole: 'process' as const, shotIndex: 2 } as any,
      },
      {
        candidate: makeCand('c4', '/media/4.png', '手拿小雏菊', passQa),
        shotPlan: { shotId: 's4', requiresPerson: false, narrativeRole: 'detail' as const, shotIndex: 3 } as any,
      },
      {
        candidate: makeCand('c5', '/media/5.png', '抱花抓拍', passQa),
        shotPlan: { shotId: 's5', requiresPerson: true, narrativeRole: 'climax' as const, shotIndex: 4 } as any,
      },
      {
        candidate: makeCand('c6', '/media/6.png', '花瓶静物', passQa),
        shotPlan: { shotId: 's6', requiresPerson: false, narrativeRole: 'closing' as const, shotIndex: 5 } as any,
      },
      {
        candidate: makeCand('c7', '/media/7.png', '玄关镜自拍（手选封面）', passQa),
        shotPlan: { shotId: 's7', requiresPerson: true, narrativeRole: 'opening' as const, shotIndex: 6 } as any,
      },
      {
        candidate: makeCand('c8', '/media/2.png', '重复挑花图', passQa), // 与 c2 同图重复
        shotPlan: { shotId: 's8', requiresPerson: true, narrativeRole: 'process' as const, shotIndex: 7 } as any,
        duplicateOfCandidateId: 'c2',
      },
    ];

    const resT08 = await curateShootCandidates(env.db, {
      ownerUserId: env.userId,
      personaId: env.persona.id,
      planId: 'plan-t08',
      shootId: 'shoot-t08',
      candidates,
      manualCoverCandidateId: 'c7',
      manualSelectedCandidateIds: ['c7'],
      maxCount: 6,
      clock,
    });

    assert.equal(resT08.curation.coverCandidateId, 'c7', '手选合格的第 7 张必须作为封面');
    assert.equal(resT08.curation.selectedCandidateIds[0], 'c7');
    assert.equal(resT08.curation.selectedCandidateIds.includes('c1'), false, '坏图第 1 张必须淘汰');
    assert.equal(resT08.curation.selectedCandidateIds.includes('c8'), false, '重复图第 8 张必须淘汰');
    assert.equal(resT08.curation.selectedCandidateIds.includes('c3'), true, '无人空镜绝不因无人脸而失败');
    assert.equal(resT08.curation.selectedCandidateIds.length, 6);

    // T09：质检超时/不可用 + 必需镜头失败且允许补拍 -> 补拍最多 1 次，失败后转人工复核不自动标通过
    const profileAllowReshoot = saveOperationProfile(
      env.db,
      {
        ownerUserId: env.userId,
        persona: env.persona,
        allowAutoReshoot: true,
        maxReshootPerShot: 1,
        budget: { perPostUnits: 20, dailyUnits: 25, monthlyUnits: 100 },
        personaExtension: { currentGoal: '插画展' },
      },
      clock
    );
    const ev = createLifeEvent(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: env.persona.id,
        localDate: '2026-12-24',
        startTime: '10:00',
        endTime: '11:00',
        title: '室内画桌整理',
        location: '居家画桌',
        participants: ['林小满'],
        props: ['水彩本'],
        actionSummary: '整理画具',
      },
      clock
    );
    const planT09 = await planDailyContentTopic(env.db, {
      ownerUserId: env.userId,
      persona: env.persona,
      profile: profileAllowReshoot,
      localDate: '2026-12-24',
      remainingDailyUnits: 25,
      remainingMonthlyUnits: 100,
      settings: env.settings,
      aiAdapter: {
        planDailyTopics: async () => ({
          shouldCreate: true,
          skipReason: '',
          candidates: [
            {
              candidateKey: 'c1',
              eventId: ev.id,
              pillar: '插画进度',
              angle: '画桌整理',
              title: '画桌整理记录',
              cameraSignature: 'desk_story',
              layoutMode: 'life_album',
              rationale: '日常记录',
              scores: { personaFit: 9, audienceValue: 8, storyContinuity: 8, visualDiversity: 8, budgetEfficiency: 8 },
              riskFlags: [],
            },
          ],
        }),
      },
      clock,
    });

    const shotsT09 = await planAndSaveOperationShots(env.db, {
      ownerUserId: env.userId,
      persona: env.persona,
      profile: profileAllowReshoot,
      contentPlan: planT09,
      event: ev,
      shotCount: 4,
      settings: env.settings,
      aiAdapter: {
        planMixedAlbumShots: async () => ({
          albumTitle: '画桌整理',
          directorSummary: '4 镜测试',
          sharedOutfit: '针织开衫',
          sharedLighting: '窗边自然光',
          shots: [1, 2, 3, 4].map((n) => ({
            shotId: `req_s${n}`,
            methodId: n === 1 ? 'front_selfie' : 'still_life',
            photoStyle: 'natural',
            shotTitle: `镜头 ${n}`,
            cameraOwner: n === 1 ? 'self' : 'none',
            device: '手机',
            distance: '近景',
            angle: '平视',
            framing: '半身',
            action: '整理',
            expression: '',
            outfit: '针织开衫',
            location: '画桌',
            lighting: '自然光',
            subject: '画桌',
            requiresPerson: n === 1,
            requiresFaceLock: n === 1,
            assetIds: [],
            narrativeRole: 'process',
            required: true,
            sceneDetail: `画面 ${n}`,
          })),
        }),
      },
      clock,
    });

    // 首轮：第 1 镜生成坏图（触发补拍），第 2 镜 QA 超时 error，其余 pass
    let genAttempt = 0;
    const execT09 = await executeOperationPhotoShoot(
      env.db,
      env.billing,
      {
        ownerUserId: env.userId,
        persona: env.persona,
        profile: profileAllowReshoot,
        contentPlan: planT09,
        shots: shotsT09.shots,
        clock,
      },
      {
        customStorePath: env.storePath,
        settingsOverride: env.settings,
        planPromptFn: async () => ({ directorSummary: 'd', imagePrompt: 'p' }),
        generateImageFn: async ({ aspectRatio }) => ({
          imageUrl: `/media/t09-init-${++genAttempt}.png`,
          modelLabel: 'mock',
          aspectRatio,
        }),
        runQaFn: async ({ candidateImageUrl }) => {
          if (candidateImageUrl.includes('init-1')) {
            return {
              status: 'warning',
              summary: '严重崩坏',
              issues: [{ category: '人脸', severity: 'high', description: '五官换脸漂移', fixHint: '重拍' }],
              checkedAt: clock.now().toISOString(),
              rubricSource: 'ip-photo-qa',
            };
          }
          if (candidateImageUrl.includes('init-2')) {
            throw new Error('QA_TIMEOUT');
          }
          return passQa;
        },
      }
    );

    let reshootCalls = 0;
    const curatedT09 = await curateAndTargetedReshoot(
      env.db,
      env.billing,
      {
        ownerUserId: env.userId,
        persona: env.persona,
        profile: profileAllowReshoot,
        contentPlan: planT09,
        shoot: execT09.shoot,
        clock,
      },
      {
        customStorePath: env.storePath,
        settingsOverride: env.settings,
        planPromptFn: async () => ({ directorSummary: 'd', imagePrompt: 'p' }),
        generateImageFn: async () => {
          reshootCalls++;
          throw new Error('RESHOOT_PROVIDER_FAIL');
        },
      }
    );

    assert.equal(reshootCalls, 1, '缺失必需镜头最多只补拍 1 次，绝不无限重试');
    assert.deepEqual(curatedT09.reshotShotIds, ['req_s1']);
    assert.equal(curatedT09.curation.needsHumanReview, true, '质检超时与补拍失败必须标记待人工复核');
    assert.ok(curatedT09.curation.reviewReason && curatedT09.curation.reviewReason.includes('视觉质检'));
  } finally {
    env.cleanup();
  }
});

test('A09：基于有序成片生成生活相册图文（零新增生图费用、无大字封面、严格保序、移除花束检测事实冲突）', async () => {
  const env = makeTempEnv();
  try {
    const clock = createFixedClock('2026-12-24T04:00:00.000Z');
    const profile = saveOperationProfile(
      env.db,
      {
        ownerUserId: env.userId,
        persona: env.persona,
        budget: { perPostUnits: 20, dailyUnits: 25, monthlyUnits: 100 },
        personaExtension: {
          currentGoal: '插画展',
          disclosureText: '本内容由虚拟插画师林小满 AI 自主创作，属虚构生活日记',
        },
      },
      clock
    );
    const event = createLifeEvent(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: env.persona.id,
        localDate: '2026-12-24',
        startTime: '14:00',
        endTime: '16:00',
        title: '居家整理旧旅行照片取色',
        location: '居家书桌',
        participants: ['林小满'],
        props: ['旧旅行相册'],
        actionSummary: '用旧胶片相册提炼暖橘配色',
        state: 'completed',
      },
      clock
    );
    const plan = await planDailyContentTopic(env.db, {
      ownerUserId: env.userId,
      persona: env.persona,
      profile,
      localDate: '2026-12-24',
      remainingDailyUnits: 25,
      remainingMonthlyUnits: 100,
      settings: env.settings,
      aiAdapter: {
        planDailyTopics: async () => ({
          shouldCreate: true,
          skipReason: '',
          candidates: [
            {
              candidateKey: 'c1',
              eventId: event.id,
              pillar: '配色灵感',
              angle: '旧相册暖调配色',
              title: '翻出旧旅行照片找到新配色',
              cameraSignature: 'desk_album_mix',
              layoutMode: 'life_album',
              rationale: '有质感',
              scores: { personaFit: 9, audienceValue: 9, storyContinuity: 9, visualDiversity: 9, budgetEfficiency: 9 },
              riskFlags: [],
            },
          ],
        }),
      },
      clock,
    });

    const shootId = 'shoot-a09-1';
    mutateStore((s) => {
      if (!s.photoShoots) s.photoShoots = [];
      s.photoShoots.push({
        id: shootId,
        personaId: env.persona.id,
        personaName: env.persona.name,
        title: '旧照片取色相册',
        sceneId: 'autonomous',
        sceneName: '配色灵感',
        platformId: 'xiaohongshu',
        platformName: '小红书',
        aspectRatio: '3:4',
        candidates: [
          {
            id: 'cand-a',
            imageUrl: '/media/a.png',
            prompt: '',
            viewSpec: '',
            aspectRatio: '3:4',
            skillIdUsed: '',
            skillHashSignature: '',
            modelLabel: 'mock',
            referenceUrls: [],
            shotTitle: '桌面相册特写',
            sceneDetail: '翻开旧胶片相册',
            createdAt: clock.now().toISOString(),
          },
          {
            id: 'cand-b',
            imageUrl: '/media/b.png',
            prompt: '',
            viewSpec: '',
            aspectRatio: '3:4',
            skillIdUsed: '',
            skillHashSignature: '',
            modelLabel: 'mock',
            referenceUrls: [],
            shotTitle: '窗边自拍',
            sceneDetail: '拿着色卡对光比色',
            createdAt: clock.now().toISOString(),
          },
        ],
        generationStatus: 'ready',
        createdAt: clock.now().toISOString(),
        updatedAt: clock.now().toISOString(),
      });
    }, env.storePath);

    // 1. 验证复用 ipPostService.createIpPostFromPhotoShoot 的新 orderedCandidateIds 参数（保序 + 校验归属与重复）
    const legacyOrdered = await createIpPostFromPhotoShoot(
      {
        shootId,
        orderedCandidateIds: ['cand-b', 'cand-a'],
        layoutMode: 'life_album',
      },
      {
        customStorePath: env.storePath,
        settingsOverride: env.settings,
        planPostFn: async () => ({
          title: '测试生活相册',
          titleOptions: ['测试生活相册'],
          body: '今天用旧照片取色。',
          hashtags: ['配色'],
          spokenScript: '口播脚本',
          slides: [
            {
              id: 'sl1',
              index: 0,
              role: 'cover',
              visualBrief: 'b',
              generationStatus: 'idle',
              overlayTemplate: 'xhs-bold',
              overlayTheme: 'obsidian-gold',
              overlayPosition: 'top',
              overlayBadge: 'B',
              overlayHeadline: '大字',
              overlaySubline: '副标',
              overlayFontScale: 1,
            },
            {
              id: 'sl2',
              index: 1,
              role: 'scene',
              visualBrief: 'a',
              generationStatus: 'idle',
              overlayTemplate: 'minimal-card',
              overlayTheme: 'warm-ivory',
              overlayPosition: 'bottom',
              overlayBadge: '',
              overlayHeadline: '',
              overlaySubline: '',
              overlayFontScale: 1,
            },
          ],
        }),
      }
    );
    assert.deepEqual(
      legacyOrdered.slides.map((s) => s.imageUrl),
      ['/media/b.png', '/media/a.png'],
      '必须严格按照 orderedCandidateIds 顺序绑定成片'
    );
    assert.equal(legacyOrdered.slides[0]?.overlayTemplate, 'clean-photo', '生活相册不强制大字海报');

    await assert.rejects(
      () =>
        createIpPostFromPhotoShoot(
          { shootId, orderedCandidateIds: ['cand-b', 'cand-b'] },
          { customStorePath: env.storePath, settingsOverride: env.settings }
        ),
      /重复 ID/
    );

    // 2. 验证自主运营基于成片生成图文（0 新增生图费用 + 保留手改段落 + 事实冲突检测）
    const creditsBefore = env.billing.getOrDefaultUser(env.userId).creditsRemaining;
    const shoot = ((await import('../store.js')).loadStore(env.storePath).photoShoots || [])[0]!;
    const out = await generateGroundedOperationPost(env.db, {
      ownerUserId: env.userId,
      persona: env.persona,
      profile,
      contentPlan: plan,
      event,
      shoot,
      shotPlans: [],
      orderedCandidateIds: ['cand-b', 'cand-a'],
      layoutMode: 'life_album',
      manualEditedParagraphs: ['（手改补充：今天顺路买的小雏菊花束也很配这个色调）'],
      removedTermsToCheck: ['小雏菊', '花束'],
      settings: env.settings,
      customStorePath: env.storePath,
      aiAdapter: {
        planGroundedPost: async ({ selectedPhotos }) => ({
          title: '翻出旧旅行照片，把暖橘色记在配色本里',
          titleOptions: ['翻出旧旅行照片，把暖橘色记在配色本里', '居家整理相册找到明信片灵感'],
          body: `今天在家对着${selectedPhotos.map((p) => p.shotTitle).join('和')}慢慢挑色，记在配色本里。`,
          hashtags: ['插画日常', '配色灵感'],
          spokenScript: '今天没出门，在家翻旧相册挑了两组暖橘色。',
          slideCaptions: ['窗边举着色卡比对光线', '翻开旧旅行胶片相册'],
          disclosureText: profile.personaExtension.disclosureText,
        }),
      },
      clock,
    });

    assert.equal(out.newImageUnitsCharged, 0, '复用已有图片新增生图费用必须为 0');
    assert.equal(env.billing.getOrDefaultUser(env.userId).creditsRemaining, creditsBefore);
    assert.deepEqual(out.post.slides.map((s) => s.imageUrl), ['/media/b.png', '/media/a.png']);
    assert.equal(out.post.slides[0]?.overlayTemplate, 'clean-photo');
    assert.ok(out.post.body.includes('手改补充'), '必须保留用户手改段落');
    assert.ok(out.conflicts.length >= 1, '手改段落提及已移除/取消的花束时必须给出事实冲突提示');

    const cleanCheck = detectGroundedPostConflicts({
      title: '旧照片暖调配色',
      body: '今天翻看旧胶片照片挑出了暖橘和苔藓绿。',
      removedTerms: ['小雏菊', '花束'],
    });
    assert.equal(cleanCheck.length, 0);
  } finally {
    env.cleanup();
  }
});
