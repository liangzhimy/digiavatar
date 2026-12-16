export type AspectRatio = '16:9' | '3:4' | '4:3' | '9:16' | '1:1';
export type CharacterStandardId =
  | 'model-gray-9head'
  | 'tt-face-master'
  | 'classic-white-8head';
export type CharacterRefinePart = 'face' | 'hair' | 'eyes' | 'outfit';
export type PersonaGender = 'female' | 'male' | 'nonbinary' | 'unspecified';
export type VisualStyleCategory = 'realistic' | 'cg' | 'comic';
export type VideoResolution = '480p' | '720p' | '1080p';
export type VideoAspectRatio = '9:16' | '16:9' | '1:1' | '3:4' | '4:3';
export type VideoReferenceSource =
  | 'persona_face'
  | 'persona_turnaround'
  | 'persona_candidate'
  | 'tail_frame'
  | 'upload';

export interface VideoReferenceSlot {
  id: string;
  name: string;
  imageUrl: string;
  source: VideoReferenceSource;
  personaId?: string;
  personaName?: string;
  roleHint?: string;
}

export interface VideoStoryBeat {
  shotIndex: number;
  timeRange: string;
  shotType: string;
  visualSummary: string;
  dialogue?: string;
}

export interface VideoCandidate {
  id: string;
  videoUrl: string;
  coverImageUrl?: string;
  storyBeats: VideoStoryBeat[];
  durationSec: number;
  aspectRatio: VideoAspectRatio;
  resolution: VideoResolution;
  createdAt: string;
}

export interface VideoDirectorMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
}

export interface VideoClipEntity {
  id: string;
  title: string;
  synopsis: string;
  primaryPersonaId?: string;
  referencedPersonaIds: string[];
  visualStyle?: PersonaVisualStyle;
  aspectRatio: VideoAspectRatio;
  durationSec: number;
  resolution: VideoResolution;
  referenceSlots: VideoReferenceSlot[];
  storyBeats: VideoStoryBeat[];
  directorSummary: string;
  hasPlannedScript: boolean;
  continueFromClipId?: string;
  continueFromFrameUrl?: string;
  committedCandidateId?: string;
  committedVideoUrl?: string;
  generationStatus: 'idle' | 'planning' | 'generating' | 'ready' | 'error';
  generationProgressStage?: string;
  generationError?: string;
  directorMessages: VideoDirectorMessage[];
  candidates: VideoCandidate[];
  createdAt: string;
  updatedAt: string;
}

export type VideoCreditCosts = Record<VideoResolution, number>;

export type AvatarStageClipKind =
  | 'idle_loop'
  | 'action_clip'
  | 'scene_transition'
  | 'talking_script';

export type StageFramingPreset =
  | 'desk-half'
  | 'standing-full'
  | 'medium-waist'
  | 'custom';

export type StageActionTemplateCategory =
  | 'general'
  | 'ecommerce'
  | 'fashion-full'
  | 'knowledge'
  | 'transition';

export interface StageActionTemplatePublic {
  id: string;
  name: string;
  category: StageActionTemplateCategory;
  kind: AvatarStageClipKind;
  commandKey: string;
  commandLabel: string;
  durationSec: number;
  recommendedFramings: StageFramingPreset[];
  synopsis: string;
  defaultSpeechScript?: string;
  supportsProductImage?: boolean;
  tags: string[];
  order: number;
}

export interface AvatarStageSeamReport {
  seamScore: number;
  startMatchScore: number;
  endMatchScore: number;
  loopSelfMatchScore: number;
  pixelShiftTopPx?: number;
  pixelShiftMidPx?: number;
  pixelShiftBotPx?: number;
  maxPixelShiftPx?: number;
  fullResPsnrDb?: number;
  fullResSsim?: number;
  grade: 'seamless' | 'good' | 'noticeable';
  note: string;
  checkedAt: string;
}

export interface AvatarStageScene {
  id: string;
  name: string;
  description: string;
  framingPreset?: StageFramingPreset;
  backgroundRefUrl?: string;
  anchorImageUrl?: string;
  anchorSource?: 'persona_face' | 'generated' | 'uploaded';
  anchorStatus: 'idle' | 'generating' | 'ready' | 'error';
  anchorError?: string;
  qaReview?: VisionQaReview;
  createdAt: string;
  updatedAt: string;
}

export interface AvatarStageClipCandidate {
  id: string;
  videoUrl: string;
  coverImageUrl?: string;
  durationSec: number;
  resolution: VideoResolution;
  seamReport?: AvatarStageSeamReport;
  qaReview?: VisionQaReview;
  createdAt: string;
  isDemo?: boolean;
}

export interface AvatarStageClip {
  id: string;
  kind: AvatarStageClipKind;
  title: string;
  commandKey: string;
  commandLabel: string;
  sceneId: string;
  targetSceneId?: string;
  durationSec: number;
  resolution: VideoResolution;
  synopsis: string;
  speechScript?: string;
  extraProductImageUrl?: string;
  strictFirstLastFrame: boolean;
  autoPolishEdges: boolean;
  storyBeats: VideoStoryBeat[];
  directorSummary: string;
  hasPlannedScript: boolean;
  videoUrl?: string;
  coverImageUrl?: string;
  seamReport?: AvatarStageSeamReport;
  candidates?: AvatarStageClipCandidate[];
  selectedCandidateId?: string;
  qaReview?: VisionQaReview;
  generationStatus: 'idle' | 'queued' | 'planning' | 'generating' | 'ready' | 'error';
  generationProgressStage?: string;
  generationError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AvatarStageExportItem {
  id: string;
  title: string;
  clipIds: string[];
  videoUrl: string;
  durationSec: number;
  transitionMode: 'direct' | 'micro-blend';
  subtitleUrl?: string;
  hasBurnedSubtitles?: boolean;
  bgmTitle?: string;
  resolutionLabel?: string;
  createdAt: string;
}

export type StageCommandPriority = 'normal' | 'high';

export interface StageLivePolicy {
  cooldownSec: number;
  allowHighPriorityBypass: boolean;
}

export interface StageLiveQaItem {
  id: string;
  stageId: string;
  viewerName: string;
  question: string;
  answer: string;
  audioUrl?: string;
  ttsModel?: string;
  ttsVoice?: string;
  ttsError?: string;
  savedClipId?: string;
  createdAt: string;
}

export interface AvatarStageEntity {
  id: string;
  name: string;
  personaId: string;
  personaName: string;
  voiceDescriptor: string;
  webhookToken?: string;
  voiceSampleUrl?: string;
  voiceSampleName?: string;
  voiceCloneProvider?: string;
  voiceCloneId?: string;
  aspectRatio: VideoAspectRatio;
  resolution: VideoResolution;
  visualStyle?: PersonaVisualStyle;
  defaultSceneId: string;
  scenes: AvatarStageScene[];
  clips: AvatarStageClip[];
  exports: AvatarStageExportItem[];
  createdAt: string;
  updatedAt: string;
}

export interface StageCreditDurationTier {
  id: string;
  minSec: number;
  maxSec: number | null;
  multiplier: number;
  label: string;
}

export type StageBatchItemStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface StageBatchItem {
  clipId: string;
  title: string;
  commandLabel: string;
  resolution: VideoResolution;
  durationSec: number;
  estimatedCredits: number;
  actualCredits?: number;
  status: StageBatchItemStatus;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface StageBatchJob {
  batchId: string;
  stageId: string;
  status: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';
  concurrency: number;
  total: number;
  completed: number;
  failed: number;
  cancelled: number;
  currentClipId?: string;
  currentClipIds: string[];
  estimatedTotalCredits: number;
  spentCredits: number;
  items: StageBatchItem[];
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
}

export interface StageBatchEstimate {
  stageId: string;
  clipCount: number;
  estimatedTotalCredits: number;
  creditsRemaining?: number;
  sufficientCredits?: boolean;
  items: Array<{
    clipId: string;
    title: string;
    commandLabel: string;
    resolution: VideoResolution;
    durationSec: number;
    baseCost: number;
    multiplier: number;
    tierLabel: string;
    credits: number;
    hasAnchors: boolean;
    missingAnchorReason?: string;
  }>;
  durationTiers: StageCreditDurationTier[];
}

export interface StageBgmPreset {
  id: string;
  title: string;
  description: string;
}

export interface StageOrphanMediaCleanupReport {
  dryRun: boolean;
  scannedStageFileCount: number;
  referencedMediaCount: number;
  orphanCount: number;
  reclaimableBytes: number;
  reclaimableMb: number;
  deletedCount: number;
  freedBytes: number;
  freedMb: number;
  orphanFiles: Array<{
    fileName: string;
    mediaUrl: string;
    sizeBytes: number;
    updatedAt: string;
  }>;
}

export interface PersonaVisualStyle {
  category: VisualStyleCategory;
  presetId: string;
}

export interface VisualStylePresetPublic {
  id: string;
  category: VisualStyleCategory;
  name: string;
  shortLabel: string;
  tagline: string;
  order: number;
  isDefault?: boolean;
}

export type IpIdentitySource = 'real_twin' | 'virtual_ip';
export type IpContentForm = 'photo' | 'post' | 'video';

export interface IpStrategy {
  identitySource: IpIdentitySource;
  bioOneLiner: string;
  niche: string;
  targetAudience: string;
  voiceTone: string;
  catchphrases: string[];
  contentPillars: string[];
  primaryPlatforms: string[];
  forbiddenWords: string[];
  portraitConsentAt?: string;
}

export interface IpPlatformCardPublic {
  id: string;
  name: string;
  shortLabel: string;
  tagline: string;
  region: 'domestic' | 'overseas';
  order: number;
  defaultAspectRatio: AspectRatio;
  supportedAspectRatios: AspectRatio[];
  contentForms: IpContentForm[];
}

export type PhotoSceneCategory = 'lifestyle' | 'fashion' | 'workplace' | 'commerce' | 'outdoor';

export interface PhotoSceneTemplatePublic {
  id: string;
  name: string;
  category: PhotoSceneCategory;
  tagline: string;
  order: number;
  recommendedRatios: AspectRatio[];
  supportsProductImage?: boolean;
  tags: string[];
}

export type PhotoDegradePreset = 'off' | 'phone' | 'portrait' | 'daylight' | 'event' | 'film';

export interface PhotoRealismSkillPublic {
  id: string;
  name: string;
  shortLabel: string;
  tagline: string;
  sourceLabel: string;
  sourceUrl?: string;
  recommendedFor: string[];
  order: number;
  isDefault?: boolean;
  packageFormat?: 'directory' | 'single-file';
  subfileCount?: number;
  degradePreset?: PhotoDegradePreset;
  degradeStrength?: number;
}

export interface PhotoCampaignShotDraft {
  id: string;
  shotTitle: string;
  shotType: string;
  sceneDetail: string;
  poseAndMood: string;
}

export interface PhotoCampaignIdea {
  id: string;
  personaId: string;
  platformId?: string;
  platformName?: string;
  title: string;
  categoryLabel: string;
  hookReason: string;
  sceneSetting: string;
  outfitSuggestion: string;
  lightingMood: string;
  recommendedAspectRatio: AspectRatio;
  shots: PhotoCampaignShotDraft[];
  batchTheme?: string;
  directionHint?: string;
  generatedShootId?: string;
  createdAt: string;
}

export interface PhotoIdeaPreview {
  seriesTitle: string;
  directorSummary: string;
  aspectRatio: AspectRatio;
  shots: PhotoCampaignShotDraft[];
}

export type PhotoReferenceFusionMode = 'original' | 'close_vibe';

export interface IpPhotoShootEntity {
  id: string;
  personaId: string;
  personaName: string;
  title: string;
  sceneId: string;
  sceneName: string;
  campaignId?: string;
  platformId?: string;
  platformName?: string;
  aspectRatio: AspectRatio;
  outfitVariantId?: string;
  outfitNote?: string;
  customPromptNote?: string;
  productImageUrl?: string;
  productName?: string;
  styleReferenceImageUrl?: string;
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceSummary?: string;
  visualStyle?: PersonaVisualStyle;
  realismSkillId?: string;
  realismSkillName?: string;
  colabRefinerStrength?: PhotoRealismRefinerStrength;
  directorSummary?: string;
  plannedShotCount?: number;
  completedShotCount?: number;
  failedShotCount?: number;
  plannedShots?: PhotoCampaignShotDraft[];
  selectedCandidateId?: string;
  starred?: boolean;
  generationStatus: 'idle' | 'generating' | 'ready' | 'error';
  generationError?: string;
  candidates: CandidateImage[];
  createdAt: string;
  updatedAt: string;
}

export type PostOverlayTemplateId =
  | 'xhs-bold'
  | 'editorial'
  | 'minimal-card'
  | 'wechat-banner'
  | 'clean-photo';

export type PostOverlayThemeId =
  | 'warm-ivory'
  | 'obsidian-gold'
  | 'editorial-dark'
  | 'cream-sage';

export type PostSlideRole = 'cover' | 'scene' | 'point' | 'summary';

export interface IpPostSlide {
  id: string;
  index: number;
  role: PostSlideRole;
  sceneId?: string;
  visualBrief: string;
  imageUrl?: string;
  generationStatus: 'idle' | 'generating' | 'ready' | 'error';
  generationError?: string;
  qaReview?: VisionQaReview;
  overlayTemplate: PostOverlayTemplateId;
  overlayTheme: PostOverlayThemeId;
  overlayPosition: 'top' | 'bottom' | 'left';
  overlayBadge: string;
  overlayHeadline: string;
  overlaySubline: string;
  overlayFontScale: number;
}

export interface IpPostEntity {
  id: string;
  personaId: string;
  personaName: string;
  platformId: string;
  platformName: string;
  aspectRatio: AspectRatio;
  topic: string;
  title: string;
  titleOptions: string[];
  body: string;
  hashtags: string[];
  spokenScript: string;
  visualStyle?: PersonaVisualStyle;
  realismSkillId?: string;
  realismSkillName?: string;
  starred?: boolean;
  slides: IpPostSlide[];
  createdAt: string;
  updatedAt: string;
}

export interface StagePrefillHandoff {
  personaId: string;
  speechScript: string;
  title?: string;
  nonce: number;
}

export type IpAssetKind = 'anchor' | 'photo' | 'post' | 'video';

export interface IpAssetHubItem {
  id: string;
  kind: IpAssetKind;
  sourceId: string;
  subSource?: 'video_clip' | 'stage_clip' | 'stage_export';
  personaId: string;
  title: string;
  subtitle?: string;
  platformId?: string;
  platformName?: string;
  aspectRatio?: AspectRatio;
  previewUrl?: string;
  mediaUrls: string[];
  videoUrl?: string;
  itemCount: number;
  starred: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface IpAssetHubResponse {
  personaId: string;
  personaName: string;
  counts: {
    total: number;
    anchor: number;
    photo: number;
    post: number;
    video: number;
    starred: number;
  };
  items: IpAssetHubItem[];
}

export interface PersonaProfile {
  archetype: string;
  gender: PersonaGender;
  ageAndIdentity: string;
  countryAndEthnicity: string;
  backgroundAndOrigin: string;
  personalityAndTension: string;
  temperamentAndAppeal: string;
  facialAndBodyAnchor: string;
  hairstyleSummary: string[];
  outfitSummary: string[];
  colorPaletteNotes?: string;
  visualStyle?: PersonaVisualStyle;
  tags: string[];
  ipStrategy?: IpStrategy;
}

export interface VisionQaIssue {
  category: string;
  severity: 'high' | 'medium' | 'low';
  description: string;
  fixHint: string;
}

export interface VisionQaReview {
  status: 'pending' | 'pass' | 'warning' | 'error';
  summary: string;
  issues: VisionQaIssue[];
  hasAutoFix?: boolean;
  checkedAt: string;
}

export type PhotoRealismRefinerStrength = 'off' | 'light' | 'standard' | 'deep';

export interface PhotoRealismRefinerMeta {
  strength: Exclude<PhotoRealismRefinerStrength, 'off'>;
  denoise: number;
  guidance: number;
  steps: number;
  checkpointName: string;
  loraNames: string[];
  sourceCandidateId?: string;
  elapsedMs?: number;
  refinedAt: string;
}

export interface ColabPhotoRefinerPresetPublic {
  id: Exclude<PhotoRealismRefinerStrength, 'off'>;
  label: string;
  tagline: string;
  denoise: number;
  guidance: number;
}

export interface ColabPhotoRefinerStatus {
  online: boolean;
  ready: boolean;
  baseUrl?: string;
  gpuName?: string;
  vramGb?: number;
  checkpointName?: string;
  availableLoras: string[];
  missingAssets: string[];
  presets: ColabPhotoRefinerPresetPublic[];
  checkedAt: string;
  error?: string;
}

export interface CandidateImage {
  id: string;
  imageUrl: string;
  aspectRatio: AspectRatio;
  shotTitle?: string;
  shotType?: string;
  sceneDetail?: string;
  qaReview?: VisionQaReview;
  realismRefiner?: PhotoRealismRefinerMeta;
  createdAt: string;
}

export interface PersonaVariant {
  id: string;
  personaId: string;
  name: string;
  variantLabel: string;
  isFaceLockMaster: boolean;
  characterStandard: CharacterStandardId;
  aspectRatio: AspectRatio;
  viewSpec: string;
  committedImageUrl?: string;
  committedCandidateId?: string;
  candidates: CandidateImage[];
  generationStatus: 'idle' | 'generating' | 'ready' | 'error';
  generationError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RefineReferenceAttachment {
  id: string;
  name: string;
  imageUrl: string;
  source: 'yolioku' | 'upload' | 'face_lock' | 'self_base' | 'candidate';
  partHint?: CharacterRefinePart;
}

export interface PersonaEntity {
  id: string;
  name: string;
  tagline: string;
  roleBadge: string;
  coverImageUrl?: string;
  faceLockVariantId?: string;
  profile: PersonaProfile;
  variants: PersonaVariant[];
  starred?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VaultCatalogItem {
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
}

export interface VaultCatalogResponse {
  items: VaultCatalogItem[];
  totalMatched: number;
  counts: {
    all: number;
    face: number;
    hair: number;
    eyes: number;
    outfit: number;
  };
  totalLibraryCount: number;
  subCategories?: Array<{ label: string; count: number }>;
  strictPublicFaceMode?: boolean;
}

export type MembershipTier = 'free' | 'pro' | 'studio';

export interface AccountProfile {
  id: string;
  username: string;
  displayName: string;
  tier: MembershipTier;
  expiresAt: string | null;
  creditsRemaining: number;
  totalCreditsUsed: number;
  usedFirstMonthPromo: boolean;
  agreedCopyrightAt: string | null;
}

export interface BillingSkuSpec {
  id: string;
  name: string;
  shortLabel: string;
  tierGrant: MembershipTier | null;
  daysGrant: number;
  creditsGrant: number;
  originalPriceCny: number;
  salePriceCny: number;
  isFirstMonthPromo: boolean;
  highlight?: string;
  features: string[];
}

export interface PromoConfig {
  firstMonthPromoEnabled: boolean;
  discountRate: number;
  bannerTitle: string;
  bannerSubtitle: string;
  purchaseGuideText: string;
}

export interface LedgerSummaryEntry {
  id: string;
  type: 'grant' | 'redeem' | 'consume' | 'refund';
  creditsDelta: number;
  balanceAfter: number;
  note: string;
  createdAt: string;
}

export interface AccountMeResponse {
  user: AccountProfile;
  promo: PromoConfig;
  plans: BillingSkuSpec[];
  recentLedger: LedgerSummaryEntry[];
}

export interface AdminRedemptionCode {
  code: string;
  skuId: string;
  planName: string;
  tierGrant: MembershipTier | null;
  daysGrant: number;
  creditsGrant: number;
  faceValueCny: number;
  isFirstMonthPromo: boolean;
  batchTag: string;
  status: 'unused' | 'redeemed' | 'revoked';
  createdAt: string;
  expiresAt?: string;
  redeemedByName?: string;
  redeemedAt?: string;
}

export interface AdminCopyrightReport {
  id: string;
  itemId: string;
  itemTitle: string;
  itemThumbUrl?: string;
  reporterName: string;
  contact: string;
  reason: string;
  status: 'open' | 'taken_down' | 'dismissed';
  createdAt: string;
  resolvedAt?: string;
  resolutionNote?: string;
}

export interface AdminOverviewResponse {
  metrics: {
    userCount: number;
    paidMemberCount: number;
    totalCodes: number;
    redeemedCount: number;
    unusedCount: number;
    totalRevenueCny: number;
    totalGenerations: number;
    unitImageCostCny: number;
    unitAllInCostCny: number;
    estimatedImageOnlyCostCny: number;
    estimatedAllInCostCny: number;
    grossProfitCny: number;
    grossMarginPct: number;
    openCopyrightReports: number;
    hiddenItemCount: number;
    userUploadCount: number;
  };
  promo: PromoConfig;
  compliance: {
    strictPublicFaceMode: boolean;
    hiddenCatalogItemIds: string[];
  };
  skus: BillingSkuSpec[];
  codes: AdminRedemptionCode[];
  users: AccountProfile[];
  copyrightReports: AdminCopyrightReport[];
}
