import crypto from 'node:crypto';
import { Agent, Runner, tool } from '@openai/agents';
import { z } from 'zod';
import sharp from 'sharp';
import type {
  AspectRatio,
  GnmExpressionPriorKey,
  GnmIdentityPackEntity,
  GnmMultiviewAngleKey,
  GnmPhotogenicAngleProfile,
  PersonaEntity,
  PersonaVisualStyle,
  PhotoCampaignIdea,
  PhotoCampaignShotDraft,
  PhotoEditScope,
  PhotoRealismSkillMetadata,
  PhotoReferenceDna,
  PhotoReferenceFusionMode,
  PhotoShootAngleIntent,
  PhotoShootDirectorStrategy,
  PhotoShootShotPlan,
  PhotoShootShotPlanReference,
  ProviderSettings,
  VisionQaDimensionReport,
  VisionQaErrorCode,
  VisionQaIssue,
  VisionQaReview,
} from '../types.js';
import {
  createAgentsModelProvider,
  createOpenAiSdkClient,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import { loadImageUrlAsBuffer } from '../providers/imageProvider.js';
import {
  collectPhotoRealismQaRubrics,
  getIpPlatformCardById,
  getPhotoSceneTemplateById,
  getVisualStyleOverlayById,
  resolvePhotoRealismSkill,
  scanDiskOverlays,
  scanIpPlatformCards,
  scanPhotoSceneTemplates,
} from '../skills/skillRegistry.js';
import {
  buildPhotoRealismPromptSection,
  createPhotoRealismShelfTools,
} from './skillShelfTools.js';
import { resolvePersonaIpStrategy } from '../ip/ipStrategy.js';
import {
  formatBodyProfileSummary,
  hasConfiguredBodyProfile,
} from '../bodyProfile.js';

export interface PhotoShootReferenceSlot {
  index: number;
  kind:
    | 'face_lock'
    | 'face_angle_ref'
    | 'gnm_pose_prior'
    | 'pose_ref'
    | 'style_ref'
    | 'moodboard_ref'
    | 'outfit_look'
    | 'product';
  label: string;
  imageUrl: string;
  cropRightFace?: boolean;
}

export const MAX_PHOTO_SHOOT_REFERENCE_SLOTS = 6;

const SLOT_PRIORITY: Record<PhotoShootReferenceSlot['kind'], number> = {
  face_lock: 100,
  product: 90,
  pose_ref: 85,
  style_ref: 80,
  moodboard_ref: 78,
  outfit_look: 70,
  face_angle_ref: 60,
  gnm_pose_prior: 50,
};

/**
 * 保证参考图槽位总数永不超过上限（默认 6 张）且按确定性优先级裁剪与重编号 1..N。
 */
export function enforcePhotoShootSlotCap(
  slots: PhotoShootReferenceSlot[],
  maxSlots = MAX_PHOTO_SHOOT_REFERENCE_SLOTS
): PhotoShootReferenceSlot[] {
  const deduped: PhotoShootReferenceSlot[] = [];
  const seen = new Set<string>();
  for (const s of slots) {
    const clean = (s.imageUrl || '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    deduped.push({ ...s, imageUrl: clean });
  }
  if (deduped.length <= maxSlots) {
    return deduped.map((s, idx) => ({ ...s, index: idx + 1 }));
  }
  const ranked = deduped
    .map((slot, origIdx) => ({ slot, origIdx, prio: SLOT_PRIORITY[slot.kind] ?? 10 }))
    .sort((a, b) => b.prio - a.prio || a.origIdx - b.origIdx)
    .slice(0, maxSlots)
    .sort((a, b) => a.origIdx - b.origIdx)
    .map((x, idx) => ({ ...x.slot, index: idx + 1 }));
  return ranked;
}

const VALID_ANGLE_INTENTS = new Set<PhotoShootAngleIntent>([
  'front',
  'left_profile',
  'right_profile',
  'high_angle',
  'low_angle',
  'closeup_expression',
]);

const VALID_EXPR_PRIOR_KEYS = new Set<GnmExpressionPriorKey>([
  'natural_smile',
  'bright_laugh',
  'playful_wink',
  'shy_look_down',
  'cool_glance',
]);

export function normalizePhotoShootAngleIntent(raw: unknown): PhotoShootAngleIntent | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toLowerCase() as PhotoShootAngleIntent;
  return VALID_ANGLE_INTENTS.has(clean) ? clean : undefined;
}

export function normalizeGnmExpressionPriorKey(raw: unknown): GnmExpressionPriorKey | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toLowerCase() as GnmExpressionPriorKey;
  return VALID_EXPR_PRIOR_KEYS.has(clean) ? clean : undefined;
}

/**
 * 纯函数：从单镜文案/显式朝向推断头部朝向、景别（全身中景 vs 特写）与表情先验键。
 */
export function inferShotAngleAndFraming(shot: {
  shotTitle?: string;
  shotType?: string;
  sceneDetail?: string;
  poseAndMood?: string;
  angleIntent?: PhotoShootAngleIntent;
  expressionPreset?: GnmExpressionPriorKey;
}): {
  angleIntent: PhotoShootAngleIntent;
  isFullOrMidShot: boolean;
  isCloseUpShot: boolean;
  expressionPreset?: GnmExpressionPriorKey;
} {
  const combined = [shot.shotTitle, shot.shotType, shot.sceneDetail, shot.poseAndMood]
    .filter(Boolean)
    .join(' ');
  const lower = combined.toLowerCase();

  const explicitFullOrWide =
    /全身|远景|大环境|街角|街头行走|环境留白|中景|半身|过膝|坐姿|full[\s-]?body|wide[\s-]?shot|medium[\s-]?shot|environmental|street[\s-]?walk/i.test(
      combined
    );
  const explicitCloseUp =
    !explicitFullOrWide &&
    /特写|怼脸|大头|面部近景|五官特写|close[\s-]?up|headshot|tight\s+portrait/i.test(combined);

  let expressionPreset = normalizeGnmExpressionPriorKey(shot.expressionPreset);
  if (!expressionPreset) {
    if (/wink|眨眼|俏皮/i.test(combined)) expressionPreset = 'playful_wink';
    else if (/大笑|笑场|露齿|开怀/i.test(combined)) expressionPreset = 'bright_laugh';
    else if (/低头|避镜|看书|看手机|看杯|垂眸/i.test(combined)) expressionPreset = 'shy_look_down';
    else if (/清冷|回眸|冷感|微瞥/i.test(combined)) expressionPreset = 'cool_glance';
    else if (/浅笑|微笑|轻笑/i.test(combined)) expressionPreset = 'natural_smile';
  }

  let angleIntent = normalizePhotoShootAngleIntent(shot.angleIntent);
  if (!angleIntent) {
    if (explicitCloseUp) {
      angleIntent = 'closeup_expression';
    } else if (/回眸|回头|右脸|右侧|右转|right[\s-]?profile|look(?:ing)?\s+back/i.test(combined)) {
      angleIntent = 'right_profile';
    } else if (/侧颜|侧脸|左脸|左侧|侧身|left[\s-]?profile|side\s+profile/i.test(combined)) {
      angleIntent = 'left_profile';
    } else if (/俯拍|略俯|高机位|低头|high[\s-]?angle|overhead|from\s+above/i.test(combined)) {
      angleIntent = 'high_angle';
    } else if (/仰拍|低机位|微仰|low[\s-]?angle|from\s+below/i.test(combined)) {
      angleIntent = 'low_angle';
    } else if (lower.includes('wink') || lower.includes('大笑')) {
      angleIntent = explicitFullOrWide ? 'front' : 'closeup_expression';
    } else {
      angleIntent = 'front';
    }
  }

  const isCloseUpShot =
    !explicitFullOrWide && (explicitCloseUp || angleIntent === 'closeup_expression');
  const isFullOrMidShot = !isCloseUpShot;

  return {
    angleIntent,
    isFullOrMidShot,
    isCloseUpShot,
    expressionPreset,
  };
}

/**
 * 按单镜朝向与景别自动从角色本地离线 3D 骨相包路由最匹配参考图：
 * - 中景/全身/环境镜头：仅挂载 multiview/ 真人写实多角度底图（严禁挂载灰模，不伤构图）；
 * - 特写/大表情镜头：优先按需挂载本地 priors/ 轻量先验（保留 ≤6 上限）；
 * - 始终保持基础槽位 <Picture 1..baseLen> 编号不变，确保与导演输出标签 100% 兼容。
 */
export function attachPerShotGnmReferenceSlots(params: {
  baseSlots: PhotoShootReferenceSlot[];
  pack: GnmIdentityPackEntity | null;
  shot: {
    shotTitle?: string;
    shotType?: string;
    sceneDetail?: string;
    poseAndMood?: string;
    angleIntent?: PhotoShootAngleIntent;
    expressionPreset?: GnmExpressionPriorKey;
  };
  useGnm3dGuidance?: boolean;
}): {
  slots: PhotoShootReferenceSlot[];
  angleIntent: PhotoShootAngleIntent;
  attachedAngleRef: boolean;
  attachedExpressionPrior: boolean;
} {
  const inferred = inferShotAngleAndFraming(params.shot);
  const cappedBase = enforcePhotoShootSlotCap(params.baseSlots, MAX_PHOTO_SHOOT_REFERENCE_SLOTS);
  const { pack } = params;

  if (params.useGnm3dGuidance === false || !pack || pack.status !== 'ready') {
    return {
      slots: cappedBase,
      angleIntent: inferred.angleIntent,
      attachedAngleRef: false,
      attachedExpressionPrior: false,
    };
  }

  const nextSlots = [...cappedBase];
  const existingUrls = new Set(nextSlots.map((s) => s.imageUrl));
  let attachedAngleRef = false;
  let attachedExpressionPrior = false;

  // 1. 特写/大表情镜头：在有空余槽位时按需挂载本地 priors/ 轻量先验（绝不应用于全身/中景）
  if (inferred.isCloseUpShot && inferred.expressionPreset && nextSlots.length < MAX_PHOTO_SHOOT_REFERENCE_SLOTS) {
    const matchedPrior = pack.priors.find((p) => p.presetKey === inferred.expressionPreset);
    if (matchedPrior && matchedPrior.clayUrl && !existingUrls.has(matchedPrior.clayUrl)) {
      existingUrls.add(matchedPrior.clayUrl);
      nextSlots.push({
        index: nextSlots.length + 1,
        kind: 'gnm_pose_prior',
        label: `本地 3D 特写头姿与表情先验（${matchedPrior.label}，仅提供头部三维角度与微表情结构，严禁带入灰模材质）`,
        imageUrl: matchedPrior.clayUrl,
      });
      attachedExpressionPrior = true;
      if (
        matchedPrior.depthUrl &&
        !existingUrls.has(matchedPrior.depthUrl) &&
        nextSlots.length < MAX_PHOTO_SHOOT_REFERENCE_SLOTS
      ) {
        existingUrls.add(matchedPrior.depthUrl);
        nextSlots.push({
          index: nextSlots.length + 1,
          kind: 'gnm_pose_prior',
          label: `本地 3D 特写深度结构先验（${matchedPrior.label}，辅助面部立体层次）`,
          imageUrl: matchedPrior.depthUrl,
        });
      }
    }
  }

  // 2. 中景/全身/侧颜/俯仰镜头（或特写未命中先验时）：路由本地 multiview/ 真人写实多角度底图
  const targetMultiviewKey: GnmMultiviewAngleKey | null =
    inferred.angleIntent === 'left_profile' ||
    inferred.angleIntent === 'right_profile' ||
    inferred.angleIntent === 'high_angle' ||
    inferred.angleIntent === 'low_angle'
      ? inferred.angleIntent
      : null;

  if (
    !attachedExpressionPrior &&
    targetMultiviewKey &&
    nextSlots.length < MAX_PHOTO_SHOOT_REFERENCE_SLOTS
  ) {
    const matchedMv = pack.multiview.find((m) => m.angleKey === targetMultiviewKey);
    if (matchedMv && matchedMv.realisticImageUrl && !existingUrls.has(matchedMv.realisticImageUrl)) {
      existingUrls.add(matchedMv.realisticImageUrl);
      nextSlots.push({
        index: nextSlots.length + 1,
        kind: 'face_angle_ref',
        label: `${pack.personaName} 本地预制多角度写实底图（${matchedMv.label}，协同锚定该角度的侧脸/俯仰骨相与下颌线）`,
        imageUrl: matchedMv.realisticImageUrl,
      });
      attachedAngleRef = true;
    }
  }

  return {
    slots: enforcePhotoShootSlotCap(nextSlots, MAX_PHOTO_SHOOT_REFERENCE_SLOTS),
    angleIntent: inferred.angleIntent,
    attachedAngleRef,
    attachedExpressionPrior,
  };
}

export function normalizePhotoReferenceFusionMode(
  raw: unknown
): PhotoReferenceFusionMode {
  return raw === 'close_vibe' ? 'close_vibe' : 'original';
}

export function resolvePhotoShootDirectorStrategy(
  explicit?: PhotoShootDirectorStrategy | string,
  envValue: string | undefined = process.env.PHOTO_SHOOT_DIRECTOR_STRATEGY
): PhotoShootDirectorStrategy {
  const cleanExplicit = typeof explicit === 'string' ? explicit.trim().toLowerCase() : '';
  if (cleanExplicit === 'structured_plan') return 'structured_plan';
  if (cleanExplicit === 'legacy') return 'legacy';
  const cleanEnv = typeof envValue === 'string' ? envValue.trim().toLowerCase() : '';
  return cleanEnv === 'structured_plan' ? 'structured_plan' : 'legacy';
}

const shotPlanRefSchema = z.object({
  tag: z.string().trim().min(1),
  kind: z.enum([
    'face_lock',
    'face_angle_ref',
    'gnm_pose_prior',
    'pose_ref',
    'style_ref',
    'moodboard_ref',
    'outfit_look',
    'product',
  ]),
  role: z.string().trim().optional(),
});

const rawShotPlanSchema = z.object({
  framing: z.string().trim().min(1).max(60).optional(),
  cameraPosition: z.string().trim().min(1).max(160).optional(),
  gazeTarget: z.string().trim().min(1).max(160).optional(),
  contact: z.string().trim().min(1).max(200).optional(),
  lightEvidence: z.array(z.string().trim().min(1).max(160)).max(6).optional(),
  focus: z.string().trim().min(1).max(160).optional(),
  subjectCount: z.number().int().min(1).max(20).optional(),
  allowTextOnProduct: z.boolean().optional(),
  references: z.array(shotPlanRefSchema).max(8).optional(),
});

function buildCanonicalSlotReferences(
  slots: PhotoShootReferenceSlot[]
): PhotoShootShotPlanReference[] {
  return slots.map((s) => ({
    tag: `<Picture ${s.index}>`,
    kind: s.kind,
  }));
}

/**
 * 校验并对齐导演输出的可选结构化拍摄计划：
 * - 缺少 shotPlan 字段时返回 undefined（向后兼容旧输出）；
 * - 用实际 slots 严格校验 references 的 tag 与 kind；
 * - 禁止凭空补图号，禁止无锁脸图时借用氛围图身份；发现引用冲突时按实际槽位重建分工并记录说明。
 */
export function parseAndValidateShotPlan(
  rawPlan: unknown,
  slots: PhotoShootReferenceSlot[]
): PhotoShootShotPlan | undefined {
  if (!rawPlan || typeof rawPlan !== 'object') return undefined;
  const parsed = rawShotPlanSchema.safeParse(rawPlan);
  if (!parsed.success) return undefined;

  const data = parsed.data;
  const hasVisibleField = Boolean(
    data.framing ||
      data.cameraPosition ||
      data.gazeTarget ||
      data.contact ||
      (data.lightEvidence && data.lightEvidence.length > 0) ||
      data.focus ||
      data.subjectCount !== undefined ||
      data.allowTextOnProduct !== undefined ||
      (data.references && data.references.length > 0)
  );
  if (!hasVisibleField) return undefined;

  const canonicalRefs = buildCanonicalSlotReferences(slots);
  const slotByTag = new Map(slots.map((s) => [`<Picture ${s.index}>`, s]));
  const hasFaceLockSlot = slots.some((s) => s.kind === 'face_lock');
  const conflictReasons: string[] = [];

  if (!data.references || data.references.length === 0) {
    if (canonicalRefs.length > 0) {
      conflictReasons.push('计划未声明参考图分工，已按实际槽位补齐');
    }
  } else {
    const seenTags = new Set<string>();
    for (const ref of data.references) {
      const normalizedTag = ref.tag.replace(/\s+/g, ' ').trim();
      const matched = slotByTag.get(normalizedTag);
      if (!matched) {
        conflictReasons.push(`引用了不存在的槽位 ${normalizedTag}`);
        continue;
      }
      if (ref.kind === 'face_lock' && !hasFaceLockSlot) {
        conflictReasons.push('当前无锁脸图，已禁止从其他参考图借用身份');
        continue;
      }
      if (matched.kind !== ref.kind) {
        conflictReasons.push(`${normalizedTag} 实际为 ${matched.kind}，非 ${ref.kind}`);
        continue;
      }
      seenTags.add(normalizedTag);
    }
    if (seenTags.size !== canonicalRefs.length) {
      conflictReasons.push('计划槽位与实际挂载数量不一致，已按实际槽位重建分工');
    }
  }

  return {
    framing: data.framing,
    cameraPosition: data.cameraPosition,
    gazeTarget: data.gazeTarget,
    contact: data.contact,
    lightEvidence:
      data.lightEvidence && data.lightEvidence.length > 0 ? data.lightEvidence : undefined,
    focus: data.focus,
    subjectCount: data.subjectCount,
    allowTextOnProduct: data.allowTextOnProduct,
    references: canonicalRefs,
    referenceReconciled: conflictReasons.length > 0 ? true : undefined,
    referenceConflictNote: conflictReasons.length > 0 ? conflictReasons.join('；') : undefined,
  };
}

/**
 * 检查提示词中引用的 `<Picture N>` 是否越界（不做全局字符串替换，防止误伤用户原文）。
 */
export function validatePromptReferenceTagsAgainstSlots(
  imagePrompt: string,
  slots: PhotoShootReferenceSlot[]
): {
  valid: boolean;
  invalidTags: string[];
  referencedIndices: number[];
  slotCount: number;
} {
  const matches = Array.from(imagePrompt.matchAll(/<Picture\s+(\d+)>/gi));
  const referencedIndices: number[] = [];
  const invalidTags: string[] = [];
  for (const m of matches) {
    const n = Number(m[1]);
    if (!Number.isFinite(n)) continue;
    referencedIndices.push(n);
    if (n < 1 || n > slots.length) {
      invalidTags.push(m[0]);
    }
  }
  return {
    valid: invalidTags.length === 0,
    invalidTags,
    referencedIndices,
    slotCount: slots.length,
  };
}

export interface PhotoShootPlanResult {
  directorSummary: string;
  imagePrompt: string;
  shotPlan?: PhotoShootShotPlan;
  angleIntent?: PhotoShootAngleIntent;
  expressionPreset?: GnmExpressionPriorKey;
  readRealismReferences?: string[];
}

export interface MultiShotPlannedItem {
  id: string;
  shotTitle: string;
  shotType: string;
  sceneDetail: string;
  poseAndMood: string;
  imagePrompt: string;
  shotPlan?: PhotoShootShotPlan;
  angleIntent?: PhotoShootAngleIntent;
  expressionPreset?: GnmExpressionPriorKey;
}

export interface MultiShotPhotoPlanResult {
  seriesTitle: string;
  directorSummary: string;
  shots: MultiShotPlannedItem[];
}

export interface PhotoCampaignPlanOutput {
  batchTheme: string;
  campaigns: PhotoCampaignIdea[];
  trace: {
    loadedOverlays: string[];
    readPlatformCards: string[];
    readSceneRefs: string[];
  };
}

const VALID_PHOTO_RATIOS = new Set<AspectRatio>(['16:9', '3:4', '4:3', '9:16', '1:1']);

function coerceAspectRatio(raw: unknown, fallback: AspectRatio = '9:16'): AspectRatio {
  return typeof raw === 'string' && VALID_PHOTO_RATIOS.has(raw as AspectRatio)
    ? (raw as AspectRatio)
    : fallback;
}

/**
 * 按确定性槽位顺序装配场景写真参考图：
 * - <Picture 1>：人物锁脸母版（最高优先级，仅提供五官骨相与年龄气质）
 * - <Picture 2>（可选）：平台实拍氛围参考图（仅提取真实光线/色温/镜头/空气感，重构全新照片）
 * - <Picture 2/3>（可选）：用户指定的衣橱/造型参考图（仅提供穿搭款式与发色线索）
 * - <Picture 2/3/4>（可选）：用户上传的同框商品/道具图
 */
export function buildPhotoShootReferenceSlots(params: {
  persona: PersonaEntity;
  poseRefImageUrl?: string;
  poseRefTitle?: string;
  poseRefDescription?: string;
  styleReferenceImageUrl?: string;
  extraStyleReferenceUrls?: string[];
  styleReferenceMode?: PhotoReferenceFusionMode;
  outfitVariantId?: string;
  productImageUrl?: string;
  productName?: string;
}): PhotoShootReferenceSlot[] {
  const slots: PhotoShootReferenceSlot[] = [];
  const seenUrls = new Set<string>();

  const faceVariant =
    params.persona.variants.find(
      (v) => v.id === params.persona.faceLockVariantId || v.isFaceLockMaster
    ) || null;
  const faceUrl = (
    faceVariant?.committedImageUrl ||
    faceVariant?.candidates[0]?.imageUrl ||
    params.persona.coverImageUrl ||
    ''
  ).trim();

  if (faceUrl) {
    seenUrls.add(faceUrl);
    slots.push({
      index: slots.length + 1,
      kind: 'face_lock',
      label: `${params.persona.name} 锁脸母版（唯一面部骨相与身份锚点）`,
      imageUrl: faceUrl,
      cropRightFace: Boolean(faceVariant && !faceVariant.isFaceLockMaster),
    });
  }

  const cleanPoseRefUrl = (params.poseRefImageUrl || '').trim();
  if (cleanPoseRefUrl && !seenUrls.has(cleanPoseRefUrl)) {
    seenUrls.add(cleanPoseRefUrl);
    const titlePart = params.poseRefTitle ? `「${params.poseRefTitle}」` : '';
    const descPart = params.poseRefDescription ? `：${params.poseRefDescription.slice(0, 120)}` : '';
    slots.push({
      index: slots.length + 1,
      kind: 'pose_ref',
      label: `白底无脸姿势参考图${titlePart}（仅严格复刻肢体骨架、四肢角度、手势落点与机位视角，严禁保留灰模质感、无脸特征或纯白背景${descPart}）`,
      imageUrl: cleanPoseRefUrl,
    });
  }

  const cleanStyleRefUrl = (params.styleReferenceImageUrl || '').trim();
  if (cleanStyleRefUrl && !seenUrls.has(cleanStyleRefUrl)) {
    seenUrls.add(cleanStyleRefUrl);
    const mode = normalizePhotoReferenceFusionMode(params.styleReferenceMode);
    slots.push({
      index: slots.length + 1,
      kind: 'style_ref',
      label:
        mode === 'close_vibe'
          ? '实拍氛围参考图（贴近氛围模式：继承光线方向、镜头质感、色温与构图节奏，主体替换为数字人并微调细节，严禁原图换脸或带入水印）'
          : '实拍氛围参考图（原创重构模式：仅提取真实光线、色温影调、镜头透视与松弛空气感，重新生成新穿搭与新构图，严禁照搬原人物或水印）',
      imageUrl: cleanStyleRefUrl,
    });
  }

  if (Array.isArray(params.extraStyleReferenceUrls) && params.extraStyleReferenceUrls.length > 0) {
    let moodboardCount = 0;
    for (const rawUrl of params.extraStyleReferenceUrls) {
      if (moodboardCount >= 2) break;
      const cleanExtra = typeof rawUrl === 'string' ? rawUrl.trim() : '';
      if (!cleanExtra || seenUrls.has(cleanExtra)) continue;
      seenUrls.add(cleanExtra);
      moodboardCount += 1;
      slots.push({
        index: slots.length + 1,
        kind: 'moodboard_ref',
        label: `情绪板补充参考图 ${moodboardCount}（抽取光影色温、穿搭松弛感或空间构图层次与主参考图有机融合，严禁拼贴或借用原图人脸与水印）`,
        imageUrl: cleanExtra,
      });
    }
  }

  if (params.outfitVariantId) {
    const outfitVar = params.persona.variants.find((v) => v.id === params.outfitVariantId);
    const outfitUrl = (
      outfitVar?.committedImageUrl ||
      outfitVar?.candidates[0]?.imageUrl ||
      ''
    ).trim();
    if (outfitUrl && !seenUrls.has(outfitUrl)) {
      seenUrls.add(outfitUrl);
      slots.push({
        index: slots.length + 1,
        kind: 'outfit_look',
        label: `穿搭造型参考（${outfitVar?.variantLabel || '衣橱造型'}，仅取服装与发色，不取影棚底色与分栏）`,
        imageUrl: outfitUrl,
      });
    }
  }

  const cleanProductUrl = (params.productImageUrl || '').trim();
  if (cleanProductUrl && !seenUrls.has(cleanProductUrl)) {
    seenUrls.add(cleanProductUrl);
    slots.push({
      index: slots.length + 1,
      kind: 'product',
      label: `同框商品 / 道具（${(params.productName || '').trim() || '实物产品'}，需自然手持或置桌融入真实光影）`,
      imageUrl: cleanProductUrl,
    });
  }

  return slots;
}

/**
 * 渐进式披露上下文构建器（纯函数，便于单测）：
 * 仅加载当前命中的 1 份场景 .md + 1 份目标平台 .md + 1 份画风 .md + photo-shoot 阶段 generation Overlays，
 * 绝不把全量无关场景或平台塞入 Prompt。
 */
export function buildPhotoShootDirectorContext(params: {
  persona: PersonaEntity;
  sceneId?: string;
  platformId?: string;
  aspectRatio: AspectRatio;
  campaignTitle?: string;
  sceneSetting?: string;
  lightingMood?: string;
  shotBrief?: PhotoCampaignShotDraft;
  outfitNote?: string;
  customPromptNote?: string;
  realismSkillId?: string;
  directorStrategy?: PhotoShootDirectorStrategy;
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceDna?: PhotoReferenceDna | null;
  storylineMode?: boolean;
  gnmAngleProfile?: GnmPhotogenicAngleProfile | null;
  candidStoryMode?: boolean;
  availableMultiviewAngles?: string[];
  slots: PhotoShootReferenceSlot[];
  sceneDir?: string;
  platformDir?: string;
  overlayDir?: string;
  styleOverlayDir?: string;
  realismSkillDir?: string;
}): {
  instructions: string;
  input: string;
  loadedOverlays: string[];
  sceneName: string;
  platformName?: string;
  realismSkillId?: string;
  realismSkillName?: string;
  realismSkill: PhotoRealismSkillMetadata | null;
  directorStrategy: PhotoShootDirectorStrategy;
} {
  const hasMoodboardRefs = params.slots.some((s) => s.kind === 'moodboard_ref');
  const hasPoseRef = params.slots.some((s) => s.kind === 'pose_ref');
  const hasStyleRef = params.slots.some((s) => s.kind === 'style_ref') || hasMoodboardRefs;
  const hasGnmSlots = params.slots.some(
    (s) => s.kind === 'face_angle_ref' || s.kind === 'gnm_pose_prior'
  );
  const directorStrategy = resolvePhotoShootDirectorStrategy(params.directorStrategy);
  const scopes = ['generation'];
  if (hasPoseRef) scopes.push('pose-guidance');
  if (hasStyleRef) scopes.push('reference-fusion');
  if (hasMoodboardRefs) scopes.push('moodboard');
  if (params.storylineMode) scopes.push('storyline');
  if (directorStrategy === 'structured_plan') scopes.push('shot-plan');
  if (params.gnmAngleProfile || params.candidStoryMode || hasGnmSlots) {
    scopes.push('gnm-guidance');
  }
  const overlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes,
    overlayDir: params.overlayDir,
  });
  const scene = params.sceneId
    ? getPhotoSceneTemplateById(params.sceneId, params.sceneDir)
    : null;
  const platform = params.platformId
    ? getIpPlatformCardById(params.platformId, params.platformDir)
    : null;
  const style = getVisualStyleOverlayById(
    params.persona.profile.visualStyle?.presetId,
    params.styleOverlayDir
  );
  const isRealisticStyle = !style || style.category === 'realistic';
  const realismSkill = isRealisticStyle
    ? resolvePhotoRealismSkill(params.realismSkillId, params.realismSkillDir, params.overlayDir)
    : null;

  const sections: string[] = [];
  for (const ov of overlays) {
    sections.push(`## ${ov.name}\n${ov.content}`);
  }
  if (realismSkill) {
    sections.push(buildPhotoRealismPromptSection(realismSkill));
  }
  if (scene) {
    sections.push(`## 当前选定场景模板：${scene.name}（${scene.id}）\n${scene.directorNotes}`);
  }
  if (platform) {
    sections.push(
      `## 当前目标平台定位卡：${platform.name}（默认画幅 ${platform.defaultAspectRatio}）\n${platform.content}`
    );
  }
  if (style && style.category !== 'realistic') {
    sections.push(`## 当前 IP 视觉画风（${style.name}）\n${style.content}`);
  }

  const strategy = resolvePersonaIpStrategy(params.persona, { platformDir: params.platformDir });
  const p = params.persona.profile;
  const bodyProfileSummary = hasConfiguredBodyProfile(p.bodyProfile)
    ? formatBodyProfileSummary(p.bodyProfile, p.gender)
    : '';
  const bodyOverlays = bodyProfileSummary
    ? scanDiskOverlays({
        stage: 'character',
        scopes: ['body_profile'],
        overlayDir: params.overlayDir,
      })
    : [];
  for (const ov of bodyOverlays) {
    sections.push(`## ${ov.name}\n${ov.content}`);
  }
  const inputPayload = {
    ipName: params.persona.name,
    identitySource: strategy.identitySource,
    niche: strategy.niche || undefined,
    aspectRatio: params.aspectRatio,
    scene: scene ? { id: scene.id, name: scene.name, tagline: scene.tagline } : { id: 'custom', name: '自定义场景' },
    platform: platform ? { id: platform.id, name: platform.name } : undefined,
    campaignTitle: (params.campaignTitle || '').trim() || undefined,
    sceneSetting: (params.sceneSetting || '').trim() || undefined,
    lightingMood: (params.lightingMood || '').trim() || undefined,
    shotBrief: params.shotBrief
      ? {
          shotTitle: params.shotBrief.shotTitle,
          shotType: params.shotBrief.shotType,
          sceneDetail: params.shotBrief.sceneDetail,
          poseAndMood: params.shotBrief.poseAndMood,
        }
      : undefined,
    personaProfile: {
      gender: p.gender,
      ageAndIdentity: p.ageAndIdentity,
      archetype: p.archetype,
      temperamentAndAppeal: p.temperamentAndAppeal,
      facialAndBodyAnchor: p.facialAndBodyAnchor,
      bodyProfileSummary: bodyProfileSummary || undefined,
      hairstyleSummary: p.hairstyleSummary,
      outfitSummary: p.outfitSummary,
      colorPaletteNotes: p.colorPaletteNotes,
    },
    outfitNote: (params.outfitNote || '').trim() || undefined,
    customPromptNote: (params.customPromptNote || '').trim() || undefined,
    styleReferenceFusion: hasStyleRef
      ? {
          mode: normalizePhotoReferenceFusionMode(params.styleReferenceMode),
          dna: params.styleReferenceDna || undefined,
          moodboardCount: hasMoodboardRefs
            ? params.slots.filter((s) => s.kind === 'style_ref' || s.kind === 'moodboard_ref')
                .length
            : undefined,
        }
      : undefined,
    storylineMode: params.storylineMode || undefined,
    gnmAngleProfile: params.gnmAngleProfile || undefined,
    candidStoryMode: params.candidStoryMode || undefined,
    availableMultiviewAngles:
      params.availableMultiviewAngles && params.availableMultiviewAngles.length > 0
        ? params.availableMultiviewAngles
        : undefined,
    referenceSlots: params.slots.map((s) => ({
      tag: `<Picture ${s.index}>`,
      kind: s.kind,
      role: s.label,
    })),
  };

  return {
    instructions: sections.join('\n\n'),
    input: JSON.stringify(inputPayload, null, 2),
    loadedOverlays: [
      ...overlays.map((o) => o.id),
      ...bodyOverlays.map((o) => o.id),
      ...(realismSkill ? [`realism:${realismSkill.id}`] : []),
    ],
    sceneName: (params.campaignTitle || '').trim() || scene?.name || '自定义场景',
    platformName: platform?.name,
    realismSkillId: realismSkill?.id,
    realismSkillName: realismSkill?.shortLabel,
    realismSkill,
    directorStrategy,
  };
}

export async function planPhotoShootPrompt(params: {
  persona: PersonaEntity;
  sceneId?: string;
  platformId?: string;
  aspectRatio: AspectRatio;
  campaignTitle?: string;
  sceneSetting?: string;
  lightingMood?: string;
  shotBrief?: PhotoCampaignShotDraft;
  outfitNote?: string;
  customPromptNote?: string;
  realismSkillId?: string;
  directorStrategy?: PhotoShootDirectorStrategy;
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceDna?: PhotoReferenceDna | null;
  storylineMode?: boolean;
  gnmAngleProfile?: GnmPhotogenicAngleProfile | null;
  candidStoryMode?: boolean;
  availableMultiviewAngles?: string[];
  slots: PhotoShootReferenceSlot[];
  settings: ProviderSettings;
  signal?: AbortSignal;
}): Promise<PhotoShootPlanResult> {
  const ctx = buildPhotoShootDirectorContext({
    persona: params.persona,
    sceneId: params.sceneId,
    platformId: params.platformId,
    aspectRatio: params.aspectRatio,
    campaignTitle: params.campaignTitle,
    sceneSetting: params.sceneSetting,
    lightingMood: params.lightingMood,
    shotBrief: params.shotBrief,
    outfitNote: params.outfitNote,
    customPromptNote: params.customPromptNote,
    realismSkillId: params.realismSkillId,
    directorStrategy: params.directorStrategy,
    styleReferenceMode: params.styleReferenceMode,
    styleReferenceDna: params.styleReferenceDna,
    storylineMode: params.storylineMode,
    gnmAngleProfile: params.gnmAngleProfile,
    candidStoryMode: params.candidStoryMode,
    availableMultiviewAngles: params.availableMultiviewAngles,
    slots: params.slots,
  });

  const realismShelf = createPhotoRealismShelfTools(ctx.realismSkill);
  const { modelProvider, channel } = createAgentsModelProvider(params.settings, params.signal);
  const agent = new Agent({
    name: 'PhotoShootDirectorAgent',
    instructions: ctx.instructions,
    tools: realismShelf.tools,
  });
  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-PhotoShootDirector',
  });

  const maxTurns = realismShelf.tools.length > 0 ? 6 : 3;
  const result = await runner.run(agent, ctx.input, { maxTurns });
  const raw =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');
  const parsed = tryParseJsonFromLlm<Partial<PhotoShootPlanResult> & { shotPlan?: unknown }>(raw);

  if (!parsed?.imagePrompt || !parsed.imagePrompt.trim()) {
    throw new Error('场景写真摄影方案生成失败，请稍后重试');
  }

  const shotPlan = parseAndValidateShotPlan(parsed.shotPlan, params.slots);

  return {
    directorSummary:
      (parsed.directorSummary || '').trim() ||
      `${ctx.sceneName}${ctx.platformName ? ` · ${ctx.platformName}` : ''}（${params.aspectRatio}）`,
    imagePrompt: parsed.imagePrompt.trim(),
    shotPlan,
    angleIntent:
      normalizePhotoShootAngleIntent(parsed.angleIntent) || params.shotBrief?.angleIntent,
    expressionPreset:
      normalizeGnmExpressionPriorKey(parsed.expressionPreset) ||
      params.shotBrief?.expressionPreset,
    readRealismReferences:
      realismShelf.trace.readReferences.length > 0
        ? realismShelf.trace.readReferences
        : undefined,
  };
}

/**
 * 视觉运营策划总监上下文构建器（纯函数，便于单测）：
 * - 仅加载 photo-shoot/campaign-plan 规范 .md；
 * - 平台卡与经典场景库仅放精简目录摘要，正文由 Agent 调用工具按需翻阅（渐进式披露）。
 */
export function buildPhotoCampaignPlannerContext(params: {
  persona: PersonaEntity;
  platformId?: string;
  directionHint?: string;
  campaignCount: number;
  shotsPerCampaign: number;
  recentShootTitles?: string[];
  platformDir?: string;
  sceneDir?: string;
  overlayDir?: string;
  styleOverlayDir?: string;
}): {
  instructions: string;
  input: string;
  loadedOverlays: string[];
  candidatePlatformIds: string[];
  candidateSceneIds: string[];
  targetPlatformName?: string;
  defaultAspectRatio: AspectRatio;
} {
  const overlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['campaign-plan'],
    overlayDir: params.overlayDir,
  });
  const allPlatforms = scanIpPlatformCards(params.platformDir);
  const allScenes = scanPhotoSceneTemplates(params.sceneDir);
  const targetPlatform = params.platformId
    ? allPlatforms.find((p) => p.id === params.platformId) || null
    : null;
  const style = getVisualStyleOverlayById(
    params.persona.profile.visualStyle?.presetId,
    params.styleOverlayDir
  );

  const strategy = resolvePersonaIpStrategy(params.persona, { platformDir: params.platformDir });
  const focusPlatformIds = targetPlatform
    ? [targetPlatform.id]
    : strategy.primaryPlatforms.filter((id) => allPlatforms.some((p) => p.id === id));
  const candidatePlatforms =
    focusPlatformIds.length > 0
      ? allPlatforms.filter((p) => focusPlatformIds.includes(p.id))
      : allPlatforms;

  const platformCatalog = candidatePlatforms
    .map((c) => `- \`${c.id}\`｜${c.name}｜默认画幅 ${c.defaultAspectRatio}｜${c.tagline}`)
    .join('\n');
  const sceneCatalog = allScenes
    .map((s) => `- \`${s.id}\`｜${s.name}（${s.category}）｜${s.tagline}`)
    .join('\n');

  const sections: string[] = overlays.map((ov) => `## ${ov.name}\n${ov.content}`);
  if (platformCatalog) {
    sections.push(
      `## 可翻阅的平台定位卡目录（需要某平台详细画幅与调性规范时调用 read_platform_card）\n${platformCatalog}`
    );
  }
  if (sceneCatalog) {
    sections.push(
      `## 可选布光与美学参考种子目录（仅作质感启发，严禁局限于此；按需调用 read_scene_reference）\n${sceneCatalog}`
    );
  }
  if (style && style.category !== 'realistic') {
    sections.push(`## 当前 IP 视觉画风（${style.name}）\n${style.content}`);
  }

  const p = params.persona.profile;
  const outfitLabels = params.persona.variants
    .filter((v) => !v.isFaceLockMaster)
    .map((v) => v.variantLabel)
    .filter(Boolean)
    .slice(0, 8);

  const inputPayload = {
    ipName: params.persona.name,
    tagline: params.persona.tagline,
    roleBadge: params.persona.roleBadge,
    ipStrategy: {
      identitySource: strategy.identitySource,
      bioOneLiner: strategy.bioOneLiner,
      niche: strategy.niche,
      targetAudience: strategy.targetAudience,
      voiceTone: strategy.voiceTone,
      contentPillars: strategy.contentPillars,
      primaryPlatforms: strategy.primaryPlatforms,
      forbiddenWords: strategy.forbiddenWords,
    },
    personaProfile: {
      gender: p.gender,
      ageAndIdentity: p.ageAndIdentity,
      archetype: p.archetype,
      personalityAndTension: p.personalityAndTension,
      temperamentAndAppeal: p.temperamentAndAppeal,
      hairstyleSummary: p.hairstyleSummary,
      outfitSummary: p.outfitSummary,
      colorPaletteNotes: p.colorPaletteNotes,
      tags: p.tags,
    },
    wardrobeLabels: outfitLabels,
    targetPlatform: targetPlatform
      ? {
          id: targetPlatform.id,
          name: targetPlatform.name,
          defaultAspectRatio: targetPlatform.defaultAspectRatio,
        }
      : undefined,
    directionHint: (params.directionHint || '').trim().slice(0, 300) || undefined,
    campaignCount: params.campaignCount,
    shotsPerCampaign: params.shotsPerCampaign,
    recentShootTitles: (params.recentShootTitles || []).slice(0, 15),
  };

  const primaryPlatRatio = targetPlatform?.defaultAspectRatio || candidatePlatforms[0]?.defaultAspectRatio;
  const defaultAspectRatio: AspectRatio =
    primaryPlatRatio === '16:9' || primaryPlatRatio === '4:3' ? primaryPlatRatio : '9:16';

  return {
    instructions: sections.join('\n\n'),
    input: JSON.stringify(inputPayload, null, 2),
    loadedOverlays: overlays.map((o) => o.id),
    candidatePlatformIds: candidatePlatforms.map((c) => c.id),
    candidateSceneIds: allScenes.map((s) => s.id),
    targetPlatformName: targetPlatform?.name,
    defaultAspectRatio,
  };
}

interface RawCampaignShot {
  shotTitle?: string;
  shotType?: string;
  sceneDetail?: string;
  poseAndMood?: string;
}

interface RawCampaignItem {
  title?: string;
  categoryLabel?: string;
  hookReason?: string;
  sceneSetting?: string;
  outfitSuggestion?: string;
  lightingMood?: string;
  recommendedAspectRatio?: string;
  shots?: RawCampaignShot[];
}

interface RawCampaignBatch {
  batchTheme?: string;
  campaigns?: RawCampaignItem[];
}

export async function planPhotoCampaignIdeas(params: {
  persona: PersonaEntity;
  platformId?: string;
  directionHint?: string;
  campaignCount?: number;
  shotsPerCampaign?: number;
  recentShootTitles?: string[];
  settings: ProviderSettings;
  signal?: AbortSignal;
}): Promise<PhotoCampaignPlanOutput> {
  const campaignCount = Math.max(3, Math.min(6, Math.round(params.campaignCount || 5)));
  const shotsPerCampaign = Math.max(2, Math.min(6, Math.round(params.shotsPerCampaign || 4)));
  const ctx = buildPhotoCampaignPlannerContext({
    persona: params.persona,
    platformId: params.platformId,
    directionHint: params.directionHint,
    campaignCount,
    shotsPerCampaign,
    recentShootTitles: params.recentShootTitles,
  });

  const trace = {
    loadedOverlays: ctx.loadedOverlays,
    readPlatformCards: [] as string[],
    readSceneRefs: [] as string[],
  };

  const readPlatformCardTool = tool({
    name: 'read_platform_card',
    description: '按需读取目标平台定位卡的画幅、视觉构图留白与内容调性规范。',
    parameters: z.object({
      platformId: z.string().describe('平台定位卡 id，必须来自目录清单'),
    }),
    execute: async ({ platformId }) => {
      if (!ctx.candidatePlatformIds.includes(platformId)) {
        return `平台 "${platformId}" 不在可读目录内。可读：${ctx.candidatePlatformIds.join(', ')}`;
      }
      const card = getIpPlatformCardById(platformId);
      if (!card) return `未找到平台 "${platformId}"`;
      if (!trace.readPlatformCards.includes(card.id)) trace.readPlatformCards.push(card.id);
      return `# ${card.name}（${card.id}）\n${card.content}`;
    },
  });

  const readSceneRefTool = tool({
    name: 'read_scene_reference',
    description: '可选：按需查阅 1 份经典实拍场景模板的布光与镜头质感参考（不要直接照搬标题）。',
    parameters: z.object({
      sceneId: z.string().describe('场景参考 id，必须来自目录清单'),
    }),
    execute: async ({ sceneId }) => {
      if (!ctx.candidateSceneIds.includes(sceneId)) {
        return `场景 "${sceneId}" 不在可读目录内。可读：${ctx.candidateSceneIds.join(', ')}`;
      }
      const sc = getPhotoSceneTemplateById(sceneId);
      if (!sc) return `未找到场景 "${sceneId}"`;
      if (!trace.readSceneRefs.includes(sc.id)) trace.readSceneRefs.push(sc.id);
      return `# ${sc.name}（${sc.id}）\n${sc.directorNotes}`;
    },
  });

  const { modelProvider, channel } = createAgentsModelProvider(params.settings, params.signal);
  const agent = new Agent({
    name: 'PhotoCampaignDirectorAgent',
    instructions: ctx.instructions,
    tools: [readPlatformCardTool, readSceneRefTool],
  });
  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-PhotoCampaignDirector',
  });

  const result = await runner.run(agent, ctx.input, { maxTurns: 6 });
  const raw =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');
  const parsed = tryParseJsonFromLlm<RawCampaignBatch>(raw);
  const rawCampaigns = Array.isArray(parsed?.campaigns) ? parsed.campaigns : [];

  if (rawCampaigns.length === 0) {
    throw new Error('AI 视觉企划生成格式异常，请稍后重试');
  }

  const now = new Date().toISOString();
  const batchTheme =
    (typeof parsed?.batchTheme === 'string' && parsed.batchTheme.trim()) ||
    `为「${params.persona.name}」定制的多场景生活照与写真运营企划`;

  const campaigns: PhotoCampaignIdea[] = rawCampaigns.slice(0, 6).map((item, idx) => {
    const title = (item.title || '').trim().slice(0, 32) || `创意场景企划 ${idx + 1}`;
    const rawShots = Array.isArray(item.shots) ? item.shots : [];
    const shots: PhotoCampaignShotDraft[] = [];
    const targetShots = Math.max(2, Math.min(6, rawShots.length || shotsPerCampaign));
    for (let i = 0; i < targetShots; i++) {
      const sh = rawShots[i] || {};
      shots.push({
        id: `shot-${crypto.randomUUID().slice(0, 8)}`,
        shotTitle: (sh.shotTitle || '').trim().slice(0, 24) || `镜头 ${i + 1}`,
        shotType: (sh.shotType || '').trim().slice(0, 24) || (i === 0 ? '中景抓拍' : i === 1 ? '远景环境' : '近景封面'),
        sceneDetail: (sh.sceneDetail || '').trim().slice(0, 140) || (item.sceneSetting || title),
        poseAndMood: (sh.poseAndMood || '').trim().slice(0, 100) || '自然松弛的生活抓拍神态',
      });
    }

    return {
      id: `camp-${crypto.randomUUID().slice(0, 8)}`,
      personaId: params.persona.id,
      platformId: params.platformId || undefined,
      platformName: ctx.targetPlatformName,
      title,
      categoryLabel: (item.categoryLabel || '').trim().slice(0, 16) || '生活大片',
      hookReason: (item.hookReason || '').trim().slice(0, 120) || '贴合 IP 人设与社媒高点击氛围',
      sceneSetting: (item.sceneSetting || '').trim().slice(0, 160) || title,
      outfitSuggestion: (item.outfitSuggestion || '').trim().slice(0, 120) || '按场景自然日常穿搭',
      lightingMood: (item.lightingMood || '').trim().slice(0, 80) || '柔和自然光与真实空气感',
      recommendedAspectRatio: coerceAspectRatio(item.recommendedAspectRatio, ctx.defaultAspectRatio),
      shots,
      batchTheme,
      directionHint: (params.directionHint || '').trim() || undefined,
      createdAt: now,
    };
  });

  return { batchTheme, campaigns, trace };
}

/**
 * 多镜头写真裂变导演上下文构建器（纯函数，便于单测）：
 * 仅加载 photo-shoot/multishot 规范 .md + 命中的单份平台卡 + 可选单份场景参考 + 可选非写实画风。
 */
export function buildMultiShotPhotoDirectorContext(params: {
  persona: PersonaEntity;
  ideaBrief?: string;
  campaignTitle?: string;
  sceneSetting?: string;
  lightingMood?: string;
  sceneId?: string;
  platformId?: string;
  aspectRatio: AspectRatio;
  shotCount: number;
  outfitNote?: string;
  realismSkillId?: string;
  directorStrategy?: PhotoShootDirectorStrategy;
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceDna?: PhotoReferenceDna | null;
  storylineMode?: boolean;
  gnmAngleProfile?: GnmPhotogenicAngleProfile | null;
  candidStoryMode?: boolean;
  availableMultiviewAngles?: string[];
  plannedShots?: PhotoCampaignShotDraft[];
  slots: PhotoShootReferenceSlot[];
  sceneDir?: string;
  platformDir?: string;
  overlayDir?: string;
  styleOverlayDir?: string;
  realismSkillDir?: string;
}): {
  instructions: string;
  input: string;
  loadedOverlays: string[];
  sceneName: string;
  platformName?: string;
  realismSkillId?: string;
  realismSkillName?: string;
  realismSkill: PhotoRealismSkillMetadata | null;
  directorStrategy: PhotoShootDirectorStrategy;
} {
  const hasMoodboardRefs = params.slots.some((s) => s.kind === 'moodboard_ref');
  const hasPoseRef = params.slots.some((s) => s.kind === 'pose_ref');
  const hasStyleRef = params.slots.some((s) => s.kind === 'style_ref') || hasMoodboardRefs;
  const hasGnmSlots = params.slots.some(
    (s) => s.kind === 'face_angle_ref' || s.kind === 'gnm_pose_prior'
  );
  const directorStrategy = resolvePhotoShootDirectorStrategy(params.directorStrategy);
  const scopes = ['multishot'];
  if (hasPoseRef) scopes.push('pose-guidance');
  if (hasStyleRef) scopes.push('reference-fusion');
  if (hasMoodboardRefs) scopes.push('moodboard');
  if (params.storylineMode) scopes.push('storyline');
  if (directorStrategy === 'structured_plan') scopes.push('shot-plan');
  if (params.gnmAngleProfile || params.candidStoryMode || hasGnmSlots) {
    scopes.push('gnm-guidance');
  }
  const overlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes,
    overlayDir: params.overlayDir,
  });
  const scene = params.sceneId
    ? getPhotoSceneTemplateById(params.sceneId, params.sceneDir)
    : null;
  const platform = params.platformId
    ? getIpPlatformCardById(params.platformId, params.platformDir)
    : null;
  const style = getVisualStyleOverlayById(
    params.persona.profile.visualStyle?.presetId,
    params.styleOverlayDir
  );
  const isRealisticStyle = !style || style.category === 'realistic';
  const realismSkill = isRealisticStyle
    ? resolvePhotoRealismSkill(params.realismSkillId, params.realismSkillDir, params.overlayDir)
    : null;

  const sections: string[] = overlays.map((ov) => `## ${ov.name}\n${ov.content}`);
  if (realismSkill) {
    sections.push(buildPhotoRealismPromptSection(realismSkill));
  }
  if (scene) {
    sections.push(`## 可选经典场景氛围参考：${scene.name}（${scene.id}）\n${scene.directorNotes}`);
  }
  if (platform) {
    sections.push(
      `## 当前目标平台定位卡：${platform.name}（默认画幅 ${platform.defaultAspectRatio}）\n${platform.content}`
    );
  }
  if (style && style.category !== 'realistic') {
    sections.push(`## 当前 IP 视觉画风（${style.name}）\n${style.content}`);
  }

  const strategy = resolvePersonaIpStrategy(params.persona, { platformDir: params.platformDir });
  const p = params.persona.profile;
  const bodyProfileSummary = hasConfiguredBodyProfile(p.bodyProfile)
    ? formatBodyProfileSummary(p.bodyProfile, p.gender)
    : '';
  const bodyOverlays = bodyProfileSummary
    ? scanDiskOverlays({
        stage: 'character',
        scopes: ['body_profile'],
        overlayDir: params.overlayDir,
      })
    : [];
  for (const ov of bodyOverlays) {
    sections.push(`## ${ov.name}\n${ov.content}`);
  }
  const effectivePlanned = Array.isArray(params.plannedShots)
    ? params.plannedShots
        .filter((s) => s && (s.shotTitle?.trim() || s.sceneDetail?.trim()))
        .slice(0, 6)
    : [];

  const inputPayload = {
    ipName: params.persona.name,
    identitySource: strategy.identitySource,
    niche: strategy.niche || undefined,
    aspectRatio: params.aspectRatio,
    shotCount:
      params.shotCount && params.shotCount > 0
        ? Math.max(1, Math.min(6, Math.round(params.shotCount)))
        : effectivePlanned.length > 0
          ? effectivePlanned.length
          : 4,
    campaignTitle: (params.campaignTitle || '').trim() || undefined,
    ideaBrief: (params.ideaBrief || '').trim() || undefined,
    sceneSetting: (params.sceneSetting || '').trim() || undefined,
    lightingMood: (params.lightingMood || '').trim() || undefined,
    classicScene: scene ? { id: scene.id, name: scene.name, tagline: scene.tagline } : undefined,
    platform: platform ? { id: platform.id, name: platform.name } : undefined,
    personaProfile: {
      gender: p.gender,
      ageAndIdentity: p.ageAndIdentity,
      archetype: p.archetype,
      temperamentAndAppeal: p.temperamentAndAppeal,
      facialAndBodyAnchor: p.facialAndBodyAnchor,
      bodyProfileSummary: bodyProfileSummary || undefined,
      hairstyleSummary: p.hairstyleSummary,
      outfitSummary: p.outfitSummary,
      colorPaletteNotes: p.colorPaletteNotes,
    },
    outfitNote: (params.outfitNote || '').trim() || undefined,
    styleReferenceFusion: hasStyleRef
      ? {
          mode: normalizePhotoReferenceFusionMode(params.styleReferenceMode),
          dna: params.styleReferenceDna || undefined,
          moodboardCount: hasMoodboardRefs
            ? params.slots.filter((s) => s.kind === 'style_ref' || s.kind === 'moodboard_ref')
                .length
            : undefined,
        }
      : undefined,
    storylineMode: params.storylineMode || undefined,
    gnmAngleProfile: params.gnmAngleProfile || undefined,
    candidStoryMode: params.candidStoryMode || undefined,
    availableMultiviewAngles:
      params.availableMultiviewAngles && params.availableMultiviewAngles.length > 0
        ? params.availableMultiviewAngles
        : undefined,
    plannedShots:
      effectivePlanned.length > 0
        ? effectivePlanned.map((s, idx) => ({
            index: idx + 1,
            shotTitle: s.shotTitle,
            shotType: s.shotType,
            sceneDetail: s.sceneDetail,
            poseAndMood: s.poseAndMood,
          }))
        : undefined,
    referenceSlots: params.slots.map((s) => ({
      tag: `<Picture ${s.index}>`,
      kind: s.kind,
      role: s.label,
    })),
  };

  return {
    instructions: sections.join('\n\n'),
    input: JSON.stringify(inputPayload, null, 2),
    loadedOverlays: [
      ...overlays.map((o) => o.id),
      ...bodyOverlays.map((o) => o.id),
      ...(realismSkill ? [`realism:${realismSkill.id}`] : []),
    ],
    sceneName: (params.campaignTitle || '').trim() || scene?.name || '创意多场景写真',
    platformName: platform?.name,
    realismSkillId: realismSkill?.id,
    realismSkillName: realismSkill?.shortLabel,
    realismSkill,
    directorStrategy,
  };
}

interface RawMultiShotItem {
  shotTitle?: string;
  shotType?: string;
  sceneDetail?: string;
  poseAndMood?: string;
  imagePrompt?: string;
  shotPlan?: unknown;
  angleIntent?: string;
  expressionPreset?: string;
}

interface RawMultiShotPlan {
  seriesTitle?: string;
  directorSummary?: string;
  shots?: RawMultiShotItem[];
}

export async function planMultiShotPhotoShoot(params: {
  persona: PersonaEntity;
  ideaBrief?: string;
  campaignTitle?: string;
  sceneSetting?: string;
  lightingMood?: string;
  sceneId?: string;
  platformId?: string;
  aspectRatio: AspectRatio;
  shotCount: number;
  outfitNote?: string;
  realismSkillId?: string;
  directorStrategy?: PhotoShootDirectorStrategy;
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceDna?: PhotoReferenceDna | null;
  storylineMode?: boolean;
  gnmAngleProfile?: GnmPhotogenicAngleProfile | null;
  candidStoryMode?: boolean;
  availableMultiviewAngles?: string[];
  plannedShots?: PhotoCampaignShotDraft[];
  slots: PhotoShootReferenceSlot[];
  settings: ProviderSettings;
  signal?: AbortSignal;
}): Promise<MultiShotPhotoPlanResult> {
  const effectiveShotCount =
    params.shotCount && params.shotCount > 0
      ? Math.max(1, Math.min(6, Math.round(params.shotCount)))
      : Array.isArray(params.plannedShots) && params.plannedShots.length > 0
        ? Math.max(1, Math.min(6, params.plannedShots.length))
        : 4;

  const ctx = buildMultiShotPhotoDirectorContext({
    persona: params.persona,
    ideaBrief: params.ideaBrief,
    campaignTitle: params.campaignTitle,
    sceneSetting: params.sceneSetting,
    lightingMood: params.lightingMood,
    sceneId: params.sceneId,
    platformId: params.platformId,
    aspectRatio: params.aspectRatio,
    shotCount: effectiveShotCount,
    outfitNote: params.outfitNote,
    realismSkillId: params.realismSkillId,
    directorStrategy: params.directorStrategy,
    styleReferenceMode: params.styleReferenceMode,
    styleReferenceDna: params.styleReferenceDna,
    storylineMode: params.storylineMode,
    gnmAngleProfile: params.gnmAngleProfile,
    candidStoryMode: params.candidStoryMode,
    availableMultiviewAngles: params.availableMultiviewAngles,
    plannedShots: params.plannedShots,
    slots: params.slots,
  });

  const realismShelf = createPhotoRealismShelfTools(ctx.realismSkill);
  const { modelProvider, channel } = createAgentsModelProvider(params.settings, params.signal);
  const agent = new Agent({
    name: 'MultiShotPhotoDirectorAgent',
    instructions: ctx.instructions,
    tools: realismShelf.tools,
  });
  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-MultiShotPhotoDirector',
  });

  const maxTurns = realismShelf.tools.length > 0 ? 6 : 3;
  const result = await runner.run(agent, ctx.input, { maxTurns });
  const raw =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');
  const parsed = tryParseJsonFromLlm<RawMultiShotPlan>(raw);
  const rawShots = Array.isArray(parsed?.shots)
    ? parsed.shots.filter((s) => s && typeof s.imagePrompt === 'string' && s.imagePrompt.trim())
    : [];

  if (rawShots.length === 0) {
    throw new Error('多镜头摄影方案生成失败，请稍后重试');
  }

  const shots: MultiShotPlannedItem[] = [];
  for (let i = 0; i < effectiveShotCount; i++) {
    const src = rawShots[i] || rawShots[i % rawShots.length]!;
    const userDraft = params.plannedShots?.[i];
    const shotPlan = parseAndValidateShotPlan(src.shotPlan, params.slots);
    shots.push({
      id: userDraft?.id || `shot-${crypto.randomUUID().slice(0, 8)}`,
      shotTitle:
        (src.shotTitle || '').trim().slice(0, 28) ||
        userDraft?.shotTitle ||
        `镜头 ${i + 1}`,
      shotType:
        (src.shotType || '').trim().slice(0, 28) ||
        userDraft?.shotType ||
        '自然实拍',
      sceneDetail:
        (src.sceneDetail || '').trim().slice(0, 160) ||
        userDraft?.sceneDetail ||
        ctx.sceneName,
      poseAndMood:
        (src.poseAndMood || '').trim().slice(0, 100) ||
        userDraft?.poseAndMood ||
        '自然松弛的生活状态',
      imagePrompt: src.imagePrompt!.trim(),
      shotPlan,
      angleIntent:
        normalizePhotoShootAngleIntent(src.angleIntent) || userDraft?.angleIntent,
      expressionPreset:
        normalizeGnmExpressionPriorKey(src.expressionPreset) || userDraft?.expressionPreset,
    });
  }

  return {
    seriesTitle:
      (parsed?.seriesTitle || '').trim().slice(0, 36) ||
      (params.campaignTitle || '').trim() ||
      ctx.sceneName,
    directorSummary:
      (parsed?.directorSummary || '').trim() ||
      `${ctx.sceneName} · ${shots.length} 张多机位场景系列（${params.aspectRatio}）`,
    shots,
  };
}

async function imageUrlToDataUri(imageUrl: string, maxEdge = 1024): Promise<string | null> {
  const raw = await loadImageUrlAsBuffer(imageUrl);
  if (!raw) return null;
  const jpeg = await sharp(raw)
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

const REFERENCE_DNA_CACHE_MAX = 48;
const referenceDnaCache = new Map<string, PhotoReferenceDna>();

export function clearReferencePhotoDnaCache(): void {
  referenceDnaCache.clear();
}

export function buildReferencePhotoDnaContext(overlayDir?: string): {
  promptText: string;
  overlayHash: string;
  loadedOverlays: string[];
} {
  const overlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['reference-dna'],
    overlayDir,
  });
  const h = crypto.createHash('sha256');
  const sections: string[] = [];
  for (const ov of overlays) {
    h.update(`${ov.id}:${ov.contentHash}\n`);
    sections.push(`## ${ov.name}\n${ov.content}`);
  }
  return {
    promptText: sections.join('\n\n'),
    overlayHash: h.digest('hex').slice(0, 12),
    loadedOverlays: overlays.map((o) => o.id),
  };
}

export function formatReferenceDnaSummary(dna: PhotoReferenceDna | null | undefined): string | undefined {
  if (!dna) return undefined;
  const pieces = [dna.lightingAndColor, dna.cameraAndLens]
    .map((x) => (x || '').trim().split(/[。；;\n]/)[0]?.trim() || '')
    .filter(Boolean)
    .slice(0, 2);
  const base = pieces.join(' · ').slice(0, 72);
  if (dna.sourceRealismRisk === 'ai_or_heavy_filter' && dna.sourceRiskNote?.trim()) {
    return `${base ? `${base}｜` : ''}提示：${dna.sourceRiskNote.trim().slice(0, 40)}`;
  }
  return base || undefined;
}

/**
 * 视觉拆解用户上传的平台实拍参考图：
 * - 仅提取真实光学、色温、镜头透视、环境杂乱度与松弛感（剥离原图人脸与水印）；
 * - 按（参考图 URL + .md 内容哈希）做内存 LRU 缓存，多镜连拍与批量企划仅调 1 次；
 * - 若当前通道不支持视觉识别则优雅降级返回 null，不阻断多图融图主流程。
 */
export async function extractReferencePhotoDna(params: {
  imageUrl: string;
  settings: ProviderSettings;
  overlayDir?: string;
}): Promise<PhotoReferenceDna | null> {
  const cleanUrl = (params.imageUrl || '').trim();
  if (!cleanUrl) return null;

  const ctx = buildReferencePhotoDnaContext(params.overlayDir);
  if (!ctx.promptText.trim()) return null;

  const urlHash = crypto.createHash('sha256').update(cleanUrl).digest('hex').slice(0, 24);
  const cacheKey = `${urlHash}::${ctx.overlayHash}`;
  const cached = referenceDnaCache.get(cacheKey);
  if (cached) {
    referenceDnaCache.delete(cacheKey);
    referenceDnaCache.set(cacheKey, cached);
    return cached;
  }

  let clientPack;
  try {
    clientPack = createOpenAiSdkClient(params.settings);
  } catch {
    return null;
  }
  if (clientPack.channel.isDeepseekOfficial) {
    return null;
  }

  const dataUri = await imageUrlToDataUri(cleanUrl, 896);
  if (!dataUri) return null;

  try {
    const completion = await clientPack.client.chat.completions.create({
      model: clientPack.channel.modelName,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: ctx.promptText },
            { type: 'image_url', image_url: { url: dataUri } },
          ],
        },
      ],
      max_tokens: 600,
    });
    const raw = completion.choices[0]?.message?.content || '';
    const parsed = tryParseJsonFromLlm<Partial<PhotoReferenceDna>>(raw);
    if (!parsed || (!parsed.lightingAndColor && !parsed.cameraAndLens && !parsed.environmentTexture)) {
      return null;
    }

    const riskRaw = parsed.sourceRealismRisk;
    const sourceRealismRisk: PhotoReferenceDna['sourceRealismRisk'] =
      riskRaw === 'real_candid' || riskRaw === 'polished' || riskRaw === 'ai_or_heavy_filter'
        ? riskRaw
        : 'real_candid';

    const dna: PhotoReferenceDna = {
      lightingAndColor: String(parsed.lightingAndColor || '').trim().slice(0, 140),
      cameraAndLens: String(parsed.cameraAndLens || '').trim().slice(0, 120),
      environmentTexture: String(parsed.environmentTexture || '').trim().slice(0, 140),
      poseAndMood: String(parsed.poseAndMood || '').trim().slice(0, 100),
      sourceRealismRisk,
      sourceRiskNote: String(parsed.sourceRiskNote || '').trim().slice(0, 80) || undefined,
    };

    if (referenceDnaCache.size >= REFERENCE_DNA_CACHE_MAX) {
      const oldest = referenceDnaCache.keys().next().value;
      if (oldest !== undefined) referenceDnaCache.delete(oldest);
    }
    referenceDnaCache.set(cacheKey, dna);
    return dna;
  } catch {
    return null;
  }
}

export type PhotoShootQaReferenceKind = 'face_lock' | 'style_ref' | 'product';

export interface PhotoShootQaAttachment {
  index: number;
  kind: 'candidate' | PhotoShootQaReferenceKind;
  label: string;
  dataUri?: string;
}

export interface PhotoShootQaPriorFixContext {
  editScope: PhotoEditScope;
  originalIssues: VisionQaIssue[];
}

const QA_REF_ROLE_LABELS: Record<PhotoShootQaReferenceKind, string> = {
  face_lock: '【锁脸母版】供核验五官身份一致',
  style_ref: '【实拍氛围参考图】供核验光影同源融合度与防过度雷同',
  product: '【同框商品原图】供核验商品还原与融合度',
};

const QA_REF_MISSING_NAMES: Record<PhotoShootQaReferenceKind, string> = {
  face_lock: '锁脸母版',
  style_ref: '实拍氛围参考图',
  product: '同框商品原图',
};

const visionQaIssueSchema = z.object({
  category: z.string().trim().min(1).max(60),
  severity: z.enum(['high', 'medium', 'low']),
  description: z.string().trim().min(1).max(240),
  fixHint: z.string().trim().max(240).optional().default(''),
  region: z.string().trim().min(1).max(80).optional(),
  evidence: z.string().trim().min(1).max(240).optional(),
  targetFix: z.string().trim().min(1).max(240).optional(),
});

const visionQaDimensionSchema = z.object({
  dimension: z.enum(['identity', 'lighting', 'anatomy_contact', 'intent', 'product']),
  status: z
    .enum(['pass', 'issue', 'warning', 'fail', 'not_verifiable', 'not_applicable'])
    .transform((v): VisionQaDimensionReport['status'] =>
      v === 'warning' || v === 'fail' ? 'issue' : v
    ),
  summary: z.string().trim().min(1).max(240),
});

const visionQaOutputSchema = z.object({
  status: z.enum(['pass', 'warning']),
  summary: z.string().trim().max(180).optional(),
  issues: z.array(visionQaIssueSchema),
  dimensions: z.array(visionQaDimensionSchema).max(6).optional(),
  suggestedFixPrompt: z.string().trim().max(2000).optional(),
});

/**
 * 纯函数：使用 Zod 严格解析与校验视觉质检模型输出。
 * - 只允许明确 pass 且问题为空时通过；
 * - 有效问题优先于 pass（status=pass 但 issues 非空 => 强制转为 warning）；
 * - 无效 JSON、空对象、缺字段、未知状态、空 warning 均返回 error，绝不伪造通过，也不转成重画请求；
 * - 无锁脸参考图时，identity 维度严禁声称已验证通过（强制标为 not_verifiable）。
 */
export interface ParsePhotoShootVisionQaOptions {
  checkedAt: string;
  rubricSource: string;
  hasFaceRef?: boolean;
  hasProductRef?: boolean;
  checkedReferenceKinds?: PhotoShootQaReferenceKind[];
}

export function parsePhotoShootVisionQaOutput(
  raw: string,
  opts: ParsePhotoShootVisionQaOptions
): VisionQaReview;
export function parsePhotoShootVisionQaOutput(
  raw: string,
  checkedAt: string,
  rubricSource: string
): VisionQaReview;
export function parsePhotoShootVisionQaOutput(
  raw: string,
  optsOrCheckedAt: ParsePhotoShootVisionQaOptions | string,
  legacyRubricSource?: string
): VisionQaReview {
  const opts: ParsePhotoShootVisionQaOptions =
    typeof optsOrCheckedAt === 'string'
      ? { checkedAt: optsOrCheckedAt, rubricSource: legacyRubricSource || 'ip-photo-qa' }
      : optsOrCheckedAt;
  const makeError = (summary: string): VisionQaReview => ({
    status: 'error',
    summary,
    issues: [],
    errorCode: 'qa_invalid_output',
    retryable: true,
    checkedReferenceKinds: opts.checkedReferenceKinds,
    checkedAt: opts.checkedAt,
    rubricSource: opts.rubricSource,
  });

  if (typeof raw !== 'string' || !raw.trim()) {
    return makeError('视觉质检返回为空，未能完成核验，可重试质检');
  }

  const parsedJson = tryParseJsonFromLlm<unknown>(raw);
  if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
    return makeError('视觉质检输出无法解析，未能完成核验，可重试质检');
  }

  const validated = visionQaOutputSchema.safeParse(parsedJson);
  if (!validated.success) {
    return makeError('视觉质检结果缺少必要字段或格式异常，未能完成核验，可重试质检');
  }

  const data = validated.data;
  const issues: VisionQaIssue[] = data.issues.slice(0, 4).map((iss) => ({
    category: iss.category,
    severity: iss.severity,
    description: iss.description,
    fixHint: iss.fixHint || iss.targetFix || '',
    region: iss.region,
    evidence: iss.evidence,
    targetFix: iss.targetFix,
  }));

  // 空 warning 视为异常输出，不能误判通过也不应展示无内容黄牌
  if (data.status === 'warning' && issues.length === 0) {
    return makeError('视觉质检返回空告警项，未能完成有效核验，可重试质检');
  }

  // 校正分项维度：无锁脸图时绝不声称已验证身份；无商品图时标为不适用
  let dimensions: VisionQaDimensionReport[] | undefined;
  if (data.dimensions && data.dimensions.length > 0) {
    const seen = new Set<string>();
    dimensions = [];
    for (const dim of data.dimensions) {
      if (seen.has(dim.dimension)) continue;
      seen.add(dim.dimension);
      if (dim.dimension === 'identity' && opts.hasFaceRef === false && dim.status === 'pass') {
        dimensions.push({
          dimension: 'identity',
          status: 'not_verifiable',
          summary: '未提供锁脸参考图，无法验证五官身份',
        });
      } else if (
        dim.dimension === 'product' &&
        opts.hasProductRef === false &&
        dim.status !== 'not_applicable'
      ) {
        dimensions.push({
          dimension: 'product',
          status: 'not_applicable',
          summary: '本次未附同框商品原图',
        });
      } else {
        dimensions.push(dim);
      }
    }
  }

  // 有效问题优先于 pass
  if (issues.length > 0) {
    const suggestedFixPrompt = (data.suggestedFixPrompt || '').trim() || undefined;
    return {
      status: 'warning',
      summary: (data.summary || '').trim() || '发现可优化的细节，建议查看后决定是否重修',
      issues,
      dimensions,
      suggestedFixPrompt,
      retryable: true,
      checkedReferenceKinds: opts.checkedReferenceKinds,
      checkedAt: opts.checkedAt,
      rubricSource: opts.rubricSource,
    };
  }

  return {
    status: 'pass',
    summary: (data.summary || '').trim() || '场景写真质检通过',
    issues: [],
    dimensions,
    retryable: true,
    checkedReferenceKinds: opts.checkedReferenceKinds,
    checkedAt: opts.checkedAt,
    rubricSource: opts.rubricSource,
  };
}

/**
 * 重修指令 `<Picture N>` 标签按重修请求实际附件重新绑定（单趟替换防编号冲突）：
 * 例如审图时包含 [candidate, face_lock, style_ref, product]（<Picture 1..4>），
 * 重修时只有 [candidate, face_lock, product]（<Picture 1..3>），则 <Picture 4> 自动重绑为 <Picture 3>，
 * 缺失的 style_ref 标签不再错误指向商品图。
 */
export function rebindQaFixPromptReferences(
  fixPrompt: string,
  qaReferenceKinds: PhotoShootQaReferenceKind[],
  fixReferenceKinds: PhotoShootQaReferenceKind[]
): {
  prompt: string;
  remapped: boolean;
  droppedKinds: string[];
} {
  const qaOrder: Array<'candidate' | PhotoShootQaReferenceKind> = ['candidate', ...qaReferenceKinds];
  const fixOrder: Array<'candidate' | PhotoShootQaReferenceKind> = ['candidate', ...fixReferenceKinds];
  let remapped = false;
  const droppedKinds: string[] = [];

  const prompt = fixPrompt.replace(/<Picture\s+(\d+)>/gi, (full, rawNum: string) => {
    const idx = Number(rawNum) - 1;
    const qaKind = idx >= 0 && idx < qaOrder.length ? qaOrder[idx] : undefined;
    if (!qaKind) {
      remapped = true;
      droppedKinds.push(`out_of_range:${rawNum}`);
      return '<Picture 1>';
    }
    const targetIdx = fixOrder.indexOf(qaKind);
    if (targetIdx >= 0) {
      const nextTag = `<Picture ${targetIdx + 1}>`;
      if (nextTag !== full) remapped = true;
      return nextTag;
    }
    remapped = true;
    droppedKinds.push(qaKind);
    if (qaKind === 'style_ref') {
      return '<Picture 1>';
    }
    return 'the original image';
  });

  return { prompt, remapped, droppedKinds };
}

/**
 * 先构造有序附件清单，区分「未提供」与「已提供但读取失败」；
 * 若任意已提供的参考图读取失败，直接返回未完成错误，绝不跳过并前移后续图号。
 */
export async function preparePhotoShootQaAttachments(
  params: {
    candidateImageUrl: string;
    faceLockImageUrl?: string;
    styleReferenceImageUrl?: string;
    productImageUrl?: string;
  },
  loadDataUriFn: (url: string, maxEdge: number) => Promise<string | null> = imageUrlToDataUri
): Promise<
  | {
      ok: true;
      attachments: PhotoShootQaAttachment[];
      checkedReferenceKinds: PhotoShootQaReferenceKind[];
    }
  | {
      ok: false;
      errorCode: VisionQaErrorCode;
      summary: string;
      missingKinds: Array<'candidate' | PhotoShootQaReferenceKind>;
    }
> {
  const candUrl = (params.candidateImageUrl || '').trim();
  const candDataUri = candUrl ? await loadDataUriFn(candUrl, 1024) : null;
  if (!candDataUri) {
    return {
      ok: false,
      errorCode: 'qa_image_unreadable',
      summary: '未能读取待检写真原图，质检未完成，可重试质检',
      missingKinds: ['candidate'],
    };
  }

  const attachments: PhotoShootQaAttachment[] = [
    {
      index: 1,
      kind: 'candidate',
      label: '待检场景写真成片',
      dataUri: candDataUri,
    },
  ];
  const checkedReferenceKinds: PhotoShootQaReferenceKind[] = [];
  const missingRefs: PhotoShootQaReferenceKind[] = [];

  const refSpecs: Array<{ kind: PhotoShootQaReferenceKind; url?: string }> = [
    { kind: 'face_lock', url: params.faceLockImageUrl },
    { kind: 'style_ref', url: params.styleReferenceImageUrl },
    { kind: 'product', url: params.productImageUrl },
  ];

  for (const spec of refSpecs) {
    const cleanUrl = (spec.url || '').trim();
    if (!cleanUrl) continue; // 未提供
    const uri = await loadDataUriFn(cleanUrl, 640);
    if (!uri) {
      missingRefs.push(spec.kind);
      continue;
    }
    checkedReferenceKinds.push(spec.kind);
    attachments.push({
      index: attachments.length + 1,
      kind: spec.kind,
      label: QA_REF_ROLE_LABELS[spec.kind],
      dataUri: uri,
    });
  }

  if (missingRefs.length > 0) {
    const names = missingRefs.map((k) => QA_REF_MISSING_NAMES[k]).join('、');
    return {
      ok: false,
      errorCode: 'qa_reference_missing',
      summary: `${names}读取失败，为防止参考图错位已中止核验，请确认原图存在后重试质检`,
      missingKinds: missingRefs,
    };
  }

  return { ok: true, attachments, checkedReferenceKinds };
}

export function sanitizeQaErrorInfo(err: unknown): {
  errorCode: VisionQaErrorCode;
  summary: string;
} {
  const msg = err instanceof Error ? err.message : String(err || '');
  const name = err instanceof Error ? err.name : '';
  if (
    name === 'AbortError' ||
    /timeout|timed\s*out|aborted|ETIMEDOUT|QA_TIMEOUT/i.test(msg)
  ) {
    return {
      errorCode: 'qa_timeout',
      summary: '视觉质检响应超时，原图已保留，可稍后点击重新质检',
    };
  }
  if (/401|402|403|429|500|502|503|504|ECONNREFUSED|ENOTFOUND|fetch\s+failed|network/i.test(msg)) {
    return {
      errorCode: 'qa_provider_unavailable',
      summary: '视觉质检服务暂时不可用，原图已保留，可稍后点击重新质检',
    };
  }
  return {
    errorCode: 'qa_unknown',
    summary: '视觉质检未能完成，原图已保留，可点击重新质检',
  };
}

export function buildPhotoShootQaContext(params: {
  sceneName: string;
  aspectRatio: AspectRatio;
  hasFaceRef?: boolean;
  hasStyleRef?: boolean;
  hasProductRef?: boolean;
  attachments?: PhotoShootQaAttachment[];
  shotPlan?: PhotoShootShotPlan;
  shotBrief?: {
    shotTitle?: string;
    shotType?: string;
    sceneDetail?: string;
    poseAndMood?: string;
  };
  priorFixContext?: PhotoShootQaPriorFixContext;
  visualStyle?: PersonaVisualStyle;
  realismSkillId?: string;
  overlayDir?: string;
  styleOverlayDir?: string;
  realismSkillDir?: string;
}): { promptText: string; rubricSource: string } {
  const qaOverlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['qa'],
    overlayDir: params.overlayDir,
  });
  const style = getVisualStyleOverlayById(params.visualStyle?.presetId, params.styleOverlayDir);
  const isRealisticStyle = !style || style.category === 'realistic';
  const realismSkill = isRealisticStyle
    ? resolvePhotoRealismSkill(params.realismSkillId, params.realismSkillDir, params.overlayDir)
    : null;
  const skillQaRubrics = realismSkill ? collectPhotoRealismQaRubrics(realismSkill) : [];

  const resolvedAttachments: PhotoShootQaAttachment[] =
    params.attachments && params.attachments.length > 0
      ? params.attachments
      : (() => {
          const list: PhotoShootQaAttachment[] = [
            { index: 1, kind: 'candidate', label: '待检场景写真成片' },
          ];
          if (params.hasFaceRef) {
            list.push({
              index: list.length + 1,
              kind: 'face_lock',
              label: QA_REF_ROLE_LABELS.face_lock,
            });
          }
          if (params.hasStyleRef) {
            list.push({
              index: list.length + 1,
              kind: 'style_ref',
              label: QA_REF_ROLE_LABELS.style_ref,
            });
          }
          if (params.hasProductRef) {
            list.push({
              index: list.length + 1,
              kind: 'product',
              label: QA_REF_ROLE_LABELS.product,
            });
          }
          return list;
        })();

  const hasFaceAttached = resolvedAttachments.some((a) => a.kind === 'face_lock');
  const hasProductAttached = resolvedAttachments.some((a) => a.kind === 'product');

  const attachmentDesc = resolvedAttachments
    .map((a) => `第 ${a.index} 张（<Picture ${a.index}>）：${a.label}`)
    .join('；');

  const parts: string[] = [
    `待检图片信息：场景「${params.sceneName}」，目标画幅 ${params.aspectRatio}。`,
    `附图编号清单（严格按顺序对应）：${attachmentDesc}。${
      !hasFaceAttached ? '注意：本次未附锁脸母版，identity 维度必须标为 not_verifiable，禁止声称已验证身份一致。' : ''
    }${!hasProductAttached ? '本次未附同框商品原图，product 维度标为 not_applicable。' : ''}`,
  ];

  const intentLines: string[] = [];
  if (params.shotBrief) {
    if (params.shotBrief.shotType) intentLines.push(`景别/机位：${params.shotBrief.shotType}`);
    if (params.shotBrief.sceneDetail) intentLines.push(`场景细节：${params.shotBrief.sceneDetail}`);
    if (params.shotBrief.poseAndMood) intentLines.push(`动作神态：${params.shotBrief.poseAndMood}`);
  }
  if (params.shotPlan) {
    if (params.shotPlan.framing) intentLines.push(`计划景别：${params.shotPlan.framing}`);
    if (params.shotPlan.cameraPosition) intentLines.push(`机位位置：${params.shotPlan.cameraPosition}`);
    if (params.shotPlan.gazeTarget) intentLines.push(`预期视线落点：${params.shotPlan.gazeTarget}`);
    if (params.shotPlan.contact) intentLines.push(`预期接触与受力：${params.shotPlan.contact}`);
    if (params.shotPlan.lightEvidence && params.shotPlan.lightEvidence.length > 0) {
      intentLines.push(`预期光影证据：${params.shotPlan.lightEvidence.join('；')}`);
    }
    if (params.shotPlan.focus) intentLines.push(`预期焦点范围：${params.shotPlan.focus}`);
    if (params.shotPlan.subjectCount !== undefined) {
      intentLines.push(`预期人物数量：${params.shotPlan.subjectCount} 人`);
    }
    if (params.shotPlan.allowTextOnProduct !== undefined) {
      intentLines.push(
        `商品包装文字要求：${params.shotPlan.allowTextOnProduct ? '需保留商品自身清晰标识文字' : '不要求额外可读文字'}`
      );
    }
  }
  if (intentLines.length > 0) {
    parts.push(`=== 本镜拍摄计划可见事实（逐项对照画面检查） ===\n- ${intentLines.join('\n- ')}`);
  }

  if (params.priorFixContext && params.priorFixContext.originalIssues.length > 0) {
    const scopeLabel =
      params.priorFixContext.editScope === 'masked_inpaint'
        ? '遮罩局部编辑 (masked_inpaint)'
        : '提示词约束下的整图编辑 (whole_image_constrained)';
    const issueLines = params.priorFixContext.originalIssues
      .map(
        (iss, i) =>
          `${i + 1}. [${iss.category}${iss.region ? `/${iss.region}` : ''}] ${iss.evidence || iss.description}`
      )
      .join('\n');
    parts.push(
      `=== 重修复审上下文 ===\n本次待检图为重修后成片，编辑类型：${scopeLabel}。\n原问题清单：\n${issueLines}\n请重点复查上述原问题是否已解决，并检查是否新引入换脸漂移、商品变形或构图偏移。`
    );
  }

  for (const ov of qaOverlays) {
    parts.push(`=== ${ov.name} (${ov.id}) ===\n${ov.content}`);
  }
  for (const rub of skillQaRubrics) {
    parts.push(
      `=== 当前去 AI 感 Skill 专项缺陷核验清单（${realismSkill!.id}/${rub.relPath}） ===\n${rub.content}`
    );
  }
  if (style && style.category !== 'realistic') {
    parts.push(`=== 当前画风专项标准（${style.name}） ===\n${style.content}`);
  }

  const rubricIds = [
    ...qaOverlays.map((o) => o.id),
    ...skillQaRubrics.map((r) => `${realismSkill!.id}:${r.relPath}`),
  ];

  return {
    promptText: parts.join('\n\n'),
    rubricSource: rubricIds.join(',') || 'ip-photo-qa',
  };
}

const DEFAULT_QA_TIMEOUT_MS = 45_000;

/**
 * 场景写真异步视觉质检（先展示原图，发现问题挂黄牌+一键重修建议，绝不静默重画）。
 * 先有序读取全部附件，区分「未提供」与「已提供但读取失败」，避免锁脸图读取失败时后续商品图错位顶替身份依据。
 */
export async function runPhotoShootVisionQa(params: {
  candidateImageUrl: string;
  faceLockImageUrl?: string;
  styleReferenceImageUrl?: string;
  productImageUrl?: string;
  sceneName: string;
  aspectRatio: AspectRatio;
  shotPlan?: PhotoShootShotPlan;
  shotBrief?: {
    shotTitle?: string;
    shotType?: string;
    sceneDetail?: string;
    poseAndMood?: string;
  };
  priorFixContext?: PhotoShootQaPriorFixContext;
  visualStyle?: PersonaVisualStyle;
  realismSkillId?: string;
  settings: ProviderSettings;
  timeoutMs?: number;
  loadDataUriFn?: (url: string, maxEdge: number) => Promise<string | null>;
  createClientFn?: typeof createOpenAiSdkClient;
}): Promise<VisionQaReview> {
  const checkedAt = new Date().toISOString();
  const baseRubricSource = 'ip-photo-qa';

  let clientPack;
  try {
    const clientFactory = params.createClientFn || createOpenAiSdkClient;
    clientPack = clientFactory(params.settings);
  } catch {
    return {
      status: 'error',
      summary: '未配置多模态质检通道，质检未完成',
      issues: [],
      errorCode: 'qa_provider_unavailable',
      retryable: true,
      checkedAt,
      rubricSource: baseRubricSource,
    };
  }

  if (clientPack.channel.isDeepseekOfficial) {
    return {
      status: 'error',
      summary: '当前文本通道不支持视觉审图，质检未完成',
      issues: [],
      errorCode: 'qa_channel_unsupported',
      retryable: false,
      checkedAt,
      rubricSource: baseRubricSource,
    };
  }

  // 先构造并加载全部有序附件，再据实生成审图说明（防止缺锁脸图时后续图顶替编号）
  const prepared = await preparePhotoShootQaAttachments(
    {
      candidateImageUrl: params.candidateImageUrl,
      faceLockImageUrl: params.faceLockImageUrl,
      styleReferenceImageUrl: params.styleReferenceImageUrl,
      productImageUrl: params.productImageUrl,
    },
    params.loadDataUriFn || imageUrlToDataUri
  );

  if (!prepared.ok) {
    return {
      status: 'error',
      summary: prepared.summary,
      issues: [],
      errorCode: prepared.errorCode,
      retryable: true,
      checkedAt,
      rubricSource: baseRubricSource,
    };
  }

  const { promptText, rubricSource } = buildPhotoShootQaContext({
    sceneName: params.sceneName,
    aspectRatio: params.aspectRatio,
    attachments: prepared.attachments,
    shotPlan: params.shotPlan,
    shotBrief: params.shotBrief,
    priorFixContext: params.priorFixContext,
    visualStyle: params.visualStyle,
    realismSkillId: params.realismSkillId,
  });

  const contentParts: Array<
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }
  > = [{ type: 'text', text: promptText }];

  for (const att of prepared.attachments) {
    if (att.dataUri) {
      contentParts.push({ type: 'image_url', image_url: { url: att.dataUri } });
    }
  }

  const ctrl = new AbortController();
  const timeoutMs = params.timeoutMs ?? DEFAULT_QA_TIMEOUT_MS;
  const timer = setTimeout(() => ctrl.abort(new Error('QA_TIMEOUT')), timeoutMs);

  try {
    const completion = await clientPack.client.chat.completions.create(
      {
        model: clientPack.channel.modelName,
        messages: [{ role: 'user', content: contentParts }],
        max_tokens: 1400,
      },
      { signal: ctrl.signal }
    );
    const raw = completion.choices[0]?.message?.content || '';
    return parsePhotoShootVisionQaOutput(raw, {
      checkedAt,
      rubricSource,
      hasFaceRef: prepared.checkedReferenceKinds.includes('face_lock'),
      hasProductRef: prepared.checkedReferenceKinds.includes('product'),
      checkedReferenceKinds: prepared.checkedReferenceKinds,
    });
  } catch (err) {
    const safeErr = sanitizeQaErrorInfo(err);
    return {
      status: 'error',
      summary: safeErr.summary,
      issues: [],
      errorCode: safeErr.errorCode,
      retryable: true,
      checkedReferenceKinds: prepared.checkedReferenceKinds,
      checkedAt,
      rubricSource,
    };
  } finally {
    clearTimeout(timer);
  }
}
