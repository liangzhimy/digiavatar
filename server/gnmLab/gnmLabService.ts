import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { GNM_LAB_DIR, OVERLAYS_DIR } from '../paths.js';
import { getEffectiveSettings, loadStore } from '../store.js';
import {
  generateImageWithProvider,
  loadImageUrlAsBuffer,
} from '../providers/imageProvider.js';
import type { AspectRatio, PersonaEntity, ProviderSettings } from '../types.js';
import { renderGnmLabPromptFromDisk } from './gnmPromptOverlay.js';
import {
  callGnmAnalyzePose,
  callGnmFitIdentity,
  callGnmRenderPrior,
  callGnmTrackVideo,
  probeGnmWorkerHealth,
  saveGnmWorkerBaseUrl,
  type GnmAnalyzePoseItemResult,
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
  identity: number[];
  poseDeg: GnmPoseDeg;
  overlayUrl: string;
  landmarksUrl: string;
  canonicalClayUrl: string;
  canonicalDepthUrl: string;
  objUrl: string;
  openxr: GnmOpenxrSummary;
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

interface GnmLabStateFile {
  identities: Record<string, GnmIdentityProfile>;
  priorRenders: GnmPriorRenderRecord[];
  videoTransfers: GnmVideoTransferRecord[];
  poseAnalyses: GnmPoseAnalysisRecord[];
}

export interface GnmLabDeps {
  labDir?: string;
  overlayDir?: string;
  tunnelFile?: string;
  fetchFn?: typeof fetch;
  loadStoreFn?: typeof loadStore;
  getSettingsFn?: typeof getEffectiveSettings;
  loadImageBufferFn?: typeof loadImageUrlAsBuffer;
  generateImageFn?: typeof generateImageWithProvider;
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
    return { identities: {}, priorRenders: [], videoTransfers: [], poseAnalyses: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(fp, 'utf8')) as Partial<GnmLabStateFile>;
    return {
      identities: parsed.identities || {},
      priorRenders: Array.isArray(parsed.priorRenders) ? parsed.priorRenders : [],
      videoTransfers: Array.isArray(parsed.videoTransfers) ? parsed.videoTransfers : [],
      poseAnalyses: Array.isArray(parsed.poseAnalyses) ? parsed.poseAnalyses : [],
    };
  } catch {
    return { identities: {}, priorRenders: [], videoTransfers: [], poseAnalyses: [] };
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
  identities: Record<string, Omit<GnmIdentityProfile, 'identity'> & { hasIdentityVector: boolean }>;
  priorRenders: GnmPriorRenderRecord[];
  videoTransfers: GnmVideoTransferRecord[];
  poseAnalyses: GnmPoseAnalysisRecord[];
}> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const [health, state] = await Promise.all([
    probeGnmWorkerHealth({ fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }),
    Promise.resolve(loadLabState(labDir)),
  ]);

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
    identities: publicIdentities,
    priorRenders: state.priorRenders.slice(0, 24),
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
  const fitResp = await callGnmFitIdentity(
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

  if (params.mode === 'director' || params.mode === 'blend') {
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

  const workerResp = await callGnmRenderPrior(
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

  const id = `prior-${crypto.randomUUID().slice(0, 8)}`;
  const clayUrl = saveLabBinary(
    labDir,
    'renders',
    `${id}-clay.png`,
    Buffer.from(workerResp.clayPngBase64, 'base64')
  );
  const depthUrl = saveLabBinary(
    labDir,
    'renders',
    `${id}-depth.png`,
    Buffer.from(workerResp.depthPngBase64, 'base64')
  );
  const normalUrl = saveLabBinary(
    labDir,
    'renders',
    `${id}-normal.png`,
    Buffer.from(workerResp.normalPngBase64, 'base64')
  );
  const objUrl = workerResp.objText
    ? saveLabText(labDir, 'renders', `${id}.obj`, workerResp.objText)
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
    openxr: workerResp.openxr,
    timingSec: workerResp.timingSec,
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
    if (!profA) {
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
      referenceUrls: [profA.sourceImageUrl, clayDataUri, depthDataUri],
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
        referenceUrls: [profA.sourceImageUrl],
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
