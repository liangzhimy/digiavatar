import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type express from 'express';
import {
  BillingService,
  VIDEO_DURATION_CREDIT_TIERS,
  billingService as defaultBillingService,
  getVideoGenerationCreditBreakdown,
  type BillingUser,
  type VideoDurationCreditTier,
} from '../billing/billingStore.js';
import { MEDIA_DIR } from '../paths.js';
import {
  getEffectiveSettings as defaultGetEffectiveSettings,
  loadStore,
  mutateStore,
} from '../store.js';
import type {
  AvatarStageClip,
  AvatarStageEntity,
  ProviderSettings,
  VideoResolution,
} from '../types.js';
import {
  getAvatarStageById,
  startAvatarStageClipGeneration,
  updateAvatarStage,
  type StageVideoRenderRunner,
} from './avatarStageService.js';
import {
  BUILTIN_BGM_PRESETS,
  exportPackagedAvatarStageSequence,
  saveAudioDataUrlToMedia,
  saveStageBgmUpload,
  type BuiltinBgmPresetId,
} from './stagePackagingPipeline.js';

export const MIN_STAGE_BATCH_CONCURRENCY = 1;
export const MAX_STAGE_BATCH_CONCURRENCY = 5;
export const DEFAULT_STAGE_BATCH_CONCURRENCY = 3;

export function clampStageBatchConcurrency(
  raw?: number,
  fallback = DEFAULT_STAGE_BATCH_CONCURRENCY
): number {
  const num = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : fallback;
  return Math.max(MIN_STAGE_BATCH_CONCURRENCY, Math.min(MAX_STAGE_BATCH_CONCURRENCY, num));
}

export type StageBatchItemStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface StageBatchItem {
  clipId: string;
  title: string;
  commandLabel: string;
  resolution: VideoResolution;
  durationSec: number;
  estimatedCredits: number;
  actualCredits?: number;
  status: StageBatchItemStatus;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface StageBatchJob {
  batchId: string;
  stageId: string;
  userId: string;
  status: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
  concurrency: number;
  total: number;
  completed: number;
  failed: number;
  cancelled: number;
  currentClipId?: string;
  currentClipIds: string[];
  estimatedTotalCredits: number;
  spentCredits: number;
  items: StageBatchItem[];
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
}

export interface StageBatchEstimateItem {
  clipId: string;
  title: string;
  commandLabel: string;
  resolution: VideoResolution;
  durationSec: number;
  baseCost: number;
  multiplier: number;
  tierLabel: string;
  credits: number;
  hasAnchors: boolean;
  missingAnchorReason?: string;
}

export interface StageBatchEstimate {
  stageId: string;
  clipCount: number;
  estimatedTotalCredits: number;
  creditsRemaining?: number;
  sufficientCredits?: boolean;
  items: StageBatchEstimateItem[];
  durationTiers: VideoDurationCreditTier[];
}

interface InternalBatchRecord {
  job: StageBatchJob;
  cancelRequested: boolean;
  inFlightCount: number;
  finalized: boolean;
  customStorePath?: string;
  billing?: BillingService;
  settings?: ProviderSettings;
  renderer?: StageVideoRenderRunner;
  completionPromise: Promise<StageBatchJob>;
  resolveCompletion: (job: StageBatchJob) => void;
  pump: () => void;
}

const activeBatchesByStageId = new Map<string, InternalBatchRecord>();

function cloneBatchForOutput(job: StageBatchJob): StageBatchJob {
  return {
    ...job,
    currentClipIds: [...job.currentClipIds],
    items: job.items.map((it) => ({ ...it })),
  };
}

function syncBatchStats(job: StageBatchJob): void {
  const runningIds: string[] = [];
  let completed = 0;
  let failed = 0;
  let cancelled = 0;
  let estimatedTotalCredits = 0;
  let spentCredits = 0;

  for (const item of job.items) {
    estimatedTotalCredits += item.estimatedCredits;
    if (item.status === 'running') {
      runningIds.push(item.clipId);
    } else if (item.status === 'completed') {
      completed += 1;
      spentCredits += item.actualCredits ?? item.estimatedCredits;
    } else if (item.status === 'failed') {
      failed += 1;
    } else if (item.status === 'cancelled') {
      cancelled += 1;
    }
  }

  job.total = job.items.length;
  job.completed = completed;
  job.failed = failed;
  job.cancelled = cancelled;
  job.estimatedTotalCredits = estimatedTotalCredits;
  job.spentCredits = spentCredits;
  job.currentClipIds = runningIds;
  job.currentClipId = runningIds[0];
  job.updatedAt = new Date().toISOString();
}

function markClipsQueuedInStore(
  stageId: string,
  clipIds: string[],
  customStorePath?: string
): void {
  if (clipIds.length === 0) return;
  const idSet = new Set(clipIds);
  mutateStore((store) => {
    const stage = (store.avatarStages || []).find((s) => s.id === stageId);
    if (!stage) return;
    const now = new Date().toISOString();
    let changed = false;
    for (const clip of stage.clips) {
      if (!idSet.has(clip.id)) continue;
      if (clip.generationStatus === 'generating' || clip.generationStatus === 'planning') {
        continue;
      }
      clip.generationStatus = 'queued';
      clip.generationProgressStage = '已进入渲染队列，等待空闲并发槽位…';
      clip.generationError = undefined;
      clip.updatedAt = now;
      changed = true;
    }
    if (changed) {
      stage.updatedAt = now;
    }
  }, customStorePath);
}

function restoreCancelledClipsInStore(
  stageId: string,
  clipIds: string[],
  customStorePath?: string
): void {
  if (clipIds.length === 0) return;
  const idSet = new Set(clipIds);
  mutateStore((store) => {
    const stage = (store.avatarStages || []).find((s) => s.id === stageId);
    if (!stage) return;
    const now = new Date().toISOString();
    let changed = false;
    for (const clip of stage.clips) {
      if (!idSet.has(clip.id)) continue;
      if (clip.generationStatus === 'queued') {
        clip.generationStatus = clip.videoUrl ? 'ready' : 'idle';
        clip.generationProgressStage = undefined;
        clip.updatedAt = now;
        changed = true;
      }
    }
    if (changed) {
      stage.updatedAt = now;
    }
  }, customStorePath);
}

function checkClipAnchorReadiness(
  stage: AvatarStageEntity,
  clip: AvatarStageClip
): { hasAnchors: boolean; missingAnchorReason?: string } {
  const startScene = stage.scenes.find((sc) => sc.id === clip.sceneId);
  if (!startScene?.anchorImageUrl) {
    return {
      hasAnchors: false,
      missingAnchorReason: `缺少起始场景「${startScene?.name || '场景'}」黄金基准帧`,
    };
  }
  if (clip.kind === 'scene_transition' && clip.targetSceneId) {
    const endScene = stage.scenes.find((sc) => sc.id === clip.targetSceneId);
    if (!endScene?.anchorImageUrl) {
      return {
        hasAnchors: false,
        missingAnchorReason: `缺少目标场景「${endScene?.name || '目标场景'}」黄金基准帧`,
      };
    }
  }
  return { hasAnchors: true };
}

function resolveBatchTargetClips(
  stage: AvatarStageEntity,
  clipIds?: string[],
  includeReady = false
): AvatarStageClip[] {
  if (Array.isArray(clipIds) && clipIds.length > 0) {
    const seen = new Set<string>();
    const selected: AvatarStageClip[] = [];
    for (const rawId of clipIds) {
      const id = String(rawId || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const hit = stage.clips.find((c) => c.id === id);
      if (hit) selected.push(hit);
    }
    return selected;
  }

  return stage.clips.filter((c) => {
    if (includeReady) return true;
    return !c.videoUrl || c.generationStatus === 'error' || c.generationStatus === 'idle';
  });
}

/**
 * 批量渲染前积分预检：按「分辨率 × 时长」计算每一段和整批所需总积分及锚点完备度。
 */
export function estimateStageBatchGeneration(params: {
  stageId: string;
  clipIds?: string[];
  includeReady?: boolean;
  userId?: string;
  billing?: BillingService;
  customStorePath?: string;
}): StageBatchEstimate {
  const stage = getAvatarStageById(params.stageId, params.customStorePath);
  if (!stage) throw new Error('主播台不存在');

  const targets = resolveBatchTargetClips(stage, params.clipIds, params.includeReady);
  const items: StageBatchEstimateItem[] = targets.map((clip) => {
    const breakdown = getVideoGenerationCreditBreakdown(clip.resolution, clip.durationSec);
    const anchorCheck = checkClipAnchorReadiness(stage, clip);
    return {
      clipId: clip.id,
      title: clip.title,
      commandLabel: clip.commandLabel,
      resolution: clip.resolution,
      durationSec: clip.durationSec,
      baseCost: breakdown.baseCost,
      multiplier: breakdown.multiplier,
      tierLabel: breakdown.tierLabel,
      credits: breakdown.totalCost,
      hasAnchors: anchorCheck.hasAnchors,
      missingAnchorReason: anchorCheck.missingAnchorReason,
    };
  });

  const estimatedTotalCredits = items.reduce((sum, it) => sum + it.credits, 0);
  let creditsRemaining: number | undefined;
  let sufficientCredits: boolean | undefined;

  if (params.userId) {
    const billing = params.billing || defaultBillingService;
    creditsRemaining = billing.getOrDefaultUser(params.userId).creditsRemaining;
    sufficientCredits = creditsRemaining >= estimatedTotalCredits;
  }

  return {
    stageId: stage.id,
    clipCount: items.length,
    estimatedTotalCredits,
    creditsRemaining,
    sufficientCredits,
    items,
    durationTiers: VIDEO_DURATION_CREDIT_TIERS,
  };
}

/**
 * 启动或向主播台并行渲染队列追加任务（支持 1~5 并发，默认 3 并发；
 * 运行中支持随时追加新任务、动态调整并发度，单段失败自动退费且不中断后续任务）。
 */
export async function startStageBatchGeneration(params: {
  stageId: string;
  userId: string;
  clipIds?: string[];
  includeReady?: boolean;
  concurrency?: number;
  append?: boolean;
  settings?: ProviderSettings;
  customStorePath?: string;
  billing?: BillingService;
  renderer?: StageVideoRenderRunner;
  awaitCompletion?: boolean;
}): Promise<{
  batch: StageBatchJob;
  estimate: StageBatchEstimate;
  appendedCount: number;
  skippedCount: number;
}> {
  const existing = activeBatchesByStageId.get(params.stageId);
  const existingActive =
    Boolean(existing) &&
    !existing!.finalized &&
    (existing!.job.status === 'queued' || existing!.job.status === 'running');

  if (existingActive && params.append === false) {
    throw new Error('该主播台已有正在执行的批量渲染队列，请等待完成或先中止当前批次');
  }

  const estimate = estimateStageBatchGeneration({
    stageId: params.stageId,
    clipIds: params.clipIds,
    includeReady: params.includeReady,
    userId: params.userId,
    billing: params.billing,
    customStorePath: params.customStorePath,
  });

  if (estimate.items.length === 0) {
    throw new Error('当前没有待生成的未就绪片段');
  }

  // 若已有运行中的并发队列，直接动态追加任务（对已在排队/渲染中的片段自动去重）
  if (existingActive && existing) {
    const job = existing.job;
    if (typeof params.concurrency === 'number' && Number.isFinite(params.concurrency)) {
      job.concurrency = clampStageBatchConcurrency(params.concurrency, job.concurrency);
    }
    if (params.settings) existing.settings = params.settings;
    if (params.billing) existing.billing = params.billing;
    if (params.renderer) existing.renderer = params.renderer;

    let appendedCount = 0;
    let skippedCount = 0;
    const newlyQueuedIds: string[] = [];

    for (const estItem of estimate.items) {
      const existingIdx = job.items.findIndex((it) => it.clipId === estItem.clipId);
      if (existingIdx >= 0) {
        const hit = job.items[existingIdx]!;
        if (hit.status === 'pending' || hit.status === 'running') {
          skippedCount += 1;
          continue;
        }
        // 已失败 / 已取消 / 已完成（重新生成）的条目，移至队尾重新排队执行
        job.items.splice(existingIdx, 1);
      }

      job.items.push({
        clipId: estItem.clipId,
        title: estItem.title,
        commandLabel: estItem.commandLabel,
        resolution: estItem.resolution,
        durationSec: estItem.durationSec,
        estimatedCredits: estItem.credits,
        status: 'pending',
      });
      newlyQueuedIds.push(estItem.clipId);
      appendedCount += 1;
    }

    if (newlyQueuedIds.length > 0) {
      // 若之前刚点过中止剩余但已有任务仍在收尾，新追加任务恢复队列调度
      existing.cancelRequested = false;
      markClipsQueuedInStore(params.stageId, newlyQueuedIds, existing.customStorePath);
      syncBatchStats(job);
      existing.pump();
    } else {
      syncBatchStats(job);
    }

    if (params.awaitCompletion) {
      const finished = await existing.completionPromise;
      return { batch: finished, estimate, appendedCount, skippedCount };
    }

    return {
      batch: cloneBatchForOutput(job),
      estimate,
      appendedCount,
      skippedCount,
    };
  }

  const concurrency = clampStageBatchConcurrency(
    params.concurrency,
    DEFAULT_STAGE_BATCH_CONCURRENCY
  );
  const now = new Date().toISOString();

  const job: StageBatchJob = {
    batchId: `batch-${crypto.randomUUID().slice(0, 8)}`,
    stageId: params.stageId,
    userId: params.userId,
    status: 'queued',
    concurrency,
    total: estimate.items.length,
    completed: 0,
    failed: 0,
    cancelled: 0,
    currentClipId: undefined,
    currentClipIds: [],
    estimatedTotalCredits: estimate.estimatedTotalCredits,
    spentCredits: 0,
    items: estimate.items.map((it) => ({
      clipId: it.clipId,
      title: it.title,
      commandLabel: it.commandLabel,
      resolution: it.resolution,
      durationSec: it.durationSec,
      estimatedCredits: it.credits,
      status: 'pending',
    })),
    createdAt: now,
    updatedAt: now,
  };

  let resolveCompletion!: (finished: StageBatchJob) => void;
  const completionPromise = new Promise<StageBatchJob>((resolve) => {
    resolveCompletion = resolve;
  });

  const record: InternalBatchRecord = {
    job,
    cancelRequested: false,
    inFlightCount: 0,
    finalized: false,
    customStorePath: params.customStorePath,
    billing: params.billing,
    settings: params.settings,
    renderer: params.renderer,
    completionPromise,
    resolveCompletion,
    pump: () => {},
  };

  const finalizeIfIdle = () => {
    if (record.finalized) return;
    const hasPending = job.items.some((i) => i.status === 'pending');
    if (record.inFlightCount > 0 || (!record.cancelRequested && hasPending)) {
      return;
    }

    const finishedAt = new Date().toISOString();
    if (record.cancelRequested) {
      const cancelledIds: string[] = [];
      for (const item of job.items) {
        if (item.status === 'pending') {
          item.status = 'cancelled';
          item.finishedAt = finishedAt;
          cancelledIds.push(item.clipId);
        }
      }
      restoreCancelledClipsInStore(params.stageId, cancelledIds, record.customStorePath);
    }

    syncBatchStats(job);
    if (record.cancelRequested) {
      job.status = 'cancelled';
    } else if (job.completed === 0 && job.failed > 0) {
      job.status = 'failed';
    } else if (job.completed === 0 && job.failed === 0 && job.cancelled > 0) {
      job.status = 'cancelled';
    } else {
      job.status = 'completed';
    }

    job.currentClipId = undefined;
    job.currentClipIds = [];
    job.finishedAt = finishedAt;
    job.updatedAt = finishedAt;
    record.finalized = true;
    record.resolveCompletion(cloneBatchForOutput(job));
  };

  const runSingleItem = async (item: StageBatchItem): Promise<void> => {
    try {
      const res = await startAvatarStageClipGeneration({
        stageId: params.stageId,
        clipId: item.clipId,
        userId: job.userId,
        settings: record.settings,
        customStorePath: record.customStorePath,
        billing: record.billing,
        renderer: record.renderer,
        awaitCompletion: true,
      });

      const latestClip = res.stage.clips.find((c) => c.id === item.clipId);
      if (latestClip?.generationError || latestClip?.generationStatus === 'error') {
        item.status = 'failed';
        item.error = latestClip.generationError || '视频渲染失败';
        item.actualCredits = 0;
      } else {
        item.status = 'completed';
        item.actualCredits = res.creditsCost;
      }
    } catch (err) {
      const e = err as Error & { code?: string; requiredCredits?: number };
      item.status = 'failed';
      item.actualCredits = 0;
      item.error =
        e.code === 'QUOTA_EXCEEDED' || e.message === 'QUOTA_EXCEEDED'
          ? `积分不足（本段需要 ${e.requiredCredits ?? item.estimatedCredits} 积分）`
          : e.message || '批量渲染单段失败';
      // 若还未进入 generating 就失败（如余额不足/缺少锚点），清除 queued 占位态
      restoreCancelledClipsInStore(params.stageId, [item.clipId], record.customStorePath);
    } finally {
      item.finishedAt = new Date().toISOString();
      record.inFlightCount = Math.max(0, record.inFlightCount - 1);
      syncBatchStats(job);
      record.pump();
    }
  };

  record.pump = () => {
    if (record.finalized) return;

    while (!record.cancelRequested && record.inFlightCount < job.concurrency) {
      const nextItem = job.items.find((it) => it.status === 'pending');
      if (!nextItem) break;

      job.status = 'running';
      nextItem.status = 'running';
      nextItem.startedAt = new Date().toISOString();
      nextItem.error = undefined;
      record.inFlightCount += 1;
      syncBatchStats(job);

      void runSingleItem(nextItem);
    }

    finalizeIfIdle();
  };

  markClipsQueuedInStore(
    params.stageId,
    job.items.map((it) => it.clipId),
    params.customStorePath
  );

  // 必须先写入 activeBatchesByStageId 再启动 pump，防止同步/快返回渲染器回调中查询或取消时命中旧批次
  activeBatchesByStageId.set(params.stageId, record);
  job.status = 'running';
  record.pump();

  if (params.awaitCompletion) {
    const finished = await record.completionPromise;
    return {
      batch: finished,
      estimate,
      appendedCount: estimate.items.length,
      skippedCount: 0,
    };
  }

  return {
    batch: cloneBatchForOutput(job),
    estimate,
    appendedCount: estimate.items.length,
    skippedCount: 0,
  };
}

export function getStageBatchStatus(stageId: string): StageBatchJob | null {
  const rec = activeBatchesByStageId.get(stageId);
  if (!rec) return null;
  return cloneBatchForOutput(rec.job);
}

/**
 * 动态调整运行中队列的并发数（1~5）。若调大并发，立即唤醒排队中的任务补位执行。
 */
export function updateStageBatchConcurrency(
  stageId: string,
  concurrency: number
): StageBatchJob | null {
  const rec = activeBatchesByStageId.get(stageId);
  if (!rec) return null;
  rec.job.concurrency = clampStageBatchConcurrency(concurrency, rec.job.concurrency);
  rec.job.updatedAt = new Date().toISOString();
  if (!rec.finalized && (rec.job.status === 'queued' || rec.job.status === 'running')) {
    rec.pump();
  }
  return cloneBatchForOutput(rec.job);
}

/**
 * 取消队列中单条尚未开始（pending）的任务；已在渲染中的任务不受影响。
 */
export function cancelStageBatchItem(
  stageId: string,
  clipId: string
): StageBatchJob | null {
  const rec = activeBatchesByStageId.get(stageId);
  if (!rec) return null;
  const item = rec.job.items.find((it) => it.clipId === clipId);
  if (!item) {
    throw new Error('队列中未找到该视频任务');
  }
  if (item.status === 'running') {
    throw new Error('该视频已开始渲染，无法中途取消排队；仅等待中的任务可单条取消');
  }
  if (item.status === 'pending') {
    item.status = 'cancelled';
    item.finishedAt = new Date().toISOString();
    restoreCancelledClipsInStore(stageId, [clipId], rec.customStorePath);
    syncBatchStats(rec.job);
    rec.pump();
  }
  return cloneBatchForOutput(rec.job);
}

/**
 * 中止尚未开始执行的剩余批量任务（已开始渲染中的任务自然收尾后停止队列）。
 */
export function cancelStageBatch(stageId: string): StageBatchJob | null {
  const rec = activeBatchesByStageId.get(stageId);
  if (!rec) return null;
  if (!rec.finalized && (rec.job.status === 'queued' || rec.job.status === 'running')) {
    rec.cancelRequested = true;
    const now = new Date().toISOString();
    const cancelledIds: string[] = [];
    for (const item of rec.job.items) {
      if (item.status === 'pending') {
        item.status = 'cancelled';
        item.finishedAt = now;
        cancelledIds.push(item.clipId);
      }
    }
    restoreCancelledClipsInStore(stageId, cancelledIds, rec.customStorePath);
    syncBatchStats(rec.job);
    rec.pump();
  }
  return cloneBatchForOutput(rec.job);
}

/**
 * 上传并绑定主播台的固定参考音色样本（WAV / MP3 / M4A）。
 */
export async function uploadAvatarStageVoiceSample(params: {
  stageId: string;
  dataUrl: string;
  fileName?: string;
  voiceCloneProvider?: string;
  voiceCloneId?: string;
  customStorePath?: string;
  mediaDir?: string;
}): Promise<{
  stage: AvatarStageEntity;
  voiceSampleUrl: string;
  voiceSampleName: string;
}> {
  const existing = getAvatarStageById(params.stageId, params.customStorePath);
  if (!existing) throw new Error('主播台不存在');

  const saved = await saveAudioDataUrlToMedia({
    dataUrl: params.dataUrl,
    prefix: 'stage-voice',
    fileName: params.fileName,
    mediaDir: params.mediaDir,
  });

  const updated = updateAvatarStage(
    params.stageId,
    {
      voiceSampleUrl: saved.mediaUrl,
      voiceSampleName: saved.fileName,
      voiceCloneProvider:
        typeof params.voiceCloneProvider === 'string' ? params.voiceCloneProvider : undefined,
      voiceCloneId: typeof params.voiceCloneId === 'string' ? params.voiceCloneId : undefined,
    },
    params.customStorePath
  );

  if (!updated) throw new Error('主播台不存在');

  return {
    stage: updated,
    voiceSampleUrl: saved.mediaUrl,
    voiceSampleName: saved.fileName,
  };
}

export interface OrphanStageMediaFile {
  fileName: string;
  mediaUrl: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface OrphanStageMediaCleanupReport {
  dryRun: boolean;
  scannedStageFileCount: number;
  referencedMediaCount: number;
  orphanCount: number;
  reclaimableBytes: number;
  reclaimableMb: number;
  deletedCount: number;
  freedBytes: number;
  freedMb: number;
  orphanFiles: OrphanStageMediaFile[];
}

function collectMediaBasename(rawUrl: string | undefined, targetSet: Set<string>) {
  const clean = (rawUrl || '').trim().split('?')[0] || '';
  if (!clean.startsWith('/media/')) return;
  const base = path.basename(clean);
  if (base && !base.includes('..')) {
    targetSet.add(base);
  }
}

/**
 * 扫描并安全清理未被 store.json 中任何 persona / videoClip / avatarStage 引用的 stage-* 历史废弃文件。
 */
export async function scanAndCleanOrphanStageMedia(params?: {
  dryRun?: boolean;
  customStorePath?: string;
  mediaDir?: string;
}): Promise<OrphanStageMediaCleanupReport> {
  const dryRun = params?.dryRun !== false;
  const mediaDir = params?.mediaDir || MEDIA_DIR;
  const store = loadStore(params?.customStorePath);
  const referenced = new Set<string>();

  // 1. Persona 引用
  for (const p of store.personas || []) {
    collectMediaBasename(p.coverImageUrl, referenced);
    for (const v of p.variants || []) {
      collectMediaBasename(v.committedImageUrl, referenced);
      for (const c of v.candidates || []) {
        collectMediaBasename(c.imageUrl, referenced);
        for (const r of c.referenceUrls || []) collectMediaBasename(r, referenced);
      }
    }
    for (const m of p.chatMessages || []) {
      for (const ref of m.references || []) collectMediaBasename(ref.imageUrl, referenced);
      for (const slot of m.proposal?.referenceSlots || []) {
        collectMediaBasename(slot.imageUrl, referenced);
      }
    }
  }

  // 2. VideoClip 引用
  for (const vc of store.videoClips || []) {
    collectMediaBasename(vc.continueFromFrameUrl, referenced);
    collectMediaBasename(vc.committedVideoUrl, referenced);
    for (const slot of vc.referenceSlots || []) {
      collectMediaBasename(slot.imageUrl, referenced);
    }
    for (const cand of vc.candidates || []) {
      collectMediaBasename(cand.videoUrl, referenced);
      collectMediaBasename(cand.coverImageUrl, referenced);
      for (const r of cand.referenceUrls || []) collectMediaBasename(r, referenced);
    }
  }

  // 3. AvatarStage 引用
  for (const st of store.avatarStages || []) {
    collectMediaBasename(st.voiceSampleUrl, referenced);
    for (const sc of st.scenes || []) {
      collectMediaBasename(sc.anchorImageUrl, referenced);
    }
    for (const clip of st.clips || []) {
      collectMediaBasename(clip.extraProductImageUrl, referenced);
      collectMediaBasename(clip.videoUrl, referenced);
      collectMediaBasename(clip.coverImageUrl, referenced);
      for (const cand of clip.candidates || []) {
        collectMediaBasename(cand.videoUrl, referenced);
        collectMediaBasename(cand.coverImageUrl, referenced);
      }
    }
    for (const exp of st.exports || []) {
      collectMediaBasename(exp.videoUrl, referenced);
      collectMediaBasename(exp.subtitleUrl, referenced);
    }
  }

  let entries: Array<{ name: string; isFile: () => boolean }> = [];
  try {
    entries = await fs.readdir(mediaDir, { withFileTypes: true });
  } catch {
    entries = [];
  }

  let scannedStageFileCount = 0;
  const orphanFiles: OrphanStageMediaFile[] = [];

  for (const ent of entries) {
    if (!ent.isFile()) continue;
    if (!ent.name.startsWith('stage-')) continue;
    scannedStageFileCount += 1;
    if (referenced.has(ent.name)) continue;

    const fullPath = path.join(mediaDir, ent.name);
    const stat = await fs.stat(fullPath).catch(() => null);
    if (!stat) continue;

    orphanFiles.push({
      fileName: ent.name,
      mediaUrl: `/media/${ent.name}`,
      sizeBytes: stat.size,
      updatedAt: stat.mtime.toISOString(),
    });
  }

  orphanFiles.sort((a, b) => b.sizeBytes - a.sizeBytes);
  const reclaimableBytes = orphanFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
  const toMb = (bytes: number) => Number((bytes / (1024 * 1024)).toFixed(2));

  let deletedCount = 0;
  let freedBytes = 0;

  if (!dryRun) {
    for (const f of orphanFiles) {
      const fullPath = path.join(mediaDir, f.fileName);
      try {
        await fs.unlink(fullPath);
        deletedCount += 1;
        freedBytes += f.sizeBytes;
      } catch {
        // ignore race-deleted file
      }
    }
  }

  return {
    dryRun,
    scannedStageFileCount,
    referencedMediaCount: referenced.size,
    orphanCount: orphanFiles.length,
    reclaimableBytes,
    reclaimableMb: toMb(reclaimableBytes),
    deletedCount,
    freedBytes,
    freedMb: toMb(freedBytes),
    orphanFiles,
  };
}

export interface AvatarStageProductionRouteDeps {
  getRequestUser: (req: express.Request) => BillingUser;
  sanitizeAvatarStageForClient: (stage: AvatarStageEntity) => unknown;
  sanitizeUserForClient: (user: BillingUser) => unknown;
  billingService?: BillingService;
  getEffectiveSettings?: () => ProviderSettings;
}

/**
 * 统一注册主播台批量生产、计费预估、离线成片包装、音色样本管理与媒体清理路由。
 */
export function registerAvatarStageProductionRoutes(
  app: express.Express,
  deps: AvatarStageProductionRouteDeps
): void {
  const billing = deps.billingService || defaultBillingService;
  const getSettings = deps.getEffectiveSettings || defaultGetEffectiveSettings;

  // 1) 废弃媒体清理（预览 / 执行）
  app.post('/api/avatar-stages/maintenance/clean-media', async (req, res) => {
    try {
      const dryRun = req.body?.dryRun !== false;
      const report = await scanAndCleanOrphanStageMedia({ dryRun });
      res.json({ report });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : '扫描/清理废弃媒体失败',
      });
    }
  });

  // 2) 批量渲染积分预估
  app.post('/api/avatar-stages/:id/batch-estimate', (req, res) => {
    try {
      const user = deps.getRequestUser(req);
      const body = req.body || {};
      const clipIds = Array.isArray(body.clipIds)
        ? body.clipIds.map((x: unknown) => String(x)).filter(Boolean)
        : undefined;
      const estimate = estimateStageBatchGeneration({
        stageId: req.params.id,
        clipIds,
        includeReady: Boolean(body.includeReady),
        userId: user.id,
        billing,
      });
      res.json({ estimate });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '计算批量积分失败' });
    }
  });

  // 3) 提交批量渲染队列（支持 dryRun: true 仅预检）
  app.post('/api/avatar-stages/:id/batch-generate', async (req, res) => {
    try {
      const user = deps.getRequestUser(req);
      const body = req.body || {};
      const clipIds = Array.isArray(body.clipIds)
        ? body.clipIds.map((x: unknown) => String(x)).filter(Boolean)
        : undefined;

      if (body.dryRun === true) {
        const estimate = estimateStageBatchGeneration({
          stageId: req.params.id,
          clipIds,
          includeReady: Boolean(body.includeReady),
          userId: user.id,
          billing,
        });
        res.json({ dryRun: true, estimate });
        return;
      }

      const concurrency = clampStageBatchConcurrency(
        typeof body.concurrency === 'number' ? body.concurrency : undefined,
        DEFAULT_STAGE_BATCH_CONCURRENCY
      );

      const started = await startStageBatchGeneration({
        stageId: req.params.id,
        userId: user.id,
        clipIds,
        includeReady: Boolean(body.includeReady),
        concurrency,
        append: body.append !== false,
        settings: getSettings(),
        billing,
      });

      const liveStage = getAvatarStageById(req.params.id);
      res.status(202).json({
        batch: started.batch,
        estimate: started.estimate,
        appendedCount: started.appendedCount,
        skippedCount: started.skippedCount,
        stage: liveStage ? deps.sanitizeAvatarStageForClient(liveStage) : undefined,
        account: deps.sanitizeUserForClient(billing.getOrDefaultUser(user.id)),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '提交批量生成任务失败' });
    }
  });

  // 4) 查询批量渲染进度
  app.get('/api/avatar-stages/:id/batch-status', (req, res) => {
    const stage = getAvatarStageById(req.params.id);
    if (!stage) {
      res.status(404).json({ error: '数字主播台不存在' });
      return;
    }
    const batch = getStageBatchStatus(req.params.id);
    res.json({
      batch,
      stage: deps.sanitizeAvatarStageForClient(stage),
    });
  });

  // 4.5) 运行中动态调整并发数（1~5）
  app.patch('/api/avatar-stages/:id/batch-concurrency', (req, res) => {
    const raw = Number(req.body?.concurrency);
    if (!Number.isFinite(raw)) {
      res.status(400).json({ error: '请传入有效的并发数（1~5）' });
      return;
    }
    const concurrency = clampStageBatchConcurrency(raw, DEFAULT_STAGE_BATCH_CONCURRENCY);
    const batch = updateStageBatchConcurrency(req.params.id, concurrency);
    if (!batch) {
      res.status(404).json({ error: '当前主播台没有活动中的渲染队列' });
      return;
    }
    res.json({ batch, concurrency });
  });

  // 4.6) 取消队列中单条排队任务
  app.post('/api/avatar-stages/:id/batch-items/:clipId/cancel', (req, res) => {
    try {
      const batch = cancelStageBatchItem(req.params.id, req.params.clipId);
      if (!batch) {
        res.status(404).json({ error: '当前主播台没有活动中的渲染队列' });
        return;
      }
      const liveStage = getAvatarStageById(req.params.id);
      res.json({
        batch,
        cancelledClipId: req.params.clipId,
        stage: liveStage ? deps.sanitizeAvatarStageForClient(liveStage) : undefined,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '取消排队任务失败' });
    }
  });

  // 5) 中止批量渲染剩余任务
  app.post('/api/avatar-stages/:id/batch-cancel', (req, res) => {
    const batch = cancelStageBatch(req.params.id);
    if (!batch) {
      res.status(404).json({ error: '当前主播台没有活动中的批量任务' });
      return;
    }
    const liveStage = getAvatarStageById(req.params.id);
    res.json({
      batch,
      cancelled: true,
      stage: liveStage ? deps.sanitizeAvatarStageForClient(liveStage) : undefined,
    });
  });

  // 6) 获取内置无版权轻氛围 BGM 预设
  app.get('/api/avatar-stages/:id/bgm-presets', (_req, res) => {
    res.json({ presets: BUILTIN_BGM_PRESETS });
  });

  // 7) 上传自定义 BGM 音频（MP3/WAV/M4A）
  app.post('/api/avatar-stages/:id/bgm-upload', async (req, res) => {
    try {
      const stage = getAvatarStageById(req.params.id);
      if (!stage) {
        res.status(404).json({ error: '数字主播台不存在' });
        return;
      }
      const body = req.body || {};
      const saved = await saveStageBgmUpload({
        dataUrl: String(body.dataUrl || ''),
        fileName: typeof body.fileName === 'string' ? body.fileName : undefined,
      });
      res.status(201).json(saved);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '上传 BGM 音频失败' });
    }
  });

  // 8) 离线成片包装导出（SRT 自动字幕 + 可选烧录 + BGM 闪避混音 + 最高分辨率统一）
  app.post('/api/avatar-stages/:id/export-packaged', async (req, res) => {
    try {
      const body = req.body || {};
      const clipIds = Array.isArray(body.clipIds)
        ? body.clipIds.map((x: unknown) => String(x)).filter(Boolean)
        : [];
      const rawPreset = String(body.bgmPreset || 'none');
      const bgmPreset: BuiltinBgmPresetId =
        rawPreset === 'soft_piano' || rawPreset === 'upbeat_live' ? rawPreset : 'none';

      const result = await exportPackagedAvatarStageSequence({
        stageId: req.params.id,
        clipIds,
        title: typeof body.title === 'string' ? body.title : undefined,
        transitionMode: body.transitionMode === 'micro-blend' ? 'micro-blend' : 'direct',
        autoInsertBridges: body.autoInsertBridges !== false,
        generateSubtitles: body.generateSubtitles !== false,
        burnSubtitles: Boolean(body.burnSubtitles),
        bgmPreset,
        bgmUrl: typeof body.bgmUrl === 'string' ? body.bgmUrl : undefined,
        bgmTitle: typeof body.bgmTitle === 'string' ? body.bgmTitle : undefined,
        bgmVolume: typeof body.bgmVolume === 'number' ? body.bgmVolume : undefined,
      });

      res.status(201).json({
        stage: deps.sanitizeAvatarStageForClient(result.stage),
        exportItem: result.exportItem,
        subtitleUrl: result.subtitleUrl,
        subtitleCueCount: result.subtitleCueCount,
        hasBurnedSubtitles: result.hasBurnedSubtitles,
        subtitleBurnWarning: result.subtitleBurnWarning,
        bgmTitle: result.bgmTitle,
        resolutionLabel: result.resolutionLabel,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '离线成片包装导出失败',
      });
    }
  });

  // 9) 上传固定参考音色样本（WAV / MP3 / M4A）
  app.post('/api/avatar-stages/:id/voice-sample', async (req, res) => {
    try {
      const body = req.body || {};
      const uploaded = await uploadAvatarStageVoiceSample({
        stageId: req.params.id,
        dataUrl: String(body.dataUrl || ''),
        fileName: typeof body.fileName === 'string' ? body.fileName : undefined,
        voiceCloneProvider:
          typeof body.voiceCloneProvider === 'string' ? body.voiceCloneProvider : undefined,
        voiceCloneId: typeof body.voiceCloneId === 'string' ? body.voiceCloneId : undefined,
      });
      res.status(201).json({
        stage: deps.sanitizeAvatarStageForClient(uploaded.stage),
        voiceSampleUrl: uploaded.voiceSampleUrl,
        voiceSampleName: uploaded.voiceSampleName,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : '上传参考音色样本失败',
      });
    }
  });

  // 10) 移除参考音色样本
  app.delete('/api/avatar-stages/:id/voice-sample', (req, res) => {
    const updated = updateAvatarStage(req.params.id, {
      voiceSampleUrl: null,
      voiceSampleName: null,
    });
    if (!updated) {
      res.status(404).json({ error: '数字主播台不存在' });
      return;
    }
    res.json({ stage: deps.sanitizeAvatarStageForClient(updated) });
  });
}
