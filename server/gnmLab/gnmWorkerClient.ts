import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from '../paths.js';

export const GNM_TUNNEL_FILE = path.join(PROJECT_ROOT, 'current_gnm_tunnel_url.txt');

let lastKnownGnmRemoteOnline = false;

export function getLastKnownGnmRemoteOnline(): boolean {
  return lastKnownGnmRemoteOnline;
}

export interface GnmWorkerHealth {
  reachable: boolean;
  baseUrl: string;
  gpu?: string;
  vramMb?: number;
  jaxVersion?: string;
  jaxDevices?: string[];
  mitsubaVariant?: string;
  modelsLoaded?: string[];
  presets?: {
    expressions: string[];
    genders: string[];
    ethnicities: string[];
    sampleVideos: Array<{ id: string; label: string }>;
  };
  error?: string;
  checkedAt: string;
}

export interface GnmOpenxrSummary {
  top: Array<{ index: number; label: string; value: number }>;
  weights68: number[];
}

export interface GnmPoseDeg {
  yaw: number;
  pitch: number;
  roll: number;
}

export interface GnmFaceMetrics {
  faceShape: string;
  profileLabel: string;
  faceAspectRatio: number;
  jawTaperRatio: number;
  profileDepthRatio: number;
  recommendedHairstyles: string[];
  avoidHairstyles: string[];
  summary: string;
}

export interface GnmFitIdentityResponse {
  quality: 'fast' | 'high';
  identity: number[];
  expression: number[];
  rotations: number[][];
  translation: number[];
  poseDeg: GnmPoseDeg;
  vertexCount: number;
  faceMetrics?: GnmFaceMetrics;
  overlayPngBase64: string;
  landmarksPngBase64: string;
  canonicalClayPngBase64: string;
  canonicalDepthPngBase64: string;
  objText: string;
  openxr: GnmOpenxrSummary;
  timingSec: number;
}

export interface GnmTransferPoseRequest {
  referenceImageBase64: string;
  targetIdentity: number[];
  expressionScale?: number;
  width?: number;
  height?: number;
}

export interface GnmTransferPoseResponse {
  poseDeg: GnmPoseDeg;
  tags: string[];
  openxr: GnmOpenxrSummary;
  clayPngBase64: string;
  depthPngBase64: string;
  normalPngBase64: string;
  timingSec: number;
}

export interface GnmRenderPriorRequest {
  identity?: number[];
  blendIdentity?: number[];
  blendWeight?: number;
  sampleRandomIdentity?: { gender: string; ethnicity: string; seed?: number };
  yawDeg?: number;
  pitchDeg?: number;
  rollDeg?: number;
  eyeYawDeg?: number;
  eyePitchDeg?: number;
  expressionPreset?: string;
  expressionIntensity?: number;
  width?: number;
  height?: number;
  includeObj?: boolean;
}

export interface GnmRenderPriorResponse {
  clayPngBase64: string;
  depthPngBase64: string;
  normalPngBase64: string;
  effectiveIdentity: number[];
  openxr: GnmOpenxrSummary;
  objText?: string;
  timingSec: number;
}

export interface GnmTrackVideoRequest {
  videoBase64?: string;
  sampleVideoId?: string;
  targetIdentity?: number[];
  maxFrames?: number;
  fps?: number;
}

export interface GnmTrackVideoResponse {
  frameCount: number;
  fps: number;
  comparisonMp4Base64: string;
  openxrTimeline: {
    frameCount: number;
    fps: number;
    blendshapeCount: number;
    topChannels: Array<{
      index: number;
      label: string;
      peak: number;
      mean: number;
      series: number[];
    }>;
    frames: number[][];
  };
  poseTimeline: GnmPoseDeg[];
  timingSec: number;
}

export interface GnmAnalyzePoseRequest {
  images: Array<{ id: string; label: string; imageBase64: string }>;
}

export interface GnmAnalyzePoseItemResult {
  id: string;
  label: string;
  detected: boolean;
  poseDeg?: GnmPoseDeg;
  meanSigmaPx?: number;
  tags?: string[];
  topOpenxr?: Array<{ index: number; label: string; value: number }>;
  landmarksPngBase64?: string;
  error?: string;
  timingSec: number;
}

export interface GnmAnalyzePoseResponse {
  items: GnmAnalyzePoseItemResult[];
  timingSec: number;
}

export function resolveGnmWorkerBaseUrl(explicitUrl?: string, tunnelFile = GNM_TUNNEL_FILE): string {
  const cleanExplicit = (explicitUrl || '').trim().replace(/\/+$/, '');
  if (cleanExplicit && cleanExplicit.toLowerCase() !== 'auto') {
    return cleanExplicit;
  }

  const envUrl = (process.env.GNM_WORKER_BASE_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && envUrl.toLowerCase() !== 'auto') {
    return envUrl;
  }

  try {
    if (fs.existsSync(tunnelFile)) {
      const firstLine = fs
        .readFileSync(tunnelFile, 'utf8')
        .trim()
        .split(/\r?\n/)[0]
        ?.trim()
        .replace(/\/+$/, '');
      if (firstLine && /^https?:\/\//i.test(firstLine)) {
        return firstLine;
      }
    }
  } catch {
    // ignore unreadable tunnel file
  }

  return 'http://127.0.0.1:8190';
}

export function saveGnmWorkerBaseUrl(url: string, tunnelFile = GNM_TUNNEL_FILE): string {
  const clean = url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/.+/i.test(clean)) {
    throw new Error('请输入合法的 http:// 或 https:// GNM 算力服务地址');
  }
  fs.writeFileSync(tunnelFile, `${clean}\n`, 'utf8');
  return clean;
}

async function fetchGnmJson<T>(
  baseUrl: string,
  endpoint: string,
  opts: {
    method?: 'GET' | 'POST';
    body?: unknown;
    timeoutMs?: number;
    fetchFn?: typeof fetch;
  } = {}
): Promise<T> {
  const fetchFn = opts.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 120_000);
  try {
    const resp = await fetchFn(`${baseUrl}${endpoint}`, {
      method: opts.method ?? 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'AvatorPlat-GNM-Lab/1.0',
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
    const text = await resp.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }
    if (!resp.ok) {
      const detail =
        (parsed && typeof parsed.detail === 'string' && parsed.detail) ||
        (parsed && typeof parsed.error === 'string' && parsed.error) ||
        `HTTP ${resp.status}`;
      throw new Error(`GNM 算力服务返回错误：${detail}`);
    }
    if (!parsed) {
      throw new Error('GNM 算力服务返回了非 JSON 响应');
    }
    lastKnownGnmRemoteOnline = true;
    return parsed as T;
  } catch (err) {
    lastKnownGnmRemoteOnline = false;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('调用 GNM 3D 算力超时，请检查 Colab 实例是否仍在运行');
    }
    if (err instanceof Error && /GNM 算力服务/.test(err.message)) {
      throw err;
    }
    throw new Error(
      `无法连接 GNM 3D 算力服务（${baseUrl}）：${err instanceof Error ? err.message : String(err)}`
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function probeGnmWorkerHealth(opts?: {
  baseUrl?: string;
  fetchFn?: typeof fetch;
  tunnelFile?: string;
}): Promise<GnmWorkerHealth> {
  const baseUrl = resolveGnmWorkerBaseUrl(opts?.baseUrl, opts?.tunnelFile);
  const checkedAt = new Date().toISOString();
  try {
    const data = await fetchGnmJson<Record<string, unknown>>(baseUrl, '/health', {
      method: 'GET',
      timeoutMs: 8_000,
      fetchFn: opts?.fetchFn,
    });
    const reachable = Boolean(data.ok);
    lastKnownGnmRemoteOnline = reachable;
    return {
      reachable,
      baseUrl,
      gpu: typeof data.gpu === 'string' ? data.gpu : undefined,
      vramMb: typeof data.vramMb === 'number' ? data.vramMb : undefined,
      jaxVersion: typeof data.jaxVersion === 'string' ? data.jaxVersion : undefined,
      jaxDevices: Array.isArray(data.jaxDevices) ? (data.jaxDevices as string[]) : undefined,
      mitsubaVariant: typeof data.mitsubaVariant === 'string' ? data.mitsubaVariant : undefined,
      modelsLoaded: Array.isArray(data.modelsLoaded) ? (data.modelsLoaded as string[]) : undefined,
      presets: data.presets as GnmWorkerHealth['presets'],
      checkedAt,
    };
  } catch (err) {
    lastKnownGnmRemoteOnline = false;
    return {
      reachable: false,
      baseUrl,
      error: err instanceof Error ? err.message : String(err),
      checkedAt,
    };
  }
}

export async function callGnmFitIdentity(
  payload: { imageBase64: string; quality?: 'fast' | 'high' },
  opts?: { baseUrl?: string; fetchFn?: typeof fetch; tunnelFile?: string }
): Promise<GnmFitIdentityResponse> {
  const baseUrl = resolveGnmWorkerBaseUrl(opts?.baseUrl, opts?.tunnelFile);
  return fetchGnmJson<GnmFitIdentityResponse>(baseUrl, '/gnm/fit-identity', {
    body: payload,
    timeoutMs: 300_000,
    fetchFn: opts?.fetchFn,
  });
}

export async function callGnmRenderPrior(
  payload: GnmRenderPriorRequest,
  opts?: { baseUrl?: string; fetchFn?: typeof fetch; tunnelFile?: string }
): Promise<GnmRenderPriorResponse> {
  const baseUrl = resolveGnmWorkerBaseUrl(opts?.baseUrl, opts?.tunnelFile);
  return fetchGnmJson<GnmRenderPriorResponse>(baseUrl, '/gnm/render-prior', {
    body: payload,
    timeoutMs: 90_000,
    fetchFn: opts?.fetchFn,
  });
}

export async function callGnmTrackVideo(
  payload: GnmTrackVideoRequest,
  opts?: { baseUrl?: string; fetchFn?: typeof fetch; tunnelFile?: string }
): Promise<GnmTrackVideoResponse> {
  const baseUrl = resolveGnmWorkerBaseUrl(opts?.baseUrl, opts?.tunnelFile);
  return fetchGnmJson<GnmTrackVideoResponse>(baseUrl, '/gnm/track-video', {
    body: payload,
    timeoutMs: 300_000,
    fetchFn: opts?.fetchFn,
  });
}

export async function callGnmAnalyzePose(
  payload: GnmAnalyzePoseRequest,
  opts?: { baseUrl?: string; fetchFn?: typeof fetch; tunnelFile?: string }
): Promise<GnmAnalyzePoseResponse> {
  const baseUrl = resolveGnmWorkerBaseUrl(opts?.baseUrl, opts?.tunnelFile);
  return fetchGnmJson<GnmAnalyzePoseResponse>(baseUrl, '/gnm/analyze-pose', {
    body: payload,
    timeoutMs: 180_000,
    fetchFn: opts?.fetchFn,
  });
}

export async function callGnmTransferPose(
  payload: GnmTransferPoseRequest,
  opts?: { baseUrl?: string; fetchFn?: typeof fetch; tunnelFile?: string }
): Promise<GnmTransferPoseResponse> {
  const baseUrl = resolveGnmWorkerBaseUrl(opts?.baseUrl, opts?.tunnelFile);
  return fetchGnmJson<GnmTransferPoseResponse>(baseUrl, '/gnm/transfer-pose', {
    body: payload,
    timeoutMs: 90_000,
    fetchFn: opts?.fetchFn,
  });
}
