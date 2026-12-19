import crypto from 'node:crypto';
import type { PersonaEntity, ProviderSettings } from '../types.js';
import { resolvePersonaIpStrategy } from '../ip/ipStrategy.js';
import {
  addLocalDays,
  createSystemClock,
  localDateToWeekday,
  type OperationClock,
} from './clock.js';
import type { OperationDatabase } from './db.js';
import { listDailyStates, listLifeEvents } from './lifeService.js';
import { listActiveMemories } from './memoryService.js';
import { cancelSupersededJobs, listOperationJobs } from './scheduler.js';
import type {
  ContentLayoutMode,
  ContentPlanStatus,
  ContentTopicCandidate,
  OperationCalendarDay,
  OperationContentPlanRecord,
  OperationProfileRecord,
  TopicScoreBreakdown,
} from './types.js';
import {
  planDailyTopicsWithAi,
  type OperationAiAdapter,
} from '../agents/operationAgents.js';

interface ContentPlanRow {
  id: string;
  owner_user_id: string;
  persona_id: string;
  run_id: string | null;
  local_date: string;
  event_id: string | null;
  revision: number;
  status: string;
  platform_id: string;
  pillar: string;
  angle: string;
  title: string;
  layout_mode: string;
  series_id: string | null;
  selected_reason: string | null;
  skip_reason: string | null;
  score_breakdown_json: string | null;
  candidates_json: string;
  camera_signature: string;
  estimated_units: number;
  created_at: string;
  updated_at: string;
}

function rowToContentPlan(row: ContentPlanRow): OperationContentPlanRecord {
  let scoreBreakdown: TopicScoreBreakdown | null = null;
  if (row.score_breakdown_json) {
    try {
      scoreBreakdown = JSON.parse(row.score_breakdown_json) as TopicScoreBreakdown;
    } catch {
      scoreBreakdown = null;
    }
  }
  let candidates: ContentTopicCandidate[] = [];
  try {
    const parsed = JSON.parse(row.candidates_json);
    if (Array.isArray(parsed)) candidates = parsed as ContentTopicCandidate[];
  } catch {
    candidates = [];
  }

  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    personaId: row.persona_id,
    runId: row.run_id,
    localDate: row.local_date,
    eventId: row.event_id,
    revision: Number(row.revision),
    status: row.status as ContentPlanStatus,
    platformId: row.platform_id,
    pillar: row.pillar,
    angle: row.angle,
    title: row.title,
    layoutMode: (row.layout_mode === 'knowledge_card' ? 'knowledge_card' : 'life_album') as ContentLayoutMode,
    seriesId: row.series_id,
    selectedReason: row.selected_reason,
    skipReason: row.skip_reason,
    scoreBreakdown,
    candidates,
    cameraSignature: row.camera_signature,
    estimatedUnits: Number(row.estimated_units),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** 禁止伪造真实消费、真实探店、功效背书等事实风险红线 */
const FABRICATED_CLAIM_RE =
  /(亲测有效|真实消费打卡|必买种草|全网第一|绝对有效|实测根治|官方代言|本人亲访探店|医疗级功效)/i;

export function listContentPlans(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    startDate?: string;
    endDate?: string;
    localDate?: string;
    includeSuperseded?: boolean;
  }
): OperationContentPlanRecord[] {
  const filters = ['owner_user_id = ?', 'persona_id = ?'];
  const args: Array<string> = [params.ownerUserId, params.personaId];
  if (params.localDate) {
    filters.push('local_date = ?');
    args.push(params.localDate);
  } else {
    if (params.startDate) {
      filters.push('local_date >= ?');
      args.push(params.startDate);
    }
    if (params.endDate) {
      filters.push('local_date <= ?');
      args.push(params.endDate);
    }
  }
  if (!params.includeSuperseded) {
    filters.push("status != 'superseded'");
  }
  const rows = db.raw
    .prepare(
      `SELECT * FROM operation_content_plans
       WHERE ${filters.join(' AND ')}
       ORDER BY local_date ASC, created_at DESC`
    )
    .all(...args) as unknown as ContentPlanRow[];
  return rows.map(rowToContentPlan);
}

export function getContentPlanById(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  planId: string
): OperationContentPlanRecord | null {
  const row = db.raw
    .prepare(
      `SELECT * FROM operation_content_plans
       WHERE id = ? AND owner_user_id = ? AND persona_id = ?`
    )
    .get(planId, ownerUserId, personaId) as ContentPlanRow | undefined;
  return row ? rowToContentPlan(row) : null;
}

function insertContentPlan(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    runId?: string | null;
    localDate: string;
    eventId?: string | null;
    revision?: number;
    status: ContentPlanStatus;
    platformId: string;
    pillar: string;
    angle: string;
    title: string;
    layoutMode?: ContentLayoutMode;
    seriesId?: string | null;
    selectedReason?: string | null;
    skipReason?: string | null;
    scoreBreakdown?: TopicScoreBreakdown | null;
    candidates?: ContentTopicCandidate[];
    cameraSignature?: string;
    estimatedUnits?: number;
  },
  clock: OperationClock
): OperationContentPlanRecord {
  const nowIso = clock.now().toISOString();
  const id = `opplan-${crypto.randomUUID().slice(0, 10)}`;
  db.raw
    .prepare(
      `INSERT INTO operation_content_plans (
        id, owner_user_id, persona_id, run_id, local_date, event_id, revision,
        status, platform_id, pillar, angle, title, layout_mode, series_id,
        selected_reason, skip_reason, score_breakdown_json, candidates_json,
        camera_signature, estimated_units, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      params.ownerUserId,
      params.personaId,
      params.runId ?? null,
      params.localDate,
      params.eventId ?? null,
      params.revision ?? 1,
      params.status,
      params.platformId,
      params.pillar,
      params.angle,
      params.title,
      params.layoutMode || 'life_album',
      params.seriesId ?? null,
      params.selectedReason ?? null,
      params.skipReason ?? null,
      params.scoreBreakdown ? JSON.stringify(params.scoreBreakdown) : null,
      JSON.stringify(params.candidates || []),
      params.cameraSignature || '',
      Math.max(0, Math.round(params.estimatedUnits ?? 0)),
      nowIso,
      nowIso
    );

  const inserted = db.raw
    .prepare('SELECT * FROM operation_content_plans WHERE id = ?')
    .get(id) as unknown as ContentPlanRow;
  return rowToContentPlan(inserted);
}

/**
 * 运营总监每日选题与决策（A06 / T07）：
 * 1) 休息日或已达本周/当日创作上限时，明确记录跳过原因（不影响生活状态记录）
 * 2) 调用 AI 生成至少 3 个候选切入角度
 * 3) 程序侧强过滤：禁区词、虚假消费/功效风险、近期连续重复主题+镜头组合（例如连拍两篇咖啡馆自拍不再重复）
 * 4) 按综合评分选出最佳选题并保存采用与淘汰理由；若全部不合格则记录跳过并零生图
 */
export async function planDailyContentTopic(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    persona: PersonaEntity;
    profile: OperationProfileRecord;
    runId?: string | null;
    localDate: string;
    remainingDailyUnits: number;
    remainingMonthlyUnits: number;
    estimatedUnitsPerPost?: number;
    settings: ProviderSettings;
    aiAdapter?: OperationAiAdapter;
    clock?: OperationClock;
    operationsSkillDir?: string;
  }
): Promise<OperationContentPlanRecord> {
  const clock = params.clock || createSystemClock();
  const weekday = localDateToWeekday(params.localDate);
  const platformId = params.profile.primaryPlatformId || 'xiaohongshu';

  // 1. 休息日直接跳过创作
  if (params.profile.restWeekdays.includes(weekday)) {
    return insertContentPlan(
      db,
      {
        ownerUserId: params.ownerUserId,
        personaId: params.persona.id,
        runId: params.runId ?? null,
        localDate: params.localDate,
        status: 'skipped',
        platformId,
        pillar: '',
        angle: '',
        title: '休息日无创作安排',
        skipReason: '今天是设定的休息日，仅记录生活状态与心情，不触发选题和拍摄',
      },
      clock
    );
  }

  // 2. 检查本周创作篇数上限（过去 6 天 + 今天）
  const weekStart = addLocalDays(params.localDate, -6);
  const weekPlans = listContentPlans(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.persona.id,
    startDate: weekStart,
    endDate: params.localDate,
  }).filter((p) => p.status === 'selected' || p.status === 'produced');

  const todayCount = weekPlans.filter((p) => p.localDate === params.localDate).length;
  if (todayCount >= params.profile.maxPostsPerDay) {
    return insertContentPlan(
      db,
      {
        ownerUserId: params.ownerUserId,
        personaId: params.persona.id,
        runId: params.runId ?? null,
        localDate: params.localDate,
        status: 'skipped',
        platformId,
        pillar: '',
        angle: '',
        title: '今日创作上限已达',
        skipReason: `今日已安排 ${todayCount} 篇内容，达到每日最多 ${params.profile.maxPostsPerDay} 篇上限`,
      },
      clock
    );
  }

  if (weekPlans.length >= params.profile.postsPerWeek) {
    return insertContentPlan(
      db,
      {
        ownerUserId: params.ownerUserId,
        personaId: params.persona.id,
        runId: params.runId ?? null,
        localDate: params.localDate,
        status: 'skipped',
        platformId,
        pillar: '',
        angle: '',
        title: '本周创作篇数已达上限',
        skipReason: `近 7 天已安排 ${weekPlans.length} 篇作品，已达每周 ${params.profile.postsPerWeek} 篇上限；今日仍正常记录生活动态`,
      },
      clock
    );
  }

  // 3. 获取当日有效生活事件
  const todayEvents = listLifeEvents(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.persona.id,
    localDate: params.localDate,
    includeCancelled: false,
  }).filter((e) => e.state !== 'skipped');

  if (todayEvents.length === 0) {
    return insertContentPlan(
      db,
      {
        ownerUserId: params.ownerUserId,
        personaId: params.persona.id,
        runId: params.runId ?? null,
        localDate: params.localDate,
        status: 'skipped',
        platformId,
        pillar: '',
        angle: '',
        title: '今日无适合创作的事件',
        skipReason: '今日没有可执行的生活事件，自动跳过内容生产',
      },
      clock
    );
  }

  // 4. 拉取近期已产出主题用于去重检查
  const recentPlans = listContentPlans(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.persona.id,
    startDate: addLocalDays(params.localDate, -14),
    endDate: params.localDate,
  }).filter((p) => p.status === 'selected' || p.status === 'produced');

  const activeMemories = listActiveMemories(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.persona.id,
    asOfDate: params.localDate,
    limit: 20,
  });

  const aiResult = await planDailyTopicsWithAi(
    {
      persona: params.persona,
      profile: params.profile,
      localDate: params.localDate,
      events: todayEvents,
      memories: activeMemories,
      recentTopics: recentPlans.map((p) => ({
        localDate: p.localDate,
        title: p.title,
        cameraSignature: p.cameraSignature,
        pillar: p.pillar,
      })),
      remainingDailyUnits: params.remainingDailyUnits,
      remainingMonthlyUnits: params.remainingMonthlyUnits,
      settings: params.settings,
      operationsSkillDir: params.operationsSkillDir,
    },
    params.aiAdapter
  );

  // 5. 程序侧硬规则过滤（禁区词、虚假消费风险、连续重复主题+镜头）
  const strategy = resolvePersonaIpStrategy(params.persona);
  const tabooTerms = Array.from(
    new Set(
      [...strategy.forbiddenWords, ...params.profile.personaExtension.tabooZones]
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );

  const lastTwoPlans = recentPlans.slice(-2);
  const recentCameraCounts = new Map<string, number>();
  for (const rp of lastTwoPlans) {
    if (!rp.cameraSignature) continue;
    recentCameraCounts.set(rp.cameraSignature, (recentCameraCounts.get(rp.cameraSignature) || 0) + 1);
  }
  const recentTitleSet = new Set(recentPlans.map((p) => p.title.trim().toLowerCase()));

  const evaluatedCandidates: ContentTopicCandidate[] = aiResult.candidates.map((c) => {
    const textToCheck = `${c.title} ${c.angle} ${c.rationale}`;
    const total =
      Math.round(
        (c.scores.personaFit +
          c.scores.audienceValue +
          c.scores.storyContinuity +
          c.scores.visualDiversity +
          c.scores.budgetEfficiency) *
          10
      ) / 10;

    let rejectedReason: string | undefined;

    const hitTaboo = tabooTerms.find((term) => textToCheck.includes(term));
    if (hitTaboo) {
      rejectedReason = `触犯人物禁区或禁用词「${hitTaboo}」`;
    } else if (FABRICATED_CLAIM_RE.test(textToCheck)) {
      rejectedReason = '存在编造真实消费、探店或功效背书风险，违反虚拟角色合规边界';
    } else if (c.riskFlags.some((f) => /禁区|违规|虚假|重复/i.test(f))) {
      rejectedReason = `风险标记拦截：${c.riskFlags.join('、')}`;
    } else if (recentTitleSet.has(c.title.trim().toLowerCase())) {
      rejectedReason = '与近期已发布选题标题重复';
    } else if (c.cameraSignature && (recentCameraCounts.get(c.cameraSignature) || 0) >= 2) {
      rejectedReason = `近期已连续产出 2 篇相同镜头组合（${c.cameraSignature}），为保证视觉多样性已过滤`;
    }

    return {
      candidateKey: c.candidateKey,
      eventId: c.eventId,
      pillar: c.pillar,
      angle: c.angle,
      title: c.title,
      cameraSignature: c.cameraSignature,
      layoutMode: c.layoutMode,
      rationale: c.rationale,
      scores: {
        ...c.scores,
        total,
      },
      riskFlags: c.riskFlags,
      rejectedReason,
    };
  });

  // 若 AI 主动判断今天不值得创作，或所有候选均被程序规则过滤，则明确记录跳过
  const qualified = evaluatedCandidates
    .filter((c) => !c.rejectedReason)
    .sort((a, b) => b.scores.total - a.scores.total);

  if (!aiResult.shouldCreate || qualified.length === 0) {
    const fallbackReason =
      aiResult.skipReason.trim() ||
      (evaluatedCandidates.length > 0
        ? `全部 ${evaluatedCandidates.length} 个候选选题均未通过合规或多样性筛选：${evaluatedCandidates
            .map((c) => `${c.title}（${c.rejectedReason || '分值不足'}）`)
            .join('；')}`
        : '今日生活事件平淡，判断无需强行创作');

    return insertContentPlan(
      db,
      {
        ownerUserId: params.ownerUserId,
        personaId: params.persona.id,
        runId: params.runId ?? null,
        localDate: params.localDate,
        status: 'skipped',
        platformId,
        pillar: '',
        angle: '',
        title: '今日跳过内容创作',
        skipReason: fallbackReason,
        candidates: evaluatedCandidates,
        estimatedUnits: 0,
      },
      clock
    );
  }

  const winner = qualified[0]!;
  const estimatedUnits = params.estimatedUnitsPerPost ?? Math.min(params.profile.budget.perPostUnits, 12);

  return insertContentPlan(
    db,
    {
      ownerUserId: params.ownerUserId,
      personaId: params.persona.id,
      runId: params.runId ?? null,
      localDate: params.localDate,
      eventId: todayEvents.some((e) => e.id === winner.eventId)
        ? winner.eventId
        : todayEvents[0]!.id,
      status: 'selected',
      platformId,
      pillar: winner.pillar,
      angle: winner.angle,
      title: winner.title,
      layoutMode: winner.layoutMode,
      selectedReason: `${winner.rationale}（综合评分 ${winner.scores.total}/50，共评估 ${evaluatedCandidates.length} 个候选）`,
      scoreBreakdown: winner.scores,
      candidates: evaluatedCandidates,
      cameraSignature: winner.cameraSignature,
      estimatedUnits,
    },
    clock
  );
}

/**
 * 改期或跳过某个内容计划：递增 revision，标记旧版为 superseded 并取消旧版本排队任务（A06）。
 */
export function mutateContentPlanAction(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    planId: string;
    action: 'skip' | 'reschedule';
    newLocalDate?: string;
    reason?: string;
    clock?: OperationClock;
  }
): { plan: OperationContentPlanRecord; cancelledJobCount: number } {
  const clock = params.clock || createSystemClock();
  const nowIso = clock.now().toISOString();

  return db.transaction(() => {
    const existing = getContentPlanById(db, params.ownerUserId, params.personaId, params.planId);
    if (!existing) throw new Error('内容计划不存在');

    let cancelledJobCount = 0;
    const nextRevision = existing.revision + 1;

    if (existing.runId) {
      cancelledJobCount = cancelSupersededJobs(db, {
        runId: existing.runId,
        localDate: existing.localDate,
        belowPlanRevision: nextRevision,
        reason:
          params.reason ||
          (params.action === 'skip' ? '用户跳过该选题' : `用户改期至 ${params.newLocalDate}`),
        clock,
      });
    }

    if (params.action === 'skip') {
      db.raw
        .prepare(
          `UPDATE operation_content_plans
           SET status = 'skipped',
               revision = ?,
               skip_reason = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(nextRevision, params.reason || '用户手动跳过本期选题', nowIso, existing.id);
      return {
        plan: getContentPlanById(db, params.ownerUserId, params.personaId, existing.id)!,
        cancelledJobCount,
      };
    }

    if (!params.newLocalDate || !/^\d{4}-\d{2}-\d{2}$/.test(params.newLocalDate)) {
      throw new Error('改期必须指定合法的目标日期（YYYY-MM-DD）');
    }

    // 旧计划置 superseded，新日期创建新版本计划
    db.raw
      .prepare(
        `UPDATE operation_content_plans
         SET status = 'superseded',
             skip_reason = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(`已改期至 ${params.newLocalDate}`, nowIso, existing.id);

    const moved = insertContentPlan(
      db,
      {
        ownerUserId: existing.ownerUserId,
        personaId: existing.personaId,
        runId: existing.runId,
        localDate: params.newLocalDate,
        eventId: existing.eventId,
        revision: nextRevision,
        status: 'selected',
        platformId: existing.platformId,
        pillar: existing.pillar,
        angle: existing.angle,
        title: existing.title,
        layoutMode: existing.layoutMode,
        seriesId: existing.seriesId,
        selectedReason: existing.selectedReason,
        scoreBreakdown: existing.scoreBreakdown,
        candidates: existing.candidates,
        cameraSignature: existing.cameraSignature,
        estimatedUnits: existing.estimatedUnits,
      },
      clock
    );

    return { plan: moved, cancelledJobCount };
  });
}

/**
 * 并排汇总内容日历（每日状态 + 生活事件 + 内容计划 + 后台任务）。
 */
export function getOperationCalendar(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    startDate: string;
    endDate: string;
  }
): OperationCalendarDay[] {
  const states = listDailyStates(db, params);
  const events = listLifeEvents(db, { ...params, includeCancelled: true });
  const plans = listContentPlans(db, params);
  const jobs = listOperationJobs(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.personaId,
    limit: 500,
  }).filter((j) => j.localDate >= params.startDate && j.localDate <= params.endDate);

  const stateByDate = new Map(states.map((s) => [s.localDate, s]));
  const eventsByDate = new Map<string, typeof events>();
  for (const ev of events) {
    const arr = eventsByDate.get(ev.localDate) || [];
    arr.push(ev);
    eventsByDate.set(ev.localDate, arr);
  }
  const plansByDate = new Map<string, typeof plans>();
  for (const pl of plans) {
    const arr = plansByDate.get(pl.localDate) || [];
    arr.push(pl);
    plansByDate.set(pl.localDate, arr);
  }
  const jobsByDate = new Map<string, typeof jobs>();
  for (const jb of jobs) {
    const arr = jobsByDate.get(jb.localDate) || [];
    arr.push(jb);
    jobsByDate.set(jb.localDate, arr);
  }

  const days: OperationCalendarDay[] = [];
  let cursor = params.startDate;
  let guard = 0;
  while (cursor <= params.endDate && guard < 62) {
    days.push({
      localDate: cursor,
      dailyState: stateByDate.get(cursor) || null,
      events: eventsByDate.get(cursor) || [],
      contentPlans: plansByDate.get(cursor) || [],
      jobs: jobsByDate.get(cursor) || [],
    });
    cursor = addLocalDays(cursor, 1);
    guard++;
  }
  return days;
}
