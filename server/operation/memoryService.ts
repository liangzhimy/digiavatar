import crypto from 'node:crypto';
import { createSystemClock, type OperationClock } from './clock.js';
import type { OperationDatabase } from './db.js';
import type {
  OperationLifeEventRecord,
  OperationMemoryFactClass,
  OperationMemoryKind,
  OperationMemoryRecord,
  OperationMemoryVisibility,
} from './types.js';

interface MemoryRow {
  id: string;
  owner_user_id: string;
  persona_id: string;
  kind: string;
  fact_class: string;
  title: string;
  content: string;
  source_type: string;
  source_id: string | null;
  event_date: string | null;
  participants_json: string;
  items_json: string;
  places_json: string;
  tags_json: string;
  valid_from: string | null;
  valid_to: string | null;
  visibility: string;
  is_locked: number;
  supersedes_id: string | null;
  superseded_by_id: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

function safeParseList(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function rowToMemory(row: MemoryRow): OperationMemoryRecord {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    personaId: row.persona_id,
    kind: row.kind as OperationMemoryKind,
    factClass: row.fact_class as OperationMemoryFactClass,
    title: row.title,
    content: row.content,
    sourceType: row.source_type,
    sourceId: row.source_id,
    eventDate: row.event_date,
    participants: safeParseList(row.participants_json),
    items: safeParseList(row.items_json),
    places: safeParseList(row.places_json),
    tags: safeParseList(row.tags_json),
    validFrom: row.valid_from,
    validTo: row.valid_to,
    visibility: (row.visibility === 'public' ? 'public' : 'private') as OperationMemoryVisibility,
    isLocked: Boolean(row.is_locked),
    supersedesId: row.supersedes_id,
    supersededById: row.superseded_by_id,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class MemoryPolicyError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface CreateMemoryInput {
  ownerUserId: string;
  personaId: string;
  kind: OperationMemoryKind;
  factClass: OperationMemoryFactClass;
  title: string;
  content: string;
  actor?: 'user' | 'ai' | 'system';
  sourceType?: string;
  sourceId?: string;
  eventDate?: string;
  participants?: string[];
  items?: string[];
  places?: string[];
  tags?: string[];
  validFrom?: string;
  validTo?: string;
  visibility?: OperationMemoryVisibility;
  isLocked?: boolean;
  supersedesId?: string;
}

/**
 * 写入一条长期记忆（A04）：
 * - AI 严禁将虚构内容写入 `verified_fact`（仅 user 可写入真实核实资料）
 * - AI 严禁直接写入 `locked_setting`
 * - 严格绑定 `ownerUserId + personaId`，防止跨角色串记忆
 */
export function createMemory(
  db: OperationDatabase,
  input: CreateMemoryInput,
  clock: OperationClock = createSystemClock()
): OperationMemoryRecord {
  const actor = input.actor || 'user';
  if (actor === 'ai') {
    if (input.factClass === 'verified_fact') {
      throw new MemoryPolicyError(
        'AI_CANNOT_CLAIM_VERIFIED_FACT',
        'AI 不得将虚构经历或推测写入「已核实资料」，仅用户本人可录入真实资料'
      );
    }
    if (input.factClass === 'locked_setting') {
      throw new MemoryPolicyError(
        'AI_CANNOT_WRITE_LOCKED_SETTING',
        'AI 不得自行新增或覆盖锁定人设'
      );
    }
  }

  const nowIso = clock.now().toISOString();
  const id = `opmem-${crypto.randomUUID().slice(0, 10)}`;
  const cleanArr = (arr?: string[]) =>
    Array.from(new Set((arr || []).map((s) => s.trim()).filter(Boolean))).slice(0, 15);

  return db.transaction(() => {
    db.raw
      .prepare(
        `INSERT INTO operation_memories (
          id, owner_user_id, persona_id, kind, fact_class, title, content,
          source_type, source_id, event_date, participants_json, items_json,
          places_json, tags_json, valid_from, valid_to, visibility, is_locked,
          supersedes_id, superseded_by_id, deleted_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`
      )
      .run(
        id,
        input.ownerUserId,
        input.personaId,
        input.kind,
        input.factClass,
        input.title.trim().slice(0, 100),
        input.content.trim().slice(0, 1000),
        input.sourceType || actor,
        input.sourceId ?? null,
        input.eventDate ?? null,
        JSON.stringify(cleanArr(input.participants)),
        JSON.stringify(cleanArr(input.items)),
        JSON.stringify(cleanArr(input.places)),
        JSON.stringify(cleanArr(input.tags)),
        input.validFrom ?? null,
        input.validTo ?? null,
        input.visibility || 'private',
        input.isLocked ? 1 : 0,
        input.supersedesId ?? null,
        nowIso,
        nowIso
      );

    const row = db.raw
      .prepare('SELECT * FROM operation_memories WHERE id = ?')
      .get(id) as unknown as MemoryRow;
    return rowToMemory(row);
  });
}

/**
 * 列出或检索当前角色的有效记忆：
 * - 自动排除已删除（deleted_at IS NOT NULL）和已被纠正替代（superseded_by_id IS NOT NULL）的旧版记忆
 * - 严格按 ownerUserId + personaId 隔离（人物 A 绝无法检索 B 的记忆）
 */
export function listActiveMemories(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    kind?: OperationMemoryKind;
    factClass?: OperationMemoryFactClass;
    query?: string;
    asOfDate?: string;
    includeExpired?: boolean;
    limit?: number;
  }
): OperationMemoryRecord[] {
  const filters = [
    'owner_user_id = ?',
    'persona_id = ?',
    'deleted_at IS NULL',
    'superseded_by_id IS NULL',
  ];
  const args: Array<string | number> = [params.ownerUserId, params.personaId];

  if (params.kind) {
    filters.push('kind = ?');
    args.push(params.kind);
  }
  if (params.factClass) {
    filters.push('fact_class = ?');
    args.push(params.factClass);
  }
  if (!params.includeExpired && params.asOfDate) {
    filters.push('(valid_to IS NULL OR valid_to >= ?)');
    args.push(params.asOfDate);
  }

  const limit = Math.max(1, Math.min(300, params.limit ?? 100));
  const rows = db.raw
    .prepare(
      `SELECT * FROM operation_memories
       WHERE ${filters.join(' AND ')}
       ORDER BY is_locked DESC, COALESCE(event_date, created_at) DESC, created_at DESC
       LIMIT ?`
    )
    .all(...args, limit) as unknown as MemoryRow[];

  const mapped = rows.map(rowToMemory);
  const q = (params.query || '').trim().toLowerCase();
  if (!q) return mapped;

  return mapped.filter((m) => {
    const hay = [
      m.title,
      m.content,
      ...m.participants,
      ...m.items,
      ...m.places,
      ...m.tags,
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}

export function getMemoryById(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  memoryId: string
): OperationMemoryRecord | null {
  const row = db.raw
    .prepare(
      `SELECT * FROM operation_memories
       WHERE id = ? AND owner_user_id = ? AND persona_id = ?`
    )
    .get(memoryId, ownerUserId, personaId) as MemoryRow | undefined;
  return row ? rowToMemory(row) : null;
}

/**
 * 纠正记忆：生成新版本记录 supersedes_id，旧版本标记 superseded_by_id 并立即退出检索（A04）。
 * - AI 不能纠正已锁定记忆，也不能把 fictional_story 改为 verified_fact。
 */
export function correctMemory(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    memoryId: string;
    actor?: 'user' | 'ai';
    title?: string;
    content?: string;
    factClass?: OperationMemoryFactClass;
    participants?: string[];
    items?: string[];
    places?: string[];
    tags?: string[];
    isLocked?: boolean;
  },
  clock: OperationClock = createSystemClock()
): OperationMemoryRecord {
  const actor = params.actor || 'user';
  const nowIso = clock.now().toISOString();

  return db.transaction(() => {
    const old = getMemoryById(db, params.ownerUserId, params.personaId, params.memoryId);
    if (!old || old.deletedAt) {
      throw new Error('记忆记录不存在或已删除');
    }
    if (actor === 'ai' && (old.isLocked || old.factClass === 'locked_setting')) {
      throw new MemoryPolicyError(
        'LOCKED_MEMORY_IMMUTABLE',
        '该记忆已被锁定，AI 不得修改或覆盖'
      );
    }
    const nextFactClass = params.factClass ?? old.factClass;
    if (actor === 'ai' && old.factClass === 'fictional_story' && nextFactClass === 'verified_fact') {
      throw new MemoryPolicyError(
        'AI_CANNOT_PROMOTE_FICTION_TO_FACT',
        'AI 严禁将虚构经历升级为真实已核实资料'
      );
    }

    const replacement = createMemory(
      db,
      {
        ownerUserId: old.ownerUserId,
        personaId: old.personaId,
        kind: old.kind,
        factClass: nextFactClass,
        title: params.title ?? old.title,
        content: params.content ?? old.content,
        actor,
        sourceType: actor === 'user' ? 'user_correction' : 'ai_update',
        sourceId: old.sourceId ?? undefined,
        eventDate: old.eventDate ?? undefined,
        participants: params.participants ?? old.participants,
        items: params.items ?? old.items,
        places: params.places ?? old.places,
        tags: params.tags ?? old.tags,
        validFrom: old.validFrom ?? undefined,
        validTo: old.validTo ?? undefined,
        visibility: old.visibility,
        isLocked: params.isLocked !== undefined ? params.isLocked : old.isLocked,
        supersedesId: old.id,
      },
      clock
    );

    db.raw
      .prepare(
        `UPDATE operation_memories
         SET superseded_by_id = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(replacement.id, nowIso, old.id);

    return replacement;
  });
}

export function setMemoryLocked(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    memoryId: string;
    locked: boolean;
  },
  clock: OperationClock = createSystemClock()
): OperationMemoryRecord | null {
  const nowIso = clock.now().toISOString();
  return db.transaction(() => {
    const res = db.raw
      .prepare(
        `UPDATE operation_memories
         SET is_locked = ?, updated_at = ?
         WHERE id = ? AND owner_user_id = ? AND persona_id = ? AND deleted_at IS NULL`
      )
      .run(params.locked ? 1 : 0, nowIso, params.memoryId, params.ownerUserId, params.personaId);
    if (Number(res.changes) === 0) return null;
    return getMemoryById(db, params.ownerUserId, params.personaId, params.memoryId);
  });
}

/**
 * 删除记忆（立即退出一切检索、摘要与未来计划；AI 不可删除锁定记忆）。
 */
export function deleteMemory(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    memoryId: string;
    actor?: 'user' | 'ai';
  },
  clock: OperationClock = createSystemClock()
): boolean {
  const actor = params.actor || 'user';
  const nowIso = clock.now().toISOString();
  return db.transaction(() => {
    const existing = getMemoryById(db, params.ownerUserId, params.personaId, params.memoryId);
    if (!existing || existing.deletedAt) return false;
    if (actor === 'ai' && (existing.isLocked || existing.factClass === 'locked_setting')) {
      throw new MemoryPolicyError('LOCKED_MEMORY_IMMUTABLE', 'AI 不得删除已锁定的记忆');
    }
    db.raw
      .prepare(
        `UPDATE operation_memories
         SET deleted_at = ?, updated_at = ?
         WHERE id = ? AND owner_user_id = ? AND persona_id = ?`
      )
      .run(nowIso, nowIso, params.memoryId, params.ownerUserId, params.personaId);
    return true;
  });
}

/**
 * 撤销与某个已取消事件关联的记忆（避免已取消的花市/花束残留到后续周日记忆中，T06）。
 */
export function revokeMemoriesBySourceId(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  sourceId: string,
  clock: OperationClock = createSystemClock()
): number {
  const nowIso = clock.now().toISOString();
  return db.transaction(() => {
    const res = db.raw
      .prepare(
        `UPDATE operation_memories
         SET deleted_at = ?, updated_at = ?
         WHERE owner_user_id = ? AND persona_id = ? AND source_id = ?
           AND is_locked = 0 AND deleted_at IS NULL`
      )
      .run(nowIso, nowIso, ownerUserId, personaId, sourceId);
    return Number(res.changes);
  });
}

/**
 * 将「已实际完成」的生活事件沉淀为长期记忆（候选计划 state='planned' 绝不入经历记忆！）。
 */
export function commitCompletedEventToMemories(
  db: OperationDatabase,
  event: OperationLifeEventRecord,
  clock: OperationClock = createSystemClock()
): OperationMemoryRecord[] {
  if (event.state !== 'completed') {
    return [];
  }

  return db.transaction(() => {
    // 幂等防重复写入同一 source_id 经历记忆
    const existing = db.raw
      .prepare(
        `SELECT * FROM operation_memories
         WHERE owner_user_id = ? AND persona_id = ? AND source_id = ?
           AND kind = 'experience' AND deleted_at IS NULL AND superseded_by_id IS NULL
         LIMIT 1`
      )
      .get(event.ownerUserId, event.personaId, event.id) as MemoryRow | undefined;
    if (existing) {
      return [rowToMemory(existing)];
    }

    const created: OperationMemoryRecord[] = [];
    const exp = createMemory(
      db,
      {
        ownerUserId: event.ownerUserId,
        personaId: event.personaId,
        kind: 'experience',
        factClass: 'fictional_story',
        title: event.title,
        content: event.outcome
          ? `${event.actionSummary}｜结果：${event.outcome}`
          : event.actionSummary,
        actor: 'system',
        sourceType: 'life_event',
        sourceId: event.id,
        eventDate: event.localDate,
        participants: event.participants,
        items: event.props,
        places: [event.location],
        tags: [event.category, ...(event.arcTitle ? [event.arcTitle] : [])],
      },
      clock
    );
    created.push(exp);

    // 同步沉淀关键物品记忆，便于跨日引用（例如周四的小雏菊在周日继续出现）
    for (const item of event.props.slice(0, 3)) {
      const itemMem = createMemory(
        db,
        {
          ownerUserId: event.ownerUserId,
          personaId: event.personaId,
          kind: 'item',
          factClass: 'fictional_story',
          title: `物品：${item}`,
          content: `在 ${event.localDate}「${event.title}」(${event.location}) 中涉及或获得「${item}」`,
          actor: 'system',
          sourceType: 'life_event_item',
          sourceId: event.id,
          eventDate: event.localDate,
          participants: event.participants,
          items: [item],
          places: [event.location],
          tags: [event.category],
        },
        clock
      );
      created.push(itemMem);
    }

    return created;
  });
}
