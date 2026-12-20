import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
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
import { extractReferencePhotoDna } from '../agents/photoShootAgent.js';
import { loadPhotoLookbookItems } from '../skills/skillRegistry.js';

const IMPORT_TIMEOUT_MS = 12_000;
const IMPORT_MAX_BYTES = 12 * 1024 * 1024;
const IMPORT_MAX_REDIRECTS = 4;
const WEB_SEARCH_TIMEOUT_MS = 8_000;
const WEB_SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const WEB_SEARCH_CACHE_MAX = 64;
const USER_AGENT = 'AvatorPlat-PhotoReference/1.0 (+https://github.com/avatorplat)';
export const BROWSER_IMAGE_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);

/**
 * 为外部图片站点构造友好的防盗链 Referer，解决百度/Bing/主流图床 403 问题。
 */
export function buildFriendlyRefererForUrl(parsed: URL): string {
  const host = (parsed.hostname || '').toLowerCase();
  if (
    host === 'baidu.com' ||
    host.endsWith('.baidu.com') ||
    host === 'bdstatic.com' ||
    host.endsWith('.bdstatic.com') ||
    host === 'bdimg.com' ||
    host.endsWith('.bdimg.com') ||
    host.endsWith('.bcebos.com')
  ) {
    return 'https://image.baidu.com/';
  }
  if (
    host === 'bing.com' ||
    host.endsWith('.bing.com') ||
    host === 'bing.net' ||
    host.endsWith('.bing.net')
  ) {
    return 'https://www.bing.com/';
  }
  if (host.endsWith('.xhscdn.com') || host.endsWith('.xiaohongshu.com')) {
    return 'https://www.xiaohongshu.com/';
  }
  if (host.endsWith('.sinaimg.cn') || host.endsWith('.weibo.com')) {
    return 'https://weibo.com/';
  }
  return `${parsed.origin}/`;
}

export function buildExternalImageRequestHeaders(parsed: URL): Record<string, string> {
  return {
    'User-Agent': BROWSER_IMAGE_USER_AGENT,
    Referer: buildFriendlyRefererForUrl(parsed),
    Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };
}

const VALID_SOURCE_TYPES = new Set<PhotoReferenceSourceType>([
  'upload',
  'url',
  'web',
  'lookbook',
]);

export type DnsLookupAllFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

export interface PhotoReferenceServiceDeps {
  fetchFn?: typeof fetch;
  dnsLookupFn?: DnsLookupAllFn;
  extractReferenceDnaFn?: typeof extractReferencePhotoDna;
  customStorePath?: string;
  lookbookDir?: string;
  settingsOverride?: ProviderSettings;
}

const defaultDnsLookupAll: DnsLookupAllFn = async (hostname) => {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

function isBlockedIpv4(ip: string): boolean {
  const v = parseIpv4ToUint32(ip);
  if (v === null) return true;
  const a = (v >>> 24) & 0xff;
  const b = (v >>> 16) & 0xff;
  const c = (v >>> 8) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmark
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // multicast & reserved (224.0.0.0/4, 240.0.0.0/4, 255.255.255.255)
  return false;
}

function expandIpv6ToWords(rawIp: string): number[] | null {
  const ip = rawIp.toLowerCase().split('%')[0] || '';
  if (!ip) return null;

  // Handle IPv4-embedded suffix (e.g. ::ffff:127.0.0.1)
  const lastColon = ip.lastIndexOf(':');
  let normalized = ip;
  if (lastColon >= 0 && ip.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4ToUint32(ip.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    normalized = `${ip.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;

  const groups = [
    ...left,
    ...new Array<string>(Math.max(0, missing)).fill('0'),
    ...right,
  ];
  if (groups.length !== 8) return null;

  const words: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    words.push(parseInt(g, 16));
  }
  return words;
}

export function isBlockedIpAddress(rawIp: string): boolean {
  const clean = (rawIp || '').trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(clean);
  if (version === 4) {
    return isBlockedIpv4(clean);
  }
  if (version === 6) {
    const words = expandIpv6ToWords(clean);
    if (!words) return true;
    const isAllZero = words.every((w) => w === 0);
    if (isAllZero) return true; // ::
    const isLoopback = words.slice(0, 7).every((w) => w === 0) && words[7] === 1;
    if (isLoopback) return true; // ::1

    // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::/96
    const isV4Mapped =
      words[0] === 0 &&
      words[1] === 0 &&
      words[2] === 0 &&
      words[3] === 0 &&
      words[4] === 0 &&
      (words[5] === 0xffff || words[5] === 0);
    if (isV4Mapped) {
      const a = (words[6]! >>> 8) & 0xff;
      const b = words[6]! & 0xff;
      const c = (words[7]! >>> 8) & 0xff;
      const d = words[7]! & 0xff;
      return isBlockedIpv4(`${a}.${b}.${c}.${d}`);
    }

    const first = words[0]!;
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (first === 0x0100 && words[1] === 0 && words[2] === 0 && words[3] === 0) return true; // 100::/64
    if (first === 0x0064 && words[1] === 0xff9b) return true; // 64:ff9b::/96 NAT64
    return false;
  }
  return true;
}

function isBlockedHostname(rawHost: string): boolean {
  const host = (rawHost || '').trim().toLowerCase().replace(/\.$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]'
  ) {
    return true;
  }
  return false;
}

export async function assertSafeRemoteImageUrl(
  rawUrl: string,
  dnsLookupFn: DnsLookupAllFn = defaultDnsLookupAll
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL((rawUrl || '').trim());
  } catch {
    throw new Error('无效的图片链接地址，请提供完整的 http 或 https URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('仅支持 http 或 https 网络图片链接，已拦截非安全协议');
  }

  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(bareHost)) {
    throw new Error('不允许访问本地或内网地址，已触发安全拦截');
  }

  if (net.isIP(bareHost)) {
    if (isBlockedIpAddress(bareHost)) {
      throw new Error('不允许访问私网、回环或云元数据 IP 地址，已触发安全拦截');
    }
    return parsed;
  }

  let resolved: Array<{ address: string; family: number }>;
  try {
    resolved = await dnsLookupFn(bareHost);
  } catch {
    throw new Error('无法解析目标图片域名，请检查链接是否可访问');
  }

  if (!Array.isArray(resolved) || resolved.length === 0) {
    throw new Error('目标域名未返回有效公网解析地址');
  }

  for (const rec of resolved) {
    if (isBlockedIpAddress(rec.address)) {
      throw new Error('目标域名解析到了受限内网或本地 IP，已触发安全拦截');
    }
  }

  return parsed;
}

/** 统一 SSRF 安全外链校验入口（供参考图采入与防盗链图片代理共用） */
export const assertSafeExternalUrl = assertSafeRemoteImageUrl;

export async function readResponseBufferWithLimit(
  resp: Response,
  maxBytes: number
): Promise<Buffer> {
  const declaredLen = Number(resp.headers.get('content-length') || '');
  if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
    throw new Error(`图片体积超过 ${Math.round(maxBytes / (1024 * 1024))}MB 上限`);
  }

  if (!resp.body) {
    const ab = await resp.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(`图片体积超过 ${Math.round(maxBytes / (1024 * 1024))}MB 上限`);
    }
    return Buffer.from(ab);
  }

  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`图片体积超过 ${Math.round(maxBytes / (1024 * 1024))}MB 上限`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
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

function unwrapProxyCandidateUrl(rawUrl: string): string {
  const clean = (rawUrl || '').trim();
  if (!clean.startsWith('/api/photo-feed/proxy-image?')) return clean;
  try {
    const parsed = new URL(clean, 'http://localhost');
    const inner = parsed.searchParams.get('url');
    return inner && /^https?:\/\//i.test(inner) ? inner.trim() : clean;
  } catch {
    return clean;
  }
}

async function fetchAndProcessRemoteImageUrl(
  rawUrl: string,
  fetchFn: typeof fetch,
  dnsLookupFn: DnsLookupAllFn
): Promise<{
  processed: { data: Buffer; info: { width: number; height: number } };
  finalUrl: URL;
}> {
  let currentUrl = await assertSafeRemoteImageUrl(rawUrl, dnsLookupFn);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), IMPORT_TIMEOUT_MS);

  let resp: Response | null = null;
  try {
    for (let hop = 0; hop <= IMPORT_MAX_REDIRECTS; hop++) {
      const candidateResp = await fetchFn(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: ctrl.signal,
        headers: buildExternalImageRequestHeaders(currentUrl),
      });

      if (
        candidateResp.status === 301 ||
        candidateResp.status === 302 ||
        candidateResp.status === 303 ||
        candidateResp.status === 307 ||
        candidateResp.status === 308
      ) {
        const location = candidateResp.headers.get('location');
        if (!location) {
          throw new Error('图片链接重定向目标缺失');
        }
        if (hop === IMPORT_MAX_REDIRECTS) {
          throw new Error('图片链接重定向次数过多');
        }
        const nextUrl = new URL(location, currentUrl).toString();
        currentUrl = await assertSafeRemoteImageUrl(nextUrl, dnsLookupFn);
        continue;
      }

      resp = candidateResp;
      break;
    }

    if (!resp) {
      throw new Error('未能获取到目标图片响应');
    }
    if (!resp.ok) {
      throw new Error(`下载图片失败（HTTP ${resp.status}）`);
    }

    const rawMime = (resp.headers.get('content-type') || '').split(';')[0]?.trim().toLowerCase() || '';
    if (!ALLOWED_IMAGE_MIMES.has(rawMime)) {
      throw new Error(
        `不支持的响应类型（${rawMime || 'unknown'}），仅支持 JPG/PNG/WEBP/AVIF/GIF 图片`
      );
    }

    const rawBuffer = await readResponseBufferWithLimit(resp, IMPORT_MAX_BYTES);
    if (rawBuffer.byteLength === 0) {
      throw new Error('下载的图片内容为空');
    }

    const processed = await sharp(rawBuffer)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer({ resolveWithObject: true });

    return { processed, finalUrl: currentUrl };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('抓取网络图片超时（12秒），请检查图片链接速度或换一张图');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function isSecurityOrInvalidUrlError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : '';
  return /安全拦截|非安全协议|无效的图片链接/.test(msg);
}

/**
 * 从网络图片 URL 安全采集参考图到本地媒体库：
 * - 严格 SSRF 防护（协议校验 + DNS 解析 IP 校验 + 逐跳重定向复检）；
 * - 支持 fallbackUrls（自动解包 /api/photo-feed/proxy-image?url=...）：原站 403/防盗链/超时时无缝回退已验证预览图；
 * - 限制 12s 超时、12MB 体积、仅允许常见位图 MIME（拒绝 svg/html）；
 * - 经 sharp 旋转校正并压缩为最大 1600px JPEG 落盘到 data/media/。
 */
export async function importReferenceImageFromUrl(
  input: {
    url: string;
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
  const fetchFn = deps.fetchFn || fetch;
  const dnsLookupFn = deps.dnsLookupFn || defaultDnsLookupAll;

  const primaryUrl = unwrapProxyCandidateUrl(input.url);
  const fallbackList = Array.from(
    new Set(
      (Array.isArray(input.fallbackUrls) ? input.fallbackUrls : [])
        .map((u) => unwrapProxyCandidateUrl(String(u || '')))
        .filter((u) => Boolean(u) && u !== primaryUrl)
    )
  ).slice(0, 3);

  let result: {
    processed: { data: Buffer; info: { width: number; height: number } };
    finalUrl: URL;
  } | null = null;
  let usedFallback = false;
  let primaryErr: unknown = null;

  try {
    result = await fetchAndProcessRemoteImageUrl(primaryUrl, fetchFn, dnsLookupFn);
  } catch (err) {
    // 主 URL 命中 SSRF / 非法协议拦截时，绝不允许绕过直接尝试 fallbackUrls
    if (isSecurityOrInvalidUrlError(err) || fallbackList.length === 0) {
      throw err;
    }
    primaryErr = err;
    for (const fallbackUrl of fallbackList) {
      try {
        result = await fetchAndProcessRemoteImageUrl(fallbackUrl, fetchFn, dnsLookupFn);
        usedFallback = true;
        break;
      } catch {
        // 继续尝试下一个候选或最终回抛主错误
      }
    }
  }

  if (!result) {
    throw primaryErr instanceof Error ? primaryErr : new Error('下载网络图片失败');
  }

  const localImageUrl = await saveBufferToMedia(result.processed.data, 'jpg', 'ref-url');
  const finalSourceUrl = result.finalUrl.toString();

  let reference: PhotoReferenceItem | undefined;
  if (input.saveToCollection) {
    reference = await savePhotoReference(
      {
        title: (input.title || '').trim() || deriveTitleFromUrl(result.finalUrl),
        imageUrl: localImageUrl,
        sourceType: input.sourceType || 'url',
        sourceUrl: finalSourceUrl,
        sourceCredit: input.sourceCredit,
        category: input.category,
        tags: input.tags,
      },
      deps.customStorePath
    );
  }

  return {
    imageUrl: localImageUrl,
    sourceUrl: finalSourceUrl,
    width: result.processed.info.width,
    height: result.processed.info.height,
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
  if (resolvedUrl.startsWith('data:image/')) {
    resolvedUrl = await saveDataUrlToMedia(resolvedUrl, 'ref-dna');
  }

  const settings = input.settings || deps.settingsOverride || getEffectiveSettings();
  const extractFn = deps.extractReferenceDnaFn || extractReferencePhotoDna;
  const dna = await extractFn({ imageUrl: resolvedUrl, settings });

  if (dna) {
    mutateStore((store) => {
      if (!Array.isArray(store.photoReferences)) return;
      const existing = store.photoReferences.find((item) => item.imageUrl === resolvedUrl);
      if (existing) {
        existing.dna = dna;
        existing.updatedAt = new Date().toISOString();
      }
    }, deps.customStorePath);
  }

  return { imageUrl: resolvedUrl, dna };
}

// ==================== 个人参考图灵感夹 CRUD（按 imageUrl 去重） ====================

export function listPhotoReferences(customStorePath?: string): PhotoReferenceItem[] {
  const all = loadStore(customStorePath).photoReferences || [];
  return all.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function savePhotoReference(
  input: {
    title?: string;
    imageUrl: string;
    sourceType?: PhotoReferenceSourceType;
    sourceUrl?: string;
    sourceCredit?: string;
    category?: string;
    tags?: string[];
    dna?: PhotoReferenceDna;
  },
  customStorePath?: string
): Promise<PhotoReferenceItem> {
  let normalizedUrl = (input.imageUrl || '').trim();
  if (!normalizedUrl) {
    throw new Error('参考图地址不能为空');
  }
  if (normalizedUrl.startsWith('data:image/')) {
    normalizedUrl = await saveDataUrlToMedia(normalizedUrl, 'ref-col');
  }

  const now = new Date().toISOString();
  const cleanTitle = (input.title || '').trim().slice(0, 80);
  const sourceType: PhotoReferenceSourceType =
    input.sourceType && VALID_SOURCE_TYPES.has(input.sourceType)
      ? input.sourceType
      : normalizedUrl.startsWith('/lookbook/')
        ? 'lookbook'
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
    const existing = store.photoReferences.find((item) => item.imageUrl === normalizedUrl);
    if (existing) {
      if (cleanTitle) existing.title = cleanTitle;
      if (input.sourceType && VALID_SOURCE_TYPES.has(input.sourceType)) {
        existing.sourceType = input.sourceType;
      }
      if (input.sourceUrl !== undefined) {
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
      sourceUrl: input.sourceUrl?.trim() || undefined,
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
