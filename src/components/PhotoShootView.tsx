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
  PhotoRealismRefinerStrength,
  PhotoRealismSkillPublic,
  PhotoReferenceFusionMode,
  PhotoSceneCategory,
  PhotoSceneTemplatePublic,
} from '../types.js';
import {
  IconAlert,
  IconCheck,
  IconClose,
  IconDownload,
  IconFilm,
  IconImagePlus,
  IconLock,
  IconPlus,
  IconSparkles,
  IconSunMoon,
  IconTrash,
  IconUpload,
} from './Icons.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import {
  RealismSkillPicker,
  resolveDefaultRealismSkillId,
} from './RealismSkillPicker.js';
import {
  DEFAULT_PHOTO_SHOOT_ASPECT_RATIO,
  PHOTO_SHOOT_RATIO_OPTIONS,
  resolveCampaignShootAspectRatio,
  resolvePhotoShootPlatformDefaultRatio,
} from '../utils/photoShootRatio.js';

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

const IDEA_STARTERS = [
  '去东京涩谷和代官山街头逛一天，从白天拍到傍晚蓝调',
  '周末去海边公路与咖啡露台放松，胶片日落氛围感',
  '雨后美术馆看展、独立书店翻杂志与窗边手冲的文艺日常',
  '下班后的松弛居家生活：做晚餐、窗边听黑胶、阳台晚风',
];

type StudioRailTab = 'campaigns' | 'idea';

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
  onSendToPost: (shoot: IpPhotoShootEntity) => Promise<void>;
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

  // 模式切换：Agent 视觉运营企划台 vs 自由想法裂变
  const [railTab, setRailTab] = useState<StudioRailTab>('campaigns');

  // 共用参数
  const [selectedPlatformId, setSelectedPlatformId] = useState<string>('');
  const [selectedRealismSkillId, setSelectedRealismSkillId] = useState<string>('');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(DEFAULT_PHOTO_SHOOT_ASPECT_RATIO);
  const [outfitVariantId, setOutfitVariantId] = useState<string>('');
  const [outfitNote, setOutfitNote] = useState<string>('');
  const [styleReferenceImageUrl, setStyleReferenceImageUrl] = useState<string | undefined>(undefined);
  const [styleReferenceMode, setStyleReferenceMode] = useState<PhotoReferenceFusionMode>('original');
  const [colabStatus, setColabStatus] = useState<ColabPhotoRefinerStatus | null>(null);
  const [checkingColab, setCheckingColab] = useState(false);
  const [colabRefinerStrength, setColabRefinerStrength] =
    useState<PhotoRealismRefinerStrength>('off');
  const colabStrengthTouchedRef = useRef(false);
  const [productImageUrl, setProductImageUrl] = useState<string | undefined>(undefined);
  const [productName, setProductName] = useState<string>('');
  const productPasteZoneRef = useRef<HTMLDivElement | null>(null);

  // 模式 A：Agent 运营企划状态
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

  // 模式 B：自由想法裂变状态
  const [ideaBrief, setIdeaBrief] = useState<string>('');
  const [ideaShotCount, setIdeaShotCount] = useState<2 | 4 | 6>(4);
  const [selectedSceneId, setSelectedSceneId] = useState<string>('');
  const [classicSeedOpen, setClassicSeedOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'all' | PhotoSceneCategory>('all');
  const [previewSeriesTitle, setPreviewSeriesTitle] = useState('');
  const [previewSummary, setPreviewSummary] = useState('');
  const [previewShots, setPreviewShots] = useState<PhotoCampaignShotDraft[]>([]);
  const [splittingIdea, setSplittingIdea] = useState(false);

  // 右侧画布状态
  const [activeShootId, setActiveShootId] = useState<string>('');
  const [activeCandidateId, setActiveCandidateId] = useState<string>('');
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [retryingQaIds, setRetryingQaIds] = useState<Record<string, boolean>>({});
  const [sendingToPost, setSendingToPost] = useState(false);
  const [qaPopoverOpen, setQaPopoverOpen] = useState(false);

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
    setActiveShootId('');
    setActiveCandidateId('');
    setQaPopoverOpen(false);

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
              onNotify('已粘贴同框商品 / 道具图');
            } else {
              setStyleReferenceImageUrl(dataUrl);
              onNotify('已粘贴实拍氛围参考图（将结合数字人重构新图）');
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
            有了锁脸数字人后，Agent 就能为你源源不断策划多背景、多场景生活照，并一键批量拍出整组大片。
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
      setStyleReferenceImageUrl(String(reader.result || ''));
      onNotify('已载入实拍氛围参考图（将借光影与质感结合数字人重构新图）');
    };
    reader.readAsDataURL(file);
  };

  const handleStyleRefFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) readFileAsStyleRef(file);
    e.target.value = '';
  };

  const handleStyleRefDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) readFileAsStyleRef(file);
  };

  // ==================== 模式 A：Agent 运营企划操作 ====================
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
    onNotify(`已将「${camp.title}」带入自由裂变区，可自由改字或增删分镜`);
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

  // ==================== 模式 B：自由想法多图裂变操作 ====================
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
        shotCount: ideaShotCount,
        realismSkillId: selectedRealismSkillId || undefined,
        styleReferenceImageUrl,
        styleReferenceMode: styleReferenceImageUrl ? styleReferenceMode : undefined,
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
      previewShots.length > 0 ? Math.max(1, Math.min(6, previewShots.length)) : ideaShotCount;
    setBusyLabel(`正在启动 ${effectiveCount} 张差异化场景拍摄…`);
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

  // ==================== 右侧成片操作 ====================
  const handleSpinMoreFromShoot = async (shoot: IpPhotoShootEntity) => {
    if (busyLabel) return;
    setBusyLabel('正在以同主题裂变 4 张全新视角…');
    try {
      const res = await api.createPhotoShoot({
        personaId: persona.id,
        sceneId:
          shoot.sceneId && shoot.sceneId !== 'custom' && shoot.sceneId !== 'campaign'
            ? shoot.sceneId
            : undefined,
        campaignTitle: `${shoot.sceneName} · 续拍新视角`,
        platformId: shoot.platformId || selectedPlatformId || undefined,
        aspectRatio: shoot.aspectRatio,
        outfitVariantId: shoot.outfitVariantId || undefined,
        outfitNote: shoot.outfitNote || undefined,
        customPromptNote: `${shoot.customPromptNote || shoot.title}（请切换全新子场景机位、景别与自然姿态，不要与已有画面雷同）`,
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

  const handleSendShootToPost = async () => {
    if (!activeShoot || activeShoot.candidates.length === 0 || sendingToPost) return;
    setSendingToPost(true);
    try {
      await onSendToPost(activeShoot);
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
      if (res.user) onAccountUpdated(res.user);
      onNotify('重修完成，原图已保留在下方缩略条以便对比');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '一键重修失败');
    } finally {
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
      const sec = res.refinedCandidate.realismRefiner?.elapsedMs
        ? `（${(res.refinedCandidate.realismRefiner.elapsedMs / 1000).toFixed(1)}s）`
        : '';
      onNotify(`Colab FLUX 真拍精修完成${sec}，原图已保留在下方缩略条可随时对比`);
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

  const handleToggleStar = async () => {
    if (!activeShoot) return;
    try {
      const res = await api.updatePhotoShoot(activeShoot.id, {
        starred: !activeShoot.starred,
      });
      onShootUpserted(res.shoot);
      onNotify(res.shoot.starred ? '已收藏到精选写真' : '已取消收藏');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleDeleteCandidate = async () => {
    if (!activeShoot || !activeCandidate) return;
    try {
      if (activeShoot.candidates.length <= 1) {
        await api.deletePhotoShoot(activeShoot.id);
        onShootDeleted(activeShoot.id);
        setActiveShootId('');
        setActiveCandidateId('');
        onNotify('已删除该组写真');
      } else {
        const res = await api.deletePhotoShootCandidate(activeShoot.id, activeCandidate.id);
        onShootUpserted(res.shoot);
        setActiveCandidateId(res.shoot.candidates[0]?.id || '');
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
        {/* 左侧：Agent 运营企划台 + 自由想法裂变 */}
        <section className="ps-control-rail">
          {/* 顶部模式切换 */}
          <div className="ps-mode-tabs">
            <button
              type="button"
              className={`ps-mode-tab ${railTab === 'campaigns' ? 'active' : ''}`}
              onClick={() => setRailTab('campaigns')}
            >
              <IconSparkles size={13} />
              <span>Agent 运营企划</span>
              {campaigns.length > 0 && <span className="ps-tab-count">{campaigns.length}</span>}
            </button>
            <button
              type="button"
              className={`ps-mode-tab ${railTab === 'idea' ? 'active' : ''}`}
              onClick={() => setRailTab('idea')}
            >
              <IconImagePlus size={13} />
              <span>自由想法裂变</span>
            </button>
          </div>

          <div className="ps-control-scroll">
            {/* 共用精简栏：目标平台 */}
            <div className="ps-card">
              <div className="ps-card-head">
                <span className="ps-card-title">目标平台</span>
                <span className="ps-ratio-badge">{aspectRatio}</span>
              </div>
              <div className="ps-chip-group">
                {platforms.map((plat) => {
                  const active = selectedPlatformId === plat.id;
                  const isPrimary = persona.profile.ipStrategy?.primaryPlatforms?.includes(plat.id);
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

            {/* 共用精简栏：去 AI 感摄影 Skill（由服务端下发场景写真实际生效处理方式，前端只展示） */}
            <RealismSkillPicker
              skills={realismSkills}
              finishScope="photo-shoot"
              value={selectedRealismSkillId}
              onChange={setSelectedRealismSkillId}
              disabled={Boolean(busyLabel)}
            />

            {/* 共用精简栏：实拍氛围参考图（双图重构融图去 AI 感，可选） */}
            <div
              className={`ps-card ps-style-ref-card ${styleReferenceImageUrl ? 'has-ref' : ''}`}
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleStyleRefDrop}
            >
              <div className="ps-card-head">
                <span className="ps-card-title">实拍氛围参考图（去 AI 感融图）</span>
                {styleReferenceImageUrl ? (
                  <span className="ps-ref-active-tag">
                    {styleReferenceMode === 'close_vibe' ? '贴近氛围' : '原创重构'}
                  </span>
                ) : (
                  <span className="ip-muted-note">可选</span>
                )}
              </div>

              {styleReferenceImageUrl ? (
                <div className="ps-style-ref-body">
                  <img
                    src={styleReferenceImageUrl}
                    alt="实拍氛围参考图"
                    className="ps-style-ref-thumb"
                  />
                  <div className="ps-style-ref-controls">
                    <div className="ps-style-ref-modes">
                      <button
                        type="button"
                        className={`ps-mini-pill ${styleReferenceMode === 'original' ? 'active' : ''}`}
                        title="仅借真实光线、色温与镜头质感，换穿搭并微调构图，原创度高更安全"
                        disabled={Boolean(busyLabel)}
                        onClick={() => setStyleReferenceMode('original')}
                      >
                        原创重构
                      </button>
                      <button
                        type="button"
                        className={`ps-mini-pill ${styleReferenceMode === 'close_vibe' ? 'active' : ''}`}
                        title="换数字人并微调细节，更贴近参考图的场景氛围、机位与光线节奏"
                        disabled={Boolean(busyLabel)}
                        onClick={() => setStyleReferenceMode('close_vibe')}
                      >
                        贴近氛围
                      </button>
                    </div>
                    <div className="ps-style-ref-actions">
                      <label className="wizard-link-btn" style={{ cursor: 'pointer' }}>
                        更换参考图
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: 'none' }}
                          onChange={handleStyleRefFileChange}
                        />
                      </label>
                      <button
                        type="button"
                        className="wizard-link-btn"
                        disabled={Boolean(busyLabel)}
                        onClick={() => setStyleReferenceImageUrl(undefined)}
                      >
                        移除
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="ps-style-ref-empty">
                  <label className="btn-flat" style={{ cursor: 'pointer', height: 30, fontSize: 12 }}>
                    <IconUpload size={13} /> 上传实拍图
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={handleStyleRefFileChange}
                    />
                  </label>
                  <span className="ip-muted-note">
                    或从小红书/抖音截图直接 ⌘V 粘贴/拖入，借真拍光影重构新图
                  </span>
                </div>
              )}
            </div>

            {/* 共用精简栏：Colab FLUX 二阶段真拍重绘（彻底洗掉商业 AI 味） */}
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
                    { id: 'standard', label: '标准真拍', tip: 'denoise 0.36 · 推荐手机真拍质感' },
                    { id: 'deep', label: '深度洗AI', tip: 'denoise 0.44 · 强力重构皮肤与光影' },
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
                        colabStatus.presets.find((p) => p.id === colabRefinerStrength)?.tagline ||
                        '洗掉塑料感，保住五官与构图'
                      }）`
                    : '已选二阶段精修，但当前 Colab 未在线（拍摄时将自动保留一阶段成片，上线后可点右侧按钮补洗）'}
              </div>
            </div>

            {railTab === 'campaigns' ? (
              <>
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
                    <div className="ps-empty-campaigns-title">告别只选几个固定场景</div>
                    <p className="ps-empty-campaigns-desc">
                      点上方按钮，Agent 会结合「{persona.name}」的人设赛道、主攻平台与历史已拍记录（自动避重），一次产出 5 套不同背景、不同光线与 4 镜分镜的拍摄企划，可直接参考微调、单套一键拍整组，或勾选多套一键全自动批量拍。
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
                              onClick={() =>
                                setExpandedCampaignId(expanded ? '' : camp.id)
                              }
                            >
                              <div className="ps-campaign-title-row">
                                <span className="ps-campaign-title">{camp.title}</span>
                                <span className="ps-cat-badge">{camp.categoryLabel}</span>
                                <span
                                  className="ps-ratio-mini"
                                  title="按上方当前选中画幅拍摄，可随时切换比例"
                                >
                                  {resolveCampaignShootAspectRatio(aspectRatio, camp.recommendedAspectRatio)}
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
                                        updateCampaignShotField(camp, sh.id, 'shotTitle', e.target.value)
                                      }
                                      placeholder="镜头标题"
                                    />
                                    <input
                                      className="ps-shot-inline-input type"
                                      value={sh.shotType}
                                      onChange={(e) =>
                                        updateCampaignShotField(camp, sh.id, 'shotType', e.target.value)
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
                                      updateCampaignShotField(camp, sh.id, 'sceneDetail', e.target.value)
                                    }
                                    placeholder="画面背景、机位与环境细节"
                                  />
                                  <input
                                    className="ps-shot-inline-input mood"
                                    value={sh.poseAndMood}
                                    onChange={(e) =>
                                      updateCampaignShotField(camp, sh.id, 'poseAndMood', e.target.value)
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
            ) : (
              <>
                {/* 模式 B：自由想法裂变 */}
                <div className="ps-card">
                  <div className="ps-card-head">
                    <span className="ps-card-title">输入任何拍摄想法，AI 裂变多张大片</span>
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
                        key={st}
                        type="button"
                        className="ps-hint-chip"
                        onClick={() => {
                          setIdeaBrief(st);
                          setPreviewShots([]);
                        }}
                      >
                        {st.slice(0, 18)}…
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

                {/* 穿搭与同框道具（可选） */}
                <div className="ps-card">
                  <div className="ps-card-head">
                    <span className="ps-card-title">穿搭与同框商品（可选）</span>
                  </div>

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
                    <label className="field-label">同框商品 / 道具图（上传或在下方输入框内 ⌘V 粘贴）</label>
                    <div className="ps-product-row">
                      <label className="btn-flat" style={{ cursor: 'pointer', height: 32, fontSize: 12 }}>
                        <IconUpload size={13} /> {productImageUrl ? '更换商品图' : '上传商品图'}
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
                            style={{ flex: 1, height: 32 }}
                            value={productName}
                            maxLength={60}
                            onChange={(e) => setProductName(e.target.value)}
                            placeholder="商品名称（如：精华液 / 咖啡杯）"
                          />
                          <button
                            type="button"
                            className="icon-pill-btn"
                            style={{ width: 28, height: 28 }}
                            title="移除商品图"
                            onClick={() => {
                              setProductImageUrl(undefined);
                              setProductName('');
                            }}
                          >
                            <IconClose size={12} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* 折叠的经典场景灵感种子（保留热插拔模板，不限制想象力） */}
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
            )}
          </div>

          {/* 底部固定操作栏 */}
          <div className="ps-control-footer">
            {railTab === 'campaigns' ? (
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
                      : '点击上方按钮让 Agent 自动策划多场景写真，或切换到自由想法裂变'}
                  </span>
                </div>
              )
            ) : (
              <>
                <div className="ps-batch-row">
                  <span className="ip-muted-note">
                    多镜差异化张数（每张独立背景/机位）
                  </span>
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

        {/* 右侧：逐张实时刷出画布 + 异步 QA 黄牌 + 一键带去图文/视频 + 相册历史 */}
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
              } ${!activeCandidate ? 'empty-champagne' : ''}`}
            >
              {activeCandidate ? (
                <img src={activeCandidate.imageUrl} alt={activeShoot?.title || '场景写真'} />
              ) : (
                <div className="champagne-empty-inner">
                  <div className="champagne-top-badge">
                    <span className="black-dot-icon">
                      <IconSparkles size={13} />
                    </span>
                    <span>Agent 视觉运营 · 多场景差异化大片</span>
                  </div>
                  <div className="champagne-hero-copy">
                    <h2 className="champagne-serif-title">
                      让 Agent 替「{persona.name}」自动策划并拍完多组生活照
                    </h2>
                    <p className="champagne-sub">
                      不再局限于几个静态模板，也不再只出 1 张或同图抽卡。左侧可让 Agent 一次产出 5 套不同背景/场景的运营企划，或输入任意一句话自动裂变 4~6 张不同机位大片，成片将逐张实时刷出。
                    </p>
                  </div>
                </div>
              )}

              {/* 右上角实时进度、状态与 QA 黄牌 */}
              {activeShoot && (activeCandidate || isActiveShootGenerating) && (
                <div className="corner-badges">
                  {isActiveShootGenerating && (
                    <span className="micro-pill ps-live-pill">
                      <span className="ps-live-dot" />
                      正在拍摄 {completedCount} / {plannedCount} 张…
                    </span>
                  )}
                  {activeCandidate && (
                    <span className="micro-pill">
                      {activeCandidate.shotTitle || activeShoot.sceneName} · {activeCandidate.aspectRatio}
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
                      约束重修版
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
                      className="micro-pill"
                      data-testid="photo-qa-error-badge"
                      style={{
                        cursor: 'pointer',
                        borderColor: 'rgba(217, 83, 79, 0.45)',
                        color: '#b43c38',
                      }}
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
                          {retryingQaIds[activeCandidate.id] ? '正在重新质检…' : '重新质检（不扣费）'}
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
                </div>
              )}
            </div>

            {/* 成片动作条 + 当前镜位信息 */}
            {activeShoot && activeCandidate && (
              <div className="ps-action-bar">
                <div className="ps-director-summary">
                  {activeCandidate.shotTitle && (
                    <div className="ps-shot-caption-head">
                      <strong>{activeCandidate.shotTitle}</strong>
                      {activeCandidate.shotType && (
                        <span className="ps-ratio-mini">{activeCandidate.shotType}</span>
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
                <div className="ps-action-buttons">
                  <button
                    type="button"
                    className="btn-flat primary"
                    disabled={Boolean(busyLabel) || sendingToPost}
                    onClick={() => void handleSendShootToPost()}
                  >
                    <IconSparkles size={13} />
                    {sendingToPost
                      ? '正在配爆款文案…'
                      : `整组带去图文工坊配文案 (${activeShoot.candidates.length}图)`}
                  </button>
                  <button
                    type="button"
                    className="btn-flat ps-colab-refine-btn"
                    disabled={Boolean(busyLabel)}
                    title={
                      colabStatus?.ready
                        ? '使用 Colab FLUX.1 Dev + Amateur LoRA 二次实拍重绘，洗掉塑料感并保留原图对比（0 额外扣费）'
                        : '需先连接 Colab ComfyUI 算力，点击可尝试执行真拍重绘'
                    }
                    onClick={() => void handleColabRefineCandidate()}
                  >
                    <IconSparkles size={13} />
                    ⚡ Colab 真拍洗 AI
                  </button>
                  <button
                    type="button"
                    className="btn-flat"
                    disabled={Boolean(busyLabel)}
                    onClick={() => void onSendToVideo(activeShoot, activeCandidate)}
                  >
                    <IconFilm size={13} /> 转动态视频
                  </button>
                  <button
                    type="button"
                    className="btn-flat"
                    disabled={Boolean(busyLabel)}
                    title="保持本组风格，再让 Agent 裂变 4 张不同背景/机位"
                    onClick={() => void handleSpinMoreFromShoot(activeShoot)}
                  >
                    <IconImagePlus size={13} /> 再裂变 4 张
                  </button>
                  <a
                    className="btn-flat"
                    href={activeCandidate.imageUrl}
                    download={`${persona.name}-${activeShoot.sceneId}-${activeCandidate.id}.png`}
                    style={{ textDecoration: 'none' }}
                  >
                    <IconDownload size={13} /> 下载
                  </a>
                  <button
                    type="button"
                    className="btn-flat"
                    onClick={() => void handleToggleStar()}
                  >
                    {activeShoot.starred ? '★ 已收藏' : '☆ 收藏'}
                  </button>
                  <button
                    type="button"
                    className="icon-pill-btn"
                    style={{ width: 34, height: 34 }}
                    title="删除当前写真"
                    onClick={() => void handleDeleteCandidate()}
                  >
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>
            )}

            {/* 当前组的多张差异化缩略条 + 实时拍摄中占位骨架 */}
            {activeShoot && (activeShoot.candidates.length > 1 || remainingSkeletons > 0) && (
              <div className="quiet-filmstrip">
                {activeShoot.candidates.map((c, idx) => {
                  const selected = c.id === activeCandidate?.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`film-chip ${selected ? 'active' : ''}`}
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
                      {c.qaReview?.status === 'pass' && (
                        <span className="film-dot" style={{ background: 'var(--lime-check)' }} />
                      )}
                      {c.qaReview?.status === 'warning' && (
                        <span className="film-dot" style={{ background: 'var(--amber)' }} />
                      )}
                      {c.qaReview?.status === 'error' && (
                        <span
                          className="film-dot"
                          title="质检未完成"
                          style={{ background: '#d9534f' }}
                        />
                      )}
                      {c.qaReview?.status === 'pending' && (
                        <span
                          className="film-dot"
                          title="视觉质检中"
                          style={{ background: '#9aa0a6' }}
                        />
                      )}
                    </button>
                  );
                })}
                {Array.from({ length: remainingSkeletons }, (_, i) => (
                  <div key={`skel-${i}`} className="film-chip ps-film-skeleton" title="正在拍摄中…">
                    <span className="ps-skel-pulse" />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 底部：本 IP 历史写真相册（含批量进行中进度显示） */}
          {personaShoots.length > 0 && (
            <div className="ps-history-bar">
              <div className="ps-history-label">
                {persona.name} 的写真相册（{personaShoots.length} 组
                {hasAnyGenerating ? ' · 后台并发拍摄中' : ''}）
              </div>
              <div className="ps-history-strip">
                {personaShoots.map((sh) => {
                  const cover =
                    sh.candidates.find((c) => c.id === sh.selectedCandidateId)?.imageUrl ||
                    sh.candidates[0]?.imageUrl;
                  const active = sh.id === activeShoot?.id;
                  const shPlanned = sh.plannedShotCount || sh.candidates.length;
                  return (
                    <button
                      key={sh.id}
                      type="button"
                      className={`ps-history-card ${active ? 'active' : ''}`}
                      onClick={() => {
                        setActiveShootId(sh.id);
                        setActiveCandidateId(sh.selectedCandidateId || sh.candidates[0]?.id || '');
                        setQaPopoverOpen(false);
                      }}
                    >
                      <div className="ps-history-thumb">
                        {cover ? <img src={cover} alt={sh.title} /> : <IconImagePlus size={14} />}
                      </div>
                      <div className="ps-history-meta">
                        <span className="ps-history-title">
                          {sh.starred ? '★ ' : ''}
                          {sh.title}
                        </span>
                        <span className="ip-muted-note">
                          {sh.generationStatus === 'generating'
                            ? `拍摄中 ${sh.candidates.length}/${shPlanned}`
                            : sh.generationStatus === 'error'
                              ? '拍摄失败'
                              : `${sh.candidates.length} 张 · ${sh.aspectRatio}`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
};
