import React, { useEffect, useMemo, useState } from 'react';
import type {
  StickerCameraAngleId,
  StickerCameraAnglePublic,
  StickerDecalId,
  StickerExpressionCategory,
  StickerExpressionPresetPublic,
} from '../types/gnmLab.js';

export const EXPRESSION_CATEGORY_TABS: Array<{
  id: 'all' | StickerExpressionCategory;
  emoji: string;
  label: string;
}> = [
  { id: 'all', emoji: '🎭', label: '全部' },
  { id: 'happy', emoji: '😂', label: '开心狂喜' },
  { id: 'plead', emoji: '🥺', label: '委屈求饶' },
  { id: 'gossip', emoji: '🍉', label: '吃瓜震惊' },
  { id: 'angry', emoji: '🔥', label: '生气发疯' },
  { id: 'slacking', emoji: '🫠', label: '摆烂摸鱼' },
  { id: 'social', emoji: '💘', label: '社交宠粉' },
];

export const QUICK_GESTURE_PROP_CHIPS: string[] = [
  '双手比心',
  '捧珍珠奶茶',
  '扶额无语',
  '举红色大红包',
  '竖大拇指点赞',
];

export const FALLBACK_CAMERA_ANGLES: StickerCameraAnglePublic[] = [
  {
    id: 'classic-bust',
    label: '经典大头',
    shortLabel: '经典大头',
    badge: '经典大头',
    desc: '经典正面/微侧半身构图，五官清晰耐看',
    defaultYawDeg: 0,
    defaultPitchDeg: 0,
    defaultRollDeg: 0,
  },
  {
    id: 'wide-05x',
    label: '0.5x 广角贴脸',
    shortLabel: '0.5x 贴脸',
    badge: '0.5x贴脸',
    desc: '超广角微畸变怼脸拍，搞笑张力拉满',
    defaultYawDeg: -6,
    defaultPitchDeg: -4,
    defaultRollDeg: -5,
  },
  {
    id: 'top-down-puppy',
    label: '高机位俯拍',
    shortLabel: '高机位俯拍',
    badge: '高机位俯拍',
    desc: '高机位俯视仰望狗狗眼，委屈撒娇必杀技',
    defaultYawDeg: 4,
    defaultPitchDeg: 18,
    defaultRollDeg: 6,
  },
  {
    id: 'low-angle-boss',
    label: '大佬低仰拍',
    shortLabel: '大佬仰拍',
    badge: '大佬仰拍',
    desc: '低机位仰拍微俯视镜头，霸气气场拉满',
    defaultYawDeg: -10,
    defaultPitchDeg: -16,
    defaultRollDeg: -3,
  },
  {
    id: 'peek-corner',
    label: '角落探头',
    shortLabel: '角落探头',
    badge: '角落探头',
    desc: '从画面边缘斜探半张脸，暗中观察吃瓜',
    defaultYawDeg: 22,
    defaultPitchDeg: 4,
    defaultRollDeg: 12,
  },
  {
    id: 'tilt-layflat',
    label: '22° 歪头躺平',
    shortLabel: '歪头躺平',
    badge: '歪头躺平',
    desc: '22° 大幅度歪头放空，摆烂松弛感拉满',
    defaultYawDeg: 8,
    defaultPitchDeg: 6,
    defaultRollDeg: 22,
  },
  {
    id: 'hand-gesture',
    label: '手势互动',
    shortLabel: '手势互动',
    badge: '手势互动',
    desc: '配合比心/合十/扶额/点赞等手势生动入戏',
    defaultYawDeg: -8,
    defaultPitchDeg: -2,
    defaultRollDeg: -4,
  },
  {
    id: 'prop-vibe',
    label: '道具戏精',
    shortLabel: '道具戏精',
    badge: '道具戏精',
    desc: '自带奶茶/红包/瓜子/墨镜等氛围道具',
    defaultYawDeg: 10,
    defaultPitchDeg: -4,
    defaultRollDeg: 4,
  },
];

export const FALLBACK_EXPRESSION_PRESETS: StickerExpressionPresetPublic[] = [
  // 😂 happy (6)
  {
    id: 'happy-offwork',
    category: 'happy',
    categoryLabel: '开心狂喜',
    label: '狂喜大笑',
    defaultCaption: '下班狂喜！',
    moodLabel: '狂喜大笑',
    expressionPreset: 'SMILE_WIDE',
    expressionIntensity: 1.0,
    yawDeg: -6,
    pitchDeg: -6,
    rollDeg: -5,
    eyeYawDeg: 0,
    eyePitchDeg: 0,
    cameraAngle: 'wide-05x',
    exprDesc: 'ecstatic wide-mouth laugh leaning toward a playful 0.5x wide lens',
    decal: 'sparkle',
  },
  {
    id: 'happy-money',
    category: 'happy',
    categoryLabel: '开心狂喜',
    label: '暴富发财',
    defaultCaption: '笑发财了',
    moodLabel: '暴富发财',
    expressionPreset: 'SMILE_WIDE',
    expressionIntensity: 0.95,
    yawDeg: 10,
    pitchDeg: -4,
    rollDeg: 4,
    eyeYawDeg: -4,
    eyePitchDeg: 0,
    cameraAngle: 'prop-vibe',
    gestureProp: '举着红色大红包',
    exprDesc: 'beaming joyful smile excitedly holding a festive red envelope',
    decal: 'clover',
  },
  {
    id: 'happy-cheer',
    category: 'happy',
    categoryLabel: '开心狂喜',
    label: '比耶欢呼',
    defaultCaption: '开心到起飞',
    moodLabel: '比耶欢呼',
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.95,
    yawDeg: -8,
    pitchDeg: -2,
    rollDeg: -6,
    eyeYawDeg: 4,
    eyePitchDeg: 0,
    cameraAngle: 'hand-gesture',
    gestureProp: '双手举高比耶',
    exprDesc: 'radiant energetic smile flashing cheerful double peace signs',
    decal: 'sparkle',
  },
  {
    id: 'happy-wink',
    category: 'happy',
    categoryLabel: '开心狂喜',
    label: '俏皮眨眼',
    defaultCaption: '轻松拿下~',
    moodLabel: '俏皮眨眼',
    expressionPreset: 'WINK_LEFT',
    expressionIntensity: 0.95,
    yawDeg: 12,
    pitchDeg: -2,
    rollDeg: 6,
    eyeYawDeg: -6,
    eyePitchDeg: 0,
    cameraAngle: 'classic-bust',
    exprDesc: 'playful left wink with a bright mischievous confident grin',
    decal: 'sparkle',
  },
  {
    id: 'happy-sunglasses',
    category: 'happy',
    categoryLabel: '开心狂喜',
    label: '得意墨镜',
    defaultCaption: '姐就是女王',
    moodLabel: '得意墨镜',
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.85,
    yawDeg: -10,
    pitchDeg: -15,
    rollDeg: -3,
    eyeYawDeg: 6,
    eyePitchDeg: 6,
    cameraAngle: 'low-angle-boss',
    gestureProp: '单手推酷炫墨镜',
    exprDesc: 'smug cool smirk adjusting sleek sunglasses from a dramatic low boss angle',
    decal: 'fire',
  },
  {
    id: 'happy-vibing',
    category: 'happy',
    categoryLabel: '开心狂喜',
    label: '快乐哼歌',
    defaultCaption: '主打一个快乐',
    moodLabel: '快乐哼歌',
    expressionPreset: 'SMILE_WIDE',
    expressionIntensity: 0.9,
    yawDeg: 8,
    pitchDeg: 4,
    rollDeg: 20,
    eyeYawDeg: -4,
    eyePitchDeg: -2,
    cameraAngle: 'tilt-layflat',
    exprDesc: 'carefree tilted head cheerful grin vibing to upbeat music',
    decal: 'music',
  },

  // 🥺 plead (5)
  {
    id: 'plead-puppy',
    category: 'plead',
    categoryLabel: '委屈求饶',
    label: '委屈狗狗眼',
    defaultCaption: '委屈巴巴',
    moodLabel: '委屈巴巴',
    expressionPreset: 'CORNERS_DOWN',
    expressionIntensity: 0.95,
    yawDeg: 4,
    pitchDeg: 18,
    rollDeg: 6,
    eyeYawDeg: 0,
    eyePitchDeg: -12,
    cameraAngle: 'top-down-puppy',
    exprDesc: 'pouty downturned lips looking up with glistening puppy-dog eyes from high angle',
    decal: 'sweat',
  },
  {
    id: 'plead-beg',
    category: 'plead',
    categoryLabel: '委屈求饶',
    label: '合十求放过',
    defaultCaption: '已老实 求放过',
    moodLabel: '已老实求饶',
    expressionPreset: 'LIPS_ROLL_IN',
    expressionIntensity: 0.9,
    yawDeg: -6,
    pitchDeg: 10,
    rollDeg: -5,
    eyeYawDeg: 4,
    eyePitchDeg: -8,
    cameraAngle: 'hand-gesture',
    gestureProp: '双手合十虔诚求饶',
    exprDesc: 'awkwardly pressed lips with hands pressed together pleading for mercy',
    decal: 'sweat',
  },
  {
    id: 'plead-pout',
    category: 'plead',
    categoryLabel: '委屈求饶',
    label: '嘟嘴求哄',
    defaultCaption: '哼！哄我',
    moodLabel: '嘟嘴求哄',
    expressionPreset: 'PUCKER',
    expressionIntensity: 0.95,
    yawDeg: -8,
    pitchDeg: 16,
    rollDeg: -8,
    eyeYawDeg: 6,
    eyePitchDeg: -10,
    cameraAngle: 'top-down-puppy',
    exprDesc: 'cute sulky puckered lips looking up sideways wanting comfort',
    decal: 'heart',
  },
  {
    id: 'plead-broken',
    category: 'plead',
    categoryLabel: '委屈求饶',
    label: '破防泪目',
    defaultCaption: '谁懂啊破防了',
    moodLabel: '破防泪目',
    expressionPreset: 'CORNERS_DOWN',
    expressionIntensity: 1.0,
    yawDeg: 0,
    pitchDeg: 4,
    rollDeg: -4,
    eyeYawDeg: 0,
    eyePitchDeg: -4,
    cameraAngle: 'wide-05x',
    exprDesc: 'dramatically tragic wide-angle close-up teary pouty face',
    decal: 'sweat',
  },
  {
    id: 'plead-shy-peek',
    category: 'plead',
    categoryLabel: '委屈求饶',
    label: '弱弱探头',
    defaultCaption: '在吗弱弱问',
    moodLabel: '弱弱探头',
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.7,
    yawDeg: 22,
    pitchDeg: 4,
    rollDeg: 12,
    eyeYawDeg: -12,
    eyePitchDeg: -4,
    cameraAngle: 'peek-corner',
    exprDesc: 'shy cautious half-face peeking from the side edge with timid hopeful eyes',
    decal: 'question',
  },

  // 🍉 gossip (6)
  {
    id: 'gossip-shock',
    category: 'gossip',
    categoryLabel: '吃瓜震惊',
    label: '瞳孔地震',
    defaultCaption: '惊呆了家人们',
    moodLabel: '震惊瞳孔地震',
    expressionPreset: 'SURPRISE',
    expressionIntensity: 1.0,
    yawDeg: -4,
    pitchDeg: -4,
    rollDeg: -6,
    eyeYawDeg: 0,
    eyePitchDeg: 0,
    cameraAngle: 'wide-05x',
    exprDesc: 'jaw-dropped ultra-wide-angle shocked stare with huge amazed eyes',
    decal: 'question',
  },
  {
    id: 'gossip-peek',
    category: 'gossip',
    categoryLabel: '吃瓜震惊',
    label: '暗中观察',
    defaultCaption: '暗中观察',
    moodLabel: '暗中观察',
    expressionPreset: 'SQUINT',
    expressionIntensity: 0.95,
    yawDeg: 24,
    pitchDeg: 4,
    rollDeg: 12,
    eyeYawDeg: -14,
    eyePitchDeg: 0,
    cameraAngle: 'peek-corner',
    exprDesc: 'sly narrowed squinting eyes peeking mischievously from corner edge',
    decal: 'question',
  },
  {
    id: 'gossip-melon',
    category: 'gossip',
    categoryLabel: '吃瓜震惊',
    label: '嗑瓜吃瓜',
    defaultCaption: '快展开说说',
    moodLabel: '前排吃瓜',
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.85,
    yawDeg: 10,
    pitchDeg: -2,
    rollDeg: 4,
    eyeYawDeg: -6,
    eyePitchDeg: 0,
    cameraAngle: 'prop-vibe',
    gestureProp: '捧着西瓜片吃瓜',
    exprDesc: 'eager curious grin holding a slice of watermelon ready for juicy gossip',
    decal: 'sparkle',
  },
  {
    id: 'gossip-phone',
    category: 'gossip',
    categoryLabel: '吃瓜震惊',
    label: '老人看手机',
    defaultCaption: '就这？离谱',
    moodLabel: '离谱皱眉',
    expressionPreset: 'SQUINT',
    expressionIntensity: 0.95,
    yawDeg: -10,
    pitchDeg: -16,
    rollDeg: -4,
    eyeYawDeg: 6,
    eyePitchDeg: 10,
    cameraAngle: 'low-angle-boss',
    gestureProp: '眯眼举手机细看',
    exprDesc: 'confused squinting gaze peering down at a phone from a funny low angle',
    decal: 'question',
  },
  {
    id: 'gossip-huh',
    category: 'gossip',
    categoryLabel: '吃瓜震惊',
    label: '满头问号',
    defaultCaption: '啊？真的假的',
    moodLabel: '满头问号',
    expressionPreset: 'SURPRISE',
    expressionIntensity: 0.85,
    yawDeg: 8,
    pitchDeg: 6,
    rollDeg: 22,
    eyeYawDeg: -4,
    eyePitchDeg: -4,
    cameraAngle: 'tilt-layflat',
    exprDesc: 'deeply bewildered 22-degree head tilt with raised eyebrows and parted lips',
    decal: 'question',
  },
  {
    id: 'gossip-whisper',
    category: 'gossip',
    categoryLabel: '吃瓜震惊',
    label: '捂嘴八卦',
    defaultCaption: '细品一下',
    moodLabel: '捂嘴八卦',
    expressionPreset: 'SQUINT',
    expressionIntensity: 0.85,
    yawDeg: -12,
    pitchDeg: 2,
    rollDeg: -6,
    eyeYawDeg: 8,
    eyePitchDeg: 0,
    cameraAngle: 'hand-gesture',
    gestureProp: '单手遮嘴说悄悄话',
    exprDesc: 'conspiratorial sly smirk cupping hand near mouth whispering secret tea',
    decal: 'sparkle',
  },

  // 🔥 angry (5)
  {
    id: 'angry-snarl',
    category: 'angry',
    categoryLabel: '生气发疯',
    label: '霸气怒怼',
    defaultCaption: '别太离谱',
    moodLabel: '霸气怒怼',
    expressionPreset: 'SNARL',
    expressionIntensity: 0.95,
    yawDeg: -10,
    pitchDeg: -16,
    rollDeg: -3,
    eyeYawDeg: 6,
    eyePitchDeg: 6,
    cameraAngle: 'low-angle-boss',
    exprDesc: 'fierce bossy snarl glaring down from an intimidating low camera angle',
    decal: 'anger',
  },
  {
    id: 'angry-puff',
    category: 'angry',
    categoryLabel: '生气发疯',
    label: '气成河豚',
    defaultCaption: '气成河豚！',
    moodLabel: '鼓腮生气',
    expressionPreset: 'BLOW',
    expressionIntensity: 1.0,
    yawDeg: 4,
    pitchDeg: -2,
    rollDeg: 5,
    eyeYawDeg: -4,
    eyePitchDeg: 0,
    cameraAngle: 'wide-05x',
    exprDesc: 'dramatically puffed-out cheeks cute angry huff in funny 0.5x close-up',
    decal: 'anger',
  },
  {
    id: 'angry-cringe',
    category: 'angry',
    categoryLabel: '生气发疯',
    label: '嫌弃避雷',
    defaultCaption: '快逃！避雷',
    moodLabel: '嫌弃避雷',
    expressionPreset: 'DISGUST',
    expressionIntensity: 0.95,
    yawDeg: 14,
    pitchDeg: -4,
    rollDeg: 4,
    eyeYawDeg: -10,
    eyePitchDeg: 0,
    cameraAngle: 'classic-bust',
    gestureProp: '摆手拒绝避雷',
    exprDesc: 'wrinkled nose dramatic disgust side-eye waving hand away',
    decal: 'anger',
  },
  {
    id: 'angry-facepalm',
    category: 'angry',
    categoryLabel: '生气发疯',
    label: '扶额无语',
    defaultCaption: '我人麻了',
    moodLabel: '扶额无语',
    expressionPreset: 'DISGUST',
    expressionIntensity: 0.85,
    yawDeg: -8,
    pitchDeg: 6,
    rollDeg: -6,
    eyeYawDeg: 4,
    eyePitchDeg: 4,
    cameraAngle: 'hand-gesture',
    gestureProp: '单手扶额无语叹气',
    exprDesc: 'exasperated facepalm holding forehead with done-with-it eyes',
    decal: 'sweat',
  },
  {
    id: 'angry-unhinged',
    category: 'angry',
    categoryLabel: '生气发疯',
    label: '优雅发疯',
    defaultCaption: '原地起飞！',
    moodLabel: '优雅发疯',
    expressionPreset: 'SNARL',
    expressionIntensity: 1.0,
    yawDeg: -6,
    pitchDeg: -6,
    rollDeg: -10,
    eyeYawDeg: 0,
    eyePitchDeg: -4,
    cameraAngle: 'wide-05x',
    exprDesc: 'chaotic unhinged comic rage wide-lens face bursting with dramatic energy',
    decal: 'fire',
  },

  // 🫠 slacking (5)
  {
    id: 'slack-layflat',
    category: 'slacking',
    categoryLabel: '摆烂摸鱼',
    label: '歪头躺平',
    defaultCaption: '毁灭吧累了',
    moodLabel: '歪头躺平',
    expressionPreset: 'LIPS_ROLL_IN',
    expressionIntensity: 0.85,
    yawDeg: 8,
    pitchDeg: 6,
    rollDeg: 22,
    eyeYawDeg: -4,
    eyePitchDeg: 4,
    cameraAngle: 'tilt-layflat',
    exprDesc: 'exhausted 22-degree limp head tilt with blank deadpan surrender expression',
    decal: 'sweat',
  },
  {
    id: 'slack-milktea',
    category: 'slacking',
    categoryLabel: '摆烂摸鱼',
    label: '摸鱼奶茶',
    defaultCaption: '摸鱼中勿扰',
    moodLabel: '摸鱼喝奶茶',
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.8,
    yawDeg: 10,
    pitchDeg: -2,
    rollDeg: 5,
    eyeYawDeg: -6,
    eyePitchDeg: 0,
    cameraAngle: 'prop-vibe',
    gestureProp: '捧着珍珠奶茶吸管喝',
    exprDesc: 'cozy unbothered expression happily sipping iced bubble tea while slacking',
    decal: 'music',
  },
  {
    id: 'slack-boss-watch',
    category: 'slacking',
    categoryLabel: '摆烂摸鱼',
    label: '偷看老板',
    defaultCaption: '老板在看吗',
    moodLabel: '偷看老板',
    expressionPreset: 'SQUINT',
    expressionIntensity: 0.9,
    yawDeg: 22,
    pitchDeg: 4,
    rollDeg: 10,
    eyeYawDeg: -14,
    eyePitchDeg: -4,
    cameraAngle: 'peek-corner',
    exprDesc: 'nervous sneaky corner-peek checking if the boss is watching',
    decal: 'sweat',
  },
  {
    id: 'slack-coffee',
    category: 'slacking',
    categoryLabel: '摆烂摸鱼',
    label: '续命美式',
    defaultCaption: '精神状态美丽',
    moodLabel: '冰美式续命',
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.75,
    yawDeg: -8,
    pitchDeg: 2,
    rollDeg: -4,
    eyeYawDeg: 0,
    eyePitchDeg: 0,
    cameraAngle: 'prop-vibe',
    gestureProp: '手举冰美式咖啡续命',
    exprDesc: 'politely unhinged smile holding up an iced americano coffee for survival',
    decal: 'sparkle',
  },
  {
    id: 'slack-offline',
    category: 'slacking',
    categoryLabel: '摆烂摸鱼',
    label: '灵魂出窍',
    defaultCaption: '精神已离线',
    moodLabel: '灵魂出窍',
    expressionPreset: 'LIPS_ROLL_IN',
    expressionIntensity: 0.75,
    yawDeg: -10,
    pitchDeg: 8,
    rollDeg: -22,
    eyeYawDeg: 8,
    eyePitchDeg: -8,
    cameraAngle: 'tilt-layflat',
    exprDesc: 'zoned-out distant stare tilted sideways as if soul has left the body',
    decal: 'question',
  },

  // 💘 social (5)
  {
    id: 'social-heart',
    category: 'social',
    categoryLabel: '社交宠粉',
    label: '双手比心',
    defaultCaption: '比心给你',
    moodLabel: '双手比心',
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.95,
    yawDeg: -6,
    pitchDeg: -2,
    rollDeg: -4,
    eyeYawDeg: 0,
    eyePitchDeg: 0,
    cameraAngle: 'hand-gesture',
    gestureProp: '双手在脸颊旁比心',
    exprDesc: 'sweet affectionate smile framing cheeks with cute heart hands',
    decal: 'heart',
  },
  {
    id: 'social-thumb',
    category: 'social',
    categoryLabel: '社交宠粉',
    label: '强推点赞',
    defaultCaption: '真心强推！',
    moodLabel: '强推点赞',
    expressionPreset: 'SMILE_WIDE',
    expressionIntensity: 0.95,
    yawDeg: 8,
    pitchDeg: -4,
    rollDeg: 4,
    eyeYawDeg: -4,
    eyePitchDeg: 0,
    cameraAngle: 'hand-gesture',
    gestureProp: '竖起大拇指点赞',
    exprDesc: 'enthusiastic genuine grin giving an energetic thumbs-up approval',
    decal: 'fire',
  },
  {
    id: 'social-kiss',
    category: 'social',
    categoryLabel: '社交宠粉',
    label: '飞吻宠粉',
    defaultCaption: '爱你么么哒',
    moodLabel: '飞吻宠粉',
    expressionPreset: 'PUCKER',
    expressionIntensity: 0.95,
    yawDeg: 10,
    pitchDeg: 2,
    rollDeg: 6,
    eyeYawDeg: -4,
    eyePitchDeg: 0,
    cameraAngle: 'hand-gesture',
    gestureProp: '单手送出飞吻',
    exprDesc: 'charming playful kissy lips blowing a sweet air kiss toward camera',
    decal: 'heart',
  },
  {
    id: 'social-ok',
    category: 'social',
    categoryLabel: '社交宠粉',
    label: '收到安排',
    defaultCaption: '收到马上办',
    moodLabel: '收到 OK',
    expressionPreset: 'WINK_LEFT',
    expressionIntensity: 0.9,
    yawDeg: -8,
    pitchDeg: -2,
    rollDeg: -4,
    eyeYawDeg: 4,
    eyePitchDeg: 0,
    cameraAngle: 'hand-gesture',
    gestureProp: '比出 OK 手势',
    exprDesc: 'reliable cheerful wink flashing a crisp OK hand sign',
    decal: 'sparkle',
  },
  {
    id: 'social-tongue',
    category: 'social',
    categoryLabel: '社交宠粉',
    label: '调皮吐舌',
    defaultCaption: '略略略不听',
    moodLabel: '调皮吐舌',
    expressionPreset: 'TONGUE_CENTER',
    expressionIntensity: 0.95,
    yawDeg: 6,
    pitchDeg: -4,
    rollDeg: 8,
    eyeYawDeg: -4,
    eyePitchDeg: 0,
    cameraAngle: 'wide-05x',
    exprDesc: 'cheeky playful tongue-out grin leaning into 0.5x close-up camera',
    decal: 'music',
  },
];

export function resolveCameraAngles(
  remote?: StickerCameraAnglePublic[]
): StickerCameraAnglePublic[] {
  return remote && remote.length > 0 ? remote : FALLBACK_CAMERA_ANGLES;
}

export function resolveExpressionPresets(
  remote?: StickerExpressionPresetPublic[]
): StickerExpressionPresetPublic[] {
  return remote && remote.length > 0 ? remote : FALLBACK_EXPRESSION_PRESETS;
}

export function getCameraAngleBadge(
  angleId?: StickerCameraAngleId,
  angles?: StickerCameraAnglePublic[],
  fallbackLabel?: string
): string {
  if (fallbackLabel) return fallbackLabel;
  if (!angleId) return '';
  const list = resolveCameraAngles(angles);
  const found = list.find((a) => a.id === angleId);
  return found?.badge || found?.shortLabel || '';
}

export interface StickerPickerSelectionItem {
  presetId: string;
  caption: string;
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
  gestureProp?: string;
  decal: StickerDecalId;
}

export function presetToSelectionItem(
  preset: StickerExpressionPresetPublic
): StickerPickerSelectionItem {
  return {
    presetId: preset.id,
    caption: preset.defaultCaption,
    moodLabel: preset.moodLabel,
    exprDesc: preset.exprDesc,
    expressionPreset: preset.expressionPreset,
    expressionIntensity: preset.expressionIntensity,
    yawDeg: preset.yawDeg,
    pitchDeg: preset.pitchDeg,
    rollDeg: preset.rollDeg,
    eyeYawDeg: preset.eyeYawDeg,
    eyePitchDeg: preset.eyePitchDeg,
    cameraAngle: preset.cameraAngle,
    gestureProp: preset.gestureProp,
    decal: preset.decal,
  };
}

export interface StickerExpressionPickerModalProps {
  open: boolean;
  mode: 'append' | 'mix-pick';
  expressions?: StickerExpressionPresetPublic[];
  cameraAngles?: StickerCameraAnglePublic[];
  currentPackCount?: number;
  initialSlots?: StickerPickerSelectionItem[];
  targetCount?: 4 | 8 | 12;
  submitting?: boolean;
  isOnline?: boolean;
  onClose: () => void;
  onConfirm: (
    items: StickerPickerSelectionItem[],
    chosenCount?: 4 | 8 | 12
  ) => void | Promise<void>;
}

export const StickerExpressionPickerModal: React.FC<StickerExpressionPickerModalProps> = ({
  open,
  mode,
  expressions,
  cameraAngles,
  currentPackCount = 0,
  initialSlots,
  targetCount = 4,
  submitting = false,
  isOnline = true,
  onClose,
  onConfirm,
}) => {
  const catalogExpressions = useMemo(
    () => resolveExpressionPresets(expressions),
    [expressions]
  );
  const catalogAngles = useMemo(
    () => resolveCameraAngles(cameraAngles),
    [cameraAngles]
  );

  const [categoryFilter, setCategoryFilter] = useState<'all' | StickerExpressionCategory>('all');
  const [angleFilter, setAngleFilter] = useState<'all' | StickerCameraAngleId>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [desiredMixCount, setDesiredMixCount] = useState<4 | 8 | 12>(targetCount);
  const [selectedItems, setSelectedItems] = useState<StickerPickerSelectionItem[]>([]);

  const remainingAppendCap = Math.max(0, 16 - currentPackCount);
  const maxSelectable =
    mode === 'append' ? Math.min(4, remainingAppendCap) : desiredMixCount;

  useEffect(() => {
    if (!open) return;
    setCategoryFilter('all');
    setAngleFilter('all');
    setSearchQuery('');
    if (mode === 'mix-pick') {
      const nextTarget =
        initialSlots && (initialSlots.length === 4 || initialSlots.length === 8 || initialSlots.length === 12)
          ? (initialSlots.length as 4 | 8 | 12)
          : targetCount;
      setDesiredMixCount(nextTarget);
      setSelectedItems(initialSlots ? initialSlots.map((item) => ({ ...item })) : []);
    } else {
      setSelectedItems([]);
    }
  }, [open, mode, initialSlots, targetCount]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose]);

  // If user shrinks desiredMixCount in mix-pick mode, trim excess cleanly
  useEffect(() => {
    if (mode !== 'mix-pick') return;
    setSelectedItems((prev) =>
      prev.length > desiredMixCount ? prev.slice(0, desiredMixCount) : prev
    );
  }, [desiredMixCount, mode]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: catalogExpressions.length };
    for (const item of catalogExpressions) {
      counts[item.category] = (counts[item.category] || 0) + 1;
    }
    return counts;
  }, [catalogExpressions]);

  const filteredPresets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalogExpressions.filter((preset) => {
      if (categoryFilter !== 'all' && preset.category !== categoryFilter) return false;
      if (angleFilter !== 'all' && preset.cameraAngle !== angleFilter) return false;
      if (q) {
        const hay = [
          preset.defaultCaption,
          preset.moodLabel,
          preset.label,
          preset.categoryLabel,
          preset.gestureProp || '',
          getCameraAngleBadge(preset.cameraAngle, catalogAngles),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalogExpressions, catalogAngles, categoryFilter, angleFilter, searchQuery]);

  if (!open) return null;

  const getSelectedIndex = (presetId: string) =>
    selectedItems.findIndex((item) => item.presetId === presetId);

  const togglePreset = (preset: StickerExpressionPresetPublic) => {
    if (submitting) return;
    const idx = getSelectedIndex(preset.id);
    if (idx >= 0) {
      setSelectedItems((prev) => prev.filter((_, i) => i !== idx));
      return;
    }
    if (selectedItems.length >= maxSelectable) return;
    setSelectedItems((prev) => [...prev, presetToSelectionItem(preset)]);
  };

  const handleRandomPick = () => {
    if (submitting || maxSelectable <= 0) return;
    const needCount =
      mode === 'append'
        ? maxSelectable
        : selectedItems.length > 0 && selectedItems.length < desiredMixCount
          ? desiredMixCount - selectedItems.length
          : desiredMixCount;

    const replaceAll =
      mode === 'append' ||
      selectedItems.length === 0 ||
      selectedItems.length >= desiredMixCount;

    const baseList = replaceAll ? [] : [...selectedItems];
    const usedIds = new Set(baseList.map((i) => i.presetId));
    const usedAngles = new Set(baseList.map((i) => i.cameraAngle));
    const usedCats = new Set<string>();
    for (const b of baseList) {
      const found = catalogExpressions.find((e) => e.id === b.presetId);
      if (found) usedCats.add(found.category);
    }

    const pool = catalogExpressions.filter((p) => !usedIds.has(p.id));
    // Shuffle pool with Fisher-Yates
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = pool[i]!;
      pool[i] = pool[j]!;
      pool[j] = tmp;
    }

    const picked: StickerPickerSelectionItem[] = [...baseList];
    const targetLen = replaceAll ? needCount : Math.min(maxSelectable, baseList.length + needCount);

    // First pass: maximize category + camera angle diversity
    for (const candidate of pool) {
      if (picked.length >= targetLen) break;
      if (!usedAngles.has(candidate.cameraAngle) && !usedCats.has(candidate.category)) {
        picked.push(presetToSelectionItem(candidate));
        usedIds.add(candidate.id);
        usedAngles.add(candidate.cameraAngle);
        usedCats.add(candidate.category);
      }
    }
    // Second pass: maximize angle diversity
    for (const candidate of pool) {
      if (picked.length >= targetLen) break;
      if (usedIds.has(candidate.id)) continue;
      if (!usedAngles.has(candidate.cameraAngle)) {
        picked.push(presetToSelectionItem(candidate));
        usedIds.add(candidate.id);
        usedAngles.add(candidate.cameraAngle);
      }
    }
    // Third pass: fill remaining
    for (const candidate of pool) {
      if (picked.length >= targetLen) break;
      if (usedIds.has(candidate.id)) continue;
      picked.push(presetToSelectionItem(candidate));
      usedIds.add(candidate.id);
    }

    setSelectedItems(picked);
  };

  const updateSelectedCaption = (index: number, value: string) => {
    setSelectedItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, caption: value } : item))
    );
  };

  const updateSelectedAngle = (index: number, nextAngleId: StickerCameraAngleId) => {
    const angleMeta = catalogAngles.find((a) => a.id === nextAngleId);
    setSelectedItems((prev) =>
      prev.map((item, idx) =>
        idx === index
          ? {
              ...item,
              cameraAngle: nextAngleId,
              yawDeg: angleMeta ? angleMeta.defaultYawDeg : item.yawDeg,
              pitchDeg: angleMeta ? angleMeta.defaultPitchDeg : item.pitchDeg,
              rollDeg: angleMeta ? angleMeta.defaultRollDeg : item.rollDeg,
            }
          : item
      )
    );
  };

  const removeSelected = (index: number) => {
    setSelectedItems((prev) => prev.filter((_, idx) => idx !== index));
  };

  const canConfirm =
    mode === 'append'
      ? isOnline && !submitting && selectedItems.length >= 1 && selectedItems.length <= maxSelectable
      : !submitting &&
        (selectedItems.length === 4 ||
          selectedItems.length === 8 ||
          selectedItems.length === 12);

  const handleConfirmClick = () => {
    if (!canConfirm) return;
    const sanitized = selectedItems.map((item, idx) => ({
      ...item,
      caption: item.caption.trim().slice(0, 14) || `表情 ${idx + 1}`,
    }));
    const confirmedCount =
      mode === 'mix-pick'
        ? (sanitized.length as 4 | 8 | 12)
        : undefined;
    void onConfirm(sanitized, confirmedCount);
  };

  const randomBtnLabel =
    mode === 'append'
      ? `🎲 随机帮我挑 ${Math.min(4, maxSelectable)} 个`
      : selectedItems.length > 0 && selectedItems.length < desiredMixCount
        ? `🎲 随机补齐剩余 ${desiredMixCount - selectedItems.length} 个`
        : `🎲 随机帮我挑 ${desiredMixCount} 个`;

  return (
    <div
      className="gnm-expr-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={mode === 'append' ? '给当前套包追加新表情' : '自由自选表情拼盘'}
      data-testid="sticker-expression-picker-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="gnm-expr-modal">
        {/* 顶栏 */}
        <div className="gnm-expr-modal-header">
          <div className="gnm-expr-modal-title-group">
            <div className="gnm-card-title">
              <span>
                {mode === 'append' ? '➕ 给当前套包追加新表情' : '🎭 自由自选表情拼盘'}
              </span>
              <span className="gnm-lab-badge">
                {catalogExpressions.length} 款表情 · {catalogAngles.length} 大视角
              </span>
            </div>
            <div className="gnm-card-sub">
              {mode === 'append'
                ? `当前套包已有 ${currentPackCount}/16 枚，本次最多追加 ${maxSelectable} 枚；下方托盘可微调文案与视角`
                : '从 32+ 戏精表情图鉴中自由点菜，凑齐 4 / 8 / 12 枚即可一键生成专属拼盘套包'}
            </div>
          </div>

          <div className="gnm-expr-modal-header-right">
            {mode === 'mix-pick' && (
              <div className="gnm-segmented-3 gnm-expr-size-switch" role="group" aria-label="拼盘张数">
                {([4, 8, 12] as Array<4 | 8 | 12>).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    className={`gnm-segmented-btn ${desiredMixCount === sz ? 'active' : ''}`}
                    onClick={() => setDesiredMixCount(sz)}
                    disabled={submitting}
                  >
                    {sz} 枚
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              className="gnm-btn small"
              onClick={onClose}
              disabled={submitting}
            >
              关闭 ✕
            </button>
          </div>
        </div>

        {mode === 'append' && !isOnline && (
          <div className="gnm-error-banner" style={{ margin: '0 18px' }}>
            3D 算力当前离线，请待算力就绪后再追加新表情。
          </div>
        )}

        {/* 筛选条：6 大情绪分类 + 8 大镜头视角 + 搜索框 */}
        <div className="gnm-expr-filters-wrap">
          <div className="gnm-expr-cat-bar" role="tablist" aria-label="情绪分类">
            {EXPRESSION_CATEGORY_TABS.map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={categoryFilter === cat.id}
                className={`gnm-expr-cat-btn ${categoryFilter === cat.id ? 'active' : ''}`}
                onClick={() => setCategoryFilter(cat.id)}
              >
                <span>{cat.emoji}</span>
                <span>{cat.label}</span>
                <span className="gnm-expr-cat-count">{categoryCounts[cat.id] || 0}</span>
              </button>
            ))}
          </div>

          <div className="gnm-expr-angle-search-row">
            <div className="gnm-expr-angle-bar" role="group" aria-label="镜头视角筛选">
              <button
                type="button"
                className={`gnm-chip gnm-expr-angle-pill ${angleFilter === 'all' ? 'active' : ''}`}
                onClick={() => setAngleFilter('all')}
              >
                全部视角
              </button>
              {catalogAngles.map((ang) => (
                <button
                  key={ang.id}
                  type="button"
                  className={`gnm-chip gnm-expr-angle-pill ${angleFilter === ang.id ? 'active' : ''}`}
                  onClick={() => setAngleFilter(ang.id)}
                  title={ang.desc}
                >
                  {ang.shortLabel}
                </button>
              ))}
            </div>

            <div className="gnm-expr-search-box">
              <input
                type="search"
                className="gnm-input gnm-expr-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="🔍 搜索文案、神态或道具…"
                aria-label="搜索表情预设"
              />
            </div>
          </div>
        </div>

        {/* 32+ 表情卡片网格 */}
        <div className="gnm-expr-grid-scroll">
          {filteredPresets.length === 0 ? (
            <div className="gnm-empty-box">
              没有找到匹配的表情预设，换个分类或清空搜索词试试～
            </div>
          ) : (
            <div className="gnm-expr-grid">
              {filteredPresets.map((preset) => {
                const selectedIdx = getSelectedIndex(preset.id);
                const isSelected = selectedIdx >= 0;
                const isFull = !isSelected && selectedItems.length >= maxSelectable;
                const angleBadge = getCameraAngleBadge(preset.cameraAngle, catalogAngles);

                return (
                  <button
                    key={preset.id}
                    type="button"
                    className={`gnm-expr-card ${isSelected ? 'selected' : ''}`}
                    disabled={submitting || isFull}
                    onClick={() => togglePreset(preset)}
                    data-testid={`expr-picker-card-${preset.id}`}
                    title={`${preset.defaultCaption} · ${preset.moodLabel}${preset.gestureProp ? ` · ${preset.gestureProp}` : ''}`}
                  >
                    <div className="gnm-expr-card-top">
                      <span className="gnm-expr-card-caption">{preset.defaultCaption}</span>
                      {isSelected ? (
                        <span className="gnm-expr-order-badge">#{selectedIdx + 1}</span>
                      ) : (
                        <span className="gnm-expr-card-cat">{preset.categoryLabel}</span>
                      )}
                    </div>

                    <div className="gnm-expr-card-mood">{preset.moodLabel}</div>

                    <div className="gnm-expr-card-badges">
                      {angleBadge && (
                        <span className="gnm-angle-badge">🎬 {angleBadge}</span>
                      )}
                      {preset.gestureProp && (
                        <span className="gnm-prop-badge" title={preset.gestureProp}>
                          {/[\u4e00-\u9fff]/.test(preset.gestureProp)
                            ? `✨ ${preset.gestureProp}`
                            : '✨ 含手势/道具加戏'}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* 底部吸底已选托盘 + 微调 + 确认 */}
        <div className="gnm-expr-footer-tray">
          {selectedItems.length > 0 && (
            <div className="gnm-expr-selected-strip" aria-label="已选表情微调托盘">
              {selectedItems.map((item, idx) => (
                <div key={`${item.presetId}-${idx}`} className="gnm-expr-selected-chip">
                  <span className="gnm-expr-selected-num">#{idx + 1}</span>
                  <input
                    type="text"
                    className="gnm-expr-tray-caption-input"
                    maxLength={14}
                    value={item.caption}
                    disabled={submitting}
                    aria-label={`第 ${idx + 1} 枚文案`}
                    onChange={(e) => updateSelectedCaption(idx, e.target.value)}
                  />
                  <select
                    className="gnm-expr-tray-angle-select"
                    value={item.cameraAngle}
                    disabled={submitting}
                    aria-label={`第 ${idx + 1} 枚镜头视角`}
                    onChange={(e) =>
                      updateSelectedAngle(idx, e.target.value as StickerCameraAngleId)
                    }
                  >
                    {catalogAngles.map((ang) => (
                      <option key={ang.id} value={ang.id}>
                        {ang.shortLabel}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="gnm-expr-tray-remove"
                    disabled={submitting}
                    aria-label={`移除 ${item.caption}`}
                    onClick={() => removeSelected(idx)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="gnm-expr-footer-actions">
            <div className="gnm-expr-footer-left">
              <span className="gnm-expr-selection-status">
                {mode === 'append' ? (
                  <>
                    已选 <strong>{selectedItems.length}</strong> / {maxSelectable} 枚（追加后共{' '}
                    {currentPackCount + selectedItems.length}/16 枚）
                  </>
                ) : (
                  <>
                    已选 <strong>{selectedItems.length}</strong> / {desiredMixCount} 枚
                    {selectedItems.length !== desiredMixCount &&
                      selectedItems.length !== 4 &&
                      selectedItems.length !== 8 &&
                      selectedItems.length !== 12 && (
                        <span className="gnm-expr-status-hint">
                          （还差 {Math.max(0, desiredMixCount - selectedItems.length)} 枚，可点右侧随机补齐）
                        </span>
                      )}
                  </>
                )}
              </span>

              <button
                type="button"
                className="gnm-btn small"
                disabled={submitting || maxSelectable <= 0}
                onClick={handleRandomPick}
                data-testid="expr-picker-random-btn"
              >
                {randomBtnLabel}
              </button>

              {selectedItems.length > 0 && (
                <button
                  type="button"
                  className="gnm-text-link"
                  disabled={submitting}
                  onClick={() => setSelectedItems([])}
                >
                  清空已选
                </button>
              )}
            </div>

            <div className="gnm-expr-footer-right">
              <button
                type="button"
                className="gnm-btn small"
                disabled={submitting}
                onClick={onClose}
              >
                取消
              </button>
              <button
                type="button"
                className="gnm-btn primary"
                disabled={!canConfirm}
                onClick={handleConfirmClick}
                data-testid="expr-picker-confirm-btn"
              >
                {submitting
                  ? mode === 'append'
                    ? `正在追加 ${selectedItems.length} 枚新表情…`
                    : '确认中…'
                  : mode === 'append'
                    ? `✨ 追加这 ${selectedItems.length} 枚到当前套包`
                    : `✨ 确认拼盘（${selectedItems.length} 枚）`}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
