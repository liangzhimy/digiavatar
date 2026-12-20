import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { GNM_LAB_DIR, MEDIA_DIR, OVERLAYS_DIR } from '../paths.js';
import { getEffectiveSettings, mutateStore } from '../store.js';
import {
  generateImageWithProvider,
  loadImageUrlAsBuffer,
} from '../providers/imageProvider.js';
import type {
  AspectRatio,
  CandidateImage,
  IpPhotoShootEntity,
  ProviderSettings,
} from '../types.js';
import { renderGnmLabPromptFromDisk } from './gnmPromptOverlay.js';
import {
  ensurePersonaGnmIdentity,
  type GnmLabDeps,
} from './gnmLabService.js';
import {
  callGnmFitIdentity,
  callGnmRenderPrior,
  callGnmTransferPose,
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

export {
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
};

// ============================================================================
// 产品 C：爆款图偷机位 & 偷表情
// 产品 A：爆款真人 / IP 表情包工厂（含白边花字贴纸 + 炫耀海报）
// 产品 B：3D 多角度形象魔镜（正面/左 30°/右 45° 三视角 + 3D 骨相诊断 & 托尼沟通卡）
// ============================================================================

export type GnmStickerScriptId = 'office' | 'romance' | 'blogger' | 'festival';
export type GnmStickerStyleId = 'realistic' | 'film-anime' | 'chibi-3d';
export type GnmMirrorCategory = 'hairstyle' | 'makeup' | 'accessory';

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
  expressionPreset?: string;
  yawDeg?: number;
  pitchDeg?: number;
  rollDeg?: number;
  exprDesc?: string;
  styleConfig?: StickerStyleConfig;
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
  items: GnmStickerItem[];
  posterUrl: string;
  posterTheme?: StickerPosterTheme;
  defaultStyleConfig?: StickerStyleConfig;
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
  expressionPreset: string;
  expressionIntensity: number;
}

export const STICKER_SCRIPTS: Record<
  GnmStickerScriptId,
  { title: string; subtitle: string; slots: StickerSlotSpec[] }
> = {
  office: {
    title: '打工人精神状态',
    subtitle: '职场群聊高频自救 · 已老实、暗中观察、下班狂喜',
    slots: [
      {
        caption: '微笑面对',
        moodLabel: '礼貌假笑',
        exprDesc: 'polite bright office smile',
        yawDeg: 8,
        pitchDeg: 0,
        rollDeg: 4,
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.95,
      },
      {
        caption: '已老实 求放过',
        moodLabel: '委屈求饶',
        exprDesc: 'pouty helpless pleading eyes looking slightly up',
        yawDeg: -14,
        pitchDeg: 10,
        rollDeg: -7,
        expressionPreset: 'CORNERS_DOWN',
        expressionIntensity: 1.0,
      },
      {
        caption: '暗中观察',
        moodLabel: '斜眼偷瞄',
        exprDesc: 'playful suspicious squinting side glance',
        yawDeg: 28,
        pitchDeg: 6,
        rollDeg: -5,
        expressionPreset: 'SQUINT',
        expressionIntensity: 0.95,
      },
      {
        caption: '下班狂喜！',
        moodLabel: '仰头大笑',
        exprDesc: 'ecstatic wide open-mouth joyful laugh',
        yawDeg: -20,
        pitchDeg: -10,
        rollDeg: 6,
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.1,
      },
      {
        caption: '震惊！真的假的',
        moodLabel: '挑眉惊呆',
        exprDesc: 'wide-eyed shocked raised eyebrows',
        yawDeg: 12,
        pitchDeg: 4,
        rollDeg: -4,
        expressionPreset: 'SURPRISE',
        expressionIntensity: 1.05,
      },
      {
        caption: '好的收到~',
        moodLabel: '俏皮眨眼',
        exprDesc: 'cheerful cooperative wink with bright smile',
        yawDeg: -18,
        pitchDeg: 4,
        rollDeg: -6,
        expressionPreset: 'WINK_LEFT',
        expressionIntensity: 1.0,
      },
      {
        caption: '精神很稳定',
        moodLabel: '生无可恋抿嘴',
        exprDesc: 'deadpan calm slight pursed lips',
        yawDeg: 0,
        pitchDeg: 5,
        rollDeg: 0,
        expressionPreset: 'LIPS_ROLL_IN',
        expressionIntensity: 0.9,
      },
      {
        caption: '偷偷摸鱼中',
        moodLabel: '俏皮吐舌',
        exprDesc: 'cheeky playful slight tongue peek smile',
        yawDeg: 22,
        pitchDeg: -4,
        rollDeg: 8,
        expressionPreset: 'TONGUE_CENTER',
        expressionIntensity: 0.95,
      },
    ],
  },
  romance: {
    title: '情侣 / 暧昧撒娇包',
    subtitle: '高情商甜宠互动 · Wink、委屈巴巴、鼓嘴生闷气',
    slots: [
      {
        caption: '俏皮 Wink~',
        moodLabel: '放电眨眼',
        exprDesc: 'flirty playful wink with sweet smile',
        yawDeg: -24,
        pitchDeg: 8,
        rollDeg: -7,
        expressionPreset: 'WINK_LEFT',
        expressionIntensity: 1.0,
      },
      {
        caption: '委屈巴巴',
        moodLabel: '可怜撇嘴',
        exprDesc: 'adorable pouting puppy-dog eyes',
        yawDeg: 14,
        pitchDeg: 10,
        rollDeg: 7,
        expressionPreset: 'CORNERS_DOWN',
        expressionIntensity: 1.0,
      },
      {
        caption: '哼！哄我',
        moodLabel: '鼓嘴傲娇',
        exprDesc: 'cute pouting pursed lips side turn',
        yawDeg: -26,
        pitchDeg: 4,
        rollDeg: 6,
        expressionPreset: 'PUCKER',
        expressionIntensity: 1.05,
      },
      {
        caption: '开心到起飞',
        moodLabel: '甜美露齿笑',
        exprDesc: 'radiant happy open-mouth sweet laugh',
        yawDeg: 20,
        pitchDeg: -8,
        rollDeg: -5,
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.0,
      },
      {
        caption: '偷看你一眼',
        moodLabel: '侧颜含笑',
        exprDesc: 'shy warm side glance smile',
        yawDeg: 32,
        pitchDeg: 4,
        rollDeg: 4,
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.85,
      },
      {
        caption: '哇！好惊喜',
        moodLabel: '惊喜睁大眼',
        exprDesc: 'delighted surprised bright eyes',
        yawDeg: -10,
        pitchDeg: -4,
        rollDeg: -4,
        expressionPreset: 'SURPRISE',
        expressionIntensity: 0.95,
      },
      {
        caption: '略略略~',
        moodLabel: '调皮吐舌',
        exprDesc: 'cute teasing slight tongue peek',
        yawDeg: 18,
        pitchDeg: 6,
        rollDeg: 8,
        expressionPreset: 'TONGUE_CENTER',
        expressionIntensity: 0.95,
      },
      {
        caption: '贴贴求抱抱',
        moodLabel: '歪头温柔笑',
        exprDesc: 'soft affectionate head-tilt warm smile',
        yawDeg: -12,
        pitchDeg: 6,
        rollDeg: 10,
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.95,
      },
    ],
  },
  blogger: {
    title: '小红书博主高赞神态',
    subtitle: '封面情绪贴纸 · 惊呆了家人们、真心安利、避雷皱眉',
    slots: [
      {
        caption: '惊呆了家人们',
        moodLabel: '种草震惊',
        exprDesc: 'dramatic excited surprised expression',
        yawDeg: 14,
        pitchDeg: 2,
        rollDeg: -4,
        expressionPreset: 'SURPRISE',
        expressionIntensity: 1.05,
      },
      {
        caption: '真心强推！',
        moodLabel: '真诚大笑',
        exprDesc: 'confident radiant open-mouth enthusiastic smile',
        yawDeg: -18,
        pitchDeg: -6,
        rollDeg: 4,
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.0,
      },
      {
        caption: '快逃！避雷',
        moodLabel: '皱眉嫌弃',
        exprDesc: 'skeptical furrowed brow slight disgust look',
        yawDeg: 22,
        pitchDeg: 4,
        rollDeg: -6,
        expressionPreset: 'DISGUST',
        expressionIntensity: 0.9,
      },
      {
        caption: '听我一句劝',
        moodLabel: '俏皮眨眼',
        exprDesc: 'savvy friendly wink confident grin',
        yawDeg: -22,
        pitchDeg: 6,
        rollDeg: -5,
        expressionPreset: 'WINK_RIGHT',
        expressionIntensity: 1.0,
      },
      {
        caption: '绝绝子！',
        moodLabel: '侧颜甜笑',
        exprDesc: 'chic charming 3/4 angle warm smile',
        yawDeg: 30,
        pitchDeg: -4,
        rollDeg: 3,
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.95,
      },
      {
        caption: '悄悄告诉你',
        moodLabel: '嘟嘴神秘',
        exprDesc: 'playful secretive pursed lips tilt',
        yawDeg: -16,
        pitchDeg: 5,
        rollDeg: 7,
        expressionPreset: 'PUCKER',
        expressionIntensity: 0.95,
      },
      {
        caption: '高冷拿捏',
        moodLabel: '酷感微斜',
        exprDesc: 'cool chic poised editorial gaze',
        yawDeg: 24,
        pitchDeg: -5,
        rollDeg: -3,
        expressionPreset: 'NEUTRAL',
        expressionIntensity: 0.6,
      },
      {
        caption: '先收藏再看',
        moodLabel: '元气微笑',
        exprDesc: 'bright friendly inviting smile',
        yawDeg: -8,
        pitchDeg: 2,
        rollDeg: 5,
        expressionPreset: 'HAPPY',
        expressionIntensity: 1.0,
      },
    ],
  },
  festival: {
    title: '节日 / 暴富祝福包',
    subtitle: '朋友圈拜年必备 · 暴富大笑、谢谢老板、锦鲤附体',
    slots: [
      {
        caption: '恭喜发财！',
        moodLabel: '灿烂大笑',
        exprDesc: 'joyful festive wide open smile',
        yawDeg: 15,
        pitchDeg: -6,
        rollDeg: 4,
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.05,
      },
      {
        caption: '谢谢老板！',
        moodLabel: '甜美 Wink',
        exprDesc: 'grateful cheerful wink smile',
        yawDeg: -20,
        pitchDeg: 6,
        rollDeg: -6,
        expressionPreset: 'WINK_LEFT',
        expressionIntensity: 1.0,
      },
      {
        caption: '暴富锦鲤',
        moodLabel: '惊喜开心',
        exprDesc: 'excited amazed happy expression',
        yawDeg: 10,
        pitchDeg: -4,
        rollDeg: -4,
        expressionPreset: 'SURPRISE',
        expressionIntensity: 0.95,
      },
      {
        caption: '比心祝福',
        moodLabel: '温柔歪头笑',
        exprDesc: 'sweet gentle celebratory smile',
        yawDeg: -14,
        pitchDeg: 4,
        rollDeg: 7,
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.95,
      },
      {
        caption: '红包拿来~',
        moodLabel: '俏皮嘟嘴',
        exprDesc: 'playful cute asking pursed lips',
        yawDeg: 20,
        pitchDeg: 6,
        rollDeg: -6,
        expressionPreset: 'PUCKER',
        expressionIntensity: 0.95,
      },
      {
        caption: '元气满满',
        moodLabel: '侧颜大笑',
        exprDesc: 'energetic sunlit side laugh',
        yawDeg: -28,
        pitchDeg: -6,
        rollDeg: 4,
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.0,
      },
      {
        caption: '许愿必成',
        moodLabel: '眯眼笑意',
        exprDesc: 'blissful joyful squinting smile',
        yawDeg: 12,
        pitchDeg: 4,
        rollDeg: 5,
        expressionPreset: 'SQUINT',
        expressionIntensity: 0.9,
      },
      {
        caption: '万事胜意',
        moodLabel: '清雅微笑',
        exprDesc: 'graceful serene festive smile',
        yawDeg: 0,
        pitchDeg: 0,
        rollDeg: 0,
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.85,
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

async function resolveSubjectForProduct(
  params: { personaId?: string; selfieDataUrl?: string; subjectName?: string },
  deps: GnmLabDeps
): Promise<{
  personaId?: string;
  subjectLabel: string;
  sourceImageUrl: string;
  sourceImageDataUriOrUrl: string;
  identity: number[];
  faceMetrics: GnmFaceMetrics;
}> {
  const labDir = deps.labDir || GNM_LAB_DIR;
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
    const fitResp = await callGnmFitIdentity(
      { imageBase64: await compactToJpegB64(rawBuf, 896), quality: 'fast' },
      { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
    );
    return {
      subjectLabel: (params.subjectName || '').trim() || '我的自拍',
      sourceImageUrl: selfieUrl,
      sourceImageDataUriOrUrl: clean,
      identity: fitResp.identity,
      faceMetrics: fitResp.faceMetrics || DEFAULT_FACE_METRICS,
    };
  }

  if (!params.personaId) {
    throw new Error('请选择一位数字人或上传一张正面自拍');
  }
  const prof = await ensurePersonaGnmIdentity(params.personaId, deps);
  return {
    personaId: prof.personaId,
    subjectLabel: prof.personaName,
    sourceImageUrl: prof.sourceImageUrl,
    sourceImageDataUriOrUrl: prof.sourceImageUrl,
    identity: prof.identity,
    faceMetrics: prof.faceMetrics || DEFAULT_FACE_METRICS,
  };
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

export function getGnmProductsOverview(deps: GnmLabDeps = {}): {
  poseSteals: GnmPoseStealRecord[];
  stickerPacks: GnmStickerPackRecord[];
  mirrorSessions: GnmMirrorSessionRecord[];
  catalogs: {
    stickerScripts: Array<{ id: GnmStickerScriptId; title: string; subtitle: string; captions: string[] }>;
    mirrorPresets: typeof MIRROR_PRESETS;
  };
} {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const state = loadProductsState(labDir);
  return {
    poseSteals: state.poseSteals.slice(0, 16),
    stickerPacks: state.stickerPacks.slice(0, 12),
    mirrorSessions: state.mirrorSessions.slice(0, 12),
    catalogs: {
      stickerScripts: (Object.keys(STICKER_SCRIPTS) as GnmStickerScriptId[]).map((id) => ({
        id,
        title: STICKER_SCRIPTS[id].title,
        subtitle: STICKER_SCRIPTS[id].subtitle,
        captions: STICKER_SCRIPTS[id].slots.map((s) => s.caption),
      })),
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

  const sceneNote =
    (params.sceneNote || '').trim() ||
    '午后自然光电影感生活抓拍，温柔浅景深与真实肤质质感';
  const aspectRatio: AspectRatio = params.aspectRatio || '3:4';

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
  scriptId: GnmStickerScriptId;
  styleId: GnmStickerStyleId;
  count?: number;
  customCaptions?: string[];
  styleConfig?: Partial<StickerStyleConfig>;
  posterTheme?: StickerPosterTheme;
  onProgress?: (patch: Partial<GnmStickerJobStatus>) => void;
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

function resolveStickerTemplateName(
  styleId: GnmStickerStyleId
): 'gnm-sticker-film-anime' | 'gnm-sticker-chibi-3d' | 'gnm-sticker-realistic' {
  return styleId === 'film-anime'
    ? 'gnm-sticker-film-anime'
    : styleId === 'chibi-3d'
      ? 'gnm-sticker-chibi-3d'
      : 'gnm-sticker-realistic';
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

/** 产品 A：爆款真人 / IP 表情包工厂 */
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

  const script = STICKER_SCRIPTS[params.scriptId] || STICKER_SCRIPTS.office;
  const styleId: GnmStickerStyleId =
    params.styleId === 'film-anime' || params.styleId === 'chibi-3d' ? params.styleId : 'realistic';
  const count = params.count === 8 ? 8 : 4;
  const chosenSlots = script.slots.slice(0, count);
  const posterTheme = normalizeStickerPosterTheme(params.posterTheme);
  const baseStyleConfig = normalizeStickerStyleConfig(params.styleConfig);
  const hasExplicitDecal =
    params.styleConfig !== undefined && params.styleConfig.decal !== undefined;

  params.onProgress?.({
    phase: 'identity',
    phaseLabel: '正在拟合 3D 骨相与身份特征...',
    totalCount: count,
  });

  const subject = await resolveSubjectForProduct(params, deps);
  const packId = `stk-${crypto.randomUUID().slice(0, 8)}`;

  // 1. 先批量快速渲染全部 3D 表情模具
  const molds: Array<{
    slot: StickerSlotSpec;
    caption: string;
    itemStyleConfig: StickerStyleConfig;
    clayUrl: string;
    clayDataUri: string;
    depthDataUri: string;
  }> = [];
  const moldUrls: string[] = [];

  params.onProgress?.({
    phase: 'molds',
    phaseLabel: `正在渲染 3D 表情模具 (0/${chosenSlots.length})...`,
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
        : suggestDecalForMood(slot.expressionPreset, caption),
    };

    const rendered = await callGnmRenderPrior(
      {
        identity: subject.identity,
        yawDeg: slot.yawDeg,
        pitchDeg: slot.pitchDeg,
        rollDeg: slot.rollDeg,
        expressionPreset: slot.expressionPreset,
        expressionIntensity: slot.expressionIntensity,
        width: 512,
        height: 512,
        includeObj: false,
      },
      { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
    );
    const clayBuf = Buffer.from(rendered.clayPngBase64, 'base64');
    const depthBuf = Buffer.from(rendered.depthPngBase64, 'base64');
    const clayUrl = saveLabFile(labDir, 'stickers', `${packId}-${i + 1}-clay.jpg`, clayBuf);
    moldUrls.push(clayUrl);
    molds.push({
      slot,
      caption,
      itemStyleConfig,
      clayUrl,
      clayDataUri: bufToDataUri(clayBuf),
      depthDataUri: bufToDataUri(depthBuf),
    });

    params.onProgress?.({
      phase: 'molds',
      phaseLabel: `正在渲染 3D 表情模具 (${i + 1}/${chosenSlots.length})...`,
      completedMolds: i + 1,
      moldUrls: [...moldUrls],
    });
  }

  // 2. 并发 2 路生成表情包原图 + 合成带白边与网感花字的透明底 PNG 贴纸
  const templateName = resolveStickerTemplateName(styleId);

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
        const prompt = renderGnmLabPromptFromDisk({
          templateName,
          slots: {
            YAW_DEG: String(m.slot.yawDeg),
            PITCH_DEG: String(m.slot.pitchDeg),
            ROLL_DEG: String(m.slot.rollDeg),
            EXPRESSION_DESC: m.slot.exprDesc,
            CAPTION_TEXT: m.caption,
          },
          overlayDir,
        });
        const genRes = await genImage({
          prompt,
          aspectRatio: '1:1',
          referenceUrls: [subject.sourceImageDataUriOrUrl, m.clayDataUri, m.depthDataUri],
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
        return {
          item: {
            id: `${packId}-${idx}`,
            caption: m.caption,
            moodLabel: m.slot.moodLabel,
            rawImageUrl: genRes.imageUrl,
            stickerUrl,
            clayUrl: m.clayUrl,
            expressionPreset: m.slot.expressionPreset,
            yawDeg: m.slot.yawDeg,
            pitchDeg: m.slot.pitchDeg,
            rollDeg: m.slot.rollDeg,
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

  // 3. 合成「炫耀四/八宫格海报图」
  params.onProgress?.({
    phase: 'poster',
    phaseLabel: '正在合成炫耀海报...',
  });

  const posterBuf =
    stickerBufs.length > 0
      ? await renderStickerPosterPng(
          stickerBufs,
          `${subject.subjectLabel} · ${script.title}`,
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
    subjectLabel: subject.subjectLabel,
    personaId: subject.personaId,
    sourceImageUrl: subject.sourceImageUrl,
    scriptId: params.scriptId,
    scriptTitle: script.title,
    styleId,
    styleTitle: STYLE_TITLE_MAP[styleId],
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
  const totalCount = params.count === 8 ? 8 : 4;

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
    pack.defaultStyleConfig = normalizeStickerStyleConfig({
      ...(pack.defaultStyleConfig || DEFAULT_STICKER_STYLE_CONFIG),
      ...params.styleConfig,
    });
    for (let i = 0; i < pack.items.length; i += 1) {
      const it = pack.items[i]!;
      it.styleConfig = normalizeStickerStyleConfig({
        ...(pack.defaultStyleConfig || DEFAULT_STICKER_STYLE_CONFIG),
        ...(it.styleConfig || {}),
        ...params.styleConfig,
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

/** 单枚表情包重拍（仅重跑这 1 格 3D 模具 + 1 次生图 + 重组贴纸与海报） */
export async function regenerateGnmStickerItem(
  params: {
    packId: string;
    itemId: string;
    caption?: string;
    expressionPreset?: string;
    moodLabel?: string;
    exprDesc?: string;
    yawDeg?: number;
    pitchDeg?: number;
    rollDeg?: number;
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
  const fallbackSlot = STICKER_SCRIPTS[initialPack.scriptId]?.slots[itemIdx];

  // Resolve subject 3D identity
  let identity: number[];
  let sourceRefUrl: string;
  if (initialPack.personaId) {
    const prof = await ensurePersonaGnmIdentity(initialPack.personaId, deps);
    identity = prof.identity;
    sourceRefUrl = prof.sourceImageUrl;
  } else if (initialPack.sourceImageUrl) {
    const srcBuf = await resolveAnyMediaToBuffer(labDir, initialPack.sourceImageUrl, loadBuf);
    if (!srcBuf || srcBuf.length === 0) {
      throw new Error('无法读取原始自拍参考图，请重新生成表情包');
    }
    const fitResp = await callGnmFitIdentity(
      { imageBase64: await compactToJpegB64(srcBuf, 896), quality: 'fast' },
      { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
    );
    identity = fitResp.identity;
    sourceRefUrl = bufToDataUri(srcBuf);
  } else {
    throw new Error('该表情包缺少原始角色或自拍信息，无法单枚重拍');
  }

  const caption =
    params.caption !== undefined ? params.caption.trim().slice(0, 14) : existingItem.caption;
  const expressionPreset =
    (params.expressionPreset || '').trim() ||
    existingItem.expressionPreset ||
    fallbackSlot?.expressionPreset ||
    'HAPPY';
  const moodLabel =
    (params.moodLabel || '').trim() ||
    existingItem.moodLabel ||
    fallbackSlot?.moodLabel ||
    '自定义神态';
  const exprDesc =
    (params.exprDesc || '').trim() ||
    existingItem.exprDesc ||
    fallbackSlot?.exprDesc ||
    'vivid expressive portrait';
  const yawDeg =
    typeof params.yawDeg === 'number' && Number.isFinite(params.yawDeg)
      ? params.yawDeg
      : (existingItem.yawDeg ?? fallbackSlot?.yawDeg ?? 0);
  const pitchDeg =
    typeof params.pitchDeg === 'number' && Number.isFinite(params.pitchDeg)
      ? params.pitchDeg
      : (existingItem.pitchDeg ?? fallbackSlot?.pitchDeg ?? 0);
  const rollDeg =
    typeof params.rollDeg === 'number' && Number.isFinite(params.rollDeg)
      ? params.rollDeg
      : (existingItem.rollDeg ?? fallbackSlot?.rollDeg ?? 0);
  const expressionIntensity = fallbackSlot?.expressionIntensity ?? 1.0;

  const rendered = await callGnmRenderPrior(
    {
      identity,
      yawDeg,
      pitchDeg,
      rollDeg,
      expressionPreset,
      expressionIntensity,
      width: 512,
      height: 512,
      includeObj: false,
    },
    { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
  );

  const rev = `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 4)}`;
  const clayBuf = Buffer.from(rendered.clayPngBase64, 'base64');
  const depthBuf = Buffer.from(rendered.depthPngBase64, 'base64');
  const clayUrl = saveLabFile(
    labDir,
    'stickers',
    `${initialPack.id}-${itemIdx + 1}-clay-${rev}.jpg`,
    clayBuf
  );

  const prompt = renderGnmLabPromptFromDisk({
    templateName: resolveStickerTemplateName(initialPack.styleId),
    slots: {
      YAW_DEG: String(yawDeg),
      PITCH_DEG: String(pitchDeg),
      ROLL_DEG: String(rollDeg),
      EXPRESSION_DESC: exprDesc,
      CAPTION_TEXT: caption,
    },
    overlayDir,
  });

  const genRes = await genImage({
    prompt,
    aspectRatio: '1:1',
    referenceUrls: [sourceRefUrl, bufToDataUri(clayBuf), bufToDataUri(depthBuf)],
    requireAllReferences: true,
    inputFidelity: 'high',
    preferInputFidelitySupport: true,
    settings,
  });

  const mergedStyle = normalizeStickerStyleConfig({
    ...(initialPack.defaultStyleConfig || DEFAULT_STICKER_STYLE_CONFIG),
    ...(existingItem.styleConfig || {}),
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

  target.caption = caption;
  target.moodLabel = moodLabel;
  target.rawImageUrl = genRes.imageUrl;
  target.stickerUrl = stickerUrl;
  target.clayUrl = clayUrl;
  target.expressionPreset = expressionPreset;
  target.yawDeg = yawDeg;
  target.pitchDeg = pitchDeg;
  target.rollDeg = rollDeg;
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

/** 产品 B：3D 多角度形象魔镜（正面 0° + 左 30° + 右 45° 三视角 + 托尼沟通卡） */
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

  const subject = await resolveSubjectForProduct(params, deps);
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

  // 1. 渲染同一颗本人 3D 头骨的 3 个精准同步视角模具
  const molds: Array<{
    spec: (typeof viewSpecs)[number];
    clayUrl: string;
    clayDataUri: string;
    depthDataUri: string;
  }> = [];

  for (const spec of viewSpecs) {
    const rendered = await callGnmRenderPrior(
      {
        identity: subject.identity,
        yawDeg: spec.yawDeg,
        pitchDeg: spec.pitchDeg,
        rollDeg: 0,
        expressionPreset: 'NEUTRAL',
        width: 512,
        height: 640,
        includeObj: false,
      },
      { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
    );
    const clayBuf = Buffer.from(rendered.clayPngBase64, 'base64');
    const depthBuf = Buffer.from(rendered.depthPngBase64, 'base64');
    const clayUrl = saveLabFile(labDir, 'mirror', `${sessionId}-${spec.angleKey}-clay.jpg`, clayBuf);
    molds.push({
      spec,
      clayUrl,
      clayDataUri: bufToDataUri(clayBuf),
      depthDataUri: bufToDataUri(depthBuf),
    });
  }

  // 2. 3 视角并发生成写实试镜图
  let modelLabelUsed: string | undefined;
  const viewOutputs = await Promise.all(
    molds.map(async (m) => {
      const prompt = renderGnmLabPromptFromDisk({
        templateName: 'gnm-mirror-3view',
        slots: {
          VIEW_LABEL: m.spec.viewLabel,
          YAW_DEG: String(m.spec.yawDeg),
          PITCH_DEG: String(m.spec.pitchDeg),
          CATEGORY_LABEL: MIRROR_CATEGORY_LABELS[category],
          TRYON_INSTRUCTION: tryonInstruction,
        },
        overlayDir,
      });
      const genRes = await genImage({
        prompt,
        aspectRatio: '3:4',
        referenceUrls: [subject.sourceImageDataUriOrUrl, m.clayDataUri, m.depthDataUri],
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
