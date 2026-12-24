import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from './api/client.js';
import type {
  AccountMeResponse,
  AccountProfile,
  AvatarStageEntity,
  CandidateImage,
  IpPhotoShootEntity,
  IpPlatformCardPublic,
  IpPostEntity,
  PersonaBodyProfile,
  PersonaEntity,
  PersonaVariant,
  PhotoRealismSkillPublic,
  PhotoSceneTemplatePublic,
  RefineReferenceAttachment,
  StagePrefillHandoff,
  VaultCatalogItem,
  VideoClipEntity,
  VideoCreditCosts,
  VisualStylePresetPublic,
} from './types.js';
import { AdminConsole } from './components/AdminConsole.js';
import { AvatarStageFeedView } from './components/AvatarStageFeedView.js';
import { AvatarStageView } from './components/AvatarStageView.js';
import { LanguageSwitcher } from './components/LanguageSwitcher.js';
import { MemberCenterModal } from './components/MemberCenterModal.js';
import { VideoWorkbenchView } from './components/VideoWorkbenchView.js';
import {
  IP_WORKSHOP_ENTRIES,
  IpHomeView,
  type IpWorkspaceMode,
} from './components/IpHomeView.js';
import { PhotoShootView } from './components/PhotoShootView.js';
import { PostStudioView } from './components/PostStudioView.js';
import { AssetHubView } from './components/AssetHubView.js';
import { GnmLabView } from './components/GnmLabView.js';
import { GnmStickerFactoryView } from './components/GnmStickerFactoryView.js';
import { GnmMirrorView } from './components/GnmMirrorView.js';
import { GnmOpenLabView } from './components/GnmOpenLabView.js';
import { StickerOfflineAssetsModal } from './components/StickerOfflineAssetsModal.js';
import type { GnmOfflineEngineStatus, GnmWorkerHealth } from './types/gnmLab.js';
import { PersonaSwitcher } from './components/PersonaSwitcher.js';
import { PersonaGnmPackBadge } from './components/PersonaGnmPackBadge.js';
import {
  countWorkspaceItemsForPersona,
  doesVideoClipMatchPersona,
  isPersonaFaceLocked,
  resolvePersonaSwitchOutcome,
  SIDEBAR_WORKSHOP_GROUPS,
} from './utils/personaWorkspace.js';
import { useI18n } from './i18n/index.js';
import {
  IconAlert,
  IconBlend,
  IconCheck,
  IconClose,
  IconCompare,
  IconDownload,
  IconFace,
  IconFilm,
  IconHair,
  IconHead,
  IconImagePlus,
  IconLock,
  IconOutfit,
  IconPlus,
  IconRefresh,
  IconSparkles,
  IconSunMoon,
  IconTrash,
  IconUpload,
} from './components/Icons.js';
import {
  SwapAssetDrawer,
  type FaceBlendRatio,
  type SwapToolMode,
} from './components/SwapAssetDrawer.js';
import {
  QuickCreateDialog,
  type GuidedCreatePayload,
} from './components/QuickCreateDialog.js';
import { VisualStyleTopbarSwitcher } from './components/VisualStylePicker.js';
import {
  BodyProfileEditorModal,
  countBodyProfileFields,
} from './components/BodyProfileFields.js';

const THEME_STORAGE_KEY = 'musea-studio-theme';

type StagedRefIntent = 'auto' | SwapToolMode | 'body';

interface StagedReference {
  id: string;
  name: string;
  imageUrl: string;
}

const STAGED_INTENT_KEYS: Array<{ id: StagedRefIntent; key: string }> = [
  { id: 'auto', key: 'dock.auto' },
  { id: 'blend', key: 'dock.blend' },
  { id: 'face', key: 'dock.face' },
  { id: 'head', key: 'dock.head' },
  { id: 'hair', key: 'dock.hair' },
  { id: 'outfit', key: 'dock.outfit' },
  { id: 'pose', key: 'dock.pose' },
  { id: 'body', key: 'dock.body' },
];

const BLEND_RATIO_CYCLE: Array<{ id: FaceBlendRatio; shortLabel: string }> = [
  { id: 'balanced', shortLabel: '5:5' },
  { id: 'keep_more', shortLabel: '7:3' },
  { id: 'new_more', shortLabel: '3:7' },
];

const MuseaBrandLogo: React.FC = () => (
  <svg width="28" height="28" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="museaBgInline" x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#24211D" />
        <stop offset="100%" stopColor="#12110F" />
      </linearGradient>
      <linearGradient id="museaGoldInline" x1="16" y1="12" x2="50" y2="52" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FFF2C4" />
        <stop offset="50%" stopColor="#F2CC74" />
        <stop offset="100%" stopColor="#D9A546" />
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#museaBgInline)" />
    <circle cx="30" cy="25" r="9.5" fill="url(#museaGoldInline)" />
    <path
      d="M16 49.5C16 40.9 22.3 35.5 30 35.5C37.7 35.5 44 40.9 44 49.5"
      stroke="url(#museaGoldInline)"
      strokeWidth="5.2"
      strokeLinecap="round"
    />
    <path
      d="M46.5 13L48.1 17.4L52.5 19L48.1 20.6L46.5 25L44.9 20.6L40.5 19L44.9 17.4L46.5 13Z"
      fill="#FFF3C8"
    />
  </svg>
);

function parseAvatarStageFeedRoute(): { stageId: string; showSubtitles: boolean } | null {
  if (typeof window === 'undefined') return null;
  const searchParams = new URLSearchParams(window.location.search);
  if (searchParams.get('feed') === 'avatar-stage') {
    const stageId = (searchParams.get('stageId') || '').trim();
    if (stageId) {
      return {
        stageId,
        showSubtitles: searchParams.get('subtitles') !== '0',
      };
    }
  }
  const hash = window.location.hash || '';
  const hashMatch = hash.match(/^#\/stage-feed\/([^?&#/]+)(?:\?(.*))?$/);
  if (hashMatch && hashMatch[1]) {
    const hashParams = new URLSearchParams(hashMatch[2] || '');
    return {
      stageId: decodeURIComponent(hashMatch[1]),
      showSubtitles: hashParams.get('subtitles') !== '0',
    };
  }
  return null;
}

export const App: React.FC = () => {
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')) {
    return <AdminConsole />;
  }
  const feedRoute = parseAvatarStageFeedRoute();
  if (feedRoute) {
    return (
      <AvatarStageFeedView
        stageId={feedRoute.stageId}
        showSubtitles={feedRoute.showSubtitles}
      />
    );
  }
  return <StudioWorkspace />;
};

const StudioWorkspace: React.FC = () => {
  const { t } = useI18n();
  const [personas, setPersonas] = useState<PersonaEntity[]>([]);
  const [workspaceMode, setWorkspaceMode] = useState<IpWorkspaceMode>('ip-home');
  const [ipPlatforms, setIpPlatforms] = useState<IpPlatformCardPublic[]>([]);
  const [photoScenes, setPhotoScenes] = useState<PhotoSceneTemplatePublic[]>([]);
  const [realismSkills, setRealismSkills] = useState<PhotoRealismSkillPublic[]>([]);
  const [photoShoots, setPhotoShoots] = useState<IpPhotoShootEntity[]>([]);
  const [ipPosts, setIpPosts] = useState<IpPostEntity[]>([]);
  const [stagePrefill, setStagePrefill] = useState<StagePrefillHandoff | null>(null);
  const [videoClips, setVideoClips] = useState<VideoClipEntity[]>([]);
  const [activeVideoClipId, setActiveVideoClipId] = useState<string>('');
  const [avatarStages, setAvatarStages] = useState<AvatarStageEntity[]>([]);
  const [activeAvatarStageId, setActiveAvatarStageId] = useState<string>('');
  const [videoCreditCosts, setVideoCreditCosts] = useState<VideoCreditCosts>({
    '480p': 5,
    '720p': 10,
    '1080p': 20,
  });
  const [visualStyles, setVisualStyles] = useState<VisualStylePresetPublic[]>([]);
  const [styleJustChanged, setStyleJustChanged] = useState(false);
  const [activePersonaId, setActivePersonaId] = useState<string>('');
  const [activeVariantId, setActiveVariantId] = useState<string>('');
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [vaultCount, setVaultCount] = useState<number>(2462);
  const [accountData, setAccountData] = useState<AccountMeResponse | null>(null);
  const [memberOpen, setMemberOpen] = useState(false);
  const [theme, setTheme] = useState<'atelier-light' | 'darkroom'>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'darkroom'
        ? 'darkroom'
        : 'atelier-light';
    } catch {
      return 'atelier-light';
    }
  });

  const [drawerMode, setDrawerMode] = useState<SwapToolMode | null>(null);
  const [blendRatio, setBlendRatio] = useState<FaceBlendRatio>('balanced');
  const [quickPrompt, setQuickPrompt] = useState('');
  const [stagedRefs, setStagedRefs] = useState<StagedReference[]>([]);
  const [stagedMode, setStagedMode] = useState<StagedRefIntent>('auto');
  const [dockDragOver, setDockDragOver] = useState(false);
  const dockInputRef = useRef<HTMLInputElement | null>(null);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [compareMode, setCompareMode] = useState(false);
  const [comparePos, setComparePos] = useState(50);
  const [qaOpen, setQaOpen] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [bodyModalOpen, setBodyModalOpen] = useState(false);
  const [offline3dModalOpen, setOffline3dModalOpen] = useState(false);
  const [gnmOfflineEngine, setGnmOfflineEngine] = useState<GnmOfflineEngineStatus | null>(null);
  const [gnmHealth, setGnmHealth] = useState<GnmWorkerHealth | null>(null);
  const [offlineEngineSyncTick, setOfflineEngineSyncTick] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((msg: string) => setToast(msg), []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const refreshAccount = useCallback(async () => {
    try {
      const acc = await api.getAccountMe();
      setAccountData(acc);
    } catch {
      // ignore transient error
    }
  }, []);

  const updateAccountUser = useCallback((nextUser: AccountProfile) => {
    setAccountData((prev) => (prev ? { ...prev, user: nextUser } : prev));
  }, []);

  const refreshGnmOfflineEngine = useCallback(async (notifyViews = false) => {
    try {
      const res = await api.getGnmOfflineBakeStatus();
      setGnmOfflineEngine(res.offlineEngine);
      if (notifyViews) {
        setOfflineEngineSyncTick((t) => t + 1);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const handleOpenGlobalOffline3dModal = useCallback(() => {
    setOffline3dModalOpen(true);
    void api
      .getGnmLabOverview()
      .then((ov) => {
        setGnmHealth(ov.health);
        if (ov.offlineEngine) {
          setGnmOfflineEngine(ov.offlineEngine);
        }
      })
      .catch(() => {});
  }, []);

  const loadAll = useCallback(async () => {
    const [
      pRes,
      vRes,
      accRes,
      styleRes,
      clipRes,
      stageRes,
      platformRes,
      sceneRes,
      realismRes,
      shootRes,
      postRes,
      offlineBakeRes,
    ] = await Promise.all([
      api.listPersonas(),
      api.getVaultCatalog({ limit: 1 }),
      api.getAccountMe().catch(() => null),
      api.listVisualStyles().catch(() => ({ styles: [] })),
      api.listVideoClips().catch(() => null),
      api.listAvatarStages().catch(() => null),
      api.listIpPlatforms().catch(() => ({ platforms: [] })),
      api.listPhotoScenes().catch(() => ({ scenes: [] })),
      api.listRealismSkills().catch(() => ({ skills: [] })),
      api.listPhotoShoots().catch(() => ({ shoots: [] })),
      api.listIpPosts().catch(() => ({ posts: [] })),
      api.getGnmOfflineBakeStatus().catch(() => null),
    ]);
    setPersonas(pRes.personas);
    setIpPlatforms(platformRes.platforms);
    setPhotoScenes(sceneRes.scenes);
    setRealismSkills(realismRes.skills);
    setPhotoShoots(shootRes.shoots);
    setIpPosts(postRes.posts);
    setVaultCount(vRes.totalLibraryCount || vRes.counts.all);
    if (accRes) setAccountData(accRes);
    if (styleRes?.styles) setVisualStyles(styleRes.styles);
    if (offlineBakeRes?.offlineEngine) setGnmOfflineEngine(offlineBakeRes.offlineEngine);
    if (clipRes) {
      setVideoClips(clipRes.clips);
      if (clipRes.creditCosts) setVideoCreditCosts(clipRes.creditCosts);
      if (clipRes.clips[0]) {
        setActiveVideoClipId((prev) => prev || clipRes.clips[0]!.id);
      }
    }
    if (stageRes) {
      setAvatarStages(stageRes.stages);
      if (stageRes.creditCosts) setVideoCreditCosts(stageRes.creditCosts);
      if (stageRes.stages[0]) {
        setActiveAvatarStageId((prev) => prev || stageRes.stages[0]!.id);
      }
    }
    if (pRes.personas[0]) {
      setActivePersonaId((prev) => prev || pRes.personas[0]!.id);
    }
  }, []);

  const upsertAvatarStage = useCallback((updated: AvatarStageEntity, select = false) => {
    setAvatarStages((prev) => {
      const idx = prev.findIndex((s) => s.id === updated.id);
      if (idx === -1) return [updated, ...prev];
      const next = prev.slice();
      next[idx] = updated;
      return next;
    });
    if (select) {
      setActiveAvatarStageId(updated.id);
    }
  }, []);

  const removeAvatarStage = useCallback((stageId: string) => {
    setAvatarStages((prev) => {
      const next = prev.filter((s) => s.id !== stageId);
      setActiveAvatarStageId((cur) => (cur === stageId ? next[0]?.id || '' : cur));
      return next;
    });
  }, []);

  const upsertVideoClip = useCallback((updated: VideoClipEntity, select = false) => {
    setVideoClips((prev) => {
      const idx = prev.findIndex((c) => c.id === updated.id);
      if (idx === -1) return [updated, ...prev];
      const next = prev.slice();
      next[idx] = updated;
      return next;
    });
    if (select) {
      setActiveVideoClipId(updated.id);
    }
  }, []);

  const removeVideoClip = useCallback((clipId: string) => {
    setVideoClips((prev) => {
      const next = prev.filter((c) => c.id !== clipId);
      setActiveVideoClipId((cur) => (cur === clipId ? next[0]?.id || '' : cur));
      return next;
    });
  }, []);

  const upsertPhotoShoot = useCallback((updated: IpPhotoShootEntity) => {
    setPhotoShoots((prev) => {
      const idx = prev.findIndex((s) => s.id === updated.id);
      if (idx === -1) return [updated, ...prev];
      const next = prev.slice();
      next[idx] = updated;
      return next;
    });
  }, []);

  const upsertPhotoShootsBatch = useCallback((items: IpPhotoShootEntity[]) => {
    if (items.length === 0) return;
    setPhotoShoots((prev) => {
      const byId = new Map<string, IpPhotoShootEntity>();
      for (const s of prev) byId.set(s.id, s);
      for (const s of items) byId.set(s.id, s);
      return Array.from(byId.values()).sort(
        (a, b) =>
          b.createdAt.localeCompare(a.createdAt) || b.updatedAt.localeCompare(a.updatedAt)
      );
    });
  }, []);

  const removePhotoShoot = useCallback((shootId: string) => {
    setPhotoShoots((prev) => prev.filter((s) => s.id !== shootId));
  }, []);

  const upsertIpPost = useCallback((updated: IpPostEntity) => {
    setIpPosts((prev) => {
      const idx = prev.findIndex((p) => p.id === updated.id);
      if (idx === -1) return [updated, ...prev];
      const next = prev.slice();
      next[idx] = updated;
      return next;
    });
  }, []);

  const removeIpPost = useCallback((postId: string) => {
    setIpPosts((prev) => prev.filter((p) => p.id !== postId));
  }, []);

  const handleConvertPostToSpokenVideo = useCallback(
    (post: IpPostEntity) => {
      setDrawerMode(null);
      setStagePrefill({
        personaId: post.personaId,
        speechScript: post.spokenScript || post.body.slice(0, 120),
        title: post.title,
        nonce: Date.now(),
      });
      setWorkspaceMode('avatar-stage');
      notify(`已将「${post.title}」的口播稿与主角带入数字主播台，点击生成即可拍配套短视频`);
    },
    [notify]
  );

  const handleSendPhotoShootToPost = useCallback(
    async (shoot: IpPhotoShootEntity, orderedCandidateIds?: string[]) => {
      setDrawerMode(null);
      try {
        const hasPicked = Array.isArray(orderedCandidateIds) && orderedCandidateIds.length > 0;
        const res = await api.createIpPostFromShoot({
          shootId: shoot.id,
          platformId: shoot.platformId,
          orderedCandidateIds: hasPicked ? orderedCandidateIds : undefined,
        });
        upsertIpPost(res.post);
        setWorkspaceMode('post-studio');
        notify(
          `已将「${shoot.title}」的${hasPicked ? '精选 ' : ''}${res.post.slides.length} 张写真零消耗带入图文工坊并配好爆款文案`
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : '带去图文工坊配文案失败');
      }
    },
    [upsertIpPost, notify]
  );

  const handleSendPhotoToVideo = useCallback(
    async (shoot: IpPhotoShootEntity, candidate: CandidateImage) => {
      setDrawerMode(null);
      try {
        const res = await api.createVideoClip({
          title: `${shoot.personaName} · ${shoot.sceneName}动态`,
          synopsis: shoot.directorSummary || `${shoot.sceneName}自然动态镜头，延续原图光影与人物神态`,
          personaIds: [shoot.personaId],
          aspectRatio: candidate.aspectRatio,
          durationSec: 5,
          resolution: '480p',
          visualStyle: shoot.visualStyle,
          extraSlots: [
            {
              id: `slot-shoot-${candidate.id}`,
              name: `${shoot.sceneName}写真（首帧场景参考）`,
              imageUrl: candidate.imageUrl,
              source: 'upload',
              personaId: shoot.personaId,
              personaName: shoot.personaName,
              roleHint: '首帧场景构图、光影与人物姿态延续',
            },
          ],
        });
        upsertVideoClip(res.clip, true);
        setWorkspaceMode('video');
        notify(`已将「${shoot.title}」写真带入视频工作台，可直接策划并生成动态视频`);
      } catch (err) {
        notify(err instanceof Error ? err.message : '带入视频工作台失败');
      }
    },
    [upsertVideoClip, notify]
  );

  const handleOpenVideoFromPersona = useCallback(
    async (persona: PersonaEntity | null) => {
      setDrawerMode(null);
      if (!persona) {
        setWorkspaceMode('video');
        return;
      }
      // 若该人物已存在尚在编辑中的空白/未定稿片段则直接打开，否则自动带入锁脸与三视图创建新片段
      const existingDraft = videoClips.find(
        (c) =>
          (c.primaryPersonaId === persona.id ||
            c.referencedPersonaIds.includes(persona.id)) &&
          c.candidates.length === 0
      );
      if (existingDraft) {
        setActiveVideoClipId(existingDraft.id);
        setWorkspaceMode('video');
        notify(`已进入「${persona.name}」的视频工作台`);
        return;
      }
      try {
        const res = await api.createVideoClip({
          personaIds: [persona.id],
          aspectRatio: '9:16',
          durationSec: 5,
          resolution: '480p',
          visualStyle: persona.profile.visualStyle,
        });
        upsertVideoClip(res.clip, true);
        setWorkspaceMode('video');
        notify(`已带入「${persona.name}」的定妆资产进入视频工作台`);
      } catch (err) {
        notify(err instanceof Error ? err.message : '打开视频工作台失败');
      }
    },
    [videoClips, upsertVideoClip, notify]
  );

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activePersona = useMemo(
    () => personas.find((p) => p.id === activePersonaId) || personas[0] || null,
    [personas, activePersonaId]
  );

  const faceMasterVariant: PersonaVariant | null = useMemo(() => {
    if (!activePersona) return null;
    return (
      activePersona.variants.find(
        (v) => v.id === activePersona.faceLockVariantId || v.isFaceLockMaster
      ) || null
    );
  }, [activePersona]);

  const turnaroundVariant: PersonaVariant | null = useMemo(() => {
    if (!activePersona) return null;
    return activePersona.variants.find((v) => !v.isFaceLockMaster) || null;
  }, [activePersona]);

  useEffect(() => {
    if (!activePersona) return;
    const stillValid = activePersona.variants.some((v) => v.id === activeVariantId);
    if (!stillValid) {
      const preferred = faceMasterVariant || turnaroundVariant || activePersona.variants[0];
      setActiveVariantId(preferred?.id || '');
      setSelectedCandidateId(preferred?.committedCandidateId || preferred?.candidates[0]?.id || null);
      setCompareMode(false);
      setQaOpen(false);
    }
  }, [activePersona, activeVariantId, faceMasterVariant, turnaroundVariant]);

  const activeVariant: PersonaVariant | null = useMemo(() => {
    if (!activePersona) return null;
    return (
      activePersona.variants.find((v) => v.id === activeVariantId) ||
      activePersona.variants[0] ||
      null
    );
  }, [activePersona, activeVariantId]);

  const activeCandidate: CandidateImage | null = useMemo(() => {
    if (!activeVariant || !activeVariant.candidates.length) return null;
    if (selectedCandidateId) {
      const hit = activeVariant.candidates.find((c) => c.id === selectedCandidateId);
      if (hit) return hit;
    }
    if (activeVariant.committedCandidateId) {
      const committed = activeVariant.candidates.find(
        (c) => c.id === activeVariant.committedCandidateId
      );
      if (committed) return committed;
    }
    return activeVariant.candidates[0] || null;
  }, [activeVariant, selectedCandidateId]);

  const compareBaselineUrl = useMemo(() => {
    if (!activeVariant || !activeCandidate) return null;
    if (
      activeVariant.committedImageUrl &&
      activeVariant.committedImageUrl !== activeCandidate.imageUrl
    ) {
      return activeVariant.committedImageUrl;
    }
    return activeVariant.candidates.find((c) => c.id !== activeCandidate.id)?.imageUrl || null;
  }, [activeVariant, activeCandidate]);

  const upsertPersona = useCallback((next: PersonaEntity) => {
    setPersonas((prev) => {
      const exists = prev.some((p) => p.id === next.id);
      return exists ? prev.map((p) => (p.id === next.id ? next : p)) : [next, ...prev];
    });
  }, []);

  useEffect(() => {
    if (!activePersona) return;
    const hasPending = activePersona.variants.some((v) =>
      v.candidates.some((c) => c.qaReview?.status === 'pending')
    );
    if (!hasPending) return;
    const timer = setInterval(() => {
      void api
        .getPersona(activePersona.id)
        .then((res) => upsertPersona(res.persona))
        .catch(() => {});
    }, 3500);
    return () => clearInterval(timer);
  }, [activePersona, upsertPersona]);

  const isPortraitMode = Boolean(
    activeVariant && (activeVariant.isFaceLockMaster || activeVariant.aspectRatio === '3:4')
  );
  const isCommitted = Boolean(
    activeVariant &&
      activeCandidate &&
      (activeVariant.committedCandidateId === activeCandidate.id ||
        activeVariant.committedImageUrl === activeCandidate.imageUrl)
  );
  const isActiveCandidateUploaded = Boolean(
    activeCandidate &&
      (activeCandidate.source === 'upload' || activeCandidate.id.startsWith('cand-up-'))
  );

  const handleSelectMode = async (target: 'headshot' | 'turnaround') => {
    if (!activePersona) return;
    setCompareMode(false);
    setQaOpen(false);
    if (target === 'headshot') {
      if (faceMasterVariant) {
        setActiveVariantId(faceMasterVariant.id);
        setSelectedCandidateId(
          faceMasterVariant.committedCandidateId || faceMasterVariant.candidates[0]?.id || null
        );
      } else {
        const res = await api.createVariant(activePersona.id, {
          variantLabel: '大头照',
          isFaceLockMaster: true,
        });
        upsertPersona(res.persona);
        const created = res.persona.variants.find((v) => v.isFaceLockMaster);
        if (created) setActiveVariantId(created.id);
      }
    } else {
      if (turnaroundVariant) {
        setActiveVariantId(turnaroundVariant.id);
        setSelectedCandidateId(
          turnaroundVariant.committedCandidateId || turnaroundVariant.candidates[0]?.id || null
        );
      } else {
        const res = await api.createVariant(activePersona.id, {
          variantLabel: '标准定妆照',
          isFaceLockMaster: false,
        });
        upsertPersona(res.persona);
        const created = res.persona.variants.find((v) => !v.isFaceLockMaster);
        if (created) setActiveVariantId(created.id);
      }
    }
  };

  const handleGenerate = async () => {
    if (!activePersona || !activeVariant || busyLabel) return;
    setStyleJustChanged(false);
    setBusyLabel(isPortraitMode ? t('busy.headshot') : t('busy.turnaround'));
    try {
      const res = await api.generateVariant(activePersona.id, activeVariant.id, {
        batchCount: 1,
      });
      upsertPersona(res.persona);
      if (res.account) updateAccountUser(res.account);
      if (res.candidates[0]) setSelectedCandidateId(res.candidates[0].id);
      notify(t('toast.genDone'));
    } catch (err) {
      if (err instanceof ApiError && (err.status === 402 || err.code === 'QUOTA_EXCEEDED')) {
        setMemberOpen(true);
      }
      notify(err instanceof Error ? err.message : '生成失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const runSwapOrRefine = async (params: {
    label: string;
    message: string;
    attachments?: RefineReferenceAttachment[];
    discardSelfBase?: boolean;
  }) => {
    if (!activePersona || !activeVariant || busyLabel) return;
    setStyleJustChanged(false);
    setDrawerMode(null);
    setBusyLabel(params.label);
    try {
      const res = await api.chatRefine(activePersona.id, activeVariant.id, {
        message: params.message,
        attachments: params.attachments,
        baseCandidateImageUrl: params.discardSelfBase ? undefined : activeCandidate?.imageUrl,
        discardSelfBase: params.discardSelfBase,
        batchCount: 1,
      });
      upsertPersona(res.persona);
      if (res.account) updateAccountUser(res.account);
      if (res.executedCandidates?.[0]) {
        setSelectedCandidateId(res.executedCandidates[0].id);
      }
      notify(t('toast.refineDone'));
    } catch (err) {
      if (err instanceof ApiError && (err.status === 402 || err.code === 'QUOTA_EXCEEDED')) {
        setMemberOpen(true);
      }
      notify(err instanceof Error ? err.message : '精修失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const buildBlendRatioClause = (ratio: FaceBlendRatio) =>
    ratio === 'keep_more'
      ? '以当前人物面孔为主（约 70% 当前脸 + 30% 参考脸）'
      : ratio === 'new_more'
        ? '以参考脸为主（约 30% 当前脸 + 70% 参考脸）'
        : '两张脸均衡融合（约 50% 当前脸 + 50% 参考脸）';

  const handleApplyDrawerItem = (mode: SwapToolMode, item: VaultCatalogItem) => {
    const imgUrl = item.fullImageUrl || item.thumbUrl;
    const attachments: RefineReferenceAttachment[] = imgUrl
      ? [
          {
            id: `v-${item.id}`,
            name: item.title,
            imageUrl: imgUrl,
            source: 'yolioku',
            partHint: mode === 'head' || mode === 'blend' ? 'face' : mode,
          },
        ]
      : [];

    const ratioClause = buildBlendRatioClause(blendRatio);
    const promptMap: Record<SwapToolMode, string> = {
      face: imgUrl
        ? `换脸：保持当前发型与服装不变，将人物面部五官与骨相替换为参考图「${item.title}」的脸部特征`
        : `换脸：将人物脸型骨相调整为「${item.title}」`,
      blend: `融脸（双脸融合·全新高清重绘）：将当前人物脸部与参考图「${item.title}」进行自然融脸，${ratioClause}，融合两者五官与骨相优势，务必基于两张脸的特征全新重新生成一张高清锐利新图，严禁在原图底图上修改叠绘导致画质发糊`,
      head: imgUrl
        ? `换头：保持当前服装与身材比例不变，将人物整个头部五官、脸型与头型气质替换为参考图「${item.title}」`
        : `换头：保持服装不变，整体重塑头部气质为「${item.title}」`,
      hair: imgUrl
        ? `换发型：保持人物面部五官与当前衣服不变，将发型替换为参考图「${item.title}」`
        : `换发型：保持五官与衣服不变，发型改为「${item.title}」`,
      outfit: imgUrl
        ? `换衣服：严格锁死人物五官骨相与发型不变，将全身上下装穿搭与鞋履替换为参考图「${item.title}」`
        : `换衣服：替换为「${item.title}」`,
      pose: `换姿势：严格锁死人物五官骨相、发型与当前整套穿搭不变，仅将人物身体姿态与拍摄视角切换为白底无脸姿势参考图「${item.title}」，严禁保留灰模材质与纯白人偶质感`,
    };

    const labelMap: Record<SwapToolMode, string> = {
      face: '正在换脸…',
      blend: '正在双脸融合全新重绘…',
      head: '正在换头…',
      hair: '正在换发型…',
      outfit: '正在换衣服…',
      pose: '正在按姿势库换姿势…',
    };

    void runSwapOrRefine({
      label: labelMap[mode],
      message: promptMap[mode],
      attachments,
    });
  };

  const handleUploadSwapRef = (mode: SwapToolMode, dataUrl: string, fileName: string) => {
    const ratioClause = buildBlendRatioClause(blendRatio);
    const promptMap: Record<SwapToolMode, string> = {
      face: '换脸：保持当前发型与服装不变，将人物面部五官替换为上传参考图的人脸特征',
      blend: `融脸（双脸融合·全新高清重绘）：将当前人物脸部与上传的第二张参考脸进行自然融脸，${ratioClause}，融合两者五官与骨相优势，务必基于两张脸的特征全新重新生成一张高清锐利新图，严禁在原图底图上修改叠绘导致画质发糊`,
      head: '换头：保持当前服装与身材比例不变，将人物整个头部替换为上传参考图的人物头部',
      hair: '换发型：保持人物面部五官与当前衣服不变，将发型替换为上传参考图中的发型',
      outfit: '换衣服：严格锁死人物面部五官与发型不变，将全身穿搭与鞋履替换为上传参考图中的服装',
      pose: '换姿势：严格锁死人物面部五官、发型与当前穿搭不变，仅将人物身体姿态与镜头视角切换为上传姿势参考图的动作',
    };
    void runSwapOrRefine({
      label: mode === 'blend' ? '正在双脸融合全新重绘…' : '正在应用参考图…',
      message: promptMap[mode],
      attachments: [
        {
          id: `up-${Date.now()}`,
          name: fileName,
          imageUrl: dataUrl,
          source: 'upload',
          partHint: mode === 'head' || mode === 'blend' ? 'face' : mode,
        },
      ],
    });
  };

  const stageImageFiles = useCallback(
    (files: File[], preferredMode?: SwapToolMode) => {
      const imageFiles = files.filter((f) => f.type.startsWith('image/'));
      if (imageFiles.length === 0) return;

      const targetMode = preferredMode || drawerMode || null;
      if (targetMode) {
        setStagedMode(targetMode);
      }

      imageFiles.slice(0, 4).forEach((file, idx) => {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          if (!dataUrl) return;
          setStagedRefs((prev) => {
            if (prev.length >= 4) return prev;
            return [
              ...prev,
              {
                id: `ref-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
                name: file.name || `粘贴参考图 ${prev.length + 1}`,
                imageUrl: dataUrl,
              },
            ];
          });
        };
        reader.readAsDataURL(file);
      });

      notify(t('toast.pastedRef'));
      setTimeout(() => dockInputRef.current?.focus(), 20);
    },
    [drawerMode, notify, t]
  );

  // 全局支持 ⌘V / Ctrl+V 直接粘贴剪贴板图片到输入框/参考托盘（仅在人物工坊且新建弹窗关闭时生效）
  useEffect(() => {
    if (createOpen || workspaceMode !== 'persona') return;
    const onGlobalPaste = (e: ClipboardEvent) => {
      if (workspaceMode !== 'persona') return;
      const items = e.clipboardData?.items;
      const files: File[] = [];
      if (items) {
        for (const item of Array.from(items)) {
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file) files.push(file);
          }
        }
      }
      if (files.length === 0 && e.clipboardData?.files?.length) {
        for (const file of Array.from(e.clipboardData.files)) {
          if (file.type.startsWith('image/')) files.push(file);
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        stageImageFiles(files, drawerMode || undefined);
      }
    };
    window.addEventListener('paste', onGlobalPaste);
    return () => window.removeEventListener('paste', onGlobalPaste);
  }, [createOpen, workspaceMode, drawerMode, stageImageFiles]);

  const handleDockFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    if (list.length > 0) {
      stageImageFiles(list, drawerMode || undefined);
    }
    e.target.value = '';
  };

  const handleDockDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDockDragOver(false);
    const list = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (list.length > 0) {
      stageImageFiles(list, drawerMode || undefined);
    }
  };

  const cycleBlendRatio = () => {
    const idx = BLEND_RATIO_CYCLE.findIndex((r) => r.id === blendRatio);
    const next = BLEND_RATIO_CYCLE[(idx + 1) % BLEND_RATIO_CYCLE.length]!;
    setBlendRatio(next.id);
  };

  const submitStagedRefsGeneration = () => {
    if (stagedRefs.length === 0) return;
    const text = quickPrompt.trim();
    const effectiveMode: StagedRefIntent =
      stagedMode === 'auto' ? drawerMode || 'auto' : stagedMode;
    const partHint =
      effectiveMode === 'auto'
        ? undefined
        : effectiveMode === 'head' || effectiveMode === 'blend'
          ? 'face'
          : effectiveMode;
    const attachments: RefineReferenceAttachment[] = stagedRefs.map((ref) => ({
      id: ref.id,
      name: ref.name,
      imageUrl: ref.imageUrl,
      source: 'upload',
      partHint,
    }));
    const ratioClause = buildBlendRatioClause(blendRatio);
    const extraClause = text ? `；补充要求：${text}` : '';
    const isFreshFromRef = !activeCandidate;
    const autoFreshMessage = isPortraitMode
      ? `参考所附图片的人物气质、五官风格与发型，全新生成 3:4 正面锁脸大头照${extraClause}`
      : `参考所附图片的穿搭造型、配饰发型与整体风格，基于人物锁脸母版全新生成完整标准定妆照（保留当前锁脸五官，不照搬参考图原人物脸部与背景）${extraClause}`;
    const modeMessages: Record<StagedRefIntent, string> = {
      auto: isFreshFromRef
        ? autoFreshMessage
        : text || '参考所附图片对当前人物进行精准精修',
      blend: `融脸（双脸融合·全新高清重绘）：将当前人物脸部与贴入的参考脸进行自然融脸，${ratioClause}，融合两者五官与骨相优势，务必基于两张脸的特征全新重新生成一张高清锐利新图，严禁在原图底图上修改叠绘导致画质发糊${extraClause}`,
      face: `换脸：保持当前发型与服装不变，将人物面部五官与骨相替换为参考图的人脸特征${extraClause}`,
      head: `换头：保持当前服装与身材比例不变，将人物整个头部替换为参考图的人物头部${extraClause}`,
      hair: `换发型：保持人物面部五官与当前衣服不变，将发型替换为参考图中的发型${extraClause}`,
      outfit: `换衣服：严格锁死人物面部五官与发型不变，将全身穿搭与鞋履替换为参考图中的服装${extraClause}`,
      pose: `换姿势：严格锁死人物面部五官、发型与当前穿搭不变，仅将身体姿态与镜头视角切换为参考姿势图的动作${extraClause}`,
      body: `调整身材比例：严格锁死人物面部五官、发型与当前穿搭风格不变，参考附图的身高比例、骨架与胸腰臀曲线轮廓，同步重塑正/侧/背三视图身材体态${extraClause}`,
    };
    const modeLabels: Record<StagedRefIntent, string> = {
      auto: isFreshFromRef
        ? isPortraitMode
          ? t('busy.headshot')
          : t('busy.turnaround')
        : '正在按参考图精修…',
      blend: '正在双脸融合全新重绘…',
      face: '正在换脸…',
      head: '正在换头…',
      hair: '正在换发型…',
      outfit: '正在换衣服…',
      pose: '正在按参考姿势重绘…',
      body: '正在按参考身材重塑定妆照…',
    };

    setStagedRefs([]);
    setQuickPrompt('');
    setStagedMode('auto');
    void runSwapOrRefine({
      label: modeLabels[effectiveMode],
      message: modeMessages[effectiveMode],
      attachments,
      discardSelfBase: isFreshFromRef,
    });
  };

  const handleQuickPromptSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = quickPrompt.trim();

    if (stagedRefs.length > 0) {
      submitStagedRefsGeneration();
      return;
    }

    if (!text) {
      void handleGenerate();
      return;
    }
    setQuickPrompt('');
    void runSwapOrRefine({
      label: '正在精修生成…',
      message: text,
    });
  };

  const handleDeleteCandidate = async (cand: CandidateImage) => {
    if (!activePersona || !activeVariant || busyLabel) return;
    const wasUploaded = cand.source === 'upload' || cand.id.startsWith('cand-up-');
    try {
      const res = await api.deleteCandidate(activePersona.id, activeVariant.id, cand.id);
      upsertPersona(res.persona);
      const nextVar = res.persona.variants.find((v) => v.id === activeVariant.id);
      setSelectedCandidateId(nextVar?.committedCandidateId || nextVar?.candidates[0]?.id || null);
      setCompareMode(false);
      setQaOpen(false);
      notify(wasUploaded ? t('toast.undoUploadDone') : t('toast.deleteCandDone'));
    } catch (err) {
      notify(err instanceof Error ? err.message : '删除失败');
    }
  };

  const handleConvertCandidateToRef = async (cand: CandidateImage) => {
    if (!activePersona || !activeVariant || busyLabel) return;
    const refUrl = cand.imageUrl;
    try {
      const res = await api.deleteCandidate(activePersona.id, activeVariant.id, cand.id);
      upsertPersona(res.persona);
      const nextVar = res.persona.variants.find((v) => v.id === activeVariant.id);
      setSelectedCandidateId(nextVar?.committedCandidateId || nextVar?.candidates[0]?.id || null);
      setCompareMode(false);
      setQaOpen(false);
      setStagedMode('auto');
      setStagedRefs((prev) => {
        if (prev.some((item) => item.imageUrl === refUrl) || prev.length >= 4) return prev;
        return [
          ...prev,
          {
            id: `ref-from-upload-${Date.now()}`,
            name: `${activeVariant.variantLabel}参考图`,
            imageUrl: refUrl,
          },
        ];
      });
      notify(t('toast.convertedToRef'));
      setTimeout(() => dockInputRef.current?.focus(), 20);
    } catch (err) {
      notify(err instanceof Error ? err.message : '转换参考图失败');
    }
  };

  const handleUploadCanvas = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activePersona || !activeVariant) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await api.uploadVariantImage(
          activePersona.id,
          activeVariant.id,
          String(reader.result || '')
        );
        upsertPersona(res.persona);
        const updatedVar = res.persona.variants.find((v) => v.id === activeVariant.id);
        setSelectedCandidateId(
          updatedVar?.committedCandidateId || updatedVar?.candidates[0]?.id || null
        );
        setCompareMode(false);
        setQaOpen(false);
        notify(t('toast.baseSet'));
      } catch (err) {
        notify(err instanceof Error ? err.message : '上传失败');
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleCreatePersona = async (opts: GuidedCreatePayload) => {
    try {
      let created: PersonaEntity;
      let expandedDraft: {
        name: string;
        tagline: string;
        roleBadge: string;
        profile: PersonaEntity['profile'];
      } | null = null;

      if (opts.brief.length >= 4) {
        try {
          const { draft } = await api.expandPersonaBrief(opts.brief, opts.visualStyle);
          expandedDraft = draft;
        } catch {
          expandedDraft = null;
        }
      }

      const patch = opts.profilePatch || {};
      const resolvedVisualStyle = opts.visualStyle || patch.visualStyle;
      const mergedProfile = expandedDraft
        ? {
            ...expandedDraft.profile,
            ...(resolvedVisualStyle ? { visualStyle: resolvedVisualStyle } : {}),
            ...(patch.gender ? { gender: patch.gender } : {}),
            ...(patch.archetype ? { archetype: patch.archetype } : {}),
            ...(patch.ageAndIdentity ? { ageAndIdentity: patch.ageAndIdentity } : {}),
            ...(patch.facialAndBodyAnchor
              ? {
                  facialAndBodyAnchor: `${patch.facialAndBodyAnchor}${
                    expandedDraft.profile.facialAndBodyAnchor
                      ? `；${expandedDraft.profile.facialAndBodyAnchor}`
                      : ''
                  }`,
                }
              : {}),
            ...(patch.hairstyleSummary && patch.hairstyleSummary.length > 0
              ? { hairstyleSummary: patch.hairstyleSummary }
              : {}),
            ...(patch.outfitSummary && patch.outfitSummary.length > 0
              ? { outfitSummary: patch.outfitSummary }
              : {}),
            ...(patch.bodyProfile ? { bodyProfile: patch.bodyProfile } : {}),
            ...(patch.tags && patch.tags.length > 0 ? { tags: patch.tags } : {}),
          }
        : {
            ...patch,
            ...(resolvedVisualStyle ? { visualStyle: resolvedVisualStyle } : {}),
          };

      const res = await api.createPersona({
        name: opts.name || expandedDraft?.name || opts.brief.slice(0, 10) || '新人物',
        tagline: opts.tagline || expandedDraft?.tagline || opts.brief,
        roleBadge: opts.roleBadge || expandedDraft?.roleBadge || '原创人物',
        profile: { ...mergedProfile, ipStrategy: opts.ipStrategy },
        initialImageUrl: opts.initialImageUrl,
        portraitConsent: opts.portraitConsent,
      });
      created = res.persona;

      upsertPersona(created);
      setActivePersonaId(created.id);
      setWorkspaceMode('ip-home');
      setStyleJustChanged(false);
      const firstFace = created.variants.find((v) => v.isFaceLockMaster) || created.variants[0];
      if (firstFace) setActiveVariantId(firstFace.id);
      notify(`已创建「${created.name}」`);
    } catch (err) {
      notify(err instanceof Error ? err.message : '创建失败');
    }
  };

  const handleSwitchPersonaVisualStyle = async (preset: VisualStylePresetPublic) => {
    if (!activePersona || busyLabel) return;
    try {
      const res = await api.updatePersona(activePersona.id, {
        profile: {
          visualStyle: {
            category: preset.category,
            presetId: preset.id,
          },
        },
      });
      upsertPersona(res.persona);
      setStyleJustChanged(true);
      notify(t('toast.styleSwitched', { style: preset.name }));
    } catch (err) {
      notify(err instanceof Error ? err.message : '切换画风失败');
    }
  };

  const handleSaveBodyProfile = async (
    nextBody: PersonaBodyProfile | undefined,
    regenerateTurnaround: boolean
  ) => {
    if (!activePersona || busyLabel) return;
    try {
      const res = await api.updatePersona(activePersona.id, {
        profile: {
          bodyProfile: nextBody || {},
        },
      });
      let latestPersona = res.persona;
      upsertPersona(latestPersona);

      if (!regenerateTurnaround) {
        notify(nextBody ? '已保存身材比例与体态设定' : '已恢复默认身材设定');
        return;
      }

      let targetVariant = latestPersona.variants.find((v) => !v.isFaceLockMaster);
      if (!targetVariant) {
        const createdRes = await api.createVariant(latestPersona.id, {
          variantLabel: '标准定妆照',
          isFaceLockMaster: false,
        });
        latestPersona = createdRes.persona;
        upsertPersona(latestPersona);
        targetVariant = latestPersona.variants.find((v) => !v.isFaceLockMaster);
      }
      if (!targetVariant) return;

      setActiveVariantId(targetVariant.id);
      setStyleJustChanged(false);
      setBusyLabel(t('busy.turnaround'));
      try {
        const genRes = await api.generateVariant(latestPersona.id, targetVariant.id, {
          batchCount: 1,
          forceRefreshPrompt: true,
        });
        upsertPersona(genRes.persona);
        if (genRes.account) updateAccountUser(genRes.account);
        if (genRes.candidates[0]) setSelectedCandidateId(genRes.candidates[0].id);
        notify('已按新身材比例生成标准定妆照');
      } catch (err) {
        if (err instanceof ApiError && (err.status === 402 || err.code === 'QUOTA_EXCEEDED')) {
          setMemberOpen(true);
        }
        notify(err instanceof Error ? err.message : '生成失败');
      } finally {
        setBusyLabel(null);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : '保存身材设定失败');
    }
  };

  const qa = activeCandidate?.qaReview;

  const workspaceCounts = useMemo(
    () =>
      countWorkspaceItemsForPersona({
        personaId: activePersona?.id,
        photoShoots,
        ipPosts,
        videoClips,
        avatarStages,
      }),
    [activePersona?.id, photoShoots, ipPosts, videoClips, avatarStages]
  );

  const activePersonaFaceLocked = useMemo(
    () => isPersonaFaceLocked(activePersona),
    [activePersona]
  );

  const workshopEntryMap = useMemo(
    () => new Map(IP_WORKSHOP_ENTRIES.map((entry) => [entry.mode, entry])),
    []
  );

  const handleSelectPersona = useCallback(
    (personaId: string) => {
      const outcome = resolvePersonaSwitchOutcome({
        currentWorkspaceMode: workspaceMode,
        targetPersonaId: personaId,
        avatarStages,
        videoClips,
      });
      setActivePersonaId(outcome.nextPersonaId);
      if (outcome.matchedStageId) {
        setActiveAvatarStageId(outcome.matchedStageId);
      }
      if (outcome.matchedClipId) {
        setActiveVideoClipId(outcome.matchedClipId);
      }
      setDrawerMode(null);
      setStyleJustChanged(false);
    },
    [workspaceMode, avatarStages, videoClips]
  );

  const handleNavigateWorkspace = (mode: IpWorkspaceMode) => {
    setDrawerMode(null);
    if (mode === 'persona') setStyleJustChanged(false);
    if (activePersona) {
      if (mode === 'avatar-stage') {
        const curStage = avatarStages.find((st) => st.id === activeAvatarStageId);
        if (!curStage || curStage.personaId !== activePersona.id) {
          const matched = avatarStages.find((st) => st.personaId === activePersona.id);
          if (matched) setActiveAvatarStageId(matched.id);
        }
      } else if (mode === 'video') {
        const curClip = videoClips.find((c) => c.id === activeVideoClipId);
        if (!curClip || !doesVideoClipMatchPersona(curClip, activePersona.id)) {
          const matched = videoClips.find((c) => doesVideoClipMatchPersona(c, activePersona.id));
          if (matched) setActiveVideoClipId(matched.id);
        }
      }
    }
    setWorkspaceMode(mode);
  };

  return (
    <div className="studio-root">
      {/* 左侧暖沙磨砂边栏：顶部先定数字人，再按创作流水线进工坊 */}
      <aside className="sand-sidebar">
        <div className="brand-row">
          <div className="brand-emblem">
            <MuseaBrandLogo />
          </div>
          <span className="brand-stack">
            <span className="brand-name">Musea</span>
            <span className="brand-sub">个人 IP 内容工厂</span>
          </span>
        </div>

        {/* 顶部全局当前数字人切换器：任何工坊下切换都不乱跳页 */}
        <div className="sidebar-section sidebar-persona-section">
          <PersonaSwitcher
            variant="sidebar"
            personas={personas}
            activePersona={activePersona}
            onSelectPersona={handleSelectPersona}
            onCreatePersona={() => setCreateOpen(true)}
            testId="sidebar-persona-switcher"
          />
        </div>

        {/* 按创作流程分组的内容工坊导航（全部围绕上方当前数字人） */}
        <div className="sidebar-section grow">
          <div className="sidebar-scroll sidebar-nav-groups">
            {SIDEBAR_WORKSHOP_GROUPS.map((group) => (
              <div key={group.id} className="sidebar-nav-group">
                <div className="sidebar-label">{group.label}</div>
                {group.modes.map((mode) => {
                  if (mode === 'ip-home') {
                    return (
                      <button
                        key="ip-home"
                        type="button"
                        className={`nav-item compact ${workspaceMode === 'ip-home' ? 'active' : ''}`}
                        onClick={() => handleNavigateWorkspace('ip-home')}
                      >
                        <span className="nav-item-left">
                          <span className="nav-icon-well">
                            <IconHead size={14} />
                          </span>
                          <span>IP 档案室</span>
                        </span>
                      </button>
                    );
                  }
                  const entry = workshopEntryMap.get(mode);
                  if (!entry) return null;
                  const isLive =
                    entry.mode === 'video'
                      ? videoClips.some(
                          (c) =>
                            c.generationStatus === 'generating' &&
                            (!activePersona || doesVideoClipMatchPersona(c, activePersona.id))
                        )
                      : entry.mode === 'avatar-stage'
                        ? avatarStages.some(
                            (st) =>
                              (!activePersona || st.personaId === activePersona.id) &&
                              st.clips.some((c) => c.generationStatus === 'generating')
                          )
                        : entry.mode === 'photo-shoot'
                          ? photoShoots.some(
                              (s) =>
                                (!activePersona || s.personaId === activePersona.id) &&
                                s.generationStatus === 'generating'
                            )
                          : false;
                  const count =
                    entry.mode === 'photo-shoot'
                      ? workspaceCounts.photoShoot
                      : entry.mode === 'post-studio'
                        ? workspaceCounts.postStudio
                        : entry.mode === 'video'
                          ? workspaceCounts.video
                          : entry.mode === 'avatar-stage'
                            ? workspaceCounts.avatarStage
                            : null;
                  const showFaceAlert =
                    entry.mode === 'persona' && Boolean(activePersona) && !activePersonaFaceLocked;
                  return (
                    <button
                      key={entry.mode}
                      type="button"
                      className={`nav-item compact ${workspaceMode === entry.mode ? 'active' : ''}`}
                      onClick={() => handleNavigateWorkspace(entry.mode)}
                    >
                      <span className="nav-item-left">
                        <span className="nav-icon-well">{entry.icon}</span>
                        <span>{entry.title}</span>
                      </span>
                      {entry.status === 'soon' ? (
                        <span className="ip-soon-tag">即将上线</span>
                      ) : isLive ? (
                        <span className="vwb-live-dot" title="有内容正在渲染中" />
                      ) : showFaceAlert ? (
                        <span className="sidebar-amber-pill" title="建议先完成锁脸">
                          待锁脸
                        </span>
                      ) : count !== null ? (
                        <span className="count-pill">{count}</span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))}

            {/* 独立隔离的实验功能入口（不影响任何主流程工坊） */}
            <div className="sidebar-nav-group">
              <div className="sidebar-label">实验功能</div>
              <button
                type="button"
                className={`nav-item compact ${workspaceMode === 'gnm-lab' ? 'active' : ''}`}
                onClick={() => handleNavigateWorkspace('gnm-lab')}
                data-testid="sidebar-gnm-lab-btn"
              >
                <span className="nav-item-left">
                  <span className="nav-icon-well">
                    <IconSparkles size={14} />
                  </span>
                  <span>3D 导演棚</span>
                </span>
                <span className="sidebar-beta-pill">Beta</span>
              </button>
              <button
                type="button"
                className={`nav-item compact ${workspaceMode === 'gnm-stickers' ? 'active' : ''}`}
                onClick={() => handleNavigateWorkspace('gnm-stickers')}
                data-testid="sidebar-gnm-stickers-btn"
              >
                <span className="nav-item-left">
                  <span className="nav-icon-well">
                    <IconImagePlus size={14} />
                  </span>
                  <span>表情包工厂</span>
                </span>
                <span className="sidebar-beta-pill">Beta</span>
              </button>
              <button
                type="button"
                className={`nav-item compact ${workspaceMode === 'gnm-mirror' ? 'active' : ''}`}
                onClick={() => handleNavigateWorkspace('gnm-mirror')}
                data-testid="sidebar-gnm-mirror-btn"
              >
                <span className="nav-item-left">
                  <span className="nav-icon-well">
                    <IconHead size={14} />
                  </span>
                  <span>3D 形象魔镜</span>
                </span>
                <span className="sidebar-beta-pill">Beta</span>
              </button>
              <button
                type="button"
                className={`nav-item compact ${workspaceMode === 'gnm-open-lab' ? 'active' : ''}`}
                onClick={() => handleNavigateWorkspace('gnm-open-lab')}
                data-testid="sidebar-gnm-open-lab-btn"
                title="开源 3D 实验室：实时 Three.js 互动 · 摄像头驱偶 · 开口对口型 · GLB & ControlNet 四件套导出"
              >
                <span className="nav-item-left">
                  <span className="nav-icon-well">
                    <IconSparkles size={14} />
                  </span>
                  <span>开源 3D 实验室</span>
                </span>
                <span className="sidebar-beta-pill">New</span>
              </button>
              <button
                type="button"
                className={`nav-item compact sidebar-offline-3d-btn ${offline3dModalOpen ? 'active' : ''}`}
                onClick={handleOpenGlobalOffline3dModal}
                data-testid="sidebar-offline-3d-btn"
                title="管理本地离线 3D 引擎（全平台共用：表情包工厂 · 3D 形象魔镜 · 3D 导演棚 · 场景写真）"
              >
                <span className="nav-item-left">
                  <span className="nav-icon-well sidebar-offline-emoji-well" aria-hidden="true">
                    🧊
                  </span>
                  <span>3D 离线引擎</span>
                </span>
                <span
                  className={`sidebar-offline-pill ${
                    gnmOfflineEngine?.rigReady ? 'ready' : 'pending'
                  }`}
                  data-testid="sidebar-offline-3d-badge"
                >
                  {gnmOfflineEngine?.rigReady ? '离线就绪' : '可补齐'}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* 底部社区广场与包月会员入口（零系统规范/后台泄露） */}
        <div className="sidebar-section">
          <div className="sidebar-label">{t('nav.community')}</div>
          <button
            type="button"
            className={`nav-item ${drawerMode === 'outfit' ? 'active' : ''}`}
            onClick={() => setDrawerMode((m) => (m === 'outfit' ? null : 'outfit'))}
          >
            <span className="nav-item-left">
              <IconOutfit size={15} />
              <span>{t('nav.square')}</span>
            </span>
            <span className="count-pill">{vaultCount}</span>
          </button>

          {accountData && (
            <button
              type="button"
              className="sidebar-member-card"
              onClick={() => setMemberOpen(true)}
            >
              <div className="sidebar-member-top">
                <span className="sidebar-member-tier">
                  {accountData.user.tier === 'studio'
                    ? t('nav.tierStudio')
                    : accountData.user.tier === 'pro'
                      ? t('nav.tierPro')
                      : t('nav.tierFree')}
                </span>
                <span className="sidebar-member-credits">
                  {t('nav.creditsLeft', { count: accountData.user.creditsRemaining })}
                </span>
              </div>
              {accountData.promo.firstMonthPromoEnabled && !accountData.user.usedFirstMonthPromo ? (
                <div className="sidebar-member-promo">
                  <IconSparkles size={11} /> {t('nav.firstMonthPromo')}
                </div>
              ) : (
                <div className="sidebar-member-sub">
                  {t('nav.redeemRenew', { name: accountData.user.displayName })}
                </div>
              )}
            </button>
          )}
        </div>
      </aside>

      {/* 右侧纯白瓷圆角大画布面板 */}
      <div className="porcelain-panel">
        {workspaceMode === 'ip-home' ? (
          <IpHomeView
            persona={activePersona}
            personas={personas}
            platforms={ipPlatforms}
            theme={theme}
            onToggleTheme={() =>
              setTheme((th) => (th === 'atelier-light' ? 'darkroom' : 'atelier-light'))
            }
            onSelectPersona={handleSelectPersona}
            onNavigate={handleNavigateWorkspace}
            onPersonaUpdated={upsertPersona}
            onCreateIp={() => setCreateOpen(true)}
            onNotify={notify}
          />
        ) : workspaceMode === 'photo-shoot' ? (
          <PhotoShootView
            persona={activePersona}
            personas={personas}
            platforms={ipPlatforms}
            scenes={photoScenes}
            realismSkills={realismSkills}
            shoots={photoShoots}
            theme={theme}
            onToggleTheme={() =>
              setTheme((th) => (th === 'atelier-light' ? 'darkroom' : 'atelier-light'))
            }
            onSelectPersona={handleSelectPersona}
            onShootUpserted={upsertPhotoShoot}
            onShootsUpserted={upsertPhotoShootsBatch}
            onShootDeleted={removePhotoShoot}
            onAccountUpdated={updateAccountUser}
            onOpenMemberCenter={() => setMemberOpen(true)}
            onGoToFaceLock={() => handleNavigateWorkspace('persona')}
            onCreateIp={() => setCreateOpen(true)}
            onSendToVideo={handleSendPhotoToVideo}
            onSendToPost={handleSendPhotoShootToPost}
            onNotify={notify}
          />
        ) : workspaceMode === 'post-studio' ? (
          <PostStudioView
            persona={activePersona}
            personas={personas}
            platforms={ipPlatforms}
            realismSkills={realismSkills}
            posts={ipPosts}
            shoots={photoShoots}
            theme={theme}
            onToggleTheme={() =>
              setTheme((th) => (th === 'atelier-light' ? 'darkroom' : 'atelier-light'))
            }
            onSelectPersona={handleSelectPersona}
            onPostUpserted={upsertIpPost}
            onPostDeleted={removeIpPost}
            onAccountUpdated={updateAccountUser}
            onOpenMemberCenter={() => setMemberOpen(true)}
            onCreateIp={() => setCreateOpen(true)}
            onConvertToSpokenVideo={handleConvertPostToSpokenVideo}
            onNotify={notify}
          />
        ) : workspaceMode === 'asset-hub' ? (
          <AssetHubView
            persona={activePersona}
            personas={personas}
            platforms={ipPlatforms}
            shoots={photoShoots}
            posts={ipPosts}
            refreshKey={`${photoShoots.length}-${ipPosts.length}-${videoClips.length}-${avatarStages.length}-${activePersona?.updatedAt || ''}`}
            theme={theme}
            onToggleTheme={() =>
              setTheme((th) => (th === 'atelier-light' ? 'darkroom' : 'atelier-light'))
            }
            onSelectPersona={handleSelectPersona}
            onNavigate={handleNavigateWorkspace}
            onShootUpserted={upsertPhotoShoot}
            onPostUpserted={upsertIpPost}
            onCreateIp={() => setCreateOpen(true)}
            onNotify={notify}
          />
        ) : workspaceMode === 'avatar-stage' ? (
          <AvatarStageView
            stages={avatarStages}
            activeStageId={activeAvatarStageId}
            personas={personas}
            activePersona={activePersona}
            visualStyles={visualStyles}
            creditCosts={videoCreditCosts}
            theme={theme}
            onToggleTheme={() =>
              setTheme((th) => (th === 'atelier-light' ? 'darkroom' : 'atelier-light'))
            }
            onSelectPersona={handleSelectPersona}
            onCreateIp={() => setCreateOpen(true)}
            onSelectStage={setActiveAvatarStageId}
            onStageUpserted={upsertAvatarStage}
            onStageDeleted={removeAvatarStage}
            onAccountUpdated={updateAccountUser}
            onRefreshAccount={() => void refreshAccount()}
            onOpenMemberCenter={() => setMemberOpen(true)}
            onNotify={notify}
            prefill={stagePrefill}
          />
        ) : workspaceMode === 'video' ? (
          <VideoWorkbenchView
            clips={videoClips}
            activeClipId={activeVideoClipId}
            personas={personas}
            activePersona={activePersona}
            visualStyles={visualStyles}
            creditCosts={videoCreditCosts}
            theme={theme}
            onToggleTheme={() =>
              setTheme((th) => (th === 'atelier-light' ? 'darkroom' : 'atelier-light'))
            }
            onSelectPersona={handleSelectPersona}
            onCreateIp={() => setCreateOpen(true)}
            onSelectClip={setActiveVideoClipId}
            onClipUpserted={upsertVideoClip}
            onClipDeleted={removeVideoClip}
            onAccountUpdated={updateAccountUser}
            onRefreshAccount={() => void refreshAccount()}
            onOpenMemberCenter={() => setMemberOpen(true)}
            onNotify={notify}
          />
        ) : workspaceMode === 'gnm-lab' ? (
          <GnmLabView
            persona={activePersona}
            personas={personas}
            onSelectPersona={handleSelectPersona}
            onShootUpserted={upsertPhotoShoot}
            onPersonaUpserted={(savedPersona, selectNew) => {
              setPersonas((prev) => {
                const exists = prev.some((p) => p.id === savedPersona.id);
                return exists
                  ? prev.map((p) => (p.id === savedPersona.id ? savedPersona : p))
                  : [savedPersona, ...prev];
              });
              if (selectNew) {
                setActivePersonaId(savedPersona.id);
              }
            }}
            onNavigateWorkspace={handleNavigateWorkspace}
            onNotify={notify}
            offlineEngineSyncTick={offlineEngineSyncTick}
            onOfflineAssetsUpdated={() => void refreshGnmOfflineEngine(false)}
          />
        ) : workspaceMode === 'gnm-stickers' ? (
          <GnmStickerFactoryView
            persona={activePersona}
            personas={personas}
            onSelectPersona={handleSelectPersona}
            onShootUpserted={upsertPhotoShoot}
            onNavigateWorkspace={handleNavigateWorkspace}
            onNotify={notify}
            offlineEngineSyncTick={offlineEngineSyncTick}
            onOfflineAssetsUpdated={() => void refreshGnmOfflineEngine(false)}
          />
        ) : workspaceMode === 'gnm-mirror' ? (
          <GnmMirrorView
            persona={activePersona}
            personas={personas}
            onSelectPersona={handleSelectPersona}
            onNotify={notify}
            offlineEngineSyncTick={offlineEngineSyncTick}
            onOfflineAssetsUpdated={() => void refreshGnmOfflineEngine(false)}
          />
        ) : workspaceMode === 'gnm-open-lab' ? (
          <GnmOpenLabView
            persona={activePersona}
            personas={personas}
            onSelectPersona={handleSelectPersona}
            onOpenOffline3dModal={handleOpenGlobalOffline3dModal}
            onNotify={notify}
            offlineEngineSyncTick={offlineEngineSyncTick}
          />
        ) : (
        <>
        <main className="studio-stage">
          <header className="stage-topbar">
            <div className="stage-heading">
              <h1 className="stage-serif-title">定妆锚点</h1>
              <PersonaSwitcher
                variant="pill"
                personas={personas}
                activePersona={activePersona}
                onSelectPersona={handleSelectPersona}
                onCreatePersona={() => setCreateOpen(true)}
                testId="persona-stage-switcher"
              />
              <div className="workspace-mode-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={isPortraitMode}
                  className={`workspace-mode-tab ${isPortraitMode ? 'active' : ''}`}
                  onClick={() => void handleSelectMode('headshot')}
                >
                  <IconLock size={12} /> {t('stage.tabHeadshot')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isPortraitMode}
                  className={`workspace-mode-tab ${!isPortraitMode ? 'active' : ''}`}
                  onClick={() => void handleSelectMode('turnaround')}
                >
                  <IconSparkles size={12} /> {t('stage.tabTurnaround')}
                </button>
                {activePersona && (
                  <button
                    type="button"
                    className="workspace-mode-tab vwb-persona-launch-tab"
                    title="以当前人物为主角进入视频工作台"
                    onClick={() => void handleOpenVideoFromPersona(activePersona)}
                  >
                    <IconFilm size={12} /> 拍视频
                  </button>
                )}
              </div>
              {activePersona && (
                <VisualStyleTopbarSwitcher
                  styles={visualStyles}
                  value={activePersona.profile.visualStyle}
                  disabled={Boolean(busyLabel)}
                  onSelect={(preset) => void handleSwitchPersonaVisualStyle(preset)}
                />
              )}
              {activePersona && (
                <PersonaGnmPackBadge
                  persona={activePersona}
                  compact
                  onNotify={notify}
                />
              )}
              {activePersona && !isPortraitMode && (() => {
                const bodyCount = countBodyProfileFields(activePersona.profile.bodyProfile);
                return (
                  <button
                    type="button"
                    className={`topbar-body-btn ${bodyCount > 0 ? 'configured' : ''}`}
                    disabled={Boolean(busyLabel)}
                    title="高级可选：定制身高比例、胸腰臀曲线、仪态与版型贴合度"
                    onClick={() => setBodyModalOpen(true)}
                  >
                    {bodyCount > 0 ? `身材体态 · 已选 ${bodyCount} 项` : '身材体态（高级）'}
                  </button>
                );
              })()}
            </div>

            <div className="topbar-tools">
              <div className="white-pill-group">
                <label
                  className="icon-pill-btn"
                  title={isPortraitMode ? t('stage.uploadBase') : t('stage.importFinished')}
                  style={{ cursor: 'pointer' }}
                >
                  <IconUpload />
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={handleUploadCanvas}
                  />
                </label>
                <button
                  type="button"
                  className={`icon-pill-btn ${compareMode ? 'active' : ''}`}
                  disabled={!compareBaselineUrl}
                  title={t('stage.compare')}
                  onClick={() => setCompareMode((v) => !v)}
                >
                  <IconCompare />
                </button>
                {activeCandidate && (
                  <a
                    className="icon-pill-btn"
                    href={activeCandidate.imageUrl}
                    download={`${activePersona?.name || 'musea'}-${isPortraitMode ? 'headshot' : 'turnaround'}.png`}
                    title={t('stage.download')}
                    style={{ textDecoration: 'none' }}
                  >
                    <IconDownload />
                  </a>
                )}
                <button
                  type="button"
                  className="icon-pill-btn"
                  title={theme === 'atelier-light' ? t('stage.themeDark') : t('stage.themeLight')}
                  onClick={() =>
                    setTheme((th) => (th === 'atelier-light' ? 'darkroom' : 'atelier-light'))
                  }
                >
                  <IconSunMoon />
                </button>
                <LanguageSwitcher />
              </div>
            </div>
          </header>

          {/* 中央画布区 */}
          <div className="artwork-viewport">
            <div
              className={`artwork-frame ${isPortraitMode ? 'portrait' : 'landscape'} ${
                !activeCandidate ? 'empty-champagne' : ''
              }`}
            >
              {activeCandidate ? (
                compareMode && compareBaselineUrl ? (
                  <div className="compare-container">
                    <img src={compareBaselineUrl} alt={t('stage.baseline')} />
                    <div
                      className="compare-overlay"
                      style={{ clipPath: `inset(0 ${100 - comparePos}% 0 0)` }}
                    >
                      <img src={activeCandidate.imageUrl} alt={activePersona?.name || ''} />
                    </div>
                    <div className="compare-divider" style={{ left: `${comparePos}%` }} />
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={comparePos}
                      onChange={(e) => setComparePos(Number(e.target.value))}
                      className="compare-range"
                    />
                  </div>
                ) : (
                  <img src={activeCandidate.imageUrl} alt={activePersona?.name || ''} />
                )
              ) : stagedRefs.length > 0 ? (
                <div className="champagne-empty-inner">
                  <div className="champagne-top-badge">
                    <span className="black-dot-icon">
                      <IconImagePlus size={13} />
                    </span>
                    <span>
                      {isPortraitMode
                        ? t('stage.refReadyHeadshotBadge', { count: stagedRefs.length })
                        : t('stage.refReadyBadge', { count: stagedRefs.length })}
                    </span>
                  </div>

                  <div className="champagne-ref-strip">
                    {stagedRefs.map((ref) => (
                      <div key={ref.id} className="champagne-ref-card" title={ref.name}>
                        <img src={ref.imageUrl} alt={ref.name} />
                        <button
                          type="button"
                          className="champagne-ref-remove"
                          aria-label={t('dock.removeRef')}
                          onClick={() =>
                            setStagedRefs((prev) => prev.filter((item) => item.id !== ref.id))
                          }
                        >
                          <IconClose size={10} />
                        </button>
                      </div>
                    ))}
                    {stagedRefs.length < 4 && (
                      <label className="champagne-ref-add" title={t('dock.addMoreRef')}>
                        <IconPlus size={16} />
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          style={{ display: 'none' }}
                          onChange={handleDockFileInput}
                        />
                      </label>
                    )}
                  </div>

                  <div className="champagne-hero-copy">
                    <h2 className="champagne-serif-title">
                      {isPortraitMode
                        ? t('stage.refReadyHeadshotTitle')
                        : t('stage.refReadyTitle')}
                    </h2>
                    <p className="champagne-sub">
                      {isPortraitMode ? t('stage.refReadyHeadshotSub') : t('stage.refReadySub')}
                    </p>
                  </div>

                  <div className="champagne-actions">
                    <button
                      type="button"
                      className="btn-flat primary"
                      disabled={Boolean(busyLabel)}
                      onClick={submitStagedRefsGeneration}
                    >
                      <IconSparkles size={14} />
                      {t('stage.genFromRef')}
                    </button>
                    <button
                      type="button"
                      className="btn-flat"
                      disabled={Boolean(busyLabel)}
                      onClick={() => setStagedRefs([])}
                    >
                      <IconClose size={14} /> {t('stage.clearRefs')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="champagne-empty-inner">
                  <div className="champagne-top-badge">
                    <span className="black-dot-icon">
                      {isPortraitMode ? <IconLock size={13} /> : <IconSparkles size={13} />}
                    </span>
                    <span>{isPortraitMode ? t('stage.badgeHeadshot') : t('stage.badgeTurnaround')}</span>
                  </div>

                  <div className="champagne-hero-copy">
                    <h2 className="champagne-serif-title">
                      {isPortraitMode ? t('stage.emptyHeadshotTitle') : t('stage.emptyTurnaroundTitle')}
                    </h2>
                    <p className="champagne-sub">
                      {isPortraitMode ? t('stage.emptyHeadshotSub') : t('stage.emptyTurnaroundSub')}
                    </p>
                  </div>

                  <div className="champagne-actions">
                    <button
                      type="button"
                      className="btn-flat primary"
                      disabled={Boolean(busyLabel)}
                      onClick={() => void handleGenerate()}
                    >
                      <IconSparkles size={14} />
                      {isPortraitMode ? t('stage.genHeadshot') : t('stage.genTurnaround')}
                    </button>
                    {isPortraitMode ? (
                      <>
                        <label className="btn-flat" style={{ cursor: 'pointer' }}>
                          <IconUpload size={14} /> {t('stage.uploadBase')}
                          <input
                            type="file"
                            accept="image/*"
                            style={{ display: 'none' }}
                            onChange={handleUploadCanvas}
                          />
                        </label>
                        <label className="btn-flat" style={{ cursor: 'pointer' }}>
                          <IconImagePlus size={14} /> {t('stage.uploadRefGen')}
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            style={{ display: 'none' }}
                            onChange={handleDockFileInput}
                          />
                        </label>
                      </>
                    ) : (
                      <label className="btn-flat" style={{ cursor: 'pointer' }}>
                        <IconImagePlus size={14} /> {t('stage.uploadRefGen')}
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          style={{ display: 'none' }}
                          onChange={handleDockFileInput}
                        />
                      </label>
                    )}
                  </div>

                  {!isPortraitMode && (
                    <div className="champagne-secondary-link">
                      <span>{t('stage.importFinishedHint')}</span>
                      <label>
                        {t('stage.importFinished')}
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: 'none' }}
                          onChange={handleUploadCanvas}
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}

              {activeCandidate && (
                <div className="corner-badges">
                  {isCommitted ? (
                    <span className="micro-pill">
                      <span className="lime-check-box">
                        <IconCheck size={10} />
                      </span>
                      {isPortraitMode ? t('stage.locked') : t('stage.committed')}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="micro-pill interactive"
                      onClick={async () => {
                        if (!activePersona || !activeVariant) return;
                        const res = await api.commitCandidate(
                          activePersona.id,
                          activeVariant.id,
                          activeCandidate.id
                        );
                        upsertPersona(res.persona);
                        notify(isPortraitMode ? t('toast.lockedFace') : t('toast.committed'));
                      }}
                    >
                      {isPortraitMode ? t('stage.setLock') : t('stage.setCommit')}
                    </button>
                  )}

                  {isActiveCandidateUploaded && (
                    <span className="micro-pill muted">{t('stage.uploadedBadge')}</span>
                  )}

                  {qa?.status === 'warning' && (
                    <button
                      type="button"
                      className="micro-pill amber"
                      onClick={() => setQaOpen((v) => !v)}
                    >
                      <IconAlert size={12} /> {t('stage.qaSuggest')}
                    </button>
                  )}
                </div>
              )}

              {activeCandidate && (
                <div className="corner-actions">
                  {isActiveCandidateUploaded && (
                    <button
                      type="button"
                      className="micro-pill interactive accent"
                      disabled={Boolean(busyLabel)}
                      title={t('stage.convertToRef')}
                      onClick={() => void handleConvertCandidateToRef(activeCandidate)}
                    >
                      <IconImagePlus size={12} /> {t('stage.convertToRef')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="micro-pill interactive"
                    disabled={Boolean(busyLabel)}
                    title={t('stage.regenerate')}
                    onClick={() => void handleGenerate()}
                  >
                    <IconRefresh size={12} /> {t('stage.regenerate')}
                  </button>
                  <button
                    type="button"
                    className="micro-pill interactive danger"
                    disabled={Boolean(busyLabel)}
                    title={isActiveCandidateUploaded ? t('stage.undoUpload') : t('stage.deleteCand')}
                    onClick={() => void handleDeleteCandidate(activeCandidate)}
                  >
                    <IconTrash size={12} />{' '}
                    {isActiveCandidateUploaded ? t('stage.undoUpload') : t('stage.deleteCand')}
                  </button>
                </div>
              )}

              {qaOpen && qa?.status === 'warning' && activePersona && activeVariant && activeCandidate && (
                <div className="qa-popover">
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--amber)' }}>
                    {qa.summary}
                  </div>
                  {qa.issues.slice(0, 3).map((iss, idx) => (
                    <div key={idx} style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                      · {iss.description}
                    </div>
                  ))}
                  {qa.hasAutoFix && (
                    <button
                      type="button"
                      className="btn-flat primary"
                      style={{ height: 30, fontSize: 12 }}
                      onClick={async () => {
                        setQaOpen(false);
                        setBusyLabel('按建议重修中…');
                        try {
                          const res = await api.applyQaFix(
                            activePersona.id,
                            activeVariant.id,
                            activeCandidate.id
                          );
                          upsertPersona(res.persona);
                          if (res.executedCandidates?.[0]) {
                            setSelectedCandidateId(res.executedCandidates[0].id);
                          }
                          notify('重修完成');
                        } catch (err) {
                          notify(err instanceof Error ? err.message : '自动修复失败');
                        } finally {
                          setBusyLabel(null);
                        }
                      }}
                    >
                      <IconSparkles size={12} /> 一键修复
                    </button>
                  )}
                </div>
              )}

              {busyLabel && (
                <div className="artwork-generating-veil">
                  <div className="spinner-ring" />
                  <span>{busyLabel}</span>
                </div>
              )}
            </div>

            {activeVariant && activeVariant.candidates.length > 0 && (
              <div className="quiet-filmstrip">
                {activeVariant.candidates.map((c) => {
                  const active = c.id === activeCandidate?.id;
                  const committed =
                    activeVariant.committedCandidateId === c.id ||
                    activeVariant.committedImageUrl === c.imageUrl;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`film-chip ${active ? 'active' : ''}`}
                      onClick={() => setSelectedCandidateId(c.id)}
                    >
                      <img src={c.imageUrl} alt="" />
                      {committed && (
                        <span className="film-dot" style={{ background: 'var(--lime-check)' }} />
                      )}
                      {!committed && c.qaReview?.status === 'warning' && (
                        <span className="film-dot" style={{ background: 'var(--amber)' }} />
                      )}
                    </button>
                  );
                })}
                {activeCandidate && activeVariant.candidates.length > 0 && (
                  <button
                    type="button"
                    className="icon-pill-btn"
                    style={{ width: 32, height: 32 }}
                    disabled={Boolean(busyLabel)}
                    title={isActiveCandidateUploaded ? t('stage.undoUpload') : t('stage.deleteCand')}
                    onClick={() => void handleDeleteCandidate(activeCandidate)}
                  >
                    <IconTrash size={13} />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 底部悬浮极简操作坞（含粘贴/上传参考图浮动托盘） */}
          <div
            className="floating-dock-wrap"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                setDockDragOver(true);
              }
            }}
            onDragLeave={() => setDockDragOver(false)}
            onDrop={handleDockDrop}
          >
            {stagedRefs.length > 0 && (
              <div className="staged-ref-tray">
                <div className="staged-ref-thumbs">
                  {stagedRefs.map((ref) => (
                    <div key={ref.id} className="staged-ref-chip" title={ref.name}>
                      <img src={ref.imageUrl} alt={ref.name} />
                      <button
                        type="button"
                        className="staged-ref-remove"
                        aria-label={t('dock.removeRef')}
                        onClick={() =>
                          setStagedRefs((prev) => prev.filter((item) => item.id !== ref.id))
                        }
                      >
                        <IconClose size={10} />
                      </button>
                    </div>
                  ))}
                  {stagedRefs.length < 4 && (
                    <label className="staged-ref-add" title={t('dock.addMoreRef')}>
                      <IconPlus size={13} />
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        style={{ display: 'none' }}
                        onChange={handleDockFileInput}
                      />
                    </label>
                  )}
                </div>

                <div className="staged-intent-bar" role="group">
                  {STAGED_INTENT_KEYS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`staged-intent-pill ${stagedMode === opt.id ? 'active' : ''}`}
                      onClick={() => setStagedMode(opt.id)}
                    >
                      {t(opt.key)}
                    </button>
                  ))}
                  {stagedMode === 'blend' && (
                    <button
                      type="button"
                      className="staged-ratio-pill"
                      title={t('dock.cycleRatio')}
                      onClick={cycleBlendRatio}
                    >
                      {BLEND_RATIO_CYCLE.find((r) => r.id === blendRatio)?.shortLabel || '5:5'}
                    </button>
                  )}
                </div>
              </div>
            )}

            <form
              className={`floating-dock ${dockDragOver ? 'drag-active' : ''}`}
              onSubmit={handleQuickPromptSubmit}
            >
              <button
                type="button"
                className={`dock-tool-btn ${drawerMode === 'face' ? 'active' : ''}`}
                onClick={() => setDrawerMode((m) => (m === 'face' ? null : 'face'))}
              >
                <IconFace /> {t('dock.face')}
              </button>
              <button
                type="button"
                className={`dock-tool-btn ${drawerMode === 'blend' ? 'active' : ''}`}
                onClick={() => setDrawerMode((m) => (m === 'blend' ? null : 'blend'))}
              >
                <IconBlend /> {t('dock.blend')}
              </button>
              <button
                type="button"
                className={`dock-tool-btn ${drawerMode === 'head' ? 'active' : ''}`}
                onClick={() => setDrawerMode((m) => (m === 'head' ? null : 'head'))}
              >
                <IconHead /> {t('dock.head')}
              </button>
              <button
                type="button"
                className={`dock-tool-btn ${drawerMode === 'hair' ? 'active' : ''}`}
                onClick={() => setDrawerMode((m) => (m === 'hair' ? null : 'hair'))}
              >
                <IconHair /> {t('dock.hair')}
              </button>
              <button
                type="button"
                className={`dock-tool-btn ${drawerMode === 'outfit' ? 'active' : ''}`}
                onClick={() => setDrawerMode((m) => (m === 'outfit' ? null : 'outfit'))}
              >
                <IconOutfit /> {t('dock.outfit')}
              </button>
              <button
                type="button"
                className={`dock-tool-btn ${drawerMode === 'pose' ? 'active' : ''}`}
                data-testid="dock-pose-btn"
                onClick={() => setDrawerMode((m) => (m === 'pose' ? null : 'pose'))}
              >
                <IconSparkles size={13} /> {t('dock.pose')}
              </button>

              <div className="dock-divider" />

              <label
                className={`dock-attach-btn ${stagedRefs.length > 0 ? 'has-refs' : ''}`}
                title={t('dock.attachTitle')}
              >
                <IconImagePlus size={15} />
                {stagedRefs.length > 0 && (
                  <span className="dock-attach-badge">{stagedRefs.length}</span>
                )}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  style={{ display: 'none' }}
                  onChange={handleDockFileInput}
                />
              </label>

              <input
                ref={dockInputRef}
                className="dock-prompt-input"
                value={quickPrompt}
                onChange={(e) => setQuickPrompt(e.target.value)}
                placeholder={
                  stagedRefs.length > 0
                    ? stagedMode === 'blend'
                      ? t('dock.placeholderBlend')
                      : t('dock.placeholderRef')
                    : t('dock.placeholderDefault')
                }
              />

              <button
                type="submit"
                className={`dock-generate-btn ${styleJustChanged ? 'style-pending' : ''}`}
                disabled={Boolean(busyLabel)}
              >
                <IconSparkles size={14} />
                {!activeCandidate && stagedRefs.length > 0
                  ? t('stage.genFromRef')
                  : quickPrompt.trim() || stagedRefs.length > 0
                    ? t('dock.refine')
                    : t('dock.generate')}
              </button>
            </form>
          </div>
        </main>

        {/* 右侧纯图滑出抽屉 */}
        <SwapAssetDrawer
          mode={drawerMode}
          blendRatio={blendRatio}
          onChangeBlendRatio={setBlendRatio}
          onClose={() => setDrawerMode(null)}
          onApplyItem={handleApplyDrawerItem}
          onUploadRef={handleUploadSwapRef}
          onNotify={notify}
        />
        </>
        )}
      </div>

      <QuickCreateDialog
        open={createOpen}
        visualStyles={visualStyles}
        platforms={ipPlatforms}
        onClose={() => setCreateOpen(false)}
        onCreate={handleCreatePersona}
      />

      {activePersona && (
        <BodyProfileEditorModal
          open={bodyModalOpen}
          personaName={activePersona.name}
          gender={activePersona.profile.gender}
          initialValue={activePersona.profile.bodyProfile}
          busy={Boolean(busyLabel)}
          onClose={() => setBodyModalOpen(false)}
          onSave={handleSaveBodyProfile}
        />
      )}

      <MemberCenterModal
        open={memberOpen}
        accountData={accountData}
        onClose={() => setMemberOpen(false)}
        onRefreshAccount={refreshAccount}
        onAccountUpdated={updateAccountUser}
        onNotify={notify}
      />

      <StickerOfflineAssetsModal
        open={offline3dModalOpen}
        personaId={activePersona?.id}
        personaName={activePersona?.name}
        health={gnmHealth}
        offlineEngine={gnmOfflineEngine || undefined}
        onClose={() => setOffline3dModalOpen(false)}
        onAssetsUpdated={async () => {
          await refreshGnmOfflineEngine(true);
        }}
        onNotify={notify}
      />

      {toast && <div className="toast-float">{toast}</div>}
    </div>
  );
};
