import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import type {
  GnmStickerItem,
  StickerCameraAngleId,
  StickerCameraAnglePublic,
  StickerCaptionStyle,
  StickerCutoutShape,
  StickerDecalId,
  StickerExpressionCategory,
  StickerExpressionPresetPublic,
  StickerGifMotion,
  StickerStyleConfig,
  StickerTextPosition,
  StickerTextSize,
} from '../types/gnmLab.js';
import {
  EXPRESSION_CATEGORY_TABS,
  QUICK_GESTURE_PROP_CHIPS,
  getCameraAngleBadge,
  resolveCameraAngles,
  resolveExpressionPresets,
} from './StickerExpressionPickerModal.js';

export const DEFAULT_STICKER_STYLE_CONFIG: StickerStyleConfig = {
  cutoutShape: 'die-cut',
  captionStyle: 'meme-pop',
  decal: 'none',
  textPosition: 'bottom',
  textSize: 'normal',
};

export const CAPTION_STYLE_OPTIONS: Array<{
  id: StickerCaptionStyle;
  label: string;
  hint: string;
}> = [
  { id: 'meme-pop', label: '热梗描边', hint: '白字粗描边' },
  { id: 'candy-bubble', label: '糖果气泡', hint: '元气亮色气泡' },
  { id: 'ink-pill', label: '黑金胶囊', hint: '极简高对比' },
  { id: 'cinema-sub', label: '电影字幕', hint: '文艺双影字幕' },
  { id: 'stamp-bold', label: '暴击印章', hint: '朱红斜盖印章' },
  { id: 'wechat-classic', label: '经典斗图', hint: '微信黑字白边' },
  { id: 'neon-glow', label: '电音霓虹', hint: '赛博荧光描边' },
  { id: 'clean-none', label: '纯图无字', hint: '只保留纯贴纸' },
];

export const CUTOUT_SHAPE_OPTIONS: Array<{
  id: StickerCutoutShape;
  label: string;
  shortLabel: string;
}> = [
  { id: 'die-cut', label: '轮廓白边贴纸', shortLabel: '轮廓白边' },
  { id: 'rounded-card', label: '圆角卡片', shortLabel: '圆角卡片' },
  { id: 'polaroid', label: '拍立得', shortLabel: '拍立得' },
];

export const DECAL_OPTIONS: Array<{ id: StickerDecalId; label: string }> = [
  { id: 'none', label: '无' },
  { id: 'sparkle', label: '✨闪亮' },
  { id: 'anger', label: '💢怒气' },
  { id: 'sweat', label: '💧汗颜' },
  { id: 'heart', label: '❤️比心' },
  { id: 'fire', label: '🔥暴击' },
  { id: 'question', label: '❓问号' },
  { id: 'music', label: '🎵音符' },
  { id: 'clover', label: '🍀锦鲤' },
  { id: 'tears', label: '😭爆哭泪流' },
  { id: 'lightning', label: '⚡雷劈石化' },
  { id: 'crown', label: '👑女王皇冠' },
  { id: 'blush', label: '😊害羞腮红' },
  { id: 'dizzy', label: '💫晕头蚊香' },
  { id: 'star-eyes', label: '🤩星星闪耀' },
];

export const GIF_MOTION_OPTIONS: Array<{
  id: StickerGifMotion;
  emoji: string;
  label: string;
  hint: string;
}> = [
  { id: 'bounce', emoji: '🏀', label: 'Q 弹蹦跳', hint: '弹性跳跃，百搭可爱' },
  { id: 'wiggle', emoji: '💃', label: '得意摇摆', hint: '左右俏皮晃动' },
  { id: 'shake', emoji: '⚡', label: '震惊抖动', hint: '高频暴击抖动' },
  { id: 'pulse', emoji: '💓', label: '心动脉冲', hint: '节奏缩放弹跳' },
  { id: 'pop-in', emoji: '✨', label: '闪亮登场', hint: '弹出高光定格' },
  { id: 'party', emoji: '🎉', label: '魔性蹦迪', hint: '摇摆加弹跳整活' },
  { id: 'zoom-drama', emoji: '🔍', label: '灵魂贴脸', hint: '猛推镜头戏剧暴击' },
  { id: 'headbang', emoji: '🤘', label: '疯狂点头', hint: '洗脑点头魔性循环' },
  { id: 'float-spin', emoji: '🌀', label: '灵魂升天', hint: '悬浮转圈灵魂出窍' },
  { id: 'glitch-vibe', emoji: '🪫', label: '电量告急', hint: '故障闪烁社畜发疯' },
];

const FEATURED_CAPTION_STYLE_IDS: StickerCaptionStyle[] = [
  'meme-pop',
  'wechat-classic',
  'neon-glow',
  'candy-bubble',
];

const FEATURED_DECAL_IDS: StickerDecalId[] = [
  'none',
  'sparkle',
  'heart',
  'blush',
  'crown',
  'tears',
];

const QUICK_SLANG_CHIPS = [
  '已老实 求放过',
  '老板在看吗',
  '笑发财了',
  '收到马上办',
  '别太离谱',
];

export function withStickerCacheBust(url: string, version?: string): string {
  if (!url || !version) return url;
  if (url.startsWith('data:') || url.startsWith('blob:')) return url;
  if (url.includes('v=')) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}v=${encodeURIComponent(version)}`;
}

function resolveStyleConfig(
  itemStyle?: Partial<StickerStyleConfig>,
  packStyle?: Partial<StickerStyleConfig>
): StickerStyleConfig {
  return {
    ...DEFAULT_STICKER_STYLE_CONFIG,
    ...(packStyle || {}),
    ...(itemStyle || {}),
  };
}

function matchInitialPreset(
  item: GnmStickerItem,
  presets: StickerExpressionPresetPublic[]
): StickerExpressionPresetPublic {
  const byMoodAndAngle = presets.find(
    (p) =>
      p.moodLabel === item.moodLabel &&
      (!item.cameraAngle || p.cameraAngle === item.cameraAngle)
  );
  if (byMoodAndAngle) return byMoodAndAngle;

  const byExprAndAngle = presets.find(
    (p) =>
      p.expressionPreset === item.expressionPreset &&
      (!item.cameraAngle || p.cameraAngle === item.cameraAngle)
  );
  if (byExprAndAngle) return byExprAndAngle;

  const byExpr = presets.find((p) => p.expressionPreset === item.expressionPreset);
  if (byExpr) return byExpr;

  return presets[0]!;
}

export type StickerStudioEditorTab = 'craft' | 'reshoot' | 'gif';

export interface StickerStudioEditorProps {
  item: GnmStickerItem;
  itemIndex: number;
  subjectLabel?: string;
  personaId?: string;
  initialTab?: StickerStudioEditorTab;
  defaultStyleConfig?: StickerStyleConfig;
  expressions?: StickerExpressionPresetPublic[];
  cameraAngles?: StickerCameraAnglePublic[];
  isOnline: boolean;
  saving: boolean;
  regenerating: boolean;
  generatingGif?: boolean;
  canDelete?: boolean;
  deleting?: boolean;
  onClose: () => void;
  onSaveItem: (payload: {
    caption: string;
    styleConfig: StickerStyleConfig;
    applyStyleToAll: boolean;
  }) => Promise<void>;
  onRegenerateItem: (payload: {
    presetId?: string;
    caption: string;
    expressionPreset: string;
    moodLabel: string;
    exprDesc: string;
    yawDeg: number;
    pitchDeg: number;
    rollDeg: number;
    eyeYawDeg?: number;
    eyePitchDeg?: number;
    cameraAngle?: StickerCameraAngleId;
    gestureProp?: string;
    styleConfig: StickerStyleConfig;
  }) => Promise<void>;
  onGenerateItemGif?: (itemId: string, motion: StickerGifMotion) => Promise<void>;
  onDeleteItem?: (itemId: string) => Promise<void>;
}

export const StickerStudioEditor: React.FC<StickerStudioEditorProps> = ({
  item,
  itemIndex,
  subjectLabel,
  personaId,
  initialTab = 'craft',
  defaultStyleConfig,
  expressions,
  cameraAngles,
  isOnline,
  saving,
  regenerating,
  generatingGif = false,
  canDelete = false,
  deleting = false,
  onClose,
  onSaveItem,
  onRegenerateItem,
  onGenerateItemGif,
  onDeleteItem,
}) => {
  const catalogExpressions = useMemo(
    () => resolveExpressionPresets(expressions),
    [expressions]
  );
  const catalogAngles = useMemo(
    () => resolveCameraAngles(cameraAngles),
    [cameraAngles]
  );

  const [activeTab, setActiveTab] = useState<StickerStudioEditorTab>(initialTab);
  const [previewBg, setPreviewBg] = useState<'checker' | 'wechat' | 'dark'>('checker');

  const [caption, setCaption] = useState(item.caption);
  const [slangChips, setSlangChips] = useState<string[]>(QUICK_SLANG_CHIPS);
  const [suggestingCaptions, setSuggestingCaptions] = useState(false);
  const [suggestHint, setSuggestHint] = useState<string | null>(null);
  const [styleConfig, setStyleConfig] = useState<StickerStyleConfig>(() =>
    resolveStyleConfig(item.styleConfig, defaultStyleConfig)
  );
  const [showAllCaptionStyles, setShowAllCaptionStyles] = useState<boolean>(() => {
    const initial = resolveStyleConfig(item.styleConfig, defaultStyleConfig);
    return !FEATURED_CAPTION_STYLE_IDS.includes(initial.captionStyle);
  });
  const [showAllDecals, setShowAllDecals] = useState<boolean>(() => {
    const initial = resolveStyleConfig(item.styleConfig, defaultStyleConfig);
    return !FEATURED_DECAL_IDS.includes(initial.decal);
  });
  const [showLayoutDetails, setShowLayoutDetails] = useState(false);

  const initialPreset = useMemo(
    () => matchInitialPreset(item, catalogExpressions),
    [item, catalogExpressions]
  );

  const [reshootCategory, setReshootCategory] = useState<'all' | StickerExpressionCategory>('all');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(initialPreset.id);
  const [selectedCameraAngle, setSelectedCameraAngle] = useState<StickerCameraAngleId>(
    item.cameraAngle || initialPreset.cameraAngle || 'classic-bust'
  );
  const [poseAngles, setPoseAngles] = useState<{
    yawDeg: number;
    pitchDeg: number;
    rollDeg: number;
    eyeYawDeg: number;
    eyePitchDeg: number;
  }>({
    yawDeg: item.yawDeg ?? initialPreset.yawDeg,
    pitchDeg: item.pitchDeg ?? initialPreset.pitchDeg,
    rollDeg: item.rollDeg ?? initialPreset.rollDeg,
    eyeYawDeg: item.eyeYawDeg ?? initialPreset.eyeYawDeg,
    eyePitchDeg: item.eyePitchDeg ?? initialPreset.eyePitchDeg,
  });
  const [gestureProp, setGestureProp] = useState<string>(
    item.gestureProp ?? initialPreset.gestureProp ?? ''
  );

  const [selectedMotion, setSelectedMotion] = useState<StickerGifMotion>(
    item.gifMotion || 'bounce'
  );
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const deleteTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (deleteTimerRef.current !== null) window.clearTimeout(deleteTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, item.id]);

  useEffect(() => {
    setSlangChips(QUICK_SLANG_CHIPS);
    setSuggestHint(null);
  }, [item.id]);

  useEffect(() => {
    const matched = matchInitialPreset(item, catalogExpressions);
    const resolved = resolveStyleConfig(item.styleConfig, defaultStyleConfig);
    setCaption(item.caption);
    setStyleConfig(resolved);
    if (!FEATURED_CAPTION_STYLE_IDS.includes(resolved.captionStyle)) {
      setShowAllCaptionStyles(true);
    }
    if (!FEATURED_DECAL_IDS.includes(resolved.decal)) {
      setShowAllDecals(true);
    }
    setSelectedPresetId(matched.id);
    setSelectedCameraAngle(item.cameraAngle || matched.cameraAngle || 'classic-bust');
    setPoseAngles({
      yawDeg: item.yawDeg ?? matched.yawDeg,
      pitchDeg: item.pitchDeg ?? matched.pitchDeg,
      rollDeg: item.rollDeg ?? matched.rollDeg,
      eyeYawDeg: item.eyeYawDeg ?? matched.eyeYawDeg,
      eyePitchDeg: item.eyePitchDeg ?? matched.eyePitchDeg,
    });
    setGestureProp(item.gestureProp ?? matched.gestureProp ?? '');
    setSelectedMotion(item.gifMotion || 'bounce');
    setConfirmingDelete(false);
  }, [
    item.id,
    item.updatedAt,
    item.stickerUrl,
    item.gifUrl,
    item.gifMotion,
    item.caption,
    item.styleConfig,
    item.expressionPreset,
    item.yawDeg,
    item.pitchDeg,
    item.rollDeg,
    item.eyeYawDeg,
    item.eyePitchDeg,
    item.cameraAngle,
    item.gestureProp,
    defaultStyleConfig,
    catalogExpressions,
  ]);

  const busy = saving || regenerating || generatingGif || deleting;
  const previewSrc = withStickerCacheBust(item.stickerUrl, item.updatedAt);
  const gifPreviewSrc = item.gifUrl
    ? withStickerCacheBust(item.gifUrl, item.updatedAt)
    : '';
  const currentPresetOption =
    catalogExpressions.find((p) => p.id === selectedPresetId) || catalogExpressions[0]!;
  const currentAngleOption =
    catalogAngles.find((a) => a.id === selectedCameraAngle) || catalogAngles[0]!;
  const activeGifMotionMeta =
    GIF_MOTION_OPTIONS.find((m) => m.id === (item.gifMotion || selectedMotion)) ||
    GIF_MOTION_OPTIONS[0]!;

  const filteredReshootPresets = useMemo(() => {
    if (reshootCategory === 'all') return catalogExpressions;
    return catalogExpressions.filter((p) => p.category === reshootCategory);
  }, [catalogExpressions, reshootCategory]);

  const visibleCaptionStyles = useMemo(() => {
    if (showAllCaptionStyles) return CAPTION_STYLE_OPTIONS;
    return FEATURED_CAPTION_STYLE_IDS.map(
      (id) => CAPTION_STYLE_OPTIONS.find((opt) => opt.id === id)!
    ).filter(Boolean);
  }, [showAllCaptionStyles]);

  const visibleDecals = useMemo(() => {
    if (showAllDecals) return DECAL_OPTIONS;
    return FEATURED_DECAL_IDS.map((id) => DECAL_OPTIONS.find((opt) => opt.id === id)!).filter(
      Boolean
    );
  }, [showAllDecals]);

  const currentCutoutLabel =
    CUTOUT_SHAPE_OPTIONS.find((s) => s.id === styleConfig.cutoutShape)?.shortLabel || '轮廓白边';
  const currentLayoutSummary = `${currentCutoutLabel} · ${
    styleConfig.textPosition === 'top' ? '顶部' : '底部'
  } · ${styleConfig.textSize === 'large' ? '大号' : '标准'}`;

  const updateStyle = <K extends keyof StickerStyleConfig>(
    key: K,
    value: StickerStyleConfig[K]
  ) => {
    setStyleConfig((prev) => ({ ...prev, [key]: value }));
  };

  const handleSelectPreset = (preset: StickerExpressionPresetPublic) => {
    setSelectedPresetId(preset.id);
    setSelectedCameraAngle(preset.cameraAngle);
    setPoseAngles({
      yawDeg: preset.yawDeg,
      pitchDeg: preset.pitchDeg,
      rollDeg: preset.rollDeg,
      eyeYawDeg: preset.eyeYawDeg,
      eyePitchDeg: preset.eyePitchDeg,
    });
    setGestureProp(preset.gestureProp || '');
  };

  const handleOverrideCameraAngle = (angle: StickerCameraAnglePublic) => {
    setSelectedCameraAngle(angle.id);
    setPoseAngles((prev) => ({
      ...prev,
      yawDeg: angle.defaultYawDeg,
      pitchDeg: angle.defaultPitchDeg,
      rollDeg: angle.defaultRollDeg,
    }));
  };

  const handleSave = (applyStyleToAll: boolean) => {
    void onSaveItem({
      caption: caption.trim().slice(0, 14),
      styleConfig,
      applyStyleToAll,
    });
  };

  const handleSuggestCaptions = async () => {
    if (busy || suggestingCaptions) return;
    setSuggestingCaptions(true);
    setSuggestHint(null);
    try {
      const res = await api.suggestGnmStickerCaptions({
        currentCaption: caption.trim() || item.caption,
        moodLabel: item.moodLabel,
        expressionPreset: item.expressionPreset,
        cameraAngle: item.cameraAngle,
        personaId,
      });
      if (Array.isArray(res.captions) && res.captions.length > 0) {
        setSlangChips(res.captions.slice(0, 5));
        setSuggestHint(res.source === 'llm' ? '✨ AI 已生成 5 句新梗，点选即填' : '✨ 已换一批热梗，点选即填');
      }
    } catch (err) {
      setSuggestHint(err instanceof Error ? err.message : '换梗失败，请稍后重试');
    } finally {
      setSuggestingCaptions(false);
    }
  };

  const handleReshoot = () => {
    void onRegenerateItem({
      presetId: currentPresetOption.id,
      caption: caption.trim().slice(0, 14) || item.caption,
      expressionPreset: currentPresetOption.expressionPreset,
      moodLabel: currentPresetOption.moodLabel,
      exprDesc: currentPresetOption.exprDesc,
      yawDeg: poseAngles.yawDeg,
      pitchDeg: poseAngles.pitchDeg,
      rollDeg: poseAngles.rollDeg,
      eyeYawDeg: poseAngles.eyeYawDeg,
      eyePitchDeg: poseAngles.eyePitchDeg,
      cameraAngle: selectedCameraAngle,
      gestureProp: gestureProp.trim() || undefined,
      styleConfig,
    });
  };

  const handleDeleteClick = () => {
    if (!canDelete || !onDeleteItem || busy) return;
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      if (deleteTimerRef.current !== null) window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = window.setTimeout(() => setConfirmingDelete(false), 3500);
      return;
    }
    setConfirmingDelete(false);
    void onDeleteItem(item.id);
  };

  return (
    <section
      className="gnm-studio-editor"
      aria-label="贴纸精修工作台"
      data-testid="sticker-studio-editor"
    >
      <div className="gnm-studio-header">
        <div className="gnm-studio-header-title">
          <span className="gnm-lab-badge">精修工作台</span>
          <strong>
            正在精修：#{itemIndex + 1} · {item.moodLabel || item.caption}
          </strong>
          {(item.cameraAngleLabel || item.cameraAngle) && (
            <span className="gnm-angle-badge">
              🎬 {getCameraAngleBadge(item.cameraAngle, catalogAngles, item.cameraAngleLabel)}
            </span>
          )}
        </div>
        <div className="gnm-studio-header-actions">
          {onDeleteItem && (
            <button
              type="button"
              className={`gnm-btn small gnm-studio-delete-btn ${confirmingDelete ? 'confirming' : ''}`}
              disabled={!canDelete || busy}
              onClick={handleDeleteClick}
              data-testid="sticker-editor-delete-btn"
              title={
                !canDelete
                  ? '套包至少保留 1 枚表情'
                  : confirmingDelete
                    ? '再次点击确认删除这枚贴纸'
                    : '从当前套包中移除这一枚贴纸'
              }
            >
              {deleting ? '删除中…' : confirmingDelete ? '确认删除?' : '🗑 删除这枚'}
            </button>
          )}
          <button
            type="button"
            className="gnm-btn small"
            onClick={onClose}
            disabled={busy}
          >
            收起
          </button>
        </div>
      </div>

      <div className="gnm-studio-tabs gnm-studio-tabs-3" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'craft'}
          className={`gnm-studio-tab-btn ${activeTab === 'craft' ? 'active' : ''}`}
          onClick={() => setActiveTab('craft')}
        >
          🎨 花字精修
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'reshoot'}
          className={`gnm-studio-tab-btn ${activeTab === 'reshoot' ? 'active' : ''}`}
          onClick={() => setActiveTab('reshoot')}
          data-testid="sticker-editor-tab-reshoot"
        >
          🔄 换表情重拍
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'gif'}
          className={`gnm-studio-tab-btn ${activeTab === 'gif' ? 'active' : ''}`}
          onClick={() => setActiveTab('gif')}
          data-testid="sticker-editor-tab-gif"
        >
          🎬 动态 GIF
        </button>
      </div>

      {activeTab === 'craft' ? (
        <div className="gnm-studio-body">
          {/* 左列：实时贴纸预览 + 背景对比切换 */}
          <div className="gnm-studio-preview-col">
            <div className={`gnm-studio-preview-stage bg-${previewBg}`}>
              <img src={previewSrc} alt={item.caption} />
              {saving && (
                <div className="gnm-studio-preview-overlay">正在渲染花字…</div>
              )}
            </div>
            <div className="gnm-studio-bg-switch" role="group" aria-label="预览底色">
              <button
                type="button"
                className={`gnm-chip ${previewBg === 'checker' ? 'active' : ''}`}
                onClick={() => setPreviewBg('checker')}
              >
                透明棋盘
              </button>
              <button
                type="button"
                className={`gnm-chip ${previewBg === 'wechat' ? 'active' : ''}`}
                onClick={() => setPreviewBg('wechat')}
              >
                微信浅绿
              </button>
              <button
                type="button"
                className={`gnm-chip ${previewBg === 'dark' ? 'active' : ''}`}
                onClick={() => setPreviewBg('dark')}
              >
                暗黑模式
              </button>
            </div>
          </div>

          {/* 右列：零算力花字与底形控制 */}
          <div className="gnm-studio-controls-col">
            <div className="gnm-field">
              <div className="gnm-field-label">
                <span className="gnm-caption-label-group">
                  <span>配字文案</span>
                  <button
                    type="button"
                    className={`gnm-ai-remix-btn ${suggestingCaptions ? 'loading' : ''}`}
                    disabled={busy || suggestingCaptions}
                    onClick={() => void handleSuggestCaptions()}
                    data-testid="sticker-ai-remix-captions-btn"
                    title="0 算力调用 AI 结合当前神态生成 5 句全新爆款热梗"
                  >
                    {suggestingCaptions ? '🎲 换梗中…' : '🎲 AI 换梗'}
                  </button>
                </span>
                <span>{caption.length}/14</span>
              </div>
              <input
                type="text"
                className="gnm-input"
                maxLength={14}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="输入 1~14 字网感配文…"
                disabled={busy}
              />
              {suggestHint && (
                <div className="gnm-ai-remix-hint" data-testid="sticker-ai-remix-hint">
                  {suggestHint}
                </div>
              )}
              <div className="gnm-chip-row" data-testid="sticker-slang-chips">
                {slangChips.map((slang) => (
                  <button
                    key={slang}
                    type="button"
                    className={`gnm-chip ${caption === slang ? 'active' : ''}`}
                    onClick={() => setCaption(slang)}
                    disabled={busy}
                  >
                    {slang}
                  </button>
                ))}
              </div>
            </div>

            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>花字风格</span>
                <button
                  type="button"
                  className="gnm-subtle-toggle-link"
                  onClick={() => setShowAllCaptionStyles((v) => !v)}
                  data-testid="editor-more-caption-styles-btn"
                >
                  {showAllCaptionStyles ? '收起 ▴' : `全部 ${CAPTION_STYLE_OPTIONS.length} 款 ▾`}
                </button>
              </div>
              <div className="gnm-style-pill-grid">
                {visibleCaptionStyles.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`gnm-style-pill ${styleConfig.captionStyle === opt.id ? 'active' : ''}`}
                    onClick={() => updateStyle('captionStyle', opt.id)}
                    disabled={busy}
                    title={opt.hint}
                  >
                    <span className="gnm-style-pill-name">{opt.label}</span>
                    <span className="gnm-style-pill-hint">{opt.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>情绪小装饰</span>
                <button
                  type="button"
                  className="gnm-subtle-toggle-link"
                  onClick={() => setShowAllDecals((v) => !v)}
                  data-testid="editor-more-decals-btn"
                >
                  {showAllDecals ? '收起 ▴' : `全部 ${DECAL_OPTIONS.length} 款 ▾`}
                </button>
              </div>
              <div className="gnm-decal-row">
                {visibleDecals.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className={`gnm-chip ${styleConfig.decal === d.id ? 'active' : ''}`}
                    onClick={() => updateStyle('decal', d.id)}
                    disabled={busy}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="gnm-editor-details-section">
              <button
                type="button"
                className="gnm-editor-details-toggle"
                onClick={() => setShowLayoutDetails((v) => !v)}
                aria-expanded={showLayoutDetails}
                data-testid="editor-layout-details-toggle"
              >
                <span>更多排版细节</span>
                <span className="gnm-editor-details-summary">
                  {currentLayoutSummary} {showLayoutDetails ? '▴' : '▾'}
                </span>
              </button>

              {showLayoutDetails && (
                <div className="gnm-editor-details-body">
                  <div className="gnm-field">
                    <div className="gnm-field-label">
                      <span>贴纸底形</span>
                    </div>
                    <div className="gnm-segmented-3">
                      {CUTOUT_SHAPE_OPTIONS.map((shape) => (
                        <button
                          key={shape.id}
                          type="button"
                          className={`gnm-segmented-btn ${styleConfig.cutoutShape === shape.id ? 'active' : ''}`}
                          onClick={() => updateStyle('cutoutShape', shape.id)}
                          disabled={busy}
                        >
                          {shape.shortLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="gnm-studio-pos-size-row">
                    <div className="gnm-field">
                      <div className="gnm-field-label">
                        <span>文案位置</span>
                      </div>
                      <div className="gnm-segmented-2">
                        {(
                          [
                            { id: 'bottom', label: '底部' },
                            { id: 'top', label: '顶部' },
                          ] as Array<{ id: StickerTextPosition; label: string }>
                        ).map((pos) => (
                          <button
                            key={pos.id}
                            type="button"
                            className={`gnm-segmented-btn ${styleConfig.textPosition === pos.id ? 'active' : ''}`}
                            onClick={() => updateStyle('textPosition', pos.id)}
                            disabled={busy}
                          >
                            {pos.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="gnm-field">
                      <div className="gnm-field-label">
                        <span>字号大小</span>
                      </div>
                      <div className="gnm-segmented-2">
                        {(
                          [
                            { id: 'normal', label: '标准' },
                            { id: 'large', label: '大号' },
                          ] as Array<{ id: StickerTextSize; label: string }>
                        ).map((sz) => (
                          <button
                            key={sz.id}
                            type="button"
                            className={`gnm-segmented-btn ${styleConfig.textSize === sz.id ? 'active' : ''}`}
                            onClick={() => updateStyle('textSize', sz.id)}
                            disabled={busy}
                          >
                            {sz.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="gnm-studio-action-row">
              <button
                type="button"
                className="gnm-btn primary"
                disabled={busy}
                onClick={() => handleSave(false)}
              >
                {saving ? '保存中…' : '保存修改'}
              </button>
              <button
                type="button"
                className="gnm-btn"
                disabled={busy}
                onClick={() => handleSave(true)}
                title="保留每张贴纸各自的文案，将当前花字/底形/位置/字号统一应用到整套"
              >
                应用样式到全套
              </button>
            </div>
          </div>
        </div>
      ) : activeTab === 'reshoot' ? (
        <div className="gnm-studio-reshoot" data-testid="sticker-reshoot-panel">
          {!isOnline && (
            <div className="gnm-error-banner">
              3D 算力当前离线，无法重拍表情；你仍可切回左侧「花字精修」或右侧「合成动态 GIF」零算力加工贴纸。
            </div>
          )}

          {/* 1. 6 大分类筛选 + 32+ 表情预设滚动网格 */}
          <div className="gnm-field">
            <div className="gnm-field-label">
              <span>选择 3D 表情图鉴（{catalogExpressions.length} 款戏精神态）</span>
              <span>
                已选：{currentPresetOption.moodLabel}（{currentPresetOption.defaultCaption}）
              </span>
            </div>

            <div className="gnm-reshoot-cat-pills" role="tablist" aria-label="重拍表情分类">
              {EXPRESSION_CATEGORY_TABS.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  role="tab"
                  aria-selected={reshootCategory === cat.id}
                  className={`gnm-chip gnm-reshoot-cat-pill ${reshootCategory === cat.id ? 'active' : ''}`}
                  onClick={() => setReshootCategory(cat.id)}
                  disabled={busy}
                >
                  {cat.emoji} {cat.label}
                </button>
              ))}
            </div>

            <div className="gnm-reshoot-preset-scroll">
              <div className="gnm-reshoot-preset-grid">
                {filteredReshootPresets.map((opt) => {
                  const isActive = selectedPresetId === opt.id;
                  const angleLabel = getCameraAngleBadge(opt.cameraAngle, catalogAngles);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`gnm-reshoot-preset-card ${isActive ? 'active' : ''}`}
                      onClick={() => handleSelectPreset(opt)}
                      disabled={busy}
                      data-testid={`reshoot-preset-${opt.id}`}
                    >
                      <div className="gnm-reshoot-preset-top">
                        <strong>{opt.defaultCaption}</strong>
                        {angleLabel && (
                          <span className="gnm-angle-badge">{angleLabel}</span>
                        )}
                      </div>
                      <div className="gnm-reshoot-preset-sub">
                        <span>{opt.moodLabel}</span>
                        {opt.gestureProp && /[\u4e00-\u9fff]/.test(opt.gestureProp) && (
                          <span className="gnm-reshoot-prop-hint">· {opt.gestureProp}</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 2. 8 大戏精镜头视角覆写排 */}
          <div className="gnm-field">
            <div className="gnm-field-label">
              <span>🎬 镜头视角（选表情自动匹配，也可自由切换）</span>
              <span>{currentAngleOption.label}</span>
            </div>
            <div className="gnm-reshoot-angle-row" role="radiogroup" aria-label="镜头视角">
              {catalogAngles.map((ang) => (
                <button
                  key={ang.id}
                  type="button"
                  role="radio"
                  aria-checked={selectedCameraAngle === ang.id}
                  className={`gnm-chip gnm-reshoot-angle-pill ${selectedCameraAngle === ang.id ? 'active' : ''}`}
                  onClick={() => handleOverrideCameraAngle(ang)}
                  disabled={busy}
                  title={ang.desc}
                  data-testid={`reshoot-angle-${ang.id}`}
                >
                  {ang.label}
                </button>
              ))}
            </div>
          </div>

          {/* 3. 手势 / 道具加戏输入（可选） */}
          <div className="gnm-field">
            <div className="gnm-field-label">
              <span>🪄 手势 / 道具加戏（可选）</span>
              {gestureProp.trim() && (
                <button
                  type="button"
                  className="gnm-text-link"
                  disabled={busy}
                  onClick={() => setGestureProp('')}
                >
                  清空加戏
                </button>
              )}
            </div>
            <input
              type="text"
              className="gnm-input"
              maxLength={40}
              value={gestureProp}
              onChange={(e) => setGestureProp(e.target.value)}
              placeholder="例如：双手比心 / 捧珍珠奶茶 / 扶额无语 / 举红色大红包…"
              disabled={busy}
              data-testid="reshoot-gesture-input"
            />
            <div className="gnm-chip-row">
              {QUICK_GESTURE_PROP_CHIPS.map((prop) => (
                <button
                  key={prop}
                  type="button"
                  className={`gnm-chip ${gestureProp === prop ? 'active' : ''}`}
                  onClick={() => setGestureProp(gestureProp === prop ? '' : prop)}
                  disabled={busy}
                >
                  + {prop}
                </button>
              ))}
            </div>
          </div>

          {/* 4. 重拍配字文案 */}
          <div className="gnm-field">
            <div className="gnm-field-label">
              <span>重拍配字文案</span>
              <span className="gnm-reshoot-caption-meta">
                {currentPresetOption.defaultCaption !== caption && (
                  <button
                    type="button"
                    className="gnm-text-link"
                    disabled={busy}
                    onClick={() => setCaption(currentPresetOption.defaultCaption)}
                  >
                    填入「{currentPresetOption.defaultCaption}」
                  </button>
                )}
                <span>{caption.length}/14</span>
              </span>
            </div>
            <input
              type="text"
              className="gnm-input"
              maxLength={14}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="输入配字文案…"
              disabled={busy}
            />
          </div>

          <div className="gnm-studio-action-row">
            <button
              type="button"
              className="gnm-btn primary"
              disabled={!isOnline || busy}
              onClick={handleReshoot}
              data-testid="sticker-reshoot-submit-btn"
            >
              {regenerating ? '正在重拍 3D 骨相与贴纸 (~12s)…' : '🔄 仅重拍这一枚 (~12s)'}
            </button>
            <span className="gnm-card-sub">
              重拍将保留整套其余贴纸，仅重新生成这 1 枚的 3D 表情与视角并自动刷新炫耀海报
            </span>
          </div>
        </div>
      ) : (
        <div className="gnm-studio-body" data-testid="sticker-gif-panel">
          {/* 左列：实时动图预览 + 背景切换 */}
          <div className="gnm-studio-preview-col">
            <div className={`gnm-studio-preview-stage bg-${previewBg}`}>
              <img
                src={gifPreviewSrc || previewSrc}
                alt={item.caption}
                className={gifPreviewSrc ? 'gnm-gif-live-img' : ''}
              />
              {gifPreviewSrc && (
                <span className="gnm-studio-gif-live-pill">
                  GIF · {activeGifMotionMeta.label}
                </span>
              )}
              {generatingGif && (
                <div className="gnm-studio-preview-overlay">正在合成 240×240 动态 GIF…</div>
              )}
            </div>
            <div className="gnm-studio-bg-switch" role="group" aria-label="预览底色">
              <button
                type="button"
                className={`gnm-chip ${previewBg === 'checker' ? 'active' : ''}`}
                onClick={() => setPreviewBg('checker')}
              >
                透明棋盘
              </button>
              <button
                type="button"
                className={`gnm-chip ${previewBg === 'wechat' ? 'active' : ''}`}
                onClick={() => setPreviewBg('wechat')}
              >
                微信浅绿
              </button>
              <button
                type="button"
                className={`gnm-chip ${previewBg === 'dark' ? 'active' : ''}`}
                onClick={() => setPreviewBg('dark')}
              >
                暗黑模式
              </button>
            </div>
          </div>

          {/* 右列：10 种动态预设 + 一键合成与下载 */}
          <div className="gnm-studio-controls-col">
            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>选择动态节奏（10 款微信动效 · 240×240 · 0 算力秒出）</span>
              </div>
              <div className="gnm-motion-grid">
                {GIF_MOTION_OPTIONS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`gnm-motion-card ${selectedMotion === m.id ? 'active' : ''}`}
                    onClick={() => setSelectedMotion(m.id)}
                    disabled={busy}
                  >
                    <span className="gnm-motion-card-top">
                      <span>{m.emoji}</span>
                      <strong>{m.label}</strong>
                    </span>
                    <span className="gnm-motion-card-hint">{m.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="gnm-studio-action-row">
              <button
                type="button"
                className="gnm-btn primary"
                disabled={busy || !onGenerateItemGif}
                onClick={() => void onGenerateItemGif?.(item.id, selectedMotion)}
                data-testid="sticker-generate-item-gif-btn"
              >
                {generatingGif
                  ? '正在合成动态 GIF…'
                  : gifPreviewSrc
                    ? '🎬 用当前节奏重新合成 GIF (240×240)'
                    : '🎬 生成这枚动态 GIF (240×240 微信规格)'}
              </button>

              {gifPreviewSrc && (
                <a
                  className="gnm-btn"
                  href={gifPreviewSrc}
                  download={`${subjectLabel || '表情包'}-${item.caption}-${
                    item.gifMotion || selectedMotion
                  }.gif`}
                  data-testid="sticker-download-item-gif-btn"
                >
                  📥 下载微信动图 (.gif)
                </a>
              )}
            </div>

            <div className="gnm-card-sub">
              {gifPreviewSrc
                ? '已合成动态 GIF！你可在右侧「💬 微信试发」直接发送动图预览，或一键打包 ZIP 自动收录至「动图表情_GIF/」。'
                : '点上方按钮 1 秒生成透明背景循环动图，不消耗任何 3D/生图算力，直接导入微信收藏表情。'}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
