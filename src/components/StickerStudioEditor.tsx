import React, { useEffect, useState } from 'react';
import type {
  GnmStickerItem,
  StickerCaptionStyle,
  StickerCutoutShape,
  StickerDecalId,
  StickerGifMotion,
  StickerStyleConfig,
  StickerTextPosition,
  StickerTextSize,
} from '../types/gnmLab.js';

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
];

const QUICK_SLANG_CHIPS = [
  '已老实 求放过',
  '老板在看吗',
  '笑发财了',
  '收到马上办',
  '别太离谱',
];

interface ExpressionPresetOption {
  preset: string;
  moodLabel: string;
  emoji: string;
  exprDesc: string;
}

const EXPRESSION_PRESETS: ExpressionPresetOption[] = [
  {
    preset: 'WINK_LEFT',
    moodLabel: '俏皮眨眼',
    emoji: '😉',
    exprDesc: 'playful left wink with a bright mischievous smile',
  },
  {
    preset: 'SMILE_WIDE',
    moodLabel: '开心大笑',
    emoji: '😄',
    exprDesc: 'big radiant open-mouth smile with crinkled happy eyes',
  },
  {
    preset: 'CORNERS_DOWN',
    moodLabel: '委屈巴巴',
    emoji: '🥺',
    exprDesc: 'pouty downturned mouth corners with soft puppy-dog eyes',
  },
  {
    preset: 'PUCKER',
    moodLabel: '嘟嘴卖萌',
    emoji: '😗',
    exprDesc: 'cute puckered lips kissy expression, playful charm',
  },
  {
    preset: 'SURPRISE',
    moodLabel: '震惊吃瓜',
    emoji: '😱',
    exprDesc: 'wide-eyed shocked amazed expression with dramatic gasp',
  },
  {
    preset: 'SQUINT',
    moodLabel: '暗中观察',
    emoji: '🧐',
    exprDesc: 'narrowed suspicious squinting eyes with a sly knowing smirk',
  },
  {
    preset: 'TONGUE_CENTER',
    moodLabel: '调皮吐舌',
    emoji: '😜',
    exprDesc: 'cheeky playful tongue-out grin with lively energetic vibe',
  },
  {
    preset: 'DISGUST',
    moodLabel: '嫌弃避雷',
    emoji: '😒',
    exprDesc: 'wrinkled nose cringe disgusted reaction, dramatic side-eye',
  },
  {
    preset: 'BLOW',
    moodLabel: '鼓腮憋气',
    emoji: '😤',
    exprDesc: 'puffed cheeks cute sulky huffing expression',
  },
  {
    preset: 'HAPPY',
    moodLabel: '元气治愈',
    emoji: '😊',
    exprDesc: 'warm gentle cheerful smile with sparkling relaxed eyes',
  },
  {
    preset: 'LIPS_ROLL_IN',
    moodLabel: '已老实忍住',
    emoji: '🤐',
    exprDesc: 'tightly pressed rolled-in lips awkwardly holding back laughter',
  },
  {
    preset: 'SNARL',
    moodLabel: '霸气怒怼',
    emoji: '😼',
    exprDesc: 'fierce dramatic snarl smirk with raised lip and bold attitude',
  },
];

interface HeadAnglePreset {
  id: string;
  label: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
}

const HEAD_ANGLE_PRESETS: HeadAnglePreset[] = [
  { id: 'front', label: '正对 (0°)', yawDeg: 0, pitchDeg: 0, rollDeg: 0 },
  { id: 'left', label: '左俏皮 (-20°)', yawDeg: -20, pitchDeg: 0, rollDeg: -4 },
  { id: 'right', label: '右俏皮 (+20°)', yawDeg: 20, pitchDeg: 0, rollDeg: 4 },
  { id: 'tilt', label: '歪头萌 (roll +10°)', yawDeg: 6, pitchDeg: -2, rollDeg: 10 },
  { id: 'up', label: '仰头大笑 (pitch -10°)', yawDeg: 0, pitchDeg: -10, rollDeg: 0 },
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

function matchAnglePresetId(yaw?: number, pitch?: number, roll?: number): string {
  const y = yaw ?? 0;
  const p = pitch ?? 0;
  const r = roll ?? 0;
  const exact = HEAD_ANGLE_PRESETS.find(
    (preset) =>
      Math.abs(preset.yawDeg - y) <= 4 &&
      Math.abs(preset.pitchDeg - p) <= 4 &&
      Math.abs(preset.rollDeg - r) <= 4
  );
  return exact?.id || 'front';
}

export type StickerStudioEditorTab = 'craft' | 'reshoot' | 'gif';

export interface StickerStudioEditorProps {
  item: GnmStickerItem;
  itemIndex: number;
  subjectLabel?: string;
  initialTab?: StickerStudioEditorTab;
  defaultStyleConfig?: StickerStyleConfig;
  isOnline: boolean;
  saving: boolean;
  regenerating: boolean;
  generatingGif?: boolean;
  onClose: () => void;
  onSaveItem: (payload: {
    caption: string;
    styleConfig: StickerStyleConfig;
    applyStyleToAll: boolean;
  }) => Promise<void>;
  onRegenerateItem: (payload: {
    caption: string;
    expressionPreset: string;
    moodLabel: string;
    exprDesc: string;
    yawDeg: number;
    pitchDeg: number;
    rollDeg: number;
    styleConfig: StickerStyleConfig;
  }) => Promise<void>;
  onGenerateItemGif?: (itemId: string, motion: StickerGifMotion) => Promise<void>;
}

export const StickerStudioEditor: React.FC<StickerStudioEditorProps> = ({
  item,
  itemIndex,
  subjectLabel,
  initialTab = 'craft',
  defaultStyleConfig,
  isOnline,
  saving,
  regenerating,
  generatingGif = false,
  onClose,
  onSaveItem,
  onRegenerateItem,
  onGenerateItemGif,
}) => {
  const [activeTab, setActiveTab] = useState<StickerStudioEditorTab>(initialTab);
  const [previewBg, setPreviewBg] = useState<'checker' | 'wechat' | 'dark'>('checker');

  const [caption, setCaption] = useState(item.caption);
  const [styleConfig, setStyleConfig] = useState<StickerStyleConfig>(() =>
    resolveStyleConfig(item.styleConfig, defaultStyleConfig)
  );

  const [selectedPreset, setSelectedPreset] = useState<string>(
    item.expressionPreset || 'WINK_LEFT'
  );
  const [selectedAngleId, setSelectedAngleId] = useState<string>(() =>
    matchAnglePresetId(item.yawDeg, item.pitchDeg, item.rollDeg)
  );
  const [selectedMotion, setSelectedMotion] = useState<StickerGifMotion>(
    item.gifMotion || 'bounce'
  );

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, item.id]);

  useEffect(() => {
    setCaption(item.caption);
    setStyleConfig(resolveStyleConfig(item.styleConfig, defaultStyleConfig));
    setSelectedPreset(item.expressionPreset || 'WINK_LEFT');
    setSelectedAngleId(matchAnglePresetId(item.yawDeg, item.pitchDeg, item.rollDeg));
    setSelectedMotion(item.gifMotion || 'bounce');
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
    defaultStyleConfig,
  ]);

  const busy = saving || regenerating || generatingGif;
  const previewSrc = withStickerCacheBust(item.stickerUrl, item.updatedAt);
  const gifPreviewSrc = item.gifUrl
    ? withStickerCacheBust(item.gifUrl, item.updatedAt)
    : '';
  const currentPresetOption =
    EXPRESSION_PRESETS.find((p) => p.preset === selectedPreset) || EXPRESSION_PRESETS[0]!;
  const currentAngleOption =
    HEAD_ANGLE_PRESETS.find((a) => a.id === selectedAngleId) || HEAD_ANGLE_PRESETS[0]!;
  const activeGifMotionMeta =
    GIF_MOTION_OPTIONS.find((m) => m.id === (item.gifMotion || selectedMotion)) ||
    GIF_MOTION_OPTIONS[0]!;

  const updateStyle = <K extends keyof StickerStyleConfig>(
    key: K,
    value: StickerStyleConfig[K]
  ) => {
    setStyleConfig((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = (applyStyleToAll: boolean) => {
    void onSaveItem({
      caption: caption.trim().slice(0, 14),
      styleConfig,
      applyStyleToAll,
    });
  };

  const handleReshoot = () => {
    void onRegenerateItem({
      caption: caption.trim().slice(0, 14) || item.caption,
      expressionPreset: currentPresetOption.preset,
      moodLabel: currentPresetOption.moodLabel,
      exprDesc: currentPresetOption.exprDesc,
      yawDeg: currentAngleOption.yawDeg,
      pitchDeg: currentAngleOption.pitchDeg,
      rollDeg: currentAngleOption.rollDeg,
      styleConfig,
    });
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
        </div>
        <button
          type="button"
          className="gnm-btn small"
          onClick={onClose}
          disabled={busy}
        >
          收起
        </button>
      </div>

      <div className="gnm-studio-tabs gnm-studio-tabs-3" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'craft'}
          className={`gnm-studio-tab-btn ${activeTab === 'craft' ? 'active' : ''}`}
          onClick={() => setActiveTab('craft')}
        >
          🎨 花字精修（0 算力）
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'reshoot'}
          className={`gnm-studio-tab-btn ${activeTab === 'reshoot' ? 'active' : ''}`}
          onClick={() => setActiveTab('reshoot')}
        >
          🔄 换表情重拍（~12s）
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'gif'}
          className={`gnm-studio-tab-btn ${activeTab === 'gif' ? 'active' : ''}`}
          onClick={() => setActiveTab('gif')}
          data-testid="sticker-editor-tab-gif"
        >
          🎬 合成动态 GIF（0 算力秒出）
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
                <span>配字文案</span>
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
              <div className="gnm-chip-row">
                {QUICK_SLANG_CHIPS.map((slang) => (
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
              </div>
              <div className="gnm-style-pill-grid">
                {CAPTION_STYLE_OPTIONS.map((opt) => (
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

            <div className="gnm-studio-inline-row">
              <div className="gnm-field" style={{ flex: 1 }}>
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
            </div>

            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>情绪小装饰</span>
              </div>
              <div className="gnm-decal-row">
                {DECAL_OPTIONS.map((d) => (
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

            <div className="gnm-studio-action-row">
              <button
                type="button"
                className="gnm-btn primary"
                disabled={busy}
                onClick={() => handleSave(false)}
              >
                {saving ? '保存中…' : '✅ 保存这枚'}
              </button>
              <button
                type="button"
                className="gnm-btn"
                disabled={busy}
                onClick={() => handleSave(true)}
                title="保留每张贴纸各自的文案，将当前花字/底形/位置/字号统一应用到整套"
              >
                ✨ 统一样式应用整套
              </button>
            </div>
          </div>
        </div>
      ) : activeTab === 'reshoot' ? (
        <div className="gnm-studio-reshoot">
          {!isOnline && (
            <div className="gnm-error-banner">
              3D 算力当前离线，无法重拍表情；你仍可切回左侧「花字精修」或右侧「合成动态 GIF」零算力加工贴纸。
            </div>
          )}

          <div className="gnm-field">
            <div className="gnm-field-label">
              <span>选择 3D 表情预设（12 种高辨识度神态）</span>
              <span>当前：{currentPresetOption.moodLabel}</span>
            </div>
            <div className="gnm-expression-grid">
              {EXPRESSION_PRESETS.map((opt) => (
                <button
                  key={opt.preset}
                  type="button"
                  className={`gnm-expression-chip ${selectedPreset === opt.preset ? 'active' : ''}`}
                  onClick={() => setSelectedPreset(opt.preset)}
                  disabled={busy}
                >
                  <span className="gnm-expression-emoji">{opt.emoji}</span>
                  <span>{opt.moodLabel}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="gnm-field">
            <div className="gnm-field-label">
              <span>头部视角</span>
            </div>
            <div className="gnm-chip-row">
              {HEAD_ANGLE_PRESETS.map((ang) => (
                <button
                  key={ang.id}
                  type="button"
                  className={`gnm-chip ${selectedAngleId === ang.id ? 'active' : ''}`}
                  onClick={() => setSelectedAngleId(ang.id)}
                  disabled={busy}
                >
                  {ang.label}
                </button>
              ))}
            </div>
          </div>

          <div className="gnm-field">
            <div className="gnm-field-label">
              <span>重拍配字文案</span>
              <span>{caption.length}/14</span>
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
            >
              {regenerating ? '正在重拍 3D 骨相与贴纸 (~12s)…' : '🔄 仅重拍这一枚 (~12s)'}
            </button>
            <span className="gnm-card-sub">
              重拍将保留整套其余贴纸，仅重新生成这 1 枚的 3D 表情并自动刷新炫耀海报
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

          {/* 右列：6 种动态预设 + 一键合成与下载 */}
          <div className="gnm-studio-controls-col">
            <div className="gnm-field">
              <div className="gnm-field-label">
                <span>选择动态节奏（240×240 微信表情规格 · 0 算力本地秒出）</span>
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
