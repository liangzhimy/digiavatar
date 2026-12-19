import crypto from 'node:crypto';
import type { PersonaEntity } from '../types.js';
import { resolvePersonaIpStrategy } from '../ip/ipStrategy.js';
import {
  addLocalDays,
  isValidTimeZone,
  localDateToWeekday,
  toLocalDateString,
  type OperationClock,
  createSystemClock,
} from './clock.js';
import type { OperationDatabase } from './db.js';
import {
  AutonomyModeSchema,
  OperationBudgetConfigSchema,
  PersonaLifeExtensionSchema,
  type AutonomyMode,
  type OperationActivationValidation,
  type OperationBudgetConfig,
  type OperationPreviewDay,
  type OperationPreviewResult,
  type OperationProfileRecord,
  type PersonaLifeExtension,
} from './types.js';

const WEEKDAY_LABELS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 每篇单图估算成本单位（含规划与生图），供纯规则预览计算上限范围 */
export const PREVIEW_MIN_SHOTS_PER_POST = 4;
export const PREVIEW_MAX_SHOTS_PER_POST = 6;
export const PREVIEW_UNIT_PER_SHOT = 2;

export interface SaveOperationProfileInput {
  ownerUserId: string;
  persona: PersonaEntity;
  expectedRevision?: number;
  actor?: 'user' | 'ai';
  enabled?: boolean;
  autonomyMode?: AutonomyMode;
  timezone?: string;
  wakeTimeLocal?: string;
  postsPerWeek?: number;
  maxPostsPerDay?: number;
  restWeekdays?: number[];
  budget?: Partial<OperationBudgetConfig>;
  allowAutoReshoot?: boolean;
  maxReshootPerShot?: number;
  primaryPlatformId?: string;
  personaExtension?: Partial<PersonaLifeExtension>;
  lockedFields?: string[];
}

interface ProfileRow {
  owner_user_id: string;
  persona_id: string;
  revision: number;
  enabled: number;
  autonomy_mode: string;
  timezone: string;
  wake_time_local: string;
  posts_per_week: number;
  max_posts_per_day: number;
  rest_weekdays_json: string;
  budget_per_post: number;
  budget_daily: number;
  budget_monthly: number;
  allow_auto_reshoot: number;
  max_reshoot_per_shot: number;
  primary_platform_id: string;
  persona_extension_json: string;
  locked_fields_json: string;
  created_at: string;
  updated_at: string;
}

function rowToProfile(row: ProfileRow): OperationProfileRecord {
  let restWeekdays: number[] = [];
  try {
    const parsed = JSON.parse(row.rest_weekdays_json);
    if (Array.isArray(parsed)) {
      restWeekdays = parsed.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
    }
  } catch {
    restWeekdays = [];
  }

  let personaExtension = PersonaLifeExtensionSchema.parse({});
  try {
    personaExtension = PersonaLifeExtensionSchema.parse(JSON.parse(row.persona_extension_json));
  } catch {
    // keep defaults
  }

  let lockedFields: string[] = [];
  try {
    const parsed = JSON.parse(row.locked_fields_json);
    if (Array.isArray(parsed)) {
      lockedFields = parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
    }
  } catch {
    lockedFields = [];
  }

  return {
    personaId: row.persona_id,
    ownerUserId: row.owner_user_id,
    revision: Number(row.revision),
    enabled: Boolean(row.enabled),
    autonomyMode: AutonomyModeSchema.parse(row.autonomy_mode),
    timezone: row.timezone,
    wakeTimeLocal: row.wake_time_local || '09:00',
    postsPerWeek: Number(row.posts_per_week),
    maxPostsPerDay: Number(row.max_posts_per_day),
    restWeekdays,
    budget: {
      perPostUnits: Number(row.budget_per_post),
      dailyUnits: Number(row.budget_daily),
      monthlyUnits: Number(row.budget_monthly),
    },
    allowAutoReshoot: Boolean(row.allow_auto_reshoot),
    maxReshootPerShot: Number(row.max_reshoot_per_shot),
    primaryPlatformId: row.primary_platform_id || 'xiaohongshu',
    personaExtension,
    lockedFields,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getOperationProfile(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  revision?: number
): OperationProfileRecord | null {
  const row =
    revision !== undefined
      ? (db.raw
          .prepare(
            `SELECT * FROM operation_profiles
             WHERE owner_user_id = ? AND persona_id = ? AND revision = ?
             LIMIT 1`
          )
          .get(ownerUserId, personaId, revision) as ProfileRow | undefined)
      : (db.raw
          .prepare(
            `SELECT * FROM operation_profiles
             WHERE owner_user_id = ? AND persona_id = ? AND is_latest = 1
             ORDER BY revision DESC
             LIMIT 1`
          )
          .get(ownerUserId, personaId) as ProfileRow | undefined);

  return row ? rowToProfile(row) : null;
}

export function listOperationProfileRevisions(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string
): OperationProfileRecord[] {
  const rows = db.raw
    .prepare(
      `SELECT * FROM operation_profiles
       WHERE owner_user_id = ? AND persona_id = ?
       ORDER BY revision DESC`
    )
    .all(ownerUserId, personaId) as unknown as ProfileRow[];
  return rows.map(rowToProfile);
}

/**
 * 构建默认草稿（面向旧角色首次进入向导时使用；默认关闭，预算为 0 强制用户主动填写）。
 */
export function buildDefaultOperationProfileDraft(
  ownerUserId: string,
  persona: PersonaEntity
): OperationProfileRecord {
  const strategy = resolvePersonaIpStrategy(persona);
  const p = persona.profile;
  const now = new Date().toISOString();
  return {
    personaId: persona.id,
    ownerUserId,
    revision: 0,
    enabled: false,
    autonomyMode: 'flexible_daily',
    timezone: 'Asia/Shanghai',
    wakeTimeLocal: '09:00',
    postsPerWeek: 3,
    maxPostsPerDay: 1,
    restWeekdays: [3], // 默认周三休息，用户可改
    budget: {
      perPostUnits: 0,
      dailyUnits: 0,
      monthlyUnits: 0,
    },
    allowAutoReshoot: false,
    maxReshootPerShot: 1,
    primaryPlatformId: strategy.primaryPlatforms[0] || 'xiaohongshu',
    personaExtension: PersonaLifeExtensionSchema.parse({
      city: p.countryAndEthnicity.includes('上海') ? '上海' : '',
      occupation: p.ageAndIdentity || persona.roleBadge || '',
      personality: p.personalityAndTension || p.temperamentAndAppeal || '',
      values: [],
      interests: strategy.contentPillars.slice(0, 5),
      hobbies: [],
      strengths: [],
      flaws: [],
      lifestyleHabits: [],
      spendingHabits: '',
      socialHabits: '',
      expressionStyle: strategy.voiceTone || '',
      longTermGoals: [],
      currentGoal: '',
      tabooZones: strategy.forbiddenWords || [],
      disclosureText: '本内容由虚拟数字人 AI 创作，属虚构生活企划',
    }),
    lockedFields: ['identitySource', 'occupation', 'disclosureText'],
    createdAt: now,
    updatedAt: now,
  };
}

export function hasPersonaVisualAnchor(persona: PersonaEntity): boolean {
  const faceVariant = persona.variants.find(
    (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
  );
  return Boolean(
    faceVariant?.committedImageUrl?.trim() ||
      faceVariant?.candidates[0]?.imageUrl?.trim() ||
      persona.coverImageUrl?.trim()
  );
}

/**
 * 启动前强校验（A01）：
 * - 真人数字分身（real_twin）禁止开启首版自主模式
 * - 必须已有锁脸/人物形象锚点
 * - 必须有有效时区、阶段目标、虚构标识
 * - 预算必须用户显式填写且 > 0，绝不把 0 或空值当成无限额
 */
export function validateOperationActivation(params: {
  persona: PersonaEntity;
  profile: OperationProfileRecord;
}): OperationActivationValidation {
  const missing: OperationActivationValidation['missingFields'] = [];
  const strategy = resolvePersonaIpStrategy(params.persona);

  if (strategy.identitySource === 'real_twin') {
    missing.push({
      field: 'identitySource',
      message: '真人数字分身暂不开放首版自主运营模式，请继续使用原有手动创作流程',
      remediation: '如需体验自主运营，请创建或切换至「虚拟主理人 IP」角色',
    });
  }

  if (!hasPersonaVisualAnchor(params.persona)) {
    missing.push({
      field: 'faceLockAnchor',
      message: '缺少人物形象锚点（锁脸母版），无法保证自主出图的人物一致性',
      remediation: '请先前往「定妆锚点」生成或导入一张锁脸母版',
    });
  }

  if (!isValidTimeZone(params.profile.timezone)) {
    missing.push({
      field: 'timezone',
      message: '时区设置无效',
      remediation: '请选择有效的 IANA 时区（例如 Asia/Shanghai）',
    });
  }

  if (!params.profile.personaExtension.currentGoal.trim()) {
    missing.push({
      field: 'personaExtension.currentGoal',
      message: '缺少当前阶段目标，角色无法围绕主线规划一周生活',
      remediation: '请在第一步补充一个明确的阶段目标（例如“准备个人插画展”）',
    });
  }

  if (!params.profile.personaExtension.disclosureText.trim()) {
    missing.push({
      field: 'personaExtension.disclosureText',
      message: '缺少虚拟角色与 AI 创作标识说明',
      remediation: '请填写明确的虚拟内容声明文案',
    });
  }

  const { perPostUnits, dailyUnits, monthlyUnits } = params.profile.budget;
  if (!Number.isInteger(perPostUnits) || perPostUnits <= 0) {
    missing.push({
      field: 'budget.perPostUnits',
      message: '必须主动设置单篇预算上限（大于 0），不能留空或视为无限额',
      remediation: '请填写单篇可执行的最大额度上限（例如 20 单位）',
    });
  }
  if (!Number.isInteger(dailyUnits) || dailyUnits <= 0) {
    missing.push({
      field: 'budget.dailyUnits',
      message: '必须主动设置每日预算上限（大于 0）',
      remediation: '请填写每日可执行的最大额度上限（例如 25 单位）',
    });
  }
  if (!Number.isInteger(monthlyUnits) || monthlyUnits <= 0) {
    missing.push({
      field: 'budget.monthlyUnits',
      message: '必须主动设置每月预算上限（大于 0）',
      remediation: '请填写每月可执行的最大额度上限（例如 100 单位）',
    });
  }
  if (perPostUnits > 0 && dailyUnits > 0 && perPostUnits > dailyUnits) {
    missing.push({
      field: 'budget.dailyUnits',
      message: '每日预算上限不能小于单篇预算上限',
      remediation: '请调高每日预算或调低单篇预算',
    });
  }
  if (dailyUnits > 0 && monthlyUnits > 0 && dailyUnits > monthlyUnits) {
    missing.push({
      field: 'budget.monthlyUnits',
      message: '每月预算上限不能小于每日预算上限',
      remediation: '请调高每月预算或调低每日预算',
    });
  }

  if (params.profile.postsPerWeek < 1 || params.profile.postsPerWeek > 7) {
    missing.push({
      field: 'postsPerWeek',
      message: '每周创作篇数需在 1～7 之间',
      remediation: '请调整每周创作频率',
    });
  }

  const activeDays = 7 - new Set(params.profile.restWeekdays).size;
  if (activeDays <= 0) {
    missing.push({
      field: 'restWeekdays',
      message: '不能将一周七天全部设为休息日',
      remediation: '请至少保留一个非休息日用于内容规划',
    });
  }

  return {
    valid: missing.length === 0,
    missingFields: missing,
  };
}

export class OperationRevisionConflictError extends Error {
  readonly code = 'REVISION_CONFLICT';
  readonly currentRevision: number;
  constructor(currentRevision: number, expectedRevision: number) {
    super(`配置版本已更新（当前 v${currentRevision}，请求基于 v${expectedRevision}），请刷新后重试`);
    this.currentRevision = currentRevision;
  }
}

export class OperationLockedFieldError extends Error {
  readonly code = 'LOCKED_FIELD_VIOLATION';
  readonly lockedFields: string[];
  constructor(fields: string[]) {
    super(`以下字段已被用户锁定，AI 不得自动修改：${fields.join('、')}`);
    this.lockedFields = fields;
  }
}

/**
 * 保存自主运营配置（始终递增 revision，保存本身绝不会自动启动后台运行周期）。
 */
export function saveOperationProfile(
  db: OperationDatabase,
  input: SaveOperationProfileInput,
  clock: OperationClock = createSystemClock()
): OperationProfileRecord {
  const actor = input.actor || 'user';
  const nowIso = clock.now().toISOString();

  return db.transaction(() => {
    const existing = getOperationProfile(db, input.ownerUserId, input.persona.id);
    const base = existing || buildDefaultOperationProfileDraft(input.ownerUserId, input.persona);

    if (
      input.expectedRevision !== undefined &&
      existing &&
      existing.revision !== input.expectedRevision
    ) {
      throw new OperationRevisionConflictError(existing.revision, input.expectedRevision);
    }

    const nextExtension = PersonaLifeExtensionSchema.parse({
      ...base.personaExtension,
      ...(input.personaExtension || {}),
    });

    // 若操作者为 AI，严禁改写任何锁定项
    if (actor === 'ai' && base.lockedFields.length > 0) {
      const violated: string[] = [];
      for (const field of base.lockedFields) {
        const extKey = field.replace(/^personaExtension\./, '') as keyof PersonaLifeExtension;
        if (extKey in base.personaExtension) {
          if (JSON.stringify(base.personaExtension[extKey]) !== JSON.stringify(nextExtension[extKey])) {
            violated.push(field);
          }
        } else if (field === 'autonomyMode' && input.autonomyMode && input.autonomyMode !== base.autonomyMode) {
          violated.push(field);
        } else if (field === 'timezone' && input.timezone && input.timezone !== base.timezone) {
          violated.push(field);
        }
      }
      if (violated.length > 0) {
        throw new OperationLockedFieldError(violated);
      }
    }

    const autonomyMode = AutonomyModeSchema.parse(input.autonomyMode ?? base.autonomyMode);
    const timezone = (input.timezone ?? base.timezone).trim() || 'Asia/Shanghai';
    if (!isValidTimeZone(timezone)) {
      throw new Error(`无效时区：${timezone}`);
    }
    const wakeTimeLocal =
      typeof input.wakeTimeLocal === 'string' && /^\d{1,2}:\d{2}$/.test(input.wakeTimeLocal.trim())
        ? input.wakeTimeLocal.trim()
        : base.wakeTimeLocal;

    const postsPerWeek = Math.max(
      1,
      Math.min(7, Math.round(input.postsPerWeek ?? base.postsPerWeek))
    );
    const maxPostsPerDay = Math.max(
      1,
      Math.min(3, Math.round(input.maxPostsPerDay ?? base.maxPostsPerDay))
    );
    const restWeekdays = Array.from(
      new Set(
        (input.restWeekdays ?? base.restWeekdays)
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
      )
    ).sort((a, b) => a - b);

    const budget = OperationBudgetConfigSchema.parse({
      perPostUnits: input.budget?.perPostUnits ?? base.budget.perPostUnits,
      dailyUnits: input.budget?.dailyUnits ?? base.budget.dailyUnits,
      monthlyUnits: input.budget?.monthlyUnits ?? base.budget.monthlyUnits,
    });

    const lockedFields =
      actor === 'user' && Array.isArray(input.lockedFields)
        ? Array.from(new Set(input.lockedFields.map((s) => s.trim()).filter(Boolean)))
        : base.lockedFields;

    const nextRevision = (existing?.revision ?? 0) + 1;
    const enabled = input.enabled !== undefined ? Boolean(input.enabled) : base.enabled;
    const allowAutoReshoot =
      input.allowAutoReshoot !== undefined ? Boolean(input.allowAutoReshoot) : base.allowAutoReshoot;
    const maxReshootPerShot = Math.max(
      0,
      Math.min(1, Math.round(input.maxReshootPerShot ?? base.maxReshootPerShot))
    );
    const primaryPlatformId =
      (input.primaryPlatformId ?? base.primaryPlatformId).trim() || 'xiaohongshu';

    if (existing) {
      db.raw
        .prepare(
          `UPDATE operation_profiles SET is_latest = 0
           WHERE owner_user_id = ? AND persona_id = ? AND is_latest = 1`
        )
        .run(input.ownerUserId, input.persona.id);
    }

    db.raw
      .prepare(
        `INSERT INTO operation_profiles (
          id, owner_user_id, persona_id, revision, is_latest, enabled,
          autonomy_mode, timezone, wake_time_local, posts_per_week, max_posts_per_day,
          rest_weekdays_json, budget_per_post, budget_daily, budget_monthly,
          allow_auto_reshoot, max_reshoot_per_shot, primary_platform_id,
          persona_extension_json, locked_fields_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `opprof-${crypto.randomUUID().slice(0, 10)}`,
        input.ownerUserId,
        input.persona.id,
        nextRevision,
        enabled ? 1 : 0,
        autonomyMode,
        timezone,
        wakeTimeLocal,
        postsPerWeek,
        maxPostsPerDay,
        JSON.stringify(restWeekdays),
        budget.perPostUnits,
        budget.dailyUnits,
        budget.monthlyUnits,
        allowAutoReshoot ? 1 : 0,
        maxReshootPerShot,
        primaryPlatformId,
        JSON.stringify(nextExtension),
        JSON.stringify(lockedFields),
        existing?.createdAt || nowIso,
        nowIso
      );

    return getOperationProfile(db, input.ownerUserId, input.persona.id, nextRevision)!;
  });
}

/**
 * 纯规则驱动的七天示意与费用上限估算（不调用任何付费大模型或生图通道，0 费用）。
 */
export function previewWeekSchedule(params: {
  persona: PersonaEntity;
  profile: OperationProfileRecord;
  startLocalDate?: string;
  clock?: OperationClock;
}): OperationPreviewResult {
  const clock = params.clock || createSystemClock();
  const tz = isValidTimeZone(params.profile.timezone) ? params.profile.timezone : 'Asia/Shanghai';
  const startDate = params.startLocalDate || toLocalDateString(clock.now(), tz);
  const restSet = new Set(params.profile.restWeekdays);
  const strategy = resolvePersonaIpStrategy(params.persona);
  const pillars =
    strategy.contentPillars.length > 0
      ? strategy.contentPillars
      : params.profile.personaExtension.interests.length > 0
        ? params.profile.personaExtension.interests
        : ['日常记录', '灵感探索', '作品进展'];

  const nonRestIndices: number[] = [];
  for (let i = 0; i < 7; i++) {
    const localDate = addLocalDays(startDate, i);
    const wd = localDateToWeekday(localDate);
    if (!restSet.has(wd)) nonRestIndices.push(i);
  }

  // 在非休息日中均匀分布 postsPerWeek 篇创作日（优先跳过第 0 天作为立项/准备日，若名额够）
  const creationDaySet = new Set<number>();
  const targetPosts = Math.min(params.profile.postsPerWeek, nonRestIndices.length);
  if (targetPosts > 0) {
    const pool =
      nonRestIndices.length > targetPosts && nonRestIndices[0] === 0
        ? nonRestIndices.slice(1)
        : nonRestIndices;
    const step = pool.length / targetPosts;
    for (let k = 0; k < targetPosts; k++) {
      const idx = pool[Math.min(pool.length - 1, Math.floor(k * step))];
      if (idx !== undefined) creationDaySet.add(idx);
    }
  }

  const perPostCap = params.profile.budget.perPostUnits;
  const baseMin = Math.min(
    perPostCap > 0 ? perPostCap : PREVIEW_MIN_SHOTS_PER_POST * PREVIEW_UNIT_PER_SHOT,
    PREVIEW_MIN_SHOTS_PER_POST * PREVIEW_UNIT_PER_SHOT
  );
  const baseMax =
    perPostCap > 0
      ? Math.min(
          perPostCap,
          (PREVIEW_MAX_SHOTS_PER_POST + (params.profile.allowAutoReshoot ? 1 : 0)) * PREVIEW_UNIT_PER_SHOT
        )
      : (PREVIEW_MAX_SHOTS_PER_POST + (params.profile.allowAutoReshoot ? 1 : 0)) * PREVIEW_UNIT_PER_SHOT;

  const days: OperationPreviewDay[] = [];
  let pillarCursor = 0;
  for (let i = 0; i < 7; i++) {
    const localDate = addLocalDays(startDate, i);
    const weekday = localDateToWeekday(localDate);
    const isRestDay = restSet.has(weekday);
    const plannedCreation = !isRestDay && creationDaySet.has(i);
    const focusPillar = plannedCreation ? pillars[pillarCursor++ % pillars.length] : undefined;
    const goal = params.profile.personaExtension.currentGoal.trim() || '日常阶段目标';

    const summary = isRestDay
      ? '休息日：仅记录心情与生活状态，不触发拍摄或付费生成'
      : plannedCreation
        ? `创作日（${focusPillar}）：围绕「${goal}」推进生活事件并生成 4–6 张混合相册与图文草稿`
        : `日常推进：围绕「${goal}」安排生活事件并更新长期记忆（无付费出图）`;

    days.push({
      dayIndex: i,
      localDate,
      weekday,
      weekdayLabel: WEEKDAY_LABELS_ZH[weekday] || `周${weekday}`,
      isRestDay,
      plannedCreation,
      focusPillar,
      summary,
      estimatedMinUnits: plannedCreation ? baseMin : 0,
      estimatedMaxUnits: plannedCreation ? baseMax : 0,
    });
  }

  const plannedPostCount = days.filter((d) => d.plannedCreation).length;
  const estimatedWeeklyMinUnits = days.reduce((acc, d) => acc + d.estimatedMinUnits, 0);
  const estimatedWeeklyMaxUnits = days.reduce((acc, d) => acc + d.estimatedMaxUnits, 0);

  const warnings: string[] = [];
  const withinDailyLimit =
    params.profile.budget.dailyUnits <= 0 || baseMax <= params.profile.budget.dailyUnits;
  const withinMonthlyLimit =
    params.profile.budget.monthlyUnits <= 0 ||
    estimatedWeeklyMaxUnits <= params.profile.budget.monthlyUnits;

  if (params.profile.budget.perPostUnits <= 0 || params.profile.budget.monthlyUnits <= 0) {
    warnings.push('尚未填写完整预算上限，正式开启前必须设置单篇/每日/每月额度');
  }
  if (!withinDailyLimit) {
    warnings.push('单篇估算上限高于每日预算，实际执行将受每日预算严格封顶');
  }
  if (!withinMonthlyLimit) {
    warnings.push('周估算上限高于每月预算，触达月上限后将自动暂停后续付费生成');
  }

  return {
    personaId: params.persona.id,
    profileRevision: params.profile.revision,
    timezone: tz,
    startDate,
    days,
    plannedPostCount,
    estimatedWeeklyMinUnits,
    estimatedWeeklyMaxUnits,
    budgetCheck: {
      withinMonthlyLimit,
      withinDailyLimit,
      warnings,
    },
  };
}
