import type {
  AvatarStageClip,
  AvatarStageClipKind,
  AvatarStageEntity,
  PersonaEntity,
  StageActionTemplateCategory,
  StageFramingPreset,
  VideoAspectRatio,
  VideoResolution,
} from '../types.js';

export type StageWizardStep = 1 | 2 | 3;

export const STAGE_DURATIONS = [5, 6, 7, 8, 9, 10, 15, 20, 30];
export const STAGE_RESOLUTIONS: VideoResolution[] = ['480p', '720p', '1080p'];
export const STAGE_RATIOS: VideoAspectRatio[] = ['9:16', '16:9', '3:4', '1:1'];

export const KIND_LABELS: Record<AvatarStageClipKind, string> = {
  idle_loop: '待机循环',
  action_clip: '互动动作',
  talking_script: '口播带货',
  scene_transition: '跨场景转场',
};

export const FRAMING_PRESET_OPTIONS: Array<{ value: StageFramingPreset; label: string }> = [
  { value: 'desk-half', label: '桌前半身坐播' },
  { value: 'standing-full', label: '全身站播像' },
  { value: 'medium-waist', label: '齐腰中景带货' },
  { value: 'custom', label: '自定义构图' },
];

export const TEMPLATE_CATEGORY_LABELS: Record<'all' | StageActionTemplateCategory, string> = {
  all: '全部模板',
  general: '通用互动',
  ecommerce: '带货专精',
  'fashion-full': '全身穿搭',
  knowledge: '知识 IP',
  transition: '跨景别转场',
};

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

export function getPersonaThumb(p: PersonaEntity): string | undefined {
  const face = p.variants.find((v) => v.id === p.faceLockVariantId || v.isFaceLockMaster);
  return face?.committedImageUrl || face?.candidates[0]?.imageUrl || p.coverImageUrl;
}

export function getPersonaTurnaroundThumb(p: PersonaEntity): string | undefined {
  const faceUrl = getPersonaThumb(p);
  const lookVariants = p.variants.filter(
    (v) => v.id !== p.faceLockVariantId && !v.isFaceLockMaster
  );
  const committed = lookVariants
    .map((v) => v.committedImageUrl)
    .find((u) => Boolean(u && u !== faceUrl));
  if (committed) return committed;
  return (
    lookVariants
      .map((v) => v.candidates[0]?.imageUrl)
      .find((u) => Boolean(u && u !== faceUrl)) || undefined
  );
}

export function countChineseChars(text: string): number {
  return (text || '').replace(/\s+/g, '').length;
}

export interface StageWizardProgress {
  hasStage: boolean;
  totalScenes: number;
  readyAnchors: number;
  step1Done: boolean;
  totalClips: number;
  readyClips: number;
  step2Done: boolean;
}

/**
 * 计算 1 → 2 → 3 向导各步骤的完成态与计数摘要
 */
export function computeWizardProgress(stage: AvatarStageEntity | null): StageWizardProgress {
  if (!stage) {
    return {
      hasStage: false,
      totalScenes: 0,
      readyAnchors: 0,
      step1Done: false,
      totalClips: 0,
      readyClips: 0,
      step2Done: false,
    };
  }
  const totalScenes = stage.scenes.length;
  const readyAnchors = stage.scenes.filter((s) => Boolean(s.anchorImageUrl)).length;
  const totalClips = stage.clips.length;
  const readyClips = stage.clips.filter((c) => Boolean(c.videoUrl)).length;

  return {
    hasStage: true,
    totalScenes,
    readyAnchors,
    step1Done: readyAnchors >= 1,
    totalClips,
    readyClips,
    step2Done: readyClips >= 1,
  };
}

/**
 * 默认着陆策略：
 * - 无主播台 → 第 1 步
 * - 已有 ≥1 条就绪视频 → 直达第 3 步（开播与导出）
 * - 新建空白主播台（0 条就绪视频）→ 第 1 步（先定妆场景）
 */
export function resolveDefaultWizardStep(stage: AvatarStageEntity | null): StageWizardStep {
  if (!stage) return 1;
  const hasReadyVideo = stage.clips.some((c) => Boolean(c.videoUrl));
  return hasReadyVideo ? 3 : 1;
}

/**
 * 判断点击「一键生成视频」时是否需要先自动执行 AI 分镜策划
 */
export function shouldAutoPlanBeforeGenerate(
  clip: Pick<AvatarStageClip, 'hasPlannedScript' | 'storyBeats'>,
  draftDirty: boolean
): boolean {
  if (draftDirty) return true;
  if (!clip.hasPlannedScript) return true;
  if (!Array.isArray(clip.storyBeats) || clip.storyBeats.length === 0) return true;
  return false;
}

export type OneClickGeneratePhase = 'saving' | 'planning' | 'generating';

export interface OneClickGenerateDeps<TGenResult> {
  clip: Pick<AvatarStageClip, 'id' | 'hasPlannedScript' | 'storyBeats'>;
  draftDirty: boolean;
  saveDraft?: () => Promise<void>;
  planClip: () => Promise<void>;
  generateClip: () => Promise<TGenResult>;
  onPhaseChange?: (phase: OneClickGeneratePhase) => void;
}

/**
 * 合并「策划脚本 + 生成视频」两步为一步：
 * 1. 若用户改过文案，先保存草稿；
 * 2. 若尚未策划分镜或刚改过文案，自动先静默策划分镜；
 * 3. 紧接着触发 AI 视频生成。
 */
export async function orchestrateOneClickClipGenerate<TGenResult>(
  deps: OneClickGenerateDeps<TGenResult>
): Promise<{ didPlan: boolean; result: TGenResult }> {
  const needPlan = shouldAutoPlanBeforeGenerate(deps.clip, deps.draftDirty);

  if (deps.draftDirty && deps.saveDraft) {
    deps.onPhaseChange?.('saving');
    await deps.saveDraft();
  }

  if (needPlan) {
    deps.onPhaseChange?.('planning');
    await deps.planClip();
  }

  deps.onPhaseChange?.('generating');
  const result = await deps.generateClip();
  return { didPlan: needPlan, result };
}
