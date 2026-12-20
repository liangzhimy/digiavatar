import fs from 'node:fs';
import path from 'node:path';
import { GNM_LAB_DIR } from '../paths.js';
import type { GnmLabDeps } from './gnmLabService.js';
import {
  getStaticMoldLibraryDir,
  inspectOfflineEngineStatus,
  type GnmOfflineEngineStatus,
  type StaticMoldEntry,
  type StaticMoldManifest,
} from './gnmOfflineMoldHub.js';
import {
  computeExpressionDelta,
  getOfflineRigDir,
  loadOfflineExpressionRig,
  parseObjText,
  saveOfflineExpressionRig,
} from './gnmOfflineRenderer.js';
import {
  callGnmRenderPrior,
  getLastKnownGnmRemoteOnline,
  probeGnmWorkerHealth,
  resolveGnmWorkerBaseUrl,
} from './gnmWorkerClient.js';
import { GNM_ALLOWED_EXPRESSIONS } from './stickerScriptPlanner.js';

// ============================================================================
// GNM Web One-Click Offline 3D Asset Baker Service
// - Non-blocking incremental baking for:
//   1. Plan 2 Binary Offline Expression Rig (<labDir>/offline-rig/)
//      (NEUTRAL + 20 expression deltas at 17,821 vertices)
//   2. Plan 1 Static 100-Mold Library (<labDir>/preset-molds/)
//      (20 expressions × 5 golden angles = 100 clay + depth pairs)
// - 100% compatible with CLI scripts (scripts/bakeGnmRig.ts & bakeGnmMolds.ts)
// - Resume-safe, cancel-safe, concurrent-run guarded
// ============================================================================

export const EXPECTED_GNM_VERTEX_COUNT = 17_821;

export const GNM_REMOTE_UNREACHABLE_ERROR =
  '远程 3D 算力（Colab L4）当前未连接，请先在上方粘贴并连接最新的 Colab 隧道地址。';

export const GNM_GOLDEN_MOLD_ANGLES: ReadonlyArray<{
  key: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
}> = [
  { key: 'front', yawDeg: 0, pitchDeg: 0, rollDeg: 0 },
  { key: 'left30', yawDeg: -30, pitchDeg: 0, rollDeg: 0 },
  { key: 'right30', yawDeg: 30, pitchDeg: 0, rollDeg: 0 },
  { key: 'high18', yawDeg: -12, pitchDeg: 18, rollDeg: -6 },
  { key: 'low15', yawDeg: 14, pitchDeg: -15, rollDeg: 4 },
];

export type GnmOfflineBakeKind = 'rig' | 'molds';

export interface GnmOfflineBakeJob {
  kind: GnmOfflineBakeKind;
  status: 'idle' | 'running' | 'completed' | 'cancelled' | 'error';
  completed: number;
  total: number;
  skipped: number;
  currentLabel: string;
  startedAt?: string;
  updatedAt: string;
  finishedAt?: string;
  error?: string;
}

export interface GnmOfflineBakeOptions {
  resume?: boolean;
  force?: boolean;
  baseUrl?: string;
}

export type GnmOfflineBakeDeps = GnmLabDeps & {
  renderPriorFn?: typeof callGnmRenderPrior;
  probeHealthFn?: typeof probeGnmWorkerHealth;
};

export interface GnmOfflineBakeStatusResponse {
  offlineEngine: GnmOfflineEngineStatus;
  rigJob: GnmOfflineBakeJob;
  moldsJob: GnmOfflineBakeJob;
}

const BAKE_EXPRESSIONS = GNM_ALLOWED_EXPRESSIONS.filter((e) => e !== 'NEUTRAL');
const RIG_TOTAL_COUNT = BAKE_EXPRESSIONS.length; // 20
const MOLDS_TOTAL_COUNT = BAKE_EXPRESSIONS.length * GNM_GOLDEN_MOLD_ANGLES.length; // 100

function createIdleJob(kind: GnmOfflineBakeKind): GnmOfflineBakeJob {
  return {
    kind,
    status: 'idle',
    completed: 0,
    total: kind === 'rig' ? RIG_TOTAL_COUNT : MOLDS_TOTAL_COUNT,
    skipped: 0,
    currentLabel: '',
    updatedAt: new Date().toISOString(),
  };
}

const jobs: Record<GnmOfflineBakeKind, GnmOfflineBakeJob> = {
  rig: createIdleJob('rig'),
  molds: createIdleJob('molds'),
};

const cancelFlags: Record<GnmOfflineBakeKind, boolean> = {
  rig: false,
  molds: false,
};

const activeRunIds: Record<GnmOfflineBakeKind, number> = {
  rig: 0,
  molds: 0,
};

function cloneJob(kind: GnmOfflineBakeKind): GnmOfflineBakeJob {
  return { ...jobs[kind] };
}

function patchJob(
  kind: GnmOfflineBakeKind,
  runId: number,
  patch: Partial<Omit<GnmOfflineBakeJob, 'kind'>>
): void {
  if (activeRunIds[kind] !== runId) return;
  Object.assign(jobs[kind], patch, { updatedAt: new Date().toISOString() });
}

function isCancelledRun(kind: GnmOfflineBakeKind, runId: number): boolean {
  return cancelFlags[kind] || activeRunIds[kind] !== runId;
}

function isRemoteConnectionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /无法连接 GNM 3D 算力|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|fetch failed|network|超时|当前未连接/i.test(
    msg
  );
}

function saveStaticMoldManifest(outDir: string, entriesMap: Map<string, StaticMoldEntry>): void {
  const entries = Array.from(entriesMap.values()).sort((a, b) => a.id.localeCompare(b.id));
  const manifest: StaticMoldManifest = {
    version: 1,
    builtAt: new Date().toISOString(),
    count: entries.length,
    entries,
  };
  const manifestPath = path.join(outDir, 'manifest.json');
  const tmp = `${manifestPath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmp, manifestPath);
}

async function ensureWorkerReachable(
  baseUrl: string,
  deps?: GnmOfflineBakeDeps
): Promise<void> {
  // When unit tests inject a mocked renderPriorFn without probeHealthFn, skip live HTTP /health check
  if (deps?.renderPriorFn && !deps?.probeHealthFn) {
    return;
  }
  const probe = deps?.probeHealthFn ?? probeGnmWorkerHealth;
  const health = await probe({
    baseUrl,
    fetchFn: deps?.fetchFn,
    tunnelFile: deps?.tunnelFile,
  });
  if (!health.reachable) {
    throw new Error(GNM_REMOTE_UNREACHABLE_ERROR);
  }
}

export function getOfflineBakeStatus(deps?: {
  labDir?: string;
  remoteOnline?: boolean;
}): GnmOfflineBakeStatusResponse {
  const labDir = deps?.labDir || GNM_LAB_DIR;
  const remoteOnline =
    typeof deps?.remoteOnline === 'boolean' ? deps.remoteOnline : getLastKnownGnmRemoteOnline();
  return {
    offlineEngine: inspectOfflineEngineStatus(labDir, remoteOnline),
    rigJob: cloneJob('rig'),
    moldsJob: cloneJob('molds'),
  };
}

export function cancelOfflineBakeJob(kind: GnmOfflineBakeKind): GnmOfflineBakeJob {
  cancelFlags[kind] = true;
  if (jobs[kind].status === 'running') {
    const now = new Date().toISOString();
    jobs[kind] = {
      ...jobs[kind],
      status: 'cancelled',
      currentLabel:
        kind === 'rig'
          ? '已取消离线骨架烘焙（已完成进度已保存）'
          : '已取消静态模具库烘焙（已完成模具已保存）',
      updatedAt: now,
      finishedAt: now,
    };
  }
  return cloneJob(kind);
}

async function runOfflineRigBakeTask(
  runId: number,
  opts: { resume: boolean; force: boolean; baseUrl?: string },
  deps: GnmOfflineBakeDeps
): Promise<void> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const rigDir = getOfflineRigDir(labDir);
  const baseUrl = resolveGnmWorkerBaseUrl(opts.baseUrl, deps.tunnelFile);
  const renderPrior = deps.renderPriorFn ?? callGnmRenderPrior;
  const callOpts = {
    baseUrl,
    fetchFn: deps.fetchFn,
    tunnelFile: deps.tunnelFile,
  };

  try {
    patchJob('rig', runId, { currentLabel: '正在检测远程 3D 算力（Colab L4）连接...' });
    await ensureWorkerReachable(baseUrl, deps);
    if (isCancelledRun('rig', runId)) {
      const now = new Date().toISOString();
      patchJob('rig', runId, {
        status: 'cancelled',
        currentLabel: '已取消离线骨架烘焙（已完成进度已保存）',
        finishedAt: now,
      });
      return;
    }

    const existingRig = opts.resume && !opts.force ? loadOfflineExpressionRig(labDir) : null;
    const deltas = new Map<string, Float32Array>();
    let neutralVertices: Float32Array;
    let faces: Uint32Array;

    if (existingRig && existingRig.manifest.vertexCount === EXPECTED_GNM_VERTEX_COUNT) {
      neutralVertices = existingRig.neutralVertices;
      faces = existingRig.faces;
      for (const [k, v] of existingRig.deltas.entries()) {
        deltas.set(k, v);
      }
      patchJob('rig', runId, {
        currentLabel: `已复用本地 NEUTRAL 骨相基座（已有 ${deltas.size} 款表情缓存）`,
      });
    } else {
      patchJob('rig', runId, {
        currentLabel: '正在提取 NEUTRAL 标准 3D 骨相基座（17,821 顶点）...',
      });
      const neutralResp = await renderPrior(
        {
          yawDeg: 0,
          pitchDeg: 0,
          rollDeg: 0,
          expressionPreset: 'NEUTRAL',
          expressionIntensity: 1.0,
          width: 512,
          height: 640,
          includeObj: true,
        },
        callOpts
      );
      if (isCancelledRun('rig', runId)) {
        const now = new Date().toISOString();
        patchJob('rig', runId, {
          status: 'cancelled',
          currentLabel: '已取消离线骨架烘焙（已完成进度已保存）',
          finishedAt: now,
        });
        return;
      }
      if (!neutralResp.objText) {
        throw new Error('远程 3D 算力未返回 NEUTRAL 网格数据（objText 为空）');
      }
      const neutralMesh = parseObjText(neutralResp.objText);
      if (neutralMesh.vertexCount !== EXPECTED_GNM_VERTEX_COUNT) {
        throw new Error(
          `NEUTRAL 顶点数校验失败：期望 ${EXPECTED_GNM_VERTEX_COUNT}，实际 ${neutralMesh.vertexCount}`
        );
      }
      neutralVertices = neutralMesh.vertices;
      faces = neutralMesh.faces;
      saveOfflineExpressionRig({
        labDir,
        neutralVertices,
        faces,
        deltas,
        sourceUrl: baseUrl,
      });
    }

    let completed = 0;
    let skipped = 0;

    for (let i = 0; i < BAKE_EXPRESSIONS.length; i += 1) {
      if (isCancelledRun('rig', runId)) {
        const now = new Date().toISOString();
        patchJob('rig', runId, {
          status: 'cancelled',
          completed,
          skipped,
          currentLabel: '已取消离线骨架烘焙（已完成进度已保存）',
          finishedAt: now,
        });
        return;
      }

      const preset = BAKE_EXPRESSIONS[i]!;
      const deltaPath = path.join(rigDir, 'deltas', `${preset}.f32`);
      if (opts.resume && !opts.force && deltas.has(preset) && fs.existsSync(deltaPath)) {
        skipped += 1;
        completed += 1;
        patchJob('rig', runId, {
          completed,
          skipped,
          currentLabel: `已跳过 ${preset}（缓存命中 · ${completed}/${RIG_TOTAL_COUNT}）`,
        });
        continue;
      }

      patchJob('rig', runId, {
        completed,
        skipped,
        currentLabel: `正在烘焙表情骨架 ${preset}（${i + 1}/${RIG_TOTAL_COUNT}）...`,
      });

      const resp = await renderPrior(
        {
          yawDeg: 0,
          pitchDeg: 0,
          rollDeg: 0,
          expressionPreset: preset,
          expressionIntensity: 1.0,
          width: 512,
          height: 640,
          includeObj: true,
        },
        callOpts
      );

      if (activeRunIds.rig !== runId) {
        return;
      }

      if (!resp.objText) {
        throw new Error(`表情 ${preset} 未返回网格数据（objText 为空）`);
      }
      const exprMesh = parseObjText(resp.objText);
      if (exprMesh.vertexCount !== EXPECTED_GNM_VERTEX_COUNT) {
        throw new Error(
          `表情 ${preset} 顶点数不一致：期望 ${EXPECTED_GNM_VERTEX_COUNT}，实际 ${exprMesh.vertexCount}`
        );
      }

      const delta = computeExpressionDelta(neutralVertices, exprMesh.vertices);
      deltas.set(preset, delta);

      // Persist incrementally so cancel / network drops preserve all baked progress
      saveOfflineExpressionRig({
        labDir,
        neutralVertices,
        faces,
        deltas,
        sourceUrl: baseUrl,
      });

      completed += 1;
      if (isCancelledRun('rig', runId)) {
        const now = new Date().toISOString();
        patchJob('rig', runId, {
          status: 'cancelled',
          completed,
          skipped,
          currentLabel: '已取消离线骨架烘焙（已完成进度已保存）',
          finishedAt: now,
        });
        return;
      }

      patchJob('rig', runId, {
        completed,
        skipped,
        currentLabel: `已保存 ${preset}（${completed}/${RIG_TOTAL_COUNT}）`,
      });
    }

    const finalManifest = saveOfflineExpressionRig({
      labDir,
      neutralVertices,
      faces,
      deltas,
      sourceUrl: baseUrl,
    });

    const now = new Date().toISOString();
    patchJob('rig', runId, {
      status: 'completed',
      completed: RIG_TOTAL_COUNT,
      skipped,
      currentLabel: `离线 3D 表情骨架烘焙完成（共 ${finalManifest.expressions.length} 款表情）`,
      finishedAt: now,
    });
  } catch (err) {
    if (isCancelledRun('rig', runId)) {
      const now = new Date().toISOString();
      patchJob('rig', runId, {
        status: 'cancelled',
        currentLabel: '已取消离线骨架烘焙（已完成进度已保存）',
        finishedAt: now,
      });
      return;
    }
    const rawMsg = err instanceof Error ? err.message : String(err || '离线骨架烘焙失败');
    const errorMsg = isRemoteConnectionError(err) ? GNM_REMOTE_UNREACHABLE_ERROR : rawMsg;
    const now = new Date().toISOString();
    patchJob('rig', runId, {
      status: 'error',
      currentLabel: '离线骨架烘焙失败',
      error: errorMsg,
      finishedAt: now,
    });
  }
}

export function startOfflineRigBakeJob(
  opts: GnmOfflineBakeOptions = {},
  deps: GnmOfflineBakeDeps = {}
): GnmOfflineBakeJob {
  if (jobs.rig.status === 'running') {
    return cloneJob('rig');
  }

  const force = Boolean(opts.force);
  const resume = force ? false : (opts.resume ?? true);
  const now = new Date().toISOString();
  const runId = activeRunIds.rig + 1;
  activeRunIds.rig = runId;
  cancelFlags.rig = false;

  jobs.rig = {
    kind: 'rig',
    status: 'running',
    completed: 0,
    total: RIG_TOTAL_COUNT,
    skipped: 0,
    currentLabel: '正在启动 3D 离线表情骨架烘焙任务...',
    startedAt: now,
    updatedAt: now,
  };

  void runOfflineRigBakeTask(runId, { resume, force, baseUrl: opts.baseUrl }, deps);

  return cloneJob('rig');
}

async function runOfflineMoldsBakeTask(
  runId: number,
  opts: { resume: boolean; force: boolean; baseUrl?: string },
  deps: GnmOfflineBakeDeps
): Promise<void> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const outDir = getStaticMoldLibraryDir(labDir);
  const baseUrl = resolveGnmWorkerBaseUrl(opts.baseUrl, deps.tunnelFile);
  const renderPrior = deps.renderPriorFn ?? callGnmRenderPrior;
  const callOpts = {
    baseUrl,
    fetchFn: deps.fetchFn,
    tunnelFile: deps.tunnelFile,
  };

  try {
    patchJob('molds', runId, { currentLabel: '正在检测远程 3D 算力（Colab L4）连接...' });
    await ensureWorkerReachable(baseUrl, deps);
    if (isCancelledRun('molds', runId)) {
      const now = new Date().toISOString();
      patchJob('molds', runId, {
        status: 'cancelled',
        currentLabel: '已取消静态模具库烘焙（已完成模具已保存）',
        finishedAt: now,
      });
      return;
    }

    fs.mkdirSync(outDir, { recursive: true });

    const entriesMap = new Map<string, StaticMoldEntry>();
    const manifestPath = path.join(outDir, 'manifest.json');
    if (opts.resume && !opts.force && fs.existsSync(manifestPath)) {
      try {
        const existing = JSON.parse(
          fs.readFileSync(manifestPath, 'utf8')
        ) as Partial<StaticMoldManifest>;
        if (Array.isArray(existing.entries)) {
          for (const e of existing.entries) {
            if (
              e &&
              e.id &&
              typeof e.clayFile === 'string' &&
              typeof e.depthFile === 'string' &&
              fs.existsSync(path.join(outDir, e.clayFile)) &&
              fs.existsSync(path.join(outDir, e.depthFile))
            ) {
              entriesMap.set(e.id, e);
            }
          }
        }
      } catch {
        // ignore corrupted manifest
      }
    }

    let seq = 0;
    let completed = 0;
    let skipped = 0;

    for (const expressionPreset of BAKE_EXPRESSIONS) {
      for (const angle of GNM_GOLDEN_MOLD_ANGLES) {
        if (isCancelledRun('molds', runId)) {
          const now = new Date().toISOString();
          patchJob('molds', runId, {
            status: 'cancelled',
            completed,
            skipped,
            currentLabel: '已取消静态模具库烘焙（已完成模具已保存）',
            finishedAt: now,
          });
          return;
        }

        seq += 1;
        const id = `${expressionPreset.toLowerCase()}_${angle.key}`;
        const clayFile = `${id}-clay.jpg`;
        const depthFile = `${id}-depth.png`;
        const clayPath = path.join(outDir, clayFile);
        const depthPath = path.join(outDir, depthFile);

        if (
          opts.resume &&
          !opts.force &&
          entriesMap.has(id) &&
          fs.existsSync(clayPath) &&
          fs.existsSync(depthPath)
        ) {
          skipped += 1;
          completed += 1;
          patchJob('molds', runId, {
            completed,
            skipped,
            currentLabel: `已跳过 ${id}（缓存命中 · ${completed}/${MOLDS_TOTAL_COUNT}）`,
          });
          continue;
        }

        patchJob('molds', runId, {
          completed,
          skipped,
          currentLabel: `正在烘焙静态模具 ${expressionPreset} · ${angle.key}（${seq}/${MOLDS_TOTAL_COUNT}）...`,
        });

        const resp = await renderPrior(
          {
            yawDeg: angle.yawDeg,
            pitchDeg: angle.pitchDeg,
            rollDeg: angle.rollDeg,
            expressionPreset,
            expressionIntensity: 1.0,
            width: 512,
            height: 640,
            includeObj: false,
          },
          callOpts
        );

        if (activeRunIds.molds !== runId) {
          return;
        }

        fs.writeFileSync(clayPath, Buffer.from(resp.clayPngBase64, 'base64'));
        fs.writeFileSync(depthPath, Buffer.from(resp.depthPngBase64, 'base64'));

        entriesMap.set(id, {
          id,
          expressionPreset,
          yawDeg: angle.yawDeg,
          pitchDeg: angle.pitchDeg,
          rollDeg: angle.rollDeg,
          clayFile,
          depthFile,
        });
        saveStaticMoldManifest(outDir, entriesMap);

        completed += 1;
        if (isCancelledRun('molds', runId)) {
          const now = new Date().toISOString();
          patchJob('molds', runId, {
            status: 'cancelled',
            completed,
            skipped,
            currentLabel: '已取消静态模具库烘焙（已完成模具已保存）',
            finishedAt: now,
          });
          return;
        }

        patchJob('molds', runId, {
          completed,
          skipped,
          currentLabel: `已保存 ${id}（${completed}/${MOLDS_TOTAL_COUNT}）`,
        });
      }
    }

    saveStaticMoldManifest(outDir, entriesMap);

    const now = new Date().toISOString();
    patchJob('molds', runId, {
      status: 'completed',
      completed: MOLDS_TOTAL_COUNT,
      skipped,
      currentLabel: `静态 3D 模具库烘焙完成（共 ${entriesMap.size} 枚模具）`,
      finishedAt: now,
    });
  } catch (err) {
    if (isCancelledRun('molds', runId)) {
      const now = new Date().toISOString();
      patchJob('molds', runId, {
        status: 'cancelled',
        currentLabel: '已取消静态模具库烘焙（已完成模具已保存）',
        finishedAt: now,
      });
      return;
    }
    const rawMsg = err instanceof Error ? err.message : String(err || '静态模具库烘焙失败');
    const errorMsg = isRemoteConnectionError(err) ? GNM_REMOTE_UNREACHABLE_ERROR : rawMsg;
    const now = new Date().toISOString();
    patchJob('molds', runId, {
      status: 'error',
      currentLabel: '静态模具库烘焙失败',
      error: errorMsg,
      finishedAt: now,
    });
  }
}

export function startOfflineMoldsBakeJob(
  opts: GnmOfflineBakeOptions = {},
  deps: GnmOfflineBakeDeps = {}
): GnmOfflineBakeJob {
  if (jobs.molds.status === 'running') {
    return cloneJob('molds');
  }

  const force = Boolean(opts.force);
  const resume = force ? false : (opts.resume ?? true);
  const now = new Date().toISOString();
  const runId = activeRunIds.molds + 1;
  activeRunIds.molds = runId;
  cancelFlags.molds = false;

  jobs.molds = {
    kind: 'molds',
    status: 'running',
    completed: 0,
    total: MOLDS_TOTAL_COUNT,
    skipped: 0,
    currentLabel: '正在启动 100 枚静态 3D 模具库烘焙任务...',
    startedAt: now,
    updatedAt: now,
  };

  void runOfflineMoldsBakeTask(runId, { resume, force, baseUrl: opts.baseUrl }, deps);

  return cloneJob('molds');
}
