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
  const lines = [
    `【${pack.subjectLabel} · ${pack.scriptTitle}】表情包套装使用说明`,
    `画风：${pack.styleTitle} | 数量：${pack.items.length} 枚${
      gifItems.length > 0 ? ` | 已合成动图：${gifItems.length} 枚` : ''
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
    ...(gifItems.length > 0
      ? [
          '5. 动图表情_GIF/',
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
