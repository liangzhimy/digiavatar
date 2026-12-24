import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { MEDIA_DIR, PROJECT_ROOT, YOLIOKU_MEDIA_DIR } from '../paths.js';
import { resolveLookbookImagePath, resolvePoseImagePath } from './imageProvider.js';
import type {
  ProviderSettings,
  VideoAspectRatio,
  VideoProviderType,
  VideoResolution,
} from '../types.js';
import {
  generateVideoViaMiniMaxComfy,
  normalizeVideoResolution,
} from './minimaxComfy.js';

export const OFFICIAL_BYTEPLUS_ARK_BASE_URL =
  'https://ark.ap-southeast.bytepluses.com/api/v3';
export const DEFAULT_SEEDANCE_MODEL = 'dreamina-seedance-2-5-260628';

export interface VideoGenerationRequest {
  prompt: string;
  aspectRatio: VideoAspectRatio;
  durationSec: number;
  resolution: VideoResolution;
  firstFrameUrl?: string;
  lastFrameUrl?: string;
  strictFirstLastFrame?: boolean;
  referenceImageUrls?: string[];
  settings: ProviderSettings;
  onProgress?: (stage: string) => void;
}

export function resolveMaxDurationForModel(
  model: string,
  provider: VideoProviderType = 'volcengine-seedance'
): number {
  if (provider === 'minimax-h3') return 15;
  if (/seedance-2-5/i.test(model)) return 30;
  return 15;
}

export function buildSeedanceContentItems(params: {
  cleanPrompt: string;
  effectiveModel: string;
  aspectRatio: VideoAspectRatio;
  firstFrameUri?: string;
  lastFrameUri?: string;
  referenceUris: string[];
  strictFirstLastFrame?: boolean;
}): {
  contentItems: Array<Record<string, unknown>>;
  effectiveRatio: string;
  omniTaskType?: string;
} {
  const contentItems: Array<Record<string, unknown>> = [
    { type: 'text', text: params.cleanPrompt },
  ];
  const isSeedance25 = /seedance-2-5/i.test(params.effectiveModel);
  let effectiveRatio: string = params.aspectRatio;
  let omniTaskType: string | undefined;

  const useStrictFL2V =
    Boolean(params.firstFrameUri) &&
    (params.referenceUris.length === 0 || Boolean(params.strictFirstLastFrame));

  if (useStrictFL2V && params.firstFrameUri) {
    contentItems.push({
      type: 'image_url',
      image_url: { url: params.firstFrameUri },
      role: 'first_frame',
    });
    if (params.lastFrameUri) {
      contentItems.push({
        type: 'image_url',
        image_url: { url: params.lastFrameUri },
        role: 'last_frame',
      });
    }
    if (isSeedance25) effectiveRatio = 'adaptive';
    return { contentItems, effectiveRatio, omniTaskType };
  }

  // 多图参考模式：若同时带有首/尾帧，将其并入参考队列首尾，确保主体与场景连续性
  const mergedRefs: string[] = [];
  const pushUnique = (u?: string) => {
    if (u && !mergedRefs.includes(u) && mergedRefs.length < 9) {
      mergedRefs.push(u);
    }
  };
  pushUnique(params.firstFrameUri);
  for (const uri of params.referenceUris) pushUnique(uri);
  pushUnique(params.lastFrameUri);

  for (const uri of mergedRefs) {
    contentItems.push({
      type: 'image_url',
      image_url: { url: uri },
      role: 'reference_image',
    });
  }
  if (isSeedance25 && mergedRefs.length > 0) {
    omniTaskType = 'r2v';
  }
  return { contentItems, effectiveRatio, omniTaskType };
}

export interface VideoGenerationResult {
  videoUrl: string;
  providerUsed: VideoProviderType;
  modelUsed: string;
  resolutionUsed: VideoResolution;
  durationSecUsed: number;
}

function resolvePixelSize(
  aspectRatio: VideoAspectRatio,
  resolution: VideoResolution
): string {
  const table: Record<VideoResolution, Record<VideoAspectRatio, string>> = {
    '480p': {
      '16:9': '854x480',
      '4:3': '640x480',
      '1:1': '480x480',
      '3:4': '480x640',
      '9:16': '480x854',
    },
    '720p': {
      '16:9': '1280x720',
      '4:3': '960x720',
      '1:1': '720x720',
      '3:4': '720x960',
      '9:16': '720x1280',
    },
    '1080p': {
      '16:9': '1920x1080',
      '4:3': '1440x1080',
      '1:1': '1080x1080',
      '3:4': '1080x1440',
      '9:16': '1080x1920',
    },
  };
  return table[resolution]?.[aspectRatio] || table['480p']['9:16'];
}

function resolvePublicMediaBaseUrl(): string | undefined {
  const explicit = (process.env.PUBLIC_MEDIA_BASE_URL || '').trim().replace(/\/+$/, '');
  if (explicit && /^https?:\/\//i.test(explicit)) return explicit;
  const tunnelFile =
    (process.env.PUBLIC_MEDIA_TUNNEL_FILE || '').trim() ||
    path.join(PROJECT_ROOT, 'public_media_tunnel_url.txt');
  try {
    if (fsSync.existsSync(tunnelFile)) {
      const raw = fsSync.readFileSync(tunnelFile, 'utf8').trim().replace(/\/+$/, '');
      if (raw && /^https?:\/\//i.test(raw)) return raw;
    }
  } catch {
    // fallback to data URI
  }
  return undefined;
}

async function resolveImageToUriOrDataUri(rawUrl?: string): Promise<string | undefined> {
  const clean = (rawUrl || '').trim();
  if (!clean || /\.svg(\?|$)/i.test(clean) || /^data:image\/svg/i.test(clean)) {
    return undefined;
  }
  if (/^data:image\//i.test(clean)) return clean;
  if (/^(?:https?|asset):\/\//i.test(clean)) return clean;

  if (
    clean.startsWith('/media/') ||
    clean.startsWith('/yolioku-media/') ||
    clean.startsWith('/lookbook/') ||
    clean.startsWith('/poses/')
  ) {
    const publicBase = resolvePublicMediaBaseUrl();
    if (publicBase && clean.startsWith('/media/')) {
      return `${publicBase}${clean.split('?')[0]}`;
    }
    const fp = clean.startsWith('/lookbook/')
      ? resolveLookbookImagePath(clean)
      : clean.startsWith('/poses/')
        ? resolvePoseImagePath(clean)
        : path.join(
            clean.startsWith('/yolioku-media/') ? YOLIOKU_MEDIA_DIR : MEDIA_DIR,
            path.basename(clean.split('?')[0]!)
          );
    if (!fp) return undefined;
    try {
      const rawBuf = await fs.readFile(fp);
      // 自动将大图压为高画质 JPEG（<= 1280px），将首尾帧双图 base64 请求体从 ~10MB 降至 ~300KB，彻底避免网关 400 body size limit
      const optimized = await sharp(rawBuf)
        .rotate()
        .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 88, mozjpeg: true })
        .toBuffer();
      return `data:image/jpeg;base64,${optimized.toString('base64')}`;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

async function downloadRemoteVideoToLocalMedia(
  remoteUrl: string,
  prefix = 'video-clip'
): Promise<string> {
  if (!/^https?:\/\//i.test(remoteUrl)) return remoteUrl;
  try {
    await fs.mkdir(MEDIA_DIR, { recursive: true });
    const resp = await fetch(remoteUrl);
    if (!resp.ok) return remoteUrl;
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.byteLength < 512) return remoteUrl;
    const filename = `${prefix}-${crypto.randomUUID().slice(0, 10)}.mp4`;
    await fs.writeFile(path.join(MEDIA_DIR, filename), buf);
    return `/media/${filename}`;
  } catch {
    return remoteUrl;
  }
}

export function isModelArkCompatibleEndpoint(params: {
  baseUrl: string;
  apiKey?: string;
  apiFormat?: string;
}): boolean {
  const cleanBase = (params.baseUrl || '').trim().replace(/\/+$/, '');
  const cleanKey = (params.apiKey || '').trim();
  const format = (params.apiFormat || 'auto').trim().toLowerCase();
  if (format === 'openai-videos') return false;
  if (format === 'ark-tasks') return true;
  if (/ark\.[a-z0-9-]+\.(?:bytepluses\.com|volces\.com)/i.test(cleanBase)) return true;
  if (/^zc-/i.test(cleanKey)) return true;
  if (/\/api\/v3(?:\/contents\/generations\/tasks)?$/i.test(cleanBase)) return true;
  if (/\/contents\/generations\/tasks$/i.test(cleanBase)) return true;
  return false;
}

export function resolveArkTasksEndpoints(
  rawBase: string,
  isArkCompat: boolean
): string[] {
  const clean = rawBase
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/contents\/generations\/tasks$/i, '')
    .replace(/\/videos?\/generations$/i, '');

  if (isArkCompat) {
    if (/\/api\/v3$/i.test(clean)) return [`${clean}/contents/generations/tasks`];
    if (/\/v1$/i.test(clean)) {
      return [
        `${clean.replace(/\/v1$/i, '')}/api/v3/contents/generations/tasks`,
        `${clean}/contents/generations/tasks`,
      ];
    }
    return [
      `${clean}/api/v3/contents/generations/tasks`,
      `${clean}/contents/generations/tasks`,
    ];
  }

  const out = [`${clean}/contents/generations/tasks`];
  if (/\/v1$/i.test(clean)) {
    out.push(`${clean.replace(/\/v1$/i, '')}/api/v3/contents/generations/tasks`);
  }
  return out;
}

export function normalizeSeedanceModel(
  rawModel: string,
  baseUrl: string,
  durationSec: number,
  apiKey: string
): string {
  const clean = rawModel.trim();
  const isArk = isModelArkCompatibleEndpoint({ baseUrl, apiKey });
  if (!isArk) return clean || DEFAULT_SEEDANCE_MODEL;
  if (!clean) return DEFAULT_SEEDANCE_MODEL;
  const lower = clean.toLowerCase();
  if (lower === 'seedance-2.5-flash' || lower === 'seedance-2-5-flash') {
    return 'dreamina-seedance-2-5-flash-261115';
  }
  if (lower === 'seedance-2.5' || lower.startsWith('seedance-1-5') || lower.startsWith('doubao-seedance-1-5')) {
    return 'dreamina-seedance-2-5-260628';
  }
  if (lower === 'seedance-2.0-fast' || lower === 'seedance-2.0-flash') {
    return durationSec > 15 ? 'dreamina-seedance-2-5-260628' : 'dreamina-seedance-2-0-fast-260128';
  }
  if (lower === 'seedance-2.0') {
    return durationSec > 15 ? 'dreamina-seedance-2-5-260628' : 'dreamina-seedance-2-0-260128';
  }
  return clean;
}

export function extractVideoUrlFromPollPayload(
  payload: Record<string, unknown>
): { status: 'succeeded' | 'failed' | 'pending'; videoUrl?: string; rawStatus?: string } {
  const rawStatus = String(
    payload.status ||
      payload.task_status ||
      payload.state ||
      (payload.data && typeof payload.data === 'object'
        ? (payload.data as Record<string, unknown>).status ||
          (payload.data as Record<string, unknown>).state
        : '') ||
      ''
  ).toLowerCase();

  const contentObj =
    payload.content && typeof payload.content === 'object'
      ? (payload.content as Record<string, unknown>)
      : undefined;
  const dataObj =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : undefined;
  const dataArr = Array.isArray(payload.data)
    ? (payload.data as Array<Record<string, unknown>>)
    : undefined;
  const outputObj =
    payload.output && typeof payload.output === 'object'
      ? (payload.output as Record<string, unknown>)
      : undefined;

  const candidateUrl =
    (typeof contentObj?.video_url === 'string' && contentObj.video_url) ||
    (typeof payload.video_url === 'string' && payload.video_url) ||
    (typeof payload.url === 'string' && payload.url) ||
    (typeof dataObj?.video_url === 'string' && dataObj.video_url) ||
    (typeof dataObj?.url === 'string' && dataObj.url) ||
    (typeof dataArr?.[0]?.url === 'string' && dataArr[0].url) ||
    (typeof outputObj?.video_url === 'string' && outputObj.video_url) ||
    undefined;

  if (
    candidateUrl &&
    (!rawStatus || ['succeeded', 'success', 'completed', 'done', 'finished'].includes(rawStatus))
  ) {
    return { status: 'succeeded', videoUrl: candidateUrl, rawStatus };
  }
  if (['failed', 'fail', 'cancelled', 'canceled', 'expired', 'error'].includes(rawStatus)) {
    return { status: 'failed', rawStatus };
  }
  return { status: 'pending', rawStatus };
}

async function safeParseJson(resp: Response): Promise<{
  parsed: Record<string, unknown> | null;
  rawText: string;
}> {
  const rawText = await resp.text().catch(() => '');
  const trimmed = rawText.trim();
  if (!trimmed) return { parsed: null, rawText };
  try {
    const obj = JSON.parse(trimmed);
    return {
      parsed: obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null,
      rawText,
    };
  } catch {
    return { parsed: null, rawText };
  }
}

export function resolveEffectiveVideoProvider(
  settings: ProviderSettings
): VideoProviderType {
  if (settings.videoProvider === 'minimax-h3') {
    return 'minimax-h3';
  }
  // 默认 Seedance；若 Seedance 未配 Key 且 MiniMax 地址或隧道文件显式配置则自动切到 MiniMax-H3
  const hasSeedanceKey = Boolean(
    settings.seedanceApiKey?.trim() ||
      process.env.ARK_API_KEY?.trim() ||
      process.env.SEEDANCE_API_KEY?.trim()
  );
  if (
    !hasSeedanceKey &&
    (process.env.MINIMAX_H3_BASE_URL ||
      process.env.MINIMAX_H3_TUNNEL_FILE ||
      settings.minimaxBaseUrl)?.trim()
  ) {
    return 'minimax-h3';
  }
  return 'volcengine-seedance';
}

async function generateViaSeedance(
  req: VideoGenerationRequest
): Promise<VideoGenerationResult> {
  const { settings } = req;
  const apiKey = (
    settings.seedanceApiKey?.trim() ||
    process.env.ARK_API_KEY?.trim() ||
    process.env.SEEDANCE_API_KEY?.trim() ||
    ''
  ).trim();
  if (!apiKey) {
    throw new Error('未配置视频引擎密钥（ARK_API_KEY / SEEDANCE_API_KEY），请在服务端 .env 中配置后重试');
  }

  const rawBase = (
    settings.seedanceBaseUrl?.trim() ||
    process.env.SEEDANCE_BASE_URL?.trim() ||
    process.env.ARK_BASE_URL?.trim() ||
    OFFICIAL_BYTEPLUS_ARK_BASE_URL
  )
    .trim()
    .replace(/\/+$/, '');

  const apiFormat = settings.seedanceApiFormat || 'auto';
  const isOfficialArk = isModelArkCompatibleEndpoint({
    baseUrl: rawBase,
    apiKey,
    apiFormat,
  });

  const effectiveModel = normalizeSeedanceModel(
    settings.seedanceModel || process.env.SEEDANCE_MODEL || DEFAULT_SEEDANCE_MODEL,
    rawBase,
    req.durationSec,
    apiKey
  );

  let effectiveResolution = normalizeVideoResolution(req.resolution, '480p');
  if (
    /seedance-2-5-flash|seedance-2-0-fast|seedance-2-0-mini/i.test(effectiveModel) &&
    effectiveResolution === '1080p'
  ) {
    effectiveResolution = '720p';
  }

  const minDur = /seedance-2-/i.test(effectiveModel) ? 4 : 2;
  const maxDur = resolveMaxDurationForModel(effectiveModel, 'volcengine-seedance');
  const clampedDur = Math.max(minDur, Math.min(maxDur, Math.round(req.durationSec || 5)));

  req.onProgress?.('正在编码人物参考图、锚点帧与分镜参数…');

  const firstFrameUri = await resolveImageToUriOrDataUri(req.firstFrameUrl);
  const lastFrameUri =
    req.lastFrameUrl && req.firstFrameUrl && req.lastFrameUrl.trim() === req.firstFrameUrl.trim()
      ? firstFrameUri
      : await resolveImageToUriOrDataUri(req.lastFrameUrl);
  const resolvedRefUris = (
    await Promise.all(
      (req.referenceImageUrls || []).slice(0, 9).map((u) => resolveImageToUriOrDataUri(u))
    )
  ).filter((u): u is string => Boolean(u));

  const cleanPrompt = req.prompt
    .replace(/\s*--(?:rs|resolution|rt|ratio|dur|duration)\s+\S+/gi, '')
    .replace(/<Picture\s*(\d+)>/gi, '@图片$1')
    .trim();

  const { contentItems, effectiveRatio, omniTaskType } = buildSeedanceContentItems({
    cleanPrompt,
    effectiveModel,
    aspectRatio: req.aspectRatio,
    firstFrameUri,
    lastFrameUri,
    referenceUris: resolvedRefUris,
    strictFirstLastFrame: req.strictFirstLastFrame,
  });

  const pollIntervalMs = /^zc-/i.test(apiKey) ? 30_000 : 5_000;
  const maxPollAttempts = Math.max(12, Math.ceil((15 * 60 * 1000) / pollIntervalMs));

  // 协议 A：Ark / ModelArk 原生异步任务接口
  if (apiFormat === 'auto' || apiFormat === 'ark-tasks') {
    const endpoints = resolveArkTasksEndpoints(rawBase, isOfficialArk);
    for (const endpoint of endpoints) {
      req.onProgress?.('正在向视频渲染集群提交任务…');
      const buildPayload = (includeOmni = true): Record<string, unknown> =>
        isOfficialArk
          ? {
              model: effectiveModel,
              content: contentItems,
              resolution: effectiveResolution,
              ratio: effectiveRatio,
              duration: clampedDur,
              generate_audio: true,
              ...(includeOmni && omniTaskType ? { omni_reference_task_type: omniTaskType } : {}),
            }
          : {
              model: effectiveModel,
              content: contentItems.map((it, idx) =>
                idx === 0 && it.type === 'text'
                  ? {
                      type: 'text',
                      text: `${cleanPrompt}\n--rs ${effectiveResolution} --ratio ${req.aspectRatio} --dur ${clampedDur}`,
                    }
                  : it
              ),
            };

      let createResp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(buildPayload(true)),
      });

      if (!createResp.ok && [400, 422].includes(createResp.status) && omniTaskType) {
        const errProbe = await safeParseJson(createResp);
        if (/omni_reference_task_type/i.test(errProbe.rawText)) {
          createResp = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify(buildPayload(false)),
          });
        } else {
          const msg =
            (errProbe.parsed?.error as Record<string, unknown> | undefined)?.message ||
            errProbe.rawText.slice(0, 220) ||
            `HTTP ${createResp.status}`;
          throw new Error(`视频任务提交失败：${String(msg)}`);
        }
      }

      if (createResp.ok) {
        const { parsed: taskData } = await safeParseJson(createResp);
        if (!taskData) {
          throw new Error('视频接口返回空响应');
        }
        const immediate = extractVideoUrlFromPollPayload(taskData);
        if (immediate.status === 'succeeded' && immediate.videoUrl) {
          req.onProgress?.('正在下载并保存高清成片…');
          const localUrl = await downloadRemoteVideoToLocalMedia(immediate.videoUrl);
          return {
            videoUrl: localUrl,
            providerUsed: 'volcengine-seedance',
            modelUsed: effectiveModel,
            resolutionUsed: effectiveResolution,
            durationSecUsed: clampedDur,
          };
        }

        const taskId = String(
          taskData.id ||
            taskData.task_id ||
            (taskData.data && typeof taskData.data === 'object'
              ? (taskData.data as Record<string, unknown>).id ||
                (taskData.data as Record<string, unknown>).task_id
              : '') ||
            ''
        ).trim();

        if (taskId) {
          req.onProgress?.('正在渲染镜头画面与人物动态…');
          for (let i = 0; i < maxPollAttempts; i++) {
            await new Promise((r) => setTimeout(r, pollIntervalMs));
            const pollResp = await fetch(`${endpoint}/${taskId}`, {
              headers: { Authorization: `Bearer ${apiKey}` },
            });
            if (!pollResp.ok) {
              if (pollResp.status === 429) {
                await new Promise((r) => setTimeout(r, Math.min(30_000, pollIntervalMs)));
              }
              continue;
            }
            const { parsed: pollJson } = await safeParseJson(pollResp);
            if (!pollJson) continue;
            const status = extractVideoUrlFromPollPayload(pollJson);
            if (status.status === 'succeeded' && status.videoUrl) {
              req.onProgress?.('渲染完成，正在保存成片…');
              const localUrl = await downloadRemoteVideoToLocalMedia(status.videoUrl);
              return {
                videoUrl: localUrl,
                providerUsed: 'volcengine-seedance',
                modelUsed: effectiveModel,
                resolutionUsed: effectiveResolution,
                durationSecUsed: clampedDur,
              };
            }
            if (status.status === 'failed') {
              const errMsg =
                (pollJson.error as Record<string, unknown> | undefined)?.message ||
                status.rawStatus ||
                '渲染任务失败';
              throw new Error(`视频渲染未成功：${String(errMsg)}`);
            }
          }
          throw new Error('视频渲染等待超时，请稍后重试');
        }
        break;
      }

      if (isOfficialArk && createResp.status !== 404) {
        const errBody = await safeParseJson(createResp);
        const msg =
          (errBody.parsed?.error as Record<string, unknown> | undefined)?.message ||
          errBody.rawText.slice(0, 220) ||
          `HTTP ${createResp.status}`;
        throw new Error(`视频任务提交失败 (${createResp.status})：${String(msg)}`);
      }
    }
  }

  // 协议 B：OpenAI 兼容 /v1/videos/generations
  if (!isOfficialArk && (apiFormat === 'auto' || apiFormat === 'openai-videos')) {
    let v1Base = rawBase
      .replace(/\/contents\/generations\/tasks$/i, '')
      .replace(/\/videos?\/generations$/i, '');
    try {
      const u = new URL(v1Base);
      if (!u.pathname || u.pathname === '/') v1Base = `${v1Base}/v1`;
    } catch {
      // keep v1Base
    }
    const genEndpoint = `${v1Base}/videos/generations`;
    const bodyPayload: Record<string, unknown> = {
      model: effectiveModel,
      prompt: cleanPrompt,
      resolution: effectiveResolution,
      size: resolvePixelSize(req.aspectRatio, effectiveResolution),
      aspect_ratio: req.aspectRatio,
      duration: clampedDur,
    };
    if (resolvedRefUris.length > 0 && !req.strictFirstLastFrame) {
      bodyPayload.reference_images = resolvedRefUris;
    } else if (firstFrameUri) {
      bodyPayload.image = firstFrameUri;
      if (lastFrameUri) {
        bodyPayload.last_frame = lastFrameUri;
      }
    }

    const createResp = await fetch(genEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(bodyPayload),
    });
    if (!createResp.ok) {
      const errBody = await safeParseJson(createResp);
      throw new Error(`视频中继接口返回异常 (${createResp.status})：${errBody.rawText.slice(0, 200)}`);
    }
    const { parsed: createJson } = await safeParseJson(createResp);
    if (!createJson) throw new Error('视频中继接口返回空内容');

    const immediate = extractVideoUrlFromPollPayload(createJson);
    if (immediate.status === 'succeeded' && immediate.videoUrl) {
      const localUrl = await downloadRemoteVideoToLocalMedia(immediate.videoUrl);
      return {
        videoUrl: localUrl,
        providerUsed: 'volcengine-seedance',
        modelUsed: effectiveModel,
        resolutionUsed: effectiveResolution,
        durationSecUsed: clampedDur,
      };
    }

    const taskId = String(createJson.id || createJson.task_id || '').trim();
    if (taskId) {
      let useTasksPath = false;
      for (let i = 0; i < maxPollAttempts; i++) {
        await new Promise((r) => setTimeout(r, pollIntervalMs));
        const pollUrl = useTasksPath ? `${v1Base}/tasks/${taskId}` : `${genEndpoint}/${taskId}`;
        let pollResp = await fetch(pollUrl, { headers: { Authorization: `Bearer ${apiKey}` } });
        if (pollResp.status === 404 && !useTasksPath) {
          useTasksPath = true;
          pollResp = await fetch(`${v1Base}/tasks/${taskId}`, {
            headers: { Authorization: `Bearer ${apiKey}` },
          });
        }
        if (!pollResp.ok) continue;
        const { parsed: pollJson } = await safeParseJson(pollResp);
        if (!pollJson) continue;
        const status = extractVideoUrlFromPollPayload(pollJson);
        if (status.status === 'succeeded' && status.videoUrl) {
          const localUrl = await downloadRemoteVideoToLocalMedia(status.videoUrl);
          return {
            videoUrl: localUrl,
            providerUsed: 'volcengine-seedance',
            modelUsed: effectiveModel,
            resolutionUsed: effectiveResolution,
            durationSecUsed: clampedDur,
          };
        }
        if (status.status === 'failed') {
          throw new Error('视频渲染任务失败，请重试');
        }
      }
    }
  }

  throw new Error('视频渲染服务暂不可用，请检查服务端视频引擎配置');
}

export async function generateVideoWithProvider(
  req: VideoGenerationRequest
): Promise<VideoGenerationResult> {
  const provider = resolveEffectiveVideoProvider(req.settings);
  if (provider === 'minimax-h3') {
    req.onProgress?.('正在通过算力队列提交视频渲染…');
    const out = await generateVideoViaMiniMaxComfy({
      prompt: req.prompt,
      aspectRatio: req.aspectRatio,
      durationSec: req.durationSec,
      resolution: req.resolution,
      firstFrameUrl: req.firstFrameUrl,
      lastFrameUrl: req.lastFrameUrl,
      strictFirstLastFrame: req.strictFirstLastFrame,
      referenceImageUrls: req.referenceImageUrls,
      customBaseUrl: req.settings.minimaxBaseUrl,
      steps: req.settings.minimaxSteps,
      onProgress: req.onProgress,
    });
    return {
      videoUrl: out.videoUrl,
      providerUsed: 'minimax-h3',
      modelUsed: out.modelUsed,
      resolutionUsed: out.resolutionUsed,
      durationSecUsed: out.durationSecUsed,
    };
  }

  return generateViaSeedance(req);
}
