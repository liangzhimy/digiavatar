import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  IconSearch,
  IconSparkles,
  IconUpload,
} from './Icons.js';

export interface MimicTargetPhoto {
  /** 预览展示用 URL（代理缩略图、本地 /media/、/lookbook/ 或 data:image） */
  previewUrl: string;
  /** 实际拍摄或采入用的源 URL */
  sourceUrl: string;
  /** 稳定可访问的备选 CDN 图片 URL，主链接 403/超时时自动降级 */
  fallbackUrl?: string;
  /** 是否为尚未落盘的外部网络图（需先静默调 importReferenceFromUrl） */
  isExternalRemote?: boolean;
  title: string;
  sourceType: PhotoReferenceSourceType;
  sourceCredit?: string;
  category?: string;
  tags?: string[];
  topicLabel?: string;
  initialTweakNote?: string;
  initialShotCount?: 2 | 4 | 6;
  initialStorylineMode?: boolean;
}

export type QuickMimicTarget = MimicTargetPhoto;

export interface QuickMimicModalProps {
  open: boolean;
  targets: MimicTargetPhoto[];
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
  onRemoveTarget?: (sourceUrl: string) => void;
  onFindSimilarByImage?: (target: MimicTargetPhoto) => void;
  onToggleFavorite: (target: MimicTargetPhoto) => Promise<void>;
  onFusionModeChange: (mode: PhotoReferenceFusionMode) => void;
  onOutfitVariantChange: (id: string) => void;
  onOutfitNoteChange: (note: string) => void;
  onProductFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onProductNameChange: (name: string) => void;
  onClearProduct: () => void;
  onShoot: (payload: {
    resolvedImageUrl: string;
    fallbackUrl?: string;
    extraResolvedImageUrls?: string[];
    title: string;
    tweakNote: string;
    shotCount: 2 | 4 | 6;
    storylineMode: boolean;
    plannedShots?: PhotoCampaignShotDraft[];
    seriesTitle?: string;
  }) => Promise<void>;
  onNotify: (msg: string) => void;
}

const SHOT_COUNT_CHOICES = [2, 4, 6] as const;

export const QuickMimicModal: React.FC<QuickMimicModalProps> = ({
  open,
  targets,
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
  onRemoveTarget,
  onFindSimilarByImage,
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
  const effectiveTargets = useMemo(() => targets.slice(0, 3), [targets]);
  const primaryTarget = effectiveTargets[0] || null;
  const isMoodboard = effectiveTargets.length >= 2;
  const isPoseRef = Boolean(!isMoodboard && primaryTarget?.sourceType === 'pose');
  const targetsKey = effectiveTargets.map((t) => t.sourceUrl).join('|');

  const [tweakNote, setTweakNote] = useState('');
  const [shotCount, setShotCount] = useState<2 | 4 | 6>(4);
  const [storylineMode, setStorylineMode] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  // 已落盘后的 URL 缓存（sourceUrl -> localUrl，避免同弹层重复 importReferenceFromUrl）
  const resolvedUrlCacheRef = useRef<Map<string, string>>(new Map());
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // 可选：0 消耗光影基因
  const [dna, setDna] = useState<PhotoReferenceDna | null>(null);
  const [analyzingDna, setAnalyzingDna] = useState(false);

  // 可选：0 消耗拆解分镜
  const [splittingShots, setSplittingShots] = useState(false);
  const [previewSeriesTitle, setPreviewSeriesTitle] = useState('');
  const [previewSummary, setPreviewSummary] = useState('');
  const [previewShots, setPreviewShots] = useState<PhotoCampaignShotDraft[]>([]);

  const prevOpenRef = useRef(false);
  const prevTargetsKeyRef = useRef('');
  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const targetsChanged = open && prevTargetsKeyRef.current !== targetsKey;
    prevOpenRef.current = open;
    prevTargetsKeyRef.current = open ? targetsKey : '';
    if (!open || !primaryTarget) return;

    if (justOpened) {
      setTweakNote(primaryTarget.initialTweakNote || '');
      setShotCount(primaryTarget.initialShotCount || 4);
      setStorylineMode(Boolean(primaryTarget.initialStorylineMode));
      setMoreOpen(false);
      resolvedUrlCacheRef.current = new Map();
      setDna(null);
      setAnalyzingDna(false);
      setPreviewSeriesTitle('');
      setPreviewSummary('');
      setPreviewShots([]);
      setSplittingShots(false);
      setSubmitting(false);
      setActionError(null);
    } else if (targetsChanged) {
      // 主图或情绪板图集变更时同步复位缓存、光影基因、拆解分镜与行内错误
      resolvedUrlCacheRef.current = new Map();
      setDna(null);
      setAnalyzingDna(false);
      setPreviewSeriesTitle('');
      setPreviewSummary('');
      setPreviewShots([]);
      setActionError(null);
    }
  }, [open, targetsKey, primaryTarget]);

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

  if (!open || !primaryTarget) return null;

  const collectFallbackUrls = (item: MimicTargetPhoto): string[] =>
    Array.from(
      new Set(
        [item.fallbackUrl, item.previewUrl].filter(
          (u): u is string => Boolean(u && u.trim() && u !== item.sourceUrl)
        )
      )
    );

  const clearPreviewDraft = () => {
    if (previewShots.length > 0 || previewSeriesTitle || previewSummary) {
      setPreviewShots([]);
      setPreviewSeriesTitle('');
      setPreviewSummary('');
    }
  };

  const ensureLocalUrlForItem = async (item: MimicTargetPhoto): Promise<string> => {
    const cached = resolvedUrlCacheRef.current.get(item.sourceUrl);
    if (cached) return cached;
    if (!item.isExternalRemote) {
      resolvedUrlCacheRef.current.set(item.sourceUrl, item.sourceUrl);
      return item.sourceUrl;
    }
    const fallbackUrls = collectFallbackUrls(item);
    const res = await api.importReferenceFromUrl({
      url: item.sourceUrl,
      fallbackUrl: item.fallbackUrl || fallbackUrls[0],
      fallbackUrls: fallbackUrls.length > 0 ? fallbackUrls : undefined,
      title: item.title || '全网真人实拍灵感',
      saveToCollection: false,
      sourceType: item.sourceType || 'web',
      sourceCredit: item.sourceCredit,
      category: item.category,
      tags: item.tags,
    });
    resolvedUrlCacheRef.current.set(item.sourceUrl, res.imageUrl);
    return res.imageUrl;
  };

  const ensureAllLocalReferenceUrls = async (): Promise<{
    primaryUrl: string;
    extraUrls: string[];
  }> => {
    const resolvedList = await Promise.all(
      effectiveTargets.map((item) => ensureLocalUrlForItem(item))
    );
    const [primaryUrl, ...rest] = resolvedList;
    const extraUrls = Array.from(new Set(rest.filter((u) => Boolean(u) && u !== primaryUrl))).slice(
      0,
      2
    );
    return {
      primaryUrl: primaryUrl!,
      extraUrls,
    };
  };

  const handleAnalyzeDna = async () => {
    if (analyzingDna) return;
    setAnalyzingDna(true);
    try {
      const localUrl = await ensureLocalUrlForItem(primaryTarget);
      const fallbackUrls = collectFallbackUrls(primaryTarget);
      const res = await api.analyzeReferenceDna(localUrl, {
        fallbackUrl: primaryTarget.fallbackUrl || fallbackUrls[0],
        fallbackUrls: fallbackUrls.length > 0 ? fallbackUrls : undefined,
      });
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
      const { primaryUrl, extraUrls } = await ensureAllLocalReferenceUrls();
      const effectiveIdea =
        tweakNote.trim() ||
        (isMoodboard
          ? `有机融合这 ${effectiveTargets.length} 张情绪板参考图的光影、穿搭松弛感与空间构图，拍摄全新实拍写真`
          : `参照「${primaryTarget.title || '实拍氛围图'}」的真实光影、镜头与氛围，拍摄多视角新写真`);
      const res = await api.previewPhotoIdeaShots({
        personaId: persona.id,
        ideaBrief: effectiveIdea,
        platformId: selectedPlatformId || undefined,
        aspectRatio,
        outfitNote: outfitNote.trim() || undefined,
        shotCount,
        realismSkillId: selectedRealismSkillId || undefined,
        styleReferenceImageUrl: primaryUrl,
        extraStyleReferenceUrls: extraUrls.length > 0 ? extraUrls : undefined,
        styleReferenceMode: fusionMode,
        storylineMode,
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
    setActionError(null);
    setSubmitting(true);
    try {
      let resolved: { primaryUrl: string; extraUrls: string[] };
      try {
        resolved = await ensureAllLocalReferenceUrls();
      } catch (err) {
        const msg = err instanceof Error ? err.message : '准备参考图失败，请换一张参考图重试';
        setActionError(msg);
        onNotify(msg);
        return;
      }
      const { primaryUrl, extraUrls } = resolved;
      const effectiveCount =
        previewShots.length > 0
          ? (Math.max(1, Math.min(6, previewShots.length)) as 2 | 4 | 6)
          : shotCount;
      const defaultTitle = isMoodboard
        ? `情绪板融合 · ${primaryTarget.title || '实拍大片'}`
        : primaryTarget.title || '实拍同款写真';
      try {
        await onShoot({
          resolvedImageUrl: primaryUrl,
          fallbackUrl: primaryTarget.fallbackUrl || primaryTarget.previewUrl,
          extraResolvedImageUrls: extraUrls.length > 0 ? extraUrls : undefined,
          title: previewSeriesTitle.trim() || defaultTitle,
          tweakNote: tweakNote.trim(),
          shotCount: effectiveCount,
          storylineMode,
          plannedShots: previewShots.length > 0 ? previewShots : undefined,
          seriesTitle: previewSeriesTitle.trim() || undefined,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '启动同款拍摄失败，请稍后重试';
        setActionError(msg);
      }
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
      aria-label={isMoodboard ? `融合情绪板换${persona.name}拍一组` : `换${persona.name}拍同款`}
      data-testid="quick-mimic-modal"
      onClick={() => {
        if (!isWorking) onClose();
      }}
    >
      <div className="ps-v3-mimic-modal" onClick={(e) => e.stopPropagation()}>
        {/* 左列：单图高清预览 或 2~3 图情绪板拼图 */}
        <div className="ps-v3-mimic-preview-col">
          {isMoodboard ? (
            <div
              className={`ps-v3-moodboard-grid count-${effectiveTargets.length}`}
              data-testid="quick-mimic-moodboard-grid"
            >
              {effectiveTargets.map((item, idx) => (
                <div key={item.sourceUrl} className="ps-v3-moodboard-tile">
                  <img src={item.previewUrl} alt={item.title || `情绪板参考 ${idx + 1}`} />
                  <span className="ps-v3-moodboard-badge">
                    {idx === 0 ? '主光影 1' : `融合 ${idx + 1}`}
                  </span>
                  {effectiveTargets.length > 1 && onRemoveTarget && (
                    <button
                      type="button"
                      className="ps-v3-moodboard-rm"
                      aria-label={`移除参考图 ${idx + 1}`}
                      title="移除此参考图"
                      disabled={isWorking}
                      onClick={() => onRemoveTarget(item.sourceUrl)}
                    >
                      <IconClose size={11} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div
              className="ps-v3-mimic-img-frame"
              style={isPoseRef ? { background: '#ffffff', border: '1px solid var(--border-subtle)' } : undefined}
            >
              <img src={primaryTarget.previewUrl} alt={primaryTarget.title || '参考图'} />
              <div className="ps-v3-mimic-img-actions">
                <button
                  type="button"
                  className={`ps-v3-mimic-action-pill ${isSaved ? 'saved' : ''}`}
                  disabled={savingFavorite}
                  onClick={() => void onToggleFavorite(primaryTarget)}
                >
                  <span>{isSaved ? '★' : '☆'}</span>
                  <span>{isSaved ? '已收藏灵感' : '收藏灵感'}</span>
                </button>
                {onFindSimilarByImage && !isPoseRef && (
                  <button
                    type="button"
                    className="ps-v3-mimic-action-pill"
                    data-testid="quick-mimic-find-similar-btn"
                    disabled={isWorking}
                    title="0 消耗分析此图光影与场景氛围，在全网找出同氛围真人实拍"
                    onClick={() => onFindSimilarByImage(primaryTarget)}
                  >
                    <IconSearch size={12} />
                    <span>找全网同类真拍</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 右列：极简 2 步直达 */}
        <div className="ps-v3-mimic-form-col">
          <div className="ps-v3-mimic-form-head">
            <div className="ps-v3-mimic-header">
              <h2 className="ps-v3-mimic-title">
                {isMoodboard
                  ? `融合这 ${effectiveTargets.length} 张氛围 · 换「${persona.name}」拍`
                  : isPoseRef
                    ? `用「${primaryTarget.title}」姿势 · 换「${persona.name}」拍`
                    : `换「${persona.name}」拍同款`}
              </h2>
              <p className="ps-v3-mimic-desc">
                {isMoodboard
                  ? '有机提炼各张参考图最强的光影色温、穿搭松弛感与空间构图，换上你的数字人五官原创实拍'
                  : isPoseRef
                    ? '仅借用白底人偶的肢体动作与镜头视角，绝不带入灰模质感或纯白背景；补充一句场景即可拍出真人感大片'
                    : '学习这张图的真实光影、镜头与氛围，换上你的数字人五官，原创生成多视角新照片'}
              </p>
            </div>
            <button
              type="button"
              className="ps-v3-modal-close ps-v3-mimic-close-btn"
              aria-label="关闭"
              disabled={isWorking}
              onClick={onClose}
            >
              <IconClose size={15} />
            </button>
          </div>

          <div className="ps-v3-mimic-scroll">
            {/* 1 个可选轻输入框 */}
            <div className="ps-v3-mimic-field">
              <label className="ps-v3-mimic-label" htmlFor="quick-mimic-tweak-input">
                {isPoseRef ? '拍摄场景与穿搭（可选，留空智能搭配）' : '一句补充（可选，留空直接拍）'}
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
                  clearPreviewDraft();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handlePrimaryShoot();
                  }
                }}
                placeholder={
                  isPoseRef
                    ? '如：午后阳光咖啡馆靠窗、穿米白色针织开衫'
                    : '如：换成米色风衣、拿一杯热美式'
                }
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
                      clearPreviewDraft();
                    }}
                  >
                    {n} 张
                  </button>
                ))}
              </div>
            </div>

            {/* 拍摄模式 2 选 1 轻切换：同场景多角度 vs 一日生活故事线 */}
            <div className="ps-v3-storyline-box">
              <div className="ps-v3-seg-pills" role="radiogroup" aria-label="连拍叙事模式">
                <button
                  type="button"
                  role="radio"
                  aria-checked={!storylineMode}
                  className={`ps-v3-seg-pill ${!storylineMode ? 'active' : ''}`}
                  disabled={isWorking}
                  onClick={() => {
                    setStorylineMode(false);
                    clearPreviewDraft();
                  }}
                >
                  同场景多角度
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={storylineMode}
                  data-testid="quick-mimic-storyline-toggle"
                  className={`ps-v3-seg-pill ps-v3-storyline-pill ${storylineMode ? 'active' : ''}`}
                  disabled={isWorking}
                  title="同一套穿搭，拍出从早到晚连贯生活感"
                  onClick={() => {
                    setStorylineMode(true);
                    clearPreviewDraft();
                  }}
                >
                  ✨ 一日生活故事线
                </button>
              </div>
              <p className="ps-v3-storyline-hint">
                {storylineMode
                  ? '同一套穿搭，拍出从早到晚连贯生活感（街景抵达 → 空间互动 → 细节情绪 → 尾声回眸）'
                  : '按参考图光影拍出多角度组图；想拍同穿搭连贯日记，可切至「一日生活故事线」'}
              </p>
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
                {isWorking
                  ? isMoodboard
                    ? '正在准备多图情绪板并开拍…'
                    : '正在准备参考光影并开拍…'
                  : isMoodboard
                    ? `融合拍一组（${effectiveShotDisplay} 张）`
                    : `换我拍一组（${effectiveShotDisplay} 张）`}
              </span>
            </button>

            {actionError && (
              <div className="ps-v3-mimic-error" role="alert" data-testid="quick-mimic-error">
                {actionError}
              </div>
            )}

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

                  {/* 0 消耗摄影基因查看（白底无脸姿势参考无需解析实拍光影基因） */}
                  {!isPoseRef && (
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
                  )}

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
                    {splittingShots && (
                      <div className="ip-muted-note" style={{ fontSize: 11.5, marginBottom: 4 }}>
                        AI 正在拆解多视角分镜，通常需 8~20 秒…
                      </div>
                    )}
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
