import dns from 'node:dns/promises';
import net from 'node:net';
import sharp, { type Metadata as SharpMetadata } from 'sharp';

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

export const BLOCKED_NON_IMAGE_MIMES = new Set([
  'text/html',
  'text/plain',
  'application/json',
  'image/svg+xml',
  'application/xhtml+xml',
  'text/xml',
  'application/xml',
  'text/css',
  'application/javascript',
  'text/javascript',
]);

export const ALLOWED_SHARP_IMAGE_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif']);

export type DnsLookupAllFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

export const defaultDnsLookupAll: DnsLookupAllFn = async (hostname) => {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

export class ExternalImageSecurityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExternalImageSecurityError';
  }
}

export function isExternalImageSecurityError(err: unknown): boolean {
  if (err instanceof ExternalImageSecurityError) return true;
  const msg = err instanceof Error ? err.message : '';
  return /安全拦截|非安全协议|无效的图片链接/.test(msg);
}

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

export function buildExternalImageRequestHeaders(
  parsed: URL,
  refererOverride?: string | null
): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': BROWSER_IMAGE_USER_AGENT,
    Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };
  if (refererOverride === null) {
    return headers;
  }
  const referer =
    typeof refererOverride === 'string' ? refererOverride : buildFriendlyRefererForUrl(parsed);
  if (referer) {
    headers.Referer = referer;
  }
  return headers;
}

/**
 * 若入参为站内防盗链代理路径 `/api/photo-feed/proxy-image?url=...`，解包出真实目标 URL。
 */
export function unwrapProxyImageUrl(rawUrl: string): string {
  const clean = (rawUrl || '').trim();
  if (!clean) return '';
  if (clean.startsWith('/api/photo-feed/proxy-image?')) {
    try {
      const parsed = new URL(clean, 'http://localhost');
      const inner = (parsed.searchParams.get('url') || '').trim();
      return inner || clean;
    } catch {
      return clean;
    }
  }
  return clean;
}

export function isProxyFeedImagePath(rawUrl?: string): boolean {
  return (rawUrl || '').trim().startsWith('/api/photo-feed/proxy-image?');
}

export function isExternalOrProxyImageUrl(rawUrl?: string): boolean {
  const clean = (rawUrl || '').trim();
  return clean.startsWith('/api/photo-feed/proxy-image?') || /^https?:\/\//i.test(clean);
}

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
    throw new ExternalImageSecurityError('无效的图片链接地址，请提供完整的 http 或 https URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ExternalImageSecurityError('仅支持 http 或 https 网络图片链接，已拦截非安全协议');
  }

  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(bareHost)) {
    throw new ExternalImageSecurityError('不允许访问本地或内网地址，已触发安全拦截');
  }

  if (net.isIP(bareHost)) {
    if (isBlockedIpAddress(bareHost)) {
      throw new ExternalImageSecurityError('不允许访问私网、回环或云元数据 IP 地址，已触发安全拦截');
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
      throw new ExternalImageSecurityError('目标域名解析到了受限内网或本地 IP，已触发安全拦截');
    }
  }

  return parsed;
}

/** 统一 SSRF 安全外链校验入口（供参考图采入、防盗链图片代理与通用生图读取共用） */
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

export type ProxyImageCacheLookupFn = (targetUrl: string) => Buffer | null;

let registeredProxyCacheLookup: ProxyImageCacheLookupFn | null = null;

export function registerProxyImageCacheLookup(fn: ProxyImageCacheLookupFn | null): void {
  registeredProxyCacheLookup = fn;
}

export function lookupCachedProxyImageBuffer(targetUrl: string): Buffer | null {
  if (!registeredProxyCacheLookup) return null;
  try {
    return registeredProxyCacheLookup(targetUrl);
  } catch {
    return null;
  }
}

export function isExplicitlyBlockedNonImageMime(rawMime: string): boolean {
  if (!rawMime) return false;
  if (BLOCKED_NON_IMAGE_MIMES.has(rawMime)) return true;
  if (rawMime.startsWith('text/') || rawMime.startsWith('video/') || rawMime.startsWith('audio/')) {
    return true;
  }
  return false;
}

export async function validateRealBitmapBuffer(
  rawBuffer: Buffer,
  rawMime: string
): Promise<SharpMetadata> {
  if (rawBuffer.byteLength === 0) {
    throw new Error('下载的图片内容为空');
  }
  let meta: SharpMetadata;
  try {
    meta = await sharp(rawBuffer).metadata();
  } catch {
    throw new Error(
      `不支持的响应类型（${rawMime || 'unknown'}），仅支持 JPG/PNG/WEBP/AVIF/GIF 图片`
    );
  }
  if (!meta.format || !ALLOWED_SHARP_IMAGE_FORMATS.has(meta.format)) {
    throw new Error(
      `不支持的响应类型（${meta.format || rawMime || 'unknown'}），仅支持 JPG/PNG/WEBP/AVIF/GIF 图片`
    );
  }
  return meta;
}

async function fetchSingleHopWith403Retry(
  url: URL,
  fetchFn: typeof fetch,
  signal: AbortSignal
): Promise<Response> {
  const primaryReferer = buildFriendlyRefererForUrl(url);
  const attempts: Array<string | null> = [primaryReferer, null];
  if (primaryReferer !== 'https://image.baidu.com/') {
    attempts.push('https://image.baidu.com/');
  }

  let lastResp: Response | null = null;
  for (let i = 0; i < attempts.length; i++) {
    const referer = attempts[i]!;
    const resp = await fetchFn(url.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal,
      headers: buildExternalImageRequestHeaders(url, referer),
    });

    if ((resp.status === 403 || resp.status === 401) && i < attempts.length - 1) {
      await resp.body?.cancel().catch(() => {});
      lastResp = resp;
      continue;
    }
    return resp;
  }

  return lastResp!;
}

export interface FetchSafeExternalImageOptions {
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  fetchFn?: typeof fetch;
  dnsLookupFn?: DnsLookupAllFn;
  preferProxyCache?: boolean;
  allowProxyCacheFallback?: boolean;
}

export interface FetchSafeExternalImageResult {
  buffer: Buffer;
  finalUrl: URL;
  metadata: SharpMetadata;
  fromProxyCache: boolean;
}

/**
 * SSRF 安全的外部图片拉取与真实位图校验：
 * - 强制 assertSafeExternalUrl + 逐跳重定向复检；
 * - 遇到 403/401 自动尝试「无 Referer」与「百度 Referer」重试；
 * - 兼容 application/octet-stream 与空 Content-Type，仅显式拒绝明显非图 MIME 并通过 sharp.metadata() 验证真实位图格式。
 */
export async function fetchSafeExternalImageBuffer(
  rawUrl: string,
  options: FetchSafeExternalImageOptions = {}
): Promise<FetchSafeExternalImageResult> {
  const timeoutMs = options.timeoutMs ?? 12_000;
  const maxBytes = options.maxBytes ?? 12 * 1024 * 1024;
  const maxRedirects = options.maxRedirects ?? 4;
  const fetchFn = options.fetchFn || fetch;
  const dnsLookupFn = options.dnsLookupFn || defaultDnsLookupAll;
  const canUseProxyCache = !options.fetchFn && !options.dnsLookupFn;

  let currentUrl = await assertSafeRemoteImageUrl(rawUrl, dnsLookupFn);

  if (canUseProxyCache && options.preferProxyCache) {
    const cached = lookupCachedProxyImageBuffer(currentUrl.toString());
    if (cached && cached.byteLength > 0) {
      const metadata = await validateRealBitmapBuffer(cached, 'image/webp');
      return {
        buffer: cached,
        finalUrl: currentUrl,
        metadata,
        fromProxyCache: true,
      };
    }
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);

  try {
    let resp: Response | null = null;
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const candidateResp = await fetchSingleHopWith403Retry(currentUrl, fetchFn, ctrl.signal);

      if (
        candidateResp.status === 301 ||
        candidateResp.status === 302 ||
        candidateResp.status === 303 ||
        candidateResp.status === 307 ||
        candidateResp.status === 308
      ) {
        const location = candidateResp.headers.get('location');
        await candidateResp.body?.cancel().catch(() => {});
        if (!location) {
          throw new Error('图片链接重定向目标缺失');
        }
        if (hop === maxRedirects) {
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
      await resp.body?.cancel().catch(() => {});
      throw new Error(`下载图片失败（HTTP ${resp.status}）`);
    }

    const rawMime = (resp.headers.get('content-type') || '').split(';')[0]?.trim().toLowerCase() || '';
    if (isExplicitlyBlockedNonImageMime(rawMime)) {
      await resp.body?.cancel().catch(() => {});
      throw new Error(
        `不支持的响应类型（${rawMime}），仅支持 JPG/PNG/WEBP/AVIF/GIF 图片`
      );
    }

    const rawBuffer = await readResponseBufferWithLimit(resp, maxBytes);
    const metadata = await validateRealBitmapBuffer(rawBuffer, rawMime);

    return {
      buffer: rawBuffer,
      finalUrl: currentUrl,
      metadata,
      fromProxyCache: false,
    };
  } catch (err) {
    if (isExternalImageSecurityError(err)) {
      throw err;
    }
    if (canUseProxyCache && options.allowProxyCacheFallback !== false) {
      const cached = lookupCachedProxyImageBuffer(currentUrl.toString());
      if (cached && cached.byteLength > 0) {
        try {
          const metadata = await validateRealBitmapBuffer(cached, 'image/webp');
          return {
            buffer: cached,
            finalUrl: currentUrl,
            metadata,
            fromProxyCache: true,
          };
        } catch {
          // ignore corrupt cache and surface original error
        }
      }
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(
        `抓取网络图片超时（${Math.round(timeoutMs / 1000)}秒），请检查图片链接速度或换一张图`
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
