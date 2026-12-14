import crypto from 'node:crypto';
import fs from 'node:fs';
import type {
  AvatarStageClip,
  AvatarStageClipCandidate,
  AvatarStageClipKind,
  AvatarStageEntity,
  AvatarStageExportItem,
  AvatarStageScene,
  PersonaEntity,
  PersonaVisualStyle,
  ProviderSettings,
  StageFramingPreset,
  VideoAspectRatio,
  VideoClipEntity,
  VideoReferenceSlot,
  VideoResolution,
  VisionQaReview,
} from '../types.js';
import { getEffectiveSettings, loadStore, mutateStore } from '../store.js';
import {
  computeSkillAndOverlayContentSignature,
  getStageActionTemplateById,
  getVisualStyleOverlayById,
} from '../skills/skillRegistry.js';
import {
  buildSceneAnchorImagePrompt,
  resolveActiveVideoSkillId,
  runVideoDirectorAgent,
} from '../agents/videoDirectorAgent.js';
import {
  runSceneAnchorVisionQa,
  runStageClipVisionQa,
} from '../agents/stageVisionQa.js';
import {
  generateVideoWithProvider,
  type VideoGenerationRequest,
  type VideoGenerationResult,
} from '../providers/videoProvider.js';
import { generateImageWithProvider } from '../providers/imageProvider.js';
import { extractVideoFrameToMedia } from './frameExtractor.js';
import {
  analyzeClipSeamQuality,
  concatStageClipsToMp4,
  polishSeamlessVideoClip,
  synthesizeSeamlessPreviewClip,
  synthesizeVariantDemoAnchor,
} from './mediaPipeline.js';
import {
  BillingService,
  billingService,
  getVideoGenerationCreditCostForDuration,
} from '../billing/billingStore.js';

export interface StageCommandEvent {
  id: string;
  stageId: string;
  commandKey?: string;
  clipId?: string;
  targetSceneId?: string;
  switchMode: 'beat' | 'instant';
  source: string;
  createdAt: string;
}

type CommandListener = (event: StageCommandEvent) => void;
const commandSubscribers = new Map<string, Set<CommandListener>>();

export function subscribeAvatarStageCommands(
  stageId: string,
  listener: CommandListener
): () => void {
  let set = commandSubscribers.get(stageId);
  if (!set) {
    set = new Set();
    commandSubscribers.set(stageId, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) {
      commandSubscribers.delete(stageId);
    }
  };
}

export function dispatchAvatarStageCommand(params: {
  stageId: string;
  commandKey?: string;
  clipId?: string;
  targetSceneId?: string;
  switchMode?: 'beat' | 'instant';
  source?: string;
}): StageCommandEvent {
  const event: StageCommandEvent = {
    id: `cmd-${crypto.randomUUID().slice(0, 8)}`,
    stageId: params.stageId,
    commandKey: params.commandKey?.trim() || undefined,
    clipId: params.clipId?.trim() || undefined,
    targetSceneId: params.targetSceneId?.trim() || undefined,
    switchMode: params.switchMode === 'instant' ? 'instant' : 'beat',
    source: (params.source || 'studio').trim(),
    createdAt: new Date().toISOString(),
  };
  const set = commandSubscribers.get(params.stageId);
  if (set) {
    for (const fn of set) {
      try {
        fn(event);
      } catch {
        // ignore subscriber errors
      }
    }
  }
  return event;
}

function getPersonaFaceImageUrl(persona?: PersonaEntity | null): string | undefined {
  if (!persona) return undefined;
  const faceV = persona.variants.find(
    (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
  );
  return (
    faceV?.committedImageUrl ||
    faceV?.candidates[0]?.imageUrl ||
    persona.coverImageUrl ||
    persona.variants.find((v) => v.committedImageUrl)?.committedImageUrl ||
    undefined
  );
}

/**
 * 获取人物已生成的全身标准定妆照 / 造型三视图（非锁脸大头照变体），
 * 用于场景定妆照生成与视觉审片时完整延续人物服饰、发型、头饰、鞋履与身材比例。
 */
export function getPersonaTurnaroundImageUrl(
  persona?: PersonaEntity | null
): string | undefined {
  if (!persona) return undefined;
  const faceUrl = getPersonaFaceImageUrl(persona);
  const lookVariants = persona.variants.filter(
    (v) => v.id !== persona.faceLockVariantId && !v.isFaceLockMaster
  );
  const committed = lookVariants
    .map((v) => v.committedImageUrl)
    .find((u) => Boolean(u && u !== faceUrl));
  if (committed) return committed;
  const candidate = lookVariants
    .map((v) => v.candidates[0]?.imageUrl)
    .find((u) => Boolean(u && u !== faceUrl));
  return candidate || undefined;
}

function deriveDefaultVoiceDescriptor(persona?: PersonaEntity | null): string {
  if (!persona) {
    return '自然清亮、语速适中、亲和力强且吐字清晰的真人主播人声';
  }
  const g = persona.profile.gender;
  const tone =
    g === 'male'
      ? '温暖沉稳的青年男声'
      : g === 'female'
        ? '清澈温柔、有亲和力的青年女声'
        : '自然清朗、富有感染力的青年人声';
  const mood = persona.profile.temperamentAndAppeal || persona.profile.personalityAndTension || '松弛真诚';
  return `${tone}，吐字清晰，中速自然（约4.2字/秒），气质${mood.slice(0, 24)}`;
}

export function listAvatarStages(customStorePath?: string): AvatarStageEntity[] {
  const store = loadStore(customStorePath);
  return store.avatarStages || [];
}

export function getAvatarStageById(
  stageId: string,
  customStorePath?: string
): AvatarStageEntity | null {
  return listAvatarStages(customStorePath).find((s) => s.id === stageId) || null;
}

export function createAvatarStage(
  input: {
    personaId: string;
    name?: string;
    aspectRatio?: VideoAspectRatio;
    resolution?: VideoResolution;
    framingPreset?: StageFramingPreset;
    voiceDescriptor?: string;
    visualStyle?: PersonaVisualStyle;
  },
  customStorePath?: string
): AvatarStageEntity {
  return mutateStore((store) => {
    if (!Array.isArray(store.avatarStages)) {
      store.avatarStages = [];
    }
    const persona = store.personas.find((p) => p.id === input.personaId);
    if (!persona) {
      throw new Error('未找到指定的人物资产，请先创建或选择人物');
    }

    const now = new Date().toISOString();
    const faceUrl = getPersonaFaceImageUrl(persona);
    const inheritedStyle =
      input.visualStyle ||
      persona.profile.visualStyle || {
        category: 'realistic' as const,
        presetId: 'realistic-film',
      };
    const resolvedStyle = getVisualStyleOverlayById(inheritedStyle.presetId);
    const resolution: VideoResolution = input.resolution || '480p';
    const aspectRatio: VideoAspectRatio = input.aspectRatio || '9:16';
    const initialFraming: StageFramingPreset = input.framingPreset || 'desk-half';
    const isFullBody = initialFraming === 'standing-full';

    const sceneMainId = `scn-${crypto.randomUUID().slice(0, 8)}`;
    const sceneSecondId = `scn-${crypto.randomUUID().slice(0, 8)}`;

    const scenes: AvatarStageScene[] = [
      {
        id: sceneMainId,
        name: isFullBody ? '全身穿搭直播厅' : '精致带货直播间',
        description: isFullBody
          ? '现代轻奢开阔暖光展厅直播间，实木或浅石材开阔地面，背景有柔和艺术隔断与绿植虚化景深、暖白柔光主灯与轮廓发丝光，无前景桌面遮挡，适合全身穿搭与站播互动'
          : '现代轻奢暖光带货直播间，背景有柔和书架与绿植虚化景深、暖白柔光主灯与轮廓发丝光，桌面简洁干净',
        framingPreset: initialFraming,
        anchorImageUrl: faceUrl,
        anchorSource: faceUrl ? 'persona_face' : undefined,
        anchorStatus: faceUrl ? 'ready' : 'idle',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: sceneSecondId,
        name: isFullBody ? '午后庭院 / 漫步书廊' : '午后书房 / 知识角',
        description: isFullBody
          ? '自然日光洒落的雅致开阔书廊与落地窗空间，实木地面与通透背景景深，无桌面遮挡，适合全身站播讲解与形象展示'
          : '自然日光洒落的温馨质感书房，木质书架与咖啡杯虚化背景，适合知识IP分享与深度互动',
        framingPreset: initialFraming,
        anchorImageUrl: undefined,
        anchorStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      },
    ];

    const clips: AvatarStageClip[] = [
      {
        id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'idle_loop',
        title: '主直播间 · 自然呼吸待机 A',
        commandKey: 'idle_main_a',
        commandLabel: '自然待机 A',
        sceneId: sceneMainId,
        durationSec: 8,
        resolution,
        synopsis: isFullBody
          ? '全身站播自然待机：双脚稳稳踩实地面无滑步，头部稳重居中不左右晃动，双眼清亮直视镜头自然快速眨眼，中段微笑轻颔首，肩胸随均匀呼吸轻微起伏，平稳回到全身基准站姿。'
          : '真人直播间自然看弹幕静候：头部稳重居中不左右晃动，双眼清亮直视镜头、自然快速眨眼，中段视线轻扫下方弹幕并露出真诚浅笑与极轻垂直微点头，随后平稳回到松弛微笑呼吸态。',
        strictFirstLastFrame: true,
        autoPolishEdges: true,
        storyBeats: [],
        directorSummary: '',
        enginePrompt: '',
        generationStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'idle_loop',
        title: '主直播间 · 倾听微笑待机 B',
        commandKey: 'idle_main_b',
        commandLabel: '倾听待机 B',
        sceneId: sceneMainId,
        durationSec: 9,
        resolution,
        synopsis: isFullBody
          ? '全身站播松弛倾听态：双脚稳踩地面保持优雅重心，头部端正稳定不左右摇头，肩膀随自然呼吸柔和起伏，嘴角含温和笑意与镜头交流，双手自然舒展垂落微调，末尾平稳贴回起始站姿。'
          : '真人直播间松弛倾听态：头部端正稳定不左右摇头，肩膀随自然呼吸柔和起伏，嘴角含温和笑意与镜头交流，指尖在桌面极轻微放松微调，末尾柔和保持自然呼吸态贴回起始姿态。',
        strictFirstLastFrame: true,
        autoPolishEdges: true,
        storyBeats: [],
        directorSummary: '',
        enginePrompt: '',
        generationStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'action_clip',
        title: '互动指令 · 比小心心',
        commandKey: 'heart',
        commandLabel: '比小心心',
        sceneId: sceneMainId,
        durationSec: 6,
        resolution,
        synopsis: isFullBody
          ? '从松弛微笑站姿柔和缓入，双脚稳踩地面，眉眼亮起笑意，自然抬起双手在胸前比出干净清晰的小心心（头部自然稳重不左右晃头），随后带着真诚余笑从容放下双手柔和落回自然站姿基准态。'
          : '从松弛微笑坐姿柔和缓入，眉眼逐渐亮起笑意，自然抬起双手在胸前比出干净清晰的小心心（头部自然稳重不左右晃头），随后带着真诚余笑从容放下双手柔和落回桌面基准态。',
        speechScript: '谢谢宝子们的喜欢，比个小心心送给你们！',
        strictFirstLastFrame: true,
        autoPolishEdges: true,
        storyBeats: [],
        directorSummary: '',
        enginePrompt: '',
        generationStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'talking_script',
        title: '带货口播 · 爆款好物讲解（15s）',
        commandKey: 'product_pitch',
        commandLabel: '带货卖点讲解',
        sceneId: sceneMainId,
        durationSec: 15,
        resolution,
        synopsis:
          '主播热情而真诚地向镜头介绍核心好物卖点，配合自然手势强调关键细节（如挂载商品图则自然举起展示再放回桌面），语尾微笑停顿并平稳回到初始锚点站姿。',
        speechScript:
          '家人们看过来，今天这款真的绝了！上手质感特别细腻，日常通勤或者出门约会都很百搭，关键今天直播间福利价直接拉满，喜欢的宝子点下方小黄车带回家！',
        strictFirstLastFrame: true,
        autoPolishEdges: true,
        storyBeats: [],
        directorSummary: '',
        enginePrompt: '',
        generationStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'talking_script',
        title: '知识 IP · 深度干货口播（30s）',
        commandKey: 'knowledge_talk',
        commandLabel: '30秒知识口播',
        sceneId: sceneMainId,
        durationSec: 30,
        resolution,
        synopsis:
          '主播以松弛可信的分享者状态面向镜头娓娓道来，按三个逻辑重点配合自然清晰的手势节奏与真诚眼神交流，尾声留出自然微笑气口回归初始锚点站姿。',
        speechScript:
          '很多人做内容总觉得越复杂越专业，其实恰恰相反。真正能让观众停下来看完的，往往只需要做好三件事：第一，前三秒直接抛出现实痛点，别铺垫废话；第二，每十秒给一个具体画面或者案例，让大脑有画面感；第三，结尾只留一个清晰动作。把这三步练透，你的完播率会立刻上一个台阶。',
        strictFirstLastFrame: true,
        autoPolishEdges: true,
        storyBeats: [],
        directorSummary: '',
        enginePrompt: '',
        generationStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'scene_transition',
        title: '无缝转场 · 走入午后书房',
        commandKey: 'to_study',
        commandLabel: '切到午后书房',
        sceneId: sceneMainId,
        targetSceneId: sceneSecondId,
        durationSec: 7,
        resolution,
        synopsis:
          '主播面带微笑向镜头轻声示意“跟我来这边聊聊”，随后自然侧身迈步移动，镜头如一镜到底般平稳跟拍横移，光线与环境连续流畅地过渡到午后书房，主播在书房正中稳稳站定面向镜头微笑。',
        speechScript: '走，跟我换个更舒服的角落聊聊！',
        strictFirstLastFrame: true,
        autoPolishEdges: true,
        storyBeats: [],
        directorSummary: '',
        enginePrompt: '',
        generationStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'scene_transition',
        title: '无缝转场 · 回到主直播间',
        commandKey: 'to_main_studio',
        commandLabel: '回到主直播间',
        sceneId: sceneSecondId,
        targetSceneId: sceneMainId,
        durationSec: 7,
        resolution,
        synopsis:
          '主播微笑颔首示意返回，自然迈步回身，镜头平稳流畅跟拍，暖光氛围无缝过渡回主直播间，主播在固定机位正中停稳微笑对齐初始锚点站姿。',
        speechScript: '咱们再回到主直播间看看！',
        strictFirstLastFrame: true,
        autoPolishEdges: true,
        storyBeats: [],
        directorSummary: '',
        enginePrompt: '',
        generationStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'idle_loop',
        title: '午后书房 · 自然待机循环',
        commandKey: 'idle_study',
        commandLabel: '书房待机',
        sceneId: sceneSecondId,
        durationSec: 8,
        resolution,
        synopsis:
          '午后书房暖光下的真人静候倾听态：头部稳重居中绝不左右摇头，自然快速眨眼、柔和浅笑，短暂瞥一眼桌角笔记再回到镜头，肩部随自然呼吸轻缓起伏，柔和衔接回书房基准态。',
        strictFirstLastFrame: true,
        autoPolishEdges: true,
        storyBeats: [],
        directorSummary: '',
        enginePrompt: '',
        generationStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'action_clip',
        title: '书房互动 · 比小心心',
        commandKey: 'heart_study',
        commandLabel: '书房比小心心',
        sceneId: sceneSecondId,
        durationSec: 6,
        resolution,
        synopsis:
          '主播在午后书房里温柔笑起，自然抬起双手在胸前比出精致小心心，轻轻眨眼互动后从容放下双手精准回归书房锚点站姿。',
        speechScript: '感谢大家陪伴，给你们比个小心心！',
        strictFirstLastFrame: true,
        autoPolishEdges: true,
        storyBeats: [],
        directorSummary: '',
        enginePrompt: '',
        generationStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      },
    ];

    const stage: AvatarStageEntity = {
      id: `stage-${crypto.randomUUID().slice(0, 8)}`,
      name: (input.name || '').trim() || `${persona.name} · 真人感数字主播台`,
      personaId: persona.id,
      personaName: persona.name,
      voiceDescriptor:
        (input.voiceDescriptor || '').trim() || deriveDefaultVoiceDescriptor(persona),
      webhookToken: `avs_${crypto.randomBytes(18).toString('base64url')}`,
      aspectRatio,
      resolution,
      visualStyle: resolvedStyle
        ? { category: resolvedStyle.category, presetId: resolvedStyle.id }
        : inheritedStyle,
      defaultSceneId: sceneMainId,
      scenes,
      clips,
      exports: [],
      createdAt: now,
      updatedAt: now,
    };

    store.avatarStages.unshift(stage);
    return stage;
  }, customStorePath);
}

export function updateAvatarStage(
  stageId: string,
  patch: {
    name?: string;
    voiceDescriptor?: string;
    voiceSampleUrl?: string | null;
    voiceSampleName?: string | null;
    voiceCloneProvider?: string | null;
    voiceCloneId?: string | null;
    aspectRatio?: VideoAspectRatio;
    resolution?: VideoResolution;
    visualStyle?: PersonaVisualStyle;
    defaultSceneId?: string;
  },
  customStorePath?: string
): AvatarStageEntity | null {
  return mutateStore((store) => {
    const stage = (store.avatarStages || []).find((s) => s.id === stageId);
    if (!stage) return null;
    if (typeof patch.name === 'string' && patch.name.trim()) {
      stage.name = patch.name.trim().slice(0, 80);
    }
    if (typeof patch.voiceDescriptor === 'string') {
      stage.voiceDescriptor = patch.voiceDescriptor.trim().slice(0, 200);
    }
    if (patch.voiceSampleUrl === null) {
      stage.voiceSampleUrl = undefined;
      stage.voiceSampleName = undefined;
    } else if (typeof patch.voiceSampleUrl === 'string') {
      stage.voiceSampleUrl = patch.voiceSampleUrl.trim() || undefined;
    }
    if (patch.voiceSampleName === null) {
      stage.voiceSampleName = undefined;
    } else if (typeof patch.voiceSampleName === 'string') {
      stage.voiceSampleName = patch.voiceSampleName.trim().slice(0, 120) || undefined;
    }
    if (patch.voiceCloneProvider === null) {
      stage.voiceCloneProvider = undefined;
    } else if (typeof patch.voiceCloneProvider === 'string') {
      stage.voiceCloneProvider = patch.voiceCloneProvider.trim().slice(0, 60) || undefined;
    }
    if (patch.voiceCloneId === null) {
      stage.voiceCloneId = undefined;
    } else if (typeof patch.voiceCloneId === 'string') {
      stage.voiceCloneId = patch.voiceCloneId.trim().slice(0, 120) || undefined;
    }
    if (patch.aspectRatio) stage.aspectRatio = patch.aspectRatio;
    if (patch.resolution) stage.resolution = patch.resolution;
    if (patch.visualStyle?.presetId) {
      const resolved = getVisualStyleOverlayById(patch.visualStyle.presetId);
      if (resolved) {
        stage.visualStyle = { category: resolved.category, presetId: resolved.id };
      }
    }
    if (
      patch.defaultSceneId &&
      stage.scenes.some((sc) => sc.id === patch.defaultSceneId)
    ) {
      stage.defaultSceneId = patch.defaultSceneId;
    }
    stage.updatedAt = new Date().toISOString();
    return stage;
  }, customStorePath);
}

export function deleteAvatarStage(stageId: string, customStorePath?: string): boolean {
  return mutateStore((store) => {
    if (!Array.isArray(store.avatarStages)) return false;
    const before = store.avatarStages.length;
    store.avatarStages = store.avatarStages.filter((s) => s.id !== stageId);
    return store.avatarStages.length < before;
  }, customStorePath);
}

export function addAvatarStageScene(
  stageId: string,
  input: {
    name: string;
    description: string;
    framingPreset?: StageFramingPreset;
    backgroundRefUrl?: string;
    anchorImageUrl?: string;
    autoCreateDefaultIdleAndBridge?: boolean;
  },
  customStorePath?: string
): AvatarStageEntity | null {
  return mutateStore((store) => {
    const stage = (store.avatarStages || []).find((s) => s.id === stageId);
    if (!stage) return null;
    const now = new Date().toISOString();
    const sceneId = `scn-${crypto.randomUUID().slice(0, 8)}`;
    const cleanName = input.name.trim().slice(0, 40) || `场景 ${stage.scenes.length + 1}`;
    const framingPreset: StageFramingPreset = input.framingPreset || 'desk-half';
    const newScene: AvatarStageScene = {
      id: sceneId,
      name: cleanName,
      description: input.description.trim() || `${cleanName}直播与播报环境，光线自然通透`,
      framingPreset,
      backgroundRefUrl: input.backgroundRefUrl?.trim() || undefined,
      anchorImageUrl: input.anchorImageUrl?.trim() || undefined,
      anchorSource: input.anchorImageUrl?.trim() ? 'uploaded' : undefined,
      anchorStatus: input.anchorImageUrl?.trim() ? 'ready' : 'idle',
      createdAt: now,
      updatedAt: now,
    };
    stage.scenes.push(newScene);

    if (input.autoCreateDefaultIdleAndBridge !== false) {
      const baseScene = stage.scenes.find((s) => s.id === stage.defaultSceneId) || stage.scenes[0];
      const idleSynopsis =
        framingPreset === 'standing-full'
          ? `全身站播自然待机：双脚稳稳踩实地面无滑步，头部端正稳重居中绝不左右晃动，双眼清亮直视镜头自然眨眼浅笑，肩胸随均匀呼吸轻微起伏，平稳贴回「${cleanName}」全身站姿基准态。`
          : `真实直播间自然静候：头部端正稳重居中绝不左右摇头，双眼清亮直视镜头自然快速眨眼与柔和浅笑，肩颈随均匀呼吸轻缓起伏，平稳贴回「${cleanName}」黄金基准态。`;
      stage.clips.push({
        id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'idle_loop',
        title: `${cleanName} · 自然待机循环`,
        commandKey: `idle_${sceneId.slice(-4)}`,
        commandLabel: `${cleanName}待机`,
        sceneId,
        durationSec: 8,
        resolution: stage.resolution,
        synopsis: idleSynopsis,
        strictFirstLastFrame: true,
        autoPolishEdges: true,
        storyBeats: [],
        directorSummary: '',
        enginePrompt: '',
        generationStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      });

      if (baseScene && baseScene.id !== sceneId) {
        stage.clips.push(
          {
            id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
            kind: 'scene_transition',
            title: `无缝转场 · ${baseScene.name} → ${cleanName}`,
            commandKey: `to_${sceneId.slice(-4)}`,
            commandLabel: `切到${cleanName}`,
            sceneId: baseScene.id,
            targetSceneId: sceneId,
            durationSec: 7,
            resolution: stage.resolution,
            synopsis: `主播微笑示意后自然移步，镜头平稳一镜到底跟拍过渡到「${cleanName}」，主播在固定机位正中稳稳站定微笑对齐目标黄金锚点帧。`,
            strictFirstLastFrame: true,
            autoPolishEdges: true,
            storyBeats: [],
            directorSummary: '',
            enginePrompt: '',
            generationStatus: 'idle',
            createdAt: now,
            updatedAt: now,
          },
          {
            id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
            kind: 'scene_transition',
            title: `无缝转场 · ${cleanName} → ${baseScene.name}`,
            commandKey: `back_${sceneId.slice(-4)}`,
            commandLabel: `回到${baseScene.name}`,
            sceneId,
            targetSceneId: baseScene.id,
            durationSec: 7,
            resolution: stage.resolution,
            synopsis: `主播微笑点头自然迈步回身，镜头平稳流畅过渡回「${baseScene.name}」，主播在主场景固定机位正中稳稳站定对齐黄金锚点帧。`,
            strictFirstLastFrame: true,
            autoPolishEdges: true,
            storyBeats: [],
            directorSummary: '',
            enginePrompt: '',
            generationStatus: 'idle',
            createdAt: now,
            updatedAt: now,
          }
        );
      }
    }

    stage.updatedAt = now;
    return stage;
  }, customStorePath);
}

export function updateAvatarStageScene(
  stageId: string,
  sceneId: string,
  patch: {
    name?: string;
    description?: string;
    framingPreset?: StageFramingPreset;
    backgroundRefUrl?: string | null;
    anchorImageUrl?: string;
    anchorSource?: 'persona_face' | 'generated' | 'uploaded';
  },
  customStorePath?: string
): AvatarStageEntity | null {
  return mutateStore((store) => {
    const stage = (store.avatarStages || []).find((s) => s.id === stageId);
    if (!stage) return null;
    const scene = stage.scenes.find((sc) => sc.id === sceneId);
    if (!scene) return null;
    if (typeof patch.name === 'string' && patch.name.trim()) {
      scene.name = patch.name.trim().slice(0, 40);
    }
    if (typeof patch.description === 'string') {
      scene.description = patch.description.trim();
    }
    if (patch.framingPreset) {
      scene.framingPreset = patch.framingPreset;
    }
    if (patch.backgroundRefUrl === null || patch.backgroundRefUrl === '') {
      scene.backgroundRefUrl = undefined;
    } else if (typeof patch.backgroundRefUrl === 'string' && patch.backgroundRefUrl.trim()) {
      scene.backgroundRefUrl = patch.backgroundRefUrl.trim();
    }
    if (typeof patch.anchorImageUrl === 'string' && patch.anchorImageUrl.trim()) {
      scene.anchorImageUrl = patch.anchorImageUrl.trim();
      scene.anchorSource = patch.anchorSource || 'uploaded';
      scene.anchorStatus = 'ready';
      scene.anchorError = undefined;
      scene.qaReview = undefined;
    } else if (patch.anchorSource) {
      scene.anchorSource = patch.anchorSource;
    }
    scene.updatedAt = new Date().toISOString();
    stage.updatedAt = scene.updatedAt;
    return stage;
  }, customStorePath);
}

export function deleteAvatarStageScene(
  stageId: string,
  sceneId: string,
  customStorePath?: string
): AvatarStageEntity | null {
  return mutateStore((store) => {
    const stage = (store.avatarStages || []).find((s) => s.id === stageId);
    if (!stage) return null;
    if (stage.scenes.length <= 1) {
      throw new Error('至少需要保留一个主播场景');
    }
    stage.scenes = stage.scenes.filter((sc) => sc.id !== sceneId);
    stage.clips = stage.clips.filter(
      (c) => c.sceneId !== sceneId && c.targetSceneId !== sceneId
    );
    if (stage.defaultSceneId === sceneId && stage.scenes[0]) {
      stage.defaultSceneId = stage.scenes[0].id;
    }
    stage.updatedAt = new Date().toISOString();
    return stage;
  }, customStorePath);
}

/**
 * 基于角色锁脸照 + character-stage-anchor.md 规范，用图像模型一键生成当前场景的“黄金锚点帧”。
 * 当生成副场景锚点时，自动附带主场景黄金锚点图作为参考，锁死跨场景同款穿搭与人物比例。
 */
export async function generateSceneAnchorImage(params: {
  stageId: string;
  sceneId: string;
  outfitNote?: string;
  qaFixNote?: string;
  useQaSuggestion?: boolean;
  settings?: ProviderSettings;
  customStorePath?: string;
  promptBuilder?: typeof buildSceneAnchorImagePrompt;
  imageGenerator?: typeof generateImageWithProvider;
  qaRunner?: typeof runSceneAnchorVisionQa;
}): Promise<AvatarStageEntity> {
  const settings = params.settings || getEffectiveSettings();
  const store = loadStore(params.customStorePath);
  const stage = (store.avatarStages || []).find((s) => s.id === params.stageId);
  if (!stage) throw new Error('主播台不存在');
  const scene = stage.scenes.find((sc) => sc.id === params.sceneId);
  if (!scene) throw new Error('目标场景不存在');
  const persona = store.personas.find((p) => p.id === stage.personaId);
  if (!persona) throw new Error('关联人物资产不存在');

  const faceUrl = getPersonaFaceImageUrl(persona);
  const turnaroundUrl = getPersonaTurnaroundImageUrl(persona);
  const primaryScene =
    stage.scenes.find((sc) => sc.id === stage.defaultSceneId) || stage.scenes[0];
  const primarySceneAnchorUrl =
    primaryScene &&
    primaryScene.id !== scene.id &&
    primaryScene.anchorImageUrl &&
    primaryScene.anchorImageUrl !== faceUrl
      ? primaryScene.anchorImageUrl
      : undefined;

  const backgroundRefUrl = scene.backgroundRefUrl?.trim() || undefined;
  const refUrls: string[] = [];
  if (faceUrl) refUrls.push(faceUrl);
  if (turnaroundUrl && !refUrls.includes(turnaroundUrl)) {
    refUrls.push(turnaroundUrl);
  }
  if (primarySceneAnchorUrl && !refUrls.includes(primarySceneAnchorUrl)) {
    refUrls.push(primarySceneAnchorUrl);
  }
  if (backgroundRefUrl && !refUrls.includes(backgroundRefUrl)) {
    refUrls.push(backgroundRefUrl);
  }

  const effectiveQaFixNote =
    params.qaFixNote?.trim() ||
    (params.useQaSuggestion ? scene.qaReview?.suggestedFixPrompt?.trim() : undefined);

  mutateStore((s) => {
    const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
    const sc = st?.scenes.find((x) => x.id === params.sceneId);
    if (sc) {
      sc.anchorStatus = 'generating';
      sc.anchorError = undefined;
    }
  }, params.customStorePath);

  try {
    const promptFn = params.promptBuilder || buildSceneAnchorImagePrompt;
    const { prompt } = await promptFn({
      persona,
      sceneName: scene.name,
      sceneDescription: scene.description,
      framingPreset: scene.framingPreset || 'desk-half',
      outfitNote: params.outfitNote,
      turnaroundImageUrl: turnaroundUrl,
      primarySceneAnchorUrl,
      backgroundRefUrl,
      qaFixNote: effectiveQaFixNote,
      visualStylePresetId: stage.visualStyle?.presetId,
      settings,
    });

    const imageGenFn = params.imageGenerator || generateImageWithProvider;
    const img = await imageGenFn({
      prompt,
      aspectRatio: stage.aspectRatio,
      referenceUrls: refUrls,
      inputFidelity: 'high',
      settings,
    });

    const shouldRunQa = Boolean(
      settings.enableVisionQa && (!params.imageGenerator || params.qaRunner)
    );
    const now = new Date().toISOString();

    const updated = mutateStore((s) => {
      const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
      const sc = st?.scenes.find((x) => x.id === params.sceneId);
      if (!st || !sc) throw new Error('场景不存在');
      sc.anchorImageUrl = img.imageUrl;
      sc.anchorSource = 'generated';
      sc.anchorStatus = 'ready';
      sc.anchorError = undefined;
      sc.qaReview = shouldRunQa
        ? {
            status: 'pending',
            summary: '正在执行场景黄金锚点视觉审片…',
            issues: [],
            checkedAt: now,
            rubricSource: 'video-avatar-stage-qa',
          }
        : undefined;
      sc.updatedAt = now;
      st.updatedAt = now;
      return st;
    }, params.customStorePath);

    if (shouldRunQa) {
      const qaFn = params.qaRunner || runSceneAnchorVisionQa;
      void (async () => {
        try {
          const review = await qaFn({
            anchorImageUrl: img.imageUrl,
            faceLockImageUrl: faceUrl,
            turnaroundImageUrl: turnaroundUrl,
            primarySceneAnchorUrl,
            sceneName: scene.name,
            framingPreset: scene.framingPreset || 'desk-half',
            outfitNote: params.outfitNote,
            visualStyle: stage.visualStyle,
            settings,
          });
          if (params.customStorePath && !fs.existsSync(params.customStorePath)) return;
          mutateStore((s) => {
            const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
            const sc = st?.scenes.find((x) => x.id === params.sceneId);
            if (sc && sc.anchorImageUrl === img.imageUrl) {
              sc.qaReview = review;
              sc.updatedAt = new Date().toISOString();
              if (st) st.updatedAt = sc.updatedAt;
            }
          }, params.customStorePath);
        } catch {
          // 异步审片失败不阻断已展示的原图
        }
      })();
    }

    return updated;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '生成场景锚点图失败';
    mutateStore((s) => {
      const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
      const sc = st?.scenes.find((x) => x.id === params.sceneId);
      if (sc) {
        sc.anchorStatus = 'error';
        sc.anchorError = msg;
        sc.updatedAt = new Date().toISOString();
      }
    }, params.customStorePath);
    throw err;
  }
}

export function addAvatarStageClip(
  stageId: string,
  input: {
    kind: AvatarStageClipKind;
    title?: string;
    commandKey?: string;
    commandLabel?: string;
    sceneId: string;
    targetSceneId?: string;
    durationSec?: number;
    resolution?: VideoResolution;
    synopsis?: string;
    speechScript?: string;
    extraProductImageUrl?: string;
    strictFirstLastFrame?: boolean;
    autoPolishEdges?: boolean;
  },
  customStorePath?: string
): AvatarStageEntity | null {
  return mutateStore((store) => {
    const stage = (store.avatarStages || []).find((s) => s.id === stageId);
    if (!stage) return null;
    const startScene = stage.scenes.find((sc) => sc.id === input.sceneId);
    if (!startScene) throw new Error('起始场景不存在');
    if (input.kind === 'scene_transition') {
      const endScene = stage.scenes.find((sc) => sc.id === input.targetSceneId);
      if (!endScene || endScene.id === startScene.id) {
        throw new Error('跨场景转场必须选择不同的目标场景');
      }
    }
    const now = new Date().toISOString();
    const id = `aclip-${crypto.randomUUID().slice(0, 8)}`;
    const defaultDur =
      input.kind === 'idle_loop'
        ? 8
        : input.kind === 'talking_script'
          ? 15
          : input.kind === 'scene_transition'
            ? 7
            : 6;
    const rawKey =
      (input.commandKey || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_') ||
      `${input.kind}_${id.slice(-4)}`;

    const clip: AvatarStageClip = {
      id,
      kind: input.kind,
      title: (input.title || '').trim() || `${startScene.name} · 新指令片段`,
      commandKey: rawKey,
      commandLabel: (input.commandLabel || input.title || '自定义指令').trim().slice(0, 32),
      sceneId: input.sceneId,
      targetSceneId: input.kind === 'scene_transition' ? input.targetSceneId : undefined,
      durationSec: Math.max(4, Math.min(30, Math.round(input.durationSec || defaultDur))),
      resolution: input.resolution || stage.resolution,
      synopsis: (input.synopsis || '').trim(),
      speechScript: input.speechScript?.trim() || undefined,
      extraProductImageUrl: input.extraProductImageUrl?.trim() || undefined,
      strictFirstLastFrame: input.strictFirstLastFrame !== false,
      autoPolishEdges: input.autoPolishEdges !== false,
      storyBeats: [],
      directorSummary: '',
      enginePrompt: '',
      generationStatus: 'idle',
      createdAt: now,
      updatedAt: now,
    };
    stage.clips.push(clip);
    stage.updatedAt = now;
    return stage;
  }, customStorePath);
}

export function updateAvatarStageClip(
  stageId: string,
  clipId: string,
  patch: Partial<{
    title: string;
    commandKey: string;
    commandLabel: string;
    sceneId: string;
    targetSceneId: string;
    durationSec: number;
    resolution: VideoResolution;
    synopsis: string;
    speechScript: string;
    extraProductImageUrl: string | null;
    strictFirstLastFrame: boolean;
    autoPolishEdges: boolean;
  }>,
  customStorePath?: string
): AvatarStageEntity | null {
  return mutateStore((store) => {
    const stage = (store.avatarStages || []).find((s) => s.id === stageId);
    if (!stage) return null;
    const clip = stage.clips.find((c) => c.id === clipId);
    if (!clip) return null;

    if (typeof patch.title === 'string' && patch.title.trim()) clip.title = patch.title.trim().slice(0, 80);
    if (typeof patch.commandKey === 'string' && patch.commandKey.trim()) {
      clip.commandKey = patch.commandKey.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40);
    }
    if (typeof patch.commandLabel === 'string' && patch.commandLabel.trim()) {
      clip.commandLabel = patch.commandLabel.trim().slice(0, 32);
    }
    if (patch.sceneId && stage.scenes.some((sc) => sc.id === patch.sceneId)) {
      clip.sceneId = patch.sceneId;
    }
    if (
      clip.kind === 'scene_transition' &&
      patch.targetSceneId &&
      stage.scenes.some((sc) => sc.id === patch.targetSceneId)
    ) {
      clip.targetSceneId = patch.targetSceneId;
    }
    if (typeof patch.durationSec === 'number' && Number.isFinite(patch.durationSec)) {
      clip.durationSec = Math.max(4, Math.min(30, Math.round(patch.durationSec)));
    }
    if (patch.resolution) clip.resolution = patch.resolution;
    if (typeof patch.synopsis === 'string') clip.synopsis = patch.synopsis.trim();
    if (typeof patch.speechScript === 'string') {
      clip.speechScript = patch.speechScript.trim() || undefined;
    }
    if (patch.extraProductImageUrl === null) {
      clip.extraProductImageUrl = undefined;
    } else if (typeof patch.extraProductImageUrl === 'string') {
      clip.extraProductImageUrl = patch.extraProductImageUrl.trim() || undefined;
    }
    if (typeof patch.strictFirstLastFrame === 'boolean') {
      clip.strictFirstLastFrame = patch.strictFirstLastFrame;
    }
    if (typeof patch.autoPolishEdges === 'boolean') {
      clip.autoPolishEdges = patch.autoPolishEdges;
    }

    clip.updatedAt = new Date().toISOString();
    stage.updatedAt = clip.updatedAt;
    return stage;
  }, customStorePath);
}

export function deleteAvatarStageClip(
  stageId: string,
  clipId: string,
  customStorePath?: string
): AvatarStageEntity | null {
  return mutateStore((store) => {
    const stage = (store.avatarStages || []).find((s) => s.id === stageId);
    if (!stage) return null;
    stage.clips = stage.clips.filter((c) => c.id !== clipId);
    stage.updatedAt = new Date().toISOString();
    return stage;
  }, customStorePath);
}

export const MAX_STAGE_CLIP_CANDIDATES = 8;

export function selectAvatarStageClipCandidate(
  stageId: string,
  clipId: string,
  candidateId: string,
  customStorePath?: string
): AvatarStageEntity | null {
  return mutateStore((store) => {
    const stage = (store.avatarStages || []).find((s) => s.id === stageId);
    if (!stage) return null;
    const clip = stage.clips.find((c) => c.id === clipId);
    if (!clip || !Array.isArray(clip.candidates)) return null;
    const cand = clip.candidates.find((x) => x.id === candidateId);
    if (!cand) return null;
    clip.selectedCandidateId = cand.id;
    clip.videoUrl = cand.videoUrl;
    clip.coverImageUrl = cand.coverImageUrl;
    clip.durationSec = cand.durationSec || clip.durationSec;
    clip.resolution = cand.resolution || clip.resolution;
    clip.seamReport = cand.seamReport;
    clip.qaReview = cand.qaReview;
    clip.generationStatus = 'ready';
    clip.generationError = undefined;
    clip.updatedAt = new Date().toISOString();
    stage.updatedAt = clip.updatedAt;
    return stage;
  }, customStorePath);
}

function buildVirtualVideoClipForStage(
  stage: AvatarStageEntity,
  clip: AvatarStageClip,
  startScene: AvatarStageScene,
  endScene: AvatarStageScene,
  persona?: PersonaEntity
): VideoClipEntity {
  const slots: VideoReferenceSlot[] = [];
  if (startScene.anchorImageUrl) {
    slots.push({
      id: 'anchor-start',
      name: `${startScene.name} · 黄金基准帧`,
      imageUrl: startScene.anchorImageUrl,
      source: 'tail_frame',
      personaId: stage.personaId,
      personaName: stage.personaName,
      roleHint:
        startScene.id === endScene.id
          ? '首尾帧双锁黄金基准帧（姿态/机位/光影必须起于此图并回归此图）'
          : '起始场景黄金基准帧（首帧锁定）',
    });
  }
  if (endScene.id !== startScene.id && endScene.anchorImageUrl) {
    slots.push({
      id: 'anchor-end',
      name: `${endScene.name} · 目标基准帧`,
      imageUrl: endScene.anchorImageUrl,
      source: 'upload',
      personaId: stage.personaId,
      personaName: stage.personaName,
      roleHint: '目标场景黄金基准帧（尾帧精准落点）',
    });
  }
  if (clip.extraProductImageUrl) {
    slots.push({
      id: 'product-ref',
      name: '带货商品实拍参考图',
      imageUrl: clip.extraProductImageUrl,
      source: 'upload',
      roleHint: '主播拿取并展示的真实带货商品外观材质',
    });
  } else if (slots.length === 0 && persona) {
    const faceUrl = getPersonaFaceImageUrl(persona);
    if (faceUrl) {
      slots.push({
        id: 'persona-face',
        name: `${persona.name} · 锁脸照`,
        imageUrl: faceUrl,
        source: 'persona_face',
        personaId: persona.id,
        personaName: persona.name,
      });
    }
  }

  return {
    id: clip.id,
    title: clip.title,
    synopsis: clip.synopsis,
    primaryPersonaId: stage.personaId,
    referencedPersonaIds: [stage.personaId],
    visualStyle: stage.visualStyle,
    aspectRatio: stage.aspectRatio,
    durationSec: clip.durationSec,
    resolution: clip.resolution,
    referenceSlots: slots,
    storyBeats: clip.storyBeats,
    directorSummary: clip.directorSummary,
    enginePrompt: clip.enginePrompt,
    candidates: [],
    generationStatus: clip.generationStatus === 'queued' ? 'planning' : clip.generationStatus,
    directorMessages: [],
    createdAt: clip.createdAt,
    updatedAt: clip.updatedAt,
  };
}

export async function planAvatarStageClip(params: {
  stageId: string;
  clipId: string;
  instruction?: string;
  useQaSuggestion?: boolean;
  settings?: ProviderSettings;
  customStorePath?: string;
}): Promise<AvatarStageEntity> {
  const settings = params.settings || getEffectiveSettings();
  const store = loadStore(params.customStorePath);
  const stage = (store.avatarStages || []).find((s) => s.id === params.stageId);
  if (!stage) throw new Error('主播台不存在');
  const clip = stage.clips.find((c) => c.id === params.clipId);
  if (!clip) throw new Error('动作片段不存在');
  const startScene = stage.scenes.find((sc) => sc.id === clip.sceneId);
  if (!startScene) throw new Error('起始场景不存在');
  const endScene =
    clip.kind === 'scene_transition' && clip.targetSceneId
      ? stage.scenes.find((sc) => sc.id === clip.targetSceneId) || startScene
      : startScene;
  const persona = store.personas.find((p) => p.id === stage.personaId);

  const effectiveInstruction =
    (params.instruction || '').trim() ||
    (params.useQaSuggestion ? clip.qaReview?.suggestedFixPrompt?.trim() : '') ||
    clip.synopsis ||
    `请为「${clip.commandLabel}」编写无跳帧、真人感极强的视频拍摄脚本。`;

  mutateStore((s) => {
    const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
    const target = st?.clips.find((x) => x.id === params.clipId);
    if (target) {
      target.generationStatus = 'planning';
      target.generationProgressStage = '正在 AI 编排镜头与口播分镜…';
      target.generationError = undefined;
    }
  }, params.customStorePath);

  try {
    const virtualClip = buildVirtualVideoClipForStage(
      stage,
      clip,
      startScene,
      endScene,
      persona
    );

    const planned = await runVideoDirectorAgent({
      clip: virtualClip,
      referencedPersonas: persona ? [persona] : [],
      directorInstruction: effectiveInstruction,
      settings,
      avatarStageContext: {
        clipKind: clip.kind,
        sceneName: startScene.name,
        sceneAtmosphere: startScene.description,
        framingPreset: startScene.framingPreset || 'desk-half',
        targetSceneName: endScene.id !== startScene.id ? endScene.name : undefined,
        targetSceneAtmosphere: endScene.id !== startScene.id ? endScene.description : undefined,
        targetFramingPreset:
          endScene.id !== startScene.id ? endScene.framingPreset || 'desk-half' : undefined,
        commandLabel: clip.commandLabel,
        speechScript: clip.speechScript,
        voiceDescriptor: stage.voiceDescriptor,
        strictFirstLastFrame: clip.strictFirstLastFrame && !clip.extraProductImageUrl,
      },
    });

    const contentSig = computeSkillAndOverlayContentSignature(planned.skillIdUsed, {
      stage: 'video',
      scopes: ['generation', 'avatar-stage'],
      stylePresetId: stage.visualStyle?.presetId,
    });

    return mutateStore((s) => {
      const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
      const target = st?.clips.find((x) => x.id === params.clipId);
      if (!st || !target) throw new Error('动作片段不存在');
      target.directorSummary = planned.directorSummary;
      target.storyBeats = planned.storyBeats;
      target.enginePrompt = planned.enginePrompt;
      target.skillIdUsed = planned.skillIdUsed;
      target.enginePromptHashSignature = contentSig;
      target.generationStatus = target.videoUrl ? 'ready' : 'idle';
      target.generationError = undefined;
      target.updatedAt = new Date().toISOString();
      st.updatedAt = target.updatedAt;
      return st;
    }, params.customStorePath);
  } catch (err) {
    const msg = err instanceof Error ? err.message : '主播导演剧本策划失败';
    mutateStore((s) => {
      const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
      const target = st?.clips.find((x) => x.id === params.clipId);
      if (target) {
        target.generationStatus = target.videoUrl ? 'ready' : 'error';
        target.generationError = msg;
        target.updatedAt = new Date().toISOString();
      }
    }, params.customStorePath);
    throw err;
  }
}

export interface StageVideoRenderRunner {
  render: (req: VideoGenerationRequest) => Promise<VideoGenerationResult>;
}

const activeStageRenderJobs = new Set<string>();
const ORPHAN_RECOVERY_ERROR_MSG =
  '服务重启中断了上次渲染，已自动恢复并退还积分，可重新生成';

export interface OrphanStageRecoveryResult {
  recoveredClips: number;
  refundedCredits: number;
  recoveredScenes: number;
}

/**
 * 服务启动或手动巡检时恢复因进程重启遗留的孤儿 generating 任务，并自动退还记录的积分。
 */
export function recoverOrphanAvatarStageJobs(
  customStorePath?: string,
  billing?: BillingService
): OrphanStageRecoveryResult {
  const effectiveBilling = billing || billingService;
  const result: OrphanStageRecoveryResult = {
    recoveredClips: 0,
    refundedCredits: 0,
    recoveredScenes: 0,
  };
  const refunds: Array<{ userId: string; credits: number; title: string }> = [];

  mutateStore((store) => {
    const stages = store.avatarStages || [];
    if (stages.length === 0) return;
    const now = new Date().toISOString();

    for (const stage of stages) {
      let stageTouched = false;

      for (const scene of stage.scenes || []) {
        if (scene.anchorStatus === 'generating') {
          scene.anchorStatus = scene.anchorImageUrl ? 'ready' : 'idle';
          if (!scene.anchorImageUrl) {
            scene.anchorError = '服务重启中断了上次锚点生成，可重新生成';
          }
          scene.updatedAt = now;
          result.recoveredScenes += 1;
          stageTouched = true;
        }
      }

      for (const clip of stage.clips || []) {
        const jobKey = `${stage.id}:${clip.id}`;
        if (clip.generationStatus === 'queued' && !activeStageRenderJobs.has(jobKey)) {
          clip.generationStatus = clip.videoUrl ? 'ready' : 'idle';
          clip.generationProgressStage = undefined;
          clip.updatedAt = now;
          result.recoveredClips += 1;
          stageTouched = true;
          continue;
        }
        if (clip.generationStatus === 'generating' && !activeStageRenderJobs.has(jobKey)) {
          if (
            clip.pendingJobUserId &&
            typeof clip.pendingJobCredits === 'number' &&
            clip.pendingJobCredits > 0
          ) {
            refunds.push({
              userId: clip.pendingJobUserId,
              credits: clip.pendingJobCredits,
              title: clip.title,
            });
          }
          clip.pendingJobUserId = undefined;
          clip.pendingJobCredits = undefined;
          clip.generationProgressStage = undefined;
          clip.generationStatus = clip.videoUrl ? 'ready' : 'error';
          clip.generationError = ORPHAN_RECOVERY_ERROR_MSG;
          clip.updatedAt = now;
          result.recoveredClips += 1;
          stageTouched = true;
        }
      }

      if (stageTouched) {
        stage.updatedAt = now;
      }
    }
  }, customStorePath);

  for (const r of refunds) {
    effectiveBilling.refundCredit(
      r.userId,
      r.credits,
      `服务重启中断自动退费（${r.title}）`
    );
    result.refundedCredits += r.credits;
  }

  return result;
}

export async function startAvatarStageClipGeneration(params: {
  stageId: string;
  clipId: string;
  userId: string;
  settings?: ProviderSettings;
  customStorePath?: string;
  billing?: BillingService;
  renderer?: StageVideoRenderRunner;
  qaRunner?: typeof runStageClipVisionQa;
  awaitCompletion?: boolean;
}): Promise<{
  stage: AvatarStageEntity;
  creditsCost: number;
  creditsBalanceAfter: number;
}> {
  const billing = params.billing || billingService;
  const settings = params.settings || getEffectiveSettings();
  let stage = getAvatarStageById(params.stageId, params.customStorePath);
  if (!stage) throw new Error('主播台不存在');
  let clip = stage.clips.find((c) => c.id === params.clipId);
  if (!clip) throw new Error('动作片段不存在');

  const jobKey = `${stage.id}:${clip.id}`;
  if (activeStageRenderJobs.has(jobKey) || clip.generationStatus === 'generating') {
    throw new Error('该主播动作片段正在生成中，请稍候');
  }

  const startScene = stage.scenes.find((sc) => sc.id === clip!.sceneId);
  const endScene =
    clip.kind === 'scene_transition' && clip.targetSceneId
      ? stage.scenes.find((sc) => sc.id === clip!.targetSceneId)
      : startScene;

  if (!startScene?.anchorImageUrl) {
    throw new Error(`请先为起始场景「${startScene?.name || '场景'}」生成或上传黄金基准帧`);
  }
  if (clip.kind === 'scene_transition' && !endScene?.anchorImageUrl) {
    throw new Error(`请先为目标场景「${endScene?.name || '目标场景'}」生成或上传黄金基准帧`);
  }

  const expectedSkillId = resolveActiveVideoSkillId(settings);
  const currentSig = computeSkillAndOverlayContentSignature(expectedSkillId, {
    stage: 'video',
    scopes: ['generation', 'avatar-stage'],
    stylePresetId: stage.visualStyle?.presetId,
  });

  if (!clip.enginePrompt.trim() || clip.enginePromptHashSignature !== currentSig) {
    stage = await planAvatarStageClip({
      stageId: stage.id,
      clipId: clip.id,
      settings,
      customStorePath: params.customStorePath,
    });
    clip = stage.clips.find((c) => c.id === params.clipId)!;
  }

  const creditsCost = getVideoGenerationCreditCostForDuration(clip.resolution, clip.durationSec);
  const debit = billing.consumeCredit(
    params.userId,
    creditsCost,
    `主播台生成（${clip.title} · ${clip.resolution.toUpperCase()} · ${clip.durationSec}s）`
  );
  if (!debit.ok) {
    const err = new Error('QUOTA_EXCEEDED');
    (err as Error & { code?: string; requiredCredits?: number }).code = 'QUOTA_EXCEEDED';
    (err as Error & { requiredCredits?: number }).requiredCredits = creditsCost;
    throw err;
  }

  activeStageRenderJobs.add(jobKey);
  const markedStage = mutateStore((s) => {
    const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
    const target = st?.clips.find((x) => x.id === params.clipId);
    if (!st || !target) throw new Error('动作片段不存在');
    target.generationStatus = 'generating';
    target.generationProgressStage = '正在锁定首尾黄金基准帧并提交渲染…';
    target.generationError = undefined;
    target.pendingJobUserId = params.userId;
    target.pendingJobCredits = creditsCost;
    target.updatedAt = new Date().toISOString();
    st.updatedAt = target.updatedAt;
    return st;
  }, params.customStorePath);

  const runTask = async () => {
    try {
      const liveStage = getAvatarStageById(params.stageId, params.customStorePath);
      const liveClip = liveStage?.clips.find((c) => c.id === params.clipId);
      if (!liveStage || !liveClip) throw new Error('片段已被删除');

      const sScene = liveStage.scenes.find((sc) => sc.id === liveClip.sceneId);
      const eScene =
        liveClip.kind === 'scene_transition' && liveClip.targetSceneId
          ? liveStage.scenes.find((sc) => sc.id === liveClip.targetSceneId) || sScene
          : sScene;

      const firstAnchor = sScene?.anchorImageUrl;
      const lastAnchor = eScene?.anchorImageUrl || firstAnchor;
      const hasProductRef = Boolean(liveClip.extraProductImageUrl);
      const refUrls: string[] = [];
      if (hasProductRef && liveClip.extraProductImageUrl) {
        if (firstAnchor) refUrls.push(firstAnchor);
        refUrls.push(liveClip.extraProductImageUrl);
        if (lastAnchor && lastAnchor !== firstAnchor) refUrls.push(lastAnchor);
      }

      const renderFn = params.renderer?.render || generateVideoWithProvider;
      const rendered = await renderFn({
        prompt: liveClip.enginePrompt,
        aspectRatio: liveStage.aspectRatio,
        durationSec: liveClip.durationSec,
        resolution: liveClip.resolution,
        firstFrameUrl: firstAnchor,
        lastFrameUrl: liveClip.strictFirstLastFrame ? lastAnchor : undefined,
        strictFirstLastFrame: liveClip.strictFirstLastFrame && !hasProductRef,
        referenceImageUrls: refUrls,
        settings,
        onProgress: (stageText) => {
          mutateStore((s) => {
            const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
            const t = st?.clips.find((x) => x.id === params.clipId);
            if (t && t.generationStatus === 'generating') {
              t.generationProgressStage = stageText;
              t.updatedAt = new Date().toISOString();
            }
          }, params.customStorePath);
        },
      });

      let finalVideoUrl = rendered.videoUrl;
      let finalDuration = rendered.durationSecUsed;

      // 开启首尾锚点微校准 + 音频响度均衡与防爆音处理
      if (liveClip.autoPolishEdges && finalVideoUrl.startsWith('/media/')) {
        mutateStore((s) => {
          const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
          const t = st?.clips.find((x) => x.id === params.clipId);
          if (t) t.generationProgressStage = '正在执行首尾锚点零跳帧校准与音频响度均衡…';
        }, params.customStorePath);
        try {
          const polished = await polishSeamlessVideoClip({
            videoUrl: finalVideoUrl,
            snapStartToAnchorUrl: firstAnchor,
            snapEndToAnchorUrl: liveClip.strictFirstLastFrame ? lastAnchor : undefined,
            blendSec: 0.16,
          });
          finalVideoUrl = polished.videoUrl;
          finalDuration = Number(polished.durationSec.toFixed(2));
        } catch {
          // 保留原视频
        }
      }

      const seamReport = await analyzeClipSeamQuality({
        videoUrl: finalVideoUrl,
        expectedStartAnchorUrl: firstAnchor,
        expectedEndAnchorUrl: liveClip.strictFirstLastFrame ? lastAnchor : undefined,
      });

      let coverImageUrl = firstAnchor;
      try {
        const frame = await extractVideoFrameToMedia({ videoUrl: finalVideoUrl, mode: 'first' });
        coverImageUrl = frame.imageUrl;
      } catch {
        // fallback to anchor image
      }

      const now = new Date().toISOString();
      const shouldRunQa = Boolean(
        settings.enableVisionQa && (!params.renderer || params.qaRunner)
      );
      const pendingQaReview: VisionQaReview | undefined = shouldRunQa
        ? {
            status: 'pending',
            summary: '正在对成片首/中/尾三帧执行异步视觉审片…',
            issues: [],
            checkedAt: now,
            rubricSource: 'video-avatar-stage-qa',
          }
        : undefined;

      const finalDurRounded = Math.max(2, Math.round(finalDuration || liveClip.durationSec));
      const candidate: AvatarStageClipCandidate = {
        id: `scand-${crypto.randomUUID().slice(0, 8)}`,
        videoUrl: finalVideoUrl,
        coverImageUrl,
        durationSec: finalDurRounded,
        resolution: liveClip.resolution,
        seamReport,
        qaReview: pendingQaReview,
        createdAt: now,
        isDemo: false,
      };

      mutateStore((s) => {
        const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
        const t = st?.clips.find((x) => x.id === params.clipId);
        if (!st || !t) return;
        if (!Array.isArray(t.candidates)) t.candidates = [];
        t.candidates.unshift(candidate);
        if (t.candidates.length > MAX_STAGE_CLIP_CANDIDATES) {
          t.candidates = t.candidates.slice(0, MAX_STAGE_CLIP_CANDIDATES);
        }
        t.selectedCandidateId = candidate.id;
        t.videoUrl = finalVideoUrl;
        t.coverImageUrl = coverImageUrl;
        t.durationSec = finalDurRounded;
        t.seamReport = seamReport;
        t.qaReview = pendingQaReview;
        t.pendingJobUserId = undefined;
        t.pendingJobCredits = undefined;
        t.generationStatus = 'ready';
        t.generationProgressStage = undefined;
        t.generationError = undefined;
        t.updatedAt = now;
        st.updatedAt = now;
      }, params.customStorePath);

      if (shouldRunQa) {
        const qaFn = params.qaRunner || runStageClipVisionQa;
        void (async () => {
          try {
            const review = await qaFn({
              videoUrl: finalVideoUrl,
              clipKind: liveClip.kind,
              clipTitle: liveClip.title,
              expectedStartAnchorUrl: firstAnchor,
              expectedEndAnchorUrl: liveClip.strictFirstLastFrame ? lastAnchor : undefined,
              visualStyle: liveStage.visualStyle,
              settings,
            });
            if (params.customStorePath && !fs.existsSync(params.customStorePath)) return;
            mutateStore((s) => {
              const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
              const t = st?.clips.find((x) => x.id === params.clipId);
              if (!st || !t) return;
              const cand = (t.candidates || []).find((x) => x.id === candidate.id);
              if (cand) cand.qaReview = review;
              if (t.selectedCandidateId === candidate.id) {
                t.qaReview = review;
              }
              t.updatedAt = new Date().toISOString();
              st.updatedAt = t.updatedAt;
            }, params.customStorePath);
          } catch {
            // 异步审片失败不阻断成片展示
          }
        })();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '主播片段生成失败';
      billing.refundCredit(params.userId, creditsCost, `主播片段生成失败（${clip!.title}）`);
      mutateStore((s) => {
        const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
        const t = st?.clips.find((x) => x.id === params.clipId);
        if (!st || !t) return;
        t.pendingJobUserId = undefined;
        t.pendingJobCredits = undefined;
        t.generationStatus = t.videoUrl ? 'ready' : 'error';
        t.generationProgressStage = undefined;
        t.generationError = msg;
        t.updatedAt = new Date().toISOString();
        st.updatedAt = t.updatedAt;
      }, params.customStorePath);
    } finally {
      activeStageRenderJobs.delete(jobKey);
    }
  };

  if (params.awaitCompletion) {
    await runTask();
    const latest = getAvatarStageById(params.stageId, params.customStorePath) || markedStage;
    return {
      stage: latest,
      creditsCost,
      creditsBalanceAfter: billing.getOrDefaultUser(params.userId).creditsRemaining,
    };
  }

  void runTask();
  return {
    stage: markedStage,
    creditsCost,
    creditsBalanceAfter: debit.balanceAfter,
  };
}

export async function ensureDemoAnchorsForStage(
  stageId: string,
  customStorePath?: string
): Promise<AvatarStageEntity> {
  const initialStage = getAvatarStageById(stageId, customStorePath);
  if (!initialStage) throw new Error('主播台不存在');
  const primaryAnchor = initialStage.scenes.find((sc) => sc.anchorImageUrl)?.anchorImageUrl;
  if (!primaryAnchor) {
    throw new Error('请先为主场景设置或上传一张黄金基准帧');
  }
  let latestStage: AvatarStageEntity = initialStage;
  for (let i = 0; i < initialStage.scenes.length; i++) {
    const sc = initialStage.scenes[i]!;
    if (!sc.anchorImageUrl) {
      const derivedUrl = await synthesizeVariantDemoAnchor({
        baseAnchorUrl: primaryAnchor,
        variantIndex: i,
      });
      const updated = updateAvatarStageScene(
        latestStage.id,
        sc.id,
        { anchorImageUrl: derivedUrl },
        customStorePath
      );
      if (updated) latestStage = updated;
    }
  }
  return latestStage;
}

/**
 * 本地快速合成零跳帧预演片段（不扣积分，用于立刻验证双轨播放器、指令切播与跨场景无缝过渡）。
 */
export async function synthesizeDemoClipForStage(params: {
  stageId: string;
  clipId: string;
  customStorePath?: string;
}): Promise<AvatarStageEntity> {
  const stage = getAvatarStageById(params.stageId, params.customStorePath);
  if (!stage) throw new Error('主播台不存在');
  const clip = stage.clips.find((c) => c.id === params.clipId);
  if (!clip) throw new Error('动作片段不存在');

  const startScene = stage.scenes.find((sc) => sc.id === clip.sceneId);
  const endScene =
    clip.kind === 'scene_transition' && clip.targetSceneId
      ? stage.scenes.find((sc) => sc.id === clip.targetSceneId) || startScene
      : startScene;

  const fallbackAnchor = stage.scenes.find((sc) => sc.anchorImageUrl)?.anchorImageUrl;
  const startUrl = startScene?.anchorImageUrl || fallbackAnchor;
  const endUrl = endScene?.anchorImageUrl || startUrl;

  if (!startUrl || !endUrl) {
    throw new Error('请先为场景设置或生成黄金基准帧后再合成预演片段');
  }

  const previewDur = Math.min(clip.durationSec, clip.kind === 'talking_script' ? 6 : 5);
  const syn = await synthesizeSeamlessPreviewClip({
    startAnchorUrl: startUrl,
    endAnchorUrl: endUrl,
    kind: clip.kind,
    durationSec: previewDur,
    aspectRatio: stage.aspectRatio,
  });

  const seamReport = await analyzeClipSeamQuality({
    videoUrl: syn.videoUrl,
    expectedStartAnchorUrl: startUrl,
    expectedEndAnchorUrl: endUrl,
  });

  return mutateStore((s) => {
    const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
    const t = st?.clips.find((x) => x.id === params.clipId);
    if (!st || !t) throw new Error('动作片段不存在');
    const now = new Date().toISOString();
    const candidate: AvatarStageClipCandidate = {
      id: `scand-${crypto.randomUUID().slice(0, 8)}`,
      videoUrl: syn.videoUrl,
      coverImageUrl: syn.coverImageUrl,
      durationSec: Math.max(2, Math.round(syn.durationSec || previewDur)),
      resolution: t.resolution,
      seamReport,
      createdAt: now,
      isDemo: true,
    };
    if (!Array.isArray(t.candidates)) t.candidates = [];
    t.candidates.unshift(candidate);
    if (t.candidates.length > MAX_STAGE_CLIP_CANDIDATES) {
      t.candidates = t.candidates.slice(0, MAX_STAGE_CLIP_CANDIDATES);
    }
    t.selectedCandidateId = candidate.id;
    t.videoUrl = syn.videoUrl;
    t.coverImageUrl = syn.coverImageUrl;
    t.seamReport = seamReport;
    t.qaReview = undefined;
    t.generationStatus = 'ready';
    t.generationProgressStage = undefined;
    t.generationError = undefined;
    t.updatedAt = now;
    st.updatedAt = now;
    return st;
  }, params.customStorePath);
}

/**
 * 多场景状态机无缝寻路（BFS）：
 * 给定当前场景与目标指令/目标场景，自动计算需要串联的 [跨场景桥接转场...] + [目标动作] + [最终落地场景]。
 */
export interface SeamlessPlaybackPlan {
  steps: AvatarStageClip[];
  finalSceneId: string;
  usedBridgeCount: number;
  missingBridge: boolean;
  reason?: string;
}

export function findSceneTransitionPath(
  stage: AvatarStageEntity,
  fromSceneId: string,
  toSceneId: string,
  requireReadyVideo = true
): AvatarStageClip[] | null {
  if (fromSceneId === toSceneId) return [];
  const transitions = stage.clips.filter(
    (c) =>
      c.kind === 'scene_transition' &&
      c.targetSceneId &&
      (!requireReadyVideo || Boolean(c.videoUrl))
  );

  const visited = new Set<string>([fromSceneId]);
  const queue: Array<{ sceneId: string; path: AvatarStageClip[] }> = [
    { sceneId: fromSceneId, path: [] },
  ];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const edge of transitions) {
      if (edge.sceneId !== cur.sceneId || !edge.targetSceneId) continue;
      if (visited.has(edge.targetSceneId)) continue;
      const nextPath = [...cur.path, edge];
      if (edge.targetSceneId === toSceneId) {
        return nextPath;
      }
      visited.add(edge.targetSceneId);
      queue.push({ sceneId: edge.targetSceneId, path: nextPath });
    }
  }
  return null;
}

export function resolveSeamlessPlaybackPlan(params: {
  stage: AvatarStageEntity;
  currentSceneId: string;
  clipId?: string;
  commandKey?: string;
  targetSceneId?: string;
  requireReadyVideo?: boolean;
}): SeamlessPlaybackPlan {
  const { stage, currentSceneId } = params;
  const requireReady = params.requireReadyVideo !== false;
  const readyClips = stage.clips.filter((c) => !requireReady || Boolean(c.videoUrl));

  // 1) 若指定切换目标场景
  if (params.targetSceneId && !params.clipId && !params.commandKey) {
    if (params.targetSceneId === currentSceneId) {
      return {
        steps: [],
        finalSceneId: currentSceneId,
        usedBridgeCount: 0,
        missingBridge: false,
        reason: 'already-in-scene',
      };
    }
    const bridgePath = findSceneTransitionPath(
      stage,
      currentSceneId,
      params.targetSceneId,
      requireReady
    );
    if (bridgePath) {
      return {
        steps: bridgePath,
        finalSceneId: params.targetSceneId,
        usedBridgeCount: bridgePath.length,
        missingBridge: false,
      };
    }
    return {
      steps: [],
      finalSceneId: params.targetSceneId,
      usedBridgeCount: 0,
      missingBridge: true,
      reason: 'no-bridge-video',
    };
  }

  // 2) 查找目标指令片段
  let targetClip: AvatarStageClip | undefined;
  if (params.clipId) {
    targetClip = readyClips.find((c) => c.id === params.clipId);
  } else if (params.commandKey) {
    // 优先匹配当前场景下同 commandKey，其次全局匹配
    targetClip =
      readyClips.find(
        (c) => c.sceneId === currentSceneId && c.commandKey === params.commandKey
      ) || readyClips.find((c) => c.commandKey === params.commandKey);
  }

  if (!targetClip) {
    return {
      steps: [],
      finalSceneId: currentSceneId,
      usedBridgeCount: 0,
      missingBridge: false,
      reason: 'clip-not-found-or-not-ready',
    };
  }

  const finalSceneId =
    targetClip.kind === 'scene_transition' && targetClip.targetSceneId
      ? targetClip.targetSceneId
      : targetClip.sceneId;

  if (targetClip.sceneId === currentSceneId) {
    return {
      steps: [targetClip],
      finalSceneId,
      usedBridgeCount: targetClip.kind === 'scene_transition' ? 1 : 0,
      missingBridge: false,
    };
  }

  // 目标动作位于另一个场景：先通过桥接转场丝滑走过去，再执行目标动作
  const bridgePath = findSceneTransitionPath(
    stage,
    currentSceneId,
    targetClip.sceneId,
    requireReady
  );
  if (bridgePath) {
    return {
      steps: [...bridgePath, targetClip],
      finalSceneId,
      usedBridgeCount: bridgePath.length + (targetClip.kind === 'scene_transition' ? 1 : 0),
      missingBridge: false,
    };
  }

  return {
    steps: [targetClip],
    finalSceneId,
    usedBridgeCount: 0,
    missingBridge: true,
    reason: 'cross-scene-without-bridge',
  };
}

/**
 * 离线节目单导出：自动在跨场景片段之间插入桥接转场视频，并通过 ffmpeg 拼接为单条无缝 MP4。
 */
export async function exportAvatarStageSequence(params: {
  stageId: string;
  clipIds: string[];
  title?: string;
  transitionMode?: 'direct' | 'micro-blend';
  autoInsertBridges?: boolean;
  customStorePath?: string;
}): Promise<{ stage: AvatarStageEntity; exportItem: AvatarStageExportItem }> {
  const stage = getAvatarStageById(params.stageId, params.customStorePath);
  if (!stage) throw new Error('主播台不存在');

  const resolvedClips: AvatarStageClip[] = [];
  let cursorSceneId: string | null = null;

  for (const cid of params.clipIds) {
    const clip = stage.clips.find((c) => c.id === cid);
    if (!clip || !clip.videoUrl) continue;

    if (
      params.autoInsertBridges !== false &&
      cursorSceneId &&
      cursorSceneId !== clip.sceneId
    ) {
      const bridges = findSceneTransitionPath(stage, cursorSceneId, clip.sceneId, true);
      if (bridges && bridges.length > 0) {
        resolvedClips.push(...bridges);
      }
    }

    resolvedClips.push(clip);
    cursorSceneId =
      clip.kind === 'scene_transition' && clip.targetSceneId
        ? clip.targetSceneId
        : clip.sceneId;
  }

  if (resolvedClips.length === 0) {
    throw new Error('请至少选择一条已生成视频的片段进行合片导出');
  }

  const mode = params.transitionMode || 'direct';
  const merged = await concatStageClipsToMp4({
    videoUrls: resolvedClips.map((c) => c.videoUrl!),
    aspectRatio: stage.aspectRatio,
    transitionMode: mode,
  });

  const exportItem: AvatarStageExportItem = {
    id: `exp-${crypto.randomUUID().slice(0, 8)}`,
    title:
      (params.title || '').trim() ||
      `${stage.personaName} · 完整无缝合片（${resolvedClips.length}段）`,
    clipIds: resolvedClips.map((c) => c.id),
    videoUrl: merged.videoUrl,
    durationSec: Number(merged.durationSec.toFixed(2)),
    transitionMode: mode,
    createdAt: new Date().toISOString(),
  };

  const updated = mutateStore((s) => {
    const st = (s.avatarStages || []).find((x) => x.id === params.stageId);
    if (!st) throw new Error('主播台不存在');
    if (!Array.isArray(st.exports)) st.exports = [];
    st.exports.unshift(exportItem);
    if (st.exports.length > 20) st.exports = st.exports.slice(0, 20);
    st.updatedAt = new Date().toISOString();
    return st;
  }, params.customStorePath);

  return { stage: updated, exportItem };
}

/**
 * 基于磁盘热插拔动作库（server/skills/stage-templates/*.md）一键向主播台指定场景添加新动作/口播/转场片段。
 */
export function addClipFromStageTemplate(params: {
  stageId: string;
  templateId: string;
  sceneId?: string;
  targetSceneId?: string;
  customTitle?: string;
  customCommandLabel?: string;
  customSynopsis?: string;
  customSpeechScript?: string;
  durationSec?: number;
  extraProductImageUrl?: string;
  customTemplatesDir?: string;
  customStorePath?: string;
}): { stage: AvatarStageEntity; clip: AvatarStageClip } {
  const tpl = getStageActionTemplateById(params.templateId, params.customTemplatesDir);
  if (!tpl) {
    throw new Error(`未找到动作模板：${params.templateId}`);
  }

  let createdClip!: AvatarStageClip;
  const stage = mutateStore((store) => {
    const st = (store.avatarStages || []).find((s) => s.id === params.stageId);
    if (!st) throw new Error('主播台不存在');

    const startScene =
      st.scenes.find((sc) => sc.id === params.sceneId) ||
      st.scenes.find((sc) => sc.id === st.defaultSceneId) ||
      st.scenes[0];
    if (!startScene) throw new Error('当前主播台暂无场景');

    let resolvedTargetSceneId: string | undefined;
    if (tpl.kind === 'scene_transition') {
      const targetScene =
        st.scenes.find((sc) => sc.id === params.targetSceneId && sc.id !== startScene.id) ||
        st.scenes.find((sc) => sc.id !== startScene.id);
      if (!targetScene) {
        throw new Error('跨场景/跨景别转场至少需要 2 个场景节点，请先新建目标场景');
      }
      resolvedTargetSceneId = targetScene.id;
    }

    const existingKeys = new Set(st.clips.map((c) => c.commandKey));
    let cmdKey = tpl.commandKey;
    if (existingKeys.has(cmdKey)) {
      let suffix = 2;
      while (existingKeys.has(`${cmdKey}_${suffix}`)) suffix += 1;
      cmdKey = `${cmdKey}_${suffix}`;
    }

    const now = new Date().toISOString();
    const targetSceneObj = resolvedTargetSceneId
      ? st.scenes.find((sc) => sc.id === resolvedTargetSceneId)
      : undefined;

    const clip: AvatarStageClip = {
      id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
      kind: tpl.kind,
      title:
        params.customTitle?.trim() ||
        (targetSceneObj ? `${tpl.name}（${startScene.name} → ${targetSceneObj.name}）` : `${startScene.name} · ${tpl.name}`),
      commandKey: cmdKey,
      commandLabel: params.customCommandLabel?.trim() || tpl.commandLabel,
      sceneId: startScene.id,
      targetSceneId: resolvedTargetSceneId,
      durationSec: Math.max(
        4,
        Math.min(30, Math.round(params.durationSec || tpl.durationSec))
      ),
      resolution: st.resolution,
      synopsis: params.customSynopsis?.trim() || tpl.synopsis,
      speechScript:
        params.customSpeechScript !== undefined
          ? params.customSpeechScript.trim() || undefined
          : tpl.defaultSpeechScript,
      extraProductImageUrl: params.extraProductImageUrl?.trim() || undefined,
      strictFirstLastFrame: true,
      autoPolishEdges: true,
      storyBeats: [],
      directorSummary: '',
      enginePrompt: '',
      generationStatus: 'idle',
      createdAt: now,
      updatedAt: now,
    };
    st.clips.push(clip);
    st.updatedAt = now;
    createdClip = clip;
    return st;
  }, params.customStorePath);

  return { stage, clip: createdClip };
}

/**
 * 跨人物一键克隆主播台整套复用模板：
 * 完整复刻源主播台的场景拓扑（含景别 framingPreset、场景描述、可选背景参考图）与全部动作/转场蓝图，
 * 自动重映射 sceneId / targetSceneId 并绑定至目标人物锁脸照与声线，新片段保持 idle 状态避免串播旧人物视频。
 */
export function cloneAvatarStageToPersona(params: {
  sourceStageId: string;
  targetPersonaId: string;
  name?: string;
  copyBackgroundRefs?: boolean;
  customStorePath?: string;
}): AvatarStageEntity {
  return mutateStore((store) => {
    if (!Array.isArray(store.avatarStages)) store.avatarStages = [];
    const source = store.avatarStages.find((s) => s.id === params.sourceStageId);
    if (!source) throw new Error('源主播台不存在');
    const targetPersona = store.personas.find((p) => p.id === params.targetPersonaId);
    if (!targetPersona) throw new Error('目标人物资产不存在');

    const now = new Date().toISOString();
    const faceUrl = getPersonaFaceImageUrl(targetPersona);
    const sceneIdMap = new Map<string, string>();
    const copyBg = params.copyBackgroundRefs !== false;

    const clonedScenes: AvatarStageScene[] = source.scenes.map((sc, idx) => {
      const newSceneId = `scn-${crypto.randomUUID().slice(0, 8)}`;
      sceneIdMap.set(sc.id, newSceneId);
      const isPrimary = sc.id === source.defaultSceneId || idx === 0;
      return {
        id: newSceneId,
        name: sc.name,
        description: sc.description,
        framingPreset: sc.framingPreset || 'desk-half',
        backgroundRefUrl: copyBg ? sc.backgroundRefUrl : undefined,
        anchorImageUrl: isPrimary ? faceUrl : undefined,
        anchorSource: isPrimary && faceUrl ? 'persona_face' : undefined,
        anchorStatus: isPrimary && faceUrl ? 'ready' : 'idle',
        createdAt: now,
        updatedAt: now,
      };
    });

    const newDefaultSceneId =
      sceneIdMap.get(source.defaultSceneId) || clonedScenes[0]?.id || '';

    const clonedClips: AvatarStageClip[] = source.clips.map((c) => {
      const mappedSceneId = sceneIdMap.get(c.sceneId) || newDefaultSceneId;
      const mappedTargetId = c.targetSceneId
        ? sceneIdMap.get(c.targetSceneId)
        : undefined;
      return {
        id: `aclip-${crypto.randomUUID().slice(0, 8)}`,
        kind: c.kind,
        title: c.title,
        commandKey: c.commandKey,
        commandLabel: c.commandLabel,
        sceneId: mappedSceneId,
        targetSceneId: mappedTargetId,
        durationSec: c.durationSec,
        resolution: c.resolution,
        synopsis: c.synopsis,
        speechScript: c.speechScript,
        extraProductImageUrl: c.extraProductImageUrl,
        strictFirstLastFrame: c.strictFirstLastFrame,
        autoPolishEdges: c.autoPolishEdges,
        storyBeats: [],
        directorSummary: '',
        enginePrompt: '',
        generationStatus: 'idle',
        createdAt: now,
        updatedAt: now,
      };
    });

    const targetStyle =
      targetPersona.profile.visualStyle || source.visualStyle || {
        category: 'realistic' as const,
        presetId: 'realistic-film',
      };

    const clonedStage: AvatarStageEntity = {
      id: `stage-${crypto.randomUUID().slice(0, 8)}`,
      name:
        params.name?.trim() ||
        `${targetPersona.name} · 复刻主播台（源自 ${source.personaName}）`,
      personaId: targetPersona.id,
      personaName: targetPersona.name,
      voiceDescriptor: deriveDefaultVoiceDescriptor(targetPersona),
      webhookToken: `avs_${crypto.randomBytes(18).toString('base64url')}`,
      aspectRatio: source.aspectRatio,
      resolution: source.resolution,
      visualStyle: targetStyle,
      defaultSceneId: newDefaultSceneId,
      scenes: clonedScenes,
      clips: clonedClips,
      exports: [],
      createdAt: now,
      updatedAt: now,
    };

    store.avatarStages.unshift(clonedStage);
    return clonedStage;
  }, params.customStorePath);
}
