import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { MEDIA_DIR, YOLIOKU_MEDIA_DIR } from '../paths.js';
import type { AspectRatio, ProviderSettings } from '../types.js';
import { normalizeBaseUrl } from './llmProvider.js';
import { ensureYoliokuImageCached } from '../yolioku/yoliokuService.js';

export interface GeneratedImageResult {
  imageUrl: string;
  modelLabel: string;
  aspectRatio: AspectRatio;
}

const IMAGE_HEADERS_TIMEOUT_MS = 180_000;

export function resolveImageApiSize(
  aspectRatio: AspectRatio,
  model: string,
  endpointUrl: string
): { primarySize: string; fallbackSize?: string } {
  const standard1080p =
    aspectRatio === '16:9'
      ? '1920x1080'
      : aspectRatio === '3:4'
        ? '1080x1440'
        : aspectRatio === '4:3'
          ? '1440x1080'
          : aspectRatio === '9:16'
            ? '1080x1920'
            : '1024x1024';

  const legacySize =
    aspectRatio === '16:9' || aspectRatio === '4:3'
      ? '1536x1024'
      : aspectRatio === '3:4' || aspectRatio === '9:16'
        ? '1024x1536'
        : '1024x1024';

  const isOfficialOpenAi = /(?:^|\/\/)api\.openai\.com(?:\/|$)/i.test(endpointUrl);
  if (isOfficialOpenAi && /^gpt-image-1(?:\.5)?$/i.test(model.trim())) {
    return { primarySize: legacySize };
  }
  return {
    primarySize: standard1080p,
    fallbackSize: standard1080p !== legacySize ? legacySize : undefined,
  };
}

export async function saveBufferToMedia(
  buffer: Buffer,
  ext = 'png',
  prefix = 'gen'
): Promise<string> {
  await fs.mkdir(MEDIA_DIR, { recursive: true });
  const hash = crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 12);
  const filename = `${prefix}-${Date.now().toString(36)}-${hash}.${ext}`;
  const fullPath = path.join(MEDIA_DIR, filename);
  await fs.writeFile(fullPath, buffer);
  return `/media/${filename}`;
}

export async function saveDataUrlToMedia(
  dataUrl: string,
  prefix = 'upload'
): Promise<string> {
  const match = (dataUrl || '').match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    throw new Error('无效的图片 Data URL 格式');
  }
  const mime = match[1]!.toLowerCase();
  const ext = mime.includes('jpeg') || mime.includes('jpg')
    ? 'jpg'
    : mime.includes('webp')
      ? 'webp'
      : 'png';
  const buf = Buffer.from(match[2]!, 'base64');
  return saveBufferToMedia(buf, ext, prefix);
}

export async function loadImageUrlAsBuffer(imageUrl: string): Promise<Buffer | null> {
  const clean = (imageUrl || '').trim();
  if (!clean) return null;

  const dataMatch = clean.match(/^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/);
  if (dataMatch) {
    return Buffer.from(dataMatch[1]!, 'base64');
  }

  if (clean.startsWith('/media/')) {
    const rel = clean.slice('/media/'.length).replace(/^\/+/, '');
    if (!rel || rel.includes('..') || rel.includes('/') || rel.includes('\\')) return null;
    try {
      return await fs.readFile(path.join(MEDIA_DIR, rel));
    } catch {
      return null;
    }
  }

  if (clean.startsWith('/yolioku-media/')) {
    const rel = clean.slice('/yolioku-media/'.length).replace(/^\/+/, '');
    if (!rel || rel.includes('..') || rel.includes('/') || rel.includes('\\')) return null;
    try {
      return await fs.readFile(path.join(YOLIOKU_MEDIA_DIR, rel));
    } catch {
      return null;
    }
  }

  if (clean.startsWith('/api/yolioku/image')) {
    try {
      const parsed = new URL(clean, 'http://localhost');
      const rawPath = parsed.searchParams.get('path') || '';
      if (!rawPath) return null;
      const cached = await ensureYoliokuImageCached(rawPath);
      return cached.buffer;
    } catch {
      return null;
    }
  }

  if (/^https?:\/\//i.test(clean)) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const resp = await fetch(clean, { signal: ctrl.signal });
      if (!resp.ok) return null;
      return Buffer.from(await resp.arrayBuffer());
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

export async function prepareRefPngBuffer(
  rawBuf: Buffer,
  opts?: { maxEdge?: number; cropRightFace?: boolean }
): Promise<Buffer> {
  let pipeline = sharp(rawBuf).rotate();
  const meta = await pipeline.metadata();
  const width = meta.width || 0;
  const height = meta.height || 0;

  if (opts?.cropRightFace && width > height * 1.35 && width >= 400 && height >= 200) {
    // 16:9 标准三视图右侧为唯一正面头部大特写区域，仅在作为锁脸参考且原图是横版三视图时裁取右侧头特区
    const cropLeft = Math.floor(width * 0.62);
    const cropWidth = Math.max(1, width - cropLeft);
    pipeline = pipeline.extract({ left: cropLeft, top: 0, width: cropWidth, height });
  }

  const maxEdge = opts?.maxEdge ?? 1440;
  return pipeline
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 7 })
    .toBuffer();
}

async function fetchImageEndpoint(
  url: string,
  init: RequestInit,
  signal?: AbortSignal
): Promise<{ ok: boolean; status: number; text: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('IMAGE_TIMEOUT')), IMAGE_HEADERS_TIMEOUT_MS);
  const onOuter = () => ctrl.abort(signal?.reason);
  signal?.addEventListener('abort', onOuter, { once: true });
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onOuter);
  }
}

async function extractImageBufferFromApiResponse(
  rawText: string
): Promise<Buffer> {
  const parsed = JSON.parse(rawText) as {
    data?: Array<{ url?: string; b64_json?: string }>;
    error?: { message?: string };
  };
  if (parsed.error?.message) {
    throw new Error(`生图服务返回错误：${parsed.error.message}`);
  }
  const first = parsed.data?.[0];
  if (first?.b64_json) {
    return Buffer.from(first.b64_json, 'base64');
  }
  if (first?.url) {
    const dl = await fetch(first.url);
    if (!dl.ok) {
      throw new Error(`下载生成图片失败 (${dl.status})`);
    }
    return Buffer.from(await dl.arrayBuffer());
  }
  throw new Error('生图响应中未包含有效图片数据');
}

export async function generateImageWithProvider(params: {
  prompt: string;
  aspectRatio: AspectRatio;
  referenceUrls?: string[];
  cropRightFaceUrls?: Set<string>;
  inputFidelity?: 'high' | 'low';
  settings: ProviderSettings;
  signal?: AbortSignal;
}): Promise<GeneratedImageResult> {
  const apiKey = params.settings.imageApiKey.trim();
  if (!apiKey) {
    throw new Error('尚未配置图片生成 API Key，请先在右上角「设置」中填入生图密钥');
  }

  const baseUrl = normalizeBaseUrl(params.settings.imageBaseUrl);
  const model = params.settings.imageModel.trim() || 'gpt-image-2.6';
  const { primarySize, fallbackSize } = resolveImageApiSize(
    params.aspectRatio,
    model,
    baseUrl
  );

  const refBuffers: Buffer[] = [];
  for (const url of (params.referenceUrls || []).slice(0, 6)) {
    const raw = await loadImageUrlAsBuffer(url);
    if (!raw) continue;
    const prepared = await prepareRefPngBuffer(raw, {
      maxEdge: 1440,
      cropRightFace: params.cropRightFaceUrls?.has(url),
    });
    refBuffers.push(prepared);
  }

  const isEdit = refBuffers.length > 0;
  const endpoint = isEdit ? `${baseUrl}/images/edits` : `${baseUrl}/images/generations`;

  const tryCall = async (size: string, includeFidelity: boolean) => {
    if (isEdit) {
      const form = new FormData();
      form.append('model', model);
      form.append('prompt', params.prompt);
      form.append('size', size);
      form.append('n', '1');
      if (includeFidelity && params.inputFidelity) {
        form.append('input_fidelity', params.inputFidelity);
      }
      refBuffers.forEach((buf, idx) => {
        const blob = new Blob([new Uint8Array(buf)], { type: 'image/png' });
        form.append(refBuffers.length === 1 ? 'image' : 'image[]', blob, `ref-${idx + 1}.png`);
      });
      return fetchImageEndpoint(
        endpoint,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}` },
          body: form,
        },
        params.signal
      );
    }

    return fetchImageEndpoint(
      endpoint,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          prompt: params.prompt,
          size,
          n: 1,
        }),
      },
      params.signal
    );
  };

  let res = await tryCall(primarySize, Boolean(params.inputFidelity));

  if (
    !res.ok &&
    (res.status === 400 || res.status === 422) &&
    /input_fidelity|unknown\s+param|unsupported/i.test(res.text)
  ) {
    res = await tryCall(primarySize, false);
  }

  if (
    !res.ok &&
    fallbackSize &&
    (res.status === 400 || res.status === 422) &&
    /size|dimension|invalid_value|1920x1080|1080x1440/i.test(res.text)
  ) {
    res = await tryCall(fallbackSize, false);
  }

  if (!res.ok) {
    const snippet = res.text.slice(0, 260);
    throw new Error(`图片生成接口请求失败 (${res.status})：${snippet}`);
  }

  const outBuf = await extractImageBufferFromApiResponse(res.text);
  const imageUrl = await saveBufferToMedia(outBuf, 'png', 'persona');
  return {
    imageUrl,
    modelLabel: model,
    aspectRatio: params.aspectRatio,
  };
}
