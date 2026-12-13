import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { YOLIOKU_CATALOG_PATH, YOLIOKU_MEDIA_DIR } from '../server/paths.js';
import type { CharacterRefinePart, YoliokuCatalogItem } from '../server/types.js';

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

interface AssetBucket {
  part: CharacterRefinePart;
  idPrefix: string;
  filePrefix: string;
  categoryLabel: string;
  titlePrefix: string;
  tags: string[];
  targetCount: number;
  maxPagesPerQuery: number;
  queries: string[];
  promptHintBuilder: (title: string) => string;
}

const ASSET_BUCKETS: AssetBucket[] = [
  // ==================== 1. 原生真人人脸（每类 ~100 张） ====================
  {
    part: 'face',
    idPrefix: 'native-face-',
    filePrefix: 'face-native-',
    categoryLabel: '东亚女',
    titlePrefix: '东亚女原生脸',
    tags: ['原生真人', '东亚', '女'],
    targetCount: 105,
    maxPagesPerQuery: 3,
    queries: [
      'asian female model polaroid digitals closeup models.com',
      'korean actress profile headshot studio neutral background',
      'chinese actress casting headshot portrait natural',
      'japanese female model polaroid closeup portrait',
      'east asian woman model agency digitals natural face',
      'chinese female model polaroid closeup clean background',
      'korean female model digitals portrait natural makeup',
      'asian actress natural portrait closeup studio light',
    ],
    promptHintBuilder: (t) =>
      `参考所附真实人像（${t}）的自然面部五官比例、原生骨相轮廓与真实皮肤质感`,
  },
  {
    part: 'face',
    idPrefix: 'native-face-',
    filePrefix: 'face-native-',
    categoryLabel: '东亚男',
    titlePrefix: '东亚男原生脸',
    tags: ['原生真人', '东亚', '男'],
    targetCount: 105,
    maxPagesPerQuery: 3,
    queries: [
      'asian male model polaroid digitals closeup models.com',
      'korean actor profile headshot studio portrait',
      'chinese male actor casting headshot natural light',
      'japanese male model digitals closeup portrait',
      'east asian male model agency polaroid face closeup',
      'korean male model digitals studio portrait',
      'chinese male model polaroid portrait clean background',
      'asian actor natural studio headshot closeup face',
    ],
    promptHintBuilder: (t) =>
      `参考所附真实人像（${t}）的自然面部五官比例、原生骨相轮廓与真实皮肤质感`,
  },
  {
    part: 'face',
    idPrefix: 'native-face-',
    filePrefix: 'face-native-',
    categoryLabel: '欧美女',
    titlePrefix: '欧美女原生脸',
    tags: ['原生真人', '欧美', '女'],
    targetCount: 105,
    maxPagesPerQuery: 3,
    queries: [
      'female model polaroid digitals closeup face models.com',
      'ford models female polaroid portrait headshot',
      'img models female digitals closeup face',
      'elite model female polaroid natural face portrait',
      'actress casting headshot closeup natural studio',
      'european female model digitals portrait closeup',
      'french female model polaroid natural light headshot',
      'next management female model digitals closeup',
    ],
    promptHintBuilder: (t) =>
      `参考所附真实人像（${t}）的自然面部五官比例、原生骨相轮廓与真实皮肤质感`,
  },
  {
    part: 'face',
    idPrefix: 'native-face-',
    filePrefix: 'face-native-',
    categoryLabel: '欧美男',
    titlePrefix: '欧美男原生脸',
    tags: ['原生真人', '欧美', '男'],
    targetCount: 105,
    maxPagesPerQuery: 3,
    queries: [
      'male model polaroid digitals closeup face models.com',
      'img models male polaroid portrait headshot',
      'ford models male digitals closeup face',
      'male actor casting headshot closeup studio',
      'next management male model polaroid headshot',
      'european male model digitals closeup portrait',
      'british actor headshot natural studio portrait',
      'elite models male polaroid closeup face',
    ],
    promptHintBuilder: (t) =>
      `参考所附真实人像（${t}）的自然面部五官比例、原生骨相轮廓与真实皮肤质感`,
  },
  {
    part: 'face',
    idPrefix: 'native-face-',
    filePrefix: 'face-native-',
    categoryLabel: '熟龄',
    titlePrefix: '熟龄原生脸',
    tags: ['原生真人', '熟龄', '角色脸'],
    targetCount: 100,
    maxPagesPerQuery: 3,
    queries: [
      'older mature actor casting headshot portrait studio',
      'silver hair mature female model polaroid digitals',
      'middle aged actor headshot natural light closeup',
      'senior female model models.com polaroid portrait',
      'distinguished older man studio headshot closeup',
      'mature actress casting headshot natural studio',
      'mature asian actor portrait headshot studio',
      'older male model agency polaroid digitals face',
    ],
    promptHintBuilder: (t) =>
      `参考所附真实人像（${t}）的自然面部五官比例、真实年龄感骨相与皮肤纹理`,
  },

  // ==================== 2. 真实发型库（4大类，每类 ~65 张，共 ~260 张） ====================
  {
    part: 'hair',
    idPrefix: 'curated-hair-',
    filePrefix: 'hair-pin-',
    categoryLabel: '女长发',
    titlePrefix: '女长发参考',
    tags: ['发型', '女长发', '真人实拍'],
    targetCount: 65,
    maxPagesPerQuery: 3,
    queries: [
      'korean layered long hair female portrait salon photo',
      'french wave long brunette hair woman portrait photography',
      'sleek straight black long hair asian woman portrait',
      'curtain bangs long wavy hair female model photo',
      'butterfly haircut long hair salon real portrait',
    ],
    promptHintBuilder: (t) =>
      `严格保持人物面部五官与当前衣服不变，将发型替换为参考图「${t}」的发丝层次、刘海走向与发色质感`,
  },
  {
    part: 'hair',
    idPrefix: 'curated-hair-',
    filePrefix: 'hair-pin-',
    categoryLabel: '女短发/盘发',
    titlePrefix: '短发盘发参考',
    tags: ['发型', '短发', '盘发'],
    targetCount: 65,
    maxPagesPerQuery: 3,
    queries: [
      'french bob haircut woman portrait photography',
      'sleek low bun updo hairstyle female model portrait',
      'short layered wolf cut asian female hair portrait',
      'pixie short hair woman fashion model portrait',
      'effortless messy low bun editorial hairstyle woman',
    ],
    promptHintBuilder: (t) =>
      `严格保持人物面部五官与当前衣服不变，将发型替换为参考图「${t}」的短发或盘发轮廓与蓬松层次`,
  },
  {
    part: 'hair',
    idPrefix: 'curated-hair-',
    filePrefix: 'hair-pin-',
    categoryLabel: '男发型',
    titlePrefix: '男发型参考',
    tags: ['发型', '男发型', '真人实拍'],
    targetCount: 65,
    maxPagesPerQuery: 3,
    queries: [
      'korean comma hair two block male haircut portrait',
      'slick back gentleman haircut male model portrait',
      'textured crop fringe men haircut barber photography',
      'asian male medium wolf cut hair portrait',
      'modern side part business men hairstyle studio portrait',
    ],
    promptHintBuilder: (t) =>
      `严格保持人物面部五官与当前衣服不变，将发型替换为参考图「${t}」的男士发型轮廓、鬓角修剪与纹理质感`,
  },
  {
    part: 'hair',
    idPrefix: 'curated-hair-',
    filePrefix: 'hair-pin-',
    categoryLabel: '古风/编发',
    titlePrefix: '古风编发参考',
    tags: ['发型', '古风', '编发', '造型发'],
    targetCount: 65,
    maxPagesPerQuery: 3,
    queries: [
      'modern chinese hairpin low bun updo hairstyle portrait',
      'intricate braided updo editorial bridal hairstyle photo',
      'sleek high ponytail fashion runway hairstyle portrait',
      'vintage hollywood waves retro hairstyle female portrait',
      'long fishtail braid hair editorial portrait photo',
    ],
    promptHintBuilder: (t) =>
      `严格保持人物面部五官与当前衣服不变，将发型替换为参考图「${t}」的编发盘发结构与发饰氛围`,
  },

  // ==================== 3. 多风格服装库（5大类，每类 ~65 件，共 ~325 件） ====================
  {
    part: 'outfit',
    idPrefix: 'curated-outfit-',
    filePrefix: 'outfit-pin-',
    categoryLabel: '新中式',
    titlePrefix: '新中式穿搭',
    tags: ['服装', '新中式', '东方美学'],
    targetCount: 65,
    maxPagesPerQuery: 3,
    queries: [
      'modern chinese style fashion lookbook full body outfit',
      'neo chinese silk jacket dress street style fashion',
      'contemporary qipao cheongsam fashion editorial full body',
      'chinese minimalist zen linen fashion lookbook outfit',
      'modern oriental couture runway lookbook outfit',
    ],
    promptHintBuilder: (t) =>
      `严格锁死人物五官骨相与发型不变，将全身上下装穿搭与鞋履替换为参考图「${t}」的新中式服装廓形与面料细节`,
  },
  {
    part: 'outfit',
    idPrefix: 'curated-outfit-',
    filePrefix: 'outfit-pin-',
    categoryLabel: '职场西装',
    titlePrefix: '职场西装穿搭',
    tags: ['服装', '职场', '西装', '老钱风'],
    targetCount: 65,
    maxPagesPerQuery: 3,
    queries: [
      'quiet luxury tailored blazer outfit street style full body',
      'minimalist wool trench coat office chic fashion lookbook',
      'old money tailored suit woman fashion lookbook full body',
      'bespoke dark suit menswear editorial full body lookbook',
      'parisian chic blazer trousers fashion street style full body',
    ],
    promptHintBuilder: (t) =>
      `严格锁死人物五官骨相与发型不变，将全身上下装穿搭与鞋履替换为参考图「${t}」的职场剪裁西装造型`,
  },
  {
    part: 'outfit',
    idPrefix: 'curated-outfit-',
    filePrefix: 'outfit-pin-',
    categoryLabel: '街头潮流',
    titlePrefix: '街头潮流穿搭',
    tags: ['服装', '街头', '潮流', '先锋'],
    targetCount: 65,
    maxPagesPerQuery: 3,
    queries: [
      'seoul streetwear fashion lookbook full body outfit',
      'tokyo street style avant garde fashion full body',
      'clean fit leather jacket denim street fashion full body',
      'dark monochrome avant garde streetwear fashion full body',
      'korean casual oversized jacket street fashion full body',
    ],
    promptHintBuilder: (t) =>
      `严格锁死人物五官骨相与发型不变，将全身上下装穿搭与鞋履替换为参考图「${t}」的街头潮流造型`,
  },
  {
    part: 'outfit',
    idPrefix: 'curated-outfit-',
    filePrefix: 'outfit-pin-',
    categoryLabel: '礼服',
    titlePrefix: '高定礼服穿搭',
    tags: ['服装', '礼服', '晚宴', '高定'],
    targetCount: 65,
    maxPagesPerQuery: 3,
    queries: [
      'haute couture evening gown runway full body fashion',
      'silk satin slip dress red carpet fashion full body',
      'black velvet evening dress couture editorial full body',
      'luxury champagne gown runway lookbook full body',
      'men black tie velvet tuxedo evening suit full body',
    ],
    promptHintBuilder: (t) =>
      `严格锁死人物五官骨相与发型不变，将全身上下装穿搭与鞋履替换为参考图「${t}」的高定礼服造型`,
  },
  {
    part: 'outfit',
    idPrefix: 'curated-outfit-',
    filePrefix: 'outfit-pin-',
    categoryLabel: '男装',
    titlePrefix: '男装造型穿搭',
    tags: ['服装', '男装', '日常造型'],
    targetCount: 65,
    maxPagesPerQuery: 3,
    queries: [
      'korean male model fashion lookbook full body outfit',
      'quiet luxury menswear coat knitwear full body lookbook',
      'italian menswear tailored casual outfit full body',
      'asian men minimalist street fashion full body lookbook',
      'menswear leather jacket trousers editorial full body',
    ],
    promptHintBuilder: (t) =>
      `严格锁死人物五官骨相与发型不变，将全身上下装穿搭与鞋履替换为参考图「${t}」的男装穿搭造型`,
  },
];

// 严格剔除 AI 生成图、插画、拼图、广告、文字海报与图表
const AI_OR_NOISE_RE =
  /\b(?:ai|midjourney|mj|flux|stable\s*diffusion|sdxl|dall-?e|leonardo|krea|prompt|generated|render|3d|cg|cgi|anime|manga|illustration|drawing|sketch|painting|cartoon|avatar|collage|grid|before\s+and\s+after|tutorial|how\s+to|step\s+by\s+step|chart|diagram|poster|magazine\s+cover|vogue\s+cover|logo|infographic|template|moodboard|color\s+palette|flat\s*lay|capsule\s+wardrobe|shopping\s+list|amazon\s+finds|link\s+in\s+bio|coupon|discount|sale|price)\b|人工智能|ai绘画|ai人像|ai美女|ai帅哥|提示词|插画|漫画|手绘|二次元|教程|拼图|合集|海报|文字|模板|модель\s*ии|нейросеть/i;

const FACE_EXTRA_REJECT_RE =
  /\b(?:two\s+people|group|couple|full\s*body|shoes|outfit|back\s+view|quote|text\s+on|wedding|bride\s+and\s+groom)\b/i;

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
  'vogue.com',
  'wwd.com',
  'harpersbazaar.com',
  'elle.com',
  'gq.com',
  'ssense.com',
  'net-a-porter.com',
  'farfetch.com',
];

async function searchPinterestPaged(
  query: string,
  cookie: string,
  maxPages: number
): Promise<PinterestPin[]> {
  const collected: PinterestPin[] = [];
  let bookmark: string | undefined;

  for (let page = 0; page < maxPages; page++) {
    const sourceUrl = `/search/pins/?q=${encodeURIComponent(query)}&rs=typed`;
    const options: Record<string, unknown> = {
      query,
      scope: 'pins',
      page_size: 45,
      rs: 'typed',
    };
    if (bookmark) {
      options.bookmarks = [bookmark];
    }
    const data = JSON.stringify({ options, context: {} });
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
      if (page === 0) {
        throw new Error(`Pinterest search failed (${res.status}) for "${query}"`);
      }
      break;
    }
    const json = (await res.json()) as {
      resource_response?: {
        bookmark?: string;
        data?: { results?: PinterestPin[] };
      };
      resource?: { options?: { bookmarks?: string[] } };
    };
    const results = json?.resource_response?.data?.results || [];
    if (results.length === 0) break;
    collected.push(...results);

    const nextBm = json?.resource_response?.bookmark || json?.resource?.options?.bookmarks?.[0];
    if (!nextBm || nextBm === '-end-' || nextBm === bookmark) break;
    bookmark = nextBm;
    await new Promise((r) => setTimeout(r, 220));
  }

  return collected;
}

function scorePinForPart(
  pin: PinterestPin,
  part: CharacterRefinePart
): { ok: boolean; score: number; imageUrl: string } {
  if (!pin?.id) return { ok: false, score: 0, imageUrl: '' };
  if (pin.is_ai_generated || pin.ai_generated || pin.is_promoted || pin.is_video || pin.videos) {
    return { ok: false, score: 0, imageUrl: '' };
  }

  const text = `${pin.grid_title || ''} ${pin.title || ''} ${pin.description || ''} ${pin.auto_alt_text || ''}`;
  if (AI_OR_NOISE_RE.test(text)) {
    return { ok: false, score: 0, imageUrl: '' };
  }
  if (part === 'face' && FACE_EXTRA_REJECT_RE.test(text)) {
    return { ok: false, score: 0, imageUrl: '' };
  }
  if (part === 'hair' && /\b(?:shampoo|wig\s+shop|extensions\s+store|salon\s+price)\b/i.test(text)) {
    return { ok: false, score: 0, imageUrl: '' };
  }

  const img = pin.images?.['736x'] || pin.images?.orig || pin.images?.['474x'];
  const orig = pin.images?.orig || img;
  if (!img?.url || !orig?.url) return { ok: false, score: 0, imageUrl: '' };

  const w = orig.width || img.width || 0;
  const h = orig.height || img.height || 0;
  if (w < 380 || h < 460) return { ok: false, score: 0, imageUrl: '' };

  const ratio = w / h;
  if (part === 'face' && (ratio < 0.56 || ratio > 1.08)) return { ok: false, score: 0, imageUrl: '' };
  if (part === 'hair' && (ratio < 0.52 || ratio > 1.08)) return { ok: false, score: 0, imageUrl: '' };
  if (part === 'outfit' && (ratio < 0.45 || ratio > 0.96)) return { ok: false, score: 0, imageUrl: '' };

  let score = 10;
  const domain = (pin.domain || '').toLowerCase();
  if (PREFERRED_REAL_DOMAINS.some((d) => domain.includes(d))) score += 26;

  if (part === 'face') {
    if (/polaroid|digital|headshot|casting|profile/i.test(text)) score += 16;
    if (/close[\s-]?up|portrait|face/i.test(text)) score += 8;
    if (ratio >= 0.65 && ratio <= 0.85) score += 6;
  } else if (part === 'hair') {
    if (/haircut|hairstyle|bangs|bob|bun|braid|waves|updo|salon|barber/i.test(text)) score += 14;
    if (/portrait|model|editorial/i.test(text)) score += 6;
  } else if (part === 'outfit') {
    if (/lookbook|street\s*style|runway|editorial|couture|menswear|outfit/i.test(text)) score += 14;
    if (ratio >= 0.54 && ratio <= 0.8) score += 6;
  }

  if (w >= 700) score += 5;
  return { ok: true, score, imageUrl: orig.url };
}

async function downloadAndNormalizeAsset(
  remoteUrl: string,
  pinId: string,
  filePrefix: string
): Promise<{ localUrl: string; filename: string } | null> {
  await fsp.mkdir(YOLIOKU_MEDIA_DIR, { recursive: true });
  const hash = crypto.createHash('sha1').update(`pin-${pinId}`).digest('hex').slice(0, 14);
  const filename = `${filePrefix}${hash}.webp`;
  const diskPath = path.join(YOLIOKU_MEDIA_DIR, filename);
  const localUrl = `/yolioku-media/${filename}`;

  if (fs.existsSync(diskPath) && fs.statSync(diskPath).size > 8_000) {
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
    if (rawBuf.length < 14_000) return null;

    const outBuf = await sharp(rawBuf)
      .rotate()
      .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 88 })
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

  // 保留原有 1472 条基础造型库素材，重建 Pinterest 精选采集层避免重复叠加
  const preservedItems = existingFile.items.filter(
    (it) =>
      !it.id.startsWith('native-face-') &&
      !it.id.startsWith('curated-hair-') &&
      !it.id.startsWith('curated-outfit-')
  );

  const seenPinIds = new Set<string>();
  const seenUrls = new Set<string>();
  const collectedFaces: YoliokuCatalogItem[] = [];
  const collectedHair: YoliokuCatalogItem[] = [];
  const collectedOutfits: YoliokuCatalogItem[] = [];

  for (const bucket of ASSET_BUCKETS) {
    const candidates: Array<{ pin: PinterestPin; score: number; imageUrl: string }> = [];
    for (const q of bucket.queries) {
      if (candidates.length >= bucket.targetCount * 2.2) break;
      try {
        const pins = await searchPinterestPaged(q, cookie, bucket.maxPagesPerQuery);
        for (const pin of pins) {
          if (!pin.id || seenPinIds.has(pin.id)) continue;
          const judged = scorePinForPart(pin, bucket.part);
          if (!judged.ok || seenUrls.has(judged.imageUrl)) continue;
          seenPinIds.add(pin.id);
          seenUrls.add(judged.imageUrl);
          candidates.push({ pin, score: judged.score, imageUrl: judged.imageUrl });
        }
        await new Promise((r) => setTimeout(r, 260));
      } catch (err) {
        console.warn(`[warn] query "${q}" failed:`, err instanceof Error ? err.message : err);
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    // 多取 15% 作为下载失败兜底
    const pool = candidates.slice(0, Math.ceil(bucket.targetCount * 1.18));
    let okCount = 0;

    for (let i = 0; i < pool.length && okCount < bucket.targetCount; i += 8) {
      const slice = pool.slice(i, i + 8);
      const saved = await Promise.all(
        slice.map(async (c) => {
          const dl = await downloadAndNormalizeAsset(c.imageUrl, c.pin.id!, bucket.filePrefix);
          return dl ? { pin: c.pin, dl } : null;
        })
      );

      for (const hit of saved) {
        if (!hit || okCount >= bucket.targetCount) continue;
        okCount += 1;
        const title = `${bucket.titlePrefix} #${okCount}`;
        const item: YoliokuCatalogItem = {
          id: `${bucket.idPrefix}${hit.pin.id}`,
          sourceId: hit.pin.id,
          part: bucket.part,
          title,
          categoryLabel: bucket.categoryLabel,
          rawCategory: bucket.categoryLabel,
          tags: [...bucket.tags],
          thumbUrl: hit.dl.localUrl,
          fullImageUrl: hit.dl.localUrl,
          promptHint: bucket.promptHintBuilder(title),
          source: 'yolioku-local',
        };
        if (bucket.part === 'face') collectedFaces.push(item);
        else if (bucket.part === 'hair') collectedHair.push(item);
        else collectedOutfits.push(item);
      }
    }

    console.log(
      `[bucket] ${bucket.part}/${bucket.categoryLabel}: ${okCount}/${bucket.targetCount} (candidates: ${candidates.length})`
    );
  }

  // 新采集的高质量原生人脸、发型、多风格服装排在前列，保留所有原有基础素材
  const finalItems = [...collectedFaces, ...collectedHair, ...collectedOutfits, ...preservedItems];
  existingFile.items = finalItems;
  existingFile.meta = {
    ...existingFile.meta,
    nativeFaceCount: collectedFaces.length,
    curatedHairCount: collectedHair.length,
    curatedOutfitCount: collectedOutfits.length,
    materialCount: finalItems.length,
    remoteTotal: finalItems.length,
    lastSyncedAt: new Date().toISOString(),
  };

  const tmp = `${YOLIOKU_CATALOG_PATH}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(existingFile, null, 2), 'utf8');
  fs.renameSync(tmp, YOLIOKU_CATALOG_PATH);

  console.log(
    `DONE! Faces: +${collectedFaces.length}, Hair: +${collectedHair.length}, Outfits: +${collectedOutfits.length}. Total vault items: ${finalItems.length}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
