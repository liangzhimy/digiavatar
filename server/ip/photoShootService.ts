import crypto from 'node:crypto';
import type {
  AspectRatio,
  CandidateImage,
  IpPhotoShootEntity,
  PersonaEntity,
  PhotoCampaignIdea,
  PhotoCampaignShotDraft,
  PhotoDegradePreset,
  PhotoRealismRefinerStrength,
  PhotoReferenceDna,
  PhotoReferenceFusionMode,
  PhotoShootDirectorStrategy,
  PhotoShootShotPlan,
  ProviderSettings,
  VisionQaReview,
} from '../types.js';
import { getEffectiveSettings, loadStore, mutateStore } from '../store.js';
import {
  computePhotoShootContentSignature,
  getIpPlatformCardById,
  getPhotoSceneTemplateById,
  getVisualStyleOverlayById,
  PHOTO_REALISM_NONE_ID,
  resolvePhotoRealismSkill,
  resolvePhotoShootEffectiveFinish,
  scanDiskOverlays,
} from '../skills/skillRegistry.js';
import {
  buildPhotoShootReferenceSlots,
  extractReferencePhotoDna,
  formatReferenceDnaSummary,
  normalizePhotoReferenceFusionMode,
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
  saveDataUrlToMedia,
  type GeneratedImageResult,
} from '../providers/imageProvider.js';
import {
  normalizePhotoRealismRefinerStrength,
  refinePhotoRealismViaComfy,
} from '../providers/comfyPhotoRefiner.js';

export interface PhotoShootDeps {
  planPromptFn?: typeof planPhotoShootPrompt;
  planMultiShotFn?: typeof planMultiShotPhotoShoot;
  planCampaignsFn?: typeof planPhotoCampaignIdeas;
  extractReferenceDnaFn?: typeof extractReferencePhotoDna;
  generateImageFn?: typeof generateImageWithProvider;
  refineRealismFn?: typeof refinePhotoRealismViaComfy;
  runQaFn?: typeof runPhotoShootVisionQa;
  customStorePath?: string;
  settingsOverride?: ProviderSettings;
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
    }));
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

/**
 * 自由想法裂变预览：用户输入一句话想法，由多镜导演 Agent 裂变为 N 张不同景别/背景/动作的分镜草案
 * （仅返回创作者可读字段，零底层工程提示词泄露、0 生图额度消耗）。
 */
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
    styleReferenceImageUrl?: string;
    styleReferenceMode?: PhotoReferenceFusionMode;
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
  if (!persona) throw new Error('所选个人 IP 不存在');

  const ideaBrief = (input.ideaBrief || '').trim();
  const scene = input.sceneId ? getPhotoSceneTemplateById(input.sceneId) : null;
  const styleReferenceImageUrl = (input.styleReferenceImageUrl || '').trim() || undefined;
  const styleReferenceMode = styleReferenceImageUrl
    ? normalizePhotoReferenceFusionMode(input.styleReferenceMode)
    : undefined;
  if (!ideaBrief && !scene && !styleReferenceImageUrl) {
    throw new Error('请输入一句拍摄想法、上传实拍参考图，或选择一个经典场景种子');
  }

  const platform = input.platformId ? getIpPlatformCardById(input.platformId) : null;
  const fallbackRatio: AspectRatio =
    platform?.defaultAspectRatio === '16:9' || platform?.defaultAspectRatio === '4:3'
      ? platform.defaultAspectRatio
      : '9:16';
  const aspectRatio = normalizePhotoAspectRatio(input.aspectRatio, fallbackRatio);
  const shotCount = normalizePhotoBatchCount(input.shotCount, 4);
  const slots = buildPhotoShootReferenceSlots({
    persona,
    styleReferenceImageUrl,
    styleReferenceMode,
  });

  const settings = deps.settingsOverride || getEffectiveSettings();
  const multiFn = deps.planMultiShotFn || planMultiShotPhotoShoot;
  const extractDnaFn = deps.extractReferenceDnaFn || extractReferencePhotoDna;
  const styleReferenceDna = styleReferenceImageUrl
    ? await extractDnaFn({ imageUrl: styleReferenceImageUrl, settings })
    : null;

  const planned = await multiFn({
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
    slots,
    settings,
  });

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

  return Promise.allSettled(tasks).then(() => undefined);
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
  styleReferenceImageUrl?: string;
  styleReferenceMode?: PhotoReferenceFusionMode;
  batchCount?: number;
  realismSkillId?: string;
  directorStrategy?: PhotoShootDirectorStrategy;
  colabRefinerStrength?: PhotoRealismRefinerStrength;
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
  styleReferenceImageUrl?: string;
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceDna?: PhotoReferenceDna | null;
  realismSkillId?: string;
  realismSkillName?: string;
  directorStrategy: PhotoShootDirectorStrategy;
  effectiveFinishMode: 'original' | 'degrade' | 'colab_refiner';
  isRealisticStyle: boolean;
  colabRefinerStrength: PhotoRealismRefinerStrength;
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
  customStorePath?: string
): Promise<PreparedShootContext> {
  const store = loadStore(customStorePath);
  const persona = store.personas.find((p) => p.id === input.personaId);
  if (!persona) {
    throw new Error('所选个人 IP 不存在');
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

  let styleReferenceImageUrl = (input.styleReferenceImageUrl || '').trim() || undefined;
  if (styleReferenceImageUrl && styleReferenceImageUrl.startsWith('data:image/')) {
    styleReferenceImageUrl = await saveDataUrlToMedia(styleReferenceImageUrl, 'shoot-style-ref');
  }
  const styleReferenceMode = styleReferenceImageUrl
    ? normalizePhotoReferenceFusionMode(input.styleReferenceMode)
    : undefined;

  if (
    !scene &&
    !customNote &&
    !campaignTitle &&
    !sceneSetting &&
    plannedShots.length === 0 &&
    !styleReferenceImageUrl
  ) {
    throw new Error('请输入拍摄想法、上传实拍参考图、选择一个 Agent 企划，或选择场景模板');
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

  const requestedCount =
    input.batchCount !== undefined
      ? normalizePhotoBatchCount(input.batchCount, 4)
      : plannedShots.length > 0
        ? Math.max(1, Math.min(6, plannedShots.length))
        : 4;
  // 若传入了明确分镜列表且未指定更少张数，按张数裁切或扩展
  const effectivePlannedShots =
    plannedShots.length > requestedCount ? plannedShots.slice(0, requestedCount) : plannedShots;

  let productImageUrl = (input.productImageUrl || '').trim() || undefined;
  if (productImageUrl && productImageUrl.startsWith('data:image/')) {
    productImageUrl = await saveDataUrlToMedia(productImageUrl, 'shoot-product');
  }
  const productName = (input.productName || '').trim().slice(0, 60) || undefined;
  const outfitNote =
    (input.outfitNote || existingCampaign?.outfitSuggestion || '').trim().slice(0, 200) || undefined;

  const slots = buildPhotoShootReferenceSlots({
    persona,
    styleReferenceImageUrl,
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

  const sceneName =
    campaignTitle ||
    scene?.name ||
    (customNote
      ? customNote.slice(0, 20)
      : styleReferenceImageUrl
        ? '实拍参考图重构'
        : '创意多场景写真');
  const title = `${sceneName}${platform ? ` · ${platform.shortLabel}` : ''}`;
  const contentSignature = computePhotoShootContentSignature({
    sceneId: scene?.id || (input.campaignId ? 'campaign' : 'custom'),
    platformId: platform?.id,
    stylePresetId: persona.profile.visualStyle?.presetId,
    realismSkillId: effectiveRealismId,
    directorStrategy,
    hasStyleReference: Boolean(styleReferenceImageUrl),
    styleReferenceMode,
    colabRefinerStrength,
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
    styleReferenceImageUrl,
    styleReferenceMode,
    realismSkillId: effectiveRealismId,
    realismSkillName: effectiveRealismName,
    directorStrategy,
    effectiveFinishMode,
    isRealisticStyle,
    colabRefinerStrength,
    realismDegrade,
    plannedShots: effectivePlannedShots,
    slots,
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
  };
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
  const req = buildPhotoShootImageRequest({
    prep,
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

function canUseParallelShotPipeline(
  prep: PreparedShootContext,
  deps: PhotoShootDeps
): boolean {
  return !deps.planMultiShotFn && prep.plannedShots.length > 0;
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
        slots: prep.slots,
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
        },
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

/**
 * 创建并并发生成一组个人 IP 场景写真（同步等待全部成片返回，QA 仍异步）：
 * - 多张时自动由多镜导演 Agent 为每张独立编排不同场景/机位/姿态提示词，告别同图抽卡。
 */
export async function createAndGeneratePhotoShoot(
  input: CreatePhotoShootInput,
  deps: PhotoShootDeps = {}
): Promise<CreatePhotoShootOutput> {
  const prep = await prepareShootContext(input, deps.customStorePath);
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
    styleReferenceImageUrl: prep.styleReferenceImageUrl,
    styleReferenceMode: prep.styleReferenceMode,
    styleReferenceSummary,
    visualStyle: prep.persona.profile.visualStyle,
    realismSkillId: prep.realismSkillId,
    realismSkillName: prep.realismSkillName,
    directorStrategy: prep.directorStrategy,
    effectiveFinishMode: prep.effectiveFinishMode,
    colabRefinerStrength:
      prep.colabRefinerStrength !== 'off' ? prep.colabRefinerStrength : undefined,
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
      })
    : Promise.resolve();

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
  const prep = await prepareShootContext(input, deps.customStorePath);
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
    styleReferenceImageUrl: prep.styleReferenceImageUrl,
    styleReferenceMode: prep.styleReferenceMode,
    visualStyle: prep.persona.profile.visualStyle,
    realismSkillId: prep.realismSkillId,
    realismSkillName: prep.realismSkillName,
    directorStrategy: prep.directorStrategy,
    effectiveFinishMode: prep.effectiveFinishMode,
    colabRefinerStrength:
      prep.colabRefinerStrength !== 'off' ? prep.colabRefinerStrength : undefined,
    contentSignature: prep.contentSignature,
    directorSummary: prep.styleReferenceImageUrl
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
        const refSummary = formatReferenceDnaSummary(prep.styleReferenceDna);
        if (refSummary) {
          mutateStore((s) => {
            const target = (s.photoShoots || []).find((x) => x.id === shootId);
            if (!target || target.generationStatus !== 'generating') return;
            target.styleReferenceSummary = refSummary;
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

      if (finalCandidatesForQa.length > 0 && settings.enableVisionQa) {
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
        });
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

  let sharedProductUrl = (input.productImageUrl || '').trim() || undefined;
  if (sharedProductUrl && sharedProductUrl.startsWith('data:image/')) {
    sharedProductUrl = await saveDataUrlToMedia(sharedProductUrl, 'shoot-product');
  }
  let sharedStyleRefUrl = (input.styleReferenceImageUrl || '').trim() || undefined;
  if (sharedStyleRefUrl && sharedStyleRefUrl.startsWith('data:image/')) {
    sharedStyleRefUrl = await saveDataUrlToMedia(sharedStyleRefUrl, 'shoot-style-ref');
  }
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
        batchCount: item.shotCount,
      },
      deps.customStorePath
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

  const result = await refineFn({
    sourceImageUrl: targetCand.imageUrl,
    strength: effectiveStrength,
    sceneCue,
    sourceCandidateId: targetCand.id,
    customBaseUrl: params.customBaseUrl,
  });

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
        visualStyle: shoot.visualStyle,
        realismSkillId: shoot.realismSkillId,
        settings,
        runQaFn: qaFn,
        customStorePath: deps.customStorePath,
      })
    : Promise.resolve();

  return { shoot: updatedShoot, refinedCandidate, qaPromise };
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
