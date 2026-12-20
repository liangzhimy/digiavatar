import fs from 'node:fs';
import path from 'node:path';
import {
  isRenderableGnmMesh,
  loadOfflineExpressionRig,
  parseObjFile,
  renderOfflineGnmPrior,
  type ParsedObjMesh,
} from './gnmOfflineRenderer.js';
import { callGnmRenderPrior, type GnmOpenxrSummary } from './gnmWorkerClient.js';

// ============================================================================
// GNM Offline-First Mold Hub (Plan 2 + Plan 1 + 4-Tier Graceful Fallback)
//
// Tier 1 (Plan 2): Local CPU 3D Offline Rig (persona/neutral mesh + expression delta, ∞ angles)
// Tier 2 (Plan 1): Static Persona Pack Priors / Static 100-Mold Library (0ms instant disk hit)
// Tier 3 (Cloud):  Remote L4 Live GNM Worker (optional upgrade when Colab is online)
// Tier 4A (Pose):  Local CPU 3D Pose-Only Angle Guide (neutral mesh rotated to exact yaw/pitch/roll)
// Tier 4B (Direct): Zero-mold direct image-gen fallback (works even with zero 3D assets)
// ============================================================================

export type GnmMoldMode =
  | 'auto-offline'
  | 'offline-3d-rig'
  | 'static-library'
  | 'remote-live'
  | 'direct-no-mold';

export type ResolvedMoldSource =
  | 'offline-3d-rig'
  | 'static-persona-pack'
  | 'static-library'
  | 'remote-l4'
  | 'offline-3d-pose-only'
  | 'direct-no-mold';

export interface GnmOfflineEngineStatus {
  ready: boolean;
  rigReady: boolean;
  rigExpressionCount: number;
  rigExpressions: string[];
  staticMoldCount: number;
  personaObjIds: string[];
  remoteOnline: boolean;
  recommendedMode: GnmMoldMode;
  activeTierLabel: string;
}

export interface StaticMoldEntry {
  id: string;
  expressionPreset: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  clayFile: string;
  depthFile: string;
}

export interface StaticMoldManifest {
  version: number;
  builtAt: string;
  count?: number;
  entries: StaticMoldEntry[];
}

export interface ResolveOfflineFirstMoldPriorParams {
  labDir: string;
  personaId?: string;
  expressionPreset: string;
  expressionIntensity?: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  eyeYawDeg?: number;
  eyePitchDeg?: number;
  moldMode?: GnmMoldMode;
  identityVector?: number[];
  remoteOnline?: boolean;
  width?: number;
  height?: number;
  includeObj?: boolean;
  renderPriorFn?: typeof callGnmRenderPrior;
}

export interface ResolveOfflineFirstMoldPriorDeps {
  fetchFn?: typeof fetch;
  tunnelFile?: string;
  onRemoteFailure?: () => void;
}

export interface ResolvedMoldPriorResult {
  source: ResolvedMoldSource;
  clayPng?: Buffer;
  depthPng?: Buffer;
  normalPng?: Buffer;
  objText?: string;
  openxr?: GnmOpenxrSummary;
  hasExpressionLock: boolean;
  timingMs: number;
  note: string;
}

const MAX_ANGULAR_MATCH_DISTANCE = 28;

export function normalizeGnmMoldMode(input?: unknown): GnmMoldMode {
  if (
    input === 'offline-3d-rig' ||
    input === 'static-library' ||
    input === 'remote-live' ||
    input === 'direct-no-mold'
  ) {
    return input;
  }
  return 'auto-offline';
}

function safePersonaDirName(personaId: string): string {
  return personaId.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function resolveLabMediaPath(labDir: string, mediaUrl: string): string | null {
  if (!mediaUrl || !mediaUrl.startsWith('/gnm-lab-media/')) return null;
  const rel = mediaUrl.slice('/gnm-lab-media/'.length);
  const abs = path.resolve(labDir, rel);
  const root = path.resolve(labDir);
  if (!abs.startsWith(root + path.sep)) return null;
  return fs.existsSync(abs) ? abs : null;
}

function tryLoadRenderableObj(filePath: string): ParsedObjMesh | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const mesh = parseObjFile(filePath);
    return isRenderableGnmMesh(mesh) ? mesh : null;
  } catch {
    return null;
  }
}

/**
 * Locates a valid, renderable local `.obj` file for a persona across:
 * 1. `<labDir>/state.json` (`identities[personaId].objUrl`)
 * 2. `<labDir>/identities/${personaId}*.obj`
 * 3. `<labDir>/identity-packs/${personaId}/*.obj`
 */
export function findPersonaLocalObjPath(labDir: string, personaId?: string): string | null {
  const pid = (personaId || '').trim();
  if (!pid) return null;

  // 1. Check state.json identities[pid].objUrl
  const statePath = path.join(labDir, 'state.json');
  if (fs.existsSync(statePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8')) as {
        identities?: Record<string, { objUrl?: string }>;
      };
      const objUrl = parsed?.identities?.[pid]?.objUrl;
      if (typeof objUrl === 'string' && objUrl.trim()) {
        const resolved = resolveLabMediaPath(labDir, objUrl.trim());
        if (resolved && tryLoadRenderableObj(resolved)) {
          return resolved;
        }
      }
    } catch {
      // ignore malformed state.json
    }
  }

  const safeId = safePersonaDirName(pid);

  // 2. Scan <labDir>/identities/${personaId}*.obj
  const identitiesDir = path.join(labDir, 'identities');
  if (fs.existsSync(identitiesDir)) {
    try {
      const entries = fs.readdirSync(identitiesDir, { withFileTypes: true });
      const candidates = entries
        .filter(
          (ent) =>
            ent.isFile() &&
            ent.name.endsWith('.obj') &&
            (ent.name === `${pid}.obj` ||
              ent.name === `${safeId}.obj` ||
              ent.name.startsWith(`${pid}-`) ||
              ent.name.startsWith(`${safeId}-`))
        )
        .map((ent) => path.join(identitiesDir, ent.name))
        .sort();
      for (const fp of candidates) {
        if (tryLoadRenderableObj(fp)) return fp;
      }
    } catch {
      // ignore unreadable directory
    }
  }

  // 3. Scan <labDir>/identity-packs/${personaId}/
  const packDir = path.join(labDir, 'identity-packs', safeId);
  if (fs.existsSync(packDir)) {
    try {
      const entries = fs.readdirSync(packDir, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isFile() && ent.name.endsWith('.obj')) {
          const fp = path.join(packDir, ent.name);
          if (tryLoadRenderableObj(fp)) return fp;
        }
      }
    } catch {
      // ignore unreadable directory
    }
  }

  return null;
}

/**
 * Lists all persona IDs that have a renderable local `.obj` file under `<labDir>`.
 */
export function listPersonaObjIds(labDir: string): string[] {
  const ids = new Set<string>();

  const statePath = path.join(labDir, 'state.json');
  if (fs.existsSync(statePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8')) as {
        identities?: Record<string, { objUrl?: string }>;
      };
      for (const [pid, prof] of Object.entries(parsed?.identities || {})) {
        if (typeof prof?.objUrl === 'string') {
          const fp = resolveLabMediaPath(labDir, prof.objUrl);
          if (fp && tryLoadRenderableObj(fp)) ids.add(pid);
        }
      }
    } catch {
      // ignore
    }
  }

  const identitiesDir = path.join(labDir, 'identities');
  if (fs.existsSync(identitiesDir)) {
    try {
      for (const ent of fs.readdirSync(identitiesDir, { withFileTypes: true })) {
        if (!ent.isFile() || !ent.name.endsWith('.obj')) continue;
        const fp = path.join(identitiesDir, ent.name);
        if (!tryLoadRenderableObj(fp)) continue;
        const stem = ent.name.slice(0, -4);
        // Handle `<personaId>-<timestamp>.obj` (where timestamp is base36 suffix) or `<personaId>.obj`
        // Keep full stem if not already matched by state.json
        const existingMatch = Array.from(ids).some(
          (id) => stem === id || stem.startsWith(`${id}-`)
        );
        if (!existingMatch) {
          ids.add(stem);
        }
      }
    } catch {
      // ignore
    }
  }

  const packsRoot = path.join(labDir, 'identity-packs');
  if (fs.existsSync(packsRoot)) {
    try {
      for (const ent of fs.readdirSync(packsRoot, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const subDir = path.join(packsRoot, ent.name);
        const hasObj = fs
          .readdirSync(subDir, { withFileTypes: true })
          .some((f) => f.isFile() && f.name.endsWith('.obj') && tryLoadRenderableObj(path.join(subDir, f.name)));
        if (hasObj) ids.add(ent.name);
      }
    } catch {
      // ignore
    }
  }

  return Array.from(ids).sort();
}

export function getStaticMoldLibraryDir(labDir: string): string {
  return path.join(labDir, 'preset-molds');
}

function loadStaticMoldManifestFromDir(dir: string): StaticMoldEntry[] {
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<StaticMoldManifest>;
    if (!Array.isArray(parsed?.entries)) return [];
    return parsed.entries.filter(
      (e): e is StaticMoldEntry =>
        Boolean(e) &&
        typeof e.expressionPreset === 'string' &&
        typeof e.clayFile === 'string' &&
        typeof e.depthFile === 'string' &&
        typeof e.yawDeg === 'number' &&
        typeof e.pitchDeg === 'number' &&
        typeof e.rollDeg === 'number'
    );
  } catch {
    return [];
  }
}

function angularDistance(
  a: { yawDeg: number; pitchDeg: number; rollDeg: number },
  b: { yawDeg: number; pitchDeg: number; rollDeg: number }
): number {
  return (
    Math.abs(a.yawDeg - b.yawDeg) +
    Math.abs(a.pitchDeg - b.pitchDeg) * 1.2 +
    Math.abs(a.rollDeg - b.rollDeg) * 0.8
  );
}

function matchClosestStaticEntry(
  entries: StaticMoldEntry[],
  expressionPreset: string,
  target: { yawDeg: number; pitchDeg: number; rollDeg: number }
): { entry: StaticMoldEntry; distance: number } | null {
  const exprKey = (expressionPreset || 'NEUTRAL').trim().toUpperCase();
  let best: { entry: StaticMoldEntry; distance: number } | null = null;
  for (const entry of entries) {
    if (entry.expressionPreset.trim().toUpperCase() !== exprKey) continue;
    const dist = angularDistance(entry, target);
    if (dist <= MAX_ANGULAR_MATCH_DISTANCE && (!best || dist < best.distance)) {
      best = { entry, distance: dist };
    }
  }
  return best;
}

function tryMatchPersonaPackPriors(
  labDir: string,
  personaId: string | undefined,
  expressionPreset: string,
  target: { yawDeg: number; pitchDeg: number; rollDeg: number }
): { clayPng: Buffer; depthPng: Buffer; matchId: string; distance: number } | null {
  const pid = (personaId || '').trim();
  if (!pid) return null;
  const safeId = safePersonaDirName(pid);
  const packDir = path.join(labDir, 'identity-packs', safeId);
  if (!fs.existsSync(packDir)) return null;

  // 1. Check `<labDir>/identity-packs/<personaId>/priors/manifest.json`
  const priorsDir = path.join(packDir, 'priors');
  const manifestEntries = loadStaticMoldManifestFromDir(priorsDir);
  if (manifestEntries.length > 0) {
    const hit = matchClosestStaticEntry(manifestEntries, expressionPreset, target);
    if (hit) {
      const clayPath = path.resolve(priorsDir, hit.entry.clayFile);
      const depthPath = path.resolve(priorsDir, hit.entry.depthFile);
      if (fs.existsSync(clayPath) && fs.existsSync(depthPath)) {
        return {
          clayPng: fs.readFileSync(clayPath),
          depthPng: fs.readFileSync(depthPath),
          matchId: hit.entry.id,
          distance: hit.distance,
        };
      }
    }
  }

  // 2. Check `<labDir>/identity-packs/<personaId>/identity.json` (`priors[]`)
  const identityJsonPath = path.join(packDir, 'identity.json');
  if (fs.existsSync(identityJsonPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(identityJsonPath, 'utf8')) as {
        priors?: Array<{
          presetKey?: string;
          expressionPreset?: string;
          yawDeg?: number;
          pitchDeg?: number;
          rollDeg?: number;
          clayUrl?: string;
          depthUrl?: string;
        }>;
      };
      const priors = Array.isArray(parsed?.priors) ? parsed.priors : [];
      const exprKey = (expressionPreset || 'NEUTRAL').trim().toUpperCase();
      let best: {
        clayPath: string;
        depthPath: string;
        matchId: string;
        distance: number;
      } | null = null;

      for (const p of priors) {
        if (!p || typeof p.expressionPreset !== 'string') continue;
        if (p.expressionPreset.trim().toUpperCase() !== exprKey) continue;
        const dist = angularDistance(
          {
            yawDeg: typeof p.yawDeg === 'number' ? p.yawDeg : 0,
            pitchDeg: typeof p.pitchDeg === 'number' ? p.pitchDeg : 0,
            rollDeg: typeof p.rollDeg === 'number' ? p.rollDeg : 0,
          },
          target
        );
        if (dist > MAX_ANGULAR_MATCH_DISTANCE) continue;
        const clayPath = p.clayUrl ? resolveLabMediaPath(labDir, p.clayUrl) : null;
        const depthPath = p.depthUrl ? resolveLabMediaPath(labDir, p.depthUrl) : null;
        if (clayPath && depthPath && (!best || dist < best.distance)) {
          best = {
            clayPath,
            depthPath,
            matchId: p.presetKey || exprKey,
            distance: dist,
          };
        }
      }
      if (best) {
        return {
          clayPng: fs.readFileSync(best.clayPath),
          depthPng: fs.readFileSync(best.depthPath),
          matchId: best.matchId,
          distance: best.distance,
        };
      }
    } catch {
      // ignore malformed identity.json
    }
  }

  return null;
}

function tryMatchStaticLibrary(
  labDir: string,
  expressionPreset: string,
  target: { yawDeg: number; pitchDeg: number; rollDeg: number }
): { clayPng: Buffer; depthPng: Buffer; matchId: string; distance: number } | null {
  const presetDir = getStaticMoldLibraryDir(labDir);
  const entries = loadStaticMoldManifestFromDir(presetDir);
  if (entries.length === 0) return null;
  const hit = matchClosestStaticEntry(entries, expressionPreset, target);
  if (!hit) return null;
  const clayPath = path.resolve(presetDir, hit.entry.clayFile);
  const depthPath = path.resolve(presetDir, hit.entry.depthFile);
  if (!fs.existsSync(clayPath) || !fs.existsSync(depthPath)) return null;
  return {
    clayPng: fs.readFileSync(clayPath),
    depthPng: fs.readFileSync(depthPath),
    matchId: hit.entry.id,
    distance: hit.distance,
  };
}

/**
 * Inspects local offline 3D assets (Plan 2 rig, Plan 1 static library, persona .obj files)
 * combined with remote L4 reachability. Always reports `ready: true` because offline fallback never blocks!
 */
export function inspectOfflineEngineStatus(
  labDir: string,
  remoteOnline: boolean
): GnmOfflineEngineStatus {
  const rig = loadOfflineExpressionRig(labDir);
  const rigExpressions = rig ? rig.manifest.expressions : [];
  const rigReady = Boolean(rig && rigExpressions.length > 0);

  const staticEntries = loadStaticMoldManifestFromDir(getStaticMoldLibraryDir(labDir));
  const staticMoldCount = staticEntries.length;

  const personaObjIds = listPersonaObjIds(labDir);

  let recommendedMode: GnmMoldMode;
  let activeTierLabel: string;

  if (rigReady) {
    recommendedMode = 'offline-3d-rig';
    activeTierLabel = `本地 3D 离线引擎（${rigExpressions.length} 款表情 × 无限角度）`;
  } else if (staticMoldCount > 0) {
    recommendedMode = 'static-library';
    activeTierLabel = `本地静态 3D 模具库（${staticMoldCount} 枚 0 算力秒出）`;
  } else if (remoteOnline) {
    recommendedMode = 'remote-live';
    activeTierLabel = '云端 L4 实时 3D 引擎';
  } else if (personaObjIds.length > 0) {
    recommendedMode = 'auto-offline';
    activeTierLabel = `本地 3D 骨相角度引导（${personaObjIds.length} 位角色 · 免算力）`;
  } else {
    recommendedMode = 'auto-offline';
    activeTierLabel = '纯图直出离线模式（免 3D 算力）';
  }

  return {
    ready: true,
    rigReady,
    rigExpressionCount: rigExpressions.length,
    rigExpressions,
    staticMoldCount,
    personaObjIds,
    remoteOnline,
    recommendedMode,
    activeTierLabel,
  };
}

/**
 * Unified 4-Tier Offline-First Mold Resolver:
 * 1. Direct No-Mold (`direct-no-mold`)
 * 2. Tier 1 (Plan 2): Local Offline 3D Rig with Expression Delta (`offline-3d-rig`)
 * 3. Tier 2 (Plan 1): Static Persona Pack / Static 100-Mold Library (`static-persona-pack` / `static-library`)
 * 4. Tier 3 (Remote): Remote L4 Live GNM Worker (`remote-l4`)
 * 5. Tier 4A (Pose):  Local Offline 3D Pose-Only Angle Guide (`offline-3d-pose-only`)
 * 6. Tier 4B (Direct): Direct No-Mold Fallback (`direct-no-mold`)
 */
export async function resolveOfflineFirstMoldPrior(
  params: ResolveOfflineFirstMoldPriorParams,
  deps: ResolveOfflineFirstMoldPriorDeps = {}
): Promise<ResolvedMoldPriorResult> {
  const t0 = performance.now();
  const mode = normalizeGnmMoldMode(params.moldMode);
  const exprKey = (params.expressionPreset || 'NEUTRAL').trim().toUpperCase();
  const exprIntensity = Number.isFinite(params.expressionIntensity)
    ? (params.expressionIntensity as number)
    : 1.0;
  const width = params.width ?? 512;
  const height = params.height ?? 640;

  // 0. Explicit Direct No-Mold
  if (mode === 'direct-no-mold') {
    return {
      source: 'direct-no-mold',
      hasExpressionLock: false,
      timingMs: 0,
      note: '纯图直出模式',
    };
  }

  const rig = loadOfflineExpressionRig(params.labDir);
  const personaObjPath = findPersonaLocalObjPath(params.labDir, params.personaId);
  const personaMesh = personaObjPath ? tryLoadRenderableObj(personaObjPath) : null;

  // 1. Tier 1 (Plan 2 · Local Offline 3D Rig with Expression Delta)
  if (mode === 'auto-offline' || mode === 'offline-3d-rig') {
    const delta = exprKey === 'NEUTRAL' ? null : (rig?.deltas.get(exprKey) ?? null);
    const hasRigExpression = exprKey === 'NEUTRAL' || Boolean(delta);
    const hasMeshSource = Boolean(personaMesh || rig);

    if (hasRigExpression && hasMeshSource) {
      // Pick persona mesh when topology matches (or neutral expression), else rig neutral mesh
      let baseVertices: Float32Array;
      let faces: Uint32Array;
      if (
        personaMesh &&
        (!delta || personaMesh.vertices.length === delta.length)
      ) {
        baseVertices = personaMesh.vertices;
        faces = personaMesh.faces;
      } else if (rig) {
        baseVertices = rig.neutralVertices;
        faces = rig.faces;
      } else {
        baseVertices = personaMesh!.vertices;
        faces = personaMesh!.faces;
      }

      const rendered = await renderOfflineGnmPrior({
        baseVertices,
        faces,
        expressionDelta: delta,
        expressionIntensity: exprIntensity,
        yawDeg: params.yawDeg,
        pitchDeg: params.pitchDeg,
        rollDeg: params.rollDeg,
        width,
        height,
      });

      return {
        source: 'offline-3d-rig',
        clayPng: rendered.clayPng,
        depthPng: rendered.depthPng,
        hasExpressionLock: true,
        timingMs: rendered.timingMs,
        note: `本地 3D 离线引擎（${exprKey} · ${rendered.timingMs}ms）`,
      };
    }
  }

  // 2. Tier 2 (Plan 1 · Static Persona Pack / Static 100-Mold Library)
  if (mode === 'auto-offline' || mode === 'static-library') {
    const targetPose = {
      yawDeg: params.yawDeg,
      pitchDeg: params.pitchDeg,
      rollDeg: params.rollDeg,
    };
    const personaHit = tryMatchPersonaPackPriors(
      params.labDir,
      params.personaId,
      exprKey,
      targetPose
    );
    if (personaHit) {
      return {
        source: 'static-persona-pack',
        clayPng: personaHit.clayPng,
        depthPng: personaHit.depthPng,
        hasExpressionLock: true,
        timingMs: Math.round((performance.now() - t0) * 10) / 10,
        note: `角色离线资产包命中（${personaHit.matchId} · Δ${Math.round(personaHit.distance)}°）`,
      };
    }

    const libHit = tryMatchStaticLibrary(params.labDir, exprKey, targetPose);
    if (libHit) {
      return {
        source: 'static-library',
        clayPng: libHit.clayPng,
        depthPng: libHit.depthPng,
        hasExpressionLock: true,
        timingMs: Math.round((performance.now() - t0) * 10) / 10,
        note: `静态 3D 模具库命中（${libHit.matchId} · Δ${Math.round(libHit.distance)}°）`,
      };
    }
  }

  // 3. Tier 3 (Remote L4 Live)
  const shouldTryRemote =
    mode === 'remote-live' ||
    (mode === 'auto-offline' &&
      params.remoteOnline !== false &&
      Array.isArray(params.identityVector) &&
      params.identityVector.length > 0);

  if (shouldTryRemote) {
    const renderPrior = params.renderPriorFn ?? callGnmRenderPrior;
    try {
      const remoteResp = await renderPrior(
        {
          identity: params.identityVector,
          yawDeg: params.yawDeg,
          pitchDeg: params.pitchDeg,
          rollDeg: params.rollDeg,
          eyeYawDeg: params.eyeYawDeg ?? 0,
          eyePitchDeg: params.eyePitchDeg ?? 0,
          expressionPreset: exprKey,
          expressionIntensity: exprIntensity,
          width,
          height,
          includeObj: Boolean(params.includeObj),
        },
        { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
      );
      return {
        source: 'remote-l4',
        clayPng: Buffer.from(remoteResp.clayPngBase64, 'base64'),
        depthPng: Buffer.from(remoteResp.depthPngBase64, 'base64'),
        normalPng: remoteResp.normalPngBase64
          ? Buffer.from(remoteResp.normalPngBase64, 'base64')
          : undefined,
        objText: remoteResp.objText,
        openxr: remoteResp.openxr,
        hasExpressionLock: true,
        timingMs: Math.round((performance.now() - t0) * 10) / 10,
        note: `云端 L4 实时 3D 渲染（${exprKey}）`,
      };
    } catch (err) {
      deps.onRemoteFailure?.();
      if (mode === 'remote-live') {
        throw err;
      }
      // In auto-offline mode: catch gracefully and fall through to Tier 4!
    }
  }

  // 4A. Offline 3D Pose-Only Angle Guide (unlimited angle from local .obj or rig neutral mesh)
  if (personaMesh || rig) {
    const baseVertices = personaMesh ? personaMesh.vertices : rig!.neutralVertices;
    const faces = personaMesh ? personaMesh.faces : rig!.faces;
    const rendered = await renderOfflineGnmPrior({
      baseVertices,
      faces,
      expressionDelta: null,
      yawDeg: params.yawDeg,
      pitchDeg: params.pitchDeg,
      rollDeg: params.rollDeg,
      width,
      height,
    });
    return {
      source: 'offline-3d-pose-only',
      clayPng: rendered.clayPng,
      depthPng: rendered.depthPng,
      hasExpressionLock: false,
      timingMs: rendered.timingMs,
      note: '本地 3D 离线角度锁（无限角度骨相引导）',
    };
  }

  // 4B. Direct No-Mold Fallback
  return {
    source: 'direct-no-mold',
    hasExpressionLock: false,
    timingMs: 0,
    note: '本地纯图直出模式',
  };
}
