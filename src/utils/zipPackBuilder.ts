import type { IpPhotoShootEntity, IpPostEntity } from '../types.js';
import { renderPostSlideToCanvas } from './postCanvasRenderer.js';

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * 零外部依赖的标准 PKWARE ZIP 打包器（STORE 无损存储 + UTF-8 文件名标志 0x0800）：
 * 兼容 macOS 归档实用工具、Windows 资源管理器、iOS 文件与 Linux unzip，中文文件名不乱码。
 */
export function buildZipArchive(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, '').replace(/\\/g, '/');
    const nameBytes = encoder.encode(cleanName);
    const data = entry.data;
    const crc = computeCrc32(data);
    const size = data.length;

    // Local File Header (30 bytes + filename)
    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed 2.0
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // STORE (no compression)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);

    localParts.push(lh, data);

    // Central Directory File Header (46 bytes + filename)
    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centralParts.push(ch);

    offset += lh.length + size;
  }

  const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

export function sanitizeArchiveFilename(raw: string): string {
  const clean = (raw || 'musea-pack')
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, '_')
    .slice(0, 48);
  return clean || 'musea-pack';
}

export function buildPostCopyText(post: IpPostEntity): string {
  const tags = post.hashtags.map((h) => `#${h.replace(/^#+/, '')}`).join(' ');
  return [
    `【个人 IP】${post.personaName}`,
    `【发布平台】${post.platformName}（${post.aspectRatio}）`,
    `【发布标题】`,
    post.title,
    '',
    `【正文文案】`,
    post.body,
    '',
    tags ? `【话题标签】\n${tags}\n` : '',
    post.spokenScript ? `【配套口播短视频脚本】\n${post.spokenScript}\n` : '',
    `【配图清单（共 ${post.slides.length} 页）】`,
    ...post.slides.map(
      (s, i) => `P${String(i + 1).padStart(2, '0')} [${s.role}] ${s.overlayHeadline || s.visualBrief}`
    ),
  ]
    .join('\n')
    .trim() + '\n';
}

async function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('导出画布 PNG 失败'))),
      'image/png'
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * 将单篇爆款图文打包为完整发布素材包 (.zip)：
 * 含 00_发布文案与标签.txt + 按页编号的 1080P Canvas 叠字成图（01_cover.png .. 0N.png）。
 */
export async function buildPostPublishPackZip(post: IpPostEntity): Promise<Blob> {
  const encoder = new TextEncoder();
  const entries: ZipEntryInput[] = [
    {
      name: '00_发布文案与标签.txt',
      data: encoder.encode(buildPostCopyText(post)),
    },
  ];

  const offscreen = document.createElement('canvas');
  for (let i = 0; i < post.slides.length; i++) {
    const slide = post.slides[i]!;
    await renderPostSlideToCanvas(offscreen, slide, {
      aspectRatio: post.aspectRatio,
      personaName: post.personaName,
      slideTotal: post.slides.length,
    });
    const pngBytes = await canvasToPngBytes(offscreen);
    entries.push({
      name: `${String(i + 1).padStart(2, '0')}_${slide.role}.png`,
      data: pngBytes,
    });
  }

  const zipBytes = buildZipArchive(entries);
  return new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
}

/**
 * 将一组场景写真打包为发布套图 (.zip)：含说明文案 + 全部高清原图。
 */
export async function buildPhotoShootPackZip(shoot: IpPhotoShootEntity): Promise<Blob> {
  const encoder = new TextEncoder();
  const infoText = [
    `【个人 IP】${shoot.personaName}`,
    `【场景写真】${shoot.title}`,
    shoot.platformName ? `【适配平台】${shoot.platformName}（${shoot.aspectRatio}）` : `【画幅比例】${shoot.aspectRatio}`,
    shoot.directorSummary ? `【拍摄风格】${shoot.directorSummary}` : '',
    `【图片数量】${shoot.candidates.length} 张`,
  ]
    .filter(Boolean)
    .join('\n') + '\n';

  const entries: ZipEntryInput[] = [
    { name: '00_场景写真说明.txt', data: encoder.encode(infoText) },
  ];

  for (let i = 0; i < shoot.candidates.length; i++) {
    const cand = shoot.candidates[i]!;
    const resp = await fetch(cand.imageUrl);
    if (!resp.ok) continue;
    const bytes = new Uint8Array(await resp.arrayBuffer());
    const ext = cand.imageUrl.toLowerCase().endsWith('.jpg')
      ? 'jpg'
      : cand.imageUrl.toLowerCase().endsWith('.webp')
        ? 'webp'
        : 'png';
    entries.push({
      name: `${String(i + 1).padStart(2, '0')}_${shoot.sceneId}.${ext}`,
      data: bytes,
    });
  }

  const zipBytes = buildZipArchive(entries);
  return new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}
