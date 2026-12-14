export type AspectRatio = '16:9' | '3:4' | '4:3' | '9:16' | '1:1';

export type CharacterStandardId =
  | 'model-gray-9head'
  | 'tt-face-master'
  | 'classic-white-8head';

export type CharacterRefinePart = 'face' | 'hair' | 'eyes' | 'outfit';

export type PersonaGender = 'female' | 'male' | 'nonbinary' | 'unspecified';

export type VisualStyleCategory = 'realistic' | 'cg' | 'comic';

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

export interface VisualStyleOverlayMetadata extends VisualStylePresetPublic {
  filePath: string;
  contentHash: string;
  content: string;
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
  suggestedFixPrompt?: string;
  checkedAt: string;
  rubricSource: string;
}

export interface CandidateImage {
  id: string;
  imageUrl: string;
  prompt: string;
  viewSpec: string;
  aspectRatio: AspectRatio;
  skillIdUsed: string;
  skillHashSignature: string;
  modelLabel: string;
  referenceUrls: string[];
  qaReview?: VisionQaReview;
  createdAt: string;
}

export interface PersonaVariant {
  id: string;
  personaId: string;
  name: string;
  variantLabel: string;
  isFaceLockMaster: boolean;
  characterStandard: CharacterStandardId;
  preferredSkillId: string;
  aspectRatio: AspectRatio;
  viewSpec: string;
  contextNote: string;
  prompt: string;
  promptLockedByUser?: boolean;
  promptHashSignature?: string;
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
  yoliokuId?: string;
}

export interface RefineProposal {
  id: string;
  variantId: string;
  title: string;
  replySummary: string;
  prompt: string;
  aspectRatio: AspectRatio;
  skillId: string;
  referenceSlots: Array<{
    index: number;
    name: string;
    imageUrl: string;
    role: string;
  }>;
  batchCount: 1 | 2 | 4;
  status: 'pending' | 'running' | 'applied' | 'skipped' | 'error';
  error?: string;
  appliedCandidateIds?: string[];
  createdAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  references?: RefineReferenceAttachment[];
  proposal?: RefineProposal;
  skillTrace?: {
    activatedSkills: string[];
    readReferences: string[];
    loadedOverlays: string[];
  };
  createdAt: string;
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
  chatMessages: ChatMessage[];
  starred?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface YoliokuCatalogItem {
  id: string;
  sourceId?: string;
  part: CharacterRefinePart;
  title: string;
  categoryLabel: string;
  rawCategory?: string;
  tags: string[];
  thumbUrl?: string;
  fullImageUrl?: string;
  remoteThumbPath?: string;
  remoteFullPath?: string;
  promptHint: string;
  heat?: number;
  bio?: string;
  source: 'yolioku-local' | 'yolioku-live' | 'curated-preset';
}

export interface YoliokuSyncMetadata {
  lastSyncedAt?: string;
  syncedMode: 'none' | 'public' | 'authenticated';
  materialCount: number;
  remoteTotal: number;
  idolCount: number;
  downloadedImageCount: number;
  limited: boolean;
}

export type SkillStage = 'character' | 'costume' | 'video';

export type VideoProviderType = 'volcengine-seedance' | 'minimax-h3';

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
  enginePrompt: string;
  storyBeats: VideoStoryBeat[];
  durationSec: number;
  aspectRatio: VideoAspectRatio;
  resolution: VideoResolution;
  providerUsed: VideoProviderType;
  modelLabel: string;
  skillIdUsed: string;
  skillHashSignature: string;
  referenceUrls: string[];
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
  enginePrompt: string;
  enginePromptHashSignature?: string;
  skillIdUsed?: string;
  continueFromClipId?: string;
  continueFromFrameUrl?: string;
  candidates: VideoCandidate[];
  committedCandidateId?: string;
  committedVideoUrl?: string;
  generationStatus: 'idle' | 'planning' | 'generating' | 'ready' | 'error';
  generationProgressStage?: string;
  generationError?: string;
  directorMessages: VideoDirectorMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface SkillMetadata {
  id: string;
  name: string;
  version: string;
  stage: SkillStage;
  readonly: boolean;
  isDefaultForStage: boolean;
  packageFormat: 'directory' | 'single-file';
  description: string;
  filePath: string;
  packageDir: string | null;
  availableSubfiles: string[];
  contentHash: string;
  group: 'default' | 'legacy' | 'custom';
}

export interface OverlayMetadata {
  id: string;
  name: string;
  stage: string;
  appliesTo: string[];
  scopes: string[];
  filePath: string;
  contentHash: string;
  content: string;
}

export interface ProviderSettings {
  agentProvider: 'openai' | 'deepseek';
  openaiBaseUrl: string;
  openaiApiKey: string;
  openaiModel: string;
  deepseekBaseUrl: string;
  deepseekApiKey: string;
  deepseekModel: string;
  imageBaseUrl: string;
  imageApiKey: string;
  imageModel: string;
  videoProvider: VideoProviderType;
  seedanceBaseUrl: string;
  seedanceApiKey: string;
  seedanceModel: string;
  seedanceApiFormat: 'auto' | 'ark-tasks' | 'openai-videos';
  minimaxBaseUrl: string;
  minimaxSteps: number;
  defaultVideoResolution: VideoResolution;
  defaultBatchCount: 1 | 2 | 4;
  enableVisionQa: boolean;
  theme: 'atelier-light' | 'darkroom';
}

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

export interface StageActionTemplateMetadata extends StageActionTemplatePublic {
  filePath: string;
  contentHash: string;
  directorNotes: string;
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
  enginePrompt: string;
  enginePromptHashSignature?: string;
  skillIdUsed?: string;
  videoUrl?: string;
  coverImageUrl?: string;
  seamReport?: AvatarStageSeamReport;
  candidates?: AvatarStageClipCandidate[];
  selectedCandidateId?: string;
  qaReview?: VisionQaReview;
  pendingJobUserId?: string;
  pendingJobCredits?: number;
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

export interface AppStoreData {
  version: number;
  personas: PersonaEntity[];
  videoClips?: VideoClipEntity[];
  avatarStages?: AvatarStageEntity[];
  favoriteYoliokuIds: string[];
  settings: Partial<ProviderSettings>;
  updatedAt: string;
}
