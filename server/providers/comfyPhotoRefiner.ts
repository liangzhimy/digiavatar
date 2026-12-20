import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { PROJECT_ROOT } from '../paths.js';
import type {
  ColabPhotoRefinerStatus,
  PhotoRealismRefinerMeta,
  PhotoRealismRefinerStrength,
} from '../types.js';
import {
  listPublicColabRefinerPresets,
  loadColabPhotoRefinerConfig,
  type ColabPhotoRefinerOverlayConfig,
} from '../skills/skillRegistry.js';
import { loadImageUrlAsBuffer, saveBufferToMedia } from './imageProvider.js';

const UA = 'AvatorPlat-Colab-PhotoRefiner/1.0';
const STATUS_CACHE_TTL_MS = 10_000;

export const COLAB_REFINER_OFFLINE_MESSAGE =
  'Colab FLUX 算力当前未连接，请先启动 Colab 隧道并在「拍摄偏好」中刷新连接';

export class ColabRefinerUnavailableError extends Error {
  readonly statusCode = 503;

  constructor(message = COLAB_REFINER_OFFLINE_MESSAGE) {
    super(message);
    this.name = 'ColabRefinerUnavailableError';
  }
}

export function isColabConnectionError(err: unknown): boolean {
  if (err instanceof ColabRefinerUnavailableError) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  const cause =
    err instanceof Error && 'cause' in err ? (err as { cause?: unknown }).cause : undefined;
  const causeCode =
    cause && typeof cause === 'object' && 'code' in cause
      ? String((cause as { code?: unknown }).code || '')
      : '';
  const errCode =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const combined = `${msg} ${causeCode} ${errCode}`;
  return (
    /fetch failed|ECONNREFUSED|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|TimeoutError|AbortError/i.test(
      combined
    ) || /未在线|无法连接|算力当前未连接|离线/.test(msg)
  );
}

export function normalizePhotoRealismRefinerStrength(
  raw: unknown,
  fallback: PhotoRealismRefinerStrength = 'off'
): PhotoRealismRefinerStrength {
  const clean = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (clean === 'off' || clean === 'light' || clean === 'standard' || clean === 'deep') {
    return clean;
  }
  return fallback;
}

export function getColabComfyBaseUrl(explicitUrl?: string): string {
  const custom = (explicitUrl || '').trim().replace(/\/+$/, '');
  const isEphemeral = /\.trycloudflare\.com$/i.test(
    custom.replace(/^https?:\/\//i, '').split('/')[0] || ''
  );
  if (custom && custom.toLowerCase() !== 'auto' && !isEphemeral) {
    return custom;
  }

  const candidateFiles = [
    process.env.COLAB_COMFY_TUNNEL_FILE,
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
  const envUrl = (
    process.env.COLAB_COMFY_BASE_URL ||
    process.env.MINIMAX_H3_BASE_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  if (envUrl && envUrl.toLowerCase() !== 'auto') {
    return envUrl;
  }
  return 'http://127.0.0.1:8188';
}

function pickFirstMatchingAsset(
  available: string[],
  preferred: string[],
  fallbackPattern?: RegExp
): string | undefined {
  if (!Array.isArray(available) || available.length === 0) return undefined;
  const byLower = new Map(available.map((item) => [item.toLowerCase(), item]));
  for (const pref of preferred) {
    const exact = byLower.get(pref.toLowerCase());
    if (exact) return exact;
    const base = path.posix.basename(pref).toLowerCase();
    const byBase = available.find((item) => path.posix.basename(item).toLowerCase() === base);
    if (byBase) return byBase;
  }
  if (fallbackPattern) {
    return available.find((item) => fallbackPattern.test(item));
  }
  return undefined;
}

let cachedStatus: { baseUrl: string; expiresAt: number; status: ColabPhotoRefinerStatus } | null =
  null;

export function clearColabRefinerStatusCache(): void {
  cachedStatus = null;
}

export async function probeComfyPhotoRefinerStatus(opts?: {
  baseUrl?: string;
  force?: boolean;
  overlayDir?: string;
  fetchFn?: typeof fetch;
}): Promise<ColabPhotoRefinerStatus> {
  const baseUrl = getColabComfyBaseUrl(opts?.baseUrl);
  const now = Date.now();
  if (
    !opts?.force &&
    !opts?.fetchFn &&
    cachedStatus &&
    cachedStatus.baseUrl === baseUrl &&
    cachedStatus.expiresAt > now
  ) {
    return cachedStatus.status;
  }

  const doFetch = opts?.fetchFn || fetch;
  const cfg = loadColabPhotoRefinerConfig(opts?.overlayDir);
  const presets = listPublicColabRefinerPresets(opts?.overlayDir);
  const checkedAt = new Date().toISOString();

  try {
    const [statsRes, ckptRes, loraRes] = await Promise.all([
      doFetch(`${baseUrl}/system_stats`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(6_000),
      }),
      doFetch(`${baseUrl}/object_info/CheckpointLoaderSimple`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(6_000),
      }),
      doFetch(`${baseUrl}/object_info/LoraLoaderModelOnly`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(6_000),
      }),
    ]);

    if (!statsRes.ok) {
      throw new Error(`ComfyUI /system_stats 响应异常 (${statsRes.status})`);
    }

    const statsData = (await statsRes.json()) as {
      devices?: Array<{ name?: string; vram_total?: number }>;
    };
    const dev = statsData.devices?.[0];
    const gpuName = typeof dev?.name === 'string' ? dev.name : undefined;
    const vramGb =
      typeof dev?.vram_total === 'number' && dev.vram_total > 0
        ? Number((dev.vram_total / 1024 ** 3).toFixed(1))
        : undefined;

    let checkpoints: string[] = [];
    if (ckptRes.ok) {
      const ckptData = (await ckptRes.json()) as {
        CheckpointLoaderSimple?: { input?: { required?: { ckpt_name?: [string[]] } } };
      };
      checkpoints = ckptData.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] || [];
    }

    let loras: string[] = [];
    if (loraRes.ok) {
      const loraData = (await loraRes.json()) as {
        LoraLoaderModelOnly?: { input?: { required?: { lora_name?: [string[]] } } };
      };
      loras = loraData.LoraLoaderModelOnly?.input?.required?.lora_name?.[0] || [];
    }

    const checkpointName = pickFirstMatchingAsset(
      checkpoints,
      cfg.preferredModels.checkpoints,
      /flux.*fp8|flux.*dev/i
    );
    const primaryLora = pickFirstMatchingAsset(
      loras,
      cfg.preferredModels.primaryLoras,
      /amateur|candid|phone/i
    );
    const secondaryLora = pickFirstMatchingAsset(
      loras,
      cfg.preferredModels.secondaryLoras,
      /realism|skin/i
    );

    const matchedLoras = [primaryLora, secondaryLora].filter(
      (x, idx, arr): x is string => Boolean(x) && arr.indexOf(x) === idx
    );
    const missingAssets: string[] = [];
    if (!checkpointName) {
      missingAssets.push(cfg.preferredModels.checkpoints[0] || 'flux1-dev-fp8.safetensors');
    }
    if (matchedLoras.length === 0) {
      missingAssets.push(cfg.preferredModels.primaryLoras[0] || 'amateurphoto-v6-forcu.safetensors');
    }

    const status: ColabPhotoRefinerStatus = {
      online: true,
      ready: Boolean(checkpointName),
      baseUrl,
      gpuName,
      vramGb,
      checkpointName,
      availableLoras: matchedLoras.length > 0 ? matchedLoras : loras.slice(0, 6),
      missingAssets,
      presets,
      checkedAt,
    };

    if (!opts?.fetchFn) {
      cachedStatus = { baseUrl, expiresAt: now + STATUS_CACHE_TTL_MS, status };
    }
    return status;
  } catch (err) {
    const status: ColabPhotoRefinerStatus = {
      online: false,
      ready: false,
      baseUrl,
      availableLoras: [],
      missingAssets: [],
      presets,
      checkedAt,
      error: err instanceof Error ? err.message : 'Colab ComfyUI 算力未连接',
    };
    if (!opts?.fetchFn) {
      cachedStatus = { baseUrl, expiresAt: now + 4_000, status };
    }
    return status;
  }
}

export function buildFluxRealismRefinerWorkflow(params: {
  uploadedImageName: string;
  checkpointName: string;
  loras: Array<{ name: string; strength: number }>;
  positivePrompt: string;
  negativePrompt: string;
  denoise: number;
  guidance: number;
  steps: number;
  sampler: string;
  scheduler: string;
  seed: number;
}): Record<string, any> {
  const workflow: Record<string, any> = {
    '1': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: params.checkpointName },
    },
    '4': {
      class_type: 'LoadImage',
      inputs: { image: params.uploadedImageName },
    },
    '6': {
      class_type: 'VAEEncode',
      inputs: {
        pixels: ['4', 0],
        vae: ['1', 2],
      },
    },
    '7': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: params.positivePrompt,
        clip: ['1', 1],
      },
    },
    '8': {
      class_type: 'CLIPTextEncode',
      inputs: {
        text: params.negativePrompt,
        clip: ['1', 1],
      },
    },
    '9': {
      class_type: 'FluxGuidance',
      inputs: {
        conditioning: ['7', 0],
        guidance: params.guidance,
      },
    },
  };

  let activeModelRef: [string, number] = ['1', 0];
  params.loras.forEach((lora, idx) => {
    if (!lora.name || lora.strength <= 0) return;
    const nodeId = String(20 + idx);
    workflow[nodeId] = {
      class_type: 'LoraLoaderModelOnly',
      inputs: {
        model: activeModelRef,
        lora_name: lora.name,
        strength_model: lora.strength,
      },
    };
    activeModelRef = [nodeId, 0];
  });

  workflow['10'] = {
    class_type: 'KSampler',
    inputs: {
      seed: params.seed,
      steps: params.steps,
      cfg: 1.0,
      sampler_name: params.sampler,
      scheduler: params.scheduler,
      denoise: params.denoise,
      model: activeModelRef,
      positive: ['9', 0],
      negative: ['8', 0],
      latent_image: ['6', 0],
    },
  };

  workflow['11'] = {
    class_type: 'VAEDecode',
    inputs: {
      samples: ['10', 0],
      vae: ['1', 2],
    },
  };

  workflow['12'] = {
    class_type: 'SaveImage',
    inputs: {
      images: ['11', 0],
      filename_prefix: 'musea_real_refine',
    },
  };

  return workflow;
}

async function prepareImageForFluxUpload(
  sourceUrl: string,
  maxTotalMegapixels: number
): Promise<{ buffer: Buffer; width: number; height: number; ext: string; mime: string }> {
  const raw = await loadImageUrlAsBuffer(sourceUrl);
  if (!raw) {
    throw new Error('无法读取待精修原图，请确认图片地址有效');
  }
  const meta = await sharp(raw).metadata();
  const origW = meta.width || 1024;
  const origH = meta.height || 1024;
  const maxPixels = Math.max(512 * 512, Math.round(maxTotalMegapixels * 1_000_000));
  const curPixels = origW * origH;
  const scale = curPixels > maxPixels ? Math.sqrt(maxPixels / curPixels) : 1;

  const alignedW = Math.max(256, Math.round((origW * scale) / 16) * 16);
  const alignedH = Math.max(256, Math.round((origH * scale) / 16) * 16);

  // 高质量 JPEG 比无损 PNG 小 ~15x，走 Cloudflare Quick Tunnel 上传稳定且肉眼无损
  const buffer = await sharp(raw)
    .rotate()
    .resize(alignedW, alignedH, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
    .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
    .toBuffer();

  return { buffer, width: alignedW, height: alignedH, ext: 'jpg', mime: 'image/jpeg' };
}

async function uploadBufferToComfy(
  baseUrl: string,
  buffer: Buffer,
  ext: string,
  mime: string,
  doFetch: typeof fetch
): Promise<string> {
  const fileName = `musea_p1_${crypto.randomUUID().slice(0, 8)}.${ext}`;
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const form = new FormData();
      const blob = new Blob([new Uint8Array(buffer)], { type: mime });
      form.append('image', blob, fileName);
      form.append('overwrite', 'true');
      const res = await doFetch(`${baseUrl}/upload/image`, {
        method: 'POST',
        headers: { 'User-Agent': UA },
        body: form,
        signal: AbortSignal.timeout(90_000),
      });
      if (res.ok) {
        const data = (await res.json()) as { name?: string };
        return data.name || fileName;
      }
      lastErr = new Error(`ComfyUI 上传待精修原图失败 (${res.status})`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
  }
  throw lastErr instanceof Error ? lastErr : new Error('ComfyUI 上传待精修原图失败');
}

async function submitAndPollComfyImage(
  baseUrl: string,
  workflow: Record<string, unknown>,
  timeoutMs: number,
  doFetch: typeof fetch
): Promise<Buffer> {
  const submitRes = await doFetch(`${baseUrl}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': UA },
    body: JSON.stringify({ client_id: crypto.randomUUID(), prompt: workflow }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!submitRes.ok) {
    const errText = await submitRes.text().catch(() => '');
    throw new Error(`Colab FLUX 精修提交失败 (${submitRes.status}): ${errText.slice(0, 260)}`);
  }
  const submitData = (await submitRes.json()) as { prompt_id?: string };
  const promptId = submitData.prompt_id;
  if (!promptId) throw new Error('Colab FLUX 精修未返回任务 ID');

  const startedAt = Date.now();
  let consecutiveErrs = 0;
  while (Date.now() - startedAt < timeoutMs) {
    await new Promise((r) => setTimeout(r, 1500));
    let histRes: Response;
    try {
      histRes = await doFetch(`${baseUrl}/history/${promptId}`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(15_000),
      });
      consecutiveErrs = 0;
    } catch (err) {
      consecutiveErrs += 1;
      if (consecutiveErrs >= 6) {
        throw err instanceof Error ? err : new Error('Colab 精修轮询网络中断');
      }
      continue;
    }
    if (!histRes.ok) continue;
    const hist = (await histRes.json()) as Record<string, any>;
    const entry = hist?.[promptId];
    if (!entry) continue;
    if (entry.status?.status_str === 'error') {
      throw new Error(
        `Colab FLUX 精修节点异常: ${JSON.stringify(entry.status?.messages || '').slice(0, 280)}`
      );
    }

    const outputs = entry.outputs || {};
    for (const nodeOut of Object.values(outputs) as Array<Record<string, any>>) {
      const images = Array.isArray(nodeOut?.images) ? nodeOut.images : [];
      if (images.length > 0 && typeof images[0]?.filename === 'string') {
        const item = images[0];
        const filename = path.posix.basename(item.filename);
        const subfolder = typeof item.subfolder === 'string' ? item.subfolder : '';
        const type = typeof item.type === 'string' && item.type ? item.type : 'output';
        const q = new URLSearchParams({ filename, subfolder, type });
        const dlRes = await doFetch(`${baseUrl}/view?${q.toString()}`, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(60_000),
        });
        if (!dlRes.ok) throw new Error(`下载 Colab 精修成片失败 (${dlRes.status})`);
        const buf = Buffer.from(await dlRes.arrayBuffer());
        if (buf.length < 1024) throw new Error('下载 Colab 精修成片体积异常偏小');
        return buf;
      }
    }
  }

  throw new Error('Colab FLUX 二次精修超时，请检查 Colab 会话状态');
}

function resolveRefinerAssetsFromLists(
  cfg: ColabPhotoRefinerOverlayConfig,
  checkpoints: string[],
  loras: string[],
  preset: ColabPhotoRefinerOverlayConfig['presets']['standard']
): {
  checkpointName: string;
  selectedLoras: Array<{ name: string; strength: number }>;
} {
  const checkpointName = pickFirstMatchingAsset(
    checkpoints,
    cfg.preferredModels.checkpoints,
    /flux.*fp8|flux.*dev/i
  );
  if (!checkpointName) {
    throw new Error(
      `Colab ComfyUI 尚未加载 FLUX FP8 底座（需要 ${cfg.preferredModels.checkpoints[0] || 'flux1-dev-fp8.safetensors'}）`
    );
  }

  const primary = pickFirstMatchingAsset(
    loras,
    cfg.preferredModels.primaryLoras,
    /amateur|candid|phone/i
  );
  const secondary = pickFirstMatchingAsset(
    loras,
    cfg.preferredModels.secondaryLoras,
    /realism|skin/i
  );

  const selectedLoras: Array<{ name: string; strength: number }> = [];
  if (primary && preset.primaryLoraStrength > 0) {
    selectedLoras.push({ name: primary, strength: preset.primaryLoraStrength });
  }
  if (secondary && secondary !== primary && preset.secondaryLoraStrength > 0) {
    selectedLoras.push({ name: secondary, strength: preset.secondaryLoraStrength });
  }

  return { checkpointName, selectedLoras };
}

function buildCombinedPositivePrompt(
  cfg: ColabPhotoRefinerOverlayConfig,
  sceneCue?: string
): string {
  const cleanCue = (sceneCue || '')
    .replace(/<Picture\s*\d+>/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
  if (!cleanCue) return cfg.positivePromptBase;
  return cfg.positivePromptBase ? `${cfg.positivePromptBase} ${cleanCue}` : cleanCue;
}

let refinerQueueTail: Promise<void> = Promise.resolve();

function enqueueRefiner<T>(fn: () => Promise<T>): Promise<T> {
  const run = refinerQueueTail.then(fn);
  refinerQueueTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export interface RefinePhotoRealismResult {
  imageUrl: string;
  modelLabel: string;
  meta: PhotoRealismRefinerMeta;
}

export async function refinePhotoRealismViaComfy(params: {
  sourceImageUrl: string;
  strength: Exclude<PhotoRealismRefinerStrength, 'off'>;
  sceneCue?: string;
  sourceCandidateId?: string;
  customBaseUrl?: string;
  overlayDir?: string;
  seed?: number;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}): Promise<RefinePhotoRealismResult> {
  return enqueueRefiner(async () => {
    const startedAt = Date.now();
    const doFetch = params.fetchFn || fetch;
    const baseUrl = getColabComfyBaseUrl(params.customBaseUrl);
    const cfg = loadColabPhotoRefinerConfig(params.overlayDir);
    const preset = cfg.presets[params.strength] || cfg.presets.standard;

    let ckptRes: Response;
    let loraRes: Response;
    try {
      [ckptRes, loraRes] = await Promise.all([
        doFetch(`${baseUrl}/object_info/CheckpointLoaderSimple`, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(10_000),
        }),
        doFetch(`${baseUrl}/object_info/LoraLoaderModelOnly`, {
          headers: { 'User-Agent': UA },
          signal: AbortSignal.timeout(10_000),
        }),
      ]);
    } catch (err) {
      if (isColabConnectionError(err)) {
        throw new ColabRefinerUnavailableError();
      }
      throw err;
    }

    if (!ckptRes.ok) {
      throw new ColabRefinerUnavailableError();
    }
    const ckptData = (await ckptRes.json()) as {
      CheckpointLoaderSimple?: { input?: { required?: { ckpt_name?: [string[]] } } };
    };
    const availableCkpts = ckptData.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] || [];
    let availableLoras: string[] = [];
    if (loraRes.ok) {
      const loraData = (await loraRes.json()) as {
        LoraLoaderModelOnly?: { input?: { required?: { lora_name?: [string[]] } } };
      };
      availableLoras = loraData.LoraLoaderModelOnly?.input?.required?.lora_name?.[0] || [];
    }

    const { checkpointName, selectedLoras } = resolveRefinerAssetsFromLists(
      cfg,
      availableCkpts,
      availableLoras,
      preset
    );

    const prepared = await prepareImageForFluxUpload(
      params.sourceImageUrl,
      cfg.preferredModels.maxTotalMegapixels
    );
    const uploadedName = await uploadBufferToComfy(
      baseUrl,
      prepared.buffer,
      prepared.ext,
      prepared.mime,
      doFetch
    );
    const seed = Number.isFinite(params.seed)
      ? Math.floor(params.seed!)
      : Math.floor(Math.random() * 1e14);

    const positivePrompt = buildCombinedPositivePrompt(cfg, params.sceneCue);
    const workflow = buildFluxRealismRefinerWorkflow({
      uploadedImageName: uploadedName,
      checkpointName,
      loras: selectedLoras,
      positivePrompt,
      negativePrompt: cfg.negativePromptBase,
      denoise: preset.denoise,
      guidance: preset.guidance,
      steps: preset.steps,
      sampler: preset.sampler,
      scheduler: preset.scheduler,
      seed,
    });

    console.log(
      `[AvatorPlat-ColabRefiner] 提交 FLUX 实拍精修 (${prepared.width}x${prepared.height}, strength=${params.strength}, denoise=${preset.denoise}, guidance=${preset.guidance}, ckpt=${checkpointName}, loras=${selectedLoras.map((l) => `${l.name}:${l.strength}`).join(',') || 'none'})`
    );

    const outBuf = await submitAndPollComfyImage(
      baseUrl,
      workflow,
      params.timeoutMs || 240_000,
      doFetch
    );
    const imageUrl = await saveBufferToMedia(outBuf, 'png', 'real-refine');
    const elapsedMs = Date.now() - startedAt;

    return {
      imageUrl,
      modelLabel: `Colab FLUX 真拍精修 (${preset.label} · denoise ${preset.denoise})`,
      meta: {
        strength: params.strength,
        denoise: preset.denoise,
        guidance: preset.guidance,
        steps: preset.steps,
        checkpointName,
        loraNames: selectedLoras.map((l) => l.name),
        sourceCandidateId: params.sourceCandidateId,
        elapsedMs,
        refinedAt: new Date().toISOString(),
      },
    };
  });
}
