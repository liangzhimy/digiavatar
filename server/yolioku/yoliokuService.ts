import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { YOLIOKU_CATALOG_PATH, YOLIOKU_DIR, YOLIOKU_MEDIA_DIR } from '../paths.js';
import type {
  CharacterRefinePart,
  YoliokuCatalogItem,
  YoliokuSyncMetadata,
} from '../types.js';

const YOLIOKU_ORIGIN = 'https://yolioku.com';
const MAX_CONCURRENT_DOWNLOADS = 12;

interface RawYoliokuVariant {
  name?: string;
  url?: string;
  thumb?: string;
}

interface RawYoliokuMaterial {
  id?: string;
  title?: string;
  category?: string;
  tags?: string[];
  prompt?: string;
  published?: number | boolean;
  heat?: number;
  variants?: RawYoliokuVariant[];
}

interface RawYoliokuIdol {
  id?: string;
  name?: string;
  bio?: string;
  thumb?: string;
  cover?: string;
  tags?: string[];
  gallery?: Array<{ url?: string; thumb?: string; title?: string }>;
  published?: boolean;
}

interface PersistedYoliokuFile {
  version: number;
  meta: YoliokuSyncMetadata;
  items: YoliokuCatalogItem[];
}

const CURATED_PRESET_ITEMS: YoliokuCatalogItem[] = [
  {
    id: 'preset-face-cold-sharp',
    part: 'face',
    title: '冷峻折角雕塑脸（男主高辨识骨相）',
    categoryLabel: '骨相精选·男频',
    tags: ['性别:男', '年龄感:轻熟28岁', '高眉弓', '下颌折角清晰', '冷白皮'],
    promptHint: '脸型骨相采用高眉弓深眼窝、下颌线折角锋利清晰的冷峻雕塑感男性骨相，拒绝网红磨皮圆脸',
    source: 'curated-preset',
  },
  {
    id: 'preset-face-scholar-oval',
    part: 'face',
    title: '温润清隽书卷长圆脸（男副反差骨相）',
    categoryLabel: '骨相精选·男频',
    tags: ['性别:男', '年龄感:青年25岁', '柔和轮廓', '挺拔鼻梁', '书卷气'],
    promptHint: '脸型采用线条温和修长的清隽书卷气轮廓，鼻梁挺直干净，与冷硬霸总脸拉开明显反差',
    source: 'curated-preset',
  },
  {
    id: 'preset-face-classic-oval',
    part: 'face',
    title: '清冷古典鹅蛋脸（女主东方留白）',
    categoryLabel: '骨相精选·女频',
    tags: ['性别:女', '年龄感:青年24岁', '三庭五眼标准', '清冷感', '原生骨相'],
    promptHint: '脸型采用标准三庭五眼清冷古典鹅蛋脸，面部留白舒展高级，真实皮肤肌理，拒绝锥子网红脸',
    source: 'curated-preset',
  },
  {
    id: 'preset-face-cat-heart',
    part: 'face',
    title: '明艳猫系精致瓜子脸（浓颜千金感）',
    categoryLabel: '骨相精选·女频',
    tags: ['性别:女', '年龄感:青年23岁', '高颅顶', '精致小V下巴', '浓颜明艳'],
    promptHint: '脸型采用高颅顶饱满面中的明艳猫系精致瓜子脸，五官立体度高，与淡颜系角色明显区分',
    source: 'curated-preset',
  },
  {
    id: 'preset-face-elder-dignified',
    part: 'face',
    title: '岁月方正沉稳长辈骨相（中老年防嫩化）',
    categoryLabel: '骨相精选·中老年',
    tags: ['年龄感:50~65岁', '自然法令纹', '颧骨真实', '阅历威严'],
    promptHint: '严格呈现55岁以上中老年真实方正骨相、自然眼角纹与法令纹肌理，沉稳有阅历，严禁年轻化磨皮',
    source: 'curated-preset',
  },
  {
    id: 'preset-eyes-phoenix',
    part: 'eyes',
    title: '狭长冷冽瑞凤眼（上位者压迫感）',
    categoryLabel: '眼型神态·男频',
    tags: ['内双窄长', '眼尾微挑', '黑曜石深瞳', '冷冽克制'],
    promptHint: '眼睛改为狭长冷冽的瑞凤眼，内双窄长眼尾微扬，深邃黑曜石瞳孔，眼神克制锋利有压迫感',
    source: 'curated-preset',
  },
  {
    id: 'preset-eyes-peach',
    part: 'eyes',
    title: '含情微挑琥珀桃花眼（故事感女主）',
    categoryLabel: '眼型神态·女频',
    tags: ['扇形双眼皮', '自然卧蚕', '琥珀浅棕瞳', '清亮水光感'],
    promptHint: '眼睛改为含情微挑的琥珀棕桃花眼，扇形双眼皮配自然饱满卧蚕，瞳孔清澈透光极富故事感',
    source: 'curated-preset',
  },
  {
    id: 'preset-eyes-fox',
    part: 'eyes',
    title: '清冷疏离上扬狐狸眼（冷飒复仇风）',
    categoryLabel: '眼型神态·女频',
    tags: ['内眦尖锐', '眼尾上扬', '冷灰棕瞳', '清冷厌世'],
    promptHint: '眼睛改为内眦尖锐、眼尾微微上扬的清冷狐狸眼，冷调深棕瞳色，目光清醒疏离',
    source: 'curated-preset',
  },
  {
    id: 'preset-eyes-almond',
    part: 'eyes',
    title: '澄澈灵动杏仁圆鹿眼（纯真亲和感）',
    categoryLabel: '眼型神态·通用',
    tags: ['圆润杏仁眼', '双层眼神光', '清澈干净', '灵动讨喜'],
    promptHint: '眼睛改为圆润饱满的澄澈杏仁鹿眼，眼白干净、双层清晰眼神光，神态纯粹灵动',
    source: 'curated-preset',
  },
  {
    id: 'preset-eyes-puppy',
    part: 'eyes',
    title: '温和深情微垂狗狗眼（深情守护感）',
    categoryLabel: '眼型神态·男频',
    tags: ['眼尾微垂', '暖棕瞳仁', '温和诚挚'],
    promptHint: '眼睛改为眼尾自然微垂的温和深情眼型，暖棕瞳色目光专注诚挚',
    source: 'curated-preset',
  },
  {
    id: 'preset-hair-slick-ceo',
    part: 'hair',
    title: '精英三七分露额微背头',
    categoryLabel: '发型预设·男主',
    tags: ['性别:男', '露额背头', '商战精英', '利落干净'],
    promptHint: '保持人物五官骨相不变，发型换为利落精英三七分露额微背头，侧边修剪干净，发丝自然有质感',
    source: 'curated-preset',
  },
  {
    id: 'preset-hair-jade-bun',
    part: 'hair',
    title: '新中式清冷白玉簪低盘发',
    categoryLabel: '发型预设·新中式',
    tags: ['性别:女', '低盘发髻', '白玉发簪', '耳畔碎发'],
    promptHint: '保持人物五官骨相不变，发型换为松弛感新中式低盘发髻配素雅白玉簪，耳畔垂落两缕自然碎发',
    source: 'curated-preset',
  },
];

let cachedPersisted: PersistedYoliokuFile | null = null;
let cachedPersistedMtimeMs = 0;
const inflightDownloads = new Map<string, Promise<string>>();

export function normalizeYoliokuAssetPath(raw?: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  let pathname = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname !== 'yolioku.com' && parsed.hostname !== 'www.yolioku.com') {
        return null;
      }
      pathname = parsed.pathname;
    } catch {
      return null;
    }
  }
  if (!pathname.startsWith('/') || pathname.includes('..') || pathname.includes('\\')) {
    return null;
  }
  if (
    !pathname.startsWith('/api/files/') &&
    !pathname.startsWith('/api/original/') &&
    !pathname.startsWith('/materials/') &&
    !pathname.startsWith('/idols/') &&
    !pathname.startsWith('/branding/')
  ) {
    return null;
  }
  if (!/\.(png|jpe?g|webp)(\?|$)/i.test(pathname)) return null;
  return pathname.split('?')[0]!;
}

export function getLocalCacheFilename(safePath: string): {
  filename: string;
  contentType: string;
} {
  const extMatch = safePath.match(/\.(png|jpe?g|webp)$/i);
  const rawExt = (extMatch?.[1] || 'webp').toLowerCase();
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
  const contentType =
    ext === 'png' ? 'image/png' : ext === 'jpg' ? 'image/jpeg' : 'image/webp';
  const hash = crypto.createHash('sha1').update(safePath).digest('hex').slice(0, 16);
  return { filename: `yolioku-${hash}.${ext}`, contentType };
}

export function resolveLocalMediaUrlIfCached(rawPath?: string): string | undefined {
  const safePath = normalizeYoliokuAssetPath(rawPath);
  if (!safePath) return undefined;
  const { filename } = getLocalCacheFilename(safePath);
  const diskPath = path.join(YOLIOKU_MEDIA_DIR, filename);
  if (fs.existsSync(diskPath)) {
    return `/yolioku-media/${filename}`;
  }
  return `/api/yolioku/image?path=${encodeURIComponent(safePath)}`;
}

export async function ensureYoliokuImageCached(
  rawPath: string,
  cookie?: string
): Promise<{ localUrl: string; diskPath: string; contentType: string; buffer: Buffer }> {
  const safePath = normalizeYoliokuAssetPath(rawPath);
  if (!safePath) {
    throw new Error('不支持的有料仓图片路径');
  }
  await fsp.mkdir(YOLIOKU_MEDIA_DIR, { recursive: true });
  const { filename, contentType } = getLocalCacheFilename(safePath);
  const diskPath = path.join(YOLIOKU_MEDIA_DIR, filename);
  const localUrl = `/yolioku-media/${filename}`;

  try {
    const existing = await fsp.readFile(diskPath);
    if (existing.length > 0) {
      return { localUrl, diskPath, contentType, buffer: existing };
    }
  } catch {
    // not cached yet
  }

  let promise = inflightDownloads.get(safePath);
  if (!promise) {
    promise = (async () => {
      const headers: Record<string, string> = {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AvatorPlat/1.0',
        Referer: `${YOLIOKU_ORIGIN}/`,
      };
      const effCookie = (cookie || process.env.YOLIOKU_SESSION_COOKIE || '').trim();
      if (effCookie) headers.Cookie = effCookie;

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30_000);
      try {
        const resp = await fetch(`${YOLIOKU_ORIGIN}${safePath}`, {
          signal: ctrl.signal,
          headers,
        });
        if (!resp.ok) {
          throw new Error(`下载有料仓图片失败 (${resp.status})`);
        }
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.length === 0) throw new Error('图片为空');
        await fsp.writeFile(diskPath, buf);
        return localUrl;
      } finally {
        clearTimeout(timer);
      }
    })().finally(() => {
      inflightDownloads.delete(safePath);
    });
    inflightDownloads.set(safePath, promise);
  }

  await promise;
  const buffer = await fsp.readFile(diskPath);
  return { localUrl, diskPath, contentType, buffer };
}

function mapRawMaterialAndIdolsToItems(params: {
  materials: RawYoliokuMaterial[];
  idols: RawYoliokuIdol[];
}): YoliokuCatalogItem[] {
  const results: YoliokuCatalogItem[] = [];

  for (const idol of params.idols) {
    if (!idol?.id || !idol?.name || idol.published === false) continue;
    const rawThumb = normalizeYoliokuAssetPath(idol.thumb || idol.cover) || undefined;
    const rawFull = normalizeYoliokuAssetPath(idol.cover || idol.thumb) || undefined;
    results.push({
      id: `yolioku-idol-${idol.id}`,
      sourceId: idol.id,
      part: 'face',
      title: `${idol.name}`,
      categoryLabel: '肖像参考',
      rawCategory: '原创肖像',
      tags:
        Array.isArray(idol.tags) && idol.tags.length > 0
          ? idol.tags
          : ['原创肖像', '五官骨相参考'],
      remoteThumbPath: rawThumb,
      remoteFullPath: rawFull,
      thumbUrl: resolveLocalMediaUrlIfCached(rawThumb),
      fullImageUrl: resolveLocalMediaUrlIfCached(rawFull),
      bio: idol.bio || '',
      promptHint: `参考所附人物肖像（${idol.name}）的面部五官比例与骨相气质进行人物生成`,
      source: 'yolioku-local',
    });
  }

  for (const mat of params.materials) {
    if (!mat?.id || !mat?.title || !mat.published) continue;
    const v0 = mat.variants?.[0];
    const rawThumb = normalizeYoliokuAssetPath(v0?.thumb || v0?.url) || undefined;
    const rawFull = normalizeYoliokuAssetPath(v0?.url || v0?.thumb) || undefined;
    const cleanTags = (mat.tags || []).filter(
      (t) => !t.startsWith('批次:') && !t.startsWith('来源:')
    );

    if (mat.category === '发型') {
      results.push({
        id: `yolioku-hair-${mat.id}`,
        sourceId: mat.id,
        part: 'hair',
        title: mat.title,
        categoryLabel: '发型',
        rawCategory: mat.category,
        tags: cleanTags.slice(0, 10),
        remoteThumbPath: rawThumb,
        remoteFullPath: rawFull,
        thumbUrl: resolveLocalMediaUrlIfCached(rawThumb),
        fullImageUrl: resolveLocalMediaUrlIfCached(rawFull),
        heat: mat.heat,
        promptHint: `保持人物面部五官骨相与当前服饰不变，将头发与发型替换为参考图中的「${mat.title}」`,
        source: 'yolioku-local',
      });
    } else if (mat.category === '人物资产') {
      results.push({
        id: `yolioku-char-${mat.id}`,
        sourceId: mat.id,
        part: 'face',
        title: mat.title,
        categoryLabel: '人物参考',
        rawCategory: mat.category,
        tags: cleanTags.slice(0, 10),
        remoteThumbPath: rawThumb,
        remoteFullPath: rawFull,
        thumbUrl: resolveLocalMediaUrlIfCached(rawThumb),
        fullImageUrl: resolveLocalMediaUrlIfCached(rawFull),
        heat: mat.heat,
        promptHint: `参考图中人物「${mat.title}」的面部五官轮廓与角色气质生成`,
        source: 'yolioku-local',
      });
    } else {
      const cleanCat =
        mat.category === '女主穿搭'
          ? '女装'
          : mat.category === '男主穿搭'
            ? '男装'
            : mat.category || '穿搭';
      results.push({
        id: `yolioku-outfit-${mat.id}`,
        sourceId: mat.id,
        part: 'outfit',
        title: mat.title,
        categoryLabel: cleanCat,
        rawCategory: mat.category || '穿搭',
        tags: cleanTags.slice(0, 10),
        remoteThumbPath: rawThumb,
        remoteFullPath: rawFull,
        thumbUrl: resolveLocalMediaUrlIfCached(rawThumb),
        fullImageUrl: resolveLocalMediaUrlIfCached(rawFull),
        heat: mat.heat,
        promptHint: `严格锁死人物面部五官、骨相与发型不变，将全身上下装服饰与鞋履穿搭替换为参考图中的「${mat.title}」`,
        source: 'yolioku-local',
      });
    }
  }

  return results;
}

export function loadPersistedYoliokuCatalog(customPath?: string): PersistedYoliokuFile {
  const target = customPath || YOLIOKU_CATALOG_PATH;
  if (fs.existsSync(target)) {
    try {
      const mtimeMs = fs.statSync(target).mtimeMs;
      if (!customPath && cachedPersisted && mtimeMs === cachedPersistedMtimeMs) {
        return cachedPersisted;
      }
      const parsed = JSON.parse(fs.readFileSync(target, 'utf8')) as PersistedYoliokuFile;
      if (parsed && Array.isArray(parsed.items)) {
        // 刷新本地已缓存图片路径（若新下载了图片则直接走静态 /yolioku-media）
        for (const item of parsed.items) {
          if (item.remoteThumbPath) {
            item.thumbUrl = resolveLocalMediaUrlIfCached(item.remoteThumbPath);
          }
          if (item.remoteFullPath) {
            item.fullImageUrl = resolveLocalMediaUrlIfCached(item.remoteFullPath);
          }
        }
        if (!customPath) {
          cachedPersisted = parsed;
          cachedPersistedMtimeMs = mtimeMs;
        }
        return parsed;
      }
    } catch {
      // ignore corrupted file
    }
  }
  return {
    version: 1,
    meta: {
      syncedMode: 'none',
      materialCount: 0,
      remoteTotal: 0,
      idolCount: 0,
      downloadedImageCount: 0,
      limited: true,
    },
    items: [],
  };
}

export async function savePersistedYoliokuCatalog(
  fileData: PersistedYoliokuFile,
  customPath?: string
): Promise<void> {
  const target = customPath || YOLIOKU_CATALOG_PATH;
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const tmp = `${target}.tmp.${process.pid}.${Date.now()}`;
  await fsp.writeFile(tmp, JSON.stringify(fileData, null, 2), 'utf8');
  await fsp.rename(tmp, target);
  if (!customPath) {
    cachedPersisted = fileData;
    try {
      cachedPersistedMtimeMs = fs.statSync(target).mtimeMs;
    } catch {
      cachedPersistedMtimeMs = Date.now();
    }
  }
}

export async function importRawYoliokuPayload(params: {
  materials: RawYoliokuMaterial[];
  idols: RawYoliokuIdol[];
  remoteTotal?: number;
  limited?: boolean;
  cookie?: string;
  downloadThumbs?: boolean;
  downloadFullImages?: boolean;
  onProgress?: (done: number, total: number) => void;
}): Promise<YoliokuSyncMetadata> {
  await fsp.mkdir(YOLIOKU_DIR, { recursive: true });
  await fsp.mkdir(YOLIOKU_MEDIA_DIR, { recursive: true });

  const items = mapRawMaterialAndIdolsToItems({
    materials: params.materials,
    idols: params.idols,
  });

  const pathsToDownload = new Set<string>();
  if (params.downloadThumbs !== false) {
    for (const it of items) {
      if (it.remoteThumbPath) pathsToDownload.add(it.remoteThumbPath);
    }
  }
  if (params.downloadFullImages) {
    for (const it of items) {
      if (it.remoteFullPath) pathsToDownload.add(it.remoteFullPath);
    }
  }

  const queue = Array.from(pathsToDownload);
  let doneCount = 0;
  let downloadedOk = 0;
  let cursor = 0;

  const workers = Array.from(
    { length: Math.min(MAX_CONCURRENT_DOWNLOADS, Math.max(1, queue.length)) },
    async () => {
      while (cursor < queue.length) {
        const idx = cursor++;
        const p = queue[idx]!;
        try {
          await ensureYoliokuImageCached(p, params.cookie);
          downloadedOk += 1;
        } catch {
          // 单个图片失败不阻塞整体采集
        } finally {
          doneCount += 1;
          params.onProgress?.(doneCount, queue.length);
        }
      }
    }
  );
  await Promise.all(workers);

  // 更新最终本地 URL
  for (const it of items) {
    if (it.remoteThumbPath) {
      it.thumbUrl = resolveLocalMediaUrlIfCached(it.remoteThumbPath);
    }
    if (it.remoteFullPath) {
      it.fullImageUrl = resolveLocalMediaUrlIfCached(it.remoteFullPath);
    }
  }

  const remoteTotal = params.remoteTotal || params.materials.length;
  const limited = Boolean(params.limited);
  const meta: YoliokuSyncMetadata = {
    lastSyncedAt: new Date().toISOString(),
    syncedMode: limited ? 'public' : 'authenticated',
    materialCount: params.materials.length,
    remoteTotal,
    idolCount: params.idols.length,
    downloadedImageCount: downloadedOk,
    limited,
  };

  await savePersistedYoliokuCatalog({
    version: 1,
    meta,
    items,
  });

  return meta;
}

export async function syncYoliokuFromRemote(opts?: {
  cookie?: string;
  downloadThumbs?: boolean;
  downloadFullImages?: boolean;
  onProgress?: (done: number, total: number) => void;
}): Promise<YoliokuSyncMetadata> {
  const cookie = (opts?.cookie || process.env.YOLIOKU_SESSION_COOKIE || '').trim();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AvatorPlat/1.0',
  };
  if (cookie) {
    headers.Cookie = cookie;
  }

  const [matRes, idolRes] = await Promise.all([
    fetch(`${YOLIOKU_ORIGIN}/api/materials`, { headers }),
    fetch(`${YOLIOKU_ORIGIN}/api/idols`, { headers }),
  ]);

  if (!matRes.ok) {
    throw new Error(`请求有料仓素材列表失败 (${matRes.status})`);
  }
  const matJson = (await matRes.json()) as {
    items?: RawYoliokuMaterial[];
    total?: number;
    limited?: boolean;
  };
  const idolJson = idolRes.ok
    ? ((await idolRes.json()) as { items?: RawYoliokuIdol[] })
    : { items: [] };

  return importRawYoliokuPayload({
    materials: matJson.items || [],
    idols: idolJson.items || [],
    remoteTotal: Number(matJson.total) || (matJson.items || []).length,
    limited: Boolean(matJson.limited),
    cookie,
    downloadThumbs: opts?.downloadThumbs ?? true,
    downloadFullImages: opts?.downloadFullImages ?? false,
    onProgress: opts?.onProgress,
  });
}

export interface YoliokuQueryResult {
  items: YoliokuCatalogItem[];
  totalMatched: number;
  counts: {
    all: number;
    face: number;
    hair: number;
    eyes: number;
    outfit: number;
  };
  subCategories: Array<{ label: string; count: number }>;
  topTags: Array<{ tag: string; count: number }>;
  meta: YoliokuSyncMetadata;
}

export function queryYoliokuCatalog(params?: {
  part?: CharacterRefinePart | 'all';
  subCategory?: string;
  tag?: string;
  query?: string;
  favoritesOnly?: boolean;
  favoriteIds?: Set<string>;
  limit?: number;
  offset?: number;
  customCatalogPath?: string;
}): YoliokuQueryResult {
  const persisted = loadPersistedYoliokuCatalog(params?.customCatalogPath);
  const allCombined: YoliokuCatalogItem[] = [...persisted.items, ...CURATED_PRESET_ITEMS];
  const kw = (params?.query || '').trim().toLowerCase();

  const baseMatched = allCombined.filter((item) => {
    if (params?.favoritesOnly && !params.favoriteIds?.has(item.id)) return false;
    if (kw) {
      const hay = `${item.title} ${item.categoryLabel} ${item.tags.join(' ')} ${item.bio || ''}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  const counts = { all: baseMatched.length, face: 0, hair: 0, eyes: 0, outfit: 0 };
  for (const it of baseMatched) {
    if (it.part === 'face' || it.part === 'hair' || it.part === 'eyes' || it.part === 'outfit') {
      counts[it.part] += 1;
    }
  }

  const partMatched =
    params?.part && params.part !== 'all'
      ? baseMatched.filter((it) => it.part === params.part)
      : baseMatched;

  const subCatCounts = new Map<string, number>();
  const tagCounts = new Map<string, number>();
  for (const it of partMatched) {
    subCatCounts.set(it.categoryLabel, (subCatCounts.get(it.categoryLabel) || 0) + 1);
    for (const tg of it.tags) {
      tagCounts.set(tg, (tagCounts.get(tg) || 0) + 1);
    }
  }

  const finalMatched = partMatched.filter((it) => {
    if (params?.subCategory && it.categoryLabel !== params.subCategory) return false;
    if (params?.tag && !it.tags.includes(params.tag)) return false;
    return true;
  });

  const offset = Math.max(0, params?.offset || 0);
  const limit = Math.min(500, Math.max(1, params?.limit || 120));

  return {
    items: finalMatched.slice(offset, offset + limit),
    totalMatched: finalMatched.length,
    counts,
    subCategories: Array.from(subCatCounts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count),
    topTags: Array.from(tagCounts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 24),
    meta: persisted.meta,
  };
}
