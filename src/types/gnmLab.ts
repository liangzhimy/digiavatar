export interface GnmPoseDeg {
  yaw: number;
  pitch: number;
  roll: number;
}

export interface GnmOpenxrSummary {
  top: Array<{ index: number; label: string; value: number }>;
  weights68: number[];
}

export interface GnmWorkerHealth {
  reachable: boolean;
  baseUrl: string;
  gpu?: string;
  vramMb?: number;
  jaxVersion?: string;
  jaxDevices?: string[];
  mitsubaVariant?: string;
  modelsLoaded?: string[];
  presets?: {
    expressions: string[];
    genders: string[];
    ethnicities: string[];
    sampleVideos: Array<{ id: string; label: string }>;
  };
  error?: string;
  checkedAt: string;
}

export interface GnmIdentityProfilePublic {
  personaId: string;
  personaName: string;
  sourceImageUrl: string;
  quality: 'fast' | 'high';
  vertexCount: number;
  poseDeg: GnmPoseDeg;
  overlayUrl: string;
  landmarksUrl: string;
  canonicalClayUrl: string;
  canonicalDepthUrl: string;
  objUrl: string;
  openxr: GnmOpenxrSummary;
  timingSec: number;
  createdAt: string;
  hasIdentityVector: boolean;
}

export interface GnmPriorRenderRecord {
  id: string;
  mode: 'director' | 'blend' | 'random';
  personaId?: string;
  personaName?: string;
  personaIdB?: string;
  personaNameB?: string;
  blendWeight?: number;
  randomSpec?: { gender: string; ethnicity: string; seed?: number };
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  eyeYawDeg: number;
  eyePitchDeg: number;
  expressionPreset: string;
  expressionIntensity: number;
  clayUrl: string;
  depthUrl: string;
  normalUrl: string;
  objUrl?: string;
  openxr: GnmOpenxrSummary;
  timingSec: number;
  createdAt: string;
  generatedShots?: {
    guidedImageUrl?: string;
    baselineImageUrl?: string;
    sceneNote?: string;
    modelLabel?: string;
    generatedAt: string;
  };
}

export interface GnmVideoTransferRecord {
  id: string;
  targetPersonaId?: string;
  targetPersonaName?: string;
  sourceLabel: string;
  frameCount: number;
  fps: number;
  comparisonVideoUrl: string;
  openxrJsonUrl: string;
  topChannels: Array<{
    index: number;
    label: string;
    peak: number;
    mean: number;
    series: number[];
  }>;
  poseSummary: {
    yawRange: [number, number];
    pitchRange: [number, number];
  };
  timingSec: number;
  createdAt: string;
}

export interface GnmPoseAnalysisRecord {
  id: string;
  personaId?: string;
  personaName?: string;
  items: Array<{
    id: string;
    label: string;
    sourceImageUrl: string;
    detected: boolean;
    poseDeg?: GnmPoseDeg;
    meanSigmaPx?: number;
    tags?: string[];
    topOpenxr?: Array<{ index: number; label: string; value: number }>;
    landmarksUrl?: string;
    error?: string;
    timingSec: number;
  }>;
  timingSec: number;
  createdAt: string;
}

export type GnmStudioPackType = 'ab-arena' | 'xhs-4shot' | 'emoji-4pack';

export interface GnmStudioShotItem {
  id: string;
  shotTitle: string;
  poseSummary: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  expressionPreset: string;
  clayUrl: string;
  depthUrl: string;
  guidedImageUrl: string;
  baselineImageUrl?: string;
  modelLabel?: string;
}

export interface GnmStudioPackRecord {
  id: string;
  packType: GnmStudioPackType;
  packTitle: string;
  personaId: string;
  personaName: string;
  sourceImageUrl: string;
  sceneNote: string;
  aspectRatio: '16:9' | '3:4' | '4:3' | '9:16' | '1:1';
  shots: GnmStudioShotItem[];
  savedShootId?: string;
  timingSec: number;
  createdAt: string;
}

export interface GnmStudioCastingRecord {
  id: string;
  mode: 'blend' | 'random';
  personaIdA?: string;
  personaNameA?: string;
  personaIdB?: string;
  personaNameB?: string;
  blendWeight?: number;
  randomSpec?: { gender: string; ethnicity: string; seed: number };
  clayUrl: string;
  depthUrl: string;
  objUrl?: string;
  portraitImageUrl: string;
  extraNote?: string;
  modelLabel?: string;
  appliedPersonaId?: string;
  appliedPersonaName?: string;
  timingSec: number;
  createdAt: string;
}

export interface GnmFaceMetrics {
  faceShape: string;
  profileLabel: string;
  faceAspectRatio: number;
  jawTaperRatio: number;
  profileDepthRatio: number;
  recommendedHairstyles: string[];
  avoidHairstyles: string[];
  summary: string;
}

export type GnmStickerScriptId =
  | 'office'
  | 'romance'
  | 'blogger'
  | 'festival'
  | 'gossip'
  | 'unhinged'
  | 'livestream'
  | 'duo-couple'
  | 'duo-bestie'
  | 'duo-office'
  | 'custom'
  | 'mix-pick';

export type StickerCameraAngleId =
  | 'classic-bust'
  | 'wide-05x'
  | 'top-down-puppy'
  | 'low-angle-boss'
  | 'peek-corner'
  | 'tilt-layflat'
  | 'hand-gesture'
  | 'prop-vibe';

export type StickerExpressionCategory =
  | 'happy'
  | 'plead'
  | 'gossip'
  | 'angry'
  | 'slacking'
  | 'social';

export type StickerAngleMode = 'cinematic-mix' | 'classic-headshot';

export interface StickerCameraAnglePublic {
  id: StickerCameraAngleId;
  label: string;
  shortLabel: string;
  badge: string;
  desc: string;
  defaultYawDeg: number;
  defaultPitchDeg: number;
  defaultRollDeg: number;
}

export interface StickerExpressionPresetPublic {
  id: string;
  category: StickerExpressionCategory;
  categoryLabel: string;
  label: string;
  defaultCaption: string;
  moodLabel: string;
  expressionPreset: string;
  expressionIntensity: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  eyeYawDeg: number;
  eyePitchDeg: number;
  cameraAngle: StickerCameraAngleId;
  gestureProp?: string;
  exprDesc: string;
  decal: StickerDecalId;
}
export type GnmStickerStyleId =
  | 'realistic'
  | 'film-anime'
  | 'chibi-3d'
  | 'crayon-doodle'
  | 'retro-pixel'
  | 'plush-felt'
  | 'ink-meme';
export type StickerGifMotion =
  | 'bounce'
  | 'wiggle'
  | 'shake'
  | 'pulse'
  | 'pop-in'
  | 'party'
  | 'zoom-drama'
  | 'headbang'
  | 'float-spin'
  | 'glitch-vibe';
export type StickerComboGifRhythm = 'rapid-ghost' | 'contrast-flip' | 'dramatic-combo';
export type StickerCaptionRewriteThemeId =
  | 'cantonese'
  | 'sichuan'
  | 'unhinged-00s'
  | 'office-snark'
  | 'sweet-coquette'
  | 'custom';
export interface StickerCaptionRewriteThemeMeta {
  id: StickerCaptionRewriteThemeId;
  label: string;
  badge: string;
  desc: string;
}
export type GnmMirrorCategory = 'hairstyle' | 'makeup' | 'accessory';

export type StickerCutoutShape = 'die-cut' | 'rounded-card' | 'polaroid';
export type StickerCaptionStyle =
  | 'meme-pop'
  | 'candy-bubble'
  | 'ink-pill'
  | 'cinema-sub'
  | 'stamp-bold'
  | 'wechat-classic'
  | 'neon-glow'
  | 'clean-none';
export type StickerDecalId =
  | 'none'
  | 'sparkle'
  | 'anger'
  | 'sweat'
  | 'heart'
  | 'fire'
  | 'question'
  | 'music'
  | 'clover'
  | 'tears'
  | 'lightning'
  | 'crown'
  | 'blush'
  | 'dizzy'
  | 'star-eyes';
export type StickerTextPosition = 'bottom' | 'top';
export type StickerTextSize = 'normal' | 'large';
export type StickerPosterTheme = 'cream-journal' | 'wechat-pop' | 'dark-neon' | 'xhs-cover';

export interface StickerStyleConfig {
  cutoutShape: StickerCutoutShape;
  captionStyle: StickerCaptionStyle;
  decal: StickerDecalId;
  textPosition: StickerTextPosition;
  textSize: StickerTextSize;
}

export interface StickerCustomSlotDraft {
  caption: string;
  moodLabel: string;
  exprDesc: string;
  expressionPreset: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  eyeYawDeg?: number;
  eyePitchDeg?: number;
  cameraAngle?: StickerCameraAngleId;
  gestureProp?: string;
  expressionIntensity?: number;
  decal?: StickerDecalId;
}

export interface StickerScriptPlanResponse {
  title: string;
  subtitle: string;
  idea: string;
  source: 'llm' | 'fallback';
  slots: StickerCustomSlotDraft[];
}

export interface GnmPoseStealRecord {
  id: string;
  personaId: string;
  personaName: string;
  personaSourceUrl: string;
  referenceImageUrl: string;
  sceneNote: string;
  aspectRatio: '16:9' | '3:4' | '4:3' | '9:16' | '1:1';
  stolenPoseDeg: GnmPoseDeg;
  stolenTags: string[];
  clayUrl: string;
  depthUrl: string;
  resultImageUrl: string;
  modelLabel?: string;
  savedShootId?: string;
  timingSec: number;
  createdAt: string;
}

export type GnmMoldMode =
  | 'auto-offline'
  | 'offline-3d-rig'
  | 'static-library'
  | 'remote-live'
  | 'direct-no-mold';

export interface GnmOfflineEngineStatus {
  ready: boolean;
  rigReady: boolean;
  rigExpressionCount: number;
  rigExpressions: string[];
  staticMoldCount: number;
  personaObjIds: string[];
  remoteOnline: boolean;
  recommendedMode: GnmMoldMode;
  activeTierLabel: string;
}

export interface GnmOfflineBakeJob {
  kind: 'rig' | 'molds';
  status: 'idle' | 'running' | 'completed' | 'cancelled' | 'error';
  completed: number;
  total: number;
  skipped: number;
  currentLabel: string;
  startedAt?: string;
  updatedAt: string;
  finishedAt?: string;
  error?: string;
}

export interface GnmOfflineBakeStatusResponse {
  offlineEngine: GnmOfflineEngineStatus;
  rigJob: GnmOfflineBakeJob;
  moldsJob: GnmOfflineBakeJob;
}

export interface GnmOfflineRenderPreviewResponse {
  clayUrl: string;
  depthUrl: string;
  timingMs: number;
  source: string;
  vertexCount: number;
  hasExpressionDelta: boolean;
}

export interface GnmStickerItem {
  id: string;
  caption: string;
  moodLabel: string;
  rawImageUrl: string;
  stickerUrl: string;
  clayUrl: string;
  moldSource?: string;
  expressionPreset?: string;
  yawDeg?: number;
  pitchDeg?: number;
  rollDeg?: number;
  eyeYawDeg?: number;
  eyePitchDeg?: number;
  cameraAngle?: StickerCameraAngleId;
  cameraAngleLabel?: string;
  gestureProp?: string;
  exprDesc?: string;
  styleConfig?: StickerStyleConfig;
  gifUrl?: string;
  gifMotion?: StickerGifMotion;
  favorited?: boolean;
  updatedAt?: string;
}

export interface GnmStickerPackRecord {
  id: string;
  subjectLabel: string;
  personaId?: string;
  sourceImageUrl: string;
  scriptId: GnmStickerScriptId;
  scriptTitle: string;
  styleId: GnmStickerStyleId;
  styleTitle: string;
  angleMode?: StickerAngleMode;
  moldMode?: GnmMoldMode;
  items: GnmStickerItem[];
  posterUrl: string;
  posterTheme?: StickerPosterTheme;
  defaultStyleConfig?: StickerStyleConfig;
  packGifUrl?: string;
  isDuo?: boolean;
  partnerLabel?: string;
  partnerPersonaId?: string;
  partnerSourceImageUrl?: string;
  comboGifUrl?: string;
  comboGifRhythm?: StickerComboGifRhythm;
  comboGifItemIds?: string[];
  savedShootId?: string;
  modelLabel?: string;
  timingSec: number;
  createdAt: string;
}

export interface GnmStickerJobStatus {
  jobId: string;
  status: 'running' | 'completed' | 'failed';
  phase: 'identity' | 'molds' | 'rendering' | 'poster' | 'done' | 'error';
  phaseLabel: string;
  totalCount: number;
  completedMolds: number;
  completedItems: number;
  moldUrls: string[];
  items: GnmStickerItem[];
  pack?: GnmStickerPackRecord;
  error?: string;
  startedAt: string;
  updatedAt: string;
}

export interface GnmMirrorViewItem {
  angleKey: 'front' | 'left30' | 'right45';
  viewLabel: string;
  yawDeg: number;
  pitchDeg: number;
  imageUrl: string;
  clayUrl: string;
}

export interface GnmMirrorSessionRecord {
  id: string;
  subjectLabel: string;
  personaId?: string;
  sourceImageUrl: string;
  category: GnmMirrorCategory;
  presetId: string;
  presetLabel: string;
  customNote?: string;
  faceMetrics: GnmFaceMetrics;
  views: GnmMirrorViewItem[];
  tonyCardUrl: string;
  modelLabel?: string;
  timingSec: number;
  createdAt: string;
}

export interface GnmProductsOverviewResponse {
  poseSteals: GnmPoseStealRecord[];
  stickerPacks: GnmStickerPackRecord[];
  mirrorSessions: GnmMirrorSessionRecord[];
  offlineEngine?: GnmOfflineEngineStatus;
  catalogs: {
    stickerScripts: Array<{
      id: GnmStickerScriptId;
      title: string;
      subtitle: string;
      captions: string[];
      isDuo?: boolean;
    }>;
    stickerCameraAngles?: StickerCameraAnglePublic[];
    stickerExpressions?: StickerExpressionPresetPublic[];
    stickerCaptionRewriteThemes?: StickerCaptionRewriteThemeMeta[];
    mirrorPresets: Record<
      GnmMirrorCategory,
      Array<{ id: string; label: string; tag: string; instruction: string }>
    >;
  };
}

export interface GnmLabOverviewResponse {
  health: GnmWorkerHealth;
  offlineEngine?: GnmOfflineEngineStatus;
  identities: Record<string, GnmIdentityProfilePublic>;
  priorRenders: GnmPriorRenderRecord[];
  studioPacks: GnmStudioPackRecord[];
  studioCastings: GnmStudioCastingRecord[];
  videoTransfers: GnmVideoTransferRecord[];
  poseAnalyses: GnmPoseAnalysisRecord[];
}

// ===== 开源 3D 实验室（Open 3D Lab）=====
export type OpenLabShaderMode = 'pbr-skin' | 'clay' | 'normal' | 'depth' | 'wireframe';

export type OpenLabMeshSource = 'persona-obj' | 'offline-neutral' | 'unavailable';

export interface OpenLabExpressionMeta {
  key: string;
  label: string;
  desc: string;
}

export interface OpenLabRigMeta {
  ready: boolean;
  rigReady: boolean;
  meshSource: OpenLabMeshSource;
  personaId?: string;
  personaName?: string;
  portraitUrl?: string;
  vertexCount: number;
  faceCount: number;
  expressions: OpenLabExpressionMeta[];
  glbUrl: string;
}

export interface OpenLabControlNetPackResult {
  id: string;
  createdAt: string;
  meshSource: OpenLabMeshSource;
  personaId?: string;
  width: number;
  height: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  expressionWeights: Record<string, number>;
  clayUrl: string;
  depthUrl: string;
  normalUrl: string;
  maskUrl: string;
  poseJsonUrl: string;
  bbox: {
    xMin: number;
    yMin: number;
    xMax: number;
    yMax: number;
    coverageRatio: number;
  };
  keypoints: {
    crown: [number, number];
    chin: [number, number];
    noseTip: [number, number];
    leftEdge: [number, number];
    rightEdge: [number, number];
  };
  timingMs: number;
}

export interface OpenLabShootResult {
  id: string;
  createdAt: string;
  personaId: string;
  personaName: string;
  imageUrl: string;
  modelLabel?: string;
  clayUrl: string;
  depthUrl: string;
  normalUrl: string;
  maskUrl: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  expressionSummary: string;
  timingMs: number;
}

export interface LivePortraitHealth {
  reachable: boolean;
  baseUrl: string;
  wsBaseUrl: string;
  engine?: string;
  gpu?: string;
  vramMb?: number;
  modelLoaded?: boolean;
  cachedSources?: string[];
  error?: string;
  checkedAt: string;
}

export interface LivePortraitPrepareResult {
  ok: boolean;
  sourceId: string;
  personaName: string;
  width: number;
  height: number;
  timingMs: number;
  baseUrl: string;
  wsUrl: string;
}

export interface OpenLabAiPoseResult {
  instruction: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  expressionWeights: Record<string, number>;
  summaryZh: string;
  sceneSuggestion?: string;
  source: 'llm' | 'offline-fallback';
  modelLabel?: string;
  timingMs: number;
}
