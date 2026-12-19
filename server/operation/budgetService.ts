import crypto from 'node:crypto';
import type { BillingService } from '../billing/billingStore.js';
import {
  createSystemClock,
  toLocalDateString,
  toLocalMonthString,
  type OperationClock,
} from './clock.js';
import type { OperationDatabase } from './db.js';
import type {
  BudgetSummary,
  CostReservationRecord,
  CostReservationStatus,
  OperationBudgetConfig,
} from './types.js';

export interface OperationChannelPricing {
  channelId: string;
  unitPerImage: number | null;
  unitPerVisionQa: number | null;
  unitPerPlan: number | null;
}

/** 默认通道计费表：复用现有 1 积分/张生图口径；规划与审图记入可配置单位。未知通道返回 null 以阻断调用。 */
export const DEFAULT_CHANNEL_PRICING: Record<string, OperationChannelPricing> = {
  default: {
    channelId: 'default',
    unitPerImage: 1,
    unitPerVisionQa: 0,
    unitPerPlan: 0,
  },
  'image-standard': {
    channelId: 'image-standard',
    unitPerImage: 1,
    unitPerVisionQa: 0,
    unitPerPlan: 0,
  },
  'image-hd': {
    channelId: 'image-hd',
    unitPerImage: 2,
    unitPerVisionQa: 0,
    unitPerPlan: 0,
  },
};

export function resolveChannelUnitPrice(
  channelId: string,
  kind: 'image' | 'vision_qa' | 'plan',
  customPricing?: Record<string, OperationChannelPricing>
): number | null {
  const table = customPricing || DEFAULT_CHANNEL_PRICING;
  const entry = table[channelId];
  if (!entry) return null;
  if (kind === 'image') return entry.unitPerImage;
  if (kind === 'vision_qa') return entry.unitPerVisionQa;
  return entry.unitPerPlan;
}

interface CostRow {
  id: string;
  owner_user_id: string;
  persona_id: string;
  run_id: string | null;
  job_id: string | null;
  post_key: string | null;
  operation_key: string;
  billing_period_month: string;
  billing_period_date: string;
  reserved_units: number;
  actual_units: number | null;
  billing_ref: string | null;
  status: string;
  note: string;
  created_at: string;
  updated_at: string;
}

function rowToReservation(row: CostRow): CostReservationRecord {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    personaId: row.persona_id,
    runId: row.run_id,
    jobId: row.job_id,
    postKey: row.post_key,
    operationKey: row.operation_key,
    billingPeriodMonth: row.billing_period_month,
    billingPeriodDate: row.billing_period_date,
    reservedUnits: Number(row.reserved_units),
    actualUnits: row.actual_units === null ? null : Number(row.actual_units),
    billingRef: row.billing_ref,
    status: row.status as CostReservationStatus,
    note: row.note || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listCostReservations(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    runId?: string;
    billingPeriodMonth?: string;
    limit?: number;
  }
): CostReservationRecord[] {
  const limit = Math.max(1, Math.min(500, params.limit ?? 200));
  if (params.runId) {
    const rows = db.raw
      .prepare(
        `SELECT * FROM cost_reservations
         WHERE owner_user_id = ? AND persona_id = ? AND run_id = ?
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(params.ownerUserId, params.personaId, params.runId, limit) as unknown as CostRow[];
    return rows.map(rowToReservation);
  }
  if (params.billingPeriodMonth) {
    const rows = db.raw
      .prepare(
        `SELECT * FROM cost_reservations
         WHERE owner_user_id = ? AND persona_id = ? AND billing_period_month = ?
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(
        params.ownerUserId,
        params.personaId,
        params.billingPeriodMonth,
        limit
      ) as unknown as CostRow[];
    return rows.map(rowToReservation);
  }
  const rows = db.raw
    .prepare(
      `SELECT * FROM cost_reservations
       WHERE owner_user_id = ? AND persona_id = ?
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(params.ownerUserId, params.personaId, limit) as unknown as CostRow[];
  return rows.map(rowToReservation);
}

function sumCommittedForScope(
  db: OperationDatabase,
  sqlWhere: string,
  args: Array<string | number>
): { settled: number; reserved: number; reconcilingCount: number } {
  const row = db.raw
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'settled' THEN COALESCE(actual_units, reserved_units) ELSE 0 END), 0) AS settled_sum,
         COALESCE(SUM(CASE WHEN status IN ('reserved', 'reconciling') THEN reserved_units ELSE 0 END), 0) AS reserved_sum,
         COALESCE(SUM(CASE WHEN status = 'reconciling' THEN 1 ELSE 0 END), 0) AS rec_cnt
       FROM cost_reservations
       WHERE ${sqlWhere}`
    )
    .get(...args) as { settled_sum: number; reserved_sum: number; rec_cnt: number } | undefined;

  return {
    settled: Number(row?.settled_sum ?? 0),
    reserved: Number(row?.reserved_sum ?? 0),
    reconcilingCount: Number(row?.rec_cnt ?? 0),
  };
}

export function getBudgetSummary(
  db: OperationDatabase,
  billing: BillingService,
  params: {
    ownerUserId: string;
    personaId: string;
    timezone: string;
    limits: OperationBudgetConfig;
    clock?: OperationClock;
    localDateOverride?: string;
  }
): BudgetSummary {
  const clock = params.clock || createSystemClock();
  const now = clock.now();
  const localDate = params.localDateOverride || toLocalDateString(now, params.timezone);
  const localMonth = params.localDateOverride
    ? params.localDateOverride.slice(0, 7)
    : toLocalMonthString(now, params.timezone);

  const daily = sumCommittedForScope(
    db,
    'owner_user_id = ? AND persona_id = ? AND billing_period_date = ?',
    [params.ownerUserId, params.personaId, localDate]
  );
  const monthly = sumCommittedForScope(
    db,
    'owner_user_id = ? AND persona_id = ? AND billing_period_month = ?',
    [params.ownerUserId, params.personaId, localMonth]
  );
  const user = billing.getOrDefaultUser(params.ownerUserId);

  return {
    personaId: params.personaId,
    localDate,
    localMonth,
    limits: params.limits,
    dailySettled: daily.settled,
    dailyReserved: daily.reserved,
    dailyRemaining: Math.max(0, params.limits.dailyUnits - daily.settled - daily.reserved),
    monthlySettled: monthly.settled,
    monthlyReserved: monthly.reserved,
    monthlyRemaining: Math.max(0, params.limits.monthlyUnits - monthly.settled - monthly.reserved),
    accountCreditsRemaining: user.creditsRemaining,
    reconcilingCount: monthly.reconcilingCount,
  };
}

export type ReserveBudgetResult =
  | {
      ok: true;
      reservation: CostReservationRecord;
      idempotentHit: boolean;
    }
  | {
      ok: false;
      code:
        | 'EMERGENCY_STOPPED'
        | 'PRICING_UNKNOWN'
        | 'POST_BUDGET_EXCEEDED'
        | 'DAILY_BUDGET_EXCEEDED'
        | 'MONTHLY_BUDGET_EXCEEDED'
        | 'ACCOUNT_CREDITS_EXCEEDED';
      error: string;
      shortfallUnits?: number;
      remediation: string;
    };

/**
 * 付费调用前原子预留额度（A03）：
 * - 在同一 SQLite IMMEDIATE 事务内检查单篇/每日/每月三层限额 + 全局停机开关 + 真实计费账本余额
 * - 幂等键 operationKey 唯一，重复调用直接返回首次预留，绝不重复扣费
 * - 价格未知（estimatedUnits === null）直接阻断并提示选择已定价通道
 * - 预留发生时固定 billingPeriodDate / billingPeriodMonth，跨零点/跨月结算仍归属原周期（T15）
 */
export function reserveBudget(
  db: OperationDatabase,
  billing: BillingService,
  params: {
    ownerUserId: string;
    personaId: string;
    runId?: string;
    jobId?: string;
    postKey?: string;
    operationKey: string;
    estimatedUnits: number | null;
    timezone: string;
    limits: OperationBudgetConfig;
    note: string;
    clock?: OperationClock;
    billingDateOverride?: string;
  }
): ReserveBudgetResult {
  const clock = params.clock || createSystemClock();
  const now = clock.now();
  const nowIso = now.toISOString();

  if (params.estimatedUnits === null || !Number.isFinite(params.estimatedUnits)) {
    return {
      ok: false,
      code: 'PRICING_UNKNOWN',
      error: '当前模型通道单价未知，已暂停该付费步骤以防超额扣费',
      remediation: '请在设置中选择已明确计价的模型通道后恢复运行',
    };
  }

  const units = Math.max(0, Math.ceil(params.estimatedUnits));

  return db.transaction<ReserveBudgetResult>(() => {
    // 1. 幂等命中检查
    const existing = db.raw
      .prepare('SELECT * FROM cost_reservations WHERE operation_key = ?')
      .get(params.operationKey) as CostRow | undefined;
    if (existing) {
      return {
        ok: true,
        reservation: rowToReservation(existing),
        idempotentHit: true,
      };
    }

    // 2. 全局紧急停止检查
    const globalState = db.raw
      .prepare('SELECT emergency_stop, reason FROM operation_global_state WHERE id = 1')
      .get() as { emergency_stop: number; reason: string | null } | undefined;
    if (globalState && Number(globalState.emergency_stop) === 1) {
      return {
        ok: false,
        code: 'EMERGENCY_STOPPED',
        error: `全局紧急停止已开启${globalState.reason ? `：${globalState.reason}` : ''}，禁止新的付费预留`,
        remediation: '解除全局紧急停止后再恢复任务',
      };
    }

    const billingPeriodDate = params.billingDateOverride || toLocalDateString(now, params.timezone);
    const billingPeriodMonth = billingPeriodDate.slice(0, 7);

    // 3. 三层预算在同一事务内严格校验
    if (params.postKey) {
      const postUsage = sumCommittedForScope(
        db,
        'owner_user_id = ? AND persona_id = ? AND post_key = ?',
        [params.ownerUserId, params.personaId, params.postKey]
      );
      const postRemaining = params.limits.perPostUnits - postUsage.settled - postUsage.reserved;
      if (units > postRemaining) {
        return {
          ok: false,
          code: 'POST_BUDGET_EXCEEDED',
          error: `单篇预算不足：本次需要 ${units} 单位，本篇剩余 ${Math.max(0, postRemaining)} 单位`,
          shortfallUnits: Math.max(1, units - Math.max(0, postRemaining)),
          remediation: '请保留当前草稿并调高单篇预算，或减少本篇镜头数',
        };
      }
    } else if (units > params.limits.perPostUnits) {
      return {
        ok: false,
        code: 'POST_BUDGET_EXCEEDED',
        error: `单次预留 ${units} 单位超过单篇预算上限 ${params.limits.perPostUnits} 单位`,
        shortfallUnits: units - params.limits.perPostUnits,
        remediation: '请调高单篇预算上限或拆分拍摄计划',
      };
    }

    const dailyUsage = sumCommittedForScope(
      db,
      'owner_user_id = ? AND persona_id = ? AND billing_period_date = ?',
      [params.ownerUserId, params.personaId, billingPeriodDate]
    );
    const dailyRemaining = params.limits.dailyUnits - dailyUsage.settled - dailyUsage.reserved;
    if (units > dailyRemaining) {
      return {
        ok: false,
        code: 'DAILY_BUDGET_EXCEEDED',
        error: `今日（${billingPeriodDate}）预算不足：需要 ${units} 单位，剩余 ${Math.max(0, dailyRemaining)} 单位`,
        shortfallUnits: Math.max(1, units - Math.max(0, dailyRemaining)),
        remediation: '已保留草稿，请等待明日额度重置或调高每日预算上限',
      };
    }

    const monthlyUsage = sumCommittedForScope(
      db,
      'owner_user_id = ? AND persona_id = ? AND billing_period_month = ?',
      [params.ownerUserId, params.personaId, billingPeriodMonth]
    );
    const monthlyRemaining = params.limits.monthlyUnits - monthlyUsage.settled - monthlyUsage.reserved;
    if (units > monthlyRemaining) {
      return {
        ok: false,
        code: 'MONTHLY_BUDGET_EXCEEDED',
        error: `本月（${billingPeriodMonth}）预算不足：需要 ${units} 单位，剩余 ${Math.max(0, monthlyRemaining)} 单位`,
        shortfallUnits: Math.max(1, units - Math.max(0, monthlyRemaining)),
        remediation: '已保留草稿，请调高本月预算上限或待下月恢复',
      };
    }

    // 4. 真实计费账本预扣（单一计费事实源）
    let billingRef: string | null = null;
    if (units > 0) {
      const charge = billing.consumeCredit(
        params.ownerUserId,
        units,
        `[自主运营预留] ${params.note} (${params.operationKey})`
      );
      if (!charge.ok) {
        const user = billing.getOrDefaultUser(params.ownerUserId);
        return {
          ok: false,
          code: 'ACCOUNT_CREDITS_EXCEEDED',
          error: `账户剩余积分不足：需要 ${units} 积分，当前可用 ${user.creditsRemaining} 积分`,
          shortfallUnits: Math.max(1, units - user.creditsRemaining),
          remediation: '请充值或兑换积分后恢复自主运营任务',
        };
      }
      billingRef = `bil-res-${crypto.randomUUID().slice(0, 8)}`;
    }

    const id = `cres-${crypto.randomUUID().slice(0, 10)}`;
    db.raw
      .prepare(
        `INSERT INTO cost_reservations (
          id, owner_user_id, persona_id, run_id, job_id, post_key,
          operation_key, billing_period_month, billing_period_date,
          reserved_units, actual_units, billing_ref, status, note, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'reserved', ?, ?, ?)`
      )
      .run(
        id,
        params.ownerUserId,
        params.personaId,
        params.runId ?? null,
        params.jobId ?? null,
        params.postKey ?? null,
        params.operationKey,
        billingPeriodMonth,
        billingPeriodDate,
        units,
        billingRef,
        params.note,
        nowIso,
        nowIso
      );

    const inserted = db.raw
      .prepare('SELECT * FROM cost_reservations WHERE id = ?')
      .get(id) as unknown as CostRow;

    return {
      ok: true,
      reservation: rowToReservation(inserted),
      idempotentHit: false,
    };
  });
}

/**
 * 幂等结算预留费用：
 * - 重复回调绝不重复扣款或重复退款
 * - 实际消耗小于预留时，自动退回差额至 billingService
 * - 费用始终归属原预留周期（billing_period_month / billing_period_date），即使跨零点/跨月返回（T15）
 */
export function settleReservation(
  db: OperationDatabase,
  billing: BillingService,
  params: {
    operationKey: string;
    actualUnits: number;
    billingRef?: string;
    note?: string;
    clock?: OperationClock;
  }
): {
  ok: true;
  reservation: CostReservationRecord;
  alreadySettled: boolean;
  refundedUnits: number;
} | { ok: false; error: string } {
  const clock = params.clock || createSystemClock();
  const nowIso = clock.now().toISOString();

  return db.transaction(() => {
    const row = db.raw
      .prepare('SELECT * FROM cost_reservations WHERE operation_key = ?')
      .get(params.operationKey) as CostRow | undefined;
    if (!row) {
      return { ok: false as const, error: `未找到计费预留记录：${params.operationKey}` };
    }

    if (row.status === 'settled') {
      return {
        ok: true as const,
        reservation: rowToReservation(row),
        alreadySettled: true,
        refundedUnits: 0,
      };
    }

    if (row.status === 'released') {
      return { ok: false as const, error: `计费预留已退回，无法结算：${params.operationKey}` };
    }

    const reserved = Number(row.reserved_units);
    const actual = Math.max(0, Math.min(reserved, Math.ceil(params.actualUnits)));
    const refundDelta = reserved - actual;

    if (refundDelta > 0) {
      billing.refundCredit(
        row.owner_user_id,
        refundDelta,
        `自主运营结算差额退回 (${params.operationKey})`
      );
    }

    const nextRef = params.billingRef || row.billing_ref || `bil-set-${crypto.randomUUID().slice(0, 8)}`;
    const nextNote = params.note ? `${row.note}｜${params.note}` : row.note;

    db.raw
      .prepare(
        `UPDATE cost_reservations
         SET status = 'settled', actual_units = ?, billing_ref = ?, note = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(actual, nextRef, nextNote, nowIso, row.id);

    const updated = db.raw
      .prepare('SELECT * FROM cost_reservations WHERE id = ?')
      .get(row.id) as unknown as CostRow;

    return {
      ok: true as const,
      reservation: rowToReservation(updated),
      alreadySettled: false,
      refundedUnits: refundDelta,
    };
  });
}

/**
 * 供应商已接单但本地未收到最终回执时，冻结预留进入待对账状态（T04），绝不释放也绝不重复扣费。
 */
export function freezeReservationForReconciliation(
  db: OperationDatabase,
  operationKey: string,
  reason: string,
  clock: OperationClock = createSystemClock()
): CostReservationRecord | null {
  const nowIso = clock.now().toISOString();
  return db.transaction(() => {
    const row = db.raw
      .prepare('SELECT * FROM cost_reservations WHERE operation_key = ?')
      .get(operationKey) as CostRow | undefined;
    if (!row) return null;
    if (row.status === 'settled' || row.status === 'released') {
      return rowToReservation(row);
    }
    db.raw
      .prepare(
        `UPDATE cost_reservations
         SET status = 'reconciling', note = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(`${row.note}｜待对账：${reason}`, nowIso, row.id);
    const updated = db.raw
      .prepare('SELECT * FROM cost_reservations WHERE id = ?')
      .get(row.id) as unknown as CostRow;
    return rowToReservation(updated);
  });
}

/**
 * 已确认上游未受理失败时，幂等退回全部预留额度。
 */
export function releaseReservation(
  db: OperationDatabase,
  billing: BillingService,
  operationKey: string,
  reason: string,
  clock: OperationClock = createSystemClock()
): { ok: true; reservation: CostReservationRecord; alreadyReleased: boolean; refundedUnits: number } | { ok: false; error: string } {
  const clockNow = clock.now().toISOString();
  return db.transaction(() => {
    const row = db.raw
      .prepare('SELECT * FROM cost_reservations WHERE operation_key = ?')
      .get(operationKey) as CostRow | undefined;
    if (!row) {
      return { ok: false as const, error: `未找到计费预留记录：${operationKey}` };
    }
    if (row.status === 'released') {
      return {
        ok: true as const,
        reservation: rowToReservation(row),
        alreadyReleased: true,
        refundedUnits: 0,
      };
    }
    if (row.status === 'settled') {
      return { ok: false as const, error: `计费预留已结算，不能直接释放：${operationKey}` };
    }

    const reserved = Number(row.reserved_units);
    if (reserved > 0) {
      billing.refundCredit(row.owner_user_id, reserved, `自主运营释放预留：${reason} (${operationKey})`);
    }
    db.raw
      .prepare(
        `UPDATE cost_reservations
         SET status = 'released', actual_units = 0, note = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(`${row.note}｜已退回：${reason}`, clockNow, row.id);

    const updated = db.raw
      .prepare('SELECT * FROM cost_reservations WHERE id = ?')
      .get(row.id) as unknown as CostRow;
    return {
      ok: true as const,
      reservation: rowToReservation(updated),
      alreadyReleased: false,
      refundedUnits: reserved,
    };
  });
}
