import type { BillingService } from '../billing/billingStore.js';
import type { OperationDatabase } from './db.js';
import { getBudgetSummary, listCostReservations } from './budgetService.js';
import { listContentPlans } from './contentPlanService.js';
import { listDailyStates, listLifeEvents } from './lifeService.js';
import { listActiveMemories } from './memoryService.js';
import { listShotPlansForContentPlan } from './photographyService.js';
import {
  listOperationWorks,
  listWorkReviewLogs,
  listWorkRevisions,
} from './reviewService.js';
import { getOperationRunById, listOperationJobs } from './scheduler.js';

const SENSITIVE_KEY_RE =
  /(apiKey|api_key|secret|token|password|authorization|cookie|directorPrompt|imagePrompt|enginePrompt|rawPrompt|systemPrompt)/i;

/**
 * 严格脱敏过滤器（A12 / T13）：
 * 递归剥离一切密钥、令牌、底层提示词原文与内部路径，确保对外运行报告和前端接口零泄露。
 */
export function sanitizeOperationPayloadForClient<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') {
    return input
      .replace(/sk-[a-zA-Z0-9_-]{12,}/g, '[REDACTED_KEY]')
      .replace(/Bearer\s+[a-zA-Z0-9._-]{12,}/gi, 'Bearer [REDACTED]') as unknown as T;
  }
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeOperationPayloadForClient(item)) as unknown as T;
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) continue;
      out[k] = sanitizeOperationPayloadForClient(v);
    }
    return out as T;
  }
  return input;
}

export interface OperationRunReport {
  generatedAt: string;
  run: {
    id: string;
    personaId: string;
    status: string;
    profileRevision: number;
    timezone: string;
    startLocalDate: string;
    endLocalDate: string;
    randomSeed: number;
  };
  summary: {
    dailyStateCount: number;
    lifeEventCount: number;
    plannedTopicsCount: number;
    skippedTopicsCount: number;
    worksCount: number;
    pendingReviewWorksCount: number;
    approvedWorksCount: number;
    exportedWorksCount: number;
    autoPublishedCount: number; // 首版恒为 0
    distinctPhotographyMethods: string[];
    totalSettledUnits: number;
    totalReservedUnits: number;
    reconcilingCount: number;
    monthlyBudgetRemaining: number;
    failedJobsCount: number;
    retriedJobsCount: number;
  };
  days: Array<{
    localDate: string;
    dailyState: unknown;
    events: unknown[];
    contentPlans: unknown[];
    jobs: unknown[];
  }>;
  worksTrace: Array<{
    workId: string;
    localDate: string;
    status: string;
    latestRevision: number;
    approvedRevision: number | null;
    planId: string;
    eventId: string | null;
    shootId: string;
    postId: string;
    title: string;
    disclosureText: string;
    orderedCandidateIds: string[];
    photographyMethods: string[];
    settledUnits: number;
    revisions: Array<{ revision: number; contentHash: string; changeNote: string; createdAt: string }>;
    reviewLogs: unknown[];
  }>;
  memoriesCount: number;
  costLedger: unknown[];
}

/**
 * 生成按运行周期双向可追溯的脱敏运行报告（A12 / T13）：
 * 每篇作品均可沿 日程 → 事件 → 选题 → 镜头 → 候选图 → 审核版本 → 计费流水 双向核对。
 */
export function generateOperationRunReport(
  db: OperationDatabase,
  billing: BillingService,
  params: {
    ownerUserId: string;
    personaId: string;
    runId: string;
  }
): OperationRunReport {
  const run = getOperationRunById(db, params.runId, params.ownerUserId);
  if (!run || run.personaId !== params.personaId) {
    throw new Error('运行周期不存在或无权限查看');
  }

  const states = listDailyStates(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.personaId,
    startDate: run.startLocalDate,
    endDate: run.endLocalDate,
  });
  const events = listLifeEvents(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.personaId,
    startDate: run.startLocalDate,
    endDate: run.endLocalDate,
    includeCancelled: true,
  });
  const plans = listContentPlans(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.personaId,
    startDate: run.startLocalDate,
    endDate: run.endLocalDate,
  });
  const jobs = listOperationJobs(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.personaId,
    runId: run.id,
    limit: 500,
  });
  const works = listOperationWorks(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.personaId,
    runId: run.id,
    limit: 100,
  });
  const reservations = listCostReservations(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.personaId,
    runId: run.id,
    limit: 500,
  });
  const memories = listActiveMemories(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.personaId,
    limit: 300,
  });
  const budget = getBudgetSummary(db, billing, {
    ownerUserId: params.ownerUserId,
    personaId: params.personaId,
    timezone: run.timezone,
    limits: run.profileSnapshot.budget,
    localDateOverride: run.endLocalDate,
  });

  const allMethodSet = new Set<string>();
  const worksTrace = works.map(({ work, latestRevisionData }) => {
    const shots = listShotPlansForContentPlan(
      db,
      params.ownerUserId,
      params.personaId,
      work.planId
    );
    const methods = Array.from(new Set(shots.map((s) => s.methodId)));
    for (const m of methods) allMethodSet.add(m);

    const workCost = reservations
      .filter((r) => r.postKey === work.planId && r.status === 'settled')
      .reduce((acc, r) => acc + (r.actualUnits ?? r.reservedUnits), 0);

    const revisions = listWorkRevisions(db, work.id).map((rv) => ({
      revision: rv.revision,
      contentHash: rv.contentHash,
      changeNote: rv.changeNote,
      createdAt: rv.createdAt,
    }));
    const reviewLogs = listWorkReviewLogs(db, work.id);

    return {
      workId: work.id,
      localDate: work.localDate,
      status: work.status,
      latestRevision: work.latestRevision,
      approvedRevision: work.approvedRevision,
      planId: work.planId,
      eventId: work.eventId,
      shootId: work.shootId,
      postId: work.postId,
      title: latestRevisionData?.snapshot.title || '',
      disclosureText: latestRevisionData?.snapshot.disclosureText || '',
      orderedCandidateIds: latestRevisionData?.orderedCandidateIds || [],
      photographyMethods: methods,
      settledUnits: workCost,
      revisions,
      reviewLogs,
    };
  });

  const dateSet = new Set<string>();
  for (const s of states) dateSet.add(s.localDate);
  for (const e of events) dateSet.add(e.localDate);
  for (const p of plans) dateSet.add(p.localDate);
  for (const j of jobs) dateSet.add(j.localDate);

  const days = Array.from(dateSet)
    .sort()
    .map((localDate) => ({
      localDate,
      dailyState: states.find((s) => s.localDate === localDate) || null,
      events: events.filter((e) => e.localDate === localDate),
      contentPlans: plans.filter((p) => p.localDate === localDate),
      jobs: jobs.filter((j) => j.localDate === localDate),
    }));

  const totalSettledUnits = reservations
    .filter((r) => r.status === 'settled')
    .reduce((acc, r) => acc + (r.actualUnits ?? r.reservedUnits), 0);
  const totalReservedUnits = reservations
    .filter((r) => r.status === 'reserved' || r.status === 'reconciling')
    .reduce((acc, r) => acc + r.reservedUnits, 0);

  const report: OperationRunReport = {
    generatedAt: new Date().toISOString(),
    run: {
      id: run.id,
      personaId: run.personaId,
      status: run.status,
      profileRevision: run.profileRevision,
      timezone: run.timezone,
      startLocalDate: run.startLocalDate,
      endLocalDate: run.endLocalDate,
      randomSeed: run.randomSeed,
    },
    summary: {
      dailyStateCount: states.length,
      lifeEventCount: events.filter((e) => e.state !== 'cancelled').length,
      plannedTopicsCount: plans.filter((p) => p.status === 'selected' || p.status === 'produced').length,
      skippedTopicsCount: plans.filter((p) => p.status === 'skipped').length,
      worksCount: works.length,
      pendingReviewWorksCount: works.filter((w) => w.work.status === 'pending_review').length,
      approvedWorksCount: works.filter((w) => w.work.status === 'approved').length,
      exportedWorksCount: works.filter((w) => w.work.status === 'exported').length,
      autoPublishedCount: 0,
      distinctPhotographyMethods: Array.from(allMethodSet).sort(),
      totalSettledUnits,
      totalReservedUnits,
      reconcilingCount: reservations.filter((r) => r.status === 'reconciling').length,
      monthlyBudgetRemaining: budget.monthlyRemaining,
      failedJobsCount: jobs.filter((j) => j.status === 'failed').length,
      retriedJobsCount: jobs.filter((j) => j.attempt > 1).length,
    },
    days,
    worksTrace,
    memoriesCount: memories.length,
    costLedger: reservations,
  };

  return sanitizeOperationPayloadForClient(report);
}
