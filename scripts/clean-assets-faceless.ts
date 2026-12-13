import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { loadEnvFile } from '../server/env.js';
import { YOLIOKU_CATALOG_PATH, YOLIOKU_DIR, YOLIOKU_MEDIA_DIR } from '../server/paths.js';
import type { YoliokuCatalogItem } from '../server/types.js';

loadEnvFile();

const execFileAsync = promisify(execFile);

const STANDARDS_MD_PATH = path.resolve(
  process.cwd(),
  'scripts',
  'prompts',
  'asset-cleaning-standards.md'
);

// 有料仓标杆底图（无五官纯白哑光头模 / 无头亚麻裁缝人台）
const REF_HAIR_FEMALE = path.join(YOLIOKU_MEDIA_DIR, 'yolioku-41920551c27df8c6.webp');
const REF_HAIR_UPDO = path.join(YOLIOKU_MEDIA_DIR, 'yolioku-047d421a95f3eae9.webp');
const REF_OUTFIT_FEMALE = path.join(YOLIOKU_MEDIA_DIR, 'yolioku-6766cd53d9b8724a.webp');
const REF_OUTFIT_MALE = path.join(YOLIOKU_MEDIA_DIR, 'yolioku-0b2a13e5da3d0e04.webp');
const REF_OUTFIT_GOWN = path.join(YOLIOKU_MEDIA_DIR, 'yolioku-64cb45d9c3dc3973.webp');

const RAW_DIR = path.join(YOLIOKU_DIR, 'raw-sources');
const RAW_HAIR_DIR = path.join(RAW_DIR, 'hair');
const RAW_OUTFIT_DIR = path.join(RAW_DIR, 'outfit');
const PILOT_DIR = path.join(RAW_DIR, 'pilot');
const QUEUE_PATH = path.join(RAW_DIR, 'clean-queue.json');
const DONE_PATH = path.join(RAW_DIR, 'clean-done.json');

interface PromptStandards {
  hairFemale: string;
  hairMale: string;
  outfitFemale: string;
  outfitMale: string;
}

function loadPromptStandards(): PromptStandards {
  const md = fs.readFileSync(STANDARDS_MD_PATH, 'utf8');
  const extract = (heading: string) => {
    const re = new RegExp(`## ${heading}[^\\n]*\\n([\\s\\S]*?)(?=\\n## |$)`);
    const m = md.match(re);
    if (!m?.[1]) throw new Error(`Missing section "## ${heading}" in ${STANDARDS_MD_PATH}`);
    return m[1].trim();
  };
  return {
    hairFemale: extract('Hair Female Standard'),
    hairMale: extract('Hair Male Standard'),
    outfitFemale: extract('Outfit Female Standard'),
    outfitMale: extract('Outfit Male Standard'),
  };
}

function resolveItemSpec(
  item: YoliokuCatalogItem,
  standards: PromptStandards
): { styleRefPath: string; prompt: string } {
  if (item.part === 'hair') {
    const isMale = item.categoryLabel === '男发型' || item.tags.includes('男发型');
    const isUpdo =
      item.categoryLabel === '古风/编发' ||
      item.categoryLabel === '女短发/盘发' ||
      item.tags.includes('盘发');
    return {
      styleRefPath: isMale ? REF_HAIR_FEMALE : isUpdo ? REF_HAIR_UPDO : REF_HAIR_FEMALE,
      prompt: isMale ? standards.hairMale : standards.hairFemale,
    };
  }

  const isMaleOutfit = item.categoryLabel === '男装' || item.tags.includes('男装');
  const isGown = item.categoryLabel === '礼服' || item.tags.includes('礼服');
  return {
    styleRefPath: isMaleOutfit
      ? REF_OUTFIT_MALE
      : isGown
        ? REF_OUTFIT_GOWN
        : REF_OUTFIT_FEMALE,
    prompt: isMaleOutfit ? standards.outfitMale : standards.outfitFemale,
  };
}

async function callImageEditViaCurl(params: {
  label: string;
  sourceImagePath: string;
  styleRefPath: string;
  prompt: string;
}): Promise<Buffer> {
  const rawBase = (
    process.env.OPENAI_IMAGE_BASE_URL ||
    process.env.OPENAI_BASE_URL ||
    ''
  ).replace(/\/+$/, '');
  const baseUrl = /\/v1$/i.test(rawBase) ? rawBase : `${rawBase}/v1`;
  const apiKey = (
    process.env.OPENAI_IMAGE_API_KEY ||
    process.env.OPENAI_API_KEY ||
    ''
  ).trim();
  const model = (process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6').trim();

  if (!baseUrl || !apiKey) {
    throw new Error('Missing OPENAI_IMAGE_BASE_URL or OPENAI_IMAGE_API_KEY in .env');
  }

  const tag = `${process.pid}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const tmpDir = os.tmpdir();
  const in1 = path.join(tmpDir, `musea-in1-${tag}.jpg`);
  const in2 = path.join(tmpDir, `musea-in2-${tag}.jpg`);
  const outJson = path.join(tmpDir, `musea-resp-${tag}.json`);

  await Promise.all([
    sharp(params.sourceImagePath)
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
        const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
        const body = fs.existsSync(outJson) ? fs.readFileSync(outJson, 'utf8') : '';

        if (httpCode < 200 || httpCode >= 300) {
          console.warn(
            `[edit] ${params.label} attempt ${attempt} HTTP ${httpCode} (${elapsedSec}s): ${body.slice(0, 180)}`
          );
          if ((httpCode === 429 || httpCode >= 500 || httpCode === 0) && attempt < 3) {
            await new Promise((r) => setTimeout(r, attempt * 4000));
            continue;
          }
          throw new Error(`HTTP ${httpCode}: ${body.slice(0, 220)}`);
        }

        const json = JSON.parse(body) as {
          data?: Array<{ b64_json?: string; url?: string }>;
          error?: { message?: string };
        };
        if (json.error?.message) {
          throw new Error(json.error.message);
        }
        const first = json?.data?.[0];
        let outBuf: Buffer | null = null;
        if (first?.b64_json) {
          outBuf = Buffer.from(first.b64_json, 'base64');
        } else if (first?.url) {
          const dl = await fetch(first.url);
          if (dl.ok) outBuf = Buffer.from(await dl.arrayBuffer());
        }
        if (!outBuf || outBuf.length < 10_000) {
          throw new Error('Empty image buffer returned');
        }

        console.log(`[edit] ${params.label} OK in ${elapsedSec}s`);
        // 保持完整 2:3 影棚构图（不裁切发顶、圆底座或底部鞋履）
        return await sharp(outBuf)
          .rotate()
          .resize({ width: 768, height: 1152, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 90 })
          .toBuffer();
      } catch (err) {
        lastErr = err;
        const rawMsg = err instanceof Error ? err.message : String(err);
        const safeMsg = rawMsg.replace(/Bearer\s+\S+/gi, 'Bearer ***').split('\n').pop() || rawMsg.slice(0, 120);
        console.warn(`[edit] ${params.label} attempt ${attempt} retryable error: ${safeMsg}`);
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, attempt * 4000));
        }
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

const EXTRA_FACE_HAIR_IDS = new Set([
  'yolioku-hair-Ucf8fdbbd0bc94360',
  'yolioku-hair-Ufa15637c12a54b0b',
  'yolioku-hair-Uf673b66d42eb43e6',
]);

function needsStandardization(item: YoliokuCatalogItem): boolean {
  return (
    item.id.startsWith('curated-hair-') ||
    item.id.startsWith('curated-outfit-') ||
    EXTRA_FACE_HAIR_IDS.has(item.id)
  );
}
function toStdFilename(origRel: string): string {
  const clean = origRel.replace(/-std\.webp$/i, '.webp');
  return clean.replace(/\.(webp|png|jpe?g)$/i, '-std.webp');
}

function withStdUrls(item: YoliokuCatalogItem, stdRel: string): YoliokuCatalogItem {
  const stdUrl = `/yolioku-media/${stdRel}`;
  const copy: YoliokuCatalogItem = {
    ...item,
    thumbUrl: stdUrl,
    fullImageUrl: stdUrl,
  };
  delete copy.remoteThumbPath;
  delete copy.remoteFullPath;
  return copy;
}
function readCatalog(): {
  version: number;
  meta: Record<string, unknown>;
  items: YoliokuCatalogItem[];
} {
  return JSON.parse(fs.readFileSync(YOLIOKU_CATALOG_PATH, 'utf8'));
}

function writeCatalogAtomic(data: {
  version: number;
  meta: Record<string, unknown>;
  items: YoliokuCatalogItem[];
}) {
  data.meta = {
    ...data.meta,
    materialCount: data.items.length,
    remoteTotal: data.items.length,
    lastSyncedAt: new Date().toISOString(),
  };
  const tmp = `${YOLIOKU_CATALOG_PATH}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, YOLIOKU_CATALOG_PATH);
}

async function runPilot() {
  await fsp.mkdir(PILOT_DIR, { recursive: true });
  const standards = loadPromptStandards();
  const cat = readCatalog();

  const samples = [
    {
      outName: 'pilot-hair-female-2.webp',
      item: cat.items.find((i) => i.id.startsWith('curated-hair-') && i.categoryLabel === '女长发'),
    },
    {
      outName: 'pilot-hair-male.webp',
      item: cat.items.find((i) => i.id.startsWith('curated-hair-') && i.categoryLabel === '男发型'),
    },
    {
      outName: 'pilot-outfit-female.webp',
      item: cat.items.find((i) => i.id.startsWith('curated-outfit-') && i.categoryLabel === '新中式'),
    },
    {
      outName: 'pilot-outfit-male.webp',
      item: cat.items.find((i) => i.id.startsWith('curated-outfit-') && i.categoryLabel === '男装'),
    },
  ].filter((s): s is { outName: string; item: YoliokuCatalogItem } => Boolean(s.item));

  console.log(`[pilot] Running ${samples.length} Yolioku-standard conversions via curl...`);
  const t0 = Date.now();

  await Promise.all(
    samples.map(async ({ outName, item }) => {
      const rel = (item.fullImageUrl || item.thumbUrl || '').replace(/^\/yolioku-media\//, '');
      const src = path.join(YOLIOKU_MEDIA_DIR, rel);
      const spec = resolveItemSpec(item, standards);
      const out = await callImageEditViaCurl({
        label: `${outName} (${item.title})`,
        sourceImagePath: src,
        styleRefPath: spec.styleRefPath,
        prompt: spec.prompt,
      });
      await fsp.writeFile(path.join(PILOT_DIR, outName), out);
    })
  );

  console.log(`[pilot] ALL ${samples.length} DONE in ${((Date.now() - t0) / 1000).toFixed(1)}s!`);
}

async function runFullBatch(opts: {
  partFilter: 'hair' | 'outfit' | 'all';
  concurrency: number;
  limitPerPart?: number;
}) {
  await Promise.all([
    fsp.mkdir(RAW_HAIR_DIR, { recursive: true }),
    fsp.mkdir(RAW_OUTFIT_DIR, { recursive: true }),
  ]);

  const standards = loadPromptStandards();

  let queueItems: YoliokuCatalogItem[] = [];
  if (fs.existsSync(QUEUE_PATH)) {
    queueItems = JSON.parse(fs.readFileSync(QUEUE_PATH, 'utf8')) as YoliokuCatalogItem[];
  }

  const catalog = readCatalog();
  const queueIds = new Set(queueItems.map((i) => i.id));
  const doneSet = new Set<string>(
    fs.existsSync(DONE_PATH) ? (JSON.parse(fs.readFileSync(DONE_PATH, 'utf8')) as string[]) : []
  );

  let newlyQueued = 0;
  for (const item of catalog.items) {
    if (!needsStandardization(item)) continue;
    if (!queueIds.has(item.id)) {
      queueItems.push(item);
      queueIds.add(item.id);
      newlyQueued += 1;
    }
    const rel = (item.fullImageUrl || item.thumbUrl || '').replace(/^\/yolioku-media\//, '');
    if (!rel) continue;
    const mediaPath = path.join(YOLIOKU_MEDIA_DIR, rel);
    const rawDest = path.join(item.part === 'hair' ? RAW_HAIR_DIR : RAW_OUTFIT_DIR, rel);
    if (fs.existsSync(mediaPath) && !fs.existsSync(rawDest)) {
      await fsp.copyFile(mediaPath, rawDest);
    }
  }
  if (newlyQueued > 0 || !fs.existsSync(QUEUE_PATH)) {
    fs.writeFileSync(QUEUE_PATH, JSON.stringify(queueItems, null, 2), 'utf8');
  }

  // 立即从前台 catalog.json 隐藏尚未完成无人脸标准化的 Pinterest 发型/服装，
  // 让界面此刻起 100% 保持纯无人脸头模/裁缝人台，并随转换进度实时发布！
  const baseItems = catalog.items.filter(
    (it) => !needsStandardization(it) || doneSet.has(it.id)
  );
  if (baseItems.length !== catalog.items.length) {
    catalog.items = baseItems;
    writeCatalogAtomic(catalog);
    console.log(
      `[clean] Hid ${queueItems.length - doneSet.size} uncleaned Pinterest items from live UI; publishing clean Yolioku-standard cards incrementally.`
    );
  }

  const interleaveByCat = (list: YoliokuCatalogItem[], maxCount?: number) => {
    const groups = new Map<string, YoliokuCatalogItem[]>();
    for (const it of list) {
      const arr = groups.get(it.categoryLabel) || [];
      arr.push(it);
      groups.set(it.categoryLabel, arr);
    }
    const out: YoliokuCatalogItem[] = [];
    let added = true;
    while (added) {
      added = false;
      for (const arr of groups.values()) {
        const next = arr.shift();
        if (next) {
          out.push(next);
          added = true;
          if (maxCount && out.length >= maxCount) return out;
        }
      }
    }
    return out;
  };

  const pendingHair = queueItems.filter((i) => i.part === 'hair' && !doneSet.has(i.id));
  const pendingOutfit = queueItems.filter((i) => i.part === 'outfit' && !doneSet.has(i.id));

  const workList: YoliokuCatalogItem[] = [];
  if (opts.partFilter !== 'outfit') {
    workList.push(...interleaveByCat(pendingHair, opts.limitPerPart));
  }
  if (opts.partFilter !== 'hair') {
    workList.push(...interleaveByCat(pendingOutfit, opts.limitPerPart));
  }

  console.log(
    `[clean] Starting batch: ${workList.length} pending items (concurrency=${opts.concurrency}, alreadyDone=${doneSet.size})`
  );
  if (workList.length === 0) return;

  let cursor = 0;
  let completedThisRun = 0;
  let failedThisRun = 0;
  const newlyCleanedBuffer: YoliokuCatalogItem[] = [];

  const flushProgress = () => {
    if (newlyCleanedBuffer.length === 0) return;
    const toPublish = newlyCleanedBuffer.splice(0, newlyCleanedBuffer.length);
    const liveCat = readCatalog();
    const existingIds = new Set(liveCat.items.map((i) => i.id));
    const freshOnes = toPublish.filter((i) => !existingIds.has(i.id));

    const faces = liveCat.items.filter((i) => i.part === 'face');
    const rest = liveCat.items.filter((i) => i.part !== 'face');
    liveCat.items = [...faces, ...freshOnes, ...rest];
    writeCatalogAtomic(liveCat);
    fs.writeFileSync(DONE_PATH, JSON.stringify(Array.from(doneSet), null, 2), 'utf8');
  };

  const workers = Array.from({ length: opts.concurrency }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= workList.length) break;
      const item = workList[idx]!;
      const rel = (item.fullImageUrl || item.thumbUrl || '').replace(/^\/yolioku-media\//, '');
      if (!rel) continue;
      const rawRel = rel.replace(/-std\.webp$/i, '.webp');
      const stdRel = toStdFilename(rawRel);
      const rawSrc = path.join(item.part === 'hair' ? RAW_HAIR_DIR : RAW_OUTFIT_DIR, rawRel);
      const mediaDest = path.join(YOLIOKU_MEDIA_DIR, stdRel);
      if (!fs.existsSync(rawSrc)) continue;

      const spec = resolveItemSpec(item, standards);
      try {
        const outBuf = await callImageEditViaCurl({
          label: `${item.part}/${item.categoryLabel}/${item.title}`,
          sourceImagePath: rawSrc,
          styleRefPath: spec.styleRefPath,
          prompt: spec.prompt,
        });
        await fsp.writeFile(mediaDest, outBuf);
        doneSet.add(item.id);
        newlyCleanedBuffer.push(withStdUrls(item, stdRel));
        completedThisRun += 1;

        if (newlyCleanedBuffer.length >= 4) {
          flushProgress();
        }
        if (completedThisRun % 10 === 0 || completedThisRun === workList.length) {
          console.log(
            `[clean] progress: ${completedThisRun}/${workList.length} ok (failed=${failedThisRun}, totalClean=${doneSet.size})`
          );
        }
      } catch (err) {
        failedThisRun += 1;
        console.warn(
          `[clean] failed ${item.id} (${item.title}):`,
          err instanceof Error ? err.message : err
        );
      }
    }
  });

  await Promise.all(workers);
  flushProgress();
  console.log(
    `[clean] BATCH DONE! completed=${completedThisRun}, failed=${failedThisRun}, totalClean=${doneSet.size}`
  );
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--pilot')) {
    await runPilot();
    return;
  }
  const partArg = args.find((a) => a.startsWith('--part='))?.split('=')[1] as
    | 'hair'
    | 'outfit'
    | 'all'
    | undefined;
  const concArg = Number(args.find((a) => a.startsWith('--concurrency='))?.split('=')[1] || 6);
  const limitArg = Number(args.find((a) => a.startsWith('--limit='))?.split('=')[1] || 0);

  await runFullBatch({
    partFilter: partArg || 'all',
    concurrency: Math.max(1, Math.min(10, concArg)),
    limitPerPart: limitArg > 0 ? limitArg : undefined,
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
