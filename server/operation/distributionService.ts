import crypto from 'node:crypto';
import { addLocalDays, createSystemClock, toLocalDateString, type OperationClock } from './clock.js';
import type { OperationDatabase } from './db.js';
import { createMemory, deleteMemory } from './memoryService.js';
import { getOperationWorkById, getWorkRevision } from './reviewService.js';
import { getGlobalEmergencyStop } from './scheduler.js';

// ==================== C01: 平台能力表与服务端权限强制 ====================

export type PlatformActionName =
  | 'assist_create'
  | 'review'
  | 'export'
  | 'remind'
  | 'manual_log'
  | 'auto_publish'
  | 'auto_interact';

export interface PlatformCapabilityRecord {
  platformId: string;
  displayName: string;
  allowedActions: PlatformActionName[];
  authorizationScope: string;
  evidenceUrl: string;
  reviewedAt: string;
  ownerName: string;
  status: 'active' | 'expired' | 'revoked';
  updatedAt: string;
}

export function listPlatformCapabilities(db: OperationDatabase): PlatformCapabilityRecord[] {
  const rows = db.raw
    .prepare('SELECT * FROM operation_platform_capabilities ORDER BY platform_id ASC')
    .all() as any[];
  return rows.map((r) => ({
    platformId: r.platform_id,
    displayName: r.display_name,
    allowedActions: JSON.parse(r.allowed_actions_json || '[]'),
    authorizationScope: r.authorization_scope,
    evidenceUrl: r.evidence_url,
    reviewedAt: r.reviewed_at,
    ownerName: r.owner_name,
    status: r.status,
    updatedAt: r.updated_at,
  }));
}

export function assertPlatformActionAllowed(
  db: OperationDatabase,
  platformId: string,
  action: PlatformActionName
): { allowed: true } | { allowed: false; code: string; error: string } {
  const cap = listPlatformCapabilities(db).find((c) => c.platformId === platformId);
  if (!cap) {
    return {
      allowed: false,
      code: 'PLATFORM_CAPABILITY_UNKNOWN',
      error: `平台「${platformId}」未登记能力权限，默认拒绝外部写入操作（${action}）`,
    };
  }
  if (cap.status !== 'active') {
    return {
      allowed: false,
      code: 'PLATFORM_CAPABILITY_INACTIVE',
      error: `平台「${cap.displayName}」当前权限状态为 ${cap.status}，已关闭外部操作`,
    };
  }
  if (!cap.allowedActions.includes(action)) {
    return {
      allowed: false,
      code: 'PLATFORM_ACTION_FORBIDDEN',
      error: `平台「${cap.displayName}」仅允许 [${cap.allowedActions.join(', ')}]，服务端已拦截越权操作「${action}」`,
    };
  }
  return { allowed: true };
}

// ==================== C02: 多平台独立版本与发布日历 ====================

export interface WorkPlatformVariantRecord {
  id: string;
  workId: string;
  platformId: string;
  aspectRatio: string;
  layoutMode: string;
  title: string;
  body: string;
  hashtags: string[];
  disclosureText: string;
  revision: number;
  updatedAt: string;
}

export interface PublishCalendarRecord {
  id: string;
  workId: string;
  platformId: string;
  variantRevision: number;
  scheduledAt: string | null;
  reminderNote: string | null;
  actualUrl: string | null;
  publishedAt: string | null;
  status: 'scheduled' | 'exported_only' | 'published' | 'withdrawn';
  updatedAt: string;
}

export function upsertWorkPlatformVariant(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    workId: string;
    platformId: string;
    aspectRatio: string;
    layoutMode?: string;
    title: string;
    body: string;
    hashtags: string[];
    disclosureText?: string;
  },
  clock: OperationClock = createSystemClock()
): WorkPlatformVariantRecord {
  const work = getOperationWorkById(db, params.ownerUserId, params.personaId, params.workId);
  if (!work) throw new Error('作品不存在');
  const baseRev = getWorkRevision(db, work.id, work.latestRevision);
  const nowIso = clock.now().toISOString();

  return db.transaction(() => {
    const existing = db.raw
      .prepare('SELECT * FROM operation_work_variants WHERE work_id = ? AND platform_id = ?')
      .get(work.id, params.platformId) as any;

    if (existing) {
      const nextRev = Number(existing.revision) + 1;
      db.raw
        .prepare(
          `UPDATE operation_work_variants
           SET aspect_ratio = ?, layout_mode = ?, title = ?, body = ?, hashtags_json = ?,
               disclosure_text = ?, revision = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          params.aspectRatio,
          params.layoutMode || existing.layout_mode,
          params.title.trim(),
          params.body,
          JSON.stringify(params.hashtags),
          params.disclosureText || existing.disclosure_text,
          nextRev,
          nowIso,
          existing.id
        );
      const r = db.raw.prepare('SELECT * FROM operation_work_variants WHERE id = ?').get(existing.id) as any;
      return {
        id: r.id,
        workId: r.work_id,
        platformId: r.platform_id,
        aspectRatio: r.aspect_ratio,
        layoutMode: r.layout_mode,
        title: r.title,
        body: r.body,
        hashtags: JSON.parse(r.hashtags_json || '[]'),
        disclosureText: r.disclosure_text,
        revision: Number(r.revision),
        updatedAt: r.updated_at,
      };
    }

    const id = `opwvar-${crypto.randomUUID().slice(0, 10)}`;
    db.raw
      .prepare(
        `INSERT INTO operation_work_variants (
          id, owner_user_id, persona_id, work_id, platform_id, aspect_ratio, layout_mode,
          title, body, hashtags_json, disclosure_text, revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        id,
        params.ownerUserId,
        params.personaId,
        work.id,
        params.platformId,
        params.aspectRatio,
        params.layoutMode || 'life_album',
        params.title.trim(),
        params.body,
        JSON.stringify(params.hashtags),
        params.disclosureText || baseRev?.snapshot.disclosureText || '虚拟数字人 AI 创作',
        nowIso,
        nowIso
      );
    const r = db.raw.prepare('SELECT * FROM operation_work_variants WHERE id = ?').get(id) as any;
    return {
      id: r.id,
      workId: r.work_id,
      platformId: r.platform_id,
      aspectRatio: r.aspect_ratio,
      layoutMode: r.layout_mode,
      title: r.title,
      body: r.body,
      hashtags: JSON.parse(r.hashtags_json || '[]'),
      disclosureText: r.disclosure_text,
      revision: Number(r.revision),
      updatedAt: r.updated_at,
    };
  });
}

export function listWorkPlatformVariants(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  workId: string
): WorkPlatformVariantRecord[] {
  const rows = db.raw
    .prepare(
      'SELECT * FROM operation_work_variants WHERE owner_user_id = ? AND persona_id = ? AND work_id = ? ORDER BY platform_id ASC'
    )
    .all(ownerUserId, personaId, workId) as any[];
  return rows.map((r) => ({
    id: r.id,
    workId: r.work_id,
    platformId: r.platform_id,
    aspectRatio: r.aspect_ratio,
    layoutMode: r.layout_mode,
    title: r.title,
    body: r.body,
    hashtags: JSON.parse(r.hashtags_json || '[]'),
    disclosureText: r.disclosure_text,
    revision: Number(r.revision),
    updatedAt: r.updated_at,
  }));
}

/**
 * 人工登记发布记录（C02：导出不计为发布；仅人工录入实际链接或受权交付回执才记录为 published）。
 */
export function recordManualPublishLog(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    workId: string;
    platformId: string;
    actualUrl?: string;
    scheduledAt?: string;
    reminderNote?: string;
    status?: 'scheduled' | 'exported_only' | 'published' | 'withdrawn';
  },
  clock: OperationClock = createSystemClock()
): PublishCalendarRecord {
  const check = assertPlatformActionAllowed(db, params.platformId, 'manual_log');
  if (!check.allowed) throw new Error(check.error);
  const nowIso = clock.now().toISOString();
  const id = `oppub-${crypto.randomUUID().slice(0, 10)}`;
  const status = params.status || (params.actualUrl ? 'published' : 'scheduled');
  const publishedAt = status === 'published' ? nowIso : null;

  db.raw
    .prepare(
      `INSERT INTO operation_publish_records (
        id, owner_user_id, persona_id, work_id, platform_id, variant_revision,
        scheduled_at, reminder_note, actual_url, published_at, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      params.ownerUserId,
      params.personaId,
      params.workId,
      params.platformId,
      params.scheduledAt ?? null,
      params.reminderNote ?? null,
      params.actualUrl ?? null,
      publishedAt,
      status,
      nowIso,
      nowIso
    );
  const r = db.raw.prepare('SELECT * FROM operation_publish_records WHERE id = ?').get(id) as any;
  return {
    id: r.id,
    workId: r.work_id,
    platformId: r.platform_id,
    variantRevision: Number(r.variant_revision),
    scheduledAt: r.scheduled_at,
    reminderNote: r.reminder_note,
    actualUrl: r.actual_url,
    publishedAt: r.published_at,
    status: r.status,
    updatedAt: r.updated_at,
  };
}

// ==================== C03: 明确授权自有渠道幂等交付 ====================

export function registerAuthorizedDeliveryChannel(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    platformId: string;
    endpointUrl: string;
    token: string;
  },
  clock: OperationClock = createSystemClock()
): { id: string; platformId: string; endpointUrl: string; enabled: boolean } {
  const perm = assertPlatformActionAllowed(db, params.platformId, 'auto_publish');
  if (!perm.allowed) {
    throw new Error(perm.error);
  }
  const nowIso = clock.now().toISOString();
  const id = `opchan-${crypto.randomUUID().slice(0, 10)}`;
  const tokenHash = crypto.createHash('sha256').update(params.token).digest('hex');
  db.raw
    .prepare(
      `INSERT INTO operation_delivery_channels (
        id, owner_user_id, persona_id, platform_id, endpoint_url, token_hash, enabled, revoked_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)`
    )
    .run(id, params.ownerUserId, params.personaId, params.platformId, params.endpointUrl.trim(), tokenHash, nowIso, nowIso);
  return { id, platformId: params.platformId, endpointUrl: params.endpointUrl.trim(), enabled: true };
}

export function revokeDeliveryChannel(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  channelId: string,
  clock: OperationClock = createSystemClock()
): boolean {
  const nowIso = clock.now().toISOString();
  const res = db.raw
    .prepare(
      `UPDATE operation_delivery_channels
       SET enabled = 0, revoked_at = ?, updated_at = ?
       WHERE id = ? AND owner_user_id = ? AND persona_id = ?`
    )
    .run(nowIso, nowIso, channelId, ownerUserId, personaId);
  return Number(res.changes) > 0;
}

export async function deliverWorkToAuthorizedChannel(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    channelId: string;
    workId: string;
    idempotencyKey: string;
    transportFn: (payload: {
      endpointUrl: string;
      idempotencyKey: string;
      workId: string;
      revision: number;
      title: string;
      body: string;
      disclosureText: string;
    }) => Promise<{ receiptId: string }>;
    clock?: OperationClock;
  }
): Promise<{
  idempotentHit: boolean;
  status: 'delivered' | 'pending_receipt' | 'failed';
  remoteReceiptId: string | null;
  errorMessage: string | null;
}> {
  const clock = params.clock || createSystemClock();
  const nowIso = clock.now().toISOString();

  if (getGlobalEmergencyStop(db).emergencyStop) {
    throw new Error('全局紧急停止已开启，严禁向外交付内容');
  }

  // 幂等检查：相同 idempotencyKey 绝不重复创建内容
  const existingReceipt = db.raw
    .prepare('SELECT * FROM operation_delivery_receipts WHERE idempotency_key = ?')
    .get(params.idempotencyKey) as any;
  if (existingReceipt) {
    return {
      idempotentHit: true,
      status: existingReceipt.status,
      remoteReceiptId: existingReceipt.remote_receipt_id,
      errorMessage: existingReceipt.error_message,
    };
  }

  const chan = db.raw
    .prepare(
      'SELECT * FROM operation_delivery_channels WHERE id = ? AND owner_user_id = ? AND persona_id = ?'
    )
    .get(params.channelId, params.ownerUserId, params.personaId) as any;
  if (!chan || !chan.enabled || chan.revoked_at) {
    throw new Error('目标交付渠道未启用或令牌已撤销，拒绝发送');
  }

  const perm = assertPlatformActionAllowed(db, chan.platform_id, 'auto_publish');
  if (!perm.allowed) {
    throw new Error(perm.error);
  }

  const work = getOperationWorkById(db, params.ownerUserId, params.personaId, params.workId);
  if (!work || work.approvedRevision === null) {
    throw new Error('仅已批准作品允许投递到授权渠道');
  }
  const rev = getWorkRevision(db, work.id, work.approvedRevision)!;

  const recId = `oprcpt-${crypto.randomUUID().slice(0, 10)}`;
  db.raw
    .prepare(
      `INSERT INTO operation_delivery_receipts (
        id, owner_user_id, persona_id, channel_id, work_id, work_revision,
        idempotency_key, remote_receipt_id, status, error_message, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'pending_receipt', NULL, ?, ?)`
    )
    .run(recId, params.ownerUserId, params.personaId, chan.id, work.id, rev.revision, params.idempotencyKey, nowIso, nowIso);

  try {
    const sent = await params.transportFn({
      endpointUrl: chan.endpoint_url,
      idempotencyKey: params.idempotencyKey,
      workId: work.id,
      revision: rev.revision,
      title: rev.snapshot.title,
      body: rev.snapshot.body,
      disclosureText: rev.snapshot.disclosureText,
    });
    db.raw
      .prepare(
        `UPDATE operation_delivery_receipts
         SET status = 'delivered', remote_receipt_id = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(sent.receiptId, clock.now().toISOString(), recId);
    return {
      idempotentHit: false,
      status: 'delivered',
      remoteReceiptId: sent.receiptId,
      errorMessage: null,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '网络异常';
    const isTimeout = /timeout|ETIMEDOUT|network/i.test(msg);
    const nextStatus = isTimeout ? 'pending_receipt' : 'failed';
    db.raw
      .prepare(
        `UPDATE operation_delivery_receipts
         SET status = ?, error_message = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(nextStatus, msg, clock.now().toISOString(), recId);
    return {
      idempotentHit: false,
      status: nextStatus,
      remoteReceiptId: null,
      errorMessage: msg,
    };
  }
}

// ==================== C04: 对话式干预（解析、预览差异、重要项确认与撤销） ====================

export interface InterventionRecord {
  id: string;
  instructionText: string;
  kind: 'temporary_preference' | 'long_term_setting' | 'single_reschedule';
  requiresConfirmation: boolean;
  status: 'preview' | 'applied' | 'undone';
  effectiveFrom: string | null;
  effectiveUntil: string | null;
  previewDiff: {
    summary: string;
    durationDays: number | null;
    affectedFields: string[];
    estimatedExtraCostUnits: number;
  };
  appliedMemoryId?: string;
}

export function previewConversationalIntervention(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    instructionText: string;
    timezone?: string;
  },
  clock: OperationClock = createSystemClock()
): InterventionRecord {
  const text = params.instructionText.trim();
  if (!text) throw new Error('请输入干预指令');
  const today = toLocalDateString(clock.now(), params.timezone || 'Asia/Shanghai');

  let kind: InterventionRecord['kind'] = 'temporary_preference';
  let requiresConfirmation = false;
  let durationDays: number | null = 14;
  let affectedFields = ['daily_scene_preference'];
  let summary = `临时偏好：${text}`;

  if (/(换职业|改职业|更换身份|更改人设|改性格|改名字)/.test(text)) {
    kind = 'long_term_setting';
    requiresConfirmation = true;
    durationDays = null;
    affectedFields = ['personaExtension.occupation', 'lockedFields'];
    summary = `长期人设变更（涉及锁定项，需二次确认）：${text}`;
  } else if (/(改期|取消|推迟|挪到|周[一二三四五六日])/.test(text)) {
    kind = 'single_reschedule';
    requiresConfirmation = false;
    durationDays = 1;
    affectedFields = ['schedule_event'];
    summary = `单次日程调整：${text}`;
  } else {
    const weekMatch = text.match(/(\d+|一|两|二|三|四)周/);
    const numMap: Record<string, number> = { 一: 1, 两: 2, 二: 2, 三: 3, 四: 4 };
    const weeks = weekMatch ? numMap[weekMatch[1]!] || Number(weekMatch[1]) || 2 : 2;
    durationDays = weeks * 7;
    summary = `临时偏好（生效 ${durationDays} 天，不修改长期锁定人设）：${text}`;
  }

  const effectiveUntil = durationDays ? addLocalDays(today, durationDays) : null;
  const previewDiff = {
    summary,
    durationDays,
    affectedFields,
    estimatedExtraCostUnits: 0,
  };

  const nowIso = clock.now().toISOString();
  const id = `opint-${crypto.randomUUID().slice(0, 10)}`;
  db.raw
    .prepare(
      `INSERT INTO operation_interventions (
        id, owner_user_id, persona_id, instruction_text, kind, requires_confirmation,
        status, effective_from, effective_until, preview_diff_json, rollback_snapshot_json,
        applied_at, undone_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'preview', ?, ?, ?, '{}', NULL, NULL, ?, ?)`
    )
    .run(
      id,
      params.ownerUserId,
      params.personaId,
      text,
      kind,
      requiresConfirmation ? 1 : 0,
      today,
      effectiveUntil,
      JSON.stringify(previewDiff),
      nowIso,
      nowIso
    );

  return {
    id,
    instructionText: text,
    kind,
    requiresConfirmation,
    status: 'preview',
    effectiveFrom: today,
    effectiveUntil,
    previewDiff,
  };
}

export function applyConversationalIntervention(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    interventionId: string;
    confirmed?: boolean;
  },
  clock: OperationClock = createSystemClock()
): InterventionRecord {
  const row = db.raw
    .prepare(
      'SELECT * FROM operation_interventions WHERE id = ? AND owner_user_id = ? AND persona_id = ?'
    )
    .get(params.interventionId, params.ownerUserId, params.personaId) as any;
  if (!row) throw new Error('干预记录不存在');
  if (row.requires_confirmation && !params.confirmed) {
    throw new Error('该干预涉及重要长期人设变更，必须显式传入 confirmed=true 二次确认后才可生效');
  }

  const mem = createMemory(
    db,
    {
      ownerUserId: params.ownerUserId,
      personaId: params.personaId,
      kind: 'user_intervention',
      factClass: 'operation_observation',
      title: `对话干预：${String(row.instruction_text).slice(0, 30)}`,
      content: row.instruction_text,
      actor: 'user',
      sourceType: 'intervention',
      sourceId: row.id,
      validFrom: row.effective_from || undefined,
      validTo: row.effective_until || undefined,
    },
    clock
  );

  const nowIso = clock.now().toISOString();
  db.raw
    .prepare(
      `UPDATE operation_interventions
       SET status = 'applied', rollback_snapshot_json = ?, applied_at = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(JSON.stringify({ appliedMemoryId: mem.id }), nowIso, nowIso, row.id);

  return {
    id: row.id,
    instructionText: row.instruction_text,
    kind: row.kind,
    requiresConfirmation: Boolean(row.requires_confirmation),
    status: 'applied',
    effectiveFrom: row.effective_from,
    effectiveUntil: row.effective_until,
    previewDiff: JSON.parse(row.preview_diff_json || '{}'),
    appliedMemoryId: mem.id,
  };
}

export function undoConversationalIntervention(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  interventionId: string,
  clock: OperationClock = createSystemClock()
): InterventionRecord {
  const row = db.raw
    .prepare(
      'SELECT * FROM operation_interventions WHERE id = ? AND owner_user_id = ? AND persona_id = ?'
    )
    .get(interventionId, ownerUserId, personaId) as any;
  if (!row) throw new Error('干预记录不存在');
  const snap = JSON.parse(row.rollback_snapshot_json || '{}') as { appliedMemoryId?: string };
  if (snap.appliedMemoryId) {
    deleteMemory(
      db,
      { ownerUserId, personaId, memoryId: snap.appliedMemoryId, actor: 'user' },
      clock
    );
  }
  const nowIso = clock.now().toISOString();
  db.raw
    .prepare("UPDATE operation_interventions SET status = 'undone', undone_at = ?, updated_at = ? WHERE id = ?")
    .run(nowIso, nowIso, row.id);

  return {
    id: row.id,
    instructionText: row.instruction_text,
    kind: row.kind,
    requiresConfirmation: Boolean(row.requires_confirmation),
    status: 'undone',
    effectiveFrom: row.effective_from,
    effectiveUntil: row.effective_until,
    previewDiff: JSON.parse(row.preview_diff_json || '{}'),
  };
}
