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
  PhotoSceneCategory,
  PhotoSceneTemplatePublic,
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
  IconOutfit,
  IconPlus,
  IconSearch,
  IconSettings,
  IconSmartphone,
  IconSparkles,
  IconSunMoon,
  IconTrash,
  IconUpload,
} from './Icons.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';
import { LookbookPanel, type ActiveReferenceMeta } from './LookbookPanel.js';
import { PersonaGnmPackBadge } from './PersonaGnmPackBadge.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import { PhotoAlbumDrawer } from './PhotoAlbumDrawer.js';
import { PhotoBestPicksModal } from './PhotoBestPicksModal.js';
import { PhotoCompareSlider } from './PhotoCompareSlider.js';
import { PhotoLightboxModal } from './PhotoLightboxModal.js';
import { PhotoSocialPreviewModal } from './PhotoSocialPreviewModal.js';
import { PhotoTouchUpPopover } from './PhotoTouchUpPopover.js';
import {
  REALISM_SKILL_NONE_ID,
  RealismSkillPicker,
  resolveDefaultRealismSkillId,
} from './RealismSkillPicker.js';
import {
  DEFAULT_PHOTO_SHOOT_ASPECT_RATIO,
  PHOTO_SHOOT_RATIO_OPTIONS,
  resolveCampaignShootAspectRatio,
  resolvePhotoShootPlatformDefaultRatio,
} from '../utils/photoShootRatio.js';
import { buildPhotoShootZipArchive, triggerBlobDownload } from '../utils/zipPackBuilder.js';

const CATEGORY_TABS: Array<{ id: 'all' | PhotoSceneCategory; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'lifestyle', label: '生活' },
  { id: 'fashion', label: '街拍' },
  { id: 'workplace', label: '职场' },
  { id: 'commerce', label: '种草' },
  { id: 'outdoor', label: '户外' },
];

const SHOT_COUNT_OPTIONS = [2, 4, 6] as const;

const DIRECTION_HINTS = [
  '一周高频生活照组合',
  '松弛感城市漫游',
  '季节氛围穿搭大片',
  '周末咖啡与看展日常',
  '职场专业与干货封面',
  '居家清晨与微醺时刻',
];

const IDEA_STARTERS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: '东京涩谷·白天到蓝调街头漫游',
    prompt: '去东京涩谷和代官山街头逛一天，从白天拍到傍晚蓝调',
  },
  {
    label: '海边公路·日落咖啡露台胶片感',
    prompt: '周末去海边公路与咖啡露台放松，胶片日落氛围感',
  },
  {
    label: '雨后看展·独立书店与窗边手冲',
    prompt: '雨后美术馆看展、独立书店翻杂志与窗边手冲的文艺日常',
  },
  {
    label: '下班居家·做晚餐听黑胶吹晚风',
    prompt: '下班后的松弛居家生活：做晚餐、窗边听黑胶、阳台晚风',
  },
];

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

type StudioRailTab = 'lookbook' | 'idea' | 'campaigns';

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

  // 三合一创作 Tab（默认选中「灵感仿拍」首屏图墙）
  const [railTab, setRailTab] = useState<StudioRailTab>('lookbook');

  // 顶部「拍摄画质设置抽屉」折叠态 + 底部统一「穿搭与商品」折叠态
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false);
  const [outfitStripOpen, setOutfitStripOpen] = useState(false);

  // 共用参数
  const [selectedPlatformId, setSelectedPlatformId] = useState<string>('');
  const [selectedRealismSkillId, setSelectedRealismSkillId] = useState<string>('');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(DEFAULT_PHOTO_SHOOT_ASPECT_RATIO);
  const [outfitVariantId, setOutfitVariantId] = useState<string>('');
  const [outfitNote, setOutfitNote] = useState<string>('');
  const [activeRef, setActiveRef] = useState<ActiveReferenceMeta | null>(null);
  const [styleReferenceMode, setStyleReferenceMode] = useState<PhotoReferenceFusionMode>('original');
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

  const styleReferenceImageUrl = activeRef?.imageUrl;

  // 模式 1：灵感仿拍状态
  const [lookbookTweakNote, setLookbookTweakNote] = useState<string>('');
  const [lookbookShotCount, setLookbookShotCount] = useState<2 | 4 | 6>(4);
  const [lookbookPreviewSeriesTitle, setLookbookPreviewSeriesTitle] = useState('');
  const [lookbookPreviewSummary, setLookbookPreviewSummary] = useState('');
  const [lookbookPreviewShots, setLookbookPreviewShots] = useState<PhotoCampaignShotDraft[]>([]);
  const [splittingLookbook, setSplittingLookbook] = useState(false);

  // 模式 2：自由开拍状态
  const [ideaBrief, setIdeaBrief] = useState<string>('');
  const [ideaShotCount, setIdeaShotCount] = useState<2 | 4 | 6>(4);
  const [selectedSceneId, setSelectedSceneId] = useState<string>('');
  const [classicSeedOpen, setClassicSeedOpen] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<'all' | PhotoSceneCategory>('all');
  const [previewSeriesTitle, setPreviewSeriesTitle] = useState('');
  const [previewSummary, setPreviewSummary] = useState('');
  const [previewShots, setPreviewShots] = useState<PhotoCampaignShotDraft[]>([]);
  const [splittingIdea, setSplittingIdea] = useState(false);

  // 模式 3：AI 企划状态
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

  // 右侧画布与暗房状态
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

  // 自动初始化默认去 AI 感摄影 Skill（用户可随时切换或关闭对比）
  useEffect(() => {
    if (realismSkills.length === 0) return;
    setSelectedRealismSkillId((prev) => prev || resolveDefaultRealismSkillId(realismSkills));
  }, [realismSkills]);

  // 探测 Colab FLUX 二次实拍精修算力状态（就绪时自动默认开启 standard 档，未连接时保持关闭不阻塞）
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

  // 切换人物时，自动选中该 IP 主攻平台并加载已缓存的 Agent 企划（不自动消耗 LLM）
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
    setLookbookPreviewShots([]);
    setLookbookPreviewSeriesTitle('');
    setLookbookPreviewSummary('');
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

  // 当切换至没有父原图的照片时，自动退出对比滑杆
  useEffect(() => {
    if (!parentCandidate && compareMode) {
      setCompareMode(false);
    }
  }, [parentCandidate, compareMode]);

  // 检测当前 IP 是否有任意正在生成或等待异步 QA 的写真组（支持多企划并发实时刷出）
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

  // 监测当前选中组状态变化以弹出完成提示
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

  // 轮询所有进行中的拍摄任务（逐张实时刷出）与异步 QA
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

  // 支持 ⌘V 直接粘贴实拍氛围参考图（若焦点在商品区则粘贴为同框商品图）
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (!file) continue;
          const activeEl = document.activeElement;
          const isProductZone = Boolean(
            productPasteZoneRef.current &&
              activeEl &&
              productPasteZoneRef.current.contains(activeEl)
          );
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = String(reader.result || '');
            if (isProductZone) {
              setProductImageUrl(dataUrl);
              setOutfitStripOpen(true);
              onNotify('已粘贴同框商品 / 道具图');
            } else {
              setActiveRef({
                imageUrl: dataUrl,
                title: file.name ? file.name.replace(/\.[a-z0-9]{2,5}$/i, '') : '剪贴板实拍参考图',
                sourceType: 'upload',
              });
              setLookbookPreviewShots([]);
              onNotify('已粘贴实拍氛围参考图，正在 0 消耗拆解摄影基因…');
            }
          };
          reader.readAsDataURL(file);
          return;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [onNotify]);

  if (!persona) {
    return (
      <main className="studio-stage ip-home">
        <div className="ip-empty-state">
          <h2 className="champagne-serif-title">先创建你的个人 IP</h2>
          <p className="champagne-sub">
            有了锁脸数字人后，即可在视觉灵感图墙一键仿拍，或让 Agent 自动策划多场景生活照。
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
  const filteredScenes =
    categoryFilter === 'all' ? scenes : scenes.filter((s) => s.category === categoryFilter);

  const activePlatform = platforms.find((p) => p.id === selectedPlatformId) || null;
  const activeRealismSkill =
    selectedRealismSkillId === REALISM_SKILL_NONE_ID
      ? null
      : realismSkills.find((s) => s.id === selectedRealismSkillId) ||
        realismSkills.find((s) => s.isDefault) ||
        realismSkills[0] ||
        null;
  const showColabPresetPill = Boolean(colabStatus?.ready || colabRefinerStrength !== 'off');

  const activeOutfitVariant = outfitVariants.find((v) => v.id === outfitVariantId) || null;
  const hasOutfitOrProduct = Boolean(
    activeOutfitVariant || outfitNote.trim() || productImageUrl
  );
  const outfitSummaryParts = [
    activeOutfitVariant ? `衣橱·${activeOutfitVariant.variantLabel}` : null,
    outfitNote.trim() ? `穿搭·${outfitNote.trim()}` : null,
    productImageUrl ? `商品·${productName.trim() || '已附图'}` : null,
  ].filter(Boolean) as string[];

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

  const readFileAsStyleRef = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      const cleanName = file.name
        ? file.name.replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 48)
        : '本地实拍参考图';
      setActiveRef({
        imageUrl: String(reader.result || ''),
        title: cleanName || '本地实拍参考图',
        sourceType: 'upload',
      });
      setLookbookPreviewShots([]);
      onNotify('已载入实拍氛围参考图（借光影与质感结合数字人重构新图）');
    };
    reader.readAsDataURL(file);
  };

  const handleSelectLookbookRef = (
    meta: ActiveReferenceMeta,
    options?: { defaultFusionMode?: PhotoReferenceFusionMode }
  ) => {
    const changedImage = activeRef?.imageUrl !== meta.imageUrl;
    setActiveRef(meta);
    if (changedImage) {
      setLookbookPreviewShots([]);
      setLookbookPreviewSeriesTitle('');
      setLookbookPreviewSummary('');
      if (options?.defaultFusionMode) {
        setStyleReferenceMode(options.defaultFusionMode);
      }
    }
  };

  const handleClearActiveRef = () => {
    setActiveRef(null);
    setLookbookPreviewShots([]);
    setLookbookPreviewSeriesTitle('');
    setLookbookPreviewSummary('');
  };

  // ==================== 模式 1：灵感仿拍操作 ====================
  const handlePreviewLookbookShots = async () => {
    if (!activeRef || splittingLookbook) return;
    setSplittingLookbook(true);
    try {
      const effectiveIdea =
        lookbookTweakNote.trim() ||
        activeRef.lookbookItem?.sampleIdea ||
        `参照「${activeRef.title || '实拍参考图'}」的真实光影与氛围拍摄多机位写真`;
      const res = await api.previewPhotoIdeaShots({
        personaId: persona.id,
        ideaBrief: effectiveIdea,
        platformId: selectedPlatformId || undefined,
        aspectRatio,
        outfitNote: outfitNote.trim() || undefined,
        shotCount: lookbookShotCount,
        realismSkillId: selectedRealismSkillId || undefined,
        styleReferenceImageUrl: activeRef.imageUrl,
        styleReferenceMode,
        useGnm3dGuidance,
      });
      setLookbookPreviewSeriesTitle(res.preview.seriesTitle);
      setLookbookPreviewSummary(res.preview.directorSummary);
      setLookbookPreviewShots(res.preview.shots);
      onNotify(`已拆解 ${res.preview.shots.length} 镜仿拍分镜，可微调后一键全拍`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '拆解仿拍分镜失败');
    } finally {
      setSplittingLookbook(false);
    }
  };

  const handleGenerateFromLookbook = async () => {
    if (!activeRef || busyLabel) return;
    const effectiveCount =
      lookbookPreviewShots.length > 0
        ? Math.max(1, Math.min(6, lookbookPreviewShots.length))
        : lookbookShotCount;
    setBusyLabel(`正在按「${activeRef.title || '实拍参考'}」仿拍 ${effectiveCount} 张写真…`);
    setQaPopoverOpen(false);
    try {
      const res = await api.createPhotoShoot({
        personaId: persona.id,
        campaignTitle: lookbookPreviewSeriesTitle.trim() || activeRef.title || undefined,
        platformId: selectedPlatformId || undefined,
        aspectRatio,
        outfitVariantId: outfitVariantId || undefined,
        outfitNote: outfitNote.trim() || undefined,
        customPromptNote: lookbookTweakNote.trim() || undefined,
        plannedShots: lookbookPreviewShots.length > 0 ? lookbookPreviewShots : undefined,
        productImageUrl,
        productName: productName.trim() || undefined,
        styleReferenceImageUrl: activeRef.imageUrl,
        styleReferenceMode,
        realismSkillId: selectedRealismSkillId || undefined,
        colabRefinerStrength: colabRefinerStrength !== 'off' ? colabRefinerStrength : undefined,
        useGnm3dGuidance,
        batchCount: effectiveCount,
        async: true,
      });
      onShootUpserted(res.shoot);
      setActiveShootId(res.shoot.id);
      setActiveCandidateId('');
      if (res.user) onAccountUpdated(res.user);
      onNotify(`已启动 ${effectiveCount} 张实拍仿拍写真，完成后将逐张实时刷出`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '启动仿拍失败');
    } finally {
      setBusyLabel(null);
    }
  };

  // ==================== 模式 3：Agent 运营企划操作 ====================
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
        styleReferenceImageUrl,
        styleReferenceMode: styleReferenceImageUrl ? styleReferenceMode : undefined,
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
        styleReferenceImageUrl,
        styleReferenceMode: styleReferenceImageUrl ? styleReferenceMode : undefined,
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
    setRailTab('idea');
    setIdeaBrief(`${camp.title}：${camp.sceneSetting}（${camp.lightingMood}）`);
    setOutfitNote(camp.outfitSuggestion || '');
    setAspectRatio((prev) => resolveCampaignShootAspectRatio(prev, camp.recommendedAspectRatio));
    const shots = getCampaignShots(camp);
    setPreviewSeriesTitle(camp.title);
    setPreviewSummary(camp.hookReason);
    setPreviewShots(shots);
    setIdeaShotCount(shots.length >= 6 ? 6 : shots.length <= 2 ? 2 : 4);
    setSelectedSceneId('');
    onNotify(`已将「${camp.title}」带入自由开拍区，可自由改字或增删分镜`);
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
    setSelectedCampaignIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  // ==================== 模式 2：自由开拍操作 ====================
  const handlePreviewIdeaShots = async () => {
    if ((!ideaBrief.trim() && !selectedSceneId && !styleReferenceImageUrl) || splittingIdea) return;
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
        styleReferenceImageUrl,
        styleReferenceMode: styleReferenceImageUrl ? styleReferenceMode : undefined,
        useGnm3dGuidance,
        candidStoryMode,
      });
      setPreviewSeriesTitle(res.preview.seriesTitle);
      setPreviewSummary(res.preview.directorSummary);
      setPreviewShots(res.preview.shots);
      onNotify(`已裂变出 ${res.preview.shots.length} 张差异化镜头思路，可微调后一键全生`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '拆解多镜头思路失败');
    } finally {
      setSplittingIdea(false);
    }
  };

  const handleGenerateFromIdea = async () => {
    const hasIdea = Boolean(
      ideaBrief.trim() || selectedSceneId || previewShots.length > 0 || styleReferenceImageUrl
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
        styleReferenceImageUrl,
        styleReferenceMode: styleReferenceImageUrl ? styleReferenceMode : undefined,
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

  // ==================== 右侧成片与中止操作 ====================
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
        styleReferenceMode: shoot.styleReferenceMode,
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

  // ==================== 挑片师精选与打包交付 ====================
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
    const allIds = activeShoot.candidates.map((c) => c.id);
    setPickedIdsByShoot((prev) => ({ ...prev, [activeShoot.id]: allIds }));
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
      onNotify(nextFavorite ? '已收入「跨组精选墙 ♥」' : '已移出跨组精选墙');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新精选墙状态失败');
    } finally {
      setFavoritingCandKey((cur) => (cur === key ? null : cur));
    }
  };

  const handleLocateBestPick = (shootId: string, candidateId: string) => {
    setActiveShootId(shootId);
    setActiveCandidateId(candidateId);
    setQaPopoverOpen(false);
    setCompareMode(false);
    setTouchUpOpen(false);
  };

  const handleUseBestPickAsReference = (item: {
    imageUrl: string;
    title: string;
    shootTitle: string;
  }) => {
    setActiveRef({
      imageUrl: item.imageUrl,
      title: `${item.shootTitle} · ${item.title}`,
      sourceType: 'upload',
    });
    setLookbookPreviewShots([]);
    setLookbookPreviewSeriesTitle('');
    setLookbookPreviewSummary('');
    setRailTab('lookbook');
    onNotify('已将历史精选设为仿拍氛围参考图，正在 0 消耗拆解摄影基因…');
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
    if (shoot.outfitVariantId || shoot.outfitNote || shoot.productImageUrl) {
      setOutfitStripOpen(true);
    }

    if (shoot.styleReferenceImageUrl) {
      setActiveRef({
        imageUrl: shoot.styleReferenceImageUrl,
        title: shoot.title || '历史仿拍参考图',
        sourceType: 'upload',
      });
      setStyleReferenceMode(shoot.styleReferenceMode || 'original');
      setLookbookTweakNote(shoot.customPromptNote || '');
      setLookbookPreviewShots([]);
      setLookbookPreviewSeriesTitle('');
      setLookbookPreviewSummary('');
      setRailTab('lookbook');
    } else {
      setActiveRef(null);
      setIdeaBrief(shoot.customPromptNote || shoot.title || '');
      setSelectedSceneId(
        shoot.sceneId && shoot.sceneId !== 'custom' && shoot.sceneId !== 'campaign'
          ? shoot.sceneId
          : ''
      );
      setPreviewShots([]);
      setPreviewSeriesTitle('');
      setPreviewSummary('');
      setRailTab('idea');
    }

    onNotify(`已将「${shoot.title}」的拍摄设定回填到左侧，可直接调整后再拍`);
  };

  const handleDeleteCandidate = async () => {
    if (!activeShoot || !activeCandidate) return;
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

  const selectedBatchTotal = selectedCampaignIds.length * batchShotsPerCampaign;

  return (
    <main className="studio-stage photo-shoot-stage">
      <header className="stage-topbar">
        <div className="stage-heading">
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
              <IconLock size={11} /> 建议先去锁脸（保持长相一致）
            </button>
          )}
        </div>
        <div className="topbar-tools">
          <button
            type="button"
            className={`ps-best-picks-entry ${totalBestPicksCount > 0 ? 'has-picks' : ''}`}
            data-testid="open-best-picks-btn"
            title="打开当前 IP 跨组精选出片墙（混搭打包或一键设为仿拍氛围参考）"
            onClick={() => setBestPicksOpen(true)}
          >
            <IconHeart size={13} filled={totalBestPicksCount > 0} />
            <span>跨组精选墙</span>
            <span className="ps-best-picks-count">({totalBestPicksCount})</span>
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

      <div className="ps-workspace-grid">
        {/* 左侧：超紧凑配置条 + 三合一创作工作台 + 统一穿搭商品条 + 底部操作栏 */}
        <section className="ps-control-rail">
          {/* 1. 顶部超紧凑「拍摄配置胶囊条」 */}
          <div className={`ps-preset-bar ${settingsDrawerOpen ? 'open' : ''}`}>
            <div className="ps-preset-pills">
              <button
                type="button"
                className="ps-preset-pill"
                title="点击展开修改目标平台与画幅比例"
                onClick={() => setSettingsDrawerOpen((v) => !v)}
              >
                <span>{activePlatform?.shortLabel || '通用平台'}</span>
                <span className="ps-preset-sep">·</span>
                <span className="ps-preset-mono">{aspectRatio}</span>
              </button>

              <button
                type="button"
                className="ps-preset-pill"
                title={
                  activeRealismSkill
                    ? `去 AI 感摄影包：${activeRealismSkill.name}`
                    : '去 AI 感规则已关闭（原生对比）'
                }
                onClick={() => setSettingsDrawerOpen((v) => !v)}
              >
                <span>{activeRealismSkill ? activeRealismSkill.shortLabel : '去AI关'}</span>
              </button>

              {showColabPresetPill && (
                <button
                  type="button"
                  className={`ps-preset-pill flux ${colabStatus?.ready ? 'ready' : 'pending'}`}
                  title={
                    colabStatus?.ready
                      ? `Colab FLUX 二阶段真拍重绘已就绪（当前档位：${colabRefinerStrength}）`
                      : '已选择 FLUX 真拍重绘，当前 Colab 未在线'
                  }
                  onClick={() => setSettingsDrawerOpen((v) => !v)}
                >
                  <span className="ps-preset-flux-dot" />
                  <span>FLUX</span>
                </button>
              )}
            </div>

            <button
              type="button"
              className={`ps-preset-toggle ${settingsDrawerOpen ? 'active' : ''}`}
              aria-expanded={settingsDrawerOpen}
              data-testid="photo-settings-toggle"
              onClick={() => setSettingsDrawerOpen((v) => !v)}
            >
              <IconSettings size={12} />
              <span>{settingsDrawerOpen ? '收起' : '设置'}</span>
              <IconChevronDown
                size={11}
                className={`ps-preset-chevron ${settingsDrawerOpen ? 'rotated' : ''}`}
              />
            </button>
          </div>

          {/* 可展开「拍摄画质设置抽屉」（全 3 个 Tab 共享，不再挤占首屏） */}
          {settingsDrawerOpen && (
            <div className="ps-settings-drawer" data-testid="photo-settings-drawer">
              <div className="ps-drawer-section">
                <div className="ps-card-head">
                  <span className="ps-card-title">目标平台与画幅</span>
                  <span className="ps-ratio-badge">{aspectRatio}</span>
                </div>
                <div className="ps-chip-group">
                  {platforms.map((plat) => {
                    const active = selectedPlatformId === plat.id;
                    const isPrimary = persona.profile.ipStrategy?.primaryPlatforms?.includes(
                      plat.id
                    );
                    return (
                      <button
                        key={plat.id}
                        type="button"
                        className={`option-pill ${active ? 'active' : ''}`}
                        title={plat.tagline}
                        onClick={() => handleSelectPlatform(plat)}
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
                      onClick={() => setAspectRatio(r.id)}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ps-drawer-section">
                <RealismSkillPicker
                  skills={realismSkills}
                  finishScope="photo-shoot"
                  value={selectedRealismSkillId}
                  onChange={setSelectedRealismSkillId}
                  disabled={Boolean(busyLabel)}
                />
              </div>

              <div className="ps-drawer-section">
                <div
                  className={`ps-card ps-colab-refiner-card ${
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
                        onClick={() => void refreshColabStatus(true)}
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
                        {
                          id: 'standard',
                          label: '标准真拍',
                          tip: 'denoise 0.36 · 推荐手机真拍质感',
                        },
                        {
                          id: 'deep',
                          label: '深度洗AI',
                          tip: 'denoise 0.44 · 强力重构皮肤与光影',
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`ps-mini-pill ${colabRefinerStrength === opt.id ? 'active' : ''}`}
                        title={opt.tip}
                        disabled={Boolean(busyLabel)}
                        onClick={() => {
                          colabStrengthTouchedRef.current = true;
                          setColabRefinerStrength(opt.id);
                        }}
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
                            colabStatus.presets.find((p) => p.id === colabRefinerStrength)
                              ?.tagline || '洗掉塑料感，保住五官与构图'
                          }）`
                        : '已选二阶段精修，但当前 Colab 未在线（拍摄时将自动保留一阶段成片，上线后可点右侧按钮补洗）'}
                  </div>
                </div>
              </div>

              <div className="ps-drawer-section">
                <div className={`ps-card ps-gnm-setting-card ${useGnm3dGuidance ? 'active' : ''}`}>
                  <div className="ps-card-head">
                    <span className="ps-card-title">3D 骨相稳定增强</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <PersonaGnmPackBadge persona={persona} compact onNotify={onNotify} />
                      <button
                        type="button"
                        className={`ps-mini-pill ${useGnm3dGuidance ? 'active' : ''}`}
                        data-testid="photo-gnm-3d-toggle"
                        disabled={Boolean(busyLabel)}
                        onClick={() => setUseGnm3dGuidance((v) => !v)}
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
                </div>
              </div>
            </div>
          )}

          {/* 2. 三合一创作 Tab（默认选中「灵感仿拍」） */}
          <div className="ps-mode-tabs ps-mode-tabs-3">
            <button
              type="button"
              className={`ps-mode-tab ${railTab === 'lookbook' ? 'active' : ''}`}
              onClick={() => setRailTab('lookbook')}
            >
              <IconImagePlus size={13} />
              <span>灵感仿拍</span>
            </button>
            <button
              type="button"
              className={`ps-mode-tab ${railTab === 'idea' ? 'active' : ''}`}
              onClick={() => setRailTab('idea')}
            >
              <IconSparkles size={13} />
              <span>自由开拍</span>
            </button>
            <button
              type="button"
              className={`ps-mode-tab ${railTab === 'campaigns' ? 'active' : ''}`}
              onClick={() => setRailTab('campaigns')}
            >
              <IconFilm size={13} />
              <span>AI 企划</span>
              {campaigns.length > 0 && <span className="ps-tab-count">{campaigns.length}</span>}
            </button>
          </div>

          {/* 3. 主创作滚动区 */}
          <div className="ps-control-scroll">
            {railTab === 'lookbook' ? (
              <LookbookPanel
                activeRef={activeRef}
                fusionMode={styleReferenceMode}
                tweakNote={lookbookTweakNote}
                disabled={Boolean(busyLabel)}
                previewSummary={lookbookPreviewSummary}
                previewShots={lookbookPreviewShots}
                onSelectRef={handleSelectLookbookRef}
                onClearRef={handleClearActiveRef}
                onFusionModeChange={setStyleReferenceMode}
                onTweakNoteChange={(note) => {
                  setLookbookTweakNote(note);
                  if (lookbookPreviewShots.length > 0) setLookbookPreviewShots([]);
                }}
                onPreviewShotsChange={setLookbookPreviewShots}
                onClearPreviewShots={() => {
                  setLookbookPreviewShots([]);
                  setLookbookPreviewSummary('');
                  setLookbookPreviewSeriesTitle('');
                }}
                onUploadFile={readFileAsStyleRef}
                onNotify={onNotify}
              />
            ) : railTab === 'idea' ? (
              <>
                {/* 若已挂载仿拍参考图，顶部显式展示紧凑状态条，杜绝隐性串扰 */}
                {activeRef && (
                  <div className="ps-mounted-ref-bar">
                    <img
                      src={activeRef.imageUrl}
                      alt={activeRef.title}
                      className="ps-mounted-ref-thumb"
                    />
                    <div className="ps-mounted-ref-text">
                      <span className="ps-mounted-ref-label">已挂载仿拍参考图</span>
                      <span className="ps-mounted-ref-title">
                        {activeRef.title} ·{' '}
                        {styleReferenceMode === 'close_vibe' ? '贴近氛围' : '原创重构'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="wizard-link-btn"
                      onClick={() => setRailTab('lookbook')}
                    >
                      调整
                    </button>
                    <button
                      type="button"
                      className="lb-icon-close"
                      title="移除参考图"
                      onClick={handleClearActiveRef}
                    >
                      <IconClose size={11} />
                    </button>
                  </div>
                )}

                {/* 自由想法输入 */}
                <div className="ps-card">
                  <div className="ps-card-head">
                    <span className="ps-card-title">输入任何拍摄想法，AI 裂变多张大片</span>
                    <button
                      type="button"
                      className={`ps-mini-pill ${candidStoryMode ? 'active' : ''}`}
                      data-testid="photo-candid-story-toggle"
                      title="4 镜情绪递进：低头专注 → 抬头察觉 → 自然笑场 → 侧颜收尾，强活人感抓拍"
                      onClick={() => {
                        setCandidStoryMode((v) => {
                          const next = !v;
                          if (next) setIdeaShotCount(4);
                          return next;
                        });
                        if (previewShots.length > 0) setPreviewShots([]);
                      }}
                    >
                      {candidStoryMode ? '✓ 连续抓拍 4 镜微剧情' : '连续抓拍 · 4 镜微剧情'}
                    </button>
                  </div>
                  <textarea
                    className="studio-textarea"
                    rows={3}
                    value={ideaBrief}
                    maxLength={400}
                    onChange={(e) => {
                      setIdeaBrief(e.target.value);
                      if (previewShots.length > 0) setPreviewShots([]);
                    }}
                    placeholder="例如：去东京涩谷街头逛一天、秋天穿风衣的松弛周末、带这款防晒霜去海边实测…只需一句话，Agent 会自动拆成多张不同背景、景别与动作的组图！"
                  />
                  <div className="ps-hint-chips">
                    {IDEA_STARTERS.map((st) => (
                      <button
                        key={st.label}
                        type="button"
                        className={`ps-hint-chip ${ideaBrief === st.prompt ? 'active' : ''}`}
                        title={st.prompt}
                        onClick={() => {
                          setIdeaBrief(st.prompt);
                          setPreviewShots([]);
                        }}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 可选预览裂变出的多张分镜（可自由编辑） */}
                {previewShots.length > 0 && (
                  <div className="ps-card">
                    <div className="ps-card-head">
                      <span className="ps-card-title">
                        已裂变 {previewShots.length} 张差异化分镜（可直接修改）
                      </span>
                      <button
                        type="button"
                        className="wizard-link-btn"
                        onClick={() => setPreviewShots([])}
                      >
                        清空重拆
                      </button>
                    </div>
                    {previewSummary && (
                      <div className="ip-muted-note" style={{ lineHeight: 1.45 }}>
                        {previewSummary}
                      </div>
                    )}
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
                          <input
                            className="ps-shot-inline-input mood"
                            value={sh.poseAndMood}
                            onChange={(e) =>
                              setPreviewShots((prev) =>
                                prev.map((x) =>
                                  x.id === sh.id ? { ...x, poseAndMood: e.target.value } : x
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
                                id: `shot-add-${Date.now()}`,
                                shotTitle: `新视角 ${prev.length + 1}`,
                                shotType: '近景抓拍',
                                sceneDetail: ideaBrief.trim() || '自然生活场景切换新角度',
                                poseAndMood: '松弛微笑，自然眼神交流',
                              },
                            ])
                          }
                        >
                          <IconPlus size={11} /> 增加一镜（最多 6 张）
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* 折叠的经典场景灵感种子 */}
                <div className="ps-card">
                  <div className="ps-card-head">
                    <span className="ps-card-title">
                      经典场景灵感种子（{scenes.length} 套可选参考）
                    </span>
                    <button
                      type="button"
                      className="wizard-link-btn"
                      onClick={() => setClassicSeedOpen((v) => !v)}
                    >
                      {classicSeedOpen ? '收起' : selectedSceneId ? '已选 1 个 · 切换' : '展开挑选'}
                    </button>
                  </div>
                  {classicSeedOpen && (
                    <>
                      <div className="ps-cat-tabs">
                        {CATEGORY_TABS.map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            className={`ps-cat-tab ${categoryFilter === cat.id ? 'active' : ''}`}
                            onClick={() => setCategoryFilter(cat.id)}
                          >
                            {cat.label}
                          </button>
                        ))}
                      </div>
                      <div className="ps-scene-grid">
                        {filteredScenes.map((sc) => {
                          const active = selectedSceneId === sc.id;
                          return (
                            <button
                              key={sc.id}
                              type="button"
                              className={`ps-scene-card ${active ? 'active' : ''}`}
                              onClick={() => {
                                setSelectedSceneId(active ? '' : sc.id);
                                if (!active && !ideaBrief.trim()) {
                                  setIdeaBrief(`${sc.name}：${sc.tagline}`);
                                }
                              }}
                            >
                              <div className="ps-scene-card-top">
                                <span className="ps-scene-name">{sc.name}</span>
                                {active && (
                                  <span className="lime-check-box">
                                    <IconCheck size={10} />
                                  </span>
                                )}
                              </div>
                              <span className="ps-scene-tagline">{sc.tagline}</span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              </>
            ) : (
              <>
                {/* AI 企划 Tab：若挂载参考图亦显式提示 */}
                {activeRef && (
                  <div className="ps-mounted-ref-bar">
                    <img
                      src={activeRef.imageUrl}
                      alt={activeRef.title}
                      className="ps-mounted-ref-thumb"
                    />
                    <div className="ps-mounted-ref-text">
                      <span className="ps-mounted-ref-label">拍摄将叠加实拍参考光影</span>
                      <span className="ps-mounted-ref-title">
                        {activeRef.title} ·{' '}
                        {styleReferenceMode === 'close_vibe' ? '贴近氛围' : '原创重构'}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="lb-icon-close"
                      title="移除参考图"
                      onClick={handleClearActiveRef}
                    >
                      <IconClose size={11} />
                    </button>
                  </div>
                )}

                {/* 策划方向输入与触发栏 */}
                <div className="ps-card">
                  <div className="ps-card-head">
                    <span className="ps-card-title">Agent 灵感方向（可选）</span>
                    <div className="ps-inline-pills">
                      <span className="ip-muted-note">每套</span>
                      {SHOT_COUNT_OPTIONS.map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={`ps-mini-pill ${campaignShotsPerSet === n ? 'active' : ''}`}
                          onClick={() => setCampaignShotsPerSet(n)}
                        >
                          {n}镜
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="ps-direction-row">
                    <input
                      className="studio-input"
                      value={directionHint}
                      maxLength={120}
                      onChange={(e) => setDirectionHint(e.target.value)}
                      placeholder="留空则按 IP 人设全网发散，或输如：秋季通勤 / 旅行感 / 周末生活"
                    />
                  </div>
                  <div className="ps-hint-chips">
                    {DIRECTION_HINTS.map((hint) => (
                      <button
                        key={hint}
                        type="button"
                        className={`ps-hint-chip ${directionHint === hint ? 'active' : ''}`}
                        onClick={() => setDirectionHint(directionHint === hint ? '' : hint)}
                      >
                        {hint}
                      </button>
                    ))}
                  </div>
                  <div className="ps-campaign-trigger-row">
                    <button
                      type="button"
                      className="btn-flat primary"
                      style={{ flex: 1, justifyContent: 'center', height: 36 }}
                      disabled={planningCampaigns}
                      onClick={() => void handleGenerateCampaigns(false)}
                    >
                      <IconSparkles size={13} />
                      {planningCampaigns
                        ? 'Agent 正在构思多背景企划（0 消耗）…'
                        : campaigns.length > 0
                          ? '再策划 5 套新灵感（0 消耗）'
                          : `让 Agent 为「${persona.name}」策划 5 套多场景企划`}
                    </button>
                    {campaigns.length > 0 && (
                      <button
                        type="button"
                        className="btn-flat"
                        style={{ height: 36, fontSize: 12 }}
                        disabled={planningCampaigns}
                        title="清空旧提案，全部换新一批"
                        onClick={() => void handleGenerateCampaigns(true)}
                      >
                        全换一批
                      </button>
                    )}
                  </div>
                </div>

                {/* 企划卡片列表 */}
                {loadingCampaigns ? (
                  <div className="ps-empty-campaigns">正在读取已保存的运营企划…</div>
                ) : campaigns.length === 0 ? (
                  <div className="ps-empty-campaigns">
                    <div className="ps-empty-campaigns-title">让 Agent 替你策划一整周选题</div>
                    <p className="ps-empty-campaigns-desc">
                      点上方按钮，Agent 会结合「{persona.name}」的人设赛道、主攻平台与历史已拍记录（自动避重），一次产出 5 套不同背景、不同光线与 4 镜分镜的拍摄企划，支持单套一键拍或勾选多套批量拍。
                    </p>
                  </div>
                ) : (
                  <div className="ps-campaign-list">
                    <div className="ps-campaign-list-bar">
                      <span className="ip-muted-note">
                        共 {campaigns.length} 套差异化企划（勾选可批量拍）
                      </span>
                      <button
                        type="button"
                        className="wizard-link-btn"
                        onClick={() =>
                          setSelectedCampaignIds((prev) =>
                            prev.length === Math.min(campaigns.length, 4)
                              ? []
                              : campaigns.slice(0, 4).map((c) => c.id)
                          )
                        }
                      >
                        {selectedCampaignIds.length > 0 ? '取消全选' : '勾选前 4 套批量拍'}
                      </button>
                    </div>

                    {campaigns.map((camp) => {
                      const checked = selectedCampaignIds.includes(camp.id);
                      const expanded = expandedCampaignId === camp.id;
                      const shots = getCampaignShots(camp);
                      const linkedShoot = camp.generatedShootId
                        ? personaShoots.find((s) => s.id === camp.generatedShootId)
                        : null;

                      return (
                        <div
                          key={camp.id}
                          className={`ps-campaign-card ${checked ? 'selected' : ''}`}
                        >
                          <div className="ps-campaign-head">
                            <button
                              type="button"
                              className={`ps-check-box ${checked ? 'checked' : ''}`}
                              aria-label="勾选加入批量拍摄"
                              onClick={() => toggleSelectCampaign(camp.id)}
                            >
                              {checked && <IconCheck size={10} />}
                            </button>
                            <div
                              className="ps-campaign-title-wrap"
                              onClick={() => setExpandedCampaignId(expanded ? '' : camp.id)}
                            >
                              <div className="ps-campaign-title-row">
                                <span className="ps-campaign-title">{camp.title}</span>
                                <span className="ps-cat-badge">{camp.categoryLabel}</span>
                                <span
                                  className="ps-ratio-mini"
                                  title="按顶部当前选中画幅拍摄，可随时在设置中切换比例"
                                >
                                  {resolveCampaignShootAspectRatio(
                                    aspectRatio,
                                    camp.recommendedAspectRatio
                                  )}
                                </span>
                              </div>
                              <div className="ps-campaign-hook">{camp.hookReason}</div>
                            </div>
                            <button
                              type="button"
                              className="ps-campaign-del"
                              title="移除该企划"
                              onClick={() => void handleDeleteCampaign(camp.id)}
                            >
                              <IconClose size={11} />
                            </button>
                          </div>

                          <div className="ps-campaign-meta-grid">
                            <div>
                              <span className="ps-meta-key">场景</span>
                              <span>{camp.sceneSetting}</span>
                            </div>
                            <div>
                              <span className="ps-meta-key">穿搭</span>
                              <span>{camp.outfitSuggestion}</span>
                            </div>
                            <div>
                              <span className="ps-meta-key">光影</span>
                              <span>{camp.lightingMood}</span>
                            </div>
                          </div>

                          {/* 分镜摘要条 / 展开可微调 */}
                          <div className="ps-shots-strip-bar">
                            <button
                              type="button"
                              className="wizard-link-btn"
                              onClick={() => setExpandedCampaignId(expanded ? '' : camp.id)}
                            >
                              {expanded
                                ? `收起 ${shots.length} 镜分镜脚本`
                                : `查看/微调 ${shots.length} 镜不同机位：${shots
                                    .slice(0, 3)
                                    .map((s) => s.shotTitle)
                                    .join(' · ')}…`}
                            </button>
                          </div>

                          {expanded && (
                            <div className="ps-shots-editor">
                              {shots.map((sh, idx) => (
                                <div key={sh.id} className="ps-shot-edit-item">
                                  <div className="ps-shot-edit-top">
                                    <span className="ps-shot-idx">镜 {idx + 1}</span>
                                    <input
                                      className="ps-shot-inline-input title"
                                      value={sh.shotTitle}
                                      onChange={(e) =>
                                        updateCampaignShotField(
                                          camp,
                                          sh.id,
                                          'shotTitle',
                                          e.target.value
                                        )
                                      }
                                      placeholder="镜头标题"
                                    />
                                    <input
                                      className="ps-shot-inline-input type"
                                      value={sh.shotType}
                                      onChange={(e) =>
                                        updateCampaignShotField(
                                          camp,
                                          sh.id,
                                          'shotType',
                                          e.target.value
                                        )
                                      }
                                      placeholder="景别"
                                    />
                                    {shots.length > 1 && (
                                      <button
                                        type="button"
                                        className="ps-shot-rm"
                                        title="删除此镜"
                                        onClick={() => removeCampaignShot(camp, sh.id)}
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
                                      updateCampaignShotField(
                                        camp,
                                        sh.id,
                                        'sceneDetail',
                                        e.target.value
                                      )
                                    }
                                    placeholder="画面背景、机位与环境细节"
                                  />
                                  <input
                                    className="ps-shot-inline-input mood"
                                    value={sh.poseAndMood}
                                    onChange={(e) =>
                                      updateCampaignShotField(
                                        camp,
                                        sh.id,
                                        'poseAndMood',
                                        e.target.value
                                      )
                                    }
                                    placeholder="动作与表情"
                                  />
                                </div>
                              ))}
                              {shots.length < 6 && (
                                <button
                                  type="button"
                                  className="btn-flat"
                                  style={{ height: 28, fontSize: 11.5, justifyContent: 'center' }}
                                  onClick={() => addCampaignShot(camp)}
                                >
                                  <IconPlus size={11} /> 增加一个新机位（最多 6 镜）
                                </button>
                              )}
                            </div>
                          )}

                          <div className="ps-campaign-actions">
                            <button
                              type="button"
                              className="btn-flat"
                              style={{ height: 30, fontSize: 11.5 }}
                              onClick={() => handleLoadCampaignToIdea(camp)}
                            >
                              带去自由区
                            </button>
                            {linkedShoot && (
                              <button
                                type="button"
                                className="btn-flat"
                                style={{ height: 30, fontSize: 11.5 }}
                                onClick={() => {
                                  setActiveShootId(linkedShoot.id);
                                  setActiveCandidateId(
                                    linkedShoot.selectedCandidateId ||
                                      linkedShoot.candidates[0]?.id ||
                                      ''
                                  );
                                }}
                              >
                                查看成片 ({linkedShoot.candidates.length})
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-flat primary"
                              style={{ height: 30, fontSize: 12, marginLeft: 'auto' }}
                              disabled={Boolean(busyLabel)}
                              onClick={() => void handleShootSingleCampaign(camp)}
                            >
                              <IconSparkles size={12} /> 一键拍整组（{shots.length} 张）
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {/* 4. 跨 3 个 Tab 统一的「穿搭与同框商品」紧凑状态条（彻底消灭隐性串扰） */}
          <div
            className={`ps-outfit-strip ${hasOutfitOrProduct ? 'has-config' : ''} ${
              outfitStripOpen ? 'open' : ''
            }`}
            data-testid="photo-outfit-strip"
          >
            <div className="ps-outfit-strip-bar">
              <button
                type="button"
                className="ps-outfit-strip-main"
                onClick={() => setOutfitStripOpen((v) => !v)}
              >
                <IconOutfit size={13} className="ps-outfit-icon" />
                {productImageUrl && (
                  <img
                    src={productImageUrl}
                    alt="同框商品"
                    className="ps-outfit-strip-thumb"
                  />
                )}
                {hasOutfitOrProduct ? (
                  <span className="ps-outfit-summary" title={outfitSummaryParts.join(' · ')}>
                    {outfitSummaryParts.join(' · ')}
                  </span>
                ) : (
                  <span className="ps-outfit-placeholder">
                    穿搭 / 商品：由 Agent 按场景自然搭
                  </span>
                )}
              </button>

              <div className="ps-outfit-strip-actions">
                {hasOutfitOrProduct && (
                  <button
                    type="button"
                    className="ps-outfit-clear-btn"
                    title="一键清空已选穿搭与商品图"
                    onClick={handleClearOutfitAndProduct}
                  >
                    清空
                  </button>
                )}
                <button
                  type="button"
                  className="ps-outfit-edit-btn"
                  onClick={() => setOutfitStripOpen((v) => !v)}
                >
                  {outfitStripOpen ? '收起' : hasOutfitOrProduct ? '编辑' : '展开设置'}
                </button>
              </div>
            </div>

            {outfitStripOpen && (
              <div className="ps-outfit-drawer">
                {outfitVariants.length > 0 && (
                  <div className="field-group">
                    <label className="field-label">复用该 IP 的衣橱造型</label>
                    <div className="ps-chip-group">
                      <button
                        type="button"
                        className={`option-pill ${outfitVariantId === '' ? 'active' : ''}`}
                        onClick={() => setOutfitVariantId('')}
                      >
                        由 Agent 按场景搭
                      </button>
                      {outfitVariants.map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          className={`option-pill ${outfitVariantId === v.id ? 'active' : ''}`}
                          onClick={() => setOutfitVariantId(v.id)}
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
                    onChange={(e) => setOutfitNote(e.target.value)}
                    placeholder="留空则由 Agent 按场景自然搭配，如：燕麦色羊绒开衫 + 墨镜"
                  />
                </div>

                <div className="field-group" ref={productPasteZoneRef}>
                  <label className="field-label">
                    同框商品 / 道具图（上传或在下方输入框内 ⌘V 粘贴）
                  </label>
                  <div className="ps-product-row">
                    <label
                      className="btn-flat"
                      style={{ cursor: 'pointer', height: 30, fontSize: 12 }}
                    >
                      <IconUpload size={12} /> {productImageUrl ? '更换商品图' : '上传商品图'}
                      <input
                        type="file"
                        accept="image/*"
                        style={{ display: 'none' }}
                        onChange={handleProductFileChange}
                      />
                    </label>
                    {productImageUrl && (
                      <>
                        <img src={productImageUrl} alt="同框商品" className="ps-product-thumb" />
                        <input
                          className="studio-input"
                          style={{ flex: 1, height: 30 }}
                          value={productName}
                          maxLength={60}
                          onChange={(e) => setProductName(e.target.value)}
                          placeholder="商品名称（如：精华液 / 咖啡杯）"
                        />
                        <button
                          type="button"
                          className="icon-pill-btn"
                          style={{ width: 26, height: 26 }}
                          title="移除商品图"
                          onClick={() => {
                            setProductImageUrl(undefined);
                            setProductName('');
                          }}
                        >
                          <IconClose size={11} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 5. 底部固定操作栏 */}
          <div className="ps-control-footer">
            {railTab === 'lookbook' ? (
              <>
                <div className="ps-batch-row">
                  <span className="ip-muted-note">
                    {activeRef
                      ? `仿拍组图张数（${styleReferenceMode === 'close_vibe' ? '贴近氛围' : '原创重构'}）`
                      : '先在上方点选一张实拍图或 ⌘V 粘贴截图'}
                  </span>
                  <div className="ps-batch-pills">
                    {SHOT_COUNT_OPTIONS.map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`ps-ratio-pill ${lookbookShotCount === n ? 'active' : ''}`}
                        onClick={() => {
                          setLookbookShotCount(n);
                          if (lookbookPreviewShots.length > 0) setLookbookPreviewShots([]);
                        }}
                      >
                        {n} 张
                      </button>
                    ))}
                  </div>
                </div>
                <div className="ps-idea-footer-btns">
                  <button
                    type="button"
                    className="btn-flat"
                    style={{ height: 38, fontSize: 12 }}
                    disabled={!activeRef || splittingLookbook || Boolean(busyLabel)}
                    onClick={() => void handlePreviewLookbookShots()}
                  >
                    {splittingLookbook ? '拆解中…' : '先看拆解分镜 (0耗)'}
                  </button>
                  <button
                    type="button"
                    className="btn-flat primary"
                    style={{ flex: 1, height: 38, justifyContent: 'center' }}
                    disabled={!activeRef || Boolean(busyLabel)}
                    onClick={() => void handleGenerateFromLookbook()}
                  >
                    <IconSparkles size={14} />
                    {busyLabel ||
                      (activeRef
                        ? `一键仿拍 ${
                            lookbookPreviewShots.length > 0
                              ? lookbookPreviewShots.length
                              : lookbookShotCount
                          } 张`
                        : '请先选一张参考图')}
                  </button>
                </div>
              </>
            ) : railTab === 'campaigns' ? (
              selectedCampaignIds.length > 0 ? (
                <>
                  <div className="ps-batch-row">
                    <span className="ip-muted-note">
                      已选 <strong>{selectedCampaignIds.length}</strong> 套不同场景 · 每套
                    </span>
                    <div className="ps-batch-pills">
                      {([2, 4] as const).map((n) => (
                        <button
                          key={n}
                          type="button"
                          className={`ps-ratio-pill ${batchShotsPerCampaign === n ? 'active' : ''}`}
                          onClick={() => setBatchShotsPerCampaign(n)}
                        >
                          {n} 张
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-flat primary ps-shoot-btn"
                    disabled={Boolean(busyLabel) || selectedBatchTotal > 16}
                    onClick={() => void handleBatchShootSelectedCampaigns()}
                  >
                    <IconSparkles size={14} />
                    {busyLabel ||
                      `一键批量拍摄 ${selectedCampaignIds.length} 套不同场景（共 ${selectedBatchTotal} 张）`}
                  </button>
                </>
              ) : (
                <div className="ps-footer-tip-row">
                  <span className="ip-muted-note">
                    {campaigns.length > 0
                      ? '点企划卡「一键拍整组」，或勾选多套一次批量拍完'
                      : '点击上方按钮让 Agent 自动策划多场景写真，或切换到灵感仿拍'}
                  </span>
                </div>
              )
            ) : (
              <>
                <div className="ps-batch-row">
                  <span className="ip-muted-note">多镜差异化张数（每张独立背景/机位）</span>
                  <div className="ps-batch-pills">
                    {SHOT_COUNT_OPTIONS.map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`ps-ratio-pill ${ideaShotCount === n ? 'active' : ''}`}
                        onClick={() => setIdeaShotCount(n)}
                      >
                        {n} 张
                      </button>
                    ))}
                  </div>
                </div>
                <div className="ps-idea-footer-btns">
                  <button
                    type="button"
                    className="btn-flat"
                    style={{ height: 38, fontSize: 12.5 }}
                    disabled={
                      (!ideaBrief.trim() && !selectedSceneId && !styleReferenceImageUrl) ||
                      splittingIdea ||
                      Boolean(busyLabel)
                    }
                    onClick={() => void handlePreviewIdeaShots()}
                  >
                    {splittingIdea ? '拆解中…' : '先看多张思路 (0耗)'}
                  </button>
                  <button
                    type="button"
                    className="btn-flat primary"
                    style={{ flex: 1, height: 38, justifyContent: 'center' }}
                    disabled={
                      (!ideaBrief.trim() &&
                        !selectedSceneId &&
                        previewShots.length === 0 &&
                        !styleReferenceImageUrl) ||
                      Boolean(busyLabel)
                    }
                    onClick={() => void handleGenerateFromIdea()}
                  >
                    <IconSparkles size={14} />
                    {busyLabel ||
                      (styleReferenceImageUrl && !ideaBrief.trim() && !selectedSceneId
                        ? `按实拍参考图重构 ${previewShots.length > 0 ? previewShots.length : ideaShotCount} 张新图`
                        : `一键生成 ${previewShots.length > 0 ? previewShots.length : ideaShotCount} 张不同画面`)}
                  </button>
                </div>
              </>
            )}
          </div>
        </section>

        {/* 右侧：暗房预览画布（对比滑杆 / Lightbox 放大镜）+ 双行成片动作条 + 一句话微调 + Contact Sheet 挑片条 + 智能相册 */}
        <section className="ps-gallery-stage">
          <div className="ps-preview-area">
            <div
              className={`ps-preview-frame ${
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
              ) : (
                <div className="champagne-empty-inner">
                  <div className="champagne-top-badge">
                    <span className="black-dot-icon">
                      <IconSparkles size={13} />
                    </span>
                    <span>所见即所拍 · 实拍灵感图墙 × 一图仿拍</span>
                  </div>
                  <div className="champagne-hero-copy">
                    <h2 className="champagne-serif-title">
                      选一张喜欢的实拍氛围，立刻替「{persona.name}」拍出整组大片
                    </h2>
                    <p className="champagne-sub">
                      左侧直接浏览精选实拍图墙、全网搜 CC0 摄影图，或按 ⌘V 粘贴小红书/抖音截图——0 消耗拆解光线与镜头基因，一键仿拍 2~6 张差异化生活照，成片逐张实时刷出。
                    </p>
                  </div>
                </div>
              )}

              {/* 右上角实时进度、中止拍摄按钮、对比原图胶囊与 QA 黄牌 */}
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
                      title={compareMode ? '退出分屏对比' : '拖动滑杆对比精修前后的细节变化'}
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
                  {activeShoot.realismSkillName && (
                    <span className="micro-pill realism-badge-pill">
                      去 AI 感 · {activeShoot.realismSkillName}
                    </span>
                  )}
                  {activeCandidate?.realismRefiner && (
                    <span
                      className="micro-pill ps-colab-badge-pill"
                      title={`FLUX 精修 · denoise ${activeCandidate.realismRefiner.denoise} · guidance ${activeCandidate.realismRefiner.guidance} · ${activeCandidate.realismRefiner.loraNames.join(' + ')}`}
                    >
                      ⚡ FLUX 真拍 · {activeCandidate.realismRefiner.denoise}
                    </span>
                  )}
                  {activeShoot.styleReferenceImageUrl && (
                    <span
                      className="micro-pill ps-ref-badge-pill"
                      title={
                        activeShoot.styleReferenceSummary ||
                        '基于实拍氛围参考图与数字人双图重构生成'
                      }
                    >
                      <img
                        src={activeShoot.styleReferenceImageUrl}
                        alt="参考图"
                        className="ps-ref-badge-thumb"
                      />
                      实拍融图 ·{' '}
                      {activeShoot.styleReferenceMode === 'close_vibe' ? '贴近氛围' : '原创重构'}
                    </span>
                  )}
                  {activeCandidate?.editScope === 'whole_image_constrained' && (
                    <span
                      className="micro-pill"
                      title="提示词约束下的整图编辑（非遮罩局部修补），原图保留在下方缩略条可对比"
                    >
                      约束精修版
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

              {/* 刚完成微调 / QA重修 / FLUX洗AI 时的轻提示（支持一键开启分屏对比原图） */}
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

              {/* 质检详情 / 质检未完成 / 重新质检弹窗 */}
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
                      {qa.dimensions && qa.dimensions.length > 0 && (
                        <div style={{ fontSize: 11, color: 'var(--ink-muted)', marginTop: 4 }}>
                          {qa.dimensions
                            .map((d) => {
                              const label =
                                d.dimension === 'identity'
                                  ? '身份'
                                  : d.dimension === 'lighting'
                                    ? '光影'
                                    : d.dimension === 'anatomy_contact'
                                      ? '接触'
                                      : d.dimension === 'intent'
                                        ? '意图'
                                        : '商品';
                              const state =
                                d.status === 'pass'
                                  ? '通过'
                                  : d.status === 'issue'
                                    ? '待修'
                                    : d.status === 'not_verifiable'
                                      ? '无法判断'
                                      : '不适用';
                              return `${label}:${state}`;
                            })
                            .join(' · ')}
                        </div>
                      )}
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
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-primary)' }}>
                        {qa.summary || '场景写真质检通过'}
                      </div>
                      {qa.dimensions && qa.dimensions.length > 0 && (
                        <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                          {qa.dimensions
                            .map((d) => {
                              const label =
                                d.dimension === 'identity'
                                  ? '身份'
                                  : d.dimension === 'lighting'
                                    ? '光影'
                                    : d.dimension === 'anatomy_contact'
                                      ? '接触'
                                      : d.dimension === 'intent'
                                        ? '意图'
                                        : '商品';
                              return `${label}：${d.summary}`;
                            })
                            .join('；')}
                        </div>
                      )}
                      {qa.summary && activeCandidate.gnm3dPoseSummary?.summary && (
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
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-primary)' }}>
                        未执行自动视觉质检
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                        该图片生成时未开启视觉质检，不标记为通过。原图可正常查看和下载，也可手动补充质检。
                      </div>
                      <button
                        type="button"
                        className="btn-flat"
                        data-testid="photo-qa-retry-btn"
                        style={{ height: 30, fontSize: 12, marginTop: 6 }}
                        disabled={Boolean(retryingQaIds[activeCandidate.id])}
                        onClick={() => void handleRetryQa()}
                      >
                        {retryingQaIds[activeCandidate.id] ? '正在质检…' : '立即质检（不扣费）'}
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* 仅在尚无首张成片时才显示柔和的居中加载遮罩，有了第一张立即展示真图不遮挡 */}
              {((isActiveShootGenerating && !activeCandidate) || Boolean(busyLabel)) && (
                <div className="artwork-generating-veil">
                  <div className="spinner-ring" />
                  <span>
                    {busyLabel ||
                      activeShoot?.directorSummary ||
                      `AI 导演正在策划并并发拍摄 ${plannedCount} 张不同场景写真…`}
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

            {/* 拍后 3D 导演防雷体检黄牌（仅在检出全正脸/同角度套娃时展示，不阻塞原图使用） */}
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

            {/* 成片动作条（双行整洁排版：主交付行 + 精修工具行）+ 当前镜位信息 */}
            {activeShoot && activeCandidate && (
              <div className="ps-action-bar ps-action-bar-darkroom">
                <div className="ps-director-summary">
                  {activeCandidate.shotTitle && (
                    <div className="ps-shot-caption-head">
                      <strong>{activeCandidate.shotTitle}</strong>
                      {activeCandidate.shotType && (
                        <span className="ps-ratio-mini">{activeCandidate.shotType}</span>
                      )}
                      {activeCandidate.gnm3dPoseSummary?.detected && (
                        <span className="ps-ratio-mini" title="3D 导演头姿与神态体检">
                          {activeCandidate.gnm3dPoseSummary.summary}
                        </span>
                      )}
                    </div>
                  )}
                  <div>
                    {activeCandidate.sceneDetail || activeShoot.directorSummary || activeShoot.title}
                  </div>
                  {activeShoot.styleReferenceSummary && (
                    <div className="ps-ref-dna-line">
                      实拍参考基因：{activeShoot.styleReferenceSummary}
                    </div>
                  )}
                </div>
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

                {/* 第 1 行：主交付行 */}
                <div className="ps-action-row ps-action-row-primary">
                  <button
                    type="button"
                    className="btn-flat primary ps-delivery-primary-btn"
                    disabled={Boolean(busyLabel) || sendingToPost}
                    onClick={() => void handleSendShootToPost()}
                  >
                    <IconSparkles size={13} />
                    {sendingToPost
                      ? '正在配爆款文案…'
                      : activePickedIds.length > 0
                        ? `带精选 ${activePickedIds.length} 张去图文工坊`
                        : `整组带去图文工坊 (${activeShoot.candidates.length}张)`}
                  </button>
                  <button
                    type="button"
                    className="btn-flat ps-delivery-btn"
                    disabled={Boolean(busyLabel) || zipPacking}
                    title={
                      activePickedIds.length > 0
                        ? `将勾选的 ${activePickedIds.length} 张高清图与拍摄清单打包为 ZIP 下载`
                        : `将整组 ${activeShoot.candidates.length} 张高清图与拍摄清单打包为 ZIP 下载`
                    }
                    onClick={() => void handleDownloadZip()}
                  >
                    <IconDownload size={13} />
                    {zipPacking
                      ? '打包 ZIP 中…'
                      : `打包 ZIP (${activePickedIds.length > 0 ? activePickedIds.length : activeShoot.candidates.length}张)`}
                  </button>
                  <button
                    type="button"
                    className="btn-flat ps-delivery-btn"
                    disabled={Boolean(busyLabel)}
                    onClick={() => void onSendToVideo(activeShoot, activeCandidate)}
                  >
                    <IconFilm size={13} /> 转动态视频
                  </button>
                </div>

                {/* 第 2 行：精修与工具行（紧凑对齐，删除图标右对齐，绝不孤立折行） */}
                <div className="ps-action-row ps-action-row-tools">
                  <button
                    type="button"
                    className={`ps-tool-btn accent ${touchUpOpen ? 'active' : ''}`}
                    disabled={Boolean(busyLabel)}
                    data-testid="photo-touchup-toggle-btn"
                    title="对当前任意成片输入一句话进行定向微调（保留原图）"
                    onClick={() => {
                      setQaPopoverOpen(false);
                      setTweakBarOpen(false);
                      setTouchUpOpen((v) => !v);
                    }}
                  >
                    <IconSparkles size={12} />
                    <span>微调</span>
                  </button>

                  <button
                    type="button"
                    className={`ps-tool-btn ${tweakBarOpen ? 'active' : ''}`}
                    data-testid="photo-expression-tweak-btn"
                    disabled={Boolean(busyLabel)}
                    title="保原构图与穿搭，一键微调表情或轻微转头"
                    onClick={() => {
                      setQaPopoverOpen(false);
                      setTouchUpOpen(false);
                      setTweakBarOpen((v) => !v);
                    }}
                  >
                    <IconSparkles size={12} />
                    <span>微调神态</span>
                  </button>

                  <button
                    type="button"
                    className={`ps-tool-btn flux ${colabStatus?.ready ? 'ready' : ''}`}
                    disabled={Boolean(busyLabel)}
                    title={
                      colabStatus?.ready
                        ? '使用 Colab FLUX.1 Dev + Amateur LoRA 二次实拍重绘，洗掉塑料感并保留原图对比（0 额外扣费）'
                        : 'Colab ComfyUI 离线（上线后可免费二次洗 AI 感，点击尝试连接）'
                    }
                    onClick={() => void handleColabRefineCandidate()}
                  >
                    <span className={`ps-tool-flux-dot ${colabStatus?.ready ? 'online' : 'offline'}`} />
                    <span>FLUX洗AI</span>
                  </button>

                  <button
                    type="button"
                    className="ps-tool-btn social-preview"
                    data-testid="open-social-preview-btn"
                    title="发前真机试发预览：模拟小红书笔记 / 微信朋友圈九宫格并直接调整出片顺序"
                    onClick={() => setSocialPreviewOpen(true)}
                  >
                    <IconSmartphone size={12} />
                    <span>试发预览</span>
                  </button>

                  <button
                    type="button"
                    className="ps-tool-btn"
                    title="全屏暗房 1:1 / 200% 细节放大镜"
                    onClick={() => setLightboxOpen(true)}
                  >
                    <IconSearch size={12} />
                    <span>放大</span>
                  </button>

                  {parentCandidate && (
                    <button
                      type="button"
                      className={`ps-tool-btn ${compareMode ? 'active' : ''}`}
                      title="分屏拖拽滑杆对比原图与精修版"
                      onClick={() => setCompareMode((v) => !v)}
                    >
                      <IconCompare size={12} />
                      <span>{compareMode ? '退出对比' : '对比'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    className="ps-tool-btn"
                    disabled={Boolean(busyLabel)}
                    title="保持本组风格，再让 Agent 裂变 4 张不同背景/机位"
                    onClick={() => void handleSpinMoreFromShoot(activeShoot)}
                  >
                    <IconImagePlus size={12} />
                    <span>再拍4张</span>
                  </button>

                  <a
                    className="ps-tool-btn"
                    href={activeCandidate.imageUrl}
                    download={`${persona.name}-${activeShoot.sceneId}-${activeCandidate.id}.png`}
                    title="下载当前单张高清原图"
                  >
                    <IconDownload size={12} />
                    <span>下载</span>
                  </a>

                  <button
                    type="button"
                    className={`ps-tool-btn fav ${activeCandidate.favorite ? 'favorited' : ''}`}
                    data-testid="toggle-candidate-favorite-btn"
                    disabled={
                      favoritingCandKey === `${activeShoot.id}::${activeCandidate.id}`
                    }
                    title={
                      activeCandidate.favorite
                        ? '移出当前 IP 的跨组精选出片墙'
                        : '将此单张成片收藏进跨组精选出片墙 ♥'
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

                  <button
                    type="button"
                    className="ps-tool-icon-btn danger"
                    title="删除当前此张写真"
                    aria-label="删除此张"
                    onClick={() => void handleDeleteCandidate()}
                  >
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>
            )}

            {/* 一句话定向微调内联面板（位于动作条下方，不遮挡照片主体） */}
            {activeShoot && activeCandidate && (
              <PhotoTouchUpPopover
                open={touchUpOpen}
                candidateLabel={activeCandidate.shotTitle || activeShoot.sceneName || '当前成片'}
                busy={touchUpBusy}
                onClose={() => setTouchUpOpen(false)}
                onSubmit={handleTouchUpSubmit}
              />
            )}

            {/* Contact Sheet 挑片缩略条 + 实时拍摄中占位骨架 */}
            {activeShoot && (activeShoot.candidates.length > 0 || remainingSkeletons > 0) && (
              <div className="ps-contact-sheet" data-testid="photo-contact-sheet">
                <div className="ps-contact-bar">
                  <div className="ps-contact-stats">
                    <span>当前组共 {activeShoot.candidates.length} 张</span>
                    <span className="ps-contact-sep">·</span>
                    <span className={activePickedIds.length > 0 ? 'ps-contact-picked-count' : ''}>
                      已入选 {activePickedIds.length} 张
                    </span>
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
                          title={`${c.shotTitle || `第 ${idx + 1} 张`}${
                            c.qaReview?.status === 'error'
                              ? ' · 质检未完成'
                              : c.qaReview?.status === 'warning'
                                ? ' · 发现可优化细节'
                                : c.qaReview?.status === 'pending'
                                  ? ' · 视觉质检中'
                                  : c.qaReview?.status === 'pass'
                                    ? ' · 质检通过'
                                    : ' · 未质检'
                          }`}
                          onClick={() => {
                            setActiveCandidateId(c.id);
                            setQaPopoverOpen(false);
                            void api
                              .updatePhotoShoot(activeShoot.id, { selectedCandidateId: c.id })
                              .then((r) => onShootUpserted(r.shoot))
                              .catch(() => {});
                          }}
                        >
                          <img src={c.imageUrl} alt={c.shotTitle || ''} />
                        </button>

                        {/* 左上角圆角复选框：独立切换精选入选（与切图按钮平级不嵌套） */}
                        <button
                          type="button"
                          className={`ps-film-check ${picked ? 'checked' : ''}`}
                          aria-label={picked ? '取消精选入选' : '勾选为精选入选'}
                          aria-pressed={picked}
                          title={picked ? '取消精选' : '勾选精选'}
                          onClick={(e) => {
                            e.stopPropagation();
                            togglePickCandidate(c.id);
                          }}
                        >
                          {picked && <IconCheck size={9} />}
                        </button>

                        {/* 右上角迷你红心角标：单张入跨组精选墙（与切图按钮平级不嵌套） */}
                        <button
                          type="button"
                          className={`ps-film-heart ${c.favorite ? 'favorited' : ''}`}
                          aria-label={c.favorite ? '移出跨组精选墙' : '收入跨组精选墙'}
                          aria-pressed={Boolean(c.favorite)}
                          title={c.favorite ? '已入精选墙（点击移出）' : '收入跨组精选墙 ♥'}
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

                        {/* 左下角极简精修衍生角标 */}
                        {derivedTag && (
                          <span className={`ps-film-derived-tag ${c.realismRefiner ? 'flux' : ''}`}>
                            {derivedTag}
                          </span>
                        )}

                        {/* 右下角 QA 状态圆点 */}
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

          {/* 底部：智能写真相册管理器 */}
          <PhotoAlbumDrawer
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
            }}
            onToggleStar={handleToggleShootStar}
            onRenameShoot={handleRenameShoot}
            onRefillShoot={handleRefillShoot}
            onDeleteShoot={handleDeleteWholeShoot}
          />
        </section>
      </div>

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
            if (nextCand) {
              setActiveCandidateId(nextCand.id);
            }
          }}
          onToggleSelect={togglePickCandidate}
          onToggleFavorite={(candId) => {
            const target = activeShoot.candidates.find((c) => c.id === candId);
            if (target) {
              void handleToggleCandidateFavorite(
                activeShoot.id,
                candId,
                !target.favorite
              );
            }
          }}
        />
      )}

      {/* 发前真机试发预览模拟器（小红书笔记 / 朋友圈九宫格 + 封面自查与调序直通交付） */}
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

      {/* 跨组精选出片墙（汇总当前 IP 全部收藏单张，支持混搭打包 ZIP 与一键设为仿拍氛围参考） */}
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
