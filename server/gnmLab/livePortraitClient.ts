import fs from 'node:fs';
import path from 'node:path';
import { PROJECT_ROOT } from '../paths.js';
import { loadStore } from '../store.js';
import { loadImageUrlAsBuffer } from '../providers/imageProvider.js';
import { findPersonaFaceLockImageUrl, type GnmLabDeps } from './gnmLabService.js';

export const LIVEPORTRAIT_TUNNEL_FILE = path.join(
  PROJECT_ROOT,
  'current_liveportrait_tunnel_url.txt'
);

export interface LivePortraitHealth {
  reachable: boolean;
  baseUrl: string;
  wsBaseUrl: string;
  engine?: string;
  gpu?: string;
  vramMb?: number;
  modelLoaded?: boolean;
  cachedSources?: string[];
  error?: string;
  checkedAt: string;
}

export interface LivePortraitPrepareResult {
  ok: boolean;
  sourceId: string;
  personaName: string;
  width: number;
  height: number;
  timingMs: number;
  baseUrl: string;
  wsUrl: string;
}

export interface LivePortraitDeps extends GnmLabDeps {
  livePortraitTunnelFile?: string;
  livePortraitFetchFn?: typeof fetch;
  loadImageBufferFn?: typeof loadImageUrlAsBuffer;
}

export function normalizeLivePortraitUrl(raw: string): string {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?(\/.*)?$/i.test(trimmed)) {
    throw new Error('LivePortrait 服务地址格式无效，请填写 http:// 或 https:// 开头的地址');
  }
  return trimmed;
}

export function toLivePortraitWsUrl(baseUrl: string, sourceId?: string): string {
  const clean = (baseUrl || '').trim().replace(/\/+$/, '');
  if (!clean) return '';
  const wsBase = clean.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  const qs = sourceId ? `?sourceId=${encodeURIComponent(sourceId)}` : '';
  return `${wsBase}/ws/drive${qs}`;
}

export function resolveLivePortraitBaseUrl(tunnelFile = LIVEPORTRAIT_TUNNEL_FILE): string {
  const envUrl = (process.env.LIVEPORTRAIT_WORKER_URL || '').trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  try {
    if (fs.existsSync(tunnelFile)) {
      const txt = fs.readFileSync(tunnelFile, 'utf8').trim();
      if (txt) return txt.replace(/\/+$/, '');
    }
  } catch {
    // ignore
  }
  return '';
}

export function saveLivePortraitBaseUrl(
  rawUrl: string,
  tunnelFile = LIVEPORTRAIT_TUNNEL_FILE
): string {
  const normalized = normalizeLivePortraitUrl(rawUrl);
  if (!normalized) {
    if (fs.existsSync(tunnelFile)) {
      fs.unlinkSync(tunnelFile);
    }
    return '';
  }
  fs.writeFileSync(tunnelFile, `${normalized}\n`, 'utf8');
  return normalized;
}

export async function probeLivePortraitHealth(
  deps: LivePortraitDeps = {}
): Promise<LivePortraitHealth> {
  const tunnelFile = deps.livePortraitTunnelFile || LIVEPORTRAIT_TUNNEL_FILE;
  const fetchFn = deps.livePortraitFetchFn ?? fetch;
  const baseUrl = resolveLivePortraitBaseUrl(tunnelFile);
  const checkedAt = new Date().toISOString();

  if (!baseUrl) {
    return {
      reachable: false,
      baseUrl: '',
      wsBaseUrl: '',
      error: '尚未配置 Colab LivePortrait 实时服务地址',
      checkedAt,
    };
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const resp = await fetchFn(`${baseUrl}/health`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!resp.ok) {
      return {
        reachable: false,
        baseUrl,
        wsBaseUrl: toLivePortraitWsUrl(baseUrl),
        error: `Worker 返回 HTTP ${resp.status}`,
        checkedAt,
      };
    }
    const data = (await resp.json()) as {
      ok?: boolean;
      engine?: string;
      gpu?: string;
      vramMb?: number;
      modelLoaded?: boolean;
      cachedSources?: string[];
    };
    return {
      reachable: Boolean(data?.ok),
      baseUrl,
      wsBaseUrl: toLivePortraitWsUrl(baseUrl),
      engine: data?.engine,
      gpu: data?.gpu,
      vramMb: data?.vramMb,
      modelLoaded: data?.modelLoaded,
      cachedSources: Array.isArray(data?.cachedSources) ? data.cachedSources : [],
      checkedAt,
    };
  } catch (err) {
    return {
      reachable: false,
      baseUrl,
      wsBaseUrl: toLivePortraitWsUrl(baseUrl),
      error: err instanceof Error ? err.message : '无法连接 LivePortrait Worker',
      checkedAt,
    };
  }
}

export async function preparePersonaLivePortraitSource(
  personaId: string,
  deps: LivePortraitDeps = {}
): Promise<LivePortraitPrepareResult> {
  const tunnelFile = deps.livePortraitTunnelFile || LIVEPORTRAIT_TUNNEL_FILE;
  const fetchFn = deps.livePortraitFetchFn ?? fetch;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const baseUrl = resolveLivePortraitBaseUrl(tunnelFile);
  if (!baseUrl) {
    throw new Error('请先配置并启动 Colab LivePortrait 实时服务地址');
  }

  const store = (deps.loadStoreFn ?? loadStore)();
  const persona = store.personas.find((p) => p.id === personaId);
  if (!persona) {
    throw new Error('未找到对应的人设角色');
  }

  const faceUrl = findPersonaFaceLockImageUrl(persona) || persona.coverImageUrl;
  if (!faceUrl) {
    throw new Error('当前人设尚未完成锁脸定妆，请先生成锁脸母版照');
  }

  const buf = await loadBuf(faceUrl);
  if (!buf || buf.byteLength === 0) {
    throw new Error('读取人设锁脸图失败，请确认图片文件存在');
  }
  const imageBase64 = buf.toString('base64');

  const resp = await fetchFn(`${baseUrl}/prepare-source`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceId: persona.id,
      imageBase64,
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(errText || `LivePortrait 源图预加载失败 (HTTP ${resp.status})`);
  }

  const data = (await resp.json()) as {
    ok: boolean;
    sourceId: string;
    width: number;
    height: number;
    timingMs: number;
  };

  return {
    ok: Boolean(data.ok),
    sourceId: data.sourceId || persona.id,
    personaName: persona.name,
    width: data.width,
    height: data.height,
    timingMs: data.timingMs,
    baseUrl,
    wsUrl: toLivePortraitWsUrl(baseUrl, data.sourceId || persona.id),
  };
}
