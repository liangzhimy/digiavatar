import crypto from 'node:crypto';
import type {
  BodyBuildType,
  BodyGarmentFit,
  BodyHeightRatio,
  BodyLowerCurve,
  BodyPostureStyle,
  BodyUpperVolume,
  PersonaBodyProfile,
  PersonaGender,
} from './types.js';

const VALID_HEIGHT = new Set<BodyHeightRatio>([
  'petite',
  'natural',
  'tall_slender',
  'runway_model',
]);

const VALID_BUILD = new Set<BodyBuildType>([
  'slim_delicate',
  'balanced_soft',
  'curvy_full',
  'toned_lean',
  'athletic_strong',
]);

const VALID_UPPER = new Set<BodyUpperVolume>([
  'light',
  'balanced',
  'full',
  'prominent',
]);

const VALID_LOWER = new Set<BodyLowerCurve>([
  'slim_straight',
  'balanced',
  'curvy_hip',
  'athletic_glute',
]);

const VALID_POSTURE = new Set<BodyPostureStyle>([
  'poised',
  'relaxed',
  'graceful',
]);

const VALID_FIT = new Set<BodyGarmentFit>([
  'as_outfit',
  'tailored_contour',
  'fitted_base',
]);

const HEIGHT_LABELS: Record<BodyHeightRatio, string> = {
  petite: '娇小灵动（约 6.5～7 头身，小巧紧凑比例）',
  natural: '日常自然（约 7.5 头身，真实生活化比例）',
  tall_slender: '高挑修长（约 8～8.5 头身，修长腿身比）',
  runway_model: '超模九头身（约 9 头身，极修长高腰线）',
};

const BUILD_LABELS: Record<BodyBuildType, string> = {
  slim_delicate: '纤细骨感（小骨架、轻盈线条）',
  balanced_soft: '匀称柔和（自然健康体脂与流畅线条）',
  curvy_full: '曲线丰腴（饱满圆润有肉感、鲜明收腰曲线）',
  toned_lean: '紧致薄肌（线条利落、低脂紧实）',
  athletic_strong: '健美力量感（厚实骨架与清晰肌肉体量）',
};

const UPPER_FEMALE_LABELS: Record<BodyUpperVolume, string> = {
  light: '上围轻盈纤巧',
  balanced: '上围自然匀称',
  full: '上围丰满立体',
  prominent: '上围饱满突显（高胸腰落差）',
};

const UPPER_MALE_LABELS: Record<BodyUpperVolume, string> = {
  light: '肩胸清瘦少年感',
  balanced: '肩胸匀称挺拔',
  full: '宽肩厚胸立体',
  prominent: '宽厚倒三角胸肩体量',
};

const LOWER_LABELS: Record<BodyLowerCurve, string> = {
  slim_straight: '纤腰直腿（窄胯修长线条）',
  balanced: '腰臀自然匀称',
  curvy_hip: '饱满圆润腰臀（明显梨形/沙漏臀胯弧度）',
  athletic_glute: '紧致翘臀与健美腿线（健身曲线）',
};

const POSTURE_LABELS: Record<BodyPostureStyle, string> = {
  poised: '挺拔利落仪态',
  relaxed: '松弛自然仪态',
  graceful: '舒展优雅仪态',
};

const FIT_LABELS: Record<BodyGarmentFit, string> = {
  as_outfit: '按原穿搭自然呈现',
  tailored_contour: '略修身剪裁以清晰呈现身材轮廓',
  fitted_base: '极简修身基础装（纯色贴身素服锁定身材母版）',
};

/**
 * 清洗并规范化可选的身材与体态档案；若全部字段为空或仅含默认值则返回 undefined，
 * 保证未启用高级选项时保持零侵入、零额外开销。
 */
export function normalizeBodyProfile(
  raw?: Partial<PersonaBodyProfile> | null
): PersonaBodyProfile | undefined {
  if (!raw || typeof raw !== 'object') return undefined;

  const out: PersonaBodyProfile = {};
  if (raw.heightRatio && VALID_HEIGHT.has(raw.heightRatio)) {
    out.heightRatio = raw.heightRatio;
  }
  if (raw.build && VALID_BUILD.has(raw.build)) {
    out.build = raw.build;
  }
  if (raw.upperVolume && VALID_UPPER.has(raw.upperVolume)) {
    out.upperVolume = raw.upperVolume;
  }
  if (raw.lowerCurve && VALID_LOWER.has(raw.lowerCurve)) {
    out.lowerCurve = raw.lowerCurve;
  }
  if (raw.posture && VALID_POSTURE.has(raw.posture)) {
    out.posture = raw.posture;
  }
  if (raw.garmentFit && VALID_FIT.has(raw.garmentFit) && raw.garmentFit !== 'as_outfit') {
    out.garmentFit = raw.garmentFit;
  }
  const cleanNote = typeof raw.detailsNote === 'string' ? raw.detailsNote.trim().slice(0, 240) : '';
  if (cleanNote) {
    out.detailsNote = cleanNote;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export function hasConfiguredBodyProfile(
  bp?: Partial<PersonaBodyProfile> | null
): boolean {
  return Boolean(normalizeBodyProfile(bp));
}

export function computeBodyProfileSignature(
  bp?: Partial<PersonaBodyProfile> | null
): string {
  const norm = normalizeBodyProfile(bp);
  if (!norm) return '';
  const canonical = JSON.stringify({
    heightRatio: norm.heightRatio || '',
    build: norm.build || '',
    upperVolume: norm.upperVolume || '',
    lowerCurve: norm.lowerCurve || '',
    posture: norm.posture || '',
    garmentFit: norm.garmentFit || '',
    detailsNote: norm.detailsNote || '',
  });
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 12);
}

/**
 * 将结构化身材档案格式化为给 Agent / 导出档案阅读的清晰字段摘要。
 * 视觉转译细则一律留在外带磁盘 Overlay（server/skills/overlays/character-body-proportions.md）。
 */
export function formatBodyProfileSummary(
  bp?: Partial<PersonaBodyProfile> | null,
  gender: PersonaGender = 'female'
): string {
  const norm = normalizeBodyProfile(bp);
  if (!norm) return '';

  const parts: string[] = [];
  if (norm.heightRatio) parts.push(`身高比例：${HEIGHT_LABELS[norm.heightRatio]}`);
  if (norm.build) parts.push(`整体身型：${BUILD_LABELS[norm.build]}`);
  if (norm.upperVolume) {
    const labelMap = gender === 'male' ? UPPER_MALE_LABELS : UPPER_FEMALE_LABELS;
    parts.push(`上身/胸肩体量：${labelMap[norm.upperVolume]}`);
  }
  if (norm.lowerCurve) parts.push(`腰臀与腿型：${LOWER_LABELS[norm.lowerCurve]}`);
  if (norm.posture) parts.push(`体态仪态：${POSTURE_LABELS[norm.posture]}`);
  if (norm.garmentFit) parts.push(`定妆版型倾向：${FIT_LABELS[norm.garmentFit]}`);
  if (norm.detailsNote) parts.push(`体态补充特征：${norm.detailsNote}`);
  return parts.join('；');
}
