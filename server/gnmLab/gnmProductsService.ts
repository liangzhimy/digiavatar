import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { GNM_LAB_DIR, MEDIA_DIR, OVERLAYS_DIR } from '../paths.js';
import { loadPoseLibraryItems } from '../skills/skillRegistry.js';
import { getEffectiveSettings, loadStore, mutateStore } from '../store.js';
import {
  generateImageWithProvider,
  loadImageUrlAsBuffer,
} from '../providers/imageProvider.js';
import {
  createOpenAiSdkClient,
  resolveActiveLlmChannel,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import type {
  AspectRatio,
  CandidateImage,
  IpPhotoShootEntity,
  ProviderSettings,
} from '../types.js';
import { renderGnmLabPromptFromDisk, type GnmLabTemplateName } from './gnmPromptOverlay.js';
import { getPersonaGnmIdentityPack } from './gnmIdentityPackService.js';
import {
  ensurePersonaGnmIdentity,
  findPersonaFaceLockImageUrl,
  getCachedPersonaGnmIdentity,
  type GnmLabDeps,
} from './gnmLabService.js';
import {
  findPersonaLocalObjPath,
  inspectOfflineEngineStatus,
  normalizeGnmMoldMode,
  resolveOfflineFirstMoldPrior,
  type GnmMoldMode,
  type GnmOfflineEngineStatus,
  type ResolvedMoldPriorResult,
  type ResolvedMoldSource,
} from './gnmOfflineMoldHub.js';
import {
  callGnmFitIdentity,
  callGnmTransferPose,
  getLastKnownGnmRemoteOnline,
  type GnmFaceMetrics,
  type GnmPoseDeg,
} from './gnmWorkerClient.js';
import {
  DEFAULT_STICKER_STYLE_CONFIG,
  normalizeStickerPosterTheme,
  normalizeStickerStyleConfig,
  renderStickerCardPng,
  renderStickerPosterPng,
  suggestDecalForMood,
  type StickerCaptionStyle,
  type StickerCutoutShape,
  type StickerDecalId,
  type StickerPosterTheme,
  type StickerStyleConfig,
  type StickerTextPosition,
  type StickerTextSize,
} from './stickerComposer.js';
import {
  normalizeStickerComboGifRhythm,
  normalizeStickerGifMotion,
  renderAnimatedStickerGif,
  renderComboExpressionGif,
  renderPackFlipbookGif,
  STICKER_GIF_MOTIONS,
  suggestGifMotionForMood,
  type StickerComboGifRhythm,
  type StickerGifMotion,
} from './stickerGifEngine.js';
import {
  buildCameraAndGestureSlots,
  getCameraAngleSpec,
  getExpressionPresetById,
  listPublicCameraAngles,
  listPublicExpressionPresets,
  normalizeCameraAngleId,
  normalizeStickerAngleMode,
  STICKER_CAMERA_ANGLES,
  STICKER_EXPRESSION_CATALOG,
  type StickerAngleMode,
  type StickerCameraAngleId,
  type StickerCameraAnglePublic,
  type StickerCameraAngleSpec,
  type StickerExpressionCategory,
  type StickerExpressionPresetPublic,
  type StickerExpressionPresetSpec,
} from './stickerExpressionCatalog.js';
import {
  GNM_ALLOWED_EXPRESSIONS,
  normalizeStickerCaptionRewriteThemeId,
  planCustomStickerScript,
  rewritePackStickerCaptions,
  sanitizeExpressionPreset,
  sanitizeStickerSlotDraft,
  STICKER_CAPTION_REWRITE_THEMES,
  suggestStickerCaptions,
  type StickerCaptionRewriteThemeId,
  type StickerCaptionRewriteThemeMeta,
  type StickerCustomSlotDraft,
  type StickerScriptPlanResponse,
} from './stickerScriptPlanner.js';

export {
  buildCameraAndGestureSlots,
  DEFAULT_STICKER_STYLE_CONFIG,
  getCameraAngleSpec,
  getExpressionPresetById,
  inspectOfflineEngineStatus,
  listPublicCameraAngles,
  listPublicExpressionPresets,
  normalizeCameraAngleId,
  normalizeGnmMoldMode,
  normalizeStickerAngleMode,
  normalizeStickerCaptionRewriteThemeId,
  normalizeStickerComboGifRhythm,
  normalizeStickerGifMotion,
  normalizeStickerPosterTheme,
  normalizeStickerStyleConfig,
  planCustomStickerScript,
  renderAnimatedStickerGif,
  renderComboExpressionGif,
  renderPackFlipbookGif,
  renderStickerCardPng,
  renderStickerPosterPng,
  resolveOfflineFirstMoldPrior,
  rewritePackStickerCaptions,
  STICKER_CAMERA_ANGLES,
  STICKER_CAPTION_REWRITE_THEMES,
  STICKER_EXPRESSION_CATALOG,
  STICKER_GIF_MOTIONS,
  suggestDecalForMood,
  suggestGifMotionForMood,
  suggestStickerCaptions,
  type GnmMoldMode,
  type GnmOfflineEngineStatus,
  type ResolvedMoldSource,
  type StickerAngleMode,
  type StickerCameraAngleId,
  type StickerCameraAnglePublic,
  type StickerCameraAngleSpec,
  type StickerCaptionRewriteThemeId,
  type StickerCaptionRewriteThemeMeta,
  type StickerCaptionStyle,
  type StickerComboGifRhythm,
  type StickerCustomSlotDraft,
  type StickerCutoutShape,
  type StickerDecalId,
  type StickerExpressionCategory,
  type StickerExpressionPresetPublic,
  type StickerExpressionPresetSpec,
  type StickerGifMotion,
  type StickerPosterTheme,
  type StickerScriptPlanResponse,
  type StickerStyleConfig,
  type StickerTextPosition,
  type StickerTextSize,
};

// ============================================================================
// 产品 C：爆款图偷机位 & 偷表情
// 产品 A：爆款真人 / IP 表情包工厂（含白边花字贴纸 + 炫耀海报 + 动图 GIF + AI 剧本策划）
// 产品 B：3D 多角度形象魔镜（正面/左 30°/右 45° 三视角 + 3D 骨相诊断 & 托尼沟通卡）
// ============================================================================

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
  | 'mix-pick'
  | 'custom';
export type BuiltinGnmStickerScriptId = Exclude<GnmStickerScriptId, 'custom' | 'mix-pick'>;
export type GnmStickerStyleId =
  | 'realistic'
  | 'film-anime'
  | 'chibi-3d'
  | 'crayon-doodle'
  | 'retro-pixel'
  | 'plush-felt'
  | 'ink-meme';
export type GnmMirrorCategory = 'hairstyle' | 'makeup' | 'accessory';

export const STICKER_STYLES: Array<{
  id: GnmStickerStyleId;
  title: string;
  subtitle: string;
}> = [
  { id: 'realistic', title: '超写实真人抓拍', subtitle: '商业棚拍质感·自然发丝与生动微表情' },
  { id: 'film-anime', title: '小红书胶片轻漫', subtitle: '日韩插画赛璐璐·温暖胶片氛围感' },
  { id: 'chibi-3d', title: '3D 潮玩盲盒 Q 版', subtitle: '盲盒磨砂手办质感·Q萌大头比例' },
  { id: 'crayon-doodle', title: '手绘蜡笔涂鸦', subtitle: '油画棒彩铅肌理·小红书爆款绘本风' },
  { id: 'retro-pixel', title: '复古像素游戏', subtitle: '32-bit 街机像素风·搞怪复古出圈' },
  { id: 'plush-felt', title: '毛毡公仔', subtitle: '小红书爆款羊毛毡玩偶·蓬松治愈' },
  { id: 'ink-meme', title: '沙雕简笔', subtitle: '灵魂暴漫线稿·微信群斗图核武器' },
];

export interface GnmPoseStealRecord {
  id: string;
  personaId: string;
  personaName: string;
  personaSourceUrl: string;
  referenceImageUrl: string;
  sceneNote: string;
  aspectRatio: AspectRatio;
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

export interface GnmStickerItem {
  id: string;
  caption: string;
  moodLabel: string;
  rawImageUrl: string;
  stickerUrl: string;
  clayUrl: string;
  gifUrl?: string;
  gifMotion?: StickerGifMotion;
  expressionPreset?: string;
  yawDeg?: number;
  pitchDeg?: number;
  rollDeg?: number;
  eyeYawDeg?: number;
  eyePitchDeg?: number;
  cameraAngle?: StickerCameraAngleId;
  cameraAngleLabel?: string;
  gestureProp?: string;
  duoInteraction?: string;
  exprDesc?: string;
  moldSource?: string;
  styleConfig?: StickerStyleConfig;
  favorited?: boolean;
  updatedAt?: string;
}

export interface GnmStickerPackRecord {
  id: string;
  subjectLabel: string;
  personaId?: string;
  sourceImageUrl: string;
  isDuo?: boolean;
  partnerLabel?: string;
  partnerPersonaId?: string;
  partnerSourceImageUrl?: string;
  scriptId: GnmStickerScriptId;
  scriptTitle: string;
  styleId: GnmStickerStyleId;
  styleTitle: string;
  angleMode?: StickerAngleMode;
  moldMode?: GnmMoldMode;
  items: GnmStickerItem[];
  posterUrl: string;
  packGifUrl?: string;
  comboGifUrl?: string;
  comboGifRhythm?: StickerComboGifRhythm;
  comboGifItemIds?: string[];
  posterTheme?: StickerPosterTheme;
  defaultStyleConfig?: StickerStyleConfig;
  modelLabel?: string;
  savedShootId?: string;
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
  moldSource?: ResolvedMoldSource;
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
  moldSourceSummary?: string;
  modelLabel?: string;
  timingSec: number;
  createdAt: string;
}

interface GnmProductsStateFile {
  poseSteals: GnmPoseStealRecord[];
  stickerPacks: GnmStickerPackRecord[];
  mirrorSessions: GnmMirrorSessionRecord[];
}

interface StickerSlotSpec {
  caption: string;
  moodLabel: string;
  exprDesc: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  eyeYawDeg?: number;
  eyePitchDeg?: number;
  cameraAngle?: StickerCameraAngleId;
  gestureProp?: string;
  duoInteraction?: string;
  expressionPreset: string;
  expressionIntensity: number;
  decal?: StickerDecalId;
}

export const STICKER_SCRIPTS: Record<
  BuiltinGnmStickerScriptId,
  { title: string; subtitle: string; isDuo?: boolean; slots: StickerSlotSpec[] }
> = {
  office: {
    title: '打工人精神状态',
    subtitle: '职场群聊高频自救 · 已老实、暗中观察、下班狂喜、冰美式续命',
    slots: [
      {
        caption: '微笑面对',
        moodLabel: '礼貌假笑',
        exprDesc: 'polite bright composed office smile holding quiet resilience',
        yawDeg: 8,
        pitchDeg: 0,
        rollDeg: 4,
        eyeYawDeg: -4,
        eyePitchDeg: 0,
        cameraAngle: 'classic-bust',
        gestureProp: 'holding an iced Americano coffee cup politely near chest',
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.95,
      },
      {
        caption: '已老实 求放过',
        moodLabel: '委屈求饶',
        exprDesc: 'pouty helpless pleading puppy eyes looking upward from below',
        yawDeg: -14,
        pitchDeg: 18,
        rollDeg: -8,
        eyeYawDeg: 8,
        eyePitchDeg: -16,
        cameraAngle: 'top-down-puppy',
        gestureProp: 'hands clasped politely together under chin begging adorably',
        expressionPreset: 'CORNERS_DOWN',
        expressionIntensity: 1.0,
      },
      {
        caption: '暗中观察',
        moodLabel: '斜眼偷瞄',
        exprDesc: 'playful suspicious squinting side-eye glance peeking slyly',
        yawDeg: 38,
        pitchDeg: 6,
        rollDeg: -8,
        eyeYawDeg: -22,
        eyePitchDeg: -4,
        cameraAngle: 'peek-corner',
        gestureProp: 'one hand poised playfully at edge of frame peeking around a corner',
        expressionPreset: 'SQUINT',
        expressionIntensity: 0.95,
      },
      {
        caption: '下班狂喜！',
        moodLabel: '仰头大笑',
        exprDesc: 'ecstatic wide open-mouth joyful laugh celebrating freedom',
        yawDeg: -20,
        pitchDeg: -14,
        rollDeg: 6,
        eyeYawDeg: 0,
        eyePitchDeg: -6,
        cameraAngle: 'hand-gesture',
        gestureProp: 'both hands thrown up joyously in victory peace signs beside shoulders',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.1,
      },
      {
        caption: '震惊！真的假的',
        moodLabel: '挑眉惊呆',
        exprDesc: 'wide-eyed shocked raised eyebrows leaning eagerly toward lens',
        yawDeg: 10,
        pitchDeg: -4,
        rollDeg: -6,
        eyeYawDeg: -4,
        eyePitchDeg: 2,
        cameraAngle: 'wide-05x',
        gestureProp: 'both palms hovering near cheeks in comical startled disbelief',
        expressionPreset: 'SURPRISE',
        expressionIntensity: 1.05,
      },
      {
        caption: '精神很稳定',
        moodLabel: '生无可恋抿嘴',
        exprDesc: 'deadpan calm slight pursed lips barely keeping sanity',
        yawDeg: -14,
        pitchDeg: 8,
        rollDeg: 21,
        eyeYawDeg: 12,
        eyePitchDeg: -8,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'dramatic one-hand facepalm resting lightly on forehead while eyes stay clear',
        expressionPreset: 'LIPS_ROLL_IN',
        expressionIntensity: 0.95,
      },
      {
        caption: '好的收到~',
        moodLabel: '俏皮眨眼',
        exprDesc: 'cheerful cooperative left-eye wink with bright dependable smile',
        yawDeg: -18,
        pitchDeg: 2,
        rollDeg: -6,
        eyeYawDeg: 10,
        eyePitchDeg: -2,
        cameraAngle: 'hand-gesture',
        gestureProp: 'making a crisp cheerful OK hand sign beside cheek',
        expressionPreset: 'WINK_LEFT',
        expressionIntensity: 1.0,
      },
      {
        caption: '偷偷摸鱼中',
        moodLabel: '俏皮吐舌',
        exprDesc: 'cheeky playful slight tongue peek smile sneaking off',
        yawDeg: 32,
        pitchDeg: -4,
        rollDeg: 10,
        eyeYawDeg: -20,
        eyePitchDeg: -2,
        cameraAngle: 'peek-corner',
        gestureProp: 'waving playfully while leaning sideways like sneaking away from desk',
        expressionPreset: 'TONGUE_CENTER',
        expressionIntensity: 0.95,
      },
      {
        caption: '早C续命',
        moodLabel: '咖啡回血',
        exprDesc: 'refreshed relieved soft smile sipping morning caffeine',
        yawDeg: 14,
        pitchDeg: -2,
        rollDeg: -5,
        eyeYawDeg: -6,
        eyePitchDeg: 0,
        cameraAngle: 'prop-vibe',
        gestureProp: 'holding a tall iced coffee cup with straw like a life-saving elixir',
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.9,
      },
      {
        caption: '微笑警告',
        moodLabel: '霸气冷笑',
        exprDesc: 'fierce cool boss snarl smirk peering down over the lens',
        yawDeg: 24,
        pitchDeg: -18,
        rollDeg: -4,
        eyeYawDeg: -18,
        eyePitchDeg: 14,
        cameraAngle: 'low-angle-boss',
        gestureProp: 'one finger raised lightly in a cool calm boss warning gesture',
        expressionPreset: 'SNARL',
        expressionIntensity: 1.0,
      },
      {
        caption: '累了毁灭吧',
        moodLabel: '托腮躺平',
        exprDesc: 'hilariously hollowed-cheek exhausted bored stare lounging lazily',
        yawDeg: 18,
        pitchDeg: 6,
        rollDeg: 22,
        eyeYawDeg: -16,
        eyePitchDeg: 8,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'resting chin lazily in open palm with carefree exhausted sigh',
        expressionPreset: 'SUCK',
        expressionIntensity: 0.95,
      },
      {
        caption: '又改需求？',
        moodLabel: '抓狂崩坏',
        exprDesc: 'comical clenched-jaw strained frustration face leaning close',
        yawDeg: -10,
        pitchDeg: 8,
        rollDeg: -8,
        eyeYawDeg: 6,
        eyePitchDeg: -6,
        cameraAngle: 'wide-05x',
        gestureProp: 'two tight playful fists raised near chin in dramatic exasperation',
        expressionPreset: 'PLATYSMA',
        expressionIntensity: 1.05,
      },
    ],
  },
  romance: {
    title: '情侣 / 暧昧撒娇包',
    subtitle: '高情商甜宠互动 · 比心 Wink、委屈巴巴、鼓嘴傲娇、探头偷看',
    slots: [
      {
        caption: '俏皮 Wink~',
        moodLabel: '放电眨眼',
        exprDesc: 'flirty playful wink with sweet radiant smile',
        yawDeg: -22,
        pitchDeg: 6,
        rollDeg: -8,
        eyeYawDeg: 12,
        eyePitchDeg: -4,
        cameraAngle: 'hand-gesture',
        gestureProp: 'hand raised near cheek making a crisp cute Korean finger heart',
        expressionPreset: 'WINK_LEFT',
        expressionIntensity: 1.0,
      },
      {
        caption: '委屈巴巴',
        moodLabel: '可怜撇嘴',
        exprDesc: 'adorable pouting puppy-dog eyes gazing upward pleadingly',
        yawDeg: 14,
        pitchDeg: 18,
        rollDeg: 10,
        eyeYawDeg: -10,
        eyePitchDeg: -16,
        cameraAngle: 'top-down-puppy',
        gestureProp: 'two index fingers shyly poking together near chin in a cute timid pose',
        expressionPreset: 'CORNERS_DOWN',
        expressionIntensity: 1.0,
      },
      {
        caption: '哼！哄我',
        moodLabel: '鼓嘴傲娇',
        exprDesc: 'cute puffed cheeks sulky pouting side turn waiting to be coaxed',
        yawDeg: -28,
        pitchDeg: 6,
        rollDeg: -18,
        eyeYawDeg: 22,
        eyePitchDeg: -6,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'arms crossed cutely in playful sulky protest',
        expressionPreset: 'BLOW',
        expressionIntensity: 1.05,
      },
      {
        caption: '贴贴求抱抱',
        moodLabel: '广角嘟嘴',
        exprDesc: 'adorable kissy puckered lips leaning affectionately toward lens',
        yawDeg: -14,
        pitchDeg: 4,
        rollDeg: 8,
        eyeYawDeg: 8,
        eyePitchDeg: -4,
        cameraAngle: 'wide-05x',
        gestureProp: 'cupping both cheeks playfully while leaning close to camera',
        expressionPreset: 'PUCKER',
        expressionIntensity: 1.05,
      },
      {
        caption: '偷看你一眼',
        moodLabel: '探头暗恋',
        exprDesc: 'shy warm fond side glance smile with soft blush',
        yawDeg: 38,
        pitchDeg: 6,
        rollDeg: 8,
        eyeYawDeg: -24,
        eyePitchDeg: -6,
        cameraAngle: 'peek-corner',
        gestureProp: 'shy fingertips resting gently near cheek while peeking sideways',
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.9,
      },
      {
        caption: '开心到起飞',
        moodLabel: '甜美露齿笑',
        exprDesc: 'radiant happy open-mouth sweet laugh full of joy',
        yawDeg: 20,
        pitchDeg: -10,
        rollDeg: -6,
        eyeYawDeg: -6,
        eyePitchDeg: -4,
        cameraAngle: 'hand-gesture',
        gestureProp: 'both hands making cute open cheer wave beside face',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.05,
      },
      {
        caption: '哇！好惊喜',
        moodLabel: '惊喜睁大眼',
        exprDesc: 'delighted surprised bright sparkling eyes in sweet amazement',
        yawDeg: -10,
        pitchDeg: -4,
        rollDeg: -5,
        eyeYawDeg: 4,
        eyePitchDeg: 0,
        cameraAngle: 'prop-vibe',
        gestureProp: 'holding a small cute wrapped gift box happily near chest',
        expressionPreset: 'SURPRISE',
        expressionIntensity: 0.95,
      },
      {
        caption: '略略略~',
        moodLabel: '调皮吐舌',
        exprDesc: 'cute teasing grin with playful slight tongue peek',
        yawDeg: 20,
        pitchDeg: 4,
        rollDeg: 20,
        eyeYawDeg: -14,
        eyePitchDeg: -4,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'one fingertip playfully tapping cheek while teasing',
        expressionPreset: 'TONGUE_CENTER',
        expressionIntensity: 0.95,
      },
      {
        caption: '在干嘛呀',
        moodLabel: '托腮想你',
        exprDesc: 'sweet affectionate dreamy warm smile leaning chin in palm',
        yawDeg: -16,
        pitchDeg: 6,
        rollDeg: 14,
        eyeYawDeg: 10,
        eyePitchDeg: -6,
        cameraAngle: 'classic-bust',
        gestureProp: 'resting chin softly on one palm gazing warmly at viewer',
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.95,
      },
      {
        caption: '被你拿捏了',
        moodLabel: '捂嘴甜笑',
        exprDesc: 'bashful delighted giggle with crinkled smiling eyes',
        yawDeg: 24,
        pitchDeg: 6,
        rollDeg: 8,
        eyeYawDeg: -16,
        eyePitchDeg: -4,
        cameraAngle: 'hand-gesture',
        gestureProp: 'one hand lightly covering mouth giggling shyly',
        expressionPreset: 'HAPPY',
        expressionIntensity: 1.0,
      },
      {
        caption: '不许看别人',
        moodLabel: '霸道傲娇',
        exprDesc: 'playful possessive cool boss stare peering down cheekily',
        yawDeg: 22,
        pitchDeg: -16,
        rollDeg: -5,
        eyeYawDeg: -18,
        eyePitchDeg: 12,
        cameraAngle: 'low-angle-boss',
        gestureProp: 'playfully pointing one finger forward in cute mock warning',
        expressionPreset: 'SQUINT',
        expressionIntensity: 0.95,
      },
      {
        caption: '晚安好梦',
        moodLabel: '温柔挥手',
        exprDesc: 'cozy tender affectionate right-eye wink with sweet bedtime smile',
        yawDeg: 14,
        pitchDeg: 2,
        rollDeg: -8,
        eyeYawDeg: -8,
        eyePitchDeg: -2,
        cameraAngle: 'prop-vibe',
        gestureProp: 'holding a warm cup of milk tea cozily near chest',
        expressionPreset: 'WINK_RIGHT',
        expressionIntensity: 0.95,
      },
    ],
  },
  blogger: {
    title: '小红书博主高赞神态',
    subtitle: '封面情绪贴纸 · 惊呆了家人们、真心安利、避雷打叉、高冷拿捏',
    slots: [
      {
        caption: '惊呆了家人们',
        moodLabel: '种草震惊',
        exprDesc: 'dramatic excited wide-eyed surprised reaction leaning toward lens',
        yawDeg: 12,
        pitchDeg: -4,
        rollDeg: -6,
        eyeYawDeg: -4,
        eyePitchDeg: 2,
        cameraAngle: 'wide-05x',
        gestureProp: 'both palms pressed dramatically to cheeks in wow disbelief',
        expressionPreset: 'SURPRISE',
        expressionIntensity: 1.05,
      },
      {
        caption: '真心强推！',
        moodLabel: '双手爆赞',
        exprDesc: 'confident radiant open-mouth enthusiastic recommendation smile',
        yawDeg: -18,
        pitchDeg: -6,
        rollDeg: 4,
        eyeYawDeg: 8,
        eyePitchDeg: -2,
        cameraAngle: 'hand-gesture',
        gestureProp: 'giving two enthusiastic thumbs up near chest with vibrant energy',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.05,
      },
      {
        caption: '高冷拿捏',
        moodLabel: '大佬俯视',
        exprDesc: 'cool chic poised editorial gaze peering down stylishly',
        yawDeg: 28,
        pitchDeg: -16,
        rollDeg: -4,
        eyeYawDeg: -20,
        eyePitchDeg: 12,
        cameraAngle: 'low-angle-boss',
        gestureProp: 'coolly holding sleek dark sunglasses perched slightly down on nose',
        expressionPreset: 'NEUTRAL',
        expressionIntensity: 0.7,
      },
      {
        caption: '快逃！避雷',
        moodLabel: '打叉避雷',
        exprDesc: 'skeptical scrunched-face furrowed brow warning expression',
        yawDeg: 22,
        pitchDeg: 4,
        rollDeg: -7,
        eyeYawDeg: -16,
        eyePitchDeg: 4,
        cameraAngle: 'prop-vibe',
        gestureProp: 'crossing both hands in a bold clear X stop sign warning',
        expressionPreset: 'DISGUST',
        expressionIntensity: 0.95,
      },
      {
        caption: '听我一句劝',
        moodLabel: '俏皮眨眼',
        exprDesc: 'savvy friendly wink with confident insider grin',
        yawDeg: -22,
        pitchDeg: 6,
        rollDeg: -5,
        eyeYawDeg: 14,
        eyePitchDeg: -2,
        cameraAngle: 'hand-gesture',
        gestureProp: 'one index finger raised smartly in an insider tip gesture',
        expressionPreset: 'WINK_RIGHT',
        expressionIntensity: 1.0,
      },
      {
        caption: '绝绝子！',
        moodLabel: '侧颜甜笑',
        exprDesc: 'chic charming 3/4 angle warm beaming smile',
        yawDeg: 26,
        pitchDeg: -4,
        rollDeg: 18,
        eyeYawDeg: -14,
        eyePitchDeg: -2,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'peace sign V gesture held playfully beside cheek',
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.95,
      },
      {
        caption: '悄悄告诉你',
        moodLabel: '探头揭秘',
        exprDesc: 'playful secretive pursed lips tilt leaning in conspiratorially',
        yawDeg: -34,
        pitchDeg: 5,
        rollDeg: 7,
        eyeYawDeg: 22,
        eyePitchDeg: -4,
        cameraAngle: 'peek-corner',
        gestureProp: 'one hand cupped beside mouth sharing an insider secret',
        expressionPreset: 'PUCKER',
        expressionIntensity: 0.95,
      },
      {
        caption: '先收藏再看',
        moodLabel: '元气微笑',
        exprDesc: 'bright friendly inviting smile with sparkling catchlights',
        yawDeg: -8,
        pitchDeg: 2,
        rollDeg: 5,
        eyeYawDeg: 4,
        eyePitchDeg: 0,
        cameraAngle: 'classic-bust',
        gestureProp: 'pointing playfully with both index fingers toward camera',
        expressionPreset: 'HAPPY',
        expressionIntensity: 1.0,
      },
      {
        caption: '求求别涨价',
        moodLabel: '俯拍求饶',
        exprDesc: 'cute pleading puppy-dog eyes gazing upward earnestly',
        yawDeg: -14,
        pitchDeg: 18,
        rollDeg: -9,
        eyeYawDeg: 8,
        eyePitchDeg: -16,
        cameraAngle: 'top-down-puppy',
        gestureProp: 'hands clasped politely together under chin pleadingly',
        expressionPreset: 'CORNERS_DOWN',
        expressionIntensity: 1.0,
      },
      {
        caption: '这波真香',
        moodLabel: '端杯享受',
        exprDesc: 'delighted impressed cheerful wide grin savoring a great find',
        yawDeg: 16,
        pitchDeg: -4,
        rollDeg: 6,
        eyeYawDeg: -8,
        eyePitchDeg: -2,
        cameraAngle: 'prop-vibe',
        gestureProp: 'holding a stylish iced matcha latte cup proudly near chest',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.0,
      },
      {
        caption: '已入坑不亏',
        moodLabel: '俏皮吐舌',
        exprDesc: 'playful cheeky satisfied grin with slight tongue peek',
        yawDeg: -20,
        pitchDeg: 4,
        rollDeg: 19,
        eyeYawDeg: 14,
        eyePitchDeg: -4,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'making a cute finger heart near cheek with playful tilt',
        expressionPreset: 'TONGUE_CENTER',
        expressionIntensity: 0.95,
      },
      {
        caption: '懂行姐妹懂',
        moodLabel: '斜眼暗示',
        exprDesc: 'knowing sharp asymmetrical smirk with savvy side-eye',
        yawDeg: -34,
        pitchDeg: 2,
        rollDeg: 6,
        eyeYawDeg: 22,
        eyePitchDeg: -2,
        cameraAngle: 'peek-corner',
        gestureProp: 'one fingertip tapping nose knowingly with insider charm',
        expressionPreset: 'MOUTH_RIGHT',
        expressionIntensity: 1.0,
      },
    ],
  },
  festival: {
    title: '节日 / 暴富祝福包',
    subtitle: '朋友圈拜年必备 · 红包接财、谢谢老板、锦鲤附体、万事胜意',
    slots: [
      {
        caption: '恭喜发财！',
        moodLabel: '红包暴富',
        exprDesc: 'joyful festive wide open beaming smile full of luck',
        yawDeg: 14,
        pitchDeg: -6,
        rollDeg: 5,
        eyeYawDeg: -6,
        eyePitchDeg: -2,
        cameraAngle: 'prop-vibe',
        gestureProp: 'holding a festive red and gold lucky envelope happily near chest',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.05,
      },
      {
        caption: '谢谢老板！',
        moodLabel: '甜美比心',
        exprDesc: 'grateful cheerful wink with radiant thank-you smile',
        yawDeg: -20,
        pitchDeg: 6,
        rollDeg: -6,
        eyeYawDeg: 12,
        eyePitchDeg: -4,
        cameraAngle: 'hand-gesture',
        gestureProp: 'both hands making a bright cheerful Korean finger heart gesture',
        expressionPreset: 'WINK_LEFT',
        expressionIntensity: 1.0,
      },
      {
        caption: '暴富锦鲤',
        moodLabel: '广角惊喜',
        exprDesc: 'excited amazed wide-eyed joyful surprise leaning forward',
        yawDeg: 10,
        pitchDeg: -4,
        rollDeg: -5,
        eyeYawDeg: -4,
        eyePitchDeg: 0,
        cameraAngle: 'wide-05x',
        gestureProp: 'both hands raised happily framing glowing excited face',
        expressionPreset: 'SURPRISE',
        expressionIntensity: 0.95,
      },
      {
        caption: '红包拿来~',
        moodLabel: '俯拍讨红包',
        exprDesc: 'playful cute asking puckered lips looking up endearingly',
        yawDeg: 16,
        pitchDeg: 18,
        rollDeg: -8,
        eyeYawDeg: -8,
        eyePitchDeg: -16,
        cameraAngle: 'top-down-puppy',
        gestureProp: 'holding both open palms out expectantly asking for a lucky envelope',
        expressionPreset: 'PUCKER',
        expressionIntensity: 0.95,
      },
      {
        caption: '比心祝福',
        moodLabel: '歪头温柔笑',
        exprDesc: 'sweet gentle celebratory smile with warm head tilt',
        yawDeg: -14,
        pitchDeg: 4,
        rollDeg: 20,
        eyeYawDeg: 8,
        eyePitchDeg: -2,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'peace sign V gesture held cheerfully near cheek',
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.95,
      },
      {
        caption: '元气满满',
        moodLabel: '侧颜大笑',
        exprDesc: 'energetic sunlit radiant wide grin bursting with vitality',
        yawDeg: -26,
        pitchDeg: -8,
        rollDeg: 4,
        eyeYawDeg: 14,
        eyePitchDeg: -4,
        cameraAngle: 'hand-gesture',
        gestureProp: 'giving two enthusiastic thumbs up near chest',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.0,
      },
      {
        caption: '许愿必成',
        moodLabel: '虔诚眯眼笑',
        exprDesc: 'blissful joyful squinting smile making a sincere wish',
        yawDeg: 12,
        pitchDeg: 6,
        rollDeg: 5,
        eyeYawDeg: -6,
        eyePitchDeg: -4,
        cameraAngle: 'classic-bust',
        gestureProp: 'hands clasped gently together near chin making a heartfelt wish',
        expressionPreset: 'SQUINT',
        expressionIntensity: 0.9,
      },
      {
        caption: '万事胜意',
        moodLabel: '清雅微笑',
        exprDesc: 'graceful serene festive warm smile with gentle poise',
        yawDeg: 0,
        pitchDeg: 0,
        rollDeg: 0,
        eyeYawDeg: 0,
        eyePitchDeg: 0,
        cameraAngle: 'classic-bust',
        gestureProp: 'graceful festive greeting posture with warm clasped hands',
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.85,
      },
      {
        caption: '财运敲门',
        moodLabel: '探头送福',
        exprDesc: 'cheerful curious peeking smile popping in with good news',
        yawDeg: 36,
        pitchDeg: 4,
        rollDeg: -8,
        eyeYawDeg: -22,
        eyePitchDeg: -2,
        cameraAngle: 'peek-corner',
        gestureProp: 'waving cheerfully as if peeking through the door bringing good luck',
        expressionPreset: 'WINK_RIGHT',
        expressionIntensity: 1.0,
      },
      {
        caption: '今年必发',
        moodLabel: '霸气开运',
        exprDesc: 'confident triumphant boss smile looking down coolly',
        yawDeg: 22,
        pitchDeg: -16,
        rollDeg: -4,
        eyeYawDeg: -16,
        eyePitchDeg: 12,
        cameraAngle: 'low-angle-boss',
        gestureProp: 'confident cool pose holding a lucky red envelope effortlessly',
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.95,
      },
      {
        caption: '吃好喝好',
        moodLabel: '俏皮干杯',
        exprDesc: 'festive cheeky laughing grin with playful slight tongue peek',
        yawDeg: -18,
        pitchDeg: -4,
        rollDeg: 12,
        eyeYawDeg: 10,
        eyePitchDeg: -2,
        cameraAngle: 'prop-vibe',
        gestureProp: 'raising a festive sparkling drink cup in a joyful toast',
        expressionPreset: 'TONGUE_CENTER',
        expressionIntensity: 0.95,
      },
      {
        caption: '接好运啦',
        moodLabel: '捂嘴乐开花',
        exprDesc: 'delighted radiant laugh crinkling eyes in pure happiness',
        yawDeg: 20,
        pitchDeg: 4,
        rollDeg: 8,
        eyeYawDeg: -14,
        eyePitchDeg: -4,
        cameraAngle: 'hand-gesture',
        gestureProp: 'one hand covering mouth giggling happily at great fortune',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.0,
      },
    ],
  },
  gossip: {
    title: '吃瓜闺蜜吐槽局',
    subtitle: '闺蜜小群高频神态 · 端瓜吃瓜、细说展开、优雅翻白眼、我先笑为敬',
    slots: [
      {
        caption: '吃瓜第一线',
        moodLabel: '端瓜看戏',
        exprDesc: 'eager curious squinting gossip spectator gaze full of amusement',
        yawDeg: 26,
        pitchDeg: 4,
        rollDeg: -6,
        eyeYawDeg: -22,
        eyePitchDeg: -2,
        cameraAngle: 'prop-vibe',
        gestureProp: 'holding a fresh triangular slice of red watermelon like a gossip bystander',
        expressionPreset: 'SQUINT',
        expressionIntensity: 1.0,
      },
      {
        caption: '我先笑为敬',
        moodLabel: '捂嘴爆笑',
        exprDesc: 'unrestrained joyful open-mouth laugh tilting back gleefully',
        yawDeg: -18,
        pitchDeg: -10,
        rollDeg: 6,
        eyeYawDeg: 8,
        eyePitchDeg: -6,
        cameraAngle: 'hand-gesture',
        gestureProp: 'one hand lightly covering mouth while laughing uncontrollably',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.1,
      },
      {
        caption: '别太离谱',
        moodLabel: '优雅翻白眼',
        exprDesc: 'dramatic skeptical furrowed brow disgust with eyes rolling upward',
        yawDeg: -22,
        pitchDeg: -14,
        rollDeg: 6,
        eyeYawDeg: 14,
        eyePitchDeg: -20,
        cameraAngle: 'low-angle-boss',
        gestureProp: 'dismissive flick of one hand brushing off absurd drama',
        expressionPreset: 'DISGUST',
        expressionIntensity: 1.0,
      },
      {
        caption: '真的假的？',
        moodLabel: '广角震惊',
        exprDesc: 'wide-eyed amazed jaw-drop shocked disbelief leaning toward lens',
        yawDeg: 10,
        pitchDeg: -4,
        rollDeg: 5,
        eyeYawDeg: -4,
        eyePitchDeg: 2,
        cameraAngle: 'wide-05x',
        gestureProp: 'both palms pressed dramatically to cheeks in classic shock',
        expressionPreset: 'SURPRISE',
        expressionIntensity: 1.1,
      },
      {
        caption: '细说展开讲讲',
        moodLabel: '凑近说八卦',
        exprDesc: 'conspiratorial eager pursed funnel-lip whisper expression leaning in',
        yawDeg: -34,
        pitchDeg: 6,
        rollDeg: -8,
        eyeYawDeg: 22,
        eyePitchDeg: -4,
        cameraAngle: 'peek-corner',
        gestureProp: 'one hand cupped beside mouth whispering juicy gossip eagerly',
        expressionPreset: 'FUNNELER',
        expressionIntensity: 0.95,
      },
      {
        caption: '姐很冷静',
        moodLabel: '淡定抿嘴',
        exprDesc: 'poised unbothered slight lip tuck cool unimpressed gaze',
        yawDeg: 14,
        pitchDeg: -3,
        rollDeg: -3,
        eyeYawDeg: -10,
        eyePitchDeg: 4,
        cameraAngle: 'classic-bust',
        gestureProp: 'holding a dainty teacup calmly while judging the drama',
        expressionPreset: 'LIPS_ROLL_IN',
        expressionIntensity: 0.9,
      },
      {
        caption: '懂的都懂',
        moodLabel: '意味深长 Wink',
        exprDesc: 'knowing mischievous wink with sly confident side-eye smile',
        yawDeg: 22,
        pitchDeg: 4,
        rollDeg: -7,
        eyeYawDeg: -16,
        eyePitchDeg: -2,
        cameraAngle: 'hand-gesture',
        gestureProp: 'one fingertip playfully tapping nose knowingly',
        expressionPreset: 'WINK_LEFT',
        expressionIntensity: 1.0,
      },
      {
        caption: '笑发财了',
        moodLabel: '歪头吐舌笑',
        exprDesc: 'hilarious cheeky laughing expression with slight tongue peek',
        yawDeg: -16,
        pitchDeg: -4,
        rollDeg: 20,
        eyeYawDeg: 12,
        eyePitchDeg: -4,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'peace sign V gesture held cheekily beside laughing face',
        expressionPreset: 'TONGUE_CENTER',
        expressionIntensity: 1.0,
      },
      {
        caption: '就这？',
        moodLabel: '歪嘴嫌弃',
        exprDesc: 'skeptical unimpressed mouth-left grimace with sharp side-eye',
        yawDeg: 34,
        pitchDeg: -6,
        rollDeg: -7,
        eyeYawDeg: -24,
        eyePitchDeg: 6,
        cameraAngle: 'peek-corner',
        gestureProp: 'one hand on hip giving an incredulous side-eye glare',
        expressionPreset: 'MOUTH_LEFT',
        expressionIntensity: 1.0,
      },
      {
        caption: '惊掉下巴',
        moodLabel: '目瞪口呆',
        exprDesc: 'exaggerated jaw-dropped stunned gasp leaning close',
        yawDeg: -12,
        pitchDeg: -6,
        rollDeg: 7,
        eyeYawDeg: 6,
        eyePitchDeg: 4,
        cameraAngle: 'wide-05x',
        gestureProp: 'both hands hovering startled near jaw in hilarious awe',
        expressionPreset: 'STRETCH_FACE',
        expressionIntensity: 1.0,
      },
      {
        caption: '憋笑憋不住',
        moodLabel: '鼓腮憋笑',
        exprDesc: 'amused puffed cheeks barely holding back an explosive laugh',
        yawDeg: -24,
        pitchDeg: 6,
        rollDeg: 16,
        eyeYawDeg: 18,
        eyePitchDeg: -4,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'fingers pressing gently near lips trying not to burst out laughing',
        expressionPreset: 'BLOW',
        expressionIntensity: 1.0,
      },
      {
        caption: '求求发截图',
        moodLabel: '俯拍求瓜',
        exprDesc: 'adorable eager pleading puppy-dog eyes begging for the tea',
        yawDeg: 14,
        pitchDeg: 18,
        rollDeg: -9,
        eyeYawDeg: -8,
        eyePitchDeg: -16,
        cameraAngle: 'top-down-puppy',
        gestureProp: 'hands clasped politely together begging for screenshots',
        expressionPreset: 'CORNERS_DOWN',
        expressionIntensity: 0.95,
      },
    ],
  },
  unhinged: {
    title: '优雅发疯反差包',
    subtitle: '礼貌崩坏文学 · 体面人、微笑警告、情绪很稳定、已读乱回',
    slots: [
      {
        caption: '体面人',
        moodLabel: '标准假笑',
        exprDesc: 'overly polite rigidly composed graceful smile hiding chaos',
        yawDeg: 6,
        pitchDeg: 0,
        rollDeg: 3,
        eyeYawDeg: 0,
        eyePitchDeg: -2,
        cameraAngle: 'classic-bust',
        gestureProp: 'composed poised shoulders maintaining hilarious overly polite dignity',
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.95,
      },
      {
        caption: '微笑警告',
        moodLabel: '大佬冷笑',
        exprDesc: 'fierce dangerous raised-lip smirk warning gaze from above',
        yawDeg: 24,
        pitchDeg: -18,
        rollDeg: -5,
        eyeYawDeg: -18,
        eyePitchDeg: 14,
        cameraAngle: 'low-angle-boss',
        gestureProp: 'one finger raised lightly in a chillingly polite boss warning',
        expressionPreset: 'SNARL',
        expressionIntensity: 1.0,
      },
      {
        caption: '情绪很稳定',
        moodLabel: '广角瞪眼',
        exprDesc: 'wide-eyed intensely unblinking hilariously stressed stare leaning close',
        yawDeg: -8,
        pitchDeg: 2,
        rollDeg: -7,
        eyeYawDeg: 4,
        eyePitchDeg: 0,
        cameraAngle: 'wide-05x',
        gestureProp: 'holding an iced coffee cup tightly with stiff comedic poise',
        expressionPreset: 'SURPRISE',
        expressionIntensity: 1.05,
      },
      {
        caption: '已读乱回',
        moodLabel: '歪头发疯',
        exprDesc: 'chaotic cheeky playful tongue-out grin tilting head wildly',
        yawDeg: -18,
        pitchDeg: -4,
        rollDeg: 22,
        eyeYawDeg: 14,
        eyePitchDeg: -8,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'peace sign V gesture tilted carelessly beside cheek',
        expressionPreset: 'TONGUE_CENTER',
        expressionIntensity: 1.05,
      },
      {
        caption: '问题不大',
        moodLabel: '痛苦扶额',
        exprDesc: 'tightly pressed rolled-in lips barely holding polite composure',
        yawDeg: -14,
        pitchDeg: 10,
        rollDeg: -8,
        eyeYawDeg: 8,
        eyePitchDeg: -6,
        cameraAngle: 'hand-gesture',
        gestureProp: 'dramatic one-hand facepalm resting over forehead while eyes stay visible',
        expressionPreset: 'LIPS_ROLL_IN',
        expressionIntensity: 1.0,
      },
      {
        caption: '谢邀勿扰',
        moodLabel: '高冷侧颜',
        exprDesc: 'aloof cool unbothered editorial side-profile gaze',
        yawDeg: 36,
        pitchDeg: -10,
        rollDeg: -4,
        eyeYawDeg: -24,
        eyePitchDeg: 10,
        cameraAngle: 'peek-corner',
        gestureProp: 'coolly raising one hand in a polite stop-sign dismissal',
        expressionPreset: 'NEUTRAL',
        expressionIntensity: 0.7,
      },
      {
        caption: '累了毁灭吧',
        moodLabel: '俯拍生无可恋',
        exprDesc: 'dramatically exhausted downturned pouty gaze looking up helplessly',
        yawDeg: -16,
        pitchDeg: 18,
        rollDeg: -10,
        eyeYawDeg: 10,
        eyePitchDeg: -16,
        cameraAngle: 'top-down-puppy',
        gestureProp: 'resting chin limply on clasped hands in comedic defeat',
        expressionPreset: 'CORNERS_DOWN',
        expressionIntensity: 1.05,
      },
      {
        caption: '随它去吧',
        moodLabel: '鼓腮摆烂',
        exprDesc: 'exasperated cute puffed cheeks sighing expression letting go',
        yawDeg: 22,
        pitchDeg: -4,
        rollDeg: 18,
        eyeYawDeg: -16,
        eyePitchDeg: -12,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'shrugging casually with open palms up in carefree surrender',
        expressionPreset: 'BLOW',
        expressionIntensity: 1.0,
      },
      {
        caption: '气到质壁分离',
        moodLabel: '咬牙抓狂',
        exprDesc: 'hilariously intense clenched-jaw strained neck rage comedy face',
        yawDeg: -10,
        pitchDeg: 8,
        rollDeg: -8,
        eyeYawDeg: 6,
        eyePitchDeg: -8,
        cameraAngle: 'wide-05x',
        gestureProp: 'two tight comical fists shaking near chin in dramatic outrage',
        expressionPreset: 'PLATYSMA',
        expressionIntensity: 1.05,
      },
      {
        caption: '灵魂出窍',
        moodLabel: '放空托腮',
        exprDesc: 'vacant hollowed-cheek spaced-out stare totally checked out',
        yawDeg: 20,
        pitchDeg: 8,
        rollDeg: -20,
        eyeYawDeg: -16,
        eyePitchDeg: -14,
        cameraAngle: 'prop-vibe',
        gestureProp: 'holding an empty ceramic office mug limply in hilarious trance',
        expressionPreset: 'SUCK',
        expressionIntensity: 0.95,
      },
      {
        caption: '优雅翻白眼',
        moodLabel: '无语白眼',
        exprDesc: 'unimpressed wrinkled-nose disgust with exaggerated upward eye roll',
        yawDeg: -20,
        pitchDeg: -12,
        rollDeg: 6,
        eyeYawDeg: 12,
        eyePitchDeg: -20,
        cameraAngle: 'low-angle-boss',
        gestureProp: 'light dismissive wave of one hand brushing away chaos',
        expressionPreset: 'DISGUST',
        expressionIntensity: 1.0,
      },
      {
        caption: '别逼我发疯',
        moodLabel: '拧巴皱脸',
        exprDesc: 'scrunched-face dramatic cringe warning expression',
        yawDeg: 24,
        pitchDeg: 4,
        rollDeg: -8,
        eyeYawDeg: -16,
        eyePitchDeg: 4,
        cameraAngle: 'hand-gesture',
        gestureProp: 'both hands gripping imaginary air in comical restrained chaos',
        expressionPreset: 'COMPRESS_FACE',
        expressionIntensity: 1.0,
      },
    ],
  },
  livestream: {
    title: '直播带货宠粉包',
    subtitle: '直播间与粉丝群互动 · 欢迎宝子、冲冲冲、谢谢榜一、宠粉福利',
    slots: [
      {
        caption: '欢迎宝子',
        moodLabel: '挥手迎客',
        exprDesc: 'warm radiant welcoming host smile with sparkling eyes',
        yawDeg: -14,
        pitchDeg: 0,
        rollDeg: 6,
        eyeYawDeg: 8,
        eyePitchDeg: 0,
        cameraAngle: 'hand-gesture',
        gestureProp: 'waving one open hand cheerfully beside shoulder in warm hello',
        expressionPreset: 'HAPPY',
        expressionIntensity: 1.0,
      },
      {
        caption: '冲冲冲！',
        moodLabel: '高燃广角',
        exprDesc: 'super enthusiastic high-energy wide open shout smile leaning in',
        yawDeg: 12,
        pitchDeg: -6,
        rollDeg: -5,
        eyeYawDeg: -4,
        eyePitchDeg: -2,
        cameraAngle: 'wide-05x',
        gestureProp: 'pumping both fists enthusiastically in lively cheering energy',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.15,
      },
      {
        caption: '绝了必入',
        moodLabel: '道具种草',
        exprDesc: 'amazed excited wide-eyed impressed recommendation look',
        yawDeg: -16,
        pitchDeg: -2,
        rollDeg: -5,
        eyeYawDeg: 6,
        eyePitchDeg: 0,
        cameraAngle: 'prop-vibe',
        gestureProp: 'holding a shiny wrapped gift box proudly beside cheek',
        expressionPreset: 'SURPRISE',
        expressionIntensity: 1.0,
      },
      {
        caption: '别眨眼',
        moodLabel: '探头剧透',
        exprDesc: 'playful teasing suspenseful squint with knowing smirk',
        yawDeg: 36,
        pitchDeg: 4,
        rollDeg: -8,
        eyeYawDeg: -22,
        eyePitchDeg: -2,
        cameraAngle: 'peek-corner',
        gestureProp: 'one fingertip playfully tapping chin teasing an upcoming deal',
        expressionPreset: 'SQUINT',
        expressionIntensity: 0.95,
      },
      {
        caption: '安排上了',
        moodLabel: 'OK 眨眼',
        exprDesc: 'confident snappy right-eye wink with cheerful host grin',
        yawDeg: 20,
        pitchDeg: 4,
        rollDeg: 6,
        eyeYawDeg: -12,
        eyePitchDeg: -2,
        cameraAngle: 'hand-gesture',
        gestureProp: 'making a crisp confident OK hand sign beside cheek',
        expressionPreset: 'WINK_RIGHT',
        expressionIntensity: 1.0,
      },
      {
        caption: '谢谢榜一',
        moodLabel: '飞吻宠粉',
        exprDesc: 'grateful sweet kissy pucker thank-you expression',
        yawDeg: -20,
        pitchDeg: 6,
        rollDeg: 16,
        eyeYawDeg: 12,
        eyePitchDeg: -4,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'blowing a cute playful kiss with open palm near lips',
        expressionPreset: 'PUCKER',
        expressionIntensity: 1.05,
      },
      {
        caption: '点个关注',
        moodLabel: '比心放电',
        exprDesc: 'charming playful left-eye wink inviting smile',
        yawDeg: 18,
        pitchDeg: 4,
        rollDeg: -6,
        eyeYawDeg: -10,
        eyePitchDeg: -2,
        cameraAngle: 'hand-gesture',
        gestureProp: 'both hands making a bright Korean finger heart near chest',
        expressionPreset: 'WINK_LEFT',
        expressionIntensity: 1.0,
      },
      {
        caption: '宠粉福利',
        moodLabel: '调皮给糖',
        exprDesc: 'lively cheeky celebratory grin with playful tongue peek',
        yawDeg: 14,
        pitchDeg: -4,
        rollDeg: 18,
        eyeYawDeg: -10,
        eyePitchDeg: -4,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'holding a festive red coupon envelope playfully near cheek',
        expressionPreset: 'TONGUE_CENTER',
        expressionIntensity: 1.0,
      },
      {
        caption: '全场最低价',
        moodLabel: '大佬压价',
        exprDesc: 'confident cool commanding boss gaze delivering a killer deal',
        yawDeg: 24,
        pitchDeg: -16,
        rollDeg: -4,
        eyeYawDeg: -18,
        eyePitchDeg: 12,
        cameraAngle: 'low-angle-boss',
        gestureProp: 'pointing coolly downward with boss energy announcing a price drop',
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.95,
      },
      {
        caption: '求求点个赞',
        moodLabel: '俯拍卖萌',
        exprDesc: 'adorable big pleading puppy eyes gazing upward endearingly',
        yawDeg: -14,
        pitchDeg: 18,
        rollDeg: -9,
        eyeYawDeg: 8,
        eyePitchDeg: -16,
        cameraAngle: 'top-down-puppy',
        gestureProp: 'hands clasped politely together under chin asking for likes',
        expressionPreset: 'CORNERS_DOWN',
        expressionIntensity: 0.95,
      },
      {
        caption: '手慢无哦',
        moodLabel: '捂嘴催单',
        exprDesc: 'playful urgent amused grin crinkling eyes cheekily',
        yawDeg: -24,
        pitchDeg: 4,
        rollDeg: 7,
        eyeYawDeg: 16,
        eyePitchDeg: -2,
        cameraAngle: 'classic-bust',
        gestureProp: 'one hand cupped beside mouth calling out excitedly',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.0,
      },
      {
        caption: '下播拜拜',
        moodLabel: '挥手道别',
        exprDesc: 'warm cheerful farewell smile waving goodbye affectionately',
        yawDeg: 18,
        pitchDeg: 2,
        rollDeg: -8,
        eyeYawDeg: -10,
        eyePitchDeg: -2,
        cameraAngle: 'hand-gesture',
        gestureProp: 'waving goodbye warmly with both hands beside shoulders',
        expressionPreset: 'HAPPY',
        expressionIntensity: 1.0,
      },
    ],
  },
  'duo-couple': {
    title: '💕 情侣贴贴',
    subtitle: '撒娇摸头比心哄人·双人甜蜜互动专用',
    isDuo: true,
    slots: [
      {
        caption: '贴贴求抱',
        moodLabel: '撒娇贴贴',
        exprDesc: 'sweet affectionate leaning-in cuddly pucker smile',
        yawDeg: 18,
        pitchDeg: 4,
        rollDeg: 10,
        eyeYawDeg: -12,
        eyePitchDeg: -4,
        cameraAngle: 'hand-gesture',
        gestureProp: 'both characters leaning cheek-to-cheek with warm cozy embrace gesture',
        duoInteraction: 'Person A on the left happily leans their head gently against Person B shoulder while Person B on the right smiles warmly hugging back',
        expressionPreset: 'PUCKER',
        expressionIntensity: 1.0,
        decal: 'heart',
      },
      {
        caption: '摸头杀',
        moodLabel: '宠溺摸头',
        exprDesc: 'blissful shy happy smile enjoying affectionate head pat',
        yawDeg: 14,
        pitchDeg: 16,
        rollDeg: -8,
        eyeYawDeg: -10,
        eyePitchDeg: -14,
        cameraAngle: 'top-down-puppy',
        gestureProp: 'Person B gently patting the top of Person A head affectionately',
        duoInteraction: 'Person B on the right reaches over with a fond tender grin to pat the head of Person A on the left who beams shyly with rosy cheeks',
        expressionPreset: 'HAPPY',
        expressionIntensity: 1.0,
        decal: 'blush',
      },
      {
        caption: '比心锁死',
        moodLabel: '合体比心',
        exprDesc: 'radiant playful wink beaming joyfully together',
        yawDeg: -16,
        pitchDeg: -2,
        rollDeg: 6,
        eyeYawDeg: 8,
        eyePitchDeg: -2,
        cameraAngle: 'wide-05x',
        gestureProp: 'Person A and Person B joining one hand each together in the center to form a big heart',
        duoInteraction: 'Person A on the left and Person B on the right lean close toward the lens joining their hands together to form one adorable shared heart',
        expressionPreset: 'WINK_LEFT',
        expressionIntensity: 1.05,
        decal: 'star-eyes',
      },
      {
        caption: '买杯奶茶呗',
        moodLabel: '馋嘴撒娇',
        exprDesc: 'cute pleading hopeful eyes peeking eagerly sideways',
        yawDeg: 30,
        pitchDeg: 6,
        rollDeg: -6,
        eyeYawDeg: -20,
        eyePitchDeg: -4,
        cameraAngle: 'prop-vibe',
        gestureProp: 'Person A tugging sleeve cutely while pointing at a cute cup of boba milk tea',
        duoInteraction: 'Person A on the left gives adorable pleading puppy eyes toward Person B on the right who holds a cup of milk tea with an amused helpless grin',
        expressionPreset: 'CORNERS_DOWN',
        expressionIntensity: 0.95,
        decal: 'sparkle',
      },
      {
        caption: '哄我！',
        moodLabel: '鼓腮傲娇',
        exprDesc: 'cute puffed cheeks sulky pouting looking sideways',
        yawDeg: -24,
        pitchDeg: 4,
        rollDeg: -14,
        eyeYawDeg: 18,
        eyePitchDeg: -4,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'Person A crossing arms sulkily while Person B pokes their cheek apologetically',
        duoInteraction: 'Person A on the left puffs cheeks in cute mock sulk turning slightly away while Person B on the right leans over poking their cheek playfully trying to coax a smile',
        expressionPreset: 'BLOW',
        expressionIntensity: 1.05,
        decal: 'anger',
      },
      {
        caption: '我错了宝贝',
        moodLabel: '滑跪认错',
        exprDesc: 'sincere apologetic cute puppy eyes begging forgiveness',
        yawDeg: 16,
        pitchDeg: 14,
        rollDeg: 8,
        eyeYawDeg: -12,
        eyePitchDeg: -12,
        cameraAngle: 'peek-corner',
        gestureProp: 'Person A clasping both hands together begging earnestly beside unamused Person B',
        duoInteraction: 'Person A on the left clasps both palms together begging cutely for forgiveness while Person B on the right folds arms pretending to stay stern with a hidden smirk',
        expressionPreset: 'CORNERS_DOWN',
        expressionIntensity: 1.0,
        decal: 'tears',
      },
      {
        caption: '一起干杯',
        moodLabel: '甜蜜干杯',
        exprDesc: 'ecstatic bright wide open celebratory smile',
        yawDeg: -14,
        pitchDeg: -6,
        rollDeg: 5,
        eyeYawDeg: 6,
        eyePitchDeg: -2,
        cameraAngle: 'prop-vibe',
        gestureProp: 'both characters clinking two festive sparkling drink cups together cheerfully',
        duoInteraction: 'Person A on the left and Person B on the right cheerfully clink their iced drinks together in the middle celebrating with huge joyful smiles',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.1,
        decal: 'sparkle',
      },
      {
        caption: '晚安好梦',
        moodLabel: '睡前贴贴',
        exprDesc: 'cozy tender soft bedtime smile with warm eyes',
        yawDeg: 10,
        pitchDeg: 4,
        rollDeg: 12,
        eyeYawDeg: -6,
        eyePitchDeg: -2,
        cameraAngle: 'classic-bust',
        gestureProp: 'both characters resting hands together near cheeks in cozy sleepy goodnight wave',
        duoInteraction: 'Person A on the left and Person B on the right lean their heads gently together waving a cozy sleepy goodnight with sweet relaxed smiles',
        expressionPreset: 'WINK_RIGHT',
        expressionIntensity: 0.95,
        decal: 'blush',
      },
    ],
  },
  'duo-bestie': {
    title: '👯 闺蜜兄弟',
    subtitle: '一起吃瓜干饭甩锅·塑料情谊拉满',
    isDuo: true,
    slots: [
      {
        caption: '快看这个瓜',
        moodLabel: '凑头吃瓜',
        exprDesc: 'excited wide-eyed gossipy shock whispering eagerly',
        yawDeg: 24,
        pitchDeg: 4,
        rollDeg: -6,
        eyeYawDeg: -20,
        eyePitchDeg: -2,
        cameraAngle: 'peek-corner',
        gestureProp: 'holding a slice of red watermelon and pointing excitedly at an unseen phone screen',
        duoInteraction: 'Person A on the left leans conspiratorially toward Person B on the right sharing juicy gossip while both widen their eyes in hilarious fascination',
        expressionPreset: 'SURPRISE',
        expressionIntensity: 1.05,
        decal: 'question',
      },
      {
        caption: '干饭搭子',
        moodLabel: '快乐干饭',
        exprDesc: 'radiant wide open foodie grin bursting with excitement',
        yawDeg: -16,
        pitchDeg: -6,
        rollDeg: 6,
        eyeYawDeg: 8,
        eyePitchDeg: -2,
        cameraAngle: 'prop-vibe',
        gestureProp: 'both holding chopsticks and delicious milk tea cups cheering enthusiastically',
        duoInteraction: 'Person A on the left and Person B on the right happily hold up snacks and drinks side-by-side ready to feast like unstoppable foodie partners',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.1,
        decal: 'fire',
      },
      {
        caption: '互相甩锅',
        moodLabel: '指认现场',
        exprDesc: 'cheeky mischievous side glance pointing blame playfully',
        yawDeg: 26,
        pitchDeg: -4,
        rollDeg: -8,
        eyeYawDeg: -22,
        eyePitchDeg: 4,
        cameraAngle: 'wide-05x',
        gestureProp: 'both characters dramatically pointing index fingers at each other in comedic blame',
        duoInteraction: 'Person A on the left and Person B on the right hilariously point right at each other like the classic blame-pointing meme with cheeky shocked expressions',
        expressionPreset: 'SQUINT',
        expressionIntensity: 1.0,
        decal: 'lightning',
      },
      {
        caption: '绝交三秒',
        moodLabel: '塑料姐妹',
        exprDesc: 'dramatic unimpressed wrinkled-nose pout turning slightly away',
        yawDeg: -28,
        pitchDeg: -10,
        rollDeg: 6,
        eyeYawDeg: 20,
        eyePitchDeg: 10,
        cameraAngle: 'low-angle-boss',
        gestureProp: 'crossing arms dramatically back-to-back in mock three-second breakup',
        duoInteraction: 'Person A on the left and Person B on the right stand shoulder-to-shoulder turning slightly away with dramatic mock-huffy pouts while sneaking glances back',
        expressionPreset: 'DISGUST',
        expressionIntensity: 1.0,
        decal: 'anger',
      },
      {
        caption: '带带我呀',
        moodLabel: '抱大腿求带',
        exprDesc: 'adorable desperate pleading puppy eyes looking up',
        yawDeg: 16,
        pitchDeg: 18,
        rollDeg: -8,
        eyeYawDeg: -10,
        eyePitchDeg: -16,
        cameraAngle: 'top-down-puppy',
        gestureProp: 'Person A tugging Person B sleeve pleadingly while Person B gives a cool confident thumbs up',
        duoInteraction: 'Person A on the left begs cutely clinging to Person B sleeve while Person B on the right poses like a cool dependable pro ready to carry the team',
        expressionPreset: 'CORNERS_DOWN',
        expressionIntensity: 1.0,
        decal: 'tears',
      },
      {
        caption: '冲鸭姐妹',
        moodLabel: '并肩狂冲',
        exprDesc: 'fired-up energetic playful wink cheering at full blast',
        yawDeg: -14,
        pitchDeg: -6,
        rollDeg: 8,
        eyeYawDeg: 6,
        eyePitchDeg: -4,
        cameraAngle: 'hand-gesture',
        gestureProp: 'both pumping fists high in the air in unstoppable hype pose',
        duoInteraction: 'Person A on the left and Person B on the right pump their fists together side-by-side radiating high-energy squad hype',
        expressionPreset: 'WINK_LEFT',
        expressionIntensity: 1.05,
        decal: 'crown',
      },
      {
        caption: '别卷了求你',
        moodLabel: '拉住别卷',
        exprDesc: 'hilarious panicked tight-lipped exhaustion tilting head',
        yawDeg: 18,
        pitchDeg: 6,
        rollDeg: 18,
        eyeYawDeg: -14,
        eyePitchDeg: -6,
        cameraAngle: 'tilt-layflat',
        gestureProp: 'Person A dramatically holding back Person B shoulder begging them to stop overworking',
        duoInteraction: 'Person A on the left dramatically tugs back Person B on the right pleading with comedic exhaustion not to overachieve anymore',
        expressionPreset: 'LIPS_ROLL_IN',
        expressionIntensity: 1.0,
        decal: 'dizzy',
      },
      {
        caption: '真香警告',
        moodLabel: '双双真香',
        exprDesc: 'playful unapologetic cheeky tongue-peek grin',
        yawDeg: -18,
        pitchDeg: 2,
        rollDeg: 8,
        eyeYawDeg: 10,
        eyePitchDeg: -2,
        cameraAngle: 'classic-bust',
        gestureProp: 'both flashing matching cheerful peace signs near cheeks',
        duoInteraction: 'Person A on the left and Person B on the right lean cheek-to-cheek flashing matching mischievous victory signs admitting total delight',
        expressionPreset: 'TONGUE_CENTER',
        expressionIntensity: 1.0,
        decal: 'star-eyes',
      },
    ],
  },
  'duo-office': {
    title: '💼 职场搭子',
    subtitle: '摸鱼背锅拼奶茶·工位战友高频救场',
    isDuo: true,
    slots: [
      {
        caption: '一起摸鱼',
        moodLabel: '工位摸鱼',
        exprDesc: 'sly playful sneaky squinting smile peeking sideways',
        yawDeg: 32,
        pitchDeg: 4,
        rollDeg: -8,
        eyeYawDeg: -22,
        eyePitchDeg: -2,
        cameraAngle: 'peek-corner',
        gestureProp: 'both holding iced coffee cups furtively signaling a secret break',
        duoInteraction: 'Person A on the left and Person B on the right huddle close peeking cautiously sideways with sneaky grins like coworkers sneaking off for a break',
        expressionPreset: 'SQUINT',
        expressionIntensity: 1.0,
        decal: 'sweat',
      },
      {
        caption: '这锅你背',
        moodLabel: '丝滑甩锅',
        exprDesc: 'cheeky mischievous smirk pushing responsibility playfully',
        yawDeg: 22,
        pitchDeg: -6,
        rollDeg: 6,
        eyeYawDeg: -18,
        eyePitchDeg: 4,
        cameraAngle: 'wide-05x',
        gestureProp: 'Person A smoothly pointing both hands toward startled Person B',
        duoInteraction: 'Person A on the left smoothly gestures both open hands toward Person B on the right passing the blame while Person B reacts with comical wide-eyed disbelief',
        expressionPreset: 'WINK_RIGHT',
        expressionIntensity: 1.05,
        decal: 'lightning',
      },
      {
        caption: '替我顶住',
        moodLabel: '托付重任',
        exprDesc: 'dramatic pleading puppy eyes patting comrade shoulder',
        yawDeg: -14,
        pitchDeg: 16,
        rollDeg: -8,
        eyeYawDeg: 10,
        eyePitchDeg: -14,
        cameraAngle: 'top-down-puppy',
        gestureProp: 'Person A clasping hands pleadingly while patting Person B shoulder earnestly',
        duoInteraction: 'Person A on the left earnestly clasps hands begging Person B on the right to hold the fort while Person B salutes bravely with sweatdrop determination',
        expressionPreset: 'CORNERS_DOWN',
        expressionIntensity: 1.0,
        decal: 'sweat',
      },
      {
        caption: '下班快跑',
        moodLabel: '准点狂奔',
        exprDesc: 'ecstatic wide open-mouth joyful sprint celebration smile',
        yawDeg: -18,
        pitchDeg: -8,
        rollDeg: 6,
        eyeYawDeg: 8,
        eyePitchDeg: -4,
        cameraAngle: 'hand-gesture',
        gestureProp: 'both grabbing tote bags and waving wildly ready to bolt out the door',
        duoInteraction: 'Person A on the left and Person B on the right burst with pure freedom joy pulling each other forward to sprint off work right on time',
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.1,
        decal: 'fire',
      },
      {
        caption: '拼单奶茶',
        moodLabel: '续命拼单',
        exprDesc: 'bright energized hopeful inviting smile',
        yawDeg: 16,
        pitchDeg: -2,
        rollDeg: -6,
        eyeYawDeg: -8,
        eyePitchDeg: 0,
        cameraAngle: 'prop-vibe',
        gestureProp: 'both holding up tall iced milk tea and Americano coffee cups in cheerful toast',
        duoInteraction: 'Person A on the left and Person B on the right enthusiastically raise matching iced coffee and boba milk tea cups together for afternoon office survival',
        expressionPreset: 'HAPPY',
        expressionIntensity: 1.0,
        decal: 'sparkle',
      },
      {
        caption: '老板来了',
        moodLabel: '紧急警报',
        exprDesc: 'panicked wide-eyed comical startled freeze',
        yawDeg: -12,
        pitchDeg: 2,
        rollDeg: -7,
        eyeYawDeg: 14,
        eyePitchDeg: 2,
        cameraAngle: 'wide-05x',
        gestureProp: 'Person A nudging Person B urgently with hushed finger-to-lips alert gesture',
        duoInteraction: 'Person A on the left urgently nudges Person B on the right with wide panicked eyes while both freeze upright pretending to look super busy',
        expressionPreset: 'SURPRISE',
        expressionIntensity: 1.1,
        decal: 'lightning',
      },
      {
        caption: '谁爱干谁干',
        moodLabel: '集体摆烂',
        exprDesc: 'hilarious deadpan exhausted bored pout leaning lazily',
        yawDeg: 20,
        pitchDeg: -14,
        rollDeg: 18,
        eyeYawDeg: -16,
        eyePitchDeg: 12,
        cameraAngle: 'low-angle-boss',
        gestureProp: 'both shrugging carefree with palms up in unified office rebellion',
        duoInteraction: 'Person A on the left and Person B on the right lean back coolly shrugging in unison with deadpan unbothered boss attitude',
        expressionPreset: 'SNARL',
        expressionIntensity: 0.95,
        decal: 'crown',
      },
      {
        caption: '搭子加油',
        moodLabel: '碰拳打气',
        exprDesc: 'warm encouraging cheerful smile bumping fists together',
        yawDeg: -12,
        pitchDeg: 0,
        rollDeg: 5,
        eyeYawDeg: 6,
        eyePitchDeg: 0,
        cameraAngle: 'classic-bust',
        gestureProp: 'Person A and Person B bumping fists firmly together in the center',
        duoInteraction: 'Person A on the left and Person B on the right share an encouraging fist bump in the middle cheering each other on like unbeatable desk comrades',
        expressionPreset: 'HAPPY',
        expressionIntensity: 1.0,
        decal: 'clover',
      },
    ],
  },
};

export const MIRROR_PRESETS: Record<
  GnmMirrorCategory,
  Array<{ id: string; label: string; tag: string; instruction: string }>
> = {
  hairstyle: [
    {
      id: 'french-bangs-wave',
      label: '法式八字刘海 · 慵懒锁骨卷',
      tag: '修饰颧骨',
      instruction:
        'Soft airy French curtain bangs framing the cheekbones seamlessly blending into voluminous collarbone-length loose waves in natural dark espresso-brown color, lifted crown volume',
    },
    {
      id: 'jp-hush-cut',
      label: '日系高层次碎发（Hush Cut）',
      tag: '轻盈显脸小',
      instruction:
        'Modern Japanese lightweight feathered layered medium-long hush cut with wispy face-framing side strands hugging the jawline and airy translucent bangs in natural soft dark chestnut tone',
    },
    {
      id: 'sleek-bob',
      label: '利落初恋一刀切短发',
      tag: '清冷高级',
      instruction:
        'Crisp chin-to-neck length sleek blunt bob haircut with subtle inward ends, clean side-swept hairline, silky natural jet-black sheen highlighting the jawline and neck profile',
    },
    {
      id: 'tea-brown-long',
      label: '显白黑茶棕 · 高颅顶大波浪',
      tag: '氛围感拉满',
      instruction:
        'Luxurious waist-length glossy dark tea-brown loose cinematic waves with lifted high crown roots and soft side-parted S-curve bangs',
    },
    {
      id: 'ash-milk-tea',
      label: '冷调灰棕 / 奶茶发色换色',
      tag: '显白换发色',
      instruction:
        'Keep a natural layered medium-long silhouette while dyeing the hair a sophisticated cool-toned ash milk-tea beige-brown with dimensional glossy highlights and natural root blend',
    },
  ],
  makeup: [
    {
      id: 'clean-glass-skin',
      label: '韩系水光清透伪素颜妆',
      tag: '日常百搭',
      instruction:
        'Luminous Korean glass-skin natural makeup with sheer dewy highlight on cheekbones and nose bridge, feathery brushed brows, soft peach-nude glossy lips, delicate curled lashes',
    },
    {
      id: 'cool-editorial',
      label: '清冷高级灰粉微烟熏妆',
      tag: '质感拉满',
      instruction:
        'Refined cool-toned editorial makeup with subtle taupe-rose contour sculpting the cheek and nose bridge, elongated crisp eyeliner wing, velvet muted rose-mauve matte lips',
    },
    {
      id: 'bridal-glow',
      label: '精致柔光新娘试妆',
      tag: '重要场合',
      instruction:
        'Timeless luminous bridal makeup with porcelain satin skin finish, delicate individual false lashes, soft champagne shimmer on eyelids, romantic rose-pink blush and hydrated petal lips',
    },
    {
      id: 'sun-kissed-peach',
      label: '元气日杂蜜桃晒伤妆',
      tag: '减龄甜美',
      instruction:
        'Fresh Japanese magazine sun-kissed makeup with warm apricot-peach blush swept across cheeks and nose bridge, glossy coral-jelly lips, soft warm brown mascara',
    },
  ],
  accessory: [
    {
      id: 'thin-gold-glasses',
      label: '极细钛金复古圆框眼镜',
      tag: '智性恋神器',
      instruction:
        'Ultra-thin minimalist champagne-gold titanium round optical eyeglasses resting naturally on the nose bridge with subtle realistic lens reflections and clear ear temple fit visible from side angles',
    },
    {
      id: 'tortoise-square-glasses',
      label: '玳瑁微方框显脸小眼镜',
      tag: '修饰中庭',
      instruction:
        'Chic slim tortoiseshell acetate slightly oversized square optical frames positioned naturally on the nose bridge, enhancing facial proportions cleanly across front and side profiles',
    },
    {
      id: 'cat-eye-sunglasses',
      label: '法式猫眼黑框墨镜',
      tag: '度假出片',
      instruction:
        'Sleek glossy black French cat-eye sunglasses with subtle dark gradient lenses sitting naturally on the nose bridge and ears',
    },
    {
      id: 'pearl-drop-earrings',
      label: '极简流苏珍珠长耳饰',
      tag: '侧颜杀手锏',
      instruction:
        'Delicate minimalist freshwater pearl and fine gold linear drop earrings framing the jawline gracefully, clearly visible especially in 30-degree and 45-degree side profiles',
    },
  ],
};

const STYLE_TITLE_MAP: Record<GnmStickerStyleId, string> = {
  realistic: '超写实真人抓拍',
  'film-anime': '小红书胶片轻漫',
  'chibi-3d': '3D 潮玩盲盒 Q 版',
  'crayon-doodle': '手绘蜡笔涂鸦',
  'retro-pixel': '复古像素游戏',
  'plush-felt': '毛毡公仔',
  'ink-meme': '沙雕简笔',
};

const MIRROR_CATEGORY_LABELS: Record<GnmMirrorCategory, string> = {
  hairstyle: '发型与发色定制',
  makeup: '3D 立体妆容试色',
  accessory: '眼镜与耳饰试戴',
};

const DEFAULT_FACE_METRICS: GnmFaceMetrics = {
  faceShape: '流畅标准鹅蛋脸',
  profileLabel: '流畅自然东亚侧颜',
  faceAspectRatio: 1.32,
  jawTaperRatio: 0.78,
  profileDepthRatio: 0.49,
  recommendedHairstyles: ['法式八字刘海长卷发', '日系层次锁骨发', '高颅顶慵懒微卷'],
  avoidHairstyles: ['过于贴头皮的厚重齐刘海'],
  summary: '3D 头骨测算：流畅标准鹅蛋脸，侧颜过渡柔和自然。',
};

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function getProductsStatePath(labDir: string): string {
  return path.join(labDir, 'products-state.json');
}

function loadProductsState(labDir: string): GnmProductsStateFile {
  ensureDir(labDir);
  const fp = getProductsStatePath(labDir);
  if (!fs.existsSync(fp)) {
    return { poseSteals: [], stickerPacks: [], mirrorSessions: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as Partial<GnmProductsStateFile>;
    return {
      poseSteals: Array.isArray(parsed.poseSteals) ? parsed.poseSteals : [],
      stickerPacks: Array.isArray(parsed.stickerPacks) ? parsed.stickerPacks : [],
      mirrorSessions: Array.isArray(parsed.mirrorSessions) ? parsed.mirrorSessions : [],
    };
  } catch {
    return { poseSteals: [], stickerPacks: [], mirrorSessions: [] };
  }
}

function saveProductsState(labDir: string, state: GnmProductsStateFile): void {
  ensureDir(labDir);
  const fp = getProductsStatePath(labDir);
  const tmp = `${fp}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, fp);
}

function saveLabFile(labDir: string, subDir: string, filename: string, buf: Buffer): string {
  const dir = path.join(labDir, subDir);
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, filename), buf);
  return `/gnm-lab-media/${subDir}/${filename}`;
}

function resolveAnyMediaToBuffer(
  labDir: string,
  url: string,
  loadBufFn: typeof loadImageUrlAsBuffer
): Promise<Buffer | null> {
  if (url.startsWith('/gnm-lab-media/')) {
    const rel = url.slice('/gnm-lab-media/'.length);
    const abs = path.resolve(labDir, rel);
    if (abs.startsWith(path.resolve(labDir) + path.sep) && fs.existsSync(abs)) {
      return Promise.resolve(fs.readFileSync(abs));
    }
    return Promise.resolve(null);
  }
  if (url.startsWith('/media/')) {
    const rel = url.slice('/media/'.length);
    const abs = path.join(MEDIA_DIR, rel);
    if (fs.existsSync(abs)) {
      return Promise.resolve(fs.readFileSync(abs));
    }
  }
  return loadBufFn(url);
}

async function compactToJpegB64(buf: Buffer, maxEdge = 896): Promise<string> {
  try {
    const out = await sharp(buf)
      .rotate()
      .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
    return out.toString('base64');
  } catch {
    return buf.toString('base64');
  }
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function bufToDataUri(buf: Buffer): string {
  const mime = buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : 'image/png';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

async function resolvePartnerForSticker(
  params: {
    partnerPersonaId?: string;
    partnerImageDataUrl?: string;
    partnerLabel?: string;
  },
  deps: GnmLabDeps
): Promise<{
  personaId?: string;
  label: string;
  sourceImageUrl: string;
  sourceImageDataUriOrUrl: string;
} | null> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  if (params.partnerImageDataUrl && params.partnerImageDataUrl.trim()) {
    const clean = params.partnerImageDataUrl.trim();
    const match = clean.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) {
      throw new Error('搭子/CP 图片格式无效，请上传 PNG/JPG 照片');
    }
    const rawBuf = Buffer.from(match[2]!, 'base64');
    const ext = match[1]?.includes('png') ? 'png' : 'jpg';
    const filename = `partner-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const savedUrl = saveLabFile(labDir, 'stickers', filename, rawBuf);
    return {
      label: (params.partnerLabel || '').trim() || '我的搭子',
      sourceImageUrl: savedUrl,
      sourceImageDataUriOrUrl: clean,
    };
  }

  if (params.partnerPersonaId && params.partnerPersonaId.trim()) {
    const pid = params.partnerPersonaId.trim();
    const store = (deps.loadStoreFn ?? loadStore)();
    const persona = store.personas.find((p) => p.id === pid);
    if (!persona) {
      throw new Error(`未找到搭子数字人 (${pid})`);
    }
    const imgUrl = findPersonaFaceLockImageUrl(persona) || persona.coverImageUrl;
    if (!imgUrl) {
      throw new Error(`搭子数字人「${persona.name}」尚无可用形象图`);
    }
    return {
      personaId: persona.id,
      label: (params.partnerLabel || '').trim() || persona.name,
      sourceImageUrl: imgUrl,
      sourceImageDataUriOrUrl: imgUrl,
    };
  }

  return null;
}

async function resolveExistingPackPartnerRef(
  pack: GnmStickerPackRecord,
  labDir: string,
  loadBuf: typeof loadImageUrlAsBuffer
): Promise<string | null> {
  if (!pack.isDuo || !pack.partnerSourceImageUrl) return null;
  if (pack.partnerSourceImageUrl.startsWith('/gnm-lab-media/')) {
    const buf = await resolveAnyMediaToBuffer(labDir, pack.partnerSourceImageUrl, loadBuf);
    if (buf && buf.length > 0) {
      return bufToDataUri(buf);
    }
  }
  return pack.partnerSourceImageUrl;
}

function buildDuoInteractionNote(
  explicit?: string,
  caption?: string,
  gestureProp?: string
): string {
  if (explicit && explicit.trim()) return explicit.trim();
  const gestureHint = gestureProp && gestureProp.trim() ? ` while ${gestureProp.trim()}` : '';
  const capHint = caption && caption.trim() ? ` matching the lively mood of "${caption.trim()}"` : '';
  return `Person A on the left and Person B on the right pose closely together with warm playful chemistry${gestureHint}${capHint}`;
}

// ---------- Sharp 图像合成：托尼沟通卡（贴纸与海报合成已迁至 stickerComposer.ts） ----------

async function renderTonyCommunicationCardPng(params: {
  viewBufs: Array<{ label: string; buf: Buffer }>;
  subjectLabel: string;
  presetLabel: string;
  faceMetrics: GnmFaceMetrics;
}): Promise<Buffer> {
  try {
    const tileW = 360;
    const tileH = 480;
    const gap = 20;
    const padX = 36;
    const headerH = 110;
    const footerH = 140;
    const width = padX * 2 + 3 * tileW + 2 * gap;
    const height = headerH + tileH + footerH;

    const recs = params.faceMetrics.recommendedHairstyles.join(' · ');
    const bgSvg = Buffer.from(
      `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
        <rect width="${width}" height="${height}" fill="#faf9f7"/>
        <text x="${padX}" y="48" font-family="PingFang SC, Hiragino Sans GB, sans-serif" font-size="30" font-weight="800" fill="#161513">${escapeXml(`${params.subjectLabel} · 3D 三视角造型沟通卡`)}</text>
        <text x="${padX}" y="82" font-family="PingFang SC, Hiragino Sans GB, sans-serif" font-size="18" fill="#69635b">${escapeXml(`目标造型：${params.presetLabel}`)}</text>
        <rect x="${padX}" y="${headerH + tileH + 18}" width="${width - padX * 2}" height="96" rx="16" fill="#ffffff" stroke="#e5e0d8" stroke-width="2"/>
        <text x="${padX + 20}" y="${headerH + tileH + 54}" font-family="PingFang SC, Hiragino Sans GB, sans-serif" font-size="18" font-weight="700" fill="#161513">${escapeXml(params.faceMetrics.summary)}</text>
        <text x="${padX + 20}" y="${headerH + tileH + 88}" font-family="PingFang SC, Hiragino Sans GB, sans-serif" font-size="16" fill="#1e7a4c">${escapeXml(`3D 骨相推荐方向：${recs}`)}</text>
      </svg>`
    );

    const composites: Array<{ input: Buffer; top: number; left: number }> = [
      { input: bgSvg, top: 0, left: 0 },
    ];

    for (let i = 0; i < Math.min(3, params.viewBufs.length); i += 1) {
      const v = params.viewBufs[i]!;
      const left = padX + i * (tileW + gap);
      const resized = await sharp(v.buf)
        .resize(tileW, tileH, { fit: 'cover', position: 'attention' })
        .png()
        .toBuffer();
      const labelPill = Buffer.from(
        `<svg width="${tileW}" height="40" xmlns="http://www.w3.org/2000/svg">
          <rect x="12" y="6" width="160" height="28" rx="14" fill="#161513" fill-opacity="0.78"/>
          <text x="92" y="25" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#ffffff">${escapeXml(v.label)}</text>
        </svg>`
      );
      composites.push({ input: resized, top: headerH, left });
      composites.push({ input: labelPill, top: headerH + 8, left });
    }

    return await sharp({
      create: { width, height, channels: 4, background: { r: 250, g: 249, b: 247, alpha: 1 } },
    })
      .composite(composites)
      .png()
      .toBuffer();
  } catch {
    return params.viewBufs[0]?.buf || Buffer.alloc(0);
  }
}

// ============================================================================
// Public Product APIs
// ============================================================================

export function getGnmProductsOverview(
  deps: GnmLabDeps = {},
  opts?: { remoteOnline?: boolean }
): {
  poseSteals: GnmPoseStealRecord[];
  stickerPacks: GnmStickerPackRecord[];
  mirrorSessions: GnmMirrorSessionRecord[];
  offlineEngine: GnmOfflineEngineStatus;
  catalogs: {
    stickerScripts: Array<{
      id: BuiltinGnmStickerScriptId;
      title: string;
      subtitle: string;
      isDuo: boolean;
      captions: string[];
    }>;
    stickerStyles: typeof STICKER_STYLES;
    stickerCameraAngles: StickerCameraAnglePublic[];
    stickerExpressions: StickerExpressionPresetPublic[];
    stickerGifMotions: typeof STICKER_GIF_MOTIONS;
    stickerCaptionRewriteThemes: typeof STICKER_CAPTION_REWRITE_THEMES;
    mirrorPresets: typeof MIRROR_PRESETS;
  };
} {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const state = loadProductsState(labDir);
  const remoteOnline = opts?.remoteOnline ?? getLastKnownGnmRemoteOnline();
  return {
    poseSteals: state.poseSteals.slice(0, 16),
    stickerPacks: state.stickerPacks.slice(0, 12),
    mirrorSessions: state.mirrorSessions.slice(0, 12),
    offlineEngine: inspectOfflineEngineStatus(labDir, remoteOnline),
    catalogs: {
      stickerScripts: (Object.keys(STICKER_SCRIPTS) as BuiltinGnmStickerScriptId[]).map((id) => ({
        id,
        title: STICKER_SCRIPTS[id].title,
        subtitle: STICKER_SCRIPTS[id].subtitle,
        isDuo: Boolean(STICKER_SCRIPTS[id].isDuo),
        captions: STICKER_SCRIPTS[id].slots.map((s) => s.caption),
      })),
      stickerStyles: STICKER_STYLES,
      stickerCameraAngles: listPublicCameraAngles(),
      stickerExpressions: listPublicExpressionPresets(),
      stickerGifMotions: STICKER_GIF_MOTIONS,
      stickerCaptionRewriteThemes: STICKER_CAPTION_REWRITE_THEMES,
      mirrorPresets: MIRROR_PRESETS,
    },
  };
}

/** 产品 C：爆款图偷机位 & 偷表情（0 串脸复刻） */
export async function runGnmPoseStealShoot(
  params: {
    personaId: string;
    referenceImageDataUrl?: string;
    referenceImageUrl?: string;
    sceneNote?: string;
    aspectRatio?: AspectRatio;
    expressionScale?: number;
  },
  deps: GnmLabDeps = {}
): Promise<GnmPoseStealRecord> {
  const t0 = Date.now();
  const labDir = deps.labDir || GNM_LAB_DIR;
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const settings: ProviderSettings = (deps.getSettingsFn ?? getEffectiveSettings)();
  const genImage = deps.generateImageFn ?? generateImageWithProvider;

  const profile = await ensurePersonaGnmIdentity(params.personaId, deps);
  const id = `steal-${crypto.randomUUID().slice(0, 8)}`;

  let refBuf: Buffer | null = null;
  let savedRefUrl = '';
  if (params.referenceImageDataUrl?.trim()) {
    const m = params.referenceImageDataUrl.trim().match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!m) throw new Error('爆款参考图格式无效');
    refBuf = Buffer.from(m[2]!, 'base64');
    const ext = m[1]?.includes('png') ? 'png' : 'jpg';
    savedRefUrl = saveLabFile(labDir, 'pose-steals', `${id}-ref.${ext}`, refBuf);
  } else if (params.referenceImageUrl?.trim()) {
    refBuf = await resolveAnyMediaToBuffer(labDir, params.referenceImageUrl.trim(), loadBuf);
    savedRefUrl = params.referenceImageUrl.trim();
  }
  if (!refBuf) {
    throw new Error('请上传一张人像爆款参考图');
  }

  const sceneNote =
    (params.sceneNote || '').trim() ||
    '午后自然光电影感生活抓拍，温柔浅景深与真实肤质质感';
  const aspectRatio: AspectRatio = params.aspectRatio || '3:4';

  // 若用户直选本地白底无脸姿势库（/poses/*.webp），走纯姿态直通生图模板，避免无脸灰模送入人脸追踪器报错
  if (savedRefUrl.startsWith('/poses/')) {
    const cleanPoseUrl = savedRefUrl.split('?')[0] || savedRefUrl;
    const poseItem = loadPoseLibraryItems().find((item) => item.imageUrl === cleanPoseUrl);
    const poseTitle = poseItem?.title || '标准姿态参考';
    const poseDesc = poseItem?.promptSpec || poseItem?.description || poseTitle;

    const prompt = renderGnmLabPromptFromDisk({
      templateName: 'gnm-pose-library-shoot',
      slots: {
        POSE_TITLE: poseTitle,
        POSE_DESC: poseDesc,
        SCENE_NOTE: sceneNote,
      },
      overlayDir,
    });

    const genRes = await genImage({
      prompt,
      aspectRatio,
      referenceUrls: [profile.sourceImageUrl, cleanPoseUrl],
      requireAllReferences: true,
      inputFidelity: 'high',
      preferInputFidelitySupport: true,
      settings,
    });

    const record: GnmPoseStealRecord = {
      id,
      personaId: profile.personaId,
      personaName: profile.personaName,
      personaSourceUrl: profile.sourceImageUrl,
      referenceImageUrl: cleanPoseUrl,
      sceneNote,
      aspectRatio,
      stolenPoseDeg: { yaw: 0, pitch: 0, roll: 0 },
      stolenTags: [poseTitle, ...(poseItem?.tags.slice(0, 2) || ['姿势库'])],
      clayUrl: cleanPoseUrl,
      depthUrl: cleanPoseUrl,
      resultImageUrl: genRes.imageUrl,
      modelLabel: genRes.modelLabel,
      timingSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
      createdAt: new Date().toISOString(),
    };

    const state = loadProductsState(labDir);
    state.poseSteals.unshift(record);
    state.poseSteals = state.poseSteals.slice(0, 16);
    saveProductsState(labDir, state);
    return record;
  }

  const transferred = await callGnmTransferPose(
    {
      referenceImageBase64: await compactToJpegB64(refBuf, 896),
      targetIdentity: profile.identity,
      expressionScale: params.expressionScale ?? 1.0,
      width: 512,
      height: 640,
    },
    { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
  );

  const clayBuf = Buffer.from(transferred.clayPngBase64, 'base64');
  const depthBuf = Buffer.from(transferred.depthPngBase64, 'base64');
  const clayUrl = saveLabFile(labDir, 'pose-steals', `${id}-clay.jpg`, clayBuf);
  const depthUrl = saveLabFile(labDir, 'pose-steals', `${id}-depth.png`, depthBuf);

  const prompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-pose-steal-shoot',
    slots: {
      YAW_DEG: String(transferred.poseDeg.yaw),
      PITCH_DEG: String(transferred.poseDeg.pitch),
      ROLL_DEG: String(transferred.poseDeg.roll),
      SCENE_NOTE: sceneNote,
    },
    overlayDir,
  });

  const genRes = await genImage({
    prompt,
    aspectRatio,
    referenceUrls: [profile.sourceImageUrl, bufToDataUri(clayBuf), bufToDataUri(depthBuf)],
    requireAllReferences: true,
    inputFidelity: 'high',
    preferInputFidelitySupport: true,
    settings,
  });

  const record: GnmPoseStealRecord = {
    id,
    personaId: profile.personaId,
    personaName: profile.personaName,
    personaSourceUrl: profile.sourceImageUrl,
    referenceImageUrl: savedRefUrl,
    sceneNote,
    aspectRatio,
    stolenPoseDeg: transferred.poseDeg,
    stolenTags: transferred.tags,
    clayUrl,
    depthUrl,
    resultImageUrl: genRes.imageUrl,
    modelLabel: genRes.modelLabel,
    timingSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    createdAt: new Date().toISOString(),
  };

  const state = loadProductsState(labDir);
  state.poseSteals.unshift(record);
  state.poseSteals = state.poseSteals.slice(0, 16);
  saveProductsState(labDir, state);
  return record;
}

export function savePoseStealToPhotoShoot(
  stealId: string,
  deps: GnmLabDeps = {}
): { shoot: IpPhotoShootEntity; steal: GnmPoseStealRecord } {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const state = loadProductsState(labDir);
  const steal = state.poseSteals.find((s) => s.id === stealId);
  if (!steal) throw new Error('未找到对应的爆款神态复刻记录');

  const now = new Date().toISOString();
  const shootId = `shoot-steal-${crypto.randomUUID().slice(0, 8)}`;
  const cand: CandidateImage = {
    id: `cand-${crypto.randomUUID().slice(0, 8)}`,
    imageUrl: steal.resultImageUrl,
    prompt: `爆款神态复刻 · ${steal.stolenTags.join(' / ')} · ${steal.sceneNote}`,
    viewSpec: steal.aspectRatio,
    aspectRatio: steal.aspectRatio,
    skillIdUsed: 'gnm-lab-products',
    skillHashSignature: 'gnm-pose-steal',
    modelLabel: steal.modelLabel || 'GNM 爆款神态复刻',
    referenceUrls: [steal.personaSourceUrl],
    shotTitle: steal.stolenTags.slice(0, 2).join(' · ') || '爆款复刻',
    shotType: `Yaw ${steal.stolenPoseDeg.yaw}° / Pitch ${steal.stolenPoseDeg.pitch}°`,
    sceneDetail: steal.sceneNote,
    createdAt: now,
  };

  const shoot: IpPhotoShootEntity = {
    id: shootId,
    personaId: steal.personaId,
    personaName: steal.personaName,
    title: `爆款神态复刻 · ${steal.personaName}`,
    sceneId: 'gnm-pose-steal',
    sceneName: '3D 导演棚（爆款神态复刻）',
    aspectRatio: steal.aspectRatio,
    customPromptNote: steal.sceneNote,
    directorSummary: `从爆款参考图剥离原脸，仅复刻 3D 姿态与微表情（${steal.stolenTags.join(' / ')}）`,
    plannedShotCount: 1,
    completedShotCount: 1,
    failedShotCount: 0,
    candidates: [cand],
    selectedCandidateId: cand.id,
    generationStatus: 'ready',
    createdAt: now,
    updatedAt: now,
  };

  const doMutate = deps.mutateStoreFn ?? mutateStore;
  doMutate((store) => {
    if (!store.photoShoots) store.photoShoots = [];
    store.photoShoots.unshift(shoot);
    return shoot;
  });

  steal.savedShootId = shootId;
  saveProductsState(labDir, state);
  return { shoot, steal };
}

export interface RunGnmStickerPackParams {
  personaId?: string;
  selfieDataUrl?: string;
  subjectName?: string;
  partnerPersonaId?: string;
  partnerImageDataUrl?: string;
  partnerLabel?: string;
  scriptId: GnmStickerScriptId;
  styleId: GnmStickerStyleId;
  angleMode?: StickerAngleMode;
  moldMode?: GnmMoldMode;
  count?: number;
  customCaptions?: string[];
  customTitle?: string;
  customSlots?: Array<Partial<StickerCustomSlotDraft>>;
  styleConfig?: Partial<StickerStyleConfig>;
  posterTheme?: StickerPosterTheme;
  onProgress?: (patch: Partial<GnmStickerJobStatus>) => void;
}

export interface AppendGnmStickerSlotInput {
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
  duoInteraction?: string;
  decal?: StickerDecalId;
}

const MAX_STICKER_JOBS = 30;
const stickerJobStore = new Map<string, GnmStickerJobStatus>();

function pruneStickerJobs(): void {
  while (stickerJobStore.size > MAX_STICKER_JOBS) {
    const oldestKey = stickerJobStore.keys().next().value;
    if (!oldestKey) break;
    stickerJobStore.delete(oldestKey);
  }
}

function normalizeStickerStyleId(input?: unknown): GnmStickerStyleId {
  if (
    input === 'film-anime' ||
    input === 'chibi-3d' ||
    input === 'crayon-doodle' ||
    input === 'retro-pixel' ||
    input === 'plush-felt' ||
    input === 'ink-meme'
  ) {
    return input;
  }
  return 'realistic';
}

function resolveStickerTemplateName(
  styleId: GnmStickerStyleId,
  isDuo = false
): GnmLabTemplateName {
  if (isDuo) {
    switch (styleId) {
      case 'film-anime':
        return 'gnm-sticker-duo-film-anime';
      case 'chibi-3d':
        return 'gnm-sticker-duo-chibi-3d';
      case 'crayon-doodle':
        return 'gnm-sticker-duo-crayon-doodle';
      case 'retro-pixel':
        return 'gnm-sticker-duo-retro-pixel';
      case 'plush-felt':
        return 'gnm-sticker-duo-plush-felt';
      case 'ink-meme':
        return 'gnm-sticker-duo-ink-meme';
      default:
        return 'gnm-sticker-duo-realistic';
    }
  }
  switch (styleId) {
    case 'film-anime':
      return 'gnm-sticker-film-anime';
    case 'chibi-3d':
      return 'gnm-sticker-chibi-3d';
    case 'crayon-doodle':
      return 'gnm-sticker-crayon-doodle';
    case 'retro-pixel':
      return 'gnm-sticker-retro-pixel';
    case 'plush-felt':
      return 'gnm-sticker-plush-felt';
    case 'ink-meme':
      return 'gnm-sticker-ink-meme';
    default:
      return 'gnm-sticker-realistic';
  }
}

async function rebuildStickerPackPoster(
  labDir: string,
  pack: GnmStickerPackRecord,
  loadBuf: typeof loadImageUrlAsBuffer,
  revSuffix?: string
): Promise<string> {
  const stickerBufs: Buffer[] = [];
  for (const item of pack.items) {
    const buf = await resolveAnyMediaToBuffer(labDir, item.stickerUrl, loadBuf);
    if (buf && buf.length > 0) {
      stickerBufs.push(buf);
    }
  }
  if (stickerBufs.length === 0) {
    return pack.posterUrl || pack.items[0]?.stickerUrl || '';
  }
  const posterBuf = await renderStickerPosterPng(
    stickerBufs,
    `${pack.subjectLabel} · ${pack.scriptTitle}`,
    `${pack.styleTitle} · 共 ${pack.items.length} 枚 3D 精准微表情贴纸`,
    normalizeStickerPosterTheme(pack.posterTheme)
  );
  if (posterBuf.length === 0) {
    return pack.posterUrl || pack.items[0]?.stickerUrl || '';
  }
  const filename = revSuffix ? `${pack.id}-poster-${revSuffix}.png` : `${pack.id}-poster.png`;
  return saveLabFile(labDir, 'stickers', filename, posterBuf);
}

function hydrateRawSlotWithPreset(
  rawSlot: Partial<StickerCustomSlotDraft>,
  index: number
): StickerSlotSpec {
  const preset = rawSlot.presetId ? getExpressionPresetById(rawSlot.presetId) : undefined;
  const mergedInput: Partial<StickerCustomSlotDraft> = preset
    ? {
        caption: rawSlot.caption ?? preset.defaultCaption,
        moodLabel: rawSlot.moodLabel ?? preset.moodLabel,
        exprDesc: rawSlot.exprDesc ?? preset.exprDesc,
        expressionPreset: rawSlot.expressionPreset ?? preset.expressionPreset,
        expressionIntensity: rawSlot.expressionIntensity ?? preset.expressionIntensity,
        yawDeg: rawSlot.yawDeg ?? preset.yawDeg,
        pitchDeg: rawSlot.pitchDeg ?? preset.pitchDeg,
        rollDeg: rawSlot.rollDeg ?? preset.rollDeg,
        eyeYawDeg: rawSlot.eyeYawDeg ?? preset.eyeYawDeg,
        eyePitchDeg: rawSlot.eyePitchDeg ?? preset.eyePitchDeg,
        cameraAngle: rawSlot.cameraAngle ?? preset.cameraAngle,
        gestureProp: rawSlot.gestureProp ?? preset.gestureProp,
        decal: rawSlot.decal ?? preset.decal,
      }
    : rawSlot;

  const clean = sanitizeStickerSlotDraft(mergedInput, index, undefined, {
    allowDramaticAngles: true,
  });

  return {
    caption: clean.caption,
    moodLabel: clean.moodLabel,
    exprDesc: clean.exprDesc,
    yawDeg: clean.yawDeg,
    pitchDeg: clean.pitchDeg,
    rollDeg: clean.rollDeg,
    eyeYawDeg: clean.eyeYawDeg ?? 0,
    eyePitchDeg: clean.eyePitchDeg ?? 0,
    cameraAngle: clean.cameraAngle,
    gestureProp: clean.gestureProp,
    duoInteraction: clean.duoInteraction,
    expressionPreset: clean.expressionPreset,
    expressionIntensity: clean.expressionIntensity ?? 1.0,
    decal: clean.decal,
  };
}

function resolveBuiltinStickerCount(rawCount?: number): 4 | 8 | 12 {
  if (rawCount === 12) return 12;
  if (rawCount === 8) return 8;
  return 4;
}

function resolveCustomStickerCount(rawCount: number | undefined, availableLen: number): number {
  const cappedAvail = Math.min(12, Math.max(1, availableLen));
  if (typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 1) {
    return Math.min(cappedAvail, Math.min(12, Math.floor(rawCount)));
  }
  return cappedAvail;
}

function resolveStickerStyleSpecTemplateName(styleId: GnmStickerStyleId): GnmLabTemplateName {
  switch (styleId) {
    case 'film-anime':
      return 'gnm-sticker-style-spec-film-anime';
    case 'chibi-3d':
      return 'gnm-sticker-style-spec-chibi-3d';
    case 'crayon-doodle':
      return 'gnm-sticker-style-spec-crayon-doodle';
    case 'retro-pixel':
      return 'gnm-sticker-style-spec-retro-pixel';
    case 'plush-felt':
      return 'gnm-sticker-style-spec-plush-felt';
    case 'ink-meme':
      return 'gnm-sticker-style-spec-ink-meme';
    default:
      return 'gnm-sticker-style-spec-realistic';
  }
}

function buildStickerPromptAndReferences(params: {
  styleId: GnmStickerStyleId;
  isDuo: boolean;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  exprDesc: string;
  cameraNote: string;
  gestureNote: string;
  duoNote?: string;
  caption: string;
  subjectRefUrl: string;
  partnerRefUrl?: string | null;
  mold: ResolvedMoldPriorResult;
  overlayDir: string;
}): { prompt: string; referenceUrls: string[] } {
  const baseSlots: Record<string, string> = {
    YAW_DEG: String(params.yawDeg),
    PITCH_DEG: String(params.pitchDeg),
    ROLL_DEG: String(params.rollDeg),
    EXPRESSION_DESC: params.exprDesc,
    CAMERA_ANGLE_NOTE: params.cameraNote,
    GESTURE_PROP_NOTE: params.gestureNote,
    ...(params.isDuo ? { DUO_INTERACTION_NOTE: params.duoNote || '' } : {}),
    CAPTION_TEXT: params.caption,
  };

  // Full 3D expression lock (Tier 1 offline-3d-rig / Tier 2 static / Tier 3 remote-l4)
  if (params.mold.hasExpressionLock && params.mold.clayPng && params.mold.depthPng) {
    const prompt = renderGnmLabPromptFromDisk({
      templateName: resolveStickerTemplateName(params.styleId, params.isDuo),
      slots: baseSlots,
      overlayDir: params.overlayDir,
    });
    const referenceUrls =
      params.isDuo && params.partnerRefUrl
        ? [params.subjectRefUrl, params.partnerRefUrl, bufToDataUri(params.mold.clayPng)]
        : [params.subjectRefUrl, bufToDataUri(params.mold.clayPng), bufToDataUri(params.mold.depthPng)];
    return { prompt, referenceUrls };
  }

  const styleSpec = renderGnmLabPromptFromDisk({
    templateName: resolveStickerStyleSpecTemplateName(params.styleId),
    slots: {},
    overlayDir: params.overlayDir,
  });

  // Tier 4A: Offline 3D Pose-Only Angle Guide (locks skull & head turn, renders fresh expression)
  if (params.mold.clayPng && params.mold.depthPng) {
    const prompt = renderGnmLabPromptFromDisk({
      templateName: params.isDuo ? 'gnm-sticker-pose-guide-duo' : 'gnm-sticker-pose-guide-solo',
      slots: {
        ...baseSlots,
        STYLE_SPEC: styleSpec,
      },
      overlayDir: params.overlayDir,
    });
    const referenceUrls =
      params.isDuo && params.partnerRefUrl
        ? [params.subjectRefUrl, params.partnerRefUrl, bufToDataUri(params.mold.clayPng)]
        : [params.subjectRefUrl, bufToDataUri(params.mold.clayPng), bufToDataUri(params.mold.depthPng)];
    return { prompt, referenceUrls };
  }

  // Tier 4B: Direct No-Mold (zero clay needed)
  const prompt = renderGnmLabPromptFromDisk({
    templateName: params.isDuo ? 'gnm-sticker-direct-duo' : 'gnm-sticker-direct-solo',
    slots: {
      ...baseSlots,
      STYLE_SPEC: styleSpec,
    },
    overlayDir: params.overlayDir,
  });
  const referenceUrls =
    params.isDuo && params.partnerRefUrl
      ? [params.subjectRefUrl, params.partnerRefUrl]
      : [params.subjectRefUrl];
  return { prompt, referenceUrls };
}

async function resolveSubjectOfflineFirstForSticker(
  params: { personaId?: string; selfieDataUrl?: string; subjectName?: string },
  moldMode: GnmMoldMode,
  deps: GnmLabDeps
): Promise<{
  personaId?: string;
  subjectLabel: string;
  sourceImageUrl: string;
  sourceImageDataUriOrUrl: string;
  identity?: number[];
  remoteReachable: boolean;
}> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const allowRemote = moldMode === 'auto-offline' || moldMode === 'remote-live';
  const offlineStatus = inspectOfflineEngineStatus(labDir, false);
  const localEngineCanCover = offlineStatus.rigReady || offlineStatus.staticMoldCount > 0;

  if (params.selfieDataUrl && params.selfieDataUrl.trim()) {
    const clean = params.selfieDataUrl.trim();
    const match = clean.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) {
      throw new Error('自拍图片格式无效，请上传 PNG/JPG 照片');
    }
    const rawBuf = Buffer.from(match[2]!, 'base64');
    const ext = match[1]?.includes('png') ? 'png' : 'jpg';
    const selfieName = `selfie-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const selfieUrl = saveLabFile(labDir, 'selfies', selfieName, rawBuf);
    const subjectLabel = (params.subjectName || '').trim() || '我的自拍';

    const shouldTryFit =
      allowRemote && (moldMode === 'remote-live' || !localEngineCanCover);
    if (shouldTryFit) {
      try {
        const fitResp = await callGnmFitIdentity(
          { imageBase64: await compactToJpegB64(rawBuf, 896), quality: 'fast' },
          { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
        );
        return {
          subjectLabel,
          sourceImageUrl: selfieUrl,
          sourceImageDataUriOrUrl: clean,
          identity: fitResp.identity,
          remoteReachable: true,
        };
      } catch (err) {
        if (moldMode === 'remote-live') throw err;
        return {
          subjectLabel,
          sourceImageUrl: selfieUrl,
          sourceImageDataUriOrUrl: clean,
          identity: undefined,
          remoteReachable: false,
        };
      }
    }

    return {
      subjectLabel,
      sourceImageUrl: selfieUrl,
      sourceImageDataUriOrUrl: clean,
      identity: undefined,
      remoteReachable: false,
    };
  }

  if (!params.personaId) {
    throw new Error('请选择一位数字人或上传一张正面自拍');
  }

  const pid = params.personaId.trim();
  const cached = getCachedPersonaGnmIdentity(pid, labDir);
  if (cached && cached.sourceImageUrl) {
    return {
      personaId: cached.personaId,
      subjectLabel: cached.personaName,
      sourceImageUrl: cached.sourceImageUrl,
      sourceImageDataUriOrUrl: cached.sourceImageUrl,
      identity: cached.identity,
      remoteReachable: allowRemote,
    };
  }

  const store = (deps.loadStoreFn ?? loadStore)();
  const persona = store.personas.find((p) => p.id === pid);
  if (!persona) {
    throw new Error(`未找到指定角色 (${pid})`);
  }
  const sourceImageUrl = findPersonaFaceLockImageUrl(persona) || persona.coverImageUrl;
  if (!sourceImageUrl) {
    throw new Error(`角色「${persona.name}」尚无可用形象图`);
  }

  const hasLocalObj = Boolean(findPersonaLocalObjPath(labDir, pid));
  const shouldTryRemoteFit =
    allowRemote && (moldMode === 'remote-live' || (!localEngineCanCover && !hasLocalObj));

  if (shouldTryRemoteFit) {
    try {
      const prof = await ensurePersonaGnmIdentity(pid, deps);
      return {
        personaId: prof.personaId,
        subjectLabel: prof.personaName,
        sourceImageUrl: prof.sourceImageUrl,
        sourceImageDataUriOrUrl: prof.sourceImageUrl,
        identity: prof.identity,
        remoteReachable: true,
      };
    } catch (err) {
      if (moldMode === 'remote-live') throw err;
      return {
        personaId: persona.id,
        subjectLabel: persona.name,
        sourceImageUrl,
        sourceImageDataUriOrUrl: sourceImageUrl,
        identity: undefined,
        remoteReachable: false,
      };
    }
  }

  return {
    personaId: persona.id,
    subjectLabel: persona.name,
    sourceImageUrl,
    sourceImageDataUriOrUrl: sourceImageUrl,
    identity: undefined,
    remoteReachable: false,
  };
}

async function resolveExistingPackIdentityOfflineFirst(
  pack: GnmStickerPackRecord,
  labDir: string,
  loadBuf: typeof loadImageUrlAsBuffer,
  moldMode: GnmMoldMode,
  deps: GnmLabDeps
): Promise<{ identity?: number[]; sourceRefUrl: string; remoteReachable: boolean }> {
  const allowRemote = moldMode === 'auto-offline' || moldMode === 'remote-live';
  const offlineStatus = inspectOfflineEngineStatus(labDir, false);
  const localEngineCanCover = offlineStatus.rigReady || offlineStatus.staticMoldCount > 0;

  if (pack.personaId) {
    const cached = getCachedPersonaGnmIdentity(pack.personaId, labDir);
    if (cached && cached.sourceImageUrl) {
      return {
        identity: cached.identity,
        sourceRefUrl: cached.sourceImageUrl,
        remoteReachable: allowRemote,
      };
    }
    const store = (deps.loadStoreFn ?? loadStore)();
    const persona = store.personas.find((p) => p.id === pack.personaId);
    const fallbackUrl =
      (persona && (findPersonaFaceLockImageUrl(persona) || persona.coverImageUrl)) ||
      pack.sourceImageUrl;
    const hasLocalObj = Boolean(findPersonaLocalObjPath(labDir, pack.personaId));
    if (allowRemote && (moldMode === 'remote-live' || (!localEngineCanCover && !hasLocalObj))) {
      try {
        const prof = await ensurePersonaGnmIdentity(pack.personaId, deps);
        return {
          identity: prof.identity,
          sourceRefUrl: prof.sourceImageUrl,
          remoteReachable: true,
        };
      } catch (err) {
        if (moldMode === 'remote-live') throw err;
        if (fallbackUrl) {
          return { identity: undefined, sourceRefUrl: fallbackUrl, remoteReachable: false };
        }
        throw err;
      }
    }
    if (fallbackUrl) {
      return { identity: undefined, sourceRefUrl: fallbackUrl, remoteReachable: false };
    }
  }

  if (pack.sourceImageUrl) {
    const srcBuf = await resolveAnyMediaToBuffer(labDir, pack.sourceImageUrl, loadBuf);
    if (!srcBuf || srcBuf.length === 0) {
      throw new Error('无法读取原始自拍参考图，请重新生成表情包');
    }
    const dataUri = bufToDataUri(srcBuf);
    if (allowRemote && (moldMode === 'remote-live' || !localEngineCanCover)) {
      try {
        const fitResp = await callGnmFitIdentity(
          { imageBase64: await compactToJpegB64(srcBuf, 896), quality: 'fast' },
          { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
        );
        return { identity: fitResp.identity, sourceRefUrl: dataUri, remoteReachable: true };
      } catch (err) {
        if (moldMode === 'remote-live') throw err;
        return { identity: undefined, sourceRefUrl: dataUri, remoteReachable: false };
      }
    }
    return { identity: undefined, sourceRefUrl: dataUri, remoteReachable: false };
  }

  throw new Error('该表情包缺少原始角色或自拍信息，无法继续生成');
}

interface VisionMemeStealAnalysis {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  expressionPreset: string;
  exprDesc: string;
  moodLabel: string;
  cameraAngle: StickerCameraAngleId;
  gestureProp?: string;
  suggestedCaption: string;
  stolenTags: string[];
}

async function analyzeMemeReferenceViaVision(params: {
  refBuf: Buffer;
  settings: ProviderSettings;
  overlayDir: string;
  deps: GnmLabDeps;
}): Promise<VisionMemeStealAnalysis> {
  const fallback: VisionMemeStealAnalysis = {
    yawDeg: -16,
    pitchDeg: 4,
    rollDeg: -6,
    expressionPreset: 'SURPRISE',
    exprDesc: 'vivid expressive stolen meme micro-expression with playful eye focus',
    moodLabel: '爆款复刻神态',
    cameraAngle: 'classic-bust',
    suggestedCaption: '我真的会谢',
    stolenTags: ['左侧脸 16°', '离线复刻神态'],
  };

  try {
    const prompt = renderGnmLabPromptFromDisk({
      templateName: 'gnm-sticker-meme-steal-vision',
      slots: {
        ALLOWED_EXPRESSIONS: GNM_ALLOWED_EXPRESSIONS.join(', '),
        ALLOWED_CAMERA_ANGLES: STICKER_CAMERA_ANGLES.map((a) => `${a.id}(${a.label})`).join(', '),
      },
      overlayDir: params.overlayDir,
    });
    const jpgB64 = await compactToJpegB64(params.refBuf, 768);
    const imageDataUrl = `data:image/jpeg;base64,${jpgB64}`;

    let rawText = '';
    if (params.deps.visionLlmCallFn) {
      rawText = await params.deps.visionLlmCallFn({ prompt, imageDataUrl });
    } else {
      const channel = resolveActiveLlmChannel(params.settings);
      if (!channel || channel.isDeepseekOfficial) {
        return fallback;
      }
      const { client } = createOpenAiSdkClient(params.settings);
      const completion = await client.chat.completions.create({
        model: channel.modelName,
        temperature: 0.3,
        max_tokens: 600,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              { type: 'image_url', image_url: { url: imageDataUrl } },
            ],
          },
        ],
      });
      rawText = completion.choices[0]?.message?.content || '';
    }

    const parsed = tryParseJsonFromLlm<Record<string, unknown>>(rawText);
    if (!parsed) return fallback;

    const clamp = (v: unknown, lo: number, hi: number, def: number): number => {
      const n = typeof v === 'number' ? v : Number(v);
      return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n * 10) / 10)) : def;
    };

    const yawDeg = clamp(parsed.yawDeg, -45, 45, fallback.yawDeg);
    const pitchDeg = clamp(parsed.pitchDeg, -24, 24, fallback.pitchDeg);
    const rollDeg = clamp(parsed.rollDeg, -24, 24, fallback.rollDeg);
    const expressionPreset = sanitizeExpressionPreset(parsed.expressionPreset, 2);
    const exprDesc =
      typeof parsed.exprDesc === 'string' && parsed.exprDesc.trim()
        ? parsed.exprDesc.trim().slice(0, 160)
        : fallback.exprDesc;
    const moodLabel =
      typeof parsed.moodLabel === 'string' && parsed.moodLabel.trim()
        ? parsed.moodLabel.trim().slice(0, 14)
        : fallback.moodLabel;
    const cameraAngle = normalizeCameraAngleId(parsed.cameraAngle, 'classic-bust');
    const gestureProp =
      typeof parsed.gestureProp === 'string' && parsed.gestureProp.trim()
        ? parsed.gestureProp.trim().slice(0, 120)
        : undefined;
    const suggestedCaption =
      typeof parsed.suggestedCaption === 'string' && parsed.suggestedCaption.trim()
        ? parsed.suggestedCaption.trim().slice(0, 14)
        : fallback.suggestedCaption;
    const rawTags = Array.isArray(parsed.stolenTags)
      ? parsed.stolenTags
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .map((t) => t.trim().slice(0, 18))
          .slice(0, 4)
      : [];
    const stolenTags =
      rawTags.length > 0
        ? rawTags
        : [
            Math.abs(yawDeg) <= 10
              ? '正面视角'
              : `${yawDeg < 0 ? '左侧脸' : '右侧脸'} ${Math.abs(Math.round(yawDeg))}°`,
            moodLabel,
          ];

    return {
      yawDeg,
      pitchDeg,
      rollDeg,
      expressionPreset,
      exprDesc,
      moodLabel,
      cameraAngle,
      gestureProp,
      suggestedCaption,
      stolenTags,
    };
  } catch {
    return fallback;
  }
}

/** 产品 A：爆款真人 / IP 表情包工厂（Offline-First 4 级引擎：本地 3D 骨架 → 静态模具库 → 云端 L4 → 本地角度锁/直出） */
export async function runGnmStickerPack(
  params: RunGnmStickerPackParams,
  deps: GnmLabDeps = {}
): Promise<GnmStickerPackRecord> {
  const t0 = Date.now();
  const labDir = deps.labDir || GNM_LAB_DIR;
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const settings: ProviderSettings = (deps.getSettingsFn ?? getEffectiveSettings)();
  const genImage = deps.generateImageFn ?? generateImageWithProvider;
  const moldMode = normalizeGnmMoldMode(params.moldMode);

  const hasCustomSlots = Array.isArray(params.customSlots) && params.customSlots.length > 0;
  const isBuiltinScript =
    params.scriptId !== 'custom' &&
    params.scriptId !== 'mix-pick' &&
    params.scriptId in STICKER_SCRIPTS;
  const builtinScript = isBuiltinScript
    ? STICKER_SCRIPTS[params.scriptId as BuiltinGnmStickerScriptId]
    : STICKER_SCRIPTS.office;
  const styleId = normalizeStickerStyleId(params.styleId);
  const angleMode = normalizeStickerAngleMode(params.angleMode);

  let chosenSlots: StickerSlotSpec[];
  let scriptTitle: string;
  let effectiveScriptId: GnmStickerScriptId;

  if (hasCustomSlots) {
    const targetCount = resolveCustomStickerCount(params.count, params.customSlots!.length);
    chosenSlots = params.customSlots!
      .slice(0, targetCount)
      .map((rawSlot, idx) => hydrateRawSlotWithPreset(rawSlot, idx));
    effectiveScriptId = params.scriptId === 'mix-pick' ? 'mix-pick' : 'custom';
    scriptTitle =
      (params.customTitle || '').trim().slice(0, 32) ||
      (effectiveScriptId === 'mix-pick' ? '自由混搭表情包' : 'AI 定制专属剧本');
  } else {
    const count = resolveBuiltinStickerCount(params.count);
    chosenSlots = builtinScript.slots.slice(0, count);
    scriptTitle =
      (params.customTitle || '').trim().slice(0, 32) || builtinScript.title;
    effectiveScriptId = isBuiltinScript ? (params.scriptId as BuiltinGnmStickerScriptId) : 'office';
  }

  const count = chosenSlots.length;
  const posterTheme = normalizeStickerPosterTheme(params.posterTheme);
  const baseStyleConfig = normalizeStickerStyleConfig(params.styleConfig);
  const hasExplicitDecal =
    params.styleConfig !== undefined && params.styleConfig.decal !== undefined;

  params.onProgress?.({
    phase: 'identity',
    phaseLabel: '正在准备角色人设与 3D 离线引擎...',
    totalCount: count,
  });

  const subject = await resolveSubjectOfflineFirstForSticker(params, moldMode, deps);
  let remoteReachable = subject.remoteReachable;
  const partner = await resolvePartnerForSticker(params, deps);
  const isDuo = Boolean(partner);
  const displaySubjectLabel = partner
    ? `${subject.subjectLabel} × ${partner.label}`
    : subject.subjectLabel;
  const packId = `stk-${crypto.randomUUID().slice(0, 8)}`;

  // 1. Offline-First 4 级解析全部 3D 表情模具（优先本地离线 3D 引擎 / 静态模具库，永不因无 GPU 阻塞）
  const molds: Array<{
    slot: StickerSlotSpec;
    caption: string;
    itemStyleConfig: StickerStyleConfig;
    effectiveCameraAngle: StickerCameraAngleId;
    clayUrl: string;
    resolvedMold: ResolvedMoldPriorResult;
  }> = [];
  const moldUrls: string[] = [];

  params.onProgress?.({
    phase: 'molds',
    phaseLabel: `正在生成 3D 表情引导 (0/${chosenSlots.length})...`,
    completedMolds: 0,
    moldUrls: [],
  });

  for (let i = 0; i < chosenSlots.length; i += 1) {
    const slot = chosenSlots[i]!;
    const rawCustom = Array.isArray(params.customCaptions) ? params.customCaptions[i] : undefined;
    const caption =
      typeof rawCustom === 'string' && rawCustom.trim()
        ? rawCustom.trim().slice(0, 14)
        : slot.caption;
    const itemStyleConfig: StickerStyleConfig = {
      ...baseStyleConfig,
      decal: hasExplicitDecal
        ? baseStyleConfig.decal
        : slot.decal || suggestDecalForMood(slot.expressionPreset, caption),
    };
    const effectiveCameraAngle: StickerCameraAngleId =
      angleMode === 'classic-headshot'
        ? 'classic-bust'
        : normalizeCameraAngleId(slot.cameraAngle, 'classic-bust');

    const resolvedMold = await resolveOfflineFirstMoldPrior(
      {
        labDir,
        personaId: subject.personaId,
        expressionPreset: slot.expressionPreset,
        expressionIntensity: slot.expressionIntensity,
        yawDeg: slot.yawDeg,
        pitchDeg: slot.pitchDeg,
        rollDeg: slot.rollDeg,
        eyeYawDeg: slot.eyeYawDeg ?? 0,
        eyePitchDeg: slot.eyePitchDeg ?? 0,
        moldMode,
        identityVector: subject.identity,
        remoteOnline: remoteReachable,
        width: 512,
        height: 512,
      },
      {
        fetchFn: deps.fetchFn,
        tunnelFile: deps.tunnelFile,
        onRemoteFailure: () => {
          remoteReachable = false;
        },
      }
    );

    const clayUrl = resolvedMold.clayPng
      ? saveLabFile(
          labDir,
          'stickers',
          `${packId}-${i + 1}-clay.${resolvedMold.source === 'remote-l4' ? 'jpg' : 'png'}`,
          resolvedMold.clayPng
        )
      : '';
    if (clayUrl) {
      moldUrls.push(clayUrl);
    }
    molds.push({
      slot,
      caption,
      itemStyleConfig,
      effectiveCameraAngle,
      clayUrl,
      resolvedMold,
    });

    params.onProgress?.({
      phase: 'molds',
      phaseLabel: `正在生成 3D 表情引导 (${i + 1}/${chosenSlots.length})...`,
      completedMolds: i + 1,
      moldUrls: [...moldUrls],
    });
  }

  // 2. 并发 2 路生成表情包原图 + 合成带白边与网感花字的透明底 PNG 贴纸
  const items: GnmStickerItem[] = [];
  const stickerBufs: Buffer[] = [];
  let modelLabelUsed: string | undefined;

  params.onProgress?.({
    phase: 'rendering',
    phaseLabel: `正在绘制贴纸并透明白边抠图 (0/${molds.length})...`,
    completedItems: 0,
    items: [],
  });

  for (let i = 0; i < molds.length; i += 2) {
    const batch = molds.slice(i, i + 2);
    const results = await Promise.all(
      batch.map(async (m, offset) => {
        const idx = i + offset + 1;
        const { cameraNote, gestureNote } = buildCameraAndGestureSlots(
          { cameraAngle: m.effectiveCameraAngle, gestureProp: m.slot.gestureProp },
          angleMode
        );
        const duoNote = isDuo
          ? buildDuoInteractionNote(m.slot.duoInteraction, m.caption, m.slot.gestureProp)
          : '';
        const { prompt, referenceUrls } = buildStickerPromptAndReferences({
          styleId,
          isDuo,
          yawDeg: m.slot.yawDeg,
          pitchDeg: m.slot.pitchDeg,
          rollDeg: m.slot.rollDeg,
          exprDesc: m.slot.exprDesc,
          cameraNote,
          gestureNote,
          duoNote,
          caption: m.caption,
          subjectRefUrl: subject.sourceImageDataUriOrUrl,
          partnerRefUrl: partner?.sourceImageDataUriOrUrl,
          mold: m.resolvedMold,
          overlayDir,
        });
        const genRes = await genImage({
          prompt,
          aspectRatio: '1:1',
          referenceUrls,
          requireAllReferences: true,
          inputFidelity: 'high',
          preferInputFidelitySupport: true,
          settings,
        });
        modelLabelUsed = genRes.modelLabel;
        const rawBuf = await resolveAnyMediaToBuffer(labDir, genRes.imageUrl, loadBuf);
        const stickerPng = rawBuf
          ? await renderStickerCardPng(rawBuf, m.caption, m.itemStyleConfig)
          : Buffer.alloc(0);
        const stickerUrl =
          stickerPng.length > 0
            ? saveLabFile(labDir, 'stickers', `${packId}-${idx}-sticker.png`, stickerPng)
            : genRes.imageUrl;
        const angleSpec = getCameraAngleSpec(m.effectiveCameraAngle);
        return {
          item: {
            id: `${packId}-${idx}`,
            caption: m.caption,
            moodLabel: m.slot.moodLabel,
            rawImageUrl: genRes.imageUrl,
            stickerUrl,
            clayUrl: m.clayUrl,
            moldSource: m.resolvedMold.source,
            expressionPreset: m.slot.expressionPreset,
            yawDeg: m.slot.yawDeg,
            pitchDeg: m.slot.pitchDeg,
            rollDeg: m.slot.rollDeg,
            eyeYawDeg: m.slot.eyeYawDeg ?? 0,
            eyePitchDeg: m.slot.eyePitchDeg ?? 0,
            cameraAngle: m.effectiveCameraAngle,
            cameraAngleLabel: angleSpec.label,
            gestureProp: angleMode === 'classic-headshot' ? undefined : m.slot.gestureProp,
            ...(isDuo && duoNote ? { duoInteraction: duoNote } : {}),
            exprDesc: m.slot.exprDesc,
            styleConfig: m.itemStyleConfig,
            updatedAt: new Date().toISOString(),
          } satisfies GnmStickerItem,
          stickerPng,
        };
      })
    );
    for (const r of results) {
      items.push(r.item);
      if (r.stickerPng.length > 0) stickerBufs.push(r.stickerPng);
    }
    params.onProgress?.({
      phase: 'rendering',
      phaseLabel: `正在绘制贴纸并透明白边抠图 (${items.length}/${molds.length})...`,
      completedItems: items.length,
      items: [...items],
    });
  }

  // 3. 合成「炫耀四/八/十二宫格海报图」
  params.onProgress?.({
    phase: 'poster',
    phaseLabel: '正在合成炫耀海报...',
  });

  const posterBuf =
    stickerBufs.length > 0
      ? await renderStickerPosterPng(
          stickerBufs,
          `${displaySubjectLabel} · ${scriptTitle}`,
          `${STYLE_TITLE_MAP[styleId]} · 共 ${items.length} 枚 3D 精准微表情贴纸`,
          posterTheme
        )
      : Buffer.alloc(0);
  const posterUrl =
    posterBuf.length > 0
      ? saveLabFile(labDir, 'stickers', `${packId}-poster.png`, posterBuf)
      : items[0]?.stickerUrl || '';

  const record: GnmStickerPackRecord = {
    id: packId,
    subjectLabel: displaySubjectLabel,
    personaId: subject.personaId,
    sourceImageUrl: subject.sourceImageUrl,
    ...(isDuo && partner
      ? {
          isDuo: true,
          partnerLabel: partner.label,
          partnerPersonaId: partner.personaId,
          partnerSourceImageUrl: partner.sourceImageUrl,
        }
      : {}),
    scriptId: effectiveScriptId,
    scriptTitle,
    styleId,
    styleTitle: STYLE_TITLE_MAP[styleId],
    angleMode,
    moldMode,
    items,
    posterUrl,
    posterTheme,
    defaultStyleConfig: baseStyleConfig,
    modelLabel: modelLabelUsed,
    timingSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    createdAt: new Date().toISOString(),
  };

  const state = loadProductsState(labDir);
  state.stickerPacks.unshift(record);
  state.stickerPacks = state.stickerPacks.slice(0, 12);
  saveProductsState(labDir, state);

  params.onProgress?.({
    status: 'completed',
    phase: 'done',
    phaseLabel: '表情包套装已制作完成',
    completedItems: items.length,
    items: [...items],
    pack: record,
  });

  return record;
}

/** 异步启动表情包生成任务（支持流式进度轮询） */
export function startGnmStickerPackJob(
  params: Omit<RunGnmStickerPackParams, 'onProgress'>,
  deps: GnmLabDeps = {}
): GnmStickerJobStatus {
  const now = new Date().toISOString();
  const jobId = `stkjob-${crypto.randomUUID().slice(0, 10)}`;
  const hasCustomSlots = Array.isArray(params.customSlots) && params.customSlots.length > 0;
  const totalCount = hasCustomSlots
    ? resolveCustomStickerCount(params.count, params.customSlots!.length)
    : resolveBuiltinStickerCount(params.count);

  const job: GnmStickerJobStatus = {
    jobId,
    status: 'running',
    phase: 'identity',
    phaseLabel: '任务已启动，正在准备 3D 骨相...',
    totalCount,
    completedMolds: 0,
    completedItems: 0,
    moldUrls: [],
    items: [],
    startedAt: now,
    updatedAt: now,
  };

  stickerJobStore.set(jobId, job);
  pruneStickerJobs();

  void runGnmStickerPack(
    {
      ...params,
      onProgress: (patch) => {
        const current = stickerJobStore.get(jobId);
        if (!current) return;
        Object.assign(current, patch, { updatedAt: new Date().toISOString() });
      },
    },
    deps
  )
    .then((pack) => {
      const current = stickerJobStore.get(jobId);
      if (!current) return;
      current.status = 'completed';
      current.phase = 'done';
      current.phaseLabel = '表情包套装已制作完成';
      current.completedItems = pack.items.length;
      current.items = [...pack.items];
      current.pack = pack;
      current.updatedAt = new Date().toISOString();
    })
    .catch((err) => {
      const current = stickerJobStore.get(jobId);
      if (!current) return;
      current.status = 'failed';
      current.phase = 'error';
      current.phaseLabel = '生成失败';
      current.error = err instanceof Error ? err.message : '生成表情包失败';
      current.updatedAt = new Date().toISOString();
    });

  return { ...job, moldUrls: [...job.moldUrls], items: [...job.items] };
}

export function getGnmStickerPackJob(jobId: string): GnmStickerJobStatus | null {
  const job = stickerJobStore.get(jobId);
  if (!job) return null;
  return {
    ...job,
    moldUrls: [...job.moldUrls],
    items: [...job.items],
  };
}

/** 0 GPU 实时精修单枚（或整套）贴纸文案与排版风格 */
export async function updateGnmStickerItem(
  params: {
    packId: string;
    itemId: string;
    caption?: string;
    styleConfig?: Partial<StickerStyleConfig>;
    applyStyleToAll?: boolean;
  },
  deps: GnmLabDeps = {}
): Promise<{ pack: GnmStickerPackRecord; item: GnmStickerItem }> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const state = loadProductsState(labDir);
  const pack = state.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }
  const targetIdx = pack.items.findIndex((it) => it.id === params.itemId);
  if (targetIdx < 0) {
    throw new Error(`未找到对应贴纸 (${params.itemId})`);
  }
  const targetItem = pack.items[targetIdx]!;

  if (params.caption !== undefined) {
    targetItem.caption = params.caption.trim().slice(0, 14);
  }

  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;
  const now = new Date().toISOString();
  const indicesToRender: number[] = [];

  if (params.applyStyleToAll && params.styleConfig) {
    const stylePatch = params.styleConfig;
    const hasExplicitDecal = stylePatch.decal !== undefined;
    pack.defaultStyleConfig = normalizeStickerStyleConfig({
      ...(pack.defaultStyleConfig || DEFAULT_STICKER_STYLE_CONFIG),
      ...stylePatch,
    });
    for (let i = 0; i < pack.items.length; i += 1) {
      const it = pack.items[i]!;
      const resolvedDecal = hasExplicitDecal
        ? stylePatch.decal
        : (it.styleConfig?.decal ?? suggestDecalForMood(it.expressionPreset, it.caption));
      it.styleConfig = normalizeStickerStyleConfig({
        ...(pack.defaultStyleConfig || DEFAULT_STICKER_STYLE_CONFIG),
        ...(it.styleConfig || {}),
        ...stylePatch,
        decal: resolvedDecal,
      });
      indicesToRender.push(i);
    }
  } else {
    if (params.styleConfig) {
      targetItem.styleConfig = normalizeStickerStyleConfig({
        ...(pack.defaultStyleConfig || DEFAULT_STICKER_STYLE_CONFIG),
        ...(targetItem.styleConfig || {}),
        ...params.styleConfig,
      });
    } else if (!targetItem.styleConfig) {
      targetItem.styleConfig = normalizeStickerStyleConfig(pack.defaultStyleConfig);
    }
    indicesToRender.push(targetIdx);
  }

  await Promise.all(
    indicesToRender.map(async (i) => {
      const it = pack.items[i]!;
      const rawBuf = await resolveAnyMediaToBuffer(labDir, it.rawImageUrl, loadBuf);
      if (rawBuf && rawBuf.length > 0) {
        const stickerPng = await renderStickerCardPng(rawBuf, it.caption, it.styleConfig);
        if (stickerPng.length > 0) {
          it.stickerUrl = saveLabFile(
            labDir,
            'stickers',
            `${pack.id}-${i + 1}-sticker-${rev}.png`,
            stickerPng
          );
          it.gifUrl = undefined;
        }
      }
      it.updatedAt = now;
    })
  );

  pack.posterUrl = await rebuildStickerPackPoster(labDir, pack, loadBuf, rev);
  saveProductsState(labDir, state);
  return { pack, item: targetItem };
}

/** 0 GPU 切换表情包海报皮肤或标题 */
export async function updateGnmStickerPoster(
  params: {
    packId: string;
    posterTheme?: StickerPosterTheme;
    titleOverride?: string;
  },
  deps: GnmLabDeps = {}
): Promise<{ pack: GnmStickerPackRecord }> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const state = loadProductsState(labDir);
  const pack = state.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }

  if (params.posterTheme !== undefined) {
    pack.posterTheme = normalizeStickerPosterTheme(params.posterTheme);
  }
  if (typeof params.titleOverride === 'string' && params.titleOverride.trim()) {
    pack.scriptTitle = params.titleOverride.trim().slice(0, 32);
  }

  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;
  pack.posterUrl = await rebuildStickerPackPoster(labDir, pack, loadBuf, rev);
  saveProductsState(labDir, state);
  return { pack };
}

/** 单枚表情包重拍（Offline-First 4 级引擎：支持本地离线 3D 骨架/静态库/云端/本地角度锁/直出） */
export async function regenerateGnmStickerItem(
  params: {
    packId: string;
    itemId: string;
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
    duoInteraction?: string;
    moldMode?: GnmMoldMode;
    styleConfig?: Partial<StickerStyleConfig>;
  },
  deps: GnmLabDeps = {}
): Promise<{ pack: GnmStickerPackRecord; item: GnmStickerItem }> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const settings: ProviderSettings = (deps.getSettingsFn ?? getEffectiveSettings)();
  const genImage = deps.generateImageFn ?? generateImageWithProvider;

  const initialState = loadProductsState(labDir);
  const initialPack = initialState.stickerPacks.find((p) => p.id === params.packId);
  if (!initialPack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }
  const itemIdx = initialPack.items.findIndex((it) => it.id === params.itemId);
  if (itemIdx < 0) {
    throw new Error(`未找到对应贴纸 (${params.itemId})`);
  }
  const existingItem = initialPack.items[itemIdx]!;
  const fallbackSlot =
    initialPack.scriptId !== 'custom' &&
    initialPack.scriptId !== 'mix-pick' &&
    initialPack.scriptId in STICKER_SCRIPTS
      ? STICKER_SCRIPTS[initialPack.scriptId as BuiltinGnmStickerScriptId]?.slots[itemIdx]
      : undefined;
  const chosenPreset = params.presetId ? getExpressionPresetById(params.presetId) : undefined;
  const moldMode = normalizeGnmMoldMode(params.moldMode ?? initialPack.moldMode);

  // Resolve subject identity offline-first
  const { identity, sourceRefUrl, remoteReachable } = await resolveExistingPackIdentityOfflineFirst(
    initialPack,
    labDir,
    loadBuf,
    moldMode,
    deps
  );

  const caption =
    params.caption !== undefined
      ? params.caption.trim().slice(0, 14)
      : (chosenPreset?.defaultCaption ?? existingItem.caption);
  const expressionPreset =
    (params.expressionPreset || '').trim() ||
    chosenPreset?.expressionPreset ||
    existingItem.expressionPreset ||
    fallbackSlot?.expressionPreset ||
    'HAPPY';
  const moodLabel =
    (params.moodLabel || '').trim() ||
    chosenPreset?.moodLabel ||
    existingItem.moodLabel ||
    fallbackSlot?.moodLabel ||
    '自定义神态';
  const exprDesc =
    (params.exprDesc || '').trim() ||
    chosenPreset?.exprDesc ||
    existingItem.exprDesc ||
    fallbackSlot?.exprDesc ||
    'vivid expressive portrait';
  const yawDeg =
    typeof params.yawDeg === 'number' && Number.isFinite(params.yawDeg)
      ? params.yawDeg
      : (chosenPreset?.yawDeg ?? existingItem.yawDeg ?? fallbackSlot?.yawDeg ?? 0);
  const pitchDeg =
    typeof params.pitchDeg === 'number' && Number.isFinite(params.pitchDeg)
      ? params.pitchDeg
      : (chosenPreset?.pitchDeg ?? existingItem.pitchDeg ?? fallbackSlot?.pitchDeg ?? 0);
  const rollDeg =
    typeof params.rollDeg === 'number' && Number.isFinite(params.rollDeg)
      ? params.rollDeg
      : (chosenPreset?.rollDeg ?? existingItem.rollDeg ?? fallbackSlot?.rollDeg ?? 0);
  const eyeYawDeg =
    typeof params.eyeYawDeg === 'number' && Number.isFinite(params.eyeYawDeg)
      ? params.eyeYawDeg
      : (chosenPreset?.eyeYawDeg ?? existingItem.eyeYawDeg ?? fallbackSlot?.eyeYawDeg ?? 0);
  const eyePitchDeg =
    typeof params.eyePitchDeg === 'number' && Number.isFinite(params.eyePitchDeg)
      ? params.eyePitchDeg
      : (chosenPreset?.eyePitchDeg ?? existingItem.eyePitchDeg ?? fallbackSlot?.eyePitchDeg ?? 0);
  const angleMode = normalizeStickerAngleMode(initialPack.angleMode);
  const cameraAngle = normalizeCameraAngleId(
    params.cameraAngle ?? chosenPreset?.cameraAngle ?? existingItem.cameraAngle ?? fallbackSlot?.cameraAngle,
    'classic-bust'
  );
  const gestureProp =
    params.gestureProp !== undefined
      ? params.gestureProp.trim().slice(0, 120)
      : (chosenPreset?.gestureProp ?? existingItem.gestureProp ?? fallbackSlot?.gestureProp);
  const expressionIntensity =
    chosenPreset?.expressionIntensity ?? fallbackSlot?.expressionIntensity ?? 1.0;

  const resolvedMold = await resolveOfflineFirstMoldPrior(
    {
      labDir,
      personaId: initialPack.personaId,
      expressionPreset,
      expressionIntensity,
      yawDeg,
      pitchDeg,
      rollDeg,
      eyeYawDeg,
      eyePitchDeg,
      moldMode,
      identityVector: identity,
      remoteOnline: remoteReachable,
      width: 512,
      height: 512,
    },
    { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
  );

  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;
  const clayUrl = resolvedMold.clayPng
    ? saveLabFile(
        labDir,
        'stickers',
        `${initialPack.id}-${itemIdx + 1}-clay-${rev}.${resolvedMold.source === 'remote-l4' ? 'jpg' : 'png'}`,
        resolvedMold.clayPng
      )
    : '';

  const { cameraNote, gestureNote } = buildCameraAndGestureSlots(
    { cameraAngle, gestureProp },
    angleMode
  );

  const partnerRefUrl = await resolveExistingPackPartnerRef(initialPack, labDir, loadBuf);
  const isDuoPack = Boolean(initialPack.isDuo && partnerRefUrl);
  const duoNote = isDuoPack
    ? buildDuoInteractionNote(
        params.duoInteraction ?? existingItem.duoInteraction ?? fallbackSlot?.duoInteraction,
        caption,
        gestureProp
      )
    : '';

  const { prompt, referenceUrls } = buildStickerPromptAndReferences({
    styleId: initialPack.styleId,
    isDuo: isDuoPack,
    yawDeg,
    pitchDeg,
    rollDeg,
    exprDesc,
    cameraNote,
    gestureNote,
    duoNote,
    caption,
    subjectRefUrl: sourceRefUrl,
    partnerRefUrl,
    mold: resolvedMold,
    overlayDir,
  });

  const genRes = await genImage({
    prompt,
    aspectRatio: '1:1',
    referenceUrls,
    requireAllReferences: true,
    inputFidelity: 'high',
    preferInputFidelitySupport: true,
    settings,
  });

  const mergedStyle = normalizeStickerStyleConfig({
    ...(initialPack.defaultStyleConfig || DEFAULT_STICKER_STYLE_CONFIG),
    ...(existingItem.styleConfig || {}),
    ...(chosenPreset && !params.styleConfig?.decal ? { decal: chosenPreset.decal } : {}),
    ...(params.styleConfig || {}),
  });

  const rawBuf = await resolveAnyMediaToBuffer(labDir, genRes.imageUrl, loadBuf);
  const stickerPng = rawBuf
    ? await renderStickerCardPng(rawBuf, caption, mergedStyle)
    : Buffer.alloc(0);
  const stickerUrl =
    stickerPng.length > 0
      ? saveLabFile(
          labDir,
          'stickers',
          `${initialPack.id}-${itemIdx + 1}-sticker-${rev}.png`,
          stickerPng
        )
      : genRes.imageUrl;

  // Reload latest persisted state before saving to avoid clobbering concurrent changes
  const latestState = loadProductsState(labDir);
  const pack = latestState.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }
  const target = pack.items.find((it) => it.id === params.itemId);
  if (!target) {
    throw new Error(`未找到对应贴纸 (${params.itemId})`);
  }

  const effectiveAngle: StickerCameraAngleId =
    angleMode === 'classic-headshot' ? 'classic-bust' : cameraAngle;

  target.caption = caption;
  target.moodLabel = moodLabel;
  target.rawImageUrl = genRes.imageUrl;
  target.stickerUrl = stickerUrl;
  target.clayUrl = clayUrl;
  target.moldSource = resolvedMold.source;
  target.gifUrl = undefined;
  target.expressionPreset = expressionPreset;
  target.yawDeg = yawDeg;
  target.pitchDeg = pitchDeg;
  target.rollDeg = rollDeg;
  target.eyeYawDeg = eyeYawDeg;
  target.eyePitchDeg = eyePitchDeg;
  target.cameraAngle = effectiveAngle;
  target.cameraAngleLabel = getCameraAngleSpec(effectiveAngle).label;
  target.gestureProp = angleMode === 'classic-headshot' ? undefined : gestureProp;
  if (isDuoPack && duoNote) {
    target.duoInteraction = duoNote;
  }
  target.exprDesc = exprDesc;
  target.styleConfig = mergedStyle;
  target.updatedAt = new Date().toISOString();
  if (genRes.modelLabel) {
    pack.modelLabel = genRes.modelLabel;
  }

  pack.posterUrl = await rebuildStickerPackPoster(labDir, pack, loadBuf, rev);
  saveProductsState(labDir, latestState);
  return { pack, item: target };
}

/** 追加 1~4 枚新表情到已有套包（Offline-First 4 级引擎，套包上限 16 枚） */
export async function appendGnmStickerItems(
  params: {
    packId: string;
    slots: AppendGnmStickerSlotInput[];
    moldMode?: GnmMoldMode;
  },
  deps: GnmLabDeps = {}
): Promise<{ pack: GnmStickerPackRecord; addedItems: GnmStickerItem[] }> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const settings: ProviderSettings = (deps.getSettingsFn ?? getEffectiveSettings)();
  const genImage = deps.generateImageFn ?? generateImageWithProvider;

  if (!Array.isArray(params.slots) || params.slots.length < 1 || params.slots.length > 4) {
    throw new Error('单次追加需选择 1~4 枚表情');
  }

  const initialState = loadProductsState(labDir);
  const initialPack = initialState.stickerPacks.find((p) => p.id === params.packId);
  if (!initialPack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }
  if (initialPack.items.length + params.slots.length > 16) {
    throw new Error(
      `单个表情包套装最多支持 16 枚贴纸（当前已有 ${initialPack.items.length} 枚，最多还可追加 ${Math.max(0, 16 - initialPack.items.length)} 枚）`
    );
  }

  const moldMode = normalizeGnmMoldMode(params.moldMode ?? initialPack.moldMode);
  const existingAuth = await resolveExistingPackIdentityOfflineFirst(
    initialPack,
    labDir,
    loadBuf,
    moldMode,
    deps
  );
  let remoteReachable = existingAuth.remoteReachable;
  const { identity, sourceRefUrl } = existingAuth;

  const angleMode = normalizeStickerAngleMode(initialPack.angleMode);
  const baseStyleConfig = normalizeStickerStyleConfig(initialPack.defaultStyleConfig);
  const partnerRefUrl = await resolveExistingPackPartnerRef(initialPack, labDir, loadBuf);
  const isDuoPack = Boolean(initialPack.isDuo && partnerRefUrl);
  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;

  const resolvedSlots = params.slots.map((raw, idx) =>
    hydrateRawSlotWithPreset(raw, initialPack.items.length + idx)
  );

  // 1. Offline-First 4 级解析新增槽位的 3D 表情引导
  const molds: Array<{
    slot: StickerSlotSpec;
    itemStyleConfig: StickerStyleConfig;
    effectiveCameraAngle: StickerCameraAngleId;
    clayUrl: string;
    resolvedMold: ResolvedMoldPriorResult;
  }> = [];

  for (let i = 0; i < resolvedSlots.length; i += 1) {
    const slot = resolvedSlots[i]!;
    const effectiveCameraAngle: StickerCameraAngleId =
      angleMode === 'classic-headshot'
        ? 'classic-bust'
        : normalizeCameraAngleId(slot.cameraAngle, 'classic-bust');
    const itemStyleConfig: StickerStyleConfig = {
      ...baseStyleConfig,
      decal: slot.decal || suggestDecalForMood(slot.expressionPreset, slot.caption),
    };

    const resolvedMold = await resolveOfflineFirstMoldPrior(
      {
        labDir,
        personaId: initialPack.personaId,
        expressionPreset: slot.expressionPreset,
        expressionIntensity: slot.expressionIntensity,
        yawDeg: slot.yawDeg,
        pitchDeg: slot.pitchDeg,
        rollDeg: slot.rollDeg,
        eyeYawDeg: slot.eyeYawDeg ?? 0,
        eyePitchDeg: slot.eyePitchDeg ?? 0,
        moldMode,
        identityVector: identity,
        remoteOnline: remoteReachable,
        width: 512,
        height: 512,
      },
      {
        fetchFn: deps.fetchFn,
        tunnelFile: deps.tunnelFile,
        onRemoteFailure: () => {
          remoteReachable = false;
        },
      }
    );

    const clayUrl = resolvedMold.clayPng
      ? saveLabFile(
          labDir,
          'stickers',
          `${initialPack.id}-add-${rev}-${i + 1}-clay.${resolvedMold.source === 'remote-l4' ? 'jpg' : 'png'}`,
          resolvedMold.clayPng
        )
      : '';
    molds.push({
      slot,
      itemStyleConfig,
      effectiveCameraAngle,
      clayUrl,
      resolvedMold,
    });
  }

  // 2. 并发 2 路生成图片并合成透明白边贴纸
  const addedItems: GnmStickerItem[] = [];
  let modelLabelUsed: string | undefined;

  for (let i = 0; i < molds.length; i += 2) {
    const batch = molds.slice(i, i + 2);
    const batchRes = await Promise.all(
      batch.map(async (m, offset) => {
        const seq = i + offset + 1;
        const { cameraNote, gestureNote } = buildCameraAndGestureSlots(
          { cameraAngle: m.effectiveCameraAngle, gestureProp: m.slot.gestureProp },
          angleMode
        );
        const duoNote = isDuoPack
          ? buildDuoInteractionNote(m.slot.duoInteraction, m.slot.caption, m.slot.gestureProp)
          : '';
        const { prompt, referenceUrls } = buildStickerPromptAndReferences({
          styleId: initialPack.styleId,
          isDuo: isDuoPack,
          yawDeg: m.slot.yawDeg,
          pitchDeg: m.slot.pitchDeg,
          rollDeg: m.slot.rollDeg,
          exprDesc: m.slot.exprDesc,
          cameraNote,
          gestureNote,
          duoNote,
          caption: m.slot.caption,
          subjectRefUrl: sourceRefUrl,
          partnerRefUrl,
          mold: m.resolvedMold,
          overlayDir,
        });
        const genRes = await genImage({
          prompt,
          aspectRatio: '1:1',
          referenceUrls,
          requireAllReferences: true,
          inputFidelity: 'high',
          preferInputFidelitySupport: true,
          settings,
        });
        modelLabelUsed = genRes.modelLabel;
        const rawBuf = await resolveAnyMediaToBuffer(labDir, genRes.imageUrl, loadBuf);
        const stickerPng = rawBuf
          ? await renderStickerCardPng(rawBuf, m.slot.caption, m.itemStyleConfig)
          : Buffer.alloc(0);
        const stickerUrl =
          stickerPng.length > 0
            ? saveLabFile(
                labDir,
                'stickers',
                `${initialPack.id}-add-${rev}-${seq}-sticker.png`,
                stickerPng
              )
            : genRes.imageUrl;
        const angleSpec = getCameraAngleSpec(m.effectiveCameraAngle);
        return {
          id: `${initialPack.id}-add-${rev}-${seq}`,
          caption: m.slot.caption,
          moodLabel: m.slot.moodLabel,
          rawImageUrl: genRes.imageUrl,
          stickerUrl,
          clayUrl: m.clayUrl,
          moldSource: m.resolvedMold.source,
          expressionPreset: m.slot.expressionPreset,
          yawDeg: m.slot.yawDeg,
          pitchDeg: m.slot.pitchDeg,
          rollDeg: m.slot.rollDeg,
          eyeYawDeg: m.slot.eyeYawDeg ?? 0,
          eyePitchDeg: m.slot.eyePitchDeg ?? 0,
          cameraAngle: m.effectiveCameraAngle,
          cameraAngleLabel: angleSpec.label,
          gestureProp: angleMode === 'classic-headshot' ? undefined : m.slot.gestureProp,
          ...(isDuoPack && duoNote ? { duoInteraction: duoNote } : {}),
          exprDesc: m.slot.exprDesc,
          styleConfig: m.itemStyleConfig,
          updatedAt: new Date().toISOString(),
        } satisfies GnmStickerItem;
      })
    );
    addedItems.push(...batchRes);
  }

  // 3. 重新读取最新状态并追加、刷新海报
  const latestState = loadProductsState(labDir);
  const pack = latestState.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }
  if (pack.items.length + addedItems.length > 16) {
    throw new Error('单个表情包套装最多支持 16 枚贴纸');
  }

  pack.items.push(...addedItems);
  pack.packGifUrl = undefined;
  if (modelLabelUsed) {
    pack.modelLabel = modelLabelUsed;
  }
  pack.posterUrl = await rebuildStickerPackPoster(labDir, pack, loadBuf, rev);
  saveProductsState(labDir, latestState);

  return { pack, addedItems };
}

/** 爆款表情图偷神态秒变透明贴纸（云端 L4 / 离线多模态视觉解构 + Offline-First 4 级模具，0 串脸） */
export async function stealMemeToSticker(
  params: {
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
    moldMode?: GnmMoldMode;
    styleConfig?: Partial<StickerStyleConfig>;
  },
  deps: GnmLabDeps = {}
): Promise<{
  pack: GnmStickerPackRecord;
  item: GnmStickerItem;
  stolenPoseDeg: GnmPoseDeg;
  stolenTags: string[];
}> {
  const t0 = Date.now();
  const labDir = deps.labDir || GNM_LAB_DIR;
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const settings: ProviderSettings = (deps.getSettingsFn ?? getEffectiveSettings)();
  const genImage = deps.generateImageFn ?? generateImageWithProvider;

  const cleanRef = (params.referenceImageDataUrl || '').trim();
  const refMatch = cleanRef.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!refMatch) {
    throw new Error('爆款参考图格式无效，请上传 PNG/JPG 表情图');
  }
  const refBuf = Buffer.from(refMatch[2]!, 'base64');

  const requestedPackId = (params.packId || '').trim();
  const initialState = loadProductsState(labDir);
  const initialTargetPack = requestedPackId
    ? initialState.stickerPacks.find((p) => p.id === requestedPackId)
    : undefined;
  if (initialTargetPack && initialTargetPack.items.length >= 16) {
    throw new Error('当前套包已满 16 枚，请先删除不需要的贴纸或新建套包');
  }

  const moldMode = normalizeGnmMoldMode(params.moldMode ?? initialTargetPack?.moldMode);

  let subjectIdentity: number[] | undefined;
  let sourceImageDataUriOrUrl: string;
  let subjectLabel: string;
  let subjectPersonaId: string | undefined;
  let subjectSourceImageUrl: string;
  let remoteReachable = false;

  if (initialTargetPack && !(params.selfieDataUrl && params.selfieDataUrl.trim())) {
    const existing = await resolveExistingPackIdentityOfflineFirst(
      initialTargetPack,
      labDir,
      loadBuf,
      moldMode,
      deps
    );
    subjectIdentity = existing.identity;
    sourceImageDataUriOrUrl = existing.sourceRefUrl;
    remoteReachable = existing.remoteReachable;
    subjectLabel = initialTargetPack.subjectLabel;
    subjectPersonaId = initialTargetPack.personaId;
    subjectSourceImageUrl = initialTargetPack.sourceImageUrl;
  } else {
    const resolved = await resolveSubjectOfflineFirstForSticker(params, moldMode, deps);
    subjectIdentity = resolved.identity;
    sourceImageDataUriOrUrl = resolved.sourceImageDataUriOrUrl;
    remoteReachable = resolved.remoteReachable;
    subjectLabel = resolved.subjectLabel;
    subjectPersonaId = resolved.personaId;
    subjectSourceImageUrl = resolved.sourceImageUrl;
  }

  const effectivePackId = initialTargetPack
    ? initialTargetPack.id
    : `stk-${crypto.randomUUID().slice(0, 8)}`;
  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;

  let stolenPoseDeg: GnmPoseDeg;
  let stolenTags: string[];
  let exprDesc: string;
  let moodLabel: string;
  let resolvedCameraAngle = params.cameraAngle;
  let resolvedGestureProp = (params.gestureProp || '').trim().slice(0, 120) || undefined;
  let resolvedCaption = (params.caption || '').trim().slice(0, 14);
  let resolvedExpressionPreset: string | undefined;
  let resolvedMold: ResolvedMoldPriorResult;

  const canTryRemoteTransfer =
    (moldMode === 'remote-live' || moldMode === 'auto-offline') &&
    remoteReachable &&
    Array.isArray(subjectIdentity) &&
    subjectIdentity.length > 0;

  let remoteTransferResult: Awaited<ReturnType<typeof callGnmTransferPose>> | null = null;
  if (canTryRemoteTransfer) {
    try {
      remoteTransferResult = await callGnmTransferPose(
        {
          referenceImageBase64: await compactToJpegB64(refBuf, 896),
          targetIdentity: subjectIdentity!,
          expressionScale: params.expressionScale ?? 1.05,
          width: 512,
          height: 512,
        },
        { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
      );
    } catch (err) {
      if (moldMode === 'remote-live') throw err;
      remoteTransferResult = null;
    }
  }

  if (remoteTransferResult) {
    stolenPoseDeg = remoteTransferResult.poseDeg;
    stolenTags = Array.isArray(remoteTransferResult.tags) ? remoteTransferResult.tags : [];
    exprDesc = stolenTags.join(', ') || 'vivid stolen meme micro-expression';
    moodLabel = stolenTags.slice(0, 2).join(' · ') || '爆款复刻神态';
    resolvedMold = {
      source: 'remote-l4',
      clayPng: Buffer.from(remoteTransferResult.clayPngBase64, 'base64'),
      depthPng: Buffer.from(remoteTransferResult.depthPngBase64, 'base64'),
      hasExpressionLock: true,
      timingMs: Math.round(remoteTransferResult.timingSec * 1000),
      note: '云端 L4 爆款偷神态迁移',
    };
  } else {
    // 100% Offline Vision Meme Steal (0 face leak: meme reference image is ONLY read by vision analyzer, NEVER sent to image-gen!)
    const vision = await analyzeMemeReferenceViaVision({
      refBuf,
      settings,
      overlayDir,
      deps,
    });
    stolenPoseDeg = {
      yaw: vision.yawDeg,
      pitch: vision.pitchDeg,
      roll: vision.rollDeg,
    };
    stolenTags = vision.stolenTags;
    exprDesc = vision.exprDesc;
    moodLabel = vision.moodLabel;
    resolvedExpressionPreset = vision.expressionPreset;
    if (!resolvedCameraAngle) {
      resolvedCameraAngle = vision.cameraAngle;
    }
    if (!resolvedGestureProp && vision.gestureProp) {
      resolvedGestureProp = vision.gestureProp;
    }
    if (!resolvedCaption) {
      resolvedCaption = vision.suggestedCaption;
    }

    resolvedMold = await resolveOfflineFirstMoldPrior(
      {
        labDir,
        personaId: subjectPersonaId,
        expressionPreset: vision.expressionPreset,
        expressionIntensity: params.expressionScale ?? 1.05,
        yawDeg: vision.yawDeg,
        pitchDeg: vision.pitchDeg,
        rollDeg: vision.rollDeg,
        moldMode,
        identityVector: subjectIdentity,
        remoteOnline: false,
        width: 512,
        height: 512,
      },
      { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
    );
  }

  const clayUrl = resolvedMold.clayPng
    ? saveLabFile(
        labDir,
        'stickers',
        `${effectivePackId}-steal-${rev}-clay.${resolvedMold.source === 'remote-l4' ? 'jpg' : 'png'}`,
        resolvedMold.clayPng
      )
    : '';

  const styleId = normalizeStickerStyleId(
    params.styleId || initialTargetPack?.styleId || 'realistic'
  );
  const cameraAngle = normalizeCameraAngleId(resolvedCameraAngle, 'classic-bust');
  const caption = resolvedCaption || '我真的会谢';
  const gestureProp = resolvedGestureProp;

  const { cameraNote, gestureNote } = buildCameraAndGestureSlots(
    { cameraAngle, gestureProp },
    'cinematic-mix'
  );

  const { prompt, referenceUrls } = buildStickerPromptAndReferences({
    styleId,
    isDuo: false,
    yawDeg: stolenPoseDeg.yaw,
    pitchDeg: stolenPoseDeg.pitch,
    rollDeg: stolenPoseDeg.roll,
    exprDesc,
    cameraNote,
    gestureNote,
    caption,
    subjectRefUrl: sourceImageDataUriOrUrl,
    mold: resolvedMold,
    overlayDir,
  });

  const genRes = await genImage({
    prompt,
    aspectRatio: '1:1',
    referenceUrls,
    requireAllReferences: true,
    inputFidelity: 'high',
    preferInputFidelitySupport: true,
    settings,
  });

  const baseStyleConfig = normalizeStickerStyleConfig(
    initialTargetPack?.defaultStyleConfig || DEFAULT_STICKER_STYLE_CONFIG
  );
  const hasExplicitDecal =
    params.styleConfig !== undefined && params.styleConfig.decal !== undefined;
  const itemStyleConfig = normalizeStickerStyleConfig({
    ...baseStyleConfig,
    ...(params.styleConfig || {}),
    decal: hasExplicitDecal
      ? params.styleConfig!.decal
      : suggestDecalForMood(resolvedExpressionPreset, caption),
  });

  const rawBuf = await resolveAnyMediaToBuffer(labDir, genRes.imageUrl, loadBuf);
  const stickerPng = rawBuf
    ? await renderStickerCardPng(rawBuf, caption, itemStyleConfig)
    : Buffer.alloc(0);
  const stickerUrl =
    stickerPng.length > 0
      ? saveLabFile(
          labDir,
          'stickers',
          `${effectivePackId}-steal-${rev}-sticker.png`,
          stickerPng
        )
      : genRes.imageUrl;

  const angleSpec = getCameraAngleSpec(cameraAngle);
  const now = new Date().toISOString();
  const item: GnmStickerItem = {
    id: `${effectivePackId}-steal-${rev}`,
    caption,
    moodLabel,
    rawImageUrl: genRes.imageUrl,
    stickerUrl,
    clayUrl,
    moldSource: resolvedMold.source,
    ...(resolvedExpressionPreset ? { expressionPreset: resolvedExpressionPreset } : {}),
    yawDeg: stolenPoseDeg.yaw,
    pitchDeg: stolenPoseDeg.pitch,
    rollDeg: stolenPoseDeg.roll,
    cameraAngle,
    cameraAngleLabel: angleSpec.label,
    ...(gestureProp ? { gestureProp } : {}),
    exprDesc,
    styleConfig: itemStyleConfig,
    updatedAt: now,
  };

  const latestState = loadProductsState(labDir);
  if (initialTargetPack) {
    const pack = latestState.stickerPacks.find((p) => p.id === initialTargetPack.id);
    if (pack) {
      if (pack.items.length >= 16) {
        throw new Error('当前套包已满 16 枚，请先删除不需要的贴纸或新建套包');
      }
      pack.items.push(item);
      pack.packGifUrl = undefined;
      if (genRes.modelLabel) {
        pack.modelLabel = genRes.modelLabel;
      }
      pack.posterUrl = await rebuildStickerPackPoster(labDir, pack, loadBuf, rev);
      saveProductsState(labDir, latestState);
      return {
        pack,
        item,
        stolenPoseDeg,
        stolenTags,
      };
    }
  }

  const posterTheme = normalizeStickerPosterTheme(undefined);
  const scriptTitle = '爆款偷表情专辑';
  const posterBuf =
    stickerPng.length > 0
      ? await renderStickerPosterPng(
          [stickerPng],
          `${subjectLabel} · ${scriptTitle}`,
          `${STYLE_TITLE_MAP[styleId]} · 共 1 枚 3D 精准微表情贴纸`,
          posterTheme
        )
      : Buffer.alloc(0);
  const posterUrl =
    posterBuf.length > 0
      ? saveLabFile(labDir, 'stickers', `${effectivePackId}-poster.png`, posterBuf)
      : stickerUrl;

  const newPack: GnmStickerPackRecord = {
    id: effectivePackId,
    subjectLabel,
    personaId: subjectPersonaId,
    sourceImageUrl: subjectSourceImageUrl,
    scriptId: 'custom',
    scriptTitle,
    styleId,
    styleTitle: STYLE_TITLE_MAP[styleId],
    angleMode: 'cinematic-mix',
    moldMode,
    items: [item],
    posterUrl,
    posterTheme,
    defaultStyleConfig: normalizeStickerStyleConfig(params.styleConfig),
    modelLabel: genRes.modelLabel,
    timingSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    createdAt: now,
  };

  latestState.stickerPacks.unshift(newPack);
  latestState.stickerPacks = latestState.stickerPacks.slice(0, 12);
  saveProductsState(labDir, latestState);

  return {
    pack: newPack,
    item,
    stolenPoseDeg,
    stolenTags,
  };
}

/** 删除套包中的单枚表情贴纸（至少保留 1 枚）并自动刷新海报 */
export async function deleteGnmStickerItem(
  params: { packId: string; itemId: string },
  deps: GnmLabDeps = {}
): Promise<{ pack: GnmStickerPackRecord; deletedItemId: string }> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const state = loadProductsState(labDir);
  const pack = state.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }
  if (pack.items.length <= 1) {
    throw new Error('套包至少需要保留 1 枚表情包');
  }
  const itemIdx = pack.items.findIndex((it) => it.id === params.itemId);
  if (itemIdx < 0) {
    throw new Error(`未找到对应贴纸 (${params.itemId})`);
  }

  pack.items.splice(itemIdx, 1);
  pack.packGifUrl = undefined;
  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;
  pack.posterUrl = await rebuildStickerPackPoster(labDir, pack, loadBuf, rev);
  saveProductsState(labDir, state);

  return { pack, deletedItemId: params.itemId };
}

/** 0 GPU 一键将单枚透明贴纸合成为微信原生 240x240 动图 GIF（6 种动效） */
export async function generateGnmStickerItemGif(
  params: { packId: string; itemId: string; motion?: StickerGifMotion },
  deps: GnmLabDeps = {}
): Promise<{ pack: GnmStickerPackRecord; item: GnmStickerItem; gifUrl: string }> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const state = loadProductsState(labDir);
  const pack = state.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }
  const itemIdx = pack.items.findIndex((it) => it.id === params.itemId);
  if (itemIdx < 0) {
    throw new Error(`未找到对应贴纸 (${params.itemId})`);
  }
  const item = pack.items[itemIdx]!;
  const motion = normalizeStickerGifMotion(params.motion);

  const stickerBuf = await resolveAnyMediaToBuffer(labDir, item.stickerUrl, loadBuf);
  if (!stickerBuf || stickerBuf.length === 0) {
    throw new Error('无法读取该贴纸图片，无法合成动图 GIF');
  }

  const gifBuf = await renderAnimatedStickerGif(stickerBuf, motion, 240);
  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;
  const gifUrl = saveLabFile(
    labDir,
    'stickers',
    `${pack.id}-${itemIdx + 1}-${motion}-${rev}.gif`,
    gifBuf
  );

  item.gifUrl = gifUrl;
  item.gifMotion = motion;
  item.updatedAt = new Date().toISOString();
  saveProductsState(labDir, state);

  return { pack, item, gifUrl };
}

/** 0 GPU 一键将整套表情包合成为循环变脸合集 GIF */
export async function generateGnmStickerPackGif(
  params: { packId: string; frameDelayMs?: number },
  deps: GnmLabDeps = {}
): Promise<{ pack: GnmStickerPackRecord; packGifUrl: string }> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const state = loadProductsState(labDir);
  const pack = state.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }

  const bufs: Buffer[] = [];
  for (const item of pack.items) {
    const buf = await resolveAnyMediaToBuffer(labDir, item.stickerUrl, loadBuf);
    if (buf && buf.length > 0) {
      bufs.push(buf);
    }
  }
  if (bufs.length === 0) {
    throw new Error('该表情包中没有可用的贴纸图片，无法合成合集 GIF');
  }

  const gifBuf = await renderPackFlipbookGif(bufs, {
    size: 320,
    frameDelayMs: params.frameDelayMs,
  });
  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;
  const packGifUrl = saveLabFile(labDir, 'stickers', `${pack.id}-pack-${rev}.gif`, gifBuf);

  pack.packGifUrl = packGifUrl;
  saveProductsState(labDir, state);

  return { pack, packGifUrl };
}

/** 0 GPU 批量为整套表情包逐枚合成 240x240 动图 GIF（支持指定统一动效或 auto 按情绪智能匹配） */
export async function batchGenerateGnmStickerGifs(
  params: {
    packId: string;
    motion?: StickerGifMotion | 'auto';
    overwriteExisting?: boolean;
  },
  deps: GnmLabDeps = {}
): Promise<{ pack: GnmStickerPackRecord; generatedCount: number; timingSec: number }> {
  const t0 = Date.now();
  const labDir = deps.labDir || GNM_LAB_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const state = loadProductsState(labDir);
  const pack = state.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }

  const overwriteExisting = params.overwriteExisting ?? true;
  const isAuto = !params.motion || params.motion === 'auto';
  const fixedMotion = isAuto ? null : normalizeStickerGifMotion(params.motion);
  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;
  const now = new Date().toISOString();

  let generatedCount = 0;
  for (let i = 0; i < pack.items.length; i += 2) {
    const batch = pack.items.slice(i, i + 2);
    await Promise.all(
      batch.map(async (item, offset) => {
        if (!overwriteExisting && item.gifUrl) {
          return;
        }
        const stickerBuf = await resolveAnyMediaToBuffer(labDir, item.stickerUrl, loadBuf);
        if (!stickerBuf || stickerBuf.length === 0) {
          return;
        }
        const targetMotion =
          fixedMotion || suggestGifMotionForMood(item.expressionPreset, item.caption);
        const gifBuf = await renderAnimatedStickerGif(stickerBuf, targetMotion, 240);
        const idx = i + offset + 1;
        const gifUrl = saveLabFile(
          labDir,
          'stickers',
          `${pack.id}-${idx}-${targetMotion}-${rev}.gif`,
          gifBuf
        );
        item.gifUrl = gifUrl;
        item.gifMotion = targetMotion;
        item.updatedAt = now;
        generatedCount += 1;
      })
    );
  }

  saveProductsState(labDir, state);
  return {
    pack,
    generatedCount,
    timingSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
  };
}

/** 0 GPU 多表情鬼畜合体 GIF（自选 2..6 枚贴纸按节奏连环切换） */
export async function generateGnmStickerComboGif(
  params: {
    packId: string;
    itemIds: string[];
    rhythm?: StickerComboGifRhythm;
  },
  deps: GnmLabDeps = {}
): Promise<{
  pack: GnmStickerPackRecord;
  comboGifUrl: string;
  rhythm: StickerComboGifRhythm;
  itemIds: string[];
  sizeBytes: number;
  timingSec: number;
}> {
  const t0 = Date.now();
  const labDir = deps.labDir || GNM_LAB_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const state = loadProductsState(labDir);
  const pack = state.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }

  const rawIds = Array.isArray(params.itemIds) ? params.itemIds : [];
  const seen = new Set<string>();
  const resolvedItems: GnmStickerItem[] = [];
  for (const id of rawIds) {
    const cleanId = typeof id === 'string' ? id.trim() : '';
    if (!cleanId || seen.has(cleanId)) continue;
    const hit = pack.items.find((it) => it.id === cleanId);
    if (hit) {
      seen.add(cleanId);
      resolvedItems.push(hit);
    }
  }

  if (resolvedItems.length < 2 || resolvedItems.length > 6) {
    throw new Error('多表情鬼畜合体 GIF 需选择 2~6 枚贴纸');
  }

  const bufs: Buffer[] = [];
  const resolvedItemIds: string[] = [];
  for (const item of resolvedItems) {
    const buf = await resolveAnyMediaToBuffer(labDir, item.stickerUrl, loadBuf);
    if (buf && buf.length > 0) {
      bufs.push(buf);
      resolvedItemIds.push(item.id);
    }
  }

  if (bufs.length < 2) {
    throw new Error('所选贴纸图片读取不足 2 枚，无法合成多表情合体 GIF');
  }

  const rhythm = normalizeStickerComboGifRhythm(params.rhythm);
  const gifBuf = await renderComboExpressionGif(bufs, rhythm, 240);
  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;
  const comboGifUrl = saveLabFile(
    labDir,
    'stickers',
    `${pack.id}-combo-${rhythm}-${rev}.gif`,
    gifBuf
  );

  pack.comboGifUrl = comboGifUrl;
  pack.comboGifRhythm = rhythm;
  pack.comboGifItemIds = resolvedItemIds;
  saveProductsState(labDir, state);

  return {
    pack,
    comboGifUrl,
    rhythm,
    itemIds: resolvedItemIds,
    sizeBytes: gifBuf.length,
    timingSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
  };
}

/** 0 GPU 一键全套换梗（按方言/主题批量重写全部贴纸配文并重绘透明贴纸与海报） */
export async function rewriteGnmStickerPackCaptions(
  params: {
    packId: string;
    themeId: StickerCaptionRewriteThemeId;
    customTone?: string;
  },
  deps: GnmLabDeps & { llmCallFn?: (prompt: string) => Promise<string> } = {}
): Promise<{
  pack: GnmStickerPackRecord;
  themeLabel: string;
  source: 'llm' | 'fallback';
  timingSec: number;
}> {
  const t0 = Date.now();
  const labDir = deps.labDir || GNM_LAB_DIR;
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const settings: ProviderSettings = (deps.getSettingsFn ?? getEffectiveSettings)();

  const state = loadProductsState(labDir);
  const pack = state.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }

  const rewriteRes = await rewritePackStickerCaptions(
    {
      themeId: params.themeId,
      customTone: params.customTone,
      items: pack.items.map((it) => ({
        id: it.id,
        caption: it.caption,
        moodLabel: it.moodLabel,
        expressionPreset: it.expressionPreset,
      })),
      personaId: pack.personaId,
      settings,
      overlayDir,
    },
    deps
  );

  const byId = new Map(rewriteRes.items.map((entry) => [entry.id, entry.caption]));
  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;
  const now = new Date().toISOString();

  await Promise.all(
    pack.items.map(async (it, i) => {
      const nextCaption = byId.get(it.id);
      if (nextCaption) {
        it.caption = nextCaption.slice(0, 14);
      }
      const styleCfg = normalizeStickerStyleConfig(it.styleConfig || pack.defaultStyleConfig);
      const rawBuf = await resolveAnyMediaToBuffer(labDir, it.rawImageUrl, loadBuf);
      if (rawBuf && rawBuf.length > 0) {
        const stickerPng = await renderStickerCardPng(rawBuf, it.caption, styleCfg);
        if (stickerPng.length > 0) {
          it.stickerUrl = saveLabFile(
            labDir,
            'stickers',
            `${pack.id}-${i + 1}-sticker-${rev}.png`,
            stickerPng
          );
          it.gifUrl = undefined;
        }
      }
      it.updatedAt = now;
    })
  );

  pack.packGifUrl = undefined;
  pack.comboGifUrl = undefined;
  pack.posterUrl = await rebuildStickerPackPoster(labDir, pack, loadBuf, rev);
  saveProductsState(labDir, state);

  return {
    pack,
    themeLabel: rewriteRes.themeLabel,
    source: rewriteRes.source,
    timingSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
  };
}

/** 0 GPU 拖拽/调整套包内贴纸顺序并刷新海报 */
export async function reorderGnmStickerItems(
  params: {
    packId: string;
    itemIds: string[];
  },
  deps: GnmLabDeps = {}
): Promise<{ pack: GnmStickerPackRecord }> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const state = loadProductsState(labDir);
  const pack = state.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }
  if (!Array.isArray(params.itemIds) || params.itemIds.length === 0) {
    throw new Error('缺少新的贴纸排序列表 (itemIds)');
  }

  const byId = new Map(pack.items.map((it) => [it.id, it]));
  const ordered: GnmStickerItem[] = [];
  const placed = new Set<string>();

  for (const rawId of params.itemIds) {
    const cleanId = typeof rawId === 'string' ? rawId.trim() : '';
    if (!cleanId || placed.has(cleanId)) continue;
    const hit = byId.get(cleanId);
    if (hit) {
      ordered.push(hit);
      placed.add(cleanId);
    }
  }

  if (ordered.length === 0) {
    throw new Error('itemIds 中未匹配到该套包内的有效贴纸');
  }

  // Safely append any omitted items in original relative order so no sticker is ever lost
  for (const it of pack.items) {
    if (!placed.has(it.id)) {
      ordered.push(it);
    }
  }

  pack.items = ordered;
  pack.packGifUrl = undefined;
  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;
  pack.posterUrl = await rebuildStickerPackPoster(labDir, pack, loadBuf, rev);
  saveProductsState(labDir, state);

  return { pack };
}

/** 切换单枚贴纸收藏状态 */
export function toggleGnmStickerItemFavorite(
  params: { packId: string; itemId: string; favorited?: boolean },
  deps: GnmLabDeps = {}
): { pack: GnmStickerPackRecord; item: GnmStickerItem } {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const state = loadProductsState(labDir);
  const pack = state.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }
  const item = pack.items.find((it) => it.id === params.itemId);
  if (!item) {
    throw new Error(`未找到对应贴纸 (${params.itemId})`);
  }

  item.favorited =
    typeof params.favorited === 'boolean' ? params.favorited : !Boolean(item.favorited);
  item.updatedAt = new Date().toISOString();
  saveProductsState(labDir, state);
  return { pack, item };
}

/** 一键将整套表情包（炫耀海报 + 全部贴纸）存入正式 IP 素材库 / 场景写真 */
export function saveStickerPackToPhotoShoot(
  params: { packId: string; personaIdOverride?: string },
  deps: GnmLabDeps = {}
): { shoot: IpPhotoShootEntity; pack: GnmStickerPackRecord } {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const state = loadProductsState(labDir);
  const pack = state.stickerPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error(`未找到表情包套装 (${params.packId})`);
  }

  const store = (deps.loadStoreFn ?? loadStore)();
  let targetPersonaId = (params.personaIdOverride || '').trim() || (pack.personaId || '').trim();
  if (!targetPersonaId) {
    targetPersonaId = store.personas[0]?.id || '';
  }
  if (!targetPersonaId) {
    throw new Error('请先选择或创建一位数字人再存入 IP 素材库');
  }
  const matchedPersona = store.personas.find((p) => p.id === targetPersonaId);
  const personaName = matchedPersona?.name || pack.subjectLabel;

  const now = new Date().toISOString();
  const shootId = `shoot-stk-${crypto.randomUUID().slice(0, 8)}`;
  const candidates: CandidateImage[] = [];

  if (pack.posterUrl) {
    candidates.push({
      id: `cand-${crypto.randomUUID().slice(0, 8)}`,
      imageUrl: pack.posterUrl,
      prompt: `表情包工厂 · ${pack.subjectLabel} · ${pack.scriptTitle} · 炫耀海报`,
      viewSpec: '1:1',
      aspectRatio: '1:1',
      skillIdUsed: 'gnm-lab-products',
      skillHashSignature: 'gnm-sticker-pack',
      modelLabel: pack.modelLabel || 'GNM 表情包工厂',
      referenceUrls: pack.sourceImageUrl ? [pack.sourceImageUrl] : [],
      shotTitle: `${pack.scriptTitle} · 炫耀海报`,
      shotType: '炫耀海报',
      sceneDetail: `${pack.styleTitle} · 共 ${pack.items.length} 枚 3D 精准微表情贴纸`,
      createdAt: now,
    });
  }

  for (const item of pack.items) {
    candidates.push({
      id: `cand-${crypto.randomUUID().slice(0, 8)}`,
      imageUrl: item.stickerUrl,
      prompt: `表情包贴纸 · ${item.caption} (${item.moodLabel})`,
      viewSpec: '1:1',
      aspectRatio: '1:1',
      skillIdUsed: 'gnm-lab-products',
      skillHashSignature: 'gnm-sticker-pack',
      modelLabel: pack.modelLabel || 'GNM 表情包工厂',
      referenceUrls: pack.sourceImageUrl ? [pack.sourceImageUrl] : [],
      shotTitle: `${item.caption} (${item.moodLabel})`,
      shotType: item.expressionPreset || item.moodLabel,
      sceneDetail: `${pack.styleTitle} · ${pack.scriptTitle}`,
      createdAt: now,
    });
  }

  const shoot: IpPhotoShootEntity = {
    id: shootId,
    personaId: targetPersonaId,
    personaName,
    title: `表情包套包 · ${pack.subjectLabel} · ${pack.scriptTitle}`,
    sceneId: 'gnm-sticker-pack',
    sceneName: '表情包工厂',
    aspectRatio: '1:1',
    customPromptNote: `${pack.styleTitle} · ${pack.scriptTitle}`,
    directorSummary: `表情包工厂一键存入 IP 素材库（炫耀海报 + ${pack.items.length} 枚贴纸）`,
    plannedShotCount: candidates.length,
    completedShotCount: candidates.length,
    failedShotCount: 0,
    candidates,
    selectedCandidateId: candidates[0]?.id,
    generationStatus: 'ready',
    createdAt: now,
    updatedAt: now,
  };

  const doMutate = deps.mutateStoreFn ?? mutateStore;
  doMutate((draftStore) => {
    if (!draftStore.photoShoots) draftStore.photoShoots = [];
    draftStore.photoShoots.unshift(shoot);
    return shoot;
  });

  pack.savedShootId = shoot.id;
  saveProductsState(labDir, state);
  return { shoot, pack };
}

/** 删除指定表情包套装 */
export function deleteGnmStickerPack(
  packId: string,
  deps: GnmLabDeps = {}
): { ok: true; packId: string } {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const state = loadProductsState(labDir);
  const idx = state.stickerPacks.findIndex((p) => p.id === packId);
  if (idx < 0) {
    throw new Error(`未找到表情包套装 (${packId})`);
  }
  state.stickerPacks.splice(idx, 1);
  saveProductsState(labDir, state);
  return { ok: true, packId };
}

async function resolveSubjectOfflineFirstForMirror(
  params: { personaId?: string; selfieDataUrl?: string; subjectName?: string },
  deps: GnmLabDeps
): Promise<{
  personaId?: string;
  subjectLabel: string;
  sourceImageUrl: string;
  sourceImageDataUriOrUrl: string;
  identity?: number[];
  faceMetrics: GnmFaceMetrics;
  remoteReachable: boolean;
}> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const offlineStatus = inspectOfflineEngineStatus(labDir, false);
  const localEngineCanCover = offlineStatus.rigReady || offlineStatus.staticMoldCount > 0;
  const hasExplicitFit = Boolean(deps.fitIdentityFn);
  const fitIdentity = deps.fitIdentityFn ?? callGnmFitIdentity;

  if (params.selfieDataUrl && params.selfieDataUrl.trim()) {
    const clean = params.selfieDataUrl.trim();
    const match = clean.match(/^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) {
      throw new Error('自拍图片格式无效，请上传 PNG/JPG 照片');
    }
    const rawBuf = Buffer.from(match[2]!, 'base64');
    const ext = match[1]?.includes('png') ? 'png' : 'jpg';
    const selfieName = `selfie-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const selfieUrl = saveLabFile(labDir, 'selfies', selfieName, rawBuf);
    const subjectLabel = (params.subjectName || '').trim() || '我的自拍';

    if (hasExplicitFit || (!localEngineCanCover && getLastKnownGnmRemoteOnline())) {
      try {
        const fitResp = await fitIdentity(
          { imageBase64: await compactToJpegB64(rawBuf, 896), quality: 'fast' },
          { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
        );
        return {
          subjectLabel,
          sourceImageUrl: selfieUrl,
          sourceImageDataUriOrUrl: clean,
          identity: fitResp.identity,
          faceMetrics: fitResp.faceMetrics || DEFAULT_FACE_METRICS,
          remoteReachable: true,
        };
      } catch {
        // Fallback smoothly to offline mirror mode
      }
    }

    return {
      subjectLabel,
      sourceImageUrl: selfieUrl,
      sourceImageDataUriOrUrl: clean,
      identity: undefined,
      faceMetrics: DEFAULT_FACE_METRICS,
      remoteReachable: false,
    };
  }

  if (!params.personaId) {
    throw new Error('请选择一位数字人或上传一张正面自拍');
  }

  const pid = params.personaId.trim();
  const cached = getCachedPersonaGnmIdentity(pid, labDir);
  if (cached && cached.sourceImageUrl) {
    return {
      personaId: cached.personaId,
      subjectLabel: cached.personaName,
      sourceImageUrl: cached.sourceImageUrl,
      sourceImageDataUriOrUrl: cached.sourceImageUrl,
      identity: cached.identity,
      faceMetrics: cached.faceMetrics || DEFAULT_FACE_METRICS,
      remoteReachable: true,
    };
  }

  const store = (deps.loadStoreFn ?? loadStore)();
  const persona = store.personas.find((p) => p.id === pid);
  if (!persona) {
    throw new Error(`未找到指定角色 (${pid})`);
  }
  const sourceImageUrl = findPersonaFaceLockImageUrl(persona) || persona.coverImageUrl;
  if (!sourceImageUrl) {
    throw new Error(`角色「${persona.name}」尚无可用形象图`);
  }

  const identityPack = getPersonaGnmIdentityPack(pid, labDir);
  const cachedFaceMetrics = identityPack?.faceMetrics || DEFAULT_FACE_METRICS;
  const hasLocalObj = Boolean(findPersonaLocalObjPath(labDir, pid));

  if (hasExplicitFit || (!localEngineCanCover && !hasLocalObj && getLastKnownGnmRemoteOnline())) {
    try {
      const prof = await ensurePersonaGnmIdentity(pid, deps);
      return {
        personaId: prof.personaId,
        subjectLabel: prof.personaName,
        sourceImageUrl: prof.sourceImageUrl,
        sourceImageDataUriOrUrl: prof.sourceImageUrl,
        identity: prof.identity,
        faceMetrics: prof.faceMetrics || cachedFaceMetrics,
        remoteReachable: true,
      };
    } catch {
      // Fallback smoothly to offline mirror mode
    }
  }

  return {
    personaId: persona.id,
    subjectLabel: persona.name,
    sourceImageUrl,
    sourceImageDataUriOrUrl: sourceImageUrl,
    identity: identityPack?.identity,
    faceMetrics: cachedFaceMetrics,
    remoteReachable: false,
  };
}

/** 产品 B：3D 多角度形象魔镜（正面 0° + 左 30° + 右 45° 三视角 + 托尼沟通卡 · 100% 离线可用） */
export async function runGnmMirrorSession(
  params: {
    personaId?: string;
    selfieDataUrl?: string;
    subjectName?: string;
    category: GnmMirrorCategory;
    presetId?: string;
    customNote?: string;
  },
  deps: GnmLabDeps = {}
): Promise<GnmMirrorSessionRecord> {
  const t0 = Date.now();
  const labDir = deps.labDir || GNM_LAB_DIR;
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const settings: ProviderSettings = (deps.getSettingsFn ?? getEffectiveSettings)();
  const genImage = deps.generateImageFn ?? generateImageWithProvider;

  const category: GnmMirrorCategory =
    params.category === 'makeup' || params.category === 'accessory' ? params.category : 'hairstyle';
  const presetList = MIRROR_PRESETS[category];
  const preset =
    presetList.find((p) => p.id === params.presetId) || presetList[0]!;
  const customNote = (params.customNote || '').trim();
  const tryonInstruction = customNote
    ? `${preset.instruction}. Additional specific user request: ${customNote}`
    : preset.instruction;

  const subject = await resolveSubjectOfflineFirstForMirror(params, deps);
  const sessionId = `mir-${crypto.randomUUID().slice(0, 8)}`;

  const viewSpecs: Array<{
    angleKey: 'front' | 'left30' | 'right45';
    viewLabel: string;
    yawDeg: number;
    pitchDeg: number;
  }> = [
    { angleKey: 'front', viewLabel: '正面 0° 基准视角', yawDeg: 0, pitchDeg: 0 },
    { angleKey: 'left30', viewLabel: '左侧颜 30° 轮廓', yawDeg: -30, pitchDeg: -2 },
    { angleKey: 'right45', viewLabel: '右侧颜 45° 立体侧影', yawDeg: 45, pitchDeg: -2 },
  ];

  // 1. Offline-First 4 级模具解析：本地 CPU 3D 骨架 → 静态库 → 云端 L4 → 本地角度锁 → 纯图直出
  const molds: Array<{
    spec: (typeof viewSpecs)[number];
    source: ResolvedMoldSource;
    clayUrl: string;
    clayDataUri?: string;
    depthDataUri?: string;
  }> = [];

  let remoteReachable = subject.remoteReachable;
  for (const spec of viewSpecs) {
    const resolved = await resolveOfflineFirstMoldPrior(
      {
        labDir,
        personaId: subject.personaId,
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.35,
        yawDeg: spec.yawDeg,
        pitchDeg: spec.pitchDeg,
        rollDeg: 0,
        moldMode: 'auto-offline',
        identityVector: subject.identity,
        remoteOnline: remoteReachable,
        width: 512,
        height: 640,
        renderPriorFn: deps.renderPriorFn,
      },
      {
        fetchFn: deps.fetchFn,
        tunnelFile: deps.tunnelFile,
        onRemoteFailure: () => {
          remoteReachable = false;
        },
      }
    );
    const clayUrl = resolved.clayPng
      ? saveLabFile(
          labDir,
          'mirror',
          `${sessionId}-${spec.angleKey}-clay.${resolved.source === 'remote-l4' ? 'jpg' : 'png'}`,
          resolved.clayPng
        )
      : '';
    molds.push({
      spec,
      source: resolved.source,
      clayUrl,
      clayDataUri: resolved.clayPng ? bufToDataUri(resolved.clayPng) : undefined,
      depthDataUri: resolved.depthPng ? bufToDataUri(resolved.depthPng) : undefined,
    });
  }

  // 2. 3 视角并发生成写实试镜图（有 3D 模具用 3 图锁骨相；无模具走纯图直出模板）
  let modelLabelUsed: string | undefined;
  const viewOutputs = await Promise.all(
    molds.map(async (m) => {
      const hasMold = Boolean(m.clayDataUri && m.depthDataUri);
      const prompt = renderGnmLabPromptFromDisk({
        templateName: hasMold ? 'gnm-mirror-3view' : 'gnm-mirror-3view-direct',
        slots: {
          VIEW_LABEL: m.spec.viewLabel,
          YAW_DEG: String(m.spec.yawDeg),
          PITCH_DEG: String(m.spec.pitchDeg),
          CATEGORY_LABEL: MIRROR_CATEGORY_LABELS[category],
          TRYON_INSTRUCTION: tryonInstruction,
        },
        overlayDir,
      });
      const referenceUrls = hasMold
        ? [subject.sourceImageDataUriOrUrl, m.clayDataUri!, m.depthDataUri!]
        : [subject.sourceImageDataUriOrUrl];
      const genRes = await genImage({
        prompt,
        aspectRatio: '3:4',
        referenceUrls,
        requireAllReferences: true,
        inputFidelity: 'high',
        preferInputFidelitySupport: true,
        settings,
      });
      modelLabelUsed = genRes.modelLabel;
      const buf = await resolveAnyMediaToBuffer(labDir, genRes.imageUrl, loadBuf);
      return {
        view: {
          angleKey: m.spec.angleKey,
          viewLabel: m.spec.viewLabel,
          yawDeg: m.spec.yawDeg,
          pitchDeg: m.spec.pitchDeg,
          imageUrl: genRes.imageUrl,
          clayUrl: m.clayUrl,
          moldSource: m.source,
        } satisfies GnmMirrorViewItem,
        buf,
      };
    })
  );

  // 3. 合成可下载「托尼老师 / 造型师三视角沟通卡」
  const validBufs = viewOutputs
    .filter((o) => o.buf && o.buf.length > 0)
    .map((o) => ({ label: o.view.viewLabel, buf: o.buf! }));
  const tonyCardBuf =
    validBufs.length > 0
      ? await renderTonyCommunicationCardPng({
          viewBufs: validBufs,
          subjectLabel: subject.subjectLabel,
          presetLabel: customNote ? `${preset.label}（${customNote}）` : preset.label,
          faceMetrics: subject.faceMetrics,
        })
      : Buffer.alloc(0);
  const tonyCardUrl =
    tonyCardBuf.length > 0
      ? saveLabFile(labDir, 'mirror', `${sessionId}-tony-card.png`, tonyCardBuf)
      : viewOutputs[0]?.view.imageUrl || '';

  const uniqueSources = Array.from(new Set(molds.map((m) => m.source)));
  const record: GnmMirrorSessionRecord = {
    id: sessionId,
    subjectLabel: subject.subjectLabel,
    personaId: subject.personaId,
    sourceImageUrl: subject.sourceImageUrl,
    category,
    presetId: preset.id,
    presetLabel: preset.label,
    customNote: customNote || undefined,
    faceMetrics: subject.faceMetrics,
    views: viewOutputs.map((o) => o.view),
    tonyCardUrl,
    moldSourceSummary: uniqueSources.join('+'),
    modelLabel: modelLabelUsed,
    timingSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    createdAt: new Date().toISOString(),
  };

  const state = loadProductsState(labDir);
  state.mirrorSessions.unshift(record);
  state.mirrorSessions = state.mirrorSessions.slice(0, 12);
  saveProductsState(labDir, state);
  return record;
}
