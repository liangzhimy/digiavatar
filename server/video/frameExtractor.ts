import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { MEDIA_DIR } from '../paths.js';

const execFileAsync = promisify(execFile);

let cachedFfmpegPath: string | null = null;
let cachedFfprobePath: string | null = null;

async function isExecutable(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function resolveBinary(
  envVar: string,
  names: string[]
): Promise<string | null> {
  const candidates: string[] = [];
  const explicit = (process.env[envVar] || '').trim();
  if (explicit) candidates.push(explicit);
  for (const name of names) {
    candidates.push(`/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`, `/usr/bin/${name}`, name);
  }
  for (const cand of candidates) {
    if (cand.includes('/') && !(await isExecutable(cand))) continue;
    try {
      await execFileAsync(cand, ['-version'], { timeout: 3_000 });
      return cand;
    } catch {
      // try next
    }
  }
  return null;
}

export async function resolveFfmpegBin(): Promise<string> {
  if (cachedFfmpegPath) return cachedFfmpegPath;
  const bin = await resolveBinary('FFMPEG_PATH', ['ffmpeg']);
  if (!bin) {
    throw new Error('当前运行环境未检测到 ffmpeg，无法处理视频帧与合成');
  }
  cachedFfmpegPath = bin;
  return bin;
}

export async function resolveFfprobeBin(): Promise<string | null> {
  if (cachedFfprobePath) return cachedFfprobePath;
  cachedFfprobePath = await resolveBinary('FFPROBE_PATH', ['ffprobe']);
  return cachedFfprobePath;
}

export async function probeDurationSec(localFile: string): Promise<number> {
  const ffprobe = await resolveFfprobeBin();
  if (!ffprobe) return 5;
  try {
    const { stdout } = await execFileAsync(
      ffprobe,
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        localFile,
      ],
      { timeout: 8_000 }
    );
    const parsed = Number(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0.2 ? parsed : 5;
  } catch {
    return 5;
  }
}

export async function extractVideoFrameToMedia(params: {
  videoUrl: string;
  mode: 'first' | 'middle' | 'tail';
}): Promise<{ imageUrl: string; timestampSec: number; durationSec: number }> {
  const rawUrl = (params.videoUrl || '').trim();
  if (!rawUrl) throw new Error('缺少视频地址，无法抽取画面帧');

  let localVideoPath: string;
  let cleanupTemp = false;

  if (rawUrl.startsWith('/media/')) {
    localVideoPath = path.join(MEDIA_DIR, path.basename(rawUrl.split('?')[0]!));
    await fs.access(localVideoPath);
  } else if (/^https?:\/\//i.test(rawUrl)) {
    const resp = await fetch(rawUrl);
    if (!resp.ok) throw new Error(`下载视频失败 (${resp.status})`);
    const buf = Buffer.from(await resp.arrayBuffer());
    localVideoPath = path.join(os.tmpdir(), `musea-vid-${crypto.randomUUID().slice(0, 10)}.mp4`);
    await fs.writeFile(localVideoPath, buf);
    cleanupTemp = true;
  } else {
    throw new Error('不支持的视频地址格式');
  }

  try {
    const ffmpegBin = await resolveFfmpegBin();
    const durationSec = await probeDurationSec(localVideoPath);
    const targetSec =
      params.mode === 'tail'
        ? Math.max(0, Number((durationSec - 0.05).toFixed(2)))
        : params.mode === 'middle'
          ? Math.max(0.05, Number((durationSec * 0.5).toFixed(2)))
          : 0.02;

    await fs.mkdir(MEDIA_DIR, { recursive: true });
    const fileName = `video-${params.mode}-${crypto.randomUUID().slice(0, 10)}.jpg`;
    const outPath = path.join(MEDIA_DIR, fileName);

    await execFileAsync(
      ffmpegBin,
      [
        '-y',
        '-ss',
        String(targetSec),
        '-i',
        localVideoPath,
        '-frames:v',
        '1',
        '-q:v',
        '2',
        outPath,
      ],
      { timeout: 25_000 }
    );

    const st = await fs.stat(outPath).catch(() => null);
    if (!st || st.size < 256) {
      throw new Error('抽取视频帧结果为空');
    }

    return {
      imageUrl: `/media/${fileName}`,
      timestampSec: targetSec,
      durationSec,
    };
  } finally {
    if (cleanupTemp) {
      await fs.unlink(localVideoPath).catch(() => {});
    }
  }
}

export async function extractVideoFrameBuffer(params: {
  videoUrl: string;
  mode: 'first' | 'middle' | 'tail';
}): Promise<{ buffer: Buffer; timestampSec: number; durationSec: number }> {
  const rawUrl = (params.videoUrl || '').trim();
  if (!rawUrl) throw new Error('缺少视频地址，无法抽取画面帧');

  let localVideoPath: string;
  let cleanupVideoTemp = false;

  if (rawUrl.startsWith('/media/')) {
    localVideoPath = path.join(MEDIA_DIR, path.basename(rawUrl.split('?')[0]!));
    await fs.access(localVideoPath);
  } else if (/^https?:\/\//i.test(rawUrl)) {
    const resp = await fetch(rawUrl);
    if (!resp.ok) throw new Error(`下载视频失败 (${resp.status})`);
    const buf = Buffer.from(await resp.arrayBuffer());
    localVideoPath = path.join(os.tmpdir(), `musea-vid-${crypto.randomUUID().slice(0, 10)}.mp4`);
    await fs.writeFile(localVideoPath, buf);
    cleanupVideoTemp = true;
  } else {
    throw new Error('不支持的视频地址格式');
  }

  const outPath = path.join(os.tmpdir(), `musea-qa-${params.mode}-${crypto.randomUUID().slice(0, 10)}.jpg`);
  try {
    const ffmpegBin = await resolveFfmpegBin();
    const durationSec = await probeDurationSec(localVideoPath);
    const targetSec =
      params.mode === 'tail'
        ? Math.max(0, Number((durationSec - 0.05).toFixed(2)))
        : params.mode === 'middle'
          ? Math.max(0.05, Number((durationSec * 0.5).toFixed(2)))
          : 0.02;

    await execFileAsync(
      ffmpegBin,
      [
        '-y',
        '-ss',
        String(targetSec),
        '-i',
        localVideoPath,
        '-frames:v',
        '1',
        '-q:v',
        '2',
        outPath,
      ],
      { timeout: 25_000 }
    );

    const buffer = await fs.readFile(outPath);
    if (buffer.length < 256) {
      throw new Error('抽取视频帧结果为空');
    }
    return { buffer, timestampSec: targetSec, durationSec };
  } finally {
    await fs.unlink(outPath).catch(() => {});
    if (cleanupVideoTemp) {
      await fs.unlink(localVideoPath).catch(() => {});
    }
  }
}
