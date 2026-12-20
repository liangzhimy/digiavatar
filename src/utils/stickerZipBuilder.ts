import type { GnmStickerItem, GnmStickerPackRecord } from '../types/gnmLab.js';
import {
  buildZipArchive,
  sanitizeArchiveFilename,
  triggerBlobDownload,
  type ZipEntryInput,
} from './zipPackBuilder.js';

async function fetchImageBlob(imageUrl: string): Promise<Blob> {
  const resp = await fetch(imageUrl, { credentials: 'same-origin' });
  if (!resp.ok) {
    throw new Error(`加载图片失败 (${resp.status})`);
  }
  return resp.blob();
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('解析图片失败'));
    };
    img.src = objectUrl;
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('导出 PNG 失败'))),
      'image/png'
    );
  });
}

async function convertBlobToPngBlob(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') {
    return blob;
  }
  const img = await loadImageFromBlob(blob);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width || 512;
  canvas.height = img.naturalHeight || img.height || 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('当前浏览器无法初始化 Canvas 上下文');
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvasToPngBlob(canvas);
}

/**
 * 复制贴纸/海报 PNG 到系统剪贴板（可直接 Ctrl+V / Cmd+V 粘贴到微信聊天框）。
 */
export async function copyStickerImageToClipboard(imageUrl: string): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    throw new Error('当前浏览器不支持复制图片到剪贴板，请点击下载按钮保存 PNG');
  }

  const rawBlob = await fetchImageBlob(imageUrl);
  const pngBlob = await convertBlobToPngBlob(rawBlob);

  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    return true;
  } catch (err) {
    const detail = err instanceof Error ? err.message : '';
    throw new Error(
      detail
        ? `剪贴板写入被拒绝（${detail}），请检查浏览器剪贴板权限或直接下载 PNG`
        : '剪贴板写入失败，请检查浏览器剪贴板权限或直接下载 PNG'
    );
  }
}

async function resizeBlobToWechatPng(blob: Blob, size = 240): Promise<Uint8Array> {
  const img = await loadImageFromBlob(blob);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法创建 2D 画布以生成微信表情尺寸');
  }

  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const srcW = img.naturalWidth || img.width || size;
  const srcH = img.naturalHeight || img.height || size;
  const scale = Math.min(size / srcW, size / srcH);
  const drawW = Math.round(srcW * scale);
  const drawH = Math.round(srcH * scale);
  const offsetX = Math.round((size - drawW) / 2);
  const offsetY = Math.round((size - drawH) / 2);

  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
  const pngBlob = await canvasToPngBlob(canvas);
  return new Uint8Array(await pngBlob.arrayBuffer());
}

/**
 * 将贴纸无损缩放到微信自定义表情推荐尺寸（240×240 透明底 PNG）。
 */
export async function resizeImageUrlToWechatPng(
  imageUrl: string,
  size = 240
): Promise<Uint8Array> {
  const blob = await fetchImageBlob(imageUrl);
  return resizeBlobToWechatPng(blob, size);
}

function buildWechatImportGuideText(pack: GnmStickerPackRecord): string {
  const gifItems = pack.items.filter((it) => Boolean(it.gifUrl));
  const hasComboGif = Boolean(pack.comboGifUrl);
  const totalGifCount = gifItems.length + (hasComboGif ? 1 : 0);
  const lines = [
    `【${pack.subjectLabel} · ${pack.scriptTitle}】表情包套装使用说明`,
    `画风：${pack.styleTitle} | 数量：${pack.items.length} 枚${
      totalGifCount > 0 ? ` | 已合成动图：${totalGifCount} 枚` : ''
    }`,
    '',
    '========================================',
    '一、目录内容说明',
    '========================================',
    '1. 01_炫耀海报.png',
    '   适合发朋友圈 / 小红书 / 微博九宫格首图晒出整套表情包。',
    '',
    ...(pack.packGifUrl
      ? [
          '2. 02_全套变脸动图.gif',
          '   整套表情连续变脸循环动图，适合朋友圈/小红书/群聊直接展示。',
          '',
        ]
      : []),
    '3. 微信表情_240x240/',
    '   已按微信自定义表情黄金规格（240×240 透明底 PNG）无损缩放，',
    '   体积更轻、聊天框显示更锐利，导入不糊边。',
    '',
    '4. 高清贴纸_512/',
    '   高分辨率透明底贴纸，适合小红书 P 图贴纸、短视频剪辑贴片、',
    '   Telegram / Discord 表情包或周边印制。',
    '',
    ...(totalGifCount > 0
      ? [
          '5. 动图表情_GIF/',
          `   已合成的 240×240 微信规格动态 GIF 表情包${
            hasComboGif ? '（含「变脸鬼畜合体动图.gif」）' : ''
          }，发进微信聊天框即可动起来！`,
          '',
        ]
      : []),
    '========================================',
    '二、如何导入微信成为个人表情包',
    '========================================',
    '【方法 A · 电脑版微信（最快）】',
    '1. 解压本压缩包，打开「微信表情_240x240」或「动图表情_GIF」文件夹。',
    '2. 选中图片/动图直接拖进微信“文件传输助手”并发送。',
    '3. 在聊天记录里右键单张图片/动图 → 选择「添加到表情」，即可永久收藏！',
    '',
    '【方法 B · 手机微信】',
    '1. 将「微信表情_240x240」或「动图表情_GIF」中的文件保存到手机相册。',
    '2. 打开任意微信聊天框 → 点开表情面板 → 点底部「❤️ 收藏表情」→ 点「+」。',
    '3. 选择保存好的贴纸或 GIF 动图即可添加到自定义表情列表。',
    '',
    '========================================',
    '三、本套表情清单',
    '========================================',
    ...pack.items.map(
      (item, idx) =>
        `${String(idx + 1).padStart(2, '0')}. ${item.caption}（${item.moodLabel}）${
          item.gifUrl ? ' [含动态 GIF]' : ''
        }`
    ),
    '',
  ];
  return lines.join('\n');
}

/**
 * 将整套表情包打包为可直接导入微信/小红书的 .zip 归档：
 * - 00_微信导入说明.txt
 * - 01_炫耀海报.png
 * - 02_全套变脸动图.gif（若已合成）
 * - 高清贴纸_512/01_<文案>.png ...
 * - 微信表情_240x240/01_<文案>_wechat.png ...
 * - 动图表情_GIF/01_<文案>.gif ...（若单枚已合成动图）
 */
export async function buildStickerPackZip(pack: GnmStickerPackRecord): Promise<Blob> {
  const encoder = new TextEncoder();
  const entries: ZipEntryInput[] = [
    {
      name: '00_微信导入说明.txt',
      data: encoder.encode(buildWechatImportGuideText(pack)),
    },
  ];

  if (pack.posterUrl) {
    try {
      const posterBlob = await fetchImageBlob(pack.posterUrl);
      const posterPng = await convertBlobToPngBlob(posterBlob);
      entries.push({
        name: '01_炫耀海报.png',
        data: new Uint8Array(await posterPng.arrayBuffer()),
      });
    } catch {
      // Poster missing should not block sticker pack download
    }
  }

  if (pack.packGifUrl) {
    try {
      const packGifBlob = await fetchImageBlob(pack.packGifUrl);
      entries.push({
        name: '02_全套变脸动图.gif',
        data: new Uint8Array(await packGifBlob.arrayBuffer()),
      });
    } catch {
      // Pack GIF missing should not block sticker pack download
    }
  }

  for (let i = 0; i < pack.items.length; i++) {
    const item = pack.items[i]!;
    const idxStr = String(i + 1).padStart(2, '0');
    const safeCaption = sanitizeArchiveFilename(item.caption || item.moodLabel || `sticker_${idxStr}`);

    const rawBlob = await fetchImageBlob(item.stickerUrl);
    const hdPng = await convertBlobToPngBlob(rawBlob);
    entries.push({
      name: `高清贴纸_512/${idxStr}_${safeCaption}.png`,
      data: new Uint8Array(await hdPng.arrayBuffer()),
    });

    const wechatBytes = await resizeBlobToWechatPng(hdPng, 240);
    entries.push({
      name: `微信表情_240x240/${idxStr}_${safeCaption}_wechat.png`,
      data: wechatBytes,
    });

    if (item.gifUrl) {
      try {
        const gifBlob = await fetchImageBlob(item.gifUrl);
        entries.push({
          name: `动图表情_GIF/${idxStr}_${safeCaption}.gif`,
          data: new Uint8Array(await gifBlob.arrayBuffer()),
        });
      } catch {
        // Individual GIF fetch failure should not block ZIP export
      }
    }
  }

  if (pack.comboGifUrl) {
    try {
      const comboGifBlob = await fetchImageBlob(pack.comboGifUrl);
      entries.push({
        name: '动图表情_GIF/变脸鬼畜合体动图.gif',
        data: new Uint8Array(await comboGifBlob.arrayBuffer()),
      });
    } catch {
      // Combo GIF fetch failure should not block ZIP export
    }
  }

  const zipBytes = buildZipArchive(entries);
  return new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
}

export async function downloadStickerPackZip(pack: GnmStickerPackRecord): Promise<void> {
  const blob = await buildStickerPackZip(pack);
  const filename = `${sanitizeArchiveFilename(`${pack.subjectLabel}-${pack.scriptTitle}`)}-表情包套装.zip`;
  triggerBlobDownload(blob, filename);
}

export interface FavoriteStickerZipEntry {
  item: GnmStickerItem;
  packSubject: string;
  packScript: string;
}

function buildFavoriteCollectionGuideText(favorites: FavoriteStickerZipEntry[]): string {
  const gifCount = favorites.filter((entry) => Boolean(entry.item.gifUrl)).length;
  const lines = [
    `【我的精选表情包合集】使用说明`,
    `共收录跨套包精选贴纸：${favorites.length} 枚${gifCount > 0 ? ` | 含动态 GIF：${gifCount} 枚` : ''}`,
    '',
    '========================================',
    '一、目录内容说明',
    '========================================',
    '1. 微信表情_240x240/',
    '   已按微信自定义表情黄金规格（240×240 透明底 PNG）无损缩放，',
    '   体积更轻、聊天框显示更锐利，导入不糊边。',
    '',
    '2. 高清贴纸_512/',
    '   高分辨率透明底贴纸，适合小红书 P 图贴纸、短视频剪辑贴片、',
    '   Telegram / Discord 表情包或周边印制。',
    '',
    ...(gifCount > 0
      ? [
          '3. 动图表情_GIF/',
          '   已合成的 240×240 微信规格动态 GIF 表情包，发进微信聊天框即可动起来！',
          '',
        ]
      : []),
    '========================================',
    '二、如何导入微信成为个人表情包',
    '========================================',
    '【方法 A · 电脑版微信（最快）】',
    '1. 解压本压缩包，打开「微信表情_240x240」或「动图表情_GIF」文件夹。',
    '2. 选中图片/动图直接拖进微信“文件传输助手”并发送。',
    '3. 在聊天记录里右键单张图片/动图 → 选择「添加到表情」，即可永久收藏！',
    '',
    '【方法 B · 手机微信】',
    '1. 将「微信表情_240x240」或「动图表情_GIF」中的文件保存到手机相册。',
    '2. 打开任意微信聊天框 → 点开表情面板 → 点底部「❤️ 收藏表情」→ 点「+」。',
    '3. 选择保存好的贴纸或 GIF 动图即可添加到自定义表情列表。',
    '',
    '========================================',
    '三、精选表情清单',
    '========================================',
    ...favorites.map(
      (entry, idx) =>
        `${String(idx + 1).padStart(2, '0')}. ${entry.item.caption}（${entry.item.moodLabel}）· 来源：${entry.packSubject} · ${entry.packScript}${
          entry.item.gifUrl ? ' [含动态 GIF]' : ''
        }`
    ),
    '',
  ];
  return lines.join('\n');
}

/**
 * 将跨套包收藏的精选贴纸打包为「我的精选表情包合集.zip」：
 * - 00_微信导入说明.txt
 * - 高清贴纸_512/01_<文案>.png ...
 * - 微信表情_240x240/01_<文案>_wechat.png ...
 * - 动图表情_GIF/01_<文案>.gif ...（若单枚已合成动图）
 */
export async function buildFavoriteStickersZip(
  favorites: FavoriteStickerZipEntry[]
): Promise<Blob> {
  if (favorites.length === 0) {
    throw new Error('收藏库暂无贴纸，请先点亮贴纸右上角的星标');
  }

  const encoder = new TextEncoder();
  const entries: ZipEntryInput[] = [
    {
      name: '00_微信导入说明.txt',
      data: encoder.encode(buildFavoriteCollectionGuideText(favorites)),
    },
  ];

  for (let i = 0; i < favorites.length; i++) {
    const entry = favorites[i]!;
    const { item } = entry;
    const idxStr = String(i + 1).padStart(2, '0');
    const safeCaption = sanitizeArchiveFilename(
      item.caption || item.moodLabel || `favorite_${idxStr}`
    );

    const rawBlob = await fetchImageBlob(item.stickerUrl);
    const hdPng = await convertBlobToPngBlob(rawBlob);
    entries.push({
      name: `高清贴纸_512/${idxStr}_${safeCaption}.png`,
      data: new Uint8Array(await hdPng.arrayBuffer()),
    });

    const wechatBytes = await resizeBlobToWechatPng(hdPng, 240);
    entries.push({
      name: `微信表情_240x240/${idxStr}_${safeCaption}_wechat.png`,
      data: wechatBytes,
    });

    if (item.gifUrl) {
      try {
        const gifBlob = await fetchImageBlob(item.gifUrl);
        entries.push({
          name: `动图表情_GIF/${idxStr}_${safeCaption}.gif`,
          data: new Uint8Array(await gifBlob.arrayBuffer()),
        });
      } catch {
        // Individual GIF fetch failure should not block ZIP export
      }
    }
  }

  const zipBytes = buildZipArchive(entries);
  return new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
}

export async function downloadFavoriteStickersZip(
  favorites: Array<{ item: GnmStickerItem; packSubject: string; packScript: string }>
): Promise<void> {
  const blob = await buildFavoriteStickersZip(favorites);
  triggerBlobDownload(blob, '我的精选表情包合集.zip');
}

/**
 * 将首张贴纸渲染为微信表情开放平台 50×50 聊天页小图标（透明底 PNG，居中微放大 1.15x 聚焦面部增强小图辨识度）。
 */
async function renderWechatChatIconPng(
  blob: Blob,
  size = 50,
  zoom = 1.15
): Promise<Uint8Array> {
  const img = await loadImageFromBlob(blob);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法创建 2D 画布以生成微信 50×50 聊天页图标');
  }

  ctx.clearRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const srcW = img.naturalWidth || img.width || size;
  const srcH = img.naturalHeight || img.height || size;
  const baseScale = Math.min(size / srcW, size / srcH);
  const drawW = Math.round(srcW * baseScale * zoom);
  const drawH = Math.round(srcH * baseScale * zoom);
  const offsetX = Math.round((size - drawW) / 2);
  // 向上微偏聚焦人物面部区域，避免底部花字占满 50px 图标空间
  const offsetY = Math.round((size - drawH) * 0.3);

  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
  const pngBlob = await canvasToPngBlob(canvas);
  return new Uint8Array(await pngBlob.arrayBuffer());
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const chars = Array.from(text.trim());
  if (chars.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < chars.length; i++) {
    const next = current + chars[i];
    if (ctx.measureText(next).width <= maxWidth || current.length === 0) {
      current = next;
    } else {
      lines.push(current);
      current = chars[i]!;
      if (lines.length >= maxLines - 1) {
        let rest = current + chars.slice(i + 1).join('');
        while (rest.length > 1 && ctx.measureText(`${rest}…`).width > maxWidth) {
          rest = rest.slice(0, -1);
        }
        lines.push(rest.length < current.length + chars.length - i - 1 ? `${rest}…` : rest);
        return lines;
      }
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

/**
 * 通过离屏 Canvas 合成微信表情开放平台 750×400 详情页横幅 PNG：
 * 暖奶油/香槟金画报渐变底 + 左侧粗体专辑标题与副标题 + 右侧最多 4 枚贴纸并排/错落展示。
 */
async function renderWechatOpenPlatformBannerPng(
  pack: GnmStickerPackRecord,
  stickerImages: HTMLImageElement[]
): Promise<Uint8Array> {
  const W = 750;
  const H = 400;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法创建 2D 画布以生成微信 750×400 详情页横幅');
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // 1. 暖奶油 / 香槟画报渐变底色
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#fdfaf3');
  bgGrad.addColorStop(0.52, '#f7ecdc');
  bgGrad.addColorStop(1, '#edd8be');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // 2. 柔和暖光晕装饰
  const rightGlow = ctx.createRadialGradient(548, 206, 20, 548, 206, 240);
  rightGlow.addColorStop(0, 'rgba(255, 250, 240, 0.85)');
  rightGlow.addColorStop(0.6, 'rgba(242, 198, 128, 0.22)');
  rightGlow.addColorStop(1, 'rgba(242, 198, 128, 0)');
  ctx.fillStyle = rightGlow;
  ctx.fillRect(0, 0, W, H);

  const leftGlow = ctx.createRadialGradient(110, 80, 10, 110, 80, 200);
  leftGlow.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
  leftGlow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = leftGlow;
  ctx.fillRect(0, 0, W, H);

  // 3. 轻奢细边画报框
  ctx.save();
  drawRoundedRectPath(ctx, 16, 16, W - 32, H - 32, 22);
  ctx.strokeStyle = 'rgba(154, 110, 56, 0.22)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  // 4. 左侧标题与副标题排版
  const textX = 44;
  const maxTextW = 276;
  const fontFamily =
    '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';

  // 顶部风格标签胶囊
  const pillText = `✦ ${pack.styleTitle || '原创表情专辑'}`;
  ctx.font = `600 13px ${fontFamily}`;
  const pillW = Math.min(maxTextW, Math.ceil(ctx.measureText(pillText).width) + 26);
  ctx.save();
  drawRoundedRectPath(ctx, textX, 54, pillW, 28, 14);
  ctx.fillStyle = 'rgba(217, 119, 6, 0.13)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(217, 119, 6, 0.34)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#9a580c';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillText, textX + 13, 68);
  ctx.restore();

  // 主标题（专辑名称）
  const rawTitle = `${pack.subjectLabel} · ${pack.scriptTitle}`;
  ctx.font = `800 34px ${fontFamily}`;
  ctx.fillStyle = '#1f1a15';
  ctx.textBaseline = 'top';
  const titleLines = wrapCanvasText(ctx, rawTitle, maxTextW, 2);
  let cursorY = 104;
  for (const line of titleLines) {
    ctx.fillText(line, textX, cursorY);
    cursorY += 44;
  }

  // 暖金装饰短横线
  ctx.save();
  drawRoundedRectPath(ctx, textX, cursorY + 6, 44, 4, 2);
  ctx.fillStyle = '#c97b1e';
  ctx.fill();
  ctx.restore();
  cursorY += 24;

  // 副标题
  const subtitle = `全套 ${pack.items.length} 枚高清透明贴纸 · 聊天斗图必备`;
  ctx.font = `500 15px ${fontFamily}`;
  ctx.fillStyle = '#5c4f42';
  const subLines = wrapCanvasText(ctx, subtitle, maxTextW, 2);
  for (const line of subLines) {
    ctx.fillText(line, textX, cursorY);
    cursorY += 24;
  }

  // 底部辅助亮点胶囊
  const bottomBadge = `WeChat 微信表情专辑 · 0 串脸定制`;
  ctx.font = `600 12px ${fontFamily}`;
  const badgeW = Math.min(maxTextW, Math.ceil(ctx.measureText(bottomBadge).width) + 24);
  ctx.save();
  drawRoundedRectPath(ctx, textX, H - 72, badgeW, 30, 15);
  ctx.fillStyle = '#1f1a15';
  ctx.fill();
  ctx.fillStyle = '#f8efe2';
  ctx.textBaseline = 'middle';
  ctx.fillText(bottomBadge, textX + 12, H - 57);
  ctx.restore();

  // 5. 右侧/底部最多 4 枚贴纸展示区（无裁切、带柔和投影）
  const showcase = stickerImages.slice(0, 4);
  const drawStickerSlot = (
    img: HTMLImageElement,
    cx: number,
    cy: number,
    boxSize: number,
    rotDeg: number
  ) => {
    const srcW = img.naturalWidth || img.width || boxSize;
    const srcH = img.naturalHeight || img.height || boxSize;
    const scale = Math.min(boxSize / srcW, boxSize / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((rotDeg * Math.PI) / 180);
    ctx.shadowColor = 'rgba(34, 24, 14, 0.16)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 8;
    ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
    ctx.restore();
  };

  if (showcase.length === 1) {
    drawStickerSlot(showcase[0]!, 535, 200, 290, -2);
  } else if (showcase.length === 2) {
    drawStickerSlot(showcase[0]!, 442, 206, 205, -3);
    drawStickerSlot(showcase[1]!, 628, 194, 205, 3);
  } else if (showcase.length === 3) {
    drawStickerSlot(showcase[0]!, 404, 214, 156, -4);
    drawStickerSlot(showcase[1]!, 538, 184, 166, 1.5);
    drawStickerSlot(showcase[2]!, 664, 216, 156, 4);
  } else if (showcase.length >= 4) {
    // 4 枚贴纸在右侧干净错落排布（大尺寸易辨识 + 侧旁层次感）
    const slots: Array<{ cx: number; cy: number; size: number; rot: number }> = [
      { cx: 438, cy: 118, size: 162, rot: -3 },
      { cx: 618, cy: 114, size: 162, rot: 2.5 },
      { cx: 452, cy: 286, size: 162, rot: 2 },
      { cx: 632, cy: 288, size: 162, rot: -2.5 },
    ];
    for (let i = 0; i < 4; i++) {
      const s = slots[i]!;
      drawStickerSlot(showcase[i]!, s.cx, s.cy, s.size, s.rot);
    }
  }

  const pngBlob = await canvasToPngBlob(canvas);
  return new Uint8Array(await pngBlob.arrayBuffer());
}

function buildWechatOpenPlatformChecklistText(
  pack: GnmStickerPackRecord,
  gifCount: number
): string {
  const itemCount = pack.items.length;
  const countTip =
    itemCount === 16 || itemCount === 24
      ? `✅ 当前数量 ${itemCount} 枚，正好符合微信表情专辑（16 枚 / 24 枚）投稿要求！`
      : itemCount < 16
        ? `⚠️ 当前共 ${itemCount} 枚，距离微信专辑最低 16 枚还差 ${16 - itemCount} 枚，可返回工作台用「➕ 追加表情」或「📸 偷爆款表情」快速补齐！`
        : `⚠️ 当前共 ${itemCount} 枚，微信表情专辑通常要求提交 16 枚或 24 枚（可从中精选 16 枚上传）。`;

  const lines = [
    `==========================================================`,
    `🏆 微信表情开放平台 · 完整投稿规范自检清单`,
    `==========================================================`,
    `专辑名称：${pack.subjectLabel} · ${pack.scriptTitle}`,
    `画风风格：${pack.styleTitle}`,
    `当前数量：${itemCount} 枚静态主图${gifCount > 0 ? ` | ${gifCount} 枚动态 GIF` : ''}`,
    `投稿官网：https://sticker.weixin.qq.com/`,
    '',
    '----------------------------------------------------------',
    '一、压缩包内已自动生成的规范素材清单',
    '----------------------------------------------------------',
    `1. 01_表情主图_240x240/ （共 ${itemCount} 枚）`,
    '   - 规格：240×240 px，透明背景 PNG（无白块底色）',
    '   - 平台要求：16 个或 24 个为一组，单张建议 ≤ 500KB',
    `   - 当前状态：${countTip}`,
    '',
    '2. 02_详情页封面_240x240_cover.png',
    '   - 规格：240×240 px，透明背景 PNG，取自首枚主打表情',
    '   - 平台要求：单张 ≤ 500KB，不可出现过多文字遮挡主体',
    '',
    '3. 03_聊天页图标_50x50_icon.png',
    '   - 规格：50×50 px，透明背景 PNG（已自动 1.15x 居中聚焦面部）',
    '   - 平台要求：单张 ≤ 100KB，确保在微信底部表情栏清晰可辨',
    '',
    '4. 04_详情页横幅_750x400_banner.png',
    '   - 规格：750×400 px，暖奶油画报渐变横幅（已排版标题 + 精选贴纸）',
    '   - 平台要求：单张 ≤ 500KB，避免透明背景与纯白背景',
    '',
    ...(gifCount > 0
      ? [
          `5. 05_动图表情_240x240/ （共 ${gifCount} 枚）`,
          '   - 规格：240×240 px 动态 GIF 表情包',
          '   - 提示：若投稿「动态表情专辑」，需确保全部 16/24 枚均为动态 GIF。',
          '',
        ]
      : [
          '5. 05_动图表情_240x240/ （当前暂无已合成 GIF）',
          '   - 提示：如需投稿动态专辑，可在工作台点击单枚贴纸的「🎬」一键 0 算力合成 GIF 后再导出。',
          '',
        ]),
    ...(pack.comboGifUrl
      ? [
          '6. 动图表情_GIF/变脸鬼畜合体动图.gif',
          '   - 规格：240×240 px 多表情合体鬼畜变脸动图，可直接作为微信自定义动图发群斗图。',
          '',
        ]
      : []),
    '----------------------------------------------------------',
    '二、投稿上架 5 步快速操作指南',
    '----------------------------------------------------------',
    'Step 1. 使用电脑浏览器打开微信表情开放平台：https://sticker.weixin.qq.com/',
    'Step 2. 微信扫码登录并完成艺术家/个人身份认证，点击「提交作品 → 表情专辑」。',
    'Step 3. 依次上传本压缩包中的「表情主图」「详情页封面」「聊天页图标」「详情页横幅」。',
    'Step 4. 为每枚表情填写 1~4 字简短含义词（如：开心、委屈、收到、发财），便于微信搜一搜联想推荐。',
    'Step 5. 勾选原创/肖像授权声明并提交审核，一般 3~7 个工作日内出结果，通过后即可开启赞赏！',
    '',
    '----------------------------------------------------------',
    '三、审核通过率自检清单（提交前逐项核对）',
    '----------------------------------------------------------',
    '[ ] 1. 肖像与版权：确认角色为本人自拍或拥有合法授权的原创数字人形象，无第三方商标/版权侵权。',
    '[ ] 2. 画面洁净度：无外部平台水印、二维码、微信号、广告引导语。',
    '[ ] 3. 文案合规性：配文幽默有网感且无低俗、敏感或违规词汇，在深色/浅色聊天背景下均清晰可读。',
    '[ ] 4. 数量达标：静态或动态表情专辑凑齐 16 枚或 24 枚（单枚贴纸可单独提交「表情单品」）。',
    '[ ] 5. 缩略图验证：解压后快速预览 50×50 图标与 750×400 横幅，确认面部清晰无裁切。',
    '',
    '----------------------------------------------------------',
    '四、本套收录表情明细',
    '----------------------------------------------------------',
    ...pack.items.map(
      (item, idx) =>
        `${String(idx + 1).padStart(2, '0')}. ${item.caption}（${item.moodLabel}）${
          item.gifUrl ? ' [含动态 GIF]' : ''
        }`
    ),
    '',
  ];
  return lines.join('\n');
}

/**
 * 构建「微信表情开放平台完整投稿包 (.zip)」：
 * - 00_微信表情开放平台投稿自检清单.txt
 * - 01_表情主图_240x240/01_<文案>.png ...
 * - 02_详情页封面_240x240_cover.png
 * - 03_聊天页图标_50x50_icon.png
 * - 04_详情页横幅_750x400_banner.png
 * - 05_动图表情_240x240/01_<文案>.gif ...（若已合成动图）
 */
export async function buildWechatOpenPlatformZip(
  pack: GnmStickerPackRecord
): Promise<Blob> {
  if (!pack.items || pack.items.length === 0) {
    throw new Error('当前套包暂无贴纸，无法生成微信表情开放平台投稿包');
  }

  const encoder = new TextEncoder();
  const entries: ZipEntryInput[] = [];
  const loadedBannerImages: HTMLImageElement[] = [];
  let firstStickerPngBlob: Blob | null = null;
  let gifCount = 0;

  for (let i = 0; i < pack.items.length; i++) {
    const item = pack.items[i]!;
    const idxStr = String(i + 1).padStart(2, '0');
    const safeCaption = sanitizeArchiveFilename(
      item.caption || item.moodLabel || `sticker_${idxStr}`
    );

    const rawBlob = await fetchImageBlob(item.stickerUrl);
    const hdPng = await convertBlobToPngBlob(rawBlob);
    if (i === 0) {
      firstStickerPngBlob = hdPng;
    }
    if (loadedBannerImages.length < 4) {
      try {
        loadedBannerImages.push(await loadImageFromBlob(hdPng));
      } catch {
        // Ignore single banner image load error
      }
    }

    const mainBytes = await resizeBlobToWechatPng(hdPng, 240);
    entries.push({
      name: `01_表情主图_240x240/${idxStr}_${safeCaption}.png`,
      data: mainBytes,
    });

    if (item.gifUrl) {
      try {
        const gifBlob = await fetchImageBlob(item.gifUrl);
        entries.push({
          name: `05_动图表情_240x240/${idxStr}_${safeCaption}.gif`,
          data: new Uint8Array(await gifBlob.arrayBuffer()),
        });
        gifCount += 1;
      } catch {
        // Individual GIF fetch failure should not block submission pack export
      }
    }
  }

  if (pack.comboGifUrl) {
    try {
      const comboGifBlob = await fetchImageBlob(pack.comboGifUrl);
      entries.push({
        name: '动图表情_GIF/变脸鬼畜合体动图.gif',
        data: new Uint8Array(await comboGifBlob.arrayBuffer()),
      });
    } catch {
      // Combo GIF fetch failure should not block submission pack export
    }
  }

  if (firstStickerPngBlob) {
    const coverBytes = await resizeBlobToWechatPng(firstStickerPngBlob, 240);
    entries.push({
      name: '02_详情页封面_240x240_cover.png',
      data: coverBytes,
    });

    const iconBytes = await renderWechatChatIconPng(firstStickerPngBlob, 50, 1.15);
    entries.push({
      name: '03_聊天页图标_50x50_icon.png',
      data: iconBytes,
    });
  }

  const bannerBytes = await renderWechatOpenPlatformBannerPng(pack, loadedBannerImages);
  entries.push({
    name: '04_详情页横幅_750x400_banner.png',
    data: bannerBytes,
  });

  // 将自检清单放在压缩包最前面，方便解压后第一时间查阅
  entries.unshift({
    name: '00_微信表情开放平台投稿自检清单.txt',
    data: encoder.encode(buildWechatOpenPlatformChecklistText(pack, gifCount)),
  });

  const zipBytes = buildZipArchive(entries);
  return new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
}

export async function downloadWechatOpenPlatformZip(
  pack: GnmStickerPackRecord
): Promise<void> {
  const blob = await buildWechatOpenPlatformZip(pack);
  const filename = `${sanitizeArchiveFilename(
    `${pack.subjectLabel}-${pack.scriptTitle}`
  )}-微信表情开放平台投稿包.zip`;
  triggerBlobDownload(blob, filename);
}
