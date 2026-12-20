import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { GNM_LAB_DIR, OVERLAYS_DIR } from '../paths.js';
import {
  createPersonaEntity,
  getEffectiveSettings,
  loadStore,
  mutateStore,
} from '../store.js';
import {
  generateImageWithProvider,
  loadImageUrlAsBuffer,
} from '../providers/imageProvider.js';
import type {
  AspectRatio,
  CandidateImage,
  IpPhotoShootEntity,
  PersonaEntity,
  ProviderSettings,
} from '../types.js';
import { renderGnmLabPromptFromDisk } from './gnmPromptOverlay.js';
import {
  findPersonaLocalObjPath,
  inspectOfflineEngineStatus,
  resolveOfflineFirstMoldPrior,
  type GnmOfflineEngineStatus,
  type ResolvedMoldSource,
} from './gnmOfflineMoldHub.js';
import {
  callGnmAnalyzePose,
  callGnmFitIdentity,
  callGnmRenderPrior,
  callGnmTrackVideo,
  probeGnmWorkerHealth,
  saveGnmWorkerBaseUrl,
  type GnmAnalyzePoseItemResult,
  type GnmFaceMetrics,
  type GnmOpenxrSummary,
  type GnmPoseDeg,
  type GnmWorkerHealth,
} from './gnmWorkerClient.js';

export interface GnmIdentityProfile {
  personaId: string;
  personaName: string;
  sourceImageUrl: string;
  quality: 'fast' | 'high';
  vertexCount: number;
  faceMetrics?: GnmFaceMetrics;
  identity: number[];
  poseDeg: GnmPoseDeg;
  overlayUrl: string;
  landmarksUrl: string;
  canonicalClayUrl: string;
  canonicalDepthUrl: string;
  objUrl: string;
  openxr: GnmOpenxrSummary;
  moldSource?: ResolvedMoldSource;
  timingSec: number;
  createdAt: string;
}

export interface GnmPriorRenderRecord {
  id: string;
  mode: 'director' | 'blend' | 'random';
  personaId?: string;
  personaName?: string;
  personaIdB?: string;
  personaNameB?: string;
  blendWeight?: number;
  randomSpec?: { gender: string; ethnicity: string; seed?: number };
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  eyeYawDeg: number;
  eyePitchDeg: number;
  expressionPreset: string;
  expressionIntensity: number;
  clayUrl: string;
  depthUrl: string;
  normalUrl: string;
  objUrl?: string;
  openxr: GnmOpenxrSummary;
  moldSource?: ResolvedMoldSource;
  timingSec: number;
  createdAt: string;
  generatedShots?: {
    guidedImageUrl?: string;
    baselineImageUrl?: string;
    sceneNote?: string;
    modelLabel?: string;
    generatedAt: string;
  };
}

export interface GnmVideoTransferRecord {
  id: string;
  targetPersonaId?: string;
  targetPersonaName?: string;
  sourceLabel: string;
  frameCount: number;
  fps: number;
  comparisonVideoUrl: string;
  openxrJsonUrl: string;
  topChannels: Array<{
    index: number;
    label: string;
    peak: number;
    mean: number;
    series: number[];
  }>;
  poseSummary: {
    yawRange: [number, number];
    pitchRange: [number, number];
  };
  timingSec: number;
  createdAt: string;
}

export interface GnmPoseAnalysisRecord {
  id: string;
  personaId?: string;
  personaName?: string;
  items: Array<{
    id: string;
    label: string;
    sourceImageUrl: string;
    detected: boolean;
    poseDeg?: GnmPoseDeg;
    meanSigmaPx?: number;
    tags?: string[];
    topOpenxr?: Array<{ index: number; label: string; value: number }>;
    landmarksUrl?: string;
    error?: string;
    timingSec: number;
  }>;
  timingSec: number;
  createdAt: string;
}

export type GnmStudioPackType = 'ab-arena' | 'xhs-4shot' | 'emoji-4pack';

export interface GnmStudioShotItem {
  id: string;
  shotTitle: string;
  poseSummary: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  expressionPreset: string;
  clayUrl: string;
  depthUrl: string;
  guidedImageUrl: string;
  baselineImageUrl?: string;
  modelLabel?: string;
}

export interface GnmStudioPackRecord {
  id: string;
  packType: GnmStudioPackType;
  packTitle: string;
  personaId: string;
  personaName: string;
  sourceImageUrl: string;
  sceneNote: string;
  aspectRatio: AspectRatio;
  shots: GnmStudioShotItem[];
  savedShootId?: string;
  timingSec: number;
  createdAt: string;
}

export interface GnmStudioCastingRecord {
  id: string;
  mode: 'blend' | 'random';
  personaIdA?: string;
  personaNameA?: string;
  personaIdB?: string;
  personaNameB?: string;
  blendWeight?: number;
  randomSpec?: { gender: string; ethnicity: string; seed: number };
  clayUrl: string;
  depthUrl: string;
  objUrl?: string;
  portraitImageUrl: string;
  extraNote?: string;
  modelLabel?: string;
  appliedPersonaId?: string;
  appliedPersonaName?: string;
  timingSec: number;
  createdAt: string;
}

interface GnmLabStateFile {
  identities: Record<string, GnmIdentityProfile>;
  priorRenders: GnmPriorRenderRecord[];
  studioPacks: GnmStudioPackRecord[];
  studioCastings: GnmStudioCastingRecord[];
  videoTransfers: GnmVideoTransferRecord[];
  poseAnalyses: GnmPoseAnalysisRecord[];
}

export interface GnmLabDeps {
  labDir?: string;
  overlayDir?: string;
  tunnelFile?: string;
  fetchFn?: typeof fetch;
  renderPriorFn?: typeof callGnmRenderPrior;
  fitIdentityFn?: typeof callGnmFitIdentity;
  loadStoreFn?: typeof loadStore;
  mutateStoreFn?: typeof mutateStore;
  getSettingsFn?: typeof getEffectiveSettings;
  loadImageBufferFn?: typeof loadImageUrlAsBuffer;
  generateImageFn?: typeof generateImageWithProvider;
  visionLlmCallFn?: (params: { prompt: string; imageDataUrl: string }) => Promise<string>;
}

const EXPRESSION_DESC_MAP: Record<string, string> = {
  NEUTRAL: 'calm neutral relaxed expression',
  HAPPY: 'warm gentle natural smile',
  SMILE_WIDE: 'bright joyful open-mouth smile showing natural upper teeth',
  SURPRISE: 'raised brows surprised expressive look',
  WINK_LEFT: 'playful left-eye wink with subtle smile',
  WINK_RIGHT: 'playful right-eye wink with subtle smile',
  PUCKER: 'cute playful pursed lips pucker',
  CORNERS_DOWN: 'subtle pouty melancholic expression',
  SQUINT: 'gentle sun-kissed squinting eyes',
  TONGUE_CENTER: 'playful cheeky expression with slight tongue peek',
  DISGUST: 'mildly skeptical furrowed expression',
  SNARL: 'cool edgy slight sneer expression',
};

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function getStatePath(labDir: string): string {
  return path.join(labDir, 'state.json');
}

function loadLabState(labDir: string): GnmLabStateFile {
  ensureDir(labDir);
  const fp = getStatePath(labDir);
  if (!fs.existsSync(fp)) {
    return {
      identities: {},
      priorRenders: [],
      studioPacks: [],
      studioCastings: [],
      videoTransfers: [],
      poseAnalyses: [],
    };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as Partial<GnmLabStateFile>;
    return {
      identities: parsed.identities || {},
      priorRenders: Array.isArray(parsed.priorRenders) ? parsed.priorRenders : [],
      studioPacks: Array.isArray(parsed.studioPacks) ? parsed.studioPacks : [],
      studioCastings: Array.isArray(parsed.studioCastings) ? parsed.studioCastings : [],
      videoTransfers: Array.isArray(parsed.videoTransfers) ? parsed.videoTransfers : [],
      poseAnalyses: Array.isArray(parsed.poseAnalyses) ? parsed.poseAnalyses : [],
    };
  } catch {
    return {
      identities: {},
      priorRenders: [],
      studioPacks: [],
      studioCastings: [],
      videoTransfers: [],
      poseAnalyses: [],
    };
  }
}

function saveLabState(labDir: string, state: GnmLabStateFile): void {
  ensureDir(labDir);
  const fp = getStatePath(labDir);
  const tmp = `${fp}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, fp);
}

function saveLabBinary(labDir: string, subDir: string, filename: string, buf: Buffer): string {
  const dir = path.join(labDir, subDir);
  ensureDir(dir);
  fs.writeFileSync(path.join(dir, filename), buf);
  return `/gnm-lab-media/${subDir}/${filename}`;
}

function saveLabText(labDir: string, subDir: string, filename: string, text: string): string {
  return saveLabBinary(labDir, subDir, filename, Buffer.from(text, 'utf8'));
}

async function compactImageToBase64(buf: Buffer, maxEdge = 960): Promise<string> {
  try {
    const out = await sharp(buf)
      .rotate()
      .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer();
    return out.toString('base64');
  } catch {
    return buf.toString('base64');
  }
}

function readLabMediaAsDataUri(labDir: string, mediaUrl: string): string {
  const prefix = '/gnm-lab-media/';
  if (!mediaUrl.startsWith(prefix)) {
    throw new Error(`非法实验素材路径：${mediaUrl}`);
  }
  const rel = mediaUrl.slice(prefix.length);
  const abs = path.resolve(labDir, rel);
  const root = path.resolve(labDir);
  if (!abs.startsWith(root + path.sep) || !fs.existsSync(abs)) {
    throw new Error(`找不到实验素材文件：${mediaUrl}`);
  }
  const buf = fs.readFileSync(abs);
  const mime = buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : 'image/png';
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export function getCachedPersonaGnmIdentity(
  personaId: string,
  labDir = GNM_LAB_DIR
): GnmIdentityProfile | null {
  const pid = (personaId || '').trim();
  if (!pid) return null;
  const state = loadLabState(labDir);
  return state.identities[pid] || null;
}

export function findPersonaFaceLockImageUrl(persona: PersonaEntity): string | null {
  const faceVariant =
    persona.variants.find((v) => v.isFaceLockMaster) || persona.variants[0];
  if (!faceVariant) return null;
  if (faceVariant.committedImageUrl) return faceVariant.committedImageUrl;
  const lastCand = faceVariant.candidates?.[faceVariant.candidates.length - 1];
  return lastCand?.imageUrl || null;
}

export async function getGnmLabOverview(deps: GnmLabDeps = {}): Promise<{
  health: GnmWorkerHealth;
  offlineEngine: GnmOfflineEngineStatus;
  identities: Record<string, Omit<GnmIdentityProfile, 'identity'> & { hasIdentityVector: boolean }>;
  priorRenders: GnmPriorRenderRecord[];
  studioPacks: GnmStudioPackRecord[];
  studioCastings: GnmStudioCastingRecord[];
  videoTransfers: GnmVideoTransferRecord[];
  poseAnalyses: GnmPoseAnalysisRecord[];
}> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const [health, state] = await Promise.all([
    probeGnmWorkerHealth({ fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }),
    Promise.resolve(loadLabState(labDir)),
  ]);
  const offlineEngine = inspectOfflineEngineStatus(labDir, health.reachable);

  const publicIdentities: Record<
    string,
    Omit<GnmIdentityProfile, 'identity'> & { hasIdentityVector: boolean }
  > = {};
  for (const [pid, prof] of Object.entries(state.identities)) {
    const { identity, ...rest } = prof;
    publicIdentities[pid] = {
      ...rest,
      hasIdentityVector: Array.isArray(identity) && identity.length > 0,
    };
  }

  return {
    health,
    offlineEngine,
    identities: publicIdentities,
    priorRenders: state.priorRenders.slice(0, 24),
    studioPacks: state.studioPacks.slice(0, 16),
    studioCastings: state.studioCastings.slice(0, 16),
    videoTransfers: state.videoTransfers.slice(0, 12),
    poseAnalyses: state.poseAnalyses.slice(0, 12),
  };
}

export async function updateGnmLabWorkerUrl(
  url: string,
  deps: GnmLabDeps = {}
): Promise<GnmWorkerHealth> {
  const saved = saveGnmWorkerBaseUrl(url, deps.tunnelFile);
  return probeGnmWorkerHealth({
    baseUrl: saved,
    fetchFn: deps.fetchFn,
    tunnelFile: deps.tunnelFile,
  });
}

export async function fitPersonaGnmIdentity(
  params: {
    personaId: string;
    imageUrl?: string;
    quality?: 'fast' | 'high';
  },
  deps: GnmLabDeps = {}
): Promise<Omit<GnmIdentityProfile, 'identity'> & { hasIdentityVector: boolean }> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const store = (deps.loadStoreFn ?? loadStore)();
  const persona = store.personas.find((p) => p.id === params.personaId);
  if (!persona) {
    throw new Error('未找到指定角色');
  }

  const sourceImageUrl = (params.imageUrl || '').trim() || findPersonaFaceLockImageUrl(persona);
  if (!sourceImageUrl) {
    throw new Error(`角色「${persona.name}」尚未生成锁脸母版，请先完成锁脸或上传正面照`);
  }

  const buf = await (deps.loadImageBufferFn ?? loadImageUrlAsBuffer)(sourceImageUrl);
  if (!buf) {
    throw new Error(`无法读取角色源图：${sourceImageUrl}`);
  }

  const quality: 'fast' | 'high' = params.quality === 'high' ? 'high' : 'fast';
  const fitIdentity = deps.fitIdentityFn ?? callGnmFitIdentity;
  const fitResp = await fitIdentity(
    { imageBase64: await compactImageToBase64(buf, quality === 'high' ? 1024 : 896), quality },
    { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
  );

  const stamp = `${persona.id}-${Date.now().toString(36)}`;
  const overlayUrl = saveLabBinary(
    labDir,
    'identities',
    `${stamp}-overlay.png`,
    Buffer.from(fitResp.overlayPngBase64, 'base64')
  );
  const landmarksUrl = saveLabBinary(
    labDir,
    'identities',
    `${stamp}-landmarks.png`,
    Buffer.from(fitResp.landmarksPngBase64, 'base64')
  );
  const canonicalClayUrl = saveLabBinary(
    labDir,
    'identities',
    `${stamp}-clay.png`,
    Buffer.from(fitResp.canonicalClayPngBase64, 'base64')
  );
  const canonicalDepthUrl = saveLabBinary(
    labDir,
    'identities',
    `${stamp}-depth.png`,
    Buffer.from(fitResp.canonicalDepthPngBase64, 'base64')
  );
  const objUrl = saveLabText(labDir, 'identities', `${stamp}.obj`, fitResp.objText);

  const profile: GnmIdentityProfile = {
    personaId: persona.id,
    personaName: persona.name,
    sourceImageUrl,
    quality,
    vertexCount: fitResp.vertexCount,
    faceMetrics: fitResp.faceMetrics,
    identity: fitResp.identity,
    poseDeg: fitResp.poseDeg,
    overlayUrl,
    landmarksUrl,
    canonicalClayUrl,
    canonicalDepthUrl,
    objUrl,
    openxr: fitResp.openxr,
    timingSec: fitResp.timingSec,
    createdAt: new Date().toISOString(),
  };

  const state = loadLabState(labDir);
  state.identities[persona.id] = profile;
  saveLabState(labDir, state);

  const { identity: _omit, ...rest } = profile;
  return { ...rest, hasIdentityVector: true };
}

export async function renderGnmPriorView(
  params: {
    mode: 'director' | 'blend' | 'random';
    personaId?: string;
    personaIdB?: string;
    blendWeight?: number;
    gender?: string;
    ethnicity?: string;
    seed?: number;
    yawDeg?: number;
    pitchDeg?: number;
    rollDeg?: number;
    eyeYawDeg?: number;
    eyePitchDeg?: number;
    expressionPreset?: string;
    expressionIntensity?: number;
    includeObj?: boolean;
  },
  deps: GnmLabDeps = {}
): Promise<GnmPriorRenderRecord> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const state = loadLabState(labDir);

  let identityA: number[] | undefined;
  let identityB: number[] | undefined;
  let personaNameA: string | undefined;
  let personaNameB: string | undefined;

  if (params.mode === 'director') {
    if (!params.personaId) {
      throw new Error('请先选择目标角色');
    }
    const profA = state.identities[params.personaId];
    if (profA) {
      identityA = profA.identity;
      personaNameA = profA.personaName;
    } else {
      const store = (deps.loadStoreFn ?? loadStore)();
      const persona = store.personas.find((p) => p.id === params.personaId);
      personaNameA = persona?.name;
    }
  } else if (params.mode === 'blend') {
    if (!params.personaId) {
      throw new Error('请先选择目标角色');
    }
    const profA = state.identities[params.personaId];
    if (!profA) {
      throw new Error('该角色尚未建立 3D 骨相档案，请先点击顶部「一键建 3D 骨相档案」');
    }
    identityA = profA.identity;
    personaNameA = profA.personaName;
  }

  if (params.mode === 'blend') {
    if (!params.personaIdB) {
      throw new Error('请选择第二位融合角色');
    }
    const profB = state.identities[params.personaIdB];
    if (!profB) {
      throw new Error('第二位角色尚未建立 3D 骨相档案，请先为其建档');
    }
    identityB = profB.identity;
    personaNameB = profB.personaName;
  }

  const yawDeg = Number(params.yawDeg ?? 0);
  const pitchDeg = Number(params.pitchDeg ?? 0);
  const rollDeg = Number(params.rollDeg ?? 0);
  const eyeYawDeg = Number(params.eyeYawDeg ?? 0);
  const eyePitchDeg = Number(params.eyePitchDeg ?? 0);
  const expressionPreset = (params.expressionPreset || 'NEUTRAL').toUpperCase();
  const expressionIntensity = Number(params.expressionIntensity ?? 0.85);
  const blendWeight =
    params.mode === 'blend' ? Math.max(0, Math.min(1, Number(params.blendWeight ?? 0.5))) : 0;

  let clayBuf: Buffer;
  let depthBuf: Buffer;
  let normalBuf: Buffer;
  let objTextOut: string | undefined;
  let openxrOut: GnmOpenxrSummary;
  let timingSecOut: number;
  let moldSourceOut: ResolvedMoldSource | undefined;

  if (params.mode === 'director') {
    const resolved = await resolveOfflineFirstMoldPrior(
      {
        labDir,
        personaId: params.personaId,
        expressionPreset,
        expressionIntensity,
        yawDeg,
        pitchDeg,
        rollDeg,
        eyeYawDeg,
        eyePitchDeg,
        moldMode: 'auto-offline',
        identityVector: identityA,
        remoteOnline: true,
        width: 512,
        height: 640,
        includeObj: Boolean(params.includeObj),
        renderPriorFn: deps.renderPriorFn,
      },
      { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
    );

    if (!resolved.clayPng || !resolved.depthPng) {
      if (!state.identities[params.personaId!]) {
        throw new Error(
          '该角色尚未建立 3D 骨相档案，且本地暂无可用离线 3D 模型/骨架，请先点击顶部「一键建 3D 骨相档案」或烘焙离线引擎'
        );
      }
      throw new Error('无法连接 GNM 3D 算力服务，且本地暂无可用的 3D 离线模型');
    }

    clayBuf = resolved.clayPng;
    depthBuf = resolved.depthPng;
    normalBuf = resolved.normalPng ?? resolved.depthPng;
    objTextOut = resolved.objText;
    openxrOut = resolved.openxr ?? { top: [], weights68: [] };
    timingSecOut = Number((resolved.timingMs / 1000).toFixed(2));
    moldSourceOut = resolved.source;
  } else {
    const renderPrior = deps.renderPriorFn ?? callGnmRenderPrior;
    const workerResp = await renderPrior(
      {
        identity: identityA,
        blendIdentity: identityB,
        blendWeight,
        sampleRandomIdentity:
          params.mode === 'random'
            ? {
                gender: (params.gender || 'FEMALE').toUpperCase(),
                ethnicity: (params.ethnicity || 'ASIAN').toUpperCase(),
                seed: params.seed ?? Math.floor(Math.random() * 100_000),
              }
            : undefined,
        yawDeg,
        pitchDeg,
        rollDeg,
        eyeYawDeg,
        eyePitchDeg,
        expressionPreset,
        expressionIntensity,
        width: 512,
        height: 640,
        includeObj: Boolean(params.includeObj),
      },
      { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
    );

    clayBuf = Buffer.from(workerResp.clayPngBase64, 'base64');
    depthBuf = Buffer.from(workerResp.depthPngBase64, 'base64');
    normalBuf = Buffer.from(workerResp.normalPngBase64, 'base64');
    objTextOut = workerResp.objText;
    openxrOut = workerResp.openxr;
    timingSecOut = workerResp.timingSec;
    moldSourceOut = 'remote-l4';
  }

  const id = `prior-${crypto.randomUUID().slice(0, 8)}`;
  const clayUrl = saveLabBinary(labDir, 'renders', `${id}-clay.png`, clayBuf);
  const depthUrl = saveLabBinary(labDir, 'renders', `${id}-depth.png`, depthBuf);
  const normalUrl = saveLabBinary(labDir, 'renders', `${id}-normal.png`, normalBuf);
  const objUrl = objTextOut
    ? saveLabText(labDir, 'renders', `${id}.obj`, objTextOut)
    : undefined;

  const record: GnmPriorRenderRecord = {
    id,
    mode: params.mode,
    personaId: params.personaId,
    personaName: personaNameA,
    personaIdB: params.personaIdB,
    personaNameB,
    blendWeight: params.mode === 'blend' ? blendWeight : undefined,
    randomSpec:
      params.mode === 'random'
        ? {
            gender: (params.gender || 'FEMALE').toUpperCase(),
            ethnicity: (params.ethnicity || 'ASIAN').toUpperCase(),
            seed: params.seed,
          }
        : undefined,
    yawDeg,
    pitchDeg,
    rollDeg,
    eyeYawDeg,
    eyePitchDeg,
    expressionPreset,
    expressionIntensity,
    clayUrl,
    depthUrl,
    normalUrl,
    objUrl,
    openxr: openxrOut,
    moldSource: moldSourceOut,
    timingSec: timingSecOut,
    createdAt: new Date().toISOString(),
  };

  state.priorRenders.unshift(record);
  state.priorRenders = state.priorRenders.slice(0, 30);
  saveLabState(labDir, state);
  return record;
}

export async function generateRealisticFromGnmPrior(
  params: {
    renderId: string;
    sceneNote?: string;
    aspectRatio?: AspectRatio;
    includeBaseline?: boolean;
  },
  deps: GnmLabDeps = {}
): Promise<GnmPriorRenderRecord> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const state = loadLabState(labDir);
  const target = state.priorRenders.find((r) => r.id === params.renderId);
  if (!target) {
    throw new Error('未找到对应的 3D 渲染先验记录');
  }

  const settings: ProviderSettings = (deps.getSettingsFn ?? getEffectiveSettings)();
  const genImage = deps.generateImageFn ?? generateImageWithProvider;
  const clayDataUri = readLabMediaAsDataUri(labDir, target.clayUrl);
  const depthDataUri = readLabMediaAsDataUri(labDir, target.depthUrl);
  const aspectRatio: AspectRatio = params.aspectRatio || '3:4';
  const sceneNote =
    (params.sceneNote || '').trim() ||
    'warm sunlit cafe window portrait, soft natural daylight, candid film look';
  const exprDesc =
    EXPRESSION_DESC_MAP[target.expressionPreset] || 'natural expressive portrait mood';

  let guidedUrl: string | undefined;
  let baselineUrl: string | undefined;
  let modelLabel: string | undefined;

  if (target.mode === 'director') {
    const profA = target.personaId ? state.identities[target.personaId] : undefined;
    let directorSourceUrl = profA?.sourceImageUrl;
    if (!directorSourceUrl && target.personaId) {
      const store = (deps.loadStoreFn ?? loadStore)();
      const persona = store.personas.find((p) => p.id === target.personaId);
      directorSourceUrl =
        (persona && (findPersonaFaceLockImageUrl(persona) || persona.coverImageUrl)) || undefined;
    }
    if (!directorSourceUrl) {
      throw new Error('缺少角色 3D 骨相与锁脸母版');
    }
    const guidedPrompt = renderGnmLabPromptFromDisk({
      templateName: 'gnm-prior-shoot-guided',
      slots: {
        YAW_DEG: String(target.yawDeg),
        PITCH_DEG: String(target.pitchDeg),
        ROLL_DEG: String(target.rollDeg),
        EXPRESSION_DESC: exprDesc,
        SCENE_NOTE: sceneNote,
      },
      overlayDir,
    });
    const guidedRes = await genImage({
      prompt: guidedPrompt,
      aspectRatio,
      referenceUrls: [directorSourceUrl, clayDataUri, depthDataUri],
      requireAllReferences: true,
      inputFidelity: 'high',
      preferInputFidelitySupport: true,
      settings,
    });
    guidedUrl = guidedRes.imageUrl;
    modelLabel = guidedRes.modelLabel;

    if (params.includeBaseline) {
      const basePrompt = renderGnmLabPromptFromDisk({
        templateName: 'gnm-prior-shoot-baseline',
        slots: {
          YAW_DEG: String(target.yawDeg),
          PITCH_DEG: String(target.pitchDeg),
          ROLL_DEG: String(target.rollDeg),
          EXPRESSION_DESC: exprDesc,
          SCENE_NOTE: sceneNote,
        },
        overlayDir,
      });
      const baseRes = await genImage({
        prompt: basePrompt,
        aspectRatio,
        referenceUrls: [directorSourceUrl],
        inputFidelity: 'high',
        preferInputFidelitySupport: true,
        settings,
      });
      baselineUrl = baseRes.imageUrl;
    }
  } else if (target.mode === 'blend') {
    const profA = target.personaId ? state.identities[target.personaId] : undefined;
    const profB = target.personaIdB ? state.identities[target.personaIdB] : undefined;
    if (!profA || !profB) {
      throw new Error('双脸 3D 融合需要两位角色的锁脸母版档案');
    }
    const weightBPct = Math.round((target.blendWeight ?? 0.5) * 100);
    const weightAPct = 100 - weightBPct;
    const prompt = renderGnmLabPromptFromDisk({
      templateName: 'gnm-blend-3d-portrait',
      slots: {
        WEIGHT_A_PCT: String(weightAPct),
        WEIGHT_B_PCT: String(weightBPct),
        EXTRA_NOTE: params.sceneNote?.trim() ? ` EXTRA NOTE: ${params.sceneNote.trim()}.` : '',
      },
      overlayDir,
    });
    const res = await genImage({
      prompt,
      aspectRatio: '3:4',
      referenceUrls: [profA.sourceImageUrl, profB.sourceImageUrl, clayDataUri, depthDataUri],
      requireAllReferences: true,
      inputFidelity: 'high',
      preferInputFidelitySupport: true,
      settings,
    });
    guidedUrl = res.imageUrl;
    modelLabel = res.modelLabel;
  } else {
    const genderLabel = target.randomSpec?.gender === 'MALE' ? 'male' : 'female';
    const ethLabel = (target.randomSpec?.ethnicity || 'ASIAN').toLowerCase().replace('_', ' ');
    const prompt = renderGnmLabPromptFromDisk({
      templateName: 'gnm-original-3d-portrait',
      slots: {
        DEMOGRAPHIC_DESC: `${ethLabel} ${genderLabel}`,
        EXTRA_NOTE: params.sceneNote?.trim() ? ` EXTRA NOTE: ${params.sceneNote.trim()}.` : '',
      },
      overlayDir,
    });
    const res = await genImage({
      prompt,
      aspectRatio: '3:4',
      referenceUrls: [clayDataUri, depthDataUri],
      requireAllReferences: true,
      inputFidelity: 'high',
      preferInputFidelitySupport: true,
      settings,
    });
    guidedUrl = res.imageUrl;
    modelLabel = res.modelLabel;
  }

  target.generatedShots = {
    guidedImageUrl: guidedUrl,
    baselineImageUrl: baselineUrl,
    sceneNote,
    modelLabel,
    generatedAt: new Date().toISOString(),
  };
  saveLabState(labDir, state);
  return target;
}

export async function runGnmVideoTransfer(
  params: {
    targetPersonaId?: string;
    sampleVideoId?: string;
    videoDataUrl?: string;
    sourceLabel?: string;
    maxFrames?: number;
    fps?: number;
  },
  deps: GnmLabDeps = {}
): Promise<GnmVideoTransferRecord> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const state = loadLabState(labDir);

  let targetIdentity: number[] | undefined;
  let targetPersonaName: string | undefined;
  if (params.targetPersonaId) {
    const prof = state.identities[params.targetPersonaId];
    if (!prof) {
      throw new Error('目标角色尚未建立 3D 骨相档案，请先点击顶部建档');
    }
    targetIdentity = prof.identity;
    targetPersonaName = prof.personaName;
  }

  const workerResp = await callGnmTrackVideo(
    {
      videoBase64: params.videoDataUrl,
      sampleVideoId: params.videoDataUrl ? undefined : params.sampleVideoId || 'video/set_01/clip_01.mp4',
      targetIdentity,
      maxFrames: Math.max(6, Math.min(90, Number(params.maxFrames ?? 30))),
      fps: Math.max(6, Math.min(24, Number(params.fps ?? 12))),
    },
    { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
  );

  const id = `vid-${crypto.randomUUID().slice(0, 8)}`;
  const comparisonVideoUrl = saveLabBinary(
    labDir,
    'videos',
    `${id}-comparison.mp4`,
    Buffer.from(workerResp.comparisonMp4Base64, 'base64')
  );
  const openxrJsonUrl = saveLabText(
    labDir,
    'videos',
    `${id}-openxr.json`,
    JSON.stringify(
      {
        targetPersonaId: params.targetPersonaId || null,
        targetPersonaName: targetPersonaName || '原视频角色',
        openxrTimeline: workerResp.openxrTimeline,
        poseTimeline: workerResp.poseTimeline,
      },
      null,
      2
    )
  );

  const yaws = workerResp.poseTimeline.map((p) => p.yaw);
  const pitches = workerResp.poseTimeline.map((p) => p.pitch);
  const record: GnmVideoTransferRecord = {
    id,
    targetPersonaId: params.targetPersonaId,
    targetPersonaName: targetPersonaName || '原视频骨相',
    sourceLabel:
      params.sourceLabel ||
      (params.videoDataUrl ? '用户上传表演视频' : params.sampleVideoId || '官方示例视频'),
    frameCount: workerResp.frameCount,
    fps: workerResp.fps,
    comparisonVideoUrl,
    openxrJsonUrl,
    topChannels: workerResp.openxrTimeline.topChannels,
    poseSummary: {
      yawRange: [
        yaws.length ? Math.min(...yaws) : 0,
        yaws.length ? Math.max(...yaws) : 0,
      ],
      pitchRange: [
        pitches.length ? Math.min(...pitches) : 0,
        pitches.length ? Math.max(...pitches) : 0,
      ],
    },
    timingSec: workerResp.timingSec,
    createdAt: new Date().toISOString(),
  };

  state.videoTransfers.unshift(record);
  state.videoTransfers = state.videoTransfers.slice(0, 12);
  saveLabState(labDir, state);
  return record;
}

export async function runGnmPoseAnalysis(
  params: {
    personaId?: string;
    images?: Array<{ label: string; imageUrl: string }>;
    maxImages?: number;
  },
  deps: GnmLabDeps = {}
): Promise<GnmPoseAnalysisRecord> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const store = (deps.loadStoreFn ?? loadStore)();
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const limit = Math.max(1, Math.min(8, Number(params.maxImages ?? 6)));

  let personaName: string | undefined;
  const targets: Array<{ id: string; label: string; imageUrl: string }> = [];

  if (Array.isArray(params.images) && params.images.length > 0) {
    params.images.slice(0, limit).forEach((item, idx) => {
      if (item.imageUrl) {
        targets.push({
          id: `img-${idx + 1}`,
          label: item.label || `测试图 ${idx + 1}`,
          imageUrl: item.imageUrl,
        });
      }
    });
  } else if (params.personaId) {
    const persona = store.personas.find((p) => p.id === params.personaId);
    if (!persona) throw new Error('未找到指定角色');
    personaName = persona.name;

    const faceMaster = findPersonaFaceLockImageUrl(persona);
    if (faceMaster) {
      targets.push({ id: 'face-master', label: `${persona.name} · 锁脸母版`, imageUrl: faceMaster });
    }
    const shoots = (store.photoShoots || []).filter((s) => s.personaId === persona.id);
    for (const shoot of shoots) {
      for (const cand of shoot.candidates || []) {
        const url = cand.imageUrl;
        if (url && !targets.some((t) => t.imageUrl === url)) {
          targets.push({
            id: `shot-${targets.length}`,
            label: `${shoot.title.slice(0, 10)} · ${cand.shotTitle || '拍片'}`,
            imageUrl: url,
          });
        }
        if (targets.length >= limit) break;
      }
      if (targets.length >= limit) break;
    }
  }

  if (targets.length === 0) {
    throw new Error('没有可供体检的图像，请先为该角色生成锁脸或拍片图，或直接上传图片');
  }

  const payloadImages: Array<{ id: string; label: string; imageBase64: string }> = [];
  const urlById = new Map<string, string>();
  for (const t of targets) {
    const buf = await loadBuf(t.imageUrl);
    if (!buf) continue;
    payloadImages.push({
      id: t.id,
      label: t.label,
      imageBase64: await compactImageToBase64(buf, 768),
    });
    urlById.set(t.id, t.imageUrl);
  }
  if (payloadImages.length === 0) {
    throw new Error('未能读取到有效的待检图片文件');
  }

  const workerResp = await callGnmAnalyzePose(
    { images: payloadImages },
    { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
  );

  const runId = `pose-${crypto.randomUUID().slice(0, 8)}`;
  const items = workerResp.items.map((item: GnmAnalyzePoseItemResult, idx: number) => {
    const landmarksUrl = item.landmarksPngBase64
      ? saveLabBinary(
          labDir,
          'analyses',
          `${runId}-${idx + 1}.png`,
          Buffer.from(item.landmarksPngBase64, 'base64')
        )
      : undefined;
    return {
      id: item.id,
      label: item.label,
      sourceImageUrl: urlById.get(item.id) || '',
      detected: item.detected,
      poseDeg: item.poseDeg,
      meanSigmaPx: item.meanSigmaPx,
      tags: item.tags,
      topOpenxr: item.topOpenxr,
      landmarksUrl,
      error: item.error,
      timingSec: item.timingSec,
    };
  });

  const record: GnmPoseAnalysisRecord = {
    id: runId,
    personaId: params.personaId,
    personaName,
    items,
    timingSec: workerResp.timingSec,
    createdAt: new Date().toISOString(),
  };

  const state = loadLabState(labDir);
  state.poseAnalyses.unshift(record);
  state.poseAnalyses = state.poseAnalyses.slice(0, 12);
  saveLabState(labDir, state);
  return record;
}

// ============================================================================
// 产品化一站式引擎：静默建档 + 内容套餐一键出片 + 主库打通（场景写真 / 锁脸母版）
// ============================================================================

export async function ensurePersonaGnmIdentity(
  personaId: string,
  deps: GnmLabDeps = {}
): Promise<GnmIdentityProfile> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const state = loadLabState(labDir);
  const existing = state.identities[personaId];
  if (existing && Array.isArray(existing.identity) && existing.identity.length > 0) {
    return existing;
  }
  await fitPersonaGnmIdentity({ personaId, quality: 'fast' }, deps);
  const refreshed = loadLabState(labDir).identities[personaId];
  if (!refreshed) {
    throw new Error('自动 3D 骨相建档失败，请确认角色已完成锁脸');
  }
  return refreshed;
}

interface StudioPoseSpec {
  shotTitle: string;
  poseSummary: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  expressionPreset: string;
  expressionIntensity: number;
}

const PACK_TEMPLATES: Record<
  Exclude<GnmStudioPackType, 'ab-arena'>,
  { title: string; defaultScene: string; poses: StudioPoseSpec[] }
> = {
  'xhs-4shot': {
    title: '小红书电影感 4 连拍',
    defaultScene: '午后阳光咖啡馆靠窗座位，自然暖光胶片写实人像，穿米白色针织开衫，温柔浅景深',
    poses: [
      {
        shotTitle: '正面清冷氛围',
        poseSummary: '正脸 0° · 中性微抿',
        yawDeg: 0,
        pitchDeg: 0,
        rollDeg: 0,
        expressionPreset: 'NEUTRAL',
        expressionIntensity: 0.7,
      },
      {
        shotTitle: '右侧颜 32° 浅笑',
        poseSummary: '右转 32° · 自然微笑',
        yawDeg: 32,
        pitchDeg: -4,
        rollDeg: 0,
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.9,
      },
      {
        shotTitle: '左侧 42° 街角回眸',
        poseSummary: '左转 42° · 回眸微甜',
        yawDeg: -42,
        pitchDeg: 4,
        rollDeg: 4,
        expressionPreset: 'HAPPY',
        expressionIntensity: 0.85,
      },
      {
        shotTitle: '微仰露齿大笑',
        poseSummary: '右转 24° · 仰角露齿大笑',
        yawDeg: 24,
        pitchDeg: -8,
        rollDeg: -3,
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.0,
      },
    ],
  },
  'emoji-4pack': {
    title: 'IP 粉丝表情包 4 格',
    defaultScene: '干净明亮的室内柔光近景特写，自然日常穿搭，生动俏皮的社交媒体表情包质感',
    poses: [
      {
        shotTitle: '俏皮 Wink 眨眼',
        poseSummary: '左转 26° · 眨眼 Wink',
        yawDeg: -26,
        pitchDeg: 8,
        rollDeg: -6,
        expressionPreset: 'WINK_LEFT',
        expressionIntensity: 1.0,
      },
      {
        shotTitle: '元气露齿大笑',
        poseSummary: '右转 22° · 露齿大笑',
        yawDeg: 22,
        pitchDeg: -6,
        rollDeg: 4,
        expressionPreset: 'SMILE_WIDE',
        expressionIntensity: 1.0,
      },
      {
        shotTitle: '可爱嘟嘴卖萌',
        poseSummary: '左转 16° · 嘟嘴卖萌',
        yawDeg: -16,
        pitchDeg: 5,
        rollDeg: 6,
        expressionPreset: 'PUCKER',
        expressionIntensity: 1.0,
      },
      {
        shotTitle: '惊喜挑眉表情',
        poseSummary: '右转 14° · 微惊讶挑眉',
        yawDeg: 14,
        pitchDeg: 6,
        rollDeg: -4,
        expressionPreset: 'SURPRISE',
        expressionIntensity: 0.95,
      },
    ],
  },
};

export async function runGnmStudioPack(
  params: {
    personaId: string;
    packType: GnmStudioPackType;
    sceneNote?: string;
    aspectRatio?: AspectRatio;
    abPose?: Partial<StudioPoseSpec>;
  },
  deps: GnmLabDeps = {}
): Promise<GnmStudioPackRecord> {
  const t0 = Date.now();
  const labDir = deps.labDir || GNM_LAB_DIR;
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const settings: ProviderSettings = (deps.getSettingsFn ?? getEffectiveSettings)();
  const genImage = deps.generateImageFn ?? generateImageWithProvider;

  // 1. 静默确保当前角色拥有 3D 骨相（离线有本地骨架/.obj 时自动零算力兜底）
  let profile: { personaId: string; personaName: string; sourceImageUrl: string };
  const cachedIdentity = getCachedPersonaGnmIdentity(params.personaId, labDir);
  if (cachedIdentity && cachedIdentity.sourceImageUrl) {
    profile = cachedIdentity;
  } else {
    const offlineStatus = inspectOfflineEngineStatus(labDir, false);
    const hasLocal3dAssets =
      offlineStatus.rigReady ||
      offlineStatus.staticMoldCount > 0 ||
      Boolean(findPersonaLocalObjPath(labDir, params.personaId));

    if (hasLocal3dAssets && !deps.fitIdentityFn) {
      const store = (deps.loadStoreFn ?? loadStore)();
      const persona = store.personas.find((p) => p.id === params.personaId);
      const sourceImageUrl =
        (persona && (findPersonaFaceLockImageUrl(persona) || persona.coverImageUrl)) || '';
      if (!persona || !sourceImageUrl) {
        throw new Error('未找到指定角色或角色尚无锁脸母版');
      }
      profile = {
        personaId: persona.id,
        personaName: persona.name,
        sourceImageUrl,
      };
    } else {
      try {
        profile = await ensurePersonaGnmIdentity(params.personaId, deps);
      } catch (err) {
        if (!hasLocal3dAssets) throw err;
        const store = (deps.loadStoreFn ?? loadStore)();
        const persona = store.personas.find((p) => p.id === params.personaId);
        const sourceImageUrl =
          (persona && (findPersonaFaceLockImageUrl(persona) || persona.coverImageUrl)) || '';
        if (!persona || !sourceImageUrl) throw err;
        profile = {
          personaId: persona.id,
          personaName: persona.name,
          sourceImageUrl,
        };
      }
    }
  }
  const aspectRatio: AspectRatio = params.aspectRatio || '3:4';

  const packTemplate =
    params.packType === 'ab-arena' ? null : PACK_TEMPLATES[params.packType];
  const isAb = packTemplate === null;
  const packTitle = isAb
    ? `A/B 效果擂台 · ${params.abPose?.shotTitle || '右侧颜 35° 露齿大笑'}`
    : packTemplate.title;
  const sceneNote =
    (params.sceneNote || '').trim() ||
    (isAb
      ? '午后阳光咖啡馆靠窗座位，自然暖光胶片写实人像，穿米白色针织开衫，温柔浅景深'
      : packTemplate.defaultScene);

  const poseSpecs: StudioPoseSpec[] = isAb
    ? [
        {
          shotTitle: params.abPose?.shotTitle || '右侧颜 35° 露齿大笑',
          poseSummary:
            params.abPose?.poseSummary ||
            `Yaw ${params.abPose?.yawDeg ?? 35}° / Pitch ${params.abPose?.pitchDeg ?? -5}° · ${
              params.abPose?.expressionPreset || 'SMILE_WIDE'
            }`,
          yawDeg: Number(params.abPose?.yawDeg ?? 35),
          pitchDeg: Number(params.abPose?.pitchDeg ?? -5),
          rollDeg: Number(params.abPose?.rollDeg ?? 0),
          expressionPreset: (params.abPose?.expressionPreset || 'SMILE_WIDE').toUpperCase(),
          expressionIntensity: Number(params.abPose?.expressionIntensity ?? 1.0),
        },
      ]
    : packTemplate.poses;

  // 2. 先快速把全部 3D 骨相模具一次性渲染出来（每张 ~0.35s）
  const preparedPriors: Array<{
    spec: StudioPoseSpec;
    clayUrl: string;
    depthUrl: string;
    clayDataUri: string;
    depthDataUri: string;
  }> = [];

  for (const spec of poseSpecs) {
    const rendered = await renderGnmPriorView(
      {
        mode: 'director',
        personaId: profile.personaId,
        yawDeg: spec.yawDeg,
        pitchDeg: spec.pitchDeg,
        rollDeg: spec.rollDeg,
        expressionPreset: spec.expressionPreset,
        expressionIntensity: spec.expressionIntensity,
        includeObj: false,
      },
      deps
    );
    preparedPriors.push({
      spec,
      clayUrl: rendered.clayUrl,
      depthUrl: rendered.depthUrl,
      clayDataUri: readLabMediaAsDataUri(labDir, rendered.clayUrl),
      depthDataUri: readLabMediaAsDataUri(labDir, rendered.depthUrl),
    });
  }

  // 3. 生成写实成片（A/B 并行双出图；4 连拍控制 2 并发加速）
  const shots: GnmStudioShotItem[] = [];
  if (isAb) {
    const item = preparedPriors[0]!;
    const exprDesc =
      EXPRESSION_DESC_MAP[item.spec.expressionPreset] || 'natural expressive portrait mood';
    const slots = {
      YAW_DEG: String(item.spec.yawDeg),
      PITCH_DEG: String(item.spec.pitchDeg),
      ROLL_DEG: String(item.spec.rollDeg),
      EXPRESSION_DESC: exprDesc,
      SCENE_NOTE: sceneNote,
    };
    const guidedPrompt = renderGnmLabPromptFromDisk({
      templateName: 'gnm-prior-shoot-guided',
      slots,
      overlayDir,
    });
    const baselinePrompt = renderGnmLabPromptFromDisk({
      templateName: 'gnm-prior-shoot-baseline',
      slots,
      overlayDir,
    });

    const [guidedRes, baselineRes] = await Promise.all([
      genImage({
        prompt: guidedPrompt,
        aspectRatio,
        referenceUrls: [profile.sourceImageUrl, item.clayDataUri, item.depthDataUri],
        requireAllReferences: true,
        inputFidelity: 'high',
        preferInputFidelitySupport: true,
        settings,
      }),
      genImage({
        prompt: baselinePrompt,
        aspectRatio,
        referenceUrls: [profile.sourceImageUrl],
        inputFidelity: 'high',
        preferInputFidelitySupport: true,
        settings,
      }),
    ]);

    shots.push({
      id: `shot-${crypto.randomUUID().slice(0, 8)}`,
      shotTitle: item.spec.shotTitle,
      poseSummary: item.spec.poseSummary,
      yawDeg: item.spec.yawDeg,
      pitchDeg: item.spec.pitchDeg,
      rollDeg: item.spec.rollDeg,
      expressionPreset: item.spec.expressionPreset,
      clayUrl: item.clayUrl,
      depthUrl: item.depthUrl,
      guidedImageUrl: guidedRes.imageUrl,
      baselineImageUrl: baselineRes.imageUrl,
      modelLabel: guidedRes.modelLabel,
    });
  } else {
    // 2 并发批量出 4 连拍
    for (let i = 0; i < preparedPriors.length; i += 2) {
      const batch = preparedPriors.slice(i, i + 2);
      const batchResults = await Promise.all(
        batch.map(async (item) => {
          const exprDesc =
            EXPRESSION_DESC_MAP[item.spec.expressionPreset] || 'natural expressive portrait mood';
          const prompt = renderGnmLabPromptFromDisk({
            templateName: 'gnm-prior-shoot-guided',
            slots: {
              YAW_DEG: String(item.spec.yawDeg),
              PITCH_DEG: String(item.spec.pitchDeg),
              ROLL_DEG: String(item.spec.rollDeg),
              EXPRESSION_DESC: exprDesc,
              SCENE_NOTE: sceneNote,
            },
            overlayDir,
          });
          const res = await genImage({
            prompt,
            aspectRatio,
            referenceUrls: [profile.sourceImageUrl, item.clayDataUri, item.depthDataUri],
            requireAllReferences: true,
            inputFidelity: 'high',
            preferInputFidelitySupport: true,
            settings,
          });
          return {
            id: `shot-${crypto.randomUUID().slice(0, 8)}`,
            shotTitle: item.spec.shotTitle,
            poseSummary: item.spec.poseSummary,
            yawDeg: item.spec.yawDeg,
            pitchDeg: item.spec.pitchDeg,
            rollDeg: item.spec.rollDeg,
            expressionPreset: item.spec.expressionPreset,
            clayUrl: item.clayUrl,
            depthUrl: item.depthUrl,
            guidedImageUrl: res.imageUrl,
            modelLabel: res.modelLabel,
          } satisfies GnmStudioShotItem;
        })
      );
      shots.push(...batchResults);
    }
  }

  const record: GnmStudioPackRecord = {
    id: `pack-${crypto.randomUUID().slice(0, 8)}`,
    packType: params.packType,
    packTitle,
    personaId: profile.personaId,
    personaName: profile.personaName,
    sourceImageUrl: profile.sourceImageUrl,
    sceneNote,
    aspectRatio,
    shots,
    timingSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    createdAt: new Date().toISOString(),
  };

  const state = loadLabState(labDir);
  state.studioPacks.unshift(record);
  state.studioPacks = state.studioPacks.slice(0, 16);
  saveLabState(labDir, state);
  return record;
}

export async function runGnmCastingShot(
  params: {
    mode: 'blend' | 'random';
    personaIdA?: string;
    personaIdB?: string;
    blendWeight?: number;
    gender?: string;
    ethnicity?: string;
    seed?: number;
    extraNote?: string;
  },
  deps: GnmLabDeps = {}
): Promise<GnmStudioCastingRecord> {
  const t0 = Date.now();
  const labDir = deps.labDir || GNM_LAB_DIR;
  const seed = params.seed ?? Math.floor(Math.random() * 90_000) + 1000;

  let profA: GnmIdentityProfile | undefined;
  let profB: GnmIdentityProfile | undefined;
  if (params.mode === 'blend') {
    if (!params.personaIdA || !params.personaIdB) {
      throw new Error('双角色融脸请选择两位数字人');
    }
    profA = await ensurePersonaGnmIdentity(params.personaIdA, deps);
    profB = await ensurePersonaGnmIdentity(params.personaIdB, deps);
  }

  const rendered = await renderGnmPriorView(
    params.mode === 'blend'
      ? {
          mode: 'blend',
          personaId: profA!.personaId,
          personaIdB: profB!.personaId,
          blendWeight: params.blendWeight ?? 0.5,
          yawDeg: 0,
          pitchDeg: 0,
          expressionPreset: 'NEUTRAL',
          includeObj: true,
        }
      : {
          mode: 'random',
          gender: (params.gender || 'FEMALE').toUpperCase(),
          ethnicity: (params.ethnicity || 'ASIAN').toUpperCase(),
          seed,
          yawDeg: 0,
          pitchDeg: 0,
          expressionPreset: 'NEUTRAL',
          includeObj: true,
        },
    deps
  );

  const generated = await generateRealisticFromGnmPrior(
    {
      renderId: rendered.id,
      sceneNote: params.extraNote,
      aspectRatio: '3:4',
      includeBaseline: false,
    },
    deps
  );

  const portraitUrl = generated.generatedShots?.guidedImageUrl;
  if (!portraitUrl) {
    throw new Error('未能生成 3:4 写实定妆照');
  }

  const record: GnmStudioCastingRecord = {
    id: `cast-${crypto.randomUUID().slice(0, 8)}`,
    mode: params.mode,
    personaIdA: profA?.personaId,
    personaNameA: profA?.personaName,
    personaIdB: profB?.personaId,
    personaNameB: profB?.personaName,
    blendWeight: params.mode === 'blend' ? (rendered.blendWeight ?? 0.5) : undefined,
    randomSpec:
      params.mode === 'random'
        ? {
            gender: (params.gender || 'FEMALE').toUpperCase(),
            ethnicity: (params.ethnicity || 'ASIAN').toUpperCase(),
            seed,
          }
        : undefined,
    clayUrl: rendered.clayUrl,
    depthUrl: rendered.depthUrl,
    objUrl: rendered.objUrl,
    portraitImageUrl: portraitUrl,
    extraNote: params.extraNote?.trim() || undefined,
    modelLabel: generated.generatedShots?.modelLabel,
    timingSec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    createdAt: new Date().toISOString(),
  };

  const state = loadLabState(labDir);
  state.studioCastings.unshift(record);
  state.studioCastings = state.studioCastings.slice(0, 16);
  saveLabState(labDir, state);
  return record;
}

export function saveGnmPackToPhotoShoot(
  params: {
    packId: string;
    shotIds?: string[];
    titleOverride?: string;
  },
  deps: GnmLabDeps = {}
): { shoot: IpPhotoShootEntity; pack: GnmStudioPackRecord } {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const state = loadLabState(labDir);
  const pack = state.studioPacks.find((p) => p.id === params.packId);
  if (!pack) {
    throw new Error('未找到对应的 3D 导演棚拍摄记录');
  }

  const selectedShots =
    Array.isArray(params.shotIds) && params.shotIds.length > 0
      ? pack.shots.filter((s) => params.shotIds!.includes(s.id))
      : pack.shots;
  if (selectedShots.length === 0) {
    throw new Error('没有可保存的成片');
  }

  const now = new Date().toISOString();
  const shootId = `shoot-gnm-${crypto.randomUUID().slice(0, 8)}`;
  const candidates: CandidateImage[] = selectedShots.map((s) => ({
    id: `cand-${crypto.randomUUID().slice(0, 8)}`,
    imageUrl: s.guidedImageUrl,
    prompt: `3D 导演棚 · ${s.shotTitle}（${s.poseSummary}）· ${pack.sceneNote}`,
    viewSpec: pack.aspectRatio,
    aspectRatio: pack.aspectRatio,
    skillIdUsed: 'gnm-lab-3d-guidance',
    skillHashSignature: 'gnm-3d-studio',
    modelLabel: s.modelLabel || 'GNM 3D 导演棚',
    referenceUrls: [pack.sourceImageUrl],
    shotTitle: s.shotTitle,
    shotType: s.poseSummary,
    sceneDetail: pack.sceneNote,
    createdAt: now,
  }));

  const newShoot: IpPhotoShootEntity = {
    id: shootId,
    personaId: pack.personaId,
    personaName: pack.personaName,
    title: (params.titleOverride || '').trim() || `${pack.packTitle} · ${pack.personaName}`,
    sceneId: 'gnm-3d-director',
    sceneName: '3D 导演棚（多机位锁定）',
    aspectRatio: pack.aspectRatio,
    customPromptNote: pack.sceneNote,
    directorSummary: `通过 GNM 3D 骨相锁定机位与微表情生成（共 ${candidates.length} 张）`,
    plannedShotCount: candidates.length,
    completedShotCount: candidates.length,
    failedShotCount: 0,
    candidates,
    selectedCandidateId: candidates[0]?.id,
    generationStatus: 'ready',
    createdAt: now,
    updatedAt: now,
  };

  const doMutate = deps.mutateStoreFn ?? mutateStore;
  doMutate((store) => {
    const personaExists = store.personas.some((p) => p.id === pack.personaId);
    if (!personaExists) {
      throw new Error('正式角色库中未找到该数字人');
    }
    if (!store.photoShoots) store.photoShoots = [];
    store.photoShoots.unshift(newShoot);
    return newShoot;
  });

  pack.savedShootId = shootId;
  saveLabState(labDir, state);
  return { shoot: newShoot, pack };
}

export function applyGnmCastingToPersona(
  params: {
    castingId: string;
    action: 'replace_current' | 'create_new';
    personaId?: string;
    newPersonaName?: string;
  },
  deps: GnmLabDeps = {}
): { persona: PersonaEntity; casting: GnmStudioCastingRecord } {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const state = loadLabState(labDir);
  const casting = state.studioCastings.find((c) => c.id === params.castingId);
  if (!casting) {
    throw new Error('未找到对应的 3D 选角记录');
  }

  const doMutate = deps.mutateStoreFn ?? mutateStore;
  const now = new Date().toISOString();

  const persona = doMutate((store) => {
    if (params.action === 'create_new') {
      const name =
        (params.newPersonaName || '').trim() ||
        (casting.mode === 'blend'
          ? `${casting.personaNameA || '角色A'}×${casting.personaNameB || '角色B'} 新面孔`
          : `3D 原创新面孔 #${casting.randomSpec?.seed || '01'}`);
      const genderRaw = casting.randomSpec?.gender;
      const gender =
        genderRaw === 'MALE' ? 'male' : genderRaw === 'FEMALE' ? 'female' : 'unspecified';
      const entity = createPersonaEntity({
        name,
        tagline:
          casting.mode === 'blend'
            ? `由 ${casting.personaNameA} 与 ${casting.personaNameB} 3D 骨相精准融合诞生`
            : '由 GNM 原创 3D 骨相生成的防撞脸商业数字人',
        roleBadge: '3D 骨相原创',
        initialImageUrl: casting.portraitImageUrl,
        profile: {
          gender,
          facialAndBodyAnchor: casting.extraNote || '基于 GNM 3D 参数化头骨构建的稳定原创骨相',
          tags: ['3D原创骨相', '高辨识度'],
        },
      });
      store.personas.unshift(entity);
      return entity;
    }

    const targetId = params.personaId || casting.personaIdA;
    const existing = store.personas.find((p) => p.id === targetId);
    if (!existing) {
      throw new Error('未找到需要更新锁脸母版的数字人');
    }
    const faceVar =
      existing.variants.find((v) => v.id === existing.faceLockVariantId || v.isFaceLockMaster) ||
      existing.variants[0];
    if (!faceVar) {
      throw new Error('该数字人缺少锁脸母版槽位');
    }
    const cand: CandidateImage = {
      id: `cand-gnm-${crypto.randomUUID().slice(0, 8)}`,
      imageUrl: casting.portraitImageUrl,
      prompt: 'GNM 3D 捏骨选角室生成 3:4 锁脸母版',
      viewSpec: faceVar.viewSpec,
      aspectRatio: '3:4',
      skillIdUsed: 'gnm-lab-3d-guidance',
      skillHashSignature: 'gnm-3d-casting',
      modelLabel: casting.modelLabel || 'GNM 3D 选角室',
      referenceUrls: [],
      createdAt: now,
    };
    faceVar.candidates.push(cand);
    faceVar.committedImageUrl = casting.portraitImageUrl;
    faceVar.committedCandidateId = cand.id;
    faceVar.generationStatus = 'ready';
    faceVar.updatedAt = now;
    existing.coverImageUrl = casting.portraitImageUrl;
    existing.updatedAt = now;
    return existing;
  });

  casting.appliedPersonaId = persona.id;
  casting.appliedPersonaName = persona.name;
  saveLabState(labDir, state);
  return { persona, casting };
}
