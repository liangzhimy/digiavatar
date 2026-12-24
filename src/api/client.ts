import type {
  GnmIdentityProfilePublic,
  GnmLabOverviewResponse,
  GnmMirrorCategory,
  GnmMirrorSessionRecord,
  GnmMoldMode,
  GnmOfflineBakeJob,
  GnmOfflineBakeStatusResponse,
  GnmOfflineRenderPreviewResponse,
  GnmPoseAnalysisRecord,
  LivePortraitHealth,
  LivePortraitPrepareResult,
  OpenLabAiPoseResult,
  OpenLabControlNetPackResult,
  OpenLabRigMeta,
  OpenLabShootResult,
  GnmPoseDeg,
  GnmPoseStealRecord,
  GnmPriorRenderRecord,
  GnmProductsOverviewResponse,
  GnmStickerItem,
  GnmStickerJobStatus,
  GnmStickerPackRecord,
  GnmStickerScriptId,
  GnmStickerStyleId,
  GnmStudioCastingRecord,
  GnmStudioPackRecord,
  GnmStudioPackType,
  GnmVideoTransferRecord,
  GnmWorkerHealth,
  StickerAngleMode,
  StickerCameraAngleId,
  StickerCaptionRewriteThemeId,
  StickerComboGifRhythm,
  StickerCustomSlotDraft,
  StickerDecalId,
  StickerGifMotion,
  StickerPosterTheme,
  StickerScriptPlanResponse,
  StickerStyleConfig,
} from '../types/gnmLab.js';
import type {
  AccountMeResponse,
  AccountProfile,
  AdminOverviewResponse,
  AdminRedemptionCode,
  AspectRatio,
  AvatarStageClipKind,
  AvatarStageEntity,
  AvatarStageExportItem,
  CandidateImage,
  CharacterRefinePart,
  CharacterStandardId,
  ColabPhotoRefinerStatus,
  DailyPhotoPickCard,
  GnmIdentityPackStatusResponse,
  IpAssetHubResponse,
  IpAssetKind,
  IpPhotoShootEntity,
  IpPlatformCardPublic,
  IpPostEntity,
  IpPostSlide,
  IpStrategy,
  OpActivationValidation,
  OpBudgetSummary,
  OpCalendarDay,
  OpCostReservationRecord,
  OpJobRecord,
  OpLifeEventRecord,
  OpMemoryRecord,
  OpOverviewResponse,
  OpPreviewResult,
  OpProfileRecord,
  OpRunRecord,
  OpVerifiedExportManifest,
  OpWorkListItem,
  OpWorkRecord,
  OpWorkRevision,
  PersonaEntity,
  PersonaProfile,
  PersonaVisualStyle,
  PhotoCampaignIdea,
  PhotoCampaignShotDraft,
  PhotoExpressionTweakPresetId,
  PhotoFeedChannelsResponse,
  PhotoIdeaPreview,
  PhotoLookbookItemPublic,
  PhotoRealismRefinerStrength,
  PhotoRealismSkillPublic,
  PhotoReferenceDna,
  PhotoReferenceFusionMode,
  PhotoReferenceItem,
  PhotoReferenceSourceType,
  PhotoSceneTemplatePublic,
  PoseLibraryCatalogResponse,
  PromoConfig,
  RealPhotoFeedSearchResult,
  SimilarPhotoFeedResult,
  RefineReferenceAttachment,
  StageActionTemplatePublic,
  StageCommandPriority,
  StageFramingPreset,
  StageLivePolicy,
  StageLiveQaItem,
  StageBatchEstimate,
  StageBatchJob,
  StageBgmPreset,
  StageOrphanMediaCleanupReport,
  VaultCatalogItem,
  VaultCatalogResponse,
  VideoAspectRatio,
  VideoClipEntity,
  VideoCreditCosts,
  VideoReferenceSlot,
  VideoResolution,
  VisualStylePresetPublic,
  WebLookbookSearchResult,
} from '../types.js';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw new ApiError(data?.error || `请求失败 (${res.status})`, res.status, data?.code);
  }
  return data as T;
}

export const api = {
  listVisualStyles: () =>
    requestJson<{ styles: VisualStylePresetPublic[] }>('/api/visual-styles'),

  // ==================== 个人 IP 底座 API ====================
  listIpPlatforms: () =>
    requestJson<{ platforms: IpPlatformCardPublic[] }>('/api/ip-platforms'),

  // ==================== 场景写真工坊 API ====================
  listPhotoScenes: () =>
    requestJson<{ scenes: PhotoSceneTemplatePublic[] }>('/api/photo-scenes'),

  listPhotoLookbook: (category?: string) =>
    requestJson<{ items: PhotoLookbookItemPublic[] }>(
      category && category !== 'all'
        ? `/api/photo-lookbook?category=${encodeURIComponent(category)}`
        : '/api/photo-lookbook'
    ),

  listPoses: (params?: {
    category?: string;
    framing?: string;
    scope?: string;
    q?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.framing && params.framing !== 'all') qs.set('framing', params.framing);
    if (params?.scope && params.scope !== 'all') qs.set('scope', params.scope);
    if (params?.q && params.q.trim()) qs.set('q', params.q.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<PoseLibraryCatalogResponse>(`/api/poses${suffix}`);
  },

  searchWebLookbook: (query: string, limit?: number) => {
    const qs = new URLSearchParams();
    if (query.trim()) qs.set('q', query.trim());
    if (limit !== undefined) qs.set('limit', String(limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<WebLookbookSearchResult>(`/api/photo-lookbook/web-search${suffix}`);
  },

  getPhotoFeedChannels: (personaId?: string) =>
    requestJson<PhotoFeedChannelsResponse>(
      personaId
        ? `/api/photo-feed/channels?personaId=${encodeURIComponent(personaId)}`
        : '/api/photo-feed/channels'
    ),

  getDailyPhotoPicks: (personaId?: string) =>
    requestJson<{ date: string; picks: DailyPhotoPickCard[] }>(
      personaId
        ? `/api/photo-feed/daily-picks?personaId=${encodeURIComponent(personaId)}`
        : '/api/photo-feed/daily-picks'
    ),

  findSimilarPhotosByImage: (payload: {
    imageUrl: string;
    fallbackImageUrl?: string;
    fallbackUrl?: string;
    fallbackUrls?: string[];
    personaId?: string;
    limit?: number;
  }) =>
    requestJson<SimilarPhotoFeedResult>('/api/photo-feed/similar-by-image', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  searchRealPhotoFeed: (params: {
    personaId?: string;
    channelId?: string;
    topicId?: string;
    q?: string;
    page?: number;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.personaId?.trim()) qs.set('personaId', params.personaId.trim());
    if (params.channelId?.trim()) qs.set('channelId', params.channelId.trim());
    if (params.topicId?.trim()) qs.set('topicId', params.topicId.trim());
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.page !== undefined) qs.set('page', String(params.page));
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<RealPhotoFeedSearchResult>(`/api/photo-feed/search${suffix}`);
  },

  listPhotoReferences: () =>
    requestJson<{ references: PhotoReferenceItem[] }>('/api/photo-references'),

  savePhotoReference: (payload: {
    title?: string;
    imageUrl: string;
    fallbackUrl?: string;
    fallbackUrls?: string[];
    sourceType?: PhotoReferenceSourceType;
    sourceUrl?: string;
    sourceCredit?: string;
    category?: string;
    tags?: string[];
    dna?: PhotoReferenceDna;
  }) =>
    requestJson<{ reference: PhotoReferenceItem }>('/api/photo-references', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deletePhotoReference: (id: string) =>
    requestJson<{ ok: boolean }>(`/api/photo-references/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  importReferenceFromUrl: (payload: {
    url: string;
    fallbackUrl?: string;
    fallbackUrls?: string[];
    title?: string;
    saveToCollection?: boolean;
    sourceType?: PhotoReferenceSourceType;
    sourceCredit?: string;
    category?: string;
    tags?: string[];
  }) =>
    requestJson<{
      imageUrl: string;
      sourceUrl: string;
      width: number;
      height: number;
      usedFallback?: boolean;
      reference?: PhotoReferenceItem;
    }>('/api/photo-references/import-url', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  analyzeReferenceDna: (
    imageUrl: string,
    opts?: { fallbackUrl?: string; fallbackUrls?: string[] }
  ) =>
    requestJson<{ imageUrl: string; dna: PhotoReferenceDna | null }>(
      '/api/photo-references/analyze-dna',
      {
        method: 'POST',
        body: JSON.stringify({
          imageUrl,
          ...(opts?.fallbackUrl ? { fallbackUrl: opts.fallbackUrl } : {}),
          ...(opts?.fallbackUrls && opts.fallbackUrls.length > 0
            ? { fallbackUrls: opts.fallbackUrls }
            : {}),
        }),
      }
    ),

  listRealismSkills: () =>
    requestJson<{ skills: PhotoRealismSkillPublic[] }>('/api/realism-skills'),

  listPhotoCampaigns: (personaId?: string) =>
    requestJson<{ campaigns: PhotoCampaignIdea[] }>(
      personaId
        ? `/api/photo-campaigns?personaId=${encodeURIComponent(personaId)}`
        : '/api/photo-campaigns'
    ),

  generatePhotoCampaigns: (payload: {
    personaId: string;
    platformId?: string;
    directionHint?: string;
    campaignCount?: number;
    shotsPerCampaign?: number;
    replaceExisting?: boolean;
  }) =>
    requestJson<{ batchTheme: string; campaigns: PhotoCampaignIdea[] }>(
      '/api/photo-campaigns/generate',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  deletePhotoCampaign: (campaignId: string) =>
    requestJson<{ ok: boolean }>(`/api/photo-campaigns/${encodeURIComponent(campaignId)}`, {
      method: 'DELETE',
    }),

  previewPhotoIdeaShots: (payload: {
    personaId: string;
    ideaBrief: string;
    sceneId?: string;
    platformId?: string;
    aspectRatio?: AspectRatio;
    outfitNote?: string;
    shotCount?: number;
    realismSkillId?: string;
    poseRefId?: string;
    poseRefImageUrl?: string;
    styleReferenceImageUrl?: string;
    styleReferenceFallbackUrl?: string;
    styleReferenceFallbackUrls?: string[];
    extraStyleReferenceUrls?: string[];
    styleReferenceMode?: PhotoReferenceFusionMode;
    storylineMode?: boolean;
    useGnm3dGuidance?: boolean;
    candidStoryMode?: boolean;
  }) =>
    requestJson<{ preview: PhotoIdeaPreview }>('/api/photo-shoots/preview-idea', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getColabPhotoRefinerStatus: (force = false) =>
    requestJson<{ status: ColabPhotoRefinerStatus }>(
      force
        ? '/api/photo-shoots/colab-refiner/status?force=1'
        : '/api/photo-shoots/colab-refiner/status'
    ),

  startBatchCampaignShoots: (payload: {
    personaId: string;
    platformId?: string;
    outfitVariantId?: string;
    productImageUrl?: string;
    productName?: string;
    poseRefId?: string;
    poseRefImageUrl?: string;
    styleReferenceImageUrl?: string;
    styleReferenceMode?: PhotoReferenceFusionMode;
    realismSkillId?: string;
    colabRefinerStrength?: PhotoRealismRefinerStrength;
    useGnm3dGuidance?: boolean;
    items: Array<{
      campaignId?: string;
      campaignTitle?: string;
      sceneSetting?: string;
      lightingMood?: string;
      outfitNote?: string;
      aspectRatio?: AspectRatio;
      plannedShots?: PhotoCampaignShotDraft[];
      shotCount?: number;
    }>;
  }) =>
    requestJson<{
      shoots: IpPhotoShootEntity[];
      totalPlannedShots: number;
      user?: AccountProfile;
    }>('/api/photo-shoots/batch-campaigns', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listPhotoShoots: (personaId?: string) =>
    requestJson<{ shoots: IpPhotoShootEntity[] }>(
      personaId
        ? `/api/photo-shoots?personaId=${encodeURIComponent(personaId)}`
        : '/api/photo-shoots'
    ),

  getPhotoShoot: (shootId: string) =>
    requestJson<{ shoot: IpPhotoShootEntity }>(
      `/api/photo-shoots/${encodeURIComponent(shootId)}`
    ),

  createPhotoShoot: (payload: {
    personaId: string;
    sceneId?: string;
    campaignId?: string;
    campaignTitle?: string;
    sceneSetting?: string;
    lightingMood?: string;
    platformId?: string;
    aspectRatio?: AspectRatio;
    outfitVariantId?: string;
    outfitNote?: string;
    customPromptNote?: string;
    plannedShots?: PhotoCampaignShotDraft[];
    productImageUrl?: string;
    productName?: string;
    poseRefId?: string;
    poseRefImageUrl?: string;
    styleReferenceImageUrl?: string;
    styleReferenceFallbackUrl?: string;
    styleReferenceFallbackUrls?: string[];
    extraStyleReferenceUrls?: string[];
    styleReferenceMode?: PhotoReferenceFusionMode;
    storylineMode?: boolean;
    realismSkillId?: string;
    colabRefinerStrength?: PhotoRealismRefinerStrength;
    useGnm3dGuidance?: boolean;
    candidStoryMode?: boolean;
    batchCount?: number;
    async?: boolean;
  }) =>
    requestJson<{
      shoot: IpPhotoShootEntity;
      executedCandidates: CandidateImage[];
      user?: AccountProfile;
    }>('/api/photo-shoots', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  applyPhotoShootQaFix: (
    shootId: string,
    candidateId: string,
    extraInstructionOrOptions?: string | { extraInstruction?: string }
  ) => {
    const extraInstruction =
      typeof extraInstructionOrOptions === 'string'
        ? extraInstructionOrOptions
        : extraInstructionOrOptions?.extraInstruction;
    return requestJson<{
      shoot: IpPhotoShootEntity;
      fixedCandidate: CandidateImage;
      user?: AccountProfile;
    }>(
      `/api/photo-shoots/${encodeURIComponent(shootId)}/candidates/${encodeURIComponent(candidateId)}/qa-fix`,
      {
        method: 'POST',
        body: JSON.stringify({ extraInstruction }),
      }
    );
  },

  fixPhotoShootCandidate: (
    shootId: string,
    candidateId: string,
    options?: { extraInstruction?: string }
  ) =>
    requestJson<{
      shoot: IpPhotoShootEntity;
      fixedCandidate: CandidateImage;
      user?: AccountProfile;
    }>(
      `/api/photo-shoots/${encodeURIComponent(shootId)}/candidates/${encodeURIComponent(candidateId)}/qa-fix`,
      {
        method: 'POST',
        body: JSON.stringify({ extraInstruction: options?.extraInstruction }),
      }
    ),

  retryPhotoShootCandidateQa: (shootId: string, candidateId: string) =>
    requestJson<{
      shoot: IpPhotoShootEntity;
      candidate?: CandidateImage;
      deduped?: boolean;
    }>(
      `/api/photo-shoots/${encodeURIComponent(shootId)}/candidates/${encodeURIComponent(candidateId)}/qa-retry`,
      {
        method: 'POST',
      }
    ),

  refinePhotoShootCandidateRealism: (
    shootId: string,
    candidateId: string,
    strength: Exclude<PhotoRealismRefinerStrength, 'off'> = 'standard'
  ) =>
    requestJson<{
      shoot: IpPhotoShootEntity;
      refinedCandidate: CandidateImage;
    }>(
      `/api/photo-shoots/${encodeURIComponent(shootId)}/candidates/${encodeURIComponent(candidateId)}/refine-realism`,
      {
        method: 'POST',
        body: JSON.stringify({ strength }),
      }
    ),

  adjustPhotoShootCandidateExpression: (
    shootId: string,
    candidateId: string,
    preset: PhotoExpressionTweakPresetId
  ) =>
    requestJson<{
      shoot: IpPhotoShootEntity;
      adjustedCandidate: CandidateImage;
      mode: 'gnm_3d_online' | 'offline_local';
      user?: AccountProfile;
    }>(
      `/api/photo-shoots/${encodeURIComponent(shootId)}/candidates/${encodeURIComponent(candidateId)}/adjust-expression`,
      {
        method: 'POST',
        body: JSON.stringify({ preset }),
      }
    ),

  getPersonaGnmIdentityPack: (personaId: string) =>
    requestJson<GnmIdentityPackStatusResponse>(
      `/api/personas/${encodeURIComponent(personaId)}/gnm-identity-pack`
    ),

  buildPersonaGnmIdentityPack: (
    personaId: string,
    opts?: { forceRebuild?: boolean; async?: boolean }
  ) =>
    requestJson<GnmIdentityPackStatusResponse>(
      `/api/personas/${encodeURIComponent(personaId)}/gnm-identity-pack/build`,
      {
        method: 'POST',
        body: JSON.stringify(opts || {}),
      }
    ),

  updatePhotoShoot: (
    shootId: string,
    patch: { selectedCandidateId?: string; starred?: boolean; title?: string }
  ) =>
    requestJson<{ shoot: IpPhotoShootEntity }>(
      `/api/photo-shoots/${encodeURIComponent(shootId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    ),

  updatePhotoShootCandidate: (
    shootId: string,
    candidateId: string,
    patch: { favorite?: boolean }
  ) =>
    requestJson<{ shoot: IpPhotoShootEntity; candidate: CandidateImage }>(
      `/api/photo-shoots/${encodeURIComponent(shootId)}/candidates/${encodeURIComponent(candidateId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    ),

  deletePhotoShoot: (shootId: string) =>
    requestJson<{ ok: boolean }>(`/api/photo-shoots/${encodeURIComponent(shootId)}`, {
      method: 'DELETE',
    }),

  deletePhotoShootCandidate: (shootId: string, candidateId: string) =>
    requestJson<{ shoot: IpPhotoShootEntity }>(
      `/api/photo-shoots/${encodeURIComponent(shootId)}/candidates/${encodeURIComponent(candidateId)}`,
      { method: 'DELETE' }
    ),

  cancelPhotoShoot: (shootId: string) =>
    requestJson<{
      shoot: IpPhotoShootEntity;
      cancelled: boolean;
      refundedCredits: number;
      user?: AccountProfile;
    }>(`/api/photo-shoots/${encodeURIComponent(shootId)}/cancel`, {
      method: 'POST',
    }),

  // ==================== 爆款图文工坊 API ====================
  listIpPosts: (personaId?: string) =>
    requestJson<{ posts: IpPostEntity[] }>(
      personaId
        ? `/api/ip-posts?personaId=${encodeURIComponent(personaId)}`
        : '/api/ip-posts'
    ),

  getIpPost: (postId: string) =>
    requestJson<{ post: IpPostEntity }>(`/api/ip-posts/${encodeURIComponent(postId)}`),

  planIpPost: (payload: {
    personaId: string;
    platformId?: string;
    topic: string;
    slideCount?: number;
    aspectRatio?: AspectRatio;
    realismSkillId?: string;
  }) =>
    requestJson<{ post: IpPostEntity }>('/api/ip-posts/plan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createIpPostFromShoot: (payload: {
    shootId: string;
    platformId?: string;
    customTopic?: string;
    orderedCandidateIds?: string[];
    layoutMode?: 'life_album' | 'knowledge_card';
  }) =>
    requestJson<{ post: IpPostEntity }>('/api/ip-posts/from-shoot', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateIpPost: (
    postId: string,
    patch: {
      title?: string;
      body?: string;
      hashtags?: string[];
      spokenScript?: string;
      starred?: boolean;
      realismSkillId?: string;
      slides?: Array<Partial<IpPostSlide> & { id: string }>;
    }
  ) =>
    requestJson<{ post: IpPostEntity }>(`/api/ip-posts/${encodeURIComponent(postId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  generateIpPostImages: (
    postId: string,
    slideIds?: string[],
    asyncMode = false,
    realismSkillId?: string
  ) =>
    requestJson<{
      post: IpPostEntity;
      generatedSlideIds: string[];
      user?: AccountProfile;
    }>(`/api/ip-posts/${encodeURIComponent(postId)}/generate-images`, {
      method: 'POST',
      body: JSON.stringify({ slideIds, async: asyncMode, realismSkillId }),
    }),

  deleteIpPost: (postId: string) =>
    requestJson<{ ok: boolean }>(`/api/ip-posts/${encodeURIComponent(postId)}`, {
      method: 'DELETE',
    }),

  // ==================== IP 统一素材库 API ====================
  getPersonaAssetHub: (
    personaId: string,
    params?: { kind?: IpAssetKind | 'all'; platformId?: string; starred?: boolean; q?: string }
  ) => {
    const qs = new URLSearchParams();
    if (params?.kind && params.kind !== 'all') qs.set('kind', params.kind);
    if (params?.platformId && params.platformId !== 'all') qs.set('platformId', params.platformId);
    if (params?.starred) qs.set('starred', '1');
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<IpAssetHubResponse>(
      `/api/personas/${encodeURIComponent(personaId)}/asset-hub${suffix}`
    );
  },

  suggestIpStrategy: (
    personaId: string,
    payload: { platformIds?: string[]; hint?: string; draftStrategy?: Partial<IpStrategy> }
  ) =>
    requestJson<{ strategy: IpStrategy }>(
      `/api/personas/${encodeURIComponent(personaId)}/ip-strategy/suggest`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  // ==================== 视频工作台 API ====================
  listVideoClips: () =>
    requestJson<{ clips: VideoClipEntity[]; creditCosts: VideoCreditCosts }>(
      '/api/video/clips'
    ),

  getVideoClip: (clipId: string) =>
    requestJson<{ clip: VideoClipEntity; creditCosts: VideoCreditCosts }>(
      `/api/video/clips/${encodeURIComponent(clipId)}`
    ),

  createVideoClip: (payload: {
    title?: string;
    synopsis?: string;
    personaIds?: string[];
    aspectRatio?: VideoAspectRatio;
    durationSec?: number;
    resolution?: VideoResolution;
    visualStyle?: PersonaVisualStyle;
    extraSlots?: VideoReferenceSlot[];
  }) =>
    requestJson<{ clip: VideoClipEntity; creditCosts: VideoCreditCosts }>(
      '/api/video/clips',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  updateVideoClip: (
    clipId: string,
    payload: {
      title?: string;
      synopsis?: string;
      aspectRatio?: VideoAspectRatio;
      durationSec?: number;
      resolution?: VideoResolution;
      visualStyle?: PersonaVisualStyle;
      referenceSlots?: VideoReferenceSlot[];
      addPersonaIds?: string[];
      removePersonaId?: string;
    }
  ) =>
    requestJson<{ clip: VideoClipEntity }>(
      `/api/video/clips/${encodeURIComponent(clipId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  deleteVideoClip: (clipId: string) =>
    requestJson<{ ok: boolean }>(`/api/video/clips/${encodeURIComponent(clipId)}`, {
      method: 'DELETE',
    }),

  uploadVideoReference: (
    clipId: string,
    payload: {
      dataUrl: string;
      name?: string;
      roleHint?: string;
      replaceSlotIndex?: number;
    }
  ) =>
    requestJson<{ clip: VideoClipEntity; imageUrl: string }>(
      `/api/video/clips/${encodeURIComponent(clipId)}/upload-reference`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  planVideoClip: (
    clipId: string,
    payload: { synopsis?: string; instruction?: string }
  ) =>
    requestJson<{ clip: VideoClipEntity }>(
      `/api/video/clips/${encodeURIComponent(clipId)}/plan`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  generateVideoClip: (clipId: string, payload?: { synopsis?: string }) =>
    requestJson<{
      clip: VideoClipEntity;
      creditsCost: number;
      account?: AccountProfile;
    }>(`/api/video/clips/${encodeURIComponent(clipId)}/generate`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  commitVideoCandidate: (clipId: string, candidateId: string) =>
    requestJson<{ clip: VideoClipEntity }>(
      `/api/video/clips/${encodeURIComponent(clipId)}/commit`,
      {
        method: 'POST',
        body: JSON.stringify({ candidateId }),
      }
    ),

  deleteVideoCandidate: (clipId: string, candidateId: string) =>
    requestJson<{ clip: VideoClipEntity }>(
      `/api/video/clips/${encodeURIComponent(clipId)}/candidates/${encodeURIComponent(candidateId)}`,
      { method: 'DELETE' }
    ),

  continueVideoClip: (
    clipId: string,
    payload?: { candidateId?: string; synopsis?: string }
  ) =>
    requestJson<{ clip: VideoClipEntity; tailFrameExtracted: boolean }>(
      `/api/video/clips/${encodeURIComponent(clipId)}/continue`,
      {
        method: 'POST',
        body: JSON.stringify(payload || {}),
      }
    ),

  // ==================== 真人感数字主播台 API ====================
  listAvatarStages: () =>
    requestJson<{ stages: AvatarStageEntity[]; creditCosts: VideoCreditCosts }>(
      '/api/avatar-stages'
    ),

  getAvatarStage: (stageId: string) =>
    requestJson<{ stage: AvatarStageEntity; creditCosts: VideoCreditCosts }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}`
    ),

  createAvatarStage: (payload: {
    personaId: string;
    name?: string;
    voiceDescriptor?: string;
    aspectRatio?: VideoAspectRatio;
    resolution?: VideoResolution;
    framingPreset?: StageFramingPreset;
    visualStyle?: PersonaVisualStyle;
  }) =>
    requestJson<{ stage: AvatarStageEntity; creditCosts: VideoCreditCosts }>(
      '/api/avatar-stages',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateAvatarStage: (
    stageId: string,
    payload: {
      name?: string;
      voiceDescriptor?: string;
      voiceSampleUrl?: string | null;
      voiceSampleName?: string | null;
      voiceCloneProvider?: string | null;
      voiceCloneId?: string | null;
      aspectRatio?: VideoAspectRatio;
      resolution?: VideoResolution;
      visualStyle?: PersonaVisualStyle;
      defaultSceneId?: string;
    }
  ) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  deleteAvatarStage: (stageId: string) =>
    requestJson<{ ok: boolean }>(`/api/avatar-stages/${encodeURIComponent(stageId)}`, {
      method: 'DELETE',
    }),

  listAvatarStageTemplates: () =>
    requestJson<{ templates: StageActionTemplatePublic[] }>('/api/avatar-stage-templates'),

  cloneAvatarStage: (
    stageId: string,
    payload: {
      targetPersonaId: string;
      name?: string;
      copyBackgroundRefs?: boolean;
    }
  ) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/clone`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  addAvatarStageScene: (
    stageId: string,
    payload: {
      name: string;
      description: string;
      framingPreset?: StageFramingPreset;
      backgroundRefUrl?: string;
      anchorImageUrl?: string;
      autoCreateDefaultIdleAndBridge?: boolean;
    }
  ) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/scenes`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateAvatarStageScene: (
    stageId: string,
    sceneId: string,
    payload: {
      name?: string;
      description?: string;
      framingPreset?: StageFramingPreset;
      backgroundRefUrl?: string | null;
      anchorImageUrl?: string;
    }
  ) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/scenes/${encodeURIComponent(sceneId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  deleteAvatarStageScene: (stageId: string, sceneId: string) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/scenes/${encodeURIComponent(sceneId)}`,
      { method: 'DELETE' }
    ),

  uploadSceneAnchorImage: (stageId: string, sceneId: string, dataUrl: string) =>
    requestJson<{ stage: AvatarStageEntity; imageUrl: string }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/scenes/${encodeURIComponent(sceneId)}/upload-anchor`,
      { method: 'POST', body: JSON.stringify({ dataUrl }) }
    ),

  uploadSceneBackgroundImage: (stageId: string, sceneId: string, dataUrl: string) =>
    requestJson<{ stage: AvatarStageEntity; imageUrl: string }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/scenes/${encodeURIComponent(sceneId)}/upload-background`,
      { method: 'POST', body: JSON.stringify({ dataUrl }) }
    ),

  generateSceneAnchorImage: (
    stageId: string,
    sceneId: string,
    payload?: { outfitNote?: string; qaFixNote?: string; useQaSuggestion?: boolean }
  ) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/scenes/${encodeURIComponent(sceneId)}/generate-anchor`,
      { method: 'POST', body: JSON.stringify(payload || {}) }
    ),

  addAvatarStageClipFromTemplate: (
    stageId: string,
    payload: {
      templateId: string;
      sceneId?: string;
      targetSceneId?: string;
      customTitle?: string;
      customCommandLabel?: string;
      customSynopsis?: string;
      customSpeechScript?: string;
      durationSec?: number;
      extraProductImageUrl?: string;
    }
  ) =>
    requestJson<{ stage: AvatarStageEntity; clipId: string }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/clips/from-template`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  addAvatarStageClip: (
    stageId: string,
    payload: {
      kind: AvatarStageClipKind;
      title?: string;
      commandKey?: string;
      commandLabel?: string;
      sceneId: string;
      targetSceneId?: string;
      durationSec?: number;
      resolution?: VideoResolution;
      synopsis?: string;
      speechScript?: string;
      extraProductImageUrl?: string;
      strictFirstLastFrame?: boolean;
      autoPolishEdges?: boolean;
    }
  ) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/clips`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateAvatarStageClip: (
    stageId: string,
    clipId: string,
    payload: Record<string, unknown>
  ) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/clips/${encodeURIComponent(clipId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  deleteAvatarStageClip: (stageId: string, clipId: string) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/clips/${encodeURIComponent(clipId)}`,
      { method: 'DELETE' }
    ),

  uploadStageClipProduct: (stageId: string, clipId: string, dataUrl: string) =>
    requestJson<{ stage: AvatarStageEntity; imageUrl: string }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/clips/${encodeURIComponent(clipId)}/upload-product`,
      { method: 'POST', body: JSON.stringify({ dataUrl }) }
    ),

  planAvatarStageClip: (
    stageId: string,
    clipId: string,
    payload?: { instruction?: string; useQaSuggestion?: boolean }
  ) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/clips/${encodeURIComponent(clipId)}/plan`,
      { method: 'POST', body: JSON.stringify(payload || {}) }
    ),

  selectAvatarStageClipCandidate: (
    stageId: string,
    clipId: string,
    candidateId: string
  ) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/clips/${encodeURIComponent(clipId)}/candidates/${encodeURIComponent(candidateId)}/select`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  generateAvatarStageClip: (stageId: string, clipId: string) =>
    requestJson<{
      stage: AvatarStageEntity;
      creditsCost: number;
      account?: AccountProfile;
    }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/clips/${encodeURIComponent(clipId)}/generate`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  demoPreviewStageClip: (stageId: string, clipId: string) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/clips/${encodeURIComponent(clipId)}/demo-preview`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  demoPackAvatarStage: (stageId: string) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/demo-pack`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  sendAvatarStageCommand: (
    stageId: string,
    payload: {
      currentSceneId?: string;
      commandKey?: string;
      clipId?: string;
      targetSceneId?: string;
      switchMode?: 'beat' | 'instant';
      priority?: StageCommandPriority;
      source?: string;
    },
    options?: { token?: string }
  ) =>
    requestJson<{
      ok: boolean;
      priority?: StageCommandPriority;
      bypassedCooldown?: boolean;
      event: { id: string; createdAt: string; priority?: StageCommandPriority };
      plan: {
        stepClipIds: string[];
        stepLabels: string[];
        finalSceneId: string;
        usedBridgeCount: number;
        missingBridge: boolean;
        reason?: string;
      };
    }>(`/api/avatar-stages/${encodeURIComponent(stageId)}/command`, {
      method: 'POST',
      headers: options?.token ? { 'x-stage-token': options.token } : undefined,
      body: JSON.stringify(payload),
    }),

  rotateAvatarStageWebhookToken: (stageId: string) =>
    requestJson<{ stage: AvatarStageEntity; webhookToken: string }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/webhook-token/rotate`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  getAvatarStageLivePolicy: (stageId: string) =>
    requestJson<{ policy: StageLivePolicy }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/live-policy`
    ),

  updateAvatarStageLivePolicy: (stageId: string, payload: Partial<StageLivePolicy>) =>
    requestJson<{ policy: StageLivePolicy }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/live-policy`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  listAvatarStageLiveQa: (stageId: string) =>
    requestJson<{ items: StageLiveQaItem[] }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/live-qa`
    ),

  sendAvatarStageLiveQa: (
    stageId: string,
    payload: {
      question: string;
      viewerName?: string;
      speak?: boolean;
      saveAsClip?: boolean;
      voice?: string;
      model?: string;
      sceneId?: string;
    }
  ) =>
    requestJson<{ qaItem: StageLiveQaItem; stage?: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/live-qa`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  saveAvatarStageLiveQaAsClip: (
    stageId: string,
    payload: {
      qaId?: string;
      question?: string;
      viewerName?: string;
      answer: string;
      sceneId?: string;
    }
  ) =>
    requestJson<{ stage: AvatarStageEntity; clipId: string }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/live-qa/save-clip`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  exportAvatarStageSequence: (
    stageId: string,
    payload: {
      clipIds: string[];
      title?: string;
      transitionMode?: 'direct' | 'micro-blend';
      autoInsertBridges?: boolean;
    }
  ) =>
    requestJson<{ stage: AvatarStageEntity; exportItem: AvatarStageExportItem }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/export`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  estimateStageBatch: (
    stageId: string,
    payload?: { clipIds?: string[]; includeReady?: boolean }
  ) =>
    requestJson<{ estimate: StageBatchEstimate }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/batch-estimate`,
      { method: 'POST', body: JSON.stringify(payload || {}) }
    ),

  startStageBatchGenerate: (
    stageId: string,
    payload?: {
      clipIds?: string[];
      includeReady?: boolean;
      concurrency?: number;
      append?: boolean;
      dryRun?: boolean;
    }
  ) =>
    requestJson<{
      dryRun?: boolean;
      batch?: StageBatchJob;
      estimate: StageBatchEstimate;
      appendedCount?: number;
      skippedCount?: number;
      stage?: AvatarStageEntity;
      account?: AccountProfile;
    }>(`/api/avatar-stages/${encodeURIComponent(stageId)}/batch-generate`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  getStageBatchStatus: (stageId: string) =>
    requestJson<{ batch: StageBatchJob | null; stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/batch-status`
    ),

  updateStageBatchConcurrency: (stageId: string, concurrency: number) =>
    requestJson<{ batch: StageBatchJob; concurrency: number }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/batch-concurrency`,
      { method: 'PATCH', body: JSON.stringify({ concurrency }) }
    ),

  cancelStageBatchItem: (stageId: string, clipId: string) =>
    requestJson<{ batch: StageBatchJob; cancelledClipId: string; stage?: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/batch-items/${encodeURIComponent(clipId)}/cancel`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  cancelStageBatch: (stageId: string) =>
    requestJson<{ batch: StageBatchJob; cancelled: boolean; stage?: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/batch-cancel`,
      { method: 'POST', body: JSON.stringify({}) }
    ),

  getStageBgmPresets: (stageId: string) =>
    requestJson<{ presets: StageBgmPreset[] }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/bgm-presets`
    ),

  uploadStageBgm: (
    stageId: string,
    payload: { dataUrl: string; fileName?: string }
  ) =>
    requestJson<{ bgmUrl: string; bgmTitle: string; sizeBytes: number }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/bgm-upload`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  exportPackagedAvatarStage: (
    stageId: string,
    payload: {
      clipIds: string[];
      title?: string;
      transitionMode?: 'direct' | 'micro-blend';
      autoInsertBridges?: boolean;
      generateSubtitles?: boolean;
      burnSubtitles?: boolean;
      bgmPreset?: 'none' | 'soft_piano' | 'upbeat_live';
      bgmUrl?: string;
      bgmTitle?: string;
      bgmVolume?: number;
    }
  ) =>
    requestJson<{
      stage: AvatarStageEntity;
      exportItem: AvatarStageExportItem;
      subtitleUrl?: string;
      subtitleCueCount: number;
      hasBurnedSubtitles: boolean;
      subtitleBurnWarning?: string;
      bgmTitle?: string;
      resolutionLabel: string;
    }>(`/api/avatar-stages/${encodeURIComponent(stageId)}/export-packaged`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadStageVoiceSample: (
    stageId: string,
    payload: {
      dataUrl: string;
      fileName?: string;
      voiceCloneProvider?: string;
      voiceCloneId?: string;
    }
  ) =>
    requestJson<{
      stage: AvatarStageEntity;
      voiceSampleUrl: string;
      voiceSampleName: string;
    }>(`/api/avatar-stages/${encodeURIComponent(stageId)}/voice-sample`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteStageVoiceSample: (stageId: string) =>
    requestJson<{ stage: AvatarStageEntity }>(
      `/api/avatar-stages/${encodeURIComponent(stageId)}/voice-sample`,
      { method: 'DELETE' }
    ),

  cleanOrphanStageMedia: (dryRun = true) =>
    requestJson<{ report: StageOrphanMediaCleanupReport }>(
      '/api/avatar-stages/maintenance/clean-media',
      { method: 'POST', body: JSON.stringify({ dryRun }) }
    ),
  listPersonas: () => requestJson<{ personas: PersonaEntity[] }>('/api/personas'),
  getPersona: (id: string) =>
    requestJson<{ persona: PersonaEntity }>(`/api/personas/${encodeURIComponent(id)}`),

  expandPersonaBrief: (brief: string, visualStyle?: PersonaVisualStyle) =>
    requestJson<{
      draft: {
        name: string;
        tagline: string;
        roleBadge: string;
        profile: PersonaProfile;
      };
    }>('/api/personas/expand-brief', {
      method: 'POST',
      body: JSON.stringify({ brief, visualStyle }),
    }),

  createPersona: (payload: {
    name: string;
    tagline?: string;
    roleBadge?: string;
    profile?: Partial<PersonaProfile>;
    initialImageUrl?: string;
    defaultStandard?: CharacterStandardId;
    portraitConsent?: boolean;
  }) =>
    requestJson<{ persona: PersonaEntity }>('/api/personas', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updatePersona: (
    personaId: string,
    payload: {
      name?: string;
      tagline?: string;
      roleBadge?: string;
      profile?: Partial<PersonaProfile>;
      portraitConsent?: boolean;
    }
  ) =>
    requestJson<{ persona: PersonaEntity }>(
      `/api/personas/${encodeURIComponent(personaId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  createVariant: (
    personaId: string,
    payload: {
      variantLabel: string;
      contextNote?: string;
      isFaceLockMaster?: boolean;
    }
  ) =>
    requestJson<{ persona: PersonaEntity }>(
      `/api/personas/${encodeURIComponent(personaId)}/variants`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  chatRefine: (
    personaId: string,
    variantId: string,
    payload: {
      message: string;
      attachments?: RefineReferenceAttachment[];
      baseCandidateImageUrl?: string;
      batchCount?: 1 | 2 | 4;
      discardSelfBase?: boolean;
    }
  ) =>
    requestJson<{
      persona: PersonaEntity;
      account?: AccountProfile;
      executedCandidates?: CandidateImage[];
    }>(
      `/api/personas/${encodeURIComponent(personaId)}/variants/${encodeURIComponent(variantId)}/chat`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  generateVariant: (
    personaId: string,
    variantId: string,
    payload?: { batchCount?: 1 | 2 | 4; forceRefreshPrompt?: boolean }
  ) =>
    requestJson<{
      persona: PersonaEntity;
      account?: AccountProfile;
      candidates: CandidateImage[];
    }>(
      `/api/personas/${encodeURIComponent(personaId)}/variants/${encodeURIComponent(variantId)}/generate`,
      { method: 'POST', body: JSON.stringify(payload || {}) }
    ),

  applyQaFix: (personaId: string, variantId: string, candidateId: string) =>
    requestJson<{
      persona: PersonaEntity;
      account?: AccountProfile;
      executedCandidates?: CandidateImage[];
    }>(
      `/api/personas/${encodeURIComponent(personaId)}/variants/${encodeURIComponent(variantId)}/qa-fix`,
      { method: 'POST', body: JSON.stringify({ candidateId }) }
    ),

  commitCandidate: (personaId: string, variantId: string, candidateId: string) =>
    requestJson<{ persona: PersonaEntity }>(
      `/api/personas/${encodeURIComponent(personaId)}/variants/${encodeURIComponent(variantId)}/commit`,
      { method: 'POST', body: JSON.stringify({ candidateId }) }
    ),

  uploadVariantImage: (personaId: string, variantId: string, dataUrl: string) =>
    requestJson<{ persona: PersonaEntity }>(
      `/api/personas/${encodeURIComponent(personaId)}/variants/${encodeURIComponent(variantId)}/upload`,
      { method: 'POST', body: JSON.stringify({ dataUrl }) }
    ),

  deleteCandidate: (personaId: string, variantId: string, candId: string) =>
    requestJson<{ persona: PersonaEntity }>(
      `/api/personas/${encodeURIComponent(personaId)}/variants/${encodeURIComponent(variantId)}/candidates/${encodeURIComponent(candId)}`,
      { method: 'DELETE' }
    ),

  getVaultCatalog: (params?: {
    part?: CharacterRefinePart | 'all';
    scope?: 'community' | 'mine';
    subCategory?: string;
    q?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.part) qs.set('part', params.part);
    if (params?.scope) qs.set('scope', params.scope);
    if (params?.subCategory) qs.set('subCategory', params.subCategory);
    if (params?.q) qs.set('q', params.q);
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.offset) qs.set('offset', String(params.offset));
    return requestJson<VaultCatalogResponse>(`/api/vault/catalog?${qs.toString()}`);
  },

  uploadCommunityAsset: (payload: {
    part: CharacterRefinePart;
    title: string;
    categoryLabel: string;
    visibility: 'private' | 'public';
    dataUrl: string;
    agreedCopyright: boolean;
  }) =>
    requestJson<{ item: VaultCatalogItem }>('/api/vault/uploads', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteCommunityAsset: (assetId: string) =>
    requestJson<{ ok: boolean }>(`/api/vault/uploads/${encodeURIComponent(assetId)}`, {
      method: 'DELETE',
    }),

  reportCopyright: (payload: {
    itemId: string;
    itemTitle: string;
    itemThumbUrl?: string;
    contact: string;
    reason: string;
  }) =>
    requestJson<{ message: string }>('/api/copyright/report', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAccountMe: () => requestJson<AccountMeResponse>('/api/account/me'),

  authAccount: (payload: {
    mode: 'login' | 'register';
    username: string;
    password: string;
    displayName?: string;
    agreedCopyright?: boolean;
  }) =>
    requestJson<{ user: AccountProfile }>('/api/account/auth', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logoutAccount: () =>
    requestJson<{ ok: boolean; user: AccountProfile }>('/api/account/logout', {
      method: 'POST',
    }),

  redeemCode: (code: string) =>
    requestJson<{
      user: AccountProfile;
      redeemed: {
        code: string;
        planName: string;
        daysGrant: number;
        creditsGrant: number;
      };
    }>('/api/billing/redeem', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  // ==================== 独立发卡与合规后台 API ====================
  adminLogin: (password: string) =>
    requestJson<{ ok: boolean; token: string }>('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  adminLogout: () =>
    requestJson<{ ok: boolean }>('/api/admin/logout', {
      method: 'POST',
    }),

  adminOverview: (params?: { status?: string; batch?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.batch) qs.set('batch', params.batch);
    return requestJson<AdminOverviewResponse>(`/api/admin/overview?${qs.toString()}`);
  },

  adminGenerateCodes: (payload: {
    skuId: string;
    count: number;
    batchTag?: string;
    validDays?: number;
  }) =>
    requestJson<{
      created: AdminRedemptionCode[];
      metrics: AdminOverviewResponse['metrics'];
    }>('/api/admin/codes/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminRevokeCode: (code: string) =>
    requestJson<{ ok: boolean }>(`/api/admin/codes/${encodeURIComponent(code)}/revoke`, {
      method: 'POST',
    }),

  adminUpdateConfig: (payload: {
    promo?: Partial<PromoConfig>;
    compliance?: { strictPublicFaceMode?: boolean; hiddenCatalogItemIds?: string[] };
  }) =>
    requestJson<{ promo: PromoConfig; compliance: { strictPublicFaceMode: boolean; hiddenCatalogItemIds: string[] } }>(
      '/api/admin/config',
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  adminResolveReport: (reportId: string, action: 'take_down' | 'dismiss', note?: string) =>
    requestJson<{ ok?: boolean }>(`/api/admin/copyright/${encodeURIComponent(reportId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ action, note }),
    }),

  // ==================== 数字人 AI 自主运营 API ====================
  getOperationOverview: (personaId: string, date?: string) =>
    requestJson<OpOverviewResponse>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/overview${
        date ? `?date=${encodeURIComponent(date)}` : ''
      }`
    ),

  getOperationProfile: (personaId: string) =>
    requestJson<{
      configured: boolean;
      profile: OpProfileRecord;
      validation: OpActivationValidation;
    }>(`/api/personas/${encodeURIComponent(personaId)}/operations/profile`),

  saveOperationProfile: (personaId: string, payload: Record<string, unknown>) =>
    requestJson<{ profile: OpProfileRecord; validation: OpActivationValidation }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/profile`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  previewOperationWeek: (personaId: string, payload?: Record<string, unknown>) =>
    requestJson<{ preview: OpPreviewResult; validation: OpActivationValidation }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/preview`,
      { method: 'POST', body: JSON.stringify(payload || {}) }
    ),

  listOperationRuns: (personaId: string) =>
    requestJson<{ runs: OpRunRecord[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/runs`
    ),

  startOperationRun: (personaId: string, payload?: Record<string, unknown>) =>
    requestJson<{ run: OpRunRecord; alreadyRunning: boolean }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/runs`,
      { method: 'POST', body: JSON.stringify(payload || {}) }
    ),

  controlOperationRun: (
    personaId: string,
    runId: string,
    action: 'pause' | 'resume' | 'cancel',
    reason?: string
  ) =>
    requestJson<{ run: OpRunRecord; inFlightJobCount: number; skippedMissedDays: string[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/runs/${encodeURIComponent(runId)}/actions`,
      { method: 'POST', body: JSON.stringify({ action, reason }) }
    ),

  tickOperationRun: (personaId: string, runId: string, maxSteps = 2) =>
    requestJson<{ executedSteps: number }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/runs/${encodeURIComponent(runId)}/tick`,
      { method: 'POST', body: JSON.stringify({ maxSteps }) }
    ),

  getOperationRunReport: (personaId: string, runId: string) =>
    requestJson<{ report: Record<string, unknown> }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/runs/${encodeURIComponent(runId)}/report`
    ),

  getOperationCalendar: (personaId: string, startDate?: string, endDate?: string) => {
    const qs = new URLSearchParams();
    if (startDate) qs.set('startDate', startDate);
    if (endDate) qs.set('endDate', endDate);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ startDate: string; endDate: string; days: OpCalendarDay[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/calendar${suffix}`
    );
  },

  generateOperationSchedule: (personaId: string, startLocalDate?: string) =>
    requestJson<{ arcTitle: string; events: OpLifeEventRecord[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/schedule/generate`,
      { method: 'POST', body: JSON.stringify({ startLocalDate }) }
    ),

  createOperationEvent: (personaId: string, payload: Record<string, unknown>) =>
    requestJson<{ event: OpLifeEventRecord }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/events`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  patchOperationEvent: (personaId: string, eventId: string, payload: Record<string, unknown>) =>
    requestJson<{ event: OpLifeEventRecord; replanReason: string | null }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/events/${encodeURIComponent(eventId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  listOperationMemories: (
    personaId: string,
    params?: { kind?: string; factClass?: string; query?: string }
  ) => {
    const qs = new URLSearchParams();
    if (params?.kind) qs.set('kind', params.kind);
    if (params?.factClass) qs.set('factClass', params.factClass);
    if (params?.query) qs.set('query', params.query);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ memories: OpMemoryRecord[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/memories${suffix}`
    );
  },

  createOperationMemory: (personaId: string, payload: Record<string, unknown>) =>
    requestJson<{ memory: OpMemoryRecord }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/memories`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateOperationMemory: (personaId: string, memoryId: string, payload: Record<string, unknown>) =>
    requestJson<{ memory: OpMemoryRecord }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/memories/${encodeURIComponent(memoryId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  deleteOperationMemory: (personaId: string, memoryId: string) =>
    requestJson<{ ok: boolean }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/memories/${encodeURIComponent(memoryId)}`,
      { method: 'DELETE' }
    ),

  actOnOperationPlan: (
    personaId: string,
    planId: string,
    payload: { action: 'skip' | 'reschedule'; newLocalDate?: string; reason?: string }
  ) =>
    requestJson<{ cancelledJobCount: number }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/plans/${encodeURIComponent(planId)}/action`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  listOperationWorks: (personaId: string, status?: string) =>
    requestJson<{ works: OpWorkListItem[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/works${
        status ? `?status=${encodeURIComponent(status)}` : ''
      }`
    ),

  getOperationWorkDetail: (personaId: string, workId: string) =>
    requestJson<{
      work: OpWorkRecord;
      revision: OpWorkRevision | null;
      revisions: OpWorkRevision[];
      reviewLogs: Array<{ id: string; decision: string; reason: string; workRevision: number; createdAt: string }>;
    }>(`/api/personas/${encodeURIComponent(personaId)}/operations/works/${encodeURIComponent(workId)}`),

  updateOperationWork: (personaId: string, workId: string, payload: Record<string, unknown>) =>
    requestJson<{ work: OpWorkRecord; revision: OpWorkRevision; approvalRevoked: boolean }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/works/${encodeURIComponent(workId)}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  reviewOperationWork: (
    personaId: string,
    workId: string,
    payload: {
      revision: number;
      decision: 'approve' | 'reject_shot' | 'discard';
      reason?: string;
      targetShotId?: string;
    }
  ) =>
    requestJson<{ work: OpWorkRecord; revision: OpWorkRevision }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/works/${encodeURIComponent(workId)}/reviews`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  exportOperationWork: (personaId: string, workId: string, revision?: number) =>
    requestJson<{ manifest: OpVerifiedExportManifest }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/works/${encodeURIComponent(workId)}/export${
        revision ? `?revision=${revision}` : ''
      }`
    ),

  listOperationJobs: (personaId: string) =>
    requestJson<{ jobs: OpJobRecord[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/jobs`
    ),

  retryOperationJob: (personaId: string, jobId: string) =>
    requestJson<{ job: OpJobRecord }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/jobs/${encodeURIComponent(jobId)}/retry`,
      { method: 'POST' }
    ),

  getOperationBudget: (personaId: string) =>
    requestJson<{ summary: OpBudgetSummary; reservations: OpCostReservationRecord[] }>(
      `/api/personas/${encodeURIComponent(personaId)}/operations/budget`
    ),

  setGlobalEmergencyStop: (stopped: boolean, reason?: string) =>
    requestJson<{ state: { emergencyStop: boolean; reason: string | null; updatedAt: string } }>(
      '/api/operations/global-stop',
      { method: 'POST', body: JSON.stringify({ stopped, reason }) }
    ),

  // ===== 独立实验功能：Google GNM 3D 骨相实验室 =====
  getGnmLabOverview: () => requestJson<GnmLabOverviewResponse>('/api/labs/gnm/overview'),

  updateGnmLabConfig: (baseUrl: string) =>
    requestJson<{ health: GnmWorkerHealth }>('/api/labs/gnm/config', {
      method: 'POST',
      body: JSON.stringify({ baseUrl }),
    }),

  fitGnmIdentity: (payload: {
    personaId: string;
    imageUrl?: string;
    quality?: 'fast' | 'high';
  }) =>
    requestJson<{ profile: GnmIdentityProfilePublic }>('/api/labs/gnm/fit-identity', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  renderGnmPrior: (payload: {
    mode: 'director' | 'blend' | 'random';
    personaId?: string;
    personaIdB?: string;
    blendWeight?: number;
    gender?: string;
    ethnicity?: string;
    seed?: number;
    yawDeg?: number;
    pitchDeg?: number;
    rollDeg?: number;
    eyeYawDeg?: number;
    eyePitchDeg?: number;
    expressionPreset?: string;
    expressionIntensity?: number;
    includeObj?: boolean;
  }) =>
    requestJson<{ render: GnmPriorRenderRecord }>('/api/labs/gnm/render-prior', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  generateFromGnmPrior: (payload: {
    renderId: string;
    sceneNote?: string;
    aspectRatio?: AspectRatio;
    includeBaseline?: boolean;
  }) =>
    requestJson<{ render: GnmPriorRenderRecord }>('/api/labs/gnm/generate-prior-image', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  trackGnmVideo: (payload: {
    targetPersonaId?: string;
    sampleVideoId?: string;
    videoDataUrl?: string;
    sourceLabel?: string;
    maxFrames?: number;
    fps?: number;
  }) =>
    requestJson<{ transfer: GnmVideoTransferRecord }>('/api/labs/gnm/track-video', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  analyzeGnmPose: (payload: {
    personaId?: string;
    images?: Array<{ label: string; imageUrl: string }>;
    maxImages?: number;
  }) =>
    requestJson<{ analysis: GnmPoseAnalysisRecord }>('/api/labs/gnm/analyze-pose', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  runGnmStudioPack: (payload: {
    personaId: string;
    packType: GnmStudioPackType;
    sceneNote?: string;
    aspectRatio?: AspectRatio;
    abPose?: {
      shotTitle?: string;
      poseSummary?: string;
      yawDeg?: number;
      pitchDeg?: number;
      rollDeg?: number;
      expressionPreset?: string;
      expressionIntensity?: number;
    };
  }) =>
    requestJson<{ pack: GnmStudioPackRecord }>('/api/labs/gnm/studio/run-pack', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  runGnmCastingShot: (payload: {
    mode: 'blend' | 'random';
    personaIdA?: string;
    personaIdB?: string;
    blendWeight?: number;
    gender?: string;
    ethnicity?: string;
    seed?: number;
    extraNote?: string;
  }) =>
    requestJson<{ casting: GnmStudioCastingRecord }>('/api/labs/gnm/studio/run-casting', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveGnmPackToPhotoShoot: (payload: {
    packId: string;
    shotIds?: string[];
    titleOverride?: string;
  }) =>
    requestJson<{ shoot: IpPhotoShootEntity; pack: GnmStudioPackRecord }>(
      '/api/labs/gnm/studio/save-to-photoshoot',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  applyGnmCastingToPersona: (payload: {
    castingId: string;
    action: 'replace_current' | 'create_new';
    personaId?: string;
    newPersonaName?: string;
  }) =>
    requestJson<{ persona: PersonaEntity; casting: GnmStudioCastingRecord }>(
      '/api/labs/gnm/studio/apply-casting',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  // ===== 衍生实验产品 A / B / C =====
  getGnmProductsOverview: () =>
    requestJson<GnmProductsOverviewResponse>('/api/labs/gnm/products/overview'),

  runGnmPoseSteal: (payload: {
    personaId: string;
    referenceImageDataUrl?: string;
    referenceImageUrl?: string;
    sceneNote?: string;
    aspectRatio?: AspectRatio;
    expressionScale?: number;
  }) =>
    requestJson<{ steal: GnmPoseStealRecord }>('/api/labs/gnm/products/pose-steal', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveGnmPoseStealToPhotoShoot: (stealId: string) =>
    requestJson<{ shoot: IpPhotoShootEntity; steal: GnmPoseStealRecord }>(
      '/api/labs/gnm/products/pose-steal/save-to-photoshoot',
      { method: 'POST', body: JSON.stringify({ stealId }) }
    ),

  runGnmStickerPack: (payload: {
    personaId?: string;
    selfieDataUrl?: string;
    subjectName?: string;
    partnerPersonaId?: string;
    partnerImageDataUrl?: string;
    partnerLabel?: string;
    scriptId: GnmStickerScriptId;
    styleId: GnmStickerStyleId;
    count?: 4 | 8 | 12 | number;
    angleMode?: StickerAngleMode;
    customCaptions?: string[];
    customTitle?: string;
    customSlots?: StickerCustomSlotDraft[];
    styleConfig?: Partial<StickerStyleConfig>;
    posterTheme?: StickerPosterTheme;
    moldMode?: GnmMoldMode;
  }) =>
    requestJson<{ pack: GnmStickerPackRecord }>('/api/labs/gnm/products/stickers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  startGnmStickerPackJob: (payload: {
    personaId?: string;
    selfieDataUrl?: string;
    subjectName?: string;
    partnerPersonaId?: string;
    partnerImageDataUrl?: string;
    partnerLabel?: string;
    scriptId: GnmStickerScriptId;
    styleId: GnmStickerStyleId;
    count?: 4 | 8 | 12 | number;
    angleMode?: StickerAngleMode;
    customCaptions?: string[];
    customTitle?: string;
    customSlots?: StickerCustomSlotDraft[];
    styleConfig?: Partial<StickerStyleConfig>;
    posterTheme?: StickerPosterTheme;
    moldMode?: GnmMoldMode;
  }) =>
    requestJson<{ job: GnmStickerJobStatus }>('/api/labs/gnm/products/stickers/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  planGnmStickerScript: (payload: {
    idea: string;
    count?: 4 | 8 | 12 | number;
    personaId?: string;
  }) =>
    requestJson<{ plan: StickerScriptPlanResponse }>(
      '/api/labs/gnm/products/stickers/plan-script',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  generateGnmStickerItemGif: (
    packId: string,
    itemId: string,
    payload?: { motion?: StickerGifMotion }
  ) =>
    requestJson<{ pack: GnmStickerPackRecord; item: GnmStickerItem; gifUrl: string }>(
      `/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/items/${encodeURIComponent(itemId)}/gif`,
      {
        method: 'POST',
        body: JSON.stringify(payload || {}),
      }
    ),

  generateGnmStickerPackGif: (packId: string, payload?: { frameDelayMs?: number }) =>
    requestJson<{ pack: GnmStickerPackRecord; packGifUrl: string }>(
      `/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/pack-gif`,
      {
        method: 'POST',
        body: JSON.stringify(payload || {}),
      }
    ),

  batchGenerateGnmStickerGifs: (
    packId: string,
    body?: { motion?: StickerGifMotion | 'auto'; overwriteExisting?: boolean }
  ) =>
    requestJson<{
      pack: GnmStickerPackRecord;
      generatedCount: number;
      timingSec: number;
    }>(`/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/batch-gif`, {
      method: 'POST',
      body: JSON.stringify(body || {}),
    }),

  generateGnmStickerComboGif: (
    packId: string,
    body: { itemIds: string[]; rhythm?: StickerComboGifRhythm }
  ) =>
    requestJson<{
      pack: GnmStickerPackRecord;
      comboGifUrl: string;
      rhythm: StickerComboGifRhythm;
      itemIds: string[];
      sizeBytes: number;
      timingSec: number;
    }>(`/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/combo-gif`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  rewriteGnmStickerPackCaptions: (
    packId: string,
    body: { themeId: StickerCaptionRewriteThemeId; customTone?: string }
  ) =>
    requestJson<{
      pack: GnmStickerPackRecord;
      themeLabel: string;
      source: 'llm' | 'fallback';
      timingSec: number;
    }>(`/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/rewrite-captions`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  reorderGnmStickerItems: (packId: string, itemIds: string[]) =>
    requestJson<{ pack: GnmStickerPackRecord }>(
      `/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/reorder`,
      {
        method: 'PATCH',
        body: JSON.stringify({ itemIds }),
      }
    ),

  getGnmStickerPackJob: (jobId: string) =>
    requestJson<{ job: GnmStickerJobStatus }>(
      `/api/labs/gnm/products/stickers/jobs/${encodeURIComponent(jobId)}`
    ),

  updateGnmStickerItem: (
    packId: string,
    itemId: string,
    payload: {
      caption?: string;
      styleConfig?: Partial<StickerStyleConfig>;
      applyStyleToAll?: boolean;
    }
  ) =>
    requestJson<{ pack: GnmStickerPackRecord; item: GnmStickerItem }>(
      `/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/items/${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  updateGnmStickerPoster: (
    packId: string,
    payload: {
      posterTheme?: StickerPosterTheme;
      titleOverride?: string;
    }
  ) =>
    requestJson<{ pack: GnmStickerPackRecord }>(
      `/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/poster`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    ),

  regenerateGnmStickerItem: (
    packId: string,
    itemId: string,
    payload: {
      presetId?: string;
      caption?: string;
      expressionPreset?: string;
      moodLabel?: string;
      exprDesc?: string;
      yawDeg?: number;
      pitchDeg?: number;
      rollDeg?: number;
      eyeYawDeg?: number;
      eyePitchDeg?: number;
      cameraAngle?: StickerCameraAngleId;
      gestureProp?: string;
      styleConfig?: Partial<StickerStyleConfig>;
      moldMode?: GnmMoldMode;
    }
  ) =>
    requestJson<{ pack: GnmStickerPackRecord; item: GnmStickerItem }>(
      `/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/items/${encodeURIComponent(itemId)}/regenerate`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  appendGnmStickerItems: (
    packId: string,
    payload: {
      slots: Array<{
        presetId?: string;
        caption?: string;
        moodLabel?: string;
        exprDesc?: string;
        expressionPreset?: string;
        expressionIntensity?: number;
        yawDeg?: number;
        pitchDeg?: number;
        rollDeg?: number;
        eyeYawDeg?: number;
        eyePitchDeg?: number;
        cameraAngle?: StickerCameraAngleId;
        gestureProp?: string;
        decal?: StickerDecalId;
      }>;
      moldMode?: GnmMoldMode;
    }
  ) =>
    requestJson<{ pack: GnmStickerPackRecord; addedItems: GnmStickerItem[] }>(
      `/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/append`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  stealMemeToSticker: (payload: {
    personaId?: string;
    selfieDataUrl?: string;
    subjectName?: string;
    packId?: string;
    referenceImageDataUrl: string;
    caption?: string;
    styleId?: GnmStickerStyleId;
    cameraAngle?: StickerCameraAngleId;
    gestureProp?: string;
    expressionScale?: number;
    styleConfig?: Partial<StickerStyleConfig>;
    moldMode?: GnmMoldMode;
  }) =>
    requestJson<{
      pack: GnmStickerPackRecord;
      item: GnmStickerItem;
      stolenPoseDeg: GnmPoseDeg;
      stolenTags: string[];
    }>('/api/labs/gnm/products/stickers/steal-meme', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  suggestGnmStickerCaptions: (payload: {
    currentCaption?: string;
    moodLabel?: string;
    expressionPreset?: string;
    cameraAngle?: StickerCameraAngleId;
    personaId?: string;
  }) =>
    requestJson<{ captions: string[]; source: 'llm' | 'fallback' }>(
      '/api/labs/gnm/products/stickers/suggest-captions',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  deleteGnmStickerItem: (packId: string, itemId: string) =>
    requestJson<{ pack: GnmStickerPackRecord; deletedItemId: string }>(
      `/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/items/${encodeURIComponent(itemId)}`,
      {
        method: 'DELETE',
      }
    ),

  deleteGnmStickerPack: (packId: string) =>
    requestJson<{ ok: boolean; packId: string }>(
      `/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}`,
      {
        method: 'DELETE',
      }
    ),

  toggleGnmStickerItemFavorite: (packId: string, itemId: string, favorited?: boolean) =>
    requestJson<{ pack: GnmStickerPackRecord; item: GnmStickerItem }>(
      `/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/items/${encodeURIComponent(itemId)}/favorite`,
      {
        method: 'PATCH',
        body: JSON.stringify(favorited === undefined ? {} : { favorited }),
      }
    ),

  saveGnmStickerPackToPhotoShoot: (packId: string, personaId?: string) =>
    requestJson<{ shoot: IpPhotoShootEntity; pack: GnmStickerPackRecord }>(
      `/api/labs/gnm/products/stickers/${encodeURIComponent(packId)}/save-to-photoshoot`,
      {
        method: 'POST',
        body: JSON.stringify(personaId ? { personaId } : {}),
      }
    ),

  runGnmMirrorSession: (payload: {
    personaId?: string;
    selfieDataUrl?: string;
    subjectName?: string;
    category: GnmMirrorCategory;
    presetId?: string;
    customNote?: string;
  }) =>
    requestJson<{ session: GnmMirrorSessionRecord }>('/api/labs/gnm/products/mirror', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // ===== 本地 3D 离线资产中心（一键拉取 / 实时试渲） =====
  getGnmOfflineBakeStatus: () =>
    requestJson<GnmOfflineBakeStatusResponse>('/api/labs/gnm/offline/bake-status'),

  startGnmOfflineRigBake: (body?: { resume?: boolean; force?: boolean; baseUrl?: string }) =>
    requestJson<Partial<GnmOfflineBakeStatusResponse> & { job?: GnmOfflineBakeJob }>(
      '/api/labs/gnm/offline/bake-rig',
      {
        method: 'POST',
        body: JSON.stringify(body || {}),
      }
    ),

  startGnmOfflineMoldsBake: (body?: { resume?: boolean; force?: boolean; baseUrl?: string }) =>
    requestJson<Partial<GnmOfflineBakeStatusResponse> & { job?: GnmOfflineBakeJob }>(
      '/api/labs/gnm/offline/bake-molds',
      {
        method: 'POST',
        body: JSON.stringify(body || {}),
      }
    ),

  cancelGnmOfflineBake: (kind: 'rig' | 'molds') =>
    requestJson<
      Partial<GnmOfflineBakeStatusResponse> & { job?: GnmOfflineBakeJob; cancelled?: boolean }
    >('/api/labs/gnm/offline/bake-cancel', {
      method: 'POST',
      body: JSON.stringify({ kind }),
    }),

  renderGnmOfflinePreview: (body: {
    personaId?: string;
    yawDeg: number;
    pitchDeg: number;
    rollDeg: number;
    expressionPreset?: string;
    expressionIntensity?: number;
  }) =>
    requestJson<GnmOfflineRenderPreviewResponse>('/api/labs/gnm/offline/render-preview', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // ===== 开源 3D 实验室（Open 3D Lab）=====
  getGnmOpenLabMeta: (personaId?: string) =>
    requestJson<OpenLabRigMeta>(
      `/api/labs/gnm/open-lab/meta${personaId ? `?personaId=${encodeURIComponent(personaId)}` : ''}`
    ),

  getGnmOpenLabGlbUrl: (personaId?: string, download = false) => {
    const qs = new URLSearchParams();
    if (personaId) qs.set('personaId', personaId);
    if (download) qs.set('download', '1');
    const s = qs.toString();
    return `/api/labs/gnm/open-lab/rig.glb${s ? `?${s}` : ''}`;
  },

  exportGnmOpenLabControlNetPack: (body: {
    personaId?: string;
    yawDeg: number;
    pitchDeg: number;
    rollDeg: number;
    expressionWeights: Record<string, number>;
    width?: number;
    height?: number;
  }) =>
    requestJson<{ pack: OpenLabControlNetPackResult }>('/api/labs/gnm/open-lab/controlnet-pack', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  shootGnmOpenLabPose: (body: {
    personaId: string;
    yawDeg: number;
    pitchDeg: number;
    rollDeg: number;
    expressionWeights: Record<string, number>;
    sceneNote?: string;
    aspectRatio?: AspectRatio;
  }) =>
    requestJson<{ result: OpenLabShootResult }>('/api/labs/gnm/open-lab/shoot', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  directGnmOpenLabPoseWithAi: (body: { instruction: string; personaId?: string }) =>
    requestJson<{ directed: OpenLabAiPoseResult }>('/api/labs/gnm/open-lab/ai-pose', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // ===== LivePortrait 实时真人分身（Colab GPU WebSocket）=====
  getLivePortraitHealth: () =>
    requestJson<{ health: LivePortraitHealth }>('/api/labs/gnm/open-lab/liveportrait/health'),

  saveLivePortraitConfig: (baseUrl: string) =>
    requestJson<{ health: LivePortraitHealth }>('/api/labs/gnm/open-lab/liveportrait/config', {
      method: 'POST',
      body: JSON.stringify({ baseUrl }),
    }),

  prepareLivePortraitPersona: (personaId: string) =>
    requestJson<{ prepared: LivePortraitPrepareResult }>(
      '/api/labs/gnm/open-lab/liveportrait/prepare',
      {
        method: 'POST',
        body: JSON.stringify({ personaId }),
      }
    ),
};
