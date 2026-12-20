import crypto from 'node:crypto';
import sharp from 'sharp';
import type {
  DailyPhotoPickCard,
  PersonaEntity,
  PersonaFeedSummary,
  PhotoChannelPublic,
  PhotoChannelTopic,
  PhotoFeedChannelsResponse,
  PhotoReferenceDna,
  ProviderSettings,
  RealPhotoFeedItem,
  RealPhotoFeedSearchResult,
  SimilarPhotoFeedResult,
} from '../types.js';
import { loadPhotoChannels, loadPhotoLookbookItems } from '../skills/skillRegistry.js';
import { getEffectiveSettings } from '../store.js';
import {
  extractReferencePhotoDna,
  formatReferenceDnaSummary,
} from '../agents/photoShootAgent.js';
import {
  ALLOWED_IMAGE_MIMES,
  assertSafeExternalUrl,
  BROWSER_IMAGE_USER_AGENT,
  buildExternalImageRequestHeaders,
  importReferenceImageFromUrl,
  type DnsLookupAllFn,
  readResponseBufferWithLimit,
} from './photoReferenceService.js';

const SEARCH_TIMEOUT_MS = 7_500;
const FEED_CACHE_TTL_MS = 15 * 60 * 1000;
const FEED_CACHE_MAX_ENTRIES = 128;

const PROXY_TIMEOUT_MS = 10_000;
const PROXY_MAX_BYTES = 12 * 1024 * 1024;
const PROXY_MAX_REDIRECTS = 4;
const PROXY_DEFAULT_MAX_WIDTH = 560;
const PROXY_CACHE_MAX_ITEMS = 120;
const PROXY_CACHE_MAX_BYTES = 30 * 1024 * 1024;
const PROXY_CACHE_TTL_MS = 60 * 60 * 1000;

const MIN_PHOTO_WIDTH = 420;
const MIN_PHOTO_HEIGHT = 420;

const NON_REAL_PHOTO_TITLE_RE =
  /(?:漫画|二次元|插画|手绘|简笔画|铅笔画|豆包|即梦|Midjourney|Stable|AIGC|AI绘画|AI生成|AI美女|AI写真|AI绘图|3D建模|2\.5D|CG|游戏|娱乐平台|博彩|彩票|网页版|app下载|怎么穿|显瘦|微胖|穿搭教程|对比图|三格|四格|六格|九宫格|拼图|水印|公众号|头像|壁纸|表情包|文字|海报|模板|PSD|矢量|素材|教程|步骤|证件照|截图|二维码|广告|动漫|卡通|水彩|油画|素描|线稿|涂鸦|图标|PPT|口罩)/i;

/** 检测明显乱码标题（替换符、私用区字符、UTF-8/GBK 错码串、或成片生僻乱码字） */
const GARBLED_MOJIBAKE_RE =
  /(?:\uFFFD|[\u0000-\u0008\u000B\u000C\u000E-\u001F\u0080-\u009F\uE000-\uF8FF]|锟斤拷|烫烫烫|锘|Ã[\u0080-\u00BF]|Â[\u0080-\u00BF]|â€|ï¼|æˆ|çš„|ä¸|å¥³|[?？]{3,})/;

const RARE_CJK_CHAR_RE = /[\u3400-\u4DBF\uF900-\uFAFF\uFF61-\uFF9F]/g;

export function isGarbledFeedTitle(title: string): boolean {
  if (!title) return false;
  if (GARBLED_MOJIBAKE_RE.test(title)) return true;
  const rareMatches = title.match(RARE_CJK_CHAR_RE);
  if (rareMatches && rareMatches.length >= 2) return true;
  return false;
}

const BLOCKED_IMAGE_EXT_RE = /\.(?:svg|ico|gif)(?:[?#].*)?$/i;

const EXPLICIT_GENDER_QUERY_RE =
  /(?:女生|女性|女主|小姐姐|少女|女士|美女|辣妹|御姐|女神|男生|男性|男主|小哥哥|少年|男士|帅哥|型男|绅士|情侣|双人|闺蜜)/;

const PURE_SCENERY_QUERY_RE =
  /(?:纯景|空镜|风景|建筑|静物|无人物|美食平拍|桌面平拍|植物特写|城市天际线)/;

const REAL_PHOTO_INTENT_RE = /(?:人像|写真|实拍|街拍|抓拍|摄影|旅拍|穿搭|氛围感)/;

export interface PersonaFeedProfile {
  gender: 'female' | 'male' | 'neutral';
  subjectQualifier: string;
  genderPrefix: string;
  styleHints: string[];
  nicheHints: string[];
  personalizedChannel: PhotoChannelPublic;
  summary?: PersonaFeedSummary;
}

export interface RawRealPhotoCandidate {
  title: string;
  sourceUrl: string;
  previewTargetUrl: string;
  width: number;
  height: number;
  sourceEngine: 'baidu' | 'bing' | 'wikimedia' | 'local';
}

export interface RealPhotoFeedDeps {
  fetchFn?: typeof fetch;
  channelsDir?: string;
  lookbookDir?: string;
  bypassCache?: boolean;
}

export interface ProxyFeedImageOptions {
  maxWidth?: number;
  format?: 'webp' | 'jpeg';
  fetchFn?: typeof fetch;
  dnsLookupFn?: DnsLookupAllFn;
  bypassCache?: boolean;
}

export interface ProxyFeedImageResult {
  buffer: Buffer;
  contentType: string;
  width: number;
  height: number;
  fromCache: boolean;
}

export class ProxyFeedImageError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'ProxyFeedImageError';
    this.statusCode = statusCode;
  }
}

// ==================== 内存 LRU 缓存（检索结果 + 代理缩略图） ====================

interface FeedCacheEntry {
  expiresAt: number;
  result: RealPhotoFeedSearchResult;
}

const feedSearchCache = new Map<string, FeedCacheEntry>();

export function clearRealPhotoFeedCache(): void {
  feedSearchCache.clear();
}

function getCachedFeedSearch(key: string): RealPhotoFeedSearchResult | null {
  const entry = feedSearchCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    feedSearchCache.delete(key);
    return null;
  }
  // LRU 触碰刷新
  feedSearchCache.delete(key);
  feedSearchCache.set(key, entry);
  return entry.result;
}

function setCachedFeedSearch(key: string, result: RealPhotoFeedSearchResult): void {
  if (feedSearchCache.has(key)) {
    feedSearchCache.delete(key);
  }
  while (feedSearchCache.size >= FEED_CACHE_MAX_ENTRIES) {
    const oldest = feedSearchCache.keys().next().value;
    if (oldest === undefined) break;
    feedSearchCache.delete(oldest);
  }
  feedSearchCache.set(key, {
    expiresAt: Date.now() + FEED_CACHE_TTL_MS,
    result,
  });
}

interface ProxyCacheEntry {
  buffer: Buffer;
  contentType: string;
  width: number;
  height: number;
  expiresAt: number;
}

const proxyImageCache = new Map<string, ProxyCacheEntry>();
let proxyImageCacheBytes = 0;

export function clearProxyImageCache(): void {
  proxyImageCache.clear();
  proxyImageCacheBytes = 0;
}

function getCachedProxyImage(key: string): ProxyCacheEntry | null {
  const entry = proxyImageCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    proxyImageCache.delete(key);
    proxyImageCacheBytes = Math.max(0, proxyImageCacheBytes - entry.buffer.byteLength);
    return null;
  }
  proxyImageCache.delete(key);
  proxyImageCache.set(key, entry);
  return entry;
}

function setCachedProxyImage(key: string, entry: ProxyCacheEntry): void {
  if (entry.buffer.byteLength > PROXY_CACHE_MAX_BYTES / 2) return;
  const existing = proxyImageCache.get(key);
  if (existing) {
    proxyImageCache.delete(key);
    proxyImageCacheBytes = Math.max(0, proxyImageCacheBytes - existing.buffer.byteLength);
  }
  while (
    proxyImageCache.size >= PROXY_CACHE_MAX_ITEMS ||
    proxyImageCacheBytes + entry.buffer.byteLength > PROXY_CACHE_MAX_BYTES
  ) {
    const oldestKey = proxyImageCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = proxyImageCache.get(oldestKey);
    proxyImageCache.delete(oldestKey);
    if (oldest) {
      proxyImageCacheBytes = Math.max(0, proxyImageCacheBytes - oldest.buffer.byteLength);
    }
  }
  proxyImageCache.set(key, entry);
  proxyImageCacheBytes += entry.buffer.byteLength;
}

// ==================== 文本清洗与人设千人千面匹配 ====================

function decodeBasicHtmlEntities(raw: string): string {
  return raw
    .replace(/&quot;/gi, '"')
    .replace(/&#34;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ');
}

export function cleanFeedPhotoTitle(rawTitle: string, fallback = '真人实拍灵感'): string {
  if (!rawTitle) return fallback;
  let text = decodeBasicHtmlEntities(rawTitle)
    .replace(/<[^>]+>/g, '')
    .replace(/\\[nrt]/gi, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s*[-–—|_·]+\s*(?:小红书|抖音|花瓣网|花瓣|堆糖|百度图片|站酷|视觉中国|图虫|小红书笔记|微博|知乎).*$/i, '')
    .replace(/[#【】\[\]()（）]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length > 48) {
    text = text.slice(0, 48).trim();
  }
  return text || fallback;
}

export function isBlockedNonRealPhotoTitle(title: string): boolean {
  if (!title) return false;
  return NON_REAL_PHOTO_TITLE_RE.test(title) || isGarbledFeedTitle(title);
}

function splitTokens(raw: string): string[] {
  return (raw || '')
    .split(/[\s,，、/|·;；:：+]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function dedupeSpaceWords(raw: string): string {
  const words = (raw || '').trim().split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    const key = w.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(w);
  }
  return out.join(' ');
}

function extractLooseString(obj: Record<string, unknown> | undefined, keys: string[]): string[] {
  if (!obj) return [];
  const out: string[] = [];
  for (const k of keys) {
    const val = obj[k];
    if (typeof val === 'string' && val.trim()) {
      out.push(val.trim());
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string' && item.trim()) out.push(item.trim());
      }
    }
  }
  return out;
}

function resolvePersonaGender(persona?: PersonaEntity | null): 'female' | 'male' | 'neutral' {
  const rawGender = persona?.profile?.gender;
  if (rawGender === 'female') return 'female';
  if (rawGender === 'male') return 'male';

  const text = [
    persona?.name,
    persona?.tagline,
    persona?.profile?.ageAndIdentity,
    persona?.profile?.archetype,
    persona?.profile?.temperamentAndAppeal,
  ]
    .filter(Boolean)
    .join(' ');

  if (/(?:女生|女性|女主|姐姐|少女|御姐|辣妹|女神|职场女性|女博主)/.test(text)) {
    return 'female';
  }
  if (/(?:男生|男性|男主|先生|少年|型男|总裁|绅士|男博主|科技男)/.test(text)) {
    return 'male';
  }
  return 'neutral';
}

function pickTopicQueryForGender(
  topic: PhotoChannelTopic,
  gender: 'female' | 'male' | 'neutral'
): string {
  if (gender === 'female' && topic.femaleQuery) return topic.femaleQuery;
  if (gender === 'male' && topic.maleQuery) return topic.maleQuery;
  if (gender === 'female' && !EXPLICIT_GENDER_QUERY_RE.test(topic.query)) {
    return dedupeSpaceWords(`女生 ${topic.query}`);
  }
  if (gender === 'male' && !EXPLICIT_GENDER_QUERY_RE.test(topic.query)) {
    return dedupeSpaceWords(`男生 ${topic.query}`);
  }
  return topic.query;
}

const DOMAIN_AFFINITY_RULES: Array<{
  personaRe: RegExp;
  channelIds: string[];
  topicRe: RegExp;
  weight: number;
}> = [
  {
    personaRe: /(?:科技|数码|AI|创业|商业|职场|金融|财经|播客|知识|咨询|建筑|极客|办公|程序员|产品经理|高管)/i,
    channelIds: ['work-product', 'city-lifestyle'],
    topicRe: /(?:播客|办公|开箱|书桌|手冲|咖啡|美术馆|车内|探店)/,
    weight: 6,
  },
  {
    personaRe: /(?:穿搭|时尚|OOTD|买手|服装|美妆|轻奢|老钱|法式|韩系|设计师|造型|审美)/i,
    channelIds: ['ootd-fashion', 'city-lifestyle', 'vibe-portrait'],
    topicRe: /(?:风衣|老钱|白衬衫|韩系|美拉德|礼服|买手店|法式|港风)/,
    weight: 6,
  },
  {
    personaRe: /(?:运动|健身|普拉提|瑜伽|网球|跑步|户外|露营|滑雪|健康|自律|活力)/i,
    channelIds: ['sport-relax', 'travel-escape'],
    topicRe: /(?:普拉提|网球|晨跑|露营|滑雪|瑜伽|海边|公路)/,
    weight: 6,
  },
  {
    personaRe: /(?:旅行|旅拍|度假|海边|探索|美食|酒店|生活家|环游|摄影|漫游)/i,
    channelIds: ['travel-escape', 'vibe-portrait', 'city-lifestyle'],
    topicRe: /(?:东京|南法|海边|雪国|公路|泳池|酒店|咖啡|雨后)/,
    weight: 6,
  },
  {
    personaRe: /(?:胶片|港风|文艺|复古|清冷|日系|氛围|微醺|音乐|电影|艺术|书店|展览)/i,
    channelIds: ['vibe-portrait', 'city-lifestyle'],
    topicRe: /(?:港风|CCD|清吧|逆光|胶片|美术馆|书店|雨后)/,
    weight: 6,
  },
  {
    personaRe: /(?:种草|测评|好物|咖啡|探店|日常|松弛|居家|生活博主|Vlog)/i,
    channelIds: ['city-lifestyle', 'work-product'],
    topicRe: /(?:咖啡|探店|开箱|书桌|手冲|买手店|车内)/,
    weight: 5,
  },
];

function shortPhraseLabel(raw: string, suffix: string): string {
  const clean = raw
    .replace(/[《》「」【】()（）]/g, '')
    .replace(/^(?:关于|分享|日常|探索)/, '')
    .trim();
  const base = clean.length > 8 ? clean.slice(0, 8) : clean;
  if (!base) return '';
  if (/(?:实拍|人像|街拍|日常|氛围|穿搭|探店|办公|旅拍)$/.test(base)) {
    return base;
  }
  return `${base}${suffix}`;
}

/** 将易召回低质图/AI塑料图的人设泛词映射为高审美真实摄影检索词 */
const PERSONA_AESTHETIC_REWRITES: Array<{
  re: RegExp;
  label: string;
  femaleQuery: string;
  maleQuery: string;
  neutralQuery: string;
}> = [
  {
    re: /(?:舞蹈|跳舞|爵士舞|现代舞|芭蕾|练舞|舞者)/,
    label: '舞蹈室实拍',
    femaleQuery: '女生 舞蹈室 练功房 自然光 真人抓拍',
    maleQuery: '男生 舞蹈室 排练厅 自然光 真人抓拍',
    neutralQuery: '舞蹈室 练功房 自然光 真人抓拍',
  },
  {
    re: /(?:熟龄|明艳|轻熟|御姐|优雅|风情|港风大美人)/,
    label: '轻熟胶片人像',
    femaleQuery: '女生 轻熟气质 胶片人像 实拍',
    maleQuery: '男生 成熟质感 胶片人像 实拍',
    neutralQuery: '轻熟气质 胶片人像 实拍',
  },
  {
    re: /(?:性感|魅惑|火辣|诱惑|妩媚|辣妹|纯欲)/,
    label: '氛围感人像',
    femaleQuery: '女生 轻熟气质 胶片人像 氛围感 实拍',
    maleQuery: '男生 质感 氛围感 人像 实拍',
    neutralQuery: '轻熟气质 胶片人像 实拍',
  },
  {
    re: /(?:健身|普拉提|瑜伽|马甲线|身材|自律运动)/,
    label: '运动光影实拍',
    femaleQuery: '女生 普拉提 健身房 自然光 运动抓拍',
    maleQuery: '男生 健身房 户外 自然光 运动抓拍',
    neutralQuery: '普拉提 健身房 自然光 运动抓拍',
  },
  {
    re: /(?:美女|女神|颜值|小姐姐|网红)/,
    label: '自然光人像',
    femaleQuery: '女生 自然光 胶片气质 人像 实拍',
    maleQuery: '男生 自然光 质感人像 实拍',
    neutralQuery: '自然光 胶片气质 人像 实拍',
  },
  {
    re: /(?:帅哥|男神|小哥哥|型男)/,
    label: '质感人像实拍',
    femaleQuery: '女生 自然光 气质人像 实拍',
    maleQuery: '男生 自然光 街拍质感 人像 实拍',
    neutralQuery: '自然光 质感人像 实拍',
  },
];

const RISKY_SEED_WORDS_RE =
  /(?:性感|魅惑|火辣|诱惑|妩媚|纯欲|美女|女神|帅哥|男神|小姐姐|小哥哥|网红|绝美|爆款|写真集|福利)/g;

function sanitizePersonaSeedTerm(raw: string): string {
  return raw
    .replace(/[《》「」【】()（）]/g, '')
    .replace(RISKY_SEED_WORDS_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildAestheticCustomTopic(
  seedText: string,
  suffix: string,
  gender: 'female' | 'male' | 'neutral',
  genderPrefix: string,
  subjectQualifier: string
): { label: string; query: string } | null {
  for (const rule of PERSONA_AESTHETIC_REWRITES) {
    if (rule.re.test(seedText)) {
      const q =
        gender === 'female'
          ? rule.femaleQuery
          : gender === 'male'
            ? rule.maleQuery
            : rule.neutralQuery;
      return { label: rule.label, query: q };
    }
  }
  const coreTerm = sanitizePersonaSeedTerm(seedText).slice(0, 14).trim();
  if (coreTerm.length < 2) return null;
  const label = shortPhraseLabel(coreTerm, suffix);
  if (!label) return null;
  return {
    label,
    query: dedupeSpaceWords(`${genderPrefix} ${coreTerm} ${subjectQualifier}`),
  };
}

/**
 * 基于人设档案构建千人千面的动态实拍检索画像与专属「✨ 为 TA 推荐」频道。
 */
export function buildPersonaFeedProfile(
  persona?: PersonaEntity | null,
  customChannelsDir?: string
): PersonaFeedProfile {
  const dynamicChannels = loadPhotoChannels(customChannelsDir);
  const gender = resolvePersonaGender(persona);
  const genderPrefix = gender === 'female' ? '女生' : gender === 'male' ? '男生' : '';

  const profileObj = (persona?.profile || {}) as unknown as Record<string, unknown>;
  const ipObj = (persona?.profile?.ipStrategy || {}) as unknown as Record<string, unknown>;

  const styleHints = Array.from(
    new Set([
      ...(persona?.profile?.tags || []),
      ...(persona?.profile?.outfitSummary || []).slice(0, 2),
      ...extractLooseString(profileObj, ['styleKeywords', 'identitySummary', 'appearance']),
      persona?.profile?.archetype || '',
      persona?.profile?.temperamentAndAppeal || '',
    ])
  )
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 6);

  const nicheHints = Array.from(
    new Set([
      ...extractLooseString(ipObj, ['niche', 'positioning', 'contentPillars']),
      persona?.tagline || '',
      persona?.profile?.ageAndIdentity || '',
      ...extractLooseString(profileObj, ['ageRange', 'age']),
    ])
  )
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 6);

  const personaCorpus = [...styleHints, ...nicheHints, persona?.roleBadge || ''].join(' ');

  let subjectQualifier = '真人 胶片 氛围感 人像 实拍';
  if (gender === 'female') {
    if (/(?:轻熟|熟龄|明艳|知性|御姐|优雅|职场|高管|设计师|法式|气质|老钱)/.test(personaCorpus)) {
      subjectQualifier = '女生 轻熟气质 胶片人像 实拍';
    } else if (/(?:运动|健身|普拉提|网球|活力|阳光|瑜伽|舞蹈)/.test(personaCorpus)) {
      subjectQualifier = '女生 自然光 活力人像 实拍';
    } else if (/(?:辣妹|甜酷|街拍|潮|穿搭|冷艳|港风|时尚)/.test(personaCorpus)) {
      subjectQualifier = '女生 氛围感 穿搭 人像 实拍';
    } else {
      subjectQualifier = '女生 气质 胶片人像 实拍';
    }
  } else if (gender === 'male') {
    if (/(?:商务|科技|极客|职场|创业|总裁|精英|财经|建筑|数码|咨询|AI)/i.test(personaCorpus)) {
      subjectQualifier = '男生 质感 商务 人像 实拍';
    } else if (/(?:运动|健身|户外|露营|滑雪|跑步|阳光)/.test(personaCorpus)) {
      subjectQualifier = '男生 阳光 运动 人像 实拍';
    } else if (/(?:潮|街拍|穿搭|摄影|设计|复古|港风|艺术)/.test(personaCorpus)) {
      subjectQualifier = '男生 质感 街拍 人像 实拍';
    } else {
      subjectQualifier = '男生 质感 胶片人像 实拍';
    }
  }

  // 1) 为当前人设提炼 2 个高审美专属赛道主题（排在第 2~3 位，避免首屏冷门词招来低质图）
  const customTopics: PhotoChannelTopic[] = [];
  const usedLabels = new Set<string>();
  const usedQueries = new Set<string>();

  if (persona) {
    const rawSeeds: Array<{ text: string; suffix: string }> = [];
    const niche = extractLooseString(ipObj, ['niche', 'positioning']);
    for (const n of niche) {
      for (const seg of n.split(/[\/、，,|]+/)) {
        if (seg.trim().length >= 2) rawSeeds.push({ text: seg.trim(), suffix: '实拍' });
      }
    }
    const pillars = extractLooseString(ipObj, ['contentPillars']);
    for (const p of pillars.slice(0, 3)) {
      if (p.length >= 2) rawSeeds.push({ text: p, suffix: '氛围' });
    }
    for (const tag of styleHints.slice(0, 4)) {
      if (tag.length >= 2 && tag.length <= 12) {
        rawSeeds.push({ text: tag, suffix: '人像' });
      }
    }

    for (const seed of rawSeeds) {
      if (customTopics.length >= 2) break;
      const mapped = buildAestheticCustomTopic(
        seed.text,
        seed.suffix,
        gender,
        genderPrefix,
        subjectQualifier
      );
      if (!mapped) continue;
      if (usedLabels.has(mapped.label) || usedQueries.has(mapped.query)) continue;
      usedLabels.add(mapped.label);
      usedQueries.add(mapped.query);
      customTopics.push({
        id: `persona-custom-${customTopics.length + 1}`,
        label: mapped.label,
        query: mapped.query,
      });
    }
  }

  // 2) 从动态磁盘频道中按人设画像打分挑选高成片率真实生活人像主题
  const personaTokens = splitTokens(personaCorpus).map((t) => t.toLowerCase());
  const scoredTopics: Array<{
    channelId: string;
    topic: PhotoChannelTopic;
    score: number;
    channelOrder: number;
    topicIndex: number;
  }> = [];

  for (const ch of dynamicChannels) {
    ch.topics.forEach((topic, idx) => {
      let score = 1;
      const haystack = `${ch.name} ${ch.tagline} ${topic.label} ${topic.query}`.toLowerCase();

      for (const tok of personaTokens) {
        if (haystack.includes(tok)) {
          score += 4;
        } else if (/[\u4e00-\u9fa5]{2,}/.test(tok)) {
          for (let i = 0; i < tok.length - 1; i++) {
            if (haystack.includes(tok.slice(i, i + 2))) score += 1.5;
          }
        }
      }

      for (const rule of DOMAIN_AFFINITY_RULES) {
        if (rule.personaRe.test(personaCorpus)) {
          if (rule.channelIds.includes(ch.id)) score += rule.weight * 0.5;
          if (rule.topicRe.test(`${topic.label} ${topic.query}`)) score += rule.weight;
        }
      }

      // 高成片率真实生活人像主题小幅加权，确保首屏第 1 个主题稳出高质感真拍
      if (/(?:咖啡|美术馆|逆光|港风|日落|书店|晨光|海边|办公|播客)/.test(topic.label)) {
        score += 1.2;
      }

      // 性别特征微调：女性轻熟/时尚适度倾向氛围与穿搭，男性商务/科技适度倾向职场与街头质感
      if (gender === 'male' && /(?:晚礼服|普拉提|法式逆光)/.test(topic.label)) {
        score -= 1.5;
      }

      scoredTopics.push({
        channelId: ch.id,
        topic,
        score,
        channelOrder: ch.order,
        topicIndex: idx,
      });
    });
  }

  scoredTopics.sort(
    (a, b) =>
      b.score - a.score ||
      a.channelOrder - b.channelOrder ||
      a.topicIndex - b.topicIndex
  );

  // 3) 精选编排：第 1 位放最高分高成片率频道真拍主题，第 2~3 位放人设赛道定制主题，其余多元补足至 6~8 个
  const channelPicked: PhotoChannelTopic[] = [];
  const perChannelPicked = new Map<string, number>();
  const targetCount = persona ? 8 : 6;
  const maxChannelNeeded = Math.max(4, targetCount - customTopics.length);

  for (const item of scoredTopics) {
    if (channelPicked.length >= maxChannelNeeded) break;
    const countInCh = perChannelPicked.get(item.channelId) || 0;
    if (countInCh >= 2) continue;
    if (usedLabels.has(item.topic.label)) continue;

    const adaptedQuery = pickTopicQueryForGender(item.topic, gender);
    if (usedQueries.has(adaptedQuery)) continue;

    usedLabels.add(item.topic.label);
    usedQueries.add(adaptedQuery);
    perChannelPicked.set(item.channelId, countInCh + 1);
    channelPicked.push({
      id: `for-you-${item.channelId}-${item.topic.id}`,
      label: item.topic.label,
      query: adaptedQuery,
      femaleQuery: item.topic.femaleQuery,
      maleQuery: item.topic.maleQuery,
    });
  }

  for (const item of scoredTopics) {
    if (channelPicked.length + customTopics.length >= 6) break;
    if (usedLabels.has(item.topic.label)) continue;
    const adaptedQuery = pickTopicQueryForGender(item.topic, gender);
    usedLabels.add(item.topic.label);
    channelPicked.push({
      id: `for-you-${item.channelId}-${item.topic.id}`,
      label: item.topic.label,
      query: adaptedQuery,
      femaleQuery: item.topic.femaleQuery,
      maleQuery: item.topic.maleQuery,
    });
  }

  const selectedTopics: PhotoChannelTopic[] =
    channelPicked.length > 0
      ? [channelPicked[0]!, ...customTopics, ...channelPicked.slice(1)].slice(0, targetCount)
      : customTopics.slice(0, targetCount);

  const personalizedChannel: PhotoChannelPublic = {
    id: 'for-you',
    name: persona ? `✨ 为 ${persona.name} 推荐` : '✨ 为你推荐',
    tagline: persona
      ? `结合 ${persona.name} 的人设定位与气质动态精选的现代真人实拍主题`
      : '全网高质感现代真人实拍灵感精选',
    order: 0,
    isPersonalized: true,
    topics: selectedTopics,
  };

  const summary: PersonaFeedSummary | undefined = persona
    ? {
        personaId: persona.id,
        personaName: persona.name,
        gender,
        subjectQualifier,
        styleHints,
        nicheHints,
      }
    : undefined;

  return {
    gender,
    subjectQualifier,
    genderPrefix,
    styleHints,
    nicheHints,
    personalizedChannel,
    summary,
  };
}

/**
 * 获取供前端展示的完整场景频道列表：首项为「✨ 为 TA 推荐」，后接所有磁盘热插拔频道。
 */
export function getPhotoFeedChannelsForPersona(
  persona?: PersonaEntity | null,
  customChannelsDir?: string
): PhotoFeedChannelsResponse {
  const personaProfile = buildPersonaFeedProfile(persona, customChannelsDir);
  const dynamicChannels = loadPhotoChannels(customChannelsDir).map((ch): PhotoChannelPublic => ({
    id: ch.id,
    name: ch.name,
    tagline: ch.tagline,
    order: ch.order,
    topics: ch.topics.map((t) => ({
      id: t.id,
      label: t.label,
      query: pickTopicQueryForGender(t, personaProfile.gender),
      femaleQuery: t.femaleQuery,
      maleQuery: t.maleQuery,
    })),
  }));

  return {
    channels: [personaProfile.personalizedChannel, ...dynamicChannels],
    defaultChannelId: 'for-you',
    personaSummary: personaProfile.summary,
  };
}

// ==================== 真人实拍画质过滤、去重与竖屏排序 ====================

function firstHttpUrl(...candidates: Array<unknown>): string {
  for (const cand of candidates) {
    if (typeof cand !== 'string') continue;
    const trimmed = cand.trim();
    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed;
    }
  }
  return '';
}

function normalizeUrlForDedup(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/^http:\/\//i, 'https://')
    .replace(/#.*$/, '');
}

export function buildProxyImageUrl(targetUrl: string): string {
  return `/api/photo-feed/proxy-image?url=${encodeURIComponent(targetUrl)}`;
}

function normalizeTitleForDedup(cleanedTitle: string, fallbackLabel: string): string {
  if (!cleanedTitle || cleanedTitle === fallbackLabel || cleanedTitle === '真人实拍灵感') {
    return '';
  }
  const core = cleanedTitle
    .toLowerCase()
    .replace(/(?:第?\d+[张图p]?|\s+|[^\u4e00-\u9fa5a-z0-9])/gi, '')
    .slice(0, 14);
  return core.length >= 5 ? core : '';
}

/**
 * 严格过滤非真人/低质/AI塑料/乱码图片、URL与标题双去重，并按竖屏适配度与分辨率排序。
 */
export function filterAndRankRealPhotoItems(
  candidates: RawRealPhotoCandidate[],
  options: { limit?: number; topicLabel?: string } = {}
): RealPhotoFeedItem[] {
  const limit = Math.max(1, Math.min(60, Math.round(options.limit || 24)));
  const seenSourceUrls = new Set<string>();
  const seenPreviewUrls = new Set<string>();
  const seenTitleKeys = new Set<string>();

  const accepted: Array<{ item: RealPhotoFeedItem; score: number }> = [];

  candidates.forEach((cand, idx) => {
    const sourceUrl = firstHttpUrl(cand.sourceUrl, cand.previewTargetUrl);
    const previewTarget = firstHttpUrl(cand.previewTargetUrl, cand.sourceUrl);
    if (!sourceUrl || !previewTarget) return;
    if (BLOCKED_IMAGE_EXT_RE.test(sourceUrl) || BLOCKED_IMAGE_EXT_RE.test(previewTarget)) {
      return;
    }

    const width = Math.round(Number(cand.width || 0));
    const height = Math.round(Number(cand.height || 0));
    if (!Number.isFinite(width) || !Number.isFinite(height)) return;
    if (width < MIN_PHOTO_WIDTH || height < MIN_PHOTO_HEIGHT) return;

    const aspectRatio = Number((width / height).toFixed(3));
    if (aspectRatio < 0.35 || aspectRatio > 2.6) return;

    const rawTitle = decodeBasicHtmlEntities(cand.title || '').replace(/<[^>]+>/g, '');
    if (isBlockedNonRealPhotoTitle(rawTitle)) return;

    const dedupSource = normalizeUrlForDedup(sourceUrl);
    const dedupPreview = normalizeUrlForDedup(previewTarget);
    if (seenSourceUrls.has(dedupSource) || seenPreviewUrls.has(dedupPreview)) return;

    const fallbackLabel = options.topicLabel || '真人实拍灵感';
    const title = cleanFeedPhotoTitle(rawTitle, fallbackLabel);
    if (isBlockedNonRealPhotoTitle(title)) return;

    const titleKey = normalizeTitleForDedup(title, fallbackLabel);
    if (titleKey && seenTitleKeys.has(titleKey)) return;

    seenSourceUrls.add(dedupSource);
    seenPreviewUrls.add(dedupPreview);
    if (titleKey) seenTitleKeys.add(titleKey);

    // 竖屏/方图优先 + 清晰度加分 + 温和保留搜索引擎相关性
    let aspectScore = 6;
    if (aspectRatio >= 0.55 && aspectRatio <= 0.95) {
      aspectScore = 40;
    } else if (aspectRatio > 0.95 && aspectRatio <= 1.1) {
      aspectScore = 30;
    } else if (aspectRatio > 1.1 && aspectRatio <= 1.4) {
      aspectScore = 18;
    }

    const minDim = Math.min(width, height);
    const resScore = Math.min(30, Math.round((minDim - MIN_PHOTO_WIDTH) / 25));
    const rankScore = Math.max(0, 20 - idx * 0.45);
    const score = aspectScore + resScore + rankScore;

    const idHash = crypto.createHash('sha1').update(dedupSource).digest('hex').slice(0, 12);
    const previewUrl =
      cand.sourceEngine === 'local' ? previewTarget : buildProxyImageUrl(previewTarget);

    accepted.push({
      score,
      item: {
        id: `${cand.sourceEngine}-${idHash}`,
        title,
        previewUrl,
        sourceUrl,
        width,
        height,
        aspectRatio,
        sourceEngine: cand.sourceEngine,
        topicLabel: options.topicLabel,
      },
    });
  });

  accepted.sort((a, b) => b.score - a.score);
  return accepted.slice(0, limit).map((x) => x.item);
}

// ==================== 多源真人实拍引擎（Baidu 主引擎 → Bing 备选 → 本地 Lookbook 兜底） ====================

function parseBaiduJsonLenient(rawText: string): { data?: Array<Record<string, unknown>> } | null {
  try {
    return JSON.parse(rawText) as { data?: Array<Record<string, unknown>> };
  } catch {
    try {
      const sanitized = rawText
        .replace(/\\'/g, "'")
        .replace(/[\u0000-\u001f]+/g, ' ');
      return JSON.parse(sanitized) as { data?: Array<Record<string, unknown>> };
    } catch {
      return null;
    }
  }
}

async function fetchFromBaiduImages(
  query: string,
  page: number,
  limit: number,
  fetchFn: typeof fetch
): Promise<{ candidates: RawRealPhotoCandidate[]; rawCount: number }> {
  const fetchCount = Math.min(60, Math.max(limit * 2, 36));
  const pn = (page - 1) * fetchCount;
  const url = new URL('https://image.baidu.com/search/acjson');
  url.searchParams.set('tn', 'resultjson_com');
  url.searchParams.set('ipn', 'rj');
  url.searchParams.set('ct', '201326592');
  url.searchParams.set('is', '');
  url.searchParams.set('fp', 'result');
  url.searchParams.set('fr', '');
  url.searchParams.set('word', query);
  url.searchParams.set('queryWord', query);
  url.searchParams.set('cl', '2');
  url.searchParams.set('lm', '-1');
  url.searchParams.set('ie', 'utf-8');
  url.searchParams.set('oe', 'utf-8');
  url.searchParams.set('st', '-1');
  url.searchParams.set('ic', '0');
  url.searchParams.set('hd', '1');
  url.searchParams.set('latest', '0');
  url.searchParams.set('copyright', '0');
  url.searchParams.set('pn', String(pn));
  url.searchParams.set('rn', String(fetchCount));
  url.searchParams.set('gsm', pn.toString(16));

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SEARCH_TIMEOUT_MS);
  try {
    const resp = await fetchFn(url.toString(), {
      method: 'GET',
      signal: ctrl.signal,
      headers: {
        'User-Agent': BROWSER_IMAGE_USER_AGENT,
        Referer: 'https://image.baidu.com/',
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
    });
    if (!resp.ok) {
      throw new Error(`Baidu HTTP ${resp.status}`);
    }
    const text = await resp.text();
    const payload = parseBaiduJsonLenient(text);
    const rows = Array.isArray(payload?.data) ? payload!.data! : [];

    const candidates: RawRealPhotoCandidate[] = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const replaceList = Array.isArray(row.replaceUrl)
        ? (row.replaceUrl as Array<Record<string, unknown>>)
        : [];
      const firstReplaceObj = replaceList[0]?.ObjURL;
      const previewTargetUrl = firstHttpUrl(row.middleURL, row.hoverURL, row.thumbURL, firstReplaceObj);
      const sourceUrl = firstHttpUrl(firstReplaceObj, row.objURL, row.middleURL, row.hoverURL, row.thumbURL);
      if (!sourceUrl || !previewTargetUrl) continue;

      const width = Number(row.width || 0);
      const height = Number(row.height || 0);
      const title = String(row.fromPageTitleEnc || row.fromPageTitle || '');

      candidates.push({
        title,
        sourceUrl,
        previewTargetUrl,
        width,
        height,
        sourceEngine: 'baidu',
      });
    }
    return { candidates, rawCount: rows.length };
  } finally {
    clearTimeout(timer);
  }
}

function parseBingAsyncHtml(html: string): RawRealPhotoCandidate[] {
  const candidates: RawRealPhotoCandidate[] = [];
  const attrRe = /\bm="([^"]*murl[^"]*)"/gi;
  let match: RegExpExecArray | null;

  while ((match = attrRe.exec(html)) !== null) {
    const encoded = match[1] || '';
    const decoded = decodeBasicHtmlEntities(encoded);
    let meta: Record<string, unknown>;
    try {
      meta = JSON.parse(decoded) as Record<string, unknown>;
    } catch {
      continue;
    }

    const sourceUrl = firstHttpUrl(meta.murl, meta.turl);
    const previewTargetUrl = firstHttpUrl(meta.turl, meta.murl);
    if (!sourceUrl || !previewTargetUrl) continue;

    const title = String(meta.t || meta.desc || '');
    const rawW = meta.mw ?? meta.w ?? meta.width;
    const rawH = meta.mh ?? meta.h ?? meta.height;

    let width = Number(rawW);
    let height = Number(rawH);
    let hasExplicitDim = Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0;

    if (!hasExplicitDim) {
      const nearby = html.slice(match.index, match.index + 700);
      const dimMatch =
        nearby.match(/data-w="(\d+)"[^>]*data-h="(\d+)"/i) ||
        nearby.match(/(\d{3,4})\s*[×xX]\s*(\d{3,4})/);
      if (dimMatch) {
        width = Number(dimMatch[1]);
        height = Number(dimMatch[2]);
        hasExplicitDim = true;
      }
    }

    if (!hasExplicitDim) {
      width = 720;
      height = 960;
    }

    candidates.push({
      title,
      sourceUrl,
      previewTargetUrl,
      width,
      height,
      sourceEngine: 'bing',
    });
  }

  return candidates;
}

async function fetchFromBingImages(
  query: string,
  page: number,
  limit: number,
  fetchFn: typeof fetch
): Promise<{ candidates: RawRealPhotoCandidate[]; rawCount: number }> {
  const fetchCount = Math.min(50, Math.max(limit * 2, 30));
  const first = (page - 1) * fetchCount + 1;
  const url = new URL('https://www.bing.com/images/async');
  url.searchParams.set('q', query);
  url.searchParams.set('first', String(first));
  url.searchParams.set('count', String(fetchCount));
  url.searchParams.set('mmasync', '1');
  url.searchParams.set('qft', '+filterui:photo-photo');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SEARCH_TIMEOUT_MS);
  try {
    const resp = await fetchFn(url.toString(), {
      method: 'GET',
      signal: ctrl.signal,
      headers: {
        'User-Agent': BROWSER_IMAGE_USER_AGENT,
        Referer: 'https://www.bing.com/images/search',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
    });
    if (!resp.ok) {
      throw new Error(`Bing HTTP ${resp.status}`);
    }
    const html = await resp.text();
    const candidates = parseBingAsyncHtml(html);
    return { candidates, rawCount: candidates.length };
  } finally {
    clearTimeout(timer);
  }
}

function estimateLocalDimensions(ratio?: string): { width: number; height: number } {
  switch (ratio) {
    case '16:9':
      return { width: 1280, height: 720 };
    case '4:3':
      return { width: 1200, height: 900 };
    case '1:1':
      return { width: 1000, height: 1000 };
    case '3:4':
      return { width: 900, height: 1200 };
    case '9:16':
    default:
      return { width: 900, height: 1600 };
  }
}

function buildLocalLookbookFeedFallback(
  activeQuery: string,
  activeLabel: string,
  page: number,
  limit: number,
  lookbookDir?: string
): RealPhotoFeedSearchResult {
  const all = loadPhotoLookbookItems(lookbookDir);
  const tokens = splitTokens(`${activeQuery} ${activeLabel}`).map((t) => t.toLowerCase());

  const scored = all.map((item) => {
    const haystack = [
      item.id,
      item.title,
      item.category,
      item.tagline,
      item.lightingHint,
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
        score += 3;
      } else if (/[\u4e00-\u9fa5]{2,}/.test(tok)) {
        for (let i = 0; i < tok.length - 1; i++) {
          if (haystack.includes(tok.slice(i, i + 2))) score += 1;
        }
      }
    }
    return { item, score };
  });

  const matched = scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.item.order - b.item.order);
  const ordered = matched.length > 0 ? matched.map((m) => m.item) : all;
  const start = (page - 1) * limit;
  const pageItems = (start < ordered.length ? ordered.slice(start, start + limit) : ordered.slice(0, limit));

  const items: RealPhotoFeedItem[] = pageItems.map((item) => {
    const dims = estimateLocalDimensions(item.recommendedRatio);
    return {
      id: `local-${item.id}`,
      title: item.title,
      previewUrl: item.imageUrl,
      sourceUrl: item.imageUrl,
      width: dims.width,
      height: dims.height,
      aspectRatio: Number((dims.width / dims.height).toFixed(3)),
      sourceEngine: 'local',
      topicLabel: activeLabel || item.title,
    };
  });

  return {
    items,
    page,
    hasMore: false,
    source: 'local_fallback',
    activeQuery,
    activeLabel,
  };
}

function buildEnrichedCustomQuery(rawQuery: string, personaProfile: PersonaFeedProfile): string {
  const clean = rawQuery.trim();
  if (!clean) return personaProfile.subjectQualifier;

  if (PURE_SCENERY_QUERY_RE.test(clean)) {
    return REAL_PHOTO_INTENT_RE.test(clean) ? clean : dedupeSpaceWords(`${clean} 实拍 摄影`);
  }

  if (EXPLICIT_GENDER_QUERY_RE.test(clean)) {
    return REAL_PHOTO_INTENT_RE.test(clean)
      ? clean
      : dedupeSpaceWords(`${clean} 人像 氛围感 实拍`);
  }

  const parts = [personaProfile.genderPrefix, clean];
  if (!REAL_PHOTO_INTENT_RE.test(clean)) {
    parts.push('人像 氛围感 实拍');
  } else if (!/实拍/.test(clean)) {
    parts.push('实拍');
  }
  return dedupeSpaceWords(parts.filter(Boolean).join(' '));
}

function resolveSearchQueryAndLabel(input: {
  personaProfile: PersonaFeedProfile;
  channels: PhotoChannelPublic[];
  channelId?: string;
  topicId?: string;
  query?: string;
}): { activeQuery: string; activeLabel: string } {
  const rawQuery = (input.query || '').trim();
  if (rawQuery) {
    return {
      activeQuery: buildEnrichedCustomQuery(rawQuery, input.personaProfile),
      activeLabel: rawQuery,
    };
  }

  const targetChannelId = (input.channelId || '').trim() || 'for-you';
  const targetTopicId = (input.topicId || '').trim();

  const channel =
    input.channels.find((c) => c.id === targetChannelId) ||
    input.channels.find((c) => c.id === 'for-you') ||
    input.channels[0];

  let topic: PhotoChannelTopic | undefined;
  if (targetTopicId) {
    topic = channel?.topics.find((t) => t.id === targetTopicId);
    if (!topic) {
      for (const ch of input.channels) {
        const found = ch.topics.find((t) => t.id === targetTopicId);
        if (found) {
          topic = found;
          break;
        }
      }
    }
  }
  if (!topic) {
    topic = channel?.topics[0];
  }

  if (topic) {
    return {
      activeQuery: pickTopicQueryForGender(topic, input.personaProfile.gender),
      activeLabel: topic.label,
    };
  }

  return {
    activeQuery: input.personaProfile.subjectQualifier,
    activeLabel: channel?.name || '真人实拍推荐',
  };
}

/**
 * 多源现代中文真人实拍图流检索：
 * - 主引擎：百度高清中文真人实拍；
 * - 备选引擎：Bing 实拍图库（主引擎失败/无结果时无缝切换）；
 * - 离线兜底：本地 Lookbook 精选实拍图集（永远不白屏、不报错）；
 * - 15 分钟内存 LRU 缓存，支持真分页（page=1, 2, 3...）。
 */
export async function searchRealPhotoFeed(
  input: {
    persona?: PersonaEntity | null;
    channelId?: string;
    topicId?: string;
    query?: string;
    page?: number;
    limit?: number;
  },
  deps: RealPhotoFeedDeps = {}
): Promise<RealPhotoFeedSearchResult> {
  const page = Math.max(1, Math.min(20, Math.round(Number(input.page) || 1)));
  const limit = Math.max(1, Math.min(48, Math.round(Number(input.limit) || 24)));

  const personaProfile = buildPersonaFeedProfile(input.persona, deps.channelsDir);
  const channelsRes = getPhotoFeedChannelsForPersona(input.persona, deps.channelsDir);
  const { activeQuery, activeLabel } = resolveSearchQueryAndLabel({
    personaProfile,
    channels: channelsRes.channels,
    channelId: input.channelId,
    topicId: input.topicId,
    query: input.query,
  });

  const normalizedKey = `${activeQuery.toLowerCase()}::p${page}::l${limit}`;
  const useCache = !deps.bypassCache && !deps.fetchFn && !deps.lookbookDir && !deps.channelsDir;
  if (useCache) {
    const cached = getCachedFeedSearch(normalizedKey);
    if (cached) {
      return { ...cached, activeLabel };
    }
  }

  const fetchFn = deps.fetchFn || fetch;

  // 1) 主引擎：百度高清中文真人实拍
  let baiduItems: RealPhotoFeedItem[] = [];
  let baiduRawCount = 0;
  try {
    const baiduRes = await fetchFromBaiduImages(activeQuery, page, limit, fetchFn);
    baiduRawCount = baiduRes.rawCount;
    baiduItems = filterAndRankRealPhotoItems(baiduRes.candidates, {
      limit,
      topicLabel: activeLabel,
    });
  } catch {
    baiduItems = [];
  }

  if (baiduItems.length >= Math.min(4, limit)) {
    const result: RealPhotoFeedSearchResult = {
      items: baiduItems,
      page,
      hasMore: page < 20 && (baiduRawCount >= 10 || baiduItems.length >= Math.ceil(limit * 0.5)),
      source: 'baidu',
      activeQuery,
      activeLabel,
    };
    if (useCache) setCachedFeedSearch(normalizedKey, result);
    return result;
  }

  // 2) 备选引擎：Bing 实拍图库
  let bingItems: RealPhotoFeedItem[] = [];
  let bingRawCount = 0;
  try {
    const bingRes = await fetchFromBingImages(activeQuery, page, limit, fetchFn);
    bingRawCount = bingRes.rawCount;
    bingItems = filterAndRankRealPhotoItems(bingRes.candidates, {
      limit,
      topicLabel: activeLabel,
    });
  } catch {
    bingItems = [];
  }

  if (bingItems.length > 0) {
    const merged: RealPhotoFeedItem[] = [];
    const seen = new Set<string>();
    for (const item of [...baiduItems, ...bingItems]) {
      const k = normalizeUrlForDedup(item.sourceUrl);
      if (seen.has(k)) continue;
      seen.add(k);
      merged.push(item);
      if (merged.length >= limit) break;
    }

    const result: RealPhotoFeedSearchResult = {
      items: merged,
      page,
      hasMore: page < 20 && (bingRawCount >= 8 || merged.length >= Math.ceil(limit * 0.5)),
      source: baiduItems.length > 0 ? 'baidu' : 'bing',
      activeQuery,
      activeLabel,
    };
    if (useCache) setCachedFeedSearch(normalizedKey, result);
    return result;
  }

  if (baiduItems.length > 0) {
    const result: RealPhotoFeedSearchResult = {
      items: baiduItems,
      page,
      hasMore: page < 20 && baiduRawCount >= 10,
      source: 'baidu',
      activeQuery,
      activeLabel,
    };
    if (useCache) setCachedFeedSearch(normalizedKey, result);
    return result;
  }

  // 3) 本地离线兜底：Lookbook 实拍库
  return buildLocalLookbookFeedFallback(activeQuery, activeLabel, page, limit, deps.lookbookDir);
}

// ==================== 服务端 SSRF 安全防盗链图片代理 ====================

/**
 * SSRF 安全防盗链图片代理：
 * - 复用 assertSafeExternalUrl 严格拦截私网、回环、云元数据与非 http(s) 协议，并逐跳复检重定向；
 * - 自动附带站点友好 Referer 与真实浏览器 UA 解决防盗链裂图；
 * - 仅允许真实位图 MIME，12MB 体积上限，经 sharp 转为 ≤560px 轻量图并带内存 LRU 缓存（≤120 张 / ≤30MB）。
 */
export async function proxyFeedImage(
  rawUrl: string,
  options: ProxyFeedImageOptions = {}
): Promise<ProxyFeedImageResult> {
  const cleanUrl = (rawUrl || '').trim();
  if (!cleanUrl) {
    throw new ProxyFeedImageError('缺少图片 url 参数', 400);
  }

  const maxWidth = Math.max(120, Math.min(1200, Math.round(options.maxWidth || PROXY_DEFAULT_MAX_WIDTH)));
  const format: 'webp' | 'jpeg' = options.format === 'jpeg' ? 'jpeg' : 'webp';

  let currentUrl: URL;
  try {
    currentUrl = await assertSafeExternalUrl(cleanUrl, options.dnsLookupFn);
  } catch (err) {
    throw new ProxyFeedImageError(
      err instanceof Error ? err.message : '图片链接未通过安全校验',
      400
    );
  }

  const cacheKey = `${currentUrl.toString()}::w${maxWidth}::${format}`;
  const useCache = !options.bypassCache && !options.fetchFn && !options.dnsLookupFn;
  if (useCache) {
    const cached = getCachedProxyImage(cacheKey);
    if (cached) {
      return {
        buffer: cached.buffer,
        contentType: cached.contentType,
        width: cached.width,
        height: cached.height,
        fromCache: true,
      };
    }
  }

  const fetchFn = options.fetchFn || fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROXY_TIMEOUT_MS);

  try {
    let resp: Response | null = null;
    for (let hop = 0; hop <= PROXY_MAX_REDIRECTS; hop++) {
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
          throw new ProxyFeedImageError('上游图片重定向地址缺失', 502);
        }
        if (hop === PROXY_MAX_REDIRECTS) {
          throw new ProxyFeedImageError('上游图片重定向次数过多', 502);
        }
        const nextUrlStr = new URL(location, currentUrl).toString();
        try {
          currentUrl = await assertSafeExternalUrl(nextUrlStr, options.dnsLookupFn);
        } catch (err) {
          throw new ProxyFeedImageError(
            err instanceof Error ? err.message : '重定向目标未通过安全校验',
            400
          );
        }
        continue;
      }

      resp = candidateResp;
      break;
    }

    if (!resp) {
      throw new ProxyFeedImageError('未能获取上游图片响应', 502);
    }
    if (!resp.ok) {
      throw new ProxyFeedImageError(`上游图片拉取失败（HTTP ${resp.status}）`, 502);
    }

    const rawMime = (resp.headers.get('content-type') || '').split(';')[0]?.trim().toLowerCase() || '';
    if (!ALLOWED_IMAGE_MIMES.has(rawMime)) {
      throw new ProxyFeedImageError(
        `上游返回非允许的图片类型（${rawMime || 'unknown'}）`,
        502
      );
    }

    let rawBuffer: Buffer;
    try {
      rawBuffer = await readResponseBufferWithLimit(resp, PROXY_MAX_BYTES);
    } catch (err) {
      throw new ProxyFeedImageError(
        err instanceof Error ? err.message : '图片体积超限',
        502
      );
    }

    if (rawBuffer.byteLength === 0) {
      throw new ProxyFeedImageError('上游图片内容为空', 502);
    }

    const pipeline = sharp(rawBuffer)
      .rotate()
      .resize({ width: maxWidth, withoutEnlargement: true });

    const processed =
      format === 'jpeg'
        ? await pipeline.jpeg({ quality: 80 }).toBuffer({ resolveWithObject: true })
        : await pipeline.webp({ quality: 80 }).toBuffer({ resolveWithObject: true });

    const contentType = format === 'jpeg' ? 'image/jpeg' : 'image/webp';
    const result: ProxyFeedImageResult = {
      buffer: processed.data,
      contentType,
      width: processed.info.width,
      height: processed.info.height,
      fromCache: false,
    };

    if (useCache) {
      setCachedProxyImage(cacheKey, {
        buffer: processed.data,
        contentType,
        width: processed.info.width,
        height: processed.info.height,
        expiresAt: Date.now() + PROXY_CACHE_TTL_MS,
      });
    }

    return result;
  } catch (err) {
    if (err instanceof ProxyFeedImageError) {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ProxyFeedImageError('拉取上游图片超时', 502);
    }
    throw new ProxyFeedImageError(
      err instanceof Error ? err.message : '代理图片处理失败',
      502
    );
  } finally {
    clearTimeout(timer);
  }
}

// ==================== 以图反搜全网同类真拍（0 生图额度消耗） ====================

const DNA_VISUAL_KEYWORD_RULES: Array<{ re: RegExp; term: string; group: 'scene' | 'light' | 'vibe' }> = [
  // 场景空间
  { re: /咖啡馆|咖啡厅|咖啡店|cafe|coffee\s*shop/i, term: '咖啡馆', group: 'scene' },
  { re: /窗边|落地窗|木窗|window/i, term: '窗边', group: 'scene' },
  { re: /海边|沙滩|海岸|海风|beach|coast|ocean|sea/i, term: '海边', group: 'scene' },
  { re: /美术馆|画廊|展厅|博物馆|gallery|museum/i, term: '美术馆', group: 'scene' },
  { re: /书店|图书馆|书架|bookstore|library/i, term: '书店', group: 'scene' },
  { re: /清吧|酒吧|微醺|吧台|lounge|cocktail|bar\b/i, term: '清吧', group: 'scene' },
  { re: /街角|街头|街道|马路|巷|胡同|street|alley|sidewalk/i, term: '街拍', group: 'scene' },
  { re: /公园|树林|草地|森林|绿植|park|forest|trees/i, term: '公园绿植', group: 'scene' },
  { re: /居家|客厅|卧室|沙发|室内|home|apartment|sofa|living\s*room/i, term: '居家', group: 'scene' },
  { re: /办公|书桌|工位|写字楼|office|desk|workspace/i, term: '办公', group: 'scene' },
  { re: /酒店|阳台|露台|hotel|balcony|terrace/i, term: '酒店阳台', group: 'scene' },
  { re: /雪地|雪景|冬日|snow|winter/i, term: '雪景', group: 'scene' },
  { re: /餐厅|西餐|餐桌|bistro|restaurant/i, term: '餐厅', group: 'scene' },
  { re: /天台|楼顶|rooftop/i, term: '天台', group: 'scene' },
  { re: /车内|汽车|副驾|car\s*interior/i, term: '车内', group: 'scene' },
  { re: /花店|花束|鲜花|flower/i, term: '花店', group: 'scene' },
  { re: /网球|普拉提|瑜伽|健身|tennis|pilates|yoga|gym/i, term: '运动', group: 'scene' },
  // 光线与色彩
  { re: /日落|夕阳|黄昏|余晖|golden\s*hour|sunset/i, term: '日落逆光', group: 'light' },
  { re: /逆光|轮廓光|发丝光|backlight|rim\s*light/i, term: '逆光', group: 'light' },
  { re: /自然光|日光|斜阳|阳光|树影|斑驳|sunlight|natural\s*light|dappled/i, term: '自然光', group: 'light' },
  { re: /蓝调|暮色|夜晚|夜景|霓虹|夜色|blue\s*hour|night|neon/i, term: '夜景氛围', group: 'light' },
  { re: /直闪|闪光灯|ccd|flash/i, term: '闪光灯CCD', group: 'light' },
  { re: /阴天|漫射|柔光|overcast|soft\s*diffused/i, term: '柔光', group: 'light' },
  { re: /暖调|暖黄|琥珀|焦糖|warm\s*tone|amber/i, term: '暖调', group: 'light' },
  { re: /冷调|清冷|灰蓝|低饱和|cool\s*tone|muted|desaturated/i, term: '清冷色调', group: 'light' },
  // 摄影介质与情绪
  { re: /胶片|颗粒|复古|柯达|富士|film|analog|grain|vintage|retro/i, term: '胶片', group: 'vibe' },
  { re: /港风|王家卫|霓虹港风/i, term: '港风', group: 'vibe' },
  { re: /法式|慵懒|french/i, term: '法式', group: 'vibe' },
  { re: /日系|清新|通透|japanese/i, term: '日系', group: 'vibe' },
  { re: /松弛|随手|抓拍|自然|生活感|candid|relaxed|effortless/i, term: '松弛抓拍', group: 'vibe' },
  { re: /侧颜|回眸|低头|安静|profile|looking\s*back/i, term: '氛围感', group: 'vibe' },
];

const DNA_STOP_PHRASES_RE =
  /^(?:画面|照片|背景|人物|整体|质感|光影|光线|色调|镜头|机位|采用|使用|带有|呈现|没有|明显|自然|真实|拍摄|风格|效果|状态|感觉|环境|空间|主体)$/;

/**
 * 从 4 维摄影基因中提炼干净简洁的中文高审美摄影搜索词（如 `女生 咖啡馆 窗边 自然光 胶片人像 实拍`）。
 */
export function deriveChinesePhotoQueryFromDna(
  dna: PhotoReferenceDna | null | undefined,
  personaProfile: PersonaFeedProfile
): string {
  const fallbackQuery =
    personaProfile.personalizedChannel.topics[0]?.query || personaProfile.subjectQualifier;
  if (!dna) return fallbackQuery;

  const combined = [
    dna.environmentTexture,
    dna.lightingAndColor,
    dna.poseAndMood,
    dna.cameraAndLens,
  ]
    .filter(Boolean)
    .join(' ');

  if (!combined.trim()) return fallbackQuery;

  const sceneTerms: string[] = [];
  const lightTerms: string[] = [];
  const vibeTerms: string[] = [];
  const seen = new Set<string>();

  for (const rule of DNA_VISUAL_KEYWORD_RULES) {
    if (!rule.re.test(combined)) continue;
    if (seen.has(rule.term)) continue;
    seen.add(rule.term);
    if (rule.group === 'scene' && sceneTerms.length < 2) {
      sceneTerms.push(rule.term);
    } else if (rule.group === 'light' && lightTerms.length < 2) {
      lightTerms.push(rule.term);
    } else if (rule.group === 'vibe' && vibeTerms.length < 1) {
      vibeTerms.push(rule.term);
    }
  }

  let picked = [...sceneTerms, ...lightTerms, ...vibeTerms];

  // 若规则词较少，从中文 DNA 片段提取高信息量短词补充
  if (picked.length < 2) {
    const rawPieces = [dna.environmentTexture, dna.lightingAndColor, dna.poseAndMood]
      .filter(Boolean)
      .join(' ')
      .split(/[，,、。；;·/|()（）\s]+/)
      .map((s) => s.replace(/[^\u4e00-\u9fa5]/g, '').trim())
      .filter((s) => s.length >= 2 && s.length <= 5 && !DNA_STOP_PHRASES_RE.test(s));

    for (const piece of rawPieces) {
      if (picked.length >= 3) break;
      if (seen.has(piece) || NON_REAL_PHOTO_TITLE_RE.test(piece)) continue;
      seen.add(piece);
      picked.push(piece);
    }
  }

  if (picked.length === 0) return fallbackQuery;

  const hasFilmTerm = picked.some((t) => t.includes('胶片'));
  const filteredPicked = hasFilmTerm ? picked.filter((t) => t !== '胶片') : picked;
  const suffix = hasFilmTerm ? '胶片人像 实拍' : '人像 实拍';

  const parts = [personaProfile.genderPrefix, ...filteredPicked.slice(0, 4), suffix].filter(Boolean);
  return dedupeSpaceWords(parts.join(' '));
}

function unwrapProxyImageUrl(rawUrl: string): string {
  const clean = (rawUrl || '').trim();
  if (!clean.startsWith('/api/photo-feed/proxy-image?')) return clean;
  try {
    const parsed = new URL(clean, 'http://localhost');
    const inner = parsed.searchParams.get('url');
    return inner && /^https?:\/\//i.test(inner) ? inner : clean;
  } catch {
    return clean;
  }
}

export interface SimilarPhotoByImageDeps extends RealPhotoFeedDeps {
  extractReferenceDnaFn?: typeof extractReferencePhotoDna;
  importFromUrlFn?: typeof importReferenceImageFromUrl;
  searchFeedFn?: typeof searchRealPhotoFeed;
  settingsOverride?: ProviderSettings;
}

/**
 * 以图反搜全网同类真拍（0 生图额度消耗）：
 * - 支持 /media/、/lookbook/、data:image/ 或外部 http(s) 图片 URL；
 * - 外部 URL 走 SSRF 安全 importReferenceImageFromUrl；
 * - 调用 extractReferencePhotoDna 拆解 4 维摄影基因，模型不可用时优雅降级到人设默认高审美词；
 * - 推导干净简洁的中文高审美摄影词并召回同氛围高清真人实拍图流。
 */
export async function findSimilarRealPhotosByImage(
  input: {
    imageUrl: string;
    fallbackImageUrl?: string;
    persona?: PersonaEntity | null;
    limit?: number;
  },
  deps: SimilarPhotoByImageDeps = {}
): Promise<SimilarPhotoFeedResult> {
  const rawImageUrl = unwrapProxyImageUrl(input.imageUrl || '');
  if (!rawImageUrl) {
    throw new Error('请提供要反搜同类的参考图地址');
  }
  const rawFallbackUrl = input.fallbackImageUrl ? unwrapProxyImageUrl(input.fallbackImageUrl) : '';

  const limit = Math.max(1, Math.min(48, Math.round(Number(input.limit) || 24)));
  const personaProfile = buildPersonaFeedProfile(input.persona, deps.channelsDir);

  let analyzableUrl = rawImageUrl;
  if (/^https?:\/\//i.test(rawImageUrl)) {
    const importFn = deps.importFromUrlFn || importReferenceImageFromUrl;
    try {
      const imported = await importFn({
        url: rawImageUrl,
        fallbackUrls:
          rawFallbackUrl && rawFallbackUrl !== rawImageUrl ? [rawFallbackUrl] : undefined,
        saveToCollection: false,
        sourceType: 'web',
      });
      analyzableUrl = imported.imageUrl;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/安全拦截|无效的图片链接|非安全协议/.test(msg)) {
        throw err;
      }
      analyzableUrl = '';
    }
  }

  let dna: PhotoReferenceDna | null = null;
  if (analyzableUrl) {
    const extractFn = deps.extractReferenceDnaFn || extractReferencePhotoDna;
    const settings = deps.settingsOverride || getEffectiveSettings();
    try {
      dna = await extractFn({
        imageUrl: analyzableUrl,
        settings,
      });
    } catch {
      dna = null;
    }
  }

  const derivedQuery = deriveChinesePhotoQueryFromDna(dna, personaProfile);
  const dnaSummary = formatReferenceDnaSummary(dna);

  const searchFn = deps.searchFeedFn || searchRealPhotoFeed;
  const feedRes = await searchFn(
    {
      persona: input.persona,
      query: derivedQuery,
      page: 1,
      limit,
    },
    deps
  );

  return {
    items: feedRes.items,
    derivedQuery,
    dnaSummary,
    source: feedRes.source,
  };
}

// ==================== 今日灵感精选 3 卡（按人设 + 日期当日内存缓存） ====================

const DAILY_PICK_TAGLINES = [
  '一套今日穿搭，拍出从午后到傍晚的连贯生活切片',
  '高成片率真实自然光，换脸即出松弛感大片',
  '原相机呼吸感抓拍，最契合人设的今日出片灵感',
];

const dailyPhotoPicksCache = new Map<string, { date: string; picks: DailyPhotoPickCard[] }>();

export function clearDailyPhotoPicksCache(): void {
  dailyPhotoPicksCache.clear();
}

function formatDateKey(nowDate?: Date | string): string {
  if (typeof nowDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(nowDate.trim())) {
    return nowDate.trim();
  }
  const d = nowDate instanceof Date ? nowDate : new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function stableHashInt(seed: string): number {
  const hex = crypto.createHash('sha256').update(seed).digest('hex').slice(0, 8);
  return parseInt(hex, 16) >>> 0;
}

export interface DailyPhotoPicksDeps extends RealPhotoFeedDeps {
  searchFeedFn?: typeof searchRealPhotoFeed;
  nowDate?: Date | string;
}

/**
 * 今日懒人灵感 3 卡：
 * - 按人设专属推荐频道与当天日期（YYYY-MM-DD）稳定选出 3 个差异化高审美真实人像主题；
 * - 并行拉取各主题 Top 1 高清真人封面图，带按 `personaId + YYYY-MM-DD` 的当日内存缓存；
 * - 任一主题搜图失败时自动降级到本地 Lookbook 兜底，永远保证稳定产出 3 张卡片。
 */
export async function getDailyPhotoPicksForPersona(
  persona?: PersonaEntity | null,
  deps: DailyPhotoPicksDeps = {}
): Promise<{ date: string; picks: DailyPhotoPickCard[] }> {
  const dateKey = formatDateKey(deps.nowDate);
  const personaKey = persona?.id || 'guest';
  const cacheKey = `${personaKey}::${dateKey}`;

  if (!deps.bypassCache) {
    const cached = dailyPhotoPicksCache.get(cacheKey);
    if (cached) {
      return {
        date: cached.date,
        picks: cached.picks.map((p) => ({ ...p })),
      };
    }
  }

  const personaProfile = buildPersonaFeedProfile(persona, deps.channelsDir);
  const candidatePool: PhotoChannelTopic[] = [...personaProfile.personalizedChannel.topics];

  if (candidatePool.length < 3) {
    const channels = loadPhotoChannels(deps.channelsDir);
    const seenLabels = new Set(candidatePool.map((t) => t.label));
    for (const ch of channels) {
      for (const tp of ch.topics) {
        if (seenLabels.has(tp.label)) continue;
        seenLabels.add(tp.label);
        candidatePool.push({
          ...tp,
          query: pickTopicQueryForGender(tp, personaProfile.gender),
        });
        if (candidatePool.length >= 6) break;
      }
      if (candidatePool.length >= 6) break;
    }
  }

  const offset =
    candidatePool.length > 0 ? stableHashInt(`${personaKey}::${dateKey}`) % candidatePool.length : 0;
  const selectedTopics: PhotoChannelTopic[] = [];
  const usedLabels = new Set<string>();

  for (let i = 0; i < candidatePool.length && selectedTopics.length < 3; i += 1) {
    const idx = (offset + i * 2) % candidatePool.length;
    const tp = candidatePool[idx];
    if (!tp || usedLabels.has(tp.label)) continue;
    usedLabels.add(tp.label);
    selectedTopics.push(tp);
  }
  for (let i = 0; i < candidatePool.length && selectedTopics.length < 3; i += 1) {
    const tp = candidatePool[i];
    if (!tp || usedLabels.has(tp.label)) continue;
    usedLabels.add(tp.label);
    selectedTopics.push(tp);
  }

  // 极端空目录保底
  while (selectedTopics.length < 3) {
    const n = selectedTopics.length + 1;
    selectedTopics.push({
      id: `daily-fallback-${n}`,
      label: n === 1 ? '午后咖啡窗边' : n === 2 ? '街角胶片漫步' : '日落自然光人像',
      query: personaProfile.subjectQualifier,
    });
  }

  const fallbackLookbook = loadPhotoLookbookItems(deps.lookbookDir);
  const searchFn = deps.searchFeedFn || searchRealPhotoFeed;

  const picks = await Promise.all(
    selectedTopics.slice(0, 3).map(async (topic, idx): Promise<DailyPhotoPickCard> => {
      let previewUrl = '';
      let sourceUrl = '';
      try {
        const res = await searchFn(
          {
            persona,
            query: topic.query,
            page: 1,
            limit: 4,
          },
          deps
        );
        const top = res.items?.[0];
        if (top && top.previewUrl && top.sourceUrl) {
          previewUrl = top.previewUrl;
          sourceUrl = top.sourceUrl;
        }
      } catch {
        // graceful fallback below
      }

      if (!previewUrl || !sourceUrl) {
        const lb = fallbackLookbook[idx % Math.max(1, fallbackLookbook.length)];
        previewUrl = lb?.imageUrl || '/lookbook/cafe-window.jpg';
        sourceUrl = lb?.imageUrl || '/lookbook/cafe-window.jpg';
      }

      const isStoryline = idx === 0;
      const recommendedShots: 2 | 4 | 6 = 4;
      const title = topic.label;
      const tagline = DAILY_PICK_TAGLINES[idx] || DAILY_PICK_TAGLINES[1]!;

      return {
        id: `daily-${dateKey}-${idx + 1}-${topic.id}`,
        title,
        tagline,
        topicLabel: topic.label,
        query: topic.query,
        previewUrl,
        sourceUrl,
        recommendedShots,
        storylineMode: isStoryline,
      };
    })
  );

  const result = { date: dateKey, picks };
  if (!deps.bypassCache) {
    // 清理过期日期，保持缓存轻盈
    if (dailyPhotoPicksCache.size > 64) {
      const oldestKey = dailyPhotoPicksCache.keys().next().value;
      if (oldestKey !== undefined) dailyPhotoPicksCache.delete(oldestKey);
    }
    dailyPhotoPicksCache.set(cacheKey, result);
  }

  return {
    date: result.date,
    picks: result.picks.map((p) => ({ ...p })),
  };
}
