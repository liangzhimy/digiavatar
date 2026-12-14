import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  AccountProfile,
  AvatarStageClip,
  AvatarStageEntity,
  AvatarStageScene,
  StageBatchEstimate,
  StageBatchJob,
  StageOrphanMediaCleanupReport,
  VideoCreditCosts,
  VideoResolution,
} from '../types.js';
import {
  IconCheck,
  IconDownload,
  IconRefresh,
  IconSparkles,
  IconTrash,
  IconUpload,
} from './Icons.js';

export function getClientDurationCreditBreakdown(
  creditCosts: VideoCreditCosts,
  resolution: VideoResolution,
  durationSec?: number
): {
  baseCost: number;
  multiplier: number;
  tierLabel: string;
  totalCost: number;
} {
  const baseCost = creditCosts[resolution] ?? 5;
  const dur =
    typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
      ? Math.round(durationSec)
      : 5;

  if (dur <= 6) {
    return { baseCost, multiplier: 1, tierLabel: '≤6s (1x)', totalCost: baseCost };
  }
  if (dur <= 12) {
    return {
      baseCost,
      multiplier: 1.5,
      tierLabel: '7~12s (1.5x)',
      totalCost: Math.ceil(baseCost * 1.5),
    };
  }
  if (dur <= 20) {
    return {
      baseCost,
      multiplier: 2,
      tierLabel: '13~20s (2x)',
      totalCost: Math.ceil(baseCost * 2),
    };
  }
  return {
    baseCost,
    multiplier: 3,
    tierLabel: '>20s (3x)',
    totalCost: Math.ceil(baseCost * 3),
  };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取本地文件失败'));
    reader.readAsDataURL(file);
  });
}

/* ==================== 1. 主播台重命名 / 删除 / 废弃媒体清理 ==================== */
export interface StageHeaderToolsProps {
  stage: AvatarStageEntity;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onStageDeleted: (stageId: string) => void;
  onNotify: (msg: string) => void;
}

export const StageHeaderTools: React.FC<StageHeaderToolsProps> = ({
  stage,
  onStageUpserted,
  onStageDeleted,
  onNotify,
}) => {
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(stage.name);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [gcOpen, setGcOpen] = useState(false);
  const [gcBusy, setGcBusy] = useState(false);
  const [gcReport, setGcReport] = useState<StageOrphanMediaCleanupReport | null>(null);

  useEffect(() => {
    setNameDraft(stage.name);
    setRenaming(false);
    setConfirmDelete(false);
  }, [stage.id, stage.name]);

  const handleSaveName = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      onNotify('主播台名称不能为空');
      return;
    }
    if (trimmed === stage.name) {
      setRenaming(false);
      return;
    }
    try {
      const res = await api.updateAvatarStage(stage.id, { name: trimmed });
      onStageUpserted(res.stage, false);
      setRenaming(false);
      onNotify(`已将主播台重命名为「${trimmed}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '重命名主播台失败');
    }
  };

  const handleConfirmDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      await api.deleteAvatarStage(stage.id);
      setConfirmDelete(false);
      onStageDeleted(stage.id);
      onNotify(`已删除主播台「${stage.name}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除主播台失败');
    } finally {
      setDeleting(false);
    }
  };

  const handleRunGc = async (dryRun: boolean) => {
    if (gcBusy) return;
    setGcBusy(true);
    try {
      const res = await api.cleanOrphanStageMedia(dryRun);
      setGcReport(res.report);
      if (dryRun) {
        onNotify(
          res.report.orphanCount > 0
            ? `发现 ${res.report.orphanCount} 个可释放的废弃主播媒体文件（约 ${res.report.reclaimableMb} MB）`
            : '媒体目录很干净，当前没有未被引用的历史废弃文件'
        );
      } else {
        onNotify(
          `已安全清理 ${res.report.deletedCount} 个废弃文件，释放 ${res.report.freedMb} MB 空间`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '扫描废弃媒体失败');
    } finally {
      setGcBusy(false);
    }
  };

  return (
    <div className="avs-panel-card avs-prod-manage-bar">
      <div className="avs-prod-manage-row">
        <div className="avs-prod-name-slot">
          <span className="avs-prod-badge">当前主播台</span>
          {renaming ? (
            <div className="avs-inline-actions">
              <input
                className="avs-prod-rename-input"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSaveName();
                  if (e.key === 'Escape') {
                    setNameDraft(stage.name);
                    setRenaming(false);
                  }
                }}
                autoFocus
              />
              <button
                type="button"
                className="avs-tiny-btn primary"
                onClick={() => void handleSaveName()}
              >
                保存
              </button>
              <button
                type="button"
                className="avs-tiny-btn"
                onClick={() => {
                  setNameDraft(stage.name);
                  setRenaming(false);
                }}
              >
                取消
              </button>
            </div>
          ) : (
            <div className="avs-inline-actions">
              <strong className="avs-prod-stage-title">{stage.name}</strong>
              <button
                type="button"
                className="avs-tiny-btn"
                onClick={() => setRenaming(true)}
              >
                重命名
              </button>
            </div>
          )}
        </div>

        <div className="avs-inline-actions">
          <button
            type="button"
            className="avs-tiny-btn"
            onClick={() => {
              const next = !gcOpen;
              setGcOpen(next);
              if (next && !gcReport) void handleRunGc(true);
            }}
          >
            🧹 清理废弃缓存
          </button>

          {confirmDelete ? (
            <div className="avs-prod-confirm-del">
              <span>确认永久删除？</span>
              <button
                type="button"
                className="avs-tiny-btn danger"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
              >
                {deleting ? '删除中…' : '确认删除'}
              </button>
              <button
                type="button"
                className="avs-tiny-btn"
                onClick={() => setConfirmDelete(false)}
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="avs-tiny-btn danger-ghost"
              onClick={() => setConfirmDelete(true)}
            >
              <IconTrash size={11} /> 删除主播台
            </button>
          )}
        </div>
      </div>

      {gcOpen && (
        <div className="avs-prod-gc-drawer">
          <div className="avs-prod-gc-head">
            <div>
              <strong>废弃媒体安全清理工具</strong>
              <span className="avs-card-sub">
                仅扫描未在人设、视频工作台或主播台引用的历史 <code>stage-*</code> 文件，绝不误删在用素材
              </span>
            </div>
            <div className="avs-inline-actions">
              <button
                type="button"
                className="avs-tiny-btn"
                disabled={gcBusy}
                onClick={() => void handleRunGc(true)}
              >
                <IconRefresh size={11} /> {gcBusy ? '扫描中…' : '重新扫描预览'}
              </button>
              <button
                type="button"
                className="avs-tiny-btn danger"
                disabled={gcBusy || !gcReport || gcReport.orphanCount === 0}
                onClick={() => void handleRunGc(false)}
              >
                确认清理释放（{gcReport?.reclaimableMb ?? 0} MB）
              </button>
            </div>
          </div>

          {gcReport && (
            <div className="avs-prod-gc-stats">
              <span>已扫描 stage 文件：{gcReport.scannedStageFileCount} 个</span>
              <span>受保护引用资产：{gcReport.referencedMediaCount} 个</span>
              <span>
                可清理孤儿文件：<strong>{gcReport.orphanCount} 个</strong>（约{' '}
                <strong>{gcReport.reclaimableMb} MB</strong>）
              </span>
              {!gcReport.dryRun && (
                <span className="ok">
                  本次已清理 {gcReport.deletedCount} 个，释放 {gcReport.freedMb} MB
                </span>
              )}
            </div>
          )}

          {gcReport && gcReport.orphanFiles.length > 0 && gcReport.dryRun && (
            <div className="avs-prod-gc-list">
              {gcReport.orphanFiles.slice(0, 8).map((f) => (
                <div key={f.fileName} className="avs-prod-gc-item">
                  <code>{f.fileName}</code>
                  <span>{(f.sizeBytes / 1024).toFixed(1)} KB</span>
                </div>
              ))}
              {gcReport.orphanFiles.length > 8 && (
                <div className="avs-prod-gc-more">
                  还有 {gcReport.orphanFiles.length - 8} 个废弃文件…
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* ==================== 2. 参考音色样本槽位（Voice Reference Slot） ==================== */
export interface StageVoiceReferenceCardProps {
  stage: AvatarStageEntity;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onNotify: (msg: string) => void;
}

export const StageVoiceReferenceCard: React.FC<StageVoiceReferenceCardProps> = ({
  stage,
  onStageUpserted,
  onNotify,
}) => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [providerDraft, setProviderDraft] = useState(stage.voiceCloneProvider || '');
  const [cloneIdDraft, setCloneIdDraft] = useState(stage.voiceCloneId || '');

  useEffect(() => {
    setProviderDraft(stage.voiceCloneProvider || '');
    setCloneIdDraft(stage.voiceCloneId || '');
  }, [stage.id, stage.voiceCloneProvider, stage.voiceCloneId]);

  const handleUploadAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await api.uploadStageVoiceSample(stage.id, {
        dataUrl,
        fileName: file.name,
        voiceCloneProvider: providerDraft.trim() || undefined,
        voiceCloneId: cloneIdDraft.trim() || undefined,
      });
      onStageUpserted(res.stage, false);
      onNotify(`已上传参考音色样本「${res.voiceSampleName}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '上传参考音色样本失败');
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveSample = async () => {
    try {
      const res = await api.deleteStageVoiceSample(stage.id);
      onStageUpserted(res.stage, false);
      onNotify('已移除参考音色样本');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '移除音色样本失败');
    }
  };

  const handleSaveCloneMeta = async () => {
    const nextProv = providerDraft.trim();
    const nextId = cloneIdDraft.trim();
    if (
      nextProv === (stage.voiceCloneProvider || '') &&
      nextId === (stage.voiceCloneId || '')
    ) {
      return;
    }
    try {
      const res = await api.updateAvatarStage(stage.id, {
        voiceCloneProvider: nextProv || null,
        voiceCloneId: nextId || null,
      });
      onStageUpserted(res.stage, false);
      onNotify('已保存音色克隆绑定配置');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存音色 ID 失败');
    }
  };

  return (
    <div className="avs-panel-card avs-prod-voice-card">
      <input
        ref={fileRef}
        type="file"
        accept="audio/wav,audio/mpeg,audio/mp4,audio/x-m4a,.wav,.mp3,.m4a"
        style={{ display: 'none' }}
        onChange={handleUploadAudio}
      />
      <div className="avs-card-head">
        <div>
          <h3>🎤 固定参考音色样本（Voice Reference Slot）</h3>
          <span className="avs-card-sub">
            上传 10~30 秒清晰干声样本（WAV / MP3 / M4A）并可选绑定外部 TTS 克隆音色 ID，确保全主播台口播音色一致
          </span>
        </div>
        <div className="avs-inline-actions">
          <button
            type="button"
            className="avs-tiny-btn primary"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
          >
            <IconUpload size={11} />
            {uploading ? '上传中…' : stage.voiceSampleUrl ? '更换音色样本' : '上传参考干声'}
          </button>
          {stage.voiceSampleUrl && (
            <button
              type="button"
              className="avs-tiny-btn danger-ghost"
              onClick={() => void handleRemoveSample()}
            >
              移除
            </button>
          )}
        </div>
      </div>

      <div className="avs-prod-voice-body">
        <div className="avs-prod-voice-player">
          {stage.voiceSampleUrl ? (
            <>
              <span className="avs-prod-voice-file">
                已绑定样本：<strong>{stage.voiceSampleName || '参考音色样本'}</strong>
              </span>
              <audio key={stage.voiceSampleUrl} src={stage.voiceSampleUrl} controls preload="metadata" />
            </>
          ) : (
            <div className="avs-log-empty">
              尚未上传参考音色干声（建议上传 10~30s 安静环境朗读音频，支持 WAV / MP3 / M4A）
            </div>
          )}
        </div>

        <div className="avs-prod-voice-clone-fields">
          <div className="avs-form-field">
            <label>外部音色平台（可选）</label>
            <input
              value={providerDraft}
              onChange={(e) => setProviderDraft(e.target.value)}
              onBlur={() => void handleSaveCloneMeta()}
              placeholder="如：volcengine-tts / minimax-tts / fish-audio"
            />
          </div>
          <div className="avs-form-field">
            <label>外部音色 ID（voiceCloneId）</label>
            <input
              value={cloneIdDraft}
              onChange={(e) => setCloneIdDraft(e.target.value)}
              onBlur={() => void handleSaveCloneMeta()}
              placeholder="填入克隆后的 speaker_id / voice_id"
            />
          </div>
        </div>
      </div>
    </div>
  );
};

/* ==================== 3. 批量生产队列 + 分辨率×时长阶梯计费面板 ==================== */
export interface StageBatchProductionPanelProps {
  stage: AvatarStageEntity;
  creditCosts: VideoCreditCosts;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onAccountUpdated: (user: AccountProfile) => void;
  onRefreshAccount: () => void;
  onOpenMemberCenter: () => void;
  onNotify: (msg: string) => void;
}

export const StageBatchProductionPanel: React.FC<StageBatchProductionPanelProps> = ({
  stage,
  creditCosts,
  onStageUpserted,
  onAccountUpdated,
  onRefreshAccount,
  onOpenMemberCenter,
  onNotify,
}) => {
  const [concurrency, setConcurrency] = useState<number>(3);
  const [batch, setBatch] = useState<StageBatchJob | null>(null);
  const [estimate, setEstimate] = useState<StageBatchEstimate | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancellingItemId, setCancellingItemId] = useState<string | null>(null);
  const [retryingItemId, setRetryingItemId] = useState<string | null>(null);

  const unreadyClips = useMemo(
    () =>
      stage.clips.filter(
        (c) => !c.videoUrl || c.generationStatus === 'error' || c.generationStatus === 'idle'
      ),
    [stage.clips]
  );

  const localTotalCredits = useMemo(
    () =>
      unreadyClips.reduce(
        (sum, c) =>
          sum + getClientDurationCreditBreakdown(creditCosts, c.resolution, c.durationSec).totalCost,
        0
      ),
    [unreadyClips, creditCosts]
  );

  // 初始化读取当前主播台批量任务状态与预估
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [statusRes, estRes] = await Promise.all([
          api.getStageBatchStatus(stage.id),
          api.estimateStageBatch(stage.id),
        ]);
        if (!alive) return;
        setBatch(statusRes.batch);
        if (statusRes.batch?.concurrency) {
          setConcurrency(statusRes.batch.concurrency);
        }
        setEstimate(estRes.estimate);
      } catch {
        // ignore initial fetch error
      }
    })();
    return () => {
      alive = false;
    };
  }, [stage.id, unreadyClips.length]);

  const isRunning = batch?.status === 'queued' || batch?.status === 'running';

  useEffect(() => {
    if (!isRunning) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.getStageBatchStatus(stage.id);
        setBatch(res.batch);
        onStageUpserted(res.stage, false);
        if (!res.batch || (res.batch.status !== 'queued' && res.batch.status !== 'running')) {
          onRefreshAccount();
        }
      } catch {
        // ignore poll error
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [isRunning, stage.id, onStageUpserted, onRefreshAccount]);

  const handleStartBatch = async () => {
    if (starting) return;
    setStarting(true);
    try {
      const res = await api.startStageBatchGenerate(stage.id, {
        concurrency,
        append: true,
      });
      if (res.batch) setBatch(res.batch);
      setEstimate(res.estimate);
      if (res.stage) onStageUpserted(res.stage, false);
      if (res.account) onAccountUpdated(res.account);
      const appended = res.appendedCount ?? res.estimate.clipCount;
      onNotify(
        isRunning
          ? `已向运行中的队列追加 ${appended} 段任务（当前并发 ${concurrency}）`
          : `已启动并行渲染队列：共 ${res.estimate.clipCount} 段，预计 ${res.estimate.estimatedTotalCredits} 积分（${concurrency} 并发）`
      );
    } catch (err) {
      if (err instanceof ApiError && (err.status === 402 || err.code === 'QUOTA_EXCEEDED')) {
        onNotify(err.message);
        onOpenMemberCenter();
        return;
      }
      onNotify(err instanceof Error ? err.message : '启动批量生成失败');
    } finally {
      setStarting(false);
    }
  };

  const handleConcurrencyChange = async (next: number) => {
    const clamped = Math.max(1, Math.min(5, Math.floor(next)));
    setConcurrency(clamped);
    if (isRunning) {
      try {
        const res = await api.updateStageBatchConcurrency(stage.id, clamped);
        setBatch(res.batch);
        onNotify(`队列并发度已调整为 ${clamped} 并行`);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '调整并发度失败');
      }
    }
  };

  const handleCancelBatchItem = async (clipId: string) => {
    if (cancellingItemId) return;
    setCancellingItemId(clipId);
    try {
      const res = await api.cancelStageBatchItem(stage.id, clipId);
      setBatch(res.batch);
      if (res.stage) onStageUpserted(res.stage, false);
      onNotify('已取消该条排队任务');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '取消排队任务失败');
    } finally {
      setCancellingItemId(null);
    }
  };

  const handleRetryBatchItem = async (clipId: string) => {
    if (retryingItemId) return;
    setRetryingItemId(clipId);
    try {
      const res = await api.startStageBatchGenerate(stage.id, {
        clipIds: [clipId],
        includeReady: true,
        concurrency,
        append: true,
      });
      if (res.batch) setBatch(res.batch);
      if (res.stage) onStageUpserted(res.stage, false);
      onNotify('已重新加入渲染队列');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '重试入队失败');
    } finally {
      setRetryingItemId(null);
    }
  };

  const handleCancelBatch = async () => {
    if (cancelling) return;
    setCancelling(true);
    try {
      const res = await api.cancelStageBatch(stage.id);
      setBatch(res.batch);
      if (res.stage) onStageUpserted(res.stage, false);
      onNotify('已中止批量队列中尚未开始的剩余片段');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '中止批量任务失败');
    } finally {
      setCancelling(false);
    }
  };

  const doneCount = batch ? batch.completed + batch.failed + batch.cancelled : 0;
  const pct = batch && batch.total > 0 ? Math.round((doneCount / batch.total) * 100) : 0;

  return (
    <div className="avs-panel-card avs-prod-batch-card">
      <div className="avs-card-head">
        <div>
          <h3>🚀 一键批量生产队列（按分辨率 × 时长精确计费）</h3>
          <span className="avs-card-sub">
            计费阶梯：≤6s 为 1x · 7~12s 为 1.5x（向上取整）· 13~20s 为 2x · &gt;20s 为 3x；单段失败自动退费且不中断后续片段
          </span>
        </div>
        <div className="avs-inline-actions">
          <select
            className="avs-prod-compact-select"
            value={concurrency}
            onChange={(e) => void handleConcurrencyChange(Number(e.target.value))}
            title="设置同时并行渲染的视频数量（推荐 3~5 并发，运行中可实时调整）"
          >
            <option value={3}>并行 3 轨（推荐）</option>
            <option value={4}>并行 4 轨（高速）</option>
            <option value={5}>并行 5 轨（极速）</option>
            <option value={2}>并行 2 轨</option>
            <option value={1}>串行 1 轨</option>
          </select>
          {unreadyClips.length > 0 && (
            <button
              type="button"
              className="btn-primary"
              disabled={starting}
              onClick={() => void handleStartBatch()}
            >
              <IconSparkles size={13} />
              {starting
                ? '正在加入队列…'
                : isRunning
                  ? `追加 ${unreadyClips.length} 段未就绪进队`
                  : `批量生成 ${unreadyClips.length} 段未就绪（预估 ${
                      estimate?.estimatedTotalCredits ?? localTotalCredits
                    } 积分）`}
            </button>
          )}
          {isRunning && (
            <button
              type="button"
              className="avs-tiny-btn danger"
              disabled={cancelling}
              onClick={() => void handleCancelBatch()}
            >
              {cancelling ? '中止中…' : '⏹ 中止排队任务'}
            </button>
          )}
        </div>
      </div>

      {estimate && estimate.items.some((i) => !i.hasAnchors) && (
        <div className="avs-prod-warn-line">
          提示：有 {estimate.items.filter((i) => !i.hasAnchors).length}{' '}
          段缺少场景黄金锚点图，批量执行时将自动跳过失败并继续渲染其余已锁锚点片段。
        </div>
      )}

      {batch && (
        <div className="avs-prod-batch-progress">
          <div className="avs-prod-batch-summary">
            <span>
              批次 <code>{batch.batchId}</code> · 状态：
              <strong>
                {batch.status === 'running'
                  ? '批量渲染中'
                  : batch.status === 'completed'
                    ? '已完成'
                    : batch.status === 'cancelled'
                      ? '已中止剩余'
                      : batch.status === 'failed'
                        ? '全部失败'
                        : '排队中'}
              </strong>
            </span>
            <span>
              成功 {batch.completed} · 失败 {batch.failed}
              {batch.cancelled > 0 ? ` · 取消 ${batch.cancelled}` : ''} / 共 {batch.total} 段（实耗{' '}
              {batch.spentCredits} 积分）
            </span>
          </div>
          <div className="avs-prod-progress-track">
            <div className="avs-prod-progress-fill" style={{ width: `${pct}%` }} />
          </div>
          <div className="avs-prod-batch-items">
            {batch.items.map((item) => (
              <div key={item.clipId} className={`avs-prod-batch-item status-${item.status}`}>
                <span className="avs-prod-batch-label">{item.commandLabel}</span>
                <span className="avs-prod-batch-meta">
                  {item.resolution.toUpperCase()} · {item.durationSec}s · {item.estimatedCredits}分
                </span>
                <span className="avs-prod-batch-status" title={item.error || ''}>
                  {item.status === 'completed'
                    ? '✓ 已完成'
                    : item.status === 'running'
                      ? '⏳ 渲染中'
                      : item.status === 'failed'
                        ? `✕ 失败：${item.error || '异常'}`
                        : item.status === 'cancelled'
                          ? '已取消'
                          : '🕒 排队中'}
                </span>
                {item.status === 'pending' && (
                  <button
                    type="button"
                    className="avs-tiny-btn"
                    disabled={cancellingItemId === item.clipId}
                    onClick={() => void handleCancelBatchItem(item.clipId)}
                  >
                    取消
                  </button>
                )}
                {(item.status === 'failed' || item.status === 'cancelled') && (
                  <button
                    type="button"
                    className="avs-tiny-btn"
                    disabled={retryingItemId === item.clipId}
                    onClick={() => void handleRetryBatchItem(item.clipId)}
                  >
                    重试
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/* ==================== 4. 场景编辑与设为主场景组件 ==================== */
export interface StageSceneEditBarProps {
  stage: AvatarStageEntity;
  scene: AvatarStageScene;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onNotify: (msg: string) => void;
}

export const StageSceneEditBar: React.FC<StageSceneEditBarProps> = ({
  stage,
  scene,
  onStageUpserted,
  onNotify,
}) => {
  const [editing, setEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState(scene.name);
  const [descDraft, setDescDraft] = useState(scene.description);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setNameDraft(scene.name);
    setDescDraft(scene.description);
  }, [scene.id, scene.name, scene.description]);

  const handleSaveScene = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await api.updateAvatarStageScene(stage.id, scene.id, {
        name: nameDraft.trim() || scene.name,
        description: descDraft.trim(),
      });
      onStageUpserted(res.stage, false);
      setEditing(false);
      onNotify(`已更新场景「${nameDraft.trim() || scene.name}」信息`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新场景信息失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSetDefault = async () => {
    try {
      const res = await api.updateAvatarStage(stage.id, { defaultSceneId: scene.id });
      onStageUpserted(res.stage, false);
      onNotify(`已将「${scene.name}」设为主播台默认主场景`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '设置主场景失败');
    }
  };

  return (
    <div className="avs-prod-scene-edit-wrap">
      <div className="avs-scene-actions">
        <button
          type="button"
          className="avs-tiny-btn"
          onClick={() => setEditing((v) => !v)}
        >
          {editing ? '收起编辑' : '✏️ 编辑场景'}
        </button>
        {scene.id !== stage.defaultSceneId && (
          <button
            type="button"
            className="avs-tiny-btn"
            onClick={() => void handleSetDefault()}
          >
            ⭐ 设为主场景
          </button>
        )}
      </div>

      {editing && (
        <div className="avs-prod-scene-edit-form">
          <input
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            placeholder="场景名称"
          />
          <textarea
            rows={2}
            value={descDraft}
            onChange={(e) => setDescDraft(e.target.value)}
            placeholder="场景灯光、陈设与镜头氛围描述…"
          />
          <div className="avs-inline-actions">
            <button
              type="button"
              className="avs-tiny-btn primary"
              disabled={saving}
              onClick={() => void handleSaveScene()}
            >
              {saving ? '保存中…' : '保存场景修改'}
            </button>
            <button
              type="button"
              className="avs-tiny-btn"
              onClick={() => {
                setNameDraft(scene.name);
                setDescDraft(scene.description);
                setEditing(false);
              }}
            >
              取消
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

/* ==================== 5. 导演分镜列表 + 一句指令重策 ==================== */
export interface StageStoryBeatsDirectorBoxProps {
  stageId: string;
  clip: AvatarStageClip;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onNotify: (msg: string) => void;
}

export const StageStoryBeatsDirectorBox: React.FC<StageStoryBeatsDirectorBoxProps> = ({
  stageId,
  clip,
  onStageUpserted,
  onNotify,
}) => {
  const [instruction, setInstruction] = useState('');
  const [replanning, setReplanning] = useState(false);

  useEffect(() => {
    setInstruction('');
  }, [clip.id]);

  const handleReplanWithInstruction = async () => {
    const clean = instruction.trim();
    if (!clean || replanning) {
      if (!clean) onNotify('请先输入一句导演微调指令，如“比心放慢一点、手别遮脸”');
      return;
    }
    setReplanning(true);
    try {
      const res = await api.planAvatarStageClip(stageId, clip.id, {
        instruction: clean,
      });
      onStageUpserted(res.stage, false);
      setInstruction('');
      onNotify(`导演已按「${clean}」重策该片段分镜`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导演重策分镜失败');
    } finally {
      setReplanning(false);
    }
  };

  return (
    <div className="avs-prod-beats-box">
      <div className="avs-prod-beats-head">
        <strong>🎬 导演分镜节拍（storyBeats）</strong>
        <span>
          {clip.storyBeats.length > 0 ? `共 ${clip.storyBeats.length} 镜` : '尚未策划分镜'}
        </span>
      </div>

      {clip.storyBeats.length > 0 && (
        <div className="avs-prod-beats-list">
          {clip.storyBeats.map((b, idx) => (
            <div key={`${b.shotIndex}-${idx}`} className="avs-prod-beat-row">
              <div className="avs-prod-beat-top">
                <span className="avs-prod-beat-idx">#{b.shotIndex || idx + 1}</span>
                <span className="avs-prod-beat-time">{b.timeRange}</span>
                <span className="avs-prod-beat-type">{b.shotType}</span>
              </div>
              <p className="avs-prod-beat-summary">{b.visualSummary}</p>
              {b.dialogue && <p className="avs-prod-beat-dialogue">台词：「{b.dialogue}」</p>}
            </div>
          ))}
        </div>
      )}

      <div className="avs-prod-replan-row">
        <input
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleReplanWithInstruction();
          }}
          placeholder="输入一句微调指令（如：比心放慢一点、手别遮脸、语气更亲切）…"
        />
        <button
          type="button"
          className="avs-tiny-btn primary"
          disabled={replanning || !instruction.trim()}
          onClick={() => void handleReplanWithInstruction()}
        >
          <IconRefresh size={11} />
          {replanning ? '导演重策中…' : '按指令重策分镜'}
        </button>
      </div>
    </div>
  );
};

/* ==================== 6. 离线成片包装面板（SRT + 烧录 + BGM 闪避 + 最高清混拼） ==================== */
export interface StagePackagedExportPanelProps {
  stage: AvatarStageEntity;
  seqClipIds: string[];
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onNotify: (msg: string) => void;
}

export const StagePackagedExportPanel: React.FC<StagePackagedExportPanelProps> = ({
  stage,
  seqClipIds,
  onStageUpserted,
  onNotify,
}) => {
  const [seqTitle, setSeqTitle] = useState('');
  const [transitionMode, setTransitionMode] = useState<'direct' | 'micro-blend'>('micro-blend');
  const [generateSubtitles, setGenerateSubtitles] = useState(true);
  const [burnSubtitles, setBurnSubtitles] = useState(false);
  const [bgmMode, setBgmMode] = useState<'none' | 'soft_piano' | 'upbeat_live' | 'custom'>('none');
  const [customBgmUrl, setCustomBgmUrl] = useState('');
  const [customBgmTitle, setCustomBgmTitle] = useState('');
  const [bgmVolume, setBgmVolume] = useState(0.18);
  const [uploadingBgm, setUploadingBgm] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [lastWarning, setLastWarning] = useState<string | null>(null);

  const bgmFileRef = useRef<HTMLInputElement | null>(null);

  const handleUploadBgmFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingBgm(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await api.uploadStageBgm(stage.id, {
        dataUrl,
        fileName: file.name,
      });
      setCustomBgmUrl(res.bgmUrl);
      setCustomBgmTitle(res.bgmTitle);
      setBgmMode('custom');
      onNotify(`已上传自定义 BGM「${res.bgmTitle}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '上传自定义 BGM 失败');
    } finally {
      setUploadingBgm(false);
    }
  };

  const handlePackagedExport = async () => {
    if (seqClipIds.length === 0 || exporting) return;
    setExporting(true);
    setLastWarning(null);
    try {
      const res = await api.exportPackagedAvatarStage(stage.id, {
        clipIds: seqClipIds,
        title: seqTitle.trim() || undefined,
        transitionMode,
        autoInsertBridges: true,
        generateSubtitles,
        burnSubtitles: generateSubtitles && burnSubtitles,
        bgmPreset:
          bgmMode === 'soft_piano' || bgmMode === 'upbeat_live' ? bgmMode : 'none',
        bgmUrl: bgmMode === 'custom' && customBgmUrl ? customBgmUrl : undefined,
        bgmTitle: bgmMode === 'custom' && customBgmTitle ? customBgmTitle : undefined,
        bgmVolume,
      });
      onStageUpserted(res.stage, false);
      if (res.subtitleBurnWarning) {
        setLastWarning(res.subtitleBurnWarning);
      }
      onNotify(
        `离线包装成片已导出（${res.resolutionLabel} · ${res.exportItem.durationSec}s${
          res.subtitleUrl ? ' · 已生成 SRT 字幕' : ''
        }${res.bgmTitle ? ` · BGM：${res.bgmTitle}` : ''}）`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '离线成片包装导出失败');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="avs-prod-pack-wrap">
      <input
        ref={bgmFileRef}
        type="file"
        accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,.mp3,.wav,.m4a"
        style={{ display: 'none' }}
        onChange={handleUploadBgmFile}
      />

      <div className="avs-prod-pack-options">
        <div className="avs-seq-export-bar">
          <input
            placeholder="导出成片标题（可选）"
            value={seqTitle}
            onChange={(e) => setSeqTitle(e.target.value)}
          />
          <select
            value={transitionMode}
            onChange={(e) => setTransitionMode(e.target.value as 'direct' | 'micro-blend')}
          >
            <option value="direct">锚点零过渡帧对齐直拼</option>
            <option value="micro-blend">120ms 极短丝滑微叠化</option>
          </select>
        </div>

        <div className="avs-prod-pack-grid">
          <div className="avs-prod-pack-block">
            <label className="avs-check-toggle">
              <input
                type="checkbox"
                checked={generateSubtitles}
                onChange={(e) => setGenerateSubtitles(e.target.checked)}
              />
              <span>自动生成标准 .srt 字幕（按标点切 ≤18 字短句）</span>
            </label>
            <label className="avs-check-toggle">
              <input
                type="checkbox"
                disabled={!generateSubtitles}
                checked={generateSubtitles && burnSubtitles}
                onChange={(e) => setBurnSubtitles(e.target.checked)}
              />
              <span>同时烧录中文字幕到成片底部安全区（自动检测滤镜，缺失温和降级）</span>
            </label>
          </div>

          <div className="avs-prod-pack-block">
            <div className="avs-inline-actions">
              <select
                value={bgmMode}
                onChange={(e) =>
                  setBgmMode(e.target.value as 'none' | 'soft_piano' | 'upbeat_live' | 'custom')
                }
              >
                <option value="none">不铺底 BGM</option>
                <option value="soft_piano">内置无版权 · 柔和钢琴氛围</option>
                <option value="upbeat_live">内置无版权 · 轻快直播节奏</option>
                {customBgmUrl && (
                  <option value="custom">自定义 BGM · {customBgmTitle}</option>
                )}
              </select>
              <button
                type="button"
                className="avs-tiny-btn"
                disabled={uploadingBgm}
                onClick={() => bgmFileRef.current?.click()}
              >
                <IconUpload size={11} /> {uploadingBgm ? '上传中…' : '上传自定义 BGM'}
              </button>
            </div>
            {bgmMode !== 'none' && (
              <div className="avs-prod-bgm-vol-row">
                <span>BGM 铺底音量：{Math.round(bgmVolume * 100)}%（口播人声自动侧链闪避压低）</span>
                <input
                  type="range"
                  min={0.05}
                  max={0.5}
                  step={0.01}
                  value={bgmVolume}
                  onChange={(e) => setBgmVolume(Number(e.target.value))}
                />
              </div>
            )}
          </div>
        </div>

        <div className="avs-prod-pack-submit">
          <span className="avs-card-sub">
            混拼自动取节目单内最高分辨率统一输出，绝不被前段低清拉糊
          </span>
          <button
            type="button"
            className="btn-primary"
            disabled={seqClipIds.length === 0 || exporting}
            onClick={() => void handlePackagedExport()}
          >
            <IconCheck size={13} />
            {exporting ? 'ffmpeg 正在包装导出（字幕 + BGM + 高清混拼）…' : '一键包装导出高清成片'}
          </button>
        </div>

        {lastWarning && <div className="avs-prod-warn-line">⚠️ {lastWarning}</div>}
      </div>

      {stage.exports.length > 0 && (
        <div className="avs-exports-list">
          <h4>已导出成片记录</h4>
          {stage.exports.map((exp) => (
            <div key={exp.id} className="avs-export-item">
              <video src={exp.videoUrl} controls playsInline />
              <div className="avs-export-meta">
                <strong>{exp.title}</strong>
                <span>
                  总时长 {exp.durationSec}s · 共 {exp.clipIds.length} 段（含自动补插转场）
                </span>
                <div className="avs-prod-export-badges">
                  {exp.resolutionLabel && (
                    <span className="avs-prod-chip">{exp.resolutionLabel}</span>
                  )}
                  {exp.bgmTitle && <span className="avs-prod-chip">🎵 {exp.bgmTitle}</span>}
                  {exp.hasBurnedSubtitles && (
                    <span className="avs-prod-chip ok">已烧录硬字幕</span>
                  )}
                </div>
                <div className="avs-inline-actions">
                  <a
                    className="avs-tiny-btn primary"
                    href={exp.videoUrl}
                    download={`${exp.title}.mp4`}
                  >
                    <IconDownload size={12} /> 下载 MP4
                  </a>
                  {exp.subtitleUrl && (
                    <a
                      className="avs-tiny-btn"
                      href={exp.subtitleUrl}
                      download={`${exp.title}.srt`}
                    >
                      <IconDownload size={12} /> 下载 .srt 字幕
                    </a>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
