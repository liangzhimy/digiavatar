import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { loadEnvFile } from './env.js';
import {
  LOOKBOOK_PUBLIC_DIR,
  MEDIA_DIR,
  POSES_PUBLIC_DIR,
  PROJECT_ROOT,
  YOLIOKU_MEDIA_DIR,
} from './paths.js';
import {
  createPersonaEntity,
  getEffectiveSettings,
  loadStore,
  mutateStore,
} from './store.js';
import {
  computeBodyProfileSignature,
  normalizeBodyProfile,
} from './bodyProfile.js';
import {
  getCharacterStandardMeta,
  isFaceLockVariant,
  resolveSkillIdAlias,
} from './skills/characterStandard.js';
import {
  getPhotoLookbookCatalogForClient,
  getPoseLibraryCatalogForClient,
  getVisualStyleOverlayById,
  listPublicIpPlatformCards,
  listPublicPhotoRealismSkills,
  listPublicPhotoSceneTemplates,
  listPublicStageActionTemplates,
  listPublicVisualStylePresets,
} from './skills/skillRegistry.js';
import { expandPersonaFromBrief } from './agents/personaWriterAgent.js';
import { suggestIpStrategy } from './agents/ipStrategyAgent.js';
import {
  normalizeIpStrategy,
  resolvePersonaIpStrategy,
  validateIpStrategyCompliance,
} from './ip/ipStrategy.js';
import {
  applyPhotoShootQaFix,
  cancelPhotoShootGeneration,
  createAndGeneratePhotoShoot,
  deletePhotoCampaign,
  deletePhotoShoot,
  deletePhotoShootCandidate,
  generateAndSavePhotoCampaigns,
  getPhotoShootById,
  listPhotoCampaigns,
  listPhotoShoots,
  adjustPhotoShootCandidateExpression,
  normalizePhotoBatchCount,
  normalizePhotoExpressionTweakPreset,
  PhotoShootInputError,
  PhotoShootTimeoutError,
  previewPhotoIdeaShots,
  recoverOrphanGeneratingPhotoShoots,
  refinePhotoShootCandidateRealism,
  retryPhotoShootCandidateQa,
  startBatchCampaignShoots,
  startPhotoShootBackgroundJob,
  updatePhotoShoot,
  updatePhotoShootCandidate,
  type BatchCampaignShootRequestItem,
} from './ip/photoShootService.js';
import {
  analyzeReferenceImageDna,
  deletePhotoReference,
  importReferenceImageFromUrl,
  listPhotoReferences,
  savePhotoReference,
  searchWebLookbookPhotos,
} from './ip/photoReferenceService.js';
import {
  findSimilarRealPhotosByImage,
  getDailyPhotoPicksForPersona,
  getPhotoFeedChannelsForPersona,
  proxyFeedImage,
  ProxyFeedImageError,
  searchRealPhotoFeed,
} from './ip/realPhotoFeedService.js';
import {
  COLAB_REFINER_OFFLINE_MESSAGE,
  ColabRefinerUnavailableError,
  isColabConnectionError,
  normalizePhotoRealismRefinerStrength,
  probeComfyPhotoRefinerStatus,
} from './providers/comfyPhotoRefiner.js';
import {
  createIpPostFromPhotoShoot,
  createPlannedIpPost,
  deleteIpPost,
  generateIpPostSlideImages,
  getIpPostById,
  listIpPosts,
  markIpPostSlidesGenerating,
  resolveTargetSlidesForGeneration,
  updateIpPost,
} from './ip/ipPostService.js';
import {
  buildIpAssetHub,
  formatPostPublishCopyText,
} from './ip/assetHubService.js';
import {
  chatAndPlanRefine,
  generateVariantDirectly,
} from './refine/refineService.js';
import {
  deleteVariantCandidate,
  isUploadedCandidate,
} from './refine/variantCandidates.js';
import { saveDataUrlToMedia } from './providers/imageProvider.js';
import {
  ensureYoliokuImageCached,
  queryYoliokuCatalog,
} from './yolioku/yoliokuService.js';
import {
  BILLING_SKUS,
  VIDEO_CREDIT_COST_BY_RESOLUTION,
  billingService,
  getAdminPassword,
  parseCookieHeader,
  signToken,
  verifyToken,
  type BillingSkuId,
  type BillingUser,
} from './billing/billingStore.js';
import {
  commitVideoCandidate,
  createContinuationClip,
  createVideoClip,
  deleteVideoCandidate,
  deleteVideoClip,
  getVideoClipById,
  listVideoClips,
  MAX_VIDEO_REFERENCE_SLOTS,
  planOrRefineVideoClip,
  replaceVideoReferenceSlotAt,
  startVideoClipGeneration,
  updateVideoClip,
} from './video/videoWorkbenchService.js';
import {
  addAvatarStageClip,
  addAvatarStageScene,
  addClipFromStageTemplate,
  cloneAvatarStageToPersona,
  createAvatarStage,
  deleteAvatarStage,
  deleteAvatarStageClip,
  deleteAvatarStageScene,
  dispatchAvatarStageCommand,
  ensureDemoAnchorsForStage,
  exportAvatarStageSequence,
  generateSceneAnchorImage,
  getAvatarStageById,
  listAvatarStages,
  planAvatarStageClip,
  recoverOrphanAvatarStageJobs,
  resolveSeamlessPlaybackPlan,
  selectAvatarStageClipCandidate,
  startAvatarStageClipGeneration,
  subscribeAvatarStageCommands,
  synthesizeDemoClipForStage,
  updateAvatarStage,
  updateAvatarStageClip,
  updateAvatarStageScene,
} from './video/avatarStageService.js';
import { registerAvatarStageLiveRoutes } from './video/stageLiveHub.js';
import { registerAvatarStageProductionRoutes } from './video/stageBatchQueue.js';
import { registerOperationRoutes } from './operation/routes.js';
import { registerGnmLabRoutes } from './gnmLab/gnmLabRoutes.js';
import { maybeTriggerSilentIdentityPackPrebuild } from './gnmLab/gnmIdentityPackService.js';
import { getOperationDb } from './operation/db.js';
import { recoverOperationsAfterRestart } from './operation/scheduler.js';
import { buildDeterministicUgcMeta } from './billing/ugcAttribution.js';
import type {
  AspectRatio,
  AvatarStageClipKind,
  AvatarStageEntity,
  CharacterRefinePart,
  CharacterStandardId,
  IpAssetKind,
  IpPhotoShootEntity,
  IpPostEntity,
  PersonaEntity,
  PersonaProfile,
  PersonaVariant,
  PhotoReferenceFusionMode,
  PhotoReferenceSourceType,
  PhotoShootDirectorStrategy,
  StageFramingPreset,
  VideoAspectRatio,
  VideoClipEntity,
  VideoReferenceSlot,
  VideoResolution,
  VisionQaReview,
} from './types.js';

loadEnvFile();

const app = express();
app.use(cors());
app.use(express.json({ limit: '35mb' }));

// ==================== 用户会话 & 独立管理员鉴权 ====================
const USER_COOKIE_NAME = 'musea_user_session';
const ADMIN_COOKIE_NAME = 'musea_admin_session';

function getRequestUser(req: express.Request): BillingUser {
  const cookies = parseCookieHeader(req.headers.cookie);
  const verified = verifyToken(cookies[USER_COOKIE_NAME]);
  if (verified && verified.startsWith('user:')) {
    const uid = verified.slice(5);
    return billingService.getOrDefaultUser(uid);
  }
  return billingService.getOrDefaultUser(null);
}

function sanitizeUserForClient(user: BillingUser) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    tier: user.tier,
    expiresAt: user.expiresAt,
    creditsRemaining: user.creditsRemaining,
    totalCreditsUsed: user.totalCreditsUsed,
    usedFirstMonthPromo: user.usedFirstMonthPromo,
    agreedCopyrightAt: user.agreedCopyrightAt,
  };
}

function isAdminAuthenticated(req: express.Request): boolean {
  const cookies = parseCookieHeader(req.headers.cookie);
  const headerToken = typeof req.headers['x-admin-token'] === 'string' ? req.headers['x-admin-token'] : '';
  const candidate = headerToken || cookies[ADMIN_COOKIE_NAME];
  const verified = verifyToken(candidate);
  return Boolean(verified && verified.startsWith('admin:'));
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!isAdminAuthenticated(req)) {
    res.status(401).json({ error: '需要管理员权限，请先登录后台' });
    return;
  }
  next();
}

// 静态本地媒体服务
app.use('/media', express.static(MEDIA_DIR, { maxAge: '7d' }));
app.use('/yolioku-media', express.static(YOLIOKU_MEDIA_DIR, { maxAge: '30d' }));
app.use('/lookbook', express.static(LOOKBOOK_PUBLIC_DIR, { maxAge: '30d' }));
app.use('/poses', express.static(POSES_PUBLIC_DIR, { maxAge: '30d' }));

/**
 * 面向前端用户的严格脱敏投影：
 * 彻底剥离内部提示词原文、Skill ID、Overlay 名称、模型名与审图细则路径，确保系统核心资产零泄露。
 */
export function sanitizePersonaForClient(persona: PersonaEntity) {
  return {
    id: persona.id,
    name: persona.name,
    tagline: persona.tagline,
    roleBadge: persona.roleBadge,
    coverImageUrl: persona.coverImageUrl,
    faceLockVariantId: persona.faceLockVariantId,
    profile: persona.profile,
    starred: persona.starred,
    createdAt: persona.createdAt,
    updatedAt: persona.updatedAt,
    variants: persona.variants.map((v) => ({
      id: v.id,
      personaId: v.personaId,
      name: v.name,
      variantLabel: v.variantLabel,
      isFaceLockMaster: v.isFaceLockMaster,
      characterStandard: v.characterStandard,
      aspectRatio: v.aspectRatio,
      viewSpec: v.viewSpec,
      committedImageUrl: v.committedImageUrl,
      committedCandidateId: v.committedCandidateId,
      generationStatus: v.generationStatus,
      generationError: v.generationError,
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
      candidates: v.candidates.map((c) => ({
        id: c.id,
        imageUrl: c.imageUrl,
        aspectRatio: c.aspectRatio,
        source: isUploadedCandidate(c) ? ('upload' as const) : ('generated' as const),
        createdAt: c.createdAt,
        qaReview: c.qaReview
          ? {
              status: c.qaReview.status,
              summary: c.qaReview.summary,
              issues: c.qaReview.issues,
              hasAutoFix: Boolean(c.qaReview.suggestedFixPrompt),
              checkedAt: c.qaReview.checkedAt,
            }
          : undefined,
      })),
    })),
  };
}

/**
 * 面向前端用户的视频工作台严格脱敏投影：
 * 彻底剥离内部工程提示词（enginePrompt）、Skill ID、内容哈希、底层视频引擎与模型名称。
 */
export function sanitizeVideoClipForClient(clip: VideoClipEntity) {
  return {
    id: clip.id,
    title: clip.title,
    synopsis: clip.synopsis,
    primaryPersonaId: clip.primaryPersonaId,
    referencedPersonaIds: clip.referencedPersonaIds,
    visualStyle: clip.visualStyle,
    aspectRatio: clip.aspectRatio,
    durationSec: clip.durationSec,
    resolution: clip.resolution,
    referenceSlots: clip.referenceSlots,
    storyBeats: clip.storyBeats,
    directorSummary: clip.directorSummary,
    hasPlannedScript: Boolean((clip.enginePrompt || '').trim()),
    continueFromClipId: clip.continueFromClipId,
    continueFromFrameUrl: clip.continueFromFrameUrl,
    committedCandidateId: clip.committedCandidateId,
    committedVideoUrl: clip.committedVideoUrl,
    generationStatus: clip.generationStatus,
    generationProgressStage: clip.generationProgressStage,
    generationError: clip.generationError,
    directorMessages: clip.directorMessages,
    createdAt: clip.createdAt,
    updatedAt: clip.updatedAt,
    candidates: clip.candidates.map((c) => ({
      id: c.id,
      videoUrl: c.videoUrl,
      coverImageUrl: c.coverImageUrl,
      storyBeats: c.storyBeats,
      durationSec: c.durationSec,
      aspectRatio: c.aspectRatio,
      resolution: c.resolution,
      createdAt: c.createdAt,
    })),
  };
}

function sanitizeSafeQaText(raw: string | undefined, fallback = ''): string {
  const cleaned = (raw || '')
    .replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/g, '[image]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, '[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || fallback).slice(0, 220);
}

const QA_ERROR_FALLBACK_SUMMARY: Record<string, string> = {
  qa_invalid_output: '视觉质检输出格式异常，质检未完成，可点击重新质检',
  qa_timeout: '视觉质检响应超时，原图已保留，可稍后点击重新质检',
  qa_provider_unavailable: '视觉质检通道暂不可用，原图已保留，可稍后点击重新质检',
  qa_channel_unsupported: '当前文本通道不支持视觉审图，质检未完成',
  qa_image_unreadable: '未能读取待检原图，质检未完成，可点击重新质检',
  qa_reference_missing: '部分参考图读取失败，已中止核验，请确认原图后重试质检',
  qa_unknown: '视觉质检未能完成，原图已保留，可点击重新质检',
};

export function sanitizeVisionQaForClient(qa?: VisionQaReview) {
  if (!qa) return undefined;
  const fallbackSummary =
    qa.status === 'error'
      ? QA_ERROR_FALLBACK_SUMMARY[qa.errorCode || 'qa_unknown'] || QA_ERROR_FALLBACK_SUMMARY.qa_unknown
      : qa.status === 'pass'
        ? '场景写真质检通过'
        : qa.status === 'pending'
          ? '正在后台执行视觉质检，原图已可直接使用…'
          : '发现可优化的细节，建议查看后决定是否重修';

  const hasAutoFix = qa.status === 'warning' && Boolean(qa.suggestedFixPrompt?.trim());
  const retryable =
    qa.status === 'pending'
      ? false
      : qa.status === 'error'
        ? qa.retryable !== false
        : true;
  const actionHint: 'retry_qa' | 'apply_fix' | 'none' =
    qa.status === 'error'
      ? retryable
        ? 'retry_qa'
        : 'none'
      : hasAutoFix
        ? 'apply_fix'
        : 'none';

  return {
    status: qa.status,
    summary: sanitizeSafeQaText(qa.summary, fallbackSummary),
    issues: (qa.issues || []).map((iss) => ({
      category: sanitizeSafeQaText(iss.category, '画面细节'),
      severity: iss.severity,
      description: sanitizeSafeQaText(iss.description),
      fixHint: sanitizeSafeQaText(iss.fixHint),
      region: iss.region ? sanitizeSafeQaText(iss.region) : undefined,
      evidence: iss.evidence ? sanitizeSafeQaText(iss.evidence) : undefined,
      targetFix: iss.targetFix ? sanitizeSafeQaText(iss.targetFix) : undefined,
    })),
    dimensions: qa.dimensions?.map((d) => ({
      dimension: d.dimension,
      status: d.status,
      summary: sanitizeSafeQaText(d.summary),
    })),
    hasAutoFix,
    errorCode: qa.status === 'error' ? qa.errorCode || 'qa_unknown' : undefined,
    retryable,
    actionHint,
    checkedAt: qa.checkedAt,
  };
}

/**
 * 面向前端用户的场景写真严格脱敏投影：
 * 彻底剥离摄影导演提示词（directorPrompt）、结构化计划、生图诊断、内容哈希签名、模型名与审图细则路径。
 */
export function sanitizePhotoShootForClient(shoot: IpPhotoShootEntity) {
  return {
    id: shoot.id,
    personaId: shoot.personaId,
    personaName: shoot.personaName,
    title: shoot.title,
    sceneId: shoot.sceneId,
    sceneName: shoot.sceneName,
    campaignId: shoot.campaignId,
    platformId: shoot.platformId,
    platformName: shoot.platformName,
    aspectRatio: shoot.aspectRatio,
    outfitVariantId: shoot.outfitVariantId,
    outfitNote: shoot.outfitNote,
    customPromptNote: shoot.customPromptNote,
    productImageUrl: shoot.productImageUrl,
    productName: shoot.productName,
    poseRefId: shoot.poseRefId,
    poseRefImageUrl: shoot.poseRefImageUrl,
    poseRefTitle: shoot.poseRefTitle,
    styleReferenceImageUrl: shoot.styleReferenceImageUrl,
    extraStyleReferenceUrls: shoot.extraStyleReferenceUrls,
    styleReferenceMode: shoot.styleReferenceMode,
    styleReferenceSummary: shoot.styleReferenceSummary,
    storylineMode: shoot.storylineMode,
    visualStyle: shoot.visualStyle,
    realismSkillId: shoot.realismSkillId,
    realismSkillName: shoot.realismSkillName,
    effectiveFinishMode: shoot.effectiveFinishMode,
    colabRefinerStrength: shoot.colabRefinerStrength,
    useGnm3dGuidance: shoot.useGnm3dGuidance,
    candidStoryMode: shoot.candidStoryMode,
    gnmGuidanceApplied: shoot.gnmGuidanceApplied,
    gnmPoseStealApplied: shoot.gnmPoseStealApplied,
    poseDiversityQa: shoot.poseDiversityQa,
    directorSummary: shoot.directorSummary,
    plannedShotCount: shoot.plannedShotCount,
    completedShotCount: shoot.completedShotCount,
    failedShotCount: shoot.failedShotCount,
    plannedShots: shoot.plannedShots,
    selectedCandidateId: shoot.selectedCandidateId,
    starred: shoot.starred,
    generationStatus: shoot.generationStatus,
    generationError: shoot.generationError,
    createdAt: shoot.createdAt,
    updatedAt: shoot.updatedAt,
    candidates: shoot.candidates.map((c) => ({
      id: c.id,
      imageUrl: c.imageUrl,
      aspectRatio: c.aspectRatio,
      shotTitle: c.shotTitle,
      shotType: c.shotType,
      sceneDetail: c.sceneDetail,
      editScope: c.editScope,
      parentCandidateId: c.parentCandidateId,
      angleIntent: c.angleIntent,
      expressionTweakPreset: c.expressionTweakPreset,
      gnm3dPoseSummary: c.gnm3dPoseSummary,
      realismRefiner: c.realismRefiner,
      favorite: c.favorite,
      createdAt: c.createdAt,
      qaReview: sanitizeVisionQaForClient(c.qaReview),
    })),
  };
}

/**
 * 面向前端用户的爆款图文严格脱敏投影：
 * 彻底剥离内部摄影提示词（imagePrompt）与内容哈希签名。
 */
export function sanitizeIpPostForClient(post: IpPostEntity) {
  return {
    id: post.id,
    personaId: post.personaId,
    personaName: post.personaName,
    platformId: post.platformId,
    platformName: post.platformName,
    aspectRatio: post.aspectRatio,
    topic: post.topic,
    title: post.title,
    titleOptions: post.titleOptions,
    body: post.body,
    hashtags: post.hashtags,
    spokenScript: post.spokenScript,
    visualStyle: post.visualStyle,
    realismSkillId: post.realismSkillId,
    realismSkillName: post.realismSkillName,
    starred: post.starred,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
    slides: post.slides.map((sl) => ({
      id: sl.id,
      index: sl.index,
      role: sl.role,
      sceneId: sl.sceneId,
      visualBrief: sl.visualBrief,
      imageUrl: sl.imageUrl,
      generationStatus: sl.generationStatus,
      generationError: sl.generationError,
      qaReview: sanitizeVisionQaForClient(sl.qaReview),
      overlayTemplate: sl.overlayTemplate,
      overlayTheme: sl.overlayTheme,
      overlayPosition: sl.overlayPosition,
      overlayBadge: sl.overlayBadge,
      overlayHeadline: sl.overlayHeadline,
      overlaySubline: sl.overlaySubline,
      overlayFontScale: sl.overlayFontScale,
    })),
  };
}

/**
 * 面向前端用户的数字主播台严格脱敏投影：
 * 彻底剥离内部工程提示词（enginePrompt）、Skill ID、内容哈希、底层视频引擎与模型名称。
 */
export function sanitizeAvatarStageForClient(stage: AvatarStageEntity) {
  return {
    id: stage.id,
    name: stage.name,
    personaId: stage.personaId,
    personaName: stage.personaName,
    voiceDescriptor: stage.voiceDescriptor,
    webhookToken: stage.webhookToken,
    voiceSampleUrl: stage.voiceSampleUrl,
    voiceSampleName: stage.voiceSampleName,
    voiceCloneProvider: stage.voiceCloneProvider,
    voiceCloneId: stage.voiceCloneId,
    aspectRatio: stage.aspectRatio,
    resolution: stage.resolution,
    visualStyle: stage.visualStyle,
    defaultSceneId: stage.defaultSceneId,
    scenes: stage.scenes.map((sc) => ({
      id: sc.id,
      name: sc.name,
      description: sc.description,
      framingPreset: sc.framingPreset || 'desk-half',
      backgroundRefUrl: sc.backgroundRefUrl,
      anchorImageUrl: sc.anchorImageUrl,
      anchorSource: sc.anchorSource,
      anchorStatus: sc.anchorStatus,
      anchorError: sc.anchorError,
      qaReview: sanitizeVisionQaForClient(sc.qaReview),
      createdAt: sc.createdAt,
      updatedAt: sc.updatedAt,
    })),
    clips: stage.clips.map((c) => ({
      id: c.id,
      kind: c.kind,
      title: c.title,
      commandKey: c.commandKey,
      commandLabel: c.commandLabel,
      sceneId: c.sceneId,
      targetSceneId: c.targetSceneId,
      durationSec: c.durationSec,
      resolution: c.resolution,
      synopsis: c.synopsis,
      speechScript: c.speechScript,
      extraProductImageUrl: c.extraProductImageUrl,
      strictFirstLastFrame: c.strictFirstLastFrame,
      autoPolishEdges: c.autoPolishEdges,
      storyBeats: c.storyBeats,
      directorSummary: c.directorSummary,
      hasPlannedScript: Boolean((c.enginePrompt || '').trim()),
      videoUrl: c.videoUrl,
      coverImageUrl: c.coverImageUrl,
      seamReport: c.seamReport,
      selectedCandidateId: c.selectedCandidateId,
      qaReview: sanitizeVisionQaForClient(c.qaReview),
      candidates: (c.candidates || []).map((cand) => ({
        id: cand.id,
        videoUrl: cand.videoUrl,
        coverImageUrl: cand.coverImageUrl,
        durationSec: cand.durationSec,
        resolution: cand.resolution,
        seamReport: cand.seamReport,
        qaReview: sanitizeVisionQaForClient(cand.qaReview),
        createdAt: cand.createdAt,
        isDemo: cand.isDemo,
      })),
      generationStatus: c.generationStatus,
      generationProgressStage: c.generationProgressStage,
      generationError: c.generationError,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    })),
    exports: (stage.exports || []).map((e) => ({
      id: e.id,
      title: e.title,
      clipIds: e.clipIds,
      videoUrl: e.videoUrl,
      durationSec: e.durationSec,
      transitionMode: e.transitionMode,
      subtitleUrl: e.subtitleUrl,
      hasBurnedSubtitles: e.hasBurnedSubtitles,
      bgmTitle: e.bgmTitle,
      resolutionLabel: e.resolutionLabel,
      createdAt: e.createdAt,
    })),
    createdAt: stage.createdAt,
    updatedAt: stage.updatedAt,
  };
}

function sanitizeCatalogItemForClient(item: {
  id: string;
  part: CharacterRefinePart;
  title: string;
  categoryLabel: string;
  tags: string[];
  thumbUrl?: string;
  fullImageUrl?: string;
  uploaderName?: string;
  uploadedAtLabel?: string;
  usageCount?: number;
  originBadge?: '用户分享' | '我的上传';
  visibility?: 'public' | 'private';
  isOwner?: boolean;
}) {
  const fallbackUgc = buildDeterministicUgcMeta(item.id, item.part);
  return {
    id: item.id,
    part: item.part,
    title: item.title,
    categoryLabel: item.categoryLabel,
    tags: item.tags,
    thumbUrl: item.thumbUrl,
    fullImageUrl: item.fullImageUrl,
    uploaderName: item.uploaderName || fallbackUgc.uploaderName,
    uploadedAtLabel: item.uploadedAtLabel || fallbackUgc.uploadedAtLabel,
    usageCount: typeof item.usageCount === 'number' ? item.usageCount : fallbackUgc.usageCount,
    originBadge: item.originBadge || fallbackUgc.originBadge,
    visibility: item.visibility || fallbackUgc.visibility,
    isOwner: Boolean(item.isOwner),
  };
}

// ==================== 健康检查（仅返回最简状态） ====================
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    product: 'Musea',
  });
});

// ==================== 画面风格选项目录（仅返回脱敏公开信息，零提示词/文件路径泄露） ====================
app.get('/api/visual-styles', (_req, res) => {
  res.json({
    styles: listPublicVisualStylePresets(),
  });
});

// ==================== 个人 IP 平台定位卡目录（热插拔 .md · 仅返回脱敏元数据） ====================
app.get('/api/ip-platforms', (_req, res) => {
  res.json({
    platforms: listPublicIpPlatformCards(),
  });
});

// ==================== 场景写真工坊 API（Agent 视觉运营企划 + 多镜裂变并发出图 + 异步 QA 黄牌） ====================
app.get('/api/photo-scenes', (_req, res) => {
  res.json({
    scenes: listPublicPhotoSceneTemplates(),
  });
});

// ==================== 实拍灵感图墙 + 全网实拍搜索 + 个人参考图灵感夹 + 0 消耗 DNA 预览 ====================
app.get('/api/photo-lookbook', (req, res) => {
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;
  res.json({
    items: getPhotoLookbookCatalogForClient({ category }),
  });
});

// ==================== 版权自有热插拔姿势库 API ====================
app.get('/api/poses', (req, res) => {
  const category = typeof req.query.category === 'string' ? req.query.category : undefined;
  const framing = typeof req.query.framing === 'string' ? req.query.framing : undefined;
  const scope = typeof req.query.scope === 'string' ? req.query.scope : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q : undefined;
  res.json(getPoseLibraryCatalogForClient({ category, framing, scope, q }));
});

app.get('/api/photo-lookbook/web-search', async (req, res) => {
  const query = typeof req.query.q === 'string' ? req.query.q : '';
  const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
  try {
    const result = await searchWebLookbookPhotos({
      query,
      limit: Number.isFinite(rawLimit) ? rawLimit : 12,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : '搜索全网实拍灵感图失败',
    });
  }
});

// ==================== 场景写真工坊 V3：全网现代真人实拍图流 + 动态场景频道 + 防盗链代理 ====================
app.get('/api/photo-feed/channels', (req, res) => {
  const personaId = typeof req.query.personaId === 'string' ? req.query.personaId.trim() : '';
  const persona = personaId
    ? loadStore().personas.find((p) => p.id === personaId) || null
    : null;
  res.json(getPhotoFeedChannelsForPersona(persona));
});

app.get('/api/photo-feed/daily-picks', async (req, res) => {
  const personaId = typeof req.query.personaId === 'string' ? req.query.personaId.trim() : '';
  const persona = personaId
    ? loadStore().personas.find((p) => p.id === personaId) || null
    : null;
  try {
    const result = await getDailyPhotoPicksForPersona(persona);
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : '获取今日灵感精选失败',
    });
  }
});

app.post('/api/photo-feed/similar-by-image', async (req, res) => {
  const body = req.body || {};
  const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
  if (!imageUrl) {
    res.status(400).json({ error: '缺少 imageUrl 参数' });
    return;
  }
  const fallbackUrl =
    typeof body.fallbackUrl === 'string' ? body.fallbackUrl.trim() || undefined : undefined;
  const fallbackImageUrl =
    typeof body.fallbackImageUrl === 'string'
      ? body.fallbackImageUrl.trim() || undefined
      : undefined;
  const fallbackUrls = Array.isArray(body.fallbackUrls)
    ? body.fallbackUrls
        .map((u: unknown) => (typeof u === 'string' ? u.trim() : ''))
        .filter(Boolean)
    : undefined;
  const personaId = typeof body.personaId === 'string' ? body.personaId.trim() : '';
  const rawLimit = typeof body.limit === 'number' ? body.limit : Number(body.limit);
  const persona = personaId
    ? loadStore().personas.find((p) => p.id === personaId) || null
    : null;
  try {
    const result = await findSimilarRealPhotosByImage({
      imageUrl,
      fallbackImageUrl,
      fallbackUrl,
      fallbackUrls,
      persona,
      limit: Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 24,
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '以图反搜全网同类真拍失败';
    const isClientError = /缺少|无效的图片链接|安全拦截|非安全协议/.test(msg);
    res.status(isClientError ? 400 : 500).json({ error: msg });
  }
});

app.get('/api/photo-feed/search', async (req, res) => {
  const personaId = typeof req.query.personaId === 'string' ? req.query.personaId.trim() : '';
  const channelId = typeof req.query.channelId === 'string' ? req.query.channelId.trim() : undefined;
  const topicId = typeof req.query.topicId === 'string' ? req.query.topicId.trim() : undefined;
  const query = typeof req.query.q === 'string' ? req.query.q : undefined;
  const rawPage = typeof req.query.page === 'string' ? Number(req.query.page) : undefined;
  const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;
  const persona = personaId
    ? loadStore().personas.find((p) => p.id === personaId) || null
    : null;
  try {
    const result = await searchRealPhotoFeed({
      persona,
      channelId,
      topicId,
      query,
      page: Number.isFinite(rawPage) ? rawPage : 1,
      limit: Number.isFinite(rawLimit) ? rawLimit : 24,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : '检索现代真人实拍图流失败',
    });
  }
});

app.get('/api/photo-feed/proxy-image', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    res.status(400).json({ error: '缺少图片 url 参数' });
    return;
  }
  const rawW = typeof req.query.w === 'string' ? Number(req.query.w) : undefined;
  try {
    const proxied = await proxyFeedImage(rawUrl, {
      maxWidth: Number.isFinite(rawW) ? rawW : undefined,
    });
    res.setHeader('Content-Type', proxied.contentType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(proxied.buffer);
  } catch (err) {
    const status = err instanceof ProxyFeedImageError ? err.statusCode : 502;
    res.status(status).json({
      error: err instanceof Error ? err.message : '代理图片拉取失败',
    });
  }
});

app.get('/api/photo-references', (_req, res) => {
  res.json({
    references: listPhotoReferences(),
  });
});

app.post('/api/photo-references', async (req, res) => {
  const body = req.body || {};
  try {
    const reference = await savePhotoReference({
      title: typeof body.title === 'string' ? body.title : undefined,
      imageUrl: String(body.imageUrl || '').trim(),
      fallbackUrl: typeof body.fallbackUrl === 'string' ? body.fallbackUrl.trim() || undefined : undefined,
      fallbackUrls: Array.isArray(body.fallbackUrls)
        ? body.fallbackUrls.filter((u: unknown): u is string => typeof u === 'string' && Boolean(u.trim()))
        : undefined,
      sourceType:
        typeof body.sourceType === 'string'
          ? (body.sourceType as PhotoReferenceSourceType)
          : undefined,
      sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl : undefined,
      sourceCredit: typeof body.sourceCredit === 'string' ? body.sourceCredit : undefined,
      category: typeof body.category === 'string' ? body.category : undefined,
      tags: Array.isArray(body.tags) ? body.tags.map((t: unknown) => String(t)) : undefined,
      dna: body.dna && typeof body.dna === 'object' ? body.dna : undefined,
    });
    res.status(201).json({ reference });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : '收藏参考图失败',
    });
  }
});

app.post('/api/photo-references/import-url', async (req, res) => {
  const body = req.body || {};
  try {
    const out = await importReferenceImageFromUrl({
      url: String(body.url || '').trim(),
      fallbackUrl:
        typeof body.fallbackUrl === 'string' ? body.fallbackUrl.trim() || undefined : undefined,
      fallbackUrls: Array.isArray(body.fallbackUrls)
        ? body.fallbackUrls
            .map((u: unknown) => (typeof u === 'string' ? u.trim() : ''))
            .filter(Boolean)
        : undefined,
      title: typeof body.title === 'string' ? body.title : undefined,
      saveToCollection: body.saveToCollection === true,
      sourceType:
        typeof body.sourceType === 'string'
          ? (body.sourceType as PhotoReferenceSourceType)
          : 'url',
      sourceCredit: typeof body.sourceCredit === 'string' ? body.sourceCredit : undefined,
      category: typeof body.category === 'string' ? body.category : undefined,
      tags: Array.isArray(body.tags) ? body.tags.map((t: unknown) => String(t)) : undefined,
    });
    res.status(201).json(out);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : '从链接导入参考图失败',
    });
  }
});

app.post('/api/photo-references/analyze-dna', async (req, res) => {
  const body = req.body || {};
  try {
    const out = await analyzeReferenceImageDna({
      imageUrl: String(body.imageUrl || '').trim(),
      fallbackUrl: typeof body.fallbackUrl === 'string' ? body.fallbackUrl.trim() || undefined : undefined,
      fallbackUrls: Array.isArray(body.fallbackUrls)
        ? body.fallbackUrls.filter((u: unknown): u is string => typeof u === 'string' && Boolean(u.trim()))
        : undefined,
      settings: getEffectiveSettings(),
    });
    res.json(out);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : '解析参考图摄影基因失败',
    });
  }
});

app.delete('/api/photo-references/:id', (req, res) => {
  const ok = deletePhotoReference(req.params.id);
  if (!ok) {
    res.status(404).json({ error: '参考图收藏记录不存在' });
    return;
  }
  res.json({ ok: true });
});

// ==================== 去 AI 感摄影 Skill 目录（热插拔 .md · 仅返回脱敏元数据） ====================
app.get('/api/realism-skills', (_req, res) => {
  res.json({
    skills: listPublicPhotoRealismSkills(),
  });
});

app.get('/api/photo-campaigns', (req, res) => {
  const personaId = typeof req.query.personaId === 'string' ? req.query.personaId : undefined;
  const campaigns = listPhotoCampaigns(personaId);
  res.json({ campaigns });
});

app.post('/api/photo-campaigns/generate', async (req, res) => {
  const body = req.body || {};
  try {
    const out = await generateAndSavePhotoCampaigns({
      personaId: String(body.personaId || '').trim(),
      platformId: typeof body.platformId === 'string' ? body.platformId : undefined,
      directionHint: typeof body.directionHint === 'string' ? body.directionHint : undefined,
      campaignCount: typeof body.campaignCount === 'number' ? body.campaignCount : 5,
      shotsPerCampaign: typeof body.shotsPerCampaign === 'number' ? body.shotsPerCampaign : 4,
      replaceExisting: body.replaceExisting === true,
    });
    res.status(201).json(out);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '生成视觉运营企划失败' });
  }
});

app.delete('/api/photo-campaigns/:id', (req, res) => {
  const ok = deletePhotoCampaign(req.params.id);
  if (!ok) {
    res.status(404).json({ error: '拍摄企划不存在' });
    return;
  }
  res.json({ ok: true });
});

app.get('/api/photo-shoots/colab-refiner/status', async (req, res) => {
  const force = req.query.force === '1' || req.query.force === 'true';
  try {
    const status = await probeComfyPhotoRefinerStatus({ force });
    res.json({ status });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : '检测 Colab 精修算力状态失败',
    });
  }
});

app.post('/api/photo-shoots/preview-idea', async (req, res) => {
  const body = req.body || {};
  try {
    const preview = await previewPhotoIdeaShots({
      personaId: String(body.personaId || '').trim(),
      ideaBrief: String(body.ideaBrief || '').trim(),
      sceneId: typeof body.sceneId === 'string' ? body.sceneId : undefined,
      platformId: typeof body.platformId === 'string' ? body.platformId : undefined,
      aspectRatio: typeof body.aspectRatio === 'string' ? (body.aspectRatio as AspectRatio) : undefined,
      outfitNote: typeof body.outfitNote === 'string' ? body.outfitNote : undefined,
      shotCount: typeof body.shotCount === 'number' ? body.shotCount : 4,
      realismSkillId: typeof body.realismSkillId === 'string' ? body.realismSkillId : undefined,
      poseRefId: typeof body.poseRefId === 'string' ? body.poseRefId : undefined,
      poseRefImageUrl: typeof body.poseRefImageUrl === 'string' ? body.poseRefImageUrl : undefined,
      styleReferenceImageUrl:
        typeof body.styleReferenceImageUrl === 'string' ? body.styleReferenceImageUrl : undefined,
      styleReferenceFallbackUrl:
        typeof body.styleReferenceFallbackUrl === 'string'
          ? body.styleReferenceFallbackUrl
          : undefined,
      styleReferenceFallbackUrls: Array.isArray(body.styleReferenceFallbackUrls)
        ? body.styleReferenceFallbackUrls.filter(
            (u: unknown): u is string => typeof u === 'string' && Boolean(u.trim())
          )
        : undefined,
      extraStyleReferenceUrls: Array.isArray(body.extraStyleReferenceUrls)
        ? body.extraStyleReferenceUrls
            .filter((u: unknown): u is string => typeof u === 'string' && Boolean(u.trim()))
            .slice(0, 2)
        : undefined,
      styleReferenceMode:
        body.styleReferenceMode === 'close_vibe' || body.styleReferenceMode === 'original'
          ? (body.styleReferenceMode as PhotoReferenceFusionMode)
          : undefined,
      storylineMode: typeof body.storylineMode === 'boolean' ? body.storylineMode : undefined,
      useGnm3dGuidance:
        typeof body.useGnm3dGuidance === 'boolean' ? body.useGnm3dGuidance : undefined,
      candidStoryMode:
        typeof body.candidStoryMode === 'boolean' ? body.candidStoryMode : undefined,
    });
    res.json({ preview });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '拆解多镜头拍摄思路失败';
    if (
      err instanceof PhotoShootInputError ||
      /所选个人 IP 不存在|请输入一句拍摄想法|参考图读取失败|无效的图片链接|安全拦截|非安全协议/.test(
        msg
      )
    ) {
      res.status(400).json({ error: msg });
      return;
    }
    if (err instanceof PhotoShootTimeoutError) {
      res.status(504).json({ error: msg });
      return;
    }
    res.status(500).json({ error: msg });
  }
});

app.post('/api/photo-shoots/batch-campaigns', async (req, res) => {
  const user = getRequestUser(req);
  const body = req.body || {};
  const rawItems = Array.isArray(body.items)
    ? (body.items as BatchCampaignShootRequestItem[]).slice(0, 6)
    : [];
  if (rawItems.length === 0) {
    res.status(400).json({ error: '请至少勾选 1 套拍摄企划' });
    return;
  }

  // 预先精确计算总张数用于原子扣费
  const storeCampaigns = listPhotoCampaigns(String(body.personaId || '').trim());
  let plannedTotal = 0;
  for (const it of rawItems) {
    const matched = it.campaignId ? storeCampaigns.find((c) => c.id === it.campaignId) : undefined;
    const n =
      it.shotCount !== undefined
        ? normalizePhotoBatchCount(it.shotCount, 4)
        : Array.isArray(it.plannedShots) && it.plannedShots.length > 0
          ? normalizePhotoBatchCount(it.plannedShots.length, 4)
          : matched?.shots.length
            ? normalizePhotoBatchCount(matched.shots.length, 4)
            : 4;
    plannedTotal += n;
  }
  if (plannedTotal > 16) {
    res.status(400).json({
      error: `单次批量运营拍摄最多支持 16 张，当前共 ${plannedTotal} 张，请适当减少每套张数或分批执行`,
    });
    return;
  }

  const charge = billingService.consumeCredit(
    user.id,
    plannedTotal,
    `Agent 批量多场景运营写真（${rawItems.length} 组 · ${plannedTotal} 张）`
  );
  if (!charge.ok) {
    res.status(402).json({
      error: `当前生图次数不足（本次需 ${plannedTotal} 次），请兑换充值或适当减少勾选企划`,
      code: 'QUOTA_EXCEEDED',
    });
    return;
  }

  try {
    const { shoots, totalPlannedShots, completionPromise } = await startBatchCampaignShoots(
      {
        personaId: String(body.personaId || '').trim(),
        platformId: typeof body.platformId === 'string' ? body.platformId : undefined,
        outfitVariantId: typeof body.outfitVariantId === 'string' ? body.outfitVariantId : undefined,
        productImageUrl: typeof body.productImageUrl === 'string' ? body.productImageUrl : undefined,
        productName: typeof body.productName === 'string' ? body.productName : undefined,
        styleReferenceImageUrl:
          typeof body.styleReferenceImageUrl === 'string' ? body.styleReferenceImageUrl : undefined,
        styleReferenceMode:
          body.styleReferenceMode === 'close_vibe' || body.styleReferenceMode === 'original'
            ? (body.styleReferenceMode as PhotoReferenceFusionMode)
            : undefined,
        realismSkillId: typeof body.realismSkillId === 'string' ? body.realismSkillId : undefined,
        directorStrategy:
          body.directorStrategy === 'structured_plan' || body.directorStrategy === 'legacy'
            ? (body.directorStrategy as PhotoShootDirectorStrategy)
            : undefined,
        colabRefinerStrength:
          body.colabRefinerStrength !== undefined
            ? normalizePhotoRealismRefinerStrength(body.colabRefinerStrength, 'off')
            : undefined,
        useGnm3dGuidance:
          typeof body.useGnm3dGuidance === 'boolean' ? body.useGnm3dGuidance : undefined,
        items: rawItems,
      },
      {
        onFinished: ({ failedCount }) => {
          if (failedCount > 0) {
            billingService.refundCredit(
              user.id,
              failedCount,
              `批量运营写真部分出图失败退回 ${failedCount} 次`
            );
          }
        },
        onError: () => {
          billingService.refundCredit(user.id, plannedTotal, '批量运营写真任务异常自动退回');
        },
        onRefund: (count, reason) => {
          if (count > 0) {
            billingService.refundCredit(user.id, count, reason);
          }
        },
      }
    );
    if (totalPlannedShots < plannedTotal) {
      billingService.refundCredit(
        user.id,
        plannedTotal - totalPlannedShots,
        '批量运营写真实际张数差额退回'
      );
    }
    void completionPromise;
    res.status(202).json({
      shoots: shoots.map(sanitizePhotoShootForClient),
      totalPlannedShots,
      user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
    });
  } catch (err) {
    billingService.refundCredit(user.id, plannedTotal, '批量运营写真启动失败自动退回');
    res.status(500).json({
      error: err instanceof Error ? err.message : '批量运营写真启动失败',
      user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
    });
  }
});

app.get('/api/photo-shoots', (req, res) => {
  const personaId = typeof req.query.personaId === 'string' ? req.query.personaId : undefined;
  const shoots = listPhotoShoots(personaId).map(sanitizePhotoShootForClient);
  res.json({ shoots });
});

app.get('/api/photo-shoots/:id', (req, res) => {
  const shoot = getPhotoShootById(req.params.id);
  if (!shoot) {
    res.status(404).json({ error: '场景写真记录不存在' });
    return;
  }
  res.json({ shoot: sanitizePhotoShootForClient(shoot) });
});

app.post('/api/photo-shoots', async (req, res) => {
  const user = getRequestUser(req);
  const body = req.body || {};
  const plannedShots = Array.isArray(body.plannedShots) ? body.plannedShots : undefined;
  const candidStoryMode = body.candidStoryMode === true;
  const batchCount =
    body.batchCount !== undefined
      ? normalizePhotoBatchCount(body.batchCount, 4)
      : candidStoryMode
        ? 4
        : plannedShots && plannedShots.length > 0
          ? normalizePhotoBatchCount(plannedShots.length, 4)
          : 4;

  const charge = billingService.consumeCredit(user.id, batchCount, `场景写真拍摄（${batchCount} 张）`);
  if (!charge.ok) {
    res.status(402).json({
      error: '当前生图次数已用完，请使用兑换码充值或开通首月 1 折包月会员',
      code: 'QUOTA_EXCEEDED',
    });
    return;
  }

  try {
    const shootInput = {
      personaId: String(body.personaId || '').trim(),
      sceneId: typeof body.sceneId === 'string' ? body.sceneId : undefined,
      campaignId: typeof body.campaignId === 'string' ? body.campaignId : undefined,
      campaignTitle: typeof body.campaignTitle === 'string' ? body.campaignTitle : undefined,
      sceneSetting: typeof body.sceneSetting === 'string' ? body.sceneSetting : undefined,
      lightingMood: typeof body.lightingMood === 'string' ? body.lightingMood : undefined,
      platformId: typeof body.platformId === 'string' ? body.platformId : undefined,
      aspectRatio: typeof body.aspectRatio === 'string' ? (body.aspectRatio as AspectRatio) : undefined,
      outfitVariantId: typeof body.outfitVariantId === 'string' ? body.outfitVariantId : undefined,
      outfitNote: typeof body.outfitNote === 'string' ? body.outfitNote : undefined,
      customPromptNote: typeof body.customPromptNote === 'string' ? body.customPromptNote : undefined,
      plannedShots,
      productImageUrl: typeof body.productImageUrl === 'string' ? body.productImageUrl : undefined,
      productName: typeof body.productName === 'string' ? body.productName : undefined,
      poseRefId: typeof body.poseRefId === 'string' ? body.poseRefId : undefined,
      poseRefImageUrl: typeof body.poseRefImageUrl === 'string' ? body.poseRefImageUrl : undefined,
      styleReferenceImageUrl:
        typeof body.styleReferenceImageUrl === 'string' ? body.styleReferenceImageUrl : undefined,
      styleReferenceFallbackUrl:
        typeof body.styleReferenceFallbackUrl === 'string'
          ? body.styleReferenceFallbackUrl
          : undefined,
      styleReferenceFallbackUrls: Array.isArray(body.styleReferenceFallbackUrls)
        ? body.styleReferenceFallbackUrls.filter(
            (u: unknown): u is string => typeof u === 'string' && Boolean(u.trim())
          )
        : undefined,
      extraStyleReferenceUrls: Array.isArray(body.extraStyleReferenceUrls)
        ? body.extraStyleReferenceUrls
            .filter((u: unknown): u is string => typeof u === 'string' && Boolean(u.trim()))
            .slice(0, 2)
        : undefined,
      styleReferenceMode:
        body.styleReferenceMode === 'close_vibe' || body.styleReferenceMode === 'original'
          ? (body.styleReferenceMode as PhotoReferenceFusionMode)
          : undefined,
      storylineMode: typeof body.storylineMode === 'boolean' ? body.storylineMode : undefined,
      realismSkillId: typeof body.realismSkillId === 'string' ? body.realismSkillId : undefined,
      directorStrategy:
        body.directorStrategy === 'structured_plan' || body.directorStrategy === 'legacy'
          ? (body.directorStrategy as PhotoShootDirectorStrategy)
          : undefined,
      colabRefinerStrength:
        body.colabRefinerStrength !== undefined
          ? normalizePhotoRealismRefinerStrength(body.colabRefinerStrength, 'off')
          : undefined,
      useGnm3dGuidance:
        typeof body.useGnm3dGuidance === 'boolean' ? body.useGnm3dGuidance : undefined,
      candidStoryMode:
        typeof body.candidStoryMode === 'boolean' ? body.candidStoryMode : undefined,
      batchCount,
    };

    if (body.async === true) {
      const { shoot, completionPromise } = await startPhotoShootBackgroundJob(shootInput, {
        onFinished: ({ failedCount }) => {
          if (failedCount > 0) {
            billingService.refundCredit(
              user.id,
              failedCount,
              `场景写真部分出图失败退回 ${failedCount} 次`
            );
          }
        },
        onError: () => {
          billingService.refundCredit(user.id, batchCount, '场景写真后台拍摄失败自动退回');
        },
        onRefund: (count, reason) => {
          if (count > 0) {
            billingService.refundCredit(user.id, count, reason);
          }
        },
      });
      void completionPromise;
      res.status(202).json({
        shoot: sanitizePhotoShootForClient(shoot),
        executedCandidates: [],
        user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
      });
      return;
    }

    const result = await createAndGeneratePhotoShoot(shootInput);

    if (result.failedCount > 0) {
      billingService.refundCredit(
        user.id,
        result.failedCount,
        `场景写真部分出图失败退回 ${result.failedCount} 次`
      );
    }

    // 后台异步 QA（不阻塞首屏出图返回）
    void result.qaPromise;

    res.status(201).json({
      shoot: sanitizePhotoShootForClient(result.shoot),
      executedCandidates: result.executedCandidates.map((c) => ({
        id: c.id,
        imageUrl: c.imageUrl,
        aspectRatio: c.aspectRatio,
        createdAt: c.createdAt,
        qaReview: sanitizeVisionQaForClient(c.qaReview),
      })),
      user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
    });
  } catch (err) {
    billingService.refundCredit(user.id, batchCount, '场景写真拍摄失败自动退回');
    res.status(500).json({
      error: err instanceof Error ? err.message : '场景写真拍摄失败',
      user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
    });
  }
});

app.post('/api/photo-shoots/:id/candidates/:candId/qa-fix', async (req, res) => {
  const user = getRequestUser(req);
  const extraInstruction =
    typeof req.body?.extraInstruction === 'string' ? req.body.extraInstruction.trim() : undefined;
  const charge = billingService.consumeCredit(
    user.id,
    1,
    extraInstruction ? '场景写真暗房定向微调' : '场景写真质检一键重修'
  );
  if (!charge.ok) {
    res.status(402).json({
      error: '当前生图次数已用完，请使用兑换码充值或开通首月 1 折包月会员',
      code: 'QUOTA_EXCEEDED',
    });
    return;
  }
  try {
    const result = await applyPhotoShootQaFix({
      shootId: req.params.id,
      candidateId: req.params.candId,
      extraInstruction: extraInstruction || undefined,
    });
    void result.qaPromise;
    res.json({
      shoot: sanitizePhotoShootForClient(result.shoot),
      fixedCandidate: {
        id: result.fixedCandidate.id,
        imageUrl: result.fixedCandidate.imageUrl,
        aspectRatio: result.fixedCandidate.aspectRatio,
        shotTitle: result.fixedCandidate.shotTitle,
        shotType: result.fixedCandidate.shotType,
        sceneDetail: result.fixedCandidate.sceneDetail,
        editScope: result.fixedCandidate.editScope,
        parentCandidateId: result.fixedCandidate.parentCandidateId,
        createdAt: result.fixedCandidate.createdAt,
        qaReview: sanitizeVisionQaForClient(result.fixedCandidate.qaReview),
      },
      user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
    });
  } catch (err) {
    billingService.refundCredit(
      user.id,
      1,
      extraInstruction ? '场景写真暗房微调失败自动退回' : '场景写真质检重修失败自动退回'
    );
    res.status(500).json({
      error: err instanceof Error ? err.message : '质检重修失败',
      user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
    });
  }
});

// 仅重新执行单张写真的视觉质检（不扣费、不调用生图或重修、防重复并发触发）
app.post('/api/photo-shoots/:id/candidates/:candId/qa-retry', async (req, res) => {
  try {
    const result = await retryPhotoShootCandidateQa({
      shootId: req.params.id,
      candidateId: req.params.candId,
    });
    void result.qaPromise;
    res.json({
      shoot: sanitizePhotoShootForClient(result.shoot),
      candidate: {
        id: result.candidate.id,
        imageUrl: result.candidate.imageUrl,
        aspectRatio: result.candidate.aspectRatio,
        editScope: result.candidate.editScope,
        parentCandidateId: result.candidate.parentCandidateId,
        createdAt: result.candidate.createdAt,
        qaReview: sanitizeVisionQaForClient(result.candidate.qaReview),
      },
      deduped: result.deduped,
    });
  } catch (err) {
    res.status(404).json({
      error: err instanceof Error ? err.message : '重新质检启动失败',
    });
  }
});

app.post('/api/photo-shoots/:id/candidates/:candId/refine-realism', async (req, res) => {
  try {
    const rawStrength = normalizePhotoRealismRefinerStrength(req.body?.strength, 'standard');
    const strength = rawStrength === 'off' ? 'standard' : rawStrength;
    const result = await refinePhotoShootCandidateRealism({
      shootId: req.params.id,
      candidateId: req.params.candId,
      strength,
    });
    void result.qaPromise;
    res.json({
      shoot: sanitizePhotoShootForClient(result.shoot),
      refinedCandidate: {
        id: result.refinedCandidate.id,
        imageUrl: result.refinedCandidate.imageUrl,
        aspectRatio: result.refinedCandidate.aspectRatio,
        shotTitle: result.refinedCandidate.shotTitle,
        shotType: result.refinedCandidate.shotType,
        sceneDetail: result.refinedCandidate.sceneDetail,
        parentCandidateId: result.refinedCandidate.parentCandidateId,
        realismRefiner: result.refinedCandidate.realismRefiner,
        createdAt: result.refinedCandidate.createdAt,
        qaReview: sanitizeVisionQaForClient(result.refinedCandidate.qaReview),
      },
    });
  } catch (err) {
    if (err instanceof ColabRefinerUnavailableError || isColabConnectionError(err)) {
      res.status(503).json({
        error: COLAB_REFINER_OFFLINE_MESSAGE,
      });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Colab FLUX 实拍精修失败';
    if (/不存在/.test(msg)) {
      res.status(404).json({ error: msg });
      return;
    }
    res.status(500).json({
      error: msg,
    });
  }
});

// 成片后置「一键微调神态 / 转个头」（同时支持 /api/photo-shoots 与 /api/ip/photo-shoots 路径）
const handleAdjustPhotoExpression: express.RequestHandler = async (req, res) => {
  const shootId = String(req.params.shootId || req.params.id || '').trim();
  const candidateId = String(req.params.candidateId || req.params.candId || '').trim();
  const preset = normalizePhotoExpressionTweakPreset(req.body?.preset);
  if (!preset) {
    res.status(400).json({ error: '请选择有效的神态微调预设' });
    return;
  }

  const user = getRequestUser(req);
  const charge = billingService.consumeCredit(user.id, 1, '场景写真成片微调神态');
  if (!charge.ok) {
    res.status(402).json({
      error: '当前生图次数已用完，请使用兑换码充值或开通首月 1 折包月会员',
      code: 'QUOTA_EXCEEDED',
    });
    return;
  }

  try {
    const result = await adjustPhotoShootCandidateExpression({
      shootId,
      candidateId,
      preset,
    });
    void result.qaPromise;
    res.json({
      shoot: sanitizePhotoShootForClient(result.shoot),
      adjustedCandidate: {
        id: result.adjustedCandidate.id,
        imageUrl: result.adjustedCandidate.imageUrl,
        aspectRatio: result.adjustedCandidate.aspectRatio,
        shotTitle: result.adjustedCandidate.shotTitle,
        shotType: result.adjustedCandidate.shotType,
        sceneDetail: result.adjustedCandidate.sceneDetail,
        editScope: result.adjustedCandidate.editScope,
        parentCandidateId: result.adjustedCandidate.parentCandidateId,
        angleIntent: result.adjustedCandidate.angleIntent,
        expressionTweakPreset: result.adjustedCandidate.expressionTweakPreset,
        gnm3dPoseSummary: result.adjustedCandidate.gnm3dPoseSummary,
        createdAt: result.adjustedCandidate.createdAt,
        qaReview: sanitizeVisionQaForClient(result.adjustedCandidate.qaReview),
      },
      mode: result.mode,
      user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
    });
  } catch (err) {
    billingService.refundCredit(user.id, 1, '场景写真微调神态失败自动退回');
    res.status(500).json({
      error: err instanceof Error ? err.message : '成片微调神态失败',
      user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
    });
  }
};

app.post('/api/photo-shoots/:id/candidates/:candId/adjust-expression', handleAdjustPhotoExpression);
app.post(
  '/api/ip/photo-shoots/:shootId/candidates/:candidateId/adjust-expression',
  handleAdjustPhotoExpression
);

app.post('/api/photo-shoots/:id/cancel', (req, res) => {
  const user = getRequestUser(req);
  const result = cancelPhotoShootGeneration(req.params.id, {
    onRefund: (count, reason) => {
      if (count > 0) {
        billingService.refundCredit(user.id, count, reason);
      }
    },
  });
  if (!result) {
    res.status(404).json({ error: '场景写真记录不存在' });
    return;
  }
  res.json({
    shoot: sanitizePhotoShootForClient(result.shoot),
    cancelled: result.cancelled,
    refundedCredits: result.refundedCredits,
    user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
  });
});

app.patch('/api/photo-shoots/:id', (req, res) => {
  const body = req.body || {};
  const updated = updatePhotoShoot(req.params.id, {
    selectedCandidateId:
      typeof body.selectedCandidateId === 'string' ? body.selectedCandidateId : undefined,
    starred: typeof body.starred === 'boolean' ? body.starred : undefined,
    title: typeof body.title === 'string' ? body.title : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: '场景写真记录不存在' });
    return;
  }
  res.json({ shoot: sanitizePhotoShootForClient(updated) });
});

app.delete('/api/photo-shoots/:id', (req, res) => {
  const ok = deletePhotoShoot(req.params.id);
  if (!ok) {
    res.status(404).json({ error: '场景写真记录不存在' });
    return;
  }
  res.json({ ok: true });
});

app.patch('/api/photo-shoots/:id/candidates/:candId', (req, res) => {
  const body = req.body || {};
  const updated = updatePhotoShootCandidate(req.params.id, req.params.candId, {
    favorite: typeof body.favorite === 'boolean' ? body.favorite : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: '场景写真或候选图不存在' });
    return;
  }
  const sanitizedShoot = sanitizePhotoShootForClient(updated.shoot);
  const sanitizedCandidate = sanitizedShoot.candidates.find(
    (c) => c.id === updated.candidate.id
  );
  res.json({ shoot: sanitizedShoot, candidate: sanitizedCandidate });
});

app.delete('/api/photo-shoots/:id/candidates/:candId', (req, res) => {
  const updated = deletePhotoShootCandidate(req.params.id, req.params.candId);
  if (!updated) {
    res.status(404).json({ error: '场景写真记录不存在' });
    return;
  }
  res.json({ shoot: sanitizePhotoShootForClient(updated) });
});

// ==================== 爆款图文工坊 API（选题策划 + 并发配图 + 叠字编辑保存） ====================
app.get('/api/ip-posts', (req, res) => {
  const personaId = typeof req.query.personaId === 'string' ? req.query.personaId : undefined;
  const posts = listIpPosts(personaId).map(sanitizeIpPostForClient);
  res.json({ posts });
});

app.get('/api/ip-posts/:id', (req, res) => {
  const post = getIpPostById(req.params.id);
  if (!post) {
    res.status(404).json({ error: '图文笔记不存在' });
    return;
  }
  res.json({ post: sanitizeIpPostForClient(post) });
});

app.post('/api/ip-posts/plan', async (req, res) => {
  const body = req.body || {};
  try {
    const post = await createPlannedIpPost({
      personaId: String(body.personaId || '').trim(),
      platformId: typeof body.platformId === 'string' ? body.platformId : undefined,
      topic: String(body.topic || '').trim(),
      slideCount: typeof body.slideCount === 'number' ? body.slideCount : undefined,
      aspectRatio: typeof body.aspectRatio === 'string' ? (body.aspectRatio as AspectRatio) : undefined,
      realismSkillId: typeof body.realismSkillId === 'string' ? body.realismSkillId : undefined,
    });
    res.status(201).json({ post: sanitizeIpPostForClient(post) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '图文策划生成失败' });
  }
});

app.post('/api/ip-posts/from-shoot', async (req, res) => {
  const body = req.body || {};
  try {
    const orderedCandidateIds = Array.isArray(body.orderedCandidateIds)
      ? body.orderedCandidateIds
          .map((id: unknown) => (typeof id === 'string' ? id.trim() : ''))
          .filter(Boolean)
      : undefined;
    const layoutMode =
      body.layoutMode === 'life_album' || body.layoutMode === 'knowledge_card'
        ? body.layoutMode
        : undefined;
    const post = await createIpPostFromPhotoShoot({
      shootId: String(body.shootId || '').trim(),
      platformId: typeof body.platformId === 'string' ? body.platformId : undefined,
      customTopic: typeof body.customTopic === 'string' ? body.customTopic : undefined,
      orderedCandidateIds:
        orderedCandidateIds && orderedCandidateIds.length > 0 ? orderedCandidateIds : undefined,
      layoutMode,
    });
    res.status(201).json({ post: sanitizeIpPostForClient(post) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '将整组写真转为图文笔记失败' });
  }
});

app.patch('/api/ip-posts/:id', (req, res) => {
  const body = req.body || {};
  const updated = updateIpPost(req.params.id, {
    title: typeof body.title === 'string' ? body.title : undefined,
    body: typeof body.body === 'string' ? body.body : undefined,
    hashtags: Array.isArray(body.hashtags) ? body.hashtags : undefined,
    spokenScript: typeof body.spokenScript === 'string' ? body.spokenScript : undefined,
    starred: typeof body.starred === 'boolean' ? body.starred : undefined,
    realismSkillId: typeof body.realismSkillId === 'string' ? body.realismSkillId : undefined,
    slides: Array.isArray(body.slides) ? body.slides : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: '图文笔记不存在' });
    return;
  }
  res.json({ post: sanitizeIpPostForClient(updated) });
});

app.post('/api/ip-posts/:id/generate-images', async (req, res) => {
  const user = getRequestUser(req);
  const existing = getIpPostById(req.params.id);
  if (!existing) {
    res.status(404).json({ error: '图文笔记不存在' });
    return;
  }
  const slideIds = Array.isArray(req.body?.slideIds)
    ? (req.body.slideIds as unknown[]).filter((x): x is string => typeof x === 'string')
    : undefined;
  const realismSkillId =
    typeof req.body?.realismSkillId === 'string' ? req.body.realismSkillId : undefined;
  const targets = resolveTargetSlidesForGeneration(existing, slideIds);
  const cost = Math.max(1, targets.length);

  const charge = billingService.consumeCredit(user.id, cost, `爆款图文配图生成（${cost} 张）`);
  if (!charge.ok) {
    res.status(402).json({
      error: '当前生图次数已用完，请使用兑换码充值或开通首月 1 折包月会员',
      code: 'QUOTA_EXCEEDED',
    });
    return;
  }

  try {
    if (req.body?.async === true) {
      const targetIds = targets.map((t) => t.id);
      const marked = markIpPostSlidesGenerating(existing.id, targetIds) || existing;
      void generateIpPostSlideImages({
        postId: existing.id,
        slideIds: targetIds,
        realismSkillId,
      })
        .then((result) => {
          if (result.failedCount > 0) {
            billingService.refundCredit(
              user.id,
              result.failedCount,
              `图文配图部分失败退回 ${result.failedCount} 次`
            );
          }
          void result.qaPromise;
        })
        .catch(() => {
          billingService.refundCredit(user.id, cost, '图文配图后台生成失败自动退回');
        });
      res.status(202).json({
        post: sanitizeIpPostForClient(marked),
        generatedSlideIds: [],
        user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
      });
      return;
    }

    const result = await generateIpPostSlideImages({
      postId: existing.id,
      slideIds,
      realismSkillId,
    });
    if (result.failedCount > 0) {
      billingService.refundCredit(
        user.id,
        result.failedCount,
        `图文配图部分失败退回 ${result.failedCount} 次`
      );
    }
    void result.qaPromise;
    res.json({
      post: sanitizeIpPostForClient(result.post),
      generatedSlideIds: result.generatedSlideIds,
      user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
    });
  } catch (err) {
    billingService.refundCredit(user.id, cost, '图文配图生成失败自动退回');
    res.status(500).json({
      error: err instanceof Error ? err.message : '图文配图生成失败',
      user: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
    });
  }
});

app.delete('/api/ip-posts/:id', (req, res) => {
  const ok = deleteIpPost(req.params.id);
  if (!ok) {
    res.status(404).json({ error: '图文笔记不存在' });
    return;
  }
  res.json({ ok: true });
});

// ==================== IP 统一素材库与发布包文案 API ====================
app.get('/api/personas/:id/asset-hub', (req, res) => {
  const rawKind = typeof req.query.kind === 'string' ? req.query.kind : 'all';
  const kind: IpAssetKind | 'all' =
    rawKind === 'anchor' || rawKind === 'photo' || rawKind === 'post' || rawKind === 'video'
      ? rawKind
      : 'all';
  const platformId = typeof req.query.platformId === 'string' ? req.query.platformId : undefined;
  const starredOnly = req.query.starred === '1' || req.query.starred === 'true';
  const query = typeof req.query.q === 'string' ? req.query.q : undefined;

  const hub = buildIpAssetHub(req.params.id, { kind, platformId, starredOnly, query });
  if (!hub) {
    res.status(404).json({ error: '个人 IP 不存在' });
    return;
  }
  res.json(hub);
});

app.get('/api/ip-posts/:id/copy.txt', (req, res) => {
  const post = getIpPostById(req.params.id);
  if (!post) {
    res.status(404).json({ error: '图文笔记不存在' });
    return;
  }
  const text = formatPostPublishCopyText(post);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(text);
});

// ==================== 人物 CRUD ====================
app.get('/api/personas', (_req, res) => {
  const store = loadStore();
  res.json({
    personas: store.personas.map(sanitizePersonaForClient),
  });
});

app.get('/api/personas/:id', (req, res) => {
  const store = loadStore();
  const persona = store.personas.find((p) => p.id === req.params.id);
  if (!persona) {
    res.status(404).json({ error: '人物不存在' });
    return;
  }
  res.json({ persona: sanitizePersonaForClient(persona) });
});

app.post('/api/personas/expand-brief', async (req, res) => {
  try {
    const brief = String(req.body?.brief || '').trim();
    if (!brief) {
      res.status(400).json({ error: '请输入一句话人物描述' });
      return;
    }
    const rawStyle = req.body?.visualStyle as { presetId?: string } | undefined;
    const resolvedStyle = rawStyle?.presetId
      ? getVisualStyleOverlayById(rawStyle.presetId)
      : null;
    const draft = await expandPersonaFromBrief({
      brief,
      visualStyle: resolvedStyle
        ? { category: resolvedStyle.category, presetId: resolvedStyle.id }
        : undefined,
      settings: getEffectiveSettings(),
    });
    res.json({ draft });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '生成人设信息失败' });
  }
});

app.post('/api/personas', async (req, res) => {
  try {
    const body = req.body || {};
    let initialImageUrl: string | undefined = body.initialImageUrl;
    const rawStrategy = normalizeIpStrategy(body.profile?.ipStrategy);
    const ipStrategy =
      rawStrategy.identitySource === 'real_twin'
        ? {
            ...rawStrategy,
            // 授权时间只由服务端按用户勾选盖戳，不信任客户端传入的时间
            portraitConsentAt: body.portraitConsent === true ? new Date().toISOString() : undefined,
          }
        : rawStrategy;
    const complianceError = validateIpStrategyCompliance(ipStrategy);
    if (complianceError) {
      res.status(400).json({ error: complianceError, code: 'PORTRAIT_CONSENT_REQUIRED' });
      return;
    }
    if (ipStrategy.identitySource === 'real_twin' && !initialImageUrl) {
      res.status(400).json({ error: '真人数字分身需要上传一张本人清晰正脸照作为锁脸母版' });
      return;
    }
    if (initialImageUrl && initialImageUrl.startsWith('data:image/')) {
      initialImageUrl = await saveDataUrlToMedia(initialImageUrl, 'persona-init');
    }
    const created = createPersonaEntity({
      name: String(body.name || '未命名人物'),
      tagline: body.tagline,
      roleBadge: body.roleBadge,
      profile: { ...(body.profile || {}), ipStrategy },
      initialImageUrl,
      defaultStandard: body.defaultStandard as CharacterStandardId | undefined,
    });
    mutateStore((s) => {
      s.personas.unshift(created);
    });
    res.status(201).json({ persona: sanitizePersonaForClient(created) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '创建人物失败' });
  }
});

app.patch('/api/personas/:id', (req, res) => {
  const body = (req.body || {}) as {
    name?: string;
    tagline?: string;
    roleBadge?: string;
    starred?: boolean;
    coverImageUrl?: string;
    profile?: Partial<PersonaProfile>;
    portraitConsent?: boolean;
  };
  let updated: PersonaEntity | null = null;
  let rejectReason: string | null = null;
  mutateStore((s) => {
    const p = s.personas.find((x) => x.id === req.params.id);
    if (!p) return;
    if (body.profile?.ipStrategy) {
      const current = resolvePersonaIpStrategy(p);
      const next = normalizeIpStrategy(body.profile.ipStrategy, { fallback: current });
      if (next.identitySource === 'real_twin') {
        next.portraitConsentAt =
          current.identitySource === 'real_twin' && current.portraitConsentAt
            ? current.portraitConsentAt
            : body.portraitConsent === true
              ? new Date().toISOString()
              : undefined;
      } else {
        delete next.portraitConsentAt;
      }
      rejectReason = validateIpStrategyCompliance(next);
      if (rejectReason) return;
      p.profile = { ...p.profile, ipStrategy: next };
    }
    if (typeof body.name === 'string' && body.name.trim()) p.name = body.name.trim();
    if (typeof body.tagline === 'string') p.tagline = body.tagline.trim();
    if (typeof body.roleBadge === 'string') p.roleBadge = body.roleBadge.trim();
    if (typeof body.starred === 'boolean') p.starred = body.starred;
    if (typeof body.coverImageUrl === 'string') p.coverImageUrl = body.coverImageUrl;
    if (body.profile) {
      const prevStyleId = p.profile.visualStyle?.presetId;
      const prevBodySig = computeBodyProfileSignature(p.profile.bodyProfile);
      const { ipStrategy: _ignoredIpStrategy, ...restProfilePatch } = body.profile;
      let nextProfilePatch = { ...restProfilePatch };
      if (body.profile.visualStyle?.presetId) {
        const resolved = getVisualStyleOverlayById(body.profile.visualStyle.presetId);
        if (resolved) {
          nextProfilePatch = {
            ...nextProfilePatch,
            visualStyle: { category: resolved.category, presetId: resolved.id },
          };
        }
      }
      if ('bodyProfile' in body.profile) {
        nextProfilePatch = {
          ...nextProfilePatch,
          bodyProfile: normalizeBodyProfile(body.profile.bodyProfile),
        };
      }
      p.profile = { ...p.profile, ...nextProfilePatch };
      const nextStyleId = p.profile.visualStyle?.presetId;
      const nextBodySig = computeBodyProfileSignature(p.profile.bodyProfile);
      if (nextStyleId && nextStyleId !== prevStyleId) {
        for (const v of p.variants) {
          if (!v.promptLockedByUser) {
            v.prompt = '';
            v.promptHashSignature = undefined;
          }
        }
      } else if (nextBodySig !== prevBodySig) {
        for (const v of p.variants) {
          if (!isFaceLockVariant(v) && !v.promptLockedByUser) {
            v.prompt = '';
            v.promptHashSignature = undefined;
          }
        }
      }
    }
    p.updatedAt = new Date().toISOString();
    updated = p;
  });
  if (rejectReason) {
    res.status(400).json({ error: rejectReason, code: 'PORTRAIT_CONSENT_REQUIRED' });
    return;
  }
  if (!updated) {
    res.status(404).json({ error: '人物不存在' });
    return;
  }
  res.json({ persona: sanitizePersonaForClient(updated) });
});

// ==================== IP 定位智能补全（只返回建议草稿，用户确认后再保存） ====================
app.post('/api/personas/:id/ip-strategy/suggest', async (req, res) => {
  const persona = loadStore().personas.find((p) => p.id === req.params.id);
  if (!persona) {
    res.status(404).json({ error: '人物不存在' });
    return;
  }
  try {
    const platformIds = Array.isArray(req.body?.platformIds)
      ? (req.body.platformIds as unknown[]).filter((v): v is string => typeof v === 'string')
      : undefined;
    const draftStrategy = req.body?.draftStrategy
      ? normalizeIpStrategy(req.body.draftStrategy, { fallback: resolvePersonaIpStrategy(persona) })
      : undefined;
    const { strategy } = await suggestIpStrategy({
      persona: draftStrategy
        ? { ...persona, profile: { ...persona.profile, ipStrategy: draftStrategy } }
        : persona,
      platformIds,
      userHint: typeof req.body?.hint === 'string' ? req.body.hint : undefined,
      settings: getEffectiveSettings(),
    });
    res.json({ strategy });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '生成 IP 定位建议失败' });
  }
});

app.delete('/api/personas/:id', (req, res) => {
  let deleted = false;
  mutateStore((s) => {
    const idx = s.personas.findIndex((x) => x.id === req.params.id);
    if (idx >= 0) {
      s.personas.splice(idx, 1);
      deleted = true;
    }
  });
  if (!deleted) {
    res.status(404).json({ error: '人物不存在' });
    return;
  }
  res.json({ ok: true });
});

// ==================== 造型卡片管理 ====================
app.post('/api/personas/:id/variants', (req, res) => {
  const body = req.body || {};
  const now = new Date().toISOString();
  let updatedPersona: PersonaEntity | null = null;

  mutateStore((s) => {
    const p = s.personas.find((x) => x.id === req.params.id);
    if (!p) return;
    const isFaceLock = Boolean(body.isFaceLockMaster);
    const std: CharacterStandardId = isFaceLock ? 'tt-face-master' : 'model-gray-9head';
    const meta = getCharacterStandardMeta(std);
    const label =
      String(body.variantLabel || '').trim() ||
      (isFaceLock ? '大头照' : `造型 ${p.variants.filter((v) => !v.isFaceLockMaster).length + 1}`);
    const v: PersonaVariant = {
      id: `var-${crypto.randomUUID().slice(0, 8)}`,
      personaId: p.id,
      name: `${p.name} · ${label}`,
      variantLabel: label,
      isFaceLockMaster: isFaceLock,
      characterStandard: std,
      preferredSkillId: resolveSkillIdAlias(meta.skillId),
      aspectRatio: isFaceLock ? '3:4' : meta.defaultAspectRatio,
      viewSpec: meta.defaultViewSpec,
      contextNote: String(body.contextNote || '').trim(),
      prompt: '',
      candidates: [],
      generationStatus: 'idle',
      createdAt: now,
      updatedAt: now,
    };
    p.variants.push(v);
    if (isFaceLock && !p.faceLockVariantId) p.faceLockVariantId = v.id;
    p.updatedAt = now;
    updatedPersona = p;
  });

  if (!updatedPersona) {
    res.status(404).json({ error: '人物不存在' });
    return;
  }
  res.status(201).json({
    persona: sanitizePersonaForClient(updatedPersona),
  });
});

// ==================== 生成与精修（全部核心编排在服务端黑盒运行 + 原子额度扣费保护） ====================
app.post('/api/personas/:id/variants/:variantId/chat', async (req, res) => {
  const user = getRequestUser(req);
  const body = req.body || {};
  const rawBatch = Number(body.batchCount || 1);
  const batchCount: 1 | 2 | 4 = rawBatch === 4 ? 4 : rawBatch === 2 ? 2 : 1;
  const charge = billingService.consumeCredit(user.id, batchCount, '人物精修/局部替换');
  if (!charge.ok) {
    res.status(402).json({
      error: '当前精修次数已用完，请使用兑换码充值或开通首月 1 折包月会员',
      code: 'QUOTA_EXCEEDED',
    });
    return;
  }

  try {
    const attachments = Array.isArray(body.attachments) ? body.attachments : [];
    const normalizedAttachments = [];
    for (const att of attachments) {
      if (!att?.imageUrl) continue;
      let url = String(att.imageUrl);
      if (url.startsWith('data:image/')) {
        url = await saveDataUrlToMedia(url, 'ref');
      }
      normalizedAttachments.push({ ...att, imageUrl: url });
    }

    const result = await chatAndPlanRefine({
      personaId: req.params.id,
      variantId: req.params.variantId,
      message: String(body.message || ''),
      attachments: normalizedAttachments,
      baseCandidateImageUrl: body.baseCandidateImageUrl,
      batchCount,
      discardSelfBase: Boolean(body.discardSelfBase),
      autoExecute: true,
    });

    res.json({
      persona: sanitizePersonaForClient(result.persona),
      account: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
      executedCandidates: (result.executedCandidates || []).map((c) => ({
        id: c.id,
        imageUrl: c.imageUrl,
        aspectRatio: c.aspectRatio,
        source: 'generated' as const,
        createdAt: c.createdAt,
      })),
    });
  } catch (err) {
    billingService.refundCredit(user.id, batchCount, '精修生成接口异常');
    res.status(500).json({ error: err instanceof Error ? err.message : '精修失败，额度已自动退回' });
  }
});

app.post('/api/personas/:id/variants/:variantId/generate', async (req, res) => {
  const user = getRequestUser(req);
  const rawBatch = Number(req.body?.batchCount || 1);
  const batchCount: 1 | 2 | 4 = rawBatch === 4 ? 4 : rawBatch === 2 ? 2 : 1;
  const charge = billingService.consumeCredit(user.id, batchCount, '生成大头照/标准定妆照');
  if (!charge.ok) {
    res.status(402).json({
      error: '当前精修次数已用完，请使用兑换码充值或开通首月 1 折包月会员',
      code: 'QUOTA_EXCEEDED',
    });
    return;
  }

  try {
    const result = await generateVariantDirectly({
      personaId: req.params.id,
      variantId: req.params.variantId,
      batchCount,
      forceRefreshPrompt: Boolean(req.body?.forceRefreshPrompt),
    });
    res.json({
      persona: sanitizePersonaForClient(result.persona),
      account: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
      candidates: result.candidates.map((c) => ({
        id: c.id,
        imageUrl: c.imageUrl,
        aspectRatio: c.aspectRatio,
        source: 'generated' as const,
        createdAt: c.createdAt,
      })),
    });
  } catch (err) {
    billingService.refundCredit(user.id, batchCount, '生成接口异常');
    res.status(500).json({ error: err instanceof Error ? err.message : '生成失败，额度已自动退回' });
  }
});

app.post('/api/personas/:id/variants/:variantId/qa-fix', async (req, res) => {
  const user = getRequestUser(req);
  const candidateId = String(req.body?.candidateId || '');
  const store = loadStore();
  const persona = store.personas.find((p) => p.id === req.params.id);
  const variant = persona?.variants.find((v) => v.id === req.params.variantId);
  const cand = variant?.candidates.find((c) => c.id === candidateId);
  const fixInstruction = cand?.qaReview?.suggestedFixPrompt?.trim();
  if (!persona || !variant || !cand || !fixInstruction) {
    res.status(400).json({ error: '当前候选图暂无可执行的自动修复项' });
    return;
  }

  const charge = billingService.consumeCredit(user.id, 1, '质检一键修复');
  if (!charge.ok) {
    res.status(402).json({
      error: '当前精修次数已用完，请使用兑换码充值或开通首月 1 折包月会员',
      code: 'QUOTA_EXCEEDED',
    });
    return;
  }

  try {
    const result = await chatAndPlanRefine({
      personaId: persona.id,
      variantId: variant.id,
      message: fixInstruction,
      baseCandidateImageUrl: cand.imageUrl,
      batchCount: 1,
      autoExecute: true,
    });

    res.json({
      persona: sanitizePersonaForClient(result.persona),
      account: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
      executedCandidates: (result.executedCandidates || []).map((c) => ({
        id: c.id,
        imageUrl: c.imageUrl,
        aspectRatio: c.aspectRatio,
        source: 'generated' as const,
        createdAt: c.createdAt,
      })),
    });
  } catch (err) {
    billingService.refundCredit(user.id, 1, '自动修复接口异常');
    res.status(500).json({ error: err instanceof Error ? err.message : '自动修复失败，额度已退回' });
  }
});

app.post('/api/personas/:id/variants/:variantId/commit', (req, res) => {
  const candidateId = String(req.body?.candidateId || '');
  let updated: PersonaEntity | null = null;
  let committedFaceMaster = false;
  mutateStore((s) => {
    const p = s.personas.find((x) => x.id === req.params.id);
    const v = p?.variants.find((x) => x.id === req.params.variantId);
    const cand = v?.candidates.find((c) => c.id === candidateId);
    if (!p || !v || !cand) return;
    v.committedCandidateId = cand.id;
    v.committedImageUrl = cand.imageUrl;
    if (!p.coverImageUrl || v.isFaceLockMaster) {
      p.coverImageUrl = cand.imageUrl;
    }
    if (v.isFaceLockMaster || v.id === p.faceLockVariantId) {
      committedFaceMaster = true;
    }
    v.updatedAt = new Date().toISOString();
    p.updatedAt = v.updatedAt;
    updated = p;
  });
  if (!updated) {
    res.status(404).json({ error: '未找到对应候选图' });
    return;
  }
  if (committedFaceMaster) {
    void maybeTriggerSilentIdentityPackPrebuild((updated as PersonaEntity).id);
  }
  res.json({ persona: sanitizePersonaForClient(updated) });
});

app.post('/api/personas/:id/variants/:variantId/upload', async (req, res) => {
  try {
    const dataUrl = String(req.body?.dataUrl || '');
    const imageUrl = await saveDataUrlToMedia(dataUrl, 'upload');
    const now = new Date().toISOString();
    let updated: PersonaEntity | null = null;
    let committedFaceMaster = false;
    mutateStore((s) => {
      const p = s.personas.find((x) => x.id === req.params.id);
      const v = p?.variants.find((x) => x.id === req.params.variantId);
      if (!p || !v) return;
      const candId = `cand-up-${crypto.randomUUID().slice(0, 6)}`;
      v.candidates.unshift({
        id: candId,
        imageUrl,
        prompt: v.prompt || '',
        viewSpec: v.viewSpec,
        aspectRatio: v.aspectRatio,
        skillIdUsed: v.preferredSkillId,
        skillHashSignature: '',
        modelLabel: 'upload',
        referenceUrls: [],
        createdAt: now,
      });
      v.committedCandidateId = candId;
      v.committedImageUrl = imageUrl;
      v.generationStatus = 'ready';
      if (!p.coverImageUrl || v.isFaceLockMaster) {
        p.coverImageUrl = imageUrl;
      }
      if (v.isFaceLockMaster || v.id === p.faceLockVariantId) {
        committedFaceMaster = true;
      }
      v.updatedAt = now;
      p.updatedAt = now;
      updated = p;
    });
    if (!updated) {
      res.status(404).json({ error: '人物或造型不存在' });
      return;
    }
    if (committedFaceMaster) {
      void maybeTriggerSilentIdentityPackPrebuild((updated as PersonaEntity).id);
    }
    res.json({ persona: sanitizePersonaForClient(updated) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '上传图片失败' });
  }
});

app.delete('/api/personas/:id/variants/:variantId/candidates/:candId', (req, res) => {
  let updated: PersonaEntity | null = null;
  mutateStore((s) => {
    const p = s.personas.find((x) => x.id === req.params.id);
    if (!p) return;
    const removed = deleteVariantCandidate(p, req.params.variantId, req.params.candId);
    if (!removed) return;
    updated = p;
  });
  if (!updated) {
    res.status(404).json({ error: '未找到对应候选图' });
    return;
  }
  res.json({ persona: sanitizePersonaForClient(updated) });
});

// ==================== 灵感广场（全量 UGC 创作者共享 + 私有上传 + 避风港合规屏蔽） ====================
app.get('/api/vault/catalog', (req, res) => {
  const user = getRequestUser(req);
  const db = billingService.load();
  const part = (req.query.part as CharacterRefinePart | 'all') || 'all';
  const scope = req.query.scope === 'mine' ? 'mine' : 'community';
  const subCategory =
    typeof req.query.subCategory === 'string' ? req.query.subCategory : undefined;
  const query = typeof req.query.q === 'string' ? req.query.q : undefined;
  const limit = Math.min(500, Math.max(1, Number(req.query.limit || 60)));
  const offset = Math.max(0, Number(req.query.offset || 0));

  const hiddenSet = new Set(db.compliance.hiddenCatalogItemIds);
  const kw = (query || '').trim().toLowerCase();

  // 真实用户上传的素材
  const visibleUploads = db.userUploads
    .filter((u) => {
      if (hiddenSet.has(u.id)) return false;
      if (scope === 'mine') return u.ownerUserId === user.id;
      return u.visibility === 'public' || u.ownerUserId === user.id;
    })
    .filter((u) => {
      if (part !== 'all' && u.part !== part) return false;
      if (subCategory && u.categoryLabel !== subCategory) return false;
      if (kw) {
        const hay = `${u.title} ${u.categoryLabel} ${u.tags.join(' ')} ${u.uploaderName}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    })
    .map((u) =>
      sanitizeCatalogItemForClient({
        ...u,
        uploadedAtLabel: '刚刚上传',
        usageCount: 1,
        originBadge: u.ownerUserId === user.id ? '我的上传' : '用户分享',
        visibility: u.visibility,
        isOwner: u.ownerUserId === user.id,
      })
    );

  if (scope === 'mine') {
    const myAll = db.userUploads.filter((u) => u.ownerUserId === user.id && !hiddenSet.has(u.id));
    res.json({
      items: visibleUploads.slice(offset, offset + limit),
      totalMatched: visibleUploads.length,
      counts: {
        all: myAll.length,
        face: myAll.filter((i) => i.part === 'face').length,
        hair: myAll.filter((i) => i.part === 'hair').length,
        eyes: myAll.filter((i) => i.part === 'eyes').length,
        outfit: myAll.filter((i) => i.part === 'outfit').length,
      },
      totalLibraryCount: myAll.length,
      strictPublicFaceMode: db.compliance.strictPublicFaceMode,
    });
    return;
  }

  // 社区广场：真实用户公开上传 + 存量共享素材（统一以社区创作者投稿署名展示）
  const baseResult = queryYoliokuCatalog({
    part,
    subCategory,
    query,
    limit: 500,
    offset: 0,
  });

  const filteredBase = baseResult.items
    .filter((it) => {
      if (hiddenSet.has(it.id)) return false;
      // 公网强合规模式开启时，广场人脸区仅展示用户真实上传或非预置原生人脸
      if (db.compliance.strictPublicFaceMode && it.part === 'face' && it.id.startsWith('native-face-')) {
        return false;
      }
      return true;
    })
    .map((it) => sanitizeCatalogItemForClient(it));

  const merged = [...visibleUploads, ...filteredBase];
  const hiddenDelta = db.compliance.hiddenCatalogItemIds.length;
  const totalLib = Math.max(
    merged.length,
    (baseResult.meta.materialCount || baseResult.counts.all) - hiddenDelta + db.userUploads.length
  );

  res.json({
    items: merged.slice(offset, offset + limit),
    totalMatched:
      db.compliance.strictPublicFaceMode && part === 'face'
        ? visibleUploads.length
        : visibleUploads.length + Math.max(0, baseResult.totalMatched - hiddenDelta),
    counts: baseResult.counts,
    subCategories: baseResult.subCategories.filter(
      (s) => s.label && !s.label.includes('·') && s.label !== '发型'
    ),
    totalLibraryCount: totalLib,
    strictPublicFaceMode: db.compliance.strictPublicFaceMode,
  });
});

// 用户真实上传私有或社区分享素材
app.post('/api/vault/uploads', async (req, res) => {
  try {
    const user = getRequestUser(req);
    const body = req.body || {};
    const dataUrl = String(body.dataUrl || '');
    const part = (body.part as CharacterRefinePart) || 'outfit';
    const title = String(body.title || '').trim() || '创作者自传素材';
    const categoryLabel = String(body.categoryLabel || '').trim() || (part === 'face' ? '自定义人脸' : part === 'hair' ? '自定义发型' : '自定义穿搭');
    const visibility = body.visibility === 'public' ? 'public' : 'private';
    if (!body.agreedCopyright) {
      res.status(400).json({ error: '上传前请先勾选确认您对该素材拥有合法使用权' });
      return;
    }
    const imageUrl = await saveDataUrlToMedia(dataUrl, `ugc-${part}`);
    const created = billingService.addUserUpload({
      part,
      title,
      categoryLabel,
      tags: ['用户上传', visibility === 'public' ? '社区分享' : '仅自己可见'],
      thumbUrl: imageUrl,
      fullImageUrl: imageUrl,
      visibility,
      ownerUserId: user.id,
      uploaderName: user.displayName,
    });
    res.status(201).json({
      item: sanitizeCatalogItemForClient({
        ...created,
        uploadedAtLabel: '刚刚上传',
        usageCount: 1,
        originBadge: '我的上传',
        visibility: created.visibility,
        isOwner: true,
      }),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '上传素材失败' });
  }
});

app.delete('/api/vault/uploads/:assetId', (req, res) => {
  const user = getRequestUser(req);
  const ok = billingService.deleteUserUpload(req.params.assetId, user.id);
  if (!ok) {
    res.status(404).json({ error: '未找到该自传素材或无权删除' });
    return;
  }
  res.json({ ok: true });
});

// 版权投诉 / 避风港通知-删除入口
app.post('/api/copyright/report', (req, res) => {
  const user = getRequestUser(req);
  const body = req.body || {};
  const itemId = String(body.itemId || '').trim();
  const itemTitle = String(body.itemTitle || '').trim() || '社区分享素材';
  const reason = String(body.reason || '').trim();
  const contact = String(body.contact || '').trim();
  if (!itemId || !reason) {
    res.status(400).json({ error: '请填写具体的版权申诉说明' });
    return;
  }
  const report = billingService.submitCopyrightReport({
    itemId,
    itemTitle,
    itemThumbUrl: typeof body.itemThumbUrl === 'string' ? body.itemThumbUrl : undefined,
    reporterUserId: user.id,
    reporterName: user.displayName,
    contact: contact || user.username,
    reason,
  });
  res.status(201).json({ report, message: '已收到版权申诉工单，审核核实后将立即下架处理' });
});

// ==================== 视频工作台（以人物为主角 · 极简导演模式） ====================
const VALID_VIDEO_RATIOS = new Set<VideoAspectRatio>(['9:16', '16:9', '1:1', '3:4', '4:3']);
const VALID_VIDEO_RES = new Set<VideoResolution>(['480p', '720p', '1080p']);

app.get('/api/video/clips', (_req, res) => {
  const clips = listVideoClips();
  res.json({
    clips: clips.map(sanitizeVideoClipForClient),
    creditCosts: VIDEO_CREDIT_COST_BY_RESOLUTION,
  });
});

app.get('/api/video/clips/:id', (req, res) => {
  const clip = getVideoClipById(req.params.id);
  if (!clip) {
    res.status(404).json({ error: '视频片段不存在' });
    return;
  }
  res.json({
    clip: sanitizeVideoClipForClient(clip),
    creditCosts: VIDEO_CREDIT_COST_BY_RESOLUTION,
  });
});

app.post('/api/video/clips', (req, res) => {
  try {
    const body = req.body || {};
    const aspectRatio = VALID_VIDEO_RATIOS.has(body.aspectRatio)
      ? (body.aspectRatio as VideoAspectRatio)
      : '9:16';
    const resolution = VALID_VIDEO_RES.has(body.resolution)
      ? (body.resolution as VideoResolution)
      : '480p';
    const personaIds = Array.isArray(body.personaIds)
      ? body.personaIds.map((x: unknown) => String(x)).filter(Boolean)
      : typeof body.personaId === 'string' && body.personaId.trim()
        ? [body.personaId.trim()]
        : [];
    const rawExtraSlots: unknown[] = Array.isArray(body.extraSlots) ? body.extraSlots : [];
    const safeExtraSlots: VideoReferenceSlot[] = rawExtraSlots
      .filter(
        (s: unknown): s is VideoReferenceSlot =>
          Boolean(
            s &&
              typeof s === 'object' &&
              typeof (s as VideoReferenceSlot).imageUrl === 'string' &&
              (s as VideoReferenceSlot).imageUrl.startsWith('/media/')
          )
      )
      .slice(0, 4)
      .map((s) => ({
        id: s.id || `slot-${crypto.randomUUID().slice(0, 8)}`,
        name: String(s.name || '场景参考图').slice(0, 60),
        imageUrl: s.imageUrl,
        source: s.source || 'upload',
        personaId: s.personaId,
        personaName: s.personaName,
        roleHint: String(s.roleHint || '首帧场景与人物动作参考').slice(0, 80),
      }));
    const clip = createVideoClip({
      title: typeof body.title === 'string' ? body.title : undefined,
      synopsis: typeof body.synopsis === 'string' ? body.synopsis : undefined,
      personaIds,
      aspectRatio,
      durationSec: typeof body.durationSec === 'number' ? body.durationSec : 5,
      resolution,
      visualStyle: body.visualStyle,
      extraSlots: safeExtraSlots.length > 0 ? safeExtraSlots : undefined,
    });
    res.status(201).json({
      clip: sanitizeVideoClipForClient(clip),
      creditCosts: VIDEO_CREDIT_COST_BY_RESOLUTION,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '创建视频片段失败' });
  }
});

app.patch('/api/video/clips/:id', (req, res) => {
  const body = req.body || {};
  const aspectRatio = VALID_VIDEO_RATIOS.has(body.aspectRatio)
    ? (body.aspectRatio as VideoAspectRatio)
    : undefined;
  const resolution = VALID_VIDEO_RES.has(body.resolution)
    ? (body.resolution as VideoResolution)
    : undefined;
  const updated = updateVideoClip(req.params.id, {
    title: typeof body.title === 'string' ? body.title : undefined,
    synopsis: typeof body.synopsis === 'string' ? body.synopsis : undefined,
    aspectRatio,
    durationSec: typeof body.durationSec === 'number' ? body.durationSec : undefined,
    resolution,
    visualStyle: body.visualStyle,
    referenceSlots: Array.isArray(body.referenceSlots)
      ? (body.referenceSlots as VideoReferenceSlot[])
      : undefined,
    addPersonaIds: Array.isArray(body.addPersonaIds)
      ? body.addPersonaIds.map((x: unknown) => String(x)).filter(Boolean)
      : undefined,
    removePersonaId:
      typeof body.removePersonaId === 'string' ? body.removePersonaId : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: '视频片段不存在' });
    return;
  }
  res.json({ clip: sanitizeVideoClipForClient(updated) });
});

app.delete('/api/video/clips/:id', (req, res) => {
  const ok = deleteVideoClip(req.params.id);
  if (!ok) {
    res.status(404).json({ error: '视频片段不存在' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/video/clips/:id/upload-reference', async (req, res) => {
  try {
    const clip = getVideoClipById(req.params.id);
    if (!clip) {
      res.status(404).json({ error: '视频片段不存在' });
      return;
    }
    const body = req.body || {};
    const dataUrl = String(body.dataUrl || '').trim();
    if (!dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: '请上传有效的图片文件' });
      return;
    }
    const imageUrl = await saveDataUrlToMedia(dataUrl, 'video-ref');
    const name = String(body.name || '场景/道具参考图').trim().slice(0, 40);
    const roleHint = String(body.roleHint || '自定义场景或道具参考').trim().slice(0, 80);
    const replaceIndex =
      typeof body.replaceSlotIndex === 'number' && Number.isInteger(body.replaceSlotIndex)
        ? body.replaceSlotIndex
        : null;

    let nextSlots: VideoReferenceSlot[];
    if (replaceIndex !== null && replaceIndex >= 0 && replaceIndex < clip.referenceSlots.length) {
      const replaced = replaceVideoReferenceSlotAt(clip.referenceSlots, replaceIndex, {
        name,
        imageUrl,
        source: 'upload',
        roleHint,
      });
      nextSlots = replaced.slots;
    } else {
      if (clip.referenceSlots.length >= MAX_VIDEO_REFERENCE_SLOTS) {
        res.status(400).json({ error: `最多支持挂载 ${MAX_VIDEO_REFERENCE_SLOTS} 张参考图` });
        return;
      }
      nextSlots = [
        ...clip.referenceSlots,
        {
          id: `slot-${crypto.randomUUID().slice(0, 8)}`,
          name,
          imageUrl,
          source: 'upload',
          roleHint,
        },
      ];
    }

    const updated = updateVideoClip(clip.id, { referenceSlots: nextSlots });
    res.json({
      clip: sanitizeVideoClipForClient(updated!),
      imageUrl,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '上传参考图失败' });
  }
});

app.post('/api/video/clips/:id/plan', async (req, res) => {
  try {
    const body = req.body || {};
    if (typeof body.synopsis === 'string' && body.synopsis.trim()) {
      updateVideoClip(req.params.id, { synopsis: body.synopsis });
    }
    const updated = await planOrRefineVideoClip({
      clipId: req.params.id,
      instruction: typeof body.instruction === 'string' ? body.instruction : undefined,
      settings: getEffectiveSettings(),
    });
    res.json({ clip: sanitizeVideoClipForClient(updated) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '分镜策划失败' });
  }
});

app.post('/api/video/clips/:id/generate', async (req, res) => {
  const user = getRequestUser(req);
  try {
    const body = req.body || {};
    if (typeof body.synopsis === 'string' && body.synopsis.trim()) {
      updateVideoClip(req.params.id, { synopsis: body.synopsis });
    }
    const started = await startVideoClipGeneration({
      clipId: req.params.id,
      userId: user.id,
      settings: getEffectiveSettings(),
    });
    res.status(202).json({
      clip: sanitizeVideoClipForClient(started.clip),
      creditsCost: started.creditsCost,
      account: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
    });
  } catch (err) {
    const e = err as Error & { code?: string; requiredCredits?: number };
    if (e.code === 'QUOTA_EXCEEDED' || e.message === 'QUOTA_EXCEEDED') {
      res.status(402).json({
        error: `积分不足（当前清晰度需要 ${e.requiredCredits ?? 5} 积分），请兑换卡密或升级会员`,
        code: 'QUOTA_EXCEEDED',
        requiredCredits: e.requiredCredits ?? 5,
      });
      return;
    }
    res.status(500).json({ error: err instanceof Error ? err.message : '启动视频渲染失败' });
  }
});

app.post('/api/video/clips/:id/commit', (req, res) => {
  const candidateId = String(req.body?.candidateId || '');
  const updated = commitVideoCandidate(req.params.id, candidateId);
  if (!updated) {
    res.status(404).json({ error: '未找到对应视频候选版本' });
    return;
  }
  res.json({ clip: sanitizeVideoClipForClient(updated) });
});

app.delete('/api/video/clips/:id/candidates/:candidateId', (req, res) => {
  const updated = deleteVideoCandidate(req.params.id, req.params.candidateId);
  if (!updated) {
    res.status(404).json({ error: '未找到对应视频候选版本' });
    return;
  }
  res.json({ clip: sanitizeVideoClipForClient(updated) });
});

app.post('/api/video/clips/:id/continue', async (req, res) => {
  try {
    const body = req.body || {};
    const created = await createContinuationClip({
      sourceClipId: req.params.id,
      candidateId: typeof body.candidateId === 'string' ? body.candidateId : undefined,
      synopsis: typeof body.synopsis === 'string' ? body.synopsis : undefined,
    });
    res.status(201).json({
      clip: sanitizeVideoClipForClient(created.clip),
      tailFrameExtracted: created.tailFrameExtracted,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '创建尾帧续拍片段失败' });
  }
});

// ==================== 真人感数字主播台（待机闭环 · 指令动作 · 跨场景无缝转场 · 口播合片） ====================
registerAvatarStageLiveRoutes(app, { sanitizeAvatarStageForClient });

const VALID_STAGE_CLIP_KINDS = new Set<AvatarStageClipKind>([
  'idle_loop',
  'action_clip',
  'scene_transition',
  'talking_script',
]);

const VALID_STAGE_FRAMING_PRESETS = new Set<StageFramingPreset>([
  'desk-half',
  'standing-full',
  'medium-waist',
  'custom',
]);

app.get('/api/avatar-stage-templates', (_req, res) => {
  res.json({
    templates: listPublicStageActionTemplates(),
  });
});

app.get('/api/avatar-stages', (_req, res) => {
  const stages = listAvatarStages();
  res.json({
    stages: stages.map(sanitizeAvatarStageForClient),
    creditCosts: VIDEO_CREDIT_COST_BY_RESOLUTION,
  });
});

app.get('/api/avatar-stages/:id', (req, res) => {
  const stage = getAvatarStageById(req.params.id);
  if (!stage) {
    res.status(404).json({ error: '数字主播台不存在' });
    return;
  }
  res.json({
    stage: sanitizeAvatarStageForClient(stage),
    creditCosts: VIDEO_CREDIT_COST_BY_RESOLUTION,
  });
});

app.post('/api/avatar-stages', (req, res) => {
  try {
    const body = req.body || {};
    const personaId = String(body.personaId || '').trim();
    if (!personaId) {
      res.status(400).json({ error: '请选择一位已创建的人物资产作为主播' });
      return;
    }
    const aspectRatio = VALID_VIDEO_RATIOS.has(body.aspectRatio)
      ? (body.aspectRatio as VideoAspectRatio)
      : '9:16';
    const resolution = VALID_VIDEO_RES.has(body.resolution)
      ? (body.resolution as VideoResolution)
      : '480p';
    const framingPreset = VALID_STAGE_FRAMING_PRESETS.has(body.framingPreset)
      ? (body.framingPreset as StageFramingPreset)
      : undefined;
    const stage = createAvatarStage({
      personaId,
      name: typeof body.name === 'string' ? body.name : undefined,
      voiceDescriptor: typeof body.voiceDescriptor === 'string' ? body.voiceDescriptor : undefined,
      aspectRatio,
      resolution,
      framingPreset,
      visualStyle: body.visualStyle,
    });
    res.status(201).json({
      stage: sanitizeAvatarStageForClient(stage),
      creditCosts: VIDEO_CREDIT_COST_BY_RESOLUTION,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '创建数字主播台失败' });
  }
});

app.patch('/api/avatar-stages/:id', (req, res) => {
  const body = req.body || {};
  const aspectRatio = VALID_VIDEO_RATIOS.has(body.aspectRatio)
    ? (body.aspectRatio as VideoAspectRatio)
    : undefined;
  const resolution = VALID_VIDEO_RES.has(body.resolution)
    ? (body.resolution as VideoResolution)
    : undefined;
  const updated = updateAvatarStage(req.params.id, {
    name: typeof body.name === 'string' ? body.name : undefined,
    voiceDescriptor: typeof body.voiceDescriptor === 'string' ? body.voiceDescriptor : undefined,
    voiceSampleUrl:
      body.voiceSampleUrl === null
        ? null
        : typeof body.voiceSampleUrl === 'string'
          ? body.voiceSampleUrl
          : undefined,
    voiceSampleName:
      body.voiceSampleName === null
        ? null
        : typeof body.voiceSampleName === 'string'
          ? body.voiceSampleName
          : undefined,
    voiceCloneProvider:
      body.voiceCloneProvider === null
        ? null
        : typeof body.voiceCloneProvider === 'string'
          ? body.voiceCloneProvider
          : undefined,
    voiceCloneId:
      body.voiceCloneId === null
        ? null
        : typeof body.voiceCloneId === 'string'
          ? body.voiceCloneId
          : undefined,
    aspectRatio,
    resolution,
    visualStyle: body.visualStyle,
    defaultSceneId: typeof body.defaultSceneId === 'string' ? body.defaultSceneId : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: '数字主播台不存在' });
    return;
  }
  res.json({ stage: sanitizeAvatarStageForClient(updated) });
});

app.delete('/api/avatar-stages/:id', (req, res) => {
  const ok = deleteAvatarStage(req.params.id);
  if (!ok) {
    res.status(404).json({ error: '数字主播台不存在' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/avatar-stages/:id/clone', (req, res) => {
  try {
    const body = req.body || {};
    const targetPersonaId = String(body.targetPersonaId || '').trim();
    if (!targetPersonaId) {
      res.status(400).json({ error: '请选择要复刻到的目标人物' });
      return;
    }
    const cloned = cloneAvatarStageToPersona({
      sourceStageId: req.params.id,
      targetPersonaId,
      name: typeof body.name === 'string' ? body.name : undefined,
      copyBackgroundRefs: body.copyBackgroundRefs !== false,
    });
    res.status(201).json({ stage: sanitizeAvatarStageForClient(cloned) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '克隆主播台模板失败' });
  }
});

app.post('/api/avatar-stages/:id/scenes', (req, res) => {
  try {
    const body = req.body || {};
    const framingPreset = VALID_STAGE_FRAMING_PRESETS.has(body.framingPreset)
      ? (body.framingPreset as StageFramingPreset)
      : undefined;
    const updated = addAvatarStageScene(req.params.id, {
      name: String(body.name || '').trim() || '新播报场景',
      description: String(body.description || '').trim(),
      framingPreset,
      backgroundRefUrl:
        typeof body.backgroundRefUrl === 'string' ? body.backgroundRefUrl : undefined,
      anchorImageUrl: typeof body.anchorImageUrl === 'string' ? body.anchorImageUrl : undefined,
      autoCreateDefaultIdleAndBridge: body.autoCreateDefaultIdleAndBridge !== false,
    });
    if (!updated) {
      res.status(404).json({ error: '数字主播台不存在' });
      return;
    }
    res.status(201).json({ stage: sanitizeAvatarStageForClient(updated) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '新增主播场景失败' });
  }
});

app.patch('/api/avatar-stages/:id/scenes/:sceneId', (req, res) => {
  const body = req.body || {};
  const framingPreset = VALID_STAGE_FRAMING_PRESETS.has(body.framingPreset)
    ? (body.framingPreset as StageFramingPreset)
    : undefined;
  const updated = updateAvatarStageScene(req.params.id, req.params.sceneId, {
    name: typeof body.name === 'string' ? body.name : undefined,
    description: typeof body.description === 'string' ? body.description : undefined,
    framingPreset,
    backgroundRefUrl:
      body.backgroundRefUrl === null || typeof body.backgroundRefUrl === 'string'
        ? body.backgroundRefUrl
        : undefined,
    anchorImageUrl: typeof body.anchorImageUrl === 'string' ? body.anchorImageUrl : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: '场景不存在' });
    return;
  }
  res.json({ stage: sanitizeAvatarStageForClient(updated) });
});

app.delete('/api/avatar-stages/:id/scenes/:sceneId', (req, res) => {
  try {
    const updated = deleteAvatarStageScene(req.params.id, req.params.sceneId);
    if (!updated) {
      res.status(404).json({ error: '场景不存在' });
      return;
    }
    res.json({ stage: sanitizeAvatarStageForClient(updated) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '删除场景失败' });
  }
});

app.post('/api/avatar-stages/:id/scenes/:sceneId/upload-anchor', async (req, res) => {
  try {
    const dataUrl = String(req.body?.dataUrl || '').trim();
    if (!dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: '请上传有效的图片文件' });
      return;
    }
    const imageUrl = await saveDataUrlToMedia(dataUrl, 'stage-anchor');
    const updated = updateAvatarStageScene(req.params.id, req.params.sceneId, {
      anchorImageUrl: imageUrl,
      anchorSource: 'uploaded',
    });
    if (!updated) {
      res.status(404).json({ error: '场景不存在' });
      return;
    }
    res.json({ stage: sanitizeAvatarStageForClient(updated), imageUrl });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '上传黄金基准帧失败' });
  }
});

app.post('/api/avatar-stages/:id/scenes/:sceneId/upload-background', async (req, res) => {
  try {
    const dataUrl = String(req.body?.dataUrl || '').trim();
    if (!dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: '请上传有效的背景参考图片文件' });
      return;
    }
    const imageUrl = await saveDataUrlToMedia(dataUrl, 'stage-bg');
    const updated = updateAvatarStageScene(req.params.id, req.params.sceneId, {
      backgroundRefUrl: imageUrl,
    });
    if (!updated) {
      res.status(404).json({ error: '场景不存在' });
      return;
    }
    res.json({ stage: sanitizeAvatarStageForClient(updated), imageUrl });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '上传指定背景图失败' });
  }
});

app.post('/api/avatar-stages/:id/scenes/:sceneId/generate-anchor', async (req, res) => {
  try {
    const updated = await generateSceneAnchorImage({
      stageId: req.params.id,
      sceneId: req.params.sceneId,
      outfitNote: typeof req.body?.outfitNote === 'string' ? req.body.outfitNote : undefined,
      qaFixNote: typeof req.body?.qaFixNote === 'string' ? req.body.qaFixNote : undefined,
      useQaSuggestion: Boolean(req.body?.useQaSuggestion),
      settings: getEffectiveSettings(),
    });
    res.json({ stage: sanitizeAvatarStageForClient(updated) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '生成场景黄金基准帧失败' });
  }
});

app.post('/api/avatar-stages/:id/clips/from-template', (req, res) => {
  try {
    const body = req.body || {};
    const templateId = String(body.templateId || '').trim();
    if (!templateId) {
      res.status(400).json({ error: '请选择要添加的动作模板' });
      return;
    }
    const result = addClipFromStageTemplate({
      stageId: req.params.id,
      templateId,
      sceneId: typeof body.sceneId === 'string' ? body.sceneId : undefined,
      targetSceneId: typeof body.targetSceneId === 'string' ? body.targetSceneId : undefined,
      customTitle: typeof body.customTitle === 'string' ? body.customTitle : undefined,
      customCommandLabel:
        typeof body.customCommandLabel === 'string' ? body.customCommandLabel : undefined,
      customSynopsis: typeof body.customSynopsis === 'string' ? body.customSynopsis : undefined,
      customSpeechScript:
        typeof body.customSpeechScript === 'string' ? body.customSpeechScript : undefined,
      durationSec: typeof body.durationSec === 'number' ? body.durationSec : undefined,
      extraProductImageUrl:
        typeof body.extraProductImageUrl === 'string' ? body.extraProductImageUrl : undefined,
    });
    res.status(201).json({
      stage: sanitizeAvatarStageForClient(result.stage),
      clipId: result.clip.id,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '从动作库添加片段失败' });
  }
});

app.post('/api/avatar-stages/:id/clips', (req, res) => {
  try {
    const body = req.body || {};
    const kind = VALID_STAGE_CLIP_KINDS.has(body.kind)
      ? (body.kind as AvatarStageClipKind)
      : 'action_clip';
    const updated = addAvatarStageClip(req.params.id, {
      kind,
      title: typeof body.title === 'string' ? body.title : undefined,
      commandKey: typeof body.commandKey === 'string' ? body.commandKey : undefined,
      commandLabel: typeof body.commandLabel === 'string' ? body.commandLabel : undefined,
      sceneId: String(body.sceneId || ''),
      targetSceneId: typeof body.targetSceneId === 'string' ? body.targetSceneId : undefined,
      durationSec: typeof body.durationSec === 'number' ? body.durationSec : undefined,
      resolution: VALID_VIDEO_RES.has(body.resolution) ? body.resolution : undefined,
      synopsis: typeof body.synopsis === 'string' ? body.synopsis : undefined,
      speechScript: typeof body.speechScript === 'string' ? body.speechScript : undefined,
      extraProductImageUrl:
        typeof body.extraProductImageUrl === 'string' ? body.extraProductImageUrl : undefined,
      strictFirstLastFrame: body.strictFirstLastFrame !== false,
      autoPolishEdges: body.autoPolishEdges !== false,
    });
    if (!updated) {
      res.status(404).json({ error: '数字主播台不存在' });
      return;
    }
    res.status(201).json({ stage: sanitizeAvatarStageForClient(updated) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '新增动作片段失败' });
  }
});

app.patch('/api/avatar-stages/:id/clips/:clipId', (req, res) => {
  const body = req.body || {};
  const updated = updateAvatarStageClip(req.params.id, req.params.clipId, {
    title: typeof body.title === 'string' ? body.title : undefined,
    commandKey: typeof body.commandKey === 'string' ? body.commandKey : undefined,
    commandLabel: typeof body.commandLabel === 'string' ? body.commandLabel : undefined,
    sceneId: typeof body.sceneId === 'string' ? body.sceneId : undefined,
    targetSceneId: typeof body.targetSceneId === 'string' ? body.targetSceneId : undefined,
    durationSec: typeof body.durationSec === 'number' ? body.durationSec : undefined,
    resolution: VALID_VIDEO_RES.has(body.resolution) ? body.resolution : undefined,
    synopsis: typeof body.synopsis === 'string' ? body.synopsis : undefined,
    speechScript: typeof body.speechScript === 'string' ? body.speechScript : undefined,
    extraProductImageUrl:
      body.extraProductImageUrl === null
        ? null
        : typeof body.extraProductImageUrl === 'string'
          ? body.extraProductImageUrl
          : undefined,
    strictFirstLastFrame:
      typeof body.strictFirstLastFrame === 'boolean' ? body.strictFirstLastFrame : undefined,
    autoPolishEdges:
      typeof body.autoPolishEdges === 'boolean' ? body.autoPolishEdges : undefined,
  });
  if (!updated) {
    res.status(404).json({ error: '动作片段不存在' });
    return;
  }
  res.json({ stage: sanitizeAvatarStageForClient(updated) });
});

app.delete('/api/avatar-stages/:id/clips/:clipId', (req, res) => {
  const updated = deleteAvatarStageClip(req.params.id, req.params.clipId);
  if (!updated) {
    res.status(404).json({ error: '动作片段不存在' });
    return;
  }
  res.json({ stage: sanitizeAvatarStageForClient(updated) });
});

app.post('/api/avatar-stages/:id/clips/:clipId/upload-product', async (req, res) => {
  try {
    const dataUrl = String(req.body?.dataUrl || '').trim();
    if (!dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: '请上传有效的商品图片' });
      return;
    }
    const imageUrl = await saveDataUrlToMedia(dataUrl, 'stage-product');
    const updated = updateAvatarStageClip(req.params.id, req.params.clipId, {
      extraProductImageUrl: imageUrl,
    });
    if (!updated) {
      res.status(404).json({ error: '动作片段不存在' });
      return;
    }
    res.json({ stage: sanitizeAvatarStageForClient(updated), imageUrl });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '上传商品图失败' });
  }
});

app.post('/api/avatar-stages/:id/clips/:clipId/plan', async (req, res) => {
  try {
    const updated = await planAvatarStageClip({
      stageId: req.params.id,
      clipId: req.params.clipId,
      instruction: typeof req.body?.instruction === 'string' ? req.body.instruction : undefined,
      useQaSuggestion: Boolean(req.body?.useQaSuggestion),
      settings: getEffectiveSettings(),
    });
    res.json({ stage: sanitizeAvatarStageForClient(updated) });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : '策划主播剧本失败' });
  }
});

app.post('/api/avatar-stages/:id/clips/:clipId/candidates/:candidateId/select', (req, res) => {
  const updated = selectAvatarStageClipCandidate(
    req.params.id,
    req.params.clipId,
    req.params.candidateId
  );
  if (!updated) {
    res.status(404).json({ error: '未找到指定的主播片段候选版本' });
    return;
  }
  res.json({ stage: sanitizeAvatarStageForClient(updated) });
});

app.post('/api/avatar-stages/:id/clips/:clipId/generate', async (req, res) => {
  const user = getRequestUser(req);
  try {
    const started = await startAvatarStageClipGeneration({
      stageId: req.params.id,
      clipId: req.params.clipId,
      userId: user.id,
      settings: getEffectiveSettings(),
    });
    res.status(202).json({
      stage: sanitizeAvatarStageForClient(started.stage),
      creditsCost: started.creditsCost,
      account: sanitizeUserForClient(billingService.getOrDefaultUser(user.id)),
    });
  } catch (err) {
    const e = err as Error & { code?: string; requiredCredits?: number };
    if (e.code === 'QUOTA_EXCEEDED' || e.message === 'QUOTA_EXCEEDED') {
      res.status(402).json({
        error: `积分不足（当前清晰度需要 ${e.requiredCredits ?? 5} 积分），请兑换卡密或升级会员`,
        code: 'QUOTA_EXCEEDED',
        requiredCredits: e.requiredCredits ?? 5,
      });
      return;
    }
    res.status(400).json({ error: err instanceof Error ? err.message : '启动主播视频生成失败' });
  }
});

app.post('/api/avatar-stages/:id/clips/:clipId/demo-preview', async (req, res) => {
  try {
    const updated = await synthesizeDemoClipForStage({
      stageId: req.params.id,
      clipId: req.params.clipId,
    });
    res.json({ stage: sanitizeAvatarStageForClient(updated) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '合成演练预览失败' });
  }
});

app.post('/api/avatar-stages/:id/demo-pack', async (req, res) => {
  try {
    let stage = await ensureDemoAnchorsForStage(req.params.id);
    for (const clip of stage.clips) {
      if (clip.videoUrl) continue;
      stage = await synthesizeDemoClipForStage({
        stageId: stage.id,
        clipId: clip.id,
      });
    }
    res.json({ stage: sanitizeAvatarStageForClient(stage) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '一键合成演练动作包失败' });
  }
});

app.get('/api/avatar-stages/:id/events', (req, res) => {
  const stage = getAvatarStageById(req.params.id);
  if (!stage) {
    res.status(404).json({ error: '数字主播台不存在' });
    return;
  }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  res.write(`data: ${JSON.stringify({ type: 'connected', stageId: stage.id })}\n\n`);

  const unsubscribe = subscribeAvatarStageCommands(stage.id, (ev) => {
    res.write(`data: ${JSON.stringify({ type: 'command', event: ev })}\n\n`);
  });
  const keepalive = setInterval(() => {
    res.write(': keepalive\n\n');
  }, 25_000);

  req.on('close', () => {
    clearInterval(keepalive);
    unsubscribe();
  });
});

app.post('/api/avatar-stages/:id/command', (req, res) => {
  const stage = getAvatarStageById(req.params.id);
  if (!stage) {
    res.status(404).json({ error: '数字主播台不存在' });
    return;
  }
  const body = req.body || {};
  const currentSceneId =
    typeof body.currentSceneId === 'string' && body.currentSceneId.trim()
      ? body.currentSceneId.trim()
      : stage.defaultSceneId;

  const plan = resolveSeamlessPlaybackPlan({
    stage,
    currentSceneId,
    clipId: typeof body.clipId === 'string' ? body.clipId : undefined,
    commandKey: typeof body.commandKey === 'string' ? body.commandKey : undefined,
    targetSceneId: typeof body.targetSceneId === 'string' ? body.targetSceneId : undefined,
  });

  const event = dispatchAvatarStageCommand({
    stageId: stage.id,
    commandKey: typeof body.commandKey === 'string' ? body.commandKey : undefined,
    clipId: typeof body.clipId === 'string' ? body.clipId : undefined,
    targetSceneId: typeof body.targetSceneId === 'string' ? body.targetSceneId : undefined,
    switchMode: body.switchMode === 'instant' ? 'instant' : 'beat',
    source: typeof body.source === 'string' ? body.source : 'api',
  });

  res.json({
    ok: true,
    event,
    plan: {
      stepClipIds: plan.steps.map((c) => c.id),
      stepLabels: plan.steps.map((c) => c.commandLabel),
      finalSceneId: plan.finalSceneId,
      usedBridgeCount: plan.usedBridgeCount,
      missingBridge: plan.missingBridge,
      reason: plan.reason,
    },
  });
});

app.post('/api/avatar-stages/:id/export', async (req, res) => {
  try {
    const body = req.body || {};
    const clipIds = Array.isArray(body.clipIds)
      ? body.clipIds.map((x: unknown) => String(x)).filter(Boolean)
      : [];
    const result = await exportAvatarStageSequence({
      stageId: req.params.id,
      clipIds,
      title: typeof body.title === 'string' ? body.title : undefined,
      transitionMode: body.transitionMode === 'micro-blend' ? 'micro-blend' : 'direct',
      autoInsertBridges: body.autoInsertBridges !== false,
    });
    res.status(201).json({
      stage: sanitizeAvatarStageForClient(result.stage),
      exportItem: result.exportItem,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '离线无缝合片导出失败' });
  }
});

registerAvatarStageProductionRoutes(app, {
  getRequestUser,
  sanitizeAvatarStageForClient,
  sanitizeUserForClient,
  billingService,
  getEffectiveSettings,
});

// ==================== 账号、包月会员与兑换码核销 ====================
app.get('/api/account/me', (req, res) => {
  const user = getRequestUser(req);
  const db = billingService.load();
  const recentLedger = db.ledger
    .filter((l) => l.userId === user.id)
    .slice(0, 20)
    .map((l) => ({
      id: l.id,
      type: l.type,
      creditsDelta: l.creditsDelta,
      balanceAfter: l.balanceAfter,
      note: l.note,
      createdAt: l.createdAt,
    }));

  res.json({
    user: sanitizeUserForClient(user),
    promo: db.promo,
    plans: Object.values(BILLING_SKUS),
    recentLedger,
  });
});

app.post('/api/account/auth', (req, res) => {
  const body = req.body || {};
  const mode = body.mode === 'register' ? 'register' : 'login';
  const result = billingService.registerOrLogin({
    username: String(body.username || ''),
    password: String(body.password || ''),
    displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
    mode,
    agreedCopyright: Boolean(body.agreedCopyright),
  });
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  const token = signToken(`user:${result.user.id}`);
  res.setHeader(
    'Set-Cookie',
    `${USER_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
  );
  res.json({ user: sanitizeUserForClient(result.user) });
});

app.post('/api/account/logout', (_req, res) => {
  res.setHeader(
    'Set-Cookie',
    `${USER_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
  res.json({ ok: true, user: sanitizeUserForClient(billingService.getOrDefaultUser(null)) });
});

app.post('/api/billing/redeem', (req, res) => {
  const user = getRequestUser(req);
  const code = String(req.body?.code || '');
  const result = billingService.redeemCode(user.id, code);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json({
    user: sanitizeUserForClient(result.user),
    redeemed: {
      code: result.code.code,
      planName: result.code.planName,
      daysGrant: result.code.daysGrant,
      creditsGrant: result.code.creditsGrant,
    },
  });
});

// ==================== 独立发卡与合规运营后台 API（/api/admin/*，普通用户严禁访问） ====================
app.post('/api/admin/login', (req, res) => {
  const input = String(req.body?.password || '').trim();
  const expected = getAdminPassword();
  const a = Buffer.from(input);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).json({ error: '管理员密码错误' });
    return;
  }
  const token = signToken(`admin:${Date.now()}`);
  res.setHeader(
    'Set-Cookie',
    `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`
  );
  res.json({ ok: true, token });
});

app.post('/api/admin/logout', (_req, res) => {
  res.setHeader(
    'Set-Cookie',
    `${ADMIN_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
  res.json({ ok: true });
});

app.get('/api/admin/overview', requireAdmin, (req, res) => {
  const db = billingService.load();
  const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'all';
  const batchFilter = typeof req.query.batch === 'string' ? req.query.batch.trim() : '';

  const filteredCodes = db.codes
    .filter((c) => (statusFilter === 'all' ? true : c.status === statusFilter))
    .filter((c) => (batchFilter ? c.batchTag.includes(batchFilter) : true))
    .slice(0, 500);

  res.json({
    metrics: billingService.getAdminMetrics(),
    promo: db.promo,
    compliance: db.compliance,
    skus: Object.values(BILLING_SKUS),
    codes: filteredCodes,
    users: db.users.map(sanitizeUserForClient),
    copyrightReports: db.copyrightReports.slice(0, 100),
  });
});

app.post('/api/admin/codes/generate', requireAdmin, (req, res) => {
  try {
    const body = req.body || {};
    const skuId = String(body.skuId || 'pro_first_promo') as BillingSkuId;
    const count = Number(body.count || 10);
    const batchTag = typeof body.batchTag === 'string' ? body.batchTag : undefined;
    const validDays = body.validDays ? Number(body.validDays) : undefined;
    const created = billingService.generateCodes({ skuId, count, batchTag, validDays });
    res.status(201).json({
      created,
      metrics: billingService.getAdminMetrics(),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : '生成卡密失败' });
  }
});

app.post('/api/admin/codes/:code/revoke', requireAdmin, (req, res) => {
  const ok = billingService.revokeCode(req.params.code);
  if (!ok) {
    res.status(400).json({ error: '仅未使用状态的兑换码可作废' });
    return;
  }
  res.json({ ok: true, metrics: billingService.getAdminMetrics() });
});

app.patch('/api/admin/config', requireAdmin, (req, res) => {
  const body = req.body || {};
  const updated = billingService.updatePromoAndCompliance({
    promo: body.promo,
    compliance: body.compliance,
  });
  res.json(updated);
});

app.post('/api/admin/copyright/:reportId/resolve', requireAdmin, (req, res) => {
  const action = req.body?.action === 'dismiss' ? 'dismiss' : 'take_down';
  const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
  const updated = billingService.resolveCopyrightReport(req.params.reportId, action, note);
  if (!updated) {
    res.status(404).json({ error: '未找到该版权申诉工单' });
    return;
  }
  res.json({ report: updated, metrics: billingService.getAdminMetrics() });
});

app.get('/api/yolioku/image', async (req, res) => {
  try {
    const rawPath = String(req.query.path || '');
    const cached = await ensureYoliokuImageCached(rawPath);
    res.setHeader('Content-Type', cached.contentType);
    res.setHeader('Cache-Control', 'public, max-age=2592000');
    res.send(cached.buffer);
  } catch {
    res.status(404).json({ error: '素材图片不可用' });
  }
});

// 挂载数字人 AI 自主运营路由（旧用户默认关闭，测试环境不自动启动后台轮询）
const { runner: operationRunner } = registerOperationRoutes(app, {
  getRequestUser,
  billing: billingService,
});

// 挂载独立实验功能：Google GNM 3D 骨相实验室（完全隔离于主流程）
registerGnmLabRoutes(app);

// 生产环境托管构建后的前端静态资源
const distDir = path.join(PROJECT_ROOT, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.use((req, res, next) => {
    if (
      req.method !== 'GET' ||
      req.path.startsWith('/api/') ||
      req.path.startsWith('/media/') ||
      req.path.startsWith('/lookbook/') ||
      req.path.startsWith('/poses/') ||
      req.path.startsWith('/gnm-lab-media/') ||
      req.path.startsWith('/yolioku-media/')
    ) {
      next();
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const PORT = Number(process.env.PORT || 3456);
if (process.env.AVATOR_DISABLE_LISTEN !== '1') {
  try {
    const recovery = recoverOrphanAvatarStageJobs();
    if (recovery.recoveredClips > 0 || recovery.recoveredScenes > 0) {
      console.log(
        `[Musea] Recovered orphan avatar stage jobs: clips=${recovery.recoveredClips}, scenes=${recovery.recoveredScenes}, refundedCredits=${recovery.refundedCredits}`
      );
    }
  } catch (err) {
    console.warn('[Musea] Failed to recover orphan avatar stage jobs on startup:', err);
  }
  try {
    const shootRecovery = recoverOrphanGeneratingPhotoShoots();
    if (shootRecovery.recoveredCount > 0) {
      console.log(
        `[Musea] Recovered orphan photo shoots: total=${shootRecovery.recoveredCount}, ready=${shootRecovery.recoveredReadyCount}, error=${shootRecovery.recoveredErrorCount}`
      );
    }
  } catch (err) {
    console.warn('[Musea] Failed to recover orphan photo shoots on startup:', err);
  }
  try {
    const opRecovery = recoverOperationsAfterRestart(getOperationDb());
    if (opRecovery.reclaimedLeaseJobs > 0 || opRecovery.catchupSummaryJobsCreated > 0) {
      console.log(
        `[Musea] Recovered autonomous operation jobs: reclaimed=${opRecovery.reclaimedLeaseJobs}, catchupSummaries=${opRecovery.catchupSummaryJobsCreated}`
      );
    }
    if (process.env.AVATOR_OPERATION_RUNNER !== '0') {
      operationRunner.start();
    }
  } catch (err) {
    console.warn('[Musea] Failed to start autonomous operation runner:', err);
  }
  app.listen(PORT, () => {
    console.log(`[Musea] Studio server ready at http://127.0.0.1:${PORT}`);
  });
}

export { app };
