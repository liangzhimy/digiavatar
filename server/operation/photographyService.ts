import crypto from 'node:crypto';
import type {
  AspectRatio,
  CandidateImage,
  IpPhotoShootEntity,
  PersonaEntity,
  ProviderSettings,
  VisionQaReview,
} from '../types.js';
import { getEffectiveSettings, mutateStore } from '../store.js';
import {
  buildPhotoShootReferenceSlots,
  planPhotoShootPrompt,
  runPhotoShootVisionQa,
} from '../agents/photoShootAgent.js';
import {
  generateImageWithProvider,
  type GeneratedImageResult,
} from '../providers/imageProvider.js';
import {
  getIpPlatformCardById,
  resolvePhotoRealismSkill,
} from '../skills/skillRegistry.js';
import type { BillingService } from '../billing/billingStore.js';
import { createSystemClock, type OperationClock } from './clock.js';
import type { OperationDatabase } from './db.js';
import {
  releaseReservation,
  reserveBudget,
  resolveChannelUnitPrice,
  settleReservation,
} from './budgetService.js';
import type {
  OperationContentPlanRecord,
  OperationLifeEventRecord,
  OperationProfileRecord,
  OperationShotPlanRecord,
  PhotographyMethodId,
  PhotographyMethodSpec,
  PhotoStyleTag,
  ShotNarrativeRole,
} from './types.js';
import {
  planMixedAlbumShotsWithAi,
  type OperationAiAdapter,
} from '../agents/operationAgents.js';

/**
 * 全部 19 种结构化可配置摄影方式（A07 + B03）：
 * 明确区分机位条件（独处/朋友/支架/无人）与是否需要人物及锁脸参考。
 */
export const PHOTOGRAPHY_METHODS_CATALOG: PhotographyMethodSpec[] = [
  {
    id: 'front_selfie',
    label: '前置自拍',
    category: 'selfie',
    defaultRequiresPerson: true,
    defaultRequiresFaceLock: true,
    requiresCompanion: false,
    requiresSupportDevice: false,
    description: '手持手机前置镜头自然自拍，视角略微偏高或平视',
  },
  {
    id: 'mirror_selfie',
    label: '镜子自拍',
    category: 'selfie',
    defaultRequiresPerson: true,
    defaultRequiresFaceLock: true,
    requiresCompanion: false,
    requiresSupportDevice: false,
    description: '玄关/试衣间/室内镜面手持手机对镜自拍，交代手机方向与环境',
  },
  {
    id: 'full_body_mirror_selfie',
    label: '全身镜自拍',
    category: 'selfie',
    defaultRequiresPerson: true,
    defaultRequiresFaceLock: true,
    requiresCompanion: false,
    requiresSupportDevice: false,
    description: '全身镜中完整展现穿搭轮廓、鞋履与脚下地面环境',
  },
  {
    id: 'rear_timer_selfie',
    label: '后置定时自拍',
    category: 'selfie',
    defaultRequiresPerson: true,
    defaultRequiresFaceLock: true,
    requiresCompanion: false,
    requiresSupportDevice: true,
    description: '手机倚靠或置稳后置倒计时拍摄，画质更清透自然',
  },
  {
    id: 'phone_stand_shot',
    label: '手机支架拍摄',
    category: 'selfie',
    defaultRequiresPerson: true,
    defaultRequiresFaceLock: true,
    requiresCompanion: false,
    requiresSupportDevice: true,
    description: '三脚架或桌面支架固定拍摄人物做事过程',
  },
  {
    id: 'friend_candid',
    label: '朋友他拍',
    category: 'third_person',
    defaultRequiresPerson: true,
    defaultRequiresFaceLock: true,
    requiresCompanion: true,
    requiresSupportDevice: false,
    description: '同行朋友自然举机记录人物互动或专注瞬间',
  },
  {
    id: 'natural_candid',
    label: '自然抓拍',
    category: 'third_person',
    defaultRequiresPerson: true,
    defaultRequiresFaceLock: true,
    requiresCompanion: true,
    requiresSupportDevice: false,
    description: '非摆拍的动作瞬间抓拍，允许轻微动态与视线不看镜头',
  },
  {
    id: 'distant_street',
    label: '远距离街拍',
    category: 'third_person',
    defaultRequiresPerson: true,
    defaultRequiresFaceLock: true,
    requiresCompanion: true,
    requiresSupportDevice: false,
    description: '中远景街头人物与城市环境融为一体',
  },
  {
    id: 'back_view',
    label: '背影',
    category: 'third_person',
    defaultRequiresPerson: true,
    defaultRequiresFaceLock: false,
    requiresCompanion: true,
    requiresSupportDevice: false,
    description: '从身后记录行进或驻足氛围，侧重服装与环境关系',
  },
  {
    id: 'first_person_pov',
    label: '第一人称视角',
    category: 'pov',
    defaultRequiresPerson: false,
    defaultRequiresFaceLock: false,
    requiresCompanion: false,
    requiresSupportDevice: false,
    description: '主角双眼所见视角，展现眼前风景、画稿或街角氛围',
  },
  {
    id: 'hand_pov',
    label: '手部视角',
    category: 'pov',
    defaultRequiresPerson: false,
    defaultRequiresFaceLock: false,
    requiresCompanion: false,
    requiresSupportDevice: false,
    description: '仅入镜手部与所持物品（鲜花/画笔/明信片/热饮），无需人脸',
  },
  {
    id: 'detail_closeup',
    label: '局部特写',
    category: 'no_person',
    defaultRequiresPerson: false,
    defaultRequiresFaceLock: false,
    requiresCompanion: false,
    requiresSupportDevice: false,
    description: '材质、色彩、画纸肌理或服饰配件细节特写',
  },
  {
    id: 'food_photo',
    label: '食物摄影',
    category: 'no_person',
    defaultRequiresPerson: false,
    defaultRequiresFaceLock: false,
    requiresCompanion: false,
    requiresSupportDevice: false,
    description: '餐点、饮品或甜品自然桌面实拍，绝不强塞人脸',
  },
  {
    id: 'still_life',
    label: '静物摄影',
    category: 'no_person',
    defaultRequiresPerson: false,
    defaultRequiresFaceLock: false,
    requiresCompanion: false,
    requiresSupportDevice: false,
    description: '桌面花瓶、明信片、画具或书本的静态光影构图',
  },
  {
    id: 'empty_environment',
    label: '环境空镜',
    category: 'no_person',
    defaultRequiresPerson: false,
    defaultRequiresFaceLock: false,
    requiresCompanion: false,
    requiresSupportDevice: false,
    description: '完全无人出现的街道入口、花市棚顶、窗外光线等空间空镜',
  },
  {
    id: 'pet_photo',
    label: '宠物摄影',
    category: 'no_person',
    defaultRequiresPerson: false,
    defaultRequiresFaceLock: false,
    requiresCompanion: false,
    requiresSupportDevice: false,
    description: '低视角记录猫咪或宠物自然趴卧与互动，不强制人物入镜',
  },
  {
    id: 'fixed_camera',
    label: '固定机位',
    category: 'atmospheric',
    defaultRequiresPerson: true,
    defaultRequiresFaceLock: true,
    requiresCompanion: false,
    requiresSupportDevice: true,
    description: '固定置放机位记录完整工作或生活动作过程',
  },
  {
    id: 'life_fragment',
    label: '生活碎片',
    category: 'atmospheric',
    defaultRequiresPerson: false,
    defaultRequiresFaceLock: false,
    requiresCompanion: false,
    requiresSupportDevice: false,
    description: '随手拍下的光斑、门牌、票据、雨滴等情绪碎片',
  },
  {
    id: 'video_frame_style',
    label: '视频截帧风格',
    category: 'atmospheric',
    defaultRequiresPerson: true,
    defaultRequiresFaceLock: true,
    requiresCompanion: false,
    requiresSupportDevice: true,
    description: '带轻微电影感动态与抓拍质感的 Vlog 截帧风格画面',
  },
  {
    id: 'group_photo',
    label: '多人合照',
    category: 'third_person',
    defaultRequiresPerson: true,
    defaultRequiresFaceLock: true,
    requiresCompanion: true,
    requiresSupportDevice: false,
    description: '与已授权同行朋友的轻松合拍，需核验所有同行角色授权状态',
  },
];

export const PHOTOGRAPHY_METHOD_BY_ID = new Map<PhotographyMethodId, PhotographyMethodSpec>(
  PHOTOGRAPHY_METHODS_CATALOG.map((m) => [m.id, m])
);

interface ShotPlanRow {
  id: string;
  owner_user_id: string;
  persona_id: string;
  run_id: string | null;
  plan_id: string;
  shoot_id: string | null;
  shot_index: number;
  shot_id: string;
  method_id: string;
  photo_style: string;
  shot_title: string;
  camera_owner: string;
  device: string;
  distance: string;
  angle: string;
  framing: string;
  action: string;
  expression: string;
  outfit: string;
  location: string;
  lighting: string;
  subject: string;
  requires_person: number;
  requires_face_lock: number;
  asset_ids_json: string;
  narrative_role: string;
  required: number;
  scene_detail: string;
  reshoot_count: number;
  status: string;
  candidate_id: string | null;
  created_at: string;
  updated_at: string;
}

function rowToShotPlan(row: ShotPlanRow): OperationShotPlanRecord {
  let assetIds: string[] = [];
  try {
    const parsed = JSON.parse(row.asset_ids_json);
    if (Array.isArray(parsed)) assetIds = parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    assetIds = [];
  }
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    personaId: row.persona_id,
    runId: row.run_id,
    planId: row.plan_id,
    shootId: row.shoot_id,
    shotIndex: Number(row.shot_index),
    shotId: row.shot_id,
    methodId: row.method_id as PhotographyMethodId,
    photoStyle: (row.photo_style || 'natural') as PhotoStyleTag,
    shotTitle: row.shot_title,
    cameraOwner: row.camera_owner as OperationShotPlanRecord['cameraOwner'],
    device: row.device,
    distance: row.distance,
    angle: row.angle,
    framing: row.framing,
    action: row.action,
    expression: row.expression,
    outfit: row.outfit,
    location: row.location,
    lighting: row.lighting,
    subject: row.subject,
    requiresPerson: Boolean(row.requires_person),
    requiresFaceLock: Boolean(row.requires_face_lock),
    assetIds,
    narrativeRole: row.narrative_role as ShotNarrativeRole,
    required: Boolean(row.required),
    sceneDetail: row.scene_detail,
    reshootCount: Number(row.reshoot_count),
    status: row.status as OperationShotPlanRecord['status'],
    candidateId: row.candidate_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listShotPlansForContentPlan(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  planId: string
): OperationShotPlanRecord[] {
  const rows = db.raw
    .prepare(
      `SELECT * FROM operation_shot_plans
       WHERE owner_user_id = ? AND persona_id = ? AND plan_id = ?
       ORDER BY shot_index ASC`
    )
    .all(ownerUserId, personaId, planId) as unknown as ShotPlanRow[];
  return rows.map(rowToShotPlan);
}

export interface SceneFeasibilityContext {
  personaName: string;
  participants: string[];
  props: string[];
  hasStandOrTripod?: boolean;
  sharedOutfit?: string;
}

export interface ShotFeasibilityAdjustment {
  shotId: string;
  originalMethodId: PhotographyMethodId;
  adjustedMethodId: PhotographyMethodId;
  reason: string;
}

/**
 * 程序侧现场条件硬校验（A07 / B03）：
 * 1) 独处且无支架时，严禁安排朋友他拍/远距离街拍/第三人抓拍，自动降级为合理自拍或第一视角并记录原因；
 * 2) 无人摄影方式（空镜/静物/食物/宠物/手部视角等）强制 requiresPerson=false & requiresFaceLock=false；
 * 3) 镜子自拍确保包含手持手机与镜面方向线索；
 * 4) 同组人物镜头自动补齐统一服装以保证跨镜连贯。
 */
export function validateAndRepairShotPlan<
  T extends {
    shotId: string;
    methodId: PhotographyMethodId;
    cameraOwner: 'self' | 'friend' | 'tripod' | 'fixed' | 'none';
    device: string;
    distance: string;
    angle: string;
    framing: string;
    action: string;
    expression: string;
    outfit: string;
    location: string;
    lighting: string;
    subject: string;
    requiresPerson: boolean;
    requiresFaceLock: boolean;
    sceneDetail: string;
  },
>(
  shots: T[],
  ctx: SceneFeasibilityContext
): { shots: T[]; adjustments: ShotFeasibilityAdjustment[] } {
  const nonSelfParticipants = ctx.participants.filter(
    (p) => p.trim() && p.trim() !== ctx.personaName.trim() && !/猫|狗|宠/.test(p)
  );
  const hasCompanion = nonSelfParticipants.length > 0;
  const hasStand =
    Boolean(ctx.hasStandOrTripod) ||
    ctx.props.some((p) => /(支架|三脚架|稳定器|固定机位)/.test(p));

  const adjustments: ShotFeasibilityAdjustment[] = [];
  const repaired = shots.map((raw) => {
    const shot = { ...raw };
    const spec = PHOTOGRAPHY_METHOD_BY_ID.get(shot.methodId);

    // 规则 1：独处且无支架 -> 禁止朋友他拍/远距离街拍/第三人抓拍
    if (!hasCompanion && (shot.cameraOwner === 'friend' || spec?.requiresCompanion)) {
      const original = shot.methodId;
      if (hasStand) {
        shot.methodId = 'phone_stand_shot';
        shot.cameraOwner = 'tripod';
        shot.device = '手机后置+支架';
        adjustments.push({
          shotId: shot.shotId,
          originalMethodId: original,
          adjustedMethodId: shot.methodId,
          reason: '当前场景无同行朋友，已将他拍镜头调整为手机支架固定拍摄',
        });
      } else {
        shot.methodId = shot.requiresPerson ? 'front_selfie' : 'first_person_pov';
        shot.cameraOwner = shot.requiresPerson ? 'self' : 'none';
        shot.distance = '近距离';
        shot.device = '手机前置';
        adjustments.push({
          shotId: shot.shotId,
          originalMethodId: original,
          adjustedMethodId: shot.methodId,
          reason: '当前独处且无支架，严禁安排远距离他拍或朋友抓拍，已调整为合理手持视角',
        });
      }
    }

    // 规则 2：无支架时禁止需要支架的固定机位/定时自拍
    const updatedSpec = PHOTOGRAPHY_METHOD_BY_ID.get(shot.methodId);
    if (!hasStand && !hasCompanion && updatedSpec?.requiresSupportDevice) {
      const original = shot.methodId;
      shot.methodId = 'front_selfie';
      shot.cameraOwner = 'self';
      shot.device = '手持手机前置';
      adjustments.push({
        shotId: shot.shotId,
        originalMethodId: original,
        adjustedMethodId: shot.methodId,
        reason: '现场未携带支架，已改为手持自然自拍',
      });
    }

    // 规则 3：明确无人摄影方式必须关闭人物与锁脸参考
    const finalSpec = PHOTOGRAPHY_METHOD_BY_ID.get(shot.methodId);
    if (finalSpec && !finalSpec.defaultRequiresPerson) {
      shot.requiresPerson = false;
      shot.requiresFaceLock = false;
      shot.cameraOwner = shot.methodId === 'hand_pov' || shot.methodId === 'first_person_pov' ? 'self' : 'none';
      shot.expression = '';
    }
    if (!shot.requiresPerson) {
      shot.requiresFaceLock = false;
    }

    // 规则 4：背影镜头不需要锁脸
    if (shot.methodId === 'back_view') {
      shot.requiresFaceLock = false;
    }

    // 规则 5：镜子自拍确保交代手机与镜面关系
    if (
      (shot.methodId === 'mirror_selfie' || shot.methodId === 'full_body_mirror_selfie') &&
      !/镜|手机/.test(shot.sceneDetail)
    ) {
      shot.sceneDetail = `${shot.sceneDetail}（手持手机对镜自拍，手部与镜面反射方向自然合理）`;
    }

    // 规则 6：同组人物镜头保持统一服装连续性
    if (shot.requiresPerson && !shot.outfit.trim() && ctx.sharedOutfit) {
      shot.outfit = ctx.sharedOutfit;
    }

    return shot;
  });

  return { shots: repaired, adjustments };
}

/**
 * 为已选定内容计划生成并落盘结构化镜头清单（A07）：
 * 先规划并校验现场可行性，再审批费用执行拍摄。
 */
export async function planAndSaveOperationShots(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    persona: PersonaEntity;
    profile: OperationProfileRecord;
    contentPlan: OperationContentPlanRecord;
    event: OperationLifeEventRecord;
    shotCount?: number;
    hasStandOrTripod?: boolean;
    availableWardrobeItems?: Array<{ id: string; name: string; description: string }>;
    availableSpaces?: Array<{ id: string; name: string; layoutNote: string }>;
    settings: ProviderSettings;
    aiAdapter?: OperationAiAdapter;
    clock?: OperationClock;
    operationsSkillDir?: string;
  }
): Promise<{
  albumTitle: string;
  directorSummary: string;
  sharedOutfit: string;
  sharedLighting: string;
  shots: OperationShotPlanRecord[];
  adjustments: ShotFeasibilityAdjustment[];
}> {
  const clock = params.clock || createSystemClock();
  const nowIso = clock.now().toISOString();
  const shotCount = Math.max(4, Math.min(6, Math.round(params.shotCount ?? 5)));

  const aiPlan = await planMixedAlbumShotsWithAi(
    {
      persona: params.persona,
      profile: params.profile,
      contentPlan: params.contentPlan,
      event: params.event,
      shotCount,
      availableMethodIds: PHOTOGRAPHY_METHODS_CATALOG.map((m) => m.id),
      availableWardrobeItems: params.availableWardrobeItems,
      availableSpaces: params.availableSpaces,
      settings: params.settings,
      operationsSkillDir: params.operationsSkillDir,
    },
    params.aiAdapter
  );

  const repaired = validateAndRepairShotPlan(aiPlan.shots.slice(0, 6), {
    personaName: params.persona.name,
    participants: params.event.participants,
    props: params.event.props,
    hasStandOrTripod: params.hasStandOrTripod,
    sharedOutfit: aiPlan.sharedOutfit,
  });

  const savedShots = db.transaction(() => {
    db.raw
      .prepare(
        `DELETE FROM operation_shot_plans
         WHERE owner_user_id = ? AND persona_id = ? AND plan_id = ?`
      )
      .run(params.ownerUserId, params.persona.id, params.contentPlan.id);

    const out: OperationShotPlanRecord[] = [];
    repaired.shots.forEach((s, idx) => {
      const id = `opshot-${crypto.randomUUID().slice(0, 10)}`;
      db.raw
        .prepare(
          `INSERT INTO operation_shot_plans (
            id, owner_user_id, persona_id, run_id, plan_id, shoot_id, shot_index, shot_id,
            method_id, photo_style, shot_title, camera_owner, device, distance, angle,
            framing, action, expression, outfit, location, lighting, subject,
            requires_person, requires_face_lock, asset_ids_json, narrative_role, required,
            scene_detail, reshoot_count, status, candidate_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'planned', NULL, ?, ?)`
        )
        .run(
          id,
          params.ownerUserId,
          params.persona.id,
          params.contentPlan.runId,
          params.contentPlan.id,
          idx,
          s.shotId,
          s.methodId,
          s.photoStyle || 'natural',
          s.shotTitle,
          s.cameraOwner,
          s.device,
          s.distance,
          s.angle,
          s.framing,
          s.action,
          s.expression || '',
          s.outfit || '',
          s.location,
          s.lighting,
          s.subject,
          s.requiresPerson ? 1 : 0,
          s.requiresFaceLock ? 1 : 0,
          JSON.stringify(s.assetIds || []),
          s.narrativeRole || 'process',
          s.required ? 1 : 0,
          s.sceneDetail,
          nowIso,
          nowIso
        );
      const row = db.raw
        .prepare('SELECT * FROM operation_shot_plans WHERE id = ?')
        .get(id) as unknown as ShotPlanRow;
      out.push(rowToShotPlan(row));
    });
    return out;
  });

  return {
    albumTitle: aiPlan.albumTitle,
    directorSummary: aiPlan.directorSummary,
    sharedOutfit: aiPlan.sharedOutfit,
    sharedLighting: aiPlan.sharedLighting,
    shots: savedShots,
    adjustments: repaired.adjustments,
  };
}

export interface ExecuteOperationShootDeps {
  planPromptFn?: typeof planPhotoShootPrompt;
  generateImageFn?: typeof generateImageWithProvider;
  runQaFn?: typeof runPhotoShootVisionQa;
  customStorePath?: string;
  settingsOverride?: ProviderSettings;
  channelId?: string;
  unitCostPerShot?: number | null;
}

/**
 * 无人画面（空镜 / 静物 / 食物 / 宠物 / 手部视角）独立生图提示词构造：
 * 绝不挂载锁脸图，显式约束画面自然真实且无强行插入的人物正脸。
 */
export function buildNonPersonShotPrompt(
  shot: OperationShotPlanRecord,
  aspectRatio: AspectRatio
): string {
  const styleNote =
    shot.photoStyle === 'film'
      ? '35mm natural film grain, warm analog tones'
      : shot.photoStyle === 'video_frame'
        ? 'candid video still frame feel, subtle natural motion'
        : shot.photoStyle === 'polaroid'
          ? 'authentic instant photo texture, natural flash falloff'
          : 'authentic handheld smartphone photography, natural unedited color';

  const personGuard =
    shot.methodId === 'hand_pov'
      ? 'First-person POV showing only natural hands holding the subject, no face visible.'
      : 'No human face or portrait subject in frame; pure authentic scene/object focus.';

  return [
    `${shot.shotTitle}: ${shot.sceneDetail}.`,
    `Subject: ${shot.subject}. Location: ${shot.location}. Lighting: ${shot.lighting}.`,
    `Camera: ${shot.device}, ${shot.distance}, ${shot.angle}, ${shot.framing}.`,
    personGuard,
    `Style: ${styleNote}. Aspect ratio ${aspectRatio}. Realistic textures, no watermark, no overlaid text.`,
  ].join(' ');
}

/**
 * 执行自主运营混合相册拍摄（复用现有 ImageProvider、PhotoShootAgent 与 Store 资产持久化）：
 * - 按镜头逐张预留与结算预算，支持断点续拍（已完成镜头直接复用，不重复扣费或重拍！T03）
 * - 无人画面（requiresPerson=false）严格走独立提示词路径，referenceUrls=[] 绝不强加人脸参考！
 * - 同步执行或等待视觉 QA，结果落盘至现有 `store.photoShoots` 与 `operation_shot_plans`
 */
export async function executeOperationPhotoShoot(
  db: OperationDatabase,
  billing: BillingService,
  params: {
    ownerUserId: string;
    persona: PersonaEntity;
    profile: OperationProfileRecord;
    contentPlan: OperationContentPlanRecord;
    shots: OperationShotPlanRecord[];
    existingShootId?: string;
    runId?: string;
    jobId?: string;
    clock?: OperationClock;
  },
  deps: ExecuteOperationShootDeps = {}
): Promise<{
  shoot: IpPhotoShootEntity;
  shots: OperationShotPlanRecord[];
  generatedCount: number;
  reusedCount: number;
  failedCount: number;
  budgetExhausted: boolean;
  totalSettledUnits: number;
}> {
  const clock = params.clock || createSystemClock();
  const settings = deps.settingsOverride || getEffectiveSettings();
  const genFn = deps.generateImageFn || generateImageWithProvider;
  const planFn = deps.planPromptFn || planPhotoShootPrompt;
  const qaFn = deps.runQaFn || runPhotoShootVisionQa;

  const platform = getIpPlatformCardById(params.contentPlan.platformId);
  const aspectRatio: AspectRatio = platform?.defaultAspectRatio || '3:4';
  const resolvedRealism = resolvePhotoRealismSkill(undefined);
  const faceSlots = buildPhotoShootReferenceSlots({ persona: params.persona });
  const faceLockUrl = faceSlots.find((s) => s.kind === 'face_lock')?.imageUrl;

  const unitCost =
    deps.unitCostPerShot !== undefined
      ? deps.unitCostPerShot
      : resolveChannelUnitPrice(deps.channelId || 'default', 'image');

  const nowIso = clock.now().toISOString();
  const shootId = params.existingShootId || `shoot-op-${crypto.randomUUID().slice(0, 8)}`;

  // 确保 IpPhotoShootEntity 存在于现有 store 中（复用资产库与写真历史）
  mutateStore((s) => {
    if (!Array.isArray(s.photoShoots)) s.photoShoots = [];
    const hit = s.photoShoots.find((sh) => sh.id === shootId);
    if (!hit) {
      s.photoShoots.unshift({
        id: shootId,
        personaId: params.persona.id,
        personaName: params.persona.name,
        title: params.contentPlan.title,
        sceneId: 'autonomous',
        sceneName: params.contentPlan.pillar || '自主生活拍摄',
        platformId: params.contentPlan.platformId,
        platformName: platform?.name || params.contentPlan.platformId,
        aspectRatio,
        visualStyle: params.persona.profile.visualStyle,
        realismSkillId: resolvedRealism?.id,
        realismSkillName: resolvedRealism?.shortLabel,
        directorSummary: params.contentPlan.selectedReason || params.contentPlan.angle,
        plannedShotCount: params.shots.length,
        completedShotCount: 0,
        failedShotCount: 0,
        plannedShots: params.shots.map((sh) => ({
          id: sh.shotId,
          shotTitle: sh.shotTitle,
          shotType: PHOTOGRAPHY_METHOD_BY_ID.get(sh.methodId)?.label || sh.methodId,
          sceneDetail: sh.sceneDetail,
          poseAndMood: `${sh.action}${sh.expression ? ` · ${sh.expression}` : ''}`,
        })),
        candidates: [],
        generationStatus: 'generating',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
  }, deps.customStorePath);

  let generatedCount = 0;
  let reusedCount = 0;
  let failedCount = 0;
  let budgetExhausted = false;
  let totalSettledUnits = 0;

  for (const shot of params.shots) {
    // 断点续拍复用：已完成且已有 candidateId 的镜头绝不重拍、绝不重复扣费（T03）
    if (shot.status === 'generated' && shot.candidateId) {
      reusedCount++;
      continue;
    }

    const opKey = `shoot::${params.contentPlan.id}::${shot.shotId}::v${shot.reshootCount}`;
    const reservation = reserveBudget(db, billing, {
      ownerUserId: params.ownerUserId,
      personaId: params.persona.id,
      runId: params.runId ?? params.contentPlan.runId ?? undefined,
      jobId: params.jobId,
      postKey: params.contentPlan.id,
      operationKey: opKey,
      estimatedUnits: unitCost,
      timezone: params.profile.timezone,
      limits: params.profile.budget,
      note: `自主拍摄 ${params.contentPlan.title} · ${shot.shotTitle}`,
      clock,
      billingDateOverride: params.contentPlan.localDate,
    });

    if (!reservation.ok) {
      budgetExhausted = true;
      failedCount++;
      db.raw
        .prepare("UPDATE operation_shot_plans SET status = 'failed', shoot_id = ?, updated_at = ? WHERE id = ?")
        .run(shootId, clock.now().toISOString(), shot.id);
      break;
    }

    try {
      let prompt: string;
      let referenceUrls: string[] = [];
      let cropRightFaceUrls: Set<string> | undefined;

      if (!shot.requiresPerson) {
        // 无人画面独立路径：严禁附加人脸参考图
        prompt = buildNonPersonShotPrompt(shot, aspectRatio);
        referenceUrls = [];
      } else {
        const activeSlots = shot.requiresFaceLock ? faceSlots : [];
        referenceUrls = activeSlots.map((sl) => sl.imageUrl);
        const cropSet = new Set(activeSlots.filter((sl) => sl.cropRightFace).map((sl) => sl.imageUrl));
        cropRightFaceUrls = cropSet.size > 0 ? cropSet : undefined;

        const plannedPrompt = await planFn({
          persona: params.persona,
          platformId: params.contentPlan.platformId,
          aspectRatio,
          outfitNote: shot.outfit || undefined,
          customPromptNote: `[${PHOTOGRAPHY_METHOD_BY_ID.get(shot.methodId)?.label || shot.methodId}] ${shot.sceneDetail}；动作：${shot.action}；表情：${shot.expression}；景别：${shot.framing}；角度：${shot.angle}；光线：${shot.lighting}`,
          realismSkillId: resolvedRealism?.id,
          slots: activeSlots,
          settings,
        });
        prompt = plannedPrompt.imagePrompt;
      }

      const generated: GeneratedImageResult = await genFn({
        prompt,
        aspectRatio,
        referenceUrls,
        cropRightFaceUrls,
        inputFidelity: referenceUrls.length > 0 ? 'high' : undefined,
        quality: 'high',
        settings,
      });

      const candId = `cand-op-${crypto.randomUUID().slice(0, 8)}`;
      const candCreatedAt = clock.now().toISOString();

      // 执行视觉 QA（人物镜头带锁脸参考，无人镜头不带锁脸参考）
      let qaReview: VisionQaReview | undefined;
      if (settings.enableVisionQa) {
        try {
          qaReview = await qaFn({
            candidateImageUrl: generated.imageUrl,
            faceLockImageUrl: shot.requiresFaceLock ? faceLockUrl : undefined,
            sceneName: `${shot.shotTitle}｜${shot.sceneDetail}`,
            aspectRatio,
            visualStyle: params.persona.profile.visualStyle,
            realismSkillId: resolvedRealism?.id,
            settings,
          });
        } catch (err) {
          qaReview = {
            status: 'error',
            summary: `视觉质检不可用：${err instanceof Error ? err.message : '未知错误'}`,
            issues: [],
            checkedAt: candCreatedAt,
            rubricSource: 'ip-photo-qa',
          };
        }
      }

      const candidate: CandidateImage = {
        id: candId,
        imageUrl: generated.imageUrl,
        prompt,
        viewSpec: `${shot.framing} · ${shot.angle}`,
        aspectRatio,
        skillIdUsed: resolvedRealism?.id || 'autonomous-photo',
        skillHashSignature: '',
        modelLabel: generated.modelLabel || 'image-provider',
        referenceUrls,
        shotTitle: shot.shotTitle,
        shotType: PHOTOGRAPHY_METHOD_BY_ID.get(shot.methodId)?.label || shot.methodId,
        sceneDetail: shot.sceneDetail,
        qaReview,
        createdAt: candCreatedAt,
      };

      mutateStore((s) => {
        const sh = (s.photoShoots || []).find((x) => x.id === shootId);
        if (!sh) return;
        sh.candidates.push(candidate);
        sh.completedShotCount = sh.candidates.length;
        sh.updatedAt = candCreatedAt;
      }, deps.customStorePath);

      db.raw
        .prepare(
          `UPDATE operation_shot_plans
           SET status = 'generated', shoot_id = ?, candidate_id = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(shootId, candId, candCreatedAt, shot.id);

      const settled = settleReservation(db, billing, {
        operationKey: opKey,
        actualUnits: reservation.reservation.reservedUnits,
        clock,
      });
      if (settled.ok && !settled.alreadySettled) {
        totalSettledUnits += settled.reservation.actualUnits ?? 0;
      }

      generatedCount++;
    } catch (err) {
      failedCount++;
      releaseReservation(
        db,
        billing,
        opKey,
        err instanceof Error ? err.message : '单镜生图失败',
        clock
      );
      db.raw
        .prepare("UPDATE operation_shot_plans SET status = 'failed', shoot_id = ?, updated_at = ? WHERE id = ?")
        .run(shootId, clock.now().toISOString(), shot.id);
    }
  }

  let finalShoot: IpPhotoShootEntity | null = null;
  mutateStore((s) => {
    const sh = (s.photoShoots || []).find((x) => x.id === shootId);
    if (!sh) return;
    sh.completedShotCount = sh.candidates.length;
    sh.failedShotCount = failedCount;
    sh.generationStatus = sh.candidates.length > 0 ? 'ready' : 'error';
    if (sh.candidates.length === 0) {
      sh.generationError = budgetExhausted ? '预算不足未能出图' : '本组镜头均未成功出图';
    }
    sh.updatedAt = clock.now().toISOString();
    finalShoot = sh;
  }, deps.customStorePath);

  const refreshedShots = listShotPlansForContentPlan(
    db,
    params.ownerUserId,
    params.persona.id,
    params.contentPlan.id
  );

  return {
    shoot: finalShoot!,
    shots: refreshedShots,
    generatedCount,
    reusedCount,
    failedCount,
    budgetExhausted,
    totalSettledUnits,
  };
}
