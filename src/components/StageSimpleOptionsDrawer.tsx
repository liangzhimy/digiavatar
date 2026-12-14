import React, { useEffect, useRef } from 'react';
import type {
  AvatarStageEntity,
  AvatarStageScene,
  StageActionTemplatePublic,
  StageFramingPreset,
  VideoAspectRatio,
  VideoCreditCosts,
  VideoResolution,
  VisualStylePresetPublic,
} from '../types.js';
import { VisualStyleTopbarSwitcher } from './VisualStylePicker.js';
import { getClientDurationCreditBreakdown } from './StageProductionTools.js';
import { IconClose, IconRefresh, IconSettings, IconSparkles, IconUpload } from './Icons.js';
import {
  DEFAULT_SIMPLE_OVERRIDES,
  FRAMING_PRESET_OPTIONS,
  STAGE_DURATIONS,
  STAGE_RATIOS,
  STAGE_RESOLUTIONS,
  fileToDataUrl,
  resolvePreferredFramingForTemplate,
  type SimpleAdvancedOverrides,
} from './stageWizardUtils.js';

export interface StageSimpleOptionsDrawerProps {
  open: boolean;
  overrides: SimpleAdvancedOverrides;
  activeTemplate: StageActionTemplatePublic | null;
  matchedStage: AvatarStageEntity | null;
  matchedScene: AvatarStageScene | null;
  visualStyles: VisualStylePresetPublic[];
  creditCosts: VideoCreditCosts;
  busyAnchor: boolean;
  onChangeOverrides: (next: SimpleAdvancedOverrides) => void;
  onRegenerateAnchor: () => Promise<void>;
  onUploadAnchorImage: (dataUrl: string) => Promise<void>;
  onEnterProMode: () => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const StageSimpleOptionsDrawer: React.FC<StageSimpleOptionsDrawerProps> = ({
  open,
  overrides,
  activeTemplate,
  matchedStage,
  matchedScene,
  visualStyles,
  creditCosts,
  busyAnchor,
  onChangeOverrides,
  onRegenerateAnchor,
  onUploadAnchorImage,
  onEnterProMode,
  onClose,
  onNotify,
}) => {
  const bgFileRef = useRef<HTMLInputElement | null>(null);
  const productFileRef = useRef<HTMLInputElement | null>(null);
  const anchorFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const effectiveDuration = overrides.durationSec ?? activeTemplate?.durationSec ?? 15;
  const resolvedFraming = resolvePreferredFramingForTemplate(
    activeTemplate,
    overrides.framingPreset
  );
  const autoFramingLabel =
    FRAMING_PRESET_OPTIONS.find((f) => f.value === (activeTemplate?.recommendedFramings?.[0] || 'desk-half'))
      ?.label || '桌前半身坐播';

  const handleUploadBg = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      onChangeOverrides({
        ...overrides,
        customBgDataUrl: dataUrl,
        customBgName: file.name,
      });
      onNotify('已选择自定义背景图，生成视频时将自动融合该背景');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '读取背景图失败');
    }
  };

  const handleUploadProduct = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      onChangeOverrides({
        ...overrides,
        productImageDataUrl: dataUrl,
        productImageName: file.name,
      });
      onNotify('已挂载带货商品参考图，生成视频时主播将展示该商品');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '读取商品图失败');
    }
  };

  const handleUploadAnchor = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      await onUploadAnchorImage(dataUrl);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '上传场景定妆照失败');
    }
  };

  const handleResetDefaults = () => {
    onChangeOverrides({
      ...DEFAULT_SIMPLE_OVERRIDES,
      visualStyle: matchedStage?.visualStyle,
    });
    onNotify('已恢复默认生成参数');
  };

  return (
    <div
      className="avs-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="数字人视频高级选项"
      onClick={onClose}
      data-testid="simple-options-drawer"
    >
      <aside className="avs-drawer-panel avs-simple-drawer" onClick={(e) => e.stopPropagation()}>
        <input
          ref={bgFileRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleUploadBg}
        />
        <input
          ref={productFileRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleUploadProduct}
        />
        <input
          ref={anchorFileRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={handleUploadAnchor}
        />

        <header className="avs-drawer-head">
          <div className="avs-drawer-title">
            <IconSettings size={16} />
            <div>
              <h3>高级选项</h3>
              <span>画质参数、自定义背景/商品图与专业主播台设置均收拢在此</span>
            </div>
          </div>
          <div className="avs-inline-actions">
            <button
              type="button"
              className="avs-tiny-btn"
              onClick={handleResetDefaults}
              data-testid="simple-options-reset-btn"
            >
              恢复默认
            </button>
            <button
              type="button"
              className="btn-icon-tiny"
              onClick={onClose}
              aria-label="关闭高级选项"
              data-testid="close-simple-options-btn"
            >
              <IconClose size={16} />
            </button>
          </div>
        </header>

        <div className="avs-drawer-body">
          {/* 1. 画面与画质参数 */}
          <section className="avs-panel-card avs-simple-opt-card">
            <div className="avs-card-head">
              <div>
                <h3>🎛️ 画面与画质参数</h3>
                <span className="avs-card-sub">不调整时将按当前模板自动选择最佳配置</span>
              </div>
            </div>

            <div className="avs-simple-opt-grid">
              <div className="avs-form-field">
                <label>画幅比例</label>
                <select
                  aria-label="高级选项画幅比例"
                  value={overrides.aspectRatio}
                  onChange={(e) =>
                    onChangeOverrides({
                      ...overrides,
                      aspectRatio: e.target.value as VideoAspectRatio,
                    })
                  }
                >
                  {STAGE_RATIOS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                      {r === '9:16' ? '（竖屏默认）' : r === '16:9' ? '（横屏）' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="avs-form-field">
                <label>输出清晰度</label>
                <select
                  aria-label="高级选项清晰度"
                  value={overrides.resolution}
                  onChange={(e) =>
                    onChangeOverrides({
                      ...overrides,
                      resolution: e.target.value as VideoResolution,
                    })
                  }
                >
                  {STAGE_RESOLUTIONS.map((r) => {
                    const cost = getClientDurationCreditBreakdown(
                      creditCosts,
                      r,
                      effectiveDuration
                    );
                    return (
                      <option key={r} value={r}>
                        {r.toUpperCase()}（约 {cost.totalCost} 积分）
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="avs-form-field">
                <label>构图景别</label>
                <select
                  aria-label="高级选项构图景别"
                  value={overrides.framingPreset}
                  onChange={(e) =>
                    onChangeOverrides({
                      ...overrides,
                      framingPreset: e.target.value as 'auto' | StageFramingPreset,
                    })
                  }
                >
                  <option value="auto">自动跟随模板（{autoFramingLabel}）</option>
                  {FRAMING_PRESET_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {visualStyles.length > 0 && (
                <div className="avs-form-field">
                  <label>视觉画风</label>
                  <VisualStyleTopbarSwitcher
                    styles={visualStyles}
                    value={overrides.visualStyle || matchedStage?.visualStyle}
                    onSelect={(preset) =>
                      onChangeOverrides({
                        ...overrides,
                        visualStyle: { category: preset.category, presetId: preset.id },
                      })
                    }
                  />
                </div>
              )}
            </div>

            <div className="avs-form-field">
              <label>
                视频时长（当前：{effectiveDuration}s
                {overrides.durationSec === null ? ' · 跟随模板' : ' · 已手动指定'}）
              </label>
              <div className="avs-dur-chips">
                <button
                  type="button"
                  className={`avs-dur-chip ${overrides.durationSec === null ? 'active' : ''}`}
                  onClick={() => onChangeOverrides({ ...overrides, durationSec: null })}
                >
                  自动({activeTemplate?.durationSec ?? 15}s)
                </button>
                {STAGE_DURATIONS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`avs-dur-chip ${overrides.durationSec === sec ? 'active' : ''}`}
                    onClick={() => onChangeOverrides({ ...overrides, durationSec: sec })}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 2. 背景、商品与场景定妆 */}
          <section className="avs-panel-card avs-simple-opt-card">
            <div className="avs-card-head">
              <div>
                <h3>🖼️ 背景图、商品图与场景定妆</h3>
                <span className="avs-card-sub">
                  选填素材——不上传时由 AI 按人物形象与「
                  {FRAMING_PRESET_OPTIONS.find((f) => f.value === resolvedFraming)?.label ||
                    '默认'}
                  」自动定妆
                </span>
              </div>
            </div>

            <div className="avs-simple-upload-rows">
              {/* 指定背景图 */}
              <div className="avs-simple-upload-row">
                <div className="avs-simple-upload-meta">
                  <strong>指定背景图</strong>
                  <span>把数字人无缝放进你的真实门店、办公室或直播间</span>
                </div>
                {overrides.customBgDataUrl ? (
                  <div className="avs-product-preview-bar compact">
                    <img src={overrides.customBgDataUrl} alt="自定义背景图" />
                    <span>{overrides.customBgName || '已选背景图'}</span>
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      onClick={() => bgFileRef.current?.click()}
                    >
                      更换
                    </button>
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      onClick={() =>
                        onChangeOverrides({
                          ...overrides,
                          customBgDataUrl: null,
                          customBgName: null,
                        })
                      }
                    >
                      移除
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="avs-tiny-btn"
                    onClick={() => bgFileRef.current?.click()}
                  >
                    <IconUpload size={11} /> 上传背景图
                  </button>
                )}
              </div>

              {/* 带货商品图 */}
              <div className="avs-simple-upload-row">
                <div className="avs-simple-upload-meta">
                  <strong>带货商品图</strong>
                  <span>挂载后主播将在口播/展示动作中手持展示该商品</span>
                </div>
                {overrides.productImageDataUrl ? (
                  <div className="avs-product-preview-bar compact">
                    <img src={overrides.productImageDataUrl} alt="带货商品图" />
                    <span>{overrides.productImageName || '已选商品图'}</span>
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      onClick={() => productFileRef.current?.click()}
                    >
                      更换
                    </button>
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      onClick={() =>
                        onChangeOverrides({
                          ...overrides,
                          productImageDataUrl: null,
                          productImageName: null,
                        })
                      }
                    >
                      移除
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="avs-tiny-btn"
                    onClick={() => productFileRef.current?.click()}
                  >
                    <IconUpload size={11} /> 上传商品图
                  </button>
                )}
              </div>
            </div>

            {/* 当前场景定妆照管理（若该人物已有匹配场景） */}
            {matchedStage && matchedScene && (
              <div className="avs-simple-anchor-box">
                <div className="avs-simple-anchor-thumb">
                  {matchedScene.anchorImageUrl ? (
                    <img src={matchedScene.anchorImageUrl} alt={matchedScene.name} />
                  ) : (
                    <span>待定妆</span>
                  )}
                </div>
                <div className="avs-simple-anchor-info">
                  <strong>当前场景定妆照 · {matchedScene.name}</strong>
                  <span>
                    {matchedScene.anchorImageUrl && matchedScene.anchorSource !== 'persona_face'
                      ? '已锁定场景基准帧，生成视频时将直接复用以保持机位与光影一致'
                      : '首次生成视频时将自动生成该场景定妆照，也可现在手动提前生成或上传'}
                  </span>
                  <div className="avs-inline-actions">
                    <button
                      type="button"
                      className="avs-tiny-btn primary"
                      disabled={busyAnchor}
                      onClick={() => void onRegenerateAnchor()}
                    >
                      <IconRefresh size={11} />
                      {busyAnchor ? '正在重新定妆…' : '重新 AI 定妆'}
                    </button>
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      disabled={busyAnchor}
                      onClick={() => anchorFileRef.current?.click()}
                    >
                      <IconUpload size={11} /> 上传成图
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* 3. 专业主播台全功能入口 */}
          <section className="avs-panel-card avs-simple-pro-entry">
            <div className="avs-simple-pro-copy">
              <div className="avs-simple-pro-badge">
                <IconSparkles size={12} /> 专业主播台（完整模式）
              </div>
              <h4>需要多场景直播、实时播控或串联导成片？</h4>
              <p>
                进入完整专业工作台，可使用多场景定妆管理、跨场景无缝转场、实时点播快捷键控台、批量队列生成、字幕/BGM 串联导出、OBS 推流源、弹幕问答、参考音色与跨人物一键克隆。
              </p>
            </div>
            <button
              type="button"
              className="btn-primary avs-simple-pro-btn"
              onClick={() => {
                onClose();
                onEnterProMode();
              }}
              data-testid="enter-pro-stage-mode-btn"
            >
              打开完整专业主播台 →
            </button>
          </section>
        </div>
      </aside>
    </div>
  );
};
