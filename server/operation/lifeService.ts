import crypto from 'node:crypto';
import type { PersonaEntity, ProviderSettings } from '../types.js';
import {
  addLocalDays,
  createSeededRandom,
  createSystemClock,
  localDateToWeekday,
  type OperationClock,
} from './clock.js';
import type { OperationDatabase } from './db.js';
import {
  commitCompletedEventToMemories,
  listActiveMemories,
  revokeMemoriesBySourceId,
} from './memoryService.js';
import { cancelSupersededJobs } from './scheduler.js';
import type {
  LifeEventState,
  OperationDailyStateRecord,
  OperationLifeEventRecord,
  OperationProfileRecord,
} from './types.js';
import {
  planSevenDayLifeWithAi,
  replanDependentEventsWithAi,
  type OperationAiAdapter,
} from '../agents/operationAgents.js';

interface DailyStateRow {
  id: string;
  owner_user_id: string;
  persona_id: string;
  run_id: string | null;
  local_date: string;
  mood: string;
  energy: number;
  weather: string;
  status_summary: string;
  is_rest_day: number;
  rest_reason: string | null;
  active_goal: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

interface LifeEventRow {
  id: string;
  owner_user_id: string;
  persona_id: string;
  run_id: string | null;
  local_date: string;
  start_time: string;
  end_time: string;
  title: string;
  category: string;
  location: string;
  participants_json: string;
  props_json: string;
  action_summary: string;
  mood_impact: number;
  energy_impact: number;
  state: string;
  depends_on_event_id: string | null;
  arc_id: string | null;
  arc_title: string | null;
  is_locked: number;
  is_random_event: number;
  random_trigger: string | null;
  outcome: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

function safeJsonStrList(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function rowToDailyState(row: DailyStateRow): OperationDailyStateRecord {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    personaId: row.persona_id,
    runId: row.run_id,
    localDate: row.local_date,
    mood: row.mood,
    energy: Number(row.energy),
    weather: row.weather,
    statusSummary: row.status_summary,
    isRestDay: Boolean(row.is_rest_day),
    restReason: row.rest_reason,
    activeGoal: row.active_goal,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToLifeEvent(row: LifeEventRow): OperationLifeEventRecord {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    personaId: row.persona_id,
    runId: row.run_id,
    localDate: row.local_date,
    startTime: row.start_time,
    endTime: row.end_time,
    title: row.title,
    category: row.category,
    location: row.location,
    participants: safeJsonStrList(row.participants_json),
    props: safeJsonStrList(row.props_json),
    actionSummary: row.action_summary,
    moodImpact: Number(row.mood_impact),
    energyImpact: Number(row.energy_impact),
    state: row.state as LifeEventState,
    dependsOnEventId: row.depends_on_event_id,
    arcId: row.arc_id,
    arcTitle: row.arc_title,
    isLocked: Boolean(row.is_locked),
    isRandomEvent: Boolean(row.is_random_event),
    randomTrigger: row.random_trigger,
    outcome: row.outcome,
    revision: Number(row.revision),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function timeToMinutes(hhmm: string): number {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

export function hasTimeOverlap(
  a: { startTime: string; endTime: string },
  b: { startTime: string; endTime: string }
): boolean {
  const aStart = timeToMinutes(a.startTime);
  const aEnd = timeToMinutes(a.endTime);
  const bStart = timeToMinutes(b.startTime);
  const bEnd = timeToMinutes(b.endTime);
  return aStart < bEnd && bStart < aEnd;
}

export function upsertDailyState(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    runId?: string | null;
    localDate: string;
    mood: string;
    energy: number;
    weather?: string;
    statusSummary: string;
    isRestDay?: boolean;
    restReason?: string | null;
    activeGoal?: string;
    notes?: string;
  },
  clock: OperationClock = createSystemClock()
): OperationDailyStateRecord {
  const nowIso = clock.now().toISOString();
  const energy = Math.max(0, Math.min(100, Math.round(params.energy)));

  return db.transaction(() => {
    const existing = db.raw
      .prepare(
        `SELECT * FROM operation_daily_states
         WHERE owner_user_id = ? AND persona_id = ? AND local_date = ?`
      )
      .get(params.ownerUserId, params.personaId, params.localDate) as DailyStateRow | undefined;

    if (existing) {
      db.raw
        .prepare(
          `UPDATE operation_daily_states
           SET run_id = COALESCE(?, run_id),
               mood = ?,
               energy = ?,
               weather = ?,
               status_summary = ?,
               is_rest_day = ?,
               rest_reason = ?,
               active_goal = ?,
               notes = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          params.runId ?? null,
          params.mood.trim().slice(0, 40),
          energy,
          (params.weather || existing.weather || '晴').trim().slice(0, 40),
          params.statusSummary.trim().slice(0, 200),
          params.isRestDay !== undefined ? (params.isRestDay ? 1 : 0) : existing.is_rest_day,
          params.restReason !== undefined ? params.restReason : existing.rest_reason,
          params.activeGoal !== undefined ? params.activeGoal : existing.active_goal,
          params.notes !== undefined ? params.notes : existing.notes,
          nowIso,
          existing.id
        );
      const updated = db.raw
        .prepare('SELECT * FROM operation_daily_states WHERE id = ?')
        .get(existing.id) as unknown as DailyStateRow;
      return rowToDailyState(updated);
    }

    const id = `opday-${crypto.randomUUID().slice(0, 10)}`;
    db.raw
      .prepare(
        `INSERT INTO operation_daily_states (
          id, owner_user_id, persona_id, run_id, local_date, mood, energy,
          weather, status_summary, is_rest_day, rest_reason, active_goal, notes,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        params.ownerUserId,
        params.personaId,
        params.runId ?? null,
        params.localDate,
        params.mood.trim().slice(0, 40),
        energy,
        (params.weather || '晴').trim().slice(0, 40),
        params.statusSummary.trim().slice(0, 200),
        params.isRestDay ? 1 : 0,
        params.restReason ?? null,
        params.activeGoal || '',
        params.notes || '',
        nowIso,
        nowIso
      );
    const inserted = db.raw
      .prepare('SELECT * FROM operation_daily_states WHERE id = ?')
      .get(id) as unknown as DailyStateRow;
    return rowToDailyState(inserted);
  });
}

export function listDailyStates(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    startDate?: string;
    endDate?: string;
  }
): OperationDailyStateRecord[] {
  const filters = ['owner_user_id = ?', 'persona_id = ?'];
  const args: Array<string> = [params.ownerUserId, params.personaId];
  if (params.startDate) {
    filters.push('local_date >= ?');
    args.push(params.startDate);
  }
  if (params.endDate) {
    filters.push('local_date <= ?');
    args.push(params.endDate);
  }
  const rows = db.raw
    .prepare(
      `SELECT * FROM operation_daily_states
       WHERE ${filters.join(' AND ')}
       ORDER BY local_date ASC`
    )
    .all(...args) as unknown as DailyStateRow[];
  return rows.map(rowToDailyState);
}

export function getLifeEventById(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  eventId: string
): OperationLifeEventRecord | null {
  const row = db.raw
    .prepare(
      `SELECT * FROM operation_life_events
       WHERE id = ? AND owner_user_id = ? AND persona_id = ?`
    )
    .get(eventId, ownerUserId, personaId) as LifeEventRow | undefined;
  return row ? rowToLifeEvent(row) : null;
}

export function listLifeEvents(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    startDate?: string;
    endDate?: string;
    localDate?: string;
    includeCancelled?: boolean;
  }
): OperationLifeEventRecord[] {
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
  if (!params.includeCancelled) {
    filters.push("state != 'cancelled'");
  }
  const rows = db.raw
    .prepare(
      `SELECT * FROM operation_life_events
       WHERE ${filters.join(' AND ')}
       ORDER BY local_date ASC, start_time ASC`
    )
    .all(...args) as unknown as LifeEventRow[];
  return rows.map(rowToLifeEvent);
}

/**
 * 环路检测：确认将 eventId 设为依赖 dependsOnEventId 不会形成依赖环。
 */
export function wouldCreateDependencyCycle(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  eventId: string,
  dependsOnEventId: string | null | undefined
): boolean {
  if (!dependsOnEventId) return false;
  if (dependsOnEventId === eventId) return true;
  const visited = new Set<string>([eventId]);
  let cursor: string | null = dependsOnEventId;
  let guard = 0;
  while (cursor && guard < 100) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    const parent = getLifeEventById(db, ownerUserId, personaId, cursor);
    cursor = parent?.dependsOnEventId || null;
    guard++;
  }
  return false;
}

export function createLifeEvent(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    runId?: string | null;
    localDate: string;
    startTime: string;
    endTime: string;
    title: string;
    category?: string;
    location: string;
    participants?: string[];
    props?: string[];
    actionSummary: string;
    moodImpact?: number;
    energyImpact?: number;
    state?: LifeEventState;
    dependsOnEventId?: string | null;
    arcId?: string | null;
    arcTitle?: string | null;
    isLocked?: boolean;
    isRandomEvent?: boolean;
    randomTrigger?: string | null;
    outcome?: string | null;
  },
  clock: OperationClock = createSystemClock()
): OperationLifeEventRecord {
  if (timeToMinutes(params.endTime) <= timeToMinutes(params.startTime)) {
    throw new Error(`事件结束时间（${params.endTime}）必须晚于开始时间（${params.startTime}）`);
  }

  const nowIso = clock.now().toISOString();
  const id = `opevt-${crypto.randomUUID().slice(0, 10)}`;

  return db.transaction(() => {
    // 校验同日时间不冲突（仅与非 cancelled/skipped 事件比对）
    const sameDay = listLifeEvents(db, {
      ownerUserId: params.ownerUserId,
      personaId: params.personaId,
      localDate: params.localDate,
      includeCancelled: false,
    }).filter((e) => e.state !== 'skipped');

    for (const existing of sameDay) {
      if (hasTimeOverlap(params, existing)) {
        throw new Error(
          `时间冲突：${params.localDate} ${params.startTime}-${params.endTime}「${params.title}」与既有安排 ${existing.startTime}-${existing.endTime}「${existing.title}」重叠`
        );
      }
    }

    if (params.dependsOnEventId) {
      const parent = getLifeEventById(db, params.ownerUserId, params.personaId, params.dependsOnEventId);
      if (!parent) {
        throw new Error(`前置依赖事件不存在：${params.dependsOnEventId}`);
      }
      if (wouldCreateDependencyCycle(db, params.ownerUserId, params.personaId, id, params.dependsOnEventId)) {
        throw new Error('检测到生活事件依赖环，禁止循环依赖');
      }
    }

    db.raw
      .prepare(
        `INSERT INTO operation_life_events (
          id, owner_user_id, persona_id, run_id, local_date, start_time, end_time,
          title, category, location, participants_json, props_json, action_summary,
          mood_impact, energy_impact, state, depends_on_event_id, arc_id, arc_title,
          is_locked, is_random_event, random_trigger, outcome, revision, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        id,
        params.ownerUserId,
        params.personaId,
        params.runId ?? null,
        params.localDate,
        params.startTime,
        params.endTime,
        params.title.trim().slice(0, 80),
        (params.category || 'daily').trim().slice(0, 30),
        params.location.trim().slice(0, 80),
        JSON.stringify(Array.from(new Set(params.participants || [])).slice(0, 8)),
        JSON.stringify(Array.from(new Set(params.props || [])).slice(0, 10)),
        params.actionSummary.trim().slice(0, 300),
        Math.round(params.moodImpact ?? 0),
        Math.round(params.energyImpact ?? 0),
        params.state || 'planned',
        params.dependsOnEventId ?? null,
        params.arcId ?? null,
        params.arcTitle ?? null,
        params.isLocked ? 1 : 0,
        params.isRandomEvent ? 1 : 0,
        params.randomTrigger ?? null,
        params.outcome ?? null,
        nowIso,
        nowIso
      );

    const inserted = db.raw
      .prepare('SELECT * FROM operation_life_events WHERE id = ?')
      .get(id) as unknown as LifeEventRow;
    const record = rowToLifeEvent(inserted);
    if (record.state === 'completed') {
      commitCompletedEventToMemories(db, record, clock);
    }
    return record;
  });
}

/**
 * 推进单个事件为已完成，并写入长期经历与物品记忆（未完成计划绝不入经历记忆）。
 */
export function completeLifeEvent(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    eventId: string;
    outcome?: string;
  },
  clock: OperationClock = createSystemClock()
): OperationLifeEventRecord {
  const nowIso = clock.now().toISOString();
  return db.transaction(() => {
    const existing = getLifeEventById(db, params.ownerUserId, params.personaId, params.eventId);
    if (!existing) throw new Error('生活事件不存在');
    if (existing.state === 'cancelled') {
      throw new Error('已取消的生活事件不能标记为已完成');
    }

    db.raw
      .prepare(
        `UPDATE operation_life_events
         SET state = 'completed', outcome = COALESCE(?, outcome), updated_at = ?
         WHERE id = ?`
      )
      .run(params.outcome ?? null, nowIso, existing.id);

    const updated = getLifeEventById(db, params.ownerUserId, params.personaId, existing.id)!;
    commitCompletedEventToMemories(db, updated, clock);
    return updated;
  });
}

/**
 * 查找所有直接或间接依赖指定 eventId 的下游未完成且未锁定事件（用于局部重排 T06）。
 */
export function findDependentDownstreamEvents(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  rootEventId: string
): OperationLifeEventRecord[] {
  const all = listLifeEvents(db, {
    ownerUserId,
    personaId,
    includeCancelled: false,
  });
  const byParent = new Map<string, OperationLifeEventRecord[]>();
  for (const ev of all) {
    if (!ev.dependsOnEventId) continue;
    const list = byParent.get(ev.dependsOnEventId) || [];
    list.push(ev);
    byParent.set(ev.dependsOnEventId, list);
  }

  const out: OperationLifeEventRecord[] = [];
  const visited = new Set<string>([rootEventId]);
  const queue: string[] = [rootEventId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const children = byParent.get(cur) || [];
    for (const ch of children) {
      if (visited.has(ch.id)) continue;
      visited.add(ch.id);
      if (ch.state === 'planned' && !ch.isLocked) {
        out.push(ch);
      }
      queue.push(ch.id);
    }
  }
  return out.sort((a, b) => a.localDate.localeCompare(b.localDate) || a.startTime.localeCompare(b.startTime));
}

/**
 * 生成七天滚动生活日程（A05）：
 * - 调用真实 DailyLifePlannerAgent（或测试注入适配器）
 * - 程序侧强校验：无时间冲突、无依赖环、休息日强制 isRestDay=true 且保留状态、保留已锁定事件
 */
export async function generateSevenDaySchedule(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    persona: PersonaEntity;
    profile: OperationProfileRecord;
    runId?: string | null;
    startLocalDate: string;
    settings: ProviderSettings;
    aiAdapter?: OperationAiAdapter;
    clock?: OperationClock;
    operationsSkillDir?: string;
  }
): Promise<{
  arcId: string;
  arcTitle: string;
  dailyStates: OperationDailyStateRecord[];
  events: OperationLifeEventRecord[];
}> {
  const clock = params.clock || createSystemClock();
  const restSet = new Set(params.profile.restWeekdays);
  const dates = Array.from({ length: 7 }, (_, i) => {
    const localDate = addLocalDays(params.startLocalDate, i);
    const weekday = localDateToWeekday(localDate);
    return {
      localDate,
      weekday,
      isRestDay: restSet.has(weekday),
    };
  });

  const activeMemories = listActiveMemories(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.persona.id,
    asOfDate: params.startLocalDate,
    limit: 30,
  });

  const existingRecent = listLifeEvents(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.persona.id,
    startDate: addLocalDays(params.startLocalDate, -14),
    endDate: addLocalDays(params.startLocalDate, 6),
    includeCancelled: false,
  });

  const planned = await planSevenDayLifeWithAi(
    {
      persona: params.persona,
      profile: params.profile,
      dates,
      memories: activeMemories,
      recentEventTitles: existingRecent.map((e) => e.title),
      settings: params.settings,
      operationsSkillDir: params.operationsSkillDir,
    },
    params.aiAdapter
  );

  const arcId = `oparc-${crypto.randomUUID().slice(0, 8)}`;

  return db.transaction(() => {
    const savedStates: OperationDailyStateRecord[] = [];
    const savedEvents: OperationLifeEventRecord[] = [];
    const tempKeyToEventId = new Map<string, string>();
    const pendingDeps: Array<{ eventId: string; dependsOnTempKey: string }> = [];

    const dayPlanByDate = new Map(planned.days.map((d) => [d.localDate, d]));

    for (const dayMeta of dates) {
      const dayPlan = dayPlanByDate.get(dayMeta.localDate);
      const state = upsertDailyState(
        db,
        {
          ownerUserId: params.ownerUserId,
          personaId: params.persona.id,
          runId: params.runId ?? null,
          localDate: dayMeta.localDate,
          mood: dayPlan?.mood || (dayMeta.isRestDay ? '松弛放空' : '平稳专注'),
          energy: dayPlan?.energy ?? (dayMeta.isRestDay ? 80 : 75),
          weather: dayPlan?.weather || '晴',
          statusSummary:
            dayPlan?.statusSummary ||
            (dayMeta.isRestDay
              ? '今日为锁定休息日，慢节奏居家充电，不安排拍摄任务'
              : `围绕「${params.profile.personaExtension.currentGoal}」稳步推进`),
          isRestDay: dayMeta.isRestDay,
          restReason: dayMeta.isRestDay ? '周期配置锁定休息日' : null,
          activeGoal: params.profile.personaExtension.currentGoal,
        },
        clock
      );
      savedStates.push(state);

      // 保留该日已有锁定事件；清除未锁定的旧 planned 草案
      const existingToday = listLifeEvents(db, {
        ownerUserId: params.ownerUserId,
        personaId: params.persona.id,
        localDate: dayMeta.localDate,
        includeCancelled: false,
      });
      for (const ex of existingToday) {
        if (!ex.isLocked && ex.state === 'planned') {
          db.raw
            .prepare("UPDATE operation_life_events SET state = 'cancelled', updated_at = ? WHERE id = ?")
            .run(clock.now().toISOString(), ex.id);
        }
      }

      const rawEvents = dayPlan?.events || [];
      // 同一天按开始时间排序，并过滤掉与锁定事件时间重叠的草案
      const sorted = rawEvents
        .slice()
        .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));

      for (const ev of sorted) {
        const currentToday = listLifeEvents(db, {
          ownerUserId: params.ownerUserId,
          personaId: params.persona.id,
          localDate: dayMeta.localDate,
          includeCancelled: false,
        }).filter((x) => x.state !== 'skipped');

        // 跳过与已有事件（含锁定事件）重叠的条目，确保零冲突
        if (
          timeToMinutes(ev.endTime) <= timeToMinutes(ev.startTime) ||
          currentToday.some((x) => hasTimeOverlap(ev, x))
        ) {
          continue;
        }

        const created = createLifeEvent(
          db,
          {
            ownerUserId: params.ownerUserId,
            personaId: params.persona.id,
            runId: params.runId ?? null,
            localDate: dayMeta.localDate,
            startTime: ev.startTime,
            endTime: ev.endTime,
            title: ev.title,
            category: dayMeta.isRestDay ? 'rest' : ev.category,
            location: ev.location,
            participants: ev.participants,
            props: ev.props,
            actionSummary: ev.actionSummary,
            moodImpact: ev.moodImpact,
            energyImpact: ev.energyImpact,
            state: 'planned',
            arcId,
            arcTitle: planned.arcTitle,
          },
          clock
        );
        tempKeyToEventId.set(ev.tempKey, created.id);
        if (ev.dependsOnTempKey) {
          pendingDeps.push({ eventId: created.id, dependsOnTempKey: ev.dependsOnTempKey });
        }
        savedEvents.push(created);
      }
    }

    // 回填跨天事件依赖（带环路检测）
    for (const dep of pendingDeps) {
      const parentId = tempKeyToEventId.get(dep.dependsOnTempKey);
      if (!parentId) continue;
      if (
        !wouldCreateDependencyCycle(
          db,
          params.ownerUserId,
          params.persona.id,
          dep.eventId,
          parentId
        )
      ) {
        db.raw
          .prepare('UPDATE operation_life_events SET depends_on_event_id = ? WHERE id = ?')
          .run(parentId, dep.eventId);
      }
    }

    const refreshedEvents = listLifeEvents(db, {
      ownerUserId: params.ownerUserId,
      personaId: params.persona.id,
      startDate: params.startLocalDate,
      endDate: addLocalDays(params.startLocalDate, 6),
      includeCancelled: false,
    });

    return {
      arcId,
      arcTitle: planned.arcTitle,
      dailyStates: savedStates,
      events: refreshedEvents,
    };
  });
}

export interface PatchLifeEventInput {
  ownerUserId: string;
  persona: PersonaEntity;
  profile: OperationProfileRecord;
  eventId: string;
  action: 'update' | 'lock' | 'unlock' | 'cancel' | 'reschedule' | 'complete';
  title?: string;
  localDate?: string;
  startTime?: string;
  endTime?: string;
  location?: string;
  participants?: string[];
  props?: string[];
  actionSummary?: string;
  outcome?: string;
  replacementEvent?: {
    title: string;
    location: string;
    participants?: string[];
    props?: string[];
    actionSummary: string;
  };
  reason?: string;
  settings: ProviderSettings;
  aiAdapter?: OperationAiAdapter;
  clock?: OperationClock;
  operationsSkillDir?: string;
}

/**
 * 修改、锁定、改期或取消某个生活事件，并自动局部重排受依赖影响的下游事件（A05 / T06）：
 * - 取消或替换事件后：立即撤销该事件关联记忆，仅重排依赖它的未锁定下游事件，无关事件（如周二）纹丝不动！
 * - 自动失效受影响日期的旧版本排队任务，防止过期计划继续执行。
 */
export async function patchLifeEventWithReplan(
  db: OperationDatabase,
  input: PatchLifeEventInput
): Promise<{
  event: OperationLifeEventRecord;
  replacementEvent: OperationLifeEventRecord | null;
  replannedEvents: OperationLifeEventRecord[];
  replanReason: string | null;
  revokedMemoryCount: number;
  cancelledJobCount: number;
}> {
  const clock = input.clock || createSystemClock();
  const nowIso = clock.now().toISOString();

  const existing = getLifeEventById(db, input.ownerUserId, input.persona.id, input.eventId);
  if (!existing) throw new Error('生活事件不存在');

  if (input.action === 'lock' || input.action === 'unlock') {
    db.raw
      .prepare('UPDATE operation_life_events SET is_locked = ?, updated_at = ? WHERE id = ?')
      .run(input.action === 'lock' ? 1 : 0, nowIso, existing.id);
    return {
      event: getLifeEventById(db, input.ownerUserId, input.persona.id, existing.id)!,
      replacementEvent: null,
      replannedEvents: [],
      replanReason: null,
      revokedMemoryCount: 0,
      cancelledJobCount: 0,
    };
  }

  if (input.action === 'complete') {
    const completed = completeLifeEvent(
      db,
      {
        ownerUserId: input.ownerUserId,
        personaId: input.persona.id,
        eventId: existing.id,
        outcome: input.outcome,
      },
      clock
    );
    return {
      event: completed,
      replacementEvent: null,
      replannedEvents: [],
      replanReason: null,
      revokedMemoryCount: 0,
      cancelledJobCount: 0,
    };
  }

  // 查找直接与间接依赖它的下游事件（先于修改查找，避免引用丢失）
  const downstream = findDependentDownstreamEvents(
    db,
    input.ownerUserId,
    input.persona.id,
    existing.id
  );

  let revokedMemoryCount = 0;
  let cancelledJobCount = 0;
  let replacementEvent: OperationLifeEventRecord | null = null;

  const txResult = db.transaction(() => {
    let createdReplacement: OperationLifeEventRecord | null = null;
    if (input.action === 'cancel') {
      db.raw
        .prepare(
          `UPDATE operation_life_events
           SET state = 'cancelled', revision = revision + 1, updated_at = ?
           WHERE id = ?`
        )
        .run(nowIso, existing.id);
      revokedMemoryCount = revokeMemoriesBySourceId(
        db,
        input.ownerUserId,
        input.persona.id,
        existing.id,
        clock
      );
      if (existing.runId) {
        cancelledJobCount += cancelSupersededJobs(db, {
          runId: existing.runId,
          localDate: existing.localDate,
          belowPlanRevision: existing.revision + 1,
          reason: input.reason || '用户取消该生活事件',
          clock,
        });
      }

      if (input.replacementEvent) {
        createdReplacement = createLifeEvent(
          db,
          {
            ownerUserId: input.ownerUserId,
            personaId: input.persona.id,
            runId: existing.runId,
            localDate: existing.localDate,
            startTime: existing.startTime,
            endTime: existing.endTime,
            title: input.replacementEvent.title,
            category: existing.category,
            location: input.replacementEvent.location,
            participants: input.replacementEvent.participants || [input.persona.name],
            props: input.replacementEvent.props || [],
            actionSummary: input.replacementEvent.actionSummary,
            arcId: existing.arcId,
            arcTitle: existing.arcTitle,
            isLocked: true,
          },
          clock
        );
        // 把受影响下游事件的前置依赖改挂到新替代事件上
        for (const dep of downstream) {
          if (dep.dependsOnEventId === existing.id) {
            db.raw
              .prepare('UPDATE operation_life_events SET depends_on_event_id = ? WHERE id = ?')
              .run(createdReplacement.id, dep.id);
          }
        }
      }
    } else {
      // update / reschedule
      const nextDate = input.localDate || existing.localDate;
      const nextStart = input.startTime || existing.startTime;
      const nextEnd = input.endTime || existing.endTime;
      if (timeToMinutes(nextEnd) <= timeToMinutes(nextStart)) {
        throw new Error('结束时间必须晚于开始时间');
      }
      const sameDayOthers = listLifeEvents(db, {
        ownerUserId: input.ownerUserId,
        personaId: input.persona.id,
        localDate: nextDate,
        includeCancelled: false,
      }).filter((e) => e.id !== existing.id && e.state !== 'skipped');
      if (sameDayOthers.some((o) => hasTimeOverlap({ startTime: nextStart, endTime: nextEnd }, o))) {
        throw new Error(`修改后的时段（${nextDate} ${nextStart}-${nextEnd}）与当天其他日程重叠`);
      }

      db.raw
        .prepare(
          `UPDATE operation_life_events
           SET local_date = ?,
               start_time = ?,
               end_time = ?,
               title = ?,
               location = ?,
               participants_json = ?,
               props_json = ?,
               action_summary = ?,
               revision = revision + 1,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextDate,
          nextStart,
          nextEnd,
          (input.title ?? existing.title).trim().slice(0, 80),
          (input.location ?? existing.location).trim().slice(0, 80),
          JSON.stringify(input.participants ?? existing.participants),
          JSON.stringify(input.props ?? existing.props),
          (input.actionSummary ?? existing.actionSummary).trim().slice(0, 300),
          nowIso,
          existing.id
        );

      if (existing.runId) {
        cancelledJobCount += cancelSupersededJobs(db, {
          runId: existing.runId,
          localDate: existing.localDate,
          belowPlanRevision: existing.revision + 1,
          reason: input.reason || '日程已调整或改期',
          clock,
        });
      }
    }

    return {
      updatedPrimary: getLifeEventById(db, input.ownerUserId, input.persona.id, existing.id)!,
      replacementEvent: createdReplacement,
    };
  });
  const { updatedPrimary } = txResult;
  replacementEvent = txResult.replacementEvent;

  // 仅当存在依赖它的未锁定下游事件时，调用 AI 进行局部重排（绝不动无关或已锁定日程）
  let replanReason: string | null = null;
  const replannedEvents: OperationLifeEventRecord[] = [];

  if (downstream.length > 0 && (input.action === 'cancel' || input.action === 'update' || input.action === 'reschedule')) {
    const activeMemories = listActiveMemories(db, {
      ownerUserId: input.ownerUserId,
      personaId: input.persona.id,
      limit: 20,
    });
    const replan = await replanDependentEventsWithAi(
      {
        persona: input.persona,
        profile: input.profile,
        changedEvent: replacementEvent || updatedPrimary,
        changeReason:
          input.reason ||
          (input.action === 'cancel'
            ? `原事件「${existing.title}」已取消${replacementEvent ? `，改为「${replacementEvent.title}」` : ''}`
            : `原事件「${existing.title}」已修改`),
        replacementHint: replacementEvent
          ? `${replacementEvent.title}（物品：${replacementEvent.props.join('、') || '无'}）`
          : undefined,
        dependentEvents: downstream,
        activeMemories,
        settings: input.settings,
        operationsSkillDir: input.operationsSkillDir,
      },
      input.aiAdapter
    );

    replanReason = replan.replanReason;
    const downstreamIdSet = new Set(downstream.map((d) => d.id));
    db.transaction(() => {
      for (const upd of replan.updatedEvents) {
        if (!downstreamIdSet.has(upd.eventId)) continue; // 强约束：绝不修改非下游事件！
        const target = getLifeEventById(db, input.ownerUserId, input.persona.id, upd.eventId);
        if (!target || target.isLocked || target.state !== 'planned') continue;
        db.raw
          .prepare(
            `UPDATE operation_life_events
             SET title = ?, location = ?, participants_json = ?, props_json = ?,
                 action_summary = ?, revision = revision + 1, updated_at = ?
             WHERE id = ?`
          )
          .run(
            upd.title.trim().slice(0, 80),
            upd.location.trim().slice(0, 80),
            JSON.stringify(upd.participants),
            JSON.stringify(upd.props),
            upd.actionSummary.trim().slice(0, 300),
            clock.now().toISOString(),
            target.id
          );
        const refreshed = getLifeEventById(db, input.ownerUserId, input.persona.id, target.id)!;
        replannedEvents.push(refreshed);
      }
    });
  }

  return {
    event: updatedPrimary,
    replacementEvent,
    replannedEvents,
    replanReason,
    revokedMemoryCount,
    cancelledJobCount,
  };
}

/**
 * 固定种子可复现的天气/随机事件扰动（A05 / T07）：
 * - 严格遵守自由度边界（strict_plan 仅在极端天气安全原因下转室内，不擅自探索陌生兴趣）
 * - 相同 randomSeed 必定产生相同扰动结果，支持回归回放
 */
export function applySeededRandomDisruption(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    localDate: string;
    randomSeed: number;
    forcedWeather?: '暴雨' | '小雨' | '晴';
    clock?: OperationClock;
  }
): {
  triggered: boolean;
  weather: string;
  triggerReason: string | null;
  adjustedEventIds: string[];
} {
  const clock = params.clock || createSystemClock();
  const nowIso = clock.now().toISOString();
  const rng = createSeededRandom(params.randomSeed);
  const roll = rng();

  const weather =
    params.forcedWeather ||
    (roll < 0.25 ? '暴雨' : roll < 0.5 ? '小雨' : '晴');

  if (weather === '晴') {
    return { triggered: false, weather, triggerReason: null, adjustedEventIds: [] };
  }

  const events = listLifeEvents(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.personaId,
    localDate: params.localDate,
    includeCancelled: false,
  });

  const outdoorHintRe = /(花市|公园|街拍|天台|露营|草坪|户外|市集|海边|河滨)/;
  const adjustedEventIds: string[] = [];

  db.transaction(() => {
    const dayState = listDailyStates(db, {
      ownerUserId: params.ownerUserId,
      personaId: params.personaId,
      startDate: params.localDate,
      endDate: params.localDate,
    })[0];

    upsertDailyState(
      db,
      {
        ownerUserId: params.ownerUserId,
        personaId: params.personaId,
        localDate: params.localDate,
        mood: dayState?.mood || '被雨声打乱但慢慢静下来',
        energy: Math.max(20, (dayState?.energy ?? 70) - (weather === '暴雨' ? 10 : 5)),
        weather,
        statusSummary: `${weather}天气影响外出行程，已优先切换为室内安排`,
        isRestDay: dayState?.isRestDay ?? false,
        restReason: dayState?.restReason ?? null,
        activeGoal: dayState?.activeGoal || '',
      },
      clock
    );

    for (const ev of events) {
      if (ev.isLocked || ev.state !== 'planned') continue;
      if (!outdoorHintRe.test(`${ev.location} ${ev.title}`)) continue;

      const indoorLocation = '居家窗边画桌';
      db.raw
        .prepare(
          `UPDATE operation_life_events
           SET location = ?,
               title = ?,
               action_summary = ?,
               is_random_event = 1,
               random_trigger = ?,
               revision = revision + 1,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          indoorLocation,
          `${ev.title}（雨天改室内）`.slice(0, 80),
          `因突发${weather}，原「${ev.location}」外出安排改为在${indoorLocation}继续整理资料与灵感记录`,
          `weather:${weather}:seed=${params.randomSeed}`,
          nowIso,
          ev.id
        );
      adjustedEventIds.push(ev.id);
    }
  });

  return {
    triggered: true,
    weather,
    triggerReason: `突发${weather}天气（seed=${params.randomSeed}），已将未锁定的户外行程调整为室内方案`,
    adjustedEventIds,
  };
}
