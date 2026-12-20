import sharp from 'sharp';

// ============================================================================
// Sticker Factory Native Animated GIF Engine (sharp + libvips + cgif)
// - Single animated WeChat-ready sticker GIF (240x240, 10 energetic motions)
// - Multi-expression combo GIF (240x240, 2..6 stickers, 3 rhythms)
// - Full pack flipbook showcase GIF (320x320, pop-in + hold rhythm)
// ============================================================================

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

export type StickerComboGifRhythm =
  | 'rapid-ghost'
  | 'contrast-flip'
  | 'dramatic-combo';

export const STICKER_GIF_MOTIONS: Array<{
  id: StickerGifMotion;
  label: string;
  desc: string;
}> = [
  { id: 'bounce', label: '弹跳萌动', desc: 'Q 弹起跳 + 落地微压，微信斗图百搭' },
  { id: 'wiggle', label: '俏皮摇摆', desc: '左右歪头摇晃，撒娇卖萌氛围拉满' },
  { id: 'shake', label: '暴躁震动', desc: '高频鬼畜抖动，吐槽发疯震惊必选' },
  { id: 'pulse', label: '心动放大', desc: '呼吸感节奏缩放，强推安利超吸睛' },
  { id: 'pop-in', label: '闪现弹出', desc: '弹簧过冲弹出定格，自带出场戏感' },
  { id: 'party', label: '狂欢彩屑', desc: '欢呼晃动 + 闪烁星光彩纸特效' },
  { id: 'zoom-drama', label: '灵魂贴脸', desc: '突然贴脸放大特写，逼问震惊杀伤力拉满' },
  { id: 'headbang', label: '疯狂点头', desc: '魔性节奏狂点头，附和赞同燃起来' },
  { id: 'float-spin', label: '灵魂升天', desc: '漂浮摇曳上升，已去世/灵魂出窍必备' },
  { id: 'glitch-vibe', label: '电量告急', desc: '抽搐微震鬼畜节奏，CPU烧了/裂开必选' },
];

const VALID_GIF_MOTIONS = new Set<StickerGifMotion>([
  'bounce',
  'wiggle',
  'shake',
  'pulse',
  'pop-in',
  'party',
  'zoom-drama',
  'headbang',
  'float-spin',
  'glitch-vibe',
]);

const VALID_COMBO_RHYTHMS = new Set<StickerComboGifRhythm>([
  'rapid-ghost',
  'contrast-flip',
  'dramatic-combo',
]);

export function normalizeStickerGifMotion(input?: unknown): StickerGifMotion {
  if (typeof input === 'string' && VALID_GIF_MOTIONS.has(input as StickerGifMotion)) {
    return input as StickerGifMotion;
  }
  return 'bounce';
}

export function normalizeStickerComboGifRhythm(input?: unknown): StickerComboGifRhythm {
  if (typeof input === 'string' && VALID_COMBO_RHYTHMS.has(input as StickerComboGifRhythm)) {
    return input as StickerComboGifRhythm;
  }
  return 'rapid-ghost';
}

export function suggestGifMotionForMood(
  expressionPreset?: string,
  caption?: string
): StickerGifMotion {
  const cap = (caption || '').trim();
  if (cap) {
    if (/CPU|裂开|电量|烧干|崩|卡顿|故障|麻了/.test(cap)) return 'glitch-vibe';
    if (/灵魂|升天|已去世|毁灭|累了|离线|躺平|生无可恋/.test(cap)) return 'float-spin';
    if (/震惊|真的假的|细说|看这个瓜|谁懂|质壁分离|离谱/.test(cap)) return 'zoom-drama';
    if (/收到|必须|冲|赞|加油|同意|拿捏|安排|要得|搞掂/.test(cap)) return 'headbang';
    if (/狂喜|发财|暴富|起飞|干杯|恭喜|好运/.test(cap)) return 'party';
    if (/气死|生气|怒|警告|避雷|快逃|别卷|绝交/.test(cap)) return 'shake';
    if (/贴贴|抱抱|撒娇|哄|摸头|比心|晚安|委屈/.test(cap)) return 'wiggle';
    if (/强推|安利|心动|真香|绝了|喜欢/.test(cap)) return 'pulse';
    if (/观察|偷看|探头|老板来了|在吗/.test(cap)) return 'pop-in';
  }

  const preset = (expressionPreset || '').trim().toUpperCase();
  switch (preset) {
    case 'SURPRISE':
    case 'STRETCH_FACE':
      return 'zoom-drama';
    case 'PLATYSMA':
    case 'COMPRESS_FACE':
      return 'glitch-vibe';
    case 'SUCK':
    case 'LIPS_ROLL_IN':
      return 'float-spin';
    case 'SNARL':
    case 'DISGUST':
      return 'shake';
    case 'SMILE_WIDE':
      return 'party';
    case 'HAPPY':
      return 'headbang';
    case 'WINK_LEFT':
    case 'WINK_RIGHT':
    case 'PUCKER':
    case 'BLOW':
      return 'wiggle';
    case 'SQUINT':
      return 'pop-in';
    case 'CORNERS_DOWN':
      return 'pulse';
    default:
      return 'bounce';
  }
}

interface MotionKeyframe {
  scaleX: number;
  scaleY: number;
  rotateDeg: number;
  offsetXRatio: number;
  offsetYRatio: number;
  delayMs: number;
  sparklePhase?: number;
}

function buildMotionKeyframes(motion: StickerGifMotion): MotionKeyframe[] {
  switch (motion) {
    case 'bounce': {
      // 8-frame squash-and-stretch cheerful hop
      const frames: MotionKeyframe[] = [];
      const count = 8;
      for (let i = 0; i < count; i += 1) {
        const theta = (i / count) * Math.PI * 2;
        const s = Math.sin(theta);
        const up = Math.max(0, s);
        const down = Math.max(0, -s);
        frames.push({
          scaleX: 1 - up * 0.04 + down * 0.06,
          scaleY: 1 + up * 0.05 - down * 0.06,
          rotateDeg: Math.cos(theta) * 2.5,
          offsetXRatio: 0,
          offsetYRatio: -up * 0.085 + down * 0.03,
          delayMs: 80,
        });
      }
      return frames;
    }

    case 'wiggle': {
      // 8-frame playful side-to-side head rock
      const frames: MotionKeyframe[] = [];
      const count = 8;
      for (let i = 0; i < count; i += 1) {
        const theta = (i / count) * Math.PI * 2;
        const s = Math.sin(theta);
        const boost = Math.abs(s) * 0.04;
        frames.push({
          scaleX: 1 + boost,
          scaleY: 1 + boost,
          rotateDeg: s * 10,
          offsetXRatio: s * 0.032,
          offsetYRatio: -Math.abs(s) * 0.02,
          delayMs: 85,
        });
      }
      return frames;
    }

    case 'shake': {
      // 8-frame rapid comedic panic/rage jitter
      const offsetsX = [-0.045, 0.042, -0.038, 0.046, -0.04, 0.034, -0.028, 0.024];
      const offsetsY = [-0.018, 0.02, -0.014, -0.016, 0.018, -0.02, 0.014, -0.01];
      const rots = [-4.2, 4.4, -3.5, 4.8, -3.8, 3.2, -2.6, 2.4];
      return offsetsX.map((ox, i) => ({
        scaleX: 1.02,
        scaleY: 1.02,
        rotateDeg: rots[i]!,
        offsetXRatio: ox,
        offsetYRatio: offsetsY[i]!,
        delayMs: 55,
      }));
    }

    case 'pulse': {
      // 8-frame rhythmic heartbeat zoom
      const scales = [0.96, 1.04, 1.1, 1.01, 0.97, 1.07, 1.02, 0.95];
      const rots = [0, -1.5, 1.5, 0, 0, 1.5, -1.5, 0];
      return scales.map((sc, i) => ({
        scaleX: sc,
        scaleY: sc,
        rotateDeg: rots[i]!,
        offsetXRatio: 0,
        offsetYRatio: -(sc - 1) * 0.12,
        delayMs: 90,
      }));
    }

    case 'pop-in': {
      // 10-frame elastic overshoot entrance + clean hold
      const scales = [0.44, 0.82, 1.12, 0.95, 1.03, 1.0, 1.0, 1.0, 0.97, 0.84];
      const rots = [-10, -4, 3.2, -1.4, 0.6, 0, 0, 0, 1.5, 4.5];
      const offsetsY = [0.09, 0.02, -0.035, 0.01, -0.008, 0, 0, 0, 0.01, 0.04];
      const delays = [60, 60, 70, 80, 90, 150, 150, 140, 90, 70];
      return scales.map((sc, i) => ({
        scaleX: sc,
        scaleY: sc,
        rotateDeg: rots[i]!,
        offsetXRatio: 0,
        offsetYRatio: offsetsY[i]!,
        delayMs: delays[i]!,
      }));
    }

    case 'party': {
      // 8-frame joyful celebration wiggle + rotating sparkle confetti accents
      const frames: MotionKeyframe[] = [];
      const count = 8;
      for (let i = 0; i < count; i += 1) {
        const theta = (i / count) * Math.PI * 2;
        const s = Math.sin(theta);
        const hop = Math.abs(Math.sin(theta * 2));
        frames.push({
          scaleX: 1 + hop * 0.04,
          scaleY: 1 + hop * 0.05,
          rotateDeg: s * 7.5,
          offsetXRatio: s * 0.02,
          offsetYRatio: -hop * 0.055,
          delayMs: 80,
          sparklePhase: i,
        });
      }
      return frames;
    }

    case 'zoom-drama': {
      // 9-frame sudden dramatic zoom-in close-up with tense micro-shake hold
      const scales = [0.94, 0.96, 1.14, 1.24, 1.21, 1.25, 1.22, 1.06, 0.95];
      const rots = [0, -1, -3.5, 3.2, -2.5, 2.8, -1.8, 0.8, 0];
      const offsetsX = [0, 0, -0.02, 0.024, -0.02, 0.022, -0.012, 0, 0];
      const offsetsY = [0.02, 0.01, -0.015, -0.025, -0.018, -0.024, -0.016, 0, 0.015];
      const delays = [140, 90, 55, 70, 70, 75, 130, 80, 120];
      return scales.map((sc, i) => ({
        scaleX: sc,
        scaleY: sc,
        rotateDeg: rots[i]!,
        offsetXRatio: offsetsX[i]!,
        offsetYRatio: offsetsY[i]!,
        delayMs: delays[i]!,
      }));
    }

    case 'headbang': {
      // 8-frame energetic rhythmic double headbang nod
      const scalesX = [0.98, 1.08, 0.97, 1.0, 0.98, 1.09, 0.96, 1.0];
      const scalesY = [1.03, 0.91, 1.04, 1.0, 1.03, 0.9, 1.05, 1.0];
      const rots = [-2, 6.5, -1.5, 0, -2.5, 7.2, -1.5, 0];
      const offsetsY = [-0.035, 0.065, -0.04, 0.0, -0.035, 0.07, -0.045, 0.0];
      const delays = [65, 65, 75, 85, 65, 65, 75, 95];
      return scalesX.map((sx, i) => ({
        scaleX: sx,
        scaleY: scalesY[i]!,
        rotateDeg: rots[i]!,
        offsetXRatio: i === 1 || i === 5 ? 0.018 : -0.008,
        offsetYRatio: offsetsY[i]!,
        delayMs: delays[i]!,
      }));
    }

    case 'float-spin': {
      // 10-frame dreamy ascending float-and-sway ("soul leaving body")
      const frames: MotionKeyframe[] = [];
      const count = 10;
      for (let i = 0; i < count; i += 1) {
        const progress = i / (count - 1);
        const wave = Math.sin(progress * Math.PI * 2);
        const arc = Math.sin(progress * Math.PI);
        const scale = 1.0 - arc * 0.14;
        frames.push({
          scaleX: scale,
          scaleY: scale * (1 + arc * 0.05),
          rotateDeg: wave * 14,
          offsetXRatio: wave * 0.06,
          offsetYRatio: 0.05 - arc * 0.14,
          delayMs: 95,
        });
      }
      return frames;
    }

    case 'glitch-vibe': {
      // 8-frame erratic electric glitch twitch (low battery / CPU overload)
      const scalesX = [1.0, 1.09, 0.93, 1.06, 0.95, 1.11, 0.96, 1.0];
      const scalesY = [1.0, 0.94, 1.06, 0.96, 1.04, 0.92, 1.03, 1.0];
      const offsetsX = [0, -0.06, 0.055, -0.035, 0.065, -0.05, 0.025, 0];
      const offsetsY = [0, 0.015, -0.025, 0.02, -0.015, 0.025, -0.01, 0];
      const rots = [0, -5.5, 4.5, -2.5, 6.0, -4.5, 2.0, 0];
      const delays = [120, 45, 45, 55, 45, 50, 60, 130];
      return scalesX.map((sx, i) => ({
        scaleX: sx,
        scaleY: scalesY[i]!,
        rotateDeg: rots[i]!,
        offsetXRatio: offsetsX[i]!,
        offsetYRatio: offsetsY[i]!,
        delayMs: delays[i]!,
      }));
    }
  }
}

/**
 * Center-blit a transformed RGBA buffer onto a target size x size RGBA buffer with clipping.
 * Avoids sharp.composite bounds errors when rotated or offset frames slightly exceed canvas edges.
 */
function blitRgbaOntoCanvas(
  dst: Buffer,
  dstW: number,
  dstH: number,
  src: Buffer,
  srcW: number,
  srcH: number,
  left: number,
  top: number,
  binaryAlphaThreshold?: number
): void {
  const startX = Math.max(0, left);
  const startY = Math.max(0, top);
  const endX = Math.min(dstW, left + srcW);
  const endY = Math.min(dstH, top + srcH);

  for (let y = startY; y < endY; y += 1) {
    const sy = y - top;
    const srcRowOff = sy * srcW * 4;
    const dstRowOff = y * dstW * 4;
    for (let x = startX; x < endX; x += 1) {
      const sx = x - left;
      const sOff = srcRowOff + sx * 4;
      const saRaw = src[sOff + 3]!;
      if (saRaw === 0) continue;

      if (binaryAlphaThreshold !== undefined) {
        if (saRaw < binaryAlphaThreshold) continue;
        const dOff = dstRowOff + x * 4;
        dst[dOff] = src[sOff]!;
        dst[dOff + 1] = src[sOff + 1]!;
        dst[dOff + 2] = src[sOff + 2]!;
        dst[dOff + 3] = 255;
      } else {
        const dOff = dstRowOff + x * 4;
        const da = dst[dOff + 3]!;
        if (saRaw === 255 || da === 0) {
          dst[dOff] = src[sOff]!;
          dst[dOff + 1] = src[sOff + 1]!;
          dst[dOff + 2] = src[sOff + 2]!;
          dst[dOff + 3] = saRaw;
        } else {
          const sa = saRaw / 255;
          const invA = 1 - sa;
          const outA = sa + (da / 255) * invA;
          if (outA > 0) {
            dst[dOff] = Math.round((src[sOff]! * sa + dst[dOff]! * (da / 255) * invA) / outA);
            dst[dOff + 1] = Math.round(
              (src[sOff + 1]! * sa + dst[dOff + 1]! * (da / 255) * invA) / outA
            );
            dst[dOff + 2] = Math.round(
              (src[sOff + 2]! * sa + dst[dOff + 2]! * (da / 255) * invA) / outA
            );
            dst[dOff + 3] = Math.round(outA * 255);
          }
        }
      }
    }
  }
}

function buildPartyOverlaySvg(size: number, phase: number): Buffer {
  const s = size / 240;
  const starScale1 = phase % 2 === 0 ? 1.08 : 0.72;
  const starScale2 = phase % 2 === 0 ? 0.72 : 1.08;
  const confettiShiftY = ((phase % 4) - 1.5) * 4 * s;
  const rot1 = phase * 22;
  const rot2 = -phase * 25;

  const x1 = Math.round(30 * s);
  const y1 = Math.round(32 * s + confettiShiftY);
  const x2 = Math.round(210 * s);
  const y2 = Math.round(36 * s - confettiShiftY);
  const x3 = Math.round(28 * s);
  const y3 = Math.round(188 * s - confettiShiftY * 0.8);
  const x4 = Math.round(212 * s);
  const y4 = Math.round(184 * s + confettiShiftY * 0.8);

  return Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
      <g transform="translate(${x1}, ${y1}) scale(${(s * starScale1).toFixed(2)}) rotate(${rot1})">
        <path d="M0 -14 L3.5 -3.5 L14 0 L3.5 3.5 L0 14 L-3.5 3.5 L-14 0 L-3.5 -3.5 Z"
          fill="#FFD43B" stroke="#FFFFFF" stroke-width="3.5" stroke-linejoin="round"/>
      </g>
      <g transform="translate(${x2}, ${y2}) scale(${(s * starScale2).toFixed(2)}) rotate(${rot2})">
        <path d="M0 -13 L3.2 -3.2 L13 0 L3.2 3.2 L0 13 L-3.2 3.2 L-13 0 L-3.2 -3.2 Z"
          fill="#FF5D8F" stroke="#FFFFFF" stroke-width="3.5" stroke-linejoin="round"/>
      </g>
      <g transform="translate(${x3}, ${y3}) scale(${(s * starScale2).toFixed(2)}) rotate(${rot2})">
        <rect x="-6" y="-6" width="12" height="12" rx="3" fill="#38BDF8" stroke="#FFFFFF" stroke-width="3"/>
      </g>
      <g transform="translate(${x4}, ${y4}) scale(${(s * starScale1).toFixed(2)}) rotate(${rot1})">
        <circle cx="0" cy="0" r="7" fill="#34D399" stroke="#FFFFFF" stroke-width="3"/>
      </g>
    </svg>`
  );
}

/**
 * Render a single transparent WeChat-ready looping animated GIF from a sticker PNG buffer.
 */
export async function renderAnimatedStickerGif(
  stickerPngBuf: Buffer,
  motionInput: StickerGifMotion = 'bounce',
  sizeInput = 240
): Promise<Buffer> {
  if (!stickerPngBuf || stickerPngBuf.length === 0) {
    throw new Error('缺少贴纸原图数据，无法合成动图 GIF');
  }
  const motion = normalizeStickerGifMotion(motionInput);
  const size = Math.max(96, Math.min(512, Math.round(sizeInput || 240)));
  const baseSize = Math.max(64, Math.round(size * 0.84));
  const keyframes = buildMotionKeyframes(motion);

  // Normalize source once to keep per-frame transforms fast & clean
  const basePng = await sharp(stickerPngBuf)
    .resize(baseSize, baseSize, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .ensureAlpha()
    .png()
    .toBuffer();

  const rawFrames: Buffer[] = [];
  const delays: number[] = [];

  for (const kf of keyframes) {
    const w = Math.max(16, Math.round(baseSize * kf.scaleX));
    const h = Math.max(16, Math.round(baseSize * kf.scaleY));
    let pipeline = sharp(basePng).resize(w, h, { fit: 'fill' }).ensureAlpha();
    if (Math.abs(kf.rotateDeg) > 0.15) {
      pipeline = pipeline.rotate(kf.rotateDeg, {
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      });
    }
    const { data: fgRaw, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });

    const canvas = Buffer.alloc(size * size * 4);
    const left = Math.round((size - info.width) / 2 + kf.offsetXRatio * size);
    const top = Math.round((size - info.height) / 2 + kf.offsetYRatio * size);

    // Threshold soft shadow fringe (<110) so 1-bit GIF alpha remains crisp on light & dark chat themes
    blitRgbaOntoCanvas(canvas, size, size, fgRaw, info.width, info.height, left, top, 110);

    if (kf.sparklePhase !== undefined) {
      const overlaySvg = buildPartyOverlaySvg(size, kf.sparklePhase);
      const { data: ovRaw, info: ovInfo } = await sharp(overlaySvg)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      blitRgbaOntoCanvas(canvas, size, size, ovRaw, ovInfo.width, ovInfo.height, 0, 0, 120);
    }

    rawFrames.push(canvas);
    delays.push(kf.delayMs);
  }

  const stacked = Buffer.concat(rawFrames);
  return await sharp(stacked, {
    raw: {
      width: size,
      height: size * rawFrames.length,
      channels: 4,
      pageHeight: size,
    },
  })
    .gif({
      delay: delays,
      loop: 0,
      effort: 7,
      dither: 0.35,
    })
    .toBuffer();
}

function buildFlipbookCardBgSvg(size: number, index: number, total: number): Buffer {
  const badgeText = `${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
  const pillW = Math.round(size * 0.23);
  const pillH = Math.round(size * 0.082);
  const pillX = size - pillW - Math.round(size * 0.045);
  const pillY = Math.round(size * 0.045);
  const fontSize = Math.max(11, Math.round(size * 0.038));

  return Buffer.from(
    `<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg">
      <rect width="${size}" height="${size}" fill="#FAF6EE"/>
      <rect x="8" y="8" width="${size - 16}" height="${size - 16}" rx="22" fill="#FFFDF9" stroke="#EAE2D4" stroke-width="2.5"/>
      <rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="${Math.round(pillH / 2)}" fill="#1C1917" fill-opacity="0.82"/>
      <text x="${pillX + Math.round(pillW / 2)}" y="${pillY + Math.round(pillH * 0.68)}" text-anchor="middle" font-family="PingFang SC, Helvetica Neue, sans-serif" font-size="${fontSize}" font-weight="700" fill="#FFF8EB">${badgeText}</text>
    </svg>`
  );
}

/**
 * Render a looping flipbook GIF cycling through every sticker in a pack with punchy pop-in + hold rhythm.
 */
export async function renderPackFlipbookGif(
  stickerPngBufs: Buffer[],
  opts?: { size?: number; frameDelayMs?: number }
): Promise<Buffer> {
  const validBufs = (stickerPngBufs || []).filter((b) => b && b.length > 0);
  if (validBufs.length === 0) {
    throw new Error('表情包中没有可用的贴纸图片，无法合成合集动图');
  }

  const size = Math.max(160, Math.min(512, Math.round(opts?.size || 320)));
  const frameDelayMs = Math.max(220, Math.min(2000, Math.round(opts?.frameDelayMs || 680)));
  const popDelayMs = Math.min(120, Math.round(frameDelayMs * 0.2));
  const holdDelayMs = Math.max(140, frameDelayMs - popDelayMs);
  const mainStickerSize = Math.round(size * 0.84);
  const popStickerSize = Math.round(size * 0.75);

  const rawFrames: Buffer[] = [];
  const delays: number[] = [];

  for (let i = 0; i < validBufs.length; i += 1) {
    const srcBuf = validBufs[i]!;
    const bgSvg = buildFlipbookCardBgSvg(size, i, validBufs.length);
    const bgRawBase = await sharp(bgSvg).ensureAlpha().raw().toBuffer();

    // Frame A: punchy pop-in frame with subtle alternating tilt
    const tiltDeg = i % 2 === 0 ? -3.2 : 3.2;
    const { data: popFg, info: popInfo } = await sharp(srcBuf)
      .resize(popStickerSize, popStickerSize, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .ensureAlpha()
      .rotate(tiltDeg, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const frameA = Buffer.from(bgRawBase);
    blitRgbaOntoCanvas(
      frameA,
      size,
      size,
      popFg,
      popInfo.width,
      popInfo.height,
      Math.round((size - popInfo.width) / 2),
      Math.round((size - popInfo.height) / 2 + size * 0.025)
    );
    rawFrames.push(frameA);
    delays.push(popDelayMs);

    // Frame B: crisp centered hold frame
    const { data: holdFg, info: holdInfo } = await sharp(srcBuf)
      .resize(mainStickerSize, mainStickerSize, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const frameB = Buffer.from(bgRawBase);
    blitRgbaOntoCanvas(
      frameB,
      size,
      size,
      holdFg,
      holdInfo.width,
      holdInfo.height,
      Math.round((size - holdInfo.width) / 2),
      Math.round((size - holdInfo.height) / 2 + size * 0.015)
    );
    rawFrames.push(frameB);
    delays.push(holdDelayMs);
  }

  const stacked = Buffer.concat(rawFrames);
  return await sharp(stacked, {
    raw: {
      width: size,
      height: size * rawFrames.length,
      channels: 4,
      pageHeight: size,
    },
  })
    .gif({
      delay: delays,
      loop: 0,
      effort: 7,
      dither: 0.45,
    })
    .toBuffer();
}

/**
 * Render a multi-expression combo animated GIF cycling through 2..6 selected stickers
 * with lively per-rhythm keyframe motion and WeChat-friendly size (< 500KB).
 */
export async function renderComboExpressionGif(
  stickerBuffers: Buffer[],
  rhythmInput: StickerComboGifRhythm = 'rapid-ghost',
  sizeInput = 240
): Promise<Buffer> {
  const validBufs = (stickerBuffers || []).filter((b) => b && b.length > 0).slice(0, 6);
  if (validBufs.length < 2) {
    throw new Error('多表情鬼畜合体 GIF 至少需要选择 2 枚贴纸');
  }

  const rhythm = normalizeStickerComboGifRhythm(rhythmInput);
  const size = Math.max(120, Math.min(360, Math.round(sizeInput || 240)));
  const baseSize = Math.round(size * 0.86);

  const rawFrames: Buffer[] = [];
  const delays: number[] = [];

  for (let i = 0; i < validBufs.length; i += 1) {
    const srcBuf = validBufs[i]!;
    const basePng = await sharp(srcBuf)
      .resize(baseSize, baseSize, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .ensureAlpha()
      .png()
      .toBuffer();

    const dir = i % 2 === 0 ? -1 : 1;
    let itemKeyframes: Array<{
      scaleX: number;
      scaleY: number;
      rotateDeg: number;
      offsetXRatio: number;
      offsetYRatio: number;
      delayMs: number;
    }>;

    switch (rhythm) {
      case 'rapid-ghost':
        itemKeyframes = [
          {
            scaleX: 0.86,
            scaleY: 0.92,
            rotateDeg: dir * 6.5,
            offsetXRatio: dir * 0.03,
            offsetYRatio: 0.02,
            delayMs: 75,
          },
          {
            scaleX: 1.05,
            scaleY: 1.05,
            rotateDeg: -dir * 2.2,
            offsetXRatio: -dir * 0.015,
            offsetYRatio: -0.015,
            delayMs: 175,
          },
        ];
        break;

      case 'contrast-flip':
        itemKeyframes = [
          {
            scaleX: 0.72,
            scaleY: 1.06,
            rotateDeg: dir * 4.0,
            offsetXRatio: 0,
            offsetYRatio: 0.01,
            delayMs: 65,
          },
          {
            scaleX: 1.08,
            scaleY: 1.04,
            rotateDeg: -dir * 2.0,
            offsetXRatio: 0,
            offsetYRatio: -0.02,
            delayMs: 85,
          },
          {
            scaleX: 1.0,
            scaleY: 1.0,
            rotateDeg: 0,
            offsetXRatio: 0,
            offsetYRatio: 0,
            delayMs: 310,
          },
        ];
        break;

      case 'dramatic-combo':
        itemKeyframes = [
          {
            scaleX: 0.8,
            scaleY: 0.8,
            rotateDeg: dir * 5.0,
            offsetXRatio: 0,
            offsetYRatio: 0.03,
            delayMs: 75,
          },
          {
            scaleX: 1.12,
            scaleY: 1.12,
            rotateDeg: -dir * 3.8,
            offsetXRatio: dir * 0.02,
            offsetYRatio: -0.02,
            delayMs: 90,
          },
          {
            scaleX: 1.02,
            scaleY: 1.02,
            rotateDeg: 0,
            offsetXRatio: 0,
            offsetYRatio: 0,
            delayMs: 390,
          },
        ];
        break;
    }

    for (const kf of itemKeyframes) {
      const w = Math.max(16, Math.round(baseSize * kf.scaleX));
      const h = Math.max(16, Math.round(baseSize * kf.scaleY));
      let pipeline = sharp(basePng).resize(w, h, { fit: 'fill' }).ensureAlpha();
      if (Math.abs(kf.rotateDeg) > 0.15) {
        pipeline = pipeline.rotate(kf.rotateDeg, {
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        });
      }
      const { data: fgRaw, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
      const canvas = Buffer.alloc(size * size * 4);
      const left = Math.round((size - info.width) / 2 + kf.offsetXRatio * size);
      const top = Math.round((size - info.height) / 2 + kf.offsetYRatio * size);
      blitRgbaOntoCanvas(canvas, size, size, fgRaw, info.width, info.height, left, top, 110);
      rawFrames.push(canvas);
      delays.push(kf.delayMs);
    }
  }

  const stacked = Buffer.concat(rawFrames);
  let gifBuf = await sharp(stacked, {
    raw: {
      width: size,
      height: size * rawFrames.length,
      channels: 4,
      pageHeight: size,
    },
  })
    .gif({
      delay: delays,
      loop: 0,
      effort: 7,
      dither: 0.35,
    })
    .toBuffer();

  // Safeguard WeChat 500KB limit for dense photorealistic multi-expression combos
  if (gifBuf.length > 480_000) {
    gifBuf = await sharp(stacked, {
      raw: {
        width: size,
        height: size * rawFrames.length,
        channels: 4,
        pageHeight: size,
      },
    })
      .gif({
        delay: delays,
        loop: 0,
        effort: 8,
        colours: 96,
        dither: 0.25,
      })
      .toBuffer();
  }

  return gifBuf;
}
