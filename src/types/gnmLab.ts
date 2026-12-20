export interface GnmPoseDeg {
  yaw: number;
  pitch: number;
  roll: number;
}

export interface GnmOpenxrSummary {
  top: Array<{ index: number; label: string; value: number }>;
  weights68: number[];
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

export interface GnmIdentityProfilePublic {
  personaId: string;
  personaName: string;
  sourceImageUrl: string;
  quality: 'fast' | 'high';
  vertexCount: number;
  poseDeg: GnmPoseDeg;
  overlayUrl: string;
  landmarksUrl: string;
  canonicalClayUrl: string;
  canonicalDepthUrl: string;
  objUrl: string;
  openxr: GnmOpenxrSummary;
  timingSec: number;
  createdAt: string;
  hasIdentityVector: boolean;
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
  aspectRatio: '16:9' | '3:4' | '4:3' | '9:16' | '1:1';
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

export interface GnmLabOverviewResponse {
  health: GnmWorkerHealth;
  identities: Record<string, GnmIdentityProfilePublic>;
  priorRenders: GnmPriorRenderRecord[];
  studioPacks: GnmStudioPackRecord[];
  studioCastings: GnmStudioCastingRecord[];
  videoTransfers: GnmVideoTransferRecord[];
  poseAnalyses: GnmPoseAnalysisRecord[];
}
