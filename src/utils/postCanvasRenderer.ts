import type {
  AspectRatio,
  IpPostSlide,
  PostOverlayTemplateId,
  PostOverlayThemeId,
} from '../types.js';

export interface PostCanvasSize {
  width: number;
  height: number;
}

export function resolvePostCanvasSize(aspectRatio: AspectRatio): PostCanvasSize {
  switch (aspectRatio) {
    case '16:9':
      return { width: 1920, height: 1080 };
    case '4:3':
      return { width: 1440, height: 1080 };
    case '1:1':
      return { width: 1080, height: 1080 };
    case '9:16':
      return { width: 1080, height: 1920 };
    case '3:4':
    default:
      return { width: 1080, height: 1440 };
  }
}

interface Palette {
  bgGrad: [string, string];
  scrimRgb: string;
  cardBg: string;
  cardBorder: string;
  badgeBg: string;
  badgeText: string;
  headline: string;
  subline: string;
  accent: string;
  shadow: string;
}

const PALETTES: Record<PostOverlayThemeId, Palette> = {
  'warm-ivory': {
    bgGrad: ['#f9f4ea', '#eadcc4'],
    scrimRgb: '24, 19, 14',
    cardBg: 'rgba(252, 249, 242, 0.90)',
    cardBorder: 'rgba(24, 21, 18, 0.14)',
    badgeBg: '#181512',
    badgeText: '#fdf8ee',
    headline: '#ffffff',
    subline: 'rgba(255, 250, 242, 0.92)',
    accent: '#e5b95c',
    shadow: 'rgba(18, 14, 10, 0.45)',
  },
  'obsidian-gold': {
    bgGrad: ['#23201b', '#12100d'],
    scrimRgb: '14, 12, 10',
    cardBg: 'rgba(22, 20, 17, 0.86)',
    cardBorder: 'rgba(242, 204, 116, 0.42)',
    badgeBg: '#f2cc74',
    badgeText: '#161411',
    headline: '#fff5d8',
    subline: 'rgba(248, 242, 230, 0.90)',
    accent: '#f2cc74',
    shadow: 'rgba(0, 0, 0, 0.58)',
  },
  'editorial-dark': {
    bgGrad: ['#2b2c30', '#16171a'],
    scrimRgb: '15, 16, 20',
    cardBg: 'rgba(20, 21, 26, 0.84)',
    cardBorder: 'rgba(255, 255, 255, 0.20)',
    badgeBg: '#ffffff',
    badgeText: '#141518',
    headline: '#ffffff',
    subline: 'rgba(235, 237, 242, 0.90)',
    accent: '#ffffff',
    shadow: 'rgba(0, 0, 0, 0.55)',
  },
  'cream-sage': {
    bgGrad: ['#f3f6ef', '#dce5d5'],
    scrimRgb: '22, 34, 26',
    cardBg: 'rgba(247, 250, 244, 0.92)',
    cardBorder: 'rgba(30, 122, 76, 0.26)',
    badgeBg: '#1e7a4c',
    badgeText: '#ffffff',
    headline: '#ffffff',
    subline: 'rgba(244, 250, 245, 0.92)',
    accent: '#7cd992',
    shadow: 'rgba(16, 28, 20, 0.45)',
  },
};

export const POST_TEMPLATE_OPTIONS: Array<{
  id: PostOverlayTemplateId;
  label: string;
}> = [
  { id: 'xhs-bold', label: '小红书大字报' },
  { id: 'editorial', label: '杂志封面' },
  { id: 'minimal-card', label: '干货信息卡' },
  { id: 'wechat-banner', label: '横幅标题' },
  { id: 'clean-photo', label: '纯图无字' },
];

export const POST_THEME_OPTIONS: Array<{
  id: PostOverlayThemeId;
  label: string;
  swatch: string;
}> = [
  { id: 'obsidian-gold', label: '黑金高定', swatch: '#f2cc74' },
  { id: 'warm-ivory', label: '暖白胶片', swatch: '#f4e6c8' },
  { id: 'editorial-dark', label: '暗调杂志', swatch: '#2b2c30' },
  { id: 'cream-sage', label: '奶油鼠尾草', swatch: '#1e7a4c' },
];

const imageCache = new Map<string, HTMLImageElement>();

function loadCachedImage(url: string): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  const hit = imageCache.get(url);
  if (hit && hit.complete && hit.naturalWidth > 0) {
    return Promise.resolve(hit);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      imageCache.set(url, img);
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** 中英混排智能折行，避免长标题出界 */
export function wrapCjkLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 3
): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];
  const paragraphs = clean.split(/\r?\n/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    let cur = '';
    for (const ch of Array.from(para)) {
      const next = cur + ch;
      if (ctx.measureText(next).width > maxWidth && cur) {
        lines.push(cur);
        cur = ch;
        if (lines.length >= maxLines) break;
      } else {
        cur = next;
      }
    }
    if (cur && lines.length < maxLines) {
      lines.push(cur);
    }
    if (lines.length >= maxLines) break;
  }

  return lines.slice(0, maxLines);
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  width: number,
  height: number
) {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const canvasRatio = width / Math.max(1, height);
  let drawW = width;
  let drawH = height;
  let offsetX = 0;
  let offsetY = 0;

  if (imgRatio > canvasRatio) {
    drawH = height;
    drawW = height * imgRatio;
    offsetX = (width - drawW) / 2;
  } else {
    drawW = width;
    drawH = width / imgRatio;
    // 人物肖像优先偏上保留头顶空间
    offsetY = (height - drawH) * 0.28;
  }
  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
}

export async function renderPostSlideToCanvas(
  canvas: HTMLCanvasElement,
  slide: IpPostSlide,
  opts: {
    aspectRatio: AspectRatio;
    personaName: string;
    slideTotal: number;
  }
): Promise<void> {
  const { width, height } = resolvePostCanvasSize(opts.aspectRatio);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const palette = PALETTES[slide.overlayTheme] || PALETTES['obsidian-gold'];

  // 1. 背景图或高质感渐变底板
  const img = slide.imageUrl ? await loadCachedImage(slide.imageUrl) : null;
  if (img) {
    drawCoverImage(ctx, img, width, height);
  } else {
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, palette.bgGrad[0]);
    grad.addColorStop(1, palette.bgGrad[1]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // 无底图时的柔和光晕点缀
    const aura = ctx.createRadialGradient(width * 0.8, height * 0.2, 20, width * 0.8, height * 0.2, width * 0.65);
    aura.addColorStop(0, 'rgba(242, 204, 116, 0.34)');
    aura.addColorStop(1, 'rgba(242, 204, 116, 0)');
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, width, height);
  }

  // 纯图无字模式直接结束
  if (slide.overlayTemplate === 'clean-photo') {
    return;
  }

  const baseUnit = Math.min(width, height);
  const scale = Math.max(0.75, Math.min(1.5, slide.overlayFontScale || 1));
  const padX = Math.round(width * 0.068);
  const padY = Math.round(height * 0.064);

  const badge = (slide.overlayBadge || '').trim();
  const headline = (slide.overlayHeadline || '').trim();
  const subline = (slide.overlaySubline || '').trim();

  const fontSans =
    "'PingFang SC', 'Hiragino Sans GB', 'Inter', -apple-system, BlinkMacSystemFont, sans-serif";
  const fontSerif =
    "'Noto Serif SC', 'Songti SC', 'Instrument Serif', Georgia, serif";

  // ==================== 模板：干货信息卡 (minimal-card) ====================
  if (slide.overlayTemplate === 'minimal-card') {
    const cardW = width - padX * 2;
    const headSize = Math.round(baseUnit * 0.062 * scale);
    const subSize = Math.round(baseUnit * 0.032 * scale);
    const badgeSize = Math.round(baseUnit * 0.026 * scale);
    const innerPad = Math.round(baseUnit * 0.045);

    ctx.font = `700 ${headSize}px ${fontSans}`;
    const headLines = wrapCjkLines(ctx, headline, cardW - innerPad * 2, 3);
    ctx.font = `500 ${subSize}px ${fontSans}`;
    const subLines = wrapCjkLines(ctx, subline, cardW - innerPad * 2, 3);

    const cardH =
      innerPad * 2 +
      (badge ? badgeSize + 26 : 0) +
      headLines.length * Math.round(headSize * 1.28) +
      (subLines.length > 0 ? 18 + subLines.length * Math.round(subSize * 1.45) : 0);

    const cardY =
      slide.overlayPosition === 'top' ? padY : Math.max(padY, height - padY - cardH);

    ctx.save();
    drawRoundedRect(ctx, padX, cardY, cardW, cardH, 28);
    ctx.fillStyle = palette.cardBg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.cardBorder;
    ctx.stroke();

    const isLightCard = slide.overlayTheme === 'warm-ivory' || slide.overlayTheme === 'cream-sage';
    let cursorY = cardY + innerPad;

    if (badge) {
      ctx.font = `600 ${badgeSize}px ${fontSans}`;
      const bw = ctx.measureText(badge).width + 32;
      const bh = badgeSize + 16;
      drawRoundedRect(ctx, padX + innerPad, cursorY, bw, bh, 999);
      ctx.fillStyle = palette.badgeBg;
      ctx.fill();
      ctx.fillStyle = palette.badgeText;
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, padX + innerPad + 16, cursorY + bh / 2 + 1);
      cursorY += bh + 20;
    }

    ctx.textBaseline = 'top';
    ctx.font = `700 ${headSize}px ${fontSans}`;
    ctx.fillStyle = isLightCard ? '#161513' : palette.headline;
    for (const line of headLines) {
      ctx.fillText(line, padX + innerPad, cursorY);
      cursorY += Math.round(headSize * 1.28);
    }

    if (subLines.length > 0) {
      cursorY += 12;
      ctx.font = `500 ${subSize}px ${fontSans}`;
      ctx.fillStyle = isLightCard ? '#504b44' : palette.subline;
      for (const line of subLines) {
        ctx.fillText(line, padX + innerPad, cursorY);
        cursorY += Math.round(subSize * 1.45);
      }
    }
    ctx.restore();
    return;
  }

  // ==================== 模板：横幅标题 (wechat-banner) ====================
  if (slide.overlayTemplate === 'wechat-banner' || slide.overlayPosition === 'left') {
    const scrimGrad = ctx.createLinearGradient(0, 0, width * 0.72, 0);
    scrimGrad.addColorStop(0, `rgba(${palette.scrimRgb}, 0.84)`);
    scrimGrad.addColorStop(0.65, `rgba(${palette.scrimRgb}, 0.45)`);
    scrimGrad.addColorStop(1, `rgba(${palette.scrimRgb}, 0)`);
    ctx.fillStyle = scrimGrad;
    ctx.fillRect(0, 0, width, height);

    const textMaxW = Math.round(width * 0.56);
    const headSize = Math.round(baseUnit * 0.082 * scale);
    const subSize = Math.round(baseUnit * 0.036 * scale);
    const badgeSize = Math.round(baseUnit * 0.028 * scale);

    ctx.font = `800 ${headSize}px ${fontSans}`;
    const headLines = wrapCjkLines(ctx, headline, textMaxW, 3);
    ctx.font = `500 ${subSize}px ${fontSans}`;
    const subLines = wrapCjkLines(ctx, subline, textMaxW, 2);

    const totalH =
      (badge ? badgeSize + 32 : 0) +
      headLines.length * Math.round(headSize * 1.22) +
      (subLines.length > 0 ? 22 + subLines.length * Math.round(subSize * 1.4) : 0);

    let y = Math.round((height - totalH) / 2);

    if (badge) {
      ctx.font = `700 ${badgeSize}px ${fontSans}`;
      const bw = ctx.measureText(badge).width + 34;
      const bh = badgeSize + 18;
      drawRoundedRect(ctx, padX, y, bw, bh, 12);
      ctx.fillStyle = palette.badgeBg;
      ctx.fill();
      ctx.fillStyle = palette.badgeText;
      ctx.textBaseline = 'middle';
      ctx.fillText(badge, padX + 17, y + bh / 2 + 1);
      y += bh + 22;
    }

    ctx.save();
    ctx.shadowColor = palette.shadow;
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.textBaseline = 'top';
    ctx.font = `800 ${headSize}px ${fontSans}`;
    ctx.fillStyle = palette.headline;
    for (const line of headLines) {
      ctx.fillText(line, padX, y);
      y += Math.round(headSize * 1.22);
    }
    if (subLines.length > 0) {
      y += 16;
      ctx.font = `500 ${subSize}px ${fontSans}`;
      ctx.fillStyle = palette.subline;
      for (const line of subLines) {
        ctx.fillText(line, padX, y);
        y += Math.round(subSize * 1.4);
      }
    }
    ctx.restore();
    return;
  }

  // ==================== 模板：小红书大字报 (xhs-bold) / 杂志封面 (editorial) ====================
  const isTop = slide.overlayPosition === 'top';
  const scrimH = Math.round(height * 0.46);
  const scrimGrad = isTop
    ? ctx.createLinearGradient(0, 0, 0, scrimH)
    : ctx.createLinearGradient(0, height - scrimH, 0, height);

  if (isTop) {
    scrimGrad.addColorStop(0, `rgba(${palette.scrimRgb}, 0.78)`);
    scrimGrad.addColorStop(0.65, `rgba(${palette.scrimRgb}, 0.32)`);
    scrimGrad.addColorStop(1, `rgba(${palette.scrimRgb}, 0)`);
    ctx.fillStyle = scrimGrad;
    ctx.fillRect(0, 0, width, scrimH);
  } else {
    scrimGrad.addColorStop(0, `rgba(${palette.scrimRgb}, 0)`);
    scrimGrad.addColorStop(0.35, `rgba(${palette.scrimRgb}, 0.34)`);
    scrimGrad.addColorStop(1, `rgba(${palette.scrimRgb}, 0.82)`);
    ctx.fillStyle = scrimGrad;
    ctx.fillRect(0, height - scrimH, width, scrimH);
  }

  if (slide.overlayTemplate === 'editorial') {
    const inset = Math.round(baseUnit * 0.032);
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.lineWidth = 2;
    ctx.strokeRect(inset, inset, width - inset * 2, height - inset * 2);
    ctx.restore();
  }

  const maxW = width - padX * 2;
  const isEditorial = slide.overlayTemplate === 'editorial';
  const headSize = Math.round(baseUnit * (isEditorial ? 0.074 : 0.084) * scale);
  const subSize = Math.round(baseUnit * 0.035 * scale);
  const badgeSize = Math.round(baseUnit * 0.028 * scale);

  ctx.font = `${isEditorial ? 600 : 800} ${headSize}px ${isEditorial ? fontSerif : fontSans}`;
  const headLines = wrapCjkLines(ctx, headline, maxW, 3);
  ctx.font = `500 ${subSize}px ${fontSans}`;
  const subLines = wrapCjkLines(ctx, subline, maxW, 2);

  const blockH =
    (badge ? badgeSize + 34 : 0) +
    headLines.length * Math.round(headSize * 1.24) +
    (subLines.length > 0 ? 18 + subLines.length * Math.round(subSize * 1.42) : 0);

  let y = isTop ? padY : height - padY - blockH - (isEditorial ? 44 : 0);

  if (badge) {
    ctx.font = `700 ${badgeSize}px ${fontSans}`;
    const bw = ctx.measureText(badge).width + 36;
    const bh = badgeSize + 18;
    drawRoundedRect(ctx, padX, y, bw, bh, 999);
    ctx.fillStyle = palette.badgeBg;
    ctx.fill();
    ctx.fillStyle = palette.badgeText;
    ctx.textBaseline = 'middle';
    ctx.fillText(badge, padX + 18, y + bh / 2 + 1);
    y += bh + 22;
  }

  ctx.save();
  ctx.shadowColor = palette.shadow;
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 6;
  ctx.textBaseline = 'top';
  ctx.font = `${isEditorial ? 600 : 800} ${headSize}px ${isEditorial ? fontSerif : fontSans}`;
  ctx.fillStyle = palette.headline;
  for (const line of headLines) {
    ctx.fillText(line, padX, y);
    y += Math.round(headSize * 1.24);
  }

  if (subLines.length > 0) {
    y += 14;
    ctx.font = `500 ${subSize}px ${fontSans}`;
    ctx.fillStyle = palette.subline;
    for (const line of subLines) {
      ctx.fillText(line, padX, y);
      y += Math.round(subSize * 1.42);
    }
  }
  ctx.restore();

  // 杂志风底部页脚标注
  if (isEditorial) {
    const footSize = Math.round(baseUnit * 0.024);
    ctx.save();
    ctx.font = `500 ${footSize}px ${fontSans}`;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.80)';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`@${opts.personaName}`, padX, height - Math.round(baseUnit * 0.048));
    const pageStr = `${String(slide.index + 1).padStart(2, '0')} / ${String(opts.slideTotal).padStart(2, '0')}`;
    const pw = ctx.measureText(pageStr).width;
    ctx.fillText(pageStr, width - padX - pw, height - Math.round(baseUnit * 0.048));
    ctx.restore();
  }
}

export async function exportPostSlidePng(
  slide: IpPostSlide,
  opts: {
    aspectRatio: AspectRatio;
    personaName: string;
    slideTotal: number;
    filename: string;
  }
): Promise<void> {
  const offscreen = document.createElement('canvas');
  await renderPostSlideToCanvas(offscreen, slide, opts);
  const dataUrl = offscreen.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = opts.filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
