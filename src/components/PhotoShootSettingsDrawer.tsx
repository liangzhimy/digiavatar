import React, { useEffect } from 'react';
import type {
  AspectRatio,
  ColabPhotoRefinerStatus,
  IpPlatformCardPublic,
  PersonaEntity,
  PersonaVariant,
  PhotoRealismRefinerStrength,
  PhotoRealismSkillPublic,
} from '../types.js';
import { PHOTO_SHOOT_RATIO_OPTIONS } from '../utils/photoShootRatio.js';
import { IconClose, IconOutfit, IconSettings, IconUpload } from './Icons.js';
import { PersonaGnmPackBadge } from './PersonaGnmPackBadge.js';
import { RealismSkillPicker } from './RealismSkillPicker.js';

export interface PhotoShootSettingsDrawerProps {
  open: boolean;
  persona: PersonaEntity;
  platforms: IpPlatformCardPublic[];
  realismSkills: PhotoRealismSkillPublic[];
  outfitVariants: PersonaVariant[];
  selectedPlatformId: string;
  aspectRatio: AspectRatio;
  selectedRealismSkillId: string;
  colabStatus: ColabPhotoRefinerStatus | null;
  checkingColab: boolean;
  colabRefinerStrength: PhotoRealismRefinerStrength;
  useGnm3dGuidance: boolean;
  outfitVariantId: string;
  outfitNote: string;
  productImageUrl?: string;
  productName: string;
  busy: boolean;
  productPasteZoneRef: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onSelectPlatform: (plat: IpPlatformCardPublic) => void;
  onAspectRatioChange: (ratio: AspectRatio) => void;
  onRealismSkillChange: (skillId: string) => void;
  onRefreshColab: () => void;
  onColabStrengthChange: (strength: PhotoRealismRefinerStrength) => void;
  onToggleGnm3dGuidance: () => void;
  onOutfitVariantChange: (variantId: string) => void;
  onOutfitNoteChange: (note: string) => void;
  onProductFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onProductNameChange: (name: string) => void;
  onClearProduct: () => void;
  onClearAllOutfitAndProduct: () => void;
  onNotify: (msg: string) => void;
}

export const PhotoShootSettingsDrawer: React.FC<PhotoShootSettingsDrawerProps> = ({
  open,
  persona,
  platforms,
  realismSkills,
  outfitVariants,
  selectedPlatformId,
  aspectRatio,
  selectedRealismSkillId,
  colabStatus,
  checkingColab,
  colabRefinerStrength,
  useGnm3dGuidance,
  outfitVariantId,
  outfitNote,
  productImageUrl,
  productName,
  busy,
  productPasteZoneRef,
  onClose,
  onSelectPlatform,
  onAspectRatioChange,
  onRealismSkillChange,
  onRefreshColab,
  onColabStrengthChange,
  onToggleGnm3dGuidance,
  onOutfitVariantChange,
  onOutfitNoteChange,
  onProductFileChange,
  onProductNameChange,
  onClearProduct,
  onClearAllOutfitAndProduct,
  onNotify,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const hasOutfitOrProduct = Boolean(outfitVariantId || outfitNote.trim() || productImageUrl);

  return (
    <div
      className="ps-v3-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="拍摄偏好设置"
      data-testid="photo-settings-drawer"
      onClick={onClose}
    >
      <aside className="ps-v3-settings-drawer" onClick={(e) => e.stopPropagation()}>
        <header className="ps-v3-drawer-head">
          <div className="ps-v3-drawer-title-group">
            <span className="ps-v3-drawer-icon">
              <IconSettings size={15} />
            </span>
            <div>
              <h2 className="ps-v3-drawer-title">拍摄偏好</h2>
              <p className="ps-v3-drawer-sub">
                所有专业与低频选项已预设最优默认，按需微调即可
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-pill-btn"
            aria-label="关闭拍摄偏好"
            onClick={onClose}
          >
            <IconClose size={14} />
          </button>
        </header>

        <div className="ps-v3-drawer-body">
          {/* 1. 目标平台与画幅 */}
          <section className="ps-v3-drawer-card">
            <div className="ps-card-head">
              <span className="ps-card-title">目标平台与画幅</span>
              <span className="ps-ratio-badge">{aspectRatio}</span>
            </div>
            <div className="ps-chip-group">
              {platforms.map((plat) => {
                const active = selectedPlatformId === plat.id;
                const primaryList = persona.profile.ipStrategy?.primaryPlatforms || [];
                const isPrimary = primaryList.length <= 2 && primaryList.includes(plat.id);
                return (
                  <button
                    key={plat.id}
                    type="button"
                    className={`option-pill ${active ? 'active' : ''}`}
                    title={plat.tagline}
                    onClick={() => onSelectPlatform(plat)}
                  >
                    {isPrimary ? '★ ' : ''}
                    {plat.shortLabel}
                  </button>
                );
              })}
            </div>
            <div className="ps-ratio-row">
              {PHOTO_SHOOT_RATIO_OPTIONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`ps-ratio-pill ${aspectRatio === r.id ? 'active' : ''}`}
                  onClick={() => onAspectRatioChange(r.id)}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </section>

          {/* 2. 统一穿搭与同框商品 */}
          <section className="ps-v3-drawer-card" data-testid="photo-outfit-strip">
            <div className="ps-card-head">
              <span className="ps-card-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <IconOutfit size={13} />
                统一穿搭与同框商品
              </span>
              {hasOutfitOrProduct && (
                <button
                  type="button"
                  className="wizard-link-btn"
                  onClick={onClearAllOutfitAndProduct}
                >
                  全部清空
                </button>
              )}
            </div>

            {outfitVariants.length > 0 && (
              <div className="field-group">
                <label className="field-label">复用该 IP 的衣橱造型</label>
                <div className="ps-chip-group">
                  <button
                    type="button"
                    className={`option-pill ${outfitVariantId === '' ? 'active' : ''}`}
                    onClick={() => onOutfitVariantChange('')}
                  >
                    按场景自然搭
                  </button>
                  {outfitVariants.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      className={`option-pill ${outfitVariantId === v.id ? 'active' : ''}`}
                      onClick={() => onOutfitVariantChange(v.id)}
                    >
                      {v.variantLabel}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="field-group">
              <label className="field-label">穿搭 / 氛围补充</label>
              <input
                className="studio-input"
                value={outfitNote}
                maxLength={200}
                onChange={(e) => onOutfitNoteChange(e.target.value)}
                placeholder="留空则按场景自动搭，如：燕麦色羊绒开衫 + 墨镜"
              />
            </div>

            <div
              className="field-group ps-product-paste-zone"
              ref={productPasteZoneRef}
              tabIndex={0}
              data-testid="photo-product-paste-zone"
              aria-label="同框商品与道具图粘贴区，点击聚焦后按 Command+V 可直接粘贴商品图"
              onClick={() => productPasteZoneRef.current?.focus()}
            >
              <label className="field-label">同框商品 / 道具图（点击此框后按 ⌘V 可直接粘贴）</label>
              <div className="ps-product-row">
                <label className="btn-flat" style={{ cursor: 'pointer', height: 30, fontSize: 12 }}>
                  <IconUpload size={12} /> {productImageUrl ? '更换商品图' : '上传商品图'}
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={onProductFileChange}
                  />
                </label>
                {!productImageUrl && (
                  <span className="ps-product-paste-tip">点此区聚焦后按 ⌘V 粘贴商品截图</span>
                )}
                {productImageUrl && (
                  <>
                    <img src={productImageUrl} alt="同框商品" className="ps-product-thumb" />
                    <input
                      className="studio-input"
                      style={{ flex: 1, height: 30 }}
                      value={productName}
                      maxLength={60}
                      onChange={(e) => onProductNameChange(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      placeholder="商品名称（如：精华液 / 咖啡杯）"
                    />
                    <button
                      type="button"
                      className="icon-pill-btn"
                      style={{ width: 26, height: 26 }}
                      title="移除商品图"
                      onClick={(e) => {
                        e.stopPropagation();
                        onClearProduct();
                      }}
                    >
                      <IconClose size={11} />
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>

          {/* 3. 去 AI 感摄影规则 */}
          <section className="ps-v3-drawer-card">
            <RealismSkillPicker
              skills={realismSkills}
              finishScope="photo-shoot"
              value={selectedRealismSkillId}
              onChange={onRealismSkillChange}
              disabled={busy}
            />
          </section>

          {/* 4. Colab FLUX 真拍洗 AI */}
          <section
            className={`ps-v3-drawer-card ps-colab-refiner-card ${
              colabRefinerStrength !== 'off' ? 'active' : ''
            }`}
          >
            <div className="ps-card-head">
              <span className="ps-card-title">Colab FLUX 真拍洗 AI</span>
              <div className="ps-colab-status-right">
                <span
                  className={`ps-colab-pill ${
                    colabStatus?.ready
                      ? 'online'
                      : colabStatus?.online
                        ? 'warn'
                        : 'offline'
                  }`}
                  title={
                    colabStatus?.ready
                      ? `${colabStatus.gpuName || 'Colab GPU'} · ${colabStatus.checkpointName || ''} · LoRA: ${colabStatus.availableLoras.join(', ') || '无'}`
                      : colabStatus?.error || '未检测到在线的 Colab ComfyUI 隧道'
                  }
                >
                  <span className="ps-colab-dot" />
                  {colabStatus?.ready
                    ? `已就绪${colabStatus.vramGb ? ` · ${Math.round(colabStatus.vramGb)}G` : ''}`
                    : colabStatus?.online
                      ? '缺模型'
                      : '未连接'}
                </span>
                <button
                  type="button"
                  className="wizard-link-btn"
                  disabled={checkingColab}
                  onClick={onRefreshColab}
                >
                  {checkingColab ? '检测中' : '刷新'}
                </button>
              </div>
            </div>
            <div className="ps-colab-strength-row">
              {(
                [
                  { id: 'off', label: '关闭', tip: '仅第一阶段生图，不走 Colab 二次重绘' },
                  { id: 'light', label: '轻度', tip: 'denoise 0.28 · 保脸最强，去塑料磨皮' },
                  { id: 'standard', label: '标准真拍', tip: 'denoise 0.36 · 推荐手机真拍质感' },
                  { id: 'deep', label: '深度洗AI', tip: 'denoise 0.44 · 强力重构皮肤与光影' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`ps-mini-pill ${colabRefinerStrength === opt.id ? 'active' : ''}`}
                  title={opt.tip}
                  disabled={busy}
                  onClick={() => onColabStrengthChange(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="ip-muted-note" style={{ fontSize: 11.5, lineHeight: 1.45 }}>
              {colabRefinerStrength === 'off'
                ? colabStatus?.ready
                  ? 'Colab GPU 已在线：开启后每张出图将自动经 FLUX + Amateur LoRA 潜空间洗去 AI 味（0 额外扣费）'
                  : '启动 Colab ComfyUI 后可一键将写真重绘为手机实拍质感；离线时自动保留原图'
                : colabStatus?.ready
                  ? `出图后自动走 FLUX.1 Dev + ${colabStatus.availableLoras[0] || 'Amateur LoRA'} 低幅度真拍重绘（${
                      colabStatus.presets.find((p) => p.id === colabRefinerStrength)?.tagline ||
                      '洗掉塑料感，保住五官与构图'
                    }）`
                  : '已选二阶段精修，但当前 Colab 未在线（拍摄时将自动保留一阶段成片，上线后可补洗）'}
            </div>
          </section>

          {/* 5. GNM 3D 骨相稳定增强 */}
          <section
            className={`ps-v3-drawer-card ps-gnm-setting-card ${useGnm3dGuidance ? 'active' : ''}`}
          >
            <div className="ps-card-head">
              <span className="ps-card-title">3D 骨相稳定增强</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <PersonaGnmPackBadge persona={persona} compact onNotify={onNotify} />
                <button
                  type="button"
                  className={`ps-mini-pill ${useGnm3dGuidance ? 'active' : ''}`}
                  data-testid="photo-gnm-3d-toggle"
                  disabled={busy}
                  onClick={onToggleGnm3dGuidance}
                >
                  {useGnm3dGuidance ? '自动开启' : '已关闭'}
                </button>
              </div>
            </div>
            <div className="ip-muted-note" style={{ fontSize: 11.5, lineHeight: 1.45 }}>
              {useGnm3dGuidance
                ? '有本地离线 3D 多角度底图包时自动按侧颜/回眸/俯仰角度挂载锁骨相（0 额外等待，离线可用）；未建包时无感回退原链路。'
                : '已关闭 3D 骨相多角度底图与眼神调度增强，仅使用正面锁脸母版。'}
            </div>
          </section>
        </div>

        <footer className="ps-v3-drawer-footer">
          <button type="button" className="btn-flat primary" style={{ width: '100%', justifyContent: 'center', height: 38 }} onClick={onClose}>
            完成设置
          </button>
        </footer>
      </aside>
    </div>
  );
};
