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
import { getEffectiveSettings as defaultGetEffectiveSettings, loadStore } from '../store.js';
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
  completionPromise: Promise<StageBatchJob>;
}

const activeBatchesByStageId = new Map<string, InternalBatchRecord>();

function cloneBatchForOutput(job: StageBatchJob): StageBatchJob {
  return {
    ...job,
    currentClipIds: [...job.currentClipIds],
    items: job.items.map((it) => ({ ...it })),
  };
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
 * 启动主播台批量渲染队列（限并发 1~2，单段失败不中断后续任务，支持实时查询进度与随时取消剩余任务）。
 */
export async function startStageBatchGeneration(params: {
  stageId: string;
  userId: string;
  clipIds?: string[];
  includeReady?: boolean;
  concurrency?: number;
  settings?: ProviderSettings;
  customStorePath?: string;
  billing?: BillingService;
  renderer?: StageVideoRenderRunner;
  awaitCompletion?: boolean;
}): Promise<{ batch: StageBatchJob; estimate: StageBatchEstimate }> {
  const existing = activeBatchesByStageId.get(params.stageId);
  if (existing && (existing.job.status === 'queued' || existing.job.status === 'running')) {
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

  const concurrency = Math.max(1, Math.min(2, Math.floor(params.concurrency ?? 1)));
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

  let cursor = 0;

  const record: InternalBatchRecord = {
    job,
    cancelRequested: false,
    completionPromise: Promise.resolve(job),
  };

  const syncCurrentClips = () => {
    const runningIds = job.items.filter((i) => i.status === 'running').map((i) => i.clipId);
    job.currentClipIds = runningIds;
    job.currentClipId = runningIds[0];
    job.updatedAt = new Date().toISOString();
  };

  const runQueue = async (): Promise<StageBatchJob> => {
    job.status = 'running';
    job.updatedAt = new Date().toISOString();

    const worker = async () => {
      while (true) {
        if (record.cancelRequested) {
          break;
        }
        const idx = cursor++;
        if (idx >= job.items.length) break;
        const item = job.items[idx]!;
        if (item.status !== 'pending') continue;

        item.status = 'running';
        item.startedAt = new Date().toISOString();
        syncCurrentClips();

        try {
          const res = await startAvatarStageClipGeneration({
            stageId: params.stageId,
            clipId: item.clipId,
            userId: params.userId,
            settings: params.settings,
            customStorePath: params.customStorePath,
            billing: params.billing,
            renderer: params.renderer,
            awaitCompletion: true,
          });

          const latestClip = res.stage.clips.find((c) => c.id === item.clipId);
          if (latestClip?.generationError || latestClip?.generationStatus === 'error') {
            item.status = 'failed';
            item.error = latestClip.generationError || '视频渲染失败';
            item.actualCredits = 0;
            job.failed += 1;
          } else {
            item.status = 'completed';
            item.actualCredits = res.creditsCost;
            job.completed += 1;
            job.spentCredits += res.creditsCost;
          }
        } catch (err) {
          const e = err as Error & { code?: string; requiredCredits?: number };
          item.status = 'failed';
          item.actualCredits = 0;
          item.error =
            e.code === 'QUOTA_EXCEEDED' || e.message === 'QUOTA_EXCEEDED'
              ? `积分不足（本段需要 ${e.requiredCredits ?? item.estimatedCredits} 积分）`
              : e.message || '批量渲染单段失败';
          job.failed += 1;
        } finally {
          item.finishedAt = new Date().toISOString();
          syncCurrentClips();
        }
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, job.items.length) }, () => worker());
    await Promise.all(workers);

    if (record.cancelRequested) {
      const finishedAt = new Date().toISOString();
      for (const item of job.items) {
        if (item.status === 'pending') {
          item.status = 'cancelled';
          item.finishedAt = finishedAt;
          job.cancelled += 1;
        }
      }
      job.status = 'cancelled';
    } else if (job.completed === 0 && job.failed > 0) {
      job.status = 'failed';
    } else {
      job.status = 'completed';
    }

    job.currentClipId = undefined;
    job.currentClipIds = [];
    job.finishedAt = new Date().toISOString();
    job.updatedAt = job.finishedAt;

    return cloneBatchForOutput(job);
  };

  // 必须先写入 activeBatchesByStageId 再启动 runQueue，防止同步/快返回渲染器回调中查询或取消时命中旧批次
  activeBatchesByStageId.set(params.stageId, record);
  record.completionPromise = runQueue();

  if (params.awaitCompletion) {
    const finished = await record.completionPromise;
    return { batch: finished, estimate };
  }

  return { batch: cloneBatchForOutput(job), estimate };
}

export function getStageBatchStatus(stageId: string): StageBatchJob | null {
  const rec = activeBatchesByStageId.get(stageId);
  if (!rec) return null;
  return cloneBatchForOutput(rec.job);
}

/**
 * 中止尚未开始执行的剩余批量任务（已开始渲染中的任务自然收尾后停止队列）。
 */
export function cancelStageBatch(stageId: string): StageBatchJob | null {
  const rec = activeBatchesByStageId.get(stageId);
  if (!rec) return null;
  if (rec.job.status === 'queued' || rec.job.status === 'running') {
    rec.cancelRequested = true;
    const now = new Date().toISOString();
    for (const item of rec.job.items) {
      if (item.status === 'pending') {
        item.status = 'cancelled';
        item.finishedAt = now;
        rec.job.cancelled += 1;
      }
    }
    rec.job.updatedAt = now;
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

      const concurrency =
        typeof body.concurrency === 'number' && Number.isFinite(body.concurrency)
          ? Math.max(1, Math.min(2, Math.floor(body.concurrency)))
          : 1;

      const started = await startStageBatchGeneration({
        stageId: req.params.id,
        userId: user.id,
        clipIds,
        includeReady: Boolean(body.includeReady),
        concurrency,
        settings: getSettings(),
        billing,
      });

      const liveStage = getAvatarStageById(req.params.id);
      res.status(202).json({
        batch: started.batch,
        estimate: started.estimate,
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

  // 5) 中止批量渲染剩余任务
  app.post('/api/avatar-stages/:id/batch-cancel', (req, res) => {
    const batch = cancelStageBatch(req.params.id);
    if (!batch) {
      res.status(404).json({ error: '当前主播台没有活动中的批量任务' });
      return;
    }
    res.json({ batch, cancelled: true });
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
