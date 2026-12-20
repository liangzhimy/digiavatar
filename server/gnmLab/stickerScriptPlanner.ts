import { OVERLAYS_DIR } from '../paths.js';
import {
  createOpenAiSdkClient,
  resolveActiveLlmChannel,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import { getEffectiveSettings, loadStore } from '../store.js';
import type { ProviderSettings } from '../types.js';
import type { GnmLabDeps } from './gnmLabService.js';
import { renderGnmLabPromptFromDisk } from './gnmPromptOverlay.js';
import { suggestDecalForMood, type StickerDecalId } from './stickerComposer.js';
import {
  normalizeCameraAngleId,
  STICKER_CAMERA_ANGLES,
  type StickerCameraAngleId,
} from './stickerExpressionCatalog.js';

// ============================================================================
// AI Sticker Script Planner
// - Reads prompt rules dynamically from server/skills/overlays/gnm-sticker-planner.md
// - Calls active LLM channel (OpenAI / DeepSeek) or injected llmCallFn
// - Strict JSON validation + GNM 21-preset clamping + smart deterministic fallback
// ============================================================================

export const GNM_ALLOWED_EXPRESSIONS = [
  'NEUTRAL',
  'HAPPY',
  'SMILE_WIDE',
  'SURPRISE',
  'DISGUST',
  'SUCK',
  'COMPRESS_FACE',
  'STRETCH_FACE',
  'SQUINT',
  'PLATYSMA',
  'BLOW',
  'FUNNELER',
  'CORNERS_DOWN',
  'PUCKER',
  'WINK_LEFT',
  'WINK_RIGHT',
  'MOUTH_LEFT',
  'MOUTH_RIGHT',
  'LIPS_ROLL_IN',
  'SNARL',
  'TONGUE_CENTER',
] as const;

const ALLOWED_EXPRESSION_SET = new Set<string>(GNM_ALLOWED_EXPRESSIONS);

const ALLOWED_DECALS: readonly StickerDecalId[] = [
  'none',
  'sparkle',
  'anger',
  'sweat',
  'heart',
  'fire',
  'question',
  'music',
  'clover',
  'tears',
  'lightning',
  'crown',
  'blush',
  'dizzy',
  'star-eyes',
];

const ALLOWED_DECAL_SET = new Set<string>(ALLOWED_DECALS);

export interface StickerCustomSlotDraft {
  presetId?: string;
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
  duoInteraction?: string;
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

interface RawLlmPlanShape {
  title?: unknown;
  subtitle?: unknown;
  slots?: unknown;
}

const FALLBACK_PRESET_CYCLE = [
  'SMILE_WIDE',
  'WINK_LEFT',
  'SURPRISE',
  'CORNERS_DOWN',
  'SQUINT',
  'PUCKER',
  'TONGUE_CENTER',
  'SNARL',
] as const;

const EXPRESSION_SYNONYMS: Record<string, string> = {
  SMILE: 'HAPPY',
  LAUGH: 'SMILE_WIDE',
  JOY: 'SMILE_WIDE',
  WINK: 'WINK_LEFT',
  SHOCK: 'SURPRISE',
  SHOCKED: 'SURPRISE',
  SAD: 'CORNERS_DOWN',
  CRY: 'CORNERS_DOWN',
  POUT: 'PUCKER',
  KISS: 'PUCKER',
  ANGRY: 'SNARL',
  MAD: 'SNARL',
  RAGE: 'SNARL',
  CRINGE: 'DISGUST',
  TONGUE: 'TONGUE_CENTER',
  PUFF: 'BLOW',
  DEADPAN: 'LIPS_ROLL_IN',
  CALM: 'NEUTRAL',
};

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num * 100) / 100));
}

export function sanitizeExpressionPreset(raw: unknown, index = 0): string {
  const key = typeof raw === 'string' ? raw.trim().toUpperCase().replace(/[\s-]+/g, '_') : '';
  if (key && ALLOWED_EXPRESSION_SET.has(key)) return key;
  if (key && EXPRESSION_SYNONYMS[key]) return EXPRESSION_SYNONYMS[key]!;
  return FALLBACK_PRESET_CYCLE[index % FALLBACK_PRESET_CYCLE.length]!;
}

function sanitizeDecal(raw: unknown, expressionPreset: string, caption: string): StickerDecalId {
  const key = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (key && ALLOWED_DECAL_SET.has(key)) {
    return key as StickerDecalId;
  }
  return suggestDecalForMood(expressionPreset, caption);
}

const FALLBACK_CAMERA_CYCLE: readonly StickerCameraAngleId[] = [
  'hand-gesture',
  'top-down-puppy',
  'peek-corner',
  'wide-05x',
  'prop-vibe',
  'tilt-layflat',
  'low-angle-boss',
  'classic-bust',
];

export function sanitizeStickerSlotDraft(
  raw: Partial<StickerCustomSlotDraft>,
  index: number,
  fallbackSlot?: StickerCustomSlotDraft,
  opts?: { allowDramaticAngles?: boolean }
): StickerCustomSlotDraft {
  const defaultCameraAngle: StickerCameraAngleId =
    fallbackSlot?.cameraAngle ?? FALLBACK_CAMERA_CYCLE[index % FALLBACK_CAMERA_CYCLE.length]!;
  const base = fallbackSlot || {
    caption: `表情 ${index + 1}`,
    moodLabel: '灵动神态',
    exprDesc: 'vivid expressive social media sticker portrait',
    expressionPreset: FALLBACK_PRESET_CYCLE[index % FALLBACK_PRESET_CYCLE.length]!,
    yawDeg: index % 2 === 0 ? -16 : 16,
    pitchDeg: 0,
    rollDeg: index % 2 === 0 ? -5 : 5,
    eyeYawDeg: 0,
    eyePitchDeg: 0,
    cameraAngle: defaultCameraAngle,
    gestureProp: '',
    expressionIntensity: 1.0,
    decal: 'sparkle' as StickerDecalId,
  };

  const captionRaw = typeof raw.caption === 'string' ? raw.caption.trim() : '';
  const caption = (captionRaw || base.caption).slice(0, 14);
  const moodRaw = typeof raw.moodLabel === 'string' ? raw.moodLabel.trim() : '';
  const moodLabel = (moodRaw || base.moodLabel).slice(0, 10);
  const exprDescRaw = typeof raw.exprDesc === 'string' ? raw.exprDesc.trim() : '';
  const exprDesc = (exprDescRaw || base.exprDesc).slice(0, 140);
  const expressionPreset = sanitizeExpressionPreset(raw.expressionPreset, index);

  const yawLimit = opts?.allowDramaticAngles ? 50 : 35;
  const pitchLimit = opts?.allowDramaticAngles ? 26 : 15;
  const rollLimit = opts?.allowDramaticAngles ? 26 : 12;

  const gestureRaw = typeof raw.gestureProp === 'string' ? raw.gestureProp.trim() : '';
  const gestureProp = (gestureRaw || base.gestureProp || '').slice(0, 120);
  const duoRaw = typeof raw.duoInteraction === 'string' ? raw.duoInteraction.trim() : '';
  const duoInteraction = (duoRaw || base.duoInteraction || '').slice(0, 160);
  const cameraAngle = normalizeCameraAngleId(raw.cameraAngle, defaultCameraAngle);

  return {
    ...(typeof raw.presetId === 'string' && raw.presetId.trim()
      ? { presetId: raw.presetId.trim() }
      : {}),
    caption,
    moodLabel,
    exprDesc,
    expressionPreset,
    yawDeg: clampNumber(raw.yawDeg, -yawLimit, yawLimit, base.yawDeg),
    pitchDeg: clampNumber(raw.pitchDeg, -pitchLimit, pitchLimit, base.pitchDeg),
    rollDeg: clampNumber(raw.rollDeg, -rollLimit, rollLimit, base.rollDeg),
    eyeYawDeg: clampNumber(raw.eyeYawDeg, -28, 28, base.eyeYawDeg ?? 0),
    eyePitchDeg: clampNumber(raw.eyePitchDeg, -22, 22, base.eyePitchDeg ?? 0),
    cameraAngle,
    ...(gestureProp ? { gestureProp } : {}),
    ...(duoInteraction ? { duoInteraction } : {}),
    expressionIntensity: clampNumber(
      raw.expressionIntensity,
      0.6,
      1.3,
      base.expressionIntensity ?? 1.0
    ),
    decal: sanitizeDecal(raw.decal, expressionPreset, caption),
  };
}

interface FallbackTemplatePack {
  match: RegExp;
  title: string;
  subtitle: string;
  slots: StickerCustomSlotDraft[];
}

const FALLBACK_THEMES: FallbackTemplatePack[] = [
  {
    match: /猫|狗|宠|毛孩子|铲屎官|主子|喵|汪/i,
    title: '铲屎官吸宠日常',
    subtitle: '毛孩子专属互动 · 疯狂心动、求贴贴、当场拿捏',
    slots: [
      {
        caption: '快给我吸一口',
        moodLabel: '星星眼心动',
        exprDesc: 'adoring excited bright smile leaning eagerly',
        expressionPreset: 'SMILE_WIDE',
        yawDeg: -16,
        pitchDeg: -6,
        rollDeg: 6,
        expressionIntensity: 1.05,
        decal: 'heart',
      },
      {
        caption: '主子饶命',
        moodLabel: '委屈求饶',
        exprDesc: 'helpless cute pouting eyes looking up gently',
        expressionPreset: 'CORNERS_DOWN',
        yawDeg: 14,
        pitchDeg: 10,
        rollDeg: -7,
        expressionIntensity: 1.0,
        decal: 'sweat',
      },
      {
        caption: '这谁顶得住',
        moodLabel: '融化甜笑',
        exprDesc: 'melted blissful warm grin with soft crinkled eyes',
        expressionPreset: 'HAPPY',
        yawDeg: 22,
        pitchDeg: 4,
        rollDeg: 8,
        expressionIntensity: 1.0,
        decal: 'sparkle',
      },
      {
        caption: '又拆家了？',
        moodLabel: '震惊瞪眼',
        exprDesc: 'wide-eyed shocked disbelief expression',
        expressionPreset: 'SURPRISE',
        yawDeg: -20,
        pitchDeg: 2,
        rollDeg: -5,
        expressionIntensity: 1.05,
        decal: 'question',
      },
      {
        caption: '暗中盯梢',
        moodLabel: '斜眼偷看',
        exprDesc: 'playful suspicious squinting side glance',
        expressionPreset: 'SQUINT',
        yawDeg: 28,
        pitchDeg: 4,
        rollDeg: -4,
        expressionIntensity: 0.95,
        decal: 'question',
      },
      {
        caption: '乖乖贴贴',
        moodLabel: '嘟嘴亲亲',
        exprDesc: 'sweet affectionate kissy pucker expression',
        expressionPreset: 'PUCKER',
        yawDeg: -14,
        pitchDeg: 6,
        rollDeg: 7,
        expressionIntensity: 1.0,
        decal: 'heart',
      },
      {
        caption: '今天加罐头',
        moodLabel: '俏皮眨眼',
        exprDesc: 'cheerful playful wink with generous grin',
        expressionPreset: 'WINK_LEFT',
        yawDeg: 18,
        pitchDeg: -4,
        rollDeg: -6,
        expressionIntensity: 1.0,
        decal: 'clover',
      },
      {
        caption: '拿你没办法',
        moodLabel: '宠溺吐舌',
        exprDesc: 'teasing fond smile with slight playful tongue peek',
        expressionPreset: 'TONGUE_CENTER',
        yawDeg: -24,
        pitchDeg: 2,
        rollDeg: 9,
        expressionIntensity: 0.95,
        decal: 'music',
      },
    ],
  },
  {
    match: /程序|代码|bug|开发|前端|后端|算法|运维|产品经理|上线|写代码|码农/i,
    title: '码农生存实录',
    subtitle: '技术群高频神态 · 本地能跑、别改需求、上线祈福',
    slots: [
      {
        caption: '我本地能跑',
        moodLabel: '理直气壮',
        exprDesc: 'deadpan calm slight pursed lips defensive gaze',
        expressionPreset: 'LIPS_ROLL_IN',
        yawDeg: 12,
        pitchDeg: 4,
        rollDeg: -4,
        expressionIntensity: 0.95,
        decal: 'sweat',
      },
      {
        caption: '又改需求？',
        moodLabel: '震惊裂开',
        exprDesc: 'wide-eyed dramatic shocked disbelief',
        expressionPreset: 'SURPRISE',
        yawDeg: -18,
        pitchDeg: 2,
        rollDeg: -6,
        expressionIntensity: 1.1,
        decal: 'question',
      },
      {
        caption: '别碰这段代码',
        moodLabel: '霸气警告',
        exprDesc: 'fierce playful warning snarl smirk',
        expressionPreset: 'SNARL',
        yawDeg: 24,
        pitchDeg: 6,
        rollDeg: 5,
        expressionIntensity: 0.95,
        decal: 'anger',
      },
      {
        caption: '一次编译过！',
        moodLabel: '仰头狂喜',
        exprDesc: 'ecstatic relieved wide open joyful laugh',
        expressionPreset: 'SMILE_WIDE',
        yawDeg: -20,
        pitchDeg: -10,
        rollDeg: 6,
        expressionIntensity: 1.1,
        decal: 'fire',
      },
      {
        caption: '排查 Bug 中',
        moodLabel: '眯眼侦探',
        exprDesc: 'intense suspicious squinting detective glance',
        expressionPreset: 'SQUINT',
        yawDeg: 28,
        pitchDeg: 5,
        rollDeg: -5,
        expressionIntensity: 1.0,
        decal: 'question',
      },
      {
        caption: '保佑无报错',
        moodLabel: '虔诚微笑',
        exprDesc: 'hopeful bright gentle praying smile',
        expressionPreset: 'HAPPY',
        yawDeg: -10,
        pitchDeg: -4,
        rollDeg: 7,
        expressionIntensity: 0.95,
        decal: 'clover',
      },
      {
        caption: '提测先溜了',
        moodLabel: '俏皮眨眼',
        exprDesc: 'cheeky smooth wink with sly smile',
        expressionPreset: 'WINK_RIGHT',
        yawDeg: -22,
        pitchDeg: 4,
        rollDeg: -7,
        expressionIntensity: 1.0,
        decal: 'sparkle',
      },
      {
        caption: '重构明天说',
        moodLabel: '调皮吐舌',
        exprDesc: 'playful procrastinating grin with tiny tongue peek',
        expressionPreset: 'TONGUE_CENTER',
        yawDeg: 18,
        pitchDeg: -3,
        rollDeg: 8,
        expressionIntensity: 0.95,
        decal: 'music',
      },
    ],
  },
  {
    match: /咖啡|奶茶|探店|美食|干饭|吃货|甜品|火锅|烧烤/i,
    title: '干饭探店狂欢包',
    subtitle: '吃货社交必备 · 续命成功、真香警告、火速冲鸭',
    slots: [
      {
        caption: '早C续命成功',
        moodLabel: '元气绽放',
        exprDesc: 'refreshed energized radiant wide smile',
        expressionPreset: 'SMILE_WIDE',
        yawDeg: -16,
        pitchDeg: -8,
        rollDeg: 5,
        expressionIntensity: 1.05,
        decal: 'sparkle',
      },
      {
        caption: '这也太绝了',
        moodLabel: '惊艳睁眼',
        exprDesc: 'delighted amazed wide-eyed foodie reaction',
        expressionPreset: 'SURPRISE',
        yawDeg: 18,
        pitchDeg: -3,
        rollDeg: -4,
        expressionIntensity: 1.0,
        decal: 'fire',
      },
      {
        caption: '今晚喝奶茶吗',
        moodLabel: '俏皮眨眼',
        exprDesc: 'playful tempting wink with inviting smile',
        expressionPreset: 'WINK_LEFT',
        yawDeg: -22,
        pitchDeg: 5,
        rollDeg: -7,
        expressionIntensity: 1.0,
        decal: 'heart',
      },
      {
        caption: '减肥明天开始',
        moodLabel: '调皮吐舌',
        exprDesc: 'cheeky unapologetic grin with playful tongue peek',
        expressionPreset: 'TONGUE_CENTER',
        yawDeg: 20,
        pitchDeg: 4,
        rollDeg: 8,
        expressionIntensity: 0.95,
        decal: 'music',
      },
      {
        caption: '别抢我最后一口',
        moodLabel: '鼓腮护食',
        exprDesc: 'cute puffed cheeks sulky protective expression',
        expressionPreset: 'BLOW',
        yawDeg: -14,
        pitchDeg: 6,
        rollDeg: 6,
        expressionIntensity: 1.0,
        decal: 'anger',
      },
      {
        caption: '悄悄探店去',
        moodLabel: '嘟嘴神秘',
        exprDesc: 'playful secretive pursed lips tilt',
        expressionPreset: 'PUCKER',
        yawDeg: 24,
        pitchDeg: 2,
        rollDeg: -6,
        expressionIntensity: 0.95,
        decal: 'sparkle',
      },
      {
        caption: '这杯踩雷了',
        moodLabel: '皱眉避雷',
        exprDesc: 'skeptical wrinkled nose mild disgust look',
        expressionPreset: 'DISGUST',
        yawDeg: -24,
        pitchDeg: 4,
        rollDeg: -5,
        expressionIntensity: 0.9,
        decal: 'sweat',
      },
      {
        caption: '干饭魂觉醒',
        moodLabel: '满足微笑',
        exprDesc: 'cozy happy blissful foodie smile',
        expressionPreset: 'HAPPY',
        yawDeg: 10,
        pitchDeg: -2,
        rollDeg: 4,
        expressionIntensity: 1.0,
        decal: 'clover',
      },
    ],
  },
  {
    match: /运动|减肥|健身|跑步|瑜伽|撸铁|减脂|暴汗/i,
    title: '暴汗自律打卡包',
    subtitle: '健身搭子互相鞭策 · 拒绝摆烂、今天必练、练完干饭',
    slots: [
      {
        caption: '今天必须练！',
        moodLabel: '燃魂大笑',
        exprDesc: 'fired-up energetic confident wide grin',
        expressionPreset: 'SMILE_WIDE',
        yawDeg: -15,
        pitchDeg: -6,
        rollDeg: 4,
        expressionIntensity: 1.05,
        decal: 'fire',
      },
      {
        caption: '腿已经废了',
        moodLabel: '委屈瘫倒',
        exprDesc: 'exhausted dramatic pouty puppy eyes',
        expressionPreset: 'CORNERS_DOWN',
        yawDeg: 16,
        pitchDeg: 10,
        rollDeg: -8,
        expressionIntensity: 1.05,
        decal: 'sweat',
      },
      {
        caption: '你在偷懒吧',
        moodLabel: '斜眼监督',
        exprDesc: 'sly suspicious squinting side glance',
        expressionPreset: 'SQUINT',
        yawDeg: 28,
        pitchDeg: 4,
        rollDeg: -5,
        expressionIntensity: 1.0,
        decal: 'question',
      },
      {
        caption: '打卡成功~',
        moodLabel: '元气 Wink',
        exprDesc: 'proud radiant wink with triumphant smile',
        expressionPreset: 'WINK_LEFT',
        yawDeg: -20,
        pitchDeg: 2,
        rollDeg: -6,
        expressionIntensity: 1.0,
        decal: 'sparkle',
      },
      {
        caption: '拒绝宵夜诱惑',
        moodLabel: '抿嘴忍住',
        exprDesc: 'determined tightly rolled lips resisting temptation',
        expressionPreset: 'LIPS_ROLL_IN',
        yawDeg: 8,
        pitchDeg: 5,
        rollDeg: 3,
        expressionIntensity: 0.95,
        decal: 'sweat',
      },
      {
        caption: '体重居然掉了',
        moodLabel: '惊喜瞪眼',
        exprDesc: 'thrilled wide-eyed amazed happy gasp',
        expressionPreset: 'SURPRISE',
        yawDeg: -14,
        pitchDeg: -5,
        rollDeg: 5,
        expressionIntensity: 1.0,
        decal: 'clover',
      },
      {
        caption: '再来一组！',
        moodLabel: '霸气冲刺',
        exprDesc: 'bold fierce determined confident smirk',
        expressionPreset: 'SNARL',
        yawDeg: 22,
        pitchDeg: -4,
        rollDeg: -4,
        expressionIntensity: 0.9,
        decal: 'fire',
      },
      {
        caption: '奖励顿轻食',
        moodLabel: '温柔治愈',
        exprDesc: 'relaxed glowing post-workout warm smile',
        expressionPreset: 'HAPPY',
        yawDeg: -12,
        pitchDeg: 2,
        rollDeg: 6,
        expressionIntensity: 0.95,
        decal: 'heart',
      },
    ],
  },
  {
    match: /学习|考研|考公|论文|考试|作业|复习|上岸|答辩|ddl/i,
    title: '上岸冲刺自救包',
    subtitle: '学习搭子必备 · 拒绝拖延、DDL 战神、逢考必过',
    slots: [
      {
        caption: '逢考必过！',
        moodLabel: '锦鲤大笑',
        exprDesc: 'bright lucky joyful open-mouth smile',
        expressionPreset: 'SMILE_WIDE',
        yawDeg: -16,
        pitchDeg: -7,
        rollDeg: 5,
        expressionIntensity: 1.05,
        decal: 'clover',
      },
      {
        caption: '脑子过载了',
        moodLabel: '委屈求助',
        exprDesc: 'overwhelmed cute helpless pouting eyes',
        expressionPreset: 'CORNERS_DOWN',
        yawDeg: 18,
        pitchDeg: 9,
        rollDeg: -7,
        expressionIntensity: 1.0,
        decal: 'sweat',
      },
      {
        caption: '这题我真会',
        moodLabel: '自信眨眼',
        exprDesc: 'confident savvy wink with bright grin',
        expressionPreset: 'WINK_RIGHT',
        yawDeg: -22,
        pitchDeg: 3,
        rollDeg: -5,
        expressionIntensity: 1.0,
        decal: 'sparkle',
      },
      {
        caption: 'DDL 要到了！',
        moodLabel: '惊恐瞪眼',
        exprDesc: 'panicked wide-eyed dramatic shock',
        expressionPreset: 'SURPRISE',
        yawDeg: 14,
        pitchDeg: 2,
        rollDeg: 6,
        expressionIntensity: 1.1,
        decal: 'fire',
      },
      {
        caption: '别玩手机了',
        moodLabel: '斜眼盯人',
        exprDesc: 'strict playful squinting side glance',
        expressionPreset: 'SQUINT',
        yawDeg: 28,
        pitchDeg: 5,
        rollDeg: -4,
        expressionIntensity: 0.95,
        decal: 'anger',
      },
      {
        caption: '学进去了！',
        moodLabel: '专注微笑',
        exprDesc: 'calm focused satisfied warm smile',
        expressionPreset: 'HAPPY',
        yawDeg: -10,
        pitchDeg: 0,
        rollDeg: 4,
        expressionIntensity: 0.95,
        decal: 'sparkle',
      },
      {
        caption: '再背最后页',
        moodLabel: '抿嘴咬牙',
        exprDesc: 'persistent tightly pressed lips holding focus',
        expressionPreset: 'LIPS_ROLL_IN',
        yawDeg: -16,
        pitchDeg: 6,
        rollDeg: -5,
        expressionIntensity: 0.95,
        decal: 'sweat',
      },
      {
        caption: '上岸稳稳的',
        moodLabel: '调皮吐舌',
        exprDesc: 'playful optimistic grin with slight tongue peek',
        expressionPreset: 'TONGUE_CENTER',
        yawDeg: 20,
        pitchDeg: -4,
        rollDeg: 8,
        expressionIntensity: 0.95,
        decal: 'music',
      },
    ],
  },
];

function buildFallbackPlan(idea: string, count: number): StickerScriptPlanResponse {
  const cleanIdea = idea.trim();
  const matched = FALLBACK_THEMES.find((t) => t.match.test(cleanIdea));
  const fallbackGestures = [
    'both hands raised joyfully making cute victory peace signs near cheeks',
    'hands clasped politely together under chin begging adorably',
    'one hand poised near cheek while peeking sideways slyly',
    'both palms pressed dramatically to cheeks in comedic shock',
    'holding an iced coffee cup casually near chest',
    'resting chin lazily in open palm with carefree tilted head',
    'poised confident boss posture with chin tilted up coolly',
    'making a crisp cheerful finger heart gesture near cheek',
  ];
  const enrichFallbackSlots = (source: StickerCustomSlotDraft[]): StickerCustomSlotDraft[] => {
    const out: StickerCustomSlotDraft[] = [];
    for (let i = 0; i < count; i += 1) {
      const base = source[i % source.length]!;
      const cam = base.cameraAngle ?? FALLBACK_CAMERA_CYCLE[i % FALLBACK_CAMERA_CYCLE.length]!;
      const gesture = base.gestureProp ?? fallbackGestures[i % fallbackGestures.length]!;
      const eyeYaw =
        base.eyeYawDeg ?? (cam === 'peek-corner' ? (base.yawDeg >= 0 ? -22 : 22) : 0);
      const eyePitch =
        base.eyePitchDeg ?? (cam === 'top-down-puppy' ? -16 : cam === 'low-angle-boss' ? 12 : 0);
      out.push(
        sanitizeStickerSlotDraft(
          {
            ...base,
            cameraAngle: cam,
            gestureProp: gesture,
            eyeYawDeg: eyeYaw,
            eyePitchDeg: eyePitch,
          },
          i
        )
      );
    }
    return out;
  };

  if (matched) {
    return {
      title: matched.title,
      subtitle: matched.subtitle,
      idea: cleanIdea,
      source: 'fallback',
      slots: enrichFallbackSlots(matched.slots),
    };
  }

  const shortTopic = cleanIdea
    .replace(/[，。！？、,.!?]/g, '')
    .trim()
    .slice(0, 8);
  const title = shortTopic ? `${shortTopic}专属包` : '我的定制爆款包';
  const genericSlots: StickerCustomSlotDraft[] = [
    {
      caption: '安排上了！',
      moodLabel: '元气大笑',
      exprDesc: 'bright enthusiastic open-mouth joyful smile',
      expressionPreset: 'SMILE_WIDE',
      yawDeg: -18,
      pitchDeg: -7,
      rollDeg: 5,
      eyeYawDeg: 6,
      eyePitchDeg: -4,
      cameraAngle: 'hand-gesture',
      gestureProp: 'giving two enthusiastic thumbs up near chest',
      expressionIntensity: 1.05,
      decal: 'fire',
    },
    {
      caption: '懂的都懂~',
      moodLabel: '俏皮眨眼',
      exprDesc: 'knowing playful wink with warm mischievous grin',
      expressionPreset: 'WINK_LEFT',
      yawDeg: 22,
      pitchDeg: 4,
      rollDeg: -6,
      eyeYawDeg: -16,
      eyePitchDeg: -2,
      cameraAngle: 'peek-corner',
      gestureProp: 'one fingertip playfully tapping nose knowingly',
      expressionIntensity: 1.0,
      decal: 'sparkle',
    },
    {
      caption: '竟然还有这事',
      moodLabel: '震惊吃瓜',
      exprDesc: 'wide-eyed amazed dramatic surprised look',
      expressionPreset: 'SURPRISE',
      yawDeg: -14,
      pitchDeg: 2,
      rollDeg: -4,
      eyeYawDeg: 4,
      eyePitchDeg: 2,
      cameraAngle: 'wide-05x',
      gestureProp: 'both palms pressed dramatically to cheeks in shock',
      expressionIntensity: 1.05,
      decal: 'question',
    },
    {
      caption: '求放过啦',
      moodLabel: '委屈求饶',
      exprDesc: 'cute helpless pouting puppy-dog eyes looking up',
      expressionPreset: 'CORNERS_DOWN',
      yawDeg: 16,
      pitchDeg: 10,
      rollDeg: 7,
      eyeYawDeg: -8,
      eyePitchDeg: -16,
      cameraAngle: 'top-down-puppy',
      gestureProp: 'hands clasped politely together under chin begging',
      expressionIntensity: 1.0,
      decal: 'sweat',
    },
    {
      caption: '暗中观察中',
      moodLabel: '斜眼偷瞄',
      exprDesc: 'sly curious squinting side glance',
      expressionPreset: 'SQUINT',
      yawDeg: 28,
      pitchDeg: 5,
      rollDeg: -5,
      eyeYawDeg: -22,
      eyePitchDeg: -4,
      cameraAngle: 'prop-vibe',
      gestureProp: 'holding a fresh slice of red watermelon like a gossip bystander',
      expressionIntensity: 0.95,
      decal: 'question',
    },
    {
      caption: '给我贴贴',
      moodLabel: '甜美嘟嘴',
      exprDesc: 'adorable playful puckered lips tilt',
      expressionPreset: 'PUCKER',
      yawDeg: -22,
      pitchDeg: 4,
      rollDeg: 8,
      eyeYawDeg: 10,
      eyePitchDeg: -4,
      cameraAngle: 'tilt-layflat',
      gestureProp: 'cupping both cheeks playfully with sweet pout',
      expressionIntensity: 1.0,
      decal: 'heart',
    },
    {
      caption: '略略略拿捏',
      moodLabel: '调皮吐舌',
      exprDesc: 'cheeky playful grin with tiny tongue peek',
      expressionPreset: 'TONGUE_CENTER',
      yawDeg: 18,
      pitchDeg: -4,
      rollDeg: 7,
      eyeYawDeg: -12,
      eyePitchDeg: 8,
      cameraAngle: 'low-angle-boss',
      gestureProp: 'peace sign V gesture held playfully by cheek',
      expressionIntensity: 0.95,
      decal: 'music',
    },
    {
      caption: '问题不大',
      moodLabel: '淡定微笑',
      exprDesc: 'poised relaxed warm confident smile',
      expressionPreset: 'HAPPY',
      yawDeg: -8,
      pitchDeg: 0,
      rollDeg: -3,
      eyeYawDeg: 0,
      eyePitchDeg: 0,
      cameraAngle: 'classic-bust',
      gestureProp: 'holding an iced coffee cup calmly with composed smile',
      expressionIntensity: 0.9,
      decal: 'clover',
    },
  ];

  return {
    title,
    subtitle: `围绕「${shortTopic || cleanIdea.slice(0, 12)}」生成的专属 3D 表情剧本`,
    idea: cleanIdea,
    source: 'fallback',
    slots: enrichFallbackSlots(genericSlots),
  };
}

function resolvePersonaContext(personaId: string | undefined, deps?: GnmLabDeps): string {
  if (!personaId?.trim()) {
    return '通用真实人像主角（未绑定特定数字人，请聚焦用户创意本身）';
  }
  try {
    const store = (deps?.loadStoreFn ?? loadStore)();
    const p = store.personas.find((item) => item.id === personaId.trim());
    if (!p) return '通用真实人像主角';
    const parts = [
      `姓名：${p.name}`,
      p.tagline ? `人设一句话：${p.tagline}` : '',
      p.profile?.archetype ? `定位：${p.profile.archetype}` : '',
      p.profile?.personalityAndTension ? `性格反差：${p.profile.personalityAndTension}` : '',
    ].filter(Boolean);
    return parts.join('；') || p.name;
  } catch {
    return '通用真实人像主角';
  }
}

export async function planCustomStickerScript(
  params: { idea: string; count?: number; personaId?: string },
  deps: GnmLabDeps & { llmCallFn?: (prompt: string) => Promise<string> } = {}
): Promise<StickerScriptPlanResponse> {
  const idea = (params.idea || '').trim();
  if (!idea) {
    throw new Error('请输入一句表情包创意，例如「猫奴日常」「程序员加班」「考研冲刺」');
  }

  const count = params.count === 12 ? 12 : params.count === 8 ? 8 : 4;
  const fallback = buildFallbackPlan(idea, count);
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const personaContext = resolvePersonaContext(params.personaId, deps);

  // Dynamically load planner rules from disk overlay (Skill-First)
  const prompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-sticker-script-planner',
    slots: {
      IDEA: idea,
      COUNT: String(count),
      PERSONA_CONTEXT: personaContext,
      ALLOWED_EXPRESSIONS: GNM_ALLOWED_EXPRESSIONS.join(', '),
      ALLOWED_CAMERA_ANGLES: STICKER_CAMERA_ANGLES.map((a) => `${a.id} (${a.label})`).join(', '),
      ALLOWED_DECALS: ALLOWED_DECALS.join(', '),
    },
    overlayDir,
  });

  let rawText = '';
  try {
    if (deps.llmCallFn) {
      rawText = await deps.llmCallFn(prompt);
    } else {
      const settings: ProviderSettings = (deps.getSettingsFn ?? getEffectiveSettings)();
      const channel = resolveActiveLlmChannel(settings);
      if (!channel) {
        return fallback;
      }
      const { client } = createOpenAiSdkClient(settings);
      try {
        const resp = await client.chat.completions.create({
          model: channel.modelName,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.85,
          max_tokens: 1800,
          response_format: { type: 'json_object' },
        });
        rawText = resp.choices?.[0]?.message?.content || '';
      } catch {
        // Fallback once without response_format in case relay does not support json_object
        const resp = await client.chat.completions.create({
          model: channel.modelName,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.85,
          max_tokens: 1800,
        });
        rawText = resp.choices?.[0]?.message?.content || '';
      }
    }
  } catch {
    return fallback;
  }

  const parsed = tryParseJsonFromLlm<RawLlmPlanShape>(rawText);
  if (!parsed || !Array.isArray(parsed.slots) || parsed.slots.length === 0) {
    return fallback;
  }

  const sanitizedSlots: StickerCustomSlotDraft[] = [];
  for (let i = 0; i < count; i += 1) {
    const rawSlot = parsed.slots[i];
    if (rawSlot && typeof rawSlot === 'object') {
      sanitizedSlots.push(
        sanitizeStickerSlotDraft(
          rawSlot as Partial<StickerCustomSlotDraft>,
          i,
          fallback.slots[i % fallback.slots.length]
        )
      );
    } else {
      sanitizedSlots.push(fallback.slots[i % fallback.slots.length]!);
    }
  }

  const title =
    typeof parsed.title === 'string' && parsed.title.trim()
      ? parsed.title.trim().slice(0, 24)
      : fallback.title;
  const subtitle =
    typeof parsed.subtitle === 'string' && parsed.subtitle.trim()
      ? parsed.subtitle.trim().slice(0, 48)
      : fallback.subtitle;

  return {
    title,
    subtitle,
    idea,
    source: 'llm',
    slots: sanitizedSlots,
  };
}

// ============================================================================
// 0-GPU AI Caption Remix ("AI 帮我换梗")
// ============================================================================

interface RawCaptionRemixShape {
  captions?: unknown;
}

const CAPTION_REMIX_POOLS: Array<{ match: RegExp; captions: string[] }> = [
  {
    match: /SMILE_WIDE|HAPPY|大笑|狂喜|开心|微笑|元气|暴富|发财|甜笑/i,
    captions: [
      '笑发财了家人们',
      '直接拿下！',
      '这波我先赢',
      '精神状态拉满',
      '快乐到模糊',
      '格局打开了',
      '今天也是欧皇',
      '好耶原地起飞',
    ],
  },
  {
    match: /WINK|眨眼|放电|比心|俏皮|懂/i,
    captions: [
      '懂的都懂哈',
      '被我拿捏了吧',
      '姐就是女王',
      '小心动警告',
      '信我准没错',
      '安排得明明白白',
      '这一波很丝滑',
      '给你个眼神体会',
    ],
  },
  {
    match: /SURPRISE|STRETCH_FACE|震惊|惊呆|吃瓜|目瞪|卧槽|离谱/i,
    captions: [
      '还有这种操作？',
      '我直接CPU烧干',
      '家人们谁懂啊',
      '真给我整不会了',
      '瞳孔地震中',
      '这瓜保熟吗',
      '惊掉我的下巴',
      '你是懂反转的',
    ],
  },
  {
    match: /CORNERS_DOWN|PUCKER|BLOW|委屈|求饶|撇嘴|鼓腮|傲娇|撒娇|嘟嘴|top-down-puppy/i,
    captions: [
      '已老实求放过',
      '宝宝委屈但说',
      '快哄我三秒钟',
      '我还是个孩子',
      '球球别卷我了',
      '贴贴才能好',
      '哼今晚别想跑',
      '给你看小狗眼',
    ],
  },
  {
    match: /SQUINT|MOUTH_LEFT|MOUTH_RIGHT|偷看|斜眼|观察|吃瓜|peek-corner/i,
    captions: [
      '让我康康是谁',
      '暗中记小本本',
      '细说别吊胃口',
      '在吗看看实力',
      '我倒要听听',
      '你小子不对劲',
      '已开启吃瓜雷达',
      '这事绝对有猫腻',
    ],
  },
  {
    match: /SNARL|DISGUST|PLATYSMA|COMPRESS_FACE|冷笑|警告|生气|抓狂|白眼|避雷|low-angle-boss/i,
    captions: [
      '微笑中带点杀气',
      '别太荒谬了哥',
      '我劝你善良',
      '已读乱回警告',
      '给个面子退下',
      '优雅翻个白眼',
      '气到质壁分离',
      '再说一遍试试',
    ],
  },
  {
    match: /LIPS_ROLL_IN|SUCK|NEUTRAL|淡定|躺平|生无可恋|放空|稳定|tilt-layflat/i,
    captions: [
      '情绪非常稳定',
      '体面人绝不发疯',
      '累了世界毁灭吧',
      '我本地能跑啊',
      '灵魂已离线',
      '随它去吧随便',
      '班味超标预警',
      '主打一个已读不回',
    ],
  },
  {
    match: /TONGUE_CENTER|吐舌|摸鱼|调皮|略/i,
    captions: [
      '略略略气死你',
      '带薪摸鱼冠军',
      '我就不听就不',
      '溜了溜了拜拜',
      '主打一个叛逆',
      '拿我没办法吧',
      '已读乱回大师',
      '主打一个松弛感',
    ],
  },
];

const GENERAL_CAPTION_REMIX_POOL: string[] = [
  '我真的会谢',
  '家人们谁懂啊',
  '已老实求放过',
  '笑发财了',
  '情绪非常稳定',
  '被你拿捏住了',
  '这波直接封神',
  '懂的都懂哈',
  '主打一个松弛',
  '体面人先溜了',
];

function cleanCaptionCandidate(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/^[\d一二三四五]+[.、)\s]+/, '')
    .replace(/^[「『"“'‘]+|[」』"”'’]+$/g, '')
    .trim()
    .slice(0, 12);
}

function buildFallbackCaptions(params: {
  currentCaption?: string;
  moodLabel?: string;
  expressionPreset?: string;
  cameraAngle?: StickerCameraAngleId;
}): string[] {
  const currentNorm = (params.currentCaption || '').trim().toLowerCase();
  const signal = [
    params.expressionPreset || '',
    params.moodLabel || '',
    params.cameraAngle || '',
    params.currentCaption || '',
  ].join(' ');

  const candidates: string[] = [];
  for (const pool of CAPTION_REMIX_POOLS) {
    if (pool.match.test(signal)) {
      candidates.push(...pool.captions);
    }
  }
  candidates.push(...GENERAL_CAPTION_REMIX_POOL);

  const unique: string[] = [];
  const seen = new Set<string>();
  if (currentNorm) seen.add(currentNorm);

  for (const raw of candidates) {
    const clean = cleanCaptionCandidate(raw);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(clean);
    if (unique.length >= 5) break;
  }
  return unique;
}

export async function suggestStickerCaptions(
  params: {
    currentCaption?: string;
    moodLabel?: string;
    expressionPreset?: string;
    cameraAngle?: StickerCameraAngleId;
    personaId?: string;
  },
  deps: GnmLabDeps & { llmCallFn?: (prompt: string) => Promise<string> } = {}
): Promise<{ captions: string[]; source: 'llm' | 'fallback' }> {
  const currentCaption = (params.currentCaption || '').trim();
  const moodLabel = (params.moodLabel || '').trim() || '灵动戏精神态';
  const expressionPreset = (params.expressionPreset || '').trim() || 'HAPPY';
  const cameraSpec = params.cameraAngle
    ? STICKER_CAMERA_ANGLES.find((a) => a.id === params.cameraAngle)
    : undefined;
  const cameraAngleText = cameraSpec
    ? `${cameraSpec.id} (${cameraSpec.label})`
    : params.cameraAngle || 'classic-bust (经典大头半身)';
  const personaContext = resolvePersonaContext(params.personaId, deps);
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const fallbackCaptions = buildFallbackCaptions(params);

  // Dynamically load caption-remix rules from disk overlay (Skill-First)
  const prompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-sticker-caption-remix',
    slots: {
      CURRENT_CAPTION: currentCaption || '（暂无原配文）',
      MOOD_LABEL: moodLabel,
      EXPRESSION_PRESET: expressionPreset,
      CAMERA_ANGLE: cameraAngleText,
      PERSONA_CONTEXT: personaContext,
    },
    overlayDir,
  });

  let rawText = '';
  try {
    if (deps.llmCallFn) {
      rawText = await deps.llmCallFn(prompt);
    } else {
      const settings: ProviderSettings = (deps.getSettingsFn ?? getEffectiveSettings)();
      const channel = resolveActiveLlmChannel(settings);
      if (!channel) {
        return { captions: fallbackCaptions, source: 'fallback' };
      }
      const { client } = createOpenAiSdkClient(settings);
      try {
        const resp = await client.chat.completions.create({
          model: channel.modelName,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.95,
          max_tokens: 400,
          response_format: { type: 'json_object' },
        });
        rawText = resp.choices?.[0]?.message?.content || '';
      } catch {
        const resp = await client.chat.completions.create({
          model: channel.modelName,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.95,
          max_tokens: 400,
        });
        rawText = resp.choices?.[0]?.message?.content || '';
      }
    }
  } catch {
    return { captions: fallbackCaptions, source: 'fallback' };
  }

  const parsed = tryParseJsonFromLlm<RawCaptionRemixShape>(rawText);
  if (!parsed || !Array.isArray(parsed.captions) || parsed.captions.length === 0) {
    return { captions: fallbackCaptions, source: 'fallback' };
  }

  const seen = new Set<string>();
  if (currentCaption) seen.add(currentCaption.toLowerCase());
  const out: string[] = [];

  for (const item of parsed.captions) {
    const clean = cleanCaptionCandidate(item);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 5) break;
  }

  if (out.length === 0) {
    return { captions: fallbackCaptions, source: 'fallback' };
  }

  // Top up to 5 if LLM returned fewer than 5 unique valid items
  for (const fb of fallbackCaptions) {
    if (out.length >= 5) break;
    const key = fb.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(fb);
    }
  }

  return { captions: out, source: 'llm' };
}

// ============================================================================
// 0-GPU Batch Pack Caption Theme Rewrite ("一键全套换梗")
// ============================================================================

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
  toneGuide: string;
}

export const STICKER_CAPTION_REWRITE_THEMES: StickerCaptionRewriteThemeMeta[] = [
  {
    id: 'cantonese',
    label: '粤语港风',
    badge: '港味梗',
    desc: '唔该晒/搞掂/真系笑死/顶唔顺，地道大湾区群聊味',
    toneGuide: '使用地道粤语口语和港风群聊词（如：唔该晒、搞掂啦、真系笑死、顶唔顺、咪搞我、食瓜先、好正呀、收工啦），短促上头不生硬。',
  },
  {
    id: 'sichuan',
    label: '川渝辣梗',
    badge: '巴适得板',
    desc: '要得/莫挨老子/巴适/安逸惨咯，川渝幽默自带语音',
    toneGuide: '使用地道川渝方言梗（如：要得没问题、巴适得板、莫挨老子、安逸惨咯、锤子哦、瓜娃子、整起整起、乖得很），鲜活爽辣。',
  },
  {
    id: 'unhinged-00s',
    label: '00后发疯',
    badge: '抽象文学',
    desc: '尊嘟假嘟/CPU烧干/已读乱回/汗流浃背，纯血网感抽象',
    toneGuide: '使用小红书/抖音/B站最火 00 后抽象与发疯文学（如：尊嘟假嘟、CPU干烧了、汗流浃背了、已读乱回、谁懂啊家人、硬控三秒、精神很美丽、已老实），反差爆棚。',
  },
  {
    id: 'office-snark',
    label: '职场阴阳',
    badge: '体面反击',
    desc: '好的收到/微笑面对/这锅我不背/下班免谈，高级打工人嘴替',
    toneGuide: '使用职场高级体面阴阳与反内卷语录（如：收到好的呢、微笑中带杀气、这锅我不背、明天再对齐、班味超标了、下班免谈哈、体面人先溜、情绪很稳定），礼貌又犀利。',
  },
  {
    id: 'sweet-coquette',
    label: '软萌撒娇',
    badge: '甜妹暴击',
    desc: '贴贴抱抱/委屈巴巴/哄哄人家嘛/比心心，甜蜜融化专用',
    toneGuide: '使用软萌甜宠撒娇语气（如：贴贴抱抱嘛、委屈巴巴哦、快哄哄人家、比个小心心、最喜欢你啦、乖乖听话哟、偷偷想你呀、晚安好梦呢），可爱治愈。',
  },
  {
    id: 'custom',
    label: '自定义口吻',
    badge: '自由定制',
    desc: '输入任意人设、方言或圈层黑话，整套一键改词',
    toneGuide: '严格按照用户给出的自定义口吻、方言或人设风格重写整套贴纸配文，保持 2~8 字短促有梗。',
  },
];

const VALID_REWRITE_THEME_IDS = new Set<StickerCaptionRewriteThemeId>(
  STICKER_CAPTION_REWRITE_THEMES.map((t) => t.id)
);

export function normalizeStickerCaptionRewriteThemeId(
  input?: unknown
): StickerCaptionRewriteThemeId {
  if (typeof input === 'string' && VALID_REWRITE_THEME_IDS.has(input as StickerCaptionRewriteThemeId)) {
    return input as StickerCaptionRewriteThemeId;
  }
  return 'unhinged-00s';
}

const REWRITE_THEME_FALLBACK_POOLS: Record<
  Exclude<StickerCaptionRewriteThemeId, 'custom'>,
  {
    happy: string[];
    sad: string[];
    shock: string[];
    angry: string[];
    sneaky: string[];
    sweet: string[];
    general: string[];
  }
> = {
  cantonese: {
    happy: ['搞掂晒啦！', '好正呀喂', '笑死我咩', '收工大吉', '劲抽到爆'],
    sad: ['顶唔顺啦', '放过我啦喂', '好委屈呀', '救命啊大佬', '真系麻麻地'],
    shock: ['咪玩啦喂！', '真系假架？', '吓死宝宝', '有冇搞错啊', '痴线架咩'],
    angry: ['咪搞我啊', '收声啦喂', '嬲死我啦', '你咪郁啊', '真系激死'],
    sneaky: ['食瓜第一线', '偷偷望下你', '暗中睇实你', '懂嘅都懂啦', '细声讲我知'],
    sweet: ['唔该晒靓仔', '锡返一啖', '贴贴好唔好', '挂住你啦', '乖乖听话啦'],
    general: ['冇问题啦', '收到唔该', '饮杯奶茶先', '得闲饮茶', '行先一步', '今日好掂', '慢慢来啦', '算罢啦喂'],
  },
  sichuan: {
    happy: ['巴适得板！', '安逸惨咯', '笑拉豁咯', '雄起雄起', '要得太安逸'],
    sad: ['遭不住咯', '莫整我嘛', '好委屈哦', '求放过嘛', '心头苦得很'],
    shock: ['啥子情况？', '真的假的哦', '吓我一跳', '瓜娃子些', '搞啥子名堂'],
    angry: ['莫挨老子', '锤子哦你', '气鼓鼓咯', '你娃等起', '少来这套哦'],
    sneaky: ['暗中瞅一眼', '快摆哈龙门阵', '瓜保熟不', '你小子不老实', '看哈热闹'],
    sweet: ['乖得很嘛', '贴贴嘛宝', '哄哈人家嘛', '给你比心心', '最乖就是你'],
    general: ['要得没问题', '搞快点嘛', '整杯奶茶', '下班冲鸭', '问题不大嘛', '先溜一步', '莫慌莫慌', '稳起稳起'],
  },
  'unhinged-00s': {
    happy: ['笑发财了家人们', '直接封神！', '精神很美丽', '好耶原地起飞', '硬控我三秒'],
    sad: ['已老实求放过', '汗流浃背了', '已读不回中', '脆皮打工人', '碎成二维码'],
    shock: ['尊嘟假嘟？', 'CPU干烧了', '瞳孔地震！', '还有这种操作', '真给我整不会'],
    angry: ['气到质壁分离', '优雅翻白眼', '已读乱回警告', '别太荒谬哥', '微笑带杀气'],
    sneaky: ['让我康康是谁', '细说别吊胃口', '吃瓜雷达启动', '暗中记小本', '懂的都懂哈'],
    sweet: ['贴贴续命啦', '被你拿捏住了', '心动暴击！', '快哄我三秒', '宝宝委屈说'],
    general: ['主打一个松弛', '情绪非常稳定', '体面人先溜', '我真的会谢', '绝绝子冲鸭', '这波我先赢', '灵魂已离线', '随它去吧'],
  },
  'office-snark': {
    happy: ['下班狂喜！', '一次过审啦', '早C续命成功', '这波稳拿捏', '效率拉满哦'],
    sad: ['班味超标了', '求别改需求', '已老实干活', '电量仅剩1%', '先深呼吸下'],
    shock: ['又加需求？', '今晚要上线？', '这锅也给我', '真的假的啊', '容我消化下'],
    angry: ['这锅我不背', '微笑警告中', '下班免谈哈', '礼貌性拒绝', '我劝你善良'],
    sneaky: ['带薪摸鱼中', '老板来了没', '暗中观察群', '明天再对齐', '先已读不回'],
    sweet: ['收到好的呢', '辛苦宝子啦', '拼杯奶茶呀', '搭子真靠谱', '谢谢老板！'],
    general: ['情绪非常稳定', '体面人不发疯', '按流程走哈', '我本地能跑', '先拉个会？', '准点下班跑', '问题不大哦', '懂的都懂呢'],
  },
  'sweet-coquette': {
    happy: ['开心到转圈~', '最喜欢你啦', '甜度超标啦', '好耶抱抱你', '今天超开心'],
    sad: ['委屈巴巴嘛', '快哄哄人家', '要贴贴才好', '人家还是宝宝', '球球别凶我'],
    shock: ['哇塞好惊喜', '真的吗好耶', '眼睛亮晶晶', '太可爱了吧', '惊到小手手'],
    angry: ['哼！不理你', '罚你买奶茶', '气成小河豚', '快认错啦哼', '不许看别人'],
    sneaky: ['偷偷看一眼', '在干嘛呀宝', '悄悄想你啦', '被我抓到咯', '小眼神锁定'],
    sweet: ['贴贴求抱抱', '比个小心心', '摸摸头乖乖', '晚安好梦呢', '给你发射爱心'],
    general: ['乖乖听话哟', '一起喝奶茶', '想你一整天', '全宇宙最甜', '小跑来见你', '给你小心心', '永远贴贴呀', '萌混过关~'],
  },
};

function pickFallbackBucketKey(moodLabel?: string, expressionPreset?: string, caption?: string): keyof typeof REWRITE_THEME_FALLBACK_POOLS['cantonese'] {
  const sig = `${expressionPreset || ''} ${moodLabel || ''} ${caption || ''}`;
  if (/SMILE_WIDE|HAPPY|大笑|狂喜|开心|微笑|发财|干杯|加油|元气/i.test(sig)) return 'happy';
  if (/CORNERS_DOWN|SUCK|LIPS_ROLL_IN|委屈|求饶|放过|累|哭|老实|躺平/i.test(sig)) return 'sad';
  if (/SURPRISE|STRETCH_FACE|震惊|惊呆|真的假|卧槽|离谱/i.test(sig)) return 'shock';
  if (/SNARL|DISGUST|PLATYSMA|COMPRESS_FACE|生气|怒|警告|避雷|甩锅|绝交|气死|白眼/i.test(sig)) return 'angry';
  if (/SQUINT|MOUTH_LEFT|MOUTH_RIGHT|偷看|斜眼|观察|吃瓜|摸鱼|老板/i.test(sig)) return 'sneaky';
  if (/PUCKER|WINK|BLOW|贴贴|抱抱|比心|撒娇|哄|摸头|晚安|奶茶/i.test(sig)) return 'sweet';
  return 'general';
}

interface RawPackRewriteShape {
  items?: unknown;
}

export async function rewritePackStickerCaptions(
  params: {
    themeId: StickerCaptionRewriteThemeId;
    customTone?: string;
    items: Array<{
      id: string;
      caption: string;
      moodLabel?: string;
      expressionPreset?: string;
    }>;
    personaContext?: string;
    personaId?: string;
    settings?: ProviderSettings;
    overlayDir?: string;
  },
  deps: GnmLabDeps & { llmCallFn?: (prompt: string) => Promise<string> } = {}
): Promise<{
  items: Array<{ id: string; caption: string }>;
  themeId: StickerCaptionRewriteThemeId;
  themeLabel: string;
  source: 'llm' | 'fallback';
}> {
  const themeId = normalizeStickerCaptionRewriteThemeId(params.themeId);
  const themeMeta =
    STICKER_CAPTION_REWRITE_THEMES.find((t) => t.id === themeId) ||
    STICKER_CAPTION_REWRITE_THEMES[2]!;
  const customTone = (params.customTone || '').trim().slice(0, 80);
  const themeLabel =
    themeId === 'custom' && customTone
      ? `自定义·${customTone.slice(0, 12)}`
      : themeMeta.label;
  const overlayDir = params.overlayDir || deps.overlayDir || OVERLAYS_DIR;
  const personaContext =
    (params.personaContext || '').trim() || resolvePersonaContext(params.personaId, deps);

  // Build deterministic mood-aware fallback rewrite so it ALWAYS succeeds offline/in tests
  const poolKey: Exclude<StickerCaptionRewriteThemeId, 'custom'> =
    themeId === 'custom' ? 'unhinged-00s' : themeId;
  const themePool = REWRITE_THEME_FALLBACK_POOLS[poolKey];
  const usedFallback = new Set<string>();
  const customPrefix =
    themeId === 'custom' && customTone
      ? customTone.replace(/[，。！？、,.!?\s]/g, '').slice(0, 2)
      : '';

  const fallbackItems = params.items.map((item) => {
    const bucket = pickFallbackBucketKey(item.moodLabel, item.expressionPreset, item.caption);
    const candidates = [...themePool[bucket], ...themePool.general, ...GENERAL_CAPTION_REMIX_POOL];
    const origNorm = item.caption.trim().toLowerCase();
    let chosen = '';
    for (const c of candidates) {
      const clean = cleanCaptionCandidate(c);
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (key === origNorm || usedFallback.has(key)) continue;
      chosen = clean;
      usedFallback.add(key);
      break;
    }
    if (!chosen) {
      chosen = cleanCaptionCandidate(
        customPrefix ? `${customPrefix}·${item.caption}` : `${item.caption}!`
      );
    }
    return { id: item.id, caption: chosen };
  });

  // Dynamically load rewrite template from disk overlay (Skill-First)
  const prompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-sticker-pack-caption-rewrite',
    slots: {
      THEME_LABEL: themeLabel,
      THEME_GUIDE: themeMeta.toneGuide,
      CUSTOM_TONE: customTone || '（无额外要求，按目标主题发挥即可）',
      PERSONA_CONTEXT: personaContext,
      ITEM_COUNT: String(params.items.length),
      ITEMS_JSON: JSON.stringify(
        params.items.map((it) => ({
          id: it.id,
          caption: it.caption,
          moodLabel: it.moodLabel || '',
          expressionPreset: it.expressionPreset || '',
        })),
        null,
        2
      ),
    },
    overlayDir,
  });

  let rawText = '';
  try {
    if (deps.llmCallFn) {
      rawText = await deps.llmCallFn(prompt);
    } else {
      const settings: ProviderSettings =
        params.settings ?? (deps.getSettingsFn ?? getEffectiveSettings)();
      const channel = resolveActiveLlmChannel(settings);
      if (!channel) {
        return { items: fallbackItems, themeId, themeLabel, source: 'fallback' };
      }
      const { client } = createOpenAiSdkClient(settings);
      try {
        const resp = await client.chat.completions.create({
          model: channel.modelName,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.9,
          max_tokens: 1200,
          response_format: { type: 'json_object' },
        });
        rawText = resp.choices?.[0]?.message?.content || '';
      } catch {
        const resp = await client.chat.completions.create({
          model: channel.modelName,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.9,
          max_tokens: 1200,
        });
        rawText = resp.choices?.[0]?.message?.content || '';
      }
    }
  } catch {
    return { items: fallbackItems, themeId, themeLabel, source: 'fallback' };
  }

  const parsed = tryParseJsonFromLlm<RawPackRewriteShape>(rawText);
  if (!parsed || !Array.isArray(parsed.items) || parsed.items.length === 0) {
    return { items: fallbackItems, themeId, themeLabel, source: 'fallback' };
  }

  const byId = new Map<string, string>();
  for (const entry of parsed.items) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as { id?: unknown; caption?: unknown };
    const id = typeof rec.id === 'string' ? rec.id.trim() : '';
    const cap = cleanCaptionCandidate(rec.caption);
    if (id && cap) {
      byId.set(id, cap);
    }
  }

  if (byId.size === 0) {
    return { items: fallbackItems, themeId, themeLabel, source: 'fallback' };
  }

  const merged = params.items.map((orig, idx) => ({
    id: orig.id,
    caption: byId.get(orig.id) || fallbackItems[idx]!.caption,
  }));

  return { items: merged, themeId, themeLabel, source: 'llm' };
}
