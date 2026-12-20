import type { CandidateImage, IpPhotoShootEntity, IpPostEntity } from '../types.js';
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

export function detectImageExtension(
  contentType?: string | null,
  imageUrl?: string
): 'jpg' | 'png' | 'webp' {
  const mime = (contentType || '').toLowerCase();
  if (mime.includes('image/jpeg') || mime.includes('image/jpg')) return 'jpg';
  if (mime.includes('image/webp')) return 'webp';
  if (mime.includes('image/png')) return 'png';

  const cleanUrl = (imageUrl || '').split(/[?#]/)[0]?.toLowerCase() || '';
  if (cleanUrl.endsWith('.jpg') || cleanUrl.endsWith('.jpeg')) return 'jpg';
  if (cleanUrl.endsWith('.webp')) return 'webp';
  return 'png';
}

export function sanitizeZipEntrySegment(raw: string, fallback = '成片'): string {
  const clean = (raw || '')
    .trim()
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
    .replace(/[\s_]+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 36);
  return clean || fallback;
}

export function buildPhotoShootManifestText(params: {
  shoot: IpPhotoShootEntity;
  personaName: string;
  exportedItems: Array<{
    filename: string;
    shotTitle?: string;
    shotType?: string;
    sceneDetail?: string;
    qaStatus?: string;
  }>;
}): string {
  const { shoot, personaName, exportedItems } = params;
  const headerLines = [
    `【写真组标题】${shoot.title}`,
    `【个人 IP】${personaName || shoot.personaName}`,
    shoot.platformName
      ? `【适配平台与画幅】${shoot.platformName}（${shoot.aspectRatio}）`
      : `【画幅比例】${shoot.aspectRatio}`,
    shoot.directorSummary ? `【导演拍摄说明】${shoot.directorSummary}` : '',
    `【导出张数】共 ${exportedItems.length} 张`,
    `【导出时间】${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    '',
    '【镜头明细】',
    ...exportedItems.map((item, idx) => {
      const idxTag = String(idx + 1).padStart(2, '0');
      const titlePart = item.shotTitle || `第 ${idx + 1} 镜`;
      const typePart = item.shotType ? ` [${item.shotType}]` : '';
      const detailPart = item.sceneDetail ? ` — ${item.sceneDetail}` : '';
      return `${idxTag}. ${item.filename}｜${titlePart}${typePart}${detailPart}`;
    }),
  ].filter((line) => line !== undefined);
  return headerLines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/**
 * 将场景写真的精选子集（或全部候选图）打包为高清交付 ZIP：
 * - 支持仅导出指定 candidateIds（保留用户挑片顺序）；
 * - 自动按响应 MIME 或 URL 后缀确定扩展名（.jpg / .png / .webp）；
 * - 附带 UTF-8 `拍摄清单.txt`，安全清洗非法路径字符。
 */
export async function buildPhotoShootZipArchive(params: {
  shoot: IpPhotoShootEntity;
  personaName: string;
  candidateIds?: string[];
  fetchFn?: typeof fetch;
}): Promise<{ blob: Blob; filename: string; count: number }> {
  const { shoot, personaName, candidateIds } = params;
  const doFetch = params.fetchFn || fetch;

  let targets = shoot.candidates.filter((c) => Boolean(c.imageUrl));
  let isSubset = false;
  if (Array.isArray(candidateIds) && candidateIds.length > 0) {
    const byId = new Map(shoot.candidates.map((c) => [c.id, c]));
    const picked: typeof targets = [];
    const seen = new Set<string>();
    for (const id of candidateIds) {
      if (seen.has(id)) continue;
      const hit = byId.get(id);
      if (hit && hit.imageUrl) {
        seen.add(id);
        picked.push(hit);
      }
    }
    targets = picked;
    isSubset = targets.length < shoot.candidates.length;
  }

  if (targets.length === 0) {
    throw new Error('没有可打包下载的成片');
  }

  const imageEntries: ZipEntryInput[] = [];
  const manifestItems: Array<{
    filename: string;
    shotTitle?: string;
    shotType?: string;
    sceneDetail?: string;
    qaStatus?: string;
  }> = [];

  for (let i = 0; i < targets.length; i++) {
    const cand = targets[i]!;
    const resp = await doFetch(cand.imageUrl);
    if (!resp.ok) continue;
    const bytes = new Uint8Array(await resp.arrayBuffer());
    const ext = detectImageExtension(resp.headers?.get?.('content-type') || null, cand.imageUrl);
    const labelSegment = sanitizeZipEntrySegment(
      cand.shotTitle || shoot.sceneName || shoot.sceneId || '成片',
      `镜头${i + 1}`
    );
    const entryName = `${String(imageEntries.length + 1).padStart(2, '0')}_${labelSegment}.${ext}`;
    imageEntries.push({ name: entryName, data: bytes });
    manifestItems.push({
      filename: entryName,
      shotTitle: cand.shotTitle,
      shotType: cand.shotType,
      sceneDetail: cand.sceneDetail,
      qaStatus: cand.qaReview?.status,
    });
  }

  if (imageEntries.length === 0) {
    throw new Error('拉取高清成片失败，请稍后重试');
  }

  const encoder = new TextEncoder();
  const manifestText = buildPhotoShootManifestText({
    shoot,
    personaName,
    exportedItems: manifestItems,
  });

  const entries: ZipEntryInput[] = [
    ...imageEntries,
    { name: '拍摄清单.txt', data: encoder.encode(manifestText) },
  ];

  const zipBytes = buildZipArchive(entries);
  const blob = new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
  const baseName = sanitizeArchiveFilename(
    `${personaName || shoot.personaName}-${shoot.title}${isSubset ? `-精选${imageEntries.length}张` : ''}`
  );
  return {
    blob,
    filename: `${baseName}.zip`,
    count: imageEntries.length,
  };
}

export interface CrossShootZipItemInput {
  shootId: string;
  shootTitle: string;
  platformName?: string;
  aspectRatio?: string;
  candidate: CandidateImage;
}

export function buildCrossShootManifestText(params: {
  personaName: string;
  exportedItems: Array<{
    filename: string;
    shootTitle: string;
    platformName?: string;
    aspectRatio?: string;
    shotTitle?: string;
    shotType?: string;
    sceneDetail?: string;
  }>;
}): string {
  const { personaName, exportedItems } = params;
  const distinctGroups = Array.from(new Set(exportedItems.map((i) => i.shootTitle).filter(Boolean)));
  const lines = [
    `【跨组精选出片合集】${personaName}`,
    `【来源写真组】共 ${distinctGroups.length} 组：${distinctGroups.join('、')}`,
    `【导出张数】共 ${exportedItems.length} 张`,
    `【导出时间】${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    '',
    '【精选清单】',
    ...exportedItems.map((item, idx) => {
      const idxTag = String(idx + 1).padStart(2, '0');
      const titlePart = item.shotTitle || `精选 ${idx + 1}`;
      const typePart = item.shotType ? ` [${item.shotType}]` : '';
      const ratioPart = item.aspectRatio ? ` (${item.aspectRatio})` : '';
      const detailPart = item.sceneDetail ? ` — ${item.sceneDetail}` : '';
      return `${idxTag}. ${item.filename}｜来源《${item.shootTitle}》｜${titlePart}${typePart}${ratioPart}${detailPart}`;
    }),
  ];
  return lines.join('\n').trim() + '\n';
}

/**
 * 将跨多组写真收藏的精选成片混搭打包为高清 ZIP + `精选清单.txt`：
 * - 自动按 MIME / URL 后缀识别扩展名，安全清洗中文条目名；
 * - 清单标明每张成片的来源写真组、镜头标题与画幅信息。
 */
export async function buildCrossShootZipArchive(params: {
  personaName: string;
  items: CrossShootZipItemInput[];
  fetchFn?: typeof fetch;
}): Promise<{ blob: Blob; filename: string; count: number }> {
  const { personaName, items } = params;
  const doFetch = params.fetchFn || fetch;
  const validItems = items.filter((it) => Boolean(it.candidate?.imageUrl));
  if (validItems.length === 0) {
    throw new Error('没有可混搭打包的精选成片');
  }

  const imageEntries: ZipEntryInput[] = [];
  const manifestItems: Array<{
    filename: string;
    shootTitle: string;
    platformName?: string;
    aspectRatio?: string;
    shotTitle?: string;
    shotType?: string;
    sceneDetail?: string;
  }> = [];

  for (let i = 0; i < validItems.length; i++) {
    const it = validItems[i]!;
    const cand = it.candidate;
    const resp = await doFetch(cand.imageUrl);
    if (!resp.ok) continue;
    const bytes = new Uint8Array(await resp.arrayBuffer());
    const ext = detectImageExtension(resp.headers?.get?.('content-type') || null, cand.imageUrl);
    const groupSeg = sanitizeZipEntrySegment(it.shootTitle, '写真组').slice(0, 18);
    const shotSeg = sanitizeZipEntrySegment(
      cand.shotTitle || cand.shotType || '精选',
      `精选${i + 1}`
    ).slice(0, 20);
    const entryName = `${String(imageEntries.length + 1).padStart(2, '0')}_${groupSeg}_${shotSeg}.${ext}`;
    imageEntries.push({ name: entryName, data: bytes });
    manifestItems.push({
      filename: entryName,
      shootTitle: it.shootTitle,
      platformName: it.platformName,
      aspectRatio: cand.aspectRatio || it.aspectRatio,
      shotTitle: cand.shotTitle,
      shotType: cand.shotType,
      sceneDetail: cand.sceneDetail,
    });
  }

  if (imageEntries.length === 0) {
    throw new Error('拉取跨组精选成片失败，请稍后重试');
  }

  const encoder = new TextEncoder();
  const manifestText = buildCrossShootManifestText({
    personaName,
    exportedItems: manifestItems,
  });

  const entries: ZipEntryInput[] = [
    ...imageEntries,
    { name: '精选清单.txt', data: encoder.encode(manifestText) },
  ];

  const zipBytes = buildZipArchive(entries);
  const blob = new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
  const baseName = sanitizeArchiveFilename(
    `${personaName || '我的IP'}-跨组精选${imageEntries.length}张`
  );
  return {
    blob,
    filename: `${baseName}.zip`,
    count: imageEntries.length,
  };
}

/**
 * 将一组场景写真打包为发布套图 (.zip)：含说明文案 + 全部高清原图。
 */
export async function buildPhotoShootPackZip(shoot: IpPhotoShootEntity): Promise<Blob> {
  const { blob } = await buildPhotoShootZipArchive({
    shoot,
    personaName: shoot.personaName,
  });
  return blob;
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
