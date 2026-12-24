import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { loadEnvFile } from '../server/env.js';
import { MEDIA_DIR, POSES_PUBLIC_DIR, PROJECT_ROOT } from '../server/paths.js';
import {
  generateImageWithProvider,
  loadImageUrlAsBuffer,
} from '../server/providers/imageProvider.js';
import { loadPoseLibraryItems } from '../server/skills/skillRegistry.js';
import { getEffectiveSettings } from '../server/store.js';
import type { PoseFraming, PoseLibraryItemMetadata } from '../server/types.js';

loadEnvFile();

const SPEC_MD_PATH = path.join(PROJECT_ROOT, 'scripts', 'prompts', 'pose-mannequin-spec.md');
const TARGET_WIDTH = 900;
const TARGET_HEIGHT = 1200;

const FRAMING_DESCRIPTIONS: Record<PoseFraming, string> = {
  'full-body':
    'Full-body head-to-toe shot in a 3:4 vertical frame, full figure visible from top of head to both feet with comfortable white margin on all four sides, eye-level 50mm studio camera.',
  'half-body':
    'Half-body / three-quarter upper-body shot (from mid-thigh or waist up to above the head) in a 3:4 vertical frame, crisp torso, shoulder, and hand articulation, 50mm studio portrait lens.',
  'close-up':
    'Upper-chest and shoulders close-up portrait framing in a 3:4 vertical frame, clear head tilt, collarbone orientation, and hand-near-face geometry, 85mm studio portrait lens.',
};

function readTemplateFromSpec(specPath: string): string {
  const raw = fs.readFileSync(specPath, 'utf8');
  const match = raw.match(/```text\s*([\s\S]*?)```/i) || raw.match(/```\s*([\s\S]*?)```/);
  if (!match || !match[1]?.trim()) {
    throw new Error(`规格文件缺少模板代码块：${specPath}`);
  }
  return match[1].trim();
}

function buildPoseGenerationPrompt(template: string, item: PoseLibraryItemMetadata): string {
  const poseSpec = (item.promptSpec || item.description || item.title).trim();
  const framingSpec = FRAMING_DESCRIPTIONS[item.framing] || FRAMING_DESCRIPTIONS['full-body'];
  return template
    .split('{{POSE_SPEC}}')
    .join(poseSpec)
    .split('{{FRAMING_SPEC}}')
    .join(framingSpec);
}

function resolveTargetOutputPath(item: PoseLibraryItemMetadata): string {
  const rel = item.imageUrl.replace(/^\/poses\//, '').split('?')[0] || `${item.id}-mannequin-front.webp`;
  return path.join(POSES_PUBLIC_DIR, path.basename(rel));
}

function parseCliArgs(argv: string[]) {
  let concurrency = 3;
  let force = false;
  let limit = Infinity;
  let onlyIds: Set<string> | null = null;
  let dryRun = false;

  for (const arg of argv) {
    if (arg === '--force') {
      force = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg.startsWith('--concurrency=')) {
      const n = Number(arg.slice('--concurrency='.length));
      if (Number.isFinite(n) && n >= 1) concurrency = Math.min(6, Math.round(n));
    } else if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice('--limit='.length));
      if (Number.isFinite(n) && n >= 1) limit = Math.round(n);
    } else if (arg.startsWith('--only=')) {
      const ids = arg
        .slice('--only='.length)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (ids.length > 0) onlyIds = new Set(ids);
    }
  }

  return { concurrency, force, limit, onlyIds, dryRun };
}

async function cleanupTempMedia(imageUrl: string): Promise<void> {
  if (!imageUrl.startsWith('/media/')) return;
  const base = path.basename(imageUrl.split('?')[0] || '');
  if (!base) return;
  try {
    await fsp.unlink(path.join(MEDIA_DIR, base));
  } catch {
    // ignore cleanup error
  }
}

async function generateOnePose(params: {
  item: PoseLibraryItemMetadata;
  template: string;
  outPath: string;
  maxRetries?: number;
}): Promise<{ id: string; bytes: number; modelLabel: string }> {
  const { item, template, outPath, maxRetries = 2 } = params;
  const settings = getEffectiveSettings();
  const prompt = buildPoseGenerationPrompt(template, item);

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const generated = await generateImageWithProvider({
        prompt,
        aspectRatio: '3:4',
        quality: 'medium',
        settings,
      });

      const rawBuf = await loadImageUrlAsBuffer(generated.imageUrl);
      await cleanupTempMedia(generated.imageUrl);
      if (!rawBuf || rawBuf.byteLength < 4000) {
        throw new Error(`生成图片字节过小 (${rawBuf?.byteLength || 0}B)`);
      }

      const webpBuf = await sharp(rawBuf)
        .rotate()
        .resize(TARGET_WIDTH, TARGET_HEIGHT, {
          fit: 'contain',
          background: { r: 255, g: 255, b: 255, alpha: 1 },
        })
        .webp({ quality: 86 })
        .toBuffer();

      await fsp.writeFile(outPath, webpBuf);
      return {
        id: item.id,
        bytes: webpBuf.byteLength,
        modelLabel: generated.modelLabel,
      };
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        const waitMs = 2500 * (attempt + 1);
        console.warn(
          `[pose-gen] ${item.id} 第 ${attempt + 1} 次失败，${waitMs}ms 后重试：`,
          err instanceof Error ? err.message : String(err)
        );
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const template = readTemplateFromSpec(SPEC_MD_PATH);
  const allItems = loadPoseLibraryItems();

  if (allItems.length === 0) {
    console.error('[pose-gen] 未在 server/skills/pose-library/ 发现任何姿势卡 .md');
    process.exit(1);
  }

  await fsp.mkdir(POSES_PUBLIC_DIR, { recursive: true });

  const candidates = allItems
    .filter((item) => (!opts.onlyIds ? true : opts.onlyIds.has(item.id)))
    .filter((item) => {
      if (opts.force) return true;
      const outPath = resolveTargetOutputPath(item);
      if (!fs.existsSync(outPath)) return true;
      const st = fs.statSync(outPath);
      return st.size < 4000;
    })
    .slice(0, opts.limit);

  console.log(
    `[pose-gen] 姿势库共 ${allItems.length} 项，本次待生成 ${candidates.length} 项（并发 ${opts.concurrency}，force=${opts.force}）`
  );

  if (opts.dryRun) {
    for (const item of candidates) {
      console.log(` - ${item.id} (${item.category}/${item.framing}) -> ${item.imageUrl}`);
    }
    return;
  }

  if (candidates.length === 0) {
    console.log('[pose-gen] 全部姿势图均已存在，无需重新生成。');
    return;
  }

  let cursor = 0;
  let done = 0;
  const failures: Array<{ id: string; error: string }> = [];

  const workers = Array.from({ length: Math.min(opts.concurrency, candidates.length) }, async () => {
    while (cursor < candidates.length) {
      const idx = cursor++;
      const item = candidates[idx]!;
      const outPath = resolveTargetOutputPath(item);
      const t0 = Date.now();
      try {
        const res = await generateOnePose({ item, template, outPath });
        done += 1;
        const sec = ((Date.now() - t0) / 1000).toFixed(1);
        console.log(
          `[pose-gen] (${done}/${candidates.length}) OK ${res.id} -> ${path.basename(outPath)} (${Math.round(res.bytes / 1024)}KB, ${sec}s, ${res.modelLabel})`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failures.push({ id: item.id, error: msg });
        console.error(`[pose-gen] FAIL ${item.id}: ${msg}`);
      }
    }
  });

  await Promise.all(workers);

  console.log(
    `[pose-gen] 结束：成功 ${done} 项，失败 ${failures.length} 项`
  );
  if (failures.length > 0) {
    console.error('[pose-gen] 失败清单：', failures);
    process.exitCode = 1;
  }
}

void main();
