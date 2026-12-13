import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { YOLIOKU_CATALOG_PATH, YOLIOKU_DIR, YOLIOKU_MEDIA_DIR } from '../server/paths.js';
import type { YoliokuCatalogItem } from '../server/types.js';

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

const RAW_FACE_BACKUP_DIR = path.join(YOLIOKU_DIR, 'raw-sources', 'faces');
const SWIFT_SRC = path.resolve(process.cwd(), 'scripts', 'detect-faces.swift');
const SWIFT_BIN = path.join(YOLIOKU_DIR, 'raw-sources', 'detect-faces-bin');

async function main() {
  await fsp.mkdir(RAW_FACE_BACKUP_DIR, { recursive: true });

  if (!fs.existsSync(SWIFT_BIN)) {
    console.log('[vision] Compiling Apple Vision face detector...');
    execFileSync('swiftc', ['-O', SWIFT_SRC, '-o', SWIFT_BIN], { stdio: 'inherit' });
  }

  const catalog = JSON.parse(fs.readFileSync(YOLIOKU_CATALOG_PATH, 'utf8')) as {
    version: number;
    meta: Record<string, unknown>;
    items: YoliokuCatalogItem[];
  };

  const nativeFaces = catalog.items.filter((i) => i.id.startsWith('native-face-'));
  console.log(`[vision] Scanning ${nativeFaces.length} native face portraits...`);

  // Convert webp -> temporary PNG for NSImage/Vision (or pass directly if supported; macOS 15 supports webp in NSImage, let's verify via backup PNG/webp!)
  const sourcePaths: Array<{ item: YoliokuCatalogItem; mediaPath: string; rawPath: string; pngProbe: string }> = [];
  const probeDir = path.join(YOLIOKU_DIR, 'raw-sources', 'probe-png');
  await fsp.mkdir(probeDir, { recursive: true });

  for (let i = 0; i < nativeFaces.length; i += 12) {
    const slice = nativeFaces.slice(i, i + 12);
    await Promise.all(
      slice.map(async (item) => {
        const rel = (item.fullImageUrl || item.thumbUrl || '').replace(/^\/yolioku-media\//, '');
        if (!rel) return;
        const mediaPath = path.join(YOLIOKU_MEDIA_DIR, rel);
        if (!fs.existsSync(mediaPath)) return;
        const rawPath = path.join(RAW_FACE_BACKUP_DIR, rel);
        if (!fs.existsSync(rawPath)) {
          await fsp.copyFile(mediaPath, rawPath);
        }
        const pngProbe = path.join(probeDir, `${item.id}.jpg`);
        if (!fs.existsSync(pngProbe)) {
          await sharp(rawPath).jpeg({ quality: 88 }).toFile(pngProbe);
        }
        sourcePaths.push({ item, mediaPath, rawPath, pngProbe });
      })
    );
  }

  const manifestPath = path.join(YOLIOKU_DIR, 'raw-sources', 'face-probe-list.json');
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(sourcePaths.map((s) => s.pngProbe)),
    'utf8'
  );

  const stdout = execFileSync(SWIFT_BIN, [manifestPath], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });

  const resultMap = new Map<string, FaceDetectRow>();
  for (const line of stdout.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try {
      const row = JSON.parse(t) as FaceDetectRow;
      resultMap.set(row.file, row);
    } catch {
      // ignore
    }
  }

  const keptIds = new Set<string>();
  let croppedCount = 0;
  let droppedZeroFace = 0;
  let droppedMultiFace = 0;
  let droppedTooSmall = 0;

  for (let i = 0; i < sourcePaths.length; i += 10) {
    const slice = sourcePaths.slice(i, i + 10);
    await Promise.all(
      slice.map(async ({ item, mediaPath, rawPath, pngProbe }) => {
        const det = resultMap.get(pngProbe);
        if (!det || det.faces <= 0) {
          droppedZeroFace += 1;
          return;
        }
        if (det.faces > 1) {
          droppedMultiFace += 1;
          return;
        }

        const imgW = det.imgW;
        const imgH = det.imgH;
        const faceX = det.x * imgW;
        const faceY = det.y * imgH;
        const faceW = det.w * imgW;
        const faceH = det.h * imgH;

        if (faceW < 95 || faceH < 95) {
          droppedTooSmall += 1;
          return;
        }

        // 纯头+脸 3:4 紧致特写裁切：
        // 头顶留足发顶余量（0.76 * faceH），下巴下方只留颈部锁骨极窄余量（0.48 * faceH），彻底去除多余衣身背景
        const desiredH = faceH * (1 + 0.76 + 0.48); // 2.24 * faceH
        const desiredW = desiredH * 0.75; // 3:4 portrait

        const cx = faceX + faceW / 2;
        const topTarget = faceY - faceH * 0.76;

        // 限制裁切框在原图范围内并尽量保持 3:4
        let cropW = Math.min(desiredW, imgW);
        let cropH = Math.min(desiredH, imgH);
        // 统一收束到 3:4 比例
        if (cropW / cropH > 0.75) {
          cropW = cropH * 0.75;
        } else {
          cropH = cropW / 0.75;
        }

        // 确保整张脸仍在裁切框内
        if (cropW < faceW * 1.25 || cropH < faceH * 1.4) {
          cropW = Math.min(imgW, Math.max(cropW, faceW * 1.45));
          cropH = Math.min(imgH, cropW / 0.75);
        }

        let left = Math.round(cx - cropW / 2);
        let top = Math.round(topTarget);
        const wInt = Math.max(1, Math.min(imgW, Math.round(cropW)));
        const hInt = Math.max(1, Math.min(imgH, Math.round(cropH)));

        if (left < 0) left = 0;
        if (left + wInt > imgW) left = Math.max(0, imgW - wInt);
        if (top < 0) top = 0;
        if (top + hInt > imgH) top = Math.max(0, imgH - hInt);

        const outBuf = await sharp(rawPath)
          .extract({ left, top, width: wInt, height: hInt })
          .resize({ width: 768, height: 1024, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 90 })
          .toBuffer();

        await fsp.writeFile(mediaPath, outBuf);
        keptIds.add(item.id);
        croppedCount += 1;
      })
    );
  }

  // 清理探测临时 jpg
  await fsp.rm(probeDir, { recursive: true, force: true });

  // 更新 catalog：
  // 1) face 类仅保留通过单人脸检测并裁切为纯头+脸的 native-face-*（彻底移除全身三视图 yolioku-char-* 与杂乱背景 yolioku-idol-*）
  const nextItems = catalog.items.filter((it) => {
    if (it.part === 'face') {
      return keptIds.has(it.id);
    }
    return true;
  });

  const byFaceCat: Record<string, number> = {};
  for (const it of nextItems) {
    if (it.part === 'face') {
      byFaceCat[it.categoryLabel] = (byFaceCat[it.categoryLabel] || 0) + 1;
    }
  }

  catalog.items = nextItems;
  catalog.meta = {
    ...catalog.meta,
    nativeFaceCount: keptIds.size,
    materialCount: nextItems.length,
    remoteTotal: nextItems.length,
    lastSyncedAt: new Date().toISOString(),
  };

  const tmp = `${YOLIOKU_CATALOG_PATH}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(catalog, null, 2), 'utf8');
  fs.renameSync(tmp, YOLIOKU_CATALOG_PATH);

  console.log(
    `[vision] DONE! Cropped pure head+face: ${croppedCount} | dropped: zeroFace=${droppedZeroFace}, multiFace=${droppedMultiFace}, tooSmall=${droppedTooSmall}`
  );
  console.log('[vision] Pure head+face counts by category:', byFaceCat);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
