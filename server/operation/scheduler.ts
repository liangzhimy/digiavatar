import crypto from 'node:crypto';
import type { PersonaEntity } from '../types.js';
import {
  addLocalDays,
  createSystemClock,
  diffLocalDays,
  localDateTimeToUtcIso,
  toLocalDateString,
  type OperationClock,
} from './clock.js';
import type { OperationDatabase } from './db.js';
import {
  getOperationProfile,
  validateOperationActivation,
} from './profileService.js';
import type {
  OperationGlobalState,
  OperationJobRecord,
  OperationJobStatus,
  OperationJobStep,
  OperationProfileRecord,
  OperationRunRecord,
  OperationRunStatus,
} from './types.js';

const RETRY_BACKOFF_MS = [30_000, 120_000];
const DEFAULT_LEASE_MS = 120_000;

interface RunRow {
  id: string;
  owner_user_id: string;
  persona_id: string;
  profile_revision: number;
  profile_snapshot_json: string;
  status: string;
  start_local_date: string;
  end_local_date: string;
  timezone: string;
  next_run_at: string | null;
  random_seed: number;
  last_heartbeat_at: string | null;
  pause_reason: string | null;
  created_at: string;
  updated_at: string;
}

interface JobRow {
  id: string;
  run_id: string;
  owner_user_id: string;
  persona_id: string;
  local_date: string;
  step: string;
  plan_revision: number;
  shot_id: string;
  variant: number;
  dedupe_key: string;
  status: string;
  lease_owner: string | null;
  lease_version: number;
  lease_until: string | null;
  attempt: number;
  max_attempts: number;
  next_run_at: string;
  payload_json: string;
  result_ref_json: string | null;
  error_code: string | null;
  error_message: string | null;
  provider_request_id: string | null;
  provider_task_id: string | null;
  created_at: string;
  updated_at: string;
}

function rowToRun(row: RunRow): OperationRunRecord {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    personaId: row.persona_id,
    profileRevision: Number(row.profile_revision),
    profileSnapshot: JSON.parse(row.profile_snapshot_json) as OperationProfileRecord,
    status: row.status as OperationRunStatus,
    startLocalDate: row.start_local_date,
    endLocalDate: row.end_local_date,
    timezone: row.timezone,
    nextRunAt: row.next_run_at,
    randomSeed: Number(row.random_seed),
    lastHeartbeatAt: row.last_heartbeat_at,
    pauseReason: row.pause_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToJob(row: JobRow): OperationJobRecord {
  return {
    id: row.id,
    runId: row.run_id,
    ownerUserId: row.owner_user_id,
    personaId: row.persona_id,
    localDate: row.local_date,
    step: row.step as OperationJobStep,
    planRevision: Number(row.plan_revision),
    shotId: row.shot_id || '',
    variant: Number(row.variant),
    dedupeKey: row.dedupe_key,
    status: row.status as OperationJobStatus,
    leaseOwner: row.lease_owner,
    leaseVersion: Number(row.lease_version),
    leaseUntil: row.lease_until,
    attempt: Number(row.attempt),
    maxAttempts: Number(row.max_attempts),
    nextRunAt: row.next_run_at,
    payload: row.payload_json ? (JSON.parse(row.payload_json) as Record<string, unknown>) : {},
    resultRef: row.result_ref_json
      ? (JSON.parse(row.result_ref_json) as Record<string, unknown>)
      : null,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    providerRequestId: row.provider_request_id,
    providerTaskId: row.provider_task_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function buildJobDedupeKey(params: {
  personaId: string;
  localDate: string;
  planRevision: number;
  step: OperationJobStep;
  shotId?: string;
  variant?: number;
}): string {
  return [
    params.personaId,
    params.localDate,
    `rev${params.planRevision}`,
    params.step,
    params.shotId || '-',
    `v${params.variant ?? 0}`,
  ].join('::');
}

export function getGlobalEmergencyStop(db: OperationDatabase): OperationGlobalState {
  const row = db.raw
    .prepare('SELECT emergency_stop, reason, updated_by, updated_at FROM operation_global_state WHERE id = 1')
    .get() as
    | { emergency_stop: number; reason: string | null; updated_by: string | null; updated_at: string }
    | undefined;
  return {
    emergencyStop: Boolean(row?.emergency_stop),
    reason: row?.reason ?? null,
    updatedBy: row?.updated_by ?? null,
    updatedAt: row?.updated_at ?? new Date(0).toISOString(),
  };
}

export function setGlobalEmergencyStop(
  db: OperationDatabase,
  params: {
    stopped: boolean;
    reason?: string;
    actor?: string;
    clock?: OperationClock;
  }
): OperationGlobalState {
  const clock = params.clock || createSystemClock();
  const nowIso = clock.now().toISOString();
  db.transaction(() => {
    db.raw
      .prepare(
        `UPDATE operation_global_state
         SET emergency_stop = ?, reason = ?, updated_by = ?, updated_at = ?
         WHERE id = 1`
      )
      .run(
        params.stopped ? 1 : 0,
        params.stopped ? (params.reason || '管理员开启全局紧急停止').trim() : null,
        params.actor || 'user',
        nowIso
      );
  });
  return getGlobalEmergencyStop(db);
}

export function getOperationRunById(
  db: OperationDatabase,
  runId: string,
  ownerUserId?: string
): OperationRunRecord | null {
  const row = ownerUserId
    ? (db.raw
        .prepare('SELECT * FROM operation_runs WHERE id = ? AND owner_user_id = ?')
        .get(runId, ownerUserId) as RunRow | undefined)
    : (db.raw.prepare('SELECT * FROM operation_runs WHERE id = ?').get(runId) as RunRow | undefined);
  return row ? rowToRun(row) : null;
}

export function getActiveOperationRun(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string
): OperationRunRecord | null {
  const row = db.raw
    .prepare(
      `SELECT * FROM operation_runs
       WHERE owner_user_id = ? AND persona_id = ?
         AND status IN ('planned', 'running', 'pausing', 'paused')
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(ownerUserId, personaId) as RunRow | undefined;
  return row ? rowToRun(row) : null;
}

export function listOperationRuns(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  limit = 20
): OperationRunRecord[] {
  const rows = db.raw
    .prepare(
      `SELECT * FROM operation_runs
       WHERE owner_user_id = ? AND persona_id = ?
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(ownerUserId, personaId, Math.max(1, Math.min(100, limit))) as unknown as RunRow[];
  return rows.map(rowToRun);
}

/**
 * 启动一个新的 7 天自主运营周期（A01/A02）：
 * - 重复点击开启幂等：若该角色已有活跃周期（planned/running），直接返回该周期，不创建第二个周期！
 * - 开启前强制执行 validateOperationActivation（缺锚点/目标/预算/真人分身均阻断）
 * - 保存配置快照并入队首日唤醒任务
 */
export function startOperationRun(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    persona: PersonaEntity;
    profileRevision?: number;
    startLocalDate?: string;
    durationDays?: number;
    randomSeed?: number;
    clock?: OperationClock;
  }
): { run: OperationRunRecord; initialJob: OperationJobRecord | null; alreadyRunning: boolean } {
  const clock = params.clock || createSystemClock();
  const now = clock.now();
  const nowIso = now.toISOString();

  return db.transaction(() => {
    const globalState = getGlobalEmergencyStop(db);
    if (globalState.emergencyStop) {
      throw new Error(
        `全局紧急停止已激活${globalState.reason ? `（${globalState.reason}）` : ''}，无法启动新的运行周期`
      );
    }

    const existingActive = db.raw
      .prepare(
        `SELECT * FROM operation_runs
         WHERE owner_user_id = ? AND persona_id = ? AND status IN ('planned', 'running')
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(params.ownerUserId, params.persona.id) as RunRow | undefined;

    if (existingActive) {
      return {
        run: rowToRun(existingActive),
        initialJob: null,
        alreadyRunning: true,
      };
    }

    const profile = getOperationProfile(
      db,
      params.ownerUserId,
      params.persona.id,
      params.profileRevision
    );
    if (!profile) {
      throw new Error('尚未保存自主运营配置，请先完成设置向导');
    }

    const validation = validateOperationActivation({
      persona: params.persona,
      profile,
    });
    if (!validation.valid) {
      const reasons = validation.missingFields.map((m) => m.message).join('；');
      throw new Error(`无法启动自主运营：${reasons}`);
    }

    const startLocalDate = params.startLocalDate || toLocalDateString(now, profile.timezone);
    const durationDays = Math.max(1, Math.min(30, Math.round(params.durationDays ?? 7)));
    const endLocalDate = addLocalDays(startLocalDate, durationDays - 1);
    const firstWakeAt = localDateTimeToUtcIso(startLocalDate, profile.wakeTimeLocal, profile.timezone);
    const nextRunAt = new Date(firstWakeAt).getTime() < now.getTime() ? nowIso : firstWakeAt;
    const randomSeed =
      params.randomSeed !== undefined
        ? Math.floor(params.randomSeed)
        : crypto.randomInt(1, 2_000_000_000);

    const runId = `oprun-${crypto.randomUUID().slice(0, 10)}`;
    const snapshot: OperationProfileRecord = { ...profile, enabled: true };

    // 将最新配置标记为 enabled=1
    db.raw
      .prepare(
        `UPDATE operation_profiles SET enabled = 1, updated_at = ?
         WHERE owner_user_id = ? AND persona_id = ? AND is_latest = 1`
      )
      .run(nowIso, params.ownerUserId, params.persona.id);

    db.raw
      .prepare(
        `INSERT INTO operation_runs (
          id, owner_user_id, persona_id, profile_revision, profile_snapshot_json,
          status, start_local_date, end_local_date, timezone, next_run_at,
          random_seed, last_heartbeat_at, pause_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
      )
      .run(
        runId,
        params.ownerUserId,
        params.persona.id,
        profile.revision,
        JSON.stringify(snapshot),
        startLocalDate,
        endLocalDate,
        profile.timezone,
        nextRunAt,
        randomSeed,
        nowIso,
        nowIso,
        nowIso
      );

    const jobResult = enqueueJob(
      db,
      {
        runId,
        ownerUserId: params.ownerUserId,
        personaId: params.persona.id,
        localDate: startLocalDate,
        step: 'wake_tick',
        planRevision: 1,
        nextRunAt,
        payload: { trigger: 'run_start' },
      },
      clock
    );

    const createdRun = getOperationRunById(db, runId)!;
    return {
      run: createdRun,
      initialJob: jobResult.job,
      alreadyRunning: false,
    };
  });
}

export function enqueueJob(
  db: OperationDatabase,
  params: {
    runId: string;
    ownerUserId: string;
    personaId: string;
    localDate: string;
    step: OperationJobStep;
    planRevision?: number;
    shotId?: string;
    variant?: number;
    nextRunAt?: string;
    maxAttempts?: number;
    payload?: Record<string, unknown>;
  },
  clock: OperationClock = createSystemClock()
): { job: OperationJobRecord; deduplicated: boolean } {
  const nowIso = clock.now().toISOString();
  const planRevision = params.planRevision ?? 1;
  const shotId = params.shotId || '';
  const variant = params.variant ?? 0;
  const dedupeKey = buildJobDedupeKey({
    personaId: params.personaId,
    localDate: params.localDate,
    planRevision,
    step: params.step,
    shotId,
    variant,
  });

  return db.transaction(() => {
    const existing = db.raw
      .prepare('SELECT * FROM operation_jobs WHERE dedupe_key = ?')
      .get(dedupeKey) as JobRow | undefined;
    if (existing) {
      return { job: rowToJob(existing), deduplicated: true };
    }

    const id = `opjob-${crypto.randomUUID().slice(0, 10)}`;
    const nextRunAt = params.nextRunAt || nowIso;
    const maxAttempts = Math.max(1, Math.min(5, params.maxAttempts ?? 3));

    db.raw
      .prepare(
        `INSERT INTO operation_jobs (
          id, run_id, owner_user_id, persona_id, local_date, step,
          plan_revision, shot_id, variant, dedupe_key, status,
          lease_owner, lease_version, lease_until, attempt, max_attempts,
          next_run_at, payload_json, result_ref_json, error_code, error_message,
          provider_request_id, provider_task_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', NULL, 0, NULL, 0, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?)`
      )
      .run(
        id,
        params.runId,
        params.ownerUserId,
        params.personaId,
        params.localDate,
        params.step,
        planRevision,
        shotId,
        variant,
        dedupeKey,
        maxAttempts,
        nextRunAt,
        JSON.stringify(params.payload || {}),
        nowIso,
        nowIso
      );

    const inserted = db.raw
      .prepare('SELECT * FROM operation_jobs WHERE id = ?')
      .get(id) as unknown as JobRow;
    return { job: rowToJob(inserted), deduplicated: false };
  });
}

export function listOperationJobs(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    runId?: string;
    localDate?: string;
    limit?: number;
  }
): OperationJobRecord[] {
  const limit = Math.max(1, Math.min(500, params.limit ?? 200));
  if (params.runId && params.localDate) {
    const rows = db.raw
      .prepare(
        `SELECT * FROM operation_jobs
         WHERE owner_user_id = ? AND persona_id = ? AND run_id = ? AND local_date = ?
         ORDER BY created_at ASC LIMIT ?`
      )
      .all(params.ownerUserId, params.personaId, params.runId, params.localDate, limit) as unknown as JobRow[];
    return rows.map(rowToJob);
  }
  if (params.runId) {
    const rows = db.raw
      .prepare(
        `SELECT * FROM operation_jobs
         WHERE owner_user_id = ? AND persona_id = ? AND run_id = ?
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(params.ownerUserId, params.personaId, params.runId, limit) as unknown as JobRow[];
    return rows.map(rowToJob);
  }
  const rows = db.raw
    .prepare(
      `SELECT * FROM operation_jobs
       WHERE owner_user_id = ? AND persona_id = ?
       ORDER BY created_at DESC LIMIT ?`
    )
    .all(params.ownerUserId, params.personaId, limit) as unknown as JobRow[];
  return rows.map(rowToJob);
}

/**
 * 原子领取下一个到期任务（单事务 IMMEDIATE + 租约版本号递增）：
 * - 同一时刻多个执行器争抢同一任务，仅一个成功（T03）
 * - 自动跳过已开启全局紧急停止、或运行周期处于 pausing/paused/cancelled/completed 的任务
 */
export function claimNextJob(
  db: OperationDatabase,
  params: {
    workerId: string;
    leaseMs?: number;
    personaId?: string;
    runId?: string;
    clock?: OperationClock;
  }
): OperationJobRecord | null {
  const clock = params.clock || createSystemClock();
  const now = clock.now();
  const nowIso = now.toISOString();
  const leaseUntil = new Date(now.getTime() + (params.leaseMs ?? DEFAULT_LEASE_MS)).toISOString();

  return db.transaction(() => {
    const globalState = getGlobalEmergencyStop(db);
    if (globalState.emergencyStop) return null;

    const filters = [
      "j.status = 'queued'",
      "r.status = 'running'",
      'j.next_run_at <= ?',
    ];
    const args: Array<string | number> = [nowIso];

    if (params.personaId) {
      filters.push('j.persona_id = ?');
      args.push(params.personaId);
    }
    if (params.runId) {
      filters.push('j.run_id = ?');
      args.push(params.runId);
    }

    const candidate = db.raw
      .prepare(
        `SELECT j.* FROM operation_jobs j
         INNER JOIN operation_runs r ON r.id = j.run_id
         WHERE ${filters.join(' AND ')}
         ORDER BY j.next_run_at ASC, j.created_at ASC
         LIMIT 1`
      )
      .get(...args) as JobRow | undefined;

    if (!candidate) return null;

    const nextLeaseVersion = Number(candidate.lease_version) + 1;
    const nextAttempt = Number(candidate.attempt) + 1;

    const updated = db.raw
      .prepare(
        `UPDATE operation_jobs
         SET status = 'running',
             lease_owner = ?,
             lease_version = ?,
             lease_until = ?,
             attempt = ?,
             updated_at = ?
         WHERE id = ? AND status = 'queued' AND lease_version = ?`
      )
      .run(
        params.workerId,
        nextLeaseVersion,
        leaseUntil,
        nextAttempt,
        nowIso,
        candidate.id,
        candidate.lease_version
      );

    if (Number(updated.changes) !== 1) return null;

    db.raw
      .prepare('UPDATE operation_runs SET last_heartbeat_at = ?, updated_at = ? WHERE id = ?')
      .run(nowIso, nowIso, candidate.run_id);

    const claimed = db.raw
      .prepare('SELECT * FROM operation_jobs WHERE id = ?')
      .get(candidate.id) as unknown as JobRow;
    return rowToJob(claimed);
  });
}

/**
 * 在调用外部付费供应商前落盘 provider_request_id（用于宕机/超时对账 T04）。
 */
export function recordJobProviderRequest(
  db: OperationDatabase,
  params: {
    jobId: string;
    leaseVersion: number;
    providerRequestId: string;
    providerTaskId?: string;
    partialResultRef?: Record<string, unknown>;
    clock?: OperationClock;
  }
): boolean {
  const nowIso = (params.clock || createSystemClock()).now().toISOString();
  return db.transaction(() => {
    const res = db.raw
      .prepare(
        `UPDATE operation_jobs
         SET provider_request_id = ?,
             provider_task_id = COALESCE(?, provider_task_id),
             result_ref_json = COALESCE(?, result_ref_json),
             updated_at = ?
         WHERE id = ? AND status = 'running' AND lease_version = ?`
      )
      .run(
        params.providerRequestId,
        params.providerTaskId ?? null,
        params.partialResultRef ? JSON.stringify(params.partialResultRef) : null,
        nowIso,
        params.jobId,
        params.leaseVersion
      );
    return Number(res.changes) === 1;
  });
}

function finalizePausingRunIfIdle(db: OperationDatabase, runId: string, nowIso: string): void {
  const run = db.raw
    .prepare('SELECT status FROM operation_runs WHERE id = ?')
    .get(runId) as { status: string } | undefined;
  if (!run || run.status !== 'pausing') return;
  const active = db.raw
    .prepare(
      `SELECT COUNT(*) AS cnt FROM operation_jobs
       WHERE run_id = ? AND status = 'running'`
    )
    .get(runId) as { cnt: number };
  if (Number(active.cnt) === 0) {
    db.raw
      .prepare("UPDATE operation_runs SET status = 'paused', updated_at = ? WHERE id = ?")
      .run(nowIso, runId);
  }
}

export function completeJob(
  db: OperationDatabase,
  params: {
    jobId: string;
    leaseVersion: number;
    status?: 'succeeded' | 'skipped';
    resultRef?: Record<string, unknown>;
    clock?: OperationClock;
  }
): { ok: true; job: OperationJobRecord; runPaused: boolean } | { ok: false; staleLease: boolean } {
  const nowIso = (params.clock || createSystemClock()).now().toISOString();
  const finalStatus = params.status || 'succeeded';

  return db.transaction(() => {
    const existing = db.raw
      .prepare('SELECT * FROM operation_jobs WHERE id = ?')
      .get(params.jobId) as JobRow | undefined;
    if (!existing || existing.status !== 'running' || Number(existing.lease_version) !== params.leaseVersion) {
      return { ok: false as const, staleLease: true };
    }

    db.raw
      .prepare(
        `UPDATE operation_jobs
         SET status = ?,
             lease_owner = NULL,
             lease_until = NULL,
             result_ref_json = ?,
             error_code = NULL,
             error_message = NULL,
             updated_at = ?
         WHERE id = ? AND lease_version = ?`
      )
      .run(
        finalStatus,
        params.resultRef ? JSON.stringify(params.resultRef) : existing.result_ref_json,
        nowIso,
        params.jobId,
        params.leaseVersion
      );

    finalizePausingRunIfIdle(db, existing.run_id, nowIso);
    const runRow = db.raw
      .prepare('SELECT status FROM operation_runs WHERE id = ?')
      .get(existing.run_id) as { status: string };

    const updated = db.raw
      .prepare('SELECT * FROM operation_jobs WHERE id = ?')
      .get(params.jobId) as unknown as JobRow;
    return {
      ok: true as const,
      job: rowToJob(updated),
      runPaused: runRow.status === 'paused' || runRow.status === 'pausing' || runRow.status === 'cancelled',
    };
  });
}

export function failJob(
  db: OperationDatabase,
  params: {
    jobId: string;
    leaseVersion: number;
    errorCode: string;
    errorMessage: string;
    retryable?: boolean;
    unknownAcceptance?: boolean;
    partialResultRef?: Record<string, unknown>;
    clock?: OperationClock;
  }
): { ok: true; job: OperationJobRecord } | { ok: false; staleLease: boolean } {
  const clock = params.clock || createSystemClock();
  const now = clock.now();
  const nowIso = now.toISOString();

  return db.transaction(() => {
    const existing = db.raw
      .prepare('SELECT * FROM operation_jobs WHERE id = ?')
      .get(params.jobId) as JobRow | undefined;
    if (!existing || existing.status !== 'running' || Number(existing.lease_version) !== params.leaseVersion) {
      return { ok: false as const, staleLease: true };
    }

    let nextStatus: OperationJobStatus;
    let nextRunAt = existing.next_run_at;

    if (params.unknownAcceptance) {
      // 上游受理状态未知 -> 强制转入待对账，绝不盲目重试（T04）
      nextStatus = 'reconciling';
    } else if (params.retryable && Number(existing.attempt) < Number(existing.max_attempts)) {
      nextStatus = 'queued';
      const backoffIdx = Math.min(RETRY_BACKOFF_MS.length - 1, Math.max(0, Number(existing.attempt) - 1));
      const delayMs = RETRY_BACKOFF_MS[backoffIdx] ?? 120_000;
      nextRunAt = new Date(now.getTime() + delayMs).toISOString();
    } else {
      nextStatus = 'failed';
    }

    db.raw
      .prepare(
        `UPDATE operation_jobs
         SET status = ?,
             lease_owner = NULL,
             lease_until = NULL,
             next_run_at = ?,
             result_ref_json = COALESCE(?, result_ref_json),
             error_code = ?,
             error_message = ?,
             updated_at = ?
         WHERE id = ? AND lease_version = ?`
      )
      .run(
        nextStatus,
        nextRunAt,
        params.partialResultRef ? JSON.stringify(params.partialResultRef) : null,
        params.errorCode,
        params.errorMessage,
        nowIso,
        params.jobId,
        params.leaseVersion
      );

    finalizePausingRunIfIdle(db, existing.run_id, nowIso);

    const updated = db.raw
      .prepare('SELECT * FROM operation_jobs WHERE id = ?')
      .get(params.jobId) as unknown as JobRow;
    return { ok: true as const, job: rowToJob(updated) };
  });
}

/**
 * 人工或自动重试单个失败/待对账任务（仅当非 cancelled 运行周期时允许）。
 */
export function retryJobManually(
  db: OperationDatabase,
  params: {
    jobId: string;
    ownerUserId: string;
    clock?: OperationClock;
  }
): OperationJobRecord {
  const nowIso = (params.clock || createSystemClock()).now().toISOString();
  return db.transaction(() => {
    const row = db.raw
      .prepare('SELECT * FROM operation_jobs WHERE id = ? AND owner_user_id = ?')
      .get(params.jobId, params.ownerUserId) as JobRow | undefined;
    if (!row) throw new Error('任务不存在');
    if (row.status !== 'failed' && row.status !== 'reconciling') {
      throw new Error(`当前任务状态为 ${row.status}，仅失败或待对账任务支持手动重试`);
    }
    const run = db.raw
      .prepare('SELECT status FROM operation_runs WHERE id = ?')
      .get(row.run_id) as { status: string };
    if (run.status === 'cancelled' || run.status === 'completed') {
      throw new Error('该运行周期已结束，不能重试旧任务');
    }
    db.raw
      .prepare(
        `UPDATE operation_jobs
         SET status = 'queued',
             attempt = 0,
             next_run_at = ?,
             error_code = NULL,
             error_message = NULL,
             updated_at = ?
         WHERE id = ?`
      )
      .run(nowIso, nowIso, row.id);
    const updated = db.raw
      .prepare('SELECT * FROM operation_jobs WHERE id = ?')
      .get(row.id) as unknown as JobRow;
    return rowToJob(updated);
  });
}

/**
 * 取消过期计划版本的排队任务（例如日程或选题改期后，旧 revision 任务不得再执行）。
 */
export function cancelSupersededJobs(
  db: OperationDatabase,
  params: {
    runId: string;
    localDate: string;
    belowPlanRevision: number;
    reason: string;
    clock?: OperationClock;
  }
): number {
  const nowIso = (params.clock || createSystemClock()).now().toISOString();
  return db.transaction(() => {
    const res = db.raw
      .prepare(
        `UPDATE operation_jobs
         SET status = 'cancelled',
             error_code = 'SUPERSEDED',
             error_message = ?,
             updated_at = ?
         WHERE run_id = ? AND local_date = ? AND plan_revision < ? AND status = 'queued'`
      )
      .run(params.reason, nowIso, params.runId, params.localDate, params.belowPlanRevision);
    return Number(res.changes);
  });
}

/**
 * 周期控制：暂停 / 恢复 / 取消（A02 / T12）：
 * - pause: 停止领取新任务；若仍有在途任务则进入 pausing，待在途任务归档结算后自动转为 paused
 * - resume: 取消态不可恢复；恢复前校验全局停机开关与跨天离线补齐策略（连续离线多天只补生活摘要，当天最多一篇！）
 * - cancel: 终态，取消所有排队任务，不可恢复
 */
export function controlOperationRun(
  db: OperationDatabase,
  params: {
    runId: string;
    ownerUserId: string;
    action: 'pause' | 'resume' | 'cancel';
    reason?: string;
    clock?: OperationClock;
  }
): {
  run: OperationRunRecord;
  inFlightJobCount: number;
  skippedMissedDays: string[];
} {
  const clock = params.clock || createSystemClock();
  const now = clock.now();
  const nowIso = now.toISOString();

  return db.transaction(() => {
    const row = db.raw
      .prepare('SELECT * FROM operation_runs WHERE id = ? AND owner_user_id = ?')
      .get(params.runId, params.ownerUserId) as RunRow | undefined;
    if (!row) throw new Error('运行周期不存在');

    const run = rowToRun(row);
    const inFlightRow = db.raw
      .prepare("SELECT COUNT(*) AS cnt FROM operation_jobs WHERE run_id = ? AND status = 'running'")
      .get(run.id) as { cnt: number };
    const inFlightJobCount = Number(inFlightRow.cnt);
    const skippedMissedDays: string[] = [];

    if (params.action === 'pause') {
      if (run.status === 'cancelled' || run.status === 'completed') {
        throw new Error(`运行周期已处于终态（${run.status}），无法暂停`);
      }
      const nextStatus: OperationRunStatus = inFlightJobCount > 0 ? 'pausing' : 'paused';
      db.raw
        .prepare(
          `UPDATE operation_runs
           SET status = ?, pause_reason = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(nextStatus, params.reason || '用户手动暂停', nowIso, run.id);
      return {
        run: getOperationRunById(db, run.id)!,
        inFlightJobCount,
        skippedMissedDays,
      };
    }

    if (params.action === 'cancel') {
      if (run.status === 'completed') {
        throw new Error('运行周期已完成，无法取消');
      }
      db.raw
        .prepare(
          `UPDATE operation_runs
           SET status = 'cancelled', pause_reason = ?, next_run_at = NULL, updated_at = ?
           WHERE id = ?`
        )
        .run(params.reason || '用户取消运行周期', nowIso, run.id);

      db.raw
        .prepare(
          `UPDATE operation_jobs
           SET status = 'cancelled', error_code = 'RUN_CANCELLED', error_message = ?, updated_at = ?
           WHERE run_id = ? AND status = 'queued'`
        )
        .run(params.reason || '运行周期已取消', nowIso, run.id);

      db.raw
        .prepare(
          `UPDATE operation_profiles SET enabled = 0, updated_at = ?
           WHERE owner_user_id = ? AND persona_id = ? AND is_latest = 1`
        )
        .run(nowIso, run.ownerUserId, run.personaId);

      return {
        run: getOperationRunById(db, run.id)!,
        inFlightJobCount,
        skippedMissedDays,
      };
    }

    // action === 'resume'
    if (run.status === 'cancelled') {
      throw new Error('已取消的运行周期不可恢复，请重新启动新周期');
    }
    if (run.status === 'completed') {
      throw new Error('运行周期已完成，无需恢复');
    }
    const globalState = getGlobalEmergencyStop(db);
    if (globalState.emergencyStop) {
      throw new Error('全局紧急停止开启中，无法恢复运行');
    }

    const todayLocal = toLocalDateString(now, run.timezone);

    // 将恢复前滞留在过去日期的未执行拍摄/选题任务转为跳过（避免集中补拍 T12）
    const expiredQueued = db.raw
      .prepare(
        `SELECT * FROM operation_jobs
         WHERE run_id = ? AND status = 'queued' AND local_date < ?
         ORDER BY local_date ASC`
      )
      .all(run.id, todayLocal) as unknown as JobRow[];

    const missedDateSet = new Set<string>();
    for (const ej of expiredQueued) {
      missedDateSet.add(ej.local_date);
      db.raw
        .prepare(
          `UPDATE operation_jobs
           SET status = 'skipped',
               error_code = 'OFFLINE_EXPIRED',
               error_message = '离线期间已过期，恢复后仅补生活摘要，不集中补拍',
               updated_at = ?
           WHERE id = ?`
        )
        .run(nowIso, ej.id);
    }

    // 检查从上次活跃日到昨天之间是否有缺失日期
    const lastJobRow = db.raw
      .prepare(
        `SELECT MAX(local_date) AS max_d FROM operation_jobs
         WHERE run_id = ? AND status IN ('succeeded', 'skipped')`
      )
      .get(run.id) as { max_d: string | null } | undefined;
    const anchorDate = lastJobRow?.max_d || run.startLocalDate;
    const gap = diffLocalDays(anchorDate, todayLocal);
    if (gap > 1) {
      for (let d = 1; d < gap; d++) {
        const missed = addLocalDays(anchorDate, d);
        if (missed <= run.endLocalDate) {
          missedDateSet.add(missed);
        }
      }
    }

    for (const missedDate of Array.from(missedDateSet).sort()) {
      skippedMissedDays.push(missedDate);
      enqueueJob(
        db,
        {
          runId: run.id,
          ownerUserId: run.ownerUserId,
          personaId: run.personaId,
          localDate: missedDate,
          step: 'catchup_life_summary',
          planRevision: 1,
          nextRunAt: nowIso,
          payload: { reason: '离线过期补记生活摘要（不触发拍摄与付费）' },
        },
        clock
      );
    }

    // 如果今天在周期范围内，确保今天有且仅有一个唤醒任务（幂等 dedupeKey）
    if (todayLocal >= run.startLocalDate && todayLocal <= run.endLocalDate) {
      enqueueJob(
        db,
        {
          runId: run.id,
          ownerUserId: run.ownerUserId,
          personaId: run.personaId,
          localDate: todayLocal,
          step: 'wake_tick',
          planRevision: 1,
          nextRunAt: nowIso,
          payload: { trigger: 'resume_today', skippedMissedDays },
        },
        clock
      );
    }

    db.raw
      .prepare(
        `UPDATE operation_runs
         SET status = 'running', pause_reason = NULL, next_run_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(nowIso, nowIso, run.id);

    return {
      run: getOperationRunById(db, run.id)!,
      inFlightJobCount,
      skippedMissedDays,
    };
  });
}

export interface RestartRecoveryReport {
  reclaimedLeaseJobs: number;
  skippedExpiredJobs: number;
  catchupSummaryJobsCreated: number;
}

/**
 * 服务重启/宕机恢复（A02 / T03 / T12）：
 * 1) 回收过期租约任务（status='running' AND lease_until <= now），保留 result_ref_json 中已完成的部分产物以便续跑复用
 * 2) 若服务连续离线多天，过期日期不集中补发/补拍，只创建 0 费用的 catchup_life_summary 任务
 */
export function recoverOperationsAfterRestart(
  db: OperationDatabase,
  clock: OperationClock = createSystemClock()
): RestartRecoveryReport {
  const now = clock.now();
  const nowIso = now.toISOString();

  return db.transaction(() => {
    // 1. 回收租约过期的在途任务
    const expiredLeases = db.raw
      .prepare(
        `SELECT * FROM operation_jobs
         WHERE status = 'running' AND lease_until IS NOT NULL AND lease_until <= ?`
      )
      .all(nowIso) as unknown as JobRow[];

    let reclaimedLeaseJobs = 0;
    for (const job of expiredLeases) {
      // 如果已经发出外部供应商请求但未落盘结果，必须进入 reconciling，绝不直接重发（T04）
      if (job.provider_request_id && !job.provider_task_id && job.step === 'execute_shoot') {
        db.raw
          .prepare(
            `UPDATE operation_jobs
             SET status = 'reconciling',
                 lease_owner = NULL,
                 lease_until = NULL,
                 error_code = 'CRASH_UNKNOWN_ACCEPTANCE',
                 error_message = '进程重启时发现外部付费请求已发出但未确认回执，已冻结待对账',
                 updated_at = ?
             WHERE id = ?`
          )
          .run(nowIso, job.id);
      } else {
        db.raw
          .prepare(
            `UPDATE operation_jobs
             SET status = 'queued',
                 lease_owner = NULL,
                 lease_until = NULL,
                 next_run_at = ?,
                 updated_at = ?
             WHERE id = ?`
          )
          .run(nowIso, nowIso, job.id);
      }
      reclaimedLeaseJobs++;
    }

    // 2. 处理运行中周期的跨多日离线过期任务
    const activeRuns = db.raw
      .prepare("SELECT * FROM operation_runs WHERE status = 'running'")
      .all() as unknown as RunRow[];

    let skippedExpiredJobs = 0;
    let catchupSummaryJobsCreated = 0;

    for (const r of activeRuns) {
      const run = rowToRun(r);
      const todayLocal = toLocalDateString(now, run.timezone);

      const staleQueued = db.raw
        .prepare(
          `SELECT * FROM operation_jobs
           WHERE run_id = ? AND status = 'queued' AND local_date < ? AND step != 'catchup_life_summary'`
        )
        .all(run.id, todayLocal) as unknown as JobRow[];

      const missedDates = new Set<string>();
      for (const sj of staleQueued) {
        // 如果该任务已有部分产出（如已生成 2 张图后宕机 T03），同一天允许恢复继续；跨日才转摘要跳过
        const dayDiff = diffLocalDays(sj.local_date, todayLocal);
        if (dayDiff >= 1 && !sj.result_ref_json) {
          db.raw
            .prepare(
              `UPDATE operation_jobs
               SET status = 'skipped',
                   error_code = 'OFFLINE_EXPIRED',
                   error_message = '服务离线导致该日任务过期，仅补生活摘要不集中补拍',
                   updated_at = ?
               WHERE id = ?`
            )
            .run(nowIso, sj.id);
          skippedExpiredJobs++;
          missedDates.add(sj.local_date);
        }
      }

      for (const missedDate of Array.from(missedDates).sort()) {
        const res = enqueueJob(
          db,
          {
            runId: run.id,
            ownerUserId: run.ownerUserId,
            personaId: run.personaId,
            localDate: missedDate,
            step: 'catchup_life_summary',
            planRevision: 1,
            nextRunAt: nowIso,
            payload: { reason: '离线过期补记生活摘要（不触发拍摄与付费）' },
          },
          clock
        );
        if (!res.deduplicated) catchupSummaryJobsCreated++;
      }

      if (missedDates.size > 0 && todayLocal <= run.endLocalDate) {
        enqueueJob(
          db,
          {
            runId: run.id,
            ownerUserId: run.ownerUserId,
            personaId: run.personaId,
            localDate: todayLocal,
            step: 'wake_tick',
            planRevision: 1,
            nextRunAt: nowIso,
            payload: { trigger: 'restart_catchup_today', skippedDays: Array.from(missedDates).sort() },
          },
          clock
        );
      }
    }

    return {
      reclaimedLeaseJobs,
      skippedExpiredJobs,
      catchupSummaryJobsCreated,
    };
  });
}

export type OperationStepHandler = (
  job: OperationJobRecord,
  run: OperationRunRecord
) => Promise<{
  status?: 'succeeded' | 'skipped';
  resultRef?: Record<string, unknown>;
} | void>;

/**
 * 后台常驻任务执行器（关闭浏览器后持续在服务端推进；单测环境禁止自动唤醒）。
 */
export class OperationBackgroundRunner {
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private readonly workerId: string;
  private readonly handlers = new Map<OperationJobStep, OperationStepHandler>();

  constructor(
    private readonly db: OperationDatabase,
    private readonly clock: OperationClock = createSystemClock(),
    private readonly pollIntervalMs = 5_000
  ) {
    this.workerId = `worker-${process.pid}-${crypto.randomUUID().slice(0, 6)}`;
  }

  registerHandler(step: OperationJobStep, handler: OperationStepHandler): void {
    this.handlers.set(step, handler);
  }

  async runOnce(opts?: { personaId?: string; runId?: string }): Promise<OperationJobRecord | null> {
    const job = claimNextJob(this.db, {
      workerId: this.workerId,
      personaId: opts?.personaId,
      runId: opts?.runId,
      clock: this.clock,
    });
    if (!job) return null;

    const run = getOperationRunById(this.db, job.runId);
    if (!run) {
      failJob(this.db, {
        jobId: job.id,
        leaseVersion: job.leaseVersion,
        errorCode: 'RUN_NOT_FOUND',
        errorMessage: '关联运行周期不存在',
        retryable: false,
        clock: this.clock,
      });
      return job;
    }

    const handler = this.handlers.get(job.step);
    if (!handler) {
      failJob(this.db, {
        jobId: job.id,
        leaseVersion: job.leaseVersion,
        errorCode: 'NO_HANDLER',
        errorMessage: `未注册步骤处理器：${job.step}`,
        retryable: false,
        clock: this.clock,
      });
      return job;
    }

    try {
      const outcome = await handler(job, run);
      completeJob(this.db, {
        jobId: job.id,
        leaseVersion: job.leaseVersion,
        status: outcome?.status || 'succeeded',
        resultRef: outcome?.resultRef,
        clock: this.clock,
      });
    } catch (err) {
      const e = err as Error & {
        code?: string;
        retryable?: boolean;
        unknownAcceptance?: boolean;
        partialResultRef?: Record<string, unknown>;
      };
      failJob(this.db, {
        jobId: job.id,
        leaseVersion: job.leaseVersion,
        errorCode: e.code || 'STEP_FAILED',
        errorMessage: e.message || '步骤执行失败',
        retryable: Boolean(e.retryable),
        unknownAcceptance: Boolean(e.unknownAcceptance),
        partialResultRef: e.partialResultRef,
        clock: this.clock,
      });
    }
    return job;
  }

  async drainAll(maxSteps = 100, opts?: { personaId?: string; runId?: string }): Promise<number> {
    let executed = 0;
    while (executed < maxSteps) {
      const job = await this.runOnce(opts);
      if (!job) break;
      executed++;
    }
    return executed;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.busy) return;
      this.busy = true;
      void this.drainAll(10)
        .catch((err) => {
          console.warn('[OperationRunner] tick error:', err);
        })
        .finally(() => {
          this.busy = false;
        });
    }, this.pollIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
