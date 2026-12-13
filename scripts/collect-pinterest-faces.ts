import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { YOLIOKU_CATALOG_PATH, YOLIOKU_MEDIA_DIR } from '../server/paths.js';
import type { YoliokuCatalogItem } from '../server/types.js';

interface PinterestPin {
  id?: string;
  title?: string;
  grid_title?: string;
  description?: string;
  auto_alt_text?: string;
  domain?: string;
  is_ai_generated?: boolean;
  ai_generated?: boolean;
  is_promoted?: boolean;
  is_video?: boolean;
  videos?: unknown;
  images?: {
    orig?: { url?: string; width?: number; height?: number };
    '736x'?: { url?: string; width?: number; height?: number };
    '474x'?: { url?: string; width?: number; height?: number };
  };
}

interface SearchBucket {
  categoryLabel: string;
  tags: string[];
  targetCount: number;
  queries: string[];
}

const SEARCH_BUCKETS: SearchBucket[] = [
  {
    categoryLabel: '东亚女',
    tags: ['原生真人', '东亚', '女'],
    targetCount: 36,
    queries: [
      'asian female model polaroid digitals closeup models.com',
      'korean actress profile headshot studio neutral background',
      'chinese actress casting headshot portrait natural',
      'japanese female model polaroid closeup portrait',
    ],
  },
  {
    categoryLabel: '东亚男',
    tags: ['原生真人', '东亚', '男'],
    targetCount: 30,
    queries: [
      'asian male model polaroid digitals closeup models.com',
      'korean actor profile headshot studio portrait',
      'chinese male actor casting headshot natural light',
      'japanese male model digitals closeup portrait',
    ],
  },
  {
    categoryLabel: '欧美女',
    tags: ['原生真人', '欧美', '女'],
    targetCount: 28,
    queries: [
      'female model polaroid digitals closeup face models.com',
      'ford models female polaroid portrait headshot',
      'actress casting headshot closeup natural studio',
    ],
  },
  {
    categoryLabel: '欧美男',
    tags: ['原生真人', '欧美', '男'],
    targetCount: 24,
    queries: [
      'male model polaroid digitals closeup face models.com',
      'img models male polaroid portrait headshot',
      'male actor casting headshot closeup studio',
    ],
  },
  {
    categoryLabel: '熟龄',
    tags: ['原生真人', '熟龄', '角色脸'],
    targetCount: 16,
    queries: [
      'older mature actor casting headshot portrait studio',
      'silver hair mature female model polaroid digitals',
      'middle aged actor headshot natural light closeup',
    ],
  },
];

// 严格剔除 AI 生成图、插画、拼图、广告与非单人近景
const AI_OR_NOISE_RE =
  /\b(?:ai|midjourney|mj|flux|stable\s*diffusion|sdxl|dall-?e|leonardo|krea|prompt|generated|render|3d|cg|cgi|anime|manga|illustration|drawing|sketch|painting|cartoon|avatar|collage|grid|before\s+and\s+after|makeup\s+tutorial|hairstyle\s+chart|poster|magazine\s+cover|vogue\s+cover|logo|infographic|template)\b|人工智能|ai绘画|ai人像|ai美女|ai帅哥|提示词|插画|漫画|手绘|二次元|模型|модель\s*ии|ии|нейросеть/i;

const PREFERRED_REAL_DOMAINS = [
  'models.com',
  'imgmodels.com',
  'fordmodels.com',
  'elitemodel',
  'nextmanagement.com',
  'wilhelmina.com',
  'stormmanagement.com',
  'selectmodel.com',
  'thesociety',
  'imdb.com',
  'spotlight.com',
  'backstage.com',
  'unsplash.com',
  'pexels.com',
  'behance.net',
  '500px.com',
];

async function searchPinterest(query: string, cookie: string): Promise<PinterestPin[]> {
  const sourceUrl = `/search/pins/?q=${encodeURIComponent(query)}&rs=typed`;
  const data = JSON.stringify({
    options: { query, scope: 'pins', page_size: 40, rs: 'typed' },
    context: {},
  });
  const url = `https://www.pinterest.com/resource/BaseSearchResource/get/?source_url=${encodeURIComponent(sourceUrl)}&data=${encodeURIComponent(data)}&_=${Date.now()}`;

  const res = await fetch(url, {
    headers: {
      accept: 'application/json, text/javascript, */*, q=0.01',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      cookie,
      referer: 'https://www.pinterest.com/',
      'user-agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36',
      'x-app-version': 'c29197f',
      'x-pinterest-appstate': 'active',
      'x-pinterest-pws-handler': 'www/search/[scope].js',
      'x-pinterest-source-url': sourceUrl,
      'x-requested-with': 'XMLHttpRequest',
    },
  });
  if (!res.ok) {
    throw new Error(`Pinterest search failed (${res.status}) for "${query}"`);
  }
  const json = (await res.json()) as {
    resource_response?: { data?: { results?: PinterestPin[] } };
  };
  return json?.resource_response?.data?.results || [];
}

function scorePinForNativeFace(pin: PinterestPin): { ok: boolean; score: number; imageUrl: string } {
  if (!pin?.id) return { ok: false, score: 0, imageUrl: '' };
  if (pin.is_ai_generated || pin.ai_generated || pin.is_promoted || pin.is_video || pin.videos) {
    return { ok: false, score: 0, imageUrl: '' };
  }

  const text = `${pin.grid_title || ''} ${pin.title || ''} ${pin.description || ''} ${pin.auto_alt_text || ''}`;
  if (AI_OR_NOISE_RE.test(text)) {
    return { ok: false, score: 0, imageUrl: '' };
  }
  // 剔除明显多人/全身/背面/文字图
  if (/\b(?:two\s+people|group|couple|full\s*body|shoes|outfit|back\s+view|quote|text\s+on)\b/i.test(text)) {
    return { ok: false, score: 0, imageUrl: '' };
  }

  const img = pin.images?.['736x'] || pin.images?.orig || pin.images?.['474x'];
  const orig = pin.images?.orig || img;
  if (!img?.url || !orig?.url) return { ok: false, score: 0, imageUrl: '' };

  const w = orig.width || img.width || 0;
  const h = orig.height || img.height || 0;
  if (w < 400 || h < 480) return { ok: false, score: 0, imageUrl: '' };

  // 严格筛选近景人像竖图或方图比例（过滤超长信息图与横幅拼图）
  const ratio = w / h;
  if (ratio < 0.56 || ratio > 1.05) return { ok: false, score: 0, imageUrl: '' };

  let score = 10;
  const domain = (pin.domain || '').toLowerCase();
  if (PREFERRED_REAL_DOMAINS.some((d) => domain.includes(d))) score += 30;
  if (/polaroid|digital|headshot|casting|profile/i.test(text)) score += 15;
  if (/close[\s-]?up|portrait|face/i.test(text)) score += 8;
  if (ratio >= 0.65 && ratio <= 0.85) score += 6; // 3:4 ~ 4:5 肖像黄金比例
  if (w >= 700) score += 5;

  return { ok: true, score, imageUrl: orig.url };
}

async function downloadAndNormalizeFace(
  remoteUrl: string,
  pinId: string
): Promise<{ localUrl: string; filename: string } | null> {
  await fsp.mkdir(YOLIOKU_MEDIA_DIR, { recursive: true });
  const hash = crypto.createHash('sha1').update(`pin-${pinId}`).digest('hex').slice(0, 14);
  const filename = `face-native-${hash}.webp`;
  const diskPath = path.join(YOLIOKU_MEDIA_DIR, filename);
  const localUrl = `/yolioku-media/${filename}`;

  if (fs.existsSync(diskPath)) {
    return { localUrl, filename };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const resp = await fetch(remoteUrl, {
      signal: ctrl.signal,
      headers: {
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/158.0.0.0 Safari/537.36',
        referer: 'https://www.pinterest.com/',
      },
    });
    if (!resp.ok) return null;
    const rawBuf = Buffer.from(await resp.arrayBuffer());
    if (rawBuf.length < 15_000) return null;

    // 统一转为高清 WebP（最长边 1200px，保留完整原图锐度，既能极速浏览也能直接高清送图）
    const outBuf = await sharp(rawBuf)
      .rotate()
      .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 90 })
      .toBuffer();

    await fsp.writeFile(diskPath, outBuf);
    return { localUrl, filename };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const cookie = (process.env.PINTEREST_COOKIE || '').trim();
  if (!cookie) {
    console.error('Missing PINTEREST_COOKIE env var');
    process.exit(1);
  }

  const existingFile = JSON.parse(fs.readFileSync(YOLIOKU_CATALOG_PATH, 'utf8')) as {
    version: number;
    meta: Record<string, unknown>;
    items: YoliokuCatalogItem[];
  };

  // 移除旧的同类采集项以避免重复叠加，保留原有 1472 条服装/发型/肖像
  const preservedItems = existingFile.items.filter((it) => !it.id.startsWith('native-face-'));
  const seenPinIds = new Set<string>();
  const seenUrls = new Set<string>();
  const collectedItems: YoliokuCatalogItem[] = [];

  for (const bucket of SEARCH_BUCKETS) {
    const candidates: Array<{ pin: PinterestPin; score: number; imageUrl: string }> = [];
    for (const q of bucket.queries) {
      try {
        const pins = await searchPinterest(q, cookie);
        for (const pin of pins) {
          if (!pin.id || seenPinIds.has(pin.id)) continue;
          const judged = scorePinForNativeFace(pin);
          if (!judged.ok || seenUrls.has(judged.imageUrl)) continue;
          seenPinIds.add(pin.id);
          seenUrls.add(judged.imageUrl);
          candidates.push({ pin, score: judged.score, imageUrl: judged.imageUrl });
        }
        await new Promise((r) => setTimeout(r, 350));
      } catch (err) {
        console.warn(`[warn] query "${q}" failed:`, err instanceof Error ? err.message : err);
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const chosen = candidates.slice(0, bucket.targetCount);
    let okCount = 0;

    for (let i = 0; i < chosen.length; i += 6) {
      const slice = chosen.slice(i, i + 6);
      const saved = await Promise.all(
        slice.map(async (c, offset) => {
          const dl = await downloadAndNormalizeFace(c.imageUrl, c.pin.id!);
          if (!dl) return null;
          okCount += 1;
          const idxNum = i + offset + 1;
          const item: YoliokuCatalogItem = {
            id: `native-face-${c.pin.id}`,
            sourceId: c.pin.id,
            part: 'face',
            title: `${bucket.categoryLabel}原生脸 #${idxNum}`,
            categoryLabel: bucket.categoryLabel,
            rawCategory: bucket.categoryLabel,
            tags: [...bucket.tags],
            thumbUrl: dl.localUrl,
            fullImageUrl: dl.localUrl,
            promptHint: `参考所附真实人像（${bucket.categoryLabel}原生脸 #${idxNum}）的自然面部五官比例、原生骨相轮廓与真实皮肤质感`,
            source: 'yolioku-local',
          };
          return item;
        })
      );
      for (const it of saved) {
        if (it) collectedItems.push(it);
      }
    }
    console.log(`[bucket] ${bucket.categoryLabel}: ${okCount}/${bucket.targetCount} collected`);
  }

  // 将新采集的原生真人脸排在最前，让换脸/融脸/换头一眼就能挑到高质量原生脸
  const finalItems = [...collectedItems, ...preservedItems];
  existingFile.items = finalItems;
  existingFile.meta = {
    ...existingFile.meta,
    nativeFaceCount: collectedItems.length,
    materialCount: finalItems.length,
    remoteTotal: finalItems.length,
    lastSyncedAt: new Date().toISOString(),
  };

  const tmp = `${YOLIOKU_CATALOG_PATH}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(existingFile, null, 2), 'utf8');
  fs.renameSync(tmp, YOLIOKU_CATALOG_PATH);

  console.log(`DONE! Added ${collectedItems.length} native real faces. Total vault items: ${finalItems.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
