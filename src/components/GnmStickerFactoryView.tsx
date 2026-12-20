import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import type { PersonaEntity } from '../types.js';
import type {
  GnmProductsOverviewResponse,
  GnmStickerJobStatus,
  GnmStickerPackRecord,
  GnmStickerScriptId,
  GnmStickerStyleId,
  GnmWorkerHealth,
  StickerCaptionStyle,
  StickerCutoutShape,
  StickerPosterTheme,
  StickerStyleConfig,
} from '../types/gnmLab.js';
import {
  copyStickerImageToClipboard,
  downloadStickerPackZip,
} from '../utils/stickerZipBuilder.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import {
  CAPTION_STYLE_OPTIONS,
  CUTOUT_SHAPE_OPTIONS,
  DEFAULT_STICKER_STYLE_CONFIG,
  StickerStudioEditor,
  withStickerCacheBust,
} from './StickerStudioEditor.js';
import '../styles/gnmLab.css';

interface GnmStickerFactoryViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  onSelectPersona: (personaId: string) => void;
  onNotify: (msg: string) => void;
}

const STYLE_PILLS: Array<{ id: GnmStickerStyleId; label: string; fullLabel: string }> = [
  { id: 'realistic', label: '真人抓拍', fullLabel: '超写实真人抓拍' },
  { id: 'film-anime', label: '胶片轻漫', fullLabel: '小红书胶片轻漫' },
  { id: 'chibi-3d', label: '3D 盲盒', fullLabel: '3D 潮玩 Q 版' },
];

const POSTER_THEME_OPTIONS: Array<{
  id: StickerPosterTheme;
  label: string;
  swatch: string;
}> = [
  { id: 'cream-journal', label: '奶油手账', swatch: '#f6efe4' },
  { id: 'wechat-pop', label: '微信波普', swatch: '#95ec69' },
  { id: 'dark-neon', label: '暗夜潮酷', swatch: '#1e1b26' },
  { id: 'xhs-cover', label: '小红书封面', swatch: '#ff4d6d' },
];

const FALLBACK_SCRIPTS: Array<{
  id: GnmStickerScriptId;
  title: string;
  subtitle: string;
  captions: string[];
}> = [
  {
    id: 'office',
    title: '打工人精神状态',
    subtitle: '已老实、暗中观察、下班狂喜',
    captions: [
      '微笑面对',
      '已老实 求放过',
      '暗中观察',
      '下班狂喜！',
      '收到马上办',
      '老板在看吗',
      '摸鱼中勿扰',
      '精神状态美丽',
    ],
  },
  {
    id: 'romance',
    title: '情侣撒娇日常',
    subtitle: '俏皮 Wink、委屈巴巴、哼哄我',
    captions: [
      '俏皮 Wink~',
      '委屈巴巴',
      '哼！哄我',
      '开心到起飞',
      '贴贴抱抱',
      '想你啦~',
      '略略略不听',
      '比心给你',
    ],
  },
  {
    id: 'blogger',
    title: '博主高赞神态',
    subtitle: '惊呆家人们、真心强推、避雷',
    captions: [
      '惊呆了家人们',
      '真心强推！',
      '快逃！避雷',
      '听我一句劝',
      '绝绝子冲',
      '细品一下',
      '别太离谱',
      '笑发财了',
    ],
  },
  {
    id: 'festival',
    title: '节日暴富祝福',
    subtitle: '恭喜发财、谢谢老板、锦鲤',
    captions: [
      '恭喜发财！',
      '谢谢老板！',
      '暴富锦鲤',
      '比心祝福',
      '好运连连',
      '红包拿来',
      '万事顺遂',
      '今年必发',
    ],
  },
];

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

function getScriptDefaultCaptions(
  scriptId: GnmStickerScriptId,
  scripts: Array<{ id: GnmStickerScriptId; captions: string[] }>,
  count: 4 | 8
): string[] {
  const fromCatalog = scripts.find((s) => s.id === scriptId)?.captions || [];
  const fromFallback = FALLBACK_SCRIPTS.find((s) => s.id === scriptId)?.captions || [];
  const merged = [...fromCatalog];
  for (const cap of fromFallback) {
    if (merged.length >= count) break;
    if (!merged.includes(cap)) merged.push(cap);
  }
  while (merged.length < count) {
    merged.push(`表情 ${merged.length + 1}`);
  }
  return merged.slice(0, count);
}

function computeJobProgressPct(job: GnmStickerJobStatus): number {
  const total = Math.max(1, job.totalCount || 4);
  switch (job.phase) {
    case 'identity':
      return 12;
    case 'molds':
      return 14 + Math.round((Math.min(job.completedMolds, total) / total) * 24);
    case 'rendering':
      return 38 + Math.round((Math.min(job.completedItems, total) / total) * 52);
    case 'poster':
      return 94;
    case 'done':
      return 100;
    default:
      return 8;
  }
}

export const GnmStickerFactoryView: React.FC<GnmStickerFactoryViewProps> = ({
  persona,
  personas,
  onSelectPersona,
  onNotify,
}) => {
  const [health, setHealth] = useState<GnmWorkerHealth | null>(null);
  const [loadingInit, setLoadingInit] = useState(true);
  const [productsData, setProductsData] = useState<GnmProductsOverviewResponse | null>(null);

  // 左侧主控区状态
  const [scriptId, setScriptId] = useState<GnmStickerScriptId>('office');
  const [styleId, setStyleId] = useState<GnmStickerStyleId>('realistic');
  const [cutoutShape, setCutoutShape] = useState<StickerCutoutShape>('die-cut');
  const [captionStyle, setCaptionStyle] = useState<StickerCaptionStyle>('meme-pop');
  const [posterTheme, setPosterTheme] = useState<StickerPosterTheme>('cream-journal');
  const [count, setCount] = useState<4 | 8>(4);

  const [showCaptionDrafts, setShowCaptionDrafts] = useState(false);
  const [draftCaptions, setDraftCaptions] = useState<string[]>(() =>
    getScriptDefaultCaptions('office', FALLBACK_SCRIPTS, 4)
  );
  const [captionsDirty, setCaptionsDirty] = useState(false);

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [sourceMode, setSourceMode] = useState<'persona' | 'selfie'>('persona');
  const [selfieDataUrl, setSelfieDataUrl] = useState('');
  const [selfieName, setSelfieName] = useState('');

  // 生成任务与舞台状态
  const [activeJob, setActiveJob] = useState<GnmStickerJobStatus | null>(null);
  const [startingJob, setStartingJob] = useState(false);
  const [activePack, setActivePack] = useState<GnmStickerPackRecord | null>(null);
  const [stageView, setStageView] = useState<'stickers' | 'poster'>('stickers');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);

  // 各类交互反馈状态
  const [savingItem, setSavingItem] = useState(false);
  const [regeneratingItem, setRegeneratingItem] = useState(false);
  const [updatingPoster, setUpdatingPoster] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [posterVersion, setPosterVersion] = useState<string>('');
  const [pendingDeletePackId, setPendingDeletePackId] = useState<string | null>(null);
  const [deletingPackId, setDeletingPackId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const pollTimerRef = useRef<number | null>(null);
  const pollInFlightRef = useRef(false);
  const copiedTimerRef = useRef<number | null>(null);
  const deleteConfirmTimerRef = useRef<number | null>(null);

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    pollInFlightRef.current = false;
  }, []);

  useEffect(() => {
    return () => {
      clearPollTimer();
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      if (deleteConfirmTimerRef.current !== null) window.clearTimeout(deleteConfirmTimerRef.current);
    };
  }, [clearPollTimer]);

  const loadData = useCallback(async () => {
    setLoadingInit(true);
    try {
      const [labOv, prodOv] = await Promise.all([
        api.getGnmLabOverview(),
        api.getGnmProductsOverview(),
      ]);
      setHealth(labOv.health);
      setProductsData(prodOv);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载表情包工厂状态失败');
    } finally {
      setLoadingInit(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const scripts = useMemo(
    () => productsData?.catalogs.stickerScripts || FALLBACK_SCRIPTS,
    [productsData]
  );

  // 当主题或张数变化时，同步默认预填文案
  useEffect(() => {
    setDraftCaptions(getScriptDefaultCaptions(scriptId, scripts, count));
    setCaptionsDirty(false);
  }, [scriptId, count, scripts]);

  const filteredPacks = useMemo(() => {
    const all = productsData?.stickerPacks || [];
    if (!persona || sourceMode === 'selfie') return all;
    const own = all.filter((p) => p.personaId === persona.id);
    return own.length > 0 ? own : all;
  }, [productsData, persona, sourceMode]);

  useEffect(() => {
    setActivePack((prev) => {
      if (
        prev &&
        filteredPacks.some((p) => p.id === prev.id) &&
        (!persona || sourceMode === 'selfie' || prev.personaId === persona.id)
      ) {
        return prev;
      }
      return filteredPacks[0] || null;
    });
  }, [filteredPacks, persona, sourceMode]);

  const isOnline = Boolean(health?.reachable);
  const isGenerating = startingJob || activeJob?.status === 'running';

  const syncUpdatedPack = useCallback((updated: GnmStickerPackRecord) => {
    setActivePack(updated);
    setPosterVersion(String(Date.now()));
    setProductsData((prev) => {
      if (!prev) return prev;
      const exists = prev.stickerPacks.some((p) => p.id === updated.id);
      const nextList = exists
        ? prev.stickerPacks.map((p) => (p.id === updated.id ? updated : p))
        : [updated, ...prev.stickerPacks].slice(0, 12);
      return { ...prev, stickerPacks: nextList };
    });
  }, []);

  const startPollingJob = useCallback(
    (jobId: string) => {
      clearPollTimer();
      pollTimerRef.current = window.setInterval(async () => {
        if (pollInFlightRef.current) return;
        pollInFlightRef.current = true;
        try {
          const { job } = await api.getGnmStickerPackJob(jobId);
          setActiveJob(job);
          if (job.status === 'completed') {
            clearPollTimer();
            if (job.pack) {
              syncUpdatedPack(job.pack);
              setActiveJob(null);
              onNotify(
                `「${job.pack.subjectLabel} · ${job.pack.scriptTitle}」${job.pack.items.length} 枚表情包已生成！`
              );
            } else {
              setActiveJob(null);
            }
          } else if (job.status === 'failed') {
            clearPollTimer();
            setErrorMsg(job.error || '生成表情包失败');
            setActiveJob(null);
          }
        } catch (err) {
          clearPollTimer();
          setErrorMsg(err instanceof Error ? err.message : '轮询生成进度失败');
          setActiveJob(null);
        } finally {
          pollInFlightRef.current = false;
        }
      }, 1200);
    },
    [clearPollTimer, onNotify, syncUpdatedPack]
  );

  const handleGenerate = async () => {
    if (sourceMode === 'persona' && !persona) {
      setErrorMsg('请先选择一位数字人，或在「高级配置」中上传自拍');
      return;
    }
    if (sourceMode === 'selfie' && !selfieDataUrl) {
      setErrorMsg('请先在高级配置中上传一张清晰正面自拍');
      return;
    }

    setStartingJob(true);
    setErrorMsg(null);
    setEditingItemId(null);
    setStageView('stickers');

    const stylePayload: Partial<StickerStyleConfig> = {
      ...DEFAULT_STICKER_STYLE_CONFIG,
      cutoutShape,
      captionStyle,
    };

    const customCaptions = captionsDirty
      ? draftCaptions.slice(0, count).map((c, idx) => c.trim() || `表情 ${idx + 1}`)
      : undefined;

    try {
      const { job } = await api.startGnmStickerPackJob(
        sourceMode === 'selfie'
          ? {
              selfieDataUrl,
              subjectName: selfieName.trim() || '我的自拍',
              scriptId,
              styleId,
              count,
              customCaptions,
              styleConfig: stylePayload,
              posterTheme,
            }
          : {
              personaId: persona!.id,
              scriptId,
              styleId,
              count,
              customCaptions,
              styleConfig: stylePayload,
              posterTheme,
            }
      );

      setActiveJob(job);
      if (job.status === 'completed' && job.pack) {
        syncUpdatedPack(job.pack);
        setActiveJob(null);
        onNotify(
          `「${job.pack.subjectLabel} · ${job.pack.scriptTitle}」${job.pack.items.length} 枚表情包已生成！`
        );
      } else if (job.status === 'failed') {
        setErrorMsg(job.error || '生成表情包失败');
        setActiveJob(null);
      } else {
        startPollingJob(job.jobId);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '启动表情包生成任务失败');
    } finally {
      setStartingJob(false);
    }
  };

  const handleCopyImage = async (imageUrl: string, key: string, label: string) => {
    try {
      setErrorMsg(null);
      await copyStickerImageToClipboard(imageUrl);
      setCopiedId(key);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopiedId(null), 1800);
      onNotify(`已复制「${label}」到剪贴板，可直接粘贴到微信聊天！`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '复制图片失败');
    }
  };

  const handleDownloadZip = async () => {
    if (!activePack || zipping) return;
    setZipping(true);
    setErrorMsg(null);
    try {
      await downloadStickerPackZip(activePack);
      onNotify(`已打包下载「${activePack.subjectLabel} · ${activePack.scriptTitle}」完整套装 (.zip)`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '打包 ZIP 失败');
    } finally {
      setZipping(false);
    }
  };

  const handleSaveStudioItem = async (payload: {
    caption: string;
    styleConfig: StickerStyleConfig;
    applyStyleToAll: boolean;
  }) => {
    if (!activePack || !editingItemId) return;
    setSavingItem(true);
    setErrorMsg(null);
    try {
      const { pack } = await api.updateGnmStickerItem(activePack.id, editingItemId, payload);
      syncUpdatedPack(pack);
      onNotify(
        payload.applyStyleToAll
          ? '已将当前花字与贴纸风格统一应用至整套表情包！'
          : '贴纸文案与风格已秒级保存！'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存贴纸精修失败');
    } finally {
      setSavingItem(false);
    }
  };

  const handleRegenerateStudioItem = async (payload: {
    caption: string;
    expressionPreset: string;
    moodLabel: string;
    exprDesc: string;
    yawDeg: number;
    pitchDeg: number;
    rollDeg: number;
    styleConfig: StickerStyleConfig;
  }) => {
    if (!activePack || !editingItemId) return;
    setRegeneratingItem(true);
    setErrorMsg(null);
    try {
      const { pack } = await api.regenerateGnmStickerItem(activePack.id, editingItemId, payload);
      syncUpdatedPack(pack);
      onNotify(`单枚表情「${payload.moodLabel}」重拍完成，炫耀海报已同步刷新！`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '单枚表情重拍失败');
    } finally {
      setRegeneratingItem(false);
    }
  };

  const handleSwitchPosterTheme = async (theme: StickerPosterTheme) => {
    if (!activePack || updatingPoster) return;
    setUpdatingPoster(true);
    setErrorMsg(null);
    try {
      const { pack } = await api.updateGnmStickerPoster(activePack.id, { posterTheme: theme });
      syncUpdatedPack(pack);
      const label = POSTER_THEME_OPTIONS.find((t) => t.id === theme)?.label || theme;
      onNotify(`炫耀海报已切换为「${label}」皮肤！`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '切换海报皮肤失败');
    } finally {
      setUpdatingPoster(false);
    }
  };

  const handleDeletePackClick = async (e: React.MouseEvent, packId: string) => {
    e.stopPropagation();
    if (deletingPackId) return;

    if (pendingDeletePackId !== packId) {
      setPendingDeletePackId(packId);
      if (deleteConfirmTimerRef.current !== null) {
        window.clearTimeout(deleteConfirmTimerRef.current);
      }
      deleteConfirmTimerRef.current = window.setTimeout(() => {
        setPendingDeletePackId((cur) => (cur === packId ? null : cur));
      }, 3500);
      return;
    }

    setDeletingPackId(packId);
    setPendingDeletePackId(null);
    setErrorMsg(null);
    try {
      await api.deleteGnmStickerPack(packId);
      setProductsData((prev) =>
        prev
          ? {
              ...prev,
              stickerPacks: prev.stickerPacks.filter((p) => p.id !== packId),
            }
          : prev
      );
      if (activePack?.id === packId) {
        setEditingItemId(null);
        const remaining = filteredPacks.filter((p) => p.id !== packId);
        setActivePack(remaining[0] || null);
      }
      onNotify('已删除该历史表情包套装');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除表情包套装失败');
    } finally {
      setDeletingPackId(null);
    }
  };

  const subjectDisplayName =
    sourceMode === 'selfie' ? selfieName.trim() || '自拍' : persona?.name || '角色';

  const editingItemIndex = useMemo(() => {
    if (!activePack || !editingItemId) return -1;
    return activePack.items.findIndex((item) => item.id === editingItemId);
  }, [activePack, editingItemId]);

  const editingItem =
    editingItemIndex >= 0 && activePack ? activePack.items[editingItemIndex] || null : null;

  const activePosterTheme: StickerPosterTheme = activePack?.posterTheme || 'cream-journal';
  const activePosterSrc = activePack
    ? withStickerCacheBust(activePack.posterUrl, posterVersion)
    : '';

  const editedDraftCount = useMemo(() => {
    const defaults = getScriptDefaultCaptions(scriptId, scripts, count);
    return draftCaptions.reduce(
      (acc, val, idx) => (val.trim() !== (defaults[idx] || '').trim() ? acc + 1 : acc),
      0
    );
  }, [draftCaptions, scriptId, scripts, count]);

  return (
    <main className="gnm-lab-shell" data-testid="gnm-stickers-view">
      <header className="gnm-lab-topbar">
        <div className="gnm-lab-title-group">
          <PersonaSwitcher
            personas={personas}
            activePersona={persona}
            onSelectPersona={onSelectPersona}
            variant="pill"
            testId="gnm-stickers-persona-switcher"
          />
          <div>
            <div className="gnm-card-title">
              <span>表情包工厂</span>
              <span className="gnm-lab-badge">Craft V2</span>
            </div>
            <div className="gnm-card-sub">
              3D 骨相定型 · 轮廓白边贴纸 · 零算力花字精修 · 一键导出微信 240×240 套装
            </div>
          </div>
        </div>

        <div
          className={`gnm-lab-status-pill ${loadingInit ? '' : isOnline ? 'online' : 'offline'}`}
        >
          <span className="gnm-lab-dot" />
          {loadingInit
            ? '检测 3D 算力中…'
            : isOnline
              ? `3D 算力就绪 · ${health?.gpu || 'GPU'}`
              : '3D 算力离线'}
        </div>
      </header>

      <div className="gnm-lab-scroll">
        {errorMsg && <div className="gnm-error-banner">{errorMsg}</div>}

        <div className="gnm-split-grid">
          {/* 左侧：极简首屏主控（主题 + 快捷画风/底形 + 主按钮稳居 800px 首屏内） */}
          <div className="gnm-card gnm-control-stack gnm-sticker-left-card">
            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>1. 选择表情包主题</span>
              </div>
              <div className="gnm-script-grid-2x2">
                {scripts.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    className={`gnm-script-card-compact ${scriptId === sc.id ? 'active' : ''}`}
                    onClick={() => setScriptId(sc.id)}
                    disabled={isGenerating}
                  >
                    <span className="gnm-script-card-title">{sc.title}</span>
                    <span className="gnm-script-card-sub">
                      {sc.captions.slice(0, 3).join(' · ')}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>2. 快捷画风</span>
              </div>
              <div className="gnm-segmented-3">
                {STYLE_PILLS.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    className={`gnm-segmented-btn ${styleId === st.id ? 'active' : ''}`}
                    onClick={() => setStyleId(st.id)}
                    disabled={isGenerating}
                    title={st.fullLabel}
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>3. 贴纸底形</span>
              </div>
              <div className="gnm-segmented-3">
                {CUTOUT_SHAPE_OPTIONS.map((shape) => (
                  <button
                    key={shape.id}
                    type="button"
                    className={`gnm-segmented-btn ${cutoutShape === shape.id ? 'active' : ''}`}
                    onClick={() => setCutoutShape(shape.id)}
                    disabled={isGenerating}
                  >
                    {shape.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 唯一醒目主按钮（稳居 800px 首屏内） */}
            <button
              type="button"
              className="gnm-btn primary gnm-cta-hero"
              disabled={!isOnline || isGenerating}
              onClick={handleGenerate}
              data-testid="sticker-generate-cta"
            >
              {isGenerating
                ? activeJob?.phaseLabel || `正在生成 ${count} 枚表情包…`
                : `✨ 一键生成「${subjectDisplayName}」${count} 枚表情包`}
            </button>

            {/* 轻量可折叠：预生成文案微调 */}
            <button
              type="button"
              className="gnm-advanced-toggle"
              onClick={() => setShowCaptionDrafts((v) => !v)}
            >
              <span>
                自定义这 {count} 句文案（可选）
                {editedDraftCount > 0 && (
                  <span className="gnm-inline-count-tag">已改 {editedDraftCount} 句</span>
                )}
              </span>
              <span>{showCaptionDrafts ? '收起 ▲' : '展开 ▼'}</span>
            </button>

            {showCaptionDrafts && (
              <div className="gnm-advanced-panel">
                <div className="gnm-field-label">
                  <span>生成前逐句微调（每句最多 14 字）</span>
                  <button
                    type="button"
                    className="gnm-text-link"
                    onClick={() => {
                      setDraftCaptions(getScriptDefaultCaptions(scriptId, scripts, count));
                      setCaptionsDirty(false);
                    }}
                  >
                    恢复默认
                  </button>
                </div>
                <div className="gnm-caption-draft-grid">
                  {draftCaptions.slice(0, count).map((cap, idx) => (
                    <div key={idx} className="gnm-caption-draft-item">
                      <span className="gnm-caption-draft-idx">#{idx + 1}</span>
                      <input
                        type="text"
                        className="gnm-input gnm-caption-draft-input"
                        maxLength={14}
                        value={cap}
                        disabled={isGenerating}
                        onChange={(e) => {
                          const next = [...draftCaptions];
                          next[idx] = e.target.value;
                          setDraftCaptions(next);
                          setCaptionsDirty(true);
                        }}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 默认折叠：高级配置 */}
            <button
              type="button"
              className="gnm-advanced-toggle"
              onClick={() => setShowAdvanced((v) => !v)}
            >
              <span>高级配置（张数 / 花字风格 / 海报皮肤 / 自拍）</span>
              <span>{showAdvanced ? '收起 ▲' : '展开 ▼'}</span>
            </button>

            {showAdvanced && (
              <div className="gnm-advanced-panel">
                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>生成张数</span>
                  </div>
                  <div className="gnm-segmented-2">
                    <button
                      type="button"
                      className={`gnm-segmented-btn ${count === 4 ? 'active' : ''}`}
                      onClick={() => setCount(4)}
                      disabled={isGenerating}
                    >
                      4 枚精选 (~45s)
                    </button>
                    <button
                      type="button"
                      className={`gnm-segmented-btn ${count === 8 ? 'active' : ''}`}
                      onClick={() => setCount(8)}
                      disabled={isGenerating}
                    >
                      8 枚豪华 (~85s)
                    </button>
                  </div>
                </div>

                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>默认花字风格</span>
                  </div>
                  <select
                    className="gnm-select"
                    value={captionStyle}
                    disabled={isGenerating}
                    onChange={(e) => setCaptionStyle(e.target.value as StickerCaptionStyle)}
                  >
                    {CAPTION_STYLE_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}（{opt.hint}）
                      </option>
                    ))}
                  </select>
                </div>

                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>默认海报皮肤</span>
                  </div>
                  <div className="gnm-chip-row">
                    {POSTER_THEME_OPTIONS.map((th) => (
                      <button
                        key={th.id}
                        type="button"
                        className={`gnm-chip ${posterTheme === th.id ? 'active' : ''}`}
                        onClick={() => setPosterTheme(th.id)}
                        disabled={isGenerating}
                      >
                        {th.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>主角来源</span>
                  </div>
                  <div className="gnm-chip-row">
                    <button
                      type="button"
                      className={`gnm-chip ${sourceMode === 'persona' ? 'active' : ''}`}
                      onClick={() => setSourceMode('persona')}
                      disabled={isGenerating}
                    >
                      当前数字人
                    </button>
                    <button
                      type="button"
                      className={`gnm-chip ${sourceMode === 'selfie' ? 'active' : ''}`}
                      onClick={() => setSourceMode('selfie')}
                      disabled={isGenerating}
                    >
                      上传真人自拍
                    </button>
                  </div>
                  {sourceMode === 'selfie' && (
                    <div className="gnm-control-stack" style={{ marginTop: 6 }}>
                      <input
                        className="gnm-input"
                        value={selfieName}
                        onChange={(e) => setSelfieName(e.target.value)}
                        placeholder="昵称（可选）"
                        disabled={isGenerating}
                      />
                      {selfieDataUrl ? (
                        <div className="gnm-selfie-preview-row">
                          <img
                            src={selfieDataUrl}
                            alt="自拍预览"
                            className="gnm-selfie-thumb"
                          />
                          <div className="gnm-selfie-meta">
                            <span>已上传自拍</span>
                            <div className="gnm-chip-row">
                              <label className="gnm-btn small">
                                更换
                                <input
                                  type="file"
                                  accept="image/*"
                                  style={{ display: 'none' }}
                                  onChange={async (e) => {
                                    const f = e.target.files?.[0];
                                    if (!f) return;
                                    setSelfieDataUrl(await fileToDataUrl(f));
                                    if (!selfieName) {
                                      setSelfieName(f.name.replace(/\.[^.]+$/, ''));
                                    }
                                  }}
                                />
                              </label>
                              <button
                                type="button"
                                className="gnm-btn small"
                                onClick={() => setSelfieDataUrl('')}
                              >
                                清除
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <label className="gnm-btn small">
                          选择正面自拍照片
                          <input
                            type="file"
                            accept="image/*"
                            style={{ display: 'none' }}
                            onChange={async (e) => {
                              const f = e.target.files?.[0];
                              if (!f) return;
                              setSelfieDataUrl(await fileToDataUrl(f));
                              if (!selfieName) {
                                setSelfieName(f.name.replace(/\.[^.]+$/, ''));
                              }
                            }}
                          />
                        </label>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 右侧：渐进式直播生成 / 成品精修与海报舞台 */}
          <div className="gnm-sticky-stage">
            {activeJob && activeJob.status === 'running' ? (
              <div className="gnm-card gnm-control-stack" data-testid="sticker-live-progress">
                <div className="gnm-progress-panel">
                  <div className="gnm-progress-top">
                    <div>
                      <div className="gnm-card-title">
                        <span>正在实时出图 · {subjectDisplayName}</span>
                        <span className="gnm-lab-badge">
                          {activeJob.completedItems}/{activeJob.totalCount} 枚
                        </span>
                      </div>
                      <div className="gnm-card-sub">{activeJob.phaseLabel}</div>
                    </div>
                    <strong className="gnm-progress-pct">
                      {computeJobProgressPct(activeJob)}%
                    </strong>
                  </div>
                  <div className="gnm-progress-bar-track">
                    <div
                      className="gnm-progress-bar-fill"
                      style={{ width: `${computeJobProgressPct(activeJob)}%` }}
                    />
                  </div>
                </div>

                <div className="gnm-four-grid">
                  {Array.from({ length: activeJob.totalCount }).map((_, idx) => {
                    const readyItem = activeJob.items[idx];
                    const moldUrl = activeJob.moldUrls[idx];
                    const draftCap = draftCaptions[idx] || `贴纸 #${idx + 1}`;

                    if (readyItem) {
                      return (
                        <div key={readyItem.id || idx} className="gnm-sticker-card live-ready">
                          <div className="gnm-sticker-checkerboard">
                            <img src={readyItem.stickerUrl} alt={readyItem.caption} />
                          </div>
                          <div className="gnm-sticker-card-footer">
                            <span className="gnm-sticker-caption-text">{readyItem.caption}</span>
                            <span className="gnm-winner-pill">已出图</span>
                          </div>
                        </div>
                      );
                    }

                    if (moldUrl) {
                      return (
                        <div key={`mold-${idx}`} className="gnm-sticker-card live-mold">
                          <div className="gnm-sticker-mold-stage">
                            <img src={moldUrl} alt={`3D 骨相 #${idx + 1}`} />
                            <span className="gnm-slot-pill">3D 骨相就绪 · 渲染中…</span>
                          </div>
                          <div className="gnm-sticker-card-footer">
                            <span className="gnm-sticker-caption-text">{draftCap}</span>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={`skeleton-${idx}`} className="gnm-sticker-card">
                        <div className="gnm-slot-shimmer">
                          <span className="gnm-slot-shimmer-num">#{idx + 1}</span>
                        </div>
                        <div className="gnm-sticker-card-footer">
                          <span className="gnm-sticker-caption-text muted">{draftCap}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : activePack ? (
              <div className="gnm-card gnm-control-stack">
                <div className="gnm-sticker-stage-header">
                  <div>
                    <div className="gnm-card-title">
                      {activePack.subjectLabel} · {activePack.scriptTitle}
                    </div>
                    <div className="gnm-card-sub">
                      {activePack.styleTitle} · 共 {activePack.items.length} 枚 · 耗时{' '}
                      {activePack.timingSec}s
                    </div>
                  </div>

                  <div className="gnm-stage-toolbar">
                    <div className="gnm-stage-switcher" role="tablist">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={stageView === 'stickers'}
                        className={`gnm-segmented-btn ${stageView === 'stickers' ? 'active' : ''}`}
                        onClick={() => setStageView('stickers')}
                      >
                        🎨 贴纸套包
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={stageView === 'poster'}
                        className={`gnm-segmented-btn ${stageView === 'poster' ? 'active' : ''}`}
                        onClick={() => setStageView('poster')}
                      >
                        🖼️ 炫耀海报
                      </button>
                    </div>

                    <div className="gnm-stage-quick-actions">
                      <button
                        type="button"
                        className="gnm-btn primary small"
                        disabled={zipping}
                        onClick={handleDownloadZip}
                        data-testid="sticker-zip-download"
                      >
                        {zipping ? '打包中…' : '📦 一键打包 (.zip)'}
                      </button>
                      <a
                        className="gnm-btn small"
                        href={activePosterSrc}
                        download={`${activePack.subjectLabel}-${activePack.scriptTitle}-海报.png`}
                      >
                        📥 下载海报
                      </a>
                    </div>
                  </div>
                </div>

                {stageView === 'stickers' ? (
                  <>
                    {editingItem && (
                      <StickerStudioEditor
                        item={editingItem}
                        itemIndex={editingItemIndex}
                        defaultStyleConfig={activePack.defaultStyleConfig}
                        isOnline={isOnline}
                        saving={savingItem}
                        regenerating={regeneratingItem}
                        onClose={() => setEditingItemId(null)}
                        onSaveItem={handleSaveStudioItem}
                        onRegenerateItem={handleRegenerateStudioItem}
                      />
                    )}

                    <div className="gnm-four-grid">
                      {activePack.items.map((item) => {
                        const isSelected = editingItemId === item.id;
                        const itemImgSrc = withStickerCacheBust(
                          item.stickerUrl,
                          item.updatedAt || posterVersion
                        );
                        const isCopied = copiedId === item.id;

                        return (
                          <div
                            key={item.id}
                            className={`gnm-sticker-card ${isSelected ? 'selected' : ''}`}
                          >
                            <button
                              type="button"
                              className="gnm-sticker-checkerboard gnm-sticker-thumb-btn"
                              onClick={() =>
                                setEditingItemId((cur) => (cur === item.id ? null : item.id))
                              }
                              title="点击进入花字与贴纸精修"
                            >
                              <img src={itemImgSrc} alt={item.caption} />
                              <span className="gnm-sticker-hover-hint">
                                {isSelected ? '正在精修' : '点击精修'}
                              </span>
                            </button>

                            <div className="gnm-sticker-card-footer">
                              <div className="gnm-sticker-caption-row">
                                <span className="gnm-sticker-caption-text" title={item.caption}>
                                  {item.caption}
                                </span>
                                <span className="gnm-sticker-mood-tag">{item.moodLabel}</span>
                              </div>

                              <div className="gnm-sticker-actions">
                                <button
                                  type="button"
                                  className={`gnm-mini-action-btn ${isCopied ? 'copied' : ''}`}
                                  onClick={() =>
                                    void handleCopyImage(itemImgSrc, item.id, item.caption)
                                  }
                                  title="复制透明 PNG 到剪贴板（可直接粘贴到微信）"
                                >
                                  {isCopied ? '已复制!' : '📋 复制'}
                                </button>
                                <button
                                  type="button"
                                  className={`gnm-mini-action-btn ${isSelected ? 'active' : ''}`}
                                  onClick={() =>
                                    setEditingItemId((cur) => (cur === item.id ? null : item.id))
                                  }
                                >
                                  ✏️ 精修
                                </button>
                                <a
                                  className="gnm-mini-action-btn icon-only"
                                  href={itemImgSrc}
                                  download={`${activePack.subjectLabel}-${item.caption}.png`}
                                  title="下载高清 PNG"
                                >
                                  ↓
                                </a>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="gnm-poster-stage" data-testid="sticker-poster-stage">
                    <div className="gnm-poster-theme-bar">
                      <span className="gnm-poster-theme-label">海报皮肤：</span>
                      <div className="gnm-chip-row">
                        {POSTER_THEME_OPTIONS.map((th) => (
                          <button
                            key={th.id}
                            type="button"
                            className={`gnm-chip gnm-poster-theme-chip ${
                              activePosterTheme === th.id ? 'active' : ''
                            }`}
                            disabled={updatingPoster}
                            onClick={() => void handleSwitchPosterTheme(th.id)}
                          >
                            <span
                              className="gnm-theme-swatch"
                              style={{ background: th.swatch }}
                            />
                            {th.label}
                          </button>
                        ))}
                      </div>
                      {updatingPoster && <span className="gnm-card-sub">切换皮肤中…</span>}
                    </div>

                    <div className="gnm-poster-preview-wrap">
                      <img
                        src={activePosterSrc}
                        alt={`${activePack.subjectLabel} 炫耀海报`}
                        className="gnm-poster-preview-img"
                      />
                    </div>

                    <div className="gnm-poster-actions-row">
                      <a
                        className="gnm-btn primary"
                        href={activePosterSrc}
                        download={`${activePack.subjectLabel}-${activePack.scriptTitle}-炫耀海报.png`}
                      >
                        📥 下载当前炫耀海报
                      </a>
                      <button
                        type="button"
                        className="gnm-btn"
                        onClick={() =>
                          void handleCopyImage(
                            activePosterSrc,
                            `poster-${activePack.id}`,
                            '炫耀海报'
                          )
                        }
                      >
                        {copiedId === `poster-${activePack.id}`
                          ? '✅ 海报已复制!'
                          : '📋 复制海报到剪贴板'}
                      </button>
                    </div>
                  </div>
                )}

                {filteredPacks.length > 0 && (
                  <div className="gnm-history-strip" aria-label="历史表情包套装">
                    {filteredPacks.slice(0, 8).map((p) => {
                      const isPendingDelete = pendingDeletePackId === p.id;
                      const isDeleting = deletingPackId === p.id;
                      return (
                        <div
                          key={p.id}
                          className={`gnm-history-pill gnm-history-pill-wrap ${
                            activePack.id === p.id ? 'active' : ''
                          }`}
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setActivePack(p);
                            setEditingItemId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setActivePack(p);
                              setEditingItemId(null);
                            }
                          }}
                        >
                          <img
                            src={p.items[0]?.stickerUrl || p.posterUrl}
                            alt={p.scriptTitle}
                          />
                          <span>
                            {p.scriptTitle} ({p.items.length})
                          </span>
                          <button
                            type="button"
                            className={`gnm-history-delete-btn ${
                              isPendingDelete ? 'confirming' : ''
                            }`}
                            disabled={isDeleting}
                            title={isPendingDelete ? '再次点击确认删除' : '删除这套表情包'}
                            onClick={(e) => void handleDeletePackClick(e, p.id)}
                          >
                            {isDeleting ? '…' : isPendingDelete ? '删?' : '×'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="gnm-empty-box">
                选一个主题与贴纸底形，点左侧{' '}
                <strong>「✨ 一键生成表情包」</strong>
                ，实时见证 3D 骨相定型并产出带白边与网感花字的透明 PNG 表情包和炫耀海报。
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
};
