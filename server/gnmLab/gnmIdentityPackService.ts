import fs from 'node:fs';
import path from 'node:path';
import { GNM_LAB_DIR, OVERLAYS_DIR } from '../paths.js';
import { getEffectiveSettings, loadStore } from '../store.js';
import {
  generateImageWithProvider,
  loadImageUrlAsBuffer,
} from '../providers/imageProvider.js';
import type {
  GnmExpressionPriorKey,
  GnmIdentityPackEntity,
  GnmIdentityPackMultiviewItem,
  GnmIdentityPackPriorItem,
  GnmIdentityPackPublic,
  GnmMultiviewAngleKey,
  GnmPhotogenicAngleProfile,
  PersonaEntity,
} from '../types.js';
import {
  ensurePersonaGnmIdentity,
  fitPersonaGnmIdentity,
  type GnmIdentityProfile,
  type GnmLabDeps,
} from './gnmLabService.js';
import {
  computeGnmLabOverlaySignature,
  renderGnmLabPromptFromDisk,
} from './gnmPromptOverlay.js';
import {
  callGnmRenderPrior,
  probeGnmWorkerHealth,
  type GnmFaceMetrics,
  type GnmPoseDeg,
} from './gnmWorkerClient.js';

export interface GnmIdentityPackBuildDeps extends GnmLabDeps {
  customStorePath?: string;
  renderPriorFn?: typeof callGnmRenderPrior;
  probeHealthFn?: typeof probeGnmWorkerHealth;
}

export interface GnmIdentityPackJobProgress {
  personaId: string;
  status: 'building' | 'ready' | 'error';
  stage: string;
  completedSteps: number;
  totalSteps: number;
  error?: string;
  startedAt: string;
  updatedAt: string;
}

interface MultiviewSpec {
  angleKey: GnmMultiviewAngleKey;
  label: string;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  expressionPreset: string;
  expressionIntensity: number;
  expressionDesc: string;
}

interface ExpressionPriorSpec {
  presetKey: GnmExpressionPriorKey;
  label: string;
  expressionPreset: string;
  expressionIntensity: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  eyeYawDeg: number;
  eyePitchDeg: number;
}

export const GNM_MULTIVIEW_SPECS: MultiviewSpec[] = [
  {
    angleKey: 'left_profile',
    label: '左 35° 侧颜',
    yawDeg: -35,
    pitchDeg: 0,
    rollDeg: 0,
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.45,
    expressionDesc: 'relaxed subtle natural smile',
  },
  {
    angleKey: 'right_profile',
    label: '右 45° 回眸',
    yawDeg: 45,
    pitchDeg: 0,
    rollDeg: 2,
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.4,
    expressionDesc: 'gentle glancing-back natural expression',
  },
  {
    angleKey: 'high_angle',
    label: '微俯角度',
    yawDeg: -15,
    pitchDeg: 12,
    rollDeg: 0,
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.5,
    expressionDesc: 'warm relaxed slightly-downward candid expression',
  },
  {
    angleKey: 'low_angle',
    label: '微仰角度',
    yawDeg: 15,
    pitchDeg: -10,
    rollDeg: 0,
    expressionPreset: 'NEUTRAL',
    expressionIntensity: 0.35,
    expressionDesc: 'calm composed slightly-elevated portrait expression',
  },
];

export const GNM_EXPRESSION_PRIOR_SPECS: ExpressionPriorSpec[] = [
  {
    presetKey: 'natural_smile',
    label: '自然浅笑',
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.65,
    yawDeg: 12,
    pitchDeg: 0,
    rollDeg: 0,
    eyeYawDeg: -6,
    eyePitchDeg: 0,
  },
  {
    presetKey: 'bright_laugh',
    label: '露齿大笑',
    expressionPreset: 'SMILE_WIDE',
    expressionIntensity: 0.8,
    yawDeg: -10,
    pitchDeg: -4,
    rollDeg: 3,
    eyeYawDeg: 4,
    eyePitchDeg: 0,
  },
  {
    presetKey: 'playful_wink',
    label: '俏皮 Wink',
    expressionPreset: 'WINK_LEFT',
    expressionIntensity: 0.85,
    yawDeg: 15,
    pitchDeg: 4,
    rollDeg: -4,
    eyeYawDeg: -6,
    eyePitchDeg: 0,
  },
  {
    presetKey: 'shy_look_down',
    label: '低头避镜',
    expressionPreset: 'HAPPY',
    expressionIntensity: 0.45,
    yawDeg: -18,
    pitchDeg: 14,
    rollDeg: 2,
    eyeYawDeg: 10,
    eyePitchDeg: 12,
  },
  {
    presetKey: 'cool_glance',
    label: '清冷回眸',
    expressionPreset: 'NEUTRAL',
    expressionIntensity: 0.35,
    yawDeg: 32,
    pitchDeg: -4,
    rollDeg: 0,
    eyeYawDeg: -16,
    eyePitchDeg: 0,
  },
];

const activeBuildJobs = new Map<
  string,
  { promise: Promise<GnmIdentityPackEntity>; progress: GnmIdentityPackJobProgress }
>();

function safePersonaDirName(personaId: string): string {
  return personaId.replace(/[^a-zA-Z0-9._-]/g, '_');
}

export function getIdentityPackDir(personaId: string, labDir = GNM_LAB_DIR): string {
  return path.join(labDir, 'identity-packs', safePersonaDirName(personaId));
}

export function getIdentityPackJsonPath(personaId: string, labDir = GNM_LAB_DIR): string {
  return path.join(getIdentityPackDir(personaId, labDir), 'identity.json');
}

function savePackBinary(
  labDir: string,
  personaId: string,
  subFolder: 'multiview' | 'priors',
  filename: string,
  buf: Buffer
): string {
  const safeId = safePersonaDirName(personaId);
  const dir = path.join(labDir, 'identity-packs', safeId, subFolder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), buf);
  return `/gnm-lab-media/identity-packs/${safeId}/${subFolder}/${filename}`;
}

function resolvePersonaFaceLockUrl(persona: PersonaEntity): string {
  const faceVar =
    persona.variants.find((v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster) || null;
  return (
    faceVar?.committedImageUrl ||
    faceVar?.candidates[0]?.imageUrl ||
    persona.coverImageUrl ||
    ''
  ).trim();
}

/**
 * 纯函数：基于 GNM 3D 骨相 faceMetrics 与初始位姿自动推导《上镜角度偏好档案》。
 */
export function derivePhotogenicAngleProfile(
  faceMetrics?: GnmFaceMetrics,
  poseDeg?: GnmPoseDeg
): GnmPhotogenicAngleProfile {
  const aspect = faceMetrics?.faceAspectRatio ?? 1.32;
  const jawTaper = faceMetrics?.jawTaperRatio ?? 0.78;
  const profileDepth = faceMetrics?.profileDepthRatio ?? 0.56;
  const faceShape = faceMetrics?.faceShape;
  const profileLabel = faceMetrics?.profileLabel;

  // 若原始锁脸母版自带自然微侧偏好，顺势作为黄金侧颜侧；否则以立体度判定
  let bestProfileSide: 'left' | 'right' | 'balanced' = 'left';
  if (poseDeg && Math.abs(poseDeg.yaw) >= 5) {
    bestProfileSide = poseDeg.yaw < 0 ? 'left' : 'right';
  } else if (profileDepth >= 0.58) {
    bestProfileSide = 'left';
  } else if (jawTaper <= 0.76) {
    bestProfileSide = 'right';
  } else {
    bestProfileSide = 'balanced';
  }

  const bestYawDeg =
    bestProfileSide === 'left' ? -35 : bestProfileSide === 'right' ? 35 : -28;

  let recommendedPitch: 'slight_high' | 'eye_level' | 'slight_low' = 'slight_high';
  let recommendedPitchDeg = 8;
  const avoidAngles: string[] = [];

  if (aspect < 1.24 || jawTaper > 0.84) {
    // 偏圆/方颌轮廓：微俯 8~12° 显脸小、避开仰拍大正面
    recommendedPitch = 'slight_high';
    recommendedPitchDeg = 10;
    avoidAngles.push('低机位强仰拍正脸', '平视死正脸直视');
  } else if (aspect > 1.44) {
    // 偏长脸轮廓：平视或微仰柔和中庭比例、避开过高俯拍
    recommendedPitch = 'eye_level';
    recommendedPitchDeg = 0;
    avoidAngles.push('大角度高俯拍', '僵硬纯正脸证件照');
  } else if (profileDepth >= 0.6) {
    // 立体深邃骨相：平视与微仰均高级，侧颜尤为出彩
    recommendedPitch = 'slight_low';
    recommendedPitchDeg = -6;
    avoidAngles.push('全组单一正脸直视');
  } else {
    recommendedPitch = 'slight_high';
    recommendedPitchDeg = 6;
    avoidAngles.push('全组单一平视正脸');
  }

  const gazeTips = [
    '优先安排不经意避镜（低头理发/看饮品/望窗外）营造活人抓拍感',
    bestProfileSide === 'right'
      ? '黄金侧颜优先右 35°~45° 回眸，眼神用余光轻带向镜头'
      : '黄金侧颜优先左 35° 侧颜或微俯半侧，眼神松弛自然',
  ];

  const sideText =
    bestProfileSide === 'left'
      ? '左 35° 黄金侧颜'
      : bestProfileSide === 'right'
        ? '右 35°~45° 黄金回眸'
        : '左右 35° 均衡侧颜';
  const pitchText =
    recommendedPitch === 'slight_high'
      ? '微俯 6°~12° 显精致'
      : recommendedPitch === 'slight_low'
        ? '微仰 -6° 更显骨相立体'
        : '平视自然视角最和谐';

  const shapePrefix = faceShape ? `${faceShape}${profileLabel ? ` · ${profileLabel}` : ''}：` : '';
  const summary = `${shapePrefix}推荐${sideText}，${pitchText}；避开${avoidAngles[0] || '单一正脸'}`;

  return {
    bestProfileSide,
    bestYawDeg,
    recommendedPitch,
    recommendedPitchDeg,
    avoidAngles,
    gazeTips,
    faceShape,
    profileLabel,
    summary,
  };
}

/**
 * 100% 本地离线读取角色 3D 骨相资产包（零网络请求、不依赖 GNM Worker）。
 */
export function getPersonaGnmIdentityPack(
  personaId: string,
  labDir = GNM_LAB_DIR
): GnmIdentityPackEntity | null {
  const cleanId = (personaId || '').trim();
  if (!cleanId) return null;
  const jsonPath = getIdentityPackJsonPath(cleanId, labDir);
  if (!fs.existsSync(jsonPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as GnmIdentityPackEntity;
    if (!parsed || parsed.personaId !== cleanId) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * 本地离线读取角色的 253 维 3D 骨相向量（优先读 identity-packs，其次回退 gnm-lab/state.json）。
 */
export function getPersonaGnmIdentityVectorOffline(
  personaId: string,
  labDir = GNM_LAB_DIR
): { identity: number[]; sourceImageUrl?: string; faceMetrics?: GnmFaceMetrics } | null {
  const pack = getPersonaGnmIdentityPack(personaId, labDir);
  if (pack && Array.isArray(pack.identity) && pack.identity.length > 0) {
    return {
      identity: pack.identity,
      sourceImageUrl: pack.sourceImageUrl,
      faceMetrics: pack.faceMetrics,
    };
  }
  const statePath = path.join(labDir, 'state.json');
  if (!fs.existsSync(statePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8')) as {
      identities?: Record<string, GnmIdentityProfile>;
    };
    const prof = parsed.identities?.[personaId];
    if (prof && Array.isArray(prof.identity) && prof.identity.length > 0) {
      return {
        identity: prof.identity,
        sourceImageUrl: prof.sourceImageUrl,
        faceMetrics: prof.faceMetrics,
      };
    }
  } catch {
    // ignore corrupt state file
  }
  return null;
}

export function sanitizeGnmIdentityPackForClient(
  personaId: string,
  personaName: string,
  pack: GnmIdentityPackEntity | null,
  activeJob?: GnmIdentityPackJobProgress | null
): GnmIdentityPackPublic {
  if (activeJob && activeJob.status === 'building') {
    return {
      personaId,
      personaName,
      sourceImageUrl: pack?.sourceImageUrl || '',
      status: 'building',
      anglePreference: pack?.anglePreference,
      multiview: (pack?.multiview || []).map((m) => ({
        angleKey: m.angleKey,
        label: m.label,
        yawDeg: m.yawDeg,
        pitchDeg: m.pitchDeg,
        realisticImageUrl: m.realisticImageUrl,
      })),
      priorCount: pack?.priors?.length || 0,
      priorLabels: (pack?.priors || []).map((p) => p.label),
      builtAt: pack?.builtAt,
      updatedAt: activeJob.updatedAt,
    };
  }

  if (!pack) {
    return {
      personaId,
      personaName,
      sourceImageUrl: '',
      status: activeJob?.status === 'error' ? 'error' : 'none',
      multiview: [],
      priorCount: 0,
      priorLabels: [],
      error: activeJob?.error,
    };
  }

  return {
    personaId: pack.personaId,
    personaName: pack.personaName || personaName,
    sourceImageUrl: pack.sourceImageUrl,
    status: pack.status,
    anglePreference: pack.anglePreference,
    multiview: (pack.multiview || []).map((m) => ({
      angleKey: m.angleKey,
      label: m.label,
      yawDeg: m.yawDeg,
      pitchDeg: m.pitchDeg,
      realisticImageUrl: m.realisticImageUrl,
    })),
    priorCount: (pack.priors || []).length,
    priorLabels: (pack.priors || []).map((p) => p.label),
    builtAt: pack.builtAt,
    updatedAt: pack.updatedAt,
    error: pack.error,
  };
}

export function getPersonaGnmIdentityPackStatus(
  personaId: string,
  deps: { labDir?: string; customStorePath?: string; loadStoreFn?: typeof loadStore } = {}
): {
  pack: GnmIdentityPackPublic;
  building: boolean;
  progress?: GnmIdentityPackJobProgress;
} {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const doLoad = deps.loadStoreFn ?? (() => loadStore(deps.customStorePath));
  const persona = doLoad().personas.find((p) => p.id === personaId);
  const personaName = persona?.name || personaId;
  const diskPack = getPersonaGnmIdentityPack(personaId, labDir);
  const activeJob = activeBuildJobs.get(personaId)?.progress || null;
  return {
    pack: sanitizeGnmIdentityPackForClient(personaId, personaName, diskPack, activeJob),
    building: activeJob?.status === 'building',
    progress: activeJob || undefined,
  };
}

function writeIdentityPackAtomic(
  labDir: string,
  personaId: string,
  pack: GnmIdentityPackEntity
): void {
  const packDir = getIdentityPackDir(personaId, labDir);
  fs.mkdirSync(packDir, { recursive: true });
  const target = getIdentityPackJsonPath(personaId, labDir);
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(pack, null, 2), 'utf8');
  fs.renameSync(tmp, target);
}

/**
 * 构建角色本地「离线 3D 骨相资产包」：
 * 1. 幂等复用已有 3D identity 向量（若锁脸图未变且未强制重建）；
 * 2. 推导《上镜角度偏好档案》；
 * 3. 为 4 个核心非正面角度渲染 3D 先验并一次性生成写实真人底图落盘至 multiview/；
 * 4. 渲染 5 个高频特写微表情 3D 模具（clay + depth + normal）落盘至 priors/；
 * 5. 原子写入 identity.json，之后日常场景写真 100% 本地离线直接读取。
 */
export async function buildPersonaGnmIdentityPack(
  params: {
    personaId: string;
    forceRebuild?: boolean;
    onProgress?: (stage: string, completedSteps: number, totalSteps: number) => void;
  },
  deps: GnmIdentityPackBuildDeps = {}
): Promise<GnmIdentityPackEntity> {
  const labDir = deps.labDir || GNM_LAB_DIR;
  const overlayDir = deps.overlayDir || OVERLAYS_DIR;
  const doLoad = deps.loadStoreFn ?? (() => loadStore(deps.customStorePath));
  const store = doLoad();
  const persona = store.personas.find((p) => p.id === params.personaId);
  if (!persona) {
    throw new Error('未找到对应数字人，无法构建 3D 骨相资产包');
  }
  const sourceImageUrl = resolvePersonaFaceLockUrl(persona);
  if (!sourceImageUrl) {
    throw new Error('该数字人尚未锁定锁脸母版，请先完成锁脸后再构建 3D 骨相资产包');
  }

  const overlaySignature = computeGnmLabOverlaySignature(overlayDir);
  const existingPack = getPersonaGnmIdentityPack(persona.id, labDir);

  // 幂等检查：若已有就绪包、锁脸母版未变、且 overlay 签名一致、未指定强制重建，则直接复用
  if (
    !params.forceRebuild &&
    existingPack &&
    existingPack.status === 'ready' &&
    existingPack.sourceImageUrl === sourceImageUrl &&
    existingPack.overlaySignature === overlaySignature &&
    existingPack.multiview.length >= GNM_MULTIVIEW_SPECS.length &&
    existingPack.priors.length >= GNM_EXPRESSION_PRIOR_SPECS.length
  ) {
    return existingPack;
  }

  const totalSteps = 1 + GNM_MULTIVIEW_SPECS.length + GNM_EXPRESSION_PRIOR_SPECS.length;
  let completedSteps = 0;
  params.onProgress?.('正在拟合/复用角色 3D 骨相基因…', completedSteps, totalSteps);

  const gnmDeps: GnmLabDeps = {
    labDir,
    overlayDir,
    tunnelFile: deps.tunnelFile,
    fetchFn: deps.fetchFn,
    loadStoreFn: doLoad,
    mutateStoreFn: deps.mutateStoreFn,
    getSettingsFn: deps.getSettingsFn,
    loadImageBufferFn: deps.loadImageBufferFn,
    generateImageFn: deps.generateImageFn,
  };

  // 1. 幂等复用或拟合 253 维 3D identity
  let identityProfile: GnmIdentityProfile;
  if (
    !params.forceRebuild &&
    existingPack &&
    existingPack.sourceImageUrl === sourceImageUrl &&
    Array.isArray(existingPack.identity) &&
    existingPack.identity.length > 0
  ) {
    identityProfile = {
      personaId: persona.id,
      personaName: persona.name,
      sourceImageUrl,
      quality: 'fast',
      vertexCount: 0,
      faceMetrics: existingPack.faceMetrics,
      identity: existingPack.identity,
      poseDeg: { yaw: 0, pitch: 0, roll: 0 },
      overlayUrl: '',
      landmarksUrl: '',
      canonicalClayUrl: '',
      canonicalDepthUrl: '',
      objUrl: '',
      openxr: { top: [], weights68: [] },
      timingSec: 0,
      createdAt: existingPack.builtAt,
    };
  } else if (params.forceRebuild) {
    await fitPersonaGnmIdentity({ personaId: persona.id, imageUrl: sourceImageUrl, quality: 'fast' }, gnmDeps);
    identityProfile = await ensurePersonaGnmIdentity(persona.id, gnmDeps);
  } else {
    identityProfile = await ensurePersonaGnmIdentity(persona.id, gnmDeps);
  }
  completedSteps += 1;

  const anglePreference = derivePhotogenicAngleProfile(
    identityProfile.faceMetrics,
    identityProfile.poseDeg
  );

  const renderPrior = deps.renderPriorFn ?? callGnmRenderPrior;
  const genImage = deps.generateImageFn ?? generateImageWithProvider;
  const loadBuf = deps.loadImageBufferFn ?? loadImageUrlAsBuffer;
  const settings = (deps.getSettingsFn ?? getEffectiveSettings)();

  // 2. 为 4 个核心角度渲染 3D 先验并生成真人写实多角度底图（落盘至 multiview/）
  const multiview: GnmIdentityPackMultiviewItem[] = [];
  for (const spec of GNM_MULTIVIEW_SPECS) {
    params.onProgress?.(`正在生成 ${spec.label} 写实底图…`, completedSteps, totalSteps);
    const rendered = await renderPrior(
      {
        identity: identityProfile.identity,
        yawDeg: spec.yawDeg,
        pitchDeg: spec.pitchDeg,
        rollDeg: spec.rollDeg,
        expressionPreset: spec.expressionPreset,
        expressionIntensity: spec.expressionIntensity,
        width: 512,
        height: 640,
        includeObj: false,
      },
      { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
    );

    const clayBuf = Buffer.from(rendered.clayPngBase64, 'base64');
    const depthBuf = Buffer.from(rendered.depthPngBase64, 'base64');
    const clayUrl = savePackBinary(labDir, persona.id, 'multiview', `${spec.angleKey}-clay.png`, clayBuf);
    const depthUrl = savePackBinary(labDir, persona.id, 'multiview', `${spec.angleKey}-depth.png`, depthBuf);

    const clayDataUri = `data:image/png;base64,${rendered.clayPngBase64}`;
    const depthDataUri = `data:image/png;base64,${rendered.depthPngBase64}`;
    const prompt = renderGnmLabPromptFromDisk({
      templateName: 'gnm-multiview-realistic',
      overlayDir,
      slots: {
        ANGLE_LABEL: spec.label,
        YAW_DEG: String(spec.yawDeg),
        PITCH_DEG: String(spec.pitchDeg),
        ROLL_DEG: String(spec.rollDeg),
        EXPRESSION_DESC: spec.expressionDesc,
      },
    });

    const genRes = await genImage({
      requireAllReferences: true,
      prompt,
      aspectRatio: '3:4',
      referenceUrls: [sourceImageUrl, clayDataUri, depthDataUri],
      inputFidelity: 'high',
      quality: 'high',
      settings,
    });

    // 落盘真实写实底图到本地 multiview/，保证后续 100% 本地离线可读
    let realisticImageUrl = genRes.imageUrl;
    try {
      const loadedBuf = await loadBuf(genRes.imageUrl);
      if (loadedBuf && loadedBuf.length > 0) {
        realisticImageUrl = savePackBinary(
          labDir,
          persona.id,
          'multiview',
          `${spec.angleKey}.png`,
          loadedBuf
        );
      }
    } catch {
      // 若测试桩返回虚拟本地 URL，保留原 URL
      realisticImageUrl = genRes.imageUrl;
    }

    multiview.push({
      angleKey: spec.angleKey,
      label: spec.label,
      yawDeg: spec.yawDeg,
      pitchDeg: spec.pitchDeg,
      rollDeg: spec.rollDeg,
      realisticImageUrl,
      clayUrl,
      depthUrl,
      modelLabel: genRes.modelLabel,
    });
    completedSteps += 1;
  }

  // 3. 渲染 5 个高频特写表情 3D 先验（落盘至 priors/）
  const priors: GnmIdentityPackPriorItem[] = [];
  for (const spec of GNM_EXPRESSION_PRIOR_SPECS) {
    params.onProgress?.(`正在缓存 ${spec.label} 3D 表情模具…`, completedSteps, totalSteps);
    const rendered = await renderPrior(
      {
        identity: identityProfile.identity,
        yawDeg: spec.yawDeg,
        pitchDeg: spec.pitchDeg,
        rollDeg: spec.rollDeg,
        eyeYawDeg: spec.eyeYawDeg,
        eyePitchDeg: spec.eyePitchDeg,
        expressionPreset: spec.expressionPreset,
        expressionIntensity: spec.expressionIntensity,
        width: 512,
        height: 640,
        includeObj: false,
      },
      { fetchFn: deps.fetchFn, tunnelFile: deps.tunnelFile }
    );

    const clayUrl = savePackBinary(
      labDir,
      persona.id,
      'priors',
      `${spec.presetKey}-clay.png`,
      Buffer.from(rendered.clayPngBase64, 'base64')
    );
    const depthUrl = savePackBinary(
      labDir,
      persona.id,
      'priors',
      `${spec.presetKey}-depth.png`,
      Buffer.from(rendered.depthPngBase64, 'base64')
    );
    const normalUrl = rendered.normalPngBase64
      ? savePackBinary(
          labDir,
          persona.id,
          'priors',
          `${spec.presetKey}-normal.png`,
          Buffer.from(rendered.normalPngBase64, 'base64')
        )
      : undefined;

    priors.push({
      presetKey: spec.presetKey,
      label: spec.label,
      expressionPreset: spec.expressionPreset,
      expressionIntensity: spec.expressionIntensity,
      yawDeg: spec.yawDeg,
      pitchDeg: spec.pitchDeg,
      rollDeg: spec.rollDeg,
      eyeYawDeg: spec.eyeYawDeg,
      eyePitchDeg: spec.eyePitchDeg,
      clayUrl,
      depthUrl,
      normalUrl,
    });
    completedSteps += 1;
  }

  const now = new Date().toISOString();
  const pack: GnmIdentityPackEntity = {
    personaId: persona.id,
    personaName: persona.name,
    sourceImageUrl,
    status: 'ready',
    identity: identityProfile.identity,
    faceMetrics: identityProfile.faceMetrics,
    anglePreference,
    multiview,
    priors,
    overlaySignature,
    builtAt: now,
    updatedAt: now,
  };

  writeIdentityPackAtomic(labDir, persona.id, pack);
  params.onProgress?.('3D 骨相多角度底图包构建完成', totalSteps, totalSteps);
  return pack;
}

/**
 * 异步后台构建入口（防同角色并发重复触发）。
 */
export function startPersonaGnmIdentityPackBuildJob(
  params: { personaId: string; forceRebuild?: boolean },
  deps: GnmIdentityPackBuildDeps = {}
): {
  deduped: boolean;
  progress: GnmIdentityPackJobProgress;
  completionPromise: Promise<GnmIdentityPackEntity>;
} {
  const existing = activeBuildJobs.get(params.personaId);
  if (existing && existing.progress.status === 'building') {
    return {
      deduped: true,
      progress: existing.progress,
      completionPromise: existing.promise,
    };
  }

  const now = new Date().toISOString();
  const totalSteps = 1 + GNM_MULTIVIEW_SPECS.length + GNM_EXPRESSION_PRIOR_SPECS.length;
  const progress: GnmIdentityPackJobProgress = {
    personaId: params.personaId,
    status: 'building',
    stage: '准备构建 3D 骨相多角度底图包…',
    completedSteps: 0,
    totalSteps,
    startedAt: now,
    updatedAt: now,
  };

  const promise = buildPersonaGnmIdentityPack(
    {
      personaId: params.personaId,
      forceRebuild: params.forceRebuild,
      onProgress: (stage, completedSteps, total) => {
        progress.stage = stage;
        progress.completedSteps = completedSteps;
        progress.totalSteps = total;
        progress.updatedAt = new Date().toISOString();
      },
    },
    deps
  )
    .then((pack) => {
      progress.status = 'ready';
      progress.completedSteps = totalSteps;
      progress.updatedAt = new Date().toISOString();
      return pack;
    })
    .catch((err) => {
      progress.status = 'error';
      progress.error = err instanceof Error ? err.message : '构建 3D 骨相资产包失败';
      progress.updatedAt = new Date().toISOString();
      throw err;
    })
    .finally(() => {
      // 保留短暂状态后清理，避免内存泄漏
      setTimeout(() => {
        const cur = activeBuildJobs.get(params.personaId);
        if (cur && cur.promise === promise) {
          activeBuildJobs.delete(params.personaId);
        }
      }, 60_000).unref?.();
    });

  activeBuildJobs.set(params.personaId, { promise, progress });
  return { deduped: false, progress, completionPromise: promise };
}

/**
 * 锁脸母版确认后静默异步预构建：
 * 仅在 GNM Worker 在线且当前锁脸图尚未建包时触发，任何失败或离线一律静默跳过，绝不阻断锁脸主流程。
 */
export function maybeTriggerSilentIdentityPackPrebuild(
  personaId: string,
  deps: GnmIdentityPackBuildDeps = {}
): Promise<boolean> {
  return (async () => {
    try {
      const labDir = deps.labDir || GNM_LAB_DIR;
      const doLoad = deps.loadStoreFn ?? (() => loadStore(deps.customStorePath));
      const persona = doLoad().personas.find((p) => p.id === personaId);
      if (!persona) return false;
      const faceUrl = resolvePersonaFaceLockUrl(persona);
      if (!faceUrl) return false;

      const existing = getPersonaGnmIdentityPack(personaId, labDir);
      if (existing && existing.status === 'ready' && existing.sourceImageUrl === faceUrl) {
        return false;
      }

      const probeFn = deps.probeHealthFn ?? probeGnmWorkerHealth;
      const health = await probeFn({
        fetchFn: deps.fetchFn,
        tunnelFile: deps.tunnelFile,
      });
      if (!health.reachable) return false;

      const job = startPersonaGnmIdentityPackBuildJob({ personaId, forceRebuild: false }, deps);
      void job.completionPromise.catch(() => {
        // 静默预构建失败不影响主业务
      });
      return true;
    } catch {
      return false;
    }
  })();
}
