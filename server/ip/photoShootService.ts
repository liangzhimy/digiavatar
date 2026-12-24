import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AspectRatio,
  CandidateImage,
  GnmExpressionPriorKey,
  GnmIdentityPackEntity,
  IpPhotoShootEntity,
  PersonaEntity,
  PhotoCampaignIdea,
  PhotoCampaignShotDraft,
  PhotoDegradePreset,
  PhotoExpressionTweakPresetId,
  PhotoRealismRefinerStrength,
  PhotoReferenceDna,
  PhotoReferenceFusionMode,
  PhotoShootAngleIntent,
  PhotoShootDirectorStrategy,
  PhotoShootShotPlan,
  ProviderSettings,
  VisionQaReview,
} from '../types.js';
import { GNM_LAB_DIR, OVERLAYS_DIR } from '../paths.js';
import { getEffectiveSettings, loadStore, mutateStore } from '../store.js';
import {
  computePhotoShootContentSignature,
  getIpPlatformCardById,
  getPhotoSceneTemplateById,
  getPoseLibraryItemById,
  getVisualStyleOverlayById,
  loadPoseLibraryItems,
  PHOTO_REALISM_NONE_ID,
  renderPhotoShootOverlayTemplateFromDisk,
  resolvePhotoRealismSkill,
  resolvePhotoShootEffectiveFinish,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import {
  attachPerShotGnmReferenceSlots,
  buildPhotoShootReferenceSlots,
  enforcePhotoShootSlotCap,
  extractReferencePhotoDna,
  formatReferenceDnaSummary,
  MAX_PHOTO_SHOOT_REFERENCE_SLOTS,
  normalizeGnmExpressionPriorKey,
  normalizePhotoReferenceFusionMode,
  normalizePhotoShootAngleIntent,
  planMultiShotPhotoShoot,
  planPhotoCampaignIdeas,
  planPhotoShootPrompt,
  rebindQaFixPromptReferences,
  resolvePhotoShootDirectorStrategy,
  runPhotoShootVisionQa,
  sanitizeQaErrorInfo,
  validatePromptReferenceTagsAgainstSlots,
  type MultiShotPlannedItem,
  type PhotoShootQaPriorFixContext,
  type PhotoShootQaReferenceKind,
  type PhotoShootReferenceSlot,
} from '../agents/photoShootAgent.js';
import {
  generateImageWithProvider,
  loadImageUrlAsBuffer,
  saveDataUrlToMedia,
  type GeneratedImageResult,
} from '../providers/imageProvider.js';
import {
  ColabRefinerUnavailableError,
  isColabConnectionError,
  normalizePhotoRealismRefinerStrength,
  refinePhotoRealismViaComfy,
} from '../providers/comfyPhotoRefiner.js';
import {
  importReferenceImageFromUrl,
  isExternalOrProxyImageUrl,
} from './photoReferenceService.js';
import {
  getPersonaGnmIdentityPack,
  getPersonaGnmIdentityVectorOffline,
} from '../gnmLab/gnmIdentityPackService.js';
import {
  findPersonaLocalObjPath,
  inspectOfflineEngineStatus,
  resolveOfflineFirstMoldPrior,
} from '../gnmLab/gnmOfflineMoldHub.js';
import { evaluatePhotoShoot3dPoseDiversity } from '../gnmLab/gnmPoseDiversityQa.js';
import {
  callGnmAnalyzePose,
  callGnmRenderPrior,
  callGnmTransferPose,
  probeGnmWorkerHealth,
} from '../gnmLab/gnmWorkerClient.js';

export class PhotoShootInputError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = 'PhotoShootInputError';
  }
}

export class PhotoShootTimeoutError extends Error {
  readonly statusCode = 504;

  constructor(message: string) {
    super(message);
    this.name = 'PhotoShootTimeoutError';
  }
}

const PREVIEW_IDEA_TIMEOUT_MS = 25_000;

export interface PhotoShootDeps {
  planPromptFn?: typeof planPhotoShootPrompt;
  planMultiShotFn?: typeof planMultiShotPhotoShoot;
  planCampaignsFn?: typeof planPhotoCampaignIdeas;
  extractReferenceDnaFn?: typeof extractReferencePhotoDna;
  importReferenceImageFromUrlFn?: typeof importReferenceImageFromUrl;
  generateImageFn?: typeof generateImageWithProvider;
  refineRealismFn?: typeof refinePhotoRealismViaComfy;
  runQaFn?: typeof runPhotoShootVisionQa;
  customStorePath?: string;
  settingsOverride?: ProviderSettings;
  previewTimeoutMs?: number;
  gnmLabDir?: string;
  overlayDir?: string;
  gnmTunnelFile?: string;
  gnmFetchFn?: typeof fetch;
  loadImageBufferFn?: typeof loadImageUrlAsBuffer;
  probeGnmWorkerFn?: typeof probeGnmWorkerHealth;
  transferGnmPoseFn?: typeof callGnmTransferPose;
  analyzeGnmPoseFn?: typeof callGnmAnalyzePose;
  renderGnmPriorFn?: typeof callGnmRenderPrior;
}

const VALID_RATIOS = new Set<AspectRatio>(['16:9', '3:4', '4:3', '9:16', '1:1']);
const MAX_CONCURRENT_IMAGE_GENERATIONS = 3;

export function normalizePhotoAspectRatio(
  raw: unknown,
  fallback: AspectRatio = '9:16'
): AspectRatio {
  return typeof raw === 'string' && VALID_RATIOS.has(raw as AspectRatio)
    ? (raw as AspectRatio)
    : fallback;
}

export function normalizePhotoBatchCount(raw: unknown, fallback = 4): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.max(1, Math.min(6, n));
}

function normalizePlannedShotsInput(raw?: PhotoCampaignShotDraft[]): PhotoCampaignShotDraft[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s) => s && (typeof s.shotTitle === 'string' || typeof s.sceneDetail === 'string'))
    .slice(0, 6)
    .map((s, idx) => ({
      id: (typeof s.id === 'string' && s.id.trim()) || `shot-${crypto.randomUUID().slice(0, 8)}`,
      shotTitle: (s.shotTitle || '').trim().slice(0, 28) || `镜头 ${idx + 1}`,
      shotType: (s.shotType || '').trim().slice(0, 28) || '自然实拍',
      sceneDetail: (s.sceneDetail || '').trim().slice(0, 180) || (s.shotTitle || '').trim(),
      poseAndMood: (s.poseAndMood || '').trim().slice(0, 120) || '自然松弛的生活抓拍神态',
      angleIntent: normalizePhotoShootAngleIntent(s.angleIntent),
      expressionPreset: normalizeGnmExpressionPriorKey(s.expressionPreset),
    }));
}

interface ExpressionTweakPresetConfig {
  id: PhotoExpressionTweakPresetId;
  label: string;
  instructionEn: string;
  gnmExpressionPreset: string;
  expressionIntensity: number;
  yawDelta: number;
  pitchDelta: number;
  rollDelta: number;
  eyeYawDelta: number;
  eyePitchDelta: number;
  offlinePriorKey: GnmExpressionPriorKey;
  offlineMultiviewKey?: 'left_profile' | 'right_profile' | 'high_angle' | 'low_angle';
}

export const PHOTO_EXPRESSION_TWEAK_PRESETS: Record<
  PhotoExpressionTweakPresetId,
  ExpressionTweakPresetConfig
> = {
  more_smile: {
    id: 'more_smile',
    label: '再笑自然点',
    instructionEn:
      'warm relaxed natural candid smile with soft smiling eyes and relaxed cheeks, effortless joyful vibe',
    gnmExpressionPreset: 'HAPPY',
    expressionIntensity: 0.72,
    yawDelta: 0,
    pitchDelta: 0,
    rollDelta: 0,
    eyeYawDelta: 0,
    eyePitchDelta: 0,
    offlinePriorKey: 'natural_smile',
  },
  look_away: {
    id: 'look_away',
    label: '改看别处',
    instructionEn:
      'subtle candid glance away off-camera with gentle natural gaze shift, unposed film moment',
    gnmExpressionPreset: 'NEUTRAL',
    expressionIntensity: 0.35,
    yawDelta: 12,
    pitchDelta: 2,
    rollDelta: 0,
    eyeYawDelta: 20,
    eyePitchDelta: 4,
    offlinePriorKey: 'shy_look_down',
  },
  gentle_tilt: {
    id: 'gentle_tilt',
    label: '微微歪头侧颜',
    instructionEn:
      'slight graceful head tilt and gentle 3/4 turn showing a flattering profile angle with soft relaxed smile',
    gnmExpressionPreset: 'HAPPY',
    expressionIntensity: 0.45,
    yawDelta: -20,
    pitchDelta: 2,
    rollDelta: 7,
    eyeYawDelta: 10,
    eyePitchDelta: 0,
    offlinePriorKey: 'cool_glance',
    offlineMultiviewKey: 'left_profile',
  },
  cool_calm: {
    id: 'cool_calm',
    label: '更清冷高级',
    instructionEn:
      'composed editorial calm expression with relaxed lips, subtle poised gaze, effortless high-fashion restraint',
    gnmExpressionPreset: 'NEUTRAL',
    expressionIntensity: 0.25,
    yawDelta: 12,
    pitchDelta: -3,
    rollDelta: 0,
    eyeYawDelta: -8,
    eyePitchDelta: 0,
    offlinePriorKey: 'cool_glance',
    offlineMultiviewKey: 'right_profile',
  },
  soft_nod: {
    id: 'soft_nod',
    label: '微微低头',
    instructionEn:
      'gentle slight downward head tilt and soft averted gaze as if peacefully focused in the moment',
    gnmExpressionPreset: 'HAPPY',
    expressionIntensity: 0.4,
    yawDelta: -8,
    pitchDelta: 12,
    rollDelta: 2,
    eyeYawDelta: 6,
    eyePitchDelta: 10,
    offlinePriorKey: 'shy_look_down',
    offlineMultiviewKey: 'high_angle',
  },
};

export function normalizePhotoExpressionTweakPreset(
  raw: unknown
): PhotoExpressionTweakPresetId | null {
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().toLowerCase() as PhotoExpressionTweakPresetId;
  return clean in PHOTO_EXPRESSION_TWEAK_PRESETS ? clean : null;
}

function clampDeg(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function savePhotoShootPriorBinary(labDir: string, filename: string, buf: Buffer): string {
  const dir = path.join(labDir, 'photoshoot-pose-priors');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), buf);
  return `/gnm-lab-media/photoshoot-pose-priors/${filename}`;
}

/**
 * 判断实拍氛围参考图是否明显为远景/全身小脸/背影（若是则跳过 3D 偷神态，避免失真或无意义开销）。
 */
export function isStyleRefFullBodyOrSmallFace(dna?: PhotoReferenceDna | null): boolean {
  if (!dna) return false;
  const text = `${dna.cameraAndLens || ''} ${dna.poseAndMood || ''} ${dna.environmentTexture || ''}`;
  if (/近景|特写|半身|大头|肩上|胸上|close[\s-]?up|portrait|half[\s-]?body|headshot/i.test(text)) {
    return false;
  }
  return /全身|远景|背影|大远景|小人|极远|full[\s-]?body|wide\s+shot|distant\s+figure|back\s+view/i.test(
    text
  );
}

/**
 * 模块 3：爆款实拍参考图「0 串脸偷神态」增强。
 * 仅在近景/半身人像 + 角色已有 3D 骨相向量 + GNM Worker 在线时执行；
 * 任何离线、全身小脸、未检出人脸或异常场景均静默返回 null，回退原有双轨融图。
 */
async function maybeExtractStyleRefGnmPosePrior(params: {
  personaId: string;
  styleReferenceImageUrl?: string;
  styleReferenceDna?: PhotoReferenceDna | null;
  useGnm3dGuidance: boolean;
  deps: PhotoShootDeps;
}): Promise<{
  clayUrl: string;
  depthUrl: string;
  poseDeg: { yaw: number; pitch: number; roll: number };
} | null> {
  if (!params.styleReferenceImageUrl || !params.useGnm3dGuidance) return null;
  if (isStyleRefFullBodyOrSmallFace(params.styleReferenceDna)) return null;

  const labDir = params.deps.gnmLabDir || GNM_LAB_DIR;
  const offlineId = getPersonaGnmIdentityVectorOffline(params.personaId, labDir);
  if (!offlineId || offlineId.identity.length === 0) return null;

  const probeFn = params.deps.probeGnmWorkerFn || probeGnmWorkerHealth;
  const transferFn = params.deps.transferGnmPoseFn || callGnmTransferPose;
  const loadBuf = params.deps.loadImageBufferFn || loadImageUrlAsBuffer;

  try {
    const health = await probeFn({
      fetchFn: params.deps.gnmFetchFn,
      tunnelFile: params.deps.gnmTunnelFile,
    });
    if (!health.reachable) return null;

    const refBuf = await loadBuf(params.styleReferenceImageUrl);
    if (!refBuf || refBuf.length === 0) return null;
    const transferred = await transferFn(
      {
        referenceImageBase64: refBuf.toString('base64'),
        targetIdentity: offlineId.identity,
        expressionScale: 1.0,
        width: 512,
        height: 640,
      },
      {
        fetchFn: params.deps.gnmFetchFn,
        tunnelFile: params.deps.gnmTunnelFile,
      }
    );

    if (!transferred?.clayPngBase64 || !transferred?.depthPngBase64) return null;
    const stamp = `ps-steal-${crypto.randomUUID().slice(0, 8)}`;
    const clayUrl = savePhotoShootPriorBinary(
      labDir,
      `${stamp}-clay.png`,
      Buffer.from(transferred.clayPngBase64, 'base64')
    );
    const depthUrl = savePhotoShootPriorBinary(
      labDir,
      `${stamp}-depth.png`,
      Buffer.from(transferred.depthPngBase64, 'base64')
    );
    return {
      clayUrl,
      depthUrl,
      poseDeg: transferred.poseDeg,
    };
  } catch {
    // 离线、无人脸、超时或任何异常一律静默降级至原双轨融图
    return null;
  }
}

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency: number
): Promise<void> {
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, tasks.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < tasks.length) {
      const idx = cursor++;
      const fn = tasks[idx];
      if (fn) await fn();
    }
  });
  await Promise.all(workers);
}

export function listPhotoShoots(
  personaId?: string,
  customStorePath?: string
): IpPhotoShootEntity[] {
  const all = loadStore(customStorePath).photoShoots || [];
  const cleanId = (personaId || '').trim();
  const filtered = cleanId ? all.filter((s) => s.personaId === cleanId) : all;
  return filtered
    .slice()
    .sort(
      (a, b) =>
        b.createdAt.localeCompare(a.createdAt) || b.updatedAt.localeCompare(a.updatedAt)
    );
}

export function getPhotoShootById(
  shootId: string,
  customStorePath?: string
): IpPhotoShootEntity | null {
  const all = loadStore(customStorePath).photoShoots || [];
  return all.find((s) => s.id === shootId) || null;
}

export function listPhotoCampaigns(
  personaId?: string,
  customStorePath?: string
): PhotoCampaignIdea[] {
  const all = loadStore(customStorePath).photoCampaigns || [];
  const cleanId = (personaId || '').trim();
  const filtered = cleanId ? all.filter((c) => c.personaId === cleanId) : all;
  return filtered.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function deletePhotoCampaign(
  campaignId: string,
  customStorePath?: string
): boolean {
  let deleted = false;
  mutateStore((s) => {
    if (!Array.isArray(s.photoCampaigns)) return;
    const idx = s.photoCampaigns.findIndex((c) => c.id === campaignId);
    if (idx >= 0) {
      s.photoCampaigns.splice(idx, 1);
      deleted = true;
    }
  }, customStorePath);
  return deleted;
}

/**
 * Agent 视觉运营总监：按当前 IP 档案、赛道、目标平台与历史已拍去重，
 * 一次产出 4~6 套差异化多场景拍摄企划并持久化保存（0 生图额度消耗）。
 */
export async function generateAndSavePhotoCampaigns(
  input: {
    personaId: string;
    platformId?: string;
    directionHint?: string;
    campaignCount?: number;
    shotsPerCampaign?: number;
    replaceExisting?: boolean;
  },
  deps: PhotoShootDeps = {}
): Promise<{ batchTheme: string; campaigns: PhotoCampaignIdea[] }> {
  const store = loadStore(deps.customStorePath);
  const persona = store.personas.find((p) => p.id === input.personaId);
  if (!persona) {
    throw new Error('所选个人 IP 不存在');
  }

  const recentShootTitles = [
    ...(store.photoShoots || [])
      .filter((s) => s.personaId === persona.id)
      .slice(0, 10)
      .map((s) => s.title),
    ...(store.photoCampaigns || [])
      .filter((c) => c.personaId === persona.id)
      .slice(0, 8)
      .map((c) => c.title),
  ];

  const settings = deps.settingsOverride || getEffectiveSettings();
  const planFn = deps.planCampaignsFn || planPhotoCampaignIdeas;

  const out = await planFn({
    persona,
    platformId: input.platformId,
    directionHint: input.directionHint,
    campaignCount: input.campaignCount ?? 5,
    shotsPerCampaign: input.shotsPerCampaign ?? 4,
    recentShootTitles,
    settings,
  });

  mutateStore((s) => {
    if (!Array.isArray(s.photoCampaigns)) s.photoCampaigns = [];
    const others = s.photoCampaigns.filter((c) => c.personaId !== persona.id);
    const prevMine = input.replaceExisting
      ? []
      : s.photoCampaigns.filter((c) => c.personaId === persona.id).slice(0, 12);
    s.photoCampaigns = [...out.campaigns, ...prevMine, ...others];
  }, deps.customStorePath);

  return { batchTheme: out.batchTheme, campaigns: out.campaigns };
}

async function normalizeAndPersistSingleRefUrl(
  rawUrl: string | undefined,
  opts: {
    prefix: string;
    fallbackUrl?: string;
    fallbackUrls?: string[];
    importFn?: typeof importReferenceImageFromUrl;
  }
): Promise<string | undefined> {
  const clean = (rawUrl || '').trim();
  if (!clean) return undefined;
  if (clean.startsWith('data:image/')) {
    return saveDataUrlToMedia(clean, opts.prefix);
  }
  if (isExternalOrProxyImageUrl(clean)) {
    const doImport = opts.importFn || importReferenceImageFromUrl;
    try {
      const imported = await doImport({
        url: clean,
        fallbackUrl: opts.fallbackUrl,
        fallbackUrls: opts.fallbackUrls,
        saveToCollection: false,
        sourceType: 'web',
      });
      return imported.imageUrl;
    } catch (err) {
      throw new PhotoShootInputError(
        err instanceof Error ? `参考图读取失败：${err.message}` : '参考图无法读取，请换一张图或重新上传'
      );
    }
  }
  return clean;
}

/**
 * 自由想法裂变预览：用户输入一句话想法，由多镜导演 Agent 裂变为 N 张不同景别/背景/动作的分镜草案
 * （仅返回创作者可读字段，零底层工程提示词泄露、0 生图额度消耗）。
 */
async function normalizeAndPersistExtraStyleRefs(
  rawUrls?: string[],
  primaryUrl?: string,
  importFn?: typeof importReferenceImageFromUrl
): Promise<string[]> {
  if (!Array.isArray(rawUrls) || rawUrls.length === 0) return [];
  const seen = new Set<string>();
  const cleanPrimary = (primaryUrl || '').trim();
  if (cleanPrimary) seen.add(cleanPrimary);

  const out: string[] = [];
  for (const item of rawUrls) {
    if (out.length >= 2) break;
    const raw = typeof item === 'string' ? item.trim() : '';
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    const persisted = await normalizeAndPersistSingleRefUrl(raw, {
      prefix: 'shoot-moodboard-ref',
      importFn,
    });
    if (!persisted) continue;
    if (persisted !== raw) {
      if (seen.has(persisted)) continue;
      seen.add(persisted);
    }
    out.push(persisted);
  }
  return out;
}

function resolvePoseRefFromInput(input: {
  poseRefId?: string;
  poseRefImageUrl?: string;
  styleReferenceImageUrl?: string;
}): {
  poseRefId?: string;
  poseRefImageUrl?: string;
  poseRefTitle?: string;
  poseRefDescription?: string;
  effectiveStyleReferenceImageUrl?: string;
} {
  let poseRefId = (input.poseRefId || '').trim() || undefined;
  let poseRefImageUrl = (input.poseRefImageUrl || '').trim() || undefined;
  let effectiveStyleReferenceImageUrl = (input.styleReferenceImageUrl || '').trim() || undefined;

  // 若瀑布流「姿势库」频道把 /poses/*.webp 传进 styleReferenceImageUrl，自动归类为 poseRef，防止错当成实拍光影图
  if (!poseRefImageUrl && effectiveStyleReferenceImageUrl?.startsWith('/poses/')) {
    poseRefImageUrl = effectiveStyleReferenceImageUrl;
    effectiveStyleReferenceImageUrl = undefined;
  }

  let matched = poseRefId ? getPoseLibraryItemById(poseRefId) : null;
  if (!matched && poseRefImageUrl?.startsWith('/poses/')) {
    const cleanUrl = poseRefImageUrl.split('?')[0] || poseRefImageUrl;
    matched =
      loadPoseLibraryItems().find((item) => item.imageUrl === cleanUrl) || null;
  }

  if (matched) {
    poseRefId = matched.id;
    poseRefImageUrl = poseRefImageUrl || matched.imageUrl;
  }

  return {
    poseRefId,
    poseRefImageUrl,
    poseRefTitle: matched?.title,
    poseRefDescription: matched?.description || matched?.promptSpec,
    effectiveStyleReferenceImageUrl,
  };
}

export async function previewPhotoIdeaShots(
  input: {
    personaId: string;
    ideaBrief: string;
    sceneId?: string;
    platformId?: string;
    aspectRatio?: AspectRatio;
    outfitNote?: string;
    shotCount?: number;
    realismSkillId?: string;
    poseRefId?: string;
    poseRefImageUrl?: string;
    styleReferenceImageUrl?: string;
    styleReferenceFallbackUrl?: string;
    styleReferenceFallbackUrls?: string[];
    extraStyleReferenceUrls?: string[];
    styleReferenceMode?: PhotoReferenceFusionMode;
    storylineMode?: boolean;
    useGnm3dGuidance?: boolean;
    candidStoryMode?: boolean;
  },
  deps: PhotoShootDeps = {}
): Promise<{
  seriesTitle: string;
  directorSummary: string;
  aspectRatio: AspectRatio;
  shots: PhotoCampaignShotDraft[];
}> {
  const store = loadStore(deps.customStorePath);
  const persona = store.personas.find((p) => p.id === input.personaId);
  if (!persona) throw new PhotoShootInputError('所选个人 IP 不存在');

  const ideaBrief = (input.ideaBrief || '').trim();
  const scene = input.sceneId ? getPhotoSceneTemplateById(input.sceneId) : null;
  const resolvedPose = resolvePoseRefFromInput(input);
  const styleReferenceImageUrl = await normalizeAndPersistSingleRefUrl(
    resolvedPose.effectiveStyleReferenceImageUrl,
    {
      prefix: 'shoot-style-ref',
      fallbackUrl: input.styleReferenceFallbackUrl,
      fallbackUrls: input.styleReferenceFallbackUrls,
      importFn: deps.importReferenceImageFromUrlFn,
    }
  );
  const extraStyleReferenceUrls = await normalizeAndPersistExtraStyleRefs(
    input.extraStyleReferenceUrls,
    styleReferenceImageUrl,
    deps.importReferenceImageFromUrlFn
  );
  const hasAnyStyleRef = Boolean(styleReferenceImageUrl || extraStyleReferenceUrls.length > 0);
  const styleReferenceMode = hasAnyStyleRef
    ? normalizePhotoReferenceFusionMode(input.styleReferenceMode)
    : undefined;
  if (!ideaBrief && !scene && !hasAnyStyleRef && !resolvedPose.poseRefImageUrl) {
    throw new PhotoShootInputError('请输入一句拍摄想法、选择姿势参考图、上传实拍参考图，或选择一个经典场景种子');
  }

  const platform = input.platformId ? getIpPlatformCardById(input.platformId) : null;
  const fallbackRatio: AspectRatio =
    platform?.defaultAspectRatio === '16:9' || platform?.defaultAspectRatio === '4:3'
      ? platform.defaultAspectRatio
      : '9:16';
  const aspectRatio = normalizePhotoAspectRatio(input.aspectRatio, fallbackRatio);
  const candidStoryMode = Boolean(input.candidStoryMode);
  const storylineMode = Boolean(input.storylineMode);
  const shotCount = candidStoryMode ? 4 : normalizePhotoBatchCount(input.shotCount, 4);
  const slots = buildPhotoShootReferenceSlots({
    persona,
    poseRefImageUrl: resolvedPose.poseRefImageUrl,
    poseRefTitle: resolvedPose.poseRefTitle,
    poseRefDescription: resolvedPose.poseRefDescription,
    styleReferenceImageUrl,
    extraStyleReferenceUrls,
    styleReferenceMode,
  });

  const useGnm3dGuidance = input.useGnm3dGuidance !== false;
  const gnmPack = useGnm3dGuidance
    ? getPersonaGnmIdentityPack(persona.id, deps.gnmLabDir || GNM_LAB_DIR)
    : null;
  const availableMultiviewAngles =
    gnmPack && gnmPack.status === 'ready' ? gnmPack.multiview.map((m) => m.angleKey) : undefined;

  const settings = deps.settingsOverride || getEffectiveSettings();
  const multiFn = deps.planMultiShotFn || planMultiShotPhotoShoot;
  const extractDnaFn = deps.extractReferenceDnaFn || extractReferencePhotoDna;
  const timeoutMs = Math.max(500, deps.previewTimeoutMs ?? PREVIEW_IDEA_TIMEOUT_MS);

  const timeoutCtrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      timeoutCtrl.abort(new Error('PREVIEW_IDEA_TIMEOUT'));
      reject(
        new PhotoShootTimeoutError(
          `AI 拆解分镜思路超时（${Math.round(timeoutMs / 1000)}秒），请稍后重试或简化拍摄想法`
        )
      );
    }, timeoutMs);
  });

  const runPreview = async () => {
    const styleReferenceDna = styleReferenceImageUrl
      ? await extractDnaFn({ imageUrl: styleReferenceImageUrl, settings })
      : null;

    return multiFn({
      persona,
      ideaBrief: ideaBrief || undefined,
      sceneId: scene?.id,
      platformId: platform?.id,
      aspectRatio,
      shotCount,
      outfitNote: (input.outfitNote || '').trim() || undefined,
      realismSkillId: input.realismSkillId,
      styleReferenceMode,
      styleReferenceDna,
      storylineMode,
      gnmAngleProfile: gnmPack?.status === 'ready' ? gnmPack.anglePreference : null,
      candidStoryMode,
      availableMultiviewAngles,
      slots,
      settings,
      signal: timeoutCtrl.signal,
    });
  };

  let planned: Awaited<ReturnType<typeof multiFn>>;
  try {
    planned = await Promise.race([runPreview(), timeoutPromise]);
  } catch (err) {
    if (err instanceof PhotoShootTimeoutError) {
      throw err;
    }
    if (timeoutCtrl.signal.aborted) {
      throw new PhotoShootTimeoutError(
        `AI 拆解分镜思路超时（${Math.round(timeoutMs / 1000)}秒），请稍后重试或简化拍摄想法`
      );
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }

  return {
    seriesTitle: planned.seriesTitle,
    directorSummary: planned.directorSummary,
    aspectRatio,
    // 严格剥离 imagePrompt，只返回创作者可读分镜草稿
    shots: planned.shots.map((sh) => ({
      id: sh.id,
      shotTitle: sh.shotTitle,
      shotType: sh.shotType,
      sceneDetail: sh.sceneDetail,
      poseAndMood: sh.poseAndMood,
      angleIntent: sh.angleIntent,
      expressionPreset: sh.expressionPreset,
    })),
  };
}

function getPersonaFaceLockUrl(persona: PersonaEntity): string | undefined {
  const faceVariant =
    persona.variants.find(
      (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
    ) || null;
  const url = (
    faceVariant?.committedImageUrl ||
    faceVariant?.candidates[0]?.imageUrl ||
    persona.coverImageUrl ||
    ''
  ).trim();
  return url || undefined;
}

const inFlightQaRuns = new Map<string, Promise<void>>();

interface ActiveShootBatchGroup {
  totalPlannedShots: number;
  refundedTotal: number;
  refundFn?: (count: number, reason: string) => void;
}

interface ActiveShootJobEntry {
  controller: AbortController;
  shootId: string;
  plannedShotCount: number;
  cancelled: boolean;
  refundedCount: number;
  refundFn?: (count: number, reason: string) => void;
  batchGroup?: ActiveShootBatchGroup;
  customStorePath?: string;
}

const activePhotoShootJobs = new Map<string, ActiveShootJobEntry>();

function createLinkedAbortController(externalSignal?: AbortSignal): {
  controller: AbortController;
  cleanup: () => void;
} {
  const controller = new AbortController();
  if (!externalSignal) {
    return { controller, cleanup: () => {} };
  }
  if (externalSignal.aborted) {
    controller.abort();
    return { controller, cleanup: () => {} };
  }
  const onAbort = () => controller.abort();
  externalSignal.addEventListener('abort', onAbort, { once: true });
  return {
    controller,
    cleanup: () => externalSignal.removeEventListener('abort', onAbort),
  };
}

export interface CancelPhotoShootResult {
  shoot: IpPhotoShootEntity;
  cancelled: boolean;
  refundedCredits: number;
}

/**
 * 手动中止正在进行的场景写真拍摄任务：
 * - 立即触发 AbortController 取消在途上游请求；
 * - 已有成功成片则转为 ready，否则转为 error 并记录 `已手动取消拍摄`；
 * - 原子计算并退回未完成张数额度（幂等防重复退费，与后台回调共享已退费计数）。
 */
export function cancelPhotoShootGeneration(
  shootId: string,
  opts?: {
    customStorePath?: string;
    onRefund?: (count: number, reason: string) => void;
  }
): CancelPhotoShootResult | null {
  const activeEntry = activePhotoShootJobs.get(shootId);
  if (activeEntry) {
    activeEntry.cancelled = true;
    activeEntry.controller.abort();
  }

  const effectiveStorePath = opts?.customStorePath ?? activeEntry?.customStorePath;
  let updatedShoot: IpPhotoShootEntity | null = null;
  let didCancel = false;
  let toRefund = 0;

  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === shootId);
    if (!target) return;

    if (target.generationStatus !== 'generating') {
      updatedShoot = { ...target, candidates: [...target.candidates] };
      return;
    }

    const now = new Date().toISOString();
    const succeeded = target.candidates.length;
    const planned = Math.max(
      succeeded,
      target.plannedShotCount || activeEntry?.plannedShotCount || succeeded
    );
    const uncompleted = Math.max(0, planned - succeeded);
    const alreadyRefunded = Math.max(
      target.refundedShotCount || 0,
      activeEntry?.refundedCount || 0
    );
    toRefund = Math.max(0, uncompleted - alreadyRefunded);

    target.completedShotCount = succeeded;
    target.failedShotCount = uncompleted;
    target.generationStatus = succeeded > 0 ? 'ready' : 'error';
    target.generationError = '已手动取消拍摄';
    target.refundedShotCount = alreadyRefunded + toRefund;
    target.updatedAt = now;

    if (activeEntry) {
      activeEntry.refundedCount = alreadyRefunded + toRefund;
      if (activeEntry.batchGroup) {
        activeEntry.batchGroup.refundedTotal += toRefund;
      }
    }

    didCancel = true;
    updatedShoot = { ...target, candidates: [...target.candidates] };
  }, effectiveStorePath);

  if (!updatedShoot) return null;

  if (toRefund > 0) {
    const refundCallback =
      activeEntry?.refundFn || activeEntry?.batchGroup?.refundFn || opts?.onRefund;
    refundCallback?.(toRefund, `手动取消场景写真拍摄退回未完成 ${toRefund} 次`);
  }

  return {
    shoot: updatedShoot,
    cancelled: didCancel,
    refundedCredits: toRefund,
  };
}

export interface OrphanPhotoShootRecoveryResult {
  recoveredCount: number;
  recoveredReadyCount: number;
  recoveredErrorCount: number;
}

/**
 * 服务启动时恢复因进程重启残留的 generating 状态写真组：
 * - 已有成功成片的安全转为 ready；
 * - 无成片的安全转为 error 并提示「服务重启中断了上次拍摄」。
 */
export function recoverOrphanGeneratingPhotoShoots(
  customStorePath?: string
): OrphanPhotoShootRecoveryResult {
  const result: OrphanPhotoShootRecoveryResult = {
    recoveredCount: 0,
    recoveredReadyCount: 0,
    recoveredErrorCount: 0,
  };

  mutateStore((s) => {
    const shoots = s.photoShoots || [];
    if (shoots.length === 0) return;
    const now = new Date().toISOString();

    for (const shoot of shoots) {
      if (shoot.generationStatus !== 'generating') continue;
      if (activePhotoShootJobs.has(shoot.id)) continue;

      const succeeded = shoot.candidates.length;
      const planned = Math.max(succeeded, shoot.plannedShotCount || succeeded);
      shoot.completedShotCount = succeeded;
      shoot.failedShotCount = Math.max(0, planned - succeeded);
      if (succeeded > 0) {
        shoot.generationStatus = 'ready';
        shoot.generationError = undefined;
        result.recoveredReadyCount += 1;
      } else {
        shoot.generationStatus = 'error';
        shoot.generationError = '服务重启中断了上次拍摄';
        result.recoveredErrorCount += 1;
      }
      shoot.updatedAt = now;
      result.recoveredCount += 1;
    }
  }, customStorePath);

  return result;
}

function qaInFlightKey(shootId: string, candidateId: string): string {
  return `${shootId}:${candidateId}`;
}

async function runAsync3dPoseDiversityQa(params: {
  shootId: string;
  candidates: CandidateImage[];
  customStorePath?: string;
  deps?: PhotoShootDeps;
}): Promise<void> {
  if (params.candidates.length === 0) return;
  const deps = params.deps || {};
  const probeFn = deps.probeGnmWorkerFn || probeGnmWorkerHealth;
  const analyzeFn = deps.analyzeGnmPoseFn || callGnmAnalyzePose;
  const loadBuf = deps.loadImageBufferFn || loadImageUrlAsBuffer;

  try {
    const health = await probeFn({
      fetchFn: deps.gnmFetchFn,
      tunnelFile: deps.gnmTunnelFile,
    });
    if (!health.reachable) return;

    const latestShoot = getPhotoShootById(params.shootId, params.customStorePath);
    const targetCandidates = (latestShoot?.candidates || params.candidates).slice(0, 6);
    if (targetCandidates.length === 0) return;

    const payloadImages: Array<{ id: string; label: string; imageBase64: string }> = [];
    for (const cand of targetCandidates) {
      try {
        const loadedBuf = await loadBuf(cand.imageUrl);
        if (!loadedBuf || loadedBuf.length === 0) continue;
        payloadImages.push({
          id: cand.id,
          label: cand.shotTitle || cand.id,
          imageBase64: loadedBuf.toString('base64'),
        });
      } catch {
        // skip unreadable candidate
      }
    }
    if (payloadImages.length === 0) return;

    const resp = await analyzeFn(
      { images: payloadImages },
      { fetchFn: deps.gnmFetchFn, tunnelFile: deps.gnmTunnelFile }
    );
    const items = Array.isArray(resp?.items) ? resp.items : [];
    if (items.length === 0) return;

    const evaluated = evaluatePhotoShoot3dPoseDiversity(
      items.map((it) => ({
        candidateId: it.id,
        detected: it.detected,
        poseDeg: it.poseDeg,
        tags: it.tags,
        topOpenxr: it.topOpenxr,
      }))
    );

    mutateStore((store) => {
      const shoot = (store.photoShoots || []).find((s) => s.id === params.shootId);
      if (!shoot) return;
      for (const cand of shoot.candidates) {
        const summary = evaluated.candidateSummaries.get(cand.id);
        if (summary) {
          cand.gnm3dPoseSummary = summary;
        }
      }
      if (evaluated.groupQa) {
        shoot.poseDiversityQa = evaluated.groupQa;
      }
      shoot.updatedAt = new Date().toISOString();
    }, params.customStorePath);
  } catch {
    // Worker 离线或分析异常时静默跳过，绝不影响原有视觉 QA
  }
}

function scheduleAsyncPhotoQa(params: {
  shootId: string;
  candidates: CandidateImage[];
  faceLockImageUrl?: string;
  styleReferenceImageUrl?: string;
  productImageUrl?: string;
  sceneName: string;
  aspectRatio: AspectRatio;
  plannedShots?: PhotoCampaignShotDraft[];
  priorFixContext?: PhotoShootQaPriorFixContext;
  expectedRunVersions?: Map<string, number>;
  visualStyle?: PersonaEntity['profile']['visualStyle'];
  realismSkillId?: string;
  settings: ProviderSettings;
  runQaFn: typeof runPhotoShootVisionQa;
  customStorePath?: string;
  deps?: PhotoShootDeps;
  skip3dPoseQa?: boolean;
}): Promise<void> {
  const tasks = params.candidates.map((cand) => {
    const key = qaInFlightKey(params.shootId, cand.id);
    const expectedVersion =
      params.expectedRunVersions?.get(cand.id) ?? cand.qaReview?.runVersion ?? 1;
    const matchedDraft = params.plannedShots?.find(
      (s) => s.shotTitle && cand.shotTitle && s.shotTitle === cand.shotTitle
    );
    const shotBrief =
      cand.shotTitle || cand.shotType || cand.sceneDetail || matchedDraft
        ? {
            shotTitle: cand.shotTitle || matchedDraft?.shotTitle,
            shotType: cand.shotType || matchedDraft?.shotType,
            sceneDetail: cand.sceneDetail || matchedDraft?.sceneDetail,
            poseAndMood: matchedDraft?.poseAndMood,
          }
        : undefined;

    const runPromise = (async () => {
      let review: VisionQaReview;
      try {
        review = await params.runQaFn({
          candidateImageUrl: cand.imageUrl,
          faceLockImageUrl: params.faceLockImageUrl,
          styleReferenceImageUrl: params.styleReferenceImageUrl,
          productImageUrl: params.productImageUrl,
          sceneName: cand.shotTitle ? `${params.sceneName} · ${cand.shotTitle}` : params.sceneName,
          aspectRatio: params.aspectRatio,
          shotPlan: cand.shotPlan,
          shotBrief,
          priorFixContext: params.priorFixContext,
          visualStyle: params.visualStyle,
          realismSkillId: params.realismSkillId,
          settings: params.settings,
        });
      } catch (err) {
        const safeErr = sanitizeQaErrorInfo(err);
        review = {
          status: 'error',
          summary: safeErr.summary,
          issues: [],
          errorCode: safeErr.errorCode,
          retryable: true,
          checkedAt: new Date().toISOString(),
          rubricSource: 'ip-photo-qa',
        };
      }
      try {
        mutateStore((store) => {
          const shoot = (store.photoShoots || []).find((s) => s.id === params.shootId);
          if (!shoot) return;
          const target = shoot.candidates.find((c) => c.id === cand.id);
          if (!target) return;
          const currentVersion = target.qaReview?.runVersion ?? 0;
          if (currentVersion > expectedVersion) {
            // 过期异步回调不得覆盖最新版本的质检结果
            return;
          }
          target.qaReview = {
            ...review,
            runVersion: expectedVersion,
          };
          shoot.updatedAt = new Date().toISOString();
        }, params.customStorePath);
      } catch {
        // ignore if shoot or store was removed before QA finished
      }
    })().finally(() => {
      if (inFlightQaRuns.get(key) === runPromise) {
        inFlightQaRuns.delete(key);
      }
    });

    inFlightQaRuns.set(key, runPromise);
    return runPromise;
  });

  const poseQaTask = params.skip3dPoseQa
    ? Promise.resolve()
    : runAsync3dPoseDiversityQa({
        shootId: params.shootId,
        candidates: params.candidates,
        customStorePath: params.customStorePath,
        deps: params.deps,
      });

  return Promise.allSettled([...tasks, poseQaTask]).then(() => undefined);
}

/**
 * 仅重新执行单张写真候选图的视觉质检：
 * - 不消耗生图额度，不调用生图或重修接口；
 * - 同一候选图正在质检时自动防重复点击（deduped=true）；
 * - 使用单调递增 runVersion 保证过期回调无法覆盖最新质检状态。
 */
export async function retryPhotoShootCandidateQa(
  params: {
    shootId: string;
    candidateId: string;
  },
  deps: PhotoShootDeps = {}
): Promise<{
  shoot: IpPhotoShootEntity;
  candidate: CandidateImage;
  deduped: boolean;
  qaPromise: Promise<void>;
}> {
  const store = loadStore(deps.customStorePath);
  const shoot = (store.photoShoots || []).find((s) => s.id === params.shootId);
  if (!shoot) throw new Error('场景写真记录不存在');
  const targetCand = shoot.candidates.find((c) => c.id === params.candidateId);
  if (!targetCand) throw new Error('待重新质检的写真图片不存在');

  const key = qaInFlightKey(shoot.id, targetCand.id);
  const existingRun = inFlightQaRuns.get(key);
  if (existingRun) {
    return {
      shoot,
      candidate: targetCand,
      deduped: true,
      qaPromise: existingRun,
    };
  }

  const persona = store.personas.find((p) => p.id === shoot.personaId);
  const settings = deps.settingsOverride || getEffectiveSettings();
  const qaFn = deps.runQaFn || runPhotoShootVisionQa;
  const now = new Date().toISOString();
  const nextVersion = (targetCand.qaReview?.runVersion || 0) + 1;

  let updatedShoot: IpPhotoShootEntity = shoot;
  let updatedCandidate: CandidateImage = targetCand;
  mutateStore((s) => {
    const sh = (s.photoShoots || []).find((x) => x.id === params.shootId);
    if (!sh) return;
    const cand = sh.candidates.find((c) => c.id === params.candidateId);
    if (!cand) return;
    cand.qaReview = {
      status: 'pending',
      summary: '正在重新执行视觉质检，原图已可直接使用…',
      issues: [],
      checkedAt: now,
      rubricSource: 'ip-photo-qa',
      runVersion: nextVersion,
    };
    sh.updatedAt = now;
    updatedShoot = { ...sh, candidates: [...sh.candidates] };
    updatedCandidate = { ...cand };
  }, deps.customStorePath);

  const parentCand = targetCand.parentCandidateId
    ? shoot.candidates.find((c) => c.id === targetCand.parentCandidateId)
    : undefined;
  const priorFixContext: PhotoShootQaPriorFixContext | undefined =
    parentCand && parentCand.qaReview?.issues && parentCand.qaReview.issues.length > 0
      ? {
          editScope: targetCand.editScope || 'whole_image_constrained',
          originalIssues: parentCand.qaReview.issues,
        }
      : undefined;

  const qaPromise = scheduleAsyncPhotoQa({
    shootId: shoot.id,
    candidates: [updatedCandidate],
    faceLockImageUrl: persona ? getPersonaFaceLockUrl(persona) : undefined,
    styleReferenceImageUrl: shoot.styleReferenceImageUrl,
    productImageUrl: shoot.productImageUrl,
    sceneName: shoot.sceneName,
    aspectRatio: updatedCandidate.aspectRatio || shoot.aspectRatio,
    plannedShots: shoot.plannedShots,
    priorFixContext,
    expectedRunVersions: new Map([[updatedCandidate.id, nextVersion]]),
    visualStyle: shoot.visualStyle,
    realismSkillId: shoot.realismSkillId,
    settings,
    runQaFn: qaFn,
    customStorePath: deps.customStorePath,
  });

  return {
    shoot: updatedShoot,
    candidate: updatedCandidate,
    deduped: false,
    qaPromise,
  };
}

export interface CreatePhotoShootInput {
  personaId: string;
  sceneId?: string;
  campaignId?: string;
  campaignTitle?: string;
  sceneSetting?: string;
  lightingMood?: string;
  platformId?: string;
  aspectRatio?: AspectRatio;
  outfitVariantId?: string;
  outfitNote?: string;
  customPromptNote?: string;
  plannedShots?: PhotoCampaignShotDraft[];
  productImageUrl?: string;
  productName?: string;
  poseRefId?: string;
  poseRefImageUrl?: string;
  styleReferenceImageUrl?: string;
  styleReferenceFallbackUrl?: string;
  styleReferenceFallbackUrls?: string[];
  extraStyleReferenceUrls?: string[];
  styleReferenceMode?: PhotoReferenceFusionMode;
  storylineMode?: boolean;
  batchCount?: number;
  realismSkillId?: string;
  directorStrategy?: PhotoShootDirectorStrategy;
  colabRefinerStrength?: PhotoRealismRefinerStrength;
  useGnm3dGuidance?: boolean;
  candidStoryMode?: boolean;
  signal?: AbortSignal;
}

export interface CreatePhotoShootOutput {
  shoot: IpPhotoShootEntity;
  executedCandidates: CandidateImage[];
  succeededCount: number;
  failedCount: number;
  qaPromise: Promise<void>;
}

interface PreparedShootContext {
  persona: PersonaEntity;
  scene: ReturnType<typeof getPhotoSceneTemplateById>;
  platform: ReturnType<typeof getIpPlatformCardById>;
  aspectRatio: AspectRatio;
  batchCount: number;
  customNote: string;
  campaignTitle?: string;
  sceneSetting?: string;
  lightingMood?: string;
  outfitNote?: string;
  productImageUrl?: string;
  productName?: string;
  poseRefId?: string;
  poseRefImageUrl?: string;
  poseRefTitle?: string;
  poseRefDescription?: string;
  styleReferenceImageUrl?: string;
  styleReferenceFallbackUrl?: string;
  styleReferenceFallbackUrls?: string[];
  extraStyleReferenceUrls?: string[];
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceDna?: PhotoReferenceDna | null;
  storylineMode: boolean;
  realismSkillId?: string;
  realismSkillName?: string;
  directorStrategy: PhotoShootDirectorStrategy;
  effectiveFinishMode: 'original' | 'degrade' | 'colab_refiner';
  isRealisticStyle: boolean;
  colabRefinerStrength: PhotoRealismRefinerStrength;
  useGnm3dGuidance: boolean;
  candidStoryMode: boolean;
  gnmIdentityPack: GnmIdentityPackEntity | null;
  gnmPoseStealApplied: boolean;
  realismDegrade?: {
    preset: PhotoDegradePreset;
    strength?: number;
  };
  plannedShots: PhotoCampaignShotDraft[];
  slots: PhotoShootReferenceSlot[];
  sceneName: string;
  title: string;
  contentSignature: string;
  signal?: AbortSignal;
}

async function prepareShootContext(
  input: CreatePhotoShootInput,
  customStorePath?: string,
  gnmLabDir?: string,
  overlayDir?: string,
  importFn?: typeof importReferenceImageFromUrl
): Promise<PreparedShootContext> {
  const store = loadStore(customStorePath);
  const persona = store.personas.find((p) => p.id === input.personaId);
  if (!persona) {
    throw new PhotoShootInputError('所选个人 IP 不存在');
  }

  const existingCampaign = input.campaignId
    ? (store.photoCampaigns || []).find((c) => c.id === input.campaignId)
    : null;

  const scene = input.sceneId ? getPhotoSceneTemplateById(input.sceneId) : null;
  const customNote = (input.customPromptNote || '').trim();
  const campaignTitle =
    (input.campaignTitle || existingCampaign?.title || '').trim().slice(0, 60) || undefined;
  const sceneSetting =
    (input.sceneSetting || existingCampaign?.sceneSetting || '').trim().slice(0, 260) || undefined;
  const lightingMood =
    (input.lightingMood || existingCampaign?.lightingMood || '').trim().slice(0, 120) || undefined;
  const plannedShots = normalizePlannedShotsInput(
    input.plannedShots && input.plannedShots.length > 0
      ? input.plannedShots
      : existingCampaign?.shots
  );

  const resolvedPose = resolvePoseRefFromInput(input);
  const styleReferenceImageUrl = await normalizeAndPersistSingleRefUrl(
    resolvedPose.effectiveStyleReferenceImageUrl,
    {
      prefix: 'shoot-style-ref',
      fallbackUrl: input.styleReferenceFallbackUrl,
      fallbackUrls: input.styleReferenceFallbackUrls,
      importFn,
    }
  );
  const extraStyleReferenceUrls = await normalizeAndPersistExtraStyleRefs(
    input.extraStyleReferenceUrls,
    styleReferenceImageUrl,
    importFn
  );
  const hasAnyStyleRef = Boolean(styleReferenceImageUrl || extraStyleReferenceUrls.length > 0);
  const hasPoseRef = Boolean(resolvedPose.poseRefImageUrl);
  const styleReferenceMode = hasAnyStyleRef
    ? normalizePhotoReferenceFusionMode(input.styleReferenceMode)
    : undefined;
  const storylineMode = Boolean(input.storylineMode);

  if (
    !scene &&
    !customNote &&
    !campaignTitle &&
    !sceneSetting &&
    plannedShots.length === 0 &&
    !hasAnyStyleRef &&
    !hasPoseRef
  ) {
    throw new Error('请输入拍摄想法、选择姿势参考图、上传实拍参考图、选择一个 Agent 企划，或选择场景模板');
  }

  const platform = input.platformId
    ? getIpPlatformCardById(input.platformId)
    : existingCampaign?.platformId
      ? getIpPlatformCardById(existingCampaign.platformId)
      : null;
  const explicitPlatformRatio = input.platformId ? platform?.defaultAspectRatio : undefined;
  const samePlatformCampaignRatio =
    !input.platformId ||
    !existingCampaign?.platformId ||
    existingCampaign.platformId === platform?.id
      ? existingCampaign?.recommendedAspectRatio
      : undefined;
  const fallbackRatio: AspectRatio =
    samePlatformCampaignRatio ||
    explicitPlatformRatio ||
    platform?.defaultAspectRatio ||
    '9:16';
  const aspectRatio = normalizePhotoAspectRatio(input.aspectRatio, fallbackRatio);

  const candidStoryMode = Boolean(input.candidStoryMode);
  const requestedCount =
    input.batchCount !== undefined
      ? normalizePhotoBatchCount(input.batchCount, 4)
      : candidStoryMode
        ? 4
        : plannedShots.length > 0
          ? Math.max(1, Math.min(6, plannedShots.length))
          : 4;
  // 若传入了明确分镜列表且未指定更少张数，按张数裁切或扩展
  const effectivePlannedShots =
    plannedShots.length > requestedCount ? plannedShots.slice(0, requestedCount) : plannedShots;

  const productImageUrl = await normalizeAndPersistSingleRefUrl(input.productImageUrl, {
    prefix: 'shoot-product',
    importFn,
  });
  const productName = (input.productName || '').trim().slice(0, 60) || undefined;
  const outfitNote =
    (input.outfitNote || existingCampaign?.outfitSuggestion || '').trim().slice(0, 200) || undefined;

  const slots = buildPhotoShootReferenceSlots({
    persona,
    poseRefImageUrl: resolvedPose.poseRefImageUrl,
    poseRefTitle: resolvedPose.poseRefTitle,
    poseRefDescription: resolvedPose.poseRefDescription,
    styleReferenceImageUrl,
    extraStyleReferenceUrls,
    styleReferenceMode,
    outfitVariantId: input.outfitVariantId,
    productImageUrl,
    productName,
  });

  const resolvedRealism = resolvePhotoRealismSkill(input.realismSkillId);
  const styleOverlay = getVisualStyleOverlayById(persona.profile.visualStyle?.presetId);
  const isRealisticStyle = !styleOverlay || styleOverlay.category === 'realistic';
  const effectiveRealismId =
    (input.realismSkillId || '').trim().toLowerCase() === PHOTO_REALISM_NONE_ID
      ? PHOTO_REALISM_NONE_ID
      : resolvedRealism?.id;
  const effectiveRealismName = resolvedRealism?.shortLabel;
  const colabRefinerStrength: PhotoRealismRefinerStrength = isRealisticStyle
    ? normalizePhotoRealismRefinerStrength(input.colabRefinerStrength, 'off')
    : 'off';
  const directorStrategy = resolvePhotoShootDirectorStrategy(input.directorStrategy);
  const resolvedFinish = resolvePhotoShootEffectiveFinish(resolvedRealism);
  // 开启 Colab FLUX 潜空间精修时跳过 Pass 1 物理噪点微降质，避免双重噪点叠加
  const realismDegrade =
    isRealisticStyle && colabRefinerStrength === 'off' ? resolvedFinish.realismDegrade : undefined;
  const effectiveFinishMode: PreparedShootContext['effectiveFinishMode'] =
    colabRefinerStrength !== 'off'
      ? 'colab_refiner'
      : realismDegrade
        ? 'degrade'
        : 'original';

  const useGnm3dGuidance = input.useGnm3dGuidance !== false;
  const gnmIdentityPack = useGnm3dGuidance
    ? getPersonaGnmIdentityPack(persona.id, gnmLabDir || GNM_LAB_DIR)
    : null;

  const sceneName =
    campaignTitle ||
    scene?.name ||
    (customNote
      ? customNote.slice(0, 20)
      : resolvedPose.poseRefTitle
        ? `姿势大片 · ${resolvedPose.poseRefTitle}`
        : extraStyleReferenceUrls.length > 0
          ? '多图情绪板融合写真'
          : styleReferenceImageUrl
            ? storylineMode
              ? '一日生活故事线写真'
              : '实拍参考图重构'
            : candidStoryMode
              ? '连续抓拍微剧情'
              : storylineMode
                ? '一日生活故事线'
                : '创意多场景写真');
  const title = `${sceneName}${platform ? ` · ${platform.shortLabel}` : ''}`;
  const contentSignature = computePhotoShootContentSignature({
    sceneId: scene?.id || (input.campaignId ? 'campaign' : 'custom'),
    platformId: platform?.id,
    stylePresetId: persona.profile.visualStyle?.presetId,
    realismSkillId: effectiveRealismId,
    directorStrategy,
    hasStyleReference: Boolean(styleReferenceImageUrl),
    hasMoodboardRefs: extraStyleReferenceUrls.length > 0,
    hasPoseReference: hasPoseRef,
    poseRefId: resolvedPose.poseRefId,
    storylineMode,
    styleReferenceMode,
    colabRefinerStrength,
    useGnm3dGuidance,
    candidStoryMode,
    overlayDir,
  });

  return {
    persona,
    scene,
    platform,
    aspectRatio,
    batchCount: requestedCount,
    customNote,
    campaignTitle,
    sceneSetting,
    lightingMood,
    outfitNote,
    productImageUrl,
    productName,
    poseRefId: resolvedPose.poseRefId,
    poseRefImageUrl: resolvedPose.poseRefImageUrl,
    poseRefTitle: resolvedPose.poseRefTitle,
    poseRefDescription: resolvedPose.poseRefDescription,
    styleReferenceImageUrl,
    extraStyleReferenceUrls: extraStyleReferenceUrls.length > 0 ? extraStyleReferenceUrls : undefined,
    styleReferenceMode,
    storylineMode,
    realismSkillId: effectiveRealismId,
    realismSkillName: effectiveRealismName,
    directorStrategy,
    effectiveFinishMode,
    isRealisticStyle,
    colabRefinerStrength,
    useGnm3dGuidance,
    candidStoryMode,
    gnmIdentityPack,
    gnmPoseStealApplied: false,
    realismDegrade,
    plannedShots: effectivePlannedShots,
    slots: enforcePhotoShootSlotCap(slots, MAX_PHOTO_SHOOT_REFERENCE_SLOTS),
    sceneName,
    title,
    contentSignature,
    signal: input.signal,
  };
}

async function resolveShotPlans(
  prep: PreparedShootContext,
  settings: ProviderSettings,
  deps: PhotoShootDeps
): Promise<{
  seriesTitle: string;
  directorSummary: string;
  shots: MultiShotPlannedItem[];
}> {
  // 兼容旧单测：若调用方显式注入了单镜 planPromptFn 且未注入 planMultiShotFn，则走兼容路径
  const useLegacySinglePlan =
    Boolean(deps.planPromptFn) && !deps.planMultiShotFn && prep.plannedShots.length === 0 && !prep.campaignTitle;

  const shouldUseMultiShot =
    !useLegacySinglePlan &&
    (prep.batchCount > 1 ||
      prep.plannedShots.length > 0 ||
      Boolean(prep.campaignTitle) ||
      Boolean(prep.sceneSetting));

  const gnmAngleProfile =
    prep.useGnm3dGuidance && prep.gnmIdentityPack?.status === 'ready'
      ? prep.gnmIdentityPack.anglePreference
      : null;
  const availableMultiviewAngles =
    prep.useGnm3dGuidance && prep.gnmIdentityPack?.status === 'ready'
      ? prep.gnmIdentityPack.multiview.map((m) => m.angleKey)
      : undefined;

  if (shouldUseMultiShot) {
    const multiFn = deps.planMultiShotFn || planMultiShotPhotoShoot;
    return multiFn({
      persona: prep.persona,
      ideaBrief: prep.customNote || undefined,
      campaignTitle: prep.campaignTitle,
      sceneSetting: prep.sceneSetting,
      lightingMood: prep.lightingMood,
      sceneId: prep.scene?.id,
      platformId: prep.platform?.id,
      aspectRatio: prep.aspectRatio,
      shotCount: prep.batchCount,
      outfitNote: prep.outfitNote,
      realismSkillId: prep.realismSkillId,
      directorStrategy: prep.directorStrategy,
      styleReferenceMode: prep.styleReferenceMode,
      styleReferenceDna: prep.styleReferenceDna,
      storylineMode: prep.storylineMode,
      gnmAngleProfile,
      candidStoryMode: prep.candidStoryMode,
      availableMultiviewAngles,
      plannedShots: prep.plannedShots.length > 0 ? prep.plannedShots : undefined,
      slots: prep.slots,
      settings,
      signal: prep.signal,
    });
  }

  const singleFn = deps.planPromptFn || planPhotoShootPrompt;
  const single = await singleFn({
    persona: prep.persona,
    sceneId: prep.scene?.id,
    platformId: prep.platform?.id,
    aspectRatio: prep.aspectRatio,
    outfitNote: prep.outfitNote,
    customPromptNote: prep.customNote || undefined,
    realismSkillId: prep.realismSkillId,
    directorStrategy: prep.directorStrategy,
    styleReferenceMode: prep.styleReferenceMode,
    styleReferenceDna: prep.styleReferenceDna,
    storylineMode: prep.storylineMode,
    gnmAngleProfile,
    candidStoryMode: prep.candidStoryMode,
    availableMultiviewAngles,
    slots: prep.slots,
    settings,
    signal: prep.signal,
  });

  const shots: MultiShotPlannedItem[] = Array.from({ length: prep.batchCount }, (_, idx) => ({
    id: `shot-${crypto.randomUUID().slice(0, 8)}`,
    shotTitle: prep.batchCount > 1 ? `${prep.sceneName} · 角度 ${idx + 1}` : prep.sceneName,
    shotType: '自然实拍',
    sceneDetail: single.directorSummary,
    poseAndMood: '自然松弛的生活状态',
    imagePrompt: single.imagePrompt,
    shotPlan: single.shotPlan,
    angleIntent: single.angleIntent,
    expressionPreset: single.expressionPreset,
  }));

  return {
    seriesTitle: prep.title,
    directorSummary: single.directorSummary,
    shots,
  };
}

async function maybeApplyPass2ColabRefiner(params: {
  prep: PreparedShootContext;
  generated: GeneratedImageResult;
  sceneCue?: string;
  refineFn: typeof refinePhotoRealismViaComfy;
}): Promise<{
  imageUrl: string;
  modelLabel: string;
  realismRefiner?: CandidateImage['realismRefiner'];
}> {
  const { prep, generated, sceneCue, refineFn } = params;
  if (!prep.colabRefinerStrength || prep.colabRefinerStrength === 'off') {
    return { imageUrl: generated.imageUrl, modelLabel: generated.modelLabel };
  }
  try {
    const refined = await refineFn({
      sourceImageUrl: generated.imageUrl,
      strength: prep.colabRefinerStrength,
      sceneCue,
    });
    return {
      imageUrl: refined.imageUrl,
      modelLabel: `${generated.modelLabel} + ${refined.modelLabel}`,
      realismRefiner: refined.meta,
    };
  } catch (err) {
    console.warn(
      `[PhotoShoot] Colab Pass-2 实拍精修降级保留 Pass-1 原图: ${err instanceof Error ? err.message : String(err)}`
    );
    return { imageUrl: generated.imageUrl, modelLabel: generated.modelLabel };
  }
}

/**
 * 统一构造单镜生图请求并校验参考图标签（同步、后台、批量、预编排流式共用同一套逻辑）。
 */
export function buildPhotoShootImageRequest(params: {
  prep: Pick<
    PreparedShootContext,
    'aspectRatio' | 'isRealisticStyle' | 'realismDegrade' | 'slots' | 'signal'
  >;
  prompt: string;
  settings: ProviderSettings;
}): Parameters<typeof generateImageWithProvider>[0] {
  const tagCheck = validatePromptReferenceTagsAgainstSlots(params.prompt, params.prep.slots);
  if (!tagCheck.valid) {
    throw new Error(
      `摄影方案引用了未挂载的参考图编号（${tagCheck.invalidTags.join(', ')}，当前仅挂载 ${tagCheck.slotCount} 张），请重新确认参考图后重试`
    );
  }
  const referenceUrls = params.prep.slots.map((s) => s.imageUrl);
  const cropRightFaceUrls = new Set(
    params.prep.slots.filter((s) => s.cropRightFace).map((s) => s.imageUrl)
  );
  return {
    requireAllReferences: true,
    prompt: params.prompt,
    aspectRatio: params.prep.aspectRatio,
    referenceUrls,
    cropRightFaceUrls: cropRightFaceUrls.size > 0 ? cropRightFaceUrls : undefined,
    inputFidelity: referenceUrls.length > 0 ? 'high' : undefined,
    quality: params.prep.isRealisticStyle ? 'high' : undefined,
    realismDegrade: params.prep.realismDegrade,
    settings: params.settings,
    signal: params.prep.signal,
  };
}

async function executeSingleShotRequestAndPersist(params: {
  shootId: string;
  prep: PreparedShootContext;
  shot: {
    shotTitle?: string;
    shotType?: string;
    sceneDetail?: string;
    poseAndMood?: string;
    imagePrompt: string;
    shotPlan?: PhotoShootShotPlan;
    angleIntent?: PhotoShootAngleIntent;
    expressionPreset?: GnmExpressionPriorKey;
  };
  shotSlotsOverride?: PhotoShootReferenceSlot[];
  settings: ProviderSettings;
  genFn: typeof generateImageWithProvider;
  refineFn: typeof refinePhotoRealismViaComfy;
  customStorePath?: string;
  onPersisted?: (target: IpPhotoShootEntity) => void;
}): Promise<CandidateImage> {
  const { shootId, prep, shot, settings, genFn, refineFn, customStorePath } = params;
  if (prep.signal?.aborted) {
    throw new Error('拍摄任务已取消');
  }
  const routed = params.shotSlotsOverride
    ? {
        slots: enforcePhotoShootSlotCap(params.shotSlotsOverride, MAX_PHOTO_SHOOT_REFERENCE_SLOTS),
        angleIntent: shot.angleIntent,
        attachedAngleRef: params.shotSlotsOverride.some((s) => s.kind === 'face_angle_ref'),
        attachedExpressionPrior: params.shotSlotsOverride.some((s) => s.kind === 'gnm_pose_prior'),
      }
    : attachPerShotGnmReferenceSlots({
        baseSlots: prep.slots,
        pack: prep.gnmIdentityPack,
        shot,
        useGnm3dGuidance: prep.useGnm3dGuidance,
      });

  const req = buildPhotoShootImageRequest({
    prep: {
      ...prep,
      slots: routed.slots,
    },
    prompt: shot.imagePrompt,
    settings,
  });
  const generated: GeneratedImageResult = await genFn(req);
  if (prep.signal?.aborted) {
    throw new Error('拍摄任务已取消');
  }

  const finalVisual = await maybeApplyPass2ColabRefiner({
    prep,
    generated,
    sceneCue: [shot.shotTitle, shot.sceneDetail, shot.poseAndMood].filter(Boolean).join(', '),
    refineFn,
  });
  if (prep.signal?.aborted) {
    throw new Error('拍摄任务已取消');
  }

  const finishedAt = new Date().toISOString();
  const cand: CandidateImage = {
    id: `pcand-${crypto.randomUUID().slice(0, 8)}`,
    imageUrl: finalVisual.imageUrl,
    prompt: shot.imagePrompt,
    viewSpec: `${shot.shotTitle || prep.sceneName} (${prep.aspectRatio})`,
    aspectRatio: prep.aspectRatio,
    skillIdUsed: `photo-scene:${prep.scene?.id || 'multishot'}`,
    skillHashSignature: prep.contentSignature,
    modelLabel: finalVisual.modelLabel,
    referenceUrls: req.referenceUrls || [],
    shotTitle: shot.shotTitle,
    shotType: shot.shotType,
    sceneDetail: shot.sceneDetail,
    shotPlan: shot.shotPlan,
    angleIntent: routed.angleIntent,
    generationDiagnostics: generated.diagnostics,
    realismRefiner: finalVisual.realismRefiner,
    qaReview: settings.enableVisionQa
      ? {
          status: 'pending',
          summary: '正在后台执行视觉质检，原图已可直接使用…',
          issues: [],
          runVersion: 1,
          checkedAt: finishedAt,
          rubricSource: 'ip-photo-qa',
        }
      : undefined,
    createdAt: finishedAt,
  };

  // 单张完成即实时落盘，前端轮询立即可见，不必等最后一张（已取消或已结束的任务不再写入）
  let persisted = false;
  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === shootId);
    if (!target || target.generationStatus !== 'generating') return;
    target.candidates.push(cand);
    if (!target.selectedCandidateId) {
      target.selectedCandidateId = cand.id;
    }
    if (routed.attachedAngleRef || routed.attachedExpressionPrior || prep.gnmPoseStealApplied) {
      target.gnmGuidanceApplied = true;
    }
    target.completedShotCount = (target.completedShotCount || 0) + 1;
    params.onPersisted?.(target);
    target.updatedAt = finishedAt;
    persisted = true;
  }, customStorePath);

  if (!persisted) {
    throw new Error('拍摄任务已取消');
  }

  return cand;
}

/**
 * 执行一组多镜头差异化拍摄的核心管线：
 * - 每张使用独立的 imagePrompt 并发出图（受控并发）；
 * - 每完成 1 张立刻落盘写回 store，让前端逐张实时刷出成片。
 */
async function executeShotsWithStreamingPersistence(params: {
  shootId: string;
  prep: PreparedShootContext;
  plannedShots: MultiShotPlannedItem[];
  settings: ProviderSettings;
  genFn: typeof generateImageWithProvider;
  refineFn: typeof refinePhotoRealismViaComfy;
  customStorePath?: string;
  concurrency?: number;
}): Promise<{
  executedCandidates: CandidateImage[];
  errors: string[];
}> {
  const { shootId, prep, plannedShots, settings, genFn, refineFn, customStorePath } = params;
  const orderedResults: Array<CandidateImage | null> = new Array(plannedShots.length).fill(null);
  const errors: string[] = [];

  const tasks = plannedShots.map((shot, idx) => async () => {
    if (prep.signal?.aborted) {
      errors.push('拍摄任务已取消');
      return;
    }
    try {
      const cand = await executeSingleShotRequestAndPersist({
        shootId,
        prep,
        shot,
        settings,
        genFn,
        refineFn,
        customStorePath,
      });
      orderedResults[idx] = cand;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : '生图失败');
      mutateStore((s) => {
        const target = (s.photoShoots || []).find((x) => x.id === shootId);
        if (!target || target.generationStatus !== 'generating') return;
        target.failedShotCount = (target.failedShotCount || 0) + 1;
        target.updatedAt = new Date().toISOString();
      }, customStorePath);
    }
  });

  await runWithConcurrency(tasks, params.concurrency || MAX_CONCURRENT_IMAGE_GENERATIONS);

  const executedCandidates = orderedResults.filter((c): c is CandidateImage => Boolean(c));
  return { executedCandidates, errors };
}

export function canUseParallelShotPipeline(
  prep: Pick<PreparedShootContext, 'plannedShots' | 'batchCount'>,
  deps: PhotoShootDeps
): boolean {
  return (
    !deps.planMultiShotFn &&
    prep.plannedShots.length > 0 &&
    prep.plannedShots.length >= prep.batchCount
  );
}

/**
 * 已具备差异化分镜草稿时的极速流水线：
 * - 每张分镜并行扩写单镜摄影提示词（无需串行等待整组 ~35s 吐完全部 JSON）；
 * - 任一镜头出词后立即走统一请求构造与校验进入图生图并逐张落盘。
 */
async function executePlannedShotsStreamingPipeline(params: {
  shootId: string;
  prep: PreparedShootContext;
  settings: ProviderSettings;
  planPromptFn: typeof planPhotoShootPrompt;
  genFn: typeof generateImageWithProvider;
  refineFn: typeof refinePhotoRealismViaComfy;
  customStorePath?: string;
  concurrency?: number;
}): Promise<{
  executedCandidates: CandidateImage[];
  errors: string[];
  directorSummary: string;
  directorPrompt: string;
  totalShots: number;
}> {
  const { shootId, prep, settings, planPromptFn, genFn, refineFn, customStorePath } = params;
  const drafts = prep.plannedShots;

  const orderedResults: Array<CandidateImage | null> = new Array(drafts.length).fill(null);
  const orderedPrompts: Array<string | null> = new Array(drafts.length).fill(null);
  const orderedSummaries: Array<string | null> = new Array(drafts.length).fill(null);
  const errors: string[] = [];

  const tasks = drafts.map((draft, idx) => async () => {
    if (prep.signal?.aborted) {
      errors.push('拍摄任务已取消');
      return;
    }
    try {
      const routed = attachPerShotGnmReferenceSlots({
        baseSlots: prep.slots,
        pack: prep.gnmIdentityPack,
        shot: draft,
        useGnm3dGuidance: prep.useGnm3dGuidance,
      });
      const single = await planPromptFn({
        persona: prep.persona,
        sceneId: prep.scene?.id,
        platformId: prep.platform?.id,
        aspectRatio: prep.aspectRatio,
        campaignTitle: prep.campaignTitle,
        sceneSetting: prep.sceneSetting,
        lightingMood: prep.lightingMood,
        shotBrief: draft,
        outfitNote: prep.outfitNote,
        customPromptNote: prep.customNote || undefined,
        realismSkillId: prep.realismSkillId,
        directorStrategy: prep.directorStrategy,
        styleReferenceMode: prep.styleReferenceMode,
        styleReferenceDna: prep.styleReferenceDna,
        storylineMode: prep.storylineMode,
        gnmAngleProfile:
          prep.useGnm3dGuidance && prep.gnmIdentityPack?.status === 'ready'
            ? prep.gnmIdentityPack.anglePreference
            : null,
        candidStoryMode: prep.candidStoryMode,
        availableMultiviewAngles:
          prep.useGnm3dGuidance && prep.gnmIdentityPack?.status === 'ready'
            ? prep.gnmIdentityPack.multiview.map((m) => m.angleKey)
            : undefined,
        slots: routed.slots,
        settings,
        signal: prep.signal,
      });

      orderedPrompts[idx] = single.imagePrompt;
      orderedSummaries[idx] = single.directorSummary;

      const cand = await executeSingleShotRequestAndPersist({
        shootId,
        prep,
        shot: {
          shotTitle: draft.shotTitle,
          shotType: draft.shotType,
          sceneDetail: draft.sceneDetail,
          poseAndMood: draft.poseAndMood,
          imagePrompt: single.imagePrompt,
          shotPlan: single.shotPlan,
          angleIntent: single.angleIntent || routed.angleIntent,
          expressionPreset: single.expressionPreset || draft.expressionPreset,
        },
        shotSlotsOverride: routed.slots,
        settings,
        genFn,
        refineFn,
        customStorePath,
        onPersisted: (target) => {
          target.directorPrompt = orderedPrompts.filter((p): p is string => Boolean(p)).join('\n---\n');
        },
      });
      orderedResults[idx] = cand;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : '生图失败');
      mutateStore((s) => {
        const target = (s.photoShoots || []).find((x) => x.id === shootId);
        if (!target || target.generationStatus !== 'generating') return;
        target.failedShotCount = (target.failedShotCount || 0) + 1;
        target.updatedAt = new Date().toISOString();
      }, customStorePath);
    }
  });

  await runWithConcurrency(tasks, params.concurrency || MAX_CONCURRENT_IMAGE_GENERATIONS);

  const executedCandidates = orderedResults.filter((c): c is CandidateImage => Boolean(c));
  const directorPrompt = orderedPrompts.filter((p): p is string => Boolean(p)).join('\n---\n');
  const firstSummary = orderedSummaries.find((x): x is string => Boolean(x));
  const directorSummary =
    firstSummary ||
    `${prep.sceneName} · ${drafts.length} 张多机位场景系列（${prep.aspectRatio}）`;

  return {
    executedCandidates,
    errors,
    directorSummary,
    directorPrompt,
    totalShots: drafts.length,
  };
}

async function applyStyleRefPoseStealToPrep(
  prep: PreparedShootContext,
  deps: PhotoShootDeps
): Promise<void> {
  if (!prep.styleReferenceImageUrl || !prep.useGnm3dGuidance) return;
  const posePrior = await maybeExtractStyleRefGnmPosePrior({
    personaId: prep.persona.id,
    styleReferenceImageUrl: prep.styleReferenceImageUrl,
    styleReferenceDna: prep.styleReferenceDna,
    useGnm3dGuidance: prep.useGnm3dGuidance,
    deps,
  });
  if (!posePrior) return;

  const nextSlots = [...prep.slots];
  if (nextSlots.length < MAX_PHOTO_SHOOT_REFERENCE_SLOTS) {
    nextSlots.push({
      index: nextSlots.length + 1,
      kind: 'gnm_pose_prior',
      label: `参考图 0 串脸 3D 头姿与微表情先验（已迁移至 ${prep.persona.name} 自身骨相：偏航 ${Math.round(posePrior.poseDeg.yaw)}° / 俯仰 ${Math.round(posePrior.poseDeg.pitch)}°，仅取结构绝不带入灰模质感）`,
      imageUrl: posePrior.clayUrl,
    });
  }
  if (nextSlots.length < MAX_PHOTO_SHOOT_REFERENCE_SLOTS) {
    nextSlots.push({
      index: nextSlots.length + 1,
      kind: 'gnm_pose_prior',
      label: `参考图 0 串脸 3D 深度结构先验（辅助还原头姿与立体神态）`,
      imageUrl: posePrior.depthUrl,
    });
  }
  prep.slots = enforcePhotoShootSlotCap(nextSlots, MAX_PHOTO_SHOOT_REFERENCE_SLOTS);
  prep.gnmPoseStealApplied = true;
}

/**
 * 创建并并发生成一组个人 IP 场景写真（同步等待全部成片返回，QA 仍异步）：
 * - 多张时自动由多镜导演 Agent 为每张独立编排不同场景/机位/姿态提示词，告别同图抽卡。
 */
export async function createAndGeneratePhotoShoot(
  input: CreatePhotoShootInput,
  deps: PhotoShootDeps = {}
): Promise<CreatePhotoShootOutput> {
  const prep = await prepareShootContext(
    input,
    deps.customStorePath,
    deps.gnmLabDir,
    deps.overlayDir,
    deps.importReferenceImageFromUrlFn
  );
  const settings = deps.settingsOverride || getEffectiveSettings();
  const genFn = deps.generateImageFn || generateImageWithProvider;
  const refineFn = deps.refineRealismFn || refinePhotoRealismViaComfy;
  const qaFn = deps.runQaFn || runPhotoShootVisionQa;
  const planSingleFn = deps.planPromptFn || planPhotoShootPrompt;
  const extractDnaFn = deps.extractReferenceDnaFn || extractReferencePhotoDna;

  if (prep.styleReferenceImageUrl) {
    prep.styleReferenceDna = await extractDnaFn({
      imageUrl: prep.styleReferenceImageUrl,
      settings,
    });
    await applyStyleRefPoseStealToPrep(prep, deps);
  }
  const styleReferenceSummary = formatReferenceDnaSummary(prep.styleReferenceDna);

  const useParallelPipeline = canUseParallelShotPipeline(prep, deps);
  const planned = useParallelPipeline ? null : await resolveShotPlans(prep, settings, deps);

  const now = new Date().toISOString();
  const shootId = `shoot-${crypto.randomUUID().slice(0, 8)}`;
  const finalTitle =
    planned && planned.seriesTitle && planned.seriesTitle !== prep.title
      ? `${planned.seriesTitle}${prep.platform && !planned.seriesTitle.includes(prep.platform.shortLabel) ? ` · ${prep.platform.shortLabel}` : ''}`
      : prep.title;

  const draftShoot: IpPhotoShootEntity = {
    id: shootId,
    personaId: prep.persona.id,
    personaName: prep.persona.name,
    title: finalTitle,
    sceneId: prep.scene?.id || (input.campaignId ? 'campaign' : 'custom'),
    sceneName: prep.sceneName,
    campaignId: input.campaignId || undefined,
    platformId: prep.platform?.id,
    platformName: prep.platform?.name,
    aspectRatio: prep.aspectRatio,
    outfitVariantId: input.outfitVariantId || undefined,
    outfitNote: prep.outfitNote,
    customPromptNote: prep.customNote || prep.sceneSetting || undefined,
    productImageUrl: prep.productImageUrl,
    productName: prep.productName,
    poseRefId: prep.poseRefId,
    poseRefImageUrl: prep.poseRefImageUrl,
    poseRefTitle: prep.poseRefTitle,
    styleReferenceImageUrl: prep.styleReferenceImageUrl,
    extraStyleReferenceUrls: prep.extraStyleReferenceUrls,
    styleReferenceMode: prep.styleReferenceMode,
    styleReferenceSummary,
    storylineMode: prep.storylineMode || undefined,
    visualStyle: prep.persona.profile.visualStyle,
    realismSkillId: prep.realismSkillId,
    realismSkillName: prep.realismSkillName,
    directorStrategy: prep.directorStrategy,
    effectiveFinishMode: prep.effectiveFinishMode,
    colabRefinerStrength:
      prep.colabRefinerStrength !== 'off' ? prep.colabRefinerStrength : undefined,
    useGnm3dGuidance: prep.useGnm3dGuidance,
    candidStoryMode: prep.candidStoryMode || undefined,
    gnmGuidanceApplied:
      Boolean(prep.gnmPoseStealApplied) ||
      Boolean(prep.useGnm3dGuidance && prep.gnmIdentityPack?.status === 'ready') ||
      undefined,
    gnmPoseStealApplied: prep.gnmPoseStealApplied || undefined,
    directorPrompt: planned ? planned.shots.map((s) => s.imagePrompt).join('\n---\n') : undefined,
    contentSignature: prep.contentSignature,
    directorSummary:
      planned?.directorSummary ||
      `AI 导演正在并行编排「${prep.sceneName}」${prep.plannedShots.length} 张差异化分镜并并发拍摄…`,
    plannedShotCount: planned ? planned.shots.length : prep.plannedShots.length,
    completedShotCount: 0,
    failedShotCount: 0,
    plannedShots: planned
      ? planned.shots.map((sh) => ({
          id: sh.id,
          shotTitle: sh.shotTitle,
          shotType: sh.shotType,
          sceneDetail: sh.sceneDetail,
          poseAndMood: sh.poseAndMood,
        }))
      : prep.plannedShots,
    candidates: [],
    generationStatus: 'generating',
    createdAt: now,
    updatedAt: now,
  };

  mutateStore((s) => {
    if (!Array.isArray(s.photoShoots)) s.photoShoots = [];
    s.photoShoots.unshift(draftShoot);
    if (input.campaignId && Array.isArray(s.photoCampaigns)) {
      const camp = s.photoCampaigns.find((c) => c.id === input.campaignId);
      if (camp) camp.generatedShootId = shootId;
    }
  }, deps.customStorePath);

  let executedCandidates: CandidateImage[];
  let errors: string[];
  let totalShots: number;
  let finalDirectorSummary = draftShoot.directorSummary;
  let finalDirectorPrompt = draftShoot.directorPrompt;

  if (useParallelPipeline) {
    const res = await executePlannedShotsStreamingPipeline({
      shootId,
      prep,
      settings,
      planPromptFn: planSingleFn,
      genFn,
      refineFn,
      customStorePath: deps.customStorePath,
    });
    executedCandidates = res.executedCandidates;
    errors = res.errors;
    totalShots = res.totalShots;
    finalDirectorSummary = res.directorSummary;
    finalDirectorPrompt = res.directorPrompt;
  } else {
    const res = await executeShotsWithStreamingPersistence({
      shootId,
      prep,
      plannedShots: planned!.shots,
      settings,
      genFn,
      refineFn,
      customStorePath: deps.customStorePath,
    });
    executedCandidates = res.executedCandidates;
    errors = res.errors;
    totalShots = planned!.shots.length;
  }

  const finishAt = new Date().toISOString();
  let savedShoot: IpPhotoShootEntity = draftShoot;
  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === shootId);
    if (!target) return;
    target.candidates = executedCandidates;
    if (executedCandidates[0]) {
      target.selectedCandidateId = executedCandidates[0].id;
    }
    target.directorSummary = finalDirectorSummary;
    if (finalDirectorPrompt) target.directorPrompt = finalDirectorPrompt;
    target.completedShotCount = executedCandidates.length;
    target.failedShotCount = totalShots - executedCandidates.length;
    target.generationStatus = executedCandidates.length > 0 ? 'ready' : 'error';
    target.generationError =
      executedCandidates.length === 0 ? errors[0] || '场景写真生成失败' : undefined;
    target.updatedAt = finishAt;
    savedShoot = { ...target, candidates: [...target.candidates] };
  }, deps.customStorePath);

  if (executedCandidates.length === 0) {
    throw new Error(errors[0] || '场景写真生成失败，请稍后重试');
  }

  const qaPromise = settings.enableVisionQa
    ? scheduleAsyncPhotoQa({
        shootId,
        candidates: executedCandidates,
        faceLockImageUrl: getPersonaFaceLockUrl(prep.persona),
        styleReferenceImageUrl: prep.styleReferenceImageUrl,
        productImageUrl: prep.productImageUrl,
        sceneName: prep.sceneName,
        aspectRatio: prep.aspectRatio,
        plannedShots: savedShoot.plannedShots,
        visualStyle: prep.persona.profile.visualStyle,
        realismSkillId: prep.realismSkillId,
        settings,
        runQaFn: qaFn,
        customStorePath: deps.customStorePath,
        deps,
      })
    : runAsync3dPoseDiversityQa({
        shootId,
        candidates: executedCandidates,
        customStorePath: deps.customStorePath,
        deps,
      });

  return {
    shoot: savedShoot,
    executedCandidates,
    succeededCount: executedCandidates.length,
    failedCount: totalShots - executedCandidates.length,
    qaPromise,
  };
}

/**
 * 异步非阻塞拍摄任务入口（彻底避免多图生成触发浏览器/代理超时）：
 * 同步校验并落盘 generating 状态记录后立即返回，后台完成多镜裂变→逐张落盘出图→部分失败退费→异步 QA。
 */
export async function startPhotoShootBackgroundJob(
  input: CreatePhotoShootInput,
  hooks: {
    onFinished?: (res: { succeededCount: number; failedCount: number }) => void;
    onError?: (err: unknown) => void;
    onRefund?: (count: number, reason: string) => void;
  } = {},
  deps: PhotoShootDeps = {}
): Promise<{ shoot: IpPhotoShootEntity; plannedShotCount: number; completionPromise: Promise<void> }> {
  const prep = await prepareShootContext(
    input,
    deps.customStorePath,
    deps.gnmLabDir,
    deps.overlayDir,
    deps.importReferenceImageFromUrlFn
  );
  const { controller, cleanup } = createLinkedAbortController(prep.signal);
  prep.signal = controller.signal;

  const now = new Date().toISOString();
  const shootId = `shoot-${crypto.randomUUID().slice(0, 8)}`;
  const jobEntry: ActiveShootJobEntry = {
    controller,
    shootId,
    plannedShotCount: prep.batchCount,
    cancelled: false,
    refundedCount: 0,
    refundFn: hooks.onRefund,
    customStorePath: deps.customStorePath,
  };
  activePhotoShootJobs.set(shootId, jobEntry);

  const draftShoot: IpPhotoShootEntity = {
    id: shootId,
    personaId: prep.persona.id,
    personaName: prep.persona.name,
    title: prep.title,
    sceneId: prep.scene?.id || (input.campaignId ? 'campaign' : 'custom'),
    sceneName: prep.sceneName,
    campaignId: input.campaignId || undefined,
    platformId: prep.platform?.id,
    platformName: prep.platform?.name,
    aspectRatio: prep.aspectRatio,
    outfitVariantId: input.outfitVariantId || undefined,
    outfitNote: prep.outfitNote,
    customPromptNote: prep.customNote || prep.sceneSetting || undefined,
    productImageUrl: prep.productImageUrl,
    productName: prep.productName,
    poseRefId: prep.poseRefId,
    poseRefImageUrl: prep.poseRefImageUrl,
    poseRefTitle: prep.poseRefTitle,
    styleReferenceImageUrl: prep.styleReferenceImageUrl,
    extraStyleReferenceUrls: prep.extraStyleReferenceUrls,
    styleReferenceMode: prep.styleReferenceMode,
    storylineMode: prep.storylineMode || undefined,
    visualStyle: prep.persona.profile.visualStyle,
    realismSkillId: prep.realismSkillId,
    realismSkillName: prep.realismSkillName,
    directorStrategy: prep.directorStrategy,
    effectiveFinishMode: prep.effectiveFinishMode,
    colabRefinerStrength:
      prep.colabRefinerStrength !== 'off' ? prep.colabRefinerStrength : undefined,
    useGnm3dGuidance: prep.useGnm3dGuidance,
    candidStoryMode: prep.candidStoryMode || undefined,
    gnmGuidanceApplied:
      Boolean(prep.useGnm3dGuidance && prep.gnmIdentityPack?.status === 'ready') || undefined,
    contentSignature: prep.contentSignature,
    directorSummary: prep.extraStyleReferenceUrls?.length
      ? `AI 导演正在有机融合 ${1 + prep.extraStyleReferenceUrls.length} 张情绪板参考图，${prep.storylineMode ? '按一日生活故事线' : ''}为数字人创作 ${prep.batchCount} 张原创实拍…`
      : prep.storylineMode
        ? `AI 导演正在编排同一套今日穿搭的「一日生活故事线」${prep.batchCount} 镜连拍…`
        : prep.styleReferenceImageUrl
          ? `AI 导演正在解析实拍参考图光影质感，并结合数字人重构 ${prep.batchCount} 张差异化实拍写真…`
          : `AI 导演正在为「${prep.sceneName}」裂变 ${prep.batchCount} 张差异化场景分镜并并发拍摄…`,
    plannedShotCount: prep.batchCount,
    completedShotCount: 0,
    failedShotCount: 0,
    plannedShots: prep.plannedShots.length > 0 ? prep.plannedShots : undefined,
    candidates: [],
    generationStatus: 'generating',
    createdAt: now,
    updatedAt: now,
  };

  mutateStore((s) => {
    if (!Array.isArray(s.photoShoots)) s.photoShoots = [];
    s.photoShoots.unshift(draftShoot);
    if (input.campaignId && Array.isArray(s.photoCampaigns)) {
      const camp = s.photoCampaigns.find((c) => c.id === input.campaignId);
      if (camp) camp.generatedShootId = shootId;
    }
  }, deps.customStorePath);

  const settings = deps.settingsOverride || getEffectiveSettings();
  const genFn = deps.generateImageFn || generateImageWithProvider;
  const refineFn = deps.refineRealismFn || refinePhotoRealismViaComfy;
  const qaFn = deps.runQaFn || runPhotoShootVisionQa;
  const planSingleFn = deps.planPromptFn || planPhotoShootPrompt;
  const extractDnaFn = deps.extractReferenceDnaFn || extractReferencePhotoDna;

  const completionPromise = (async () => {
    try {
      if (prep.signal?.aborted) {
        throw new Error('已手动取消拍摄');
      }
      if (prep.styleReferenceImageUrl) {
        prep.styleReferenceDna = await extractDnaFn({
          imageUrl: prep.styleReferenceImageUrl,
          settings,
        });
        if (prep.signal?.aborted) {
          throw new Error('已手动取消拍摄');
        }
        await applyStyleRefPoseStealToPrep(prep, deps);
        if (prep.signal?.aborted) {
          throw new Error('已手动取消拍摄');
        }
        const refSummary = formatReferenceDnaSummary(prep.styleReferenceDna);
        if (refSummary || prep.gnmPoseStealApplied) {
          mutateStore((s) => {
            const target = (s.photoShoots || []).find((x) => x.id === shootId);
            if (!target || target.generationStatus !== 'generating') return;
            if (refSummary) target.styleReferenceSummary = refSummary;
            if (prep.gnmPoseStealApplied) {
              target.gnmPoseStealApplied = true;
              target.gnmGuidanceApplied = true;
            }
            target.updatedAt = new Date().toISOString();
          }, deps.customStorePath);
        }
      }
      let executedCandidates: CandidateImage[];
      let errors: string[];
      let totalShots: number;
      let finalSummary: string | undefined;
      let finalPrompt: string | undefined;

      if (canUseParallelShotPipeline(prep, deps)) {
        const res = await executePlannedShotsStreamingPipeline({
          shootId,
          prep,
          settings,
          planPromptFn: planSingleFn,
          genFn,
          refineFn,
          customStorePath: deps.customStorePath,
        });
        executedCandidates = res.executedCandidates;
        errors = res.errors;
        totalShots = res.totalShots;
        finalSummary = res.directorSummary;
        finalPrompt = res.directorPrompt;
      } else {
        const planned = await resolveShotPlans(prep, settings, deps);
        if (prep.signal?.aborted) {
          throw new Error('已手动取消拍摄');
        }
        const finalTitle =
          planned.seriesTitle && planned.seriesTitle !== prep.title
            ? `${planned.seriesTitle}${prep.platform && !planned.seriesTitle.includes(prep.platform.shortLabel) ? ` · ${prep.platform.shortLabel}` : ''}`
            : prep.title;

        mutateStore((s) => {
          const target = (s.photoShoots || []).find((x) => x.id === shootId);
          if (!target || target.generationStatus !== 'generating') return;
          target.title = finalTitle;
          target.directorPrompt = planned.shots.map((sh) => sh.imagePrompt).join('\n---\n');
          target.directorSummary = planned.directorSummary;
          target.plannedShotCount = planned.shots.length;
          target.plannedShots = planned.shots.map((sh) => ({
            id: sh.id,
            shotTitle: sh.shotTitle,
            shotType: sh.shotType,
            sceneDetail: sh.sceneDetail,
            poseAndMood: sh.poseAndMood,
          }));
          target.updatedAt = new Date().toISOString();
        }, deps.customStorePath);

        const res = await executeShotsWithStreamingPersistence({
          shootId,
          prep,
          plannedShots: planned.shots,
          settings,
          genFn,
          refineFn,
          customStorePath: deps.customStorePath,
        });
        executedCandidates = res.executedCandidates;
        errors = res.errors;
        totalShots = planned.shots.length;
      }

      const finishAt = new Date().toISOString();
      let finalSucceededCount = executedCandidates.length;
      let remainingFailedToRefund = 0;
      let finalCandidatesForQa = executedCandidates;

      mutateStore((s) => {
        const target = (s.photoShoots || []).find((x) => x.id === shootId);
        if (!target) return;

        if (jobEntry.cancelled || target.generationStatus !== 'generating') {
          finalCandidatesForQa = [...target.candidates];
          finalSucceededCount = target.candidates.length;
          const totalFailed = Math.max(0, prep.batchCount - finalSucceededCount);
          const alreadyRefunded = Math.max(
            target.refundedShotCount || 0,
            jobEntry.refundedCount
          );
          remainingFailedToRefund = Math.max(0, totalFailed - alreadyRefunded);
          if (remainingFailedToRefund > 0) {
            target.refundedShotCount = alreadyRefunded + remainingFailedToRefund;
            jobEntry.refundedCount = alreadyRefunded + remainingFailedToRefund;
          }
          return;
        }

        target.candidates = executedCandidates;
        if (executedCandidates[0]) {
          target.selectedCandidateId = executedCandidates[0].id;
        }
        if (finalSummary) target.directorSummary = finalSummary;
        if (finalPrompt) target.directorPrompt = finalPrompt;
        target.completedShotCount = executedCandidates.length;
        target.failedShotCount = totalShots - executedCandidates.length;
        target.generationStatus = executedCandidates.length > 0 ? 'ready' : 'error';
        target.generationError =
          executedCandidates.length === 0 ? errors[0] || '场景写真生成失败' : undefined;
        const totalFailed = Math.max(0, prep.batchCount - executedCandidates.length);
        const alreadyRefunded = Math.max(
          target.refundedShotCount || 0,
          jobEntry.refundedCount
        );
        remainingFailedToRefund = Math.max(0, totalFailed - alreadyRefunded);
        target.refundedShotCount = alreadyRefunded + remainingFailedToRefund;
        jobEntry.refundedCount = alreadyRefunded + remainingFailedToRefund;
        target.updatedAt = finishAt;
      }, deps.customStorePath);

      hooks.onFinished?.({
        succeededCount: finalSucceededCount,
        failedCount: remainingFailedToRefund,
      });

      if (finalCandidatesForQa.length > 0) {
        if (settings.enableVisionQa) {
          const latestShoot = getPhotoShootById(shootId, deps.customStorePath);
          await scheduleAsyncPhotoQa({
            shootId,
            candidates: finalCandidatesForQa,
            faceLockImageUrl: getPersonaFaceLockUrl(prep.persona),
            styleReferenceImageUrl: prep.styleReferenceImageUrl,
            productImageUrl: prep.productImageUrl,
            sceneName: prep.sceneName,
            aspectRatio: prep.aspectRatio,
            plannedShots: latestShoot?.plannedShots,
            visualStyle: prep.persona.profile.visualStyle,
            realismSkillId: prep.realismSkillId,
            settings,
            runQaFn: qaFn,
            customStorePath: deps.customStorePath,
            deps,
          });
        } else {
          await runAsync3dPoseDiversityQa({
            shootId,
            candidates: finalCandidatesForQa,
            customStorePath: deps.customStorePath,
            deps,
          });
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : '场景写真拍摄失败';
      let wasCancelled = jobEntry.cancelled;
      let succeededCount = 0;
      let remainingToRefund = 0;

      mutateStore((s) => {
        const target = (s.photoShoots || []).find((x) => x.id === shootId);
        if (!target) return;
        succeededCount = target.candidates.length;
        const alreadyRefunded = Math.max(
          target.refundedShotCount || 0,
          jobEntry.refundedCount
        );
        const totalFailed = Math.max(0, prep.batchCount - succeededCount);
        remainingToRefund = Math.max(0, totalFailed - alreadyRefunded);

        if (wasCancelled || target.generationStatus !== 'generating') {
          wasCancelled = true;
          if (remainingToRefund > 0) {
            target.refundedShotCount = alreadyRefunded + remainingToRefund;
            jobEntry.refundedCount = alreadyRefunded + remainingToRefund;
          }
          return;
        }

        target.completedShotCount = succeededCount;
        target.failedShotCount = totalFailed;
        target.generationStatus = succeededCount > 0 ? 'ready' : 'error';
        target.generationError = errMsg;
        target.refundedShotCount = alreadyRefunded + remainingToRefund;
        jobEntry.refundedCount = alreadyRefunded + remainingToRefund;
        target.updatedAt = new Date().toISOString();
      }, deps.customStorePath);

      if (wasCancelled) {
        if (remainingToRefund > 0) {
          hooks.onFinished?.({ succeededCount, failedCount: remainingToRefund });
        }
      } else {
        hooks.onError?.(err);
      }
    } finally {
      activePhotoShootJobs.delete(shootId);
      cleanup();
    }
  })();

  return { shoot: draftShoot, plannedShotCount: prep.batchCount, completionPromise };
}

export interface BatchCampaignShootRequestItem {
  campaignId?: string;
  campaignTitle?: string;
  sceneSetting?: string;
  lightingMood?: string;
  outfitNote?: string;
  aspectRatio?: AspectRatio;
  plannedShots?: PhotoCampaignShotDraft[];
  shotCount?: number;
}

/**
 * 批量全自动运营拍摄：一次勾选多套不同背景/场景的 Agent 企划，
 * 立即落盘全部 generating 任务，后台以受控并发依次策划并逐张出图，统一精确统计成功/失败次数。
 */
export async function startBatchCampaignShoots(
  input: {
    personaId: string;
    platformId?: string;
    outfitVariantId?: string;
    productImageUrl?: string;
    productName?: string;
    styleReferenceImageUrl?: string;
    styleReferenceMode?: PhotoReferenceFusionMode;
    realismSkillId?: string;
    directorStrategy?: PhotoShootDirectorStrategy;
    colabRefinerStrength?: PhotoRealismRefinerStrength;
    useGnm3dGuidance?: boolean;
    items: BatchCampaignShootRequestItem[];
  },
  hooks: {
    onFinished?: (res: { succeededCount: number; failedCount: number }) => void;
    onError?: (err: unknown) => void;
    onRefund?: (count: number, reason: string) => void;
  } = {},
  deps: PhotoShootDeps = {}
): Promise<{
  shoots: IpPhotoShootEntity[];
  totalPlannedShots: number;
  completionPromise: Promise<void>;
}> {
  const rawItems = Array.isArray(input.items) ? input.items.slice(0, 6) : [];
  if (rawItems.length === 0) {
    throw new Error('请至少勾选 1 套拍摄企划');
  }

  const sharedProductUrl = await normalizeAndPersistSingleRefUrl(input.productImageUrl, {
    prefix: 'shoot-product',
    importFn: deps.importReferenceImageFromUrlFn,
  });
  const sharedStyleRefUrl = await normalizeAndPersistSingleRefUrl(input.styleReferenceImageUrl, {
    prefix: 'shoot-style-ref',
    importFn: deps.importReferenceImageFromUrlFn,
  });
  const sharedStyleRefMode = sharedStyleRefUrl
    ? normalizePhotoReferenceFusionMode(input.styleReferenceMode)
    : undefined;

  const preparedList: Array<{
    item: BatchCampaignShootRequestItem;
    prep: PreparedShootContext;
    shootId: string;
    draftShoot: IpPhotoShootEntity;
    controller: AbortController;
    jobEntry: ActiveShootJobEntry;
  }> = [];
  let totalPlannedShots = 0;
  const batchGroup: ActiveShootBatchGroup = {
    totalPlannedShots: 0,
    refundedTotal: 0,
    refundFn: hooks.onRefund,
  };

  for (const item of rawItems) {
    const prep = await prepareShootContext(
      {
        personaId: input.personaId,
        campaignId: item.campaignId,
        campaignTitle: item.campaignTitle,
        sceneSetting: item.sceneSetting,
        lightingMood: item.lightingMood,
        platformId: input.platformId,
        aspectRatio: item.aspectRatio,
        outfitVariantId: input.outfitVariantId,
        outfitNote: item.outfitNote,
        plannedShots: item.plannedShots,
        productImageUrl: sharedProductUrl,
        productName: input.productName,
        styleReferenceImageUrl: sharedStyleRefUrl,
        styleReferenceMode: sharedStyleRefMode,
        realismSkillId: input.realismSkillId,
        directorStrategy: input.directorStrategy,
        colabRefinerStrength: input.colabRefinerStrength,
        useGnm3dGuidance: input.useGnm3dGuidance,
        batchCount: item.shotCount,
      },
      deps.customStorePath,
      deps.gnmLabDir,
      deps.overlayDir,
      deps.importReferenceImageFromUrlFn
    );
    const controller = new AbortController();
    prep.signal = controller.signal;
    totalPlannedShots += prep.batchCount;
    const now = new Date().toISOString();
    const shootId = `shoot-${crypto.randomUUID().slice(0, 8)}`;
    const jobEntry: ActiveShootJobEntry = {
      controller,
      shootId,
      plannedShotCount: prep.batchCount,
      cancelled: false,
      refundedCount: 0,
      refundFn: hooks.onRefund,
      batchGroup,
      customStorePath: deps.customStorePath,
    };
    const draftShoot: IpPhotoShootEntity = {
      id: shootId,
      personaId: prep.persona.id,
      personaName: prep.persona.name,
      title: prep.title,
      sceneId: item.campaignId ? 'campaign' : 'custom',
      sceneName: prep.sceneName,
      campaignId: item.campaignId || undefined,
      platformId: prep.platform?.id,
      platformName: prep.platform?.name,
      aspectRatio: prep.aspectRatio,
      outfitVariantId: input.outfitVariantId || undefined,
      outfitNote: prep.outfitNote,
      customPromptNote: prep.sceneSetting || undefined,
      productImageUrl: prep.productImageUrl,
      productName: prep.productName,
      styleReferenceImageUrl: prep.styleReferenceImageUrl,
      styleReferenceMode: prep.styleReferenceMode,
      visualStyle: prep.persona.profile.visualStyle,
      realismSkillId: prep.realismSkillId,
      realismSkillName: prep.realismSkillName,
      directorStrategy: prep.directorStrategy,
      effectiveFinishMode: prep.effectiveFinishMode,
      colabRefinerStrength:
        prep.colabRefinerStrength !== 'off' ? prep.colabRefinerStrength : undefined,
      useGnm3dGuidance: prep.useGnm3dGuidance,
      gnmGuidanceApplied:
        Boolean(prep.useGnm3dGuidance && prep.gnmIdentityPack?.status === 'ready') || undefined,
      contentSignature: prep.contentSignature,
      directorSummary: `批量运营排队中：将拍摄「${prep.sceneName}」${prep.batchCount} 张不同机位写真…`,
      plannedShotCount: prep.batchCount,
      completedShotCount: 0,
      failedShotCount: 0,
      plannedShots: prep.plannedShots.length > 0 ? prep.plannedShots : undefined,
      candidates: [],
      generationStatus: 'generating',
      createdAt: now,
      updatedAt: now,
    };
    preparedList.push({ item, prep, shootId, draftShoot, controller, jobEntry });
  }
  batchGroup.totalPlannedShots = totalPlannedShots;

  if (totalPlannedShots > 16) {
    throw new Error(`单次批量拍摄最多支持 16 张，当前勾选共 ${totalPlannedShots} 张，请适当减少每套张数或分批拍摄`);
  }

  for (const entry of preparedList) {
    activePhotoShootJobs.set(entry.shootId, entry.jobEntry);
  }

  mutateStore((s) => {
    if (!Array.isArray(s.photoShoots)) s.photoShoots = [];
    for (let i = preparedList.length - 1; i >= 0; i--) {
      const entry = preparedList[i]!;
      s.photoShoots.unshift(entry.draftShoot);
      if (entry.item.campaignId && Array.isArray(s.photoCampaigns)) {
        const camp = s.photoCampaigns.find((c) => c.id === entry.item.campaignId);
        if (camp) camp.generatedShootId = entry.shootId;
      }
    }
  }, deps.customStorePath);

  const settings = deps.settingsOverride || getEffectiveSettings();
  const genFn = deps.generateImageFn || generateImageWithProvider;
  const refineFn = deps.refineRealismFn || refinePhotoRealismViaComfy;
  const qaFn = deps.runQaFn || runPhotoShootVisionQa;
  const planSingleFn = deps.planPromptFn || planPhotoShootPrompt;
  const extractDnaFn = deps.extractReferenceDnaFn || extractReferencePhotoDna;

  const completionPromise = (async () => {
    let totalSucceeded = 0;
    try {
      // 共享同一张实拍参考图时，仅做 1 次视觉拆解并在全部企划间复用
      if (sharedStyleRefUrl) {
        const sharedDna = await extractDnaFn({
          imageUrl: sharedStyleRefUrl,
          settings,
        });
        const refSummary = formatReferenceDnaSummary(sharedDna);
        for (const entry of preparedList) {
          entry.prep.styleReferenceDna = sharedDna;
        }
        if (refSummary) {
          const ids = new Set(preparedList.map((e) => e.shootId));
          mutateStore((s) => {
            for (const sh of s.photoShoots || []) {
              if (ids.has(sh.id)) {
                sh.styleReferenceSummary = refSummary;
                sh.updatedAt = new Date().toISOString();
              }
            }
          }, deps.customStorePath);
        }
      }

      // 逐套执行（套内最多 3 并发），配合全局生图信号量不打爆上游限流且每组快速可见
      for (const entry of preparedList) {
        if (entry.jobEntry.cancelled || entry.prep.signal?.aborted) {
          const cur = getPhotoShootById(entry.shootId, deps.customStorePath);
          totalSucceeded += cur?.candidates.length || 0;
          continue;
        }
        try {
          let executedCandidates: CandidateImage[];
          let errors: string[];
          let totalShots: number;
          let finalSummary: string | undefined;
          let finalPrompt: string | undefined;

          if (canUseParallelShotPipeline(entry.prep, deps)) {
            const res = await executePlannedShotsStreamingPipeline({
              shootId: entry.shootId,
              prep: entry.prep,
              settings,
              planPromptFn: planSingleFn,
              genFn,
              refineFn,
              customStorePath: deps.customStorePath,
              concurrency: MAX_CONCURRENT_IMAGE_GENERATIONS,
            });
            executedCandidates = res.executedCandidates;
            errors = res.errors;
            totalShots = res.totalShots;
            finalSummary = res.directorSummary;
            finalPrompt = res.directorPrompt;
          } else {
            const planned = await resolveShotPlans(entry.prep, settings, deps);
            if (entry.jobEntry.cancelled || entry.prep.signal?.aborted) {
              const cur = getPhotoShootById(entry.shootId, deps.customStorePath);
              totalSucceeded += cur?.candidates.length || 0;
              continue;
            }
            const finalTitle =
              planned.seriesTitle && planned.seriesTitle !== entry.prep.title
                ? `${planned.seriesTitle}${entry.prep.platform && !planned.seriesTitle.includes(entry.prep.platform.shortLabel) ? ` · ${entry.prep.platform.shortLabel}` : ''}`
                : entry.prep.title;

            mutateStore((s) => {
              const target = (s.photoShoots || []).find((x) => x.id === entry.shootId);
              if (!target || target.generationStatus !== 'generating') return;
              target.title = finalTitle;
              target.directorPrompt = planned.shots.map((sh) => sh.imagePrompt).join('\n---\n');
              target.directorSummary = planned.directorSummary;
              target.plannedShotCount = planned.shots.length;
              target.plannedShots = planned.shots.map((sh) => ({
                id: sh.id,
                shotTitle: sh.shotTitle,
                shotType: sh.shotType,
                sceneDetail: sh.sceneDetail,
                poseAndMood: sh.poseAndMood,
              }));
              target.updatedAt = new Date().toISOString();
            }, deps.customStorePath);

            const res = await executeShotsWithStreamingPersistence({
              shootId: entry.shootId,
              prep: entry.prep,
              plannedShots: planned.shots,
              settings,
              genFn,
              refineFn,
              customStorePath: deps.customStorePath,
              concurrency: MAX_CONCURRENT_IMAGE_GENERATIONS,
            });
            executedCandidates = res.executedCandidates;
            errors = res.errors;
            totalShots = planned.shots.length;
          }

          let entrySucceeded = executedCandidates.length;
          let qaCandidates = executedCandidates;
          const finishAt = new Date().toISOString();
          mutateStore((s) => {
            const target = (s.photoShoots || []).find((x) => x.id === entry.shootId);
            if (!target) return;
            if (entry.jobEntry.cancelled || target.generationStatus !== 'generating') {
              qaCandidates = [...target.candidates];
              entrySucceeded = target.candidates.length;
              return;
            }
            target.candidates = executedCandidates;
            if (executedCandidates[0]) {
              target.selectedCandidateId = executedCandidates[0].id;
            }
            if (finalSummary) target.directorSummary = finalSummary;
            if (finalPrompt) target.directorPrompt = finalPrompt;
            target.completedShotCount = executedCandidates.length;
            target.failedShotCount = totalShots - executedCandidates.length;
            target.generationStatus = executedCandidates.length > 0 ? 'ready' : 'error';
            target.generationError =
              executedCandidates.length === 0 ? errors[0] || '该企划拍摄失败' : undefined;
            target.updatedAt = finishAt;
          }, deps.customStorePath);
          totalSucceeded += entrySucceeded;

          if (qaCandidates.length > 0 && settings.enableVisionQa) {
            const latestShoot = getPhotoShootById(entry.shootId, deps.customStorePath);
            void scheduleAsyncPhotoQa({
              shootId: entry.shootId,
              candidates: qaCandidates,
              faceLockImageUrl: getPersonaFaceLockUrl(entry.prep.persona),
              styleReferenceImageUrl: entry.prep.styleReferenceImageUrl,
              productImageUrl: entry.prep.productImageUrl,
              sceneName: entry.prep.sceneName,
              aspectRatio: entry.prep.aspectRatio,
              plannedShots: latestShoot?.plannedShots,
              visualStyle: entry.prep.persona.profile.visualStyle,
              realismSkillId: entry.prep.realismSkillId,
              settings,
              runQaFn: qaFn,
              customStorePath: deps.customStorePath,
              deps,
            });
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : '该企划拍摄失败';
          let entrySucceeded = 0;
          mutateStore((s) => {
            const target = (s.photoShoots || []).find((x) => x.id === entry.shootId);
            if (!target) return;
            entrySucceeded = target.candidates.length;
            if (entry.jobEntry.cancelled || target.generationStatus !== 'generating') return;
            target.generationStatus = entrySucceeded > 0 ? 'ready' : 'error';
            target.generationError = errMsg;
            target.updatedAt = new Date().toISOString();
          }, deps.customStorePath);
          totalSucceeded += entrySucceeded;
        }
      }

      const totalFailed = Math.max(0, totalPlannedShots - totalSucceeded);
      const remainingFailed = Math.max(0, totalFailed - batchGroup.refundedTotal);
      batchGroup.refundedTotal += remainingFailed;
      hooks.onFinished?.({ succeededCount: totalSucceeded, failedCount: remainingFailed });
    } catch (err) {
      mutateStore((s) => {
        for (const entry of preparedList) {
          const target = (s.photoShoots || []).find((x) => x.id === entry.shootId);
          if (!target || target.generationStatus !== 'generating') continue;
          target.generationStatus = target.candidates.length > 0 ? 'ready' : 'error';
          target.generationError = err instanceof Error ? err.message : '批量拍摄异常中断';
          target.updatedAt = new Date().toISOString();
        }
      }, deps.customStorePath);
      if (batchGroup.refundedTotal > 0) {
        const remainingFailed = Math.max(
          0,
          totalPlannedShots - totalSucceeded - batchGroup.refundedTotal
        );
        batchGroup.refundedTotal += remainingFailed;
        hooks.onFinished?.({ succeededCount: totalSucceeded, failedCount: remainingFailed });
      } else {
        hooks.onError?.(err);
      }
    } finally {
      for (const entry of preparedList) {
        activePhotoShootJobs.delete(entry.shootId);
      }
    }
  })();

  return {
    shoots: preparedList.map((e) => e.draftShoot),
    totalPlannedShots,
    completionPromise,
  };
}

/**
 * 一键按视觉 QA 黄牌建议重修指定写真候选图：
 * 保留原场景与构图（<Picture 1> 原写真 + <Picture 2> 锁脸母版 + 可选商品图），仅修正被点出的问题。
 */
export async function applyPhotoShootQaFix(
  params: {
    shootId: string;
    candidateId: string;
    extraInstruction?: string;
  },
  deps: PhotoShootDeps = {}
): Promise<{
  shoot: IpPhotoShootEntity;
  fixedCandidate: CandidateImage;
  qaPromise: Promise<void>;
}> {
  const store = loadStore(deps.customStorePath);
  const shoot = (store.photoShoots || []).find((s) => s.id === params.shootId);
  if (!shoot) throw new Error('场景写真记录不存在');
  const targetCand = shoot.candidates.find((c) => c.id === params.candidateId);
  if (!targetCand) throw new Error('待重修的写真图片不存在');

  const persona = store.personas.find((p) => p.id === shoot.personaId);
  const manualInstruction = (params.extraInstruction || '').trim();
  const rawQaFixNote =
    (targetCand.qaReview?.suggestedFixPrompt || '').trim() ||
    (targetCand.qaReview?.issues || [])
      .map((i) => i.targetFix || i.fixHint || i.description)
      .filter(Boolean)
      .join('；');

  if (!manualInstruction && !rawQaFixNote) {
    throw new Error('该图片暂无可执行的质检重修建议');
  }

  const settings = deps.settingsOverride || getEffectiveSettings();
  const genFn = deps.generateImageFn || generateImageWithProvider;
  const qaFn = deps.runQaFn || runPhotoShootVisionQa;

  const faceUrl = persona ? getPersonaFaceLockUrl(persona) : undefined;
  const referenceUrls: string[] = [targetCand.imageUrl];
  const fixReferenceKinds: PhotoShootQaReferenceKind[] = [];
  if (faceUrl && !referenceUrls.includes(faceUrl)) {
    referenceUrls.push(faceUrl);
    fixReferenceKinds.push('face_lock');
  }
  if (shoot.productImageUrl && !referenceUrls.includes(shoot.productImageUrl)) {
    referenceUrls.push(shoot.productImageUrl);
    fixReferenceKinds.push('product');
  }

  // 重修引用按重修请求实际附件重新绑定（尤其处理审图含氛围图、重修不含氛围图时的编号位移）；
  // 对用户手写的 extraInstruction 不做全局字符串替换。
  const qaReferenceKinds: PhotoShootQaReferenceKind[] =
    targetCand.qaReview?.checkedReferenceKinds ||
    ([
      faceUrl ? 'face_lock' : null,
      shoot.styleReferenceImageUrl ? 'style_ref' : null,
      shoot.productImageUrl ? 'product' : null,
    ].filter(Boolean) as PhotoShootQaReferenceKind[]);

  const isManualTouchUp = Boolean(manualInstruction);
  const touchUpGuidance = isManualTouchUp
    ? scanDiskOverlays({ stage: 'photo-shoot', scopes: ['touchup'] })
        .map((ov) => ov.content.trim())
        .filter(Boolean)
        .join('\n')
    : '';

  const fixNote = isManualTouchUp
    ? [manualInstruction, touchUpGuidance].filter(Boolean).join('\n\n')
    : rebindQaFixPromptReferences(rawQaFixNote, qaReferenceKinds, fixReferenceKinds).prompt;

  const fixRealism = resolvePhotoRealismSkill(shoot.realismSkillId);
  const fixStyleOverlay = getVisualStyleOverlayById(shoot.visualStyle?.presetId);
  const fixIsRealistic = !fixStyleOverlay || fixStyleOverlay.category === 'realistic';
  const fixDegrade = fixIsRealistic
    ? resolvePhotoShootEffectiveFinish(fixRealism).realismDegrade
    : undefined;

  const result = await genFn({
    requireAllReferences: true,
    prompt: fixNote,
    aspectRatio: shoot.aspectRatio,
    referenceUrls,
    inputFidelity: fixIsRealistic ? 'high' : undefined,
    quality: fixIsRealistic ? 'high' : undefined,
    realismDegrade: fixDegrade,
    settings,
  });

  const now = new Date().toISOString();
  const baseTitle = (targetCand.shotTitle || '').replace(/（(?:重修|微调)）$/, '').trim();
  const fixedCandidate: CandidateImage = {
    id: `pcand-${crypto.randomUUID().slice(0, 8)}`,
    imageUrl: result.imageUrl,
    prompt: fixNote,
    viewSpec: `${shoot.sceneName} · ${isManualTouchUp ? '暗房微调' : '质检重修'} (${shoot.aspectRatio})`,
    aspectRatio: shoot.aspectRatio,
    skillIdUsed: targetCand.skillIdUsed,
    skillHashSignature: shoot.contentSignature || targetCand.skillHashSignature,
    modelLabel: result.modelLabel,
    referenceUrls,
    shotTitle: baseTitle
      ? `${baseTitle}（${isManualTouchUp ? '微调' : '重修'}）`
      : isManualTouchUp
        ? `${shoot.sceneName}（微调）`
        : undefined,
    shotType: targetCand.shotType,
    sceneDetail: targetCand.sceneDetail,
    shotPlan: targetCand.shotPlan,
    generationDiagnostics: result.diagnostics,
    editScope: 'whole_image_constrained',
    parentCandidateId: targetCand.id,
    qaReview: settings.enableVisionQa
      ? {
          status: 'pending',
          summary: isManualTouchUp ? '正在后台复核暗房微调效果…' : '正在后台复核重修效果…',
          issues: [],
          runVersion: 1,
          checkedAt: now,
          rubricSource: 'ip-photo-qa',
        }
      : undefined,
    createdAt: now,
  };

  let updatedShoot: IpPhotoShootEntity = shoot;
  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === params.shootId);
    if (!target) return;
    target.candidates = [fixedCandidate, ...target.candidates];
    target.selectedCandidateId = fixedCandidate.id;
    target.generationStatus = 'ready';
    target.generationError = undefined;
    target.updatedAt = now;
    updatedShoot = { ...target, candidates: [...target.candidates] };
  }, deps.customStorePath);

  const priorFixContext: PhotoShootQaPriorFixContext | undefined =
    targetCand.qaReview?.issues && targetCand.qaReview.issues.length > 0
      ? {
          editScope: 'whole_image_constrained',
          originalIssues: targetCand.qaReview.issues,
        }
      : undefined;

  const qaPromise = settings.enableVisionQa
    ? scheduleAsyncPhotoQa({
        shootId: shoot.id,
        candidates: [fixedCandidate],
        faceLockImageUrl: faceUrl,
        styleReferenceImageUrl: shoot.styleReferenceImageUrl,
        productImageUrl: shoot.productImageUrl,
        sceneName: shoot.sceneName,
        aspectRatio: shoot.aspectRatio,
        plannedShots: shoot.plannedShots,
        priorFixContext,
        expectedRunVersions: new Map([[fixedCandidate.id, 1]]),
        visualStyle: shoot.visualStyle,
        realismSkillId: shoot.realismSkillId,
        settings,
        runQaFn: qaFn,
        customStorePath: deps.customStorePath,
      })
    : Promise.resolve();

  return { shoot: updatedShoot, fixedCandidate, qaPromise };
}

export const fixPhotoShootCandidateWithQa = applyPhotoShootQaFix;

/**
 * 一键将指定写真候选图送入 Colab FLUX.1 Dev + Amateur LoRA 做二次潜空间实拍精修：
 * - 完整保留原候选图，把精修新图前置插入以便并排对比；
 * - 消耗用户自有 Colab GPU 算力，不消耗商业生图 API 次数。
 */
export async function refinePhotoShootCandidateRealism(
  params: {
    shootId: string;
    candidateId: string;
    strength?: Exclude<PhotoRealismRefinerStrength, 'off'>;
    customBaseUrl?: string;
  },
  deps: PhotoShootDeps = {}
): Promise<{
  shoot: IpPhotoShootEntity;
  refinedCandidate: CandidateImage;
  qaPromise: Promise<void>;
}> {
  const store = loadStore(deps.customStorePath);
  const shoot = (store.photoShoots || []).find((s) => s.id === params.shootId);
  if (!shoot) throw new Error('场景写真记录不存在');
  const targetCand = shoot.candidates.find((c) => c.id === params.candidateId);
  if (!targetCand) throw new Error('待精修的写真图片不存在');

  const persona = store.personas.find((p) => p.id === shoot.personaId);
  const normalized = normalizePhotoRealismRefinerStrength(params.strength, 'standard');
  const effectiveStrength: Exclude<PhotoRealismRefinerStrength, 'off'> =
    normalized === 'off' ? 'standard' : normalized;

  const settings = deps.settingsOverride || getEffectiveSettings();
  const refineFn = deps.refineRealismFn || refinePhotoRealismViaComfy;
  const qaFn = deps.runQaFn || runPhotoShootVisionQa;

  const sceneCue = [targetCand.shotTitle, targetCand.sceneDetail]
    .filter(Boolean)
    .join(', ');

  let result: Awaited<ReturnType<typeof refineFn>>;
  try {
    result = await refineFn({
      sourceImageUrl: targetCand.imageUrl,
      strength: effectiveStrength,
      sceneCue,
      sourceCandidateId: targetCand.id,
      customBaseUrl: params.customBaseUrl,
    });
  } catch (err) {
    if (isColabConnectionError(err)) {
      throw new ColabRefinerUnavailableError();
    }
    throw err;
  }

  const now = new Date().toISOString();
  const baseShotTitle = (targetCand.shotTitle || shoot.sceneName || '场景写真').replace(
    /（Colab真拍[^）]*）$/,
    ''
  );
  const strengthLabel =
    effectiveStrength === 'light'
      ? '轻度'
      : effectiveStrength === 'deep'
        ? '深度'
        : '真拍';
  const refinedCandidate: CandidateImage = {
    id: `pcand-${crypto.randomUUID().slice(0, 8)}`,
    imageUrl: result.imageUrl,
    prompt: targetCand.prompt,
    viewSpec: `${shoot.sceneName} · Colab 真拍精修 (${shoot.aspectRatio})`,
    aspectRatio: targetCand.aspectRatio || shoot.aspectRatio,
    skillIdUsed: targetCand.skillIdUsed,
    skillHashSignature: shoot.contentSignature || targetCand.skillHashSignature,
    modelLabel: result.modelLabel,
    referenceUrls: targetCand.referenceUrls || [],
    shotTitle: `${baseShotTitle}（Colab真拍·${strengthLabel}）`,
    shotType: targetCand.shotType,
    sceneDetail: targetCand.sceneDetail,
    parentCandidateId: targetCand.id,
    realismRefiner: result.meta,
    qaReview: settings.enableVisionQa
      ? {
          status: 'pending',
          summary: '正在后台复核 Colab 实拍精修效果…',
          issues: [],
          runVersion: 1,
          checkedAt: now,
          rubricSource: 'ip-photo-qa',
        }
      : undefined,
    createdAt: now,
  };

  let updatedShoot: IpPhotoShootEntity = shoot;
  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === params.shootId);
    if (!target) return;
    target.candidates = [refinedCandidate, ...target.candidates];
    target.selectedCandidateId = refinedCandidate.id;
    target.generationStatus = 'ready';
    target.generationError = undefined;
    target.updatedAt = now;
    updatedShoot = { ...target, candidates: [...target.candidates] };
  }, deps.customStorePath);

  const faceUrl = persona ? getPersonaFaceLockUrl(persona) : undefined;
  const qaPromise = settings.enableVisionQa
    ? scheduleAsyncPhotoQa({
        shootId: shoot.id,
        candidates: [refinedCandidate],
        faceLockImageUrl: faceUrl,
        styleReferenceImageUrl: shoot.styleReferenceImageUrl,
        productImageUrl: shoot.productImageUrl,
        sceneName: shoot.sceneName,
        aspectRatio: shoot.aspectRatio,
        expectedRunVersions: new Map([[refinedCandidate.id, 1]]),
        visualStyle: shoot.visualStyle,
        realismSkillId: shoot.realismSkillId,
        settings,
        runQaFn: qaFn,
        customStorePath: deps.customStorePath,
      })
    : Promise.resolve();

  return { shoot: updatedShoot, refinedCandidate, qaPromise };
}

/**
 * 模块 4：成片后置「一键微调神态 / 转个头」。
 * - 保构图、保背景、保光影与穿搭，仅定向调整神态与微转头；
 * - GNM Worker 在线且角色有 3D 骨相向量时：反推原图头姿并叠加轻量 3D 增量先验；
 * - GNM Worker 离线时：自动复用本地离线包 priors/ 或 multiview/ + 约束重绘 Overlay；
 * - 产出带 parentCandidateId 溯源的子候选图并自动进入异步视觉 QA。
 */
export async function adjustPhotoShootCandidateExpression(
  params: {
    shootId: string;
    candidateId: string;
    preset: PhotoExpressionTweakPresetId;
  },
  deps: PhotoShootDeps = {}
): Promise<{
  shoot: IpPhotoShootEntity;
  adjustedCandidate: CandidateImage;
  mode: 'gnm_3d_online' | 'offline_local';
  qaPromise: Promise<void>;
}> {
  const presetKey = normalizePhotoExpressionTweakPreset(params.preset);
  if (!presetKey) {
    throw new Error('不支持的神态微调预设');
  }
  const presetCfg = PHOTO_EXPRESSION_TWEAK_PRESETS[presetKey];

  const store = loadStore(deps.customStorePath);
  const shoot = (store.photoShoots || []).find((s) => s.id === params.shootId);
  if (!shoot) throw new Error('场景写真记录不存在');
  const targetCand = shoot.candidates.find((c) => c.id === params.candidateId);
  if (!targetCand) throw new Error('待微调的写真图片不存在');

  const persona = store.personas.find((p) => p.id === shoot.personaId);
  const faceUrl = persona ? getPersonaFaceLockUrl(persona) : undefined;
  const labDir = deps.gnmLabDir || GNM_LAB_DIR;
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const settings = deps.settingsOverride || getEffectiveSettings();
  const genFn = deps.generateImageFn || generateImageWithProvider;
  const qaFn = deps.runQaFn || runPhotoShootVisionQa;
  const loadBuf = deps.loadImageBufferFn || loadImageUrlAsBuffer;
  const probeFn = deps.probeGnmWorkerFn || probeGnmWorkerHealth;
  const analyzeFn = deps.analyzeGnmPoseFn || callGnmAnalyzePose;
  const renderPriorFn = deps.renderGnmPriorFn || callGnmRenderPrior;

  const referenceUrls: string[] = [targetCand.imageUrl];
  let faceLockTag = '<Picture 1>';
  if (faceUrl && !referenceUrls.includes(faceUrl)) {
    referenceUrls.push(faceUrl);
    faceLockTag = `<Picture ${referenceUrls.length}>`;
  }

  let mode: 'gnm_3d_online' | 'offline_local' = 'offline_local';
  let prompt = '';
  let tweakOverlayHash = '';
  let targetYaw = clampDeg(presetCfg.yawDelta, -55, 55);
  let targetPitch = clampDeg(presetCfg.pitchDelta, -25, 25);
  let targetRoll = clampDeg(presetCfg.rollDelta, -18, 18);

  const offlineVector = persona
    ? getPersonaGnmIdentityVectorOffline(persona.id, labDir)
    : null;

  if (offlineVector && offlineVector.identity.length > 0) {
    try {
      const health = await probeFn({
        fetchFn: deps.gnmFetchFn,
        tunnelFile: deps.gnmTunnelFile,
      });
      if (health.reachable) {
        let basePose = { yaw: 0, pitch: 0, roll: 0 };
        try {
          const candBuf = await loadBuf(targetCand.imageUrl);
          if (candBuf && candBuf.length > 0) {
            const analyzed = await analyzeFn(
              {
                images: [
                  {
                    id: targetCand.id,
                    label: targetCand.shotTitle || 'candidate',
                    imageBase64: candBuf.toString('base64'),
                  },
                ],
              },
              { fetchFn: deps.gnmFetchFn, tunnelFile: deps.gnmTunnelFile }
            );
            const first = analyzed.items?.[0];
            if (first?.detected && first.poseDeg) {
              basePose = first.poseDeg;
            }
          }
        } catch {
          // 反推原图姿态失败时以 0° 为基准叠加增量
        }

        targetYaw = clampDeg(basePose.yaw + presetCfg.yawDelta, -55, 55);
        targetPitch = clampDeg(basePose.pitch + presetCfg.pitchDelta, -25, 25);
        targetRoll = clampDeg(basePose.roll + presetCfg.rollDelta, -18, 18);

        const rendered = await renderPriorFn(
          {
            identity: offlineVector.identity,
            yawDeg: targetYaw,
            pitchDeg: targetPitch,
            rollDeg: targetRoll,
            eyeYawDeg: presetCfg.eyeYawDelta,
            eyePitchDeg: presetCfg.eyePitchDelta,
            expressionPreset: presetCfg.gnmExpressionPreset,
            expressionIntensity: presetCfg.expressionIntensity,
            width: 512,
            height: 640,
            includeObj: false,
          },
          { fetchFn: deps.gnmFetchFn, tunnelFile: deps.gnmTunnelFile }
        );

        const stamp = `ps-tweak-${crypto.randomUUID().slice(0, 8)}`;
        const priorTags: string[] = [];
        if (rendered.clayPngBase64 && referenceUrls.length < MAX_PHOTO_SHOOT_REFERENCE_SLOTS) {
          const clayUrl = savePhotoShootPriorBinary(
            labDir,
            `${stamp}-clay.png`,
            Buffer.from(rendered.clayPngBase64, 'base64')
          );
          referenceUrls.push(clayUrl);
          priorTags.push(`<Picture ${referenceUrls.length}>`);
        }
        if (rendered.depthPngBase64 && referenceUrls.length < MAX_PHOTO_SHOOT_REFERENCE_SLOTS) {
          const depthUrl = savePhotoShootPriorBinary(
            labDir,
            `${stamp}-depth.png`,
            Buffer.from(rendered.depthPngBase64, 'base64')
          );
          referenceUrls.push(depthUrl);
          priorTags.push(`<Picture ${referenceUrls.length}>`);
        }

        if (priorTags.length > 0) {
          const tpl = renderPhotoShootOverlayTemplateFromDisk({
            scope: 'expression-tweak',
            templateName: 'photo-expression-tweak-3d',
            overlayDir,
            slots: {
              TWEAK_INSTRUCTION: presetCfg.instructionEn,
              FACE_LOCK_TAG: faceLockTag,
              PRIOR_TAGS: priorTags.join(' and '),
              TARGET_YAW: String(targetYaw),
              TARGET_PITCH: String(targetPitch),
              TARGET_ROLL: String(targetRoll),
            },
          });
          prompt = tpl.prompt;
          tweakOverlayHash = tpl.overlaySignature;
          mode = 'gnm_3d_online';
        }
      }
    } catch {
      // 在线 3D 增量失败时自动无缝回退至本地 CPU 3D 离线引擎 / 离线约束重绘模式
    }
  }

  // 在线 L4 不可达或渲染失败时：优先调用本地 CPU 3D 离线引擎（.obj / 21 表情离线骨架）生成精准 3D 角度/表情先验
  if (!prompt) {
    const offlineStatus = inspectOfflineEngineStatus(labDir, false);
    const hasLocal3dEngine =
      offlineStatus.rigReady || Boolean(findPersonaLocalObjPath(labDir, persona?.id));
    if (hasLocal3dEngine) {
      try {
        const resolved = await resolveOfflineFirstMoldPrior(
          {
            labDir,
            personaId: persona?.id,
            expressionPreset: presetCfg.gnmExpressionPreset,
            expressionIntensity: presetCfg.expressionIntensity,
            yawDeg: targetYaw,
            pitchDeg: targetPitch,
            rollDeg: targetRoll,
            eyeYawDeg: presetCfg.eyeYawDelta,
            eyePitchDeg: presetCfg.eyePitchDelta,
            moldMode: 'auto-offline',
            remoteOnline: false,
            width: 512,
            height: 640,
          },
          { fetchFn: deps.gnmFetchFn, tunnelFile: deps.gnmTunnelFile }
        );

        const stamp = `ps-tweak-offline-${crypto.randomUUID().slice(0, 8)}`;
        const priorTags: string[] = [];
        if (resolved.clayPng && referenceUrls.length < MAX_PHOTO_SHOOT_REFERENCE_SLOTS) {
          const clayUrl = savePhotoShootPriorBinary(labDir, `${stamp}-clay.png`, resolved.clayPng);
          referenceUrls.push(clayUrl);
          priorTags.push(`<Picture ${referenceUrls.length}>`);
        }
        if (resolved.depthPng && referenceUrls.length < MAX_PHOTO_SHOOT_REFERENCE_SLOTS) {
          const depthUrl = savePhotoShootPriorBinary(
            labDir,
            `${stamp}-depth.png`,
            resolved.depthPng
          );
          referenceUrls.push(depthUrl);
          priorTags.push(`<Picture ${referenceUrls.length}>`);
        }

        if (priorTags.length > 0) {
          const tpl = renderPhotoShootOverlayTemplateFromDisk({
            scope: 'expression-tweak',
            templateName: 'photo-expression-tweak-3d',
            overlayDir,
            slots: {
              TWEAK_INSTRUCTION: presetCfg.instructionEn,
              FACE_LOCK_TAG: faceLockTag,
              PRIOR_TAGS: priorTags.join(' and '),
              TARGET_YAW: String(targetYaw),
              TARGET_PITCH: String(targetPitch),
              TARGET_ROLL: String(targetRoll),
            },
          });
          prompt = tpl.prompt;
          tweakOverlayHash = tpl.overlaySignature;
          mode = 'offline_local';
        }
      } catch {
        // 本地 3D 离线渲染异常时继续回退至离线包/纯约束重绘
      }
    }
  }

  if (!prompt) {
    const localPack = persona ? getPersonaGnmIdentityPack(persona.id, labDir) : null;
    let extraRefClause = '';
    if (localPack && localPack.status === 'ready') {
      const mvRef = presetCfg.offlineMultiviewKey
        ? localPack.multiview.find((m) => m.angleKey === presetCfg.offlineMultiviewKey)
        : undefined;
      const priorRef = localPack.priors.find((p) => p.presetKey === presetCfg.offlinePriorKey);

      if (
        mvRef?.realisticImageUrl &&
        !referenceUrls.includes(mvRef.realisticImageUrl) &&
        referenceUrls.length < MAX_PHOTO_SHOOT_REFERENCE_SLOTS
      ) {
        referenceUrls.push(mvRef.realisticImageUrl);
        extraRefClause = ` (use <Picture ${referenceUrls.length}> as the side-angle facial bone reference for this persona)`;
      } else if (
        priorRef?.clayUrl &&
        !referenceUrls.includes(priorRef.clayUrl) &&
        referenceUrls.length < MAX_PHOTO_SHOOT_REFERENCE_SLOTS
      ) {
        referenceUrls.push(priorRef.clayUrl);
        extraRefClause = ` (follow only the subtle head/expression structure in <Picture ${referenceUrls.length}> with zero gray clay shading)`;
      }
    }

    const tpl = renderPhotoShootOverlayTemplateFromDisk({
      scope: 'expression-tweak',
      templateName: 'photo-expression-tweak-offline',
      overlayDir,
      slots: {
        TWEAK_INSTRUCTION: presetCfg.instructionEn,
        FACE_LOCK_TAG: faceLockTag,
        EXTRA_REF_CLAUSE: extraRefClause,
      },
    });
    prompt = tpl.prompt;
    tweakOverlayHash = tpl.overlaySignature;
    mode = 'offline_local';
  }

  const tweakRealism = resolvePhotoRealismSkill(shoot.realismSkillId);
  const tweakStyleOverlay = getVisualStyleOverlayById(shoot.visualStyle?.presetId);
  const tweakIsRealistic = !tweakStyleOverlay || tweakStyleOverlay.category === 'realistic';
  const tweakDegrade = tweakIsRealistic
    ? resolvePhotoShootEffectiveFinish(tweakRealism).realismDegrade
    : undefined;

  const result = await genFn({
    requireAllReferences: true,
    prompt,
    aspectRatio: targetCand.aspectRatio || shoot.aspectRatio,
    referenceUrls,
    inputFidelity: tweakIsRealistic ? 'high' : undefined,
    quality: tweakIsRealistic ? 'high' : undefined,
    realismDegrade: tweakDegrade,
    settings,
  });

  const now = new Date().toISOString();
  const baseShotTitle = (targetCand.shotTitle || shoot.sceneName || '场景写真').replace(
    /（(?:再笑自然点|改看别处|微微歪头侧颜|更清冷高级|微微低头)）$/,
    ''
  );
  const adjustedCandidate: CandidateImage = {
    id: `pcand-${crypto.randomUUID().slice(0, 8)}`,
    imageUrl: result.imageUrl,
    prompt,
    viewSpec: `${shoot.sceneName} · ${presetCfg.label} (${targetCand.aspectRatio || shoot.aspectRatio})`,
    aspectRatio: targetCand.aspectRatio || shoot.aspectRatio,
    skillIdUsed: targetCand.skillIdUsed,
    skillHashSignature: `${shoot.contentSignature || targetCand.skillHashSignature}:${tweakOverlayHash}`,
    modelLabel: result.modelLabel,
    referenceUrls,
    shotTitle: `${baseShotTitle}（${presetCfg.label}）`,
    shotType: targetCand.shotType,
    sceneDetail: targetCand.sceneDetail,
    shotPlan: targetCand.shotPlan,
    angleIntent: targetCand.angleIntent,
    expressionTweakPreset: presetKey,
    generationDiagnostics: result.diagnostics,
    editScope: 'whole_image_constrained',
    parentCandidateId: targetCand.id,
    qaReview: settings.enableVisionQa
      ? {
          status: 'pending',
          summary: '正在后台复核神态微调效果，成片已可直接使用…',
          issues: [],
          runVersion: 1,
          checkedAt: now,
          rubricSource: 'ip-photo-qa',
        }
      : undefined,
    createdAt: now,
  };

  let updatedShoot: IpPhotoShootEntity = shoot;
  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === params.shootId);
    if (!target) return;
    target.candidates = [adjustedCandidate, ...target.candidates];
    target.selectedCandidateId = adjustedCandidate.id;
    target.generationStatus = 'ready';
    target.generationError = undefined;
    target.updatedAt = now;
    updatedShoot = { ...target, candidates: [...target.candidates] };
  }, deps.customStorePath);

  const qaPromise = settings.enableVisionQa
    ? scheduleAsyncPhotoQa({
        shootId: shoot.id,
        candidates: [adjustedCandidate],
        faceLockImageUrl: faceUrl,
        styleReferenceImageUrl: shoot.styleReferenceImageUrl,
        productImageUrl: shoot.productImageUrl,
        sceneName: shoot.sceneName,
        aspectRatio: adjustedCandidate.aspectRatio,
        plannedShots: shoot.plannedShots,
        expectedRunVersions: new Map([[adjustedCandidate.id, 1]]),
        visualStyle: shoot.visualStyle,
        realismSkillId: shoot.realismSkillId,
        settings,
        runQaFn: qaFn,
        customStorePath: deps.customStorePath,
        deps,
      })
    : runAsync3dPoseDiversityQa({
        shootId: shoot.id,
        candidates: [adjustedCandidate],
        customStorePath: deps.customStorePath,
        deps,
      });

  return { shoot: updatedShoot, adjustedCandidate, mode, qaPromise };
}

export function updatePhotoShoot(
  shootId: string,
  patch: {
    selectedCandidateId?: string;
    starred?: boolean;
    title?: string;
  },
  customStorePath?: string
): IpPhotoShootEntity | null {
  let updated: IpPhotoShootEntity | null = null;
  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === shootId);
    if (!target) return;
    if (
      typeof patch.selectedCandidateId === 'string' &&
      target.candidates.some((c) => c.id === patch.selectedCandidateId)
    ) {
      target.selectedCandidateId = patch.selectedCandidateId;
    }
    if (typeof patch.starred === 'boolean') target.starred = patch.starred;
    if (typeof patch.title === 'string' && patch.title.trim()) {
      target.title = patch.title.trim().slice(0, 80);
    }
    // 仅修改标题/星标/选中项等轻量元数据时，保留原有时间戳以免相册卡片在列表中乱跳
    updated = { ...target, candidates: target.candidates.map((c) => ({ ...c })) };
  }, customStorePath);
  return updated;
}

export function updatePhotoShootCandidate(
  shootId: string,
  candidateId: string,
  patch: {
    favorite?: boolean;
  },
  customStorePath?: string
): { shoot: IpPhotoShootEntity; candidate: CandidateImage } | null {
  let result: { shoot: IpPhotoShootEntity; candidate: CandidateImage } | null = null;
  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === shootId);
    if (!target) return;
    const cand = target.candidates.find((c) => c.id === candidateId);
    if (!cand) return;
    if (typeof patch.favorite === 'boolean') {
      cand.favorite = patch.favorite;
    }
    // 单张收藏不覆盖 shoot 主排序时间戳，保持相册列表稳定不跳动
    const clonedCandidates = target.candidates.map((c) => ({ ...c }));
    const clonedCand = clonedCandidates.find((c) => c.id === candidateId) || { ...cand };
    result = {
      shoot: { ...target, candidates: clonedCandidates },
      candidate: clonedCand,
    };
  }, customStorePath);
  return result;
}

export function deletePhotoShoot(shootId: string, customStorePath?: string): boolean {
  let deleted = false;
  mutateStore((s) => {
    if (!Array.isArray(s.photoShoots)) return;
    const idx = s.photoShoots.findIndex((x) => x.id === shootId);
    if (idx >= 0) {
      s.photoShoots.splice(idx, 1);
      deleted = true;
    }
  }, customStorePath);
  return deleted;
}

export function deletePhotoShootCandidate(
  shootId: string,
  candidateId: string,
  customStorePath?: string
): IpPhotoShootEntity | null {
  let updated: IpPhotoShootEntity | null = null;
  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === shootId);
    if (!target) return;
    target.candidates = target.candidates.filter((c) => c.id !== candidateId);
    if (target.selectedCandidateId === candidateId) {
      target.selectedCandidateId = target.candidates[0]?.id;
    }
    target.updatedAt = new Date().toISOString();
    updated = { ...target, candidates: [...target.candidates] };
  }, customStorePath);
  return updated;
}
