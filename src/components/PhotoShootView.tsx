import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  AccountProfile,
  AspectRatio,
  CandidateImage,
  ColabPhotoRefinerStatus,
  IpPhotoShootEntity,
  IpPlatformCardPublic,
  PersonaEntity,
  PhotoCampaignIdea,
  PhotoCampaignShotDraft,
  PhotoExpressionTweakPresetId,
  PhotoRealismRefinerStrength,
  PhotoRealismSkillPublic,
  PhotoReferenceFusionMode,
  PhotoReferenceItem,
  PhotoSceneTemplatePublic,
  PoseLibraryItemPublic,
  RealPhotoFeedItem,
} from '../types.js';
import {
  IconAlert,
  IconCheck,
  IconChevronDown,
  IconClose,
  IconCompare,
  IconDownload,
  IconFilm,
  IconHeart,
  IconImagePlus,
  IconLock,
  IconSearch,
  IconSettings,
  IconSmartphone,
  IconSparkles,
  IconSunMoon,
  IconTrash,
} from './Icons.js';
import { FreeCreateModal, type FreeCreateTab } from './FreeCreateModal.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import { PhotoAlbumDrawer } from './PhotoAlbumDrawer.js';
import { PhotoBestPicksModal } from './PhotoBestPicksModal.js';
import { PhotoCompareSlider } from './PhotoCompareSlider.js';
import { PhotoLightboxModal } from './PhotoLightboxModal.js';
import { PhotoShootSettingsDrawer } from './PhotoShootSettingsDrawer.js';
import { PhotoSocialPreviewModal } from './PhotoSocialPreviewModal.js';
import { PhotoTouchUpPopover } from './PhotoTouchUpPopover.js';
import { QuickMimicModal, type MimicTargetPhoto } from './QuickMimicModal.js';
import { RealPhotoFeedView, type SimilarSearchTrigger } from './RealPhotoFeedView.js';
import { resolveDefaultRealismSkillId } from './RealismSkillPicker.js';
import {
  DEFAULT_PHOTO_SHOOT_ASPECT_RATIO,
  resolveCampaignShootAspectRatio,
  resolvePhotoShootPlatformDefaultRatio,
} from '../utils/photoShootRatio.js';
import { buildPhotoShootZipArchive, triggerBlobDownload } from '../utils/zipPackBuilder.js';

const EXPRESSION_TWEAK_OPTIONS: Array<{
  id: PhotoExpressionTweakPresetId;
  label: string;
}> = [
  { id: 'more_smile', label: '再笑自然点' },
  { id: 'look_away', label: '改看别处' },
  { id: 'gentle_tilt', label: '微微歪头侧颜' },
  { id: 'cool_calm', label: '更清冷高级' },
  { id: 'soft_nod', label: '微微低头' },
];

type PhotoWorkspaceView = 'feed' | 'darkroom';

interface PhotoShootViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  platforms: IpPlatformCardPublic[];
  scenes: PhotoSceneTemplatePublic[];
  realismSkills: PhotoRealismSkillPublic[];
  shoots: IpPhotoShootEntity[];
  theme: 'atelier-light' | 'darkroom';
  onToggleTheme: () => void;
  onSelectPersona: (personaId: string) => void;
  onShootUpserted: (shoot: IpPhotoShootEntity) => void;
  onShootsUpserted: (shoots: IpPhotoShootEntity[]) => void;
  onShootDeleted: (shootId: string) => void;
  onAccountUpdated: (user: AccountProfile) => void;
  onOpenMemberCenter: () => void;
  onGoToFaceLock: () => void;
  onCreateIp: () => void;
  onSendToVideo: (shoot: IpPhotoShootEntity, candidate: CandidateImage) => Promise<void>;
  onSendToPost: (shoot: IpPhotoShootEntity, orderedCandidateIds?: string[]) => Promise<void>;
  onNotify: (msg: string) => void;
}

export const PhotoShootView: React.FC<PhotoShootViewProps> = ({
  persona,
  personas,
  platforms,
  scenes,
  realismSkills,
  shoots,
  theme,
  onToggleTheme,
  onSelectPersona,
  onShootUpserted,
  onShootsUpserted,
  onShootDeleted,
  onAccountUpdated,
  onOpenMemberCenter,
  onGoToFaceLock,
  onCreateIp,
  onSendToVideo,
  onSendToPost,
  onNotify,
}) => {
  const personaShoots = useMemo(
    () => (persona ? shoots.filter((s) => s.personaId === persona.id) : []),
    [shoots, persona]
  );

  // 顶栏核心双视角：默认首屏进入「✨ 找灵感拍同款」全屏真人实拍流
  const [workspaceView, setWorkspaceView] = useState<PhotoWorkspaceView>('feed');

  // 抽屉与弹层开关
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false);
  const [mimicTargets, setMimicTargets] = useState<MimicTargetPhoto[]>([]);
  const [similarSearchRequest, setSimilarSearchRequest] = useState<SimilarSearchTrigger | null>(null);
  const [moodboardClearToken, setMoodboardClearToken] = useState(0);
  const [freeCreateOpen, setFreeCreateOpen] = useState(false);
  const [freeCreateInitialTab, setFreeCreateInitialTab] = useState<FreeCreateTab>('idea');
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [confirmDeleteCand, setConfirmDeleteCand] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  // 我的灵感夹（全屏瀑布流与拍同款弹层共享收藏状态）
  const [references, setReferences] = useState<PhotoReferenceItem[]>([]);
  const [savingFavorite, setSavingFavorite] = useState(false);

  // 拍摄偏好共用参数（均已设置开箱即用最优默认，收纳进右侧「拍摄偏好」抽屉）
  const [selectedPlatformId, setSelectedPlatformId] = useState<string>('');
  const [selectedRealismSkillId, setSelectedRealismSkillId] = useState<string>('');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(DEFAULT_PHOTO_SHOOT_ASPECT_RATIO);
  const [outfitVariantId, setOutfitVariantId] = useState<string>('');
  const [outfitNote, setOutfitNote] = useState<string>('');
  const [styleReferenceMode, setStyleReferenceMode] =
    useState<PhotoReferenceFusionMode>('original');
  const [colabStatus, setColabStatus] = useState<ColabPhotoRefinerStatus | null>(null);
  const [checkingColab, setCheckingColab] = useState(false);
  const [colabRefinerStrength, setColabRefinerStrength] =
    useState<PhotoRealismRefinerStrength>('off');
  const colabStrengthTouchedRef = useRef(false);
  const [useGnm3dGuidance, setUseGnm3dGuidance] = useState<boolean>(true);
  const [candidStoryMode, setCandidStoryMode] = useState<boolean>(false);
  const [tweakBarOpen, setTweakBarOpen] = useState<boolean>(false);
  const [productImageUrl, setProductImageUrl] = useState<string | undefined>(undefined);
  const [productName, setProductName] = useState<string>('');
  const productPasteZoneRef = useRef<HTMLDivElement | null>(null);

  // 自由写想法弹层状态
  const [ideaBrief, setIdeaBrief] = useState<string>('');
  const [ideaShotCount, setIdeaShotCount] = useState<2 | 4 | 6>(4);
  const [selectedSceneId, setSelectedSceneId] = useState<string>('');
  const [selectedIdeaPose, setSelectedIdeaPose] = useState<PoseLibraryItemPublic | null>(null);
  const [previewSeriesTitle, setPreviewSeriesTitle] = useState('');
  const [previewSummary, setPreviewSummary] = useState('');
  const [previewShots, setPreviewShots] = useState<PhotoCampaignShotDraft[]>([]);
  const [splittingIdea, setSplittingIdea] = useState(false);

  // AI 企划状态
  const [campaigns, setCampaigns] = useState<PhotoCampaignIdea[]>([]);
  const [loadingCampaigns, setLoadingCampaigns] = useState(false);
  const [planningCampaigns, setPlanningCampaigns] = useState(false);
  const [directionHint, setDirectionHint] = useState('');
  const [campaignShotsPerSet, setCampaignShotsPerSet] = useState<2 | 4 | 6>(4);
  const [selectedCampaignIds, setSelectedCampaignIds] = useState<string[]>([]);
  const [batchShotsPerCampaign, setBatchShotsPerCampaign] = useState<2 | 4>(2);
  const [expandedCampaignId, setExpandedCampaignId] = useState<string>('');
  const [editedCampaignShots, setEditedCampaignShots] = useState<
    Record<string, PhotoCampaignShotDraft[]>
  >({});

  // 全屏暗房状态
  const [activeShootId, setActiveShootId] = useState<string>('');
  const [activeCandidateId, setActiveCandidateId] = useState<string>('');
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [cancellingShootId, setCancellingShootId] = useState<string | null>(null);
  const [retryingQaIds, setRetryingQaIds] = useState<Record<string, boolean>>({});
  const [sendingToPost, setSendingToPost] = useState(false);
  const [zipPacking, setZipPacking] = useState(false);
  const [qaPopoverOpen, setQaPopoverOpen] = useState(false);
  const [compareMode, setCompareMode] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [socialPreviewOpen, setSocialPreviewOpen] = useState(false);
  const [bestPicksOpen, setBestPicksOpen] = useState(false);
  const [favoritingCandKey, setFavoritingCandKey] = useState<string | null>(null);
  const [touchUpOpen, setTouchUpOpen] = useState(false);
  const [touchUpBusy, setTouchUpBusy] = useState(false);
  const [pickedIdsByShoot, setPickedIdsByShoot] = useState<Record<string, string[]>>({});
  const [recentCompareHint, setRecentCompareHint] = useState<{
    shootId: string;
    candidateId: string;
    label: string;
  } | null>(null);

  const defaultRealismSkillId = useMemo(
    () => resolveDefaultRealismSkillId(realismSkills),
    [realismSkills]
  );

  // 初始化默认去 AI 感摄影 Skill
  useEffect(() => {
    if (realismSkills.length === 0) return;
    setSelectedRealismSkillId((prev) => prev || defaultRealismSkillId);
  }, [realismSkills, defaultRealismSkillId]);

  // 加载用户灵感夹
  useEffect(() => {
    let cancelled = false;
    void api
      .listPhotoReferences()
      .then((res) => {
        if (!cancelled) setReferences(res.references || []);
      })
      .catch(() => {
        if (!cancelled) setReferences([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 点击外部收起「更多」下拉菜单
  useEffect(() => {
    if (!moreMenuOpen) {
      setConfirmDeleteCand(false);
      return;
    }
    const onDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [moreMenuOpen]);

  // 探测 Colab FLUX 二次实拍精修算力状态
  const refreshColabStatus = async (force = false) => {
    setCheckingColab(true);
    try {
      const res = await api.getColabPhotoRefinerStatus(force);
      setColabStatus(res.status);
      if (res.status.ready && !colabStrengthTouchedRef.current) {
        setColabRefinerStrength('standard');
      }
    } catch {
      setColabStatus(null);
    } finally {
      setCheckingColab(false);
    }
  };

  useEffect(() => {
    void refreshColabStatus(false);
  }, []);

  // 切换人物时对齐平台与默认比例，并加载已缓存的 Agent 企划
  useEffect(() => {
    if (!persona) return;
    const primary = persona.profile.ipStrategy?.primaryPlatforms?.[0];
    const matched =
      (primary && platforms.find((p) => p.id === primary)) ||
      platforms.find((p) => p.id === 'xiaohongshu') ||
      platforms[0];
    if (matched) {
      setSelectedPlatformId(matched.id);
      setAspectRatio(resolvePhotoShootPlatformDefaultRatio(matched));
    }
    setOutfitVariantId('');
    setSelectedCampaignIds([]);
    setExpandedCampaignId('');
    setEditedCampaignShots({});
    setPreviewShots([]);
    setPreviewSeriesTitle('');
    setPreviewSummary('');
    setActiveShootId('');
    setActiveCandidateId('');
    setQaPopoverOpen(false);
    setCompareMode(false);
    setLightboxOpen(false);
    setSocialPreviewOpen(false);
    setBestPicksOpen(false);
    setTouchUpOpen(false);
    setRecentCompareHint(null);
    setTweakBarOpen(false);
    setMoreMenuOpen(false);
    setConfirmDeleteCand(false);
    setSimilarSearchRequest(null);

    let cancelled = false;
    setLoadingCampaigns(true);
    void api
      .listPhotoCampaigns(persona.id)
      .then((res) => {
        if (!cancelled) setCampaigns(res.campaigns || []);
      })
      .catch(() => {
        if (!cancelled) setCampaigns([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingCampaigns(false);
      });
    return () => {
      cancelled = true;
    };
  }, [persona?.id, platforms]);

  const activeShoot = useMemo(() => {
    if (personaShoots.length === 0) return null;
    return personaShoots.find((s) => s.id === activeShootId) || personaShoots[0] || null;
  }, [personaShoots, activeShootId]);

  const activeCandidate = useMemo(() => {
    if (!activeShoot || activeShoot.candidates.length === 0) return null;
    return (
      activeShoot.candidates.find((c) => c.id === activeCandidateId) ||
      activeShoot.candidates.find((c) => c.id === activeShoot.selectedCandidateId) ||
      activeShoot.candidates[0] ||
      null
    );
  }, [activeShoot, activeCandidateId]);

  const activeCandidateIndex = useMemo(() => {
    if (!activeShoot || !activeCandidate) return 0;
    const idx = activeShoot.candidates.findIndex((c) => c.id === activeCandidate.id);
    return idx >= 0 ? idx : 0;
  }, [activeShoot, activeCandidate]);

  const parentCandidate = useMemo(() => {
    if (!activeShoot || !activeCandidate?.parentCandidateId) return null;
    return activeShoot.candidates.find((c) => c.id === activeCandidate.parentCandidateId) || null;
  }, [activeShoot, activeCandidate]);

  const activePickedIds = useMemo(() => {
    if (!activeShoot) return [];
    const raw = pickedIdsByShoot[activeShoot.id] || [];
    const valid = new Set(activeShoot.candidates.map((c) => c.id));
    return raw.filter((id) => valid.has(id));
  }, [activeShoot, pickedIdsByShoot]);

  const activePickedSet = useMemo(() => new Set(activePickedIds), [activePickedIds]);

  const totalBestPicksCount = useMemo(
    () =>
      personaShoots.reduce(
        (acc, sh) => acc + sh.candidates.filter((c) => Boolean(c.favorite)).length,
        0
      ),
    [personaShoots]
  );

  const socialPreviewCandidates = useMemo(() => {
    if (!activeShoot || activeShoot.candidates.length === 0) return [];
    if (activePickedIds.length > 0) {
      const byId = new Map(activeShoot.candidates.map((c) => [c.id, c]));
      const picked = activePickedIds
        .map((id) => byId.get(id))
        .filter((c): c is CandidateImage => Boolean(c));
      if (picked.length > 0) return picked.slice(0, 9);
    }
    return activeShoot.candidates.slice(0, 9);
  }, [activeShoot, activePickedIds]);

  // 切至无父原图照片时自动退出对比模式
  useEffect(() => {
    if (!parentCandidate && compareMode) {
      setCompareMode(false);
    }
  }, [parentCandidate, compareMode]);

  const hasAnyGenerating = useMemo(
    () => personaShoots.some((s) => s.generationStatus === 'generating'),
    [personaShoots]
  );
  const hasAnyPendingQa = useMemo(
    () =>
      personaShoots.some((s) =>
        s.candidates.some((c) => c.qaReview?.status === 'pending')
      ),
    [personaShoots]
  );

  // 监测当前选中组状态变化弹出完成提示
  const prevGenStatusRef = useRef<{ id?: string; status?: string }>({});
  useEffect(() => {
    const curId = activeShoot?.id;
    const curStatus = activeShoot?.generationStatus;
    if (
      prevGenStatusRef.current.id === curId &&
      prevGenStatusRef.current.status === 'generating' &&
      curStatus === 'ready'
    ) {
      onNotify(
        `已完成「${activeShoot?.title || '场景写真'}」共 ${activeShoot?.candidates.length || 1} 张差异化写真`
      );
      if (activeShoot?.candidates[0] && !activeCandidateId) {
        setActiveCandidateId(activeShoot.candidates[0].id);
      }
    } else if (
      prevGenStatusRef.current.id === curId &&
      prevGenStatusRef.current.status === 'generating' &&
      curStatus === 'error'
    ) {
      onNotify(activeShoot?.generationError || '场景写真生成失败，次数已自动退回');
    }
    prevGenStatusRef.current = { id: curId, status: curStatus };
  }, [
    activeShoot?.id,
    activeShoot?.generationStatus,
    activeShoot?.generationError,
    activeShoot?.candidates.length,
    activeShoot?.title,
    activeCandidateId,
    onNotify,
  ]);

  // 轮询进行中的拍摄任务与异步 QA
  useEffect(() => {
    if (!persona || (!hasAnyGenerating && !hasAnyPendingQa)) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.listPhotoShoots(persona.id);
        if (!cancelled && Array.isArray(res.shoots)) {
          onShootsUpserted(res.shoots);
        }
      } catch {
        // ignore transient poll errors
      }
    }, 2200);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [persona?.id, hasAnyGenerating, hasAnyPendingQa, onShootsUpserted]);

  // 全局 ⌘V 粘贴截图直接呼出「换我拍同款」弹层（若焦点在商品区则粘贴为商品图）
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      // 高阶弹层（精选墙 / 发前试发预览 / 放大镜）打开时忽略粘贴，避免把 QuickMimicModal 开在底层遮罩后面
      if (bestPicksOpen || socialPreviewOpen || lightboxOpen) return;

      let file: File | null = null;
      const items = e.clipboardData?.items;
      if (items) {
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            const candidate = item.getAsFile();
            if (candidate) {
              file = candidate;
              break;
            }
          }
        }
      }
      if (!file && e.clipboardData?.files?.length) {
        for (const f of Array.from(e.clipboardData.files)) {
          if (f.type.startsWith('image/')) {
            file = f;
            break;
          }
        }
      }
      if (!file) return;

      e.preventDefault();
      const activeEl = document.activeElement;
      const targetEl = e.target as Node | null;
      const isProductZone = Boolean(
        settingsDrawerOpen &&
          productPasteZoneRef.current &&
          ((activeEl && productPasteZoneRef.current.contains(activeEl)) ||
            (targetEl && productPasteZoneRef.current.contains(targetEl)))
      );
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (!dataUrl) return;
        if (isProductZone) {
          setProductImageUrl(dataUrl);
          onNotify('已粘贴同框商品 / 道具图');
        } else {
          const cleanName = file!.name
            ? file!.name.replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 48)
            : '剪贴板实拍参考图';
          setMimicTargets([
            {
              previewUrl: dataUrl,
              sourceUrl: dataUrl,
              isExternalRemote: false,
              title: cleanName || '剪贴板实拍参考图',
              sourceType: 'upload',
            },
          ]);
          onNotify('已粘贴截图，点击按钮即可换你的数字人拍同款');
        }
      };
      reader.readAsDataURL(file);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [onNotify, settingsDrawerOpen, bestPicksOpen, socialPreviewOpen, lightboxOpen]);

  if (!persona) {
    return (
      <main className="studio-stage ip-home">
        <div className="ip-empty-state">
          <h2 className="champagne-serif-title">先创建你的个人 IP</h2>
          <p className="champagne-sub">
            有了锁脸数字人后，即可在全屏真人实拍灵感流中点图即拍同款，或一键批量策划多场景写真。
          </p>
          <button type="button" className="btn-flat primary" onClick={onCreateIp}>
            <IconSparkles size={14} /> 新建个人 IP
          </button>
        </div>
      </main>
    );
  }

  const faceVariant = persona.variants.find(
    (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
  );
  const outfitVariants = persona.variants.filter(
    (v) => !v.isFaceLockMaster && Boolean(v.committedImageUrl || v.candidates[0]?.imageUrl)
  );

  // 判断用户是否在「拍摄偏好」中修改了穿搭/商品或非默认参数（用于右上角精致小圆点提醒）
  const activePlatform = platforms.find((p) => p.id === selectedPlatformId) || null;
  const expectedDefaultRatio = activePlatform
    ? resolvePhotoShootPlatformDefaultRatio(activePlatform)
    : DEFAULT_PHOTO_SHOOT_ASPECT_RATIO;
  const hasCustomPreferences = Boolean(
    outfitVariantId ||
      outfitNote.trim() ||
      productImageUrl ||
      aspectRatio !== expectedDefaultRatio ||
      (defaultRealismSkillId && selectedRealismSkillId && selectedRealismSkillId !== defaultRealismSkillId) ||
      !useGnm3dGuidance ||
      (colabStrengthTouchedRef.current && colabRefinerStrength !== 'off')
  );

  const handleClearOutfitAndProduct = () => {
    setOutfitVariantId('');
    setOutfitNote('');
    setProductImageUrl(undefined);
    setProductName('');
  };

  const handleSelectPlatform = (plat: IpPlatformCardPublic) => {
    if (selectedPlatformId === plat.id) {
      setSelectedPlatformId('');
      return;
    }
    setSelectedPlatformId(plat.id);
    setAspectRatio(resolvePhotoShootPlatformDefaultRatio(plat));
  };

  const handleProductFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => setProductImageUrl(String(reader.result || ''));
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleUploadLocalStyleRef = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const cleanName = file.name
        ? file.name.replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 48)
        : '本地实拍参考图';
      setMimicTargets([
        {
          previewUrl: dataUrl,
          sourceUrl: dataUrl,
          isExternalRemote: false,
          title: cleanName || '本地实拍参考图',
          sourceType: 'upload',
        },
      ]);
    };
    reader.readAsDataURL(file);
  };

  // ==================== 灵感夹收藏管理 ====================
  const unwrapProxyPreviewUrl = (rawUrl?: string): string => {
    const clean = (rawUrl || '').trim();
    if (!clean.startsWith('/api/photo-feed/proxy-image?')) return clean;
    try {
      const parsed = new URL(clean, window.location.origin);
      const inner = parsed.searchParams.get('url');
      return inner && /^https?:\/\//i.test(inner) ? inner.trim() : clean;
    } catch {
      return clean;
    }
  };

  const findSavedReference = (sourceUrl: string, previewUrl?: string): PhotoReferenceItem | null => {
    const unwrappedPreview = unwrapProxyPreviewUrl(previewUrl);
    return (
      references.find(
        (r) =>
          r.imageUrl === sourceUrl ||
          r.sourceUrl === sourceUrl ||
          (previewUrl && (r.imageUrl === previewUrl || r.sourceUrl === previewUrl)) ||
          (unwrappedPreview &&
            (r.imageUrl === unwrappedPreview || r.sourceUrl === unwrappedPreview))
      ) || null
    );
  };

  const handleToggleSaveFeedItem = async (item: RealPhotoFeedItem, channelId: string) => {
    if (savingFavorite) return;
    const existing = findSavedReference(item.sourceUrl, item.previewUrl);
    setSavingFavorite(true);
    try {
      if (existing) {
        await api.deletePhotoReference(existing.id);
        setReferences((prev) => prev.filter((r) => r.id !== existing.id));
        onNotify('已从我的灵感夹移除');
      } else if (item.sourceEngine === 'local') {
        const res = await api.savePhotoReference({
          title: item.title || item.topicLabel || '实拍灵感',
          imageUrl: item.sourceUrl,
          sourceType: 'lookbook',
          category: channelId || undefined,
        });
        setReferences((prev) => [res.reference, ...prev.filter((r) => r.id !== res.reference.id)]);
        onNotify('已收藏到「我的灵感夹」');
      } else {
        const fallbackUrls = Array.from(
          new Set(
            [item.fallbackUrl, item.previewUrl].filter(
              (u): u is string => Boolean(u && u.trim() && u !== item.sourceUrl)
            )
          )
        );
        const res = await api.importReferenceFromUrl({
          url: item.sourceUrl,
          fallbackUrl: item.fallbackUrl || fallbackUrls[0],
          fallbackUrls: fallbackUrls.length > 0 ? fallbackUrls : undefined,
          title: item.title || item.topicLabel || '全网真人实拍',
          saveToCollection: true,
          sourceType: 'web',
          category: channelId || undefined,
        });
        if (res.reference) {
          setReferences((prev) => [
            res.reference!,
            ...prev.filter((r) => r.id !== res.reference!.id),
          ]);
        }
        onNotify('已收藏到「我的灵感夹」');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新灵感夹失败');
    } finally {
      setSavingFavorite(false);
    }
  };

  const handleToggleSaveMimicTarget = async (target: MimicTargetPhoto) => {
    if (savingFavorite) return;
    const existing = findSavedReference(target.sourceUrl, target.previewUrl);
    setSavingFavorite(true);
    try {
      if (existing) {
        await api.deletePhotoReference(existing.id);
        setReferences((prev) => prev.filter((r) => r.id !== existing.id));
        onNotify('已从我的灵感夹移除');
      } else if (target.isExternalRemote) {
        const fallbackUrls = Array.from(
          new Set(
            [target.fallbackUrl, target.previewUrl].filter(
              (u): u is string => Boolean(u && u.trim() && u !== target.sourceUrl)
            )
          )
        );
        const res = await api.importReferenceFromUrl({
          url: target.sourceUrl,
          fallbackUrl: target.fallbackUrl || fallbackUrls[0],
          fallbackUrls: fallbackUrls.length > 0 ? fallbackUrls : undefined,
          title: target.title || '真人实拍灵感',
          saveToCollection: true,
          sourceType: target.sourceType || 'web',
          category: target.category,
          tags: target.tags,
        });
        if (res.reference) {
          setReferences((prev) => [
            res.reference!,
            ...prev.filter((r) => r.id !== res.reference!.id),
          ]);
        }
        onNotify('已收藏到「我的灵感夹」');
      } else {
        const res = await api.savePhotoReference({
          title: target.title || '实拍参考图',
          imageUrl: target.sourceUrl,
          sourceType: target.sourceType,
          sourceCredit: target.sourceCredit,
          category: target.category,
          tags: target.tags,
        });
        const saved = res.reference;
        setReferences((prev) => [saved, ...prev.filter((r) => r.id !== saved.id)]);
        // 粘贴/上传的 data:image/... 落盘后同步更新 mimicTargets，确保按钮立即切换为「★ 已收藏灵感」且不重复保存
        if (saved.imageUrl && target.sourceUrl.startsWith('data:image/')) {
          setMimicTargets((prev) =>
            prev.map((item) =>
              item.sourceUrl === target.sourceUrl
                ? {
                    ...item,
                    sourceUrl: saved.imageUrl,
                    previewUrl: saved.imageUrl,
                    isExternalRemote: false,
                  }
                : item
            )
          );
        }
        onNotify('已收藏到「我的灵感夹」');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '收藏灵感失败');
    } finally {
      setSavingFavorite(false);
    }
  };

  const handleDeleteReference = async (refItem: PhotoReferenceItem) => {
    try {
      await api.deletePhotoReference(refItem.id);
      setReferences((prev) => prev.filter((r) => r.id !== refItem.id));
      onNotify(`已移除灵感「${refItem.title}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '移除收藏失败');
    }
  };

  // ==================== 弹层 1：QuickMimicModal 一键拍同款 / 多图情绪板融合 ====================
  const handleShootFromQuickMimic = async (payload: {
    resolvedImageUrl: string;
    fallbackUrl?: string;
    extraResolvedImageUrls?: string[];
    title: string;
    tweakNote: string;
    shotCount: 2 | 4 | 6;
    storylineMode: boolean;
    plannedShots?: PhotoCampaignShotDraft[];
    seriesTitle?: string;
  }) => {
    if (busyLabel) return;
    const effectiveCount =
      payload.plannedShots && payload.plannedShots.length > 0
        ? Math.max(1, Math.min(6, payload.plannedShots.length))
        : payload.shotCount;
    const isMoodboardShoot = Boolean(
      payload.extraResolvedImageUrls && payload.extraResolvedImageUrls.length > 0
    );
    setBusyLabel(
      `正在启动「${payload.title}」（${effectiveCount} 张${
        payload.storylineMode
          ? '一日生活故事线'
          : isMoodboardShoot
            ? '情绪板融合写真'
            : '同款写真'
      }）…`
    );
    setQaPopoverOpen(false);
    try {
      const res = await api.createPhotoShoot({
        personaId: persona.id,
        campaignTitle: payload.seriesTitle || payload.title || undefined,
        platformId: selectedPlatformId || undefined,
        aspectRatio,
        outfitVariantId: outfitVariantId || undefined,
        outfitNote: outfitNote.trim() || undefined,
        customPromptNote: payload.tweakNote || undefined,
        plannedShots: payload.plannedShots,
        productImageUrl,
        productName: productName.trim() || undefined,
        styleReferenceImageUrl: payload.resolvedImageUrl,
        styleReferenceFallbackUrl: payload.fallbackUrl || undefined,
        extraStyleReferenceUrls: payload.extraResolvedImageUrls,
        styleReferenceMode,
        storylineMode: payload.storylineMode || undefined,
        realismSkillId: selectedRealismSkillId || undefined,
        colabRefinerStrength: colabRefinerStrength !== 'off' ? colabRefinerStrength : undefined,
        useGnm3dGuidance,
        batchCount: effectiveCount,
        async: true,
      });
      onShootUpserted(res.shoot);
      setActiveShootId(res.shoot.id);
      setActiveCandidateId('');
      setMimicTargets([]);
      if (isMoodboardShoot) {
        setMoodboardClearToken((t) => t + 1);
      }
      setWorkspaceView('darkroom');
      if (res.user) onAccountUpdated(res.user);
      onNotify(
        `已开始拍摄 ${effectiveCount} 张${
          payload.storylineMode
            ? '一日生活故事线'
            : isMoodboardShoot
              ? '情绪板融合'
              : '同款'
        }写真，成片将逐张实时刷出`
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '启动同款拍摄失败');
      throw err;
    } finally {
      setBusyLabel(null);
    }
  };

  const handleFindSimilarFromModal = (target: MimicTargetPhoto) => {
    setMimicTargets([]);
    setWorkspaceView('feed');
    setSimilarSearchRequest({
      id: Date.now(),
      target,
    });
  };

  // ==================== 弹层 2：自由写想法 + AI 企划操作 ====================
  const handlePreviewIdeaShots = async () => {
    if ((!ideaBrief.trim() && !selectedSceneId && !selectedIdeaPose) || splittingIdea) return;
    setSplittingIdea(true);
    try {
      const res = await api.previewPhotoIdeaShots({
        personaId: persona.id,
        ideaBrief: ideaBrief.trim(),
        sceneId: selectedSceneId || undefined,
        platformId: selectedPlatformId || undefined,
        aspectRatio,
        outfitNote: outfitNote.trim() || undefined,
        shotCount: candidStoryMode ? 4 : ideaShotCount,
        realismSkillId: selectedRealismSkillId || undefined,
        poseRefId: selectedIdeaPose?.id,
        poseRefImageUrl: selectedIdeaPose?.imageUrl,
        useGnm3dGuidance,
        candidStoryMode,
      });
      setPreviewSeriesTitle(res.preview.seriesTitle);
      setPreviewSummary(res.preview.directorSummary);
      setPreviewShots(res.preview.shots);
      onNotify(`已拆解出 ${res.preview.shots.length} 张差异化镜头思路，可微调后开拍`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '拆解多镜头思路失败');
    } finally {
      setSplittingIdea(false);
    }
  };

  const handleGenerateFromIdea = async () => {
    const hasIdea = Boolean(
      ideaBrief.trim() || selectedSceneId || selectedIdeaPose || previewShots.length > 0
    );
    if (!hasIdea || busyLabel) return;
    const effectiveCount =
      previewShots.length > 0
        ? Math.max(1, Math.min(6, previewShots.length))
        : candidStoryMode
          ? 4
          : ideaShotCount;
    setBusyLabel(
      candidStoryMode
        ? '正在启动 4 镜情绪递进连续抓拍…'
        : `正在启动 ${effectiveCount} 张差异化场景拍摄…`
    );
    setQaPopoverOpen(false);
    try {
      const res = await api.createPhotoShoot({
        personaId: persona.id,
        sceneId: selectedSceneId || undefined,
        campaignTitle: previewSeriesTitle.trim() || undefined,
        platformId: selectedPlatformId || undefined,
        aspectRatio,
        outfitVariantId: outfitVariantId || undefined,
        outfitNote: outfitNote.trim() || undefined,
        customPromptNote: ideaBrief.trim() || undefined,
        plannedShots: previewShots.length > 0 ? previewShots : undefined,
        productImageUrl,
        productName: productName.trim() || undefined,
        poseRefId: selectedIdeaPose?.id,
        poseRefImageUrl: selectedIdeaPose?.imageUrl,
        realismSkillId: selectedRealismSkillId || undefined,
        colabRefinerStrength: colabRefinerStrength !== 'off' ? colabRefinerStrength : undefined,
        useGnm3dGuidance,
        candidStoryMode,
        batchCount: effectiveCount,
        async: true,
      });
      onShootUpserted(res.shoot);
      setActiveShootId(res.shoot.id);
      setActiveCandidateId('');
      setFreeCreateOpen(false);
      setWorkspaceView('darkroom');
      if (res.user) onAccountUpdated(res.user);
      onNotify(`已启动 ${effectiveCount} 张多机位场景写真，完成后将逐张实时刷出`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '拍摄场景写真失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleGenerateCampaigns = async (replaceExisting = false) => {
    if (planningCampaigns) return;
    setPlanningCampaigns(true);
    try {
      const res = await api.generatePhotoCampaigns({
        personaId: persona.id,
        platformId: selectedPlatformId || undefined,
        directionHint: directionHint.trim() || undefined,
        campaignCount: 5,
        shotsPerCampaign: campaignShotsPerSet,
        replaceExisting,
      });
      setCampaigns((prev) =>
        replaceExisting ? res.campaigns : [...res.campaigns, ...prev].slice(0, 16)
      );
      setSelectedCampaignIds([]);
      setExpandedCampaignId(res.campaigns[0]?.id || '');
      onNotify(`Agent 已为「${persona.name}」策划 ${res.campaigns.length} 套不同背景与场景企划`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Agent 策划灵感失败，请稍后重试');
    } finally {
      setPlanningCampaigns(false);
    }
  };

  const getCampaignShots = (camp: PhotoCampaignIdea): PhotoCampaignShotDraft[] =>
    editedCampaignShots[camp.id] || camp.shots;

  const updateCampaignShotField = (
    camp: PhotoCampaignIdea,
    shotId: string,
    field: keyof PhotoCampaignShotDraft,
    value: string
  ) => {
    const list = getCampaignShots(camp).map((sh) =>
      sh.id === shotId ? { ...sh, [field]: value } : sh
    );
    setEditedCampaignShots((prev) => ({ ...prev, [camp.id]: list }));
  };

  const removeCampaignShot = (camp: PhotoCampaignIdea, shotId: string) => {
    const cur = getCampaignShots(camp);
    if (cur.length <= 1) return;
    setEditedCampaignShots((prev) => ({
      ...prev,
      [camp.id]: cur.filter((s) => s.id !== shotId),
    }));
  };

  const addCampaignShot = (camp: PhotoCampaignIdea) => {
    const cur = getCampaignShots(camp);
    if (cur.length >= 6) return;
    setEditedCampaignShots((prev) => ({
      ...prev,
      [camp.id]: [
        ...cur,
        {
          id: `shot-custom-${Date.now()}`,
          shotTitle: `加拍视角 ${cur.length + 1}`,
          shotType: '中景抓拍',
          sceneDetail: `${camp.sceneSetting}（切换新机位与自然光影角度）`,
          poseAndMood: '自然回眸或轻松互动微表情',
        },
      ],
    }));
  };

  const handleShootSingleCampaign = async (camp: PhotoCampaignIdea) => {
    if (busyLabel) return;
    const shots = getCampaignShots(camp);
    const count = Math.max(1, Math.min(6, shots.length || campaignShotsPerSet));
    setBusyLabel(`正在启动「${camp.title}」（${count} 张不同机位）…`);
    setQaPopoverOpen(false);
    try {
      const res = await api.createPhotoShoot({
        personaId: persona.id,
        campaignId: camp.id,
        campaignTitle: camp.title,
        sceneSetting: camp.sceneSetting,
        lightingMood: camp.lightingMood,
        platformId: selectedPlatformId || camp.platformId || undefined,
        aspectRatio: resolveCampaignShootAspectRatio(aspectRatio, camp.recommendedAspectRatio),
        outfitVariantId: outfitVariantId || undefined,
        outfitNote: outfitNote.trim() || camp.outfitSuggestion || undefined,
        plannedShots: shots,
        productImageUrl,
        productName: productName.trim() || undefined,
        realismSkillId: selectedRealismSkillId || undefined,
        colabRefinerStrength: colabRefinerStrength !== 'off' ? colabRefinerStrength : undefined,
        useGnm3dGuidance,
        batchCount: count,
        async: true,
      });
      onShootUpserted(res.shoot);
      setActiveShootId(res.shoot.id);
      setActiveCandidateId('');
      setCampaigns((prev) =>
        prev.map((c) => (c.id === camp.id ? { ...c, generatedShootId: res.shoot.id } : c))
      );
      setFreeCreateOpen(false);
      setWorkspaceView('darkroom');
      if (res.user) onAccountUpdated(res.user);
      onNotify(`已启动「${camp.title}」${count} 张差异化写真，完成后将逐张实时刷出`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '启动企划拍摄失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleBatchShootSelectedCampaigns = async () => {
    if (busyLabel || selectedCampaignIds.length === 0) return;
    const picked = campaigns.filter((c) => selectedCampaignIds.includes(c.id)).slice(0, 6);
    if (picked.length === 0) return;
    const totalShots = picked.length * batchShotsPerCampaign;
    if (totalShots > 16) {
      onNotify(`单次批量最多 16 张，当前共 ${totalShots} 张，请调低每套张数或减少勾选`);
      return;
    }

    setBusyLabel(`正在启动 ${picked.length} 套跨场景企划（共 ${totalShots} 张）…`);
    setQaPopoverOpen(false);
    try {
      const res = await api.startBatchCampaignShoots({
        personaId: persona.id,
        platformId: selectedPlatformId || undefined,
        outfitVariantId: outfitVariantId || undefined,
        productImageUrl,
        productName: productName.trim() || undefined,
        realismSkillId: selectedRealismSkillId || undefined,
        colabRefinerStrength: colabRefinerStrength !== 'off' ? colabRefinerStrength : undefined,
        useGnm3dGuidance,
        items: picked.map((c) => {
          const shots = getCampaignShots(c).slice(0, batchShotsPerCampaign);
          return {
            campaignId: c.id,
            campaignTitle: c.title,
            sceneSetting: c.sceneSetting,
            lightingMood: c.lightingMood,
            outfitNote: outfitNote.trim() || c.outfitSuggestion || undefined,
            aspectRatio: resolveCampaignShootAspectRatio(aspectRatio, c.recommendedAspectRatio),
            plannedShots: shots,
            shotCount: batchShotsPerCampaign,
          };
        }),
      });
      onShootsUpserted(res.shoots);
      if (res.shoots[0]) {
        setActiveShootId(res.shoots[0].id);
        setActiveCandidateId('');
      }
      const shootByCampId = new Map(
        res.shoots.filter((s) => s.campaignId).map((s) => [s.campaignId!, s.id])
      );
      setCampaigns((prev) =>
        prev.map((c) =>
          shootByCampId.has(c.id) ? { ...c, generatedShootId: shootByCampId.get(c.id) } : c
        )
      );
      setSelectedCampaignIds([]);
      setFreeCreateOpen(false);
      setWorkspaceView('darkroom');
      if (res.user) onAccountUpdated(res.user);
      onNotify(
        `已启动 ${res.shoots.length} 套不同场景批量拍摄（共 ${res.totalPlannedShots} 张），成片将逐张实时刷出`
      );
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '批量运营拍摄启动失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleLoadCampaignToIdea = (camp: PhotoCampaignIdea) => {
    setCandidStoryMode(false);
    setIdeaBrief(`${camp.title}：${camp.sceneSetting}（${camp.lightingMood}）`);
    setOutfitNote(camp.outfitSuggestion || '');
    setAspectRatio((prev) => resolveCampaignShootAspectRatio(prev, camp.recommendedAspectRatio));
    const shots = getCampaignShots(camp);
    setPreviewSeriesTitle(camp.title);
    setPreviewSummary(camp.hookReason);
    setPreviewShots(shots);
    setIdeaShotCount(shots.length >= 6 ? 6 : shots.length <= 2 ? 2 : 4);
    setSelectedSceneId('');
    onNotify(`已将「${camp.title}」带入一句话自由区，可自由改字或增删分镜`);
  };

  const handleDeleteCampaign = async (campaignId: string) => {
    try {
      await api.deletePhotoCampaign(campaignId);
      setCampaigns((prev) => prev.filter((c) => c.id !== campaignId));
      setSelectedCampaignIds((prev) => prev.filter((id) => id !== campaignId));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除企划失败');
    }
  };

  const toggleSelectCampaign = (id: string) => {
    setSelectedCampaignIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 6) {
        onNotify('单次最多勾选 6 套企划');
        return prev;
      }
      return [...prev, id];
    });
  };

  // ==================== 暗房成片与精修操作 ====================
  const handleCancelActiveShoot = async () => {
    if (!activeShoot || activeShoot.generationStatus !== 'generating' || cancellingShootId) return;
    setCancellingShootId(activeShoot.id);
    try {
      const res = await api.cancelPhotoShoot(activeShoot.id);
      onShootUpserted(res.shoot);
      if (res.user) onAccountUpdated(res.user);
      if (res.refundedCredits > 0) {
        onNotify(`已中止拍摄，未生成的 ${res.refundedCredits} 张额度已退回`);
      } else if (res.cancelled) {
        onNotify('已中止剩余拍摄，已生成成片已保留');
      } else {
        onNotify('当前拍摄已完成或已停止');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '中止拍摄失败，请稍后重试');
    } finally {
      setCancellingShootId(null);
    }
  };

  const handleSpinMoreFromShoot = async (
    shoot: IpPhotoShootEntity,
    opts?: { forceCandidStory?: boolean }
  ) => {
    if (busyLabel) return;
    setMoreMenuOpen(false);
    setBusyLabel(
      opts?.forceCandidStory
        ? '正在换侧颜与回眸角度重新续拍 4 张…'
        : '正在以同主题裂变 4 张全新视角…'
    );
    try {
      const res = await api.createPhotoShoot({
        personaId: persona.id,
        sceneId:
          shoot.sceneId && shoot.sceneId !== 'custom' && shoot.sceneId !== 'campaign'
            ? shoot.sceneId
            : undefined,
        campaignTitle: opts?.forceCandidStory
          ? `${shoot.sceneName} · 换角度续拍`
          : `${shoot.sceneName} · 续拍新视角`,
        platformId: shoot.platformId || selectedPlatformId || undefined,
        aspectRatio: shoot.aspectRatio,
        outfitVariantId: shoot.outfitVariantId || undefined,
        outfitNote: shoot.outfitNote || undefined,
        customPromptNote: `${shoot.customPromptNote || shoot.title}（请切换全新侧颜、回眸与微俯机位，避免重复正脸直视）`,
        productImageUrl: shoot.productImageUrl,
        productName: shoot.productName,
        styleReferenceImageUrl: shoot.styleReferenceImageUrl,
        extraStyleReferenceUrls: shoot.extraStyleReferenceUrls,
        styleReferenceMode: shoot.styleReferenceMode,
        storylineMode: shoot.storylineMode || undefined,
        realismSkillId: selectedRealismSkillId || shoot.realismSkillId || undefined,
        colabRefinerStrength:
          colabRefinerStrength !== 'off'
            ? colabRefinerStrength
            : shoot.colabRefinerStrength && shoot.colabRefinerStrength !== 'off'
              ? shoot.colabRefinerStrength
              : undefined,
        useGnm3dGuidance,
        candidStoryMode: opts?.forceCandidStory || shoot.candidStoryMode || undefined,
        batchCount: 4,
        async: true,
      });
      onShootUpserted(res.shoot);
      setActiveShootId(res.shoot.id);
      setActiveCandidateId('');
      setWorkspaceView('darkroom');
      if (res.user) onAccountUpdated(res.user);
      onNotify('已启动同主题 4 张全新视角拍摄，成片将逐张刷出');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '续拍新视角失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const togglePickCandidate = (candidateId: string) => {
    if (!activeShoot) return;
    const shootId = activeShoot.id;
    setPickedIdsByShoot((prev) => {
      const current = prev[shootId] || [];
      const next = current.includes(candidateId)
        ? current.filter((id) => id !== candidateId)
        : [...current, candidateId];
      return { ...prev, [shootId]: next };
    });
  };

  const handleSelectPassedCandidates = () => {
    if (!activeShoot) return;
    const passed = activeShoot.candidates
      .filter((c) => c.qaReview?.status === 'pass')
      .map((c) => c.id);
    if (passed.length === 0) {
      onNotify('当前组尚无标记「质检通过」的成片');
      return;
    }
    setPickedIdsByShoot((prev) => ({ ...prev, [activeShoot.id]: passed }));
    onNotify(`已入选 ${passed.length} 张质检通过成片`);
  };

  const handleSelectAllCandidates = () => {
    if (!activeShoot) return;
    setPickedIdsByShoot((prev) => ({
      ...prev,
      [activeShoot.id]: activeShoot.candidates.map((c) => c.id),
    }));
  };

  const handleClearPickedCandidates = () => {
    if (!activeShoot) return;
    setPickedIdsByShoot((prev) => ({ ...prev, [activeShoot.id]: [] }));
  };

  const handleDownloadZip = async () => {
    if (!activeShoot || activeShoot.candidates.length === 0 || zipPacking) return;
    setZipPacking(true);
    try {
      const targetIds = activePickedIds.length > 0 ? activePickedIds : undefined;
      const { blob, filename, count } = await buildPhotoShootZipArchive({
        shoot: activeShoot,
        personaName: persona.name,
        candidateIds: targetIds,
      });
      triggerBlobDownload(blob, filename);
      onNotify(`已打包下载 ${count} 张高清写真与拍摄清单（${filename}）`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'ZIP 打包下载失败');
    } finally {
      setZipPacking(false);
    }
  };

  const handleAdjustExpression = async (preset: PhotoExpressionTweakPresetId) => {
    if (!activeShoot || !activeCandidate || busyLabel) return;
    const label =
      EXPRESSION_TWEAK_OPTIONS.find((x) => x.id === preset)?.label || '微调神态';
    setTweakBarOpen(false);
    setQaPopoverOpen(false);
    setBusyLabel(`正在保留构图微调神态（${label}）…`);
    try {
      const res = await api.adjustPhotoShootCandidateExpression(
        activeShoot.id,
        activeCandidate.id,
        preset
      );
      onShootUpserted(res.shoot);
      setActiveCandidateId(res.adjustedCandidate.id);
      if (res.user) onAccountUpdated(res.user);
      onNotify(`神态微调完成（${label}），原图已保留在下方缩略条可随时对比`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '微调神态失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleSendShootToPost = async (overrideOrderedIds?: string[]) => {
    if (!activeShoot || activeShoot.candidates.length === 0 || sendingToPost) return;
    setSendingToPost(true);
    try {
      const ordered =
        overrideOrderedIds && overrideOrderedIds.length > 0
          ? overrideOrderedIds
          : activePickedIds.length > 0
            ? activePickedIds
            : undefined;
      await onSendToPost(activeShoot, ordered);
    } finally {
      setSendingToPost(false);
    }
  };

  const handleQaFix = async () => {
    if (!activeShoot || !activeCandidate || busyLabel) return;
    setQaPopoverOpen(false);
    setBusyLabel('按质检建议精准重修中…');
    try {
      const res = await api.applyPhotoShootQaFix(activeShoot.id, activeCandidate.id);
      onShootUpserted(res.shoot);
      setActiveCandidateId(res.fixedCandidate.id);
      setCompareMode(false);
      setRecentCompareHint({
        shootId: activeShoot.id,
        candidateId: res.fixedCandidate.id,
        label: '质检重修完成 · 原图已保留',
      });
      if (res.user) onAccountUpdated(res.user);
      onNotify('重修完成，已选中精修版，点击「对比原图」可拉杆查看变化');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '一键重修失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleTouchUpSubmit = async (instruction: string) => {
    if (!activeShoot || !activeCandidate || busyLabel || touchUpBusy) return;
    setQaPopoverOpen(false);
    setTouchUpBusy(true);
    setBusyLabel('正在按一句话指令定向微调…');
    try {
      const res = await api.applyPhotoShootQaFix(activeShoot.id, activeCandidate.id, instruction);
      onShootUpserted(res.shoot);
      setActiveCandidateId(res.fixedCandidate.id);
      setTouchUpOpen(false);
      setCompareMode(false);
      setRecentCompareHint({
        shootId: activeShoot.id,
        candidateId: res.fixedCandidate.id,
        label: '一句话微调完成 · 原图已保留',
      });
      if (res.user) onAccountUpdated(res.user);
      onNotify('微调完成，已自动选中新版，点「对比原图」可分屏拉杆对比');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '一句话定向微调失败');
    } finally {
      setTouchUpBusy(false);
      setBusyLabel(null);
    }
  };

  const handleRetryQa = async () => {
    if (!activeShoot || !activeCandidate) return;
    const candId = activeCandidate.id;
    if (retryingQaIds[candId] || activeCandidate.qaReview?.status === 'pending') return;
    setRetryingQaIds((prev) => ({ ...prev, [candId]: true }));
    try {
      const res = await api.retryPhotoShootCandidateQa(activeShoot.id, candId);
      onShootUpserted(res.shoot);
      setQaPopoverOpen(false);
      onNotify(res.deduped ? '视觉质检已在后台进行中…' : '已重新发起视觉质检（不消耗生图额度）');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '重新质检启动失败');
    } finally {
      setRetryingQaIds((prev) => {
        const next = { ...prev };
        delete next[candId];
        return next;
      });
    }
  };

  const handleColabRefineCandidate = async (
    overrideStrength?: Exclude<PhotoRealismRefinerStrength, 'off'>
  ) => {
    if (!activeShoot || !activeCandidate || busyLabel) return;
    setMoreMenuOpen(false);
    if (!colabStatus?.ready) {
      setSettingsDrawerOpen(true);
      onNotify(
        colabStatus?.online
          ? 'Colab FLUX 缺少所需模型，已打开「拍摄偏好」查看连接状态'
          : 'Colab FLUX 算力暂未连接，已为你打开「拍摄偏好」查看并刷新连接状态'
      );
      return;
    }
    const strength: Exclude<PhotoRealismRefinerStrength, 'off'> =
      overrideStrength || (colabRefinerStrength === 'off' ? 'standard' : colabRefinerStrength);
    const labelMap = { light: '轻度去塑料感', standard: '标准手机真拍', deep: '深度洗 AI 味' };
    setQaPopoverOpen(false);
    setBusyLabel(`Colab FLUX 正在二阶段重绘（${labelMap[strength]}）…`);
    try {
      const res = await api.refinePhotoShootCandidateRealism(
        activeShoot.id,
        activeCandidate.id,
        strength
      );
      onShootUpserted(res.shoot);
      setActiveCandidateId(res.refinedCandidate.id);
      setCompareMode(false);
      setRecentCompareHint({
        shootId: activeShoot.id,
        candidateId: res.refinedCandidate.id,
        label: 'FLUX 真拍洗 AI 完成 · 原图已保留',
      });
      const sec = res.refinedCandidate.realismRefiner?.elapsedMs
        ? `（${(res.refinedCandidate.realismRefiner.elapsedMs / 1000).toFixed(1)}s）`
        : '';
      onNotify(`Colab FLUX 真拍精修完成${sec}，点「对比原图」可分屏拉杆查看肤质变化`);
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Colab FLUX 精修失败，请确认 Colab ComfyUI 已启动'
      );
    } finally {
      setBusyLabel(null);
    }
  };

  const handleToggleShootStar = async (shoot: IpPhotoShootEntity) => {
    try {
      const res = await api.updatePhotoShoot(shoot.id, {
        starred: !shoot.starred,
      });
      onShootUpserted(res.shoot);
      onNotify(res.shoot.starred ? '已收藏到精选写真' : '已取消收藏');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleToggleCandidateFavorite = async (
    shootId: string,
    candidateId: string,
    nextFavorite: boolean
  ) => {
    const key = `${shootId}::${candidateId}`;
    if (favoritingCandKey === key) return;
    setFavoritingCandKey(key);
    try {
      const res = await api.updatePhotoShootCandidate(shootId, candidateId, {
        favorite: nextFavorite,
      });
      onShootUpserted(res.shoot);
      onNotify(nextFavorite ? '已收入「精选墙 ♥」' : '已移出精选墙');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新精选墙状态失败');
    } finally {
      setFavoritingCandKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleLocateBestPick = (shootId: string, candidateId: string) => {
    setActiveShootId(shootId);
    setActiveCandidateId(candidateId);
    setWorkspaceView('darkroom');
    setQaPopoverOpen(false);
    setCompareMode(false);
    setTouchUpOpen(false);
  };

  const handleUseBestPickAsReference = (item: {
    imageUrl: string;
    title: string;
    shootTitle: string;
  }) => {
    setBestPicksOpen(false);
    setMimicTargets([
      {
        previewUrl: item.imageUrl,
        sourceUrl: item.imageUrl,
        isExternalRemote: false,
        title: `${item.shootTitle} · ${item.title}`,
        sourceType: 'upload',
      },
    ]);
    onNotify('已将精选照片设为参考图，点击即可换同款氛围再拍一组');
  };

  const handleRenameShoot = async (shootId: string, nextTitle: string) => {
    try {
      const res = await api.updatePhotoShoot(shootId, { title: nextTitle });
      onShootUpserted(res.shoot);
      onNotify(`已重命名为「${res.shoot.title}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '重命名失败');
    }
  };

  const handleDeleteWholeShoot = async (shootId: string) => {
    try {
      await api.deletePhotoShoot(shootId);
      onShootDeleted(shootId);
      setPickedIdsByShoot((prev) => {
        if (!(shootId in prev)) return prev;
        const next = { ...prev };
        delete next[shootId];
        return next;
      });
      if (activeShoot?.id === shootId) {
        setActiveShootId('');
        setActiveCandidateId('');
        setCompareMode(false);
        setTouchUpOpen(false);
        setQaPopoverOpen(false);
      }
      onNotify('已删除整组写真');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除整组写真失败');
    }
  };

  const handleRefillShoot = (shoot: IpPhotoShootEntity) => {
    if (shoot.platformId) setSelectedPlatformId(shoot.platformId);
    if (shoot.aspectRatio) setAspectRatio(shoot.aspectRatio);
    setOutfitVariantId(shoot.outfitVariantId || '');
    setOutfitNote(shoot.outfitNote || '');
    setProductImageUrl(shoot.productImageUrl);
    setProductName(shoot.productName || '');

    if (shoot.styleReferenceImageUrl) {
      setStyleReferenceMode(shoot.styleReferenceMode || 'original');
      const refillItems: MimicTargetPhoto[] = [
        {
          previewUrl: shoot.styleReferenceImageUrl,
          sourceUrl: shoot.styleReferenceImageUrl,
          isExternalRemote: /^https?:\/\//i.test(shoot.styleReferenceImageUrl),
          title: shoot.title || '历史同款参考图',
          sourceType: 'upload',
          initialTweakNote: shoot.customPromptNote || '',
          initialStorylineMode: Boolean(shoot.storylineMode),
        },
        ...(shoot.extraStyleReferenceUrls || []).slice(0, 2).map((u, idx) => ({
          previewUrl: u,
          sourceUrl: u,
          isExternalRemote: /^https?:\/\//i.test(u),
          title: `情绪板参考 ${idx + 2}`,
          sourceType: 'upload' as const,
        })),
      ];
      setMimicTargets(refillItems);
      onNotify(`已载入「${shoot.title}」的参考图与设定，可直接再拍一组`);
    } else {
      setIdeaBrief(shoot.customPromptNote || shoot.title || '');
      setSelectedSceneId(
        shoot.sceneId && shoot.sceneId !== 'custom' && shoot.sceneId !== 'campaign'
          ? shoot.sceneId
          : ''
      );
      setPreviewShots([]);
      setPreviewSeriesTitle('');
      setPreviewSummary('');
      setFreeCreateInitialTab('idea');
      setFreeCreateOpen(true);
      onNotify(`已将「${shoot.title}」的拍摄想法回填，可直接调整后再拍`);
    }
  };

  const handleDeleteCandidate = async () => {
    if (!activeShoot || !activeCandidate) return;
    setMoreMenuOpen(false);
    try {
      if (activeShoot.candidates.length <= 1) {
        await handleDeleteWholeShoot(activeShoot.id);
      } else {
        const removedId = activeCandidate.id;
        const res = await api.deletePhotoShootCandidate(activeShoot.id, removedId);
        onShootUpserted(res.shoot);
        setPickedIdsByShoot((prev) => ({
          ...prev,
          [activeShoot.id]: (prev[activeShoot.id] || []).filter((id) => id !== removedId),
        }));
        setActiveCandidateId(res.shoot.candidates[0]?.id || '');
        setCompareMode(false);
        onNotify('已删除该张写真');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除失败');
    }
  };

  const qa = activeCandidate?.qaReview;
  const isActiveShootGenerating = activeShoot?.generationStatus === 'generating';
  const plannedCount = activeShoot?.plannedShotCount || activeShoot?.candidates.length || 1;
  const completedCount = activeShoot?.candidates.length || 0;
  const remainingSkeletons = isActiveShootGenerating
    ? Math.max(0, plannedCount - completedCount)
    : 0;
  const isPortraitRatio = aspectRatio === '3:4' || aspectRatio === '9:16';
  const activeCandPortrait =
    activeCandidate &&
    (activeCandidate.aspectRatio === '3:4' || activeCandidate.aspectRatio === '9:16');

  const primaryMimicTarget = mimicTargets[0] || null;
  const isMimicTargetSaved = Boolean(
    primaryMimicTarget &&
      findSavedReference(primaryMimicTarget.sourceUrl, primaryMimicTarget.previewUrl)
  );

  return (
    <main className="studio-stage photo-shoot-stage ps-v3-stage">
      {/* 顶栏：左（标题+切换IP+锁脸） · 中（核心双视角胶囊） · 右（精选墙+拍摄偏好+主题语言） */}
      <header className="stage-topbar ps-v3-topbar">
        <div className="stage-heading ps-v3-heading">
          <h1 className="stage-serif-title">场景写真工坊</h1>
          <PersonaSwitcher
            variant="pill"
            personas={personas}
            activePersona={persona}
            onSelectPersona={onSelectPersona}
            onCreatePersona={onCreateIp}
            testId="photo-shoot-persona-switcher"
          />
          {!faceVariant?.committedImageUrl && (
            <button
              type="button"
              className="micro-pill amber"
              style={{ cursor: 'pointer' }}
              onClick={onGoToFaceLock}
            >
              <IconLock size={11} /> 先去锁脸
            </button>
          )}
        </div>

        {/* 核心 2 视角切换胶囊 */}
        <nav className="ps-v3-view-switcher" aria-label="场景写真双视角切换">
          <button
            type="button"
            className={`ps-v3-view-pill ${workspaceView === 'feed' ? 'active' : ''}`}
            data-testid="photo-view-feed-btn"
            onClick={() => setWorkspaceView('feed')}
          >
            <IconSparkles size={13} />
            <span>找灵感拍同款</span>
          </button>
          <button
            type="button"
            className={`ps-v3-view-pill ${workspaceView === 'darkroom' ? 'active' : ''}`}
            data-testid="photo-view-darkroom-btn"
            onClick={() => setWorkspaceView('darkroom')}
          >
            <IconImagePlus size={13} />
            <span>我的成片</span>
            <span className="ps-v3-view-count">({personaShoots.length})</span>
            {hasAnyGenerating && (
              <span className="ps-v3-live-badge">
                <span className="ps-live-dot" /> 拍摄中
              </span>
            )}
          </button>
        </nav>

        <div className="topbar-tools ps-v3-topbar-right">
          <button
            type="button"
            className={`ps-best-picks-entry ${totalBestPicksCount > 0 ? 'has-picks' : ''}`}
            data-testid="open-best-picks-btn"
            title="打开当前 IP 跨组精选出片墙"
            onClick={() => setBestPicksOpen(true)}
          >
            <IconHeart size={13} filled={totalBestPicksCount > 0} />
            <span>精选墙</span>
            <span className="ps-best-picks-count">({totalBestPicksCount})</span>
          </button>

          <button
            type="button"
            className={`ps-v3-settings-btn ${settingsDrawerOpen ? 'active' : ''}`}
            data-testid="photo-settings-toggle"
            title="展开拍摄偏好（平台画幅、穿搭商品、去 AI 感、FLUX 洗 AI、3D 骨相增强）"
            onClick={() => setSettingsDrawerOpen(true)}
          >
            <IconSettings size={13} />
            <span>拍摄偏好</span>
            {hasCustomPreferences && <span className="ps-v3-settings-dot" aria-label="已自定义偏好" />}
          </button>

          <div className="white-pill-group">
            <button
              type="button"
              className="icon-pill-btn"
              title={theme === 'atelier-light' ? '暗色' : '亮色'}
              onClick={onToggleTheme}
            >
              <IconSunMoon />
            </button>
            <LanguageSwitcher />
          </div>
        </div>
      </header>

      {/* 主体：100% 整屏双视角切换 */}
      {workspaceView === 'feed' ? (
        <RealPhotoFeedView
          persona={persona}
          references={references}
          similarSearchRequest={similarSearchRequest}
          moodboardClearToken={moodboardClearToken}
          onSelectPhoto={(target) => setMimicTargets([target])}
          onOpenMoodboard={(targets) => setMimicTargets(targets.slice(0, 3))}
          onClearSimilarSearchRequest={() => setSimilarSearchRequest(null)}
          onToggleSaveFeedItem={handleToggleSaveFeedItem}
          onDeleteReference={handleDeleteReference}
          onUploadFile={handleUploadLocalStyleRef}
          onImportUrlReady={(target) => setMimicTargets([target])}
          onOpenFreeCreate={() => {
            setFreeCreateInitialTab('idea');
            setFreeCreateOpen(true);
          }}
          onNotify={onNotify}
        />
      ) : (
        <div className="ps-v3-darkroom-root" data-testid="photo-darkroom-view">
          {personaShoots.length === 0 ? (
            <div className="ps-v3-darkroom-empty">
              <div className="ps-v3-darkroom-empty-card">
                <div className="champagne-top-badge">
                  <span className="black-dot-icon">
                    <IconSparkles size={13} />
                  </span>
                  <span>我的成片暗房</span>
                </div>
                <h2 className="champagne-serif-title">
                  「{persona.name}」还没有写真成片
                </h2>
                <p className="champagne-sub">
                  先去全屏真人实拍灵感流逛一逛，看到喜欢的氛围与光影，点一下就能换上「{persona.name}」的五官拍出一整组大片。
                </p>
                <div className="ps-v3-darkroom-empty-actions">
                  <button
                    type="button"
                    className="btn-flat primary ps-v3-empty-cta"
                    onClick={() => setWorkspaceView('feed')}
                  >
                    <IconSparkles size={14} />
                    <span>去逛全网真人实拍灵感 →</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="ps-v3-darkroom-grid">
              {/* 左侧 280px 精致相册栏 */}
              <PhotoAlbumDrawer
                layout="sidebar"
                personaName={persona.name}
                shoots={personaShoots}
                platforms={platforms}
                activeShootId={activeShoot?.id || ''}
                hasAnyGenerating={hasAnyGenerating}
                onSelectShoot={(sh) => {
                  setActiveShootId(sh.id);
                  setActiveCandidateId(sh.selectedCandidateId || sh.candidates[0]?.id || '');
                  setQaPopoverOpen(false);
                  setCompareMode(false);
                  setTouchUpOpen(false);
                  setTweakBarOpen(false);
                  setMoreMenuOpen(false);
                }}
                onToggleStar={handleToggleShootStar}
                onRenameShoot={handleRenameShoot}
                onRefillShoot={handleRefillShoot}
                onDeleteShoot={handleDeleteWholeShoot}
              />

              {/* 右侧超大沉浸暗房主舞台 */}
              <section className="ps-v3-darkroom-stage">
                <div className="ps-preview-area ps-v3-preview-area">
                  <div
                    className={`ps-preview-frame ps-v3-preview-frame ${
                      activeCandidate
                        ? activeCandPortrait
                          ? 'portrait'
                          : 'landscape'
                        : isPortraitRatio
                          ? 'portrait'
                          : 'landscape'
                    } ${!activeCandidate ? 'empty-champagne' : ''} ${
                      activeCandidate && !compareMode ? 'clickable-zoom' : ''
                    }`}
                  >
                    {activeCandidate ? (
                      compareMode && parentCandidate ? (
                        <PhotoCompareSlider
                          beforeUrl={parentCandidate.imageUrl}
                          afterUrl={activeCandidate.imageUrl}
                          beforeLabel="原图"
                          afterLabel={
                            activeCandidate.realismRefiner
                              ? 'FLUX 真拍'
                              : activeCandidate.editScope === 'whole_image_constrained'
                                ? '微调版'
                                : '精修版'
                          }
                          alt={activeCandidate.shotTitle || activeShoot?.title || '场景写真'}
                        />
                      ) : (
                        <>
                          <img
                            src={activeCandidate.imageUrl}
                            alt={activeShoot?.title || '场景写真'}
                            onClick={() => setLightboxOpen(true)}
                          />
                          <button
                            type="button"
                            className="ps-zoom-hover-pill"
                            onClick={() => setLightboxOpen(true)}
                          >
                            <IconSearch size={12} />
                            <span>点击放大 1:1</span>
                          </button>
                        </>
                      )
                    ) : isActiveShootGenerating ? (
                      <div className="champagne-empty-inner" aria-hidden="true" />
                    ) : (
                      <div
                        className="champagne-empty-inner ps-v3-aborted-card"
                        data-testid="photo-shoot-aborted-state"
                      >
                        <div className="ps-v3-aborted-icon">
                          <IconAlert size={22} />
                        </div>
                        <h3 className="ps-v3-aborted-title">
                          {activeShoot?.generationStatus === 'error'
                            ? '本次拍摄已中止 / 未完成'
                            : '本次拍摄未生成成片'}
                        </h3>
                        <p className="champagne-sub ps-v3-aborted-desc">
                          {activeShoot?.generationError || '本次拍摄未生成成片'}
                        </p>
                        <div className="ps-v3-aborted-actions">
                          <button
                            type="button"
                            className="btn-flat primary"
                            onClick={() => setWorkspaceView('feed')}
                          >
                            <IconSparkles size={13} />
                            <span>去逛灵感再拍</span>
                          </button>
                          {activeShoot && (
                            <button
                              type="button"
                              className="btn-flat ps-v3-aborted-del-btn"
                              onClick={() => void handleDeleteWholeShoot(activeShoot.id)}
                            >
                              <IconTrash size={13} />
                              <span>删除此空记录</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {/* 右上角实时进度、中止拍摄、对比原图与 QA 徽章 */}
                    {activeShoot && (activeCandidate || isActiveShootGenerating) && (
                      <div className="corner-badges">
                        {isActiveShootGenerating && (
                          <>
                            <span className="micro-pill ps-live-pill">
                              <span className="ps-live-dot" />
                              正在拍摄 {completedCount} / {plannedCount} 张…
                            </span>
                            <button
                              type="button"
                              className="micro-pill ps-cancel-pill"
                              data-testid="photo-shoot-cancel-btn"
                              disabled={cancellingShootId === activeShoot.id}
                              title="中止尚未开始生成的剩余写真，并自动退回未生成额度"
                              onClick={() => void handleCancelActiveShoot()}
                            >
                              <IconClose size={11} />
                              {cancellingShootId === activeShoot.id ? '中止中…' : '中止拍摄'}
                            </button>
                          </>
                        )}
                        {parentCandidate && (
                          <button
                            type="button"
                            className={`micro-pill ps-compare-toggle-pill ${compareMode ? 'active' : ''}`}
                            data-testid="photo-compare-toggle-pill"
                            onClick={() => setCompareMode((v) => !v)}
                          >
                            <IconCompare size={11} />
                            <span>{compareMode ? '退出对比' : '对比原图'}</span>
                          </button>
                        )}
                        {activeCandidate && (
                          <span className="micro-pill">
                            {activeCandidate.shotTitle || activeShoot.sceneName} ·{' '}
                            {activeCandidate.aspectRatio}
                          </span>
                        )}
                        {activeShoot.storylineMode && (
                          <span className="micro-pill ps-storyline-badge-pill">故事线</span>
                        )}
                        {activeCandidate?.realismRefiner && (
                          <span className="micro-pill ps-colab-badge-pill">
                            ⚡ FLUX 真拍 · {activeCandidate.realismRefiner.denoise}
                          </span>
                        )}
                        {qa?.status === 'pending' && <span className="micro-pill">视觉质检中…</span>}
                        {qa?.status === 'pass' && (
                          <button
                            type="button"
                            className="micro-pill"
                            style={{ cursor: 'pointer' }}
                            onClick={() => setQaPopoverOpen((v) => !v)}
                          >
                            <span className="lime-check-box">
                              <IconCheck size={10} />
                            </span>
                            质检通过
                          </button>
                        )}
                        {qa?.status === 'warning' && (
                          <button
                            type="button"
                            className="micro-pill amber"
                            style={{ cursor: 'pointer' }}
                            onClick={() => setQaPopoverOpen((v) => !v)}
                          >
                            <IconAlert size={12} /> 发现可优化细节
                          </button>
                        )}
                        {qa?.status === 'error' && (
                          <button
                            type="button"
                            className="micro-pill ps-qa-error-pill"
                            data-testid="photo-qa-error-badge"
                            onClick={() => setQaPopoverOpen((v) => !v)}
                          >
                            <IconAlert size={12} /> 质检未完成
                          </button>
                        )}
                        {activeCandidate && !qa && (
                          <button
                            type="button"
                            className="micro-pill"
                            data-testid="photo-qa-unchecked-badge"
                            style={{ cursor: 'pointer', opacity: 0.85 }}
                            onClick={() => setQaPopoverOpen((v) => !v)}
                          >
                            未质检
                          </button>
                        )}
                      </div>
                    )}

                    {/* 刚完成微调/重修时的快捷对比浮条 */}
                    {recentCompareHint &&
                      activeShoot &&
                      activeCandidate &&
                      parentCandidate &&
                      !compareMode &&
                      recentCompareHint.shootId === activeShoot.id &&
                      recentCompareHint.candidateId === activeCandidate.id && (
                        <div className="ps-compare-toast" onClick={(e) => e.stopPropagation()}>
                          <span>{recentCompareHint.label}</span>
                          <button
                            type="button"
                            className="ps-compare-toast-btn"
                            onClick={() => {
                              setCompareMode(true);
                              setRecentCompareHint(null);
                            }}
                          >
                            <IconCompare size={11} /> 对比原图
                          </button>
                          <button
                            type="button"
                            className="ps-compare-toast-close"
                            aria-label="关闭提示"
                            onClick={() => setRecentCompareHint(null)}
                          >
                            <IconClose size={10} />
                          </button>
                        </div>
                      )}

                    {/* QA 详情与一键重修弹窗 */}
                    {qaPopoverOpen && activeShoot && activeCandidate && (
                      <div className="qa-popover" data-testid="photo-qa-popover">
                        {qa?.status === 'warning' ? (
                          <>
                            <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--amber)' }}>
                              {qa.summary}
                            </div>
                            {qa.issues.slice(0, 3).map((iss, idx) => (
                              <div key={idx} style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                                · {iss.region ? `【${iss.region}】` : ''}
                                {iss.evidence || iss.description}
                              </div>
                            ))}
                            <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                              {qa.hasAutoFix && (
                                <button
                                  type="button"
                                  className="btn-flat primary"
                                  style={{ height: 30, fontSize: 12 }}
                                  disabled={Boolean(busyLabel)}
                                  onClick={() => void handleQaFix()}
                                >
                                  <IconSparkles size={12} /> 一键按建议重修
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn-flat"
                                style={{ height: 30, fontSize: 12 }}
                                disabled={Boolean(retryingQaIds[activeCandidate.id])}
                                onClick={() => void handleRetryQa()}
                              >
                                {retryingQaIds[activeCandidate.id] ? '发起中…' : '重新质检'}
                              </button>
                            </div>
                          </>
                        ) : qa?.status === 'error' ? (
                          <>
                            <div style={{ fontSize: 12.5, fontWeight: 600, color: '#b43c38' }}>
                              质检未完成
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                              {qa.summary || '自动视觉质检未能完成，原图已保留且可正常下载使用。'}
                            </div>
                            {qa.retryable !== false && (
                              <button
                                type="button"
                                className="btn-flat"
                                data-testid="photo-qa-retry-btn"
                                style={{ height: 30, fontSize: 12, marginTop: 6 }}
                                disabled={Boolean(retryingQaIds[activeCandidate.id])}
                                onClick={() => void handleRetryQa()}
                              >
                                {retryingQaIds[activeCandidate.id]
                                  ? '正在重新质检…'
                                  : '重新质检（不扣费）'}
                              </button>
                            )}
                          </>
                        ) : qa?.status === 'pass' ? (
                          <>
                            <div
                              style={{
                                fontSize: 12.5,
                                fontWeight: 600,
                                color: 'var(--ink-primary)',
                              }}
                            >
                              {qa.summary || '场景写真质检通过'}
                            </div>
                            {activeCandidate.gnm3dPoseSummary?.summary && (
                              <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 4 }}>
                                3D 头姿体检：{activeCandidate.gnm3dPoseSummary.summary}
                              </div>
                            )}
                            <button
                              type="button"
                              className="btn-flat"
                              style={{ height: 28, fontSize: 11.5, marginTop: 6 }}
                              disabled={Boolean(retryingQaIds[activeCandidate.id])}
                              onClick={() => void handleRetryQa()}
                            >
                              {retryingQaIds[activeCandidate.id] ? '发起中…' : '重新质检'}
                            </button>
                          </>
                        ) : (
                          <>
                            <div
                              style={{
                                fontSize: 12.5,
                                fontWeight: 600,
                                color: 'var(--ink-primary)',
                              }}
                            >
                              未执行自动视觉质检
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                              该图片生成时未开启视觉质检，原图可正常查看和下载，也可手动补充质检。
                            </div>
                            <button
                              type="button"
                              className="btn-flat"
                              data-testid="photo-qa-retry-btn"
                              style={{ height: 30, fontSize: 12, marginTop: 6 }}
                              disabled={Boolean(retryingQaIds[activeCandidate.id])}
                              onClick={() => void handleRetryQa()}
                            >
                              {retryingQaIds[activeCandidate.id]
                                ? '正在质检…'
                                : '立即质检（不扣费）'}
                            </button>
                          </>
                        )}
                      </div>
                    )}

                    {/* 首张尚未出来或执行微调时的加载遮罩 */}
                    {((isActiveShootGenerating && !activeCandidate) || Boolean(busyLabel)) && (
                      <div className="artwork-generating-veil">
                        <div className="spinner-ring" />
                        <span>
                          {busyLabel ||
                            activeShoot?.directorSummary ||
                            `正在并发拍摄 ${plannedCount} 张差异化场景写真…`}
                        </span>
                        {isActiveShootGenerating && activeShoot && !busyLabel && (
                          <button
                            type="button"
                            className="btn-flat ps-veil-cancel-btn"
                            disabled={cancellingShootId === activeShoot.id}
                            onClick={() => void handleCancelActiveShoot()}
                          >
                            <IconClose size={12} />
                            {cancellingShootId === activeShoot.id
                              ? '正在中止拍摄…'
                              : '中止拍摄（退回未生成额度）'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 拍后 3D 导演防雷体检黄牌 */}
                  {activeShoot?.poseDiversityQa?.status === 'warning' &&
                    activeShoot.poseDiversityQa.isFrontalCloneRisk && (
                      <div
                        className="ps-pose-diversity-banner"
                        data-testid="photo-pose-diversity-warning"
                      >
                        <div className="ps-pose-diversity-text">
                          <IconAlert size={13} />
                          <span>{activeShoot.poseDiversityQa.summary}</span>
                        </div>
                        <button
                          type="button"
                          className="btn-flat"
                          style={{ height: 28, fontSize: 11.5, flexShrink: 0 }}
                          disabled={Boolean(busyLabel)}
                          onClick={() =>
                            void handleSpinMoreFromShoot(activeShoot, { forceCandidStory: true })
                          }
                        >
                          <IconSparkles size={11} /> 换角度续拍
                        </button>
                      </div>
                    )}

                  {/* 精简动作区（位于 Contact Sheet 上方：严守 3 个核心主按钮 + 轻巧辅助区 + 更多轻菜单，展开不遮挡挑片栏） */}
                  {activeShoot && activeCandidate && (
                    <div className="ps-v3-darkroom-dock">
                      {tweakBarOpen && (
                        <div className="ps-tweak-pill-bar" data-testid="photo-expression-tweak-bar">
                          <span className="ps-tweak-bar-label">保构图微调神态：</span>
                          {EXPRESSION_TWEAK_OPTIONS.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              className="ps-tweak-pill"
                              disabled={Boolean(busyLabel)}
                              onClick={() => void handleAdjustExpression(opt.id)}
                            >
                              {opt.label}
                            </button>
                          ))}
                          <button
                            type="button"
                            className="lb-icon-close"
                            title="收起微调胶囊"
                            onClick={() => setTweakBarOpen(false)}
                          >
                            <IconClose size={11} />
                          </button>
                        </div>
                      )}

                      <PhotoTouchUpPopover
                        open={touchUpOpen}
                        candidateLabel={
                          activeCandidate.shotTitle || activeShoot.sceneName || '当前成片'
                        }
                        busy={touchUpBusy}
                        onClose={() => setTouchUpOpen(false)}
                        onSubmit={handleTouchUpSubmit}
                      />

                      <div className="ps-v3-dock-rows">
                        {/* 核心 3 主按钮 */}
                        <div className="ps-v3-primary-actions">
                          <button
                            type="button"
                            className="btn-flat primary ps-v3-primary-cta"
                            disabled={Boolean(busyLabel) || sendingToPost}
                            onClick={() => void handleSendShootToPost()}
                          >
                            <IconSparkles size={13} />
                            {sendingToPost
                              ? '正在配爆款文案…'
                              : activePickedIds.length > 0
                                ? `带去图文工坊 (${activePickedIds.length}张)`
                                : `带去图文工坊 (${activeShoot.candidates.length}张)`}
                          </button>

                          <button
                            type="button"
                            className="btn-flat ps-v3-secondary-cta"
                            disabled={Boolean(busyLabel) || zipPacking}
                            onClick={() => void handleDownloadZip()}
                          >
                            <IconDownload size={13} />
                            {zipPacking
                              ? '打包中…'
                              : `打包下载 ZIP (${
                                  activePickedIds.length > 0
                                    ? activePickedIds.length
                                    : activeShoot.candidates.length
                                }张)`}
                          </button>

                          <button
                            type="button"
                            className="btn-flat ps-v3-secondary-cta"
                            data-testid="open-social-preview-btn"
                            onClick={() => setSocialPreviewOpen(true)}
                          >
                            <IconSmartphone size={13} />
                            <span>发前试发预览</span>
                          </button>
                        </div>

                        {/* 精简辅助区 + 「··· 更多 ▾」轻菜单 */}
                        <div className="ps-v3-aux-tools">
                          <button
                            type="button"
                            className={`ps-tool-btn accent ${touchUpOpen ? 'active' : ''}`}
                            disabled={Boolean(busyLabel)}
                            data-testid="photo-touchup-toggle-btn"
                            onClick={() => {
                              setQaPopoverOpen(false);
                              setTweakBarOpen(false);
                              setTouchUpOpen((v) => !v);
                            }}
                          >
                            <IconSparkles size={12} />
                            <span>微调这张</span>
                          </button>

                          <button
                            type="button"
                            className={`ps-tool-btn ${tweakBarOpen ? 'active' : ''}`}
                            data-testid="photo-expression-tweak-btn"
                            disabled={Boolean(busyLabel)}
                            onClick={() => {
                              setQaPopoverOpen(false);
                              setTouchUpOpen(false);
                              setTweakBarOpen((v) => !v);
                            }}
                          >
                            <span>微调神态</span>
                          </button>

                          <button
                            type="button"
                            className="ps-tool-btn"
                            onClick={() => setLightboxOpen(true)}
                          >
                            <IconSearch size={12} />
                            <span>放大</span>
                          </button>

                          {parentCandidate && (
                            <button
                              type="button"
                              className={`ps-tool-btn ${compareMode ? 'active' : ''}`}
                              onClick={() => setCompareMode((v) => !v)}
                            >
                              <IconCompare size={12} />
                              <span>{compareMode ? '退出对比' : '对比原图'}</span>
                            </button>
                          )}

                          <button
                            type="button"
                            className={`ps-tool-btn fav ${activeCandidate.favorite ? 'favorited' : ''}`}
                            data-testid="toggle-candidate-favorite-btn"
                            disabled={
                              favoritingCandKey === `${activeShoot.id}::${activeCandidate.id}`
                            }
                            onClick={() =>
                              void handleToggleCandidateFavorite(
                                activeShoot.id,
                                activeCandidate.id,
                                !activeCandidate.favorite
                              )
                            }
                          >
                            <IconHeart size={12} filled={Boolean(activeCandidate.favorite)} />
                            <span>{activeCandidate.favorite ? '已精选' : '入精选'}</span>
                          </button>

                          <div className="ps-v3-more-menu-wrap" ref={moreMenuRef}>
                            <button
                              type="button"
                              className={`ps-tool-btn ps-v3-more-trigger-btn ${moreMenuOpen ? 'active' : ''}`}
                              aria-expanded={moreMenuOpen}
                              data-testid="darkroom-more-menu-btn"
                              onClick={() => setMoreMenuOpen((v) => !v)}
                            >
                              <span>··· 更多</span>
                              <IconChevronDown size={11} />
                            </button>

                            {moreMenuOpen && (
                              <div className="ps-v3-more-dropdown" role="menu">
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="ps-v3-more-item"
                                  disabled={Boolean(busyLabel)}
                                  onClick={() => {
                                    setMoreMenuOpen(false);
                                    void onSendToVideo(activeShoot, activeCandidate);
                                  }}
                                >
                                  <IconFilm size={13} />
                                  <span>转动态视频</span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="ps-v3-more-item"
                                  disabled={Boolean(busyLabel)}
                                  onClick={() => void handleColabRefineCandidate()}
                                >
                                  <span
                                    className={`ps-tool-flux-dot ${
                                      colabStatus?.ready ? 'online' : 'offline'
                                    }`}
                                  />
                                  <span>
                                    {colabStatus?.ready
                                      ? 'Colab FLUX 真拍洗 AI'
                                      : 'Colab FLUX 真拍洗 AI（未连接）'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  role="menuitem"
                                  className="ps-v3-more-item"
                                  disabled={Boolean(busyLabel)}
                                  onClick={() => void handleSpinMoreFromShoot(activeShoot)}
                                >
                                  <IconImagePlus size={13} />
                                  <span>同主题再拍 4 张</span>
                                </button>
                                <a
                                  role="menuitem"
                                  className="ps-v3-more-item"
                                  href={activeCandidate.imageUrl}
                                  download={`${persona.name}-${activeShoot.sceneId}-${activeCandidate.id}.png`}
                                  onClick={() => setMoreMenuOpen(false)}
                                >
                                  <IconDownload size={13} />
                                  <span>下载当前单张</span>
                                </a>
                                <div className="ps-v3-more-sep" />
                                <button
                                  type="button"
                                  role="menuitem"
                                  className={`ps-v3-more-item danger ${
                                    confirmDeleteCand ? 'confirming' : ''
                                  }`}
                                  data-testid="darkroom-delete-candidate-btn"
                                  onClick={() => {
                                    if (!confirmDeleteCand) {
                                      setConfirmDeleteCand(true);
                                      return;
                                    }
                                    setConfirmDeleteCand(false);
                                    void handleDeleteCandidate();
                                  }}
                                >
                                  <IconTrash size={13} />
                                  <span>{confirmDeleteCand ? '确认删除这张？' : '删除当前张'}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Contact Sheet 满幅挑片缩略条 */}
                  {activeShoot && (activeShoot.candidates.length > 0 || remainingSkeletons > 0) && (
                    <div className="ps-contact-sheet" data-testid="photo-contact-sheet">
                      <div className="ps-contact-bar">
                        <div className="ps-contact-stats">
                          <strong>{activeShoot.title}</strong>
                          <span className="ps-contact-sep">·</span>
                          <span>共 {activeShoot.candidates.length} 张</span>
                          {activePickedIds.length > 0 && (
                            <>
                              <span className="ps-contact-sep">·</span>
                              <span className="ps-contact-picked-count">
                                已精选 {activePickedIds.length} 张
                              </span>
                            </>
                          )}
                        </div>
                        <div className="ps-contact-actions">
                          <button
                            type="button"
                            className="ps-contact-link"
                            onClick={handleSelectPassedCandidates}
                          >
                            全选质检通过
                          </button>
                          <button
                            type="button"
                            className="ps-contact-link"
                            onClick={handleSelectAllCandidates}
                          >
                            全选
                          </button>
                          {activePickedIds.length > 0 && (
                            <button
                              type="button"
                              className="ps-contact-link muted"
                              onClick={handleClearPickedCandidates}
                            >
                              清空勾选
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="quiet-filmstrip ps-filmstrip-darkroom">
                        {activeShoot.candidates.map((c, idx) => {
                          const selected = c.id === activeCandidate?.id;
                          const picked = activePickedSet.has(c.id);
                          const derivedTag = c.realismRefiner
                            ? 'FLUX'
                            : c.editScope === 'whole_image_constrained'
                              ? '微调'
                              : null;
                          return (
                            <div
                              key={c.id}
                              className={`film-chip ps-film-chip ${selected ? 'active' : ''} ${
                                picked ? 'picked' : ''
                              }`}
                            >
                              <button
                                type="button"
                                className="ps-film-select-btn"
                                title={c.shotTitle || `第 ${idx + 1} 张`}
                                onClick={() => {
                                  setActiveCandidateId(c.id);
                                  setQaPopoverOpen(false);
                                  void api
                                    .updatePhotoShoot(activeShoot.id, {
                                      selectedCandidateId: c.id,
                                    })
                                    .then((r) => onShootUpserted(r.shoot))
                                    .catch(() => {});
                                }}
                              >
                                <img src={c.imageUrl} alt={c.shotTitle || ''} />
                              </button>

                              <button
                                type="button"
                                className={`ps-film-check ${picked ? 'checked' : ''}`}
                                aria-label={picked ? '取消精选入选' : '勾选为精选入选'}
                                aria-pressed={picked}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  togglePickCandidate(c.id);
                                }}
                              >
                                {picked && <IconCheck size={9} />}
                              </button>

                              <button
                                type="button"
                                className={`ps-film-heart ${c.favorite ? 'favorited' : ''}`}
                                aria-label={c.favorite ? '移出精选墙' : '收入精选墙'}
                                aria-pressed={Boolean(c.favorite)}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleToggleCandidateFavorite(
                                    activeShoot.id,
                                    c.id,
                                    !c.favorite
                                  );
                                }}
                              >
                                <IconHeart size={9} filled={Boolean(c.favorite)} />
                              </button>

                              {derivedTag && (
                                <span
                                  className={`ps-film-derived-tag ${c.realismRefiner ? 'flux' : ''}`}
                                >
                                  {derivedTag}
                                </span>
                              )}

                              {c.qaReview?.status === 'pass' && (
                                <span
                                  className="film-dot ps-film-qa-dot"
                                  title="质检通过"
                                  style={{ background: 'var(--lime-check)' }}
                                />
                              )}
                              {c.qaReview?.status === 'warning' && (
                                <span
                                  className="film-dot ps-film-qa-dot"
                                  title="发现可优化细节"
                                  style={{ background: 'var(--amber)' }}
                                />
                              )}
                              {c.qaReview?.status === 'error' && (
                                <span
                                  className="film-dot ps-film-qa-dot"
                                  title="质检未完成"
                                  style={{ background: '#d9534f' }}
                                />
                              )}
                              {c.qaReview?.status === 'pending' && (
                                <span
                                  className="film-dot ps-film-qa-dot"
                                  title="视觉质检中"
                                  style={{ background: '#9aa0a6' }}
                                />
                              )}
                            </div>
                          );
                        })}
                        {Array.from({ length: remainingSkeletons }, (_, i) => (
                          <div
                            key={`skel-${i}`}
                            className="film-chip ps-film-skeleton"
                            title="正在拍摄中…"
                          >
                            <span className="ps-skel-pulse" />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      {/* 右侧滑出：拍摄偏好设置抽屉 */}
      <PhotoShootSettingsDrawer
        open={settingsDrawerOpen}
        persona={persona}
        platforms={platforms}
        realismSkills={realismSkills}
        outfitVariants={outfitVariants}
        selectedPlatformId={selectedPlatformId}
        aspectRatio={aspectRatio}
        selectedRealismSkillId={selectedRealismSkillId}
        colabStatus={colabStatus}
        checkingColab={checkingColab}
        colabRefinerStrength={colabRefinerStrength}
        useGnm3dGuidance={useGnm3dGuidance}
        outfitVariantId={outfitVariantId}
        outfitNote={outfitNote}
        productImageUrl={productImageUrl}
        productName={productName}
        busy={Boolean(busyLabel)}
        productPasteZoneRef={productPasteZoneRef}
        onClose={() => setSettingsDrawerOpen(false)}
        onSelectPlatform={handleSelectPlatform}
        onAspectRatioChange={setAspectRatio}
        onRealismSkillChange={setSelectedRealismSkillId}
        onRefreshColab={() => void refreshColabStatus(true)}
        onColabStrengthChange={(strength) => {
          colabStrengthTouchedRef.current = true;
          setColabRefinerStrength(strength);
        }}
        onToggleGnm3dGuidance={() => setUseGnm3dGuidance((v) => !v)}
        onOutfitVariantChange={setOutfitVariantId}
        onOutfitNoteChange={setOutfitNote}
        onProductFileChange={handleProductFileChange}
        onProductNameChange={setProductName}
        onClearProduct={() => {
          setProductImageUrl(undefined);
          setProductName('');
        }}
        onClearAllOutfitAndProduct={handleClearOutfitAndProduct}
        onNotify={onNotify}
      />

      {/* 极简 2 步直达弹层：点图 / 情绪板拼拍 → 1 按钮直接开拍 */}
      <QuickMimicModal
        open={mimicTargets.length > 0}
        targets={mimicTargets}
        persona={persona}
        aspectRatio={aspectRatio}
        selectedPlatformId={selectedPlatformId}
        selectedRealismSkillId={selectedRealismSkillId}
        useGnm3dGuidance={useGnm3dGuidance}
        fusionMode={styleReferenceMode}
        outfitVariants={outfitVariants}
        outfitVariantId={outfitVariantId}
        outfitNote={outfitNote}
        productImageUrl={productImageUrl}
        productName={productName}
        isSaved={isMimicTargetSaved}
        savingFavorite={savingFavorite}
        busy={Boolean(busyLabel)}
        onClose={() => setMimicTargets([])}
        onRemoveTarget={(sourceUrl) =>
          setMimicTargets((prev) => prev.filter((x) => x.sourceUrl !== sourceUrl))
        }
        onFindSimilarByImage={handleFindSimilarFromModal}
        onToggleFavorite={handleToggleSaveMimicTarget}
        onFusionModeChange={setStyleReferenceMode}
        onOutfitVariantChange={setOutfitVariantId}
        onOutfitNoteChange={setOutfitNote}
        onProductFileChange={handleProductFileChange}
        onProductNameChange={setProductName}
        onClearProduct={() => {
          setProductImageUrl(undefined);
          setProductName('');
        }}
        onShoot={handleShootFromQuickMimic}
        onNotify={onNotify}
      />

      {/* 轻量文字创作 / AI 批量企划弹层 */}
      <FreeCreateModal
        open={freeCreateOpen}
        initialTab={freeCreateInitialTab}
        persona={persona}
        scenes={scenes}
        aspectRatio={aspectRatio}
        personaShoots={personaShoots}
        ideaBrief={ideaBrief}
        ideaShotCount={ideaShotCount}
        selectedSceneId={selectedSceneId}
        selectedPose={selectedIdeaPose}
        candidStoryMode={candidStoryMode}
        previewSummary={previewSummary}
        previewShots={previewShots}
        splittingIdea={splittingIdea}
        campaigns={campaigns}
        loadingCampaigns={loadingCampaigns}
        planningCampaigns={planningCampaigns}
        directionHint={directionHint}
        campaignShotsPerSet={campaignShotsPerSet}
        selectedCampaignIds={selectedCampaignIds}
        batchShotsPerCampaign={batchShotsPerCampaign}
        expandedCampaignId={expandedCampaignId}
        editedCampaignShots={editedCampaignShots}
        busyLabel={busyLabel}
        onClose={() => setFreeCreateOpen(false)}
        onIdeaBriefChange={(v) => {
          setIdeaBrief(v);
          setPreviewShots([]);
          setPreviewSummary('');
          setPreviewSeriesTitle('');
        }}
        onIdeaShotCountChange={(n) => {
          setIdeaShotCount(n);
          setPreviewShots([]);
          setPreviewSummary('');
          setPreviewSeriesTitle('');
        }}
        onSelectedSceneIdChange={(id) => {
          setSelectedSceneId(id);
          setPreviewShots([]);
          setPreviewSummary('');
          setPreviewSeriesTitle('');
        }}
        onSelectedPoseChange={(pose) => {
          setSelectedIdeaPose(pose);
          setPreviewShots([]);
          setPreviewSummary('');
          setPreviewSeriesTitle('');
        }}
        onToggleCandidStoryMode={() => {
          setCandidStoryMode((v) => {
            const next = !v;
            if (next) setIdeaShotCount(4);
            return next;
          });
          setPreviewShots([]);
          setPreviewSummary('');
          setPreviewSeriesTitle('');
        }}
        onPreviewShotsChange={setPreviewShots}
        onClearPreviewShots={() => {
          setPreviewShots([]);
          setPreviewSummary('');
          setPreviewSeriesTitle('');
        }}
        onPreviewIdeaShots={handlePreviewIdeaShots}
        onGenerateFromIdea={handleGenerateFromIdea}
        onDirectionHintChange={setDirectionHint}
        onCampaignShotsPerSetChange={setCampaignShotsPerSet}
        onGenerateCampaigns={handleGenerateCampaigns}
        onToggleSelectCampaign={toggleSelectCampaign}
        onSelectTopCampaigns={setSelectedCampaignIds}
        onBatchShotsPerCampaignChange={setBatchShotsPerCampaign}
        onExpandedCampaignIdChange={setExpandedCampaignId}
        onUpdateCampaignShotField={updateCampaignShotField}
        onRemoveCampaignShot={removeCampaignShot}
        onAddCampaignShot={addCampaignShot}
        onDeleteCampaign={handleDeleteCampaign}
        onLoadCampaignToIdea={handleLoadCampaignToIdea}
        onViewLinkedShoot={(sh) => {
          setActiveShootId(sh.id);
          setActiveCandidateId(sh.selectedCandidateId || sh.candidates[0]?.id || '');
          setFreeCreateOpen(false);
          setWorkspaceView('darkroom');
        }}
        onShootSingleCampaign={handleShootSingleCampaign}
        onBatchShootSelectedCampaigns={handleBatchShootSelectedCampaigns}
      />

      {/* 全屏暗房 Lightbox 与 1:1 / 200% 细节放大镜 */}
      {activeShoot && activeShoot.candidates.length > 0 && (
        <PhotoLightboxModal
          open={lightboxOpen}
          candidates={activeShoot.candidates}
          activeIndex={activeCandidateIndex}
          shootTitle={activeShoot.title}
          personaName={persona.name}
          selectedIds={activePickedSet}
          onClose={() => setLightboxOpen(false)}
          onChangeIndex={(nextIdx) => {
            const nextCand = activeShoot.candidates[nextIdx];
            if (nextCand) setActiveCandidateId(nextCand.id);
          }}
          onToggleSelect={togglePickCandidate}
          onToggleFavorite={(candId) => {
            const target = activeShoot.candidates.find((c) => c.id === candId);
            if (target) {
              void handleToggleCandidateFavorite(activeShoot.id, candId, !target.favorite);
            }
          }}
        />
      )}

      {/* 发前真机试发预览 */}
      {activeShoot && socialPreviewCandidates.length > 0 && (
        <PhotoSocialPreviewModal
          open={socialPreviewOpen}
          shoot={activeShoot}
          personaName={persona.name}
          personaAvatarUrl={
            faceVariant?.committedImageUrl || faceVariant?.candidates[0]?.imageUrl
          }
          initialCandidates={socialPreviewCandidates}
          sendingToPost={sendingToPost}
          onClose={() => setSocialPreviewOpen(false)}
          onSendToPostStudio={(orderedIds) => handleSendShootToPost(orderedIds)}
          onNotify={onNotify}
        />
      )}

      {/* 跨组精选出片墙 */}
      <PhotoBestPicksModal
        open={bestPicksOpen}
        personaName={persona.name}
        shoots={personaShoots}
        onClose={() => setBestPicksOpen(false)}
        onToggleFavorite={handleToggleCandidateFavorite}
        onLocateCandidate={handleLocateBestPick}
        onUseAsStyleReference={handleUseBestPickAsReference}
        onNotify={onNotify}
      />
    </main>
  );
};
