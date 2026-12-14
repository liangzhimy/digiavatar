import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { MEDIA_DIR } from '../paths.js';
import { mutateStore } from '../store.js';
import type {
  AvatarStageClip,
  AvatarStageEntity,
  AvatarStageExportItem,
} from '../types.js';
import {
  findSceneTransitionPath,
  getAvatarStageById,
} from './avatarStageService.js';
import {
  probeDurationSec,
  resolveFfmpegBin,
  resolveFfprobeBin,
} from './frameExtractor.js';
import { resolveLocalMediaFilePath } from './mediaPipeline.js';

const execFileAsync = promisify(execFile);

export type BuiltinBgmPresetId = 'none' | 'soft_piano' | 'upbeat_live';

export interface StageBgmPresetInfo {
  id: Exclude<BuiltinBgmPresetId, 'none'>;
  title: string;
  description: string;
}

export const BUILTIN_BGM_PRESETS: StageBgmPresetInfo[] = [
  {
    id: 'soft_piano',
    title: '柔和钢琴氛围',
    description: '温暖舒缓的无版权和弦底乐，适合知识干货与情感分享口播',
  },
  {
    id: 'upbeat_live',
    title: '轻快直播节奏',
    description: '轻盈明快的无版权轻律动底乐，适合好物推荐与活力互动带货',
  },
];

let cachedHasSubtitlesFilter: boolean | null = null;

/**
 * 检测当前环境 ffmpeg 是否内置 libass / subtitles 滤镜。
 */
export async function detectFfmpegSubtitlesFilter(ffmpegBin?: string): Promise<boolean> {
  if (cachedHasSubtitlesFilter !== null) return cachedHasSubtitlesFilter;
  try {
    const bin = ffmpegBin || (await resolveFfmpegBin());
    const { stdout } = await execFileAsync(bin, ['-hide_banner', '-filters'], {
      timeout: 8_000,
    });
    const supported = /\bsubtitles\b/.test(stdout);
    cachedHasSubtitlesFilter = supported;
    return supported;
  } catch {
    cachedHasSubtitlesFilter = false;
    return false;
  }
}

/**
 * 格式化标准 SRT 时间戳：HH:MM:SS,mmm
 */
export function formatSrtTimestamp(rawSec: number): string {
  const safeSec = Math.max(0, Number.isFinite(rawSec) ? rawSec : 0);
  const totalMs = Math.round(safeSec * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const remAfterHours = totalMs % 3_600_000;
  const minutes = Math.floor(remAfterHours / 60_000);
  const remAfterMinutes = remAfterHours % 60_000;
  const seconds = Math.floor(remAfterMinutes / 1000);
  const ms = remAfterMinutes % 1000;
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)},${pad3(ms)}`;
}

/**
 * 将一段口播逐字稿按标点自然切分成单屏 <= maxChars（默认 18 字）的短句，避免孤立单字尾行。
 */
export function splitSpeechIntoSubtitleChunks(
  rawText: string,
  maxChars = 18
): string[] {
  const limit = Math.max(6, Math.min(36, Math.floor(maxChars || 18)));
  const cleaned = (rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (!cleaned) return [];

  // 先按自然停顿标点切分，保留有意义的短句
  const rawClauses = cleaned
    .split(/[\n。！？!?；;，,、：:]+/g)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const clause of rawClauses) {
    const chars = Array.from(clause);
    if (chars.length <= limit) {
      chunks.push(clause);
      continue;
    }
    // 均衡拆行，防止出现 18 + 1 这种难看的尾巴
    const lineCount = Math.ceil(chars.length / limit);
    const targetLen = Math.ceil(chars.length / lineCount);
    let cursor = 0;
    while (cursor < chars.length) {
      const remaining = chars.length - cursor;
      if (remaining <= limit) {
        chunks.push(chars.slice(cursor).join('').trim());
        break;
      }
      let cut = Math.min(cursor + targetLen, cursor + limit);
      // 若是英文词组，尽量在空格处断行
      const sliceStr = chars.slice(cursor, cut).join('');
      const lastSpace = sliceStr.lastIndexOf(' ');
      if (lastSpace >= Math.floor(targetLen * 0.55) && /[a-zA-Z]/.test(sliceStr)) {
        cut = cursor + lastSpace;
      }
      const part = chars.slice(cursor, cut).join('').trim();
      if (part) chunks.push(part);
      cursor = cut;
      while (cursor < chars.length && chars[cursor] === ' ') cursor += 1;
    }
  }

  return chunks.filter(Boolean);
}

export interface SubtitleCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

/**
 * 根据节目单各段实际时长与口播文稿，精准累加时间轴生成标准 SRT 字幕内容。
 */
export function buildStageSequenceSrt(
  segments: Array<{ durationSec: number; speechScript?: string }>,
  options?: {
    transitionOverlapSec?: number;
    maxCharsPerLine?: number;
  }
): { srtContent: string; cues: SubtitleCue[]; totalTimelineSec: number } {
  const overlap = Math.max(0, options?.transitionOverlapSec ?? 0);
  const maxChars = options?.maxCharsPerLine ?? 18;

  const cues: SubtitleCue[] = [];
  let cursorSec = 0;
  let cueIndex = 1;

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    const dur = Math.max(0.5, Number(seg.durationSec) || 4);
    const segStart = cursorSec;
    const segEnd = segStart + dur;

    const lines = splitSpeechIntoSubtitleChunks(seg.speechScript || '', maxChars);
    if (lines.length > 0) {
      const padIn = Math.min(0.12, dur * 0.05);
      const padOut = Math.min(0.12, dur * 0.05);
      const usableStart = segStart + padIn;
      const usableDur = Math.max(0.3, dur - padIn - padOut);

      const weights = lines.map((line) => Math.max(2, Array.from(line.replace(/\s+/g, '')).length));
      const totalWeight = weights.reduce((a, b) => a + b, 0);

      let lineCursor = usableStart;
      for (let j = 0; j < lines.length; j++) {
        const isLast = j === lines.length - 1;
        const share = (weights[j]! / totalWeight) * usableDur;
        const start = lineCursor;
        const end = isLast ? Math.min(segEnd - 0.02, usableStart + usableDur) : Math.min(segEnd - 0.04, start + share);
        const safeEnd = Math.max(start + 0.15, end);
        cues.push({
          index: cueIndex++,
          startSec: Number(start.toFixed(3)),
          endSec: Number(safeEnd.toFixed(3)),
          text: lines[j]!,
        });
        lineCursor = safeEnd;
      }
    }

    const effectiveStep = i < segments.length - 1 ? Math.max(0.2, dur - overlap) : dur;
    cursorSec += effectiveStep;
  }

  const srtContent = cues
    .map(
      (c) =>
        `${c.index}\n${formatSrtTimestamp(c.startSec)} --> ${formatSrtTimestamp(c.endSec)}\n${c.text}`
    )
    .join('\n\n')
    .concat(cues.length > 0 ? '\n' : '');

  return {
    srtContent,
    cues,
    totalTimelineSec: Number(cursorSec.toFixed(3)),
  };
}

async function probeVideoMeta(
  localFile: string
): Promise<{ width: number; height: number; fps: number; durationSec: number; hasAudio: boolean }> {
  const ffprobe = await resolveFfprobeBin();
  const durationSec = await probeDurationSec(localFile);
  if (!ffprobe) {
    return { width: 720, height: 1280, fps: 24, durationSec, hasAudio: false };
  }

  let width = 720;
  let height = 1280;
  let fps = 24;
  let hasAudio = false;

  try {
    const { stdout } = await execFileAsync(
      ffprobe,
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height,r_frame_rate',
        '-of',
        'csv=p=0:s=,',
        localFile,
      ],
      { timeout: 6_000 }
    );
    const [wStr, hStr, rateStr] = stdout.trim().split(',');
    width = Number(wStr) || 720;
    height = Number(hStr) || 1280;
    if (rateStr && rateStr.includes('/')) {
      const [num, den] = rateStr.split('/').map(Number);
      if (num && den && den > 0) fps = Math.max(15, Math.min(60, Math.round(num / den)));
    } else if (Number(rateStr)) {
      fps = Math.max(15, Math.min(60, Math.round(Number(rateStr))));
    }
  } catch {
    // fallback defaults
  }

  try {
    const { stdout } = await execFileAsync(
      ffprobe,
      [
        '-v',
        'error',
        '-select_streams',
        'a:0',
        '-show_entries',
        'stream=codec_type',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        localFile,
      ],
      { timeout: 6_000 }
    );
    hasAudio = stdout.trim().includes('audio');
  } catch {
    hasAudio = false;
  }

  return { width, height, fps, durationSec, hasAudio };
}

export function resolveHighestResolution(
  dimsList: Array<{ width: number; height: number }>
): { width: number; height: number; resolutionLabel: string } {
  let bestW = 540;
  let bestH = 960;
  let bestArea = 0;

  for (const d of dimsList) {
    const w = Math.max(2, Math.floor(d.width || 0));
    const h = Math.max(2, Math.floor(d.height || 0));
    const area = w * h;
    if (area > bestArea) {
      bestArea = area;
      bestW = w;
      bestH = h;
    }
  }

  const evenW = bestW % 2 === 0 ? bestW : bestW - 1;
  const evenH = bestH % 2 === 0 ? bestH : bestH - 1;
  const shortSide = Math.min(evenW, evenH);
  const tierTag = shortSide >= 1080 ? '1080P' : shortSide >= 720 ? '720P' : '480P';

  return {
    width: evenW,
    height: evenH,
    resolutionLabel: `${tierTag} (${evenW}×${evenH})`,
  };
}

/**
 * 校验并落盘自定义 BGM 音频文件（支持 MP3 / WAV / M4A）。
 */
const ALLOWED_AUDIO_MIME_TO_EXT: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'm4a',
};

export async function saveAudioDataUrlToMedia(params: {
  dataUrl: string;
  prefix: string;
  fileName?: string;
  maxBytes?: number;
  mediaDir?: string;
}): Promise<{ mediaUrl: string; filePath: string; fileName: string; ext: string; sizeBytes: number }> {
  const raw = (params.dataUrl || '').trim();
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(raw);
  if (!match) {
    throw new Error('请上传有效的 Base64 音频文件（支持 MP3 / WAV / M4A）');
  }
  const mime = match[1]!.toLowerCase().trim();
  const base64Body = match[2]!.replace(/\s+/g, '');

  let ext = ALLOWED_AUDIO_MIME_TO_EXT[mime];
  if (!ext && (mime === 'application/octet-stream' || mime === 'audio/x-mpeg')) {
    const rawExt = path.extname(params.fileName || '').replace(/^\./, '').toLowerCase();
    if (rawExt === 'mp3' || rawExt === 'wav' || rawExt === 'm4a') {
      ext = rawExt;
    }
  }
  if (!ext) {
    throw new Error(`不支持的音频格式（${mime}），仅支持 MP3 / WAV / M4A`);
  }

  const buf = Buffer.from(base64Body, 'base64');
  const maxBytes = params.maxBytes ?? 25 * 1024 * 1024;
  if (buf.length < 64) {
    throw new Error('音频文件内容为空或已损坏');
  }
  if (buf.length > maxBytes) {
    throw new Error(`音频文件过大，请控制在 ${Math.round(maxBytes / (1024 * 1024))}MB 以内`);
  }

  const targetDir = params.mediaDir || MEDIA_DIR;
  await fs.mkdir(targetDir, { recursive: true });
  const savedFileName = `${params.prefix}-${crypto.randomUUID().slice(0, 10)}.${ext}`;
  const filePath = path.join(targetDir, savedFileName);
  await fs.writeFile(filePath, buf);

  const displayName =
    (params.fileName || '').trim().slice(0, 80) || savedFileName;

  return {
    mediaUrl: `/media/${savedFileName}`,
    filePath,
    fileName: displayName,
    ext,
    sizeBytes: buf.length,
  };
}

export async function saveStageBgmUpload(params: {
  dataUrl: string;
  fileName?: string;
  mediaDir?: string;
}): Promise<{ bgmUrl: string; bgmTitle: string; sizeBytes: number }> {
  const saved = await saveAudioDataUrlToMedia({
    dataUrl: params.dataUrl,
    prefix: 'stage-bgm',
    fileName: params.fileName,
    mediaDir: params.mediaDir,
  });
  const title = saved.fileName.replace(/\.(mp3|wav|m4a)$/i, '') || '自定义背景音乐';
  return {
    bgmUrl: saved.mediaUrl,
    bgmTitle: title,
    sizeBytes: saved.sizeBytes,
  };
}

/**
 * 使用本地 ffmpeg 实时合成无版权轻氛围背景底乐（WAV），无需外网下载。
 */
export async function synthesizeBuiltinBgmToFile(params: {
  preset: Exclude<BuiltinBgmPresetId, 'none'>;
  durationSec: number;
  outPath: string;
  ffmpegBin?: string;
}): Promise<string> {
  const ffmpeg = params.ffmpegBin || (await resolveFfmpegBin());
  const dur = Math.max(2, Math.min(300, Number(params.durationSec) || 10));

  // 利用纯数学正弦和弦与柔和包络实时合成无版权氛围音轨
  const expr =
    params.preset === 'upbeat_live'
      ? // 轻快直播节奏：五声音阶明快脉冲 + 轻柔暖底和弦
        '0.22*sin(2*PI*261.63*t)*pow(sin(PI*t*2),2)+0.16*sin(2*PI*329.63*t)*pow(sin(PI*t*2+0.7),2)+0.14*sin(2*PI*392.00*t)*pow(sin(PI*t*1+0.3),2)+0.10*sin(2*PI*523.25*t)*pow(sin(PI*t*4),4)'
      : // 柔和钢琴氛围：Cmaj7 / Am7 缓慢呼吸暖和弦
        '0.26*sin(2*PI*220.00*t)*(0.6+0.4*sin(2*PI*0.18*t))+0.20*sin(2*PI*261.63*t)*(0.55+0.45*sin(2*PI*0.12*t+1.1))+0.16*sin(2*PI*329.63*t)*(0.5+0.5*sin(2*PI*0.15*t+2.2))+0.10*sin(2*PI*392.00*t)*(0.5+0.5*sin(2*PI*0.09*t+0.5))';

  await execFileAsync(
    ffmpeg,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      `aevalsrc='${expr}':s=44100:d=${dur.toFixed(2)}:c=stereo`,
      '-af',
      params.preset === 'upbeat_live'
        ? 'lowpass=f=2400,highpass=f=90,volume=0.85'
        : 'lowpass=f=1400,highpass=f=75,volume=0.8',
      '-c:a',
      'pcm_s16le',
      params.outPath,
    ],
    { timeout: 30_000 }
  );

  return params.outPath;
}

export interface PackagedExportOptions {
  stageId: string;
  clipIds: string[];
  title?: string;
  transitionMode?: 'direct' | 'micro-blend';
  autoInsertBridges?: boolean;
  generateSubtitles?: boolean;
  burnSubtitles?: boolean;
  bgmPreset?: BuiltinBgmPresetId;
  bgmUrl?: string;
  bgmTitle?: string;
  bgmVolume?: number;
  customStorePath?: string;
  mediaDir?: string;
  /** 仅用于测试验证无字幕滤镜时的降级提示路径 */
  forceDisableSubtitlesFilter?: boolean;
}

export interface PackagedExportResult {
  stage: AvatarStageEntity;
  exportItem: AvatarStageExportItem;
  subtitleUrl?: string;
  subtitleCueCount: number;
  hasBurnedSubtitles: boolean;
  subtitleBurnWarning?: string;
  bgmTitle?: string;
  resolutionLabel: string;
  targetWidth: number;
  targetHeight: number;
}

function escapePathForFfmpegSubtitlesFilter(filePath: string): string {
  return filePath
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

/**
 * 离线成片包装管线：
 * 1) 自动跨场景插入桥接转场；
 * 2) 探测全部片段并统一采用最高清晰度输出（避免前段 480p 拉糊后续 720p/1080p）；
 * 3) 按口播稿自动切分 <=18 字短句并精准累加时间轴输出标准 .srt；
 * 4) 可选烧录中文字幕到成片底部安全区（若缺 libass 滤镜则温和降级并带清晰警告）；
 * 5) 可选铺底内置无版权轻音乐或自定义上传 BGM，并使用 sidechaincompress 在口播人声时自动闪避压低底乐。
 */
export async function exportPackagedAvatarStageSequence(
  params: PackagedExportOptions
): Promise<PackagedExportResult> {
  const stage = getAvatarStageById(params.stageId, params.customStorePath);
  if (!stage) throw new Error('主播台不存在');

  const resolvedClips: AvatarStageClip[] = [];
  let cursorSceneId: string | null = null;

  for (const cid of params.clipIds) {
    const clip = stage.clips.find((c) => c.id === cid);
    if (!clip || !clip.videoUrl) continue;

    if (
      params.autoInsertBridges !== false &&
      cursorSceneId &&
      cursorSceneId !== clip.sceneId
    ) {
      const bridges = findSceneTransitionPath(stage, cursorSceneId, clip.sceneId, true);
      if (bridges && bridges.length > 0) {
        resolvedClips.push(...bridges);
      }
    }

    resolvedClips.push(clip);
    cursorSceneId =
      clip.kind === 'scene_transition' && clip.targetSceneId
        ? clip.targetSceneId
        : clip.sceneId;
  }

  if (resolvedClips.length === 0) {
    throw new Error('请至少选择一条已生成视频的片段进行离线成片包装');
  }

  const localFiles: string[] = [];
  for (const c of resolvedClips) {
    const fp = resolveLocalMediaFilePath(c.videoUrl);
    if (!fp) {
      throw new Error(`片段「${c.commandLabel}」缺少有效的本地视频文件`);
    }
    localFiles.push(fp);
  }

  const ffmpeg = await resolveFfmpegBin();
  const metas = await Promise.all(localFiles.map((f) => probeVideoMeta(f)));
  const { width: targetW, height: targetH, resolutionLabel } = resolveHighestResolution(metas);
  const targetFps = 24;

  const mode = params.transitionMode === 'micro-blend' ? 'micro-blend' : 'direct';
  const useMicroBlend =
    mode === 'micro-blend' &&
    localFiles.length > 1 &&
    metas.every((m) => m.durationSec > 0.6);
  const blendSec = 0.12;

  const targetMediaDir = params.mediaDir || MEDIA_DIR;
  await fs.mkdir(targetMediaDir, { recursive: true });

  // 1) 自动生成标准 .srt 字幕文件
  let subtitleUrl: string | undefined;
  let subtitleLocalPath: string | undefined;
  let subtitleCueCount = 0;

  if (params.generateSubtitles !== false) {
    const srtBuilt = buildStageSequenceSrt(
      resolvedClips.map((c, idx) => ({
        durationSec: metas[idx]!.durationSec,
        speechScript: c.speechScript,
      })),
      {
        transitionOverlapSec: useMicroBlend ? blendSec : 0,
        maxCharsPerLine: 18,
      }
    );
    subtitleCueCount = srtBuilt.cues.length;
    if (subtitleCueCount > 0) {
      const srtFileName = `stage-sub-${crypto.randomUUID().slice(0, 10)}.srt`;
      subtitleLocalPath = path.join(targetMediaDir, srtFileName);
      await fs.writeFile(subtitleLocalPath, srtBuilt.srtContent, 'utf8');
      subtitleUrl = `/media/${srtFileName}`;
    }
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'musea-stage-pack-'));
  try {
    // 2) 解析或实时合成 BGM 背景轻音乐
    const totalEstDur =
      metas.reduce((acc, m) => acc + m.durationSec, 0) -
      (useMicroBlend ? blendSec * (localFiles.length - 1) : 0);

    let bgmLocalPath: string | undefined;
    let resolvedBgmTitle: string | undefined;

    if (params.bgmUrl && params.bgmUrl.trim()) {
      const customBgmPath = resolveLocalMediaFilePath(params.bgmUrl.trim());
      if (!customBgmPath) {
        throw new Error('自定义 BGM 音频路径无效，请先通过上传接口保存至本地媒体库');
      }
      await fs.access(customBgmPath);
      bgmLocalPath = customBgmPath;
      resolvedBgmTitle = (params.bgmTitle || '').trim() || '自定义背景音乐';
    } else if (params.bgmPreset && params.bgmPreset !== 'none') {
      const presetInfo = BUILTIN_BGM_PRESETS.find((p) => p.id === params.bgmPreset);
      if (presetInfo) {
        const bgmWavPath = path.join(tmpDir, `bgm-${presetInfo.id}.wav`);
        await synthesizeBuiltinBgmToFile({
          preset: presetInfo.id,
          durationSec: Math.min(30, Math.max(6, Math.ceil(totalEstDur) + 2)),
          outPath: bgmWavPath,
          ffmpegBin: ffmpeg,
        });
        bgmLocalPath = bgmWavPath;
        resolvedBgmTitle = presetInfo.title;
      }
    }

    const bgmVolume = Math.max(
      0.04,
      Math.min(0.75, typeof params.bgmVolume === 'number' && Number.isFinite(params.bgmVolume) ? params.bgmVolume : 0.18)
    );

    // 3) 字幕烧录检测
    let wantBurn = Boolean(params.burnSubtitles) && Boolean(subtitleLocalPath) && subtitleCueCount > 0;
    let subtitleBurnWarning: string | undefined;
    let tempSrtForBurn: string | undefined;

    if (wantBurn) {
      const hasSubFilter = params.forceDisableSubtitlesFilter
        ? false
        : await detectFfmpegSubtitlesFilter(ffmpeg);
      if (!hasSubFilter) {
        wantBurn = false;
        subtitleBurnWarning =
          '当前环境 ffmpeg 未启用 libass/subtitles 滤镜，已跳过硬字幕烧录并保留独立 .srt 字幕文件供下载或剪辑软件导入。';
      } else if (subtitleLocalPath) {
        tempSrtForBurn = path.join(tmpDir, 'subs.srt');
        await fs.copyFile(subtitleLocalPath, tempSrtForBurn);
      }
    }

    const outName = `stage-export-${crypto.randomUUID().slice(0, 10)}.mp4`;
    const outPath = path.join(targetMediaDir, outName);

    const runFfmpegExport = async (applySubBurn: boolean) => {
      const args: string[] = ['-y'];
      for (const f of localFiles) {
        args.push('-i', f);
      }

      const silentIdx = localFiles.length;
      args.push(
        '-f',
        'lavfi',
        '-t',
        String(Math.max(2, totalEstDur + 2).toFixed(2)),
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=44100'
      );

      let bgmIdx: number | null = null;
      if (bgmLocalPath) {
        bgmIdx = silentIdx + 1;
        args.push('-stream_loop', '-1', '-i', bgmLocalPath);
      }

      const filterParts: string[] = [];
      for (let i = 0; i < localFiles.length; i++) {
        const m = metas[i]!;
        filterParts.push(
          `[${i}:v]scale=${targetW}:${targetH}:force_original_aspect_ratio=increase,crop=${targetW}:${targetH},fps=${targetFps},setsar=1,format=yuv420p[v${i}]`
        );
        if (m.hasAudio) {
          filterParts.push(
            `[${i}:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${m.durationSec.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`
          );
        } else {
          filterParts.push(
            `[${silentIdx}:a]atrim=0:${m.durationSec.toFixed(3)},asetpts=PTS-STARTPTS[a${i}]`
          );
        }
      }

      // 视频与人声主轨串联
      if (localFiles.length === 1) {
        filterParts.push(`[v0]null[v_joined]`);
        filterParts.push(`[a0]anull[a_main]`);
      } else if (useMicroBlend) {
        let curV = 'v0';
        let curA = 'a0';
        let offset = Math.max(0.1, metas[0]!.durationSec - blendSec);
        for (let i = 1; i < localFiles.length; i++) {
          const nextV = i === localFiles.length - 1 ? 'v_joined' : `vx${i}`;
          const nextA = i === localFiles.length - 1 ? 'a_main' : `ax${i}`;
          filterParts.push(
            `[${curV}][v${i}]xfade=transition=fade:duration=${blendSec}:offset=${offset.toFixed(3)}[${nextV}]`
          );
          filterParts.push(
            `[${curA}][a${i}]acrossfade=d=${blendSec}:c1=tri:c2=tri[${nextA}]`
          );
          curV = nextV;
          curA = nextA;
          offset = Math.max(0.1, offset + metas[i]!.durationSec - blendSec);
        }
      } else {
        const concatInputs = localFiles.map((_, i) => `[v${i}][a${i}]`).join('');
        filterParts.push(`${concatInputs}concat=n=${localFiles.length}:v=1:a=1[v_joined][a_main]`);
      }

      // 可选烧录字幕到成片底部安全区
      if (applySubBurn && tempSrtForBurn) {
        const escaped = escapePathForFfmpegSubtitlesFilter(tempSrtForBurn);
        const forceStyle =
          'FontSize=14,PrimaryColour=&H00FFFFFF,OutlineColour=&H88000000,BackColour=&H55000000,BorderStyle=3,Outline=1,Shadow=0,MarginV=26,Alignment=2';
        filterParts.push(
          `[v_joined]subtitles='${escaped}':force_style='${forceStyle}',format=yuv420p[vout]`
        );
      } else {
        filterParts.push(`[v_joined]format=yuv420p[vout]`);
      }

      // 可选 BGM 铺底 + 人声侧链自动闪避（Ducking）
      if (bgmIdx !== null) {
        const fadeOutStart = Math.max(0.2, Number((totalEstDur - 0.8).toFixed(3)));
        filterParts.push(`[a_main]asplit=2[a_voice][a_sc]`);
        filterParts.push(
          `[${bgmIdx}:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${Math.max(1, totalEstDur).toFixed(3)},asetpts=PTS-STARTPTS,volume=${bgmVolume.toFixed(3)},afade=t=in:st=0:d=0.35,afade=t=out:st=${fadeOutStart}:d=0.75[a_bgm_base]`
        );
        filterParts.push(
          `[a_bgm_base][a_sc]sidechaincompress=threshold=0.025:ratio=6:attack=35:release=320:makeup=1[a_bgm_ducked]`
        );
        filterParts.push(
          `[a_voice][a_bgm_ducked]amix=inputs=2:duration=first:dropout_transition=0.2:normalize=0[aout]`
        );
      } else {
        filterParts.push(`[a_main]anull[aout]`);
      }

      args.push(
        '-filter_complex',
        filterParts.join(';'),
        '-map',
        '[vout]',
        '-map',
        '[aout]',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '19',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        outPath
      );

      await execFileAsync(ffmpeg, args, { timeout: 180_000 });
    };

    let hasBurnedSubtitles = false;
    if (wantBurn) {
      try {
        await runFfmpegExport(true);
        hasBurnedSubtitles = true;
      } catch (err) {
        hasBurnedSubtitles = false;
        const reason = err instanceof Error ? err.message.slice(0, 120) : '滤镜执行异常';
        subtitleBurnWarning = `硬字幕烧录失败已自动降级为外挂 .srt 导出（${reason}）`;
        await runFfmpegExport(false);
      }
    } else {
      await runFfmpegExport(false);
    }

    const finalDur = await probeDurationSec(outPath);
    const exportItem: AvatarStageExportItem = {
      id: `exp-${crypto.randomUUID().slice(0, 8)}`,
      title:
        (params.title || '').trim() ||
        `${stage.personaName} · 包装成片（${resolvedClips.length}段）`,
      clipIds: resolvedClips.map((c) => c.id),
      videoUrl: `/media/${outName}`,
      durationSec: Number(finalDur.toFixed(2)),
      transitionMode: mode,
      subtitleUrl,
      hasBurnedSubtitles,
      bgmTitle: resolvedBgmTitle,
      resolutionLabel,
      createdAt: new Date().toISOString(),
    };

    const updatedStage = mutateStore((s) => {
      const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
      if (!st) throw new Error('主播台不存在');
      if (!Array.isArray(st.exports)) st.exports = [];
      st.exports.unshift(exportItem);
      if (st.exports.length > 20) st.exports = st.exports.slice(0, 20);
      st.updatedAt = new Date().toISOString();
      return st;
    }, params.customStorePath);

    return {
      stage: updatedStage,
      exportItem,
      subtitleUrl,
      subtitleCueCount,
      hasBurnedSubtitles,
      subtitleBurnWarning,
      bgmTitle: resolvedBgmTitle,
      resolutionLabel,
      targetWidth: targetW,
      targetHeight: targetH,
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
