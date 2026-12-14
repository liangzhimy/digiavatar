import type {
  AvatarStageClip,
  AvatarStageClipKind,
  AvatarStageEntity,
  AvatarStageScene,
  PersonaEntity,
  PersonaVisualStyle,
  StageActionTemplateCategory,
  StageActionTemplatePublic,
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

// ==================== 极简数字人视频生成（选人物 + 选模板 + 文案生成） ====================

export type SimpleGeneratePhase = 'stage' | 'anchor' | 'planning' | 'generating';

export interface SimpleAdvancedOverrides {
  aspectRatio: VideoAspectRatio;
  resolution: VideoResolution;
  durationSec: number | null; // null 表示自动跟随模板默认时长
  framingPreset: 'auto' | StageFramingPreset;
  visualStyle?: PersonaVisualStyle;
  customBgDataUrl?: string | null;
  customBgName?: string | null;
  productImageDataUrl?: string | null;
  productImageName?: string | null;
}

export const DEFAULT_SIMPLE_OVERRIDES: SimpleAdvancedOverrides = {
  aspectRatio: '9:16',
  resolution: '480p',
  durationSec: null,
  framingPreset: 'auto',
  visualStyle: undefined,
  customBgDataUrl: null,
  customBgName: null,
  productImageDataUrl: null,
  productImageName: null,
};

const SIMPLE_KIND_PRIORITY: Record<AvatarStageClipKind, number> = {
  talking_script: 0,
  action_clip: 1,
  idle_loop: 2,
  scene_transition: 3,
};

/**
 * 极简模式模板排序：优先展示口播带货/知识干货与互动动作模板，待机与跨景别转场排后
 */
export function sortTemplatesForSimpleMode(
  templates: StageActionTemplatePublic[]
): StageActionTemplatePublic[] {
  return [...templates].sort((a, b) => {
    const pa = SIMPLE_KIND_PRIORITY[a.kind] ?? 9;
    const pb = SIMPLE_KIND_PRIORITY[b.kind] ?? 9;
    if (pa !== pb) return pa - pb;
    return (a.order ?? 999) - (b.order ?? 999);
  });
}

export function resolvePreferredFramingForTemplate(
  template: Pick<StageActionTemplatePublic, 'recommendedFramings'> | null | undefined,
  framingOverride: 'auto' | StageFramingPreset
): StageFramingPreset {
  if (framingOverride && framingOverride !== 'auto') {
    return framingOverride;
  }
  return template?.recommendedFramings?.[0] || 'desk-half';
}

export function getDefaultSceneMetaForFraming(framing: StageFramingPreset): {
  name: string;
  description: string;
} {
  if (framing === 'standing-full') {
    return {
      name: '全身穿搭直播厅',
      description:
        '现代轻奢开阔暖光展厅直播间，实木或浅石材开阔地面，背景有柔和艺术隔断与绿植虚化景深、暖白柔光主灯，无前景桌面遮挡，适合全身站播展示',
    };
  }
  if (framing === 'medium-waist') {
    return {
      name: '中景带货播报角',
      description:
        '现代轻奢暖光直播空间，齐腰中景自然构图，背景柔和虚化带暖白主光与轮廓发丝光，适合口播带货与手势展示',
    };
  }
  return {
    name: '精致带货直播间',
    description:
      '现代轻奢暖光带货直播间，背景有柔和书架与绿植虚化景深、暖白柔光主灯与轮廓发丝光，桌面简洁干净',
  };
}

export function findMatchingStageForPersona(
  stages: AvatarStageEntity[],
  personaId: string,
  preferredStageId?: string
): AvatarStageEntity | null {
  if (!personaId) return null;
  if (preferredStageId) {
    const preferred = stages.find((s) => s.id === preferredStageId && s.personaId === personaId);
    if (preferred) return preferred;
  }
  return stages.find((s) => s.personaId === personaId) || null;
}

export function findMatchingSceneForFraming(
  stage: AvatarStageEntity | null | undefined,
  desiredFraming: StageFramingPreset
): AvatarStageScene | null {
  if (!stage || !stage.scenes.length) return null;
  const matching = stage.scenes.filter(
    (sc) => (sc.framingPreset || 'desk-half') === desiredFraming
  );
  if (matching.length === 0) return null;
  const withRealAnchor = matching.find(
    (sc) => Boolean(sc.anchorImageUrl) && sc.anchorSource !== 'persona_face'
  );
  if (withRealAnchor) return withRealAnchor;
  const defMatch = matching.find((sc) => sc.id === stage.defaultSceneId);
  return defMatch || matching[0] || null;
}

export function needsSceneAnchorGeneration(
  scene: Pick<AvatarStageScene, 'anchorImageUrl' | 'anchorSource'> | null | undefined,
  forceRegenerate = false
): boolean {
  if (forceRegenerate) return true;
  if (!scene?.anchorImageUrl) return true;
  if (scene.anchorSource === 'persona_face') return true;
  return false;
}

export function countActiveSimpleOverrides(
  overrides: SimpleAdvancedOverrides,
  stageVisualStylePresetId?: string
): number {
  let count = 0;
  if (overrides.aspectRatio !== DEFAULT_SIMPLE_OVERRIDES.aspectRatio) count += 1;
  if (overrides.resolution !== DEFAULT_SIMPLE_OVERRIDES.resolution) count += 1;
  if (overrides.durationSec !== null) count += 1;
  if (overrides.framingPreset !== 'auto') count += 1;
  if (
    overrides.visualStyle?.presetId &&
    stageVisualStylePresetId &&
    overrides.visualStyle.presetId !== stageVisualStylePresetId
  ) {
    count += 1;
  }
  if (overrides.customBgDataUrl) count += 1;
  if (overrides.productImageDataUrl) count += 1;
  return count;
}

export interface SimpleGenerateOrchestratorDeps<TGenResult> {
  personaId: string;
  template: StageActionTemplatePublic;
  scriptText: string;
  overrides: SimpleAdvancedOverrides;
  existingStage: AvatarStageEntity | null;
  onPhaseChange?: (phase: SimpleGeneratePhase) => void;
  createStage: (payload: {
    personaId: string;
    aspectRatio: VideoAspectRatio;
    resolution: VideoResolution;
    framingPreset: StageFramingPreset;
    visualStyle?: PersonaVisualStyle;
  }) => Promise<AvatarStageEntity>;
  updateStage: (
    stageId: string,
    payload: {
      aspectRatio?: VideoAspectRatio;
      resolution?: VideoResolution;
      visualStyle?: PersonaVisualStyle;
    }
  ) => Promise<AvatarStageEntity>;
  addScene: (
    stageId: string,
    payload: {
      name: string;
      description: string;
      framingPreset: StageFramingPreset;
      autoCreateDefaultIdleAndBridge: boolean;
    }
  ) => Promise<AvatarStageEntity>;
  uploadSceneBackground: (
    stageId: string,
    sceneId: string,
    dataUrl: string
  ) => Promise<AvatarStageEntity>;
  generateSceneAnchor: (stageId: string, sceneId: string) => Promise<AvatarStageEntity>;
  addClipFromTemplate: (
    stageId: string,
    payload: {
      templateId: string;
      sceneId: string;
      targetSceneId?: string;
      customSpeechScript?: string;
      customSynopsis?: string;
      durationSec?: number;
    }
  ) => Promise<{ stage: AvatarStageEntity; clipId: string }>;
  updateClipResolution?: (
    stageId: string,
    clipId: string,
    resolution: VideoResolution
  ) => Promise<AvatarStageEntity>;
  uploadClipProduct: (
    stageId: string,
    clipId: string,
    dataUrl: string
  ) => Promise<AvatarStageEntity>;
  skipPlan?: boolean;
  planClip: (stageId: string, clipId: string) => Promise<AvatarStageEntity>;
  generateClip: (stageId: string, clipId: string) => Promise<TGenResult>;
}

/**
 * 极简模式「选人物 + 选模板 + 文案 → 一键生成数字人视频」全自动编排：
 * 1. 自动复用或创建对应人物主播台，并同步画幅/清晰度/画风设置；
 * 2. 自动匹配模板推荐景别的场景（不足则补建），若有自定义背景则先上传；
 * 3. 若场景尚无真实场景定妆照（或刚换背景），自动生成场景定妆照；
 * 4. 从模板创建动作/口播片段（写入文案、时长、可选商品图）→ 自动 AI 编排分镜 → 提交高清渲染。
 */
export async function orchestrateSimpleDigitalHumanGenerate<TGenResult>(
  deps: SimpleGenerateOrchestratorDeps<TGenResult>
): Promise<{
  stageId: string;
  clipId: string;
  didCreateStage: boolean;
  didGenerateAnchor: boolean;
  result: TGenResult;
}> {
  const { personaId, template, scriptText, overrides } = deps;
  const desiredFraming = resolvePreferredFramingForTemplate(template, overrides.framingPreset);

  deps.onPhaseChange?.('stage');
  let didCreateStage = false;
  let stage = deps.existingStage;

  if (!stage) {
    stage = await deps.createStage({
      personaId,
      aspectRatio: overrides.aspectRatio,
      resolution: overrides.resolution,
      framingPreset: desiredFraming,
      visualStyle: overrides.visualStyle,
    });
    didCreateStage = true;
  } else {
    const patch: {
      aspectRatio?: VideoAspectRatio;
      resolution?: VideoResolution;
      visualStyle?: PersonaVisualStyle;
    } = {};
    if (stage.aspectRatio !== overrides.aspectRatio) {
      patch.aspectRatio = overrides.aspectRatio;
    }
    if (stage.resolution !== overrides.resolution) {
      patch.resolution = overrides.resolution;
    }
    if (
      overrides.visualStyle?.presetId &&
      overrides.visualStyle.presetId !== stage.visualStyle?.presetId
    ) {
      patch.visualStyle = overrides.visualStyle;
    }
    if (Object.keys(patch).length > 0) {
      stage = await deps.updateStage(stage.id, patch);
    }
  }

  // 匹配对应景别的场景；如不存在则自动补建
  let startScene = findMatchingSceneForFraming(stage, desiredFraming);
  if (!startScene) {
    const meta = getDefaultSceneMetaForFraming(desiredFraming);
    const prevIds = new Set(stage.scenes.map((s) => s.id));
    stage = await deps.addScene(stage.id, {
      name: meta.name,
      description: meta.description,
      framingPreset: desiredFraming,
      autoCreateDefaultIdleAndBridge: false,
    });
    startScene =
      stage.scenes.find((s) => !prevIds.has(s.id)) ||
      findMatchingSceneForFraming(stage, desiredFraming) ||
      stage.scenes[stage.scenes.length - 1] ||
      stage.scenes[0]!;
  }

  let forceAnchorRegen = false;
  if (overrides.customBgDataUrl) {
    stage = await deps.uploadSceneBackground(stage.id, startScene.id, overrides.customBgDataUrl);
    startScene = stage.scenes.find((s) => s.id === startScene!.id) || startScene;
    forceAnchorRegen = true;
  }

  let didGenerateAnchor = false;
  if (needsSceneAnchorGeneration(startScene, forceAnchorRegen)) {
    deps.onPhaseChange?.('anchor');
    stage = await deps.generateSceneAnchor(stage.id, startScene.id);
    startScene = stage.scenes.find((s) => s.id === startScene!.id) || startScene;
    didGenerateAnchor = true;
  }

  // 若选中的是跨景别/跨场景转场模板，自动补齐目标场景与定妆照
  let targetSceneId: string | undefined;
  if (template.kind === 'scene_transition') {
    const altFraming: StageFramingPreset =
      template.recommendedFramings.find((f) => f !== desiredFraming) ||
      (desiredFraming === 'standing-full' ? 'desk-half' : 'standing-full');
    let endScene =
      stage.scenes.find(
        (s) => s.id !== startScene!.id && (s.framingPreset || 'desk-half') === altFraming
      ) || stage.scenes.find((s) => s.id !== startScene!.id);

    if (!endScene) {
      const meta = getDefaultSceneMetaForFraming(altFraming);
      const prevIds = new Set(stage.scenes.map((s) => s.id));
      stage = await deps.addScene(stage.id, {
        name: meta.name,
        description: meta.description,
        framingPreset: altFraming,
        autoCreateDefaultIdleAndBridge: false,
      });
      endScene = stage.scenes.find((s) => !prevIds.has(s.id)) || stage.scenes[stage.scenes.length - 1];
    }

    if (endScene) {
      targetSceneId = endScene.id;
      if (needsSceneAnchorGeneration(endScene, false)) {
        deps.onPhaseChange?.('anchor');
        stage = await deps.generateSceneAnchor(stage.id, endScene.id);
        didGenerateAnchor = true;
      }
    }
  }

  deps.onPhaseChange?.('planning');
  const trimmedScript = scriptText.trim();
  const effectiveDuration = overrides.durationSec ?? template.durationSec;

  const added = await deps.addClipFromTemplate(stage.id, {
    templateId: template.id,
    sceneId: startScene.id,
    targetSceneId,
    customSpeechScript: template.kind === 'idle_loop' ? undefined : trimmedScript,
    customSynopsis:
      template.kind === 'idle_loop' && trimmedScript
        ? `${template.synopsis} 补充要求：${trimmedScript}`
        : undefined,
    durationSec: effectiveDuration,
  });
  stage = added.stage;
  const clipId = added.clipId;

  if (deps.updateClipResolution && overrides.resolution) {
    const createdClip = stage.clips.find((c) => c.id === clipId);
    if (createdClip && createdClip.resolution !== overrides.resolution) {
      stage = await deps.updateClipResolution(stage.id, clipId, overrides.resolution);
    }
  }

  if (overrides.productImageDataUrl) {
    stage = await deps.uploadClipProduct(stage.id, clipId, overrides.productImageDataUrl);
  }

  if (!deps.skipPlan) {
    stage = await deps.planClip(stage.id, clipId);
  }

  deps.onPhaseChange?.('generating');
  const result = await deps.generateClip(stage.id, clipId);

  return {
    stageId: stage.id,
    clipId,
    didCreateStage,
    didGenerateAnchor,
    result,
  };
}

// ==================== 并发队列与一键生成全部模板编排 ====================

export const DEFAULT_STAGE_QUEUE_CONCURRENCY = 3;
export const STAGE_QUEUE_CONCURRENCY_CHOICES = [3, 4, 5] as const;

export type SimpleBatchAllPhase = 'stage' | 'anchor' | 'clips' | 'enqueue';

export interface SimpleBatchAllProgress {
  phase: SimpleBatchAllPhase;
  current: number;
  total: number;
  label: string;
}

/**
 * 收集主播台中已有就绪成片的模板 commandKey，用于一键全部生成时可选跳过重复项。
 */
export function findReadyTemplateCommandKeys(
  stage: AvatarStageEntity | null | undefined
): Set<string> {
  const ready = new Set<string>();
  if (!stage) return ready;
  for (const clip of stage.clips) {
    if (clip.videoUrl && clip.commandKey) {
      ready.add(clip.commandKey);
    }
  }
  return ready;
}

export interface SimpleBatchTemplatesOrchestratorDeps<TEnqueueResult> {
  personaId: string;
  templates: StageActionTemplatePublic[];
  overrides: SimpleAdvancedOverrides;
  existingStage: AvatarStageEntity | null;
  concurrency?: number;
  customScriptByTemplateId?: Record<string, string>;
  onProgress?: (progress: SimpleBatchAllProgress) => void;
  createStage: SimpleGenerateOrchestratorDeps<unknown>['createStage'];
  updateStage: SimpleGenerateOrchestratorDeps<unknown>['updateStage'];
  addScene: SimpleGenerateOrchestratorDeps<unknown>['addScene'];
  uploadSceneBackground: SimpleGenerateOrchestratorDeps<unknown>['uploadSceneBackground'];
  generateSceneAnchor: SimpleGenerateOrchestratorDeps<unknown>['generateSceneAnchor'];
  addClipFromTemplate: SimpleGenerateOrchestratorDeps<unknown>['addClipFromTemplate'];
  updateClipResolution?: SimpleGenerateOrchestratorDeps<unknown>['updateClipResolution'];
  uploadClipProduct: SimpleGenerateOrchestratorDeps<unknown>['uploadClipProduct'];
  enqueueClips: (
    stageId: string,
    clipIds: string[],
    concurrency: number
  ) => Promise<TEnqueueResult>;
}

/**
 * 一键生成全部/多选模板全自动编排：
 * 1. 自动创建或同步人物主播台参数（画幅、清晰度、画风）；
 * 2. 按所有待生成模板所需的景别去重补建场景，仅对缺失真实定妆照的景别各生成 1 次场景定妆照；
 * 3. 依次按模板创建动作/口播片段（不阻塞等待单条 AI 编排）；
 * 4. 一次性全部追加进后端并发渲染队列（3~5 并发），由并发槽位自动并行编排与渲染。
 */
export async function orchestrateSimpleBatchTemplatesGenerate<TEnqueueResult>(
  deps: SimpleBatchTemplatesOrchestratorDeps<TEnqueueResult>
): Promise<{
  stageId: string;
  clipIds: string[];
  didCreateStage: boolean;
  generatedAnchorCount: number;
  enqueueResult: TEnqueueResult;
}> {
  const { personaId, templates, overrides } = deps;
  if (templates.length === 0) {
    throw new Error('请至少选择一个要生成的模板');
  }
  const concurrency = Math.max(
    1,
    Math.min(5, Math.floor(deps.concurrency ?? DEFAULT_STAGE_QUEUE_CONCURRENCY))
  );

  // 计算所有待生成模板所需的唯一景别（主景别优先，确保副场景定妆可锚定主场景穿搭）
  const neededFramings: StageFramingPreset[] = [];
  const pushFraming = (f: StageFramingPreset) => {
    if (!neededFramings.includes(f)) neededFramings.push(f);
  };
  for (const tpl of templates) {
    const primary = resolvePreferredFramingForTemplate(tpl, overrides.framingPreset);
    pushFraming(primary);
    if (tpl.kind === 'scene_transition') {
      const alt: StageFramingPreset =
        tpl.recommendedFramings.find((f) => f !== primary) ||
        (primary === 'standing-full' ? 'desk-half' : 'standing-full');
      pushFraming(alt);
    }
  }
  const firstFraming = neededFramings[0] || 'desk-half';

  deps.onProgress?.({
    phase: 'stage',
    current: 0,
    total: templates.length,
    label: '正在准备人物主播台与场景参数…',
  });

  let didCreateStage = false;
  let stage = deps.existingStage;
  if (!stage) {
    stage = await deps.createStage({
      personaId,
      aspectRatio: overrides.aspectRatio,
      resolution: overrides.resolution,
      framingPreset: firstFraming,
      visualStyle: overrides.visualStyle,
    });
    didCreateStage = true;
  } else {
    const patch: {
      aspectRatio?: VideoAspectRatio;
      resolution?: VideoResolution;
      visualStyle?: PersonaVisualStyle;
    } = {};
    if (stage.aspectRatio !== overrides.aspectRatio) {
      patch.aspectRatio = overrides.aspectRatio;
    }
    if (stage.resolution !== overrides.resolution) {
      patch.resolution = overrides.resolution;
    }
    if (
      overrides.visualStyle?.presetId &&
      overrides.visualStyle.presetId !== stage.visualStyle?.presetId
    ) {
      patch.visualStyle = overrides.visualStyle;
    }
    if (Object.keys(patch).length > 0) {
      stage = await deps.updateStage(stage.id, patch);
    }
  }

  // 按景别映射/补建场景（去重）
  const sceneIdByFraming = new Map<StageFramingPreset, string>();
  const forceAnchorSceneIds = new Set<string>();

  for (const framing of neededFramings) {
    let sc = findMatchingSceneForFraming(stage, framing);
    if (!sc) {
      const meta = getDefaultSceneMetaForFraming(framing);
      const prevIds = new Set(stage.scenes.map((s) => s.id));
      stage = await deps.addScene(stage.id, {
        name: meta.name,
        description: meta.description,
        framingPreset: framing,
        autoCreateDefaultIdleAndBridge: false,
      });
      sc =
        stage.scenes.find((s) => !prevIds.has(s.id)) ||
        findMatchingSceneForFraming(stage, framing) ||
        stage.scenes[stage.scenes.length - 1] ||
        stage.scenes[0]!;
    }
    sceneIdByFraming.set(framing, sc.id);
  }

  // 若用户上传了自定义背景图，应用到主场景并标记强制重定妆
  if (overrides.customBgDataUrl) {
    const primarySceneId = sceneIdByFraming.get(firstFraming) || stage.defaultSceneId;
    if (primarySceneId) {
      stage = await deps.uploadSceneBackground(
        stage.id,
        primarySceneId,
        overrides.customBgDataUrl
      );
      forceAnchorSceneIds.add(primarySceneId);
    }
  }

  // 统计真正需要生成场景定妆照的唯一场景列表
  const scenesToAnchor: string[] = [];
  for (const framing of neededFramings) {
    const sid = sceneIdByFraming.get(framing);
    if (!sid || scenesToAnchor.includes(sid)) continue;
    const sc = stage.scenes.find((s) => s.id === sid);
    if (needsSceneAnchorGeneration(sc, forceAnchorSceneIds.has(sid))) {
      scenesToAnchor.push(sid);
    }
  }

  let generatedAnchorCount = 0;
  for (let i = 0; i < scenesToAnchor.length; i++) {
    const sid = scenesToAnchor[i]!;
    const scName = stage.scenes.find((s) => s.id === sid)?.name || '场景';
    deps.onProgress?.({
      phase: 'anchor',
      current: i + 1,
      total: scenesToAnchor.length,
      label: `正在生成「${scName}」定妆照（${i + 1}/${scenesToAnchor.length}）…`,
    });
    stage = await deps.generateSceneAnchor(stage.id, sid);
    generatedAnchorCount += 1;
  }

  // 依次创建模板片段
  const clipIds: string[] = [];
  for (let i = 0; i < templates.length; i++) {
    const tpl = templates[i]!;
    deps.onProgress?.({
      phase: 'clips',
      current: i + 1,
      total: templates.length,
      label: `正在准备模板任务 ${i + 1}/${templates.length}：${tpl.commandLabel}`,
    });

    const primaryFraming = resolvePreferredFramingForTemplate(tpl, overrides.framingPreset);
    const startSceneId = sceneIdByFraming.get(primaryFraming) || stage.defaultSceneId;

    let targetSceneId: string | undefined;
    if (tpl.kind === 'scene_transition') {
      const altFraming: StageFramingPreset =
        tpl.recommendedFramings.find((f) => f !== primaryFraming) ||
        (primaryFraming === 'standing-full' ? 'desk-half' : 'standing-full');
      const altSceneId = sceneIdByFraming.get(altFraming);
      targetSceneId =
        altSceneId && altSceneId !== startSceneId
          ? altSceneId
          : stage.scenes.find((s) => s.id !== startSceneId)?.id;
    }

    const customScriptRaw = deps.customScriptByTemplateId?.[tpl.id];
    const effectiveScript =
      typeof customScriptRaw === 'string' && customScriptRaw.trim()
        ? customScriptRaw.trim()
        : (tpl.defaultSpeechScript || '').trim();
    const effectiveDuration = overrides.durationSec ?? tpl.durationSec;

    const added = await deps.addClipFromTemplate(stage.id, {
      templateId: tpl.id,
      sceneId: startSceneId,
      targetSceneId,
      customSpeechScript: tpl.kind === 'idle_loop' ? undefined : effectiveScript || undefined,
      customSynopsis:
        tpl.kind === 'idle_loop' && customScriptRaw?.trim()
          ? `${tpl.synopsis} 补充要求：${customScriptRaw.trim()}`
          : undefined,
      durationSec: effectiveDuration,
    });
    stage = added.stage;
    const cid = added.clipId;
    clipIds.push(cid);

    if (deps.updateClipResolution && overrides.resolution) {
      const createdClip = stage.clips.find((c) => c.id === cid);
      if (createdClip && createdClip.resolution !== overrides.resolution) {
        stage = await deps.updateClipResolution(stage.id, cid, overrides.resolution);
      }
    }

    if (overrides.productImageDataUrl && tpl.supportsProductImage) {
      stage = await deps.uploadClipProduct(stage.id, cid, overrides.productImageDataUrl);
    }
  }

  deps.onProgress?.({
    phase: 'enqueue',
    current: clipIds.length,
    total: clipIds.length,
    label: `正在将 ${clipIds.length} 个模板视频加入 ${concurrency} 并发渲染队列…`,
  });

  const enqueueResult = await deps.enqueueClips(stage.id, clipIds, concurrency);

  return {
    stageId: stage.id,
    clipIds,
    didCreateStage,
    generatedAnchorCount,
    enqueueResult,
  };
}
