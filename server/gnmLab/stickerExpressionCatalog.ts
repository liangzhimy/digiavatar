import type { StickerDecalId } from './stickerComposer.js';

// ============================================================================
// Sticker Factory Iter4 — Deep Module: 8 Camera Angles + 32 Expression Catalog
// - 8 distinct camera framing perspectives (cinematic-mix vs classic-headshot)
// - 32 curated vivid expressions across 6 social categories, covering all 21 GNM presets
// - Full 3D head pose + eye gaze (eyeYawDeg / eyePitchDeg) + hand gesture & prop metadata
// ============================================================================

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

export interface StickerCameraAngleSpec {
  id: StickerCameraAngleId;
  label: string;
  shortLabel: string;
  badge: string;
  desc: string;
  defaultYawDeg: number;
  defaultPitchDeg: number;
  defaultRollDeg: number;
  cameraNote: string;
}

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

export interface StickerExpressionPresetSpec {
  id: string;
  category: StickerExpressionCategory;
  label: string;
  defaultCaption: string;
  moodLabel: string;
  exprDesc: string;
  expressionPreset: string;
  expressionIntensity: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  eyeYawDeg: number;
  eyePitchDeg: number;
  cameraAngle: StickerCameraAngleId;
  gestureLabel: string;
  gestureProp: string;
  decal: StickerDecalId;
}

export const STICKER_EXPRESSION_CATEGORY_LABELS: Record<StickerExpressionCategory, string> = {
  happy: '开心狂喜',
  plead: '撒娇求饶',
  gossip: '吃瓜震惊',
  angry: '暴躁怼人',
  slacking: '摆烂摸鱼',
  social: '社交互动',
};

export interface StickerExpressionPresetPublic {
  id: string;
  category: StickerExpressionCategory;
  categoryLabel: string;
  label: string;
  defaultCaption: string;
  moodLabel: string;
  exprDesc: string;
  expressionPreset: string;
  expressionIntensity: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  eyeYawDeg: number;
  eyePitchDeg: number;
  cameraAngle: StickerCameraAngleId;
  cameraAngleLabel: string;
  gestureLabel: string;
  gestureProp: string;
  decal: StickerDecalId;
}

export const STICKER_CAMERA_ANGLES: readonly StickerCameraAngleSpec[] = [
  {
    id: 'classic-bust',
    label: '经典大头半身',
    shortLabel: '大头半身',
    badge: '经典',
    desc: '稳妥居中大头半身特写，面部情绪与五官辨识度拉满',
    defaultYawDeg: 0,
    defaultPitchDeg: 0,
    defaultRollDeg: 0,
    cameraNote:
      'Clean centered head-and-shoulders close-up with balanced studio framing and generous white margin around hair and shoulders',
  },
  {
    id: 'wide-05x',
    label: '0.5x 广角贴脸',
    shortLabel: '0.5x广角',
    badge: '戏精',
    desc: '0.5x 超广角前倾贴脸透视，搞笑张力与夸张冲击感拉满',
    defaultYawDeg: -10,
    defaultPitchDeg: -6,
    defaultRollDeg: 6,
    cameraNote:
      'Playful 0.5x ultra-wide-angle lens close-up leaning eagerly forward toward the camera with fun slight foreshortening perspective and lively comedic presence',
  },
  {
    id: 'top-down-puppy',
    label: '高机位俯拍仰望',
    shortLabel: '俯拍仰望',
    badge: '委屈萌',
    desc: '镜头高位俯拍、主角抬头眨巴狗狗眼，求饶撒娇一秒心软',
    defaultYawDeg: -12,
    defaultPitchDeg: 18,
    defaultRollDeg: -8,
    cameraNote:
      'High-angle camera looking down at the subject who gazes upward with big expressive puppy eyes, cute foreshortened head perspective',
  },
  {
    id: 'low-angle-boss',
    label: '低机位大佬俯视',
    shortLabel: '大佬俯视',
    badge: '霸气',
    desc: '低机位仰拍、下巴微抬冷酷下睨，轻松拿捏全场大佬气场',
    defaultYawDeg: 22,
    defaultPitchDeg: -18,
    defaultRollDeg: -4,
    cameraNote:
      'Dramatic low-angle camera looking upward at the subject peering down coolly with confident boss energy and stylish authority',
  },
  {
    id: 'peek-corner',
    label: '角落探头偷看',
    shortLabel: '探头偷看',
    badge: '吃瓜',
    desc: '3/4 侧身探出小脑袋配斜眼视线，暗中观察吃瓜专属构图',
    defaultYawDeg: 38,
    defaultPitchDeg: 6,
    defaultRollDeg: -10,
    cameraNote:
      'Playful peeking-in composition from a 3/4 side-turn angle as if poking head out curiously from behind a corner with sly side-eye gaze',
  },
  {
    id: 'tilt-layflat',
    label: '22° 歪头躺平',
    shortLabel: '22°歪头',
    badge: '松弛感',
    desc: '22° 夸张歪头慵懒构图，摆烂摸鱼与俏皮撒娇双杀',
    defaultYawDeg: -14,
    defaultPitchDeg: 4,
    defaultRollDeg: 22,
    cameraNote:
      'Dramatic exaggerated 22-degree sideways head tilt lounging lazily with carefree vibe and expressive angled framing',
  },
  {
    id: 'hand-gesture',
    label: '手势互动半身',
    shortLabel: '手势互动',
    badge: '强戏感',
    desc: '胸上互动构图留足空间，比心/捂嘴/扶额/点赞手势清晰入镜',
    defaultYawDeg: -16,
    defaultPitchDeg: 0,
    defaultRollDeg: 5,
    cameraNote:
      'Upper-body chest-up framing with generous room to clearly show expressive hands and gestures near the face or chin without blocking the eyes',
  },
  {
    id: 'prop-vibe',
    label: '道具戏精半身',
    shortLabel: '手持道具',
    badge: '氛围王',
    desc: '胸上半身自然手持冰美式/西瓜/红包等网感小道具，故事感翻倍',
    defaultYawDeg: 16,
    defaultPitchDeg: -2,
    defaultRollDeg: -5,
    cameraNote:
      'Lively upper-body chest-up framing with clear room to naturally hold a charming handheld social-media sticker prop near chest or face',
  },
];

const CAMERA_ANGLE_MAP = new Map<StickerCameraAngleId, StickerCameraAngleSpec>(
  STICKER_CAMERA_ANGLES.map((spec) => [spec.id, spec])
);

export const STICKER_EXPRESSION_CATALOG: readonly StickerExpressionPresetSpec[] = [
  // ==================== 1. HAPPY (6) ====================
  {
    id: 'happy-ecstatic-laugh',
    category: 'happy',
    label: '仰头狂喜',
    defaultCaption: '下班狂喜！',
    moodLabel: '仰头大笑',
    exprDesc: 'ecstatic wide open-mouth joyful laugh with crinkled happy eyes',
    expressionPreset: 'SMILE_WIDE',
    expressionIntensity: 1.15,
    yawDeg: -22,
    pitchDeg: -16,
    rollDeg: 8,
    eyeYawDeg: 0,
    eyePitchDeg: -8,
    cameraAngle: 'hand-gesture',
    gestureLabel: '双手高举欢呼',
    gestureProp: 'both hands raised cheerfully in enthusiastic victory peace signs beside shoulders',
    decal: 'fire',
  },
  {
    id: 'happy-finger-heart',
    category: 'happy',
    label: '比心放电',
    defaultCaption: '比心爱你~',
    moodLabel: '甜美比心',
    exprDesc: 'flirty bright left-eye wink with sweet radiant smile',
    expressionPreset: 'WINK_LEFT',
    expressionIntensity: 1.05,
    yawDeg: -20,
    pitchDeg: 4,
    rollDeg: -9,
    eyeYawDeg: 12,
    eyePitchDeg: -4,
    cameraAngle: 'hand-gesture',
    gestureLabel: '手指比心',
    gestureProp: 'both hands raised near chest making a crisp cute Korean finger heart gesture',
    decal: 'heart',
  },
  {
    id: 'happy-double-thumbs',
    category: 'happy',
    label: '双手爆赞',
    defaultCaption: '太绝了爆赞',
    moodLabel: '狂热安利',
    exprDesc: 'super enthusiastic radiant wide smile beaming with approval',
    expressionPreset: 'SMILE_WIDE',
    expressionIntensity: 1.05,
    yawDeg: 14,
    pitchDeg: -8,
    rollDeg: 5,
    eyeYawDeg: -8,
    eyePitchDeg: -2,
    cameraAngle: 'hand-gesture',
    gestureLabel: '双手大拇指点赞',
    gestureProp: 'giving two enthusiastic thumbs up near chest with lively joyful energy',
    decal: 'fire',
  },
  {
    id: 'happy-lucky-envelope',
    category: 'happy',
    label: '暴富接财',
    defaultCaption: '恭喜发财！',
    moodLabel: '喜庆暴富',
    exprDesc: 'joyful festive wide beaming smile full of good-fortune excitement',
    expressionPreset: 'SMILE_WIDE',
    expressionIntensity: 1.1,
    yawDeg: -12,
    pitchDeg: -6,
    rollDeg: 6,
    eyeYawDeg: 4,
    eyePitchDeg: -4,
    cameraAngle: 'prop-vibe',
    gestureLabel: '手持吉祥红包',
    gestureProp: 'holding a festive red and gold lucky envelope happily near chest',
    decal: 'clover',
  },
  {
    id: 'happy-cheek-v',
    category: 'happy',
    label: '歪头剪刀手',
    defaultCaption: '元气满满~',
    moodLabel: '元气眨眼',
    exprDesc: 'lively playful right-eye wink with sunlit cheerful grin',
    expressionPreset: 'WINK_RIGHT',
    expressionIntensity: 1.0,
    yawDeg: 18,
    pitchDeg: 2,
    rollDeg: -20,
    eyeYawDeg: -10,
    eyePitchDeg: -2,
    cameraAngle: 'tilt-layflat',
    gestureLabel: '脸颊比耶剪刀手',
    gestureProp: 'peace sign V gesture held playfully by cheek with cheerful head tilt',
    decal: 'sparkle',
  },
  {
    id: 'happy-giggle-cover',
    category: 'happy',
    label: '捂嘴偷笑',
    defaultCaption: '笑发财了',
    moodLabel: '窃喜偷笑',
    exprDesc: 'cheeky amused crinkled-eye giggle glancing sideways slyly',
    expressionPreset: 'HAPPY',
    expressionIntensity: 1.0,
    yawDeg: 26,
    pitchDeg: 6,
    rollDeg: 8,
    eyeYawDeg: -18,
    eyePitchDeg: -4,
    cameraAngle: 'hand-gesture',
    gestureLabel: '单手捂嘴偷笑',
    gestureProp: 'one hand lightly covering mouth while giggling cheekily with sparkling eyes',
    decal: 'music',
  },

  // ==================== 2. PLEAD (6) ====================
  {
    id: 'plead-puppy-beg',
    category: 'plead',
    label: '狗狗眼求放过',
    defaultCaption: '已老实 求放过',
    moodLabel: '委屈求饶',
    exprDesc: 'helpless adorable pouty puppy-dog eyes gazing upward pleadingly',
    expressionPreset: 'CORNERS_DOWN',
    expressionIntensity: 1.05,
    yawDeg: -12,
    pitchDeg: 20,
    rollDeg: -10,
    eyeYawDeg: 8,
    eyePitchDeg: -18,
    cameraAngle: 'top-down-puppy',
    gestureLabel: '双手合十求饶',
    gestureProp: 'hands clasped politely together under chin begging adorably',
    decal: 'sweat',
  },
  {
    id: 'plead-pout-hug',
    category: 'plead',
    label: '委屈巴巴',
    defaultCaption: '委屈巴巴',
    moodLabel: '可怜撇嘴',
    exprDesc: 'cute downturned pouty lips and glistening big pleading eyes looking up',
    expressionPreset: 'CORNERS_DOWN',
    expressionIntensity: 1.0,
    yawDeg: 16,
    pitchDeg: 18,
    rollDeg: 12,
    eyeYawDeg: -10,
    eyePitchDeg: -16,
    cameraAngle: 'top-down-puppy',
    gestureLabel: '委屈对食指',
    gestureProp: 'two index fingers shyly poking together near chin in a cute timid gesture',
    decal: 'sweat',
  },
  {
    id: 'plead-kissy-pucker',
    category: 'plead',
    label: '广角贴贴',
    defaultCaption: '贴贴求抱抱',
    moodLabel: '嘟嘴亲亲',
    exprDesc: 'adorable playful puckered kissy lips leaning closer toward lens',
    expressionPreset: 'PUCKER',
    expressionIntensity: 1.05,
    yawDeg: -16,
    pitchDeg: 6,
    rollDeg: 10,
    eyeYawDeg: 10,
    eyePitchDeg: -4,
    cameraAngle: 'wide-05x',
    gestureLabel: '双手托脸贴近',
    gestureProp: 'cupping both cheeks playfully while leaning close to the camera',
    decal: 'heart',
  },
  {
    id: 'plead-sulky-puff',
    category: 'plead',
    label: '鼓腮傲娇',
    defaultCaption: '哼！快哄我',
    moodLabel: '鼓嘴生闷气',
    exprDesc: 'cute puffed-out cheeks sulky huffy expression glancing sideways',
    expressionPreset: 'BLOW',
    expressionIntensity: 1.05,
    yawDeg: -28,
    pitchDeg: 8,
    rollDeg: -18,
    eyeYawDeg: 22,
    eyePitchDeg: -6,
    cameraAngle: 'tilt-layflat',
    gestureLabel: '傲娇抱臂',
    gestureProp: 'arms crossed cutely in playful sulky protest waiting to be coaxed',
    decal: 'anger',
  },
  {
    id: 'plead-shy-peek',
    category: 'plead',
    label: '探头偷看你',
    defaultCaption: '偷看你一眼',
    moodLabel: '害羞暗恋',
    exprDesc: 'shy warm fond side-glance smile with soft rosy cheeks',
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.9,
    yawDeg: 36,
    pitchDeg: 8,
    rollDeg: 9,
    eyeYawDeg: -24,
    eyePitchDeg: -6,
    cameraAngle: 'peek-corner',
    gestureLabel: '指尖轻扶脸侧',
    gestureProp: 'fingers gently peeking near cheek while sneaking an affectionate side glance',
    decal: 'heart',
  },
  {
    id: 'plead-tease-tongue',
    category: 'plead',
    label: '歪头略略略',
    defaultCaption: '略略略~',
    moodLabel: '调皮吐舌',
    exprDesc: 'cheeky playful teasing grin with cute slight tongue peek',
    expressionPreset: 'TONGUE_CENTER',
    expressionIntensity: 1.0,
    yawDeg: 22,
    pitchDeg: 4,
    rollDeg: 21,
    eyeYawDeg: -14,
    eyePitchDeg: -4,
    cameraAngle: 'tilt-layflat',
    gestureLabel: '轻点脸颊吐舌',
    gestureProp: 'one fingertip playfully tapping cheek while sticking tongue out cheekily',
    decal: 'music',
  },

  // ==================== 3. GOSSIP (6) ====================
  {
    id: 'gossip-watermelon',
    category: 'gossip',
    label: '端瓜吃瓜',
    defaultCaption: '吃瓜第一线',
    moodLabel: '看戏吃瓜',
    exprDesc: 'amused eager squinting gossip bystander gaze full of curiosity',
    expressionPreset: 'SQUINT',
    expressionIntensity: 1.0,
    yawDeg: 28,
    pitchDeg: 4,
    rollDeg: -6,
    eyeYawDeg: -22,
    eyePitchDeg: -2,
    cameraAngle: 'prop-vibe',
    gestureLabel: '手持红瓤西瓜',
    gestureProp: 'holding a fresh slice of red watermelon near mouth like a classic gossip bystander',
    decal: 'question',
  },
  {
    id: 'gossip-peek-spy',
    category: 'gossip',
    label: '探头暗中观察',
    defaultCaption: '暗中观察',
    moodLabel: '斜眼偷瞄',
    exprDesc: 'sly suspicious squinting side-eye glance watching closely from afar',
    expressionPreset: 'SQUINT',
    expressionIntensity: 1.0,
    yawDeg: 42,
    pitchDeg: 6,
    rollDeg: -10,
    eyeYawDeg: -25,
    eyePitchDeg: -4,
    cameraAngle: 'peek-corner',
    gestureLabel: '探头暗中盯梢',
    gestureProp: 'one hand poised playfully at edge of frame as if peeking around a corner',
    decal: 'question',
  },
  {
    id: 'gossip-shock-wide',
    category: 'gossip',
    label: '0.5x 广角震惊',
    defaultCaption: '震惊！真的假的',
    moodLabel: '挑眉惊呆',
    exprDesc: 'wide-eyed dramatic shocked disbelief leaning straight toward camera',
    expressionPreset: 'SURPRISE',
    expressionIntensity: 1.1,
    yawDeg: -8,
    pitchDeg: -4,
    rollDeg: -6,
    eyeYawDeg: 4,
    eyePitchDeg: 2,
    cameraAngle: 'wide-05x',
    gestureLabel: '双手惊慌悬停',
    gestureProp: 'both hands hovering startled near face in exaggerated comedic shock',
    decal: 'question',
  },
  {
    id: 'gossip-jaw-drop',
    category: 'gossip',
    label: '惊掉下巴',
    defaultCaption: '惊呆了家人们',
    moodLabel: '张嘴震惊',
    exprDesc: 'exaggerated jaw-dropped amazed wide-eyed gasp expression',
    expressionPreset: 'STRETCH_FACE',
    expressionIntensity: 1.0,
    yawDeg: 14,
    pitchDeg: -8,
    rollDeg: 8,
    eyeYawDeg: -6,
    eyePitchDeg: 4,
    cameraAngle: 'wide-05x',
    gestureLabel: '双手捧脸惊呼',
    gestureProp: 'both palms pressed dramatically to cheeks in classic jaw-dropped disbelief',
    decal: 'fire',
  },
  {
    id: 'gossip-whisper-tea',
    category: 'gossip',
    label: '凑近说悄悄话',
    defaultCaption: '细说展开讲讲',
    moodLabel: '神秘八卦',
    exprDesc: 'conspiratorial eager pursed funnel-lip whisper expression leaning in',
    expressionPreset: 'FUNNELER',
    expressionIntensity: 0.95,
    yawDeg: -32,
    pitchDeg: 6,
    rollDeg: -8,
    eyeYawDeg: 22,
    eyePitchDeg: -4,
    cameraAngle: 'hand-gesture',
    gestureLabel: '单手挡嘴说八卦',
    gestureProp: 'one hand cupped beside mouth whispering juicy gossip conspiratorially',
    decal: 'sparkle',
  },
  {
    id: 'gossip-sly-smirk',
    category: 'gossip',
    label: '歪嘴懂的都懂',
    defaultCaption: '懂的都懂~',
    moodLabel: '意味深长',
    exprDesc: 'knowing mischievous asymmetrical side-mouth smirk with sharp side-eye',
    expressionPreset: 'MOUTH_RIGHT',
    expressionIntensity: 1.0,
    yawDeg: -36,
    pitchDeg: 4,
    rollDeg: 7,
    eyeYawDeg: 24,
    eyePitchDeg: -2,
    cameraAngle: 'peek-corner',
    gestureLabel: '轻点鼻尖暗示',
    gestureProp: 'one fingertip playfully tapping side of nose with knowing mischievous energy',
    decal: 'sparkle',
  },

  // ==================== 4. ANGRY (5) ====================
  {
    id: 'angry-boss-glare',
    category: 'angry',
    label: '大佬微笑警告',
    defaultCaption: '微笑警告',
    moodLabel: '霸气冷笑',
    exprDesc: 'fierce dangerous raised-lip boss smirk peering coolly downward',
    expressionPreset: 'SNARL',
    expressionIntensity: 1.0,
    yawDeg: 24,
    pitchDeg: -18,
    rollDeg: -5,
    eyeYawDeg: -18,
    eyePitchDeg: 14,
    cameraAngle: 'low-angle-boss',
    gestureLabel: '大佬冷酷下睨',
    gestureProp: 'poised confident posture with one finger raised lightly in a cool boss warning',
    decal: 'anger',
  },
  {
    id: 'angry-eye-roll',
    category: 'angry',
    label: '优雅翻白眼',
    defaultCaption: '别太离谱',
    moodLabel: '嫌弃翻白眼',
    exprDesc: 'dramatic unimpressed wrinkled-nose disgust with eyes rolling upward',
    expressionPreset: 'DISGUST',
    expressionIntensity: 1.0,
    yawDeg: -22,
    pitchDeg: -12,
    rollDeg: 6,
    eyeYawDeg: 14,
    eyePitchDeg: -20,
    cameraAngle: 'low-angle-boss',
    gestureLabel: '冷漠摆手嫌弃',
    gestureProp: 'dismissive flick of one hand brushing off absurd nonsense',
    decal: 'anger',
  },
  {
    id: 'angry-cringe-avoid',
    category: 'angry',
    label: '皱眉打叉避雷',
    defaultCaption: '快逃！避雷',
    moodLabel: '疯狂避雷',
    exprDesc: 'scrunched-face dramatic cringe expression squinting tightly in warning',
    expressionPreset: 'COMPRESS_FACE',
    expressionIntensity: 1.0,
    yawDeg: 26,
    pitchDeg: 4,
    rollDeg: -9,
    eyeYawDeg: -16,
    eyePitchDeg: 4,
    cameraAngle: 'hand-gesture',
    gestureLabel: '双手比叉避雷',
    gestureProp: 'crossing both hands in a clear bold X stop sign gesture near chest',
    decal: 'anger',
  },
  {
    id: 'angry-sarcastic-side',
    category: 'angry',
    label: '斜眼嫌弃就这',
    defaultCaption: '就这？',
    moodLabel: '冷漠斜视',
    exprDesc: 'skeptical unimpressed mouth-left grimace with biting side-eye',
    expressionPreset: 'MOUTH_LEFT',
    expressionIntensity: 1.0,
    yawDeg: 34,
    pitchDeg: -8,
    rollDeg: -7,
    eyeYawDeg: -24,
    eyePitchDeg: 6,
    cameraAngle: 'peek-corner',
    gestureLabel: '叉腰斜眼质疑',
    gestureProp: 'indignant posture with one hand on hip giving a sharp side-eye look',
    decal: 'anger',
  },
  {
    id: 'angry-rage-tension',
    category: 'angry',
    label: '抓狂咬牙切齿',
    defaultCaption: '气到质壁分离',
    moodLabel: '抓狂崩坏',
    exprDesc: 'hilariously intense clenched-jaw strained neck rage comedy face',
    expressionPreset: 'PLATYSMA',
    expressionIntensity: 1.05,
    yawDeg: -10,
    pitchDeg: 8,
    rollDeg: -8,
    eyeYawDeg: 6,
    eyePitchDeg: -8,
    cameraAngle: 'wide-05x',
    gestureLabel: '双拳握紧抓狂',
    gestureProp: 'two tight comical fists raised near chin shaking in dramatic frustration',
    decal: 'fire',
  },

  // ==================== 5. SLACKING (5) ====================
  {
    id: 'slacking-iced-coffee',
    category: 'slacking',
    label: '冰美式续命',
    defaultCaption: '早C续命',
    moodLabel: '礼貌打工笑',
    exprDesc: 'polite composed mildly caffeinated office smile with steady eyes',
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.9,
    yawDeg: 12,
    pitchDeg: 2,
    rollDeg: 5,
    eyeYawDeg: -6,
    eyePitchDeg: 0,
    cameraAngle: 'prop-vibe',
    gestureLabel: '手握冰美式咖啡',
    gestureProp: 'holding an iced coffee cup with straw tiredly yet politely near chest',
    decal: 'sparkle',
  },
  {
    id: 'slacking-facepalm',
    category: 'slacking',
    label: '痛苦扶额稳定',
    defaultCaption: '精神很稳定',
    moodLabel: '扶额无语',
    exprDesc: 'deadpan exasperated rolled-in lips barely keeping polite composure',
    expressionPreset: 'LIPS_ROLL_IN',
    expressionIntensity: 1.0,
    yawDeg: -14,
    pitchDeg: 12,
    rollDeg: -9,
    eyeYawDeg: 8,
    eyePitchDeg: -6,
    cameraAngle: 'hand-gesture',
    gestureLabel: '单手痛苦扶额',
    gestureProp: 'dramatic one-hand facepalm resting over forehead while leaving eyes visible',
    decal: 'sweat',
  },
  {
    id: 'slacking-layflat-chin',
    category: 'slacking',
    label: '托腮歪头躺平',
    defaultCaption: '累了毁灭吧',
    moodLabel: '咸鱼躺平',
    exprDesc: 'hilariously hollowed-cheek bored resigned sighing face lounging lazily',
    expressionPreset: 'SUCK',
    expressionIntensity: 0.95,
    yawDeg: 18,
    pitchDeg: 6,
    rollDeg: 23,
    eyeYawDeg: -16,
    eyePitchDeg: 8,
    cameraAngle: 'tilt-layflat',
    gestureLabel: '单手慵懒托腮',
    gestureProp: 'resting chin lazily in open palm with carefree exhausted expression',
    decal: 'sweat',
  },
  {
    id: 'slacking-deadpan-calm',
    category: 'slacking',
    label: '体面人假笑',
    defaultCaption: '体面人',
    moodLabel: '绝对冷静',
    exprDesc: 'rigidly calm unbothered deadpan polite neutral gaze',
    expressionPreset: 'NEUTRAL',
    expressionIntensity: 0.75,
    yawDeg: 0,
    pitchDeg: 4,
    rollDeg: 0,
    eyeYawDeg: 0,
    eyePitchDeg: -4,
    cameraAngle: 'classic-bust',
    gestureLabel: '端庄体面坐姿',
    gestureProp: 'composed poised shoulders maintaining hilarious overly polite dignity',
    decal: 'sweat',
  },
  {
    id: 'slacking-blank-stare',
    category: 'slacking',
    label: '灵魂出窍摆烂',
    defaultCaption: '已读乱回',
    moodLabel: '放空摆烂',
    exprDesc: 'vacant hilarious pursed-lip spaced-out stare looking off into space',
    expressionPreset: 'LIPS_ROLL_IN',
    expressionIntensity: 0.95,
    yawDeg: -24,
    pitchDeg: 10,
    rollDeg: -22,
    eyeYawDeg: 18,
    eyePitchDeg: -14,
    cameraAngle: 'tilt-layflat',
    gestureLabel: '歪头放空举杯',
    gestureProp: 'holding a ceramic office mug limply while tilting head in hilarious zoning-out trance',
    decal: 'sweat',
  },

  // ==================== 6. SOCIAL (4) ====================
  {
    id: 'social-wave-hi',
    category: 'social',
    label: '热情招手打招呼',
    defaultCaption: '欢迎宝子',
    moodLabel: '甜美迎客',
    exprDesc: 'warm radiant welcoming smile with bright inviting eyes',
    expressionPreset: 'HAPPY',
    expressionIntensity: 1.0,
    yawDeg: -14,
    pitchDeg: -2,
    rollDeg: 6,
    eyeYawDeg: 8,
    eyePitchDeg: 0,
    cameraAngle: 'hand-gesture',
    gestureLabel: '热情挥手问好',
    gestureProp: 'waving one open hand cheerfully beside shoulder in a warm hello',
    decal: 'sparkle',
  },
  {
    id: 'social-ok-gotit',
    category: 'social',
    label: 'OK 收到比手势',
    defaultCaption: '好的收到~',
    moodLabel: '干脆利落',
    exprDesc: 'snappy cooperative left-eye wink with bright friendly smile',
    expressionPreset: 'WINK_LEFT',
    expressionIntensity: 1.0,
    yawDeg: -20,
    pitchDeg: 2,
    rollDeg: -7,
    eyeYawDeg: 12,
    eyePitchDeg: -2,
    cameraAngle: 'hand-gesture',
    gestureLabel: '比出 OK 手势',
    gestureProp: 'making a crisp playful OK hand sign near cheek with confident smile',
    decal: 'sparkle',
  },
  {
    id: 'social-cool-boss',
    category: 'social',
    label: '高冷大佬拿捏',
    defaultCaption: '高冷拿捏',
    moodLabel: '全场拿捏',
    exprDesc: 'cool aloof chic editorial gaze looking down confidently',
    expressionPreset: 'NEUTRAL',
    expressionIntensity: 0.7,
    yawDeg: 32,
    pitchDeg: -16,
    rollDeg: -4,
    eyeYawDeg: -22,
    eyePitchDeg: 12,
    cameraAngle: 'low-angle-boss',
    gestureLabel: '手扶墨镜大佬范',
    gestureProp: 'coolly holding sleek dark sunglasses perched slightly down on nose bridge',
    decal: 'sparkle',
  },
  {
    id: 'social-bye-wave',
    category: 'social',
    label: '探头先溜拜拜',
    defaultCaption: '先溜了拜拜',
    moodLabel: '俏皮开溜',
    exprDesc: 'cheeky cheerful sneaking-away grin with playful slight tongue peek',
    expressionPreset: 'TONGUE_CENTER',
    expressionIntensity: 0.95,
    yawDeg: -40,
    pitchDeg: -4,
    rollDeg: 12,
    eyeYawDeg: 24,
    eyePitchDeg: -4,
    cameraAngle: 'peek-corner',
    gestureLabel: '挥手道别开溜',
    gestureProp: 'waving goodbye cheerfully while leaning sideways as if sneaking out early',
    decal: 'music',
  },
];

const EXPRESSION_PRESET_MAP = new Map<string, StickerExpressionPresetSpec>(
  STICKER_EXPRESSION_CATALOG.map((preset) => [preset.id, preset])
);

export function normalizeCameraAngleId(
  id?: unknown,
  fallback: StickerCameraAngleId = 'classic-bust'
): StickerCameraAngleId {
  if (typeof id === 'string') {
    const clean = id.trim() as StickerCameraAngleId;
    if (CAMERA_ANGLE_MAP.has(clean)) {
      return clean;
    }
  }
  return fallback;
}

export function normalizeStickerAngleMode(input?: unknown): StickerAngleMode {
  return input === 'classic-headshot' ? 'classic-headshot' : 'cinematic-mix';
}

export function getCameraAngleSpec(id?: string): StickerCameraAngleSpec {
  const normalized = normalizeCameraAngleId(id, 'classic-bust');
  return CAMERA_ANGLE_MAP.get(normalized) ?? STICKER_CAMERA_ANGLES[0]!;
}

export function getExpressionPresetById(id?: string): StickerExpressionPresetSpec | undefined {
  if (!id || typeof id !== 'string') return undefined;
  return EXPRESSION_PRESET_MAP.get(id.trim());
}

export function listPublicCameraAngles(): StickerCameraAnglePublic[] {
  return STICKER_CAMERA_ANGLES.map(({ cameraNote: _note, ...pub }) => ({ ...pub }));
}

export function listPublicExpressionPresets(): StickerExpressionPresetPublic[] {
  return STICKER_EXPRESSION_CATALOG.map((preset) => ({
    ...preset,
    categoryLabel: STICKER_EXPRESSION_CATEGORY_LABELS[preset.category],
    cameraAngleLabel: getCameraAngleSpec(preset.cameraAngle).label,
  }));
}

export function buildCameraAndGestureSlots(
  slot: { cameraAngle?: StickerCameraAngleId; gestureProp?: string },
  angleMode: StickerAngleMode = 'cinematic-mix'
): { cameraNote: string; gestureNote: string } {
  const mode = normalizeStickerAngleMode(angleMode);
  if (mode === 'classic-headshot') {
    return {
      cameraNote: getCameraAngleSpec('classic-bust').cameraNote,
      gestureNote:
        'Clean relaxed shoulders with no hands or props obscuring the chin or cheeks, keeping full attention on the crisp facial micro-expression',
    };
  }
  const angleSpec = getCameraAngleSpec(slot.cameraAngle);
  const cleanGesture = (slot.gestureProp || '').trim();
  const gestureNote =
    cleanGesture ||
    'Natural expressive upper-body posture matching the facial mood, keeping the eyes and facial features completely clear and unobstructed';
  return {
    cameraNote: angleSpec.cameraNote,
    gestureNote,
  };
}
