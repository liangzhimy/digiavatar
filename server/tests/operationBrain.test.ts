import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createPersonaEntity, getEffectiveSettings } from '../store.js';
import {
  computeOperationSkillSignature,
  scanOperationSkills,
} from '../skills/skillRegistry.js';
import { createFixedClock } from '../operation/clock.js';
import { createOperationDb } from '../operation/db.js';
import { saveOperationProfile } from '../operation/profileService.js';
import { enqueueJob, listOperationJobs, startOperationRun } from '../operation/scheduler.js';
import {
  correctMemory,
  createMemory,
  deleteMemory,
  listActiveMemories,
  MemoryPolicyError,
} from '../operation/memoryService.js';
import {
  applySeededRandomDisruption,
  completeLifeEvent,
  createLifeEvent,
  generateSevenDaySchedule,
  hasTimeOverlap,
  listDailyStates,
  listLifeEvents,
  patchLifeEventWithReplan,
} from '../operation/lifeService.js';
import {
  getOperationCalendar,
  mutateContentPlanAction,
  planDailyContentTopic,
} from '../operation/contentPlanService.js';
import type { OperationAiAdapter } from '../agents/operationAgents.js';

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-op-stage1-'));
  const db = createOperationDb(path.join(dir, 'operations.db'));
  return {
    dir,
    db,
    userId: 'user-default',
    settings: getEffectiveSettings({ openaiApiKey: 'test-key' }),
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

function makePersona(name: string) {
  return createPersonaEntity({
    name,
    tagline: `${name}的虚拟生活日记`,
    roleBadge: '虚拟插画师',
    initialImageUrl: `/media/${name}-face.png`,
    profile: {
      ipStrategy: {
        identitySource: 'virtual_ip',
        bioOneLiner: '插画师 · 颜色观察者',
        niche: '插画与生活美学',
        targetAudience: '喜欢慢生活的年轻创作者',
        voiceTone: '温暖克制、有生活细节',
        catchphrases: ['记在配色本里'],
        contentPillars: ['插画进度', '配色灵感', '日常碎片'],
        primaryPlatforms: ['xiaohongshu'],
        forbiddenWords: ['全网第一', '暴富秘籍'],
      },
    },
  });
}

test('Skill-First 自主运营技能包：10 份内置 Skill 零白名单自动发现 + 热插拔与内容哈希联动', () => {
  const builtin = scanOperationSkills();
  const ids = new Set(builtin.map((s) => s.id));
  for (const expected of [
    'digital-personality',
    'digital-memory',
    'daily-life-planner',
    'life-event-generator',
    'operation-director',
    'content-topic-planner',
    'photography-director',
    'photo-editor',
    'content-reviewer',
    'operation-analyst',
  ]) {
    assert.equal(ids.has(expected), true, `应自动发现自主运营 Skill: ${expected}`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-op-skill-hotplug-'));
  try {
    const customPath = path.join(tmpDir, 'custom-seasonal-planner.md');
    fs.writeFileSync(
      customPath,
      '---\nid: custom-seasonal-planner\nname: 节气策划\nstage: operation\nscope: seasonal\norder: 99\nenabled: true\n---\n规则 v1',
      'utf8'
    );
    const scanned = scanOperationSkills({ operationsDir: tmpDir });
    assert.equal(scanned.length, 1);
    assert.equal(scanned[0]?.id, 'custom-seasonal-planner');

    const sig1 = computeOperationSkillSignature(['custom-seasonal-planner'], tmpDir);
    fs.writeFileSync(
      customPath,
      '---\nid: custom-seasonal-planner\nname: 节气策划\nstage: operation\nscope: seasonal\norder: 99\nenabled: true\n---\n规则 v2 已修改',
      'utf8'
    );
    const sig2 = computeOperationSkillSignature(['custom-seasonal-planner'], tmpDir);
    assert.notEqual(sig1, sig2, '修改 .md 内容必须立即触发内容哈希变化');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('A04：长期记忆跨角色隔离、事实分级防护、纠正旧版退出检索、删除立即生效、未完成计划不入经历', () => {
  const env = makeTempEnv();
  try {
    const clock = createFixedClock('2026-12-21T02:00:00.000Z');
    const personaA = makePersona('林小满');
    const personaB = makePersona('苏晚晴');

    // 1. 写入角色 A 与角色 B 的记忆，严格隔离
    const memA = createMemory(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: personaA.id,
        kind: 'item',
        factClass: 'fictional_story',
        title: '米色羊毛外套',
        content: '林小满最常穿去花市的米色羊毛外套',
        items: ['米色羊毛外套'],
        isLocked: true,
      },
      clock
    );
    createMemory(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: personaB.id,
        kind: 'experience',
        factClass: 'fictional_story',
        title: '苏晚晴的秘密画室',
        content: '苏晚晴在法租界看展',
      },
      clock
    );

    const aList = listActiveMemories(env.db, {
      ownerUserId: env.userId,
      personaId: personaA.id,
    });
    assert.equal(aList.length, 1);
    assert.equal(aList[0]?.id, memA.id);
    assert.equal(
      listActiveMemories(env.db, {
        ownerUserId: env.userId,
        personaId: personaA.id,
        query: '苏晚晴',
      }).length,
      0,
      '角色 A 严禁检索到角色 B 的任何记忆'
    );

    // 2. AI 严禁将虚构经历升级为 verified_fact，严禁篡改/删除锁定记忆
    assert.throws(
      () =>
        createMemory(
          env.db,
          {
            ownerUserId: env.userId,
            personaId: personaA.id,
            kind: 'experience',
            factClass: 'verified_fact',
            title: 'AI 企图伪造真实资料',
            content: '测试',
            actor: 'ai',
          },
          clock
        ),
      MemoryPolicyError
    );

    assert.throws(
      () =>
        correctMemory(
          env.db,
          {
            ownerUserId: env.userId,
            personaId: personaA.id,
            memoryId: memA.id,
            actor: 'ai',
            content: '改成红色风衣',
          },
          clock
        ),
      MemoryPolicyError
    );

    // 3. 用户纠正记忆后，旧版本立即退出检索，仅新版本命中
    const flowerMem = createMemory(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: personaA.id,
        kind: 'experience',
        factClass: 'fictional_story',
        title: '花市灵感',
        content: '周四买了黄色向日葵',
        items: ['向日葵'],
      },
      clock
    );
    const corrected = correctMemory(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: personaA.id,
        memoryId: flowerMem.id,
        actor: 'user',
        content: '周四实际买了鹅黄色小雏菊',
        items: ['小雏菊'],
      },
      clock
    );
    assert.equal(corrected.supersedesId, flowerMem.id);
    assert.equal(
      listActiveMemories(env.db, {
        ownerUserId: env.userId,
        personaId: personaA.id,
        query: '向日葵',
      }).length,
      0,
      '被纠正替代的旧记忆必须退出检索'
    );
    assert.equal(
      listActiveMemories(env.db, {
        ownerUserId: env.userId,
        personaId: personaA.id,
        query: '小雏菊',
      }).length,
      1
    );

    // 4. 删除记忆后立即从检索消失
    assert.equal(
      deleteMemory(
        env.db,
        { ownerUserId: env.userId, personaId: personaA.id, memoryId: corrected.id },
        clock
      ),
      true
    );
    assert.equal(
      listActiveMemories(env.db, {
        ownerUserId: env.userId,
        personaId: personaA.id,
        query: '小雏菊',
      }).length,
      0
    );

    // 5. 候选 planned 事件绝不写入经历记忆，只有 complete 后才入记忆
    const plannedEv = createLifeEvent(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: personaA.id,
        localDate: '2026-12-24',
        startTime: '14:00',
        endTime: '16:00',
        title: '去花市收集色彩',
        location: '复兴路花市',
        participants: ['林小满', '朋友阿梨'],
        props: ['小雏菊花束'],
        actionSummary: '挑选小雏菊记录自然配色',
        state: 'planned',
      },
      clock
    );
    assert.equal(
      listActiveMemories(env.db, {
        ownerUserId: env.userId,
        personaId: personaA.id,
        query: '小雏菊',
      }).length,
      0,
      '未发生的候选计划绝不能写入经历记忆'
    );
    completeLifeEvent(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: personaA.id,
        eventId: plannedEv.id,
        outcome: '带回一束鹅黄色小雏菊',
      },
      clock
    );
    assert.ok(
      listActiveMemories(env.db, {
        ownerUserId: env.userId,
        personaId: personaA.id,
        query: '小雏菊',
      }).length >= 1,
      '事件完成后应写入经历与物品记忆'
    );
  } finally {
    env.cleanup();
  }
});

test('A05 / T06：七天滚动日程零时间冲突 + 跨三天主线 + 取消周四花市仅重排周日且保留周二不变', async () => {
  const env = makeTempEnv();
  try {
    const clock = createFixedClock('2026-12-21T01:00:00.000Z'); // 周一
    const persona = makePersona('林小满');
    const profile = saveOperationProfile(
      env.db,
      {
        ownerUserId: env.userId,
        persona,
        restWeekdays: [3], // 周三休息
        budget: { perPostUnits: 20, dailyUnits: 25, monthlyUnits: 100 },
        personaExtension: {
          city: '上海',
          occupation: '独立插画师',
          currentGoal: '准备冬季插画展明信片系列',
        },
      },
      clock
    );

    const adapter: OperationAiAdapter = {
      planSevenDayLife: async ({ dates }) => ({
        arcTitle: '冬季插画展配色与明信片筹备',
        days: [
          {
            localDate: dates[0]!.localDate, // 周一
            mood: '期待又专注',
            energy: 82,
            weather: '晴',
            statusSummary: '确定插画展主视觉与明信片方向',
            events: [
              {
                tempKey: 'mon_1',
                startTime: '10:00',
                endTime: '12:00',
                title: '确定插画展主题与清单',
                category: 'work',
                location: '居家画室',
                participants: ['林小满'],
                props: ['速写本'],
                actionSummary: '梳理冬季插画展主题与三张明信片构思',
                moodImpact: 5,
                energyImpact: -10,
                dependsOnTempKey: null,
              },
            ],
          },
          {
            localDate: dates[1]!.localDate, // 周二
            mood: '有点卡壳但想突破',
            energy: 70,
            weather: '多云',
            statusSummary: '画稿配色遇到瓶颈',
            events: [
              {
                tempKey: 'tue_1',
                startTime: '14:00',
                endTime: '17:00',
                title: '画稿配色受阻反复试色',
                category: 'work',
                location: '窗边工作桌',
                participants: ['林小满', '橘猫年糕'],
                props: ['水彩盘', '草稿纸'],
                actionSummary: '在工作桌反复调色仍觉偏灰，决定出去找自然色彩灵感',
                moodImpact: -5,
                energyImpact: -15,
                dependsOnTempKey: 'mon_1',
              },
            ],
          },
          {
            localDate: dates[2]!.localDate, // 周三休息
            mood: '松弛充电',
            energy: 85,
            weather: '晴',
            statusSummary: '周三锁定休息，陪年糕晒太阳',
            events: [
              {
                tempKey: 'wed_1',
                startTime: '11:00',
                endTime: '13:00',
                title: '居家晒太阳与撸猫休息',
                category: 'rest',
                location: '客厅阳台',
                participants: ['林小满', '橘猫年糕'],
                props: ['热茶'],
                actionSummary: '彻底放下画笔休息半天',
                moodImpact: 12,
                energyImpact: 15,
                dependsOnTempKey: null,
              },
            ],
          },
          {
            localDate: dates[3]!.localDate, // 周四花市
            mood: '充满新鲜感',
            energy: 80,
            weather: '晴',
            statusSummary: '与朋友去花市收集自然色彩',
            events: [
              {
                tempKey: 'thu_1',
                startTime: '14:00',
                endTime: '16:30',
                title: '与朋友逛花市收集配色',
                category: 'inspiration',
                location: '复兴路花市',
                participants: ['林小满', '朋友阿梨'],
                props: ['小雏菊花束', '米色外套'],
                actionSummary: '在花市挑一束鹅黄色小雏菊作为插画配色参考',
                moodImpact: 10,
                energyImpact: -10,
                dependsOnTempKey: 'tue_1',
              },
            ],
          },
          {
            localDate: dates[4]!.localDate, // 周五
            mood: '顺畅落地',
            energy: 76,
            weather: '晴',
            statusSummary: '整理配色卡',
            events: [
              {
                tempKey: 'fri_1',
                startTime: '10:30',
                endTime: '12:30',
                title: '依据周四花束整理配色卡',
                category: 'work',
                location: '居家画室',
                participants: ['林小满'],
                props: ['配色卡', '小雏菊花束'],
                actionSummary: '提取小雏菊与花茎的鹅黄嫩绿整理色卡',
                moodImpact: 6,
                energyImpact: -8,
                dependsOnTempKey: 'thu_1',
              },
            ],
          },
          {
            localDate: dates[5]!.localDate, // 周六
            mood: '认真期待',
            energy: 78,
            weather: '多云',
            statusSummary: '去印务店试印明信片',
            events: [
              {
                tempKey: 'sat_1',
                startTime: '15:00',
                endTime: '17:00',
                title: '印务小店试印明信片打样',
                category: 'errand',
                location: '街角数码快印店',
                participants: ['林小满'],
                props: ['明信片样张'],
                actionSummary: '拿到首批纸张打样并比对显色',
                moodImpact: 8,
                energyImpact: -10,
                dependsOnTempKey: 'fri_1',
              },
            ],
          },
          {
            localDate: dates[6]!.localDate, // 周日
            mood: '很有成就感',
            energy: 84,
            weather: '晴',
            statusSummary: '展示最终明信片与配色收获',
            events: [
              {
                tempKey: 'sun_1',
                startTime: '14:00',
                endTime: '16:00',
                title: '展示小雏菊配色明信片成品',
                category: 'work',
                location: '窗边工作桌',
                participants: ['林小满'],
                props: ['明信片成品', '小雏菊花束'],
                actionSummary: '把周四小雏菊花束配色落到明信片成品上并总结一周进度',
                moodImpact: 12,
                energyImpact: -5,
                dependsOnTempKey: 'sat_1',
              },
            ],
          },
        ],
      }),
      replanDependentEvents: async ({ dependentEvents }) => ({
        replanReason: '周四花市已取消并改为居家整理旧照片取色，仅同步调整依赖周四的后续取色与明信片来源',
        updatedEvents: dependentEvents.map((ev) => ({
          eventId: ev.id,
          title: ev.title.replace(/花束|小雏菊/g, '旧胶片照片'),
          location: ev.location,
          participants: ev.participants,
          props: ev.props.map((p) => (p.includes('雏菊') ? '旧旅行相册' : p)),
          actionSummary: ev.actionSummary
            .replace(/小雏菊花束|小雏菊|周四花束/g, '周四旧旅行照片的胶片暖调'),
        })),
      }),
    };

    const schedule = await generateSevenDaySchedule(env.db, {
      ownerUserId: env.userId,
      persona,
      profile,
      startLocalDate: '2026-12-21',
      settings: env.settings,
      aiAdapter: adapter,
      clock,
    });

    assert.equal(schedule.dailyStates.length, 7);
    assert.equal(schedule.events.length, 7);
    assert.equal(schedule.dailyStates[2]?.isRestDay, true, '周三必须标记休息日');

    // 验证全周每日零时间冲突
    const byDate = new Map<string, typeof schedule.events>();
    for (const ev of schedule.events) {
      const list = byDate.get(ev.localDate) || [];
      for (const prev of list) {
        assert.equal(hasTimeOverlap(ev, prev), false, '同日事件严禁时间冲突');
      }
      list.push(ev);
      byDate.set(ev.localDate, list);
    }

    // T06：周四前取消花市，改为居家整理旧照片取色
    const tueBefore = schedule.events.find((e) => e.localDate === '2026-12-22')!;
    const thuEvent = schedule.events.find((e) => e.localDate === '2026-12-24')!;

    const patchRes = await patchLifeEventWithReplan(env.db, {
      ownerUserId: env.userId,
      persona,
      profile,
      eventId: thuEvent.id,
      action: 'cancel',
      reason: '周四改在家整理旧照片取色',
      replacementEvent: {
        title: '居家整理旧旅行照片取色',
        location: '居家书桌',
        participants: ['林小满'],
        props: ['旧旅行相册'],
        actionSummary: '翻看旧胶片旅行照片，从中提取暖橘与苔藓绿作为明信片灵感',
      },
      settings: env.settings,
      aiAdapter: adapter,
      clock,
    });

    assert.equal(patchRes.event.state, 'cancelled');
    assert.ok(patchRes.replacementEvent);
    assert.equal(patchRes.replannedEvents.length, 3, '仅周五/周六/周日三条下游依赖被局部重排');

    const refreshed = listLifeEvents(env.db, {
      ownerUserId: env.userId,
      personaId: persona.id,
      startDate: '2026-12-21',
      endDate: '2026-12-27',
    });
    const tueAfter = refreshed.find((e) => e.id === tueBefore.id)!;
    const sunAfter = refreshed.find((e) => e.localDate === '2026-12-27')!;

    assert.equal(tueAfter.revision, tueBefore.revision, '无关的周二事件必须保持原样不动');
    assert.equal(tueAfter.title, tueBefore.title);
    assert.equal(sunAfter.actionSummary.includes('小雏菊'), false, '周日不得再引用已取消的小雏菊');
    assert.equal(sunAfter.actionSummary.includes('旧旅行照片'), true, '周日应改用旧照片灵感');
    assert.equal(
      listActiveMemories(env.db, {
        ownerUserId: env.userId,
        personaId: persona.id,
        query: '小雏菊',
      }).length,
      0,
      '已取消的花束绝不能进入经历记忆'
    );
  } finally {
    env.cleanup();
  }
});

test('A05 / A06 / T07：固定种子雨天改行程 + 同事件三角度选题 + 去重连拍咖啡馆自拍 + 全触禁区跳过零生图 + 改期失效旧任务', async () => {
  const env = makeTempEnv();
  try {
    const clock = createFixedClock('2026-12-24T01:00:00.000Z'); // 周四
    const persona = makePersona('林小满');
    const profile = saveOperationProfile(
      env.db,
      {
        ownerUserId: env.userId,
        persona,
        postsPerWeek: 3,
        restWeekdays: [3],
        budget: { perPostUnits: 20, dailyUnits: 25, monthlyUnits: 100 },
        personaExtension: {
          currentGoal: '准备插画展',
          tabooZones: ['虚假探店'],
        },
      },
      clock
    );
    const { run } = startOperationRun(env.db, {
      ownerUserId: env.userId,
      persona,
      startLocalDate: '2026-12-21',
      randomSeed: 20261224,
      clock,
    });

    const outdoorEv = createLifeEvent(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: persona.id,
        runId: run.id,
        localDate: '2026-12-24',
        startTime: '14:00',
        endTime: '16:00',
        title: '去复兴路花市找配色',
        location: '复兴路花市',
        participants: ['林小满'],
        props: ['速写本'],
        actionSummary: '记录户外花市色彩',
      },
      clock
    );

    // 1. 固定种子雨天扰动：户外活动自动调整为室内且状态落盘
    const rain = applySeededRandomDisruption(env.db, {
      ownerUserId: env.userId,
      personaId: persona.id,
      localDate: '2026-12-24',
      randomSeed: 42,
      forcedWeather: '暴雨',
      clock,
    });
    assert.equal(rain.triggered, true);
    assert.deepEqual(rain.adjustedEventIds, [outdoorEv.id]);
    const dayStates = listDailyStates(env.db, {
      ownerUserId: env.userId,
      personaId: persona.id,
      startDate: '2026-12-24',
      endDate: '2026-12-24',
    });
    assert.equal(dayStates[0]?.weather, '暴雨');

    // 2. 全部候选触犯禁区/虚假消费 -> 跳过并记录原因，零生图
    const tabooAdapter: OperationAiAdapter = {
      planDailyTopics: async ({ events }) => ({
        shouldCreate: true,
        skipReason: '',
        candidates: [
          {
            candidateKey: 'c1',
            eventId: events[0]!.id,
            pillar: '日常',
            angle: '全网第一咖啡店必买种草',
            title: '全网第一必买种草清单',
            cameraSignature: 'cafe_selfie',
            layoutMode: 'life_album',
            rationale: '热点词',
            scores: { personaFit: 8, audienceValue: 8, storyContinuity: 8, visualDiversity: 8, budgetEfficiency: 8 },
            riskFlags: [],
          },
          {
            candidateKey: 'c2',
            eventId: events[0]!.id,
            pillar: '日常',
            angle: '虚假探店体验分享',
            title: '雨天虚假探店打卡实录',
            cameraSignature: 'cafe_selfie',
            layoutMode: 'life_album',
            rationale: '模拟探店',
            scores: { personaFit: 7, audienceValue: 7, storyContinuity: 7, visualDiversity: 7, budgetEfficiency: 7 },
            riskFlags: [],
          },
          {
            candidateKey: 'c3',
            eventId: events[0]!.id,
            pillar: '日常',
            angle: '真实消费打卡安利',
            title: '亲测有效雨天好物真实消费打卡',
            cameraSignature: 'desk_closeup',
            layoutMode: 'life_album',
            rationale: '带货',
            scores: { personaFit: 6, audienceValue: 6, storyContinuity: 6, visualDiversity: 6, budgetEfficiency: 6 },
            riskFlags: [],
          },
        ],
      }),
    };

    const skippedPlan = await planDailyContentTopic(env.db, {
      ownerUserId: env.userId,
      persona,
      profile,
      runId: run.id,
      localDate: '2026-12-24',
      remainingDailyUnits: 25,
      remainingMonthlyUnits: 100,
      settings: env.settings,
      aiAdapter: tabooAdapter,
      clock,
    });
    assert.equal(skippedPlan.status, 'skipped');
    assert.equal(skippedPlan.candidates.length, 3);
    assert.ok(skippedPlan.skipReason && skippedPlan.skipReason.includes('未通过合规或多样性筛选'));

    // 3. 近期已有两篇 cafe_selfie 时，自动过滤第 3 篇 cafe_selfie，改选差异化镜头角度
    const makeCafePlanAdapter = (dateLabel: string): OperationAiAdapter => ({
      planDailyTopics: async ({ events }) => ({
        shouldCreate: true,
        skipReason: '',
        candidates: [
          {
            candidateKey: 'c_cafe',
            eventId: events[0]!.id,
            pillar: '日常碎片',
            angle: `${dateLabel}咖啡馆自拍`,
            title: `${dateLabel}窗边咖啡馆手账自拍`,
            cameraSignature: 'cafe_selfie',
            layoutMode: 'life_album',
            rationale: '轻松日常',
            scores: { personaFit: 9, audienceValue: 9, storyContinuity: 9, visualDiversity: 9, budgetEfficiency: 9 },
            riskFlags: [],
          },
          {
            candidateKey: 'c_detail',
            eventId: events[0]!.id,
            pillar: '配色灵感',
            angle: `${dateLabel}画桌细节与第一视角`,
            title: `${dateLabel}雨天窗边水彩配色手记`,
            cameraSignature: 'desk_pov_and_still',
            layoutMode: 'life_album',
            rationale: '展示手部细节与雨窗氛围，避免审美疲劳',
            scores: { personaFit: 8, audienceValue: 8, storyContinuity: 9, visualDiversity: 9, budgetEfficiency: 8 },
            riskFlags: [],
          },
          {
            candidateKey: 'c_story',
            eventId: events[0]!.id,
            pillar: '插画进度',
            angle: `${dateLabel}明信片构图拆解`,
            title: `${dateLabel}插画明信片构图草稿复盘`,
            cameraSignature: 'flatlay_knowledge',
            layoutMode: 'knowledge_card',
            rationale: '干货向拆解',
            scores: { personaFit: 8, audienceValue: 8, storyContinuity: 8, visualDiversity: 8, budgetEfficiency: 8 },
            riskFlags: [],
          },
        ],
      }),
    });

    // 周一、周二两篇均为 cafe_selfie
    for (const d of ['2026-12-21', '2026-12-22']) {
      createLifeEvent(
        env.db,
        {
          ownerUserId: env.userId,
          personaId: persona.id,
          runId: run.id,
          localDate: d,
          startTime: '10:00',
          endTime: '11:30',
          title: `${d}画稿整理`,
          location: '社区咖啡馆',
          actionSummary: '整理草稿',
        },
        clock
      );
      const p = await planDailyContentTopic(env.db, {
        ownerUserId: env.userId,
        persona,
        profile,
        runId: run.id,
        localDate: d,
        remainingDailyUnits: 25,
        remainingMonthlyUnits: 100,
        settings: env.settings,
        aiAdapter: makeCafePlanAdapter(d),
        clock,
      });
      assert.equal(p.status, 'selected');
      assert.equal(p.cameraSignature, 'cafe_selfie');
    }

    // 第 3 篇（周四）虽然 cafe_selfie 分数最高，但因近 2 篇重复被过滤，改选 desk_pov_and_still
    const thirdPlan = await planDailyContentTopic(env.db, {
      ownerUserId: env.userId,
      persona,
      profile,
      runId: run.id,
      localDate: '2026-12-24',
      remainingDailyUnits: 25,
      remainingMonthlyUnits: 100,
      settings: env.settings,
      aiAdapter: makeCafePlanAdapter('2026-12-24'),
      clock,
    });
    assert.equal(thirdPlan.status, 'selected');
    assert.equal(thirdPlan.cameraSignature, 'desk_pov_and_still', '连续两篇咖啡馆自拍后必须自动切换到其他镜头组合');
    assert.ok(
      thirdPlan.candidates.find((c) => c.candidateKey === 'c_cafe')?.rejectedReason?.includes('连续产出 2 篇'),
      '应保留重复淘汰理由供用户查看'
    );

    // 4. 改期后旧任务必须被取消，无法再执行
    const oldShootJob = enqueueJob(
      env.db,
      {
        runId: run.id,
        ownerUserId: env.userId,
        personaId: persona.id,
        localDate: '2026-12-24',
        step: 'execute_shoot',
        planRevision: 1,
        nextRunAt: clock.now().toISOString(),
      },
      clock
    ).job;

    const moved = mutateContentPlanAction(env.db, {
      ownerUserId: env.userId,
      personaId: persona.id,
      planId: thirdPlan.id,
      action: 'reschedule',
      newLocalDate: '2026-12-25',
      clock,
    });
    assert.equal(moved.plan.localDate, '2026-12-25');
    assert.equal(moved.cancelledJobCount, 1);

    const oldJobNow = listOperationJobs(env.db, {
      ownerUserId: env.userId,
      personaId: persona.id,
      runId: run.id,
    }).find((j) => j.id === oldShootJob.id)!;
    assert.equal(oldJobNow.status, 'cancelled', '改期后旧任务不得再执行');

    // 5. 周上限已达（已有 3 篇）时，周六仍可记录生活事件，但选题自动跳过
    createLifeEvent(
      env.db,
      {
        ownerUserId: env.userId,
        personaId: persona.id,
        runId: run.id,
        localDate: '2026-12-26',
        startTime: '15:00',
        endTime: '16:30',
        title: '周六逛旧书店',
        location: '街头旧书店',
        actionSummary: '买了一本老画册',
      },
      clock
    );
    const overCap = await planDailyContentTopic(env.db, {
      ownerUserId: env.userId,
      persona,
      profile,
      runId: run.id,
      localDate: '2026-12-26',
      remainingDailyUnits: 25,
      remainingMonthlyUnits: 100,
      settings: env.settings,
      aiAdapter: makeCafePlanAdapter('2026-12-26'),
      clock,
    });
    assert.equal(overCap.status, 'skipped');
    assert.ok(overCap.skipReason?.includes('已达每周 3 篇上限'));

    // 6. 并排日历完整聚合每日状态、生活事件与内容计划
    const calendar = getOperationCalendar(env.db, {
      ownerUserId: env.userId,
      personaId: persona.id,
      startDate: '2026-12-21',
      endDate: '2026-12-27',
    });
    assert.equal(calendar.length, 7);
    assert.equal(calendar.find((d) => d.localDate === '2026-12-26')?.events.length, 1);
  } finally {
    env.cleanup();
  }
});
