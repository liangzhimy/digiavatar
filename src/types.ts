export type AspectRatio = '16:9' | '3:4' | '4:3' | '9:16' | '1:1';
export type CharacterStandardId =
  | 'model-gray-9head'
  | 'tt-face-master'
  | 'classic-white-8head';
export type CharacterRefinePart = 'face' | 'hair' | 'eyes' | 'outfit' | 'body' | 'pose';

export type BodyHeightRatio =
  | 'petite'
  | 'natural'
  | 'tall_slender'
  | 'runway_model';

export type BodyBuildType =
  | 'slim_delicate'
  | 'balanced_soft'
  | 'curvy_full'
  | 'toned_lean'
  | 'athletic_strong';

export type BodyUpperVolume = 'light' | 'balanced' | 'full' | 'prominent';

export type BodyLowerCurve =
  | 'slim_straight'
  | 'balanced'
  | 'curvy_hip'
  | 'athletic_glute';

export type BodyPostureStyle = 'poised' | 'relaxed' | 'graceful';

export type BodyGarmentFit = 'as_outfit' | 'tailored_contour' | 'fitted_base';

export interface PersonaBodyProfile {
  heightRatio?: BodyHeightRatio;
  build?: BodyBuildType;
  upperVolume?: BodyUpperVolume;
  lowerCurve?: BodyLowerCurve;
  posture?: BodyPostureStyle;
  garmentFit?: BodyGarmentFit;
  detailsNote?: string;
}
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

export type PhotoEditScope = 'whole_image_constrained' | 'masked_inpaint';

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
  photoShootDegradePreset?: PhotoDegradePreset;
  photoShootDegradeStrength?: number;
  photoShootFinishMode?: 'original' | 'degrade';
}

export type PhotoShootAngleIntent =
  | 'front'
  | 'left_profile'
  | 'right_profile'
  | 'high_angle'
  | 'low_angle'
  | 'closeup_expression';

export type GnmMultiviewAngleKey =
  | 'left_profile'
  | 'right_profile'
  | 'high_angle'
  | 'low_angle';

export type GnmExpressionPriorKey =
  | 'natural_smile'
  | 'bright_laugh'
  | 'playful_wink'
  | 'shy_look_down'
  | 'cool_glance';

export type PhotoExpressionTweakPresetId =
  | 'more_smile'
  | 'look_away'
  | 'gentle_tilt'
  | 'cool_calm'
  | 'soft_nod';

export interface GnmPhotogenicAngleProfile {
  bestProfileSide: 'left' | 'right' | 'balanced';
  bestYawDeg: number;
  recommendedPitch: 'slight_high' | 'eye_level' | 'slight_low';
  recommendedPitchDeg: number;
  avoidAngles: string[];
  gazeTips: string[];
  faceShape?: string;
  profileLabel?: string;
  summary: string;
}

export interface GnmIdentityPackPublic {
  personaId: string;
  personaName: string;
  sourceImageUrl: string;
  status: 'none' | 'building' | 'ready' | 'error';
  anglePreference?: GnmPhotogenicAngleProfile;
  multiview: Array<{
    angleKey: GnmMultiviewAngleKey;
    label: string;
    yawDeg: number;
    pitchDeg: number;
    realisticImageUrl: string;
  }>;
  priorCount: number;
  priorLabels: string[];
  builtAt?: string;
  updatedAt?: string;
  error?: string;
}

export interface GnmIdentityPackJobProgress {
  personaId: string;
  status: 'building' | 'ready' | 'error';
  stage: string;
  completedSteps: number;
  totalSteps: number;
  error?: string;
  startedAt: string;
  updatedAt: string;
}

export interface GnmIdentityPackStatusResponse {
  pack: GnmIdentityPackPublic;
  building: boolean;
  progress?: GnmIdentityPackJobProgress;
  deduped?: boolean;
}

export interface CandidateGnm3dPoseSummary {
  detected: boolean;
  yawDeg?: number;
  pitchDeg?: number;
  rollDeg?: number;
  tags?: string[];
  topExpression?: string;
  summary: string;
  checkedAt: string;
}

export interface PhotoShootPoseDiversityQa {
  status: 'pass' | 'warning';
  detectedCount: number;
  totalCount: number;
  yawSpreadDeg: number;
  pitchSpreadDeg: number;
  frontalClusterCount: number;
  similarAnglePairs: number;
  isFrontalCloneRisk: boolean;
  summary: string;
  suggestion?: string;
  checkedAt: string;
}

export interface PhotoCampaignShotDraft {
  id: string;
  shotTitle: string;
  shotType: string;
  sceneDetail: string;
  poseAndMood: string;
  angleIntent?: PhotoShootAngleIntent;
  expressionPreset?: GnmExpressionPriorKey;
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

export interface PhotoReferenceDna {
  lightingAndColor: string;
  cameraAndLens: string;
  environmentTexture: string;
  poseAndMood: string;
  sourceRealismRisk?: 'real_candid' | 'polished' | 'ai_or_heavy_filter';
  sourceRiskNote?: string;
}

export type PhotoLookbookCategory = 'cafe' | 'street' | 'travel' | 'home' | 'outdoor';

export interface PhotoLookbookItemPublic {
  id: string;
  title: string;
  category: PhotoLookbookCategory;
  tagline: string;
  imageUrl: string;
  recommendedRatio: AspectRatio;
  defaultFusionMode: PhotoReferenceFusionMode;
  vibeTags: string[];
  lightingHint: string;
  cameraHint: string;
  sampleIdea: string;
  outfitHint: string;
  sourceCredit: string;
  order: number;
  atmosphereNotes?: string;
}

export type PhotoReferenceSourceType = 'upload' | 'url' | 'web' | 'lookbook' | 'pose';

export type PoseLibraryCategory =
  | 'everyday'
  | 'fashion'
  | 'standing'
  | 'sitting-chair'
  | 'sitting-floor'
  | 'upper-body'
  | 'action-sport'
  | 'cinematic-dance';

export type PoseFraming = 'full-body' | 'half-body' | 'close-up';

export type PoseScope = 'photo-shoot' | 'persona' | 'gnm-lab' | 'video';

export type PoseStyleVariant = 'mannequin' | 'line';

export type PoseAngleKey = 'front' | 'threeQuarter' | 'side';

export type PoseVariantImages = Partial<
  Record<PoseStyleVariant, Partial<Record<PoseAngleKey, string>>>
>;

export interface PoseLibraryItemPublic {
  id: string;
  title: string;
  category: PoseLibraryCategory;
  categoryLabel: string;
  framing: PoseFraming;
  defaultStyle: PoseStyleVariant;
  defaultAngle: PoseAngleKey;
  imageUrl: string;
  variants: PoseVariantImages;
  recommendedRatio: AspectRatio;
  tags: string[];
  applicableScopes: PoseScope[];
  description: string;
  promptSpec?: string;
  order: number;
}

export interface PoseLibraryCatalogResponse {
  items: PoseLibraryItemPublic[];
  categories: Array<{ id: PoseLibraryCategory; label: string; count: number }>;
  total: number;
}

export interface PhotoReferenceItem {
  id: string;
  title: string;
  imageUrl: string;
  sourceType: PhotoReferenceSourceType;
  sourceUrl?: string;
  sourceCredit?: string;
  category?: string;
  tags: string[];
  dna?: PhotoReferenceDna;
  createdAt: string;
  updatedAt: string;
}

export interface WebLookbookPhotoItem {
  id: string;
  title: string;
  imageUrl: string;
  sourceUrl: string;
  pageUrl?: string;
  width?: number;
  height?: number;
  sourceCredit: string;
  source: 'wikimedia' | 'local_fallback';
  category?: string;
  tagline?: string;
  recommendedRatio?: AspectRatio;
  defaultFusionMode?: PhotoReferenceFusionMode;
}

export interface WebLookbookSearchResult {
  items: WebLookbookPhotoItem[];
  source: 'wikimedia' | 'local_fallback';
  query: string;
  expandedQuery: string;
}

export interface PhotoChannelTopic {
  id: string;
  label: string;
  query: string;
  femaleQuery?: string;
  maleQuery?: string;
}

export interface PhotoChannelPublic {
  id: string;
  name: string;
  tagline: string;
  order: number;
  isPersonalized?: boolean;
  topics: PhotoChannelTopic[];
}

export interface RealPhotoFeedItem {
  id: string;
  title: string;
  /** 前端展示用代理缩略图 URL（/api/photo-feed/proxy-image?url=... 或本地 /lookbook/...） */
  previewUrl: string;
  /** 用于点击「拍同款」时服务端采入的高清原图 URL */
  sourceUrl: string;
  /** 稳定可访问的备选 CDN 图片 URL（如百度 middleURL/thumbURL），原图 403/超时时自动降级 */
  fallbackUrl?: string;
  width: number;
  height: number;
  aspectRatio: number;
  sourceEngine: 'baidu' | 'bing' | 'wikimedia' | 'local';
  topicLabel?: string;
}

export interface RealPhotoFeedSearchResult {
  items: RealPhotoFeedItem[];
  page: number;
  hasMore: boolean;
  source: 'baidu' | 'bing' | 'wikimedia' | 'local_fallback';
  activeQuery: string;
  activeLabel: string;
}

export interface PersonaFeedSummary {
  personaId: string;
  personaName: string;
  gender: 'female' | 'male' | 'neutral';
  subjectQualifier: string;
  styleHints: string[];
  nicheHints: string[];
}

export interface PhotoFeedChannelsResponse {
  channels: PhotoChannelPublic[];
  defaultChannelId: string;
  personaSummary?: PersonaFeedSummary;
}

export interface DailyPhotoPickCard {
  id: string;
  title: string;
  tagline: string;
  topicLabel: string;
  query: string;
  previewUrl: string;
  sourceUrl: string;
  fallbackUrl?: string;
  recommendedShots: 2 | 4 | 6;
  storylineMode: boolean;
}

export interface SimilarPhotoFeedResult {
  items: RealPhotoFeedItem[];
  derivedQuery: string;
  dnaSummary?: string;
  source: string;
}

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
  poseRefId?: string;
  poseRefImageUrl?: string;
  poseRefTitle?: string;
  extraStyleReferenceUrls?: string[];
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceSummary?: string;
  storylineMode?: boolean;
  visualStyle?: PersonaVisualStyle;
  realismSkillId?: string;
  realismSkillName?: string;
  effectiveFinishMode?: 'original' | 'degrade' | 'colab_refiner';
  colabRefinerStrength?: PhotoRealismRefinerStrength;
  useGnm3dGuidance?: boolean;
  candidStoryMode?: boolean;
  gnmGuidanceApplied?: boolean;
  gnmPoseStealApplied?: boolean;
  poseDiversityQa?: PhotoShootPoseDiversityQa;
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
  bodyProfile?: PersonaBodyProfile;
  tags: string[];
  ipStrategy?: IpStrategy;
}

export type VisionQaErrorCode =
  | 'qa_invalid_output'
  | 'qa_timeout'
  | 'qa_provider_unavailable'
  | 'qa_channel_unsupported'
  | 'qa_image_unreadable'
  | 'qa_reference_missing'
  | 'qa_unknown';

export type VisionQaDimensionKey =
  | 'identity'
  | 'lighting'
  | 'anatomy_contact'
  | 'intent'
  | 'product';

export type VisionQaDimensionStatus = 'pass' | 'issue' | 'not_verifiable' | 'not_applicable';

export interface VisionQaDimensionReport {
  dimension: VisionQaDimensionKey;
  status: VisionQaDimensionStatus;
  summary: string;
}

export interface VisionQaIssue {
  category: string;
  severity: 'high' | 'medium' | 'low';
  description: string;
  fixHint: string;
  region?: string;
  evidence?: string;
  targetFix?: string;
}

export interface VisionQaReview {
  status: 'pending' | 'pass' | 'warning' | 'error';
  summary: string;
  issues: VisionQaIssue[];
  dimensions?: VisionQaDimensionReport[];
  hasAutoFix?: boolean;
  errorCode?: VisionQaErrorCode;
  retryable?: boolean;
  actionHint?: 'retry_qa' | 'apply_fix' | 'none';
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
  source?: 'upload' | 'generated';
  shotTitle?: string;
  shotType?: string;
  sceneDetail?: string;
  editScope?: PhotoEditScope;
  parentCandidateId?: string;
  angleIntent?: PhotoShootAngleIntent;
  expressionTweakPreset?: PhotoExpressionTweakPresetId;
  gnm3dPoseSummary?: CandidateGnm3dPoseSummary;
  qaReview?: VisionQaReview;
  realismRefiner?: PhotoRealismRefinerMeta;
  favorite?: boolean;
  createdAt: string;
}

export type IpPhotoCandidate = CandidateImage;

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

// ==================== 数字人 AI 自主运营前端类型 ====================

export type OpAutonomyMode = 'strict_plan' | 'flexible_daily' | 'explore_interests';

export interface OpPersonaLifeExtension {
  city: string;
  occupation: string;
  personality: string;
  values: string[];
  interests: string[];
  hobbies: string[];
  strengths: string[];
  flaws: string[];
  lifestyleHabits: string[];
  spendingHabits: string;
  socialHabits: string;
  expressionStyle: string;
  longTermGoals: string[];
  currentGoal: string;
  tabooZones: string[];
  disclosureText: string;
  companionSummary?: string;
}

export interface OpBudgetConfig {
  perPostUnits: number;
  dailyUnits: number;
  monthlyUnits: number;
}

export interface OpProfileRecord {
  personaId: string;
  ownerUserId: string;
  revision: number;
  enabled: boolean;
  autonomyMode: OpAutonomyMode;
  timezone: string;
  wakeTimeLocal: string;
  postsPerWeek: number;
  maxPostsPerDay: number;
  restWeekdays: number[];
  budget: OpBudgetConfig;
  allowAutoReshoot: boolean;
  maxReshootPerShot: number;
  primaryPlatformId: string;
  personaExtension: OpPersonaLifeExtension;
  lockedFields: string[];
  createdAt: string;
  updatedAt: string;
}

export interface OpActivationValidation {
  valid: boolean;
  missingFields: Array<{ field: string; message: string; remediation: string }>;
}

export interface OpPreviewResult {
  personaId: string;
  profileRevision: number;
  timezone: string;
  startDate: string;
  days: Array<{
    dayIndex: number;
    localDate: string;
    weekday: number;
    weekdayLabel: string;
    isRestDay: boolean;
    plannedCreation: boolean;
    focusPillar?: string;
    summary: string;
    estimatedMinUnits: number;
    estimatedMaxUnits: number;
  }>;
  plannedPostCount: number;
  estimatedWeeklyMinUnits: number;
  estimatedWeeklyMaxUnits: number;
  budgetCheck: {
    withinMonthlyLimit: boolean;
    withinDailyLimit: boolean;
    warnings: string[];
  };
}

export interface OpRunRecord {
  id: string;
  personaId: string;
  profileRevision: number;
  status: 'planned' | 'running' | 'pausing' | 'paused' | 'cancelled' | 'completed';
  startLocalDate: string;
  endLocalDate: string;
  timezone: string;
  nextRunAt: string | null;
  randomSeed: number;
  lastHeartbeatAt: string | null;
  pauseReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OpJobRecord {
  id: string;
  runId: string;
  personaId: string;
  localDate: string;
  step: string;
  planRevision: number;
  status: 'queued' | 'running' | 'reconciling' | 'succeeded' | 'failed' | 'skipped' | 'cancelled';
  attempt: number;
  maxAttempts: number;
  nextRunAt: string;
  errorCode: string | null;
  errorMessage: string | null;
  resultRef: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface OpDailyStateRecord {
  id: string;
  localDate: string;
  mood: string;
  energy: number;
  weather: string;
  statusSummary: string;
  isRestDay: boolean;
  restReason: string | null;
  activeGoal: string;
  notes: string;
}

export interface OpLifeEventRecord {
  id: string;
  localDate: string;
  startTime: string;
  endTime: string;
  title: string;
  category: string;
  location: string;
  participants: string[];
  props: string[];
  actionSummary: string;
  state: 'planned' | 'completed' | 'cancelled' | 'skipped';
  dependsOnEventId: string | null;
  arcTitle: string | null;
  isLocked: boolean;
  isRandomEvent: boolean;
  outcome: string | null;
  revision: number;
}

export interface OpMemoryRecord {
  id: string;
  personaId: string;
  kind:
    | 'identity'
    | 'experience'
    | 'relationship'
    | 'item'
    | 'place'
    | 'operation'
    | 'unfinished_promise'
    | 'user_intervention';
  factClass: 'locked_setting' | 'fictional_story' | 'verified_fact' | 'operation_observation';
  title: string;
  content: string;
  eventDate: string | null;
  participants: string[];
  items: string[];
  places: string[];
  tags: string[];
  isLocked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface OpContentPlanRecord {
  id: string;
  localDate: string;
  eventId: string | null;
  revision: number;
  status: 'planned' | 'selected' | 'skipped' | 'produced' | 'superseded';
  platformId: string;
  pillar: string;
  angle: string;
  title: string;
  layoutMode: 'life_album' | 'knowledge_card';
  selectedReason: string | null;
  skipReason: string | null;
  cameraSignature: string;
  estimatedUnits: number;
  candidates: Array<{
    candidateKey: string;
    title: string;
    angle: string;
    cameraSignature: string;
    rationale: string;
    scores: { total: number };
    rejectedReason?: string;
  }>;
}

export interface OpCalendarDay {
  localDate: string;
  dailyState: OpDailyStateRecord | null;
  events: OpLifeEventRecord[];
  contentPlans: OpContentPlanRecord[];
  jobs: OpJobRecord[];
}

export interface OpWorkIssue {
  level: 'must_fix' | 'needs_confirm' | 'suggestion';
  category: string;
  location: string;
  message: string;
  fixAction: string;
}

export interface OpWorkRevision {
  id: string;
  workId: string;
  revision: number;
  contentHash: string;
  orderedCandidateIds: string[];
  snapshot: {
    title: string;
    titleOptions: string[];
    body: string;
    hashtags: string[];
    spokenScript: string;
    disclosureText: string;
    layoutMode: 'life_album' | 'knowledge_card';
    authorizationOk: boolean;
    slides: Array<{
      index: number;
      candidateId: string;
      shotId?: string;
      methodId?: string;
      imageUrl: string;
      caption: string;
      overlayTemplate: string;
    }>;
    factSources: Array<{ type: string; id: string; summary: string }>;
    selectionRationale: string;
  };
  issues: OpWorkIssue[];
  changeNote: string;
  createdAt: string;
}

export interface OpWorkRecord {
  id: string;
  personaId: string;
  runId: string | null;
  planId: string;
  shootId: string;
  postId: string;
  localDate: string;
  platformId: string;
  status: 'draft' | 'qa_checking' | 'pending_review' | 'approved' | 'exported' | 'discarded';
  latestRevision: number;
  approvedRevision: number | null;
  approvedContentHash: string | null;
  exportedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OpWorkListItem {
  work: OpWorkRecord;
  latestRevisionData: OpWorkRevision | null;
}

export interface OpBudgetSummary {
  personaId: string;
  localDate: string;
  localMonth: string;
  limits: OpBudgetConfig;
  dailySettled: number;
  dailyReserved: number;
  dailyRemaining: number;
  monthlySettled: number;
  monthlyReserved: number;
  monthlyRemaining: number;
  accountCreditsRemaining: number;
  reconcilingCount: number;
}

export interface OpCostReservationRecord {
  id: string;
  operationKey: string;
  billingPeriodMonth: string;
  billingPeriodDate: string;
  reservedUnits: number;
  actualUnits: number | null;
  billingRef: string | null;
  status: 'reserved' | 'settled' | 'released' | 'reconciling';
  note: string;
  createdAt: string;
}

export interface OpOverviewResponse {
  personaId: string;
  localDate: string;
  operationalStatus: 'unconfigured' | 'running' | 'rest' | 'low_budget' | 'failed' | 'paused';
  configured: boolean;
  profile: OpProfileRecord;
  validation: OpActivationValidation;
  globalStop: { emergencyStop: boolean; reason: string | null; updatedAt: string };
  activeRun: OpRunRecord | null;
  todayState: OpDailyStateRecord | null;
  todayEvents: OpLifeEventRecord[];
  weekCalendar: OpCalendarDay[];
  pendingReviewCount: number;
  totalWorksCount: number;
  recentWorks: OpWorkListItem[];
  recentJobs: OpJobRecord[];
  budget: OpBudgetSummary;
  alerts: Array<{ level: 'error' | 'warning' | 'info'; message: string; action: string }>;
}

export interface OpVerifiedExportManifest {
  workId: string;
  revision: number;
  contentHash: string;
  platformId: string;
  title: string;
  body: string;
  hashtags: string[];
  spokenScript: string;
  disclosureText: string;
  copyText: string;
  files: Array<{
    filename: string;
    index: number;
    candidateId: string;
    imageUrl: string;
    caption: string;
  }>;
  declarationChecklist: string[];
  exportedAt: string;
}
