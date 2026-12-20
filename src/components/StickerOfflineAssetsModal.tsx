import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import '../styles/gnmLab.css';
import type {
  GnmOfflineBakeJob,
  GnmOfflineBakeStatusResponse,
  GnmOfflineEngineStatus,
  GnmOfflineRenderPreviewResponse,
  GnmWorkerHealth,
} from '../types/gnmLab.js';

export interface StickerOfflineAssetsModalProps {
  open: boolean;
  personaId?: string;
  personaName?: string;
  health: GnmWorkerHealth | null;
  offlineEngine?: GnmOfflineEngineStatus;
  onClose: () => void;
  onAssetsUpdated: () => Promise<void> | void;
  onNotify?: (msg: string) => void;
}

interface AnglePreset {
  id: string;
  label: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
}

const SANDBOX_ANGLE_PRESETS: AnglePreset[] = [
  { id: 'front', label: '正面 0°', yawDeg: 0, pitchDeg: 0, rollDeg: 0 },
  { id: 'left45', label: '左侧颜 -45°', yawDeg: -45, pitchDeg: 0, rollDeg: 0 },
  { id: 'top24', label: '高机位俯拍 +24°', yawDeg: 0, pitchDeg: 24, rollDeg: 0 },
  { id: 'low20', label: '低机位仰拍 -20°', yawDeg: 0, pitchDeg: -20, rollDeg: 0 },
];

const EXPRESSION_CN_LABELS: Record<string, string> = {
  NEUTRAL: '自然中性',
  HAPPY: '开心微笑',
  BIG_SMILE: '大笑露齿',
  SAD: '委屈难过',
  ANGRY: '生气皱眉',
  SURPRISED: '吃惊瞪眼',
  SHOCK: '震惊张嘴',
  WINK_LEFT: '左眼 Wink',
  WINK_RIGHT: '右眼 Wink',
  POUT: '嘟嘴撒娇',
  KISS: '飞吻嘟嘴',
  SMIRK: '邪魅歪嘴笑',
  DISGUST: '嫌弃撇嘴',
  FEAR: '害怕发抖',
  THINKING: '思考挑眉',
  CONFUSED: '疑惑歪眉',
  SLEEPY: '困倦半睁眼',
  CHEEKY: '俏皮吐舌',
  CRY: '哭泣撇嘴',
  PROUD: '得意扬眉',
  SHY: '害羞抿嘴',
};

function formatExpressionLabel(key: string): string {
  const upper = key.toUpperCase();
  const cn = EXPRESSION_CN_LABELS[upper];
  return cn ? `${cn} (${upper})` : upper;
}

function getJobPct(job?: GnmOfflineBakeJob | null): number {
  if (!job || job.total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((job.completed / job.total) * 100)));
}

export const StickerOfflineAssetsModal: React.FC<StickerOfflineAssetsModalProps> = ({
  open,
  personaId,
  personaName,
  health,
  offlineEngine: initialOfflineEngine,
  onClose,
  onAssetsUpdated,
  onNotify,
}) => {
  const [bakeStatus, setBakeStatus] = useState<GnmOfflineBakeStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  // 顶部远程 Colab 隧道连接区
  const [colabUrl, setColabUrl] = useState('');
  const [showUrlEditor, setShowUrlEditor] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectFeedback, setConnectFeedback] = useState<{
    kind: 'ok' | 'hint' | 'error';
    text: string;
  } | null>(null);
  const [localHealth, setLocalHealth] = useState<GnmWorkerHealth | null>(health);

  // 烘焙按钮瞬时提交态
  const [startingKind, setStartingKind] = useState<'rig' | 'molds' | null>(null);
  const [cancellingKind, setCancellingKind] = useState<'rig' | 'molds' | null>(null);

  // 本地 3D 离线试渲沙盒状态
  const [yawDeg, setYawDeg] = useState<number>(-45);
  const [pitchDeg, setPitchDeg] = useState<number>(0);
  const [expressionPreset, setExpressionPreset] = useState<string>('NEUTRAL');
  const [renderingPreview, setRenderingPreview] = useState(false);
  const [previewResult, setPreviewResult] = useState<GnmOfflineRenderPreviewResponse | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const colabInputRef = useRef<HTMLInputElement | null>(null);
  const prevRigStatusRef = useRef<GnmOfflineBakeJob['status'] | null>(null);
  const prevMoldsStatusRef = useRef<GnmOfflineBakeJob['status'] | null>(null);
  const previewReqIdRef = useRef(0);
  const pollInFlightRef = useRef(false);

  useEffect(() => {
    setLocalHealth(health);
  }, [health]);

  const effectiveEngine = bakeStatus?.offlineEngine || initialOfflineEngine;
  const rigJob = bakeStatus?.rigJob;
  const moldsJob = bakeStatus?.moldsJob;

  const isOnline = Boolean(localHealth?.reachable || effectiveEngine?.remoteOnline);
  const rigExpressionCount = effectiveEngine?.rigExpressionCount ?? 0;
  const rigReady = Boolean(effectiveEngine?.rigReady || rigExpressionCount >= 20);
  const staticMoldCount = effectiveEngine?.staticMoldCount ?? 0;
  const personaObjCount = effectiveEngine?.personaObjIds.length ?? 0;
  const rigRunning = rigJob?.status === 'running';
  const moldsRunning = moldsJob?.status === 'running';
  const anyRunning = rigRunning || moldsRunning;

  const availableExpressions = useMemo(() => {
    const list = effectiveEngine?.rigExpressions || [];
    const seen = new Set<string>(['NEUTRAL']);
    const merged = ['NEUTRAL'];
    for (const item of list) {
      const upper = String(item || '').trim().toUpperCase();
      if (upper && !seen.has(upper)) {
        seen.add(upper);
        merged.push(upper);
      }
    }
    return merged;
  }, [effectiveEngine?.rigExpressions]);

  const fetchBakeStatus = useCallback(
    async (silent = false) => {
      if (pollInFlightRef.current && silent) return;
      pollInFlightRef.current = true;
      if (!silent) setLoadingStatus(true);
      try {
        const res = await api.getGnmOfflineBakeStatus();
        setBakeStatus(res);

        const prevRig = prevRigStatusRef.current;
        const prevMolds = prevMoldsStatusRef.current;
        const nextRig = res.rigJob.status;
        const nextMolds = res.moldsJob.status;

        prevRigStatusRef.current = nextRig;
        prevMoldsStatusRef.current = nextMolds;

        const rigJustFinished = prevRig === 'running' && nextRig === 'completed';
        const moldsJustFinished = prevMolds === 'running' && nextMolds === 'completed';
        const anyCancelledWithProgress =
          (prevRig === 'running' && nextRig === 'cancelled' && res.rigJob.completed > 0) ||
          (prevMolds === 'running' && nextMolds === 'cancelled' && res.moldsJob.completed > 0);

        if (rigJustFinished) {
          onNotify?.(
            `⚡ 21 表情基离线引擎拉取完成（${res.offlineEngine.rigExpressionCount}/21），现已支持永久离线 360° 表情变形！`
          );
          await onAssetsUpdated();
        } else if (moldsJustFinished) {
          onNotify?.(
            `🖼️ 静态模具库拉取完成（${res.offlineEngine.staticMoldCount}/100），现可离线随时对比使用！`
          );
          await onAssetsUpdated();
        } else if (anyCancelledWithProgress) {
          await onAssetsUpdated();
        }
      } catch (err) {
        if (!silent) {
          setConnectFeedback({
            kind: 'error',
            text: err instanceof Error ? err.message : '读取离线 3D 资产状态失败',
          });
        }
      } finally {
        pollInFlightRef.current = false;
        if (!silent) setLoadingStatus(false);
      }
    },
    [onAssetsUpdated, onNotify]
  );

  // 打开弹窗时初始化状态 & 同步隧道 URL
  useEffect(() => {
    if (!open) return;
    setConnectFeedback(null);
    setPreviewError(null);
    setShowUrlEditor(false);
    setColabUrl((prev) => prev || health?.baseUrl || '');
    prevRigStatusRef.current = null;
    prevMoldsStatusRef.current = null;
    void fetchBakeStatus(false);
  }, [open, health?.baseUrl, fetchBakeStatus]);

  // 任一拉取任务进行中时，每 1200ms 自动轮询进度
  useEffect(() => {
    if (!open || !anyRunning) return;
    const timer = window.setInterval(() => {
      void fetchBakeStatus(true);
    }, 1200);
    return () => window.clearInterval(timer);
  }, [open, anyRunning, fetchBakeStatus]);

  // Escape 关闭弹窗（后端烘焙会继续在后台安全运行）
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const handleConnectColab = async () => {
    const trimmed = colabUrl.trim();
    if (!trimmed) {
      setConnectFeedback({
        kind: 'hint',
        text: '请粘贴 Colab 输出的隧道地址（例如 https://xxxx.trycloudflare.com）',
      });
      colabInputRef.current?.focus();
      return;
    }
    setConnecting(true);
    setConnectFeedback(null);
    try {
      const { health: nextHealth } = await api.updateGnmLabConfig(trimmed);
      setLocalHealth(nextHealth);
      if (nextHealth.reachable) {
        setShowUrlEditor(false);
        setConnectFeedback({
          kind: 'ok',
          text: `已连上远程算力（${nextHealth.gpu || 'NVIDIA L4'}），现在可以一键拉取离线资产！`,
        });
        onNotify?.(`远程 L4 算力已连接（${nextHealth.gpu || 'NVIDIA L4'}）`);
      } else {
        setConnectFeedback({
          kind: 'error',
          text: nextHealth.error || '暂时无法连上该地址，请确认 Colab 算力与隧道正在运行',
        });
      }
      await Promise.all([fetchBakeStatus(true), Promise.resolve(onAssetsUpdated())]);
    } catch (err) {
      setConnectFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '连接远程隧道失败，请检查地址是否正确',
      });
    } finally {
      setConnecting(false);
    }
  };

  const focusColabHint = (actionLabel: string) => {
    setShowUrlEditor(true);
    setConnectFeedback({
      kind: 'hint',
      text: `拉取「${actionLabel}」需临时连接远程 Colab 算力约 1 分钟：请在上方粘贴 trycloudflare 地址并点击「连接」，拉取完成后即可永久断开离线使用。`,
    });
    window.setTimeout(() => colabInputRef.current?.focus(), 40);
  };

  const handleStartRigBake = async () => {
    if (rigRunning || startingKind) return;
    if (!isOnline) {
      focusColabHint('21 表情基离线引擎');
      return;
    }
    setStartingKind('rig');
    setConnectFeedback(null);
    try {
      const res = await api.startGnmOfflineRigBake({
        resume: true,
        baseUrl: colabUrl.trim() || undefined,
      });
      if (res.offlineEngine && res.rigJob && res.moldsJob) {
        prevRigStatusRef.current = res.rigJob.status;
        setBakeStatus({
          offlineEngine: res.offlineEngine,
          rigJob: res.rigJob,
          moldsJob: res.moldsJob,
        });
      } else if (res.job) {
        prevRigStatusRef.current = res.job.status;
        setBakeStatus((prev) => (prev ? { ...prev, rigJob: res.job! } : prev));
      }
      await fetchBakeStatus(true);
    } catch (err) {
      setConnectFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '启动 21 表情基拉取失败',
      });
    } finally {
      setStartingKind(null);
    }
  };

  const handleStartMoldsBake = async () => {
    if (moldsRunning || startingKind) return;
    if (!isOnline) {
      focusColabHint('100 组静态模具库');
      return;
    }
    setStartingKind('molds');
    setConnectFeedback(null);
    try {
      const res = await api.startGnmOfflineMoldsBake({
        resume: true,
        baseUrl: colabUrl.trim() || undefined,
      });
      if (res.offlineEngine && res.rigJob && res.moldsJob) {
        prevMoldsStatusRef.current = res.moldsJob.status;
        setBakeStatus({
          offlineEngine: res.offlineEngine,
          rigJob: res.rigJob,
          moldsJob: res.moldsJob,
        });
      } else if (res.job) {
        prevMoldsStatusRef.current = res.job.status;
        setBakeStatus((prev) => (prev ? { ...prev, moldsJob: res.job! } : prev));
      }
      await fetchBakeStatus(true);
    } catch (err) {
      setConnectFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '启动静态模具库拉取失败',
      });
    } finally {
      setStartingKind(null);
    }
  };

  const handleCancelBake = async (kind: 'rig' | 'molds') => {
    if (cancellingKind) return;
    setCancellingKind(kind);
    try {
      await api.cancelGnmOfflineBake(kind);
      await fetchBakeStatus(true);
      await onAssetsUpdated();
    } catch (err) {
      setConnectFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : '取消任务失败',
      });
    } finally {
      setCancellingKind(null);
    }
  };

  const runLocalPreview = useCallback(
    async (opts?: { yaw?: number; pitch?: number; expr?: string }) => {
      const targetYaw = opts?.yaw ?? yawDeg;
      const targetPitch = opts?.pitch ?? pitchDeg;
      const targetExpr = opts?.expr ?? expressionPreset;
      const reqId = ++previewReqIdRef.current;

      setRenderingPreview(true);
      setPreviewError(null);
      try {
        const res = await api.renderGnmOfflinePreview({
          personaId: personaId || undefined,
          yawDeg: targetYaw,
          pitchDeg: targetPitch,
          rollDeg: 0,
          expressionPreset: targetExpr,
          expressionIntensity: 1.0,
        });
        if (reqId === previewReqIdRef.current) {
          setPreviewResult(res);
        }
      } catch (err) {
        if (reqId === previewReqIdRef.current) {
          setPreviewError(
            err instanceof Error
              ? err.message
              : '本地试渲失败，请先拉取 21 表情基或为当前数字人建立 3D 骨相档案'
          );
        }
      } finally {
        if (reqId === previewReqIdRef.current) {
          setRenderingPreview(false);
        }
      }
    },
    [personaId, yawDeg, pitchDeg, expressionPreset]
  );

  if (!open) return null;

  const rigPct = getJobPct(rigJob);
  const moldsPct = getJobPct(moldsJob);
  const urlEditorVisible = !isOnline || showUrlEditor;

  return (
    <div
      className="gnm-expr-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gnm-offline-assets-modal-title"
      data-testid="sticker-offline-assets-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="gnm-expr-modal gnm-offline-assets-modal">
        {/* 顶栏 */}
        <div className="gnm-expr-modal-header">
          <div className="gnm-expr-modal-title-group">
            <div className="gnm-card-title" id="gnm-offline-assets-modal-title">
              <span>🧊 离线 3D 资产中心</span>
              <span className="gnm-lab-badge">0 终端 · 永久离线控角</span>
            </div>
            <div className="gnm-card-sub">
              一次拉取永久离线，全平台共用：表情包工厂 · 3D 形象魔镜 · 3D 导演棚 · 场景写真 3D 控角
            </div>
          </div>

          <div className="gnm-expr-modal-header-right">
            <button
              type="button"
              className="gnm-btn small"
              onClick={onClose}
              data-testid="offline-assets-modal-close"
            >
              关闭 ✕
            </button>
          </div>
        </div>

        {/* 主体三段式 */}
        <div className="gnm-offline-modal-body">
          {/* 全平台共用范围提示条 */}
          <div
            className="gnm-offline-scope-strip"
            data-testid="offline-assets-scope-strip"
            aria-label="离线 3D 引擎全平台共用范围"
          >
            <span className="gnm-offline-scope-chip">✅ 表情包工厂</span>
            <span className="gnm-offline-scope-chip">✅ 3D 形象魔镜</span>
            <span className="gnm-offline-scope-chip">✅ 3D 导演棚</span>
            <span className="gnm-offline-scope-chip">✅ 场景写真微调</span>
          </div>
          {/* 1. 顶部远程算力连接栏 */}
          <section
            className={`gnm-offline-conn-bar ${isOnline ? 'online' : 'offline'}`}
            data-testid="offline-assets-connection-bar"
          >
            <div className="gnm-offline-conn-head">
              <div className="gnm-offline-conn-status">
                <span className={`gnm-offline-conn-dot ${isOnline ? 'online' : ''}`} />
                {isOnline ? (
                  <span>
                    <strong>远程 L4 已连接</strong>
                    <span className="gnm-offline-conn-meta">
                      · {localHealth?.gpu || 'NVIDIA L4'}
                      {localHealth?.baseUrl ? ` · ${localHealth.baseUrl.replace(/^https?:\/\//, '')}` : ''}
                    </span>
                  </span>
                ) : (
                  <span>
                    <strong>远程 L4 未连接</strong>
                    <span className="gnm-offline-conn-meta">
                      （仅拉取新资产时需临时连 1 分钟，日常出图完全无需连接）
                    </span>
                  </span>
                )}
              </div>

              {isOnline && (
                <button
                  type="button"
                  className="gnm-text-link gnm-offline-conn-toggle"
                  onClick={() => setShowUrlEditor((v) => !v)}
                >
                  {showUrlEditor ? '收起地址' : '更换隧道地址'}
                </button>
              )}
            </div>

            {urlEditorVisible && (
              <div className="gnm-offline-conn-form">
                <input
                  ref={colabInputRef}
                  type="url"
                  className="gnm-input gnm-offline-url-input"
                  value={colabUrl}
                  disabled={connecting}
                  onChange={(e) => setColabUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !connecting) {
                      e.preventDefault();
                      void handleConnectColab();
                    }
                  }}
                  placeholder="粘贴 Colab 隧道地址，如 https://xxxx.trycloudflare.com"
                  data-testid="offline-colab-url-input"
                />
                <button
                  type="button"
                  className="gnm-btn small primary"
                  disabled={connecting}
                  onClick={() => void handleConnectColab()}
                  data-testid="offline-colab-connect-btn"
                >
                  {connecting ? '连接中…' : '连接'}
                </button>
              </div>
            )}

            {connectFeedback && (
              <div
                className={`gnm-offline-feedback ${connectFeedback.kind}`}
                data-testid="offline-assets-feedback"
              >
                {connectFeedback.text}
              </div>
            )}
          </section>

          {/* 2. 两张一键离线拉取卡片 */}
          <section className="gnm-offline-cards-grid" data-testid="offline-bake-cards">
            {/* Card 1: 方案二 21 表情基离线引擎 */}
            <article className={`gnm-offline-bake-card recommended ${rigReady ? 'is-ready' : ''}`}>
              <div className="gnm-offline-bake-card-top">
                <div className="gnm-offline-bake-title-row">
                  <span className="gnm-offline-bake-title">⚡ 21 表情基离线引擎</span>
                  <span className="gnm-offline-rec-tag">推荐 · 方案二</span>
                </div>
                <span
                  className={`gnm-offline-progress-pill ${rigReady ? 'ready' : ''}`}
                  data-testid="offline-rig-count-pill"
                >
                  已就绪 {rigExpressionCount}/21
                </span>
              </div>

              <p className="gnm-offline-bake-desc">
                ~3MB · 拉取一次后永久离线支持 360° 无限角度 + 全部 21 种表情变形（可跨角色复用）
              </p>

              {rigRunning && rigJob ? (
                <div className="gnm-offline-job-box" data-testid="offline-rig-job-progress">
                  <div className="gnm-offline-job-label-row">
                    <span>
                      正在拉取 {rigJob.completed}/{rigJob.total} · {rigJob.currentLabel || '拉取表情基…'}
                    </span>
                    <span className="gnm-offline-job-pct">{rigPct}%</span>
                  </div>
                  <div className="gnm-offline-progress-track">
                    <div className="gnm-offline-progress-fill" style={{ width: `${Math.max(4, rigPct)}%` }} />
                  </div>
                  <div className="gnm-offline-job-actions">
                    <span className="gnm-offline-job-note">关闭弹窗也会继续在后台拉取</span>
                    <button
                      type="button"
                      className="gnm-btn small"
                      disabled={cancellingKind === 'rig'}
                      onClick={() => void handleCancelBake('rig')}
                      data-testid="offline-rig-cancel-btn"
                    >
                      {cancellingKind === 'rig' ? '停止中…' : '停止'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="gnm-offline-bake-footer">
                  {rigJob?.status === 'error' && rigJob.error && (
                    <div className="gnm-offline-inline-err">{rigJob.error}</div>
                  )}
                  {rigJob?.status === 'completed' && (
                    <div className="gnm-offline-inline-ok">✓ 拉取完成，已可 0 GPU 永久离线使用</div>
                  )}
                  <button
                    type="button"
                    className={`gnm-btn ${rigReady ? '' : 'primary'} gnm-offline-bake-cta`}
                    disabled={startingKind !== null || loadingStatus}
                    onClick={() => void handleStartRigBake()}
                    data-testid="offline-rig-bake-btn"
                  >
                    {startingKind === 'rig'
                      ? '正在启动拉取…'
                      : rigReady
                        ? '🔄 重新补齐 21 表情基'
                        : '⚡ 一键拉取 21 表情基（~30秒）'}
                  </button>
                </div>
              )}
            </article>

            {/* Card 2: 方案一 100 组静态模具库 */}
            <article
              className={`gnm-offline-bake-card ${staticMoldCount >= 100 ? 'is-ready' : ''}`}
            >
              <div className="gnm-offline-bake-card-top">
                <div className="gnm-offline-bake-title-row">
                  <span className="gnm-offline-bake-title">🖼️ 100 组静态模具库</span>
                  <span className="gnm-offline-opt-tag">可选对比 · 方案一</span>
                </div>
                <span
                  className={`gnm-offline-progress-pill ${staticMoldCount >= 100 ? 'ready' : ''}`}
                  data-testid="offline-molds-count-pill"
                >
                  已拉取 {staticMoldCount}/100
                </span>
              </div>

              <p className="gnm-offline-bake-desc">
                ~6MB · 一次性拉取 20 表情 × 5 黄金视角原版图，支持断点续传与 AB 画质对比
              </p>

              {moldsRunning && moldsJob ? (
                <div className="gnm-offline-job-box" data-testid="offline-molds-job-progress">
                  <div className="gnm-offline-job-label-row">
                    <span>
                      正在拉取 {moldsJob.completed}/{moldsJob.total}
                      {moldsJob.skipped > 0 ? `（已跳过 ${moldsJob.skipped}）` : ''} ·{' '}
                      {moldsJob.currentLabel || '拉取静态模具…'}
                    </span>
                    <span className="gnm-offline-job-pct">{moldsPct}%</span>
                  </div>
                  <div className="gnm-offline-progress-track">
                    <div
                      className="gnm-offline-progress-fill secondary"
                      style={{ width: `${Math.max(4, moldsPct)}%` }}
                    />
                  </div>
                  <div className="gnm-offline-job-actions">
                    <span className="gnm-offline-job-note">支持断点续传，随时可暂停</span>
                    <button
                      type="button"
                      className="gnm-btn small"
                      disabled={cancellingKind === 'molds'}
                      onClick={() => void handleCancelBake('molds')}
                      data-testid="offline-molds-cancel-btn"
                    >
                      {cancellingKind === 'molds' ? '暂停中…' : '暂停 / 取消'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="gnm-offline-bake-footer">
                  {moldsJob?.status === 'error' && moldsJob.error && (
                    <div className="gnm-offline-inline-err">{moldsJob.error}</div>
                  )}
                  {moldsJob?.status === 'completed' && (
                    <div className="gnm-offline-inline-ok">✓ 100 组静态模具库已就绪</div>
                  )}
                  <button
                    type="button"
                    className="gnm-btn gnm-offline-bake-cta"
                    disabled={startingKind !== null || loadingStatus}
                    onClick={() => void handleStartMoldsBake()}
                    data-testid="offline-molds-bake-btn"
                  >
                    {startingKind === 'molds'
                      ? '正在启动拉取…'
                      : staticMoldCount >= 100
                        ? '🔄 校验补齐 100 组模具'
                        : staticMoldCount > 0
                          ? `▶ 继续拉取剩余（${Math.max(0, 100 - staticMoldCount)} 组）`
                          : '📥 一键拉取 100 组静态模具'}
                  </button>
                </div>
              )}
            </article>
          </section>

          {/* 3. 本地 3D 离线试渲沙盒（100% 离线实时运行） */}
          <section className="gnm-offline-sandbox" data-testid="offline-sandbox-section">
            <div className="gnm-offline-sandbox-head">
              <div>
                <div className="gnm-offline-sandbox-title">
                  <span>🧪 本地 3D 离线试渲（0 GPU · ~45ms）</span>
                  <span className="gnm-offline-sandbox-pill">
                    本地骨相 {personaObjCount} 个
                  </span>
                </div>
                <div className="gnm-offline-sandbox-sub">
                  当前试渲角色：{personaName || '默认 3D 骨相'} · 无需联网，实时体验本地 CPU 任意角度光栅化
                </div>
              </div>

              <button
                type="button"
                className="gnm-btn small primary"
                disabled={renderingPreview}
                onClick={() => void runLocalPreview()}
                data-testid="offline-sandbox-render-btn"
              >
                {renderingPreview ? '渲染中…' : '🧪 立即试渲'}
              </button>
            </div>

            <div className="gnm-offline-sandbox-controls">
              {/* 4 个快速视角预设 */}
              <div className="gnm-offline-preset-row" role="group" aria-label="快捷试渲角度">
                {SANDBOX_ANGLE_PRESETS.map((preset) => {
                  const isActive = yawDeg === preset.yawDeg && pitchDeg === preset.pitchDeg;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`gnm-chip ${isActive ? 'active' : ''}`}
                      disabled={renderingPreview}
                      data-testid={`offline-sandbox-preset-${preset.id}`}
                      onClick={() => {
                        setYawDeg(preset.yawDeg);
                        setPitchDeg(preset.pitchDeg);
                        void runLocalPreview({
                          yaw: preset.yawDeg,
                          pitch: preset.pitchDeg,
                        });
                      }}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              {/* 转头 Yaw / 俯仰 Pitch 滑块 + 可选表情 */}
              <div className="gnm-offline-sliders-row">
                <label className="gnm-offline-slider-field">
                  <span className="gnm-offline-slider-label">
                    <span>转头 Yaw</span>
                    <strong>{yawDeg > 0 ? `+${yawDeg}°` : `${yawDeg}°`}</strong>
                  </span>
                  <input
                    type="range"
                    min={-60}
                    max={60}
                    step={5}
                    value={yawDeg}
                    disabled={renderingPreview}
                    onChange={(e) => setYawDeg(Number(e.target.value))}
                    data-testid="offline-sandbox-yaw-slider"
                  />
                </label>

                <label className="gnm-offline-slider-field">
                  <span className="gnm-offline-slider-label">
                    <span>俯仰 Pitch</span>
                    <strong>{pitchDeg > 0 ? `+${pitchDeg}°` : `${pitchDeg}°`}</strong>
                  </span>
                  <input
                    type="range"
                    min={-35}
                    max={35}
                    step={2}
                    value={pitchDeg}
                    disabled={renderingPreview}
                    onChange={(e) => setPitchDeg(Number(e.target.value))}
                    data-testid="offline-sandbox-pitch-slider"
                  />
                </label>

                {availableExpressions.length > 1 && (
                  <label className="gnm-offline-slider-field expr">
                    <span className="gnm-offline-slider-label">
                      <span>表情基</span>
                    </span>
                    <select
                      className="gnm-select gnm-offline-expr-select"
                      value={expressionPreset}
                      disabled={renderingPreview}
                      onChange={(e) => {
                        const nextExpr = e.target.value;
                        setExpressionPreset(nextExpr);
                        void runLocalPreview({ expr: nextExpr });
                      }}
                      data-testid="offline-sandbox-expr-select"
                    >
                      {availableExpressions.map((expr) => (
                        <option key={expr} value={expr}>
                          {formatExpressionLabel(expr)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            </div>

            {previewError && (
              <div className="gnm-offline-inline-err" data-testid="offline-sandbox-error">
                {previewError}
              </div>
            )}

            {previewResult ? (
              <div className="gnm-offline-preview-stage" data-testid="offline-sandbox-result">
                <div className="gnm-offline-preview-meta">
                  <span className="gnm-offline-timing-badge">
                    ⚡ {previewResult.timingMs}ms · {previewResult.vertexCount.toLocaleString()} 顶点 · 0 GPU
                    {previewResult.hasExpressionDelta ? ' · 含表情变形' : ''}
                  </span>
                  <span className="gnm-offline-source-note">
                    Yaw {yawDeg > 0 ? `+${yawDeg}°` : `${yawDeg}°`} / Pitch{' '}
                    {pitchDeg > 0 ? `+${pitchDeg}°` : `${pitchDeg}°`}
                  </span>
                </div>
                <div className="gnm-offline-preview-pair">
                  <figure className="gnm-offline-preview-card clay">
                    <img src={previewResult.clayUrl} alt="本地 CPU 3D 灰模预览" />
                    <figcaption>3D 灰模 Clay（法线明暗）</figcaption>
                  </figure>
                  <figure className="gnm-offline-preview-card depth">
                    <img src={previewResult.depthUrl} alt="本地 CPU 3D 深度图预览" />
                    <figcaption>3D 深度图 Depth（空间透视）</figcaption>
                  </figure>
                </div>
              </div>
            ) : (
              <div className="gnm-offline-preview-placeholder">
                点击上方任意角度芯片或 <strong>「🧪 立即试渲」</strong>
                ，无需连接远程显卡即可实时验证当前角色的本地 3D 旋转效果
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
