import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { loadEnvFile } from '../server/env.js';
import { YOLIOKU_CATALOG_PATH, YOLIOKU_DIR, YOLIOKU_MEDIA_DIR } from '../server/paths.js';
import type { CharacterRefinePart, YoliokuCatalogItem } from '../server/types.js';

loadEnvFile();

const execFileAsync = promisify(execFile);

const STANDARDS_MD_PATH = path.resolve(
  process.cwd(),
  'scripts',
  'prompts',
  'asset-cleaning-standards.md'
);
const SWIFT_SRC = path.resolve(process.cwd(), 'scripts', 'detect-faces.swift');
const RAW_DIR = path.join(YOLIOKU_DIR, 'raw-sources');
const SWIFT_BIN = path.join(RAW_DIR, 'detect-faces-bin');

// 有料仓标杆底图（纯白无五官头模 / 无头亚麻裁缝人台）
const REF_HAIR_FEMALE = path.join(YOLIOKU_MEDIA_DIR, 'yolioku-41920551c27df8c6.webp');
const REF_HAIR_UPDO = path.join(YOLIOKU_MEDIA_DIR, 'yolioku-047d421a95f3eae9.webp');
const REF_OUTFIT_FEMALE = path.join(YOLIOKU_MEDIA_DIR, 'yolioku-6766cd53d9b8724a.webp');
const REF_OUTFIT_MALE = path.join(YOLIOKU_MEDIA_DIR, 'yolioku-0b2a13e5da3d0e04.webp');
const REF_OUTFIT_GOWN = path.join(YOLIOKU_MEDIA_DIR, 'yolioku-64cb45d9c3dc3973.webp');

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
  'imdb.com',
  'spotlight.com',
  'backstage.com',
  'unsplash.com',
  'pexels.com',
  'vogue.com',
  'harpersbazaar.com',
  'gq.com',
  'ssense.com',
];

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

interface FaceDetectRow {
  file: string;
  faces: number;
  imgW: number;
  imgH: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

function parseCliArgs() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(`
Musea 增量资产扩充引擎（不覆盖旧库 · 自动去重 · 全流程标准化）

用法:
  PINTEREST_COOKIE="..." pnpm exec tsx scripts/expand-assets.ts \\
    --part=face|hair|outfit \\
    --category="新分类名或已有分类名" \\
    --queries="english query 1,english query 2,english query 3" \\
    --count=30 \\
    [--gender=female|male] \\
    [--style=default|updo|gown] \\
    [--concurrency=6] \\
    [--pages=3]

示例:
  1) 扩充 40 张古风汉服无头人台服装:
     pnpm exec tsx scripts/expand-assets.ts --part=outfit --category="古风汉服" --gender=female --count=40 --queries="hanfu chinese traditional dress full body,tang dynasty hanfu lookbook,ming dynasty mamianqun outfit"

  2) 扩充 30 款赛博机能风男发型（纯白无五官头模）:
     pnpm exec tsx scripts/expand-assets.ts --part=hair --category="男发型" --gender=male --count=30 --queries="korean wolf cut male hair portrait,textured messy fringe men haircut studio"

  3) 扩充 50 张东南亚/混血原生真人脸（自动 Apple Vision 纯头+脸裁切）:
     pnpm exec tsx scripts/expand-assets.ts --part=face --category="混血面孔" --count=50 --queries="eurasian model polaroid digitals closeup models.com,mixed race actress casting headshot studio"
`);
    process.exit(0);
  }

  const getVal = (name: string) =>
    args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) || '';

  const part = getVal('part') as CharacterRefinePart;
  const category = getVal('category').trim();
  const queriesRaw = getVal('queries').trim();
  const count = Math.max(1, Math.min(300, Number(getVal('count') || 20)));
  const gender = (getVal('gender') === 'male' ? 'male' : 'female') as 'female' | 'male';
  const style = (getVal('style') || 'default') as 'default' | 'updo' | 'gown';
  const concurrency = Math.max(1, Math.min(8, Number(getVal('concurrency') || 6)));
  const pages = Math.max(1, Math.min(5, Number(getVal('pages') || 3)));

  if (!['face', 'hair', 'outfit'].includes(part)) {
    throw new Error('缺少有效参数 --part=face|hair|outfit（加 --help 查看示例）');
  }
  if (!category) {
    throw new Error('缺少参数 --category="分类名称"');
  }
  const queries = queriesRaw
    .split(/[,|;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (queries.length === 0) {
    throw new Error('缺少参数 --queries="英文搜索词1,英文搜索词2"');
  }

  return { part, category, queries, count, gender, style, concurrency, pages };
}

function loadPromptStandard(part: 'hair' | 'outfit', gender: 'female' | 'male'): string {
  const md = fs.readFileSync(STANDARDS_MD_PATH, 'utf8');
  const heading =
    part === 'hair'
      ? gender === 'male'
        ? 'Hair Male Standard'
        : 'Hair Female Standard'
      : gender === 'male'
        ? 'Outfit Male Standard'
        : 'Outfit Female Standard';
  const re = new RegExp(`## ${heading}[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`);
  const m = md.match(re);
  if (!m?.[1]) throw new Error(`Missing section "## ${heading}" in ${STANDARDS_MD_PATH}`);
  return m[1].trim();
}

function pickStyleRef(part: 'hair' | 'outfit', gender: 'female' | 'male', style: string): string {
  if (part === 'hair') {
    if (gender === 'male') return REF_HAIR_FEMALE;
    return style === 'updo' ? REF_HAIR_UPDO : REF_HAIR_FEMALE;
  }
  if (gender === 'male') return REF_OUTFIT_MALE;
  return style === 'gown' ? REF_OUTFIT_GOWN : REF_OUTFIT_FEMALE;
}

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
    if (bookmark) options.bookmarks = [bookmark];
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
      if (page === 0) throw new Error(`Pinterest HTTP ${res.status} for "${query}" (请检查 PINTEREST_COOKIE 是否过期)`);
      break;
    }
    const json = (await res.json()) as {
      resource_response?: { bookmark?: string; data?: { results?: PinterestPin[] } };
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

function scorePin(
  pin: PinterestPin,
  part: CharacterRefinePart
): { ok: boolean; score: number; imageUrl: string } {
  if (!pin?.id) return { ok: false, score: 0, imageUrl: '' };
  if (pin.is_ai_generated || pin.ai_generated || pin.is_promoted || pin.is_video || pin.videos) {
    return { ok: false, score: 0, imageUrl: '' };
  }
  const text = `${pin.grid_title || ''} ${pin.title || ''} ${pin.description || ''} ${pin.auto_alt_text || ''}`;
  if (AI_OR_NOISE_RE.test(text)) return { ok: false, score: 0, imageUrl: '' };
  if (part === 'face' && FACE_EXTRA_REJECT_RE.test(text)) return { ok: false, score: 0, imageUrl: '' };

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
  if (w >= 700) score += 5;
  return { ok: true, score, imageUrl: orig.url };
}

async function downloadRawBuffer(url: string): Promise<Buffer | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/158.0.0.0 Safari/537.36',
        referer: 'https://www.pinterest.com/',
      },
    });
    if (!resp.ok) return null;
    const buf = Buffer.from(await resp.arrayBuffer());
    return buf.length >= 14_000 ? buf : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function standardizeWithImageModel(params: {
  label: string;
  rawBuf: Buffer;
  styleRefPath: string;
  prompt: string;
}): Promise<Buffer> {
  const rawBase = (process.env.OPENAI_IMAGE_BASE_URL || process.env.OPENAI_BASE_URL || '').replace(
    /\/+$/,
    ''
  );
  const baseUrl = /\/v1$/i.test(rawBase) ? rawBase : `${rawBase}/v1`;
  const apiKey = (process.env.OPENAI_IMAGE_API_KEY || process.env.OPENAI_API_KEY || '').trim();
  const model = (process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6').trim();
  if (!baseUrl || !apiKey) throw new Error('缺少 OPENAI_IMAGE_BASE_URL / OPENAI_IMAGE_API_KEY');

  const tag = `${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const tmpDir = os.tmpdir();
  const in1 = path.join(tmpDir, `exp-in1-${tag}.jpg`);
  const in2 = path.join(tmpDir, `exp-in2-${tag}.jpg`);
  const outJson = path.join(tmpDir, `exp-resp-${tag}.json`);

  await Promise.all([
    sharp(params.rawBuf)
      .rotate()
      .resize({ width: 768, height: 1024, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toFile(in1),
    sharp(params.styleRefPath)
      .rotate()
      .resize({ width: 768, height: 1024, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toFile(in2),
  ]);

  let lastErr: unknown;
  try {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const t0 = Date.now();
      try {
        const { stdout } = await execFileAsync(
          'curl',
          [
            '--http1.1',
            '-sS',
            '-m',
            '165',
            '-w',
            '%{http_code}',
            '-o',
            outJson,
            '-H',
            `Authorization: Bearer ${apiKey}`,
            '-F',
            `model=${model}`,
            '-F',
            'size=1024x1536',
            '-F',
            'n=1',
            '-F',
            `prompt=${params.prompt}`,
            '-F',
            `image[]=@${in1};type=image/jpeg`,
            '-F',
            `image[]=@${in2};type=image/jpeg`,
            `${baseUrl}/images/edits`,
          ],
          { maxBuffer: 2 * 1024 * 1024 }
        );
        const httpCode = Number(stdout.trim());
        const body = fs.existsSync(outJson) ? fs.readFileSync(outJson, 'utf8') : '';
        if (httpCode < 200 || httpCode >= 300) {
          if ((httpCode === 429 || httpCode >= 500 || httpCode === 0) && attempt < 3) {
            await new Promise((r) => setTimeout(r, attempt * 4000));
            continue;
          }
          throw new Error(`HTTP ${httpCode}: ${body.slice(0, 180)}`);
        }
        const json = JSON.parse(body) as {
          data?: Array<{ b64_json?: string; url?: string }>;
          error?: { message?: string };
        };
        if (json.error?.message) throw new Error(json.error.message);
        const first = json?.data?.[0];
        let outBuf: Buffer | null = null;
        if (first?.b64_json) outBuf = Buffer.from(first.b64_json, 'base64');
        else if (first?.url) {
          const dl = await fetch(first.url);
          if (dl.ok) outBuf = Buffer.from(await dl.arrayBuffer());
        }
        if (!outBuf || outBuf.length < 10_000) throw new Error('Empty output buffer');
        console.log(`[expand] ${params.label} OK in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
        return await sharp(outBuf)
          .rotate()
          .resize({ width: 768, height: 1152, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 90 })
          .toBuffer();
      } catch (err) {
        lastErr = err;
        if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 4000));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  } finally {
    await Promise.all([
      fsp.rm(in1, { force: true }),
      fsp.rm(in2, { force: true }),
      fsp.rm(outJson, { force: true }),
    ]);
  }
}

function appendItemsToCatalogAtomic(newItems: YoliokuCatalogItem[]) {
  if (newItems.length === 0) return;
  const cat = JSON.parse(fs.readFileSync(YOLIOKU_CATALOG_PATH, 'utf8')) as {
    version: number;
    meta: Record<string, unknown>;
    items: YoliokuCatalogItem[];
  };
  const existingIds = new Set(cat.items.map((i) => i.id));
  const unique = newItems.filter((i) => !existingIds.has(i.id));
  if (unique.length === 0) return;

  // 新扩充素材排在前列（人脸排最前，发型/服装紧随人脸之后），刷新前台立即可见
  const faces = cat.items.filter((i) => i.part === 'face');
  const rest = cat.items.filter((i) => i.part !== 'face');
  const newFaces = unique.filter((i) => i.part === 'face');
  const newRest = unique.filter((i) => i.part !== 'face');

  cat.items = [...newFaces, ...faces, ...newRest, ...rest];
  cat.meta = {
    ...cat.meta,
    materialCount: cat.items.length,
    remoteTotal: cat.items.length,
    lastSyncedAt: new Date().toISOString(),
  };

  const tmp = `${YOLIOKU_CATALOG_PATH}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(cat, null, 2), 'utf8');
  fs.renameSync(tmp, YOLIOKU_CATALOG_PATH);
}

async function main() {
  const cfg = parseCliArgs();
  const cookie = (process.env.PINTEREST_COOKIE || '').trim();
  if (!cookie) {
    throw new Error('请设置环境变量 PINTEREST_COOKIE（或在 .env 中配置 PINTEREST_COOKIE）');
  }

  await Promise.all([
    fsp.mkdir(YOLIOKU_MEDIA_DIR, { recursive: true }),
    fsp.mkdir(RAW_DIR, { recursive: true }),
  ]);

  const existingCat = JSON.parse(fs.readFileSync(YOLIOKU_CATALOG_PATH, 'utf8')) as {
    items: YoliokuCatalogItem[];
  };
  const existingSourceIds = new Set(existingCat.items.map((i) => i.sourceId).filter(Boolean));
  const existingCatCount = existingCat.items.filter(
    (i) => i.part === cfg.part && i.categoryLabel === cfg.category
  ).length;

  console.log(
    `[expand] Target: ${cfg.part}/${cfg.category} (+${cfg.count}, existing=${existingCatCount}) | queries=${cfg.queries.length}`
  );

  // 1. Pinterest 分页采集候选（自动跳过库中已有 pinId）
  const seenPinIds = new Set<string>(existingSourceIds as Set<string>);
  const seenUrls = new Set<string>();
  const candidates: Array<{ pin: PinterestPin; score: number; imageUrl: string }> = [];

  for (const q of cfg.queries) {
    if (candidates.length >= cfg.count * 2.5) break;
    try {
      const pins = await searchPinterestPaged(q, cookie, cfg.pages);
      for (const pin of pins) {
        if (!pin.id || seenPinIds.has(pin.id)) continue;
        const judged = scorePin(pin, cfg.part);
        if (!judged.ok || seenUrls.has(judged.imageUrl)) continue;
        seenPinIds.add(pin.id);
        seenUrls.add(judged.imageUrl);
        candidates.push({ pin, score: judged.score, imageUrl: judged.imageUrl });
      }
      await new Promise((r) => setTimeout(r, 250));
    } catch (err) {
      console.warn(`[expand] query "${q}" failed:`, err instanceof Error ? err.message : err);
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  console.log(`[expand] Collected ${candidates.length} fresh deduplicated Pinterest candidates.`);
  if (candidates.length === 0) {
    console.log('[expand] No new candidates found. Try broader English queries or refresh PINTEREST_COOKIE.');
    return;
  }

  // ==================== 路线 A：原生人脸（Apple Vision 纯头+脸 3:4 裁切，零 AI 磨皮） ====================
  if (cfg.part === 'face') {
    if (!fs.existsSync(SWIFT_BIN)) {
      execFileSync('swiftc', ['-O', SWIFT_SRC, '-o', SWIFT_BIN], { stdio: 'inherit' });
    }
    const probeDir = path.join(RAW_DIR, `exp-face-probe-${process.pid}`);
    await fsp.mkdir(probeDir, { recursive: true });

    const pool = candidates.slice(0, Math.ceil(cfg.count * 1.6));
    const downloaded: Array<{ pin: PinterestPin; probeJpg: string; rawBuf: Buffer }> = [];
    for (let i = 0; i < pool.length; i += 8) {
      const slice = pool.slice(i, i + 8);
      const res = await Promise.all(
        slice.map(async (c) => {
          const buf = await downloadRawBuffer(c.imageUrl);
          if (!buf) return null;
          const probeJpg = path.join(probeDir, `${c.pin.id}.jpg`);
          try {
            await sharp(buf).rotate().jpeg({ quality: 88 }).toFile(probeJpg);
            return { pin: c.pin, probeJpg, rawBuf: buf };
          } catch {
            return null;
          }
        })
      );
      for (const r of res) if (r) downloaded.push(r);
    }

    const listPath = path.join(probeDir, 'list.json');
    fs.writeFileSync(listPath, JSON.stringify(downloaded.map((d) => d.probeJpg)), 'utf8');
    const stdout = execFileSync(SWIFT_BIN, [listPath], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    const detMap = new Map<string, FaceDetectRow>();
    for (const line of stdout.split('\n')) {
      if (!line.trim()) continue;
      try {
        const row = JSON.parse(line) as FaceDetectRow;
        detMap.set(row.file, row);
      } catch {
        // ignore
      }
    }

    const added: YoliokuCatalogItem[] = [];
    for (const d of downloaded) {
      if (added.length >= cfg.count) break;
      const det = detMap.get(d.probeJpg);
      if (!det || det.faces !== 1) continue;
      const faceW = det.w * det.imgW;
      const faceH = det.h * det.imgH;
      if (faceW < 95 || faceH < 95) continue;

      const faceX = det.x * det.imgW;
      const faceY = det.y * det.imgH;
      const desiredH = faceH * 2.24;
      const desiredW = desiredH * 0.75;
      const cx = faceX + faceW / 2;
      let cropW = Math.min(desiredW, det.imgW);
      let cropH = Math.min(desiredH, det.imgH);
      if (cropW / cropH > 0.75) cropW = cropH * 0.75;
      else cropH = cropW / 0.75;

      const wInt = Math.max(1, Math.min(det.imgW, Math.round(cropW)));
      const hInt = Math.max(1, Math.min(det.imgH, Math.round(cropH)));
      const left = Math.max(0, Math.min(det.imgW - wInt, Math.round(cx - wInt / 2)));
      const top = Math.max(0, Math.min(det.imgH - hInt, Math.round(faceY - faceH * 0.76)));

      const hash = crypto.createHash('sha1').update(`pin-${d.pin.id}`).digest('hex').slice(0, 14);
      const filename = `face-native-${hash}.webp`;
      const outBuf = await sharp(d.rawBuf)
        .rotate()
        .extract({ left, top, width: wInt, height: hInt })
        .resize({ width: 768, height: 1024, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 90 })
        .toBuffer();
      await fsp.writeFile(path.join(YOLIOKU_MEDIA_DIR, filename), outBuf);

      const idxNum = existingCatCount + added.length + 1;
      const title = `${cfg.category}原生脸 #${idxNum}`;
      added.push({
        id: `native-face-${d.pin.id}`,
        sourceId: d.pin.id,
        part: 'face',
        title,
        categoryLabel: cfg.category,
        rawCategory: cfg.category,
        tags: ['原生真人', cfg.category, cfg.gender === 'male' ? '男' : '女'],
        thumbUrl: `/yolioku-media/${filename}`,
        fullImageUrl: `/yolioku-media/${filename}`,
        promptHint: `参考所附真实人像（${title}）的自然面部五官比例、原生骨相轮廓与真实皮肤质感`,
        source: 'yolioku-local',
      });
    }

    await fsp.rm(probeDir, { recursive: true, force: true });
    appendItemsToCatalogAtomic(added);
    console.log(`[expand] DONE! Appended +${added.length} pure head+face portraits to face/${cfg.category}`);
    return;
  }

  // ==================== 路线 B：发型（无五官纯白头模）/ 服装（无头亚麻人台） ====================
  const prompt = loadPromptStandard(cfg.part as 'hair' | 'outfit', cfg.gender);
  const styleRefPath = pickStyleRef(cfg.part as 'hair' | 'outfit', cfg.gender, cfg.style);
  const pool = candidates.slice(0, Math.ceil(cfg.count * 1.25));

  let cursor = 0;
  let okCount = 0;
  const buffer: YoliokuCatalogItem[] = [];

  const workers = Array.from({ length: cfg.concurrency }, async () => {
    while (okCount < cfg.count) {
      const idx = cursor++;
      if (idx >= pool.length) break;
      const cand = pool[idx]!;
      const rawBuf = await downloadRawBuffer(cand.imageUrl);
      if (!rawBuf) continue;

      const idxNum = existingCatCount + okCount + 1;
      const title = `${cfg.category}${cfg.part === 'hair' ? '发型' : '穿搭'} #${idxNum}`;
      try {
        const stdBuf = await standardizeWithImageModel({
          label: `${cfg.part}/${cfg.category}/${title}`,
          rawBuf,
          styleRefPath,
          prompt,
        });
        if (okCount >= cfg.count) break;
        okCount += 1;
        const hash = crypto.createHash('sha1').update(`pin-${cand.pin.id}`).digest('hex').slice(0, 14);
        const filename = `${cfg.part}-pin-${hash}-std.webp`;
        await fsp.writeFile(path.join(YOLIOKU_MEDIA_DIR, filename), stdBuf);

        buffer.push({
          id: `curated-${cfg.part}-${cand.pin.id}`,
          sourceId: cand.pin.id,
          part: cfg.part,
          title,
          categoryLabel: cfg.category,
          rawCategory: cfg.category,
          tags: [cfg.part === 'hair' ? '发型' : '服装', cfg.category, cfg.gender === 'male' ? '男' : '女'],
          thumbUrl: `/yolioku-media/${filename}`,
          fullImageUrl: `/yolioku-media/${filename}`,
          promptHint:
            cfg.part === 'hair'
              ? `严格保持人物面部五官与当前衣服不变，将发型替换为参考图「${title}」的发丝层次与轮廓`
              : `严格锁死人物五官骨相与发型不变，将全身上下装穿搭与鞋履替换为参考图「${title}」的造型`,
          source: 'yolioku-local',
        });

        if (buffer.length >= 4) {
          appendItemsToCatalogAtomic(buffer.splice(0, buffer.length));
        }
      } catch (err) {
        console.warn(`[expand] skip ${cand.pin.id}:`, err instanceof Error ? err.message : err);
      }
    }
  });

  await Promise.all(workers);
  appendItemsToCatalogAtomic(buffer.splice(0, buffer.length));
  console.log(`[expand] DONE! Appended +${okCount} standardized ${cfg.part} assets to ${cfg.part}/${cfg.category}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
