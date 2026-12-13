import type { AspectRatio, CharacterStandardId } from '../types.js';

export const TT_CHARACTER_DESIGNER_SKILL_ID = 'tt-character-designer';
export const CUSTOM_CHARACTER_FACE_LOCK_SKILL_ID = 'custom_character_face_lock_skill';
export const TT_COSTUME_DESIGNER_SKILL_ID = 'tt-costume-designer';
export const CHARACTER_MODEL_STANDARD_SKILL_ID = 'character-model-standard';
export const CHARACTER_CLASSIC_SHEET_SKILL_ID = 'character-sheet';

export interface CharacterStandardMeta {
  id: CharacterStandardId;
  skillId: string;
  label: string;
  shortLabel: string;
  description: string;
  defaultAspectRatio: AspectRatio;
  defaultViewSpec: string;
}

export const CHARACTER_STANDARDS: readonly CharacterStandardMeta[] = [
  {
    id: 'model-gray-9head',
    skillId: TT_CHARACTER_DESIGNER_SKILL_ID,
    label: '标准人物三视图 + 定脸正面照（16:9 浅灰底 · 默认）',
    shortLabel: '16:9 三视图 + 定脸特写',
    description:
      '工业制片默认标准：16:9 浅灰纯净影棚底，左正/侧颈根无头全身 + 左三完整背视 + 右侧超清正面头部大特写',
    defaultAspectRatio: '16:9',
    defaultViewSpec: '16:9 横版(1920×1080) · 3视图 + 定脸正面照',
  },
  {
    id: 'tt-face-master',
    skillId: CUSTOM_CHARACTER_FACE_LOCK_SKILL_ID,
    label: '3:4 单张定脸正面照母版（锁脸大头照 · 浅灰底）',
    shortLabel: '3:4 锁脸母版大头照',
    description:
      '先锁定角色唯一不变的正面面部骨相与五官身份，后续全部三视图与多造型换装统一挂载此母版生成',
    defaultAspectRatio: '3:4',
    defaultViewSpec: '3:4 竖版 · 单张定脸正面照（锁脸母版）',
  },
  {
    id: 'classic-white-8head',
    skillId: CHARACTER_CLASSIC_SHEET_SKILL_ID,
    label: '经典多视角身份板（16:9 纯白底 · 3全身 + 5大头）',
    shortLabel: '16:9 经典纯白身份板',
    description:
      '16:9 纯白底，左半区前/后/侧 3 角度全身照，右半区 5 角度人脸大头特写，约八头身自然比例',
    defaultAspectRatio: '16:9',
    defaultViewSpec: '16:9 横版(1920×1080) · 3角度全身 + 5角度大头照',
  },
];

export function resolveSkillIdAlias(raw?: string | null): string {
  const id = (raw || '').trim();
  if (!id) return TT_CHARACTER_DESIGNER_SKILL_ID;
  if (id === '02-character-model-standard') return CHARACTER_MODEL_STANDARD_SKILL_ID;
  if (id === '02-character-sheet') return CHARACTER_CLASSIC_SHEET_SKILL_ID;
  return id;
}

export function getCharacterStandardMeta(
  standardId: CharacterStandardId
): CharacterStandardMeta {
  return (
    CHARACTER_STANDARDS.find((s) => s.id === standardId) || CHARACTER_STANDARDS[0]!
  );
}

export function resolveStandardFromSkillId(
  skillId?: string | null,
  fallback: CharacterStandardId = 'model-gray-9head'
): CharacterStandardId {
  const id = resolveSkillIdAlias(skillId);
  if (id === CUSTOM_CHARACTER_FACE_LOCK_SKILL_ID) return 'tt-face-master';
  if (id === CHARACTER_CLASSIC_SHEET_SKILL_ID) return 'classic-white-8head';
  if (id === TT_CHARACTER_DESIGNER_SKILL_ID || id === CHARACTER_MODEL_STANDARD_SKILL_ID) {
    return 'model-gray-9head';
  }
  return fallback;
}

export function isFaceLockVariant(variant?: {
  isFaceLockMaster?: boolean;
  characterStandard?: CharacterStandardId;
  preferredSkillId?: string;
} | null): boolean {
  if (!variant) return false;
  if (variant.isFaceLockMaster) return true;
  if (variant.characterStandard === 'tt-face-master') return true;
  return resolveSkillIdAlias(variant.preferredSkillId) === CUSTOM_CHARACTER_FACE_LOCK_SKILL_ID;
}

export function stripProcessDirectives(raw: string): string {
  return (raw || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/<\s*P\s*i\s*c\s*t\s*u\s*r\s*e\s*(\d+)\s*>/gi, '<Picture $1>')
    .trim();
}
