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

/** 高级可选：结构化身材比例与体态设定（默认全部留空，不增加基础流程负担） */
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

/** 个人 IP 身份来源：真人数字分身 / 从零打造的虚拟主理人 */
export type IpIdentitySource = 'real_twin' | 'virtual_ip';

/** 平台定位卡可承载的内容形态 */
export type IpContentForm = 'photo' | 'post' | 'video';

/**
 * 个人 IP 自媒体运营定位（全部字段可选兼容旧数据，读取时统一走 normalizeIpStrategy）。
 */
export interface IpStrategy {
  identitySource: IpIdentitySource;
  /** 一句话 IP 简介（主页签名） */
  bioOneLiner: string;
  /** 内容赛道，如 职场成长 / 穿搭 / AI 工具 */
  niche: string;
  /** 目标受众画像 */
  targetAudience: string;
  /** 人设说话口吻 */
  voiceTone: string;
  /** 口头禅 / 标志性表达 */
  catchphrases: string[];
  /** 内容支柱（3~5 个长期栏目） */
  contentPillars: string[];
  /** 主攻平台（平台定位卡 id，来自 server/skills/ip-platforms/*.md 动态扫描） */
  primaryPlatforms: string[];
  /** 禁用词 / 不碰的话题 */
  forbiddenWords: string[];
  /** 真人数字分身的肖像授权确认时间（real_twin 必填） */
  portraitConsentAt?: string;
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
  /** 高级可选：结构化身材比例与体态设定 */
  bodyProfile?: PersonaBodyProfile;
  tags: string[];
  /** 个人 IP 运营定位（旧数据可缺省，默认视为虚拟主理人 IP） */
  ipStrategy?: IpStrategy;
}

/** 平台定位卡完整元数据（含 .md 正文，仅服务端使用） */
export interface IpPlatformCardMetadata {
  id: string;
  name: string;
  shortLabel: string;
  tagline: string;
  region: 'domestic' | 'overseas';
  order: number;
  defaultAspectRatio: AspectRatio;
  supportedAspectRatios: AspectRatio[];
  contentForms: IpContentForm[];
  filePath: string;
  contentHash: string;
  content: string;
}

/** 平台定位卡脱敏公开信息（零正文 / 文件路径 / 哈希泄露） */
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

/** 场景写真模板完整元数据（含 .md 正文，仅服务端使用） */
export interface PhotoSceneTemplateMetadata {
  id: string;
  name: string;
  category: PhotoSceneCategory;
  tagline: string;
  order: number;
  recommendedRatios: AspectRatio[];
  supportsProductImage?: boolean;
  tags: string[];
  filePath: string;
  contentHash: string;
  directorNotes: string;
}

export type PhotoDegradePreset = 'off' | 'phone' | 'portrait' | 'daylight' | 'event' | 'film';

export type PhotoShootDirectorStrategy = 'legacy' | 'structured_plan';

export type PhotoEditScope = 'whole_image_constrained' | 'masked_inpaint';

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

export interface GnmIdentityPackMultiviewItem {
  angleKey: GnmMultiviewAngleKey;
  label: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  realisticImageUrl: string;
  clayUrl: string;
  depthUrl: string;
  modelLabel?: string;
}

export interface GnmIdentityPackPriorItem {
  presetKey: GnmExpressionPriorKey;
  label: string;
  expressionPreset: string;
  expressionIntensity: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  eyeYawDeg: number;
  eyePitchDeg: number;
  clayUrl: string;
  depthUrl: string;
  normalUrl?: string;
}

export interface GnmIdentityPackEntity {
  personaId: string;
  personaName: string;
  sourceImageUrl: string;
  status: 'ready' | 'building' | 'error';
  identity: number[];
  faceMetrics?: {
    faceShape: string;
    profileLabel: string;
    faceAspectRatio: number;
    jawTaperRatio: number;
    profileDepthRatio: number;
    recommendedHairstyles: string[];
    avoidHairstyles: string[];
    summary: string;
  };
  anglePreference: GnmPhotogenicAngleProfile;
  multiview: GnmIdentityPackMultiviewItem[];
  priors: GnmIdentityPackPriorItem[];
  overlaySignature: string;
  builtAt: string;
  updatedAt: string;
  error?: string;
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

export interface PhotoShootShotPlanReference {
  tag: string;
  kind:
    | 'face_lock'
    | 'face_angle_ref'
    | 'gnm_pose_prior'
    | 'pose_ref'
    | 'style_ref'
    | 'moodboard_ref'
    | 'outfit_look'
    | 'product';
  role?: string;
}

export interface PhotoShootShotPlan {
  framing?: string;
  cameraPosition?: string;
  gazeTarget?: string;
  contact?: string;
  lightEvidence?: string[];
  focus?: string;
  subjectCount?: number;
  allowTextOnProduct?: boolean;
  references: PhotoShootShotPlanReference[];
  referenceReconciled?: boolean;
  referenceConflictNote?: string;
}

export interface ImageGenerationDiagnostics {
  channelId: string;
  model: string;
  mode: 'edit' | 'generation';
  requestedSize: string;
  actualRequestSize: string;
  sizeFallbackUsed: boolean;
  requestedQuality?: 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'auto';
  qualitySent: boolean;
  requestedInputFidelity?: 'high' | 'low';
  inputFidelitySent: boolean;
  upstreamExecutionConfirmed: 'unknown';
  retries: number;
  failedChannelAttempts: number;
  elapsedMs: number;
}

/** 去 AI 感摄影 Skill 脱敏公开目录（零路径/哈希/正文泄露） */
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
  /** 场景写真工坊实际生效的后处理方式（由服务端统一计算，前端只展示） */
  photoShootDegradePreset?: PhotoDegradePreset;
  photoShootDegradeStrength?: number;
  photoShootFinishMode?: 'original' | 'degrade';
}

export interface PhotoRealismSkillMetadata extends PhotoRealismSkillPublic {
  packageFormat: 'directory' | 'single-file';
  packageDir: string | null;
  availableSubfiles: string[];
  degradePreset: PhotoDegradePreset;
  degradeStrength: number;
  filePath: string;
  contentHash: string;
  content: string;
  overlayIds: string[];
  overlayContent: string;
}

/** 场景写真模板脱敏公开目录（零路径/哈希/正文泄露） */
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

export type PhotoLookbookCategory = 'cafe' | 'street' | 'travel' | 'home' | 'outdoor';

/** 实拍灵感图墙（Skill-First .md 驱动，脱敏返回客户端，剥离 filePath 与 contentHash） */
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

export interface PhotoLookbookItemMetadata extends PhotoLookbookItemPublic {
  filePath: string;
  contentHash: string;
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

/** 版权自有姿势库卡片（Skill-First .md 驱动，脱敏返回客户端，剥离 filePath 与 contentHash） */
export interface PoseLibraryItemPublic {
  id: string;
  title: string;
  category: PoseLibraryCategory;
  categoryLabel: string;
  framing: PoseFraming;
  defaultStyle: PoseStyleVariant;
  defaultAngle: PoseAngleKey;
  /** 默认主预览图路径（/poses/*.webp） */
  imageUrl: string;
  /** 兼容多样式（3D 灰模 / 线稿）× 多视角（正面 / 3/4 / 侧面）扩展映射 */
  variants: PoseVariantImages;
  recommendedRatio: AspectRatio;
  tags: string[];
  applicableScopes: PoseScope[];
  description: string;
  /** 用于离线生成或提示词对齐的英文姿态规格 */
  promptSpec?: string;
  order: number;
}

export interface PoseLibraryItemMetadata extends PoseLibraryItemPublic {
  filePath: string;
  contentHash: string;
}

export interface PoseLibraryCatalogResponse {
  items: PoseLibraryItemPublic[];
  categories: Array<{ id: PoseLibraryCategory; label: string; count: number }>;
  total: number;
}

/** 用户个人参考图灵感夹条目 */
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

/** 动态流行场景频道子主题（Skill-First：来自 server/skills/photo-channels/*.md） */
export interface PhotoChannelTopic {
  id: string;
  label: string;
  query: string;
  femaleQuery?: string;
  maleQuery?: string;
}

/** 面向前端的脱敏场景频道（剥离 filePath 与 contentHash） */
export interface PhotoChannelPublic {
  id: string;
  name: string;
  tagline: string;
  order: number;
  isPersonalized?: boolean;
  topics: PhotoChannelTopic[];
}

/** 服务端场景频道完整元数据 */
export interface PhotoChannelMetadata extends PhotoChannelPublic {
  enabled: boolean;
  filePath: string;
  contentHash: string;
}

/** 全网现代真人实拍图流条目 */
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

/** 今日懒人灵感精选卡（按人设与日期每日稳定推荐 3 张） */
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

/** 以图反搜全网同类真拍返回结构（0 生图额度消耗） */
export interface SimilarPhotoFeedResult {
  items: RealPhotoFeedItem[];
  derivedQuery: string;
  dnaSummary?: string;
  source: string;
}

/** Agent 策划的单个镜头分镜草稿（创作者可读，不含底层工程提示词） */
export interface PhotoCampaignShotDraft {
  id: string;
  shotTitle: string;
  shotType: string;
  sceneDetail: string;
  poseAndMood: string;
  angleIntent?: PhotoShootAngleIntent;
  expressionPreset?: GnmExpressionPriorKey;
}

/** Agent 视觉运营总监产出的单套差异化拍摄企划卡 */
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

/** 实拍氛围参考图融图模式：原创重构（默认高原创） vs 贴近氛围（高还原实拍质感） */
export type PhotoReferenceFusionMode = 'original' | 'close_vibe';

/** Colab FLUX 二次实拍重绘精修强度档位（由磁盘 overlays/ip-photo-colab-refiner.md 驱动参数） */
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

/** 从真实平台参考图提炼的可迁移摄影基因（不含原图人物五官与水印） */
export interface PhotoReferenceDna {
  lightingAndColor: string;
  cameraAndLens: string;
  environmentTexture: string;
  poseAndMood: string;
  sourceRealismRisk?: 'real_candid' | 'polished' | 'ai_or_heavy_filter';
  sourceRiskNote?: string;
}

/** 个人 IP 场景写真拍摄记录 */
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
  /** 可选：用于去 AI 感双图重构融合的平台实拍氛围参考图 */
  styleReferenceImageUrl?: string;
  poseRefId?: string;
  poseRefImageUrl?: string;
  poseRefTitle?: string;
  /** 可选：多图情绪板补充参考图（最多 2 张，与主参考图共最多 3 张） */
  extraStyleReferenceUrls?: string[];
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceSummary?: string;
  /** 是否开启「一日生活故事线连拍」（同套 OOTD + 同一天光线与空间流转） */
  storylineMode?: boolean;
  visualStyle?: PersonaVisualStyle;
  /** 所选去 AI 感摄影 Skill（默认自动启用 isDefault；传 'none' 表示关闭） */
  realismSkillId?: string;
  realismSkillName?: string;
  /** 本组实际采用的导演策略（默认 legacy，灰度可切 structured_plan） */
  directorStrategy?: PhotoShootDirectorStrategy;
  /** 服务端下发的场景写真实际生效后处理方式 */
  effectiveFinishMode?: 'original' | 'degrade' | 'colab_refiner';
  /** 可选：启用 Colab FLUX.1 Dev + Amateur LoRA 二次实拍精修档位 */
  colabRefinerStrength?: PhotoRealismRefinerStrength;
  /** 是否启用 3D 骨相多角度底图与眼神引导（默认自动开启，有本地离线包即生效） */
  useGnm3dGuidance?: boolean;
  /** 是否为「连续抓拍 · 4 镜情绪递进微剧情」模式 */
  candidStoryMode?: boolean;
  /** 本组是否实际挂载了本地 3D 多角度底图或先验 */
  gnmGuidanceApplied?: boolean;
  /** 本组是否触发了实拍参考图 0 串脸 3D 偷神态 */
  gnmPoseStealApplied?: boolean;
  /** 拍后 3D 导演组图多样性体检报告（检测全正脸/同角度套娃） */
  poseDiversityQa?: PhotoShootPoseDiversityQa;
  /** 仅服务端保存的摄影导演提示词，严禁透传前端 */
  directorPrompt?: string;
  /** 场景 + 平台 + 画风 + Overlay 内容哈希签名 */
  contentSignature?: string;
  directorSummary?: string;
  /** 本组计划张数 / 已完成张数 / 失败张数（用于逐张实时刷出进度） */
  plannedShotCount?: number;
  completedShotCount?: number;
  failedShotCount?: number;
  /** 创作者可读的多镜头分镜清单 */
  plannedShots?: PhotoCampaignShotDraft[];
  candidates: CandidateImage[];
  selectedCandidateId?: string;
  starred?: boolean;
  generationStatus: 'idle' | 'generating' | 'ready' | 'error';
  generationError?: string;
  /** 仅服务端内部防重复退费记账字段 */
  refundedShotCount?: number;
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
  /** 仅服务端保存的配图摄影提示词，严禁透传前端 */
  imagePrompt?: string;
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
  /** 一鱼多吃：由本篇图文提炼的 15~30 秒配套口播短视频脚本 */
  spokenScript: string;
  visualStyle?: PersonaVisualStyle;
  /** 所选去 AI 感摄影 Skill（默认自动启用 isDefault；传 'none' 表示关闭） */
  realismSkillId?: string;
  realismSkillName?: string;
  /** 平台卡 + 图文策划 Overlay + 画风内容哈希签名，仅服务端留存 */
  contentSignature?: string;
  slides: IpPostSlide[];
  starred?: boolean;
  createdAt: string;
  updatedAt: string;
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
  suggestedFixPrompt?: string;
  errorCode?: VisionQaErrorCode;
  retryable?: boolean;
  /** 单候选图单调递增质检版本号，用于防止过期异步回调覆盖最新结果 */
  runVersion?: number;
  /** 本次审图实际加载并送入模型的参考图角色（仅服务端留存，用于重修标签重绑定） */
  checkedReferenceKinds?: Array<'face_lock' | 'style_ref' | 'product'>;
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
  shotTitle?: string;
  shotType?: string;
  sceneDetail?: string;
  /** 仅服务端保存的结构化拍摄计划，严禁直接透传前端 */
  shotPlan?: PhotoShootShotPlan;
  /** 仅服务端保存的生图请求诊断数据，严禁直接透传前端 */
  generationDiagnostics?: ImageGenerationDiagnostics;
  /** 若由质检重修生成，明确标示编辑范围（区分提示词约束整图编辑与遮罩局部重绘） */
  editScope?: PhotoEditScope;
  /** 若由质检重修生成，记录原图候选 ID 以便对照与复审 */
  parentCandidateId?: string;
  /** 本镜使用的轻量朝向意图 */
  angleIntent?: PhotoShootAngleIntent;
  /** 若由成片神态微调衍生，记录所选预设 */
  expressionTweakPreset?: PhotoExpressionTweakPresetId;
  /** 拍后 3D 导演单镜姿态与神态体检摘要 */
  gnm3dPoseSummary?: CandidateGnm3dPoseSummary;
  qaReview?: VisionQaReview;
  realismRefiner?: PhotoRealismRefinerMeta;
  /** 单张跨组精选墙收藏标记（持久化） */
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
  /** 仅服务端内部防重复退费记账字段 */
  refundedShotCount?: number;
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

export type ImageRoutingStrategy = 'round-robin' | 'failover';

export interface ImageChannelConfig {
  id: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  maxConcurrency?: number;
  supportsInputFidelity?: boolean;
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
  imageChannels?: ImageChannelConfig[];
  imageRoutingStrategy?: ImageRoutingStrategy;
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
  photoShoots?: IpPhotoShootEntity[];
  photoCampaigns?: PhotoCampaignIdea[];
  photoReferences?: PhotoReferenceItem[];
  ipPosts?: IpPostEntity[];
  favoriteYoliokuIds: string[];
  settings: Partial<ProviderSettings>;
  updatedAt: string;
}
