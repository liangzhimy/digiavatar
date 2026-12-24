import crypto from 'node:crypto';
import sharp from 'sharp';
import type {
  PhotoReferenceDna,
  PhotoReferenceItem,
  PhotoReferenceSourceType,
  ProviderSettings,
  WebLookbookPhotoItem,
  WebLookbookSearchResult,
} from '../types.js';
import { getEffectiveSettings, loadStore, mutateStore } from '../store.js';
import { saveBufferToMedia, saveDataUrlToMedia } from '../providers/imageProvider.js';
import {
  ALLOWED_IMAGE_MIMES,
  assertSafeExternalUrl,
  assertSafeRemoteImageUrl,
  BROWSER_IMAGE_USER_AGENT,
  buildExternalImageRequestHeaders,
  buildFriendlyRefererForUrl,
  defaultDnsLookupAll,
  fetchSafeExternalImageBuffer,
  isBlockedIpAddress,
  isExternalImageSecurityError,
  isExternalOrProxyImageUrl,
  isProxyFeedImagePath,
  readResponseBufferWithLimit,
  unwrapProxyImageUrl,
  type DnsLookupAllFn,
} from '../providers/externalImageFetch.js';
import { extractReferencePhotoDna } from '../agents/photoShootAgent.js';
import { loadPhotoLookbookItems } from '../skills/skillRegistry.js';

export {
  ALLOWED_IMAGE_MIMES,
  assertSafeExternalUrl,
  assertSafeRemoteImageUrl,
  BROWSER_IMAGE_USER_AGENT,
  buildExternalImageRequestHeaders,
  buildFriendlyRefererForUrl,
  isBlockedIpAddress,
  isExternalOrProxyImageUrl,
  readResponseBufferWithLimit,
  unwrapProxyImageUrl,
  type DnsLookupAllFn,
};

const IMPORT_TIMEOUT_MS = 12_000;
const IMPORT_MAX_BYTES = 12 * 1024 * 1024;
const IMPORT_MAX_REDIRECTS = 4;
const WEB_SEARCH_TIMEOUT_MS = 8_000;
const WEB_SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const WEB_SEARCH_CACHE_MAX = 64;
const USER_AGENT = 'AvatorPlat-PhotoReference/1.0 (+https://github.com/avatorplat)';

const VALID_SOURCE_TYPES = new Set<PhotoReferenceSourceType>([
  'upload',
  'url',
  'web',
  'lookbook',
  'pose',
]);

export interface PhotoReferenceServiceDeps {
  fetchFn?: typeof fetch;
  dnsLookupFn?: DnsLookupAllFn;
  extractReferenceDnaFn?: typeof extractReferencePhotoDna;
  customStorePath?: string;
  lookbookDir?: string;
  settingsOverride?: ProviderSettings;
}

function deriveTitleFromUrl(url: URL, fallback = '网络采集参考图'): string {
  const lastSeg = url.pathname.split('/').filter(Boolean).pop() || '';
  if (!lastSeg) return fallback;
  try {
    const decoded = decodeURIComponent(lastSeg).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ').trim();
    return decoded.slice(0, 60) || fallback;
  } catch {
    return fallback;
  }
}

function collectCandidateImportUrls(input: {
  url: string;
  fallbackUrl?: string;
  fallbackUrls?: string[];
}): { primaryUrl: string; primaryWasProxy: boolean; candidates: Array<{ url: string; wasProxy: boolean }> } {
  const rawPrimary = (input.url || '').trim();
  const primaryWasProxy = isProxyFeedImagePath(rawPrimary);
  const primaryUrl = unwrapProxyImageUrl(rawPrimary);

  const candidates: Array<{ url: string; wasProxy: boolean }> = [];
  const seen = new Set<string>();
  const pushOne = (raw?: string) => {
    const clean = (raw || '').trim();
    if (!clean) return;
    const wasProxy = isProxyFeedImagePath(clean);
    const unwrapped = unwrapProxyImageUrl(clean);
    if (!unwrapped || seen.has(unwrapped)) return;
    seen.add(unwrapped);
    candidates.push({ url: unwrapped, wasProxy });
  };

  pushOne(rawPrimary);
  pushOne(input.fallbackUrl);
  if (Array.isArray(input.fallbackUrls)) {
    for (const u of input.fallbackUrls) {
      pushOne(u);
    }
  }

  return { primaryUrl, primaryWasProxy, candidates };
}

/**
 * 从网络图片 URL 安全采集参考图到本地媒体库：
 * - 严格 SSRF 防护（协议校验 + DNS 解析 IP 校验 + 逐跳重定向复检）；
 * - 支持自动解包站内 `/api/photo-feed/proxy-image?url=...` 与多候选 URL（`fallbackUrl`/`fallbackUrls`）自动回退；
 * - 遇到 403/401 自动尝试「无 Referer」与「百度 Referer」重试，并在代理内存缓存命中时直接复用；
 * - 兼容 `application/octet-stream` 与空 Content-Type，交由 `sharp().metadata()` 校验真实位图格式；
 * - 保留原始请求 `sourceUrl` 以便前端精确匹配收藏态。
 */
export async function importReferenceImageFromUrl(
  input: {
    url: string;
    fallbackUrl?: string;
    fallbackUrls?: string[];
    title?: string;
    saveToCollection?: boolean;
    sourceType?: PhotoReferenceSourceType;
    sourceCredit?: string;
    category?: string;
    tags?: string[];
  },
  deps: PhotoReferenceServiceDeps = {}
): Promise<{
  imageUrl: string;
  sourceUrl: string;
  width: number;
  height: number;
  usedFallback?: boolean;
  reference?: PhotoReferenceItem;
}> {
  const dnsLookupFn = deps.dnsLookupFn || defaultDnsLookupAll;
  const { primaryUrl, candidates } = collectCandidateImportUrls(input);
  const primaryParsed = await assertSafeRemoteImageUrl(primaryUrl, dnsLookupFn);

  let fetched: Awaited<ReturnType<typeof fetchSafeExternalImageBuffer>> | null = null;
  let usedFallback = false;
  let lastError: unknown = null;

  for (let i = 0; i < candidates.length; i++) {
    const cand = candidates[i]!;
    try {
      fetched = await fetchSafeExternalImageBuffer(cand.url, {
        timeoutMs: IMPORT_TIMEOUT_MS,
        maxBytes: IMPORT_MAX_BYTES,
        maxRedirects: IMPORT_MAX_REDIRECTS,
        fetchFn: deps.fetchFn,
        dnsLookupFn,
        preferProxyCache: cand.wasProxy || i > 0,
        allowProxyCacheFallback: true,
      });
      usedFallback = i > 0;
      break;
    } catch (err) {
      if (isExternalImageSecurityError(err)) {
        throw err;
      }
      lastError = err;
    }
  }

  if (!fetched) {
    throw lastError instanceof Error ? lastError : new Error('下载图片失败，请换一张图或稍后重试');
  }

  const processed = await sharp(fetched.buffer)
    .rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 88 })
    .toBuffer({ resolveWithObject: true });

  const localImageUrl = await saveBufferToMedia(processed.data, 'jpg', 'ref-url');
  const preservedSourceUrl = primaryUrl;

  let reference: PhotoReferenceItem | undefined;
  if (input.saveToCollection) {
    reference = await savePhotoReference(
      {
        title: (input.title || '').trim() || deriveTitleFromUrl(primaryParsed),
        imageUrl: localImageUrl,
        sourceType: input.sourceType || 'url',
        sourceUrl: preservedSourceUrl,
        sourceCredit: input.sourceCredit,
        category: input.category,
        tags: input.tags,
      },
      deps
    );
  }

  return {
    imageUrl: localImageUrl,
    sourceUrl: preservedSourceUrl,
    width: processed.info.width,
    height: processed.info.height,
    ...(usedFallback ? { usedFallback: true } : {}),
    reference,
  };
}

// ==================== 全网实拍灵感图搜索（Wikimedia Commons + 本地 Lookbook 优雅回退） ====================

const ZH_PHOTO_KEYWORD_MAP: Array<[RegExp, string]> = [
  [/咖啡馆|咖啡|拿铁|手冲|下午茶/g, 'coffee cafe'],
  [/街拍|穿搭|街头|时尚|ootd/gi, 'street fashion'],
  [/海边|度假|沙滩|海滩|大海|海岸/g, 'beach ocean'],
  [/日落|黄昏|晚霞|夕阳|落日/g, 'sunset golden hour'],
  [/居家|卧室|客厅|公寓|家里|室内/g, 'bedroom morning loft'],
  [/东京|日本|居酒屋|京都|大阪/g, 'Tokyo Japan'],
  [/巴黎|欧洲|法式|罗马|伦敦|拱廊/g, 'Paris street'],
  [/夜景|霓虹|夜晚|夜拍|夜色/g, 'night city lights'],
  [/森林|公园|秋天|秋日|树林|露营|山野|野餐/g, 'forest autumn sunlight'],
  [/早午餐|美食|早餐|甜品|可颂|brunch/gi, 'brunch cafe food'],
  [/办公|书桌|极简|工作|学习/g, 'desk workspace'],
  [/旅行|旅拍|窗景|落地窗|酒店/g, 'travel window'],
  [/人像|逆光|胶片|阳光|发丝/g, 'portrait sunlight film'],
];

export function expandWebSearchQuery(rawQuery: string): string {
  const clean = (rawQuery || '').trim();
  if (!clean) return 'street cafe sunlight photography';

  const expansions: string[] = [];
  for (const [re, en] of ZH_PHOTO_KEYWORD_MAP) {
    re.lastIndex = 0;
    if (re.test(clean)) {
      expansions.push(en);
    }
  }

  const asciiWords = clean
    .replace(/[^\x20-\x7e]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const mergedTokens = [asciiWords, ...expansions]
    .filter(Boolean)
    .join(' ')
    .split(/\s+/)
    .filter(Boolean);

  if (mergedTokens.length === 0) {
    return `${clean} photography`;
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const tok of mergedTokens) {
    const lower = tok.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    deduped.push(tok);
  }
  return deduped.join(' ');
}

interface WebSearchCacheEntry {
  expiresAt: number;
  result: WebLookbookSearchResult;
}

const webSearchCache = new Map<string, WebSearchCacheEntry>();

export function clearWebLookbookSearchCache(): void {
  webSearchCache.clear();
}

function stripHtmlTags(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanCommonsTitle(rawTitle: string): string {
  let s = rawTitle
    .replace(/^File:/i, '')
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s*[-–—]{2,}\s*/g, ' ');

  // 去除尾部 "by 作者名" 署名
  s = s.replace(/(?:[,\-–—]|\s)+\bby\s+[^()[\]]{1,48}$/i, '');
  // 去除尾部纯数字 ID 括号如 (51923401234) 或 (1234)
  s = s.replace(/\s*\(\s*\d{1,16}\s*\)\s*$/g, '');
  // 去除常见日期与时间戳（如 2023-05-14 12.34.56 / 20230514 123456）
  s = s.replace(/\b(?:19|20)\d{2}[-./]?\d{2}[-./]?\d{2}(?:[\sT_-]+\d{2}[:.\-]?\d{2}(?:[:.\-]?\d{2})?)?\b/g, ' ');
  // 再次清理可能暴露出来的尾部括号 ID 与署名
  s = s.replace(/(?:[,\-–—]|\s)+\bby\s+[^()[\]]{1,48}$/i, '');
  s = s.replace(/\s*\(\s*\d{1,16}\s*\)\s*$/g, '');
  // 去除空括号与多余分隔符
  s = s.replace(/\(\s*\)/g, ' ').replace(/\[\s*\]/g, ' ');
  s = s.replace(/\s+/g, ' ').replace(/^[\s\-–—,.;:]+|[\s\-–—,.;:]+$/g, '');

  if (s.length > 64) {
    s = s.slice(0, 64).trim();
  }

  // 修复未闭合括号（移除末尾悬空的左括号片段，或孤立的右括号）
  const openCount = (s.match(/\(/g) || []).length;
  const closeCount = (s.match(/\)/g) || []).length;
  if (openCount > closeCount) {
    const lastOpen = s.lastIndexOf('(');
    if (lastOpen !== -1) {
      s = s.slice(0, lastOpen).trim();
    }
  } else if (closeCount > openCount) {
    s = s.replace(/\)+$/g, '').trim();
  }

  return s.replace(/[\s\-–—,.;:]+$/g, '').trim();
}

function buildLocalLookbookFallback(
  query: string,
  expandedQuery: string,
  limit: number,
  lookbookDir?: string
): WebLookbookSearchResult {
  const all = loadPhotoLookbookItems(lookbookDir);
  const tokens = `${query} ${expandedQuery}`
    .toLowerCase()
    .split(/[\s,，、/|]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 || /[\u4e00-\u9fa5]/.test(t));

  const scored = all.map((item) => {
    const haystack = [
      item.id,
      item.title,
      item.category,
      item.tagline,
      item.lightingHint,
      item.cameraHint,
      item.sampleIdea,
      item.outfitHint,
      item.vibeTags.join(' '),
      item.atmosphereNotes || '',
    ]
      .join(' ')
      .toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (haystack.includes(tok)) {
        score += 2;
      } else if (/[\u4e00-\u9fa5]{2,}/.test(tok)) {
        // 拆双字中文词增强容错匹配
        for (let i = 0; i < tok.length - 1; i++) {
          if (haystack.includes(tok.slice(i, i + 2))) score += 1;
        }
      }
    }
    return { item, score };
  });

  const matched = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.item.order - b.item.order);
  const chosen = (matched.length > 0 ? matched.map((m) => m.item) : all).slice(0, limit);

  const items: WebLookbookPhotoItem[] = chosen.map((item) => ({
    id: `local-${item.id}`,
    title: item.title,
    imageUrl: item.imageUrl,
    sourceUrl: item.imageUrl,
    sourceCredit: item.sourceCredit || 'Unsplash CC0',
    source: 'local_fallback',
    category: item.category,
    tagline: item.tagline,
    recommendedRatio: item.recommendedRatio,
    defaultFusionMode: item.defaultFusionMode,
  }));

  return {
    items,
    source: 'local_fallback',
    query,
    expandedQuery,
  };
}

/**
 * 全网实拍灵感图搜索：
 * - 优先检索 Wikimedia Commons 高质量真实 JPEG 实拍图（带中文关键词英文扩展 + 10 分钟缓存 + 8 秒超时）；
 * - 若外部网络不可达或无合格结果，自动优雅回退到本地 Lookbook 精选实拍库。
 */
export async function searchWebLookbookPhotos(
  input: {
    query: string;
    limit?: number;
  },
  deps: PhotoReferenceServiceDeps = {}
): Promise<WebLookbookSearchResult> {
  const query = (input.query || '').trim();
  const limit = Math.max(1, Math.min(24, Math.round(Number(input.limit) || 12)));
  const expandedQuery = expandWebSearchQuery(query);

  if (!query) {
    return buildLocalLookbookFallback('', expandedQuery, limit, deps.lookbookDir);
  }

  const cacheKey = `${query.toLowerCase()}::${limit}`;
  const now = Date.now();
  if (!deps.fetchFn && !deps.lookbookDir) {
    const cached = webSearchCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.result;
    }
  }

  const fetchFn = deps.fetchFn || fetch;
  const fetchLimit = Math.min(36, Math.max(limit * 3, 18));
  const apiUrl = new URL('https://commons.wikimedia.org/w/api.php');
  apiUrl.searchParams.set('action', 'query');
  apiUrl.searchParams.set('generator', 'search');
  apiUrl.searchParams.set('gsrnamespace', '6');
  apiUrl.searchParams.set('gsrsearch', `${expandedQuery} filetype:bitmap`);
  apiUrl.searchParams.set('gsrlimit', String(fetchLimit));
  apiUrl.searchParams.set('prop', 'imageinfo');
  apiUrl.searchParams.set('iiprop', 'url|size|mime|extmetadata');
  apiUrl.searchParams.set('iiurlwidth', '520');
  apiUrl.searchParams.set('format', 'json');
  apiUrl.searchParams.set('origin', '*');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), WEB_SEARCH_TIMEOUT_MS);

  try {
    const resp = await fetchFn(apiUrl.toString(), {
      method: 'GET',
      signal: ctrl.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
    });
    if (!resp.ok) {
      return buildLocalLookbookFallback(query, expandedQuery, limit, deps.lookbookDir);
    }

    const payload = (await resp.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            pageid?: number;
            title?: string;
            imageinfo?: Array<{
              url?: string;
              thumburl?: string;
              descriptionurl?: string;
              width?: number;
              height?: number;
              mime?: string;
              extmetadata?: Record<string, { value?: string }>;
            }>;
          }
        >;
      };
    };

    const pages = Object.values(payload.query?.pages || {});
    const items: WebLookbookPhotoItem[] = [];
    const seenUrls = new Set<string>();

    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info) continue;
      const mime = (info.mime || '').toLowerCase();
      if (mime !== 'image/jpeg' && mime !== 'image/jpg') continue;
      const w = Number(info.width || 0);
      const h = Number(info.height || 0);
      if (w < 800 || h < 600) continue;

      const sourceUrl = (info.url || '').trim();
      const previewUrl = (info.thumburl || sourceUrl).trim();
      if (!sourceUrl || !previewUrl || seenUrls.has(sourceUrl)) continue;
      seenUrls.add(sourceUrl);

      const title = cleanCommonsTitle(page.title || '') || 'Wikimedia 实拍灵感';
      if (/\b(?:map|logo|diagram|chart|flag|coat of arms|scan|document)\b/i.test(title)) {
        continue;
      }

      const artist = stripHtmlTags(info.extmetadata?.Artist?.value).slice(0, 40);
      const license = stripHtmlTags(info.extmetadata?.LicenseShortName?.value).slice(0, 32);
      const creditParts = ['Wikimedia Commons', artist, license].filter(Boolean);

      items.push({
        id: `wm-${page.pageid || crypto.createHash('sha1').update(sourceUrl).digest('hex').slice(0, 10)}`,
        title,
        imageUrl: previewUrl,
        sourceUrl,
        pageUrl: info.descriptionurl,
        width: w,
        height: h,
        sourceCredit: creditParts.join(' · '),
        source: 'wikimedia',
      });

      if (items.length >= limit) break;
    }

    if (items.length === 0) {
      return buildLocalLookbookFallback(query, expandedQuery, limit, deps.lookbookDir);
    }

    const result: WebLookbookSearchResult = {
      items,
      source: 'wikimedia',
      query,
      expandedQuery,
    };

    if (!deps.fetchFn && !deps.lookbookDir) {
      if (webSearchCache.size >= WEB_SEARCH_CACHE_MAX) {
        const oldestKey = webSearchCache.keys().next().value;
        if (oldestKey !== undefined) webSearchCache.delete(oldestKey);
      }
      webSearchCache.set(cacheKey, {
        expiresAt: now + WEB_SEARCH_CACHE_TTL_MS,
        result,
      });
    }

    return result;
  } catch {
    return buildLocalLookbookFallback(query, expandedQuery, limit, deps.lookbookDir);
  } finally {
    clearTimeout(timer);
  }
}

// ==================== 0 消耗参考图摄影基因 DNA 预览 ====================

export async function analyzeReferenceImageDna(
  input: {
    imageUrl: string;
    fallbackUrl?: string;
    fallbackUrls?: string[];
    settings?: ProviderSettings;
  },
  deps: PhotoReferenceServiceDeps = {}
): Promise<{
  imageUrl: string;
  dna: PhotoReferenceDna | null;
}> {
  let resolvedUrl = (input.imageUrl || '').trim();
  if (!resolvedUrl) {
    throw new Error('请提供待分析的参考图片地址');
  }
  let originalSourceUrl: string | undefined;
  if (resolvedUrl.startsWith('data:image/')) {
    resolvedUrl = await saveDataUrlToMedia(resolvedUrl, 'ref-dna');
  } else if (isExternalOrProxyImageUrl(resolvedUrl)) {
    originalSourceUrl = unwrapProxyImageUrl(resolvedUrl);
    const imported = await importReferenceImageFromUrl(
      {
        url: resolvedUrl,
        fallbackUrl: input.fallbackUrl,
        fallbackUrls: input.fallbackUrls,
        saveToCollection: false,
        sourceType: 'web',
      },
      deps
    );
    resolvedUrl = imported.imageUrl;
  }

  const settings = input.settings || deps.settingsOverride || getEffectiveSettings();
  const extractFn = deps.extractReferenceDnaFn || extractReferencePhotoDna;
  const dna = await extractFn({ imageUrl: resolvedUrl, settings });

  if (dna) {
    mutateStore((store) => {
      if (!Array.isArray(store.photoReferences)) return;
      const existing = store.photoReferences.find(
        (item) =>
          item.imageUrl === resolvedUrl ||
          (Boolean(originalSourceUrl) && item.sourceUrl === originalSourceUrl)
      );
      if (existing) {
        existing.dna = dna;
        existing.updatedAt = new Date().toISOString();
      }
    }, deps.customStorePath);
  }

  return { imageUrl: resolvedUrl, dna };
}

// ==================== 个人参考图灵感夹 CRUD（按 imageUrl 与 sourceUrl 双去重） ====================

export function listPhotoReferences(customStorePath?: string): PhotoReferenceItem[] {
  const all = loadStore(customStorePath).photoReferences || [];
  return all.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function savePhotoReference(
  input: {
    title?: string;
    imageUrl: string;
    fallbackUrl?: string;
    fallbackUrls?: string[];
    sourceType?: PhotoReferenceSourceType;
    sourceUrl?: string;
    sourceCredit?: string;
    category?: string;
    tags?: string[];
    dna?: PhotoReferenceDna;
  },
  customStorePathOrDeps?: string | PhotoReferenceServiceDeps
): Promise<PhotoReferenceItem> {
  const deps: PhotoReferenceServiceDeps =
    typeof customStorePathOrDeps === 'string'
      ? { customStorePath: customStorePathOrDeps }
      : customStorePathOrDeps || {};
  const customStorePath = deps.customStorePath;

  let normalizedUrl = (input.imageUrl || '').trim();
  if (!normalizedUrl) {
    throw new Error('参考图地址不能为空');
  }
  let effectiveSourceUrl = input.sourceUrl?.trim() || undefined;
  if (normalizedUrl.startsWith('data:image/')) {
    normalizedUrl = await saveDataUrlToMedia(normalizedUrl, 'ref-col');
  } else if (isExternalOrProxyImageUrl(normalizedUrl)) {
    const rawSource = effectiveSourceUrl || unwrapProxyImageUrl(normalizedUrl);
    const imported = await importReferenceImageFromUrl(
      {
        url: normalizedUrl,
        fallbackUrl: input.fallbackUrl,
        fallbackUrls: input.fallbackUrls,
        saveToCollection: false,
        sourceType: input.sourceType || 'web',
      },
      deps
    );
    normalizedUrl = imported.imageUrl;
    effectiveSourceUrl = rawSource || imported.sourceUrl;
  }

  const now = new Date().toISOString();
  const cleanTitle = (input.title || '').trim().slice(0, 80);
  const sourceType: PhotoReferenceSourceType =
    input.sourceType && VALID_SOURCE_TYPES.has(input.sourceType)
      ? input.sourceType
      : normalizedUrl.startsWith('/poses/')
        ? 'pose'
        : normalizedUrl.startsWith('/lookbook/')
          ? 'lookbook'
          : effectiveSourceUrl
            ? 'web'
            : 'upload';
  const cleanTags = Array.isArray(input.tags)
    ? Array.from(
        new Set(
          input.tags
            .map((t) => String(t || '').trim().slice(0, 24))
            .filter(Boolean)
        )
      ).slice(0, 12)
    : undefined;

  let saved!: PhotoReferenceItem;
  mutateStore((store) => {
    if (!Array.isArray(store.photoReferences)) store.photoReferences = [];
    const existing = store.photoReferences.find(
      (item) =>
        item.imageUrl === normalizedUrl ||
        (Boolean(effectiveSourceUrl) && item.sourceUrl === effectiveSourceUrl)
    );
    if (existing) {
      if (normalizedUrl.startsWith('/media/') && !existing.imageUrl.startsWith('/media/')) {
        existing.imageUrl = normalizedUrl;
      }
      if (cleanTitle) existing.title = cleanTitle;
      if (input.sourceType && VALID_SOURCE_TYPES.has(input.sourceType)) {
        existing.sourceType = input.sourceType;
      }
      if (effectiveSourceUrl !== undefined) {
        existing.sourceUrl = effectiveSourceUrl || undefined;
      } else if (input.sourceUrl !== undefined) {
        existing.sourceUrl = input.sourceUrl.trim() || undefined;
      }
      if (input.sourceCredit !== undefined) {
        existing.sourceCredit = input.sourceCredit.trim() || undefined;
      }
      if (input.category !== undefined) {
        existing.category = input.category.trim() || undefined;
      }
      if (cleanTags) {
        existing.tags = cleanTags;
      }
      if (input.dna) {
        existing.dna = input.dna;
      }
      existing.updatedAt = now;
      saved = { ...existing, tags: [...existing.tags] };
      return;
    }

    const created: PhotoReferenceItem = {
      id: `pref-${crypto.randomUUID().slice(0, 8)}`,
      title: cleanTitle || '灵感参考图',
      imageUrl: normalizedUrl,
      sourceType,
      sourceUrl: effectiveSourceUrl,
      sourceCredit: input.sourceCredit?.trim() || undefined,
      category: input.category?.trim() || undefined,
      tags: cleanTags || [],
      dna: input.dna,
      createdAt: now,
      updatedAt: now,
    };
    store.photoReferences.unshift(created);
    saved = { ...created, tags: [...created.tags] };
  }, customStorePath);

  return saved;
}

export function deletePhotoReference(id: string, customStorePath?: string): boolean {
  let deleted = false;
  mutateStore((store) => {
    if (!Array.isArray(store.photoReferences)) return;
    const idx = store.photoReferences.findIndex((item) => item.id === id);
    if (idx >= 0) {
      store.photoReferences.splice(idx, 1);
      deleted = true;
    }
  }, customStorePath);
  return deleted;
}
