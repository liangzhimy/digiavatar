import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  GNM_LAB_DIR,
  LOOKBOOK_PUBLIC_DIR,
  MEDIA_DIR,
  POSES_PUBLIC_DIR,
  YOLIOKU_MEDIA_DIR,
} from '../paths.js';
import type {
  AspectRatio,
  ImageChannelConfig,
  ImageGenerationDiagnostics,
  ImageRoutingStrategy,
  PhotoDegradePreset,
  ProviderSettings,
} from '../types.js';
import { normalizeBaseUrl } from './llmProvider.js';
import { ensureYoliokuImageCached } from '../yolioku/yoliokuService.js';
import { applyRealCaptureDegrade } from '../services/photoDegrade.js';
import {
  fetchSafeExternalImageBuffer,
  isProxyFeedImagePath,
  unwrapProxyImageUrl,
} from './externalImageFetch.js';

export interface GeneratedImageResult {
  imageUrl: string;
  modelLabel: string;
  aspectRatio: AspectRatio;
  channelId?: string;
  diagnostics?: ImageGenerationDiagnostics;
}

export interface PreparedRefImage {
  buffer: Buffer;
  mime: 'image/jpeg' | 'image/png';
  ext: 'jpg' | 'png';
}

export type RefFaceCropMode = 'studio_headshot' | 'external_face';

const IMAGE_HEADERS_TIMEOUT_MS = 300_000;
const DEFAULT_REF_MAX_EDGE = 1024;
const FACE_BLEND_REF_SIZE = 512;
const DEFAULT_REF_JPEG_QUALITY = 88;
const REF_CACHE_MAX_ENTRIES = 32;

const refPrepareCache = new Map<string, PreparedRefImage>();

function getCachedPreparedRef(key: string): PreparedRefImage | undefined {
  const hit = refPrepareCache.get(key);
  if (!hit) return undefined;
  // LRU refresh
  refPrepareCache.delete(key);
  refPrepareCache.set(key, hit);
  return hit;
}

function setCachedPreparedRef(key: string, value: PreparedRefImage): void {
  if (refPrepareCache.has(key)) {
    refPrepareCache.delete(key);
  } else if (refPrepareCache.size >= REF_CACHE_MAX_ENTRIES) {
    const oldest = refPrepareCache.keys().next().value;
    if (oldest !== undefined) refPrepareCache.delete(oldest);
  }
  refPrepareCache.set(key, value);
}

export function clearRefPrepareCache(): void {
  refPrepareCache.clear();
}

const CHANNEL_COOLDOWN_AUTH_MS = 10 * 60_000;
const CHANNEL_COOLDOWN_MODEL_MS = 5 * 60_000;
const CHANNEL_COOLDOWN_TRANSIENT_MS = 60_000;
const CHANNEL_COOLDOWN_PARSE_MS = 30_000;

interface SemaphoreWaiter {
  resolve: () => void;
  reject: (err: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

interface ChannelSemaphore {
  active: number;
  queue: SemaphoreWaiter[];
}

let imageMaxConcurrencyOverride: number | null = null;
const GLOBAL_SEMAPHORE_KEY = '__global__';
const channelSemaphores = new Map<string, ChannelSemaphore>();

let imageRoundRobinCursor = 0;
const channelCooldownMap = new Map<string, { until: number; reason: string }>();
const channelNoFidelityHosts = new Set<string>();
const channelNoQualityHosts = new Set<string>();

function getOrCreateSemaphore(key: string): ChannelSemaphore {
  let sem = channelSemaphores.get(key);
  if (!sem) {
    sem = { active: 0, queue: [] };
    channelSemaphores.set(key, sem);
  }
  return sem;
}

export function resolveImageMaxConcurrency(): number {
  if (imageMaxConcurrencyOverride !== null) return imageMaxConcurrencyOverride;
  const raw = Number(process.env.IMAGE_MAX_CONCURRENCY);
  if (Number.isFinite(raw) && raw >= 1) {
    return Math.max(1, Math.min(6, Math.round(raw)));
  }
  return 3;
}

export function setImageMaxConcurrencyOverride(limit: number | null): void {
  imageMaxConcurrencyOverride =
    limit === null ? null : Math.max(1, Math.min(16, Math.round(limit)));
}

export function getImageConcurrencyStats(channelKey = GLOBAL_SEMAPHORE_KEY): {
  active: number;
  queued: number;
  limit: number;
} {
  const sem = channelSemaphores.get(channelKey);
  return {
    active: sem?.active ?? 0,
    queued: sem?.queue.length ?? 0,
    limit: resolveImageMaxConcurrency(),
  };
}

function releaseChannelConcurrencySlot(channelKey: string, limit: number): void {
  const sem = channelSemaphores.get(channelKey);
  if (!sem) return;
  sem.active = Math.max(0, sem.active - 1);
  while (sem.active < limit && sem.queue.length > 0) {
    const next = sem.queue.shift()!;
    if (next.onAbort && next.signal) {
      next.signal.removeEventListener('abort', next.onAbort);
    }
    if (next.signal?.aborted) {
      next.reject(next.signal.reason || new Error('ABORTED'));
      continue;
    }
    sem.active += 1;
    next.resolve();
  }
  if (sem.active === 0 && sem.queue.length === 0 && channelKey !== GLOBAL_SEMAPHORE_KEY) {
    channelSemaphores.delete(channelKey);
  }
}

export async function runWithChannelConcurrencySlot<T>(
  channelKey: string,
  maxConcurrency: number | undefined,
  task: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    throw signal.reason || new Error('ABORTED');
  }
  const limit =
    imageMaxConcurrencyOverride !== null
      ? imageMaxConcurrencyOverride
      : maxConcurrency && Number.isFinite(maxConcurrency) && maxConcurrency >= 1
        ? Math.max(1, Math.min(16, Math.round(maxConcurrency)))
        : resolveImageMaxConcurrency();
  const sem = getOrCreateSemaphore(channelKey);
  if (sem.active < limit) {
    sem.active += 1;
  } else {
    await new Promise<void>((resolve, reject) => {
      const entry: SemaphoreWaiter = { resolve, reject, signal };
      if (signal) {
        const onAbort = () => {
          const idx = sem.queue.indexOf(entry);
          if (idx >= 0) sem.queue.splice(idx, 1);
          reject(signal.reason || new Error('ABORTED'));
        };
        entry.onAbort = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }
      sem.queue.push(entry);
    });
  }
  try {
    return await task();
  } finally {
    const currentLimit =
      imageMaxConcurrencyOverride !== null
        ? imageMaxConcurrencyOverride
        : maxConcurrency && Number.isFinite(maxConcurrency) && maxConcurrency >= 1
          ? Math.max(1, Math.min(16, Math.round(maxConcurrency)))
          : resolveImageMaxConcurrency();
    releaseChannelConcurrencySlot(channelKey, currentLimit);
  }
}

export async function runWithImageConcurrencySlot<T>(
  task: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  return runWithChannelConcurrencySlot(GLOBAL_SEMAPHORE_KEY, undefined, task, signal);
}

function buildFallbackChannelId(baseUrl: string, index: number): string {
  try {
    const host = new URL(normalizeBaseUrl(baseUrl)).hostname;
    if (host) return `${host}#${index}`;
  } catch {
    // ignore
  }
  return `image-channel-${index}`;
}

export function resolveEffectiveImageChannels(
  settings: ProviderSettings
): ImageChannelConfig[] {
  const defaultModel = settings.imageModel.trim() || 'gpt-image-2.6';
  const configured = (settings.imageChannels || [])
    .map((ch, idx) => ({
      ...ch,
      id: (ch.id || '').trim() || buildFallbackChannelId(ch.baseUrl, idx + 1),
      baseUrl: normalizeBaseUrl(ch.baseUrl || settings.imageBaseUrl),
      apiKey: (ch.apiKey || '').trim(),
      model: (ch.model || '').trim() || defaultModel,
    }))
    .filter((ch) => Boolean(ch.apiKey));

  if (configured.length > 0) {
    return configured;
  }

  const singleKey = settings.imageApiKey.trim();
  if (!singleKey) return [];
  const baseUrl = normalizeBaseUrl(settings.imageBaseUrl);
  return [
    {
      id: buildFallbackChannelId(baseUrl, 1),
      baseUrl,
      apiKey: singleKey,
      model: defaultModel,
    },
  ];
}

export function markImageChannelCooldown(
  channelId: string,
  durationMs: number,
  reason: string,
  now = Date.now()
): void {
  if (durationMs <= 0) return;
  channelCooldownMap.set(channelId, {
    until: now + durationMs,
    reason: reason.slice(0, 160),
  });
}

export function clearImageChannelCooldown(channelId: string): void {
  channelCooldownMap.delete(channelId);
}

export function resetImageChannelRouterState(): void {
  imageRoundRobinCursor = 0;
  channelCooldownMap.clear();
  channelNoFidelityHosts.clear();
  channelNoQualityHosts.clear();
}

export function getImageChannelHealthSnapshot(
  now = Date.now()
): Array<{ channelId: string; coolingDown: boolean; remainingMs: number; reason: string }> {
  const out: Array<{
    channelId: string;
    coolingDown: boolean;
    remainingMs: number;
    reason: string;
  }> = [];
  for (const [channelId, info] of channelCooldownMap.entries()) {
    const remainingMs = Math.max(0, info.until - now);
    if (remainingMs === 0) {
      channelCooldownMap.delete(channelId);
      continue;
    }
    out.push({
      channelId,
      coolingDown: true,
      remainingMs,
      reason: info.reason,
    });
  }
  return out;
}

export function orderImageChannelsForAttempt(
  channels: ImageChannelConfig[],
  strategy: ImageRoutingStrategy = 'round-robin',
  now = Date.now(),
  opts?: { preferInputFidelitySupport?: boolean }
): ImageChannelConfig[] {
  if (channels.length <= 1) return [...channels];

  let ordered: ImageChannelConfig[];
  if (strategy === 'failover') {
    ordered = [...channels];
  } else {
    const start = imageRoundRobinCursor % channels.length;
    imageRoundRobinCursor = (imageRoundRobinCursor + 1) % 1_000_000_000;
    ordered = [...channels.slice(start), ...channels.slice(0, start)];
  }

  const healthy: ImageChannelConfig[] = [];
  const cooling: Array<{ channel: ImageChannelConfig; until: number }> = [];

  for (const ch of ordered) {
    const entry = channelCooldownMap.get(ch.id);
    if (entry && entry.until > now) {
      cooling.push({ channel: ch, until: entry.until });
    } else {
      if (entry) channelCooldownMap.delete(ch.id);
      healthy.push(ch);
    }
  }

  cooling.sort((a, b) => a.until - b.until);

  if (opts?.preferInputFidelitySupport && healthy.length > 1) {
    const fidelityHealthy: ImageChannelConfig[] = [];
    const nonFidelityHealthy: ImageChannelConfig[] = [];
    for (const ch of healthy) {
      const baseUrl = normalizeBaseUrl(ch.baseUrl);
      const supports = ch.supportsInputFidelity !== false && !channelNoFidelityHosts.has(baseUrl);
      if (supports) fidelityHealthy.push(ch);
      else nonFidelityHealthy.push(ch);
    }
    return [...fidelityHealthy, ...nonFidelityHealthy, ...cooling.map((x) => x.channel)];
  }

  return [...healthy, ...cooling.map((x) => x.channel)];
}

function classifyHttpErrorCooldownMs(status: number, bodyText: string): number {
  if (status === 401 || status === 402 || status === 403) {
    return CHANNEL_COOLDOWN_AUTH_MS;
  }
  if (
    status === 404 ||
    /media_channels_unavailable|model_not_found|no\s+available\s+channel/i.test(bodyText)
  ) {
    return CHANNEL_COOLDOWN_MODEL_MS;
  }
  if (status === 429 || status >= 500) {
    return CHANNEL_COOLDOWN_TRANSIENT_MS;
  }
  if (status === 400 || status === 422) {
    if (/content_policy|safety|moderation|nsfw|prohibited/i.test(bodyText)) {
      return 0;
    }
    return CHANNEL_COOLDOWN_PARSE_MS;
  }
  return CHANNEL_COOLDOWN_TRANSIENT_MS;
}

export function resolveImageApiSize(
  aspectRatio: AspectRatio,
  model: string,
  endpointUrl: string
): { primarySize: string; fallbackSize?: string } {
  // GPT Image 2.5/2.6 严格要求宽高均为 16 的整数倍（1080 非 16 倍数会导致部分中转站 400 降级为 2:3）
  const alignedExactSize =
    aspectRatio === '16:9'
      ? '1824x1024'
      : aspectRatio === '3:4'
        ? '1152x1536'
        : aspectRatio === '4:3'
          ? '1536x1152'
          : aspectRatio === '9:16'
            ? '1024x1824'
            : '1024x1024';

  const legacySize =
    aspectRatio === '16:9' || aspectRatio === '4:3'
      ? '1536x1024'
      : aspectRatio === '3:4' || aspectRatio === '9:16'
        ? '1024x1536'
        : '1024x1024';

  const isOfficialOpenAi = /(?:^|\/\/)api\.openai\.com(?:\/|$)/i.test(endpointUrl);
  if (isOfficialOpenAi && /^gpt-image-1(?:\.5)?$/i.test(model.trim())) {
    return { primarySize: legacySize };
  }
  return {
    primarySize: alignedExactSize,
    fallbackSize: alignedExactSize !== legacySize ? legacySize : undefined,
  };
}

export async function saveBufferToMedia(
  buffer: Buffer,
  ext = 'png',
  prefix = 'gen'
): Promise<string> {
  await fs.mkdir(MEDIA_DIR, { recursive: true });
  const hash = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 12);
  const filename = `${prefix}-${Date.now().toString(36)}-${hash}.${ext}`;
  const fullPath = path.join(MEDIA_DIR, filename);
  await fs.writeFile(fullPath, buffer);
  return `/media/${filename}`;
}

export async function saveDataUrlToMedia(
  dataUrl: string,
  prefix = 'upload'
): Promise<string> {
  const match = (dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    throw new Error('无效的图片 Data URL 格式');
  }
  const mime = match[1]!.toLowerCase();
  const ext = mime.includes('jpeg') || mime.includes('jpg')
    ? 'jpg'
    : mime.includes('webp')
      ? 'webp'
      : 'png';
  const buf = Buffer.from(match[2]!, 'base64');
  return saveBufferToMedia(buf, ext, prefix);
}

/**
 * 安全解析本地 `/lookbook/<filename>` 静态图路径（严格拦截路径穿越与非单段路径）。
 */
export function resolveLookbookImagePath(rawUrl?: string): string | null {
  const clean = (rawUrl || '').trim().split('?')[0] || '';
  if (!clean.startsWith('/lookbook/')) return null;
  const encodedRel = clean.slice('/lookbook/'.length);
  if (!encodedRel) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(encodedRel);
  } catch {
    return null;
  }
  if (!rel || rel.includes('..') || rel.includes('/') || rel.includes('\\') || rel.includes('\0')) {
    return null;
  }
  const base = path.basename(rel);
  if (!base || base !== rel || base.startsWith('.')) return null;
  const resolved = path.resolve(LOOKBOOK_PUBLIC_DIR, base);
  const rootPrefix = path.resolve(LOOKBOOK_PUBLIC_DIR) + path.sep;
  if (!resolved.startsWith(rootPrefix)) return null;
  return resolved;
}

/**
 * 安全解析本地 `/poses/<filename>` 静态姿势图路径（严格拦截路径穿越与非单段路径）。
 */
export function resolvePoseImagePath(rawUrl?: string): string | null {
  const clean = (rawUrl || '').trim().split('?')[0] || '';
  if (!clean.startsWith('/poses/')) return null;
  const encodedRel = clean.slice('/poses/'.length);
  if (!encodedRel) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(encodedRel);
  } catch {
    return null;
  }
  if (!rel || rel.includes('..') || rel.includes('/') || rel.includes('\\') || rel.includes('\0')) {
    return null;
  }
  const base = path.basename(rel);
  if (!base || base !== rel || base.startsWith('.')) return null;
  const resolved = path.resolve(POSES_PUBLIC_DIR, base);
  const rootPrefix = path.resolve(POSES_PUBLIC_DIR) + path.sep;
  if (!resolved.startsWith(rootPrefix)) return null;
  return resolved;
}

/**
 * 安全解析本地 `/gnm-lab-media/<subpath>` 静态图路径（支持多级子目录，严格拦截路径穿越与隐藏段）。
 */
export function resolveGnmLabMediaPath(
  rawUrl?: string,
  labDir = GNM_LAB_DIR
): string | null {
  const clean = (rawUrl || '').trim().split('?')[0] || '';
  if (!clean.startsWith('/gnm-lab-media/')) return null;
  const encodedRel = clean.slice('/gnm-lab-media/'.length).replace(/^\/+/, '');
  if (!encodedRel) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(encodedRel);
  } catch {
    return null;
  }
  if (!rel || rel.includes('..') || rel.includes('\\') || rel.includes('\0')) {
    return null;
  }
  const segments = rel.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === '.' || seg === '..' || seg.startsWith('.'))) {
    return null;
  }
  const resolvedRoot = path.resolve(labDir);
  const resolved = path.resolve(resolvedRoot, ...segments);
  const rootPrefix = resolvedRoot + path.sep;
  if (!resolved.startsWith(rootPrefix)) return null;
  return resolved;
}

export async function loadImageUrlAsBuffer(imageUrl: string): Promise<Buffer | null> {
  const clean = (imageUrl || '').trim();
  if (!clean) return null;

  const dataMatch = clean.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/);
  if (dataMatch) {
    return Buffer.from(dataMatch[1]!, 'base64');
  }

  if (clean.startsWith('/media/')) {
    const cleanNoQuery = clean.split('?')[0] || '';
    const rel = cleanNoQuery.slice('/media/'.length).replace(/^\/+/, '');
    if (!rel || rel.includes('..') || rel.includes('/') || rel.includes('\\')) return null;
    try {
      return await fs.readFile(path.join(MEDIA_DIR, rel));
    } catch {
      return null;
    }
  }

  if (clean.startsWith('/lookbook/')) {
    const absPath = resolveLookbookImagePath(clean);
    if (!absPath) return null;
    try {
      return await fs.readFile(absPath);
    } catch {
      return null;
    }
  }

  if (clean.startsWith('/poses/')) {
    const absPath = resolvePoseImagePath(clean);
    if (!absPath) return null;
    try {
      return await fs.readFile(absPath);
    } catch {
      return null;
    }
  }

  if (clean.startsWith('/gnm-lab-media/')) {
    const absPath = resolveGnmLabMediaPath(clean);
    if (!absPath) return null;
    try {
      return await fs.readFile(absPath);
    } catch {
      return null;
    }
  }

  if (clean.startsWith('/yolioku-media/')) {
    const cleanNoQuery = clean.split('?')[0] || '';
    const rel = cleanNoQuery.slice('/yolioku-media/'.length).replace(/^\/+/, '');
    if (!rel || rel.includes('..') || rel.includes('/') || rel.includes('\\')) return null;
    try {
      return await fs.readFile(path.join(YOLIOKU_MEDIA_DIR, rel));
    } catch {
      return null;
    }
  }

  if (clean.startsWith('/api/yolioku/image')) {
    try {
      const parsed = new URL(clean, 'http://localhost');
      const rawPath = parsed.searchParams.get('path') || '';
      if (!rawPath) return null;
      const cached = await ensureYoliokuImageCached(rawPath);
      return cached.buffer;
    } catch {
      return null;
    }
  }

  if (isProxyFeedImagePath(clean) || /^https?:\/\//i.test(clean)) {
    const isProxy = isProxyFeedImagePath(clean);
    const targetUrl = unwrapProxyImageUrl(clean);
    if (!/^https?:\/\//i.test(targetUrl)) return null;
    try {
      const fetched = await fetchSafeExternalImageBuffer(targetUrl, {
        timeoutMs: 20_000,
        maxBytes: 12 * 1024 * 1024,
        preferProxyCache: isProxy,
        allowProxyCacheFallback: true,
      });
      return fetched.buffer;
    } catch {
      return null;
    }
  }

  return null;
}

export async function prepareRefImageBuffer(
  rawBuf: Buffer,
  opts?: {
    maxEdge?: number;
    cropRightFace?: boolean;
    faceCropMode?: RefFaceCropMode;
    jpegQuality?: number;
    forcePng?: boolean;
  }
): Promise<PreparedRefImage> {
  const maxEdge = opts?.maxEdge ?? DEFAULT_REF_MAX_EDGE;
  const cropRightFace = Boolean(opts?.cropRightFace);
  const faceCropMode = opts?.faceCropMode;
  const jpegQuality = opts?.jpegQuality ?? DEFAULT_REF_JPEG_QUALITY;
  const forcePng = Boolean(opts?.forcePng);

  const rawHash = crypto.createHash('sha1').update(rawBuf).digest('hex');
  const cacheKey = `${rawHash}|${maxEdge}|${cropRightFace ? 1 : 0}|${faceCropMode || 'none'}|${jpegQuality}|${forcePng ? 1 : 0}`;
  const cached = getCachedPreparedRef(cacheKey);
  if (cached) return cached;

  let pipeline = sharp(rawBuf).rotate();
  const meta = await pipeline.metadata();
  let curWidth = meta.width || 0;
  let curHeight = meta.height || 0;

  if (cropRightFace && curWidth > curHeight * 1.35 && curWidth >= 400 && curHeight >= 200) {
    // 16:9 标准三视图右侧为唯一正面头部大特写区域，仅在作为锁脸参考且原图是横版三视图时裁取右侧头特区
    const cropLeft = Math.floor(curWidth * 0.62);
    const cropWidth = Math.max(1, curWidth - cropLeft);
    pipeline = pipeline.extract({ left: cropLeft, top: 0, width: cropWidth, height: curHeight });
    curWidth = cropWidth;
  }

  let hasMeaningfulAlpha = false;
  if (!forcePng && meta.hasAlpha) {
    try {
      const stats = await sharp(rawBuf).stats();
      const alphaChannel = stats.channels[3];
      if (alphaChannel && alphaChannel.min < 250) {
        hasMeaningfulAlpha = true;
      }
    } catch {
      hasMeaningfulAlpha = false;
    }
  }

  let resized: ReturnType<typeof sharp>;
  if (faceCropMode === 'studio_headshot') {
    // 融脸场景：剥离 3:4 棚拍原图的头顶大留白、肩膀与素领，标准化为 512×512 纯面部参考，彻底破除 /images/edits 原地底图锁死
    if (curHeight > curWidth * 1.15 && curWidth >= 200 && curHeight >= 240) {
      const side = Math.max(1, Math.min(curWidth, Math.round(curWidth * 0.68)));
      const left = Math.max(0, Math.round((curWidth - side) / 2));
      const top = Math.max(0, Math.min(curHeight - side, Math.round(curHeight * 0.13)));
      pipeline = pipeline.extract({ left, top, width: side, height: side });
      resized = pipeline.resize(FACE_BLEND_REF_SIZE, FACE_BLEND_REF_SIZE, {
        fit: 'cover',
        position: 'centre',
      });
    } else {
      resized = pipeline.resize(FACE_BLEND_REF_SIZE, FACE_BLEND_REF_SIZE, {
        fit: 'cover',
        position: 'attention',
      });
    }
  } else if (faceCropMode === 'external_face') {
    // 外部人脸参考：若为细长半身/全身竖图先聚焦上半身头像区，再统一规范为等大 512×512 方形参考（小图同步放大以获得对等视觉权重）
    if (curHeight > curWidth * 1.45 && curWidth >= 160 && curHeight >= 240) {
      const topHeight = Math.max(1, Math.min(curHeight, Math.round(curWidth * 1.15)));
      pipeline = pipeline.extract({ left: 0, top: 0, width: curWidth, height: topHeight });
    }
    resized = pipeline.resize(FACE_BLEND_REF_SIZE, FACE_BLEND_REF_SIZE, {
      fit: 'cover',
      position: 'attention',
    });
  } else {
    resized = pipeline.resize({
      width: maxEdge,
      height: maxEdge,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }

  let result: PreparedRefImage;
  if (forcePng || hasMeaningfulAlpha) {
    const buffer = await resized.png({ compressionLevel: 9 }).toBuffer();
    result = { buffer, mime: 'image/png', ext: 'png' };
  } else {
    // 无透明通道的参考图统一压缩为高画质 JPEG，将上传体积从 ~3MB PNG 降至 ~120KB（快 5x 以上）
    const buffer = await resized
      .jpeg({ quality: jpegQuality, mozjpeg: true })
      .toBuffer();
    result = { buffer, mime: 'image/jpeg', ext: 'jpg' };
  }

  setCachedPreparedRef(cacheKey, result);
  return result;
}

export async function prepareRefPngBuffer(
  rawBuf: Buffer,
  opts?: { maxEdge?: number; cropRightFace?: boolean }
): Promise<Buffer> {
  const prepared = await prepareRefImageBuffer(rawBuf, {
    maxEdge: opts?.maxEdge ?? 1440,
    cropRightFace: opts?.cropRightFace,
    forcePng: true,
  });
  return prepared.buffer;
}

async function fetchImageEndpoint(
  url: string,
  init: RequestInit,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; status: number; text: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('IMAGE_TIMEOUT')), IMAGE_HEADERS_TIMEOUT_MS);
  const onOuter = () => ctrl.abort(signal?.reason);
  signal?.addEventListener('abort', onOuter, { once: true });
  try {
    const res = await fetchImpl(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onOuter);
  }
}

async function extractImageBufferFromApiResponse(
  rawText: string,
  fetchImpl: typeof fetch = fetch
): Promise<Buffer> {
  const parsed = JSON.parse(rawText) as {
    data?: Array<{ url?: string; b64_json?: string }>;
    error?: { message?: string };
  };
  if (parsed.error?.message) {
    throw new Error(`生图服务返回错误：${parsed.error.message}`);
  }
  const first = parsed.data?.[0];
  if (first?.b64_json) {
    return Buffer.from(first.b64_json, 'base64');
  }
  if (first?.url) {
    const dl = await fetchImpl(first.url);
    if (!dl.ok) {
      throw new Error(`下载生成图片失败 (${dl.status})`);
    }
    return Buffer.from(await dl.arrayBuffer());
  }
  throw new Error('生图响应中未包含有效图片数据');
}

export type ImageGenerationQuality = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'auto';

export async function generateImageWithProvider(params: {
  prompt: string;
  aspectRatio: AspectRatio;
  referenceUrls?: string[];
  requireAllReferences?: boolean;
  cropRightFaceUrls?: Set<string>;
  faceCropModes?: Map<string, RefFaceCropMode>;
  inputFidelity?: 'high' | 'low';
  preferInputFidelitySupport?: boolean;
  quality?: ImageGenerationQuality;
  realismDegrade?: {
    preset: PhotoDegradePreset;
    strength?: number;
  };
  settings: ProviderSettings;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
}): Promise<GeneratedImageResult> {
  const channels = resolveEffectiveImageChannels(params.settings);
  if (channels.length === 0) {
    throw new Error('尚未配置图片生成 API Key，请先在右上角「设置」中填入生图密钥');
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const nowFn = params.nowMs ?? Date.now;

  const refUrls = (params.referenceUrls || []).slice(0, 6);
  const preparedRefsRaw = await Promise.all(
    refUrls.map(async (url) => {
      const raw = await loadImageUrlAsBuffer(url);
      if (!raw) return null;
      return prepareRefImageBuffer(raw, {
        maxEdge: DEFAULT_REF_MAX_EDGE,
        cropRightFace: params.cropRightFaceUrls?.has(url),
        faceCropMode: params.faceCropModes?.get(url),
      });
    })
  );
  const preparedRefs = preparedRefsRaw.filter((x): x is PreparedRefImage => Boolean(x));
  // 按编号绑定的锁脸、衣橱、商品图不能因缺图而顺次前移。
  if (params.requireAllReferences && preparedRefs.length !== (params.referenceUrls?.length ?? 0)) {
    throw new Error('写真参考图读取不完整或超过 6 张，请检查锁脸、穿搭、场景和商品参考图');
  }
  const isEdit = preparedRefs.length > 0;

  const strategy: ImageRoutingStrategy =
    params.settings.imageRoutingStrategy === 'failover' ? 'failover' : 'round-robin';
  const attemptOrder = orderImageChannelsForAttempt(channels, strategy, nowFn(), {
    preferInputFidelitySupport: Boolean(params.preferInputFidelitySupport && isEdit && params.inputFidelity),
  });
  const attemptErrors: string[] = [];

  let outBuf: Buffer | null = null;
  let usedChannel: ImageChannelConfig | null = null;
  let finalDiagnostics: ImageGenerationDiagnostics | undefined;
  let failedChannelAttempts = 0;

  for (const channel of attemptOrder) {
    if (params.signal?.aborted) {
      throw params.signal.reason || new Error('ABORTED');
    }

    const baseUrl = normalizeBaseUrl(channel.baseUrl);
    const model = channel.model.trim() || 'gpt-image-2.6';
    const endpoint = isEdit ? `${baseUrl}/images/edits` : `${baseUrl}/images/generations`;
    const { primarySize, fallbackSize } = resolveImageApiSize(
      params.aspectRatio,
      model,
      baseUrl
    );
    const channelAllowsFidelity =
      channel.supportsInputFidelity !== false && !channelNoFidelityHosts.has(baseUrl);
    const initialIncludeFidelity = Boolean(isEdit && params.inputFidelity && channelAllowsFidelity);
    const initialIncludeQuality = Boolean(params.quality && !channelNoQualityHosts.has(baseUrl));

    const tryCall = async (size: string, includeFidelity: boolean, includeQuality: boolean) => {
      if (isEdit) {
        const form = new FormData();
        form.append('model', model);
        form.append('prompt', params.prompt);
        form.append('size', size);
        form.append('n', '1');
        if (includeQuality && params.quality) {
          form.append('quality', params.quality);
        }
        if (includeFidelity && params.inputFidelity) {
          form.append('input_fidelity', params.inputFidelity);
        }
        preparedRefs.forEach((ref, idx) => {
          const blob = new Blob([new Uint8Array(ref.buffer)], { type: ref.mime });
          form.append(
            preparedRefs.length === 1 ? 'image' : 'image[]',
            blob,
            `ref-${idx + 1}.${ref.ext}`
          );
        });
        return fetchImageEndpoint(
          endpoint,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${channel.apiKey}` },
            body: form,
          },
          params.signal,
          fetchImpl
        );
      }

      const payload: Record<string, unknown> = {
        model,
        prompt: params.prompt,
        size,
        n: 1,
      };
      if (includeQuality && params.quality) {
        payload.quality = params.quality;
      }

      return fetchImageEndpoint(
        endpoint,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${channel.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        },
        params.signal,
        fetchImpl
      );
    };

    const startedAt = nowFn();
    const semKey = channels.length === 1 ? GLOBAL_SEMAPHORE_KEY : `ch:${channel.id}`;

    try {
      const attemptResult = await runWithChannelConcurrencySlot(
        semKey,
        channel.maxConcurrency,
        async () => {
          let includeFidelity = initialIncludeFidelity;
          let includeQuality = initialIncludeQuality;
          let actualSize = primarySize;
          let retries = 0;
          let res = await tryCall(actualSize, includeFidelity, includeQuality);

          if (!res.ok && includeFidelity && (res.status === 400 || res.status === 422)) {
            retries += 1;
            const retryWithoutFidelity = await tryCall(actualSize, false, includeQuality);
            if (retryWithoutFidelity.ok) {
              channelNoFidelityHosts.add(baseUrl);
            }
            res = retryWithoutFidelity;
            includeFidelity = false;
          }

          const isPureSizeError =
            /size|dimension|step|edge|1824x1024|1152x1536|1536x1152|1024x1824/i.test(res.text) &&
            !/quality/i.test(res.text);

          if (
            !res.ok &&
            includeQuality &&
            !isPureSizeError &&
            (res.status === 400 || res.status === 422) &&
            /quality|unknown_parameter|invalid_value|unsupported/i.test(res.text)
          ) {
            retries += 1;
            const retryWithoutQuality = await tryCall(actualSize, includeFidelity, false);
            if (retryWithoutQuality.ok) {
              channelNoQualityHosts.add(baseUrl);
            }
            res = retryWithoutQuality;
            includeQuality = false;
          }

          if (
            !res.ok &&
            fallbackSize &&
            (res.status === 400 || res.status === 422) &&
            /size|dimension|invalid_value|step|edge|1824x1024|1152x1536|1536x1152|1024x1824/i.test(res.text)
          ) {
            retries += 1;
            actualSize = fallbackSize;
            includeFidelity = false;
            res = await tryCall(actualSize, includeFidelity, includeQuality);
          }

          if (!res.ok) {
            const snippet = res.text.slice(0, 260);
            const cooldownMs = classifyHttpErrorCooldownMs(res.status, res.text);
            const err = new Error(`图片生成接口请求失败 (${res.status})：${snippet}`) as Error & {
              cooldownMs?: number;
            };
            err.cooldownMs = cooldownMs;
            throw err;
          }

          const buffer = await extractImageBufferFromApiResponse(res.text, fetchImpl);
          return {
            buffer,
            actualSize,
            includeFidelity,
            includeQuality,
            retries,
          };
        },
        params.signal
      );

      clearImageChannelCooldown(channel.id);
      const elapsedMs = Math.max(0, nowFn() - startedAt);
      const elapsedSec = (elapsedMs / 1000).toFixed(1);
      if (channels.length > 1) {
        console.info(
          `[imageProvider] ok channel=${channel.id} model=${model} mode=${isEdit ? 'edit' : 'gen'} size=${attemptResult.actualSize} qualitySent=${attemptResult.includeQuality} fidelitySent=${attemptResult.includeFidelity} retries=${attemptResult.retries} elapsed=${elapsedSec}s`
        );
      }
      outBuf = attemptResult.buffer;
      usedChannel = channel;
      finalDiagnostics = {
        channelId: channel.id,
        model,
        mode: isEdit ? 'edit' : 'generation',
        requestedSize: primarySize,
        actualRequestSize: attemptResult.actualSize,
        sizeFallbackUsed: attemptResult.actualSize !== primarySize,
        requestedQuality: params.quality,
        qualitySent: Boolean(attemptResult.includeQuality && params.quality),
        requestedInputFidelity: isEdit ? params.inputFidelity : undefined,
        inputFidelitySent: Boolean(isEdit && attemptResult.includeFidelity && params.inputFidelity),
        upstreamExecutionConfirmed: 'unknown',
        retries: attemptResult.retries,
        failedChannelAttempts,
        elapsedMs,
      };
      break;
    } catch (err) {
      if (params.signal?.aborted) {
        throw err;
      }
      failedChannelAttempts += 1;
      const message = err instanceof Error ? err.message : String(err);
      const explicitCooldown =
        err && typeof err === 'object' && 'cooldownMs' in err
          ? Number((err as { cooldownMs?: number }).cooldownMs)
          : undefined;
      const cooldownMs =
        typeof explicitCooldown === 'number' && Number.isFinite(explicitCooldown)
          ? explicitCooldown
          : CHANNEL_COOLDOWN_TRANSIENT_MS;

      if (channels.length > 1) {
        markImageChannelCooldown(channel.id, cooldownMs, message, nowFn());
        console.warn(
          `[imageProvider] channel=${channel.id} failed (${cooldownMs > 0 ? `cooldown=${Math.round(cooldownMs / 1000)}s` : 'no-cooldown'}): ${message.slice(0, 180)}`
        );
      }
      attemptErrors.push(`[${channel.id}] ${message}`);
    }
  }

  if (!outBuf || !usedChannel) {
    if (attemptErrors.length === 1) {
      throw new Error(attemptErrors[0]!.replace(/^\[[^\]]+\]\s*/, ''));
    }
    throw new Error(`所有生图通道均失败：${attemptErrors.join(' | ')}`);
  }

  let finalBuf = outBuf;
  if (params.realismDegrade && params.realismDegrade.preset !== 'off') {
    const degraded = await applyRealCaptureDegrade(outBuf, params.realismDegrade);
    finalBuf = degraded.buffer;
  }

  const imageUrl = await saveBufferToMedia(finalBuf, 'png', 'persona');
  return {
    imageUrl,
    modelLabel: usedChannel.model.trim() || 'gpt-image-2.6',
    aspectRatio: params.aspectRatio,
    channelId: usedChannel.id,
    diagnostics: finalDiagnostics,
  };
}
