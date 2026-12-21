import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GNM_LAB_DIR, OVERLAYS_DIR } from '../paths.js';
import { getEffectiveSettings, loadStore } from '../store.js';
import { generateImageWithProvider } from '../providers/imageProvider.js';
import {
  createOpenAiSdkClient,
  resolveActiveLlmChannel,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import type { AspectRatio, ProviderSettings } from '../types.js';
import { z } from 'zod';
import {
  buildGnmGlbBinary,
  isRenderableGnmMesh,
  loadOfflineExpressionRig,
  parseObjFile,
  renderOfflineGnmMultiPass,
  type GnmMultiPassBBox,
  type GnmMultiPassKeypoints,
  type OfflineExpressionRig,
} from './gnmOfflineRenderer.js';
import { findPersonaLocalObjPath } from './gnmOfflineMoldHub.js';
import { renderGnmLabPromptFromDisk } from './gnmPromptOverlay.js';
import { findPersonaFaceLockImageUrl, type GnmLabDeps } from './gnmLabService.js';

export type OpenLabMeshSource = 'persona-obj' | 'offline-neutral' | 'unavailable';

export interface OpenLabExpressionMeta {
  key: string;
  label: string;
  desc: string;
}

export const OPEN_LAB_EXPRESSION_CATALOG: Record<string, { label: string; desc: string }> = {
  HAPPY: { label: '开心微笑', desc: 'natural warm happy smile with soft smiling eyes' },
  SMILE_WIDE: { label: '露齿灿笑', desc: 'bright wide open-tooth cheerful smile' },
  SURPRISE: { label: '惊喜张嘴', desc: 'surprised wide eyes with mouth gently open' },
  WINK_LEFT: { label: '左眼眨眼', desc: 'playful left-eye wink with lively charm' },
  WINK_RIGHT: { label: '右眼眨眼', desc: 'playful right-eye wink with lively charm' },
  PUCKER: { label: '俏皮嘟嘴', desc: 'cute playful pursed lips pucker' },
  FUNNELER: { label: '轻呼圆唇', desc: 'curious rounded O-shape lips expression' },
  TONGUE_CENTER: { label: '吐舌卖萌', desc: 'cheeky playful sticking tongue out slightly' },
  SQUINT: { label: '眯眼笑意', desc: 'playful squinting eyes amused expression' },
  DISGUST: { label: '嫌弃皱眉', desc: 'subtle scrunched-nose playfully unimpressed expression' },
  SNARL: { label: '酷拽挑唇', desc: 'cool edgy raised-lip smirk attitude' },
  CORNERS_DOWN: { label: '委屈瘪嘴', desc: 'pouting downturned corners soft aggrieved look' },
  LIPS_ROLL_IN: { label: '抿唇克制', desc: 'composed lightly tucked-in lips thoughtful expression' },
  MOUTH_LEFT: { label: '歪嘴向左', desc: 'quirky mouth shifted slightly left thinking look' },
  MOUTH_RIGHT: { label: '歪嘴向右', desc: 'quirky mouth shifted slightly right thinking look' },
  BLOW: { label: '鼓腮吹气', desc: 'cute puffed cheeks blowing air expression' },
  SUCK: { label: '吸腮搞怪', desc: 'playful sucked-in cheeks funny expression' },
  STRETCH_FACE: { label: '舒展张颌', desc: 'open jaw expressive singing or speaking look' },
  COMPRESS_FACE: { label: '紧绷皱脸', desc: 'scrunched focused expressive face' },
  PLATYSMA: { label: '紧张咬牙', desc: 'tense dramatic clenched expression' },
};

export interface OpenLabRigMeta {
  ready: boolean;
  rigReady: boolean;
  meshSource: OpenLabMeshSource;
  personaId?: string;
  personaName?: string;
  portraitUrl?: string;
  vertexCount: number;
  faceCount: number;
  expressions: OpenLabExpressionMeta[];
  glbUrl: string;
}

export interface OpenLabGlbResult {
  buffer: Buffer;
  filename: string;
  vertexCount: number;
  faceCount: number;
  targetNames: string[];
  meshSource: OpenLabMeshSource;
}

export interface OpenLabControlNetPackResult {
  id: string;
  createdAt: string;
  meshSource: OpenLabMeshSource;
  personaId?: string;
  width: number;
  height: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  expressionWeights: Record<string, number>;
  clayUrl: string;
  depthUrl: string;
  normalUrl: string;
  maskUrl: string;
  poseJsonUrl: string;
  bbox: GnmMultiPassBBox;
  keypoints: GnmMultiPassKeypoints;
  timingMs: number;
}

export interface OpenLabShootResult {
  id: string;
  createdAt: string;
  personaId: string;
  personaName: string;
  imageUrl: string;
  modelLabel?: string;
  clayUrl: string;
  depthUrl: string;
  normalUrl: string;
  maskUrl: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  expressionSummary: string;
  timingMs: number;
}

interface ResolvedOpenLabMesh {
  baseVertices: Float32Array;
  faces: Uint32Array;
  deltas: Map<string, Float32Array>;
  meshSource: OpenLabMeshSource;
  cacheKey: string;
  vertexCount: number;
  faceCount: number;
}

const MAX_GLB_CACHE = 8;
const glbCache = new Map<string, OpenLabGlbResult>();

function resolveOpenLabMesh(labDir: string, personaId?: string): ResolvedOpenLabMesh | null {
  const rig: OfflineExpressionRig | null = loadOfflineExpressionRig(labDir);
  const personaObjPath = findPersonaLocalObjPath(labDir, personaId);

  if (personaObjPath) {
    try {
      const objMesh = parseObjFile(personaObjPath);
      if (isRenderableGnmMesh(objMesh)) {
        const objStat = fs.statSync(personaObjPath);
        const rigMatches = Boolean(rig && rig.manifest.vertexCount === objMesh.vertexCount);
        const rigSig = rigMatches && rig ? `${rig.manifest.builtAt}:${rig.deltas.size}` : 'no-rig';
        return {
          baseVertices: objMesh.vertices,
          faces: rigMatches && rig ? rig.faces : objMesh.faces,
          deltas: rigMatches && rig ? rig.deltas : new Map(),
          meshSource: 'persona-obj',
          cacheKey: `persona:${personaObjPath}:${objStat.mtimeMs}:${rigSig}`,
          vertexCount: objMesh.vertexCount,
          faceCount: rigMatches && rig ? rig.manifest.faceCount : objMesh.faceCount,
        };
      }
    } catch {
      // Fall through to offline neutral rig
    }
  }

  if (rig && rig.manifest.vertexCount >= 100 && rig.manifest.faceCount >= 100) {
    return {
      baseVertices: rig.neutralVertices,
      faces: rig.faces,
      deltas: rig.deltas,
      meshSource: 'offline-neutral',
      cacheKey: `neutral:${rig.dir}:${rig.manifest.builtAt}:${rig.deltas.size}`,
      vertexCount: rig.manifest.vertexCount,
      faceCount: rig.manifest.faceCount,
    };
  }

  return null;
}

function clampDeg(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 10) / 10));
}

function sanitizeExpressionWeights(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim().toUpperCase();
    const num = Number(v);
    if (!key || !Number.isFinite(num) || Math.abs(num) < 0.005) continue;
    out[key] = Math.round(Math.max(-0.5, Math.min(1.5, num)) * 1000) / 1000;
  }
  return out;
}

function describeExpressionWeights(weights: Record<string, number>): {
  enDesc: string;
  zhSummary: string;
} {
  const ranked = Object.entries(weights)
    .filter(([, v]) => v > 0.08)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  if (ranked.length === 0) {
    return {
      enDesc: 'calm natural neutral portrait expression with relaxed gaze',
      zhSummary: '自然平静',
    };
  }

  const enParts: string[] = [];
  const zhParts: string[] = [];
  for (const [key, val] of ranked) {
    const meta = OPEN_LAB_EXPRESSION_CATALOG[key];
    const pct = Math.round(val * 100);
    if (meta) {
      enParts.push(`${meta.desc} (${pct}%)`);
      zhParts.push(`${meta.label} ${pct}%`);
    } else {
      enParts.push(`${key.toLowerCase().replace(/_/g, ' ')} (${pct}%)`);
      zhParts.push(`${key} ${pct}%`);
    }
  }
  return {
    enDesc: enParts.join(', '),
    zhSummary: zhParts.join(' · '),
  };
}

export function getOpenLabRigMeta(
  personaId?: string,
  deps: GnmLabDeps = {}
): OpenLabRigMeta {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const store = (deps.loadStoreFn ?? loadStore)();
  const pid = (personaId || '').trim();
  const persona = pid ? store.personas.find((p) => p.id === pid) : undefined;
  const resolved = resolveOpenLabMesh(labDir, persona?.id);

  const expressions: OpenLabExpressionMeta[] = resolved
    ? Array.from(resolved.deltas.keys())
        .sort()
        .map((key) => ({
          key,
          label: OPEN_LAB_EXPRESSION_CATALOG[key]?.label || key,
          desc: OPEN_LAB_EXPRESSION_CATALOG[key]?.desc || key.toLowerCase().replace(/_/g, ' '),
        }))
    : [];

  const query = persona?.id ? `?personaId=${encodeURIComponent(persona.id)}` : '';
  return {
    ready: Boolean(resolved),
    rigReady: Boolean(resolved && resolved.deltas.size > 0),
    meshSource: resolved ? resolved.meshSource : 'unavailable',
    personaId: persona?.id,
    personaName: persona?.name,
    portraitUrl: persona ? findPersonaFaceLockImageUrl(persona) || persona.coverImageUrl : undefined,
    vertexCount: resolved?.vertexCount ?? 0,
    faceCount: resolved?.faceCount ?? 0,
    expressions,
    glbUrl: `/api/labs/gnm/open-lab/rig.glb${query}`,
  };
}

export function buildOpenLabGlb(
  personaId?: string,
  deps: GnmLabDeps = {}
): OpenLabGlbResult {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const store = (deps.loadStoreFn ?? loadStore)();
  const pid = (personaId || '').trim();
  const persona = pid ? store.personas.find((p) => p.id === pid) : undefined;
  const resolved = resolveOpenLabMesh(labDir, persona?.id);
  if (!resolved) {
    throw new Error('本地离线 3D 骨架尚未就绪，请先在左侧点击「3D 离线引擎」完成初始化');
  }

  const cached = glbCache.get(resolved.cacheKey);
  if (cached) {
    glbCache.delete(resolved.cacheKey);
    glbCache.set(resolved.cacheKey, cached);
    return cached;
  }

  const safeName = (persona?.name || 'gnm-head')
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'gnm-head';

  const built = buildGnmGlbBinary({
    name: persona?.id ? `GnmHead_${persona.id}` : 'GnmHead_Neutral',
    baseVertices: resolved.baseVertices,
    faces: resolved.faces,
    deltas: resolved.deltas,
  });

  const result: OpenLabGlbResult = {
    buffer: built.buffer,
    filename: `${safeName}-gnm-rig.glb`,
    vertexCount: built.vertexCount,
    faceCount: built.faceCount,
    targetNames: built.targetNames,
    meshSource: resolved.meshSource,
  };

  if (glbCache.size >= MAX_GLB_CACHE) {
    const oldest = glbCache.keys().next().value;
    if (oldest) glbCache.delete(oldest);
  }
  glbCache.set(resolved.cacheKey, result);
  return result;
}

export async function exportOpenLabControlNetPack(
  params: {
    personaId?: string;
    yawDeg?: number;
    pitchDeg?: number;
    rollDeg?: number;
    expressionWeights?: Record<string, number>;
    width?: number;
    height?: number;
  },
  deps: GnmLabDeps = {}
): Promise<OpenLabControlNetPackResult> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const resolved = resolveOpenLabMesh(labDir, params.personaId);
  if (!resolved) {
    throw new Error('本地离线 3D 骨架尚未就绪，无法渲染 ControlNet 控制图四件套');
  }

  const yawDeg = clampDeg(params.yawDeg, 0, -75, 75);
  const pitchDeg = clampDeg(params.pitchDeg, 0, -45, 45);
  const rollDeg = clampDeg(params.rollDeg, 0, -40, 40);
  const width = Math.max(256, Math.min(1024, Math.round(Number(params.width) || 512)));
  const height = Math.max(256, Math.min(1024, Math.round(Number(params.height) || 640)));
  const expressionWeights = sanitizeExpressionWeights(params.expressionWeights);

  const rendered = await renderOfflineGnmMultiPass({
    baseVertices: resolved.baseVertices,
    faces: resolved.faces,
    deltas: resolved.deltas,
    expressionWeights,
    yawDeg,
    pitchDeg,
    rollDeg,
    width,
    height,
  });

  const id = `cn-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const relDir = path.join('open-lab-exports', id);
  const absDir = path.join(labDir, relDir);
  fs.mkdirSync(absDir, { recursive: true });

  const createdAt = new Date().toISOString();
  const poseMeta = {
    id,
    createdAt,
    generator: 'AvatorPlat GNM Open 3D Lab',
    meshSource: resolved.meshSource,
    personaId: params.personaId || null,
    resolution: { width, height },
    poseDeg: { yaw: yawDeg, pitch: pitchDeg, roll: rollDeg },
    expressionWeights,
    bbox: rendered.bbox,
    keypointsNormalized: rendered.keypoints,
    vertexCount: rendered.vertexCount,
    faceCount: rendered.faceCount,
  };

  fs.writeFileSync(path.join(absDir, 'clay.png'), rendered.clayPng);
  fs.writeFileSync(path.join(absDir, 'depth.png'), rendered.depthPng);
  fs.writeFileSync(path.join(absDir, 'normal.png'), rendered.normalPng);
  fs.writeFileSync(path.join(absDir, 'mask.png'), rendered.maskPng);
  fs.writeFileSync(path.join(absDir, 'pose.json'), JSON.stringify(poseMeta, null, 2), 'utf8');

  const urlPrefix = `/gnm-lab-media/open-lab-exports/${id}`;
  return {
    id,
    createdAt,
    meshSource: resolved.meshSource,
    personaId: params.personaId,
    width,
    height,
    yawDeg,
    pitchDeg,
    rollDeg,
    expressionWeights,
    clayUrl: `${urlPrefix}/clay.png`,
    depthUrl: `${urlPrefix}/depth.png`,
    normalUrl: `${urlPrefix}/normal.png`,
    maskUrl: `${urlPrefix}/mask.png`,
    poseJsonUrl: `${urlPrefix}/pose.json`,
    bbox: rendered.bbox,
    keypoints: rendered.keypoints,
    timingMs: rendered.timingMs,
  };
}

export async function shootFromOpenLabPose(
  params: {
    personaId: string;
    yawDeg?: number;
    pitchDeg?: number;
    rollDeg?: number;
    expressionWeights?: Record<string, number>;
    sceneNote?: string;
    aspectRatio?: AspectRatio;
  },
  deps: GnmLabDeps = {}
): Promise<OpenLabShootResult> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const store = (deps.loadStoreFn ?? loadStore)();
  const persona = store.personas.find((p) => p.id === params.personaId);
  if (!persona) {
    throw new Error('请先选择一位人设角色');
  }
  const faceLockUrl = findPersonaFaceLockImageUrl(persona) || persona.coverImageUrl;
  if (!faceLockUrl) {
    throw new Error('当前人设尚未完成锁脸定妆，请先在「定妆锚点」生成锁脸照');
  }

  const t0 = performance.now();
  const pack = await exportOpenLabControlNetPack(
    {
      personaId: persona.id,
      yawDeg: params.yawDeg,
      pitchDeg: params.pitchDeg,
      rollDeg: params.rollDeg,
      expressionWeights: params.expressionWeights,
      width: 512,
      height: 640,
    },
    deps
  );

  const absDir = path.join(labDir, 'open-lab-exports', pack.id);
  const clayDataUri = `data:image/png;base64,${fs.readFileSync(path.join(absDir, 'clay.png')).toString('base64')}`;
  const depthDataUri = `data:image/png;base64,${fs.readFileSync(path.join(absDir, 'depth.png')).toString('base64')}`;

  const { enDesc, zhSummary } = describeExpressionWeights(pack.expressionWeights);
  const sceneNote =
    (params.sceneNote || '').trim() ||
    'natural studio window daylight portrait, crisp editorial lens depth of field, authentic skin texture';
  const aspectRatio: AspectRatio = params.aspectRatio || '3:4';

  const prompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-prior-shoot-guided',
    slots: {
      YAW_DEG: String(pack.yawDeg),
      PITCH_DEG: String(pack.pitchDeg),
      ROLL_DEG: String(pack.rollDeg),
      EXPRESSION_DESC: enDesc,
      SCENE_NOTE: sceneNote,
    },
    overlayDir,
  });

  const settings: ProviderSettings = (deps.getSettingsFn ?? getEffectiveSettings)();
  const genImage = deps.generateImageFn ?? generateImageWithProvider;

  const genRes = await genImage({
    prompt,
    aspectRatio,
    referenceUrls: [faceLockUrl, clayDataUri, depthDataUri],
    requireAllReferences: true,
    inputFidelity: 'high',
    preferInputFidelitySupport: true,
    settings,
  });

  const timingMs = Math.round((performance.now() - t0) * 10) / 10;
  return {
    id: pack.id,
    createdAt: new Date().toISOString(),
    personaId: persona.id,
    personaName: persona.name,
    imageUrl: genRes.imageUrl,
    modelLabel: genRes.modelLabel,
    clayUrl: pack.clayUrl,
    depthUrl: pack.depthUrl,
    normalUrl: pack.normalUrl,
    maskUrl: pack.maskUrl,
    yawDeg: pack.yawDeg,
    pitchDeg: pack.pitchDeg,
    rollDeg: pack.rollDeg,
    expressionSummary: zhSummary,
    timingMs,
  };
}

// ============================================================================
// 一句话 AI 控全脸表情与姿态（Skill-First .md 规范驱动 + 离线关键词兜底）
// ============================================================================

export interface OpenLabAiPoseResult {
  instruction: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  expressionWeights: Record<string, number>;
  summaryZh: string;
  sceneSuggestion?: string;
  source: 'llm' | 'offline-fallback';
  modelLabel?: string;
  timingMs: number;
}

export interface OpenLabAiPoseDeps extends GnmLabDeps {
  chatCompletionFn?: (params: {
    prompt: string;
    settings: ProviderSettings;
  }) => Promise<{ content: string; modelLabel?: string }>;
}

const AiPoseResponseSchema = z.object({
  yawDeg: z.number().finite().optional().default(0),
  pitchDeg: z.number().finite().optional().default(0),
  rollDeg: z.number().finite().optional().default(0),
  expressionWeights: z.record(z.string(), z.number().finite()).optional().default({}),
  summaryZh: z.string().trim().min(1).max(40).optional(),
  sceneSuggestion: z.string().trim().max(180).optional(),
});

function parseInstructionOfflineFallback(
  instruction: string,
  allowedKeys: Set<string>
): Omit<OpenLabAiPoseResult, 'instruction' | 'source' | 'timingMs'> {
  const txt = instruction.toLowerCase();
  let yawDeg = 0;
  let pitchDeg = 0;
  let rollDeg = 0;
  const weights: Record<string, number> = {};

  const setW = (key: string, val: number) => {
    if (allowedKeys.size === 0 || allowedKeys.has(key)) {
      weights[key] = Math.max(weights[key] ?? 0, val);
    }
  };

  // Pose cues
  if (/向左看|往左转|左侧|左转|look left|turn left/.test(txt)) yawDeg = -22;
  else if (/向右看|往右转|右侧|右转|look right|turn right/.test(txt)) yawDeg = 22;

  if (/微仰|抬头|仰头|傲娇|look up|chin up/.test(txt)) pitchDeg = -10;
  else if (/低头|害羞|垂眸|俯视|look down|chin down/.test(txt)) pitchDeg = 10;

  if (/右歪头|向右歪/.test(txt)) rollDeg = -12;
  else if (/左歪头|向左歪|歪头|tilt/.test(txt)) rollDeg = 12;

  // Expression cues
  if (/露齿|大笑|灿笑|哈哈|laugh|big smile/.test(txt)) {
    setW('SMILE_WIDE', 0.95);
    setW('HAPPY', 0.75);
  } else if (/微笑|甜笑|笑|开心|温柔|smile|happy/.test(txt)) {
    setW('HAPPY', 0.85);
    setW('SMILE_WIDE', 0.28);
  }
  if (/左眼眨|眨左眼|wink left|单眼/.test(txt)) setW('WINK_LEFT', 0.95);
  else if (/右眼眨|眨右眼|wink right/.test(txt)) setW('WINK_RIGHT', 0.95);
  else if (/眨眼|电眼|wink/.test(txt)) {
    setW('WINK_LEFT', 0.92);
    setW('HAPPY', 0.45);
  }
  if (/眯眼|微眯|审视|squint/.test(txt)) setW('SQUINT', 0.65);
  if (/嘟嘴|亲亲|卖萌|pucker|kiss/.test(txt)) setW('PUCKER', 0.92);
  if (/吐舌|调皮|搞怪|tongue/.test(txt)) setW('TONGUE_CENTER', 0.88);
  if (/惊喜|惊讶|张嘴|哇|surprise|shock/.test(txt)) {
    setW('SURPRISE', 0.88);
    setW('STRETCH_FACE', 0.35);
  }
  if (/冷笑|不屑|挑唇|酷拽|嚣张|傲慢|smirk|snarl/.test(txt)) {
    setW('SNARL', 0.72);
    setW('SQUINT', 0.45);
  }
  if (/嫌弃|皱眉|无语|disgust/.test(txt)) setW('DISGUST', 0.78);
  if (/委屈|瘪嘴|难过|难受|pout|sad/.test(txt)) setW('CORNERS_DOWN', 0.82);
  if (/抿唇|憋笑|克制|抿嘴/.test(txt)) setW('LIPS_ROLL_IN', 0.78);
  if (/鼓腮|生气|嘟气|吹气|blow/.test(txt)) setW('BLOW', 0.85);
  if (/歪嘴向左/.test(txt)) setW('MOUTH_LEFT', 0.75);
  else if (/歪嘴向右|歪嘴/.test(txt)) setW('MOUTH_RIGHT', 0.75);

  const { zhSummary } = describeExpressionWeights(weights);
  return {
    yawDeg,
    pitchDeg,
    rollDeg,
    expressionWeights: weights,
    summaryZh: zhSummary,
  };
}

export async function directOpenLabPoseWithAi(
  params: {
    instruction: string;
    personaId?: string;
  },
  deps: OpenLabAiPoseDeps = {}
): Promise<OpenLabAiPoseResult> {
  const instruction = (params.instruction || '').trim();
  if (!instruction) {
    throw new Error('请先输入一句想要的角色神态或动作描述');
  }

  const t0 = performance.now();
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;

  const meta = getOpenLabRigMeta(params.personaId, deps);
  const catalogList =
    meta.expressions.length > 0
      ? meta.expressions
      : Object.entries(OPEN_LAB_EXPRESSION_CATALOG).map(([key, v]) => ({
          key,
          label: v.label,
          desc: v.desc,
        }));

  const allowedKeys = new Set(catalogList.map((e) => e.key));
  const availableExprLines = catalogList
    .map((e) => `- ${e.key}: ${e.label} — ${e.desc}`)
    .join('\n');

  const prompt = renderGnmLabPromptFromDisk({
    templateName: 'gnm-open-lab-ai-pose',
    slots: {
      AVAILABLE_EXPRESSIONS: availableExprLines,
      USER_INSTRUCTION: instruction,
    },
    overlayDir,
  });

  const settings = (deps.getSettingsFn ?? getEffectiveSettings)();
  const hasLlm = Boolean(deps.chatCompletionFn || resolveActiveLlmChannel(settings));

  if (hasLlm) {
    try {
      let rawText = '';
      let modelLabel: string | undefined;

      if (deps.chatCompletionFn) {
        const res = await deps.chatCompletionFn({ prompt, settings });
        rawText = res.content;
        modelLabel = res.modelLabel;
      } else {
        const { client, channel } = createOpenAiSdkClient(settings);
        modelLabel = channel.modelName;
        const completion = await client.chat.completions.create({
          model: channel.modelName,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.35,
          max_tokens: 450,
          response_format: { type: 'json_object' },
        });
        rawText = completion.choices[0]?.message?.content || '';
      }

      const parsedJson = tryParseJsonFromLlm<unknown>(rawText);
      const validated = AiPoseResponseSchema.safeParse(parsedJson);
      if (validated.success) {
        const d = validated.data;
        const filteredWeights: Record<string, number> = {};
        for (const [rawK, rawV] of Object.entries(d.expressionWeights)) {
          const k = rawK.trim().toUpperCase();
          if (!allowedKeys.has(k)) continue;
          const clamped = Math.round(Math.max(0, Math.min(1.2, rawV)) * 1000) / 1000;
          if (clamped >= 0.03) {
            filteredWeights[k] = clamped;
          }
        }
        const { zhSummary } = describeExpressionWeights(filteredWeights);
        return {
          instruction,
          yawDeg: clampDeg(d.yawDeg, 0, -55, 55),
          pitchDeg: clampDeg(d.pitchDeg, 0, -30, 30),
          rollDeg: clampDeg(d.rollDeg, 0, -25, 25),
          expressionWeights: filteredWeights,
          summaryZh: d.summaryZh || zhSummary,
          sceneSuggestion: d.sceneSuggestion || undefined,
          source: 'llm',
          modelLabel,
          timingMs: Math.round((performance.now() - t0) * 10) / 10,
        };
      }
    } catch {
      // Gracefully fall back to deterministic offline keyword parser
    }
  }

  const fb = parseInstructionOfflineFallback(instruction, allowedKeys);
  return {
    instruction,
    ...fb,
    source: 'offline-fallback',
    timingMs: Math.round((performance.now() - t0) * 10) / 10,
  };
}
