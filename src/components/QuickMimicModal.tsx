import React, { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import type {
  AspectRatio,
  PersonaEntity,
  PersonaVariant,
  PhotoCampaignShotDraft,
  PhotoReferenceDna,
  PhotoReferenceFusionMode,
  PhotoReferenceSourceType,
} from '../types.js';
import {
  IconChevronDown,
  IconClose,
  IconPlus,
  IconSparkles,
  IconUpload,
} from './Icons.js';

export interface MimicTargetPhoto {
  /** 预览展示用 URL（代理缩略图、本地 /media/、/lookbook/ 或 data:image） */
  previewUrl: string;
  /** 实际拍摄或采入用的源 URL */
  sourceUrl: string;
  /** 是否为尚未落盘的外部网络图（需先静默调 importReferenceFromUrl） */
  isExternalRemote?: boolean;
  title: string;
  sourceType: PhotoReferenceSourceType;
  sourceCredit?: string;
  category?: string;
  tags?: string[];
  topicLabel?: string;
  initialTweakNote?: string;
}

export interface QuickMimicModalProps {
  open: boolean;
  target: MimicTargetPhoto | null;
  persona: PersonaEntity;
  aspectRatio: AspectRatio;
  selectedPlatformId: string;
  selectedRealismSkillId: string;
  useGnm3dGuidance: boolean;
  fusionMode: PhotoReferenceFusionMode;
  outfitVariants: PersonaVariant[];
  outfitVariantId: string;
  outfitNote: string;
  productImageUrl?: string;
  productName: string;
  isSaved: boolean;
  savingFavorite: boolean;
  busy: boolean;
  onClose: () => void;
  onToggleFavorite: (target: MimicTargetPhoto) => Promise<void>;
  onFusionModeChange: (mode: PhotoReferenceFusionMode) => void;
  onOutfitVariantChange: (id: string) => void;
  onOutfitNoteChange: (note: string) => void;
  onProductFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onProductNameChange: (name: string) => void;
  onClearProduct: () => void;
  onShoot: (payload: {
    resolvedImageUrl: string;
    title: string;
    tweakNote: string;
    shotCount: 2 | 4 | 6;
    plannedShots?: PhotoCampaignShotDraft[];
    seriesTitle?: string;
  }) => Promise<void>;
  onNotify: (msg: string) => void;
}

const SHOT_COUNT_CHOICES = [2, 4, 6] as const;

export const QuickMimicModal: React.FC<QuickMimicModalProps> = ({
  open,
  target,
  persona,
  aspectRatio,
  selectedPlatformId,
  selectedRealismSkillId,
  useGnm3dGuidance,
  fusionMode,
  outfitVariants,
  outfitVariantId,
  outfitNote,
  productImageUrl,
  productName,
  isSaved,
  savingFavorite,
  busy,
  onClose,
  onToggleFavorite,
  onFusionModeChange,
  onOutfitVariantChange,
  onOutfitNoteChange,
  onProductFileChange,
  onProductNameChange,
  onClearProduct,
  onShoot,
  onNotify,
}) => {
  const [tweakNote, setTweakNote] = useState('');
  const [shotCount, setShotCount] = useState<2 | 4 | 6>(4);
  const [moreOpen, setMoreOpen] = useState(false);

  // 本地已落盘后的 URL 缓存（避免在同一个弹层内重复 importReferenceFromUrl）
  const [resolvedLocalUrl, setResolvedLocalUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // 可选：0 消耗光影基因
  const [dna, setDna] = useState<PhotoReferenceDna | null>(null);
  const [analyzingDna, setAnalyzingDna] = useState(false);

  // 可选：0 消耗拆解分镜
  const [splittingShots, setSplittingShots] = useState(false);
  const [previewSeriesTitle, setPreviewSeriesTitle] = useState('');
  const [previewSummary, setPreviewSummary] = useState('');
  const [previewShots, setPreviewShots] = useState<PhotoCampaignShotDraft[]>([]);

  useEffect(() => {
    if (!open || !target) return;
    setTweakNote(target.initialTweakNote || '');
    setShotCount(4);
    setMoreOpen(false);
    setResolvedLocalUrl(target.isExternalRemote ? null : target.sourceUrl);
    setDna(null);
    setAnalyzingDna(false);
    setPreviewSeriesTitle('');
    setPreviewSummary('');
    setPreviewShots([]);
    setSplittingShots(false);
    setSubmitting(false);
  }, [open, target?.sourceUrl, target?.previewUrl]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting && !busy) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, busy, onClose]);

  if (!open || !target) return null;

  const ensureLocalReferenceUrl = async (): Promise<string> => {
    if (resolvedLocalUrl) return resolvedLocalUrl;
    if (!target.isExternalRemote) {
      setResolvedLocalUrl(target.sourceUrl);
      return target.sourceUrl;
    }
    const res = await api.importReferenceFromUrl({
      url: target.sourceUrl,
      title: target.title || '全网真人实拍灵感',
      saveToCollection: false,
      sourceType: target.sourceType || 'web',
      sourceCredit: target.sourceCredit,
      category: target.category,
      tags: target.tags,
    });
    setResolvedLocalUrl(res.imageUrl);
    return res.imageUrl;
  };

  const handleAnalyzeDna = async () => {
    if (analyzingDna) return;
    setAnalyzingDna(true);
    try {
      const localUrl = await ensureLocalReferenceUrl();
      const res = await api.analyzeReferenceDna(localUrl);
      if (res.dna) {
        setDna(res.dna);
      } else {
        onNotify('暂未能解析该图的光影基因，不影响直接拍同款');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '分析光影基因失败');
    } finally {
      setAnalyzingDna(false);
    }
  };

  const handlePreviewShots = async () => {
    if (splittingShots || submitting || busy) return;
    setSplittingShots(true);
    try {
      const localUrl = await ensureLocalReferenceUrl();
      const effectiveIdea =
        tweakNote.trim() ||
        `参照「${target.title || '实拍氛围图'}」的真实光影、镜头与氛围，拍摄多视角新写真`;
      const res = await api.previewPhotoIdeaShots({
        personaId: persona.id,
        ideaBrief: effectiveIdea,
        platformId: selectedPlatformId || undefined,
        aspectRatio,
        outfitNote: outfitNote.trim() || undefined,
        shotCount,
        realismSkillId: selectedRealismSkillId || undefined,
        styleReferenceImageUrl: localUrl,
        styleReferenceMode: fusionMode,
        useGnm3dGuidance,
      });
      setPreviewSeriesTitle(res.preview.seriesTitle);
      setPreviewSummary(res.preview.directorSummary);
      setPreviewShots(res.preview.shots);
      onNotify(`已拆解 ${res.preview.shots.length} 镜分镜，可微调后直接开拍`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '拆解分镜失败');
    } finally {
      setSplittingShots(false);
    }
  };

  const handlePrimaryShoot = async () => {
    if (submitting || busy) return;
    setSubmitting(true);
    try {
      const localUrl = await ensureLocalReferenceUrl();
      const effectiveCount =
        previewShots.length > 0
          ? (Math.max(1, Math.min(6, previewShots.length)) as 2 | 4 | 6)
          : shotCount;
      await onShoot({
        resolvedImageUrl: localUrl,
        title: previewSeriesTitle.trim() || target.title || '实拍同款写真',
        tweakNote: tweakNote.trim(),
        shotCount: effectiveCount,
        plannedShots: previewShots.length > 0 ? previewShots : undefined,
        seriesTitle: previewSeriesTitle.trim() || undefined,
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '准备参考图或启动拍摄失败');
    } finally {
      setSubmitting(false);
    }
  };

  const effectiveShotDisplay = previewShots.length > 0 ? previewShots.length : shotCount;
  const isWorking = submitting || busy;

  return (
    <div
      className="ps-v3-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`换${persona.name}拍同款`}
      data-testid="quick-mimic-modal"
      onClick={() => {
        if (!isWorking) onClose();
      }}
    >
      <div className="ps-v3-mimic-modal" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="ps-v3-modal-close"
          aria-label="关闭"
          disabled={isWorking}
          onClick={onClose}
        >
          <IconClose size={15} />
        </button>

        {/* 左列：完整高清参考图预览 */}
        <div className="ps-v3-mimic-preview-col">
          <div className="ps-v3-mimic-img-frame">
            <img src={target.previewUrl} alt={target.title || '参考图'} />
            <button
              type="button"
              className={`ps-v3-mimic-fav-btn ${isSaved ? 'saved' : ''}`}
              disabled={savingFavorite}
              onClick={() => void onToggleFavorite(target)}
            >
              <span>{isSaved ? '★' : '☆'}</span>
              <span>{isSaved ? '已收藏灵感' : '收藏灵感'}</span>
            </button>
          </div>
        </div>

        {/* 右列：极简 2 步直达 */}
        <div className="ps-v3-mimic-form-col">
          <div className="ps-v3-mimic-scroll">
            <div className="ps-v3-mimic-header">
              <h2 className="ps-v3-mimic-title">换「{persona.name}」拍同款</h2>
              <p className="ps-v3-mimic-desc">
                学习这张图的真实光影、镜头与氛围，换上你的数字人五官，原创生成多视角新照片
              </p>
            </div>

            {/* 1 个可选轻输入框 */}
            <div className="ps-v3-mimic-field">
              <label className="ps-v3-mimic-label" htmlFor="quick-mimic-tweak-input">
                一句补充（可选，留空直接拍）
              </label>
              <input
                id="quick-mimic-tweak-input"
                type="text"
                className="ps-v3-mimic-input"
                value={tweakNote}
                maxLength={200}
                disabled={isWorking}
                onChange={(e) => {
                  setTweakNote(e.target.value);
                  if (previewShots.length > 0) setPreviewShots([]);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handlePrimaryShoot();
                  }
                }}
                placeholder="如：换成米色风衣、拿一杯热美式"
              />
            </div>

            {/* 张数轻切换 */}
            <div className="ps-v3-mimic-count-row">
              <span className="ps-v3-mimic-label">拍摄张数</span>
              <div className="ps-v3-count-pills">
                {SHOT_COUNT_CHOICES.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`ps-v3-count-pill ${shotCount === n ? 'active' : ''}`}
                    disabled={isWorking}
                    onClick={() => {
                      setShotCount(n);
                      if (previewShots.length > 0) setPreviewShots([]);
                    }}
                  >
                    {n} 张
                  </button>
                ))}
              </div>
            </div>

            {/* 唯一大主按钮 */}
            <button
              type="button"
              className="ps-v3-mimic-primary-btn"
              data-testid="quick-mimic-shoot-btn"
              disabled={isWorking}
              onClick={() => void handlePrimaryShoot()}
            >
              <IconSparkles size={16} />
              <span>
                {submitting
                  ? '正在准备参考光影并开拍…'
                  : `换我拍一组（${effectiveShotDisplay} 张）`}
              </span>
            </button>

            {/* 底部默认收起的折叠区：更多微调 */}
            <div className={`ps-v3-more-accordion ${moreOpen ? 'open' : ''}`}>
              <button
                type="button"
                className="ps-v3-more-trigger"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((v) => !v)}
              >
                <span>更多微调（融合度 / 穿搭商品 / 光影基因 / 分镜）</span>
                <IconChevronDown
                  size={13}
                  className={`ps-v3-more-chevron ${moreOpen ? 'rotated' : ''}`}
                />
              </button>

              {moreOpen && (
                <div className="ps-v3-more-body">
                  {/* 融合度 */}
                  <div className="ps-v3-more-section">
                    <div className="ps-v3-more-section-head">
                      <span>氛围融合度</span>
                    </div>
                    <div className="ps-v3-seg-pills">
                      <button
                        type="button"
                        className={`ps-v3-seg-pill ${fusionMode === 'original' ? 'active' : ''}`}
                        onClick={() => onFusionModeChange('original')}
                      >
                        原创重构（推荐）
                      </button>
                      <button
                        type="button"
                        className={`ps-v3-seg-pill ${fusionMode === 'close_vibe' ? 'active' : ''}`}
                        onClick={() => onFusionModeChange('close_vibe')}
                      >
                        贴近原图氛围
                      </button>
                    </div>
                  </div>

                  {/* 穿搭与同框商品快捷区 */}
                  <div className="ps-v3-more-section">
                    <div className="ps-v3-more-section-head">
                      <span>穿搭与同框商品</span>
                    </div>
                    {outfitVariants.length > 0 && (
                      <div className="ps-chip-group" style={{ marginBottom: 6 }}>
                        <button
                          type="button"
                          className={`option-pill ${outfitVariantId === '' ? 'active' : ''}`}
                          onClick={() => onOutfitVariantChange('')}
                        >
                          按场景搭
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
                    )}
                    <input
                      type="text"
                      className="studio-input"
                      value={outfitNote}
                      maxLength={200}
                      onChange={(e) => onOutfitNoteChange(e.target.value)}
                      placeholder="穿搭补充（留空默认），如：白衬衫 + 牛仔裤"
                    />
                    <div className="ps-product-row" style={{ marginTop: 6 }}>
                      <label className="btn-flat" style={{ cursor: 'pointer', height: 28, fontSize: 11.5 }}>
                        <IconUpload size={11} /> {productImageUrl ? '换商品图' : '加同框商品图'}
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: 'none' }}
                          onChange={onProductFileChange}
                        />
                      </label>
                      {productImageUrl && (
                        <>
                          <img src={productImageUrl} alt="同框商品" className="ps-product-thumb" />
                          <input
                            className="studio-input"
                            style={{ flex: 1, height: 28 }}
                            value={productName}
                            maxLength={60}
                            onChange={(e) => onProductNameChange(e.target.value)}
                            placeholder="商品名称"
                          />
                          <button
                            type="button"
                            className="icon-pill-btn"
                            style={{ width: 24, height: 24 }}
                            title="移除商品图"
                            onClick={onClearProduct}
                          >
                            <IconClose size={10} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {/* 0 消耗摄影基因查看 */}
                  <div className="ps-v3-more-section">
                    <div className="ps-v3-more-section-head">
                      <span>光影与镜头基因</span>
                      <button
                        type="button"
                        className="wizard-link-btn"
                        disabled={analyzingDna}
                        onClick={() => void handleAnalyzeDna()}
                      >
                        {analyzingDna ? '解析中…' : dna ? '重新解析' : '查看光影基因 (0耗)'}
                      </button>
                    </div>
                    {dna && (
                      <div className="ps-v3-dna-box">
                        <div>
                          <strong>光影色调：</strong>
                          {dna.lightingAndColor}
                        </div>
                        <div>
                          <strong>镜头质感：</strong>
                          {dna.cameraAndLens}
                        </div>
                        <div>
                          <strong>环境材质：</strong>
                          {dna.environmentTexture}
                        </div>
                        <div>
                          <strong>姿态情绪：</strong>
                          {dna.poseAndMood}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 0 消耗拆解分镜 */}
                  <div className="ps-v3-more-section">
                    <div className="ps-v3-more-section-head">
                      <span>拍摄分镜预览</span>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        {previewShots.length > 0 && (
                          <button
                            type="button"
                            className="wizard-link-btn"
                            onClick={() => {
                              setPreviewShots([]);
                              setPreviewSummary('');
                              setPreviewSeriesTitle('');
                            }}
                          >
                            清空
                          </button>
                        )}
                        <button
                          type="button"
                          className="wizard-link-btn"
                          disabled={splittingShots || isWorking}
                          onClick={() => void handlePreviewShots()}
                        >
                          {splittingShots ? '拆解中…' : '先看拆解分镜 (0耗)'}
                        </button>
                      </div>
                    </div>
                    {previewSummary && (
                      <div className="ip-muted-note" style={{ fontSize: 11.5, marginBottom: 6 }}>
                        {previewSummary}
                      </div>
                    )}
                    {previewShots.length > 0 && (
                      <div className="ps-shots-editor">
                        {previewShots.map((sh, idx) => (
                          <div key={sh.id} className="ps-shot-edit-item">
                            <div className="ps-shot-edit-top">
                              <span className="ps-shot-idx">镜 {idx + 1}</span>
                              <input
                                className="ps-shot-inline-input title"
                                value={sh.shotTitle}
                                onChange={(e) =>
                                  setPreviewShots((prev) =>
                                    prev.map((x) =>
                                      x.id === sh.id ? { ...x, shotTitle: e.target.value } : x
                                    )
                                  )
                                }
                              />
                              <input
                                className="ps-shot-inline-input type"
                                value={sh.shotType}
                                onChange={(e) =>
                                  setPreviewShots((prev) =>
                                    prev.map((x) =>
                                      x.id === sh.id ? { ...x, shotType: e.target.value } : x
                                    )
                                  )
                                }
                              />
                              {previewShots.length > 1 && (
                                <button
                                  type="button"
                                  className="ps-shot-rm"
                                  onClick={() =>
                                    setPreviewShots((prev) => prev.filter((x) => x.id !== sh.id))
                                  }
                                >
                                  <IconClose size={10} />
                                </button>
                              )}
                            </div>
                            <textarea
                              className="ps-shot-detail-input"
                              rows={2}
                              value={sh.sceneDetail}
                              onChange={(e) =>
                                setPreviewShots((prev) =>
                                  prev.map((x) =>
                                    x.id === sh.id ? { ...x, sceneDetail: e.target.value } : x
                                  )
                                )
                              }
                            />
                          </div>
                        ))}
                        {previewShots.length < 6 && (
                          <button
                            type="button"
                            className="btn-flat"
                            style={{ height: 28, fontSize: 11.5, justifyContent: 'center' }}
                            onClick={() =>
                              setPreviewShots((prev) => [
                                ...prev,
                                {
                                  id: `shot-mimic-add-${Date.now()}`,
                                  shotTitle: `加拍视角 ${prev.length + 1}`,
                                  shotType: '中景抓拍',
                                  sceneDetail: tweakNote.trim() || '自然光线与新角度抓拍',
                                  poseAndMood: '松弛自然微表情',
                                },
                              ])
                            }
                          >
                            <IconPlus size={11} /> 增加一镜
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
