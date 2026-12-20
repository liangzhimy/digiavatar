import sharp from 'sharp';

// ============================================================================
// Sticker Factory V2 Craft Composer
// - True transparent RGBA die-cut cutout (border BFS + exact 2D EDT white contour)
// - 3 cutout shapes: die-cut / rounded-card / polaroid
// - 8 viral caption styles (pure layered SVG, zero paint-order fragility)
// - 14 pure-vector SVG decals (no librsvg emoji fallbacks)
// - 4 showcase poster themes (cream-journal / wechat-pop / dark-neon / xhs-cover)
// ============================================================================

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

export const DEFAULT_STICKER_STYLE_CONFIG: StickerStyleConfig = {
  cutoutShape: 'die-cut',
  captionStyle: 'meme-pop',
  decal: 'none',
  textPosition: 'bottom',
  textSize: 'normal',
};

const VALID_CUTOUT_SHAPES = new Set<StickerCutoutShape>(['die-cut', 'rounded-card', 'polaroid']);
const VALID_CAPTION_STYLES = new Set<StickerCaptionStyle>([
  'meme-pop',
  'candy-bubble',
  'ink-pill',
  'cinema-sub',
  'stamp-bold',
  'wechat-classic',
  'neon-glow',
  'clean-none',
]);
const VALID_DECALS = new Set<StickerDecalId>([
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
]);
const VALID_TEXT_POSITIONS = new Set<StickerTextPosition>(['bottom', 'top']);
const VALID_TEXT_SIZES = new Set<StickerTextSize>(['normal', 'large']);
const VALID_POSTER_THEMES = new Set<StickerPosterTheme>([
  'cream-journal',
  'wechat-pop',
  'dark-neon',
  'xhs-cover',
]);

const FONT_STACK = "'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', 'Microsoft YaHei', sans-serif";

export function normalizeStickerStyleConfig(
  input?: Partial<StickerStyleConfig>
): StickerStyleConfig {
  if (!input || typeof input !== 'object') {
    return { ...DEFAULT_STICKER_STYLE_CONFIG };
  }
  return {
    cutoutShape:
      input.cutoutShape && VALID_CUTOUT_SHAPES.has(input.cutoutShape)
        ? input.cutoutShape
        : DEFAULT_STICKER_STYLE_CONFIG.cutoutShape,
    captionStyle:
      input.captionStyle && VALID_CAPTION_STYLES.has(input.captionStyle)
        ? input.captionStyle
        : DEFAULT_STICKER_STYLE_CONFIG.captionStyle,
    decal:
      input.decal && VALID_DECALS.has(input.decal)
        ? input.decal
        : DEFAULT_STICKER_STYLE_CONFIG.decal,
    textPosition:
      input.textPosition && VALID_TEXT_POSITIONS.has(input.textPosition)
        ? input.textPosition
        : DEFAULT_STICKER_STYLE_CONFIG.textPosition,
    textSize:
      input.textSize && VALID_TEXT_SIZES.has(input.textSize)
        ? input.textSize
        : DEFAULT_STICKER_STYLE_CONFIG.textSize,
  };
}

export function normalizeStickerPosterTheme(input?: unknown): StickerPosterTheme {
  if (typeof input === 'string' && VALID_POSTER_THEMES.has(input as StickerPosterTheme)) {
    return input as StickerPosterTheme;
  }
  return 'cream-journal';
}

export function suggestDecalForMood(
  expressionPreset?: string,
  caption?: string
): StickerDecalId {
  const cap = (caption || '').trim();
  if (cap) {
    if (/发财|暴富|锦鲤|红包|许愿|胜意|好运/.test(cap)) return 'clover';
    if (/狂喜|起飞|强推|绝绝子|爆赞|燃|加油|元气/.test(cap)) return 'fire';
    if (/避雷|快逃|哼|嫌弃|气死|生气|怒/.test(cap)) return 'anger';
    if (/裂开|雷|劈|CPU|电量|崩|炸|震撼|麻了/.test(cap)) return 'lightning';
    if (/哭|泪|呜呜|破防|委屈死了|心碎|难过|求哄/.test(cap)) return 'tears';
    if (/女王|大佬|封神|王者|冠军|老板|榜一|VIP/.test(cap)) return 'crown';
    if (/晕|转圈|过载|灵魂出窍|蒙|懵|醉|糊涂|烧干/.test(cap)) return 'dizzy';
    if (/星星眼|好喜欢|真香|必入|惊艳|闪亮|爱了|哇/.test(cap)) return 'star-eyes';
    if (/害羞|脸红|不好意思|羞|暗恋|摸头|晚安/.test(cap)) return 'blush';
    if (/震惊|真的假的|惊呆|观察|啊\?|什么|问号|懂/.test(cap)) return 'question';
    if (/已老实|委屈|放过|摸鱼|稳定|无语|尴尬|求饶/.test(cap)) return 'sweat';
    if (/贴贴|抱抱|比心|哄我|偷看|爱你|心动|甜/.test(cap)) return 'heart';
    if (/略略略|收到|听我|音乐|嗨/.test(cap)) return 'music';
  }

  const preset = (expressionPreset || '').trim().toUpperCase();
  switch (preset) {
    case 'WINK_LEFT':
    case 'WINK_RIGHT':
    case 'WINK':
      return 'sparkle';
    case 'PUCKER':
      return 'heart';
    case 'SMILE_WIDE':
    case 'HAPPY':
      return 'sparkle';
    case 'CORNERS_DOWN':
    case 'LIPS_ROLL_IN':
      return 'sweat';
    case 'SURPRISE':
    case 'SQUINT':
      return 'question';
    case 'DISGUST':
    case 'SNARL':
    case 'ANGRY':
      return 'anger';
    case 'TONGUE_CENTER':
      return 'music';
    default:
      return 'sparkle';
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

function estimateTextUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    // CJK / fullwidth chars count as 1.0, ASCII / punctuation as 0.56
    units += /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/.test(ch) ? 1.0 : 0.56;
  }
  return Math.max(1, units);
}

// ---------- Exact 2D Euclidean Distance Transform (Felzenszwalb & Huttenlocher) ----------

function edt1d(
  f: Float32Array,
  n: number,
  out: Float32Array,
  v: Int32Array,
  z: Float32Array
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -1e20;
  z[1] = 1e20;

  for (let q = 1; q < n; q += 1) {
    let s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    while (s <= z[k]!) {
      k -= 1;
      s = (f[q]! + q * q - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
    }
    k += 1;
    v[k] = q;
    z[k] = s;
    z[k + 1] = 1e20;
  }

  k = 0;
  for (let q = 0; q < n; q += 1) {
    while (z[k + 1]! < q) {
      k += 1;
    }
    const dq = q - v[k]!;
    out[q] = dq * dq + f[v[k]!]!;
  }
}

function computeDistanceField2D(fgMask: Uint8Array, width: number, height: number): Float32Array {
  const INF = 1e12;
  const maxDim = Math.max(width, height);
  const f = new Float32Array(maxDim);
  const d = new Float32Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float32Array(maxDim + 1);
  const tmp = new Float32Array(width * height);
  const dist = new Float32Array(width * height);

  // Pass 1: along columns
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      f[y] = fgMask[y * width + x]! > 0 ? 0 : INF;
    }
    edt1d(f, height, d, v, z);
    for (let y = 0; y < height; y += 1) {
      tmp[y * width + x] = d[y]!;
    }
  }

  // Pass 2: along rows
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width;
    for (let x = 0; x < width; x += 1) {
      f[x] = tmp[rowOff + x]!;
    }
    edt1d(f, width, d, v, z);
    for (let x = 0; x < width; x += 1) {
      dist[rowOff + x] = Math.sqrt(d[x]!);
    }
  }

  return dist;
}

// ---------- Border BFS Studio-White Cutout ----------

function extractDieCutForeground(
  rgba: Buffer,
  width: number,
  height: number
): { cutoutRgba: Buffer; usedFallback: boolean } {
  const total = width * height;
  const bgMask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const isNearWhiteBg = (idx: number): boolean => {
    const off = idx * 4;
    const a = rgba[off + 3]!;
    if (a < 24) return true;
    const r = rgba[off]!;
    const g = rgba[off + 1]!;
    const b = rgba[off + 2]!;
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    // Studio pure white backdrop (#FFFFFF) has very high luminance and minimal warm chroma,
    // protecting cream/beige sweaters and white clothing highlights from being eaten.
    return r >= 241 && g >= 241 && b >= 241 && maxC - minC <= 15;
  };

  const isStrictPureWhite = (idx: number): boolean => {
    const off = idx * 4;
    if (rgba[off + 3]! < 24) return true;
    const r = rgba[off]!;
    const g = rgba[off + 1]!;
    const b = rgba[off + 2]!;
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    return r >= 248 && g >= 248 && b >= 248 && maxC - minC <= 8;
  };

  const tryEnqueue = (idx: number) => {
    if (bgMask[idx] === 0 && isNearWhiteBg(idx)) {
      bgMask[idx] = 1;
      queue[tail] = idx;
      tail += 1;
    }
  };

  // Seed top, left, right borders normally; seed bottom border only on strict pure white
  // so light-colored shoulders/sweaters resting on the bottom edge remain solid.
  for (let x = 0; x < width; x += 1) {
    tryEnqueue(x);
    const botIdx = (height - 1) * width + x;
    if (bgMask[botIdx] === 0 && isStrictPureWhite(botIdx)) {
      bgMask[botIdx] = 1;
      queue[tail] = botIdx;
      tail += 1;
    }
  }
  for (let y = 1; y < height - 1; y += 1) {
    tryEnqueue(y * width);
    tryEnqueue(y * width + (width - 1));
  }

  // 4-connected BFS flood fill
  while (head < tail) {
    const idx = queue[head]!;
    head += 1;
    const x = idx % width;
    const y = (idx - x) / width;

    if (x > 0) tryEnqueue(idx - 1);
    if (x < width - 1) tryEnqueue(idx + 1);
    if (y > 0) tryEnqueue(idx - width);
    if (y < height - 1) tryEnqueue(idx + width);
  }

  const removedRatio = tail / total;
  if (removedRatio < 0.04 || removedRatio > 0.88) {
    return { cutoutRgba: rgba, usedFallback: true };
  }

  const out = Buffer.from(rgba);

  // Zero background pixels
  for (let i = 0; i < total; i += 1) {
    if (bgMask[i] === 1) {
      out[i * 4 + 3] = 0;
    }
  }

  // Soft edge anti-aliasing feathering on adjacent boundary pixels
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (bgMask[idx] === 1) continue;

      let bgNeighbors = 0;
      if (x > 0 && bgMask[idx - 1] === 1) bgNeighbors += 1;
      if (x < width - 1 && bgMask[idx + 1] === 1) bgNeighbors += 1;
      if (y > 0 && bgMask[idx - width] === 1) bgNeighbors += 1;
      if (y < height - 1 && bgMask[idx + width] === 1) bgNeighbors += 1;

      if (bgNeighbors === 0) continue;

      const off = idx * 4;
      const r = out[off]!;
      const g = out[off + 1]!;
      const b = out[off + 2]!;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC - minC;

      if (bgNeighbors >= 3 && minC >= 195 && chroma <= 42) {
        // Isolated near-white 1px speck along boundary
        out[off + 3] = 0;
      } else if (minC >= 205 && chroma <= 36) {
        const t = Math.max(0, Math.min(1, (226 - minC) / 22));
        const softAlpha = Math.round(out[off + 3]! * (0.15 + 0.72 * t));
        out[off + 3] = softAlpha;
      }
    }
  }

  return { cutoutRgba: out, usedFallback: false };
}

// ---------- Pure-Vector SVG Decals (Zero Unicode Emoji) ----------

function buildDecalSvg(decal: StickerDecalId, canvasSize: number, textPosition: StickerTextPosition): Buffer | null {
  if (decal === 'none') return null;

  // Keep decal in upper-right safe zone (top: 22..120, right: 24..120 -> x=384..486, y=24..120)
  // If caption is on top, nudge slightly lower-right so it never collides with top text
  const tx = textPosition === 'top' ? 392 : 388;
  const ty = textPosition === 'top' ? 104 : 26;

  let shapes = '';
  switch (decal) {
    case 'sparkle':
      shapes = `
        <g transform="translate(${tx}, ${ty})">
          <path d="M50 4 C54 30 66 42 92 46 C66 50 54 62 50 88 C46 62 34 50 8 46 C34 42 46 30 50 4 Z"
            fill="#FFD43B" stroke="#FFFFFF" stroke-width="11" stroke-linejoin="round"/>
          <path d="M50 4 C54 30 66 42 92 46 C66 50 54 62 50 88 C46 62 34 50 8 46 C34 42 46 30 50 4 Z"
            fill="#FFD43B" stroke="#E88D14" stroke-width="3" stroke-linejoin="round"/>
          <path d="M22 64 C24 74 29 79 39 81 C29 83 24 88 22 98 C20 88 15 83 5 81 C15 79 20 74 22 64 Z"
            fill="#FFF08A" stroke="#FFFFFF" stroke-width="8" stroke-linejoin="round"/>
          <path d="M22 64 C24 74 29 79 39 81 C29 83 24 88 22 98 C20 88 15 83 5 81 C15 79 20 74 22 64 Z"
            fill="#FFF08A" stroke="#E88D14" stroke-width="2.5" stroke-linejoin="round"/>
          <circle cx="80" cy="18" r="6" fill="#FFE066" stroke="#FFFFFF" stroke-width="5"/>
          <circle cx="80" cy="18" r="5" fill="#FFE066"/>
        </g>`;
      break;
    case 'anger':
      shapes = `
        <g transform="translate(${tx + 4}, ${ty + 6}) rotate(-8 44 44)">
          <g fill="none" stroke="#FFFFFF" stroke-width="18" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 34 Q32 34 34 12"/>
            <path d="M54 12 Q56 34 76 34"/>
            <path d="M12 54 Q32 54 34 76"/>
            <path d="M54 76 Q56 54 76 54"/>
          </g>
          <g fill="none" stroke="#E63946" stroke-width="9" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 34 Q32 34 34 12"/>
            <path d="M54 12 Q56 34 76 34"/>
            <path d="M12 54 Q32 54 34 76"/>
            <path d="M54 76 Q56 54 76 54"/>
          </g>
        </g>`;
      break;
    case 'sweat':
      shapes = `
        <g transform="translate(${tx + 12}, ${ty + 4}) rotate(12 36 44)">
          <path d="M36 6 C54 32 64 48 64 62 C64 78 51 90 36 90 C21 90 8 78 8 62 C8 48 18 32 36 6 Z"
            fill="#38BDF8" stroke="#FFFFFF" stroke-width="12" stroke-linejoin="round"/>
          <path d="M36 6 C54 32 64 48 64 62 C64 78 51 90 36 90 C21 90 8 78 8 62 C8 48 18 32 36 6 Z"
            fill="#38BDF8" stroke="#0284C7" stroke-width="3.5" stroke-linejoin="round"/>
          <path d="M24 58 C22 48 26 38 31 30" fill="none" stroke="#E0F2FE" stroke-width="5.5" stroke-linecap="round"/>
          <circle cx="24" cy="70" r="3.5" fill="#E0F2FE"/>
        </g>`;
      break;
    case 'heart':
      shapes = `
        <g transform="translate(${tx + 2}, ${ty + 6}) rotate(10 46 42)">
          <path d="M46 80 C42 76 10 54 10 30 C10 16 21 8 33 8 C40 8 44 12 46 17 C48 12 52 8 59 8 C71 8 82 16 82 30 C82 54 50 76 46 80 Z"
            fill="#FF4D6D" stroke="#FFFFFF" stroke-width="12" stroke-linejoin="round"/>
          <path d="M46 80 C42 76 10 54 10 30 C10 16 21 8 33 8 C40 8 44 12 46 17 C48 12 52 8 59 8 C71 8 82 16 82 30 C82 54 50 76 46 80 Z"
            fill="#FF4D6D" stroke="#C9184A" stroke-width="3.5" stroke-linejoin="round"/>
          <path d="M24 27 C24 21 29 17 35 17" fill="none" stroke="#FFE5EC" stroke-width="5" stroke-linecap="round"/>
        </g>`;
      break;
    case 'fire':
      shapes = `
        <g transform="translate(${tx + 6}, ${ty + 2})">
          <path d="M46 6 C62 24 76 38 74 60 C72 78 58 90 42 90 C24 90 12 76 12 58 C12 44 20 34 26 26 C26 34 30 38 34 40 C32 24 38 14 46 6 Z"
            fill="#FF5400" stroke="#FFFFFF" stroke-width="12" stroke-linejoin="round"/>
          <path d="M46 6 C62 24 76 38 74 60 C72 78 58 90 42 90 C24 90 12 76 12 58 C12 44 20 34 26 26 C26 34 30 38 34 40 C32 24 38 14 46 6 Z"
            fill="#FF5400" stroke="#C23800" stroke-width="3" stroke-linejoin="round"/>
          <path d="M44 36 C54 48 60 56 58 68 C56 78 49 84 42 84 C33 84 26 77 26 67 C26 58 34 48 44 36 Z"
            fill="#FFBD00"/>
          <path d="M43 56 C48 62 50 67 49 73 C48 78 45 81 42 81 C38 81 35 78 35 73 C35 67 39 62 43 56 Z"
            fill="#FFF3B0"/>
        </g>`;
      break;
    case 'question':
      shapes = `
        <g transform="translate(${tx + 12}, ${ty + 4}) rotate(12 36 44)">
          <path d="M16 30 C16 14 28 6 42 6 C56 6 66 15 66 28 C66 40 56 46 47 51 C42 54 40 58 40 64"
            fill="none" stroke="#FFFFFF" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>
          <circle cx="40" cy="82" r="9.5" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="9"/>
          <path d="M16 30 C16 14 28 6 42 6 C56 6 66 15 66 28 C66 40 56 46 47 51 C42 54 40 58 40 64"
            fill="none" stroke="#7C3AED" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
          <circle cx="40" cy="82" r="7" fill="#7C3AED"/>
        </g>`;
      break;
    case 'music':
      shapes = `
        <g transform="translate(${tx + 4}, ${ty + 8}) rotate(-8 46 44)">
          <g stroke="#FFFFFF" stroke-width="14" stroke-linecap="round" stroke-linejoin="round" fill="#FFFFFF">
            <path d="M32 68 L32 20 L74 12 L74 60" fill="none"/>
            <ellipse cx="22" cy="70" rx="13" ry="10"/>
            <ellipse cx="64" cy="62" rx="13" ry="10"/>
          </g>
          <path d="M32 68 L32 20 L74 12 L74 60" fill="none" stroke="#EC4899" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M32 32 L74 24" fill="none" stroke="#EC4899" stroke-width="7" stroke-linecap="round"/>
          <ellipse cx="22" cy="70" rx="12" ry="9" fill="#EC4899" stroke="#BE185D" stroke-width="2.5"/>
          <ellipse cx="64" cy="62" rx="12" ry="9" fill="#EC4899" stroke="#BE185D" stroke-width="2.5"/>
        </g>`;
      break;
    case 'clover':
      shapes = `
        <g transform="translate(${tx + 4}, ${ty + 4}) rotate(-6 46 46)">
          <g fill="#10B981" stroke="#FFFFFF" stroke-width="12" stroke-linejoin="round" stroke-linecap="round">
            <circle cx="46" cy="24" r="16"/>
            <circle cx="68" cy="46" r="16"/>
            <circle cx="46" cy="68" r="16"/>
            <circle cx="24" cy="46" r="16"/>
            <path d="M46 68 Q48 84 62 90" fill="none"/>
          </g>
          <path d="M46 66 Q48 82 62 88" fill="none" stroke="#059669" stroke-width="6.5" stroke-linecap="round"/>
          <circle cx="46" cy="24" r="15.5" fill="#10B981" stroke="#059669" stroke-width="2.5"/>
          <circle cx="68" cy="46" r="15.5" fill="#10B981" stroke="#059669" stroke-width="2.5"/>
          <circle cx="46" cy="68" r="15.5" fill="#10B981" stroke="#059669" stroke-width="2.5"/>
          <circle cx="24" cy="46" r="15.5" fill="#10B981" stroke="#059669" stroke-width="2.5"/>
          <circle cx="46" cy="46" r="7" fill="#FBBF24"/>
        </g>`;
      break;
    case 'tears':
      shapes = `
        <g transform="translate(${tx + 2}, ${ty + 4})">
          <g stroke="#FFFFFF" stroke-width="11" stroke-linejoin="round" fill="#38BDF8">
            <path d="M16 48 C22 22 44 10 62 12 C50 24 44 36 38 56 C34 66 20 66 16 56 Z"/>
            <path d="M44 62 C54 42 74 34 90 38 C78 48 70 60 64 76 C60 85 46 84 43 74 Z"/>
            <circle cx="76" cy="18" r="7"/>
          </g>
          <path d="M16 48 C22 22 44 10 62 12 C50 24 44 36 38 56 C34 66 20 66 16 56 Z"
            fill="#38BDF8" stroke="#0284C7" stroke-width="3" stroke-linejoin="round"/>
          <path d="M44 62 C54 42 74 34 90 38 C78 48 70 60 64 76 C60 85 46 84 43 74 Z"
            fill="#0EA5E9" stroke="#0369A1" stroke-width="3" stroke-linejoin="round"/>
          <circle cx="76" cy="18" r="6.5" fill="#7DD3FC" stroke="#0284C7" stroke-width="2.5"/>
          <path d="M26 48 C30 34 38 25 48 20" fill="none" stroke="#E0F2FE" stroke-width="4" stroke-linecap="round"/>
          <path d="M54 66 C59 54 67 48 76 44" fill="none" stroke="#E0F2FE" stroke-width="3.5" stroke-linecap="round"/>
        </g>`;
      break;
    case 'lightning':
      shapes = `
        <g transform="translate(${tx + 8}, ${ty + 2}) rotate(8 42 46)">
          <polygon points="50,4 16,52 40,52 28,90 74,40 48,40"
            fill="#FACC15" stroke="#FFFFFF" stroke-width="13" stroke-linejoin="round"/>
          <polygon points="50,4 16,52 40,52 28,90 74,40 48,40"
            fill="#FACC15" stroke="#EA580C" stroke-width="3.5" stroke-linejoin="round"/>
          <polygon points="48,15 28,46 44,46 37,72 62,45 45,45" fill="#FEF08A"/>
        </g>`;
      break;
    case 'crown':
      shapes = `
        <g transform="translate(${tx + 2}, ${ty + 10}) rotate(10 46 38)">
          <path d="M12 68 L8 24 L30 42 L46 14 L62 42 L84 24 L80 68 Z"
            fill="#FBBF24" stroke="#FFFFFF" stroke-width="12" stroke-linejoin="round"/>
          <path d="M12 68 L8 24 L30 42 L46 14 L62 42 L84 24 L80 68 Z"
            fill="#FBBF24" stroke="#D97706" stroke-width="3.5" stroke-linejoin="round"/>
          <rect x="12" y="62" width="68" height="10" rx="5" fill="#F59E0B" stroke="#B45309" stroke-width="2.5"/>
          <circle cx="8" cy="21" r="5.5" fill="#FDE047" stroke="#D97706" stroke-width="2"/>
          <circle cx="46" cy="11" r="6.5" fill="#FDE047" stroke="#D97706" stroke-width="2"/>
          <circle cx="84" cy="21" r="5.5" fill="#FDE047" stroke="#D97706" stroke-width="2"/>
          <circle cx="46" cy="52" r="5.5" fill="#EF4444" stroke="#FFFFFF" stroke-width="2"/>
          <circle cx="26" cy="54" r="4" fill="#38BDF8"/>
          <circle cx="66" cy="54" r="4" fill="#38BDF8"/>
        </g>`;
      break;
    case 'blush':
      shapes = `
        <g transform="translate(${tx + 2}, ${ty + 16}) rotate(-6 46 32)">
          <ellipse cx="46" cy="34" rx="40" ry="24" fill="#FDA4AF" stroke="#FFFFFF" stroke-width="12"/>
          <ellipse cx="46" cy="34" rx="39" ry="23" fill="#FDA4AF" stroke="#FB7185" stroke-width="3"/>
          <g stroke="#F43F5E" stroke-width="5.5" stroke-linecap="round">
            <path d="M22 44 L34 22"/>
            <path d="M40 46 L52 22"/>
            <path d="M58 44 L70 22"/>
          </g>
        </g>`;
      break;
    case 'dizzy':
      shapes = `
        <g transform="translate(${tx + 4}, ${ty + 4})">
          <path d="M46 46 C46 39 54 39 55 46 C56 56 42 60 35 52 C27 42 33 27 46 25 C63 22 74 37 71 54 C67 74 44 82 26 73 C10 64 7 42 16 24"
            fill="none" stroke="#FFFFFF" stroke-width="17" stroke-linecap="round"/>
          <path d="M46 46 C46 39 54 39 55 46 C56 56 42 60 35 52 C27 42 33 27 46 25 C63 22 74 37 71 54 C67 74 44 82 26 73 C10 64 7 42 16 24"
            fill="none" stroke="#9333EA" stroke-width="8" stroke-linecap="round"/>
          <circle cx="76" cy="20" r="6" fill="#F59E0B" stroke="#FFFFFF" stroke-width="4.5"/>
          <circle cx="76" cy="20" r="5" fill="#F59E0B"/>
          <circle cx="20" cy="80" r="5" fill="#EC4899" stroke="#FFFFFF" stroke-width="4"/>
          <circle cx="20" cy="80" r="4" fill="#EC4899"/>
        </g>`;
      break;
    case 'star-eyes':
      shapes = `
        <g transform="translate(${tx + 2}, ${ty + 4})">
          <polygon points="48,4 58,31 86,31 63,48 72,76 48,59 24,76 33,48 10,31 38,31"
            fill="#FDE047" stroke="#FFFFFF" stroke-width="12" stroke-linejoin="round"/>
          <polygon points="48,4 58,31 86,31 63,48 72,76 48,59 24,76 33,48 10,31 38,31"
            fill="#FDE047" stroke="#EA580C" stroke-width="3.5" stroke-linejoin="round"/>
          <polygon points="48,22 53,36 68,36 56,45 60,59 48,50 36,59 40,45 28,36 43,36"
            fill="#FB7185"/>
          <circle cx="48" cy="43" r="5" fill="#FFFFFF"/>
          <polygon points="18,68 21,76 29,76 22,81 25,89 18,84 11,89 14,81 7,76 15,76"
            fill="#38BDF8" stroke="#FFFFFF" stroke-width="6" stroke-linejoin="round"/>
          <polygon points="18,68 21,76 29,76 22,81 25,89 18,84 11,89 14,81 7,76 15,76"
            fill="#38BDF8"/>
        </g>`;
      break;
  }

  return Buffer.from(
    `<svg width="${canvasSize}" height="${canvasSize}" xmlns="http://www.w3.org/2000/svg">${shapes}</svg>`
  );
}

// ---------- 8 High-Craft Caption Styles ----------

function buildCaptionSvg(
  caption: string,
  style: StickerStyleConfig,
  canvasSize: number
): Buffer | null {
  const clean = caption.trim().slice(0, 14);
  if (!clean || style.captionStyle === 'clean-none') {
    return null;
  }

  const units = estimateTextUnits(clean);
  let baseFont = units <= 4.2 ? 54 : units <= 6.5 ? 46 : units <= 8.5 ? 38 : 32;
  if (style.captionStyle === 'meme-pop' || style.captionStyle === 'wechat-classic') {
    baseFont += 4;
  }
  if (style.textSize === 'large') {
    baseFont = Math.round(baseFont * 1.14);
  }
  // Keep within safe horizontal bounds (max 432px text width)
  const maxFontForWidth = Math.floor(432 / units);
  const fontSize = Math.max(24, Math.min(62, baseFont, maxFontForWidth));

  const isPolaroidBottom = style.cutoutShape === 'polaroid' && style.textPosition === 'bottom';
  const centerY =
    style.textPosition === 'top' ? 62 : isPolaroidBottom ? 444 : 448;
  const baselineY = Math.round(centerY + fontSize * 0.35);
  const safeText = escapeXml(clean);

  const approxTextW = Math.round(units * fontSize);
  const pillW = Math.min(452, Math.max(176, approxTextW + 76));
  const pillH = Math.min(82, Math.max(58, Math.round(fontSize * 1.62)));
  const pillX = Math.round((canvasSize - pillW) / 2);
  const pillY = Math.round(centerY - pillH / 2);

  switch (style.captionStyle) {
    case 'meme-pop': {
      // Double-layer thick dark stroke + outer white sticker contour + warm yellow fill, playful tilt
      return Buffer.from(
        `<svg width="${canvasSize}" height="${canvasSize}" xmlns="http://www.w3.org/2000/svg">
          <g transform="rotate(-2.5 256 ${centerY})">
            <text x="256" y="${baselineY + 5}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="900" fill="#1C1612" fill-opacity="0.28" stroke="#1C1612" stroke-opacity="0.28" stroke-width="18" stroke-linejoin="round">${safeText}</text>
            <text x="256" y="${baselineY}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="900" fill="none" stroke="#FFFFFF" stroke-width="21" stroke-linejoin="round" stroke-linecap="round">${safeText}</text>
            <text x="256" y="${baselineY}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="900" fill="#1C1612" stroke="#1C1612" stroke-width="14" stroke-linejoin="round" stroke-linecap="round">${safeText}</text>
            <text x="256" y="${baselineY}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="900" fill="#FFE45E">${safeText}</text>
          </g>
        </svg>`
      );
    }

    case 'candy-bubble': {
      const rx = Math.round(pillH / 2);
      const tailPoints =
        style.textPosition === 'top'
          ? `${242},${pillY + pillH - 2} ${270},${pillY + pillH - 2} ${256},${pillY + pillH + 14}`
          : `${242},${pillY + 2} ${270},${pillY + 2} ${256},${pillY - 14}`;
      return Buffer.from(
        `<svg width="${canvasSize}" height="${canvasSize}" xmlns="http://www.w3.org/2000/svg">
          <g>
            <rect x="${pillX - 4}" y="${pillY - 4}" width="${pillW + 8}" height="${pillH + 8}" rx="${rx + 4}" fill="#FFFFFF"/>
            <polygon points="${tailPoints}" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="8" stroke-linejoin="round"/>
            <rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="${rx}" fill="#FFF1F5" stroke="#FF7597" stroke-width="4"/>
            <polygon points="${tailPoints}" fill="#FFF1F5" stroke="#FF7597" stroke-width="4" stroke-linejoin="round"/>
            <rect x="${pillX + 3}" y="${pillY + 3}" width="${pillW - 6}" height="${pillH - 6}" rx="${Math.max(8, rx - 3)}" fill="#FFF1F5"/>
            <text x="256" y="${baselineY}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="800" fill="#8A1C4A">${safeText}</text>
          </g>
        </svg>`
      );
    }

    case 'ink-pill': {
      const rx = Math.round(pillH / 2);
      return Buffer.from(
        `<svg width="${canvasSize}" height="${canvasSize}" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <filter id="inkSh" x="-12%" y="-20%" width="124%" height="150%">
              <feDropShadow dx="0" dy="4" stdDeviation="5" flood-color="#161513" flood-opacity="0.28"/>
            </filter>
          </defs>
          <rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="${rx}" fill="#161513" fill-opacity="0.93" stroke="#FFFFFF" stroke-width="5" filter="url(#inkSh)"/>
          <text x="256" y="${baselineY}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="800" fill="#FFF8E7">${safeText}</text>
        </svg>`
      );
    }

    case 'cinema-sub': {
      const barH = Math.min(70, Math.max(54, Math.round(fontSize * 1.52)));
      const barW = Math.min(484, Math.max(260, approxTextW + 116));
      const barX = Math.round((canvasSize - barW) / 2);
      const barY = Math.round(centerY - barH / 2);
      const ruleW = Math.min(barW - 64, Math.max(110, approxTextW + 24));
      const ruleX = Math.round((canvasSize - ruleW) / 2);
      return Buffer.from(
        `<svg width="${canvasSize}" height="${canvasSize}" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <linearGradient id="cineGrad" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stop-color="#141312" stop-opacity="0"/>
              <stop offset="18%" stop-color="#141312" stop-opacity="0.86"/>
              <stop offset="82%" stop-color="#141312" stop-opacity="0.86"/>
              <stop offset="100%" stop-color="#141312" stop-opacity="0"/>
            </linearGradient>
          </defs>
          <rect x="${barX}" y="${barY}" width="${barW}" height="${barH}" rx="18" fill="url(#cineGrad)"/>
          <line x1="${ruleX}" y1="${barY + 5}" x2="${ruleX + ruleW}" y2="${barY + 5}" stroke="#E6C999" stroke-width="1.5" stroke-opacity="0.72"/>
          <line x1="${ruleX}" y1="${barY + barH - 5}" x2="${ruleX + ruleW}" y2="${barY + barH - 5}" stroke="#E6C999" stroke-width="1.5" stroke-opacity="0.72"/>
          <text x="256" y="${baselineY + 2}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${Math.round(fontSize * 0.92)}" font-weight="700" fill="#000000" fill-opacity="0.5">${safeText}</text>
          <text x="256" y="${baselineY}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${Math.round(fontSize * 0.92)}" font-weight="700" fill="#FFFFFF" letter-spacing="1.5">${safeText}</text>
        </svg>`
      );
    }

    case 'stamp-bold': {
      const boxW = Math.min(444, Math.max(176, approxTextW + 64));
      const boxH = Math.min(78, Math.max(54, Math.round(fontSize * 1.54)));
      const boxX = Math.round((canvasSize - boxW) / 2);
      const boxY = Math.round(centerY - boxH / 2);
      return Buffer.from(
        `<svg width="${canvasSize}" height="${canvasSize}" xmlns="http://www.w3.org/2000/svg">
          <g transform="rotate(-3 256 ${centerY})">
            <rect x="${boxX - 6}" y="${boxY - 6}" width="${boxW + 12}" height="${boxH + 12}" rx="15" fill="#FFFFFF"/>
            <rect x="${boxX}" y="${boxY}" width="${boxW}" height="${boxH}" rx="10" fill="#E63946"/>
            <rect x="${boxX + 5}" y="${boxY + 5}" width="${boxW - 10}" height="${boxH - 10}" rx="6" fill="none" stroke="#FFFFFF" stroke-opacity="0.72" stroke-width="2" stroke-dasharray="6 4"/>
            <text x="256" y="${baselineY}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="900" fill="#FFFFFF">${safeText}</text>
          </g>
        </svg>`
      );
    }

    case 'wechat-classic': {
      // Iconic WeChat group meme font: crisp bold #111111 fill + thick pure white stroke (layered for librsvg) + subtle drop shadow
      return Buffer.from(
        `<svg width="${canvasSize}" height="${canvasSize}" xmlns="http://www.w3.org/2000/svg">
          <g>
            <text x="256" y="${baselineY + 4}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="900" fill="#000000" fill-opacity="0.22" stroke="#000000" stroke-opacity="0.22" stroke-width="16" stroke-linejoin="round">${safeText}</text>
            <text x="256" y="${baselineY}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="900" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="18" stroke-linejoin="round" stroke-linecap="round">${safeText}</text>
            <text x="256" y="${baselineY}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="900" fill="#111111">${safeText}</text>
          </g>
        </svg>`
      );
    }

    case 'neon-glow': {
      // Dark translucent neon pill + vivid cyan (#22D3EE) outer stroke / magenta (#F472B6) accent + crisp white core text
      const rx = Math.round(pillH / 2);
      return Buffer.from(
        `<svg width="${canvasSize}" height="${canvasSize}" xmlns="http://www.w3.org/2000/svg">
          <defs>
            <filter id="neonAura" x="-16%" y="-26%" width="132%" height="160%">
              <feDropShadow dx="0" dy="0" stdDeviation="6" flood-color="#22D3EE" flood-opacity="0.55"/>
            </filter>
          </defs>
          <rect x="${pillX - 4}" y="${pillY - 4}" width="${pillW + 8}" height="${pillH + 8}" rx="${rx + 4}" fill="none" stroke="#F472B6" stroke-width="4" stroke-opacity="0.88"/>
          <rect x="${pillX}" y="${pillY}" width="${pillW}" height="${pillH}" rx="${rx}" fill="#0F172A" fill-opacity="0.90" stroke="#22D3EE" stroke-width="4.5" filter="url(#neonAura)"/>
          <text x="258" y="${baselineY + 2}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="900" fill="#F472B6" stroke="#F472B6" stroke-width="5" stroke-linejoin="round" fill-opacity="0.85" stroke-opacity="0.75">${safeText}</text>
          <text x="256" y="${baselineY}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="900" fill="#22D3EE" stroke="#22D3EE" stroke-width="6" stroke-linejoin="round">${safeText}</text>
          <text x="256" y="${baselineY}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${fontSize}" font-weight="900" fill="#FFFFFF">${safeText}</text>
        </svg>`
      );
    }
  }
}

// ---------- Main Sticker Renderer ----------

async function renderDieCutLayers(
  rawBuf: Buffer,
  canvasSize: number
): Promise<Array<{ input: Buffer; top: number; left: number }>> {
  const innerSize = 440;
  const pad = Math.floor((canvasSize - innerSize) / 2); // 36

  const { data: rawRgba } = await sharp(rawBuf)
    .resize(innerSize, innerSize, { fit: 'cover', position: 'attention' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { cutoutRgba, usedFallback } = extractDieCutForeground(rawRgba, innerSize, innerSize);

  let fgInnerRgba: Buffer;
  if (usedFallback) {
    // Graceful soft rounded squircle cutout fallback (rx=80)
    const squircleMask = Buffer.from(
      `<svg width="${innerSize}" height="${innerSize}" xmlns="http://www.w3.org/2000/svg">
        <rect x="0" y="0" width="${innerSize}" height="${innerSize}" rx="80" ry="80" fill="#ffffff"/>
      </svg>`
    );
    fgInnerRgba = await sharp(rawRgba, {
      raw: { width: innerSize, height: innerSize, channels: 4 },
    })
      .composite([{ input: squircleMask, blend: 'dest-in' }])
      .ensureAlpha()
      .raw()
      .toBuffer();
  } else {
    fgInnerRgba = cutoutRgba;
  }

  // Place foreground onto 512x512 RGBA canvas & build binary fgMask for EDT
  const fgCanvas = Buffer.alloc(canvasSize * canvasSize * 4);
  const fgMask = new Uint8Array(canvasSize * canvasSize);

  for (let y = 0; y < innerSize; y += 1) {
    const srcRow = y * innerSize * 4;
    const dstRow = ((y + pad) * canvasSize + pad) * 4;
    fgInnerRgba.copy(fgCanvas, dstRow, srcRow, srcRow + innerSize * 4);
    const maskRow = (y + pad) * canvasSize + pad;
    for (let x = 0; x < innerSize; x += 1) {
      if (fgInnerRgba[srcRow + x * 4 + 3]! >= 128) {
        fgMask[maskRow + x] = 1;
      }
    }
  }

  // Exact 2D Euclidean Distance Transform on 512x512 alpha mask
  const dist = computeDistanceField2D(fgMask, canvasSize, canvasSize);

  // Build pure white 13px die-cut border with subtle #E2DDD5 1px hairline
  const borderRgba = Buffer.alloc(canvasSize * canvasSize * 4);
  const shadowRgba = Buffer.alloc(canvasSize * canvasSize * 4);
  const shadowDy = 5;

  for (let y = 0; y < canvasSize; y += 1) {
    for (let x = 0; x < canvasSize; x += 1) {
      const idx = y * canvasSize + x;
      const d = dist[idx]!;
      const off = idx * 4;

      if (d <= 12.0) {
        borderRgba[off] = 255;
        borderRgba[off + 1] = 255;
        borderRgba[off + 2] = 255;
        borderRgba[off + 3] = 255;
      } else if (d <= 13.1) {
        const t = (d - 12.0) / 1.1;
        borderRgba[off] = Math.round(255 - 29 * t); // -> 226 (#E2)
        borderRgba[off + 1] = Math.round(255 - 34 * t); // -> 221 (#DD)
        borderRgba[off + 2] = Math.round(255 - 42 * t); // -> 213 (#D5)
        borderRgba[off + 3] = 255;
      } else if (d <= 14.1) {
        const alpha = Math.max(0, Math.min(255, Math.round((14.1 - d) * 255)));
        borderRgba[off] = 226;
        borderRgba[off + 1] = 221;
        borderRgba[off + 2] = 213;
        borderRgba[off + 3] = alpha;
      }

      // Drop shadow offset dy=+5 (sample from y - shadowDy)
      const sy = y - shadowDy;
      if (sy >= 0) {
        const sd = dist[sy * canvasSize + x]!;
        if (sd <= 13.5) {
          shadowRgba[off] = 22;
          shadowRgba[off + 1] = 21;
          shadowRgba[off + 2] = 19;
          shadowRgba[off + 3] = 56; // ~0.22 opacity
        }
      }
    }
  }

  const [shadowPng, borderPng, fgPng] = await Promise.all([
    sharp(shadowRgba, { raw: { width: canvasSize, height: canvasSize, channels: 4 } })
      .blur(6)
      .png()
      .toBuffer(),
    sharp(borderRgba, { raw: { width: canvasSize, height: canvasSize, channels: 4 } })
      .png()
      .toBuffer(),
    sharp(fgCanvas, { raw: { width: canvasSize, height: canvasSize, channels: 4 } })
      .png()
      .toBuffer(),
  ]);

  return [
    { input: shadowPng, top: 0, left: 0 },
    { input: borderPng, top: 0, left: 0 },
    { input: fgPng, top: 0, left: 0 },
  ];
}

async function renderRoundedCardLayers(
  rawBuf: Buffer,
  canvasSize: number
): Promise<Array<{ input: Buffer; top: number; left: number }>> {
  const innerSize = 456;
  const pad = Math.floor((canvasSize - innerSize) / 2); // 28

  const roundedMask = Buffer.from(
    `<svg width="${innerSize}" height="${innerSize}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${innerSize}" height="${innerSize}" rx="58" ry="58" fill="#ffffff"/>
    </svg>`
  );

  const photo = await sharp(rawBuf)
    .resize(innerSize, innerSize, { fit: 'cover', position: 'attention' })
    .ensureAlpha()
    .composite([{ input: roundedMask, blend: 'dest-in' }])
    .png()
    .toBuffer();

  const frameSvg = Buffer.from(
    `<svg width="${canvasSize}" height="${canvasSize}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="cardSh" x="-10%" y="-10%" width="120%" height="124%">
          <feDropShadow dx="0" dy="5" stdDeviation="7" flood-color="#161513" flood-opacity="0.22"/>
        </filter>
      </defs>
      <rect x="${pad - 10}" y="${pad - 10}" width="${innerSize + 20}" height="${innerSize + 20}" rx="68" ry="68" fill="#FFFFFF" stroke="#E5E0D8" stroke-width="3" filter="url(#cardSh)"/>
    </svg>`
  );

  return [
    { input: frameSvg, top: 0, left: 0 },
    { input: photo, top: pad, left: pad },
  ];
}

async function renderPolaroidLayers(
  rawBuf: Buffer,
  canvasSize: number
): Promise<Array<{ input: Buffer; top: number; left: number }>> {
  const photoW = 420;
  const photoH = 364;
  const photoLeft = Math.floor((canvasSize - photoW) / 2); // 46
  const photoTop = 36;

  const photoMask = Buffer.from(
    `<svg width="${photoW}" height="${photoH}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${photoW}" height="${photoH}" rx="8" ry="8" fill="#ffffff"/>
    </svg>`
  );

  const photo = await sharp(rawBuf)
    .resize(photoW, photoH, { fit: 'cover', position: 'attention' })
    .ensureAlpha()
    .composite([{ input: photoMask, blend: 'dest-in' }])
    .png()
    .toBuffer();

  const frameSvg = Buffer.from(
    `<svg width="${canvasSize}" height="${canvasSize}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="polSh" x="-10%" y="-10%" width="120%" height="124%">
          <feDropShadow dx="0" dy="6" stdDeviation="8" flood-color="#161513" flood-opacity="0.22"/>
        </filter>
      </defs>
      <rect x="26" y="16" width="460" height="480" rx="16" fill="#FFFDF8" stroke="#E5DDD0" stroke-width="2.5" filter="url(#polSh)"/>
      <rect x="${photoLeft - 2}" y="${photoTop - 2}" width="${photoW + 4}" height="${photoH + 4}" rx="10" fill="none" stroke="#E8E1D6" stroke-width="2"/>
    </svg>`
  );

  return [
    { input: frameSvg, top: 0, left: 0 },
    { input: photo, top: photoTop, left: photoLeft },
  ];
}

export async function renderStickerCardPng(
  rawBuf: Buffer,
  caption: string,
  styleConfig?: Partial<StickerStyleConfig>
): Promise<Buffer> {
  const size = 512;
  const style = normalizeStickerStyleConfig(styleConfig);

  try {
    const baseLayers =
      style.cutoutShape === 'rounded-card'
        ? await renderRoundedCardLayers(rawBuf, size)
        : style.cutoutShape === 'polaroid'
          ? await renderPolaroidLayers(rawBuf, size)
          : await renderDieCutLayers(rawBuf, size);

    const layers: Array<{ input: Buffer; top: number; left: number }> = [...baseLayers];

    const decalSvg = buildDecalSvg(style.decal, size, style.textPosition);
    if (decalSvg) {
      layers.push({ input: decalSvg, top: 0, left: 0 });
    }

    const captionSvg = buildCaptionSvg(caption, style, size);
    if (captionSvg) {
      layers.push({ input: captionSvg, top: 0, left: 0 });
    }

    return await sharp({
      create: {
        width: size,
        height: size,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .composite(layers)
      .png()
      .toBuffer();
  } catch {
    return rawBuf;
  }
}

// ---------- 4 Showcase Poster Themes ----------

export async function renderStickerPosterPng(
  stickerBufs: Buffer[],
  title: string,
  subtitle: string,
  theme?: StickerPosterTheme
): Promise<Buffer> {
  if (stickerBufs.length === 0) return Buffer.alloc(0);
  const resolvedTheme = normalizeStickerPosterTheme(theme);

  try {
    if (resolvedTheme === 'xhs-cover') {
      return await renderXhsCoverPoster(stickerBufs, title, subtitle);
    }

    const count = stickerBufs.length;
    const cols = count <= 4 ? 2 : 4;
    const rows = Math.ceil(count / cols);
    const tile = count <= 4 ? 320 : count <= 8 ? 280 : 240;
    const gap = count <= 8 ? 24 : 20;
    const padX = 44;
    const headerH = 148;
    const footerH = 56;
    const width = padX * 2 + cols * tile + (cols - 1) * gap;
    const height = headerH + rows * tile + (rows - 1) * gap + footerH;

    const safeTitle = escapeXml(title.slice(0, 32));
    const safeSub = escapeXml(subtitle.slice(0, 48));

    let bgColor = { r: 250, g: 246, b: 238, alpha: 1 };
    let bgSvgStr = '';

    const tileRects: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const x = padX + c * (tile + gap);
      const y = headerH + r * (tile + gap);
      if (resolvedTheme === 'cream-journal') {
        tileRects.push(
          `<rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="28" fill="#FFFFFF" stroke="#E9E1D3" stroke-width="2"/>`
        );
      } else if (resolvedTheme === 'wechat-pop') {
        tileRects.push(
          `<rect x="${x + 6}" y="${y + 6}" width="${tile}" height="${tile}" rx="24" fill="#161513"/>` +
            `<rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="24" fill="#FFFFFF" stroke="#161513" stroke-width="3.5"/>`
        );
      } else {
        // dark-neon
        tileRects.push(
          `<rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="26" fill="#1E1C24" fill-opacity="0.88" stroke="#343040" stroke-width="1.5"/>`
        );
      }
    }

    if (resolvedTheme === 'cream-journal') {
      bgColor = { r: 250, g: 246, b: 238, alpha: 1 };
      bgSvgStr = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern id="dotGrid" width="24" height="24" patternUnits="userSpaceOnUse">
            <circle cx="12" cy="12" r="1.4" fill="#DDD5C5"/>
          </pattern>
        </defs>
        <rect width="${width}" height="${height}" fill="#FAF6EE"/>
        <rect width="${width}" height="${height}" fill="url(#dotGrid)"/>
        <rect x="${padX}" y="24" width="142" height="28" rx="14" fill="#1E1B18"/>
        <text x="${padX + 71}" y="43" text-anchor="middle" font-family="${FONT_STACK}" font-size="13" font-weight="700" fill="#F9E7C4">3D 表情包图鉴</text>
        <text x="${padX}" y="90" font-family="${FONT_STACK}" font-size="34" font-weight="800" fill="#1C1917">${safeTitle}</text>
        <text x="${padX}" y="122" font-family="${FONT_STACK}" font-size="17" fill="#736B60">${safeSub}</text>
        <line x1="${padX}" y1="${headerH - 12}" x2="${width - padX}" y2="${headerH - 12}" stroke="#E5DEC9" stroke-width="1.5"/>
        ${tileRects.join('')}
        <text x="${padX}" y="${height - 20}" font-family="${FONT_STACK}" font-size="13" fill="#9A9185">透明底白边贴纸 · 微信 / 小红书通用</text>
        <text x="${width - padX}" y="${height - 20}" text-anchor="end" font-family="${FONT_STACK}" font-size="14" font-weight="700" fill="#7D7468">Musea · 3D 表情包工厂</text>
      </svg>`;
    } else if (resolvedTheme === 'wechat-pop') {
      bgColor = { r: 255, g: 244, b: 184, alpha: 1 };
      bgSvgStr = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern id="popDots" width="20" height="20" patternUnits="userSpaceOnUse">
            <circle cx="10" cy="10" r="2" fill="#F2D863"/>
          </pattern>
        </defs>
        <rect width="${width}" height="${height}" fill="#FFF4B8"/>
        <rect width="${width}" height="${height}" fill="url(#popDots)"/>
        <rect x="${padX + 6}" y="26" width="${width - padX * 2}" height="96" rx="20" fill="#161513"/>
        <rect x="${padX}" y="20" width="${width - padX * 2}" height="96" rx="20" fill="#161513" stroke="#161513" stroke-width="3"/>
        <rect x="${width - padX - 146}" y="34" width="128" height="30" rx="15" fill="#FFE566"/>
        <text x="${width - padX - 82}" y="54" text-anchor="middle" font-family="${FONT_STACK}" font-size="14" font-weight="900" fill="#161513">斗图必备</text>
        <text x="${padX + 24}" y="66" font-family="${FONT_STACK}" font-size="32" font-weight="900" fill="#FFE566">${safeTitle}</text>
        <text x="${padX + 24}" y="98" font-family="${FONT_STACK}" font-size="16" font-weight="600" fill="#F5F3EE">${safeSub}</text>
        ${tileRects.join('')}
        <text x="${width - padX}" y="${height - 18}" text-anchor="end" font-family="${FONT_STACK}" font-size="15" font-weight="900" fill="#161513">Musea · 3D 表情包工厂</text>
      </svg>`;
    } else {
      // dark-neon
      bgColor = { r: 20, g: 19, b: 22, alpha: 1 };
      bgSvgStr = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <radialGradient id="glowViolet" cx="18%" cy="14%" r="55%">
            <stop offset="0%" stop-color="#8B5CF6" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#141316" stop-opacity="0"/>
          </radialGradient>
          <radialGradient id="glowEmerald" cx="85%" cy="84%" r="50%">
            <stop offset="0%" stop-color="#10B981" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="#141316" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <rect width="${width}" height="${height}" fill="#141316"/>
        <rect width="${width}" height="${height}" fill="url(#glowViolet)"/>
        <rect width="${width}" height="${height}" fill="url(#glowEmerald)"/>
        <rect x="${padX}" y="24" width="164" height="28" rx="14" fill="#282338" stroke="#6D28D9" stroke-width="1.5"/>
        <text x="${padX + 82}" y="43" text-anchor="middle" font-family="${FONT_STACK}" font-size="13" font-weight="700" fill="#DDD6FE">DARKROOM STICKER</text>
        <text x="${padX}" y="90" font-family="${FONT_STACK}" font-size="34" font-weight="800" fill="#FAFAFA">${safeTitle}</text>
        <text x="${padX}" y="122" font-family="${FONT_STACK}" font-size="17" fill="#A19CAE">${safeSub}</text>
        ${tileRects.join('')}
        <text x="${padX}" y="${height - 20}" font-family="${FONT_STACK}" font-size="13" fill="#6F6A7D">高对比白边透明贴纸预览</text>
        <text x="${width - padX}" y="${height - 20}" text-anchor="end" font-family="${FONT_STACK}" font-size="14" font-weight="700" fill="#C4B5FD">Musea · 3D 表情包工厂</text>
      </svg>`;
    }

    const composites: Array<{ input: Buffer; top: number; left: number }> = [
      { input: Buffer.from(bgSvgStr), top: 0, left: 0 },
    ];

    const innerTile = tile - 16;
    for (let i = 0; i < count; i += 1) {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const resized = await sharp(stickerBufs[i]!)
        .resize(innerTile, innerTile, {
          fit: 'contain',
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .png()
        .toBuffer();
      composites.push({
        input: resized,
        top: headerH + r * (tile + gap) + 8,
        left: padX + c * (tile + gap) + 8,
      });
    }

    return await sharp({
      create: { width, height, channels: 4, background: bgColor },
    })
      .composite(composites)
      .png()
      .toBuffer();
  } catch {
    return stickerBufs[0] || Buffer.alloc(0);
  }
}

async function renderXhsCoverPoster(
  stickerBufs: Buffer[],
  title: string,
  subtitle: string
): Promise<Buffer> {
  const count = stickerBufs.length;
  const isDense = count > 8;
  const isLarge = count > 4;
  // Exact 3:4 portrait Xiaohongshu cover ratios (900x1200 for <=4, 1080x1440 for 5..16)
  const width = isLarge ? 1080 : 900;
  const height = isLarge ? 1440 : 1200;

  const cols = isDense ? 4 : isLarge ? 3 : 2;
  const rows = Math.ceil(count / cols);
  const padX = isDense ? 44 : isLarge ? 54 : 56;
  const gap = isDense ? 18 : 24;
  const tile = Math.floor((width - padX * 2 - (cols - 1) * gap) / cols);
  const gridTop = isDense ? (rows >= 4 ? 290 : 336) : isLarge ? 316 : 276;
  const tileRx = isDense ? 22 : 30;

  const safeTitle = escapeXml(title.slice(0, 26));
  const safeSub = escapeXml(subtitle.slice(0, 42));

  const tileRects: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const x = padX + c * (tile + gap);
    const y = gridTop + r * (tile + gap);
    tileRects.push(
      `<rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="${tileRx}" fill="#FFFFFF" stroke="#F0E3D8" stroke-width="2.5"/>`
    );
  }

  // For 8-pack in 3x3 grid, fill the 9th cell with a stylish XHS callout tile
  let ninthTileSvg = '';
  if (!isDense && count === 8) {
    const x = padX + 2 * (tile + gap);
    const y = gridTop + 2 * (tile + gap);
    ninthTileSvg = `
      <rect x="${x}" y="${y}" width="${tile}" height="${tile}" rx="30" fill="#FFF0F2" stroke="#FFCCD5" stroke-width="2.5"/>
      <rect x="${x + 48}" y="${y + Math.round(tile * 0.28)}" width="${tile - 96}" height="38" rx="19" fill="#FF2442"/>
      <text x="${x + tile / 2}" y="${y + Math.round(tile * 0.28) + 25}" text-anchor="middle" font-family="${FONT_STACK}" font-size="18" font-weight="800" fill="#FFFFFF">全套 8 枚</text>
      <text x="${x + tile / 2}" y="${y + Math.round(tile * 0.58)}" text-anchor="middle" font-family="${FONT_STACK}" font-size="26" font-weight="900" fill="#1F1A17">透明底白边</text>
      <text x="${x + tile / 2}" y="${y + Math.round(tile * 0.72)}" text-anchor="middle" font-family="${FONT_STACK}" font-size="19" font-weight="600" fill="#8C5861">评论区 / 拿图自取</text>
    `;
  }

  const badgeW = isLarge ? 420 : 380;
  const badgeX = Math.round((width - badgeW) / 2);
  const titleSize = isLarge ? 54 : 46;
  const subSize = isLarge ? 24 : 20;

  const bgSvg = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="xhsBg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#FFF9F4"/>
          <stop offset="55%" stop-color="#FFF4EC"/>
          <stop offset="100%" stop-color="#FFEFF2"/>
        </linearGradient>
      </defs>
      <rect width="${width}" height="${height}" fill="url(#xhsBg)"/>
      <circle cx="${width - 80}" cy="90" r="140" fill="#FF2442" fill-opacity="0.06"/>
      <circle cx="90" cy="${height - 100}" r="160" fill="#FFB703" fill-opacity="0.08"/>
      <rect x="${badgeX}" y="54" width="${badgeW}" height="48" rx="24" fill="#FF2442"/>
      <text x="${width / 2}" y="86" text-anchor="middle" font-family="${FONT_STACK}" font-size="${isLarge ? 22 : 20}" font-weight="800" fill="#FFFFFF">全套 ${count} 枚透明底表情包 · 拿图自取</text>
      <text x="${width / 2}" y="${isLarge ? 182 : 164}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${titleSize}" font-weight="900" fill="#1C1917">${safeTitle}</text>
      <text x="${width / 2}" y="${isLarge ? 236 : 212}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${subSize}" font-weight="600" fill="#786A63">${safeSub}</text>
      <line x1="${padX + 40}" y1="${gridTop - 28}" x2="${width - padX - 40}" y2="${gridTop - 28}" stroke="#F0D8D0" stroke-width="2"/>
      ${tileRects.join('')}
      ${ninthTileSvg}
      <text x="${width / 2}" y="${height - 42}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${isLarge ? 20 : 18}" font-weight="700" fill="#9E8B82">Musea · 3D 表情包工厂</text>
    </svg>`
  );

  const composites: Array<{ input: Buffer; top: number; left: number }> = [
    { input: bgSvg, top: 0, left: 0 },
  ];

  const innerTile = tile - 16;
  for (let i = 0; i < count; i += 1) {
    const r = Math.floor(i / cols);
    const c = i % cols;
    const resized = await sharp(stickerBufs[i]!)
      .resize(innerTile, innerTile, {
        fit: 'contain',
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .png()
      .toBuffer();
    composites.push({
      input: resized,
      top: gridTop + r * (tile + gap) + 8,
      left: padX + c * (tile + gap) + 8,
    });
  }

  return await sharp({
    create: { width, height, channels: 4, background: { r: 255, g: 249, b: 244, alpha: 1 } },
  })
    .composite(composites)
    .png()
    .toBuffer();
}
