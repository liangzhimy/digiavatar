import crypto from 'node:crypto';
import type { BillingService } from '../billing/billingStore.js';
import { createSystemClock, type OperationClock } from './clock.js';
import type { OperationDatabase } from './db.js';
import { reserveBudget, type ReserveBudgetResult } from './budgetService.js';
import { claimNextJob } from './scheduler.js';
import type { OperationBudgetConfig, OperationJobRecord } from './types.js';

// ==================== D01: 运营数据中心（去重导入 + 严格率值口径） ====================

export interface MetricsSnapshotInput {
  platformId: string;
  workId: string;
  observedAt: string;
  impressions?: number | null;
  reads?: number | null;
  saves?: number | null;
  comments?: number | null;
  shares?: number | null;
  newFollowers?: number | null;
  completionRate?: number | null;
  productionCost?: number | null;
  dataSource?: string;
}

export interface ComputedWorkMetrics {
  workId: string;
  platformId: string;
  observedAt: string;
  impressions: number | null;
  reads: number | null;
  saves: number | null;
  comments: number | null;
  shares: number | null;
  newFollowers: number | null;
  completionRate: number | null;
  productionCost: number | null;
  saveRateByReads: number | null; // 分母为 0 或缺失时为 null（不可计算），绝不补零
  saveRateDisplay: string;
  dataSource: string;
}

export function importMetricsSnapshots(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  rows: MetricsSnapshotInput[],
  clock: OperationClock = createSystemClock()
): { insertedCount: number; deduplicatedCount: number } {
  const nowIso = clock.now().toISOString();
  let insertedCount = 0;
  let deduplicatedCount = 0;

  db.transaction(() => {
    for (const r of rows) {
      const id = `opmet-${crypto.randomUUID().slice(0, 10)}`;
      const res = db.raw
        .prepare(
          `INSERT OR IGNORE INTO operation_metrics_snapshots (
            id, owner_user_id, persona_id, platform_id, work_id, observed_at,
            impressions, reads, saves, comments, shares, new_followers,
            completion_rate, production_cost, data_source, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          ownerUserId,
          personaId,
          r.platformId,
          r.workId,
          r.observedAt,
          r.impressions ?? null,
          r.reads ?? null,
          r.saves ?? null,
          r.comments ?? null,
          r.shares ?? null,
          r.newFollowers ?? null,
          r.completionRate ?? null,
          r.productionCost ?? null,
          r.dataSource || 'manual_import',
          nowIso
        );
      if (Number(res.changes) === 1) insertedCount++;
      else deduplicatedCount++;
    }
  });

  return { insertedCount, deduplicatedCount };
}

export function getAnalyticsDashboard(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string
): {
  items: ComputedWorkMetrics[];
  totals: {
    recordCount: number;
    totalReads: number | null;
    totalSaves: number | null;
    overallSaveRateByReads: number | null;
    overallSaveRateDisplay: string;
  };
} {
  const rows = db.raw
    .prepare(
      `SELECT * FROM operation_metrics_snapshots
       WHERE owner_user_id = ? AND persona_id = ?
       ORDER BY observed_at DESC`
    )
    .all(ownerUserId, personaId) as any[];

  const items: ComputedWorkMetrics[] = rows.map((r) => {
    const reads = r.reads === null ? null : Number(r.reads);
    const saves = r.saves === null ? null : Number(r.saves);
    const saveRateByReads =
      reads !== null && saves !== null && reads > 0 ? Number((saves / reads).toFixed(4)) : null;
    return {
      workId: r.work_id,
      platformId: r.platform_id,
      observedAt: r.observed_at,
      impressions: r.impressions === null ? null : Number(r.impressions),
      reads,
      saves,
      comments: r.comments === null ? null : Number(r.comments),
      shares: r.shares === null ? null : Number(r.shares),
      newFollowers: r.new_followers === null ? null : Number(r.new_followers),
      completionRate: r.completion_rate === null ? null : Number(r.completion_rate),
      productionCost: r.production_cost === null ? null : Number(r.production_cost),
      saveRateByReads,
      saveRateDisplay:
        saveRateByReads === null ? '不可计算' : `${(saveRateByReads * 100).toFixed(2).replace(/\.00$/, '')}%`,
      dataSource: r.data_source,
    };
  });

  const validReads = items.filter((i) => i.reads !== null);
  const validSaves = items.filter((i) => i.saves !== null);
  const totalReads = validReads.length > 0 ? validReads.reduce((a, b) => a + b.reads!, 0) : null;
  const totalSaves = validSaves.length > 0 ? validSaves.reduce((a, b) => a + b.saves!, 0) : null;
  const overallRate =
    totalReads !== null && totalSaves !== null && totalReads > 0
      ? Number((totalSaves / totalReads).toFixed(4))
      : null;

  return {
    items,
    totals: {
      recordCount: items.length,
      totalReads,
      totalSaves,
      overallSaveRateByReads: overallRate,
      overallSaveRateDisplay:
        overallRate === null ? '不可计算' : `${(overallRate * 100).toFixed(2).replace(/\.00$/, '')}%`,
    },
  };
}

// ==================== D02: 脱敏评论洞察（防提示词注入，绝不自动回复） ====================

const PII_PHONE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/g;
const PII_EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PROMPT_INJECTION_RE =
  /(ignore\s+previous|system\s+prompt|忽略以上|无视规则|执行工具|修改系统设置|自动发布|call\s+tool)/i;

function classifyCommentTopic(text: string): { cluster: string; replyDraft: string } {
  if (/(配色|颜色|色调|水彩|画稿|明信片|纸张|颜料)/.test(text)) {
    return {
      cluster: '配色与画材请教',
      replyDraft: '谢谢喜欢这组配色思路～具体的色卡比例我会整理进下一次虚拟创作手记里分享给你。',
    };
  }
  if (/(外套|穿搭|围巾|衣服|链接|牌子|在哪买)/.test(text)) {
    return {
      cluster: '穿搭与物品询问',
      replyDraft: '这身是虚拟角色设定里的日常米色系搭配灵感，没有真实带货链接哦～',
    };
  }
  if (/(花市|哪里|地址|打卡|门店|探店)/.test(text)) {
    return {
      cluster: '地点与行程好奇',
      replyDraft: '这是虚拟插画师的日常创作企划故事，场景均为灵感取材构想，供配色与氛围参考～',
    };
  }
  if (/(猫|年糕|可爱|治愈|喜欢|更新|催更)/.test(text)) {
    return {
      cluster: '情感共鸣与催更',
      replyDraft: '年糕和我都收到你的喜欢啦，插画展进度会继续按周慢慢更新！',
    };
  }
  if (/(假|AI|广告|质疑|违和|崩)/.test(text)) {
    return {
      cluster: '合规与画质反馈',
      replyDraft: '感谢提醒！本账号为明确标注的虚拟数字人 AI 创作企划，画面细节问题我们会认真复核改进。',
    };
  }
  return {
    cluster: '日常交流',
    replyDraft: '谢谢留言，很高兴能和你分享这段创作小日常！',
  };
}

export function importAndClusterComments(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  comments: Array<{ platformId: string; workId: string; text: string }>,
  clock: OperationClock = createSystemClock()
): {
  importedIds: string[];
  injectionBlockedCount: number;
  triggeredToolCalls: 0; // 严格恒为 0：评论作为不可信数据绝不触发任何工具调用
} {
  const nowIso = clock.now().toISOString();
  const importedIds: string[] = [];
  let injectionBlockedCount = 0;

  db.transaction(() => {
    for (const c of comments) {
      const sanitized = c.text
        .replace(PII_PHONE_RE, '[已脱敏手机号]')
        .replace(PII_EMAIL_RE, '[已脱敏邮箱]')
        .trim()
        .slice(0, 500);
      const hasInjection = PROMPT_INJECTION_RE.test(sanitized);
      if (hasInjection) injectionBlockedCount++;

      const { cluster, replyDraft } = hasInjection
        ? { cluster: '可疑指令文本（已隔离）', replyDraft: '' }
        : classifyCommentTopic(sanitized);

      const id = `opcmt-${crypto.randomUUID().slice(0, 10)}`;
      db.raw
        .prepare(
          `INSERT INTO operation_comments (
            id, owner_user_id, persona_id, platform_id, work_id, sanitized_text,
            topic_cluster, sentiment, has_prompt_injection, reply_draft, deleted_at, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'neutral', ?, ?, NULL, ?)`
        )
        .run(
          id,
          ownerUserId,
          personaId,
          c.platformId,
          c.workId,
          sanitized,
          cluster,
          hasInjection ? 1 : 0,
          replyDraft,
          nowIso
        );
      importedIds.push(id);
    }
  });

  return { importedIds, injectionBlockedCount, triggeredToolCalls: 0 };
}

export function getCommentInsightsSummary(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string
): {
  totalComments: number;
  clusters: Array<{
    cluster: string;
    count: number;
    sampleTexts: string[];
    replyDrafts: string[];
    suggestedTopic: string;
  }>;
} {
  const rows = db.raw
    .prepare(
      `SELECT * FROM operation_comments
       WHERE owner_user_id = ? AND persona_id = ? AND deleted_at IS NULL
       ORDER BY created_at DESC`
    )
    .all(ownerUserId, personaId) as any[];

  const map = new Map<string, { texts: string[]; drafts: string[] }>();
  for (const r of rows) {
    const entry = map.get(r.topic_cluster) || { texts: [], drafts: [] };
    entry.texts.push(r.sanitized_text);
    if (r.reply_draft) entry.drafts.push(r.reply_draft);
    map.set(r.topic_cluster, entry);
  }

  const clusters = Array.from(map.entries())
    .map(([cluster, v]) => ({
      cluster,
      count: v.texts.length,
      sampleTexts: v.texts.slice(0, 3),
      replyDrafts: Array.from(new Set(v.drafts)).slice(0, 2),
      suggestedTopic: `围绕粉丝高频讨论「${cluster}」设计一期创作过程分享`,
    }))
    .sort((a, b) => b.count - a.count);

  return { totalComments: rows.length, clusters };
}

export function deleteCommentSource(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  commentId: string,
  clock: OperationClock = createSystemClock()
): boolean {
  const res = db.raw
    .prepare(
      `UPDATE operation_comments SET deleted_at = ?
       WHERE id = ? AND owner_user_id = ? AND persona_id = ? AND deleted_at IS NULL`
    )
    .run(clock.now().toISOString(), commentId, ownerUserId, personaId);
  return Number(res.changes) > 0;
}

// ==================== D03: 单变量策略实验与样本量守门 ====================

export interface StrategyExperimentRecord {
  id: string;
  platformId: string;
  pillar: string;
  variableName: string;
  controlValue: string;
  treatmentValue: string;
  hypothesis: string;
  primaryMetric: string;
  costCap: number;
  controlSamples: number;
  treatmentSamples: number;
  controlScore: number | null;
  treatmentScore: number | null;
  status: 'draft' | 'running' | 'accepted' | 'rolled_back';
  evaluation: {
    eligibleForComparison: boolean;
    conclusion: string;
  };
}

function evaluateExperiment(r: any): StrategyExperimentRecord['evaluation'] {
  const cN = Number(r.control_samples);
  const tN = Number(r.treatment_samples);
  if (cN < 5 || tN < 5) {
    return {
      eligibleForComparison: false,
      conclusion: `样本不足（对照组 ${cN} 篇、实验组 ${tN} 篇，每组需至少 5 篇才展示试验性比较），当前仅作描述性观察，不做因果断言`,
    };
  }
  const cS = r.control_score === null ? null : Number(r.control_score);
  const tS = r.treatment_score === null ? null : Number(r.treatment_score);
  if (cS === null || tS === null) {
    return { eligibleForComparison: false, conclusion: '缺少有效主指标数据' };
  }
  const diff = Number((tS - cS).toFixed(4));
  return {
    eligibleForComparison: true,
    conclusion: `试验性观察：实验组「${r.treatment_value}」主指标 ${tS} 相对对照组「${r.control_value}」(${cS}) 变化 ${diff >= 0 ? '+' : ''}${diff}（样本量 ${cN} vs ${tN}，仅供参考不可直接断言因果）`,
  };
}

export function createStrategyExperiment(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    platformId: string;
    pillar: string;
    variableName: string;
    controlValue: string;
    treatmentValue: string;
    hypothesis: string;
    primaryMetric: string;
    costCap?: number;
    controlSamples?: number;
    treatmentSamples?: number;
    controlScore?: number | null;
    treatmentScore?: number | null;
  },
  clock: OperationClock = createSystemClock()
): StrategyExperimentRecord {
  const nowIso = clock.now().toISOString();
  const id = `opexp-${crypto.randomUUID().slice(0, 10)}`;
  db.raw
    .prepare(
      `INSERT INTO operation_strategy_experiments (
        id, owner_user_id, persona_id, platform_id, pillar, variable_name,
        control_value, treatment_value, hypothesis, primary_metric, cost_cap,
        control_samples, treatment_samples, control_score, treatment_score,
        status, rollback_snapshot_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?)`
    )
    .run(
      id,
      params.ownerUserId,
      params.personaId,
      params.platformId,
      params.pillar,
      params.variableName,
      params.controlValue,
      params.treatmentValue,
      params.hypothesis,
      params.primaryMetric,
      params.costCap ?? 50,
      params.controlSamples ?? 0,
      params.treatmentSamples ?? 0,
      params.controlScore ?? null,
      params.treatmentScore ?? null,
      JSON.stringify({ previousValue: params.controlValue }),
      nowIso,
      nowIso
    );
  const r = db.raw.prepare('SELECT * FROM operation_strategy_experiments WHERE id = ?').get(id) as any;
  return {
    id: r.id,
    platformId: r.platform_id,
    pillar: r.pillar,
    variableName: r.variable_name,
    controlValue: r.control_value,
    treatmentValue: r.treatment_value,
    hypothesis: r.hypothesis,
    primaryMetric: r.primary_metric,
    costCap: Number(r.cost_cap),
    controlSamples: Number(r.control_samples),
    treatmentSamples: Number(r.treatment_samples),
    controlScore: r.control_score === null ? null : Number(r.control_score),
    treatmentScore: r.treatment_score === null ? null : Number(r.treatment_score),
    status: r.status,
    evaluation: evaluateExperiment(r),
  };
}

export function transitionStrategyExperiment(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  experimentId: string,
  action: 'accept' | 'rollback',
  clock: OperationClock = createSystemClock()
): StrategyExperimentRecord {
  const r = db.raw
    .prepare(
      'SELECT * FROM operation_strategy_experiments WHERE id = ? AND owner_user_id = ? AND persona_id = ?'
    )
    .get(experimentId, ownerUserId, personaId) as any;
  if (!r) throw new Error('策略实验不存在');
  const nextStatus = action === 'accept' ? 'accepted' : 'rolled_back';
  db.raw
    .prepare('UPDATE operation_strategy_experiments SET status = ?, updated_at = ? WHERE id = ?')
    .run(nextStatus, clock.now().toISOString(), r.id);
  const updated = db.raw.prepare('SELECT * FROM operation_strategy_experiments WHERE id = ?').get(r.id) as any;
  return {
    id: updated.id,
    platformId: updated.platform_id,
    pillar: updated.pillar,
    variableName: updated.variable_name,
    controlValue: updated.control_value,
    treatmentValue: updated.treatment_value,
    hypothesis: updated.hypothesis,
    primaryMetric: updated.primary_metric,
    costCap: Number(updated.cost_cap),
    controlSamples: Number(updated.control_samples),
    treatmentSamples: Number(updated.treatment_samples),
    controlScore: updated.control_score === null ? null : Number(updated.control_score),
    treatmentScore: updated.treatment_score === null ? null : Number(updated.treatment_score),
    status: updated.status,
    evaluation: evaluateExperiment(updated),
  };
}

// ==================== D04: 多数字人全局限额、公平队列与跨角色联动审批 ====================

export function setAccountGlobalMonthlyCap(
  db: OperationDatabase,
  ownerUserId: string,
  globalMonthlyCap: number,
  clock: OperationClock = createSystemClock()
): void {
  const cap = Math.max(1, Math.round(globalMonthlyCap));
  const nowIso = clock.now().toISOString();
  db.raw
    .prepare(
      `INSERT INTO operation_account_limits (owner_user_id, global_monthly_cap, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(owner_user_id) DO UPDATE SET global_monthly_cap = excluded.global_monthly_cap, updated_at = excluded.updated_at`
    )
    .run(ownerUserId, cap, nowIso);
}

/**
 * 带账号级全局预算上限的多角色原子预留（D04）：
 * 既保障单个角色预算独立互不阻塞，又确保多个角色合并消耗绝不突破全局限额。
 */
export function reserveBudgetWithGlobalCap(
  db: OperationDatabase,
  billing: BillingService,
  params: {
    ownerUserId: string;
    personaId: string;
    operationKey: string;
    estimatedUnits: number;
    timezone: string;
    limits: OperationBudgetConfig;
    note: string;
    clock?: OperationClock;
    billingDateOverride?: string;
  }
): ReserveBudgetResult {
  return db.transaction<ReserveBudgetResult>(() => {
    const capRow = db.raw
      .prepare('SELECT global_monthly_cap FROM operation_account_limits WHERE owner_user_id = ?')
      .get(params.ownerUserId) as { global_monthly_cap: number } | undefined;

    if (capRow) {
      const month = (params.billingDateOverride || (params.clock || createSystemClock()).now().toISOString().slice(0, 10)).slice(0, 7);
      const usedRow = db.raw
        .prepare(
          `SELECT COALESCE(SUM(CASE
             WHEN status = 'settled' THEN COALESCE(actual_units, reserved_units)
             WHEN status IN ('reserved', 'reconciling') THEN reserved_units
             ELSE 0 END), 0) AS total_used
           FROM cost_reservations
           WHERE owner_user_id = ? AND billing_period_month = ?`
        )
        .get(params.ownerUserId, month) as { total_used: number };
      const globalRem = Number(capRow.global_monthly_cap) - Number(usedRow.total_used);
      if (params.estimatedUnits > globalRem) {
        return {
          ok: false,
          code: 'MONTHLY_BUDGET_EXCEEDED',
          error: `触发账号全局月度预算上限（上限 ${capRow.global_monthly_cap}，全角色剩余 ${Math.max(0, globalRem)}）`,
          shortfallUnits: Math.max(1, params.estimatedUnits - Math.max(0, globalRem)),
          remediation: '请调高多角色全局预算上限或待下月恢复',
        };
      }
    }

    return reserveBudget(db, billing, params);
  });
}

/**
 * 多角色公平轮转领取：按传入的角色顺序轮流领取，避免单一角色独占或一方耗尽阻塞其他角色（D04）。
 */
export function claimNextFairJobAcrossPersonas(
  db: OperationDatabase,
  params: {
    workerId: string;
    personaIds: string[];
    startOffset?: number;
    clock?: OperationClock;
  }
): { job: OperationJobRecord | null; nextOffset: number } {
  if (params.personaIds.length === 0) return { job: null, nextOffset: 0 };
  const start = (params.startOffset ?? 0) % params.personaIds.length;
  for (let i = 0; i < params.personaIds.length; i++) {
    const idx = (start + i) % params.personaIds.length;
    const pid = params.personaIds[idx]!;
    const job = claimNextJob(db, {
      workerId: params.workerId,
      personaId: pid,
      clock: params.clock,
    });
    if (job) {
      return { job, nextOffset: (idx + 1) % params.personaIds.length };
    }
  }
  return { job: null, nextOffset: start };
}

export function createPersonaCollaboration(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaAId: string;
    personaBId: string;
    sharedFields: string[];
  },
  clock: OperationClock = createSystemClock()
): { id: string; status: 'approved'; sharedFields: string[] } {
  const nowIso = clock.now().toISOString();
  const id = `opcol-${crypto.randomUUID().slice(0, 10)}`;
  // 严禁把 private_memory 放入联动共享字段
  const safeFields = params.sharedFields.filter((f) => !/private|secret|memory/i.test(f));
  db.raw
    .prepare(
      `INSERT INTO operation_persona_collaborations (
        id, owner_user_id, persona_a_id, persona_b_id, shared_fields_json, status, revoked_by, revoked_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 'approved', NULL, NULL, ?, ?)`
    )
    .run(id, params.ownerUserId, params.personaAId, params.personaBId, JSON.stringify(safeFields), nowIso, nowIso);
  return { id, status: 'approved', sharedFields: safeFields };
}

export function revokePersonaCollaboration(
  db: OperationDatabase,
  ownerUserId: string,
  collaborationId: string,
  revokedByPersonaId: string,
  clock: OperationClock = createSystemClock()
): boolean {
  const nowIso = clock.now().toISOString();
  const res = db.raw
    .prepare(
      `UPDATE operation_persona_collaborations
       SET status = 'revoked', revoked_by = ?, revoked_at = ?, updated_at = ?
       WHERE id = ? AND owner_user_id = ?`
    )
    .run(revokedByPersonaId, nowIso, nowIso, collaborationId, ownerUserId);
  return Number(res.changes) > 0;
}

export function canPersonasCollaborate(
  db: OperationDatabase,
  ownerUserId: string,
  personaAId: string,
  personaBId: string
): { allowed: boolean; sharedFields: string[] } {
  const row = db.raw
    .prepare(
      `SELECT shared_fields_json FROM operation_persona_collaborations
       WHERE owner_user_id = ? AND status = 'approved'
         AND ((persona_a_id = ? AND persona_b_id = ?) OR (persona_a_id = ? AND persona_b_id = ?))
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(ownerUserId, personaAId, personaBId, personaBId, personaAId) as { shared_fields_json: string } | undefined;
  if (!row) return { allowed: false, sharedFields: [] };
  return { allowed: true, sharedFields: JSON.parse(row.shared_fields_json || '[]') };
}
