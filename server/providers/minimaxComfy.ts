import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { MEDIA_DIR, PROJECT_ROOT, YOLIOKU_MEDIA_DIR } from '../paths.js';
import { resolveLookbookImagePath, resolvePoseImagePath } from './imageProvider.js';
import type { VideoAspectRatio, VideoResolution } from '../types.js';

const UA = 'Musea-MiniMax-H3/1.0';
const PIKA_H3_FLEX_MANUAL_SIGMAS =
  '1.0, 0.972973, 0.923077, 0.8, 0.571429, 0.333333, 0.0';

export const MINIMAX_H3_MAX_DURATION_SEC = 15;
export const MINIMAX_H3_MAX_FRAMES = 362;

export function normalizeVideoResolution(
  raw?: string | null,
  fallback: VideoResolution = '480p'
): VideoResolution {
  const clean = (raw || '').trim().toLowerCase();
  if (clean === '480p' || clean === '720p' || clean === '1080p') {
    return clean;
  }
  return fallback;
}

export function getMiniMaxBaseUrl(explicitUrl?: string): string {
  const custom = (explicitUrl || '').trim().replace(/\/+$/, '');
  const isEphemeral = /\.trycloudflare\.com$/i.test(
    custom.replace(/^https?:\/\//i, '').split('/')[0] || ''
  );
  if (custom && custom.toLowerCase() !== 'auto' && !isEphemeral) {
    return custom;
  }

  const candidateFiles = [
    process.env.MINIMAX_H3_TUNNEL_FILE,
    path.join(PROJECT_ROOT, 'current_tunnel_url.txt'),
    path.resolve(PROJECT_ROOT, '..', 'video-agent', 'current_tunnel_url.txt'),
    path.join(os.homedir(), 'Documents', 'my', 'agy', 'current_tunnel_url.txt'),
  ].filter(Boolean) as string[];

  for (const file of candidateFiles) {
    try {
      if (fs.existsSync(file)) {
        const line = fs
          .readFileSync(file, 'utf8')
          .trim()
          .split(/\r?\n/)[0]
          ?.trim()
          .replace(/\/+$/, '');
        if (line && /^https?:\/\//i.test(line)) {
          return line;
        }
      }
    } catch {
      // ignore unreadable tunnel file
    }
  }

  if (custom && custom.toLowerCase() !== 'auto') {
    return custom;
  }
  const envUrl = (process.env.MINIMAX_H3_BASE_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && envUrl.toLowerCase() !== 'auto') {
    return envUrl;
  }
  return 'http://127.0.0.1:8188';
}

function resolveMiniMaxDimensions(
  aspectRatio: VideoAspectRatio,
  resolution: VideoResolution
): { width: number; height: number } {
  // 严格按 32 像素步长对齐 MiniMax-H3 (16x VAE × 2x DiT Patch)
  const table: Record<VideoResolution, Record<VideoAspectRatio, { width: number; height: number }>> = {
    '480p': {
      '16:9': { width: 864, height: 480 },
      '9:16': { width: 480, height: 864 },
      '1:1': { width: 480, height: 480 },
      '4:3': { width: 640, height: 480 },
      '3:4': { width: 480, height: 640 },
    },
    '720p': {
      '16:9': { width: 1280, height: 736 },
      '9:16': { width: 736, height: 1280 },
      '1:1': { width: 736, height: 736 },
      '4:3': { width: 960, height: 736 },
      '3:4': { width: 736, height: 960 },
    },
    '1080p': {
      '16:9': { width: 1920, height: 1088 },
      '9:16': { width: 1088, height: 1920 },
      '1:1': { width: 1088, height: 1088 },
      '4:3': { width: 1440, height: 1088 },
      '3:4': { width: 1088, height: 1440 },
    },
  };
  return table[resolution]?.[aspectRatio] || table['480p']['9:16'];
}

export function durationToFrames(durationSec: number): number {
  const clampedSec = Math.min(
    MINIMAX_H3_MAX_DURATION_SEC,
    Math.max(1.5, Number.isFinite(durationSec) ? durationSec : 5)
  );
  const raw = Math.max(5, Math.round(clampedSec * 24));
  // ComfyUI MiniMax-H3 latent requires strict 17k + 5 frames (e.g. 5s -> 124f, 15s -> 362f)
  const aligned = raw + ((5 - (raw % 17) + 17) % 17);
  return Math.min(MINIMAX_H3_MAX_FRAMES, aligned);
}

function isUsableRasterUrl(url?: string): boolean {
  const clean = (url || '').trim();
  if (!clean) return false;
  if (/\.svg(\?|$)/i.test(clean) || /^data:image\/svg/i.test(clean)) return false;
  return true;
}

async function resolveLocalImageBuffer(rawUrl: string): Promise<{
  bytes: Buffer;
  ext: string;
  contentType: string;
} | null> {
  const clean = (rawUrl || '').trim();
  if (!isUsableRasterUrl(clean)) return null;

  const dataMatch = clean.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (dataMatch) {
    const mime = dataMatch[1]!.toLowerCase();
    const ext = mime.includes('jpeg') || mime.includes('jpg')
      ? 'jpg'
      : mime.includes('webp')
        ? 'webp'
        : 'png';
    return {
      bytes: Buffer.from(dataMatch[2]!, 'base64'),
      ext,
      contentType: mime,
    };
  }

  if (
    clean.startsWith('/media/') ||
    clean.startsWith('/yolioku-media/') ||
    clean.startsWith('/lookbook/') ||
    clean.startsWith('/poses/')
  ) {
    const fp = clean.startsWith('/lookbook/')
      ? resolveLookbookImagePath(clean)
      : clean.startsWith('/poses/')
        ? resolvePoseImagePath(clean)
        : path.join(
            clean.startsWith('/yolioku-media/') ? YOLIOKU_MEDIA_DIR : MEDIA_DIR,
            path.basename(clean.split('?')[0]!)
          );
    if (!fp || !fs.existsSync(fp)) return null;
    const bytes = await fsp.readFile(fp);
    const lower = fp.toLowerCase();
    const ext = lower.endsWith('.jpg') || lower.endsWith('.jpeg')
      ? 'jpg'
      : lower.endsWith('.webp')
        ? 'webp'
        : 'png';
    const contentType = ext === 'jpg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
    return { bytes, ext, contentType };
  }

  if (/^https?:\/\//i.test(clean)) {
    const res = await fetch(clean, { headers: { 'User-Agent': UA } });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || 'image/png').toLowerCase();
    if (ct.includes('svg')) return null;
    const ext = ct.includes('jpeg') || ct.includes('jpg')
      ? 'jpg'
      : ct.includes('webp')
        ? 'webp'
        : 'png';
    return {
      bytes: Buffer.from(await res.arrayBuffer()),
      ext,
      contentType: ct,
    };
  }

  return null;
}

async function uploadMediaToComfyUI(
  baseUrl: string,
  mediaUrl: string,
  prefix: string,
  exactSize?: { width: number; height: number }
): Promise<string | null> {
  const resolved = await resolveLocalImageBuffer(mediaUrl);
  if (!resolved) return null;

  let uploadBytes = resolved.bytes;
  let uploadExt = resolved.ext;
  let uploadContentType = resolved.contentType;

  // 严格按目标视频画幅像素尺寸预裁切（cover + centre），彻底根治 MiniMaxH3ImageToVideo 对首帧/尾帧采用不同缩放口径导致的 2% 画面跳动
  if (exactSize && exactSize.width > 0 && exactSize.height > 0) {
    uploadBytes = await sharp(resolved.bytes)
      .resize(exactSize.width, exactSize.height, {
        fit: 'cover',
        position: 'centre',
      })
      .jpeg({ quality: 96, chromaSubsampling: '4:4:4' })
      .toBuffer();
    uploadExt = 'jpg';
    uploadContentType = 'image/jpeg';
  }

  const fileName = `${prefix}_${crypto.randomUUID().slice(0, 8)}.${uploadExt}`;
  let resp: Response | null = null;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const form = new FormData();
      const blob = new Blob([new Uint8Array(uploadBytes)], { type: uploadContentType });
      form.append('image', blob, fileName);
      form.append('overwrite', 'true');
      resp = await fetch(`${baseUrl}/upload/image`, {
        method: 'POST',
        headers: { 'User-Agent': UA },
        body: form,
        signal: AbortSignal.timeout(45_000),
      });
      if (resp.ok) break;
      lastErr = new Error(`ComfyUI 上传参考图失败 (${resp.status})`);
    } catch (e) {
      lastErr = e;
    }
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
  if (!resp || !resp.ok) {
    throw lastErr instanceof Error ? lastErr : new Error('ComfyUI 上传参考图失败');
  }
  const data = (await resp.json()) as { name?: string };
  return data.name || fileName;
}

async function resolveBestMiniMaxConfig(
  baseUrl: string,
  useRef2V: boolean
): Promise<{ unetName: string; loraName: string; usePikaFlex: boolean }> {
  const defaultUnet = useRef2V
    ? 'minimax_h3_ref2va_pruned_fp8_scaled.safetensors'
    : 'minimax_h3_fl2va_pruned_fp8_scaled.safetensors';
  const defaultLora = useRef2V
    ? 'minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors'
    : 'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors';
  const pikaLora = useRef2V
    ? 'pika_h3_flex_ref2va_v1_bf16.safetensors'
    : 'pika_h3_flex_fl2va_v1_bf16.safetensors';

  let unetName = defaultUnet;
  let loraName = defaultLora;
  let usePikaFlex = false;

  try {
    const [unetRes, loraRes, sigmasRes, statsRes] = await Promise.all([
      fetch(`${baseUrl}/object_info/UNETLoader`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(15000),
      }),
      fetch(`${baseUrl}/object_info/LoraLoaderModelOnly`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(15000),
      }),
      fetch(`${baseUrl}/object_info/ManualSigmas`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(15000),
      }),
      fetch(`${baseUrl}/system_stats`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(15000),
      }),
    ]);

    let vramGb = 40;
    if (statsRes.ok) {
      const statsData = (await statsRes.json()) as { devices?: Array<{ vram_total?: number }> };
      const vramBytes = statsData.devices?.[0]?.vram_total || 0;
      if (vramBytes > 0) vramGb = vramBytes / 1024 ** 3;
    }

    if (unetRes.ok) {
      const unetData = (await unetRes.json()) as {
        UNETLoader?: { input?: { required?: { unet_name?: [string[]] } } };
      };
      const available = unetData.UNETLoader?.input?.required?.unet_name?.[0] || [];
      const prefix = useRef2V ? 'minimax_h3_ref2va' : 'minimax_h3_fl2va';
      const candidates =
        vramGb >= 60
          ? [
              `${prefix}_pruned_bf16.safetensors`,
              `${prefix}_pruned_fp8_scaled.safetensors`,
              `${prefix}_pruned_int8_convrot.safetensors`,
            ]
          : [
              `${prefix}_pruned_fp8_scaled.safetensors`,
              `${prefix}_pruned_int8_convrot.safetensors`,
            ];
      for (const c of candidates) {
        if (available.includes(c)) {
          unetName = c;
          break;
        }
      }
    }

    if (loraRes.ok && sigmasRes.ok) {
      const loraData = (await loraRes.json()) as {
        LoraLoaderModelOnly?: { input?: { required?: { lora_name?: [string[]] } } };
      };
      const sigmasData = (await sigmasRes.json()) as Record<string, unknown>;
      const availableLoras = loraData.LoraLoaderModelOnly?.input?.required?.lora_name?.[0] || [];
      const preferPika = process.env.MINIMAX_H3_PREFER_PIKA === '1';
      // 默认优先使用官方 8-step/4-step Turbo（微表情和手部自然度显著优于 6-step LCM）；仅当显式开启或缺少官方 Turbo 时回落 Pika-H3-Flex
      if (
        availableLoras.includes(pikaLora) &&
        Boolean(sigmasData?.ManualSigmas) &&
        (preferPika || !availableLoras.includes(defaultLora))
      ) {
        loraName = pikaLora;
        usePikaFlex = true;
      }
    }
  } catch {
    // fallback to defaults
  }

  return { unetName, loraName, usePikaFlex };
}

export function buildMiniMaxWorkflow(params: {
  prompt: string;
  width: number;
  height: number;
  frames: number;
  steps: number;
  seed: number;
  unetName: string;
  loraName: string;
  usePikaFlex: boolean;
  uploadedFirstFrame?: string | null;
  uploadedLastFrame?: string | null;
  strictFirstLastFrame?: boolean;
  uploadedRefs: string[];
}): Record<string, any> {
  const hasStrictPair =
    Boolean(params.strictFirstLastFrame) &&
    Boolean(params.uploadedFirstFrame) &&
    Boolean(params.uploadedLastFrame);
  const useRef2V = !hasStrictPair && params.uploadedRefs.length > 0;
  const effectiveSteps = useRef2V ? 4 : params.steps;

  const workflow: Record<string, any> = {
    '119': { class_type: 'VAELoader', inputs: { vae_name: 'minimax_h3_video_vae_fp16.safetensors' } },
    '120': { class_type: 'VAELoader', inputs: { vae_name: 'minimax_h3_audio_vae_fp32.safetensors' } },
    '127': { class_type: 'UNETLoader', inputs: { unet_name: params.unetName, weight_dtype: 'default' } },
    '128': {
      class_type: 'CLIPLoader',
      inputs: {
        clip_name: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
        type: 'minimax',
        device: 'default',
      },
    },
    '134': {
      class_type: 'LoraLoaderModelOnly',
      inputs: { model: ['127', 0], lora_name: params.loraName, strength_model: 1.0 },
    },
    '126': { class_type: 'BasicGuider', inputs: { model: ['134', 0], conditioning: ['131', 0] } },
    '123': { class_type: 'KSamplerSelect', inputs: { sampler_name: params.usePikaFlex ? 'lcm' : 'res_multistep' } },
    '124': params.usePikaFlex
      ? { class_type: 'ManualSigmas', inputs: { sigmas: PIKA_H3_FLEX_MANUAL_SIGMAS } }
      : {
          class_type: 'BasicScheduler',
          inputs: { model: ['134', 0], scheduler: 'simple', steps: effectiveSteps, denoise: 1.0 },
        },
    '129': { class_type: 'RandomNoise', inputs: { noise_seed: params.seed } },
    '125': {
      class_type: 'SamplerCustomAdvanced',
      inputs: {
        noise: ['129', 0],
        guider: ['126', 0],
        sampler: ['123', 0],
        sigmas: ['124', 0],
        latent_image: ['131', 1],
      },
    },
    '122': { class_type: 'VAEDecode', inputs: { samples: ['125', 0], vae: ['119', 0] } },
    '121': { class_type: 'VAEDecodeAudio', inputs: { samples: ['125', 0], vae: ['120', 0] } },
    '130': {
      class_type: 'CreateVideo',
      inputs: { images: ['122', 0], audio: ['121', 0], fps: 24, bit_depth: 8 },
    },
    '92': {
      class_type: 'SaveVideo',
      inputs: { video: ['130', 0], filename_prefix: 'video/Musea_H3', format: 'auto', codec: 'auto' },
    },
  };

  if (useRef2V) {
    const refInputs: Record<string, unknown> = {
      clip: ['128', 0],
      vae: ['119', 0],
      audio_vae: ['120', 0],
      prompt: params.prompt,
      width: params.width,
      height: params.height,
      length: params.frames,
      ref_image_size: 'match',
    };
    params.uploadedRefs.forEach((fname, idx) => {
      const nodeId = String(151 + idx);
      workflow[nodeId] = { class_type: 'LoadImage', inputs: { image: fname } };
      refInputs[`ref_images.ref_image_${idx + 1}`] = [nodeId, 0];
    });
    workflow['131'] = { class_type: 'MiniMaxH3ReferenceToVideo', inputs: refInputs };

    let latestConditioning: [string, number] = ['131', 0];
    if (params.uploadedFirstFrame) {
      workflow['141'] = { class_type: 'LoadImage', inputs: { image: params.uploadedFirstFrame } };
      workflow['142'] = {
        class_type: 'MiniMaxH3AddGuide',
        inputs: {
          positive: latestConditioning,
          latent: ['131', 1],
          frame_idx: 0,
          vae: ['119', 0],
          image: ['141', 0],
        },
      };
      latestConditioning = ['142', 0];
    }
    if (params.uploadedLastFrame) {
      const sameAsFirst =
        Boolean(params.uploadedFirstFrame) &&
        params.uploadedLastFrame === params.uploadedFirstFrame;
      const lastImgRef: [string, number] = sameAsFirst ? ['141', 0] : ['143', 0];
      if (!sameAsFirst) {
        workflow['143'] = { class_type: 'LoadImage', inputs: { image: params.uploadedLastFrame } };
      }
      workflow['144'] = {
        class_type: 'MiniMaxH3AddGuide',
        inputs: {
          positive: latestConditioning,
          latent: ['131', 1],
          frame_idx: -1,
          vae: ['119', 0],
          image: lastImgRef,
        },
      };
      latestConditioning = ['144', 0];
    }
    workflow['126'].inputs.conditioning = latestConditioning;
  } else {
    workflow['131'] = {
      class_type: 'MiniMaxH3ImageToVideo',
      inputs: {
        clip: ['128', 0],
        vae: ['119', 0],
        prompt: params.prompt,
        width: params.width,
        height: params.height,
        length: params.frames,
      },
    };
    if (params.uploadedFirstFrame) {
      workflow['141'] = { class_type: 'LoadImage', inputs: { image: params.uploadedFirstFrame } };
      workflow['131'].inputs.first_frame = ['141', 0];
    }
    if (params.uploadedLastFrame) {
      const sameAsFirst =
        Boolean(params.uploadedFirstFrame) &&
        params.uploadedLastFrame === params.uploadedFirstFrame;
      if (sameAsFirst) {
        workflow['131'].inputs.last_frame = ['141', 0];
      } else {
        workflow['143'] = { class_type: 'LoadImage', inputs: { image: params.uploadedLastFrame } };
        workflow['131'].inputs.last_frame = ['143', 0];
      }
    }
  }

  return workflow;
}

async function submitAndPollComfyVideo(
  baseUrl: string,
  workflow: Record<string, unknown>,
  timeoutMs: number,
  onProgress?: (stage: string) => void
): Promise<string> {
  const submitRes = await fetch(`${baseUrl}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
    body: JSON.stringify({ client_id: crypto.randomUUID(), prompt: workflow }),
  });
  if (!submitRes.ok) {
    const errText = await submitRes.text().catch(() => '');
    throw new Error(`视频算力提交失败 (${submitRes.status}): ${errText.slice(0, 260)}`);
  }
  const submitData = (await submitRes.json()) as { prompt_id?: string };
  const promptId = submitData.prompt_id;
  if (!promptId) throw new Error('视频算力未返回任务 ID');

  onProgress?.('正在渲染镜头画面与人物动态…');

  const startedAt = Date.now();
  let consecutiveFetchErrors = 0;
  while (Date.now() - startedAt < timeoutMs) {
    await new Promise((r) => setTimeout(r, 2500));
    const activeBase = getMiniMaxBaseUrl(baseUrl);
    let histRes: Response;
    try {
      histRes = await fetch(`${activeBase}/history/${promptId}`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(15_000),
      });
      consecutiveFetchErrors = 0;
    } catch (err) {
      consecutiveFetchErrors += 1;
      if (consecutiveFetchErrors >= 8) {
        throw err instanceof Error ? err : new Error('视频算力轮询网络中断');
      }
      continue;
    }
    if (!histRes.ok) continue;
    const hist = (await histRes.json()) as Record<string, any>;
    const entry = hist?.[promptId];
    if (!entry) continue;
    if (entry.status?.status_str === 'error') {
      throw new Error(`视频渲染节点异常: ${JSON.stringify(entry.status?.messages || '').slice(0, 280)}`);
    }
    const outputs = entry.outputs || {};
    for (const nodeOut of Object.values(outputs) as Array<Record<string, any>>) {
      for (const key of ['videos', 'gifs', 'images']) {
        const arr = Array.isArray(nodeOut?.[key]) ? nodeOut[key] : [];
        if (arr.length > 0 && typeof arr[0]?.filename === 'string') {
          onProgress?.('渲染完成，正在保存高清成片…');
          const item = arr[0];
          const rawFilename: string = item.filename;
          const filename = path.posix.basename(rawFilename);
          let subfolder = typeof item.subfolder === 'string' ? item.subfolder : '';
          if (rawFilename.includes('/') && !subfolder) {
            subfolder = path.posix.dirname(rawFilename);
          }
          const type = typeof item.type === 'string' && item.type ? item.type : 'output';
          const q = new URLSearchParams({ filename, subfolder, type });
          const viewUrl = `${activeBase}/view?${q.toString()}`;
          let buf: Buffer | null = null;
          let lastDlErr: unknown = null;
          for (let dlTry = 0; dlTry < 4; dlTry++) {
            try {
              const dlRes = await fetch(viewUrl, {
                headers: { 'User-Agent': UA },
                signal: AbortSignal.timeout(90_000),
              });
              if (!dlRes.ok) throw new Error(`下载视频成片失败 (${dlRes.status})`);
              buf = Buffer.from(await dlRes.arrayBuffer());
              if (buf.length < 1024) throw new Error('下载视频成片体积异常偏小');
              break;
            } catch (e) {
              lastDlErr = e;
              await new Promise((r) => setTimeout(r, 2000 * (dlTry + 1)));
            }
          }
          if (!buf) {
            throw lastDlErr instanceof Error ? lastDlErr : new Error('下载视频成片失败');
          }
          await fsp.mkdir(MEDIA_DIR, { recursive: true });
          const ext = filename.toLowerCase().endsWith('.webm') ? 'webm' : 'mp4';
          const outName = `video-h3-${crypto.randomUUID().slice(0, 10)}.${ext}`;
          await fsp.writeFile(path.join(MEDIA_DIR, outName), buf);
          return `/media/${outName}`;
        }
      }
    }
  }
  throw new Error('视频算力渲染超时，请稍后重试');
}

let fifoTail: Promise<void> = Promise.resolve();

function enqueueMiniMax<T>(fn: () => Promise<T>): Promise<T> {
  const run = fifoTail.then(fn);
  fifoTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function generateVideoViaMiniMaxComfy(params: {
  prompt: string;
  aspectRatio: VideoAspectRatio;
  durationSec: number;
  resolution: VideoResolution;
  firstFrameUrl?: string;
  lastFrameUrl?: string;
  strictFirstLastFrame?: boolean;
  referenceImageUrls?: string[];
  customBaseUrl?: string;
  steps?: number;
  onProgress?: (stage: string) => void;
}): Promise<{
  videoUrl: string;
  modelUsed: string;
  resolutionUsed: VideoResolution;
  durationSecUsed: number;
}> {
  return enqueueMiniMax(async () => {
    const baseUrl = getMiniMaxBaseUrl(params.customBaseUrl);
    const resolutionUsed = normalizeVideoResolution(params.resolution, '480p');
    const { width, height } = resolveMiniMaxDimensions(params.aspectRatio, resolutionUsed);
    const clampedSec = Math.min(MINIMAX_H3_MAX_DURATION_SEC, Math.max(2, params.durationSec || 5));
    const frames = durationToFrames(clampedSec);
    const steps = Number(params.steps || process.env.MINIMAX_H3_STEPS || 8);
    const seed = Math.floor(Math.random() * 1e14);

    params.onProgress?.('正在上传人物参考图与锚点帧至渲染队列…');

    let uploadedFirstFrame: string | null = null;
    if (params.firstFrameUrl && isUsableRasterUrl(params.firstFrameUrl)) {
      uploadedFirstFrame = params.strictFirstLastFrame
        ? await uploadMediaToComfyUI(baseUrl, params.firstFrameUrl, 'musea_ff', { width, height })
        : await uploadMediaToComfyUI(baseUrl, params.firstFrameUrl, 'musea_ff', { width, height }).catch(() => null);
    }

    let uploadedLastFrame: string | null = null;
    if (params.lastFrameUrl && isUsableRasterUrl(params.lastFrameUrl)) {
      if (params.firstFrameUrl && params.lastFrameUrl.trim() === params.firstFrameUrl.trim() && uploadedFirstFrame) {
        uploadedLastFrame = uploadedFirstFrame;
      } else {
        uploadedLastFrame = params.strictFirstLastFrame
          ? await uploadMediaToComfyUI(baseUrl, params.lastFrameUrl, 'musea_lf', { width, height })
          : await uploadMediaToComfyUI(baseUrl, params.lastFrameUrl, 'musea_lf', { width, height }).catch(() => null);
      }
    }

    const strictFL2V = Boolean(params.strictFirstLastFrame && uploadedFirstFrame && uploadedLastFrame);
    const validRefs = strictFL2V
      ? []
      : (params.referenceImageUrls || []).filter(isUsableRasterUrl).slice(0, 9);
    const uploadedRefs: string[] = [];
    for (let i = 0; i < validRefs.length; i++) {
      const up = await uploadMediaToComfyUI(baseUrl, validRefs[i]!, `musea_ref_${i + 1}`).catch(() => null);
      if (up) uploadedRefs.push(up);
    }

    // 把 @图片N / @图N 统一转为 MiniMax-H3 协议识别的 <Picture N>
    const normalizedPrompt = params.prompt.replace(/@图片?\s*(\d+)/g, '<Picture $1>');
    const useRef2V = !strictFL2V && uploadedRefs.length > 0;
    const cfg = await resolveBestMiniMaxConfig(baseUrl, useRef2V);
    const workflow = buildMiniMaxWorkflow({
      prompt: normalizedPrompt,
      width,
      height,
      frames,
      steps,
      seed,
      unetName: cfg.unetName,
      loraName: cfg.loraName,
      usePikaFlex: cfg.usePikaFlex,
      uploadedFirstFrame,
      uploadedLastFrame,
      strictFirstLastFrame: strictFL2V,
      uploadedRefs,
    });

    console.log(
      `[Musea-MiniMax] 提交 ${cfg.usePikaFlex ? 'Pika-H3-Flex' : 'MiniMax-H3'} (${resolutionUsed} ${width}x${height}, ${frames}f, mode=${useRef2V ? 'Ref2V' : uploadedFirstFrame && uploadedLastFrame ? 'FL2V' : uploadedFirstFrame ? 'I2V' : 'T2V'}, unet=${cfg.unetName}, lora=${cfg.loraName}, refs=${uploadedRefs.length})`
    );

    const timeoutMs = Math.max(1_200_000, Math.round(clampedSec * 80_000));
    const videoUrl = await submitAndPollComfyVideo(baseUrl, workflow, timeoutMs, params.onProgress);
    return {
      videoUrl,
      modelUsed: cfg.usePikaFlex ? 'pika-h3-flex' : 'minimax-h3',
      resolutionUsed,
      durationSecUsed: clampedSec,
    };
  });
}
