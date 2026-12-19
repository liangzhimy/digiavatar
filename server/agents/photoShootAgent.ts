import crypto from 'node:crypto';
import { Agent, Runner, tool } from '@openai/agents';
import { z } from 'zod';
import sharp from 'sharp';
import type {
  AspectRatio,
  PersonaEntity,
  PersonaVisualStyle,
  PhotoCampaignIdea,
  PhotoCampaignShotDraft,
  PhotoRealismSkillMetadata,
  PhotoReferenceDna,
  PhotoReferenceFusionMode,
  ProviderSettings,
  VisionQaReview,
} from '../types.js';
import {
  createAgentsModelProvider,
  createOpenAiSdkClient,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import { loadImageUrlAsBuffer } from '../providers/imageProvider.js';
import {
  collectPhotoRealismQaRubrics,
  getIpPlatformCardById,
  getPhotoSceneTemplateById,
  getVisualStyleOverlayById,
  resolvePhotoRealismSkill,
  scanDiskOverlays,
  scanIpPlatformCards,
  scanPhotoSceneTemplates,
} from '../skills/skillRegistry.js';
import {
  buildPhotoRealismPromptSection,
  createPhotoRealismShelfTools,
} from './skillShelfTools.js';
import { resolvePersonaIpStrategy } from '../ip/ipStrategy.js';

export interface PhotoShootReferenceSlot {
  index: number;
  kind: 'face_lock' | 'style_ref' | 'outfit_look' | 'product';
  label: string;
  imageUrl: string;
  cropRightFace?: boolean;
}

export function normalizePhotoReferenceFusionMode(
  raw: unknown
): PhotoReferenceFusionMode {
  return raw === 'close_vibe' ? 'close_vibe' : 'original';
}

export interface PhotoShootPlanResult {
  directorSummary: string;
  imagePrompt: string;
  readRealismReferences?: string[];
}

export interface MultiShotPlannedItem {
  id: string;
  shotTitle: string;
  shotType: string;
  sceneDetail: string;
  poseAndMood: string;
  imagePrompt: string;
}

export interface MultiShotPhotoPlanResult {
  seriesTitle: string;
  directorSummary: string;
  shots: MultiShotPlannedItem[];
}

export interface PhotoCampaignPlanOutput {
  batchTheme: string;
  campaigns: PhotoCampaignIdea[];
  trace: {
    loadedOverlays: string[];
    readPlatformCards: string[];
    readSceneRefs: string[];
  };
}

const VALID_PHOTO_RATIOS = new Set<AspectRatio>(['16:9', '3:4', '4:3', '9:16', '1:1']);

function coerceAspectRatio(raw: unknown, fallback: AspectRatio = '9:16'): AspectRatio {
  return typeof raw === 'string' && VALID_PHOTO_RATIOS.has(raw as AspectRatio)
    ? (raw as AspectRatio)
    : fallback;
}

/**
 * 按确定性槽位顺序装配场景写真参考图：
 * - <Picture 1>：人物锁脸母版（最高优先级，仅提供五官骨相与年龄气质）
 * - <Picture 2>（可选）：平台实拍氛围参考图（仅提取真实光线/色温/镜头/空气感，重构全新照片）
 * - <Picture 2/3>（可选）：用户指定的衣橱/造型参考图（仅提供穿搭款式与发色线索）
 * - <Picture 2/3/4>（可选）：用户上传的同框商品/道具图
 */
export function buildPhotoShootReferenceSlots(params: {
  persona: PersonaEntity;
  styleReferenceImageUrl?: string;
  styleReferenceMode?: PhotoReferenceFusionMode;
  outfitVariantId?: string;
  productImageUrl?: string;
  productName?: string;
}): PhotoShootReferenceSlot[] {
  const slots: PhotoShootReferenceSlot[] = [];
  const seenUrls = new Set<string>();

  const faceVariant =
    params.persona.variants.find(
      (v) => v.id === params.persona.faceLockVariantId || v.isFaceLockMaster
    ) || null;
  const faceUrl = (
    faceVariant?.committedImageUrl ||
    faceVariant?.candidates[0]?.imageUrl ||
    params.persona.coverImageUrl ||
    ''
  ).trim();

  if (faceUrl) {
    seenUrls.add(faceUrl);
    slots.push({
      index: slots.length + 1,
      kind: 'face_lock',
      label: `${params.persona.name} 锁脸母版（唯一面部骨相与身份锚点）`,
      imageUrl: faceUrl,
      cropRightFace: Boolean(faceVariant && !faceVariant.isFaceLockMaster),
    });
  }

  const cleanStyleRefUrl = (params.styleReferenceImageUrl || '').trim();
  if (cleanStyleRefUrl && !seenUrls.has(cleanStyleRefUrl)) {
    seenUrls.add(cleanStyleRefUrl);
    const mode = normalizePhotoReferenceFusionMode(params.styleReferenceMode);
    slots.push({
      index: slots.length + 1,
      kind: 'style_ref',
      label:
        mode === 'close_vibe'
          ? '实拍氛围参考图（贴近氛围模式：继承光线方向、镜头质感、色温与构图节奏，主体替换为数字人并微调细节，严禁原图换脸或带入水印）'
          : '实拍氛围参考图（原创重构模式：仅提取真实光线、色温影调、镜头透视与松弛空气感，重新生成新穿搭与新构图，严禁照搬原人物或水印）',
      imageUrl: cleanStyleRefUrl,
    });
  }

  if (params.outfitVariantId) {
    const outfitVar = params.persona.variants.find((v) => v.id === params.outfitVariantId);
    const outfitUrl = (
      outfitVar?.committedImageUrl ||
      outfitVar?.candidates[0]?.imageUrl ||
      ''
    ).trim();
    if (outfitUrl && !seenUrls.has(outfitUrl)) {
      seenUrls.add(outfitUrl);
      slots.push({
        index: slots.length + 1,
        kind: 'outfit_look',
        label: `穿搭造型参考（${outfitVar?.variantLabel || '衣橱造型'}，仅取服装与发色，不取影棚底色与分栏）`,
        imageUrl: outfitUrl,
      });
    }
  }

  const cleanProductUrl = (params.productImageUrl || '').trim();
  if (cleanProductUrl && !seenUrls.has(cleanProductUrl)) {
    seenUrls.add(cleanProductUrl);
    slots.push({
      index: slots.length + 1,
      kind: 'product',
      label: `同框商品 / 道具（${(params.productName || '').trim() || '实物产品'}，需自然手持或置桌融入真实光影）`,
      imageUrl: cleanProductUrl,
    });
  }

  return slots;
}

/**
 * 渐进式披露上下文构建器（纯函数，便于单测）：
 * 仅加载当前命中的 1 份场景 .md + 1 份目标平台 .md + 1 份画风 .md + photo-shoot 阶段 generation Overlays，
 * 绝不把全量无关场景或平台塞入 Prompt。
 */
export function buildPhotoShootDirectorContext(params: {
  persona: PersonaEntity;
  sceneId?: string;
  platformId?: string;
  aspectRatio: AspectRatio;
  campaignTitle?: string;
  sceneSetting?: string;
  lightingMood?: string;
  shotBrief?: PhotoCampaignShotDraft;
  outfitNote?: string;
  customPromptNote?: string;
  realismSkillId?: string;
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceDna?: PhotoReferenceDna | null;
  slots: PhotoShootReferenceSlot[];
  sceneDir?: string;
  platformDir?: string;
  overlayDir?: string;
  styleOverlayDir?: string;
  realismSkillDir?: string;
}): {
  instructions: string;
  input: string;
  loadedOverlays: string[];
  sceneName: string;
  platformName?: string;
  realismSkillId?: string;
  realismSkillName?: string;
  realismSkill: PhotoRealismSkillMetadata | null;
} {
  const hasStyleRef = params.slots.some((s) => s.kind === 'style_ref');
  const overlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: hasStyleRef ? ['generation', 'reference-fusion'] : ['generation'],
    overlayDir: params.overlayDir,
  });
  const scene = params.sceneId
    ? getPhotoSceneTemplateById(params.sceneId, params.sceneDir)
    : null;
  const platform = params.platformId
    ? getIpPlatformCardById(params.platformId, params.platformDir)
    : null;
  const style = getVisualStyleOverlayById(
    params.persona.profile.visualStyle?.presetId,
    params.styleOverlayDir
  );
  const isRealisticStyle = !style || style.category === 'realistic';
  const realismSkill = isRealisticStyle
    ? resolvePhotoRealismSkill(params.realismSkillId, params.realismSkillDir, params.overlayDir)
    : null;

  const sections: string[] = [];
  for (const ov of overlays) {
    sections.push(`## ${ov.name}\n${ov.content}`);
  }
  if (realismSkill) {
    sections.push(buildPhotoRealismPromptSection(realismSkill));
  }
  if (scene) {
    sections.push(`## 当前选定场景模板：${scene.name}（${scene.id}）\n${scene.directorNotes}`);
  }
  if (platform) {
    sections.push(
      `## 当前目标平台定位卡：${platform.name}（默认画幅 ${platform.defaultAspectRatio}）\n${platform.content}`
    );
  }
  if (style && style.category !== 'realistic') {
    sections.push(`## 当前 IP 视觉画风（${style.name}）\n${style.content}`);
  }

  const strategy = resolvePersonaIpStrategy(params.persona, { platformDir: params.platformDir });
  const p = params.persona.profile;
  const inputPayload = {
    ipName: params.persona.name,
    identitySource: strategy.identitySource,
    niche: strategy.niche || undefined,
    aspectRatio: params.aspectRatio,
    scene: scene ? { id: scene.id, name: scene.name, tagline: scene.tagline } : { id: 'custom', name: '自定义场景' },
    platform: platform ? { id: platform.id, name: platform.name } : undefined,
    campaignTitle: (params.campaignTitle || '').trim() || undefined,
    sceneSetting: (params.sceneSetting || '').trim() || undefined,
    lightingMood: (params.lightingMood || '').trim() || undefined,
    shotBrief: params.shotBrief
      ? {
          shotTitle: params.shotBrief.shotTitle,
          shotType: params.shotBrief.shotType,
          sceneDetail: params.shotBrief.sceneDetail,
          poseAndMood: params.shotBrief.poseAndMood,
        }
      : undefined,
    personaProfile: {
      gender: p.gender,
      ageAndIdentity: p.ageAndIdentity,
      archetype: p.archetype,
      temperamentAndAppeal: p.temperamentAndAppeal,
      facialAndBodyAnchor: p.facialAndBodyAnchor,
      hairstyleSummary: p.hairstyleSummary,
      outfitSummary: p.outfitSummary,
      colorPaletteNotes: p.colorPaletteNotes,
    },
    outfitNote: (params.outfitNote || '').trim() || undefined,
    customPromptNote: (params.customPromptNote || '').trim() || undefined,
    styleReferenceFusion: hasStyleRef
      ? {
          mode: normalizePhotoReferenceFusionMode(params.styleReferenceMode),
          dna: params.styleReferenceDna || undefined,
        }
      : undefined,
    referenceSlots: params.slots.map((s) => ({
      tag: `<Picture ${s.index}>`,
      kind: s.kind,
      role: s.label,
    })),
  };

  return {
    instructions: sections.join('\n\n'),
    input: JSON.stringify(inputPayload, null, 2),
    loadedOverlays: [
      ...overlays.map((o) => o.id),
      ...(realismSkill ? [`realism:${realismSkill.id}`] : []),
    ],
    sceneName: (params.campaignTitle || '').trim() || scene?.name || '自定义场景',
    platformName: platform?.name,
    realismSkillId: realismSkill?.id,
    realismSkillName: realismSkill?.shortLabel,
    realismSkill,
  };
}

export async function planPhotoShootPrompt(params: {
  persona: PersonaEntity;
  sceneId?: string;
  platformId?: string;
  aspectRatio: AspectRatio;
  campaignTitle?: string;
  sceneSetting?: string;
  lightingMood?: string;
  shotBrief?: PhotoCampaignShotDraft;
  outfitNote?: string;
  customPromptNote?: string;
  realismSkillId?: string;
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceDna?: PhotoReferenceDna | null;
  slots: PhotoShootReferenceSlot[];
  settings: ProviderSettings;
  signal?: AbortSignal;
}): Promise<PhotoShootPlanResult> {
  const ctx = buildPhotoShootDirectorContext({
    persona: params.persona,
    sceneId: params.sceneId,
    platformId: params.platformId,
    aspectRatio: params.aspectRatio,
    campaignTitle: params.campaignTitle,
    sceneSetting: params.sceneSetting,
    lightingMood: params.lightingMood,
    shotBrief: params.shotBrief,
    outfitNote: params.outfitNote,
    customPromptNote: params.customPromptNote,
    realismSkillId: params.realismSkillId,
    styleReferenceMode: params.styleReferenceMode,
    styleReferenceDna: params.styleReferenceDna,
    slots: params.slots,
  });

  const realismShelf = createPhotoRealismShelfTools(ctx.realismSkill);
  const { modelProvider, channel } = createAgentsModelProvider(params.settings, params.signal);
  const agent = new Agent({
    name: 'PhotoShootDirectorAgent',
    instructions: ctx.instructions,
    tools: realismShelf.tools,
  });
  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-PhotoShootDirector',
  });

  const maxTurns = realismShelf.tools.length > 0 ? 6 : 3;
  const result = await runner.run(agent, ctx.input, { maxTurns });
  const raw =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');
  const parsed = tryParseJsonFromLlm<Partial<PhotoShootPlanResult>>(raw);

  if (!parsed?.imagePrompt || !parsed.imagePrompt.trim()) {
    throw new Error('场景写真摄影方案生成失败，请稍后重试');
  }

  return {
    directorSummary:
      (parsed.directorSummary || '').trim() ||
      `${ctx.sceneName}${ctx.platformName ? ` · ${ctx.platformName}` : ''}（${params.aspectRatio}）`,
    imagePrompt: parsed.imagePrompt.trim(),
    readRealismReferences:
      realismShelf.trace.readReferences.length > 0
        ? realismShelf.trace.readReferences
        : undefined,
  };
}

/**
 * 视觉运营策划总监上下文构建器（纯函数，便于单测）：
 * - 仅加载 photo-shoot/campaign-plan 规范 .md；
 * - 平台卡与经典场景库仅放精简目录摘要，正文由 Agent 调用工具按需翻阅（渐进式披露）。
 */
export function buildPhotoCampaignPlannerContext(params: {
  persona: PersonaEntity;
  platformId?: string;
  directionHint?: string;
  campaignCount: number;
  shotsPerCampaign: number;
  recentShootTitles?: string[];
  platformDir?: string;
  sceneDir?: string;
  overlayDir?: string;
  styleOverlayDir?: string;
}): {
  instructions: string;
  input: string;
  loadedOverlays: string[];
  candidatePlatformIds: string[];
  candidateSceneIds: string[];
  targetPlatformName?: string;
  defaultAspectRatio: AspectRatio;
} {
  const overlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['campaign-plan'],
    overlayDir: params.overlayDir,
  });
  const allPlatforms = scanIpPlatformCards(params.platformDir);
  const allScenes = scanPhotoSceneTemplates(params.sceneDir);
  const targetPlatform = params.platformId
    ? allPlatforms.find((p) => p.id === params.platformId) || null
    : null;
  const style = getVisualStyleOverlayById(
    params.persona.profile.visualStyle?.presetId,
    params.styleOverlayDir
  );

  const strategy = resolvePersonaIpStrategy(params.persona, { platformDir: params.platformDir });
  const focusPlatformIds = targetPlatform
    ? [targetPlatform.id]
    : strategy.primaryPlatforms.filter((id) => allPlatforms.some((p) => p.id === id));
  const candidatePlatforms =
    focusPlatformIds.length > 0
      ? allPlatforms.filter((p) => focusPlatformIds.includes(p.id))
      : allPlatforms;

  const platformCatalog = candidatePlatforms
    .map((c) => `- \`${c.id}\`｜${c.name}｜默认画幅 ${c.defaultAspectRatio}｜${c.tagline}`)
    .join('\n');
  const sceneCatalog = allScenes
    .map((s) => `- \`${s.id}\`｜${s.name}（${s.category}）｜${s.tagline}`)
    .join('\n');

  const sections: string[] = overlays.map((ov) => `## ${ov.name}\n${ov.content}`);
  if (platformCatalog) {
    sections.push(
      `## 可翻阅的平台定位卡目录（需要某平台详细画幅与调性规范时调用 read_platform_card）\n${platformCatalog}`
    );
  }
  if (sceneCatalog) {
    sections.push(
      `## 可选布光与美学参考种子目录（仅作质感启发，严禁局限于此；按需调用 read_scene_reference）\n${sceneCatalog}`
    );
  }
  if (style && style.category !== 'realistic') {
    sections.push(`## 当前 IP 视觉画风（${style.name}）\n${style.content}`);
  }

  const p = params.persona.profile;
  const outfitLabels = params.persona.variants
    .filter((v) => !v.isFaceLockMaster)
    .map((v) => v.variantLabel)
    .filter(Boolean)
    .slice(0, 8);

  const inputPayload = {
    ipName: params.persona.name,
    tagline: params.persona.tagline,
    roleBadge: params.persona.roleBadge,
    ipStrategy: {
      identitySource: strategy.identitySource,
      bioOneLiner: strategy.bioOneLiner,
      niche: strategy.niche,
      targetAudience: strategy.targetAudience,
      voiceTone: strategy.voiceTone,
      contentPillars: strategy.contentPillars,
      primaryPlatforms: strategy.primaryPlatforms,
      forbiddenWords: strategy.forbiddenWords,
    },
    personaProfile: {
      gender: p.gender,
      ageAndIdentity: p.ageAndIdentity,
      archetype: p.archetype,
      personalityAndTension: p.personalityAndTension,
      temperamentAndAppeal: p.temperamentAndAppeal,
      hairstyleSummary: p.hairstyleSummary,
      outfitSummary: p.outfitSummary,
      colorPaletteNotes: p.colorPaletteNotes,
      tags: p.tags,
    },
    wardrobeLabels: outfitLabels,
    targetPlatform: targetPlatform
      ? {
          id: targetPlatform.id,
          name: targetPlatform.name,
          defaultAspectRatio: targetPlatform.defaultAspectRatio,
        }
      : undefined,
    directionHint: (params.directionHint || '').trim().slice(0, 300) || undefined,
    campaignCount: params.campaignCount,
    shotsPerCampaign: params.shotsPerCampaign,
    recentShootTitles: (params.recentShootTitles || []).slice(0, 15),
  };

  const primaryPlatRatio = targetPlatform?.defaultAspectRatio || candidatePlatforms[0]?.defaultAspectRatio;
  const defaultAspectRatio: AspectRatio =
    primaryPlatRatio === '16:9' || primaryPlatRatio === '4:3' ? primaryPlatRatio : '9:16';

  return {
    instructions: sections.join('\n\n'),
    input: JSON.stringify(inputPayload, null, 2),
    loadedOverlays: overlays.map((o) => o.id),
    candidatePlatformIds: candidatePlatforms.map((c) => c.id),
    candidateSceneIds: allScenes.map((s) => s.id),
    targetPlatformName: targetPlatform?.name,
    defaultAspectRatio,
  };
}

interface RawCampaignShot {
  shotTitle?: string;
  shotType?: string;
  sceneDetail?: string;
  poseAndMood?: string;
}

interface RawCampaignItem {
  title?: string;
  categoryLabel?: string;
  hookReason?: string;
  sceneSetting?: string;
  outfitSuggestion?: string;
  lightingMood?: string;
  recommendedAspectRatio?: string;
  shots?: RawCampaignShot[];
}

interface RawCampaignBatch {
  batchTheme?: string;
  campaigns?: RawCampaignItem[];
}

export async function planPhotoCampaignIdeas(params: {
  persona: PersonaEntity;
  platformId?: string;
  directionHint?: string;
  campaignCount?: number;
  shotsPerCampaign?: number;
  recentShootTitles?: string[];
  settings: ProviderSettings;
  signal?: AbortSignal;
}): Promise<PhotoCampaignPlanOutput> {
  const campaignCount = Math.max(3, Math.min(6, Math.round(params.campaignCount || 5)));
  const shotsPerCampaign = Math.max(2, Math.min(6, Math.round(params.shotsPerCampaign || 4)));
  const ctx = buildPhotoCampaignPlannerContext({
    persona: params.persona,
    platformId: params.platformId,
    directionHint: params.directionHint,
    campaignCount,
    shotsPerCampaign,
    recentShootTitles: params.recentShootTitles,
  });

  const trace = {
    loadedOverlays: ctx.loadedOverlays,
    readPlatformCards: [] as string[],
    readSceneRefs: [] as string[],
  };

  const readPlatformCardTool = tool({
    name: 'read_platform_card',
    description: '按需读取目标平台定位卡的画幅、视觉构图留白与内容调性规范。',
    parameters: z.object({
      platformId: z.string().describe('平台定位卡 id，必须来自目录清单'),
    }),
    execute: async ({ platformId }) => {
      if (!ctx.candidatePlatformIds.includes(platformId)) {
        return `平台 "${platformId}" 不在可读目录内。可读：${ctx.candidatePlatformIds.join(', ')}`;
      }
      const card = getIpPlatformCardById(platformId);
      if (!card) return `未找到平台 "${platformId}"`;
      if (!trace.readPlatformCards.includes(card.id)) trace.readPlatformCards.push(card.id);
      return `# ${card.name}（${card.id}）\n${card.content}`;
    },
  });

  const readSceneRefTool = tool({
    name: 'read_scene_reference',
    description: '可选：按需查阅 1 份经典实拍场景模板的布光与镜头质感参考（不要直接照搬标题）。',
    parameters: z.object({
      sceneId: z.string().describe('场景参考 id，必须来自目录清单'),
    }),
    execute: async ({ sceneId }) => {
      if (!ctx.candidateSceneIds.includes(sceneId)) {
        return `场景 "${sceneId}" 不在可读目录内。可读：${ctx.candidateSceneIds.join(', ')}`;
      }
      const sc = getPhotoSceneTemplateById(sceneId);
      if (!sc) return `未找到场景 "${sceneId}"`;
      if (!trace.readSceneRefs.includes(sc.id)) trace.readSceneRefs.push(sc.id);
      return `# ${sc.name}（${sc.id}）\n${sc.directorNotes}`;
    },
  });

  const { modelProvider, channel } = createAgentsModelProvider(params.settings, params.signal);
  const agent = new Agent({
    name: 'PhotoCampaignDirectorAgent',
    instructions: ctx.instructions,
    tools: [readPlatformCardTool, readSceneRefTool],
  });
  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-PhotoCampaignDirector',
  });

  const result = await runner.run(agent, ctx.input, { maxTurns: 6 });
  const raw =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');
  const parsed = tryParseJsonFromLlm<RawCampaignBatch>(raw);
  const rawCampaigns = Array.isArray(parsed?.campaigns) ? parsed.campaigns : [];

  if (rawCampaigns.length === 0) {
    throw new Error('AI 视觉企划生成格式异常，请稍后重试');
  }

  const now = new Date().toISOString();
  const batchTheme =
    (typeof parsed?.batchTheme === 'string' && parsed.batchTheme.trim()) ||
    `为「${params.persona.name}」定制的多场景生活照与写真运营企划`;

  const campaigns: PhotoCampaignIdea[] = rawCampaigns.slice(0, 6).map((item, idx) => {
    const title = (item.title || '').trim().slice(0, 32) || `创意场景企划 ${idx + 1}`;
    const rawShots = Array.isArray(item.shots) ? item.shots : [];
    const shots: PhotoCampaignShotDraft[] = [];
    const targetShots = Math.max(2, Math.min(6, rawShots.length || shotsPerCampaign));
    for (let i = 0; i < targetShots; i++) {
      const sh = rawShots[i] || {};
      shots.push({
        id: `shot-${crypto.randomUUID().slice(0, 8)}`,
        shotTitle: (sh.shotTitle || '').trim().slice(0, 24) || `镜头 ${i + 1}`,
        shotType: (sh.shotType || '').trim().slice(0, 24) || (i === 0 ? '中景抓拍' : i === 1 ? '远景环境' : '近景封面'),
        sceneDetail: (sh.sceneDetail || '').trim().slice(0, 140) || (item.sceneSetting || title),
        poseAndMood: (sh.poseAndMood || '').trim().slice(0, 100) || '自然松弛的生活抓拍神态',
      });
    }

    return {
      id: `camp-${crypto.randomUUID().slice(0, 8)}`,
      personaId: params.persona.id,
      platformId: params.platformId || undefined,
      platformName: ctx.targetPlatformName,
      title,
      categoryLabel: (item.categoryLabel || '').trim().slice(0, 16) || '生活大片',
      hookReason: (item.hookReason || '').trim().slice(0, 120) || '贴合 IP 人设与社媒高点击氛围',
      sceneSetting: (item.sceneSetting || '').trim().slice(0, 160) || title,
      outfitSuggestion: (item.outfitSuggestion || '').trim().slice(0, 120) || '按场景自然日常穿搭',
      lightingMood: (item.lightingMood || '').trim().slice(0, 80) || '柔和自然光与真实空气感',
      recommendedAspectRatio: coerceAspectRatio(item.recommendedAspectRatio, ctx.defaultAspectRatio),
      shots,
      batchTheme,
      directionHint: (params.directionHint || '').trim() || undefined,
      createdAt: now,
    };
  });

  return { batchTheme, campaigns, trace };
}

/**
 * 多镜头写真裂变导演上下文构建器（纯函数，便于单测）：
 * 仅加载 photo-shoot/multishot 规范 .md + 命中的单份平台卡 + 可选单份场景参考 + 可选非写实画风。
 */
export function buildMultiShotPhotoDirectorContext(params: {
  persona: PersonaEntity;
  ideaBrief?: string;
  campaignTitle?: string;
  sceneSetting?: string;
  lightingMood?: string;
  sceneId?: string;
  platformId?: string;
  aspectRatio: AspectRatio;
  shotCount: number;
  outfitNote?: string;
  realismSkillId?: string;
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceDna?: PhotoReferenceDna | null;
  plannedShots?: PhotoCampaignShotDraft[];
  slots: PhotoShootReferenceSlot[];
  sceneDir?: string;
  platformDir?: string;
  overlayDir?: string;
  styleOverlayDir?: string;
  realismSkillDir?: string;
}): {
  instructions: string;
  input: string;
  loadedOverlays: string[];
  sceneName: string;
  platformName?: string;
  realismSkillId?: string;
  realismSkillName?: string;
  realismSkill: PhotoRealismSkillMetadata | null;
} {
  const hasStyleRef = params.slots.some((s) => s.kind === 'style_ref');
  const overlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: hasStyleRef ? ['multishot', 'reference-fusion'] : ['multishot'],
    overlayDir: params.overlayDir,
  });
  const scene = params.sceneId
    ? getPhotoSceneTemplateById(params.sceneId, params.sceneDir)
    : null;
  const platform = params.platformId
    ? getIpPlatformCardById(params.platformId, params.platformDir)
    : null;
  const style = getVisualStyleOverlayById(
    params.persona.profile.visualStyle?.presetId,
    params.styleOverlayDir
  );
  const isRealisticStyle = !style || style.category === 'realistic';
  const realismSkill = isRealisticStyle
    ? resolvePhotoRealismSkill(params.realismSkillId, params.realismSkillDir, params.overlayDir)
    : null;

  const sections: string[] = overlays.map((ov) => `## ${ov.name}\n${ov.content}`);
  if (realismSkill) {
    sections.push(buildPhotoRealismPromptSection(realismSkill));
  }
  if (scene) {
    sections.push(`## 可选经典场景氛围参考：${scene.name}（${scene.id}）\n${scene.directorNotes}`);
  }
  if (platform) {
    sections.push(
      `## 当前目标平台定位卡：${platform.name}（默认画幅 ${platform.defaultAspectRatio}）\n${platform.content}`
    );
  }
  if (style && style.category !== 'realistic') {
    sections.push(`## 当前 IP 视觉画风（${style.name}）\n${style.content}`);
  }

  const strategy = resolvePersonaIpStrategy(params.persona, { platformDir: params.platformDir });
  const p = params.persona.profile;
  const effectivePlanned = Array.isArray(params.plannedShots)
    ? params.plannedShots
        .filter((s) => s && (s.shotTitle?.trim() || s.sceneDetail?.trim()))
        .slice(0, 6)
    : [];

  const inputPayload = {
    ipName: params.persona.name,
    identitySource: strategy.identitySource,
    niche: strategy.niche || undefined,
    aspectRatio: params.aspectRatio,
    shotCount: effectivePlanned.length > 0 ? effectivePlanned.length : params.shotCount,
    campaignTitle: (params.campaignTitle || '').trim() || undefined,
    ideaBrief: (params.ideaBrief || '').trim() || undefined,
    sceneSetting: (params.sceneSetting || '').trim() || undefined,
    lightingMood: (params.lightingMood || '').trim() || undefined,
    classicScene: scene ? { id: scene.id, name: scene.name, tagline: scene.tagline } : undefined,
    platform: platform ? { id: platform.id, name: platform.name } : undefined,
    personaProfile: {
      gender: p.gender,
      ageAndIdentity: p.ageAndIdentity,
      archetype: p.archetype,
      temperamentAndAppeal: p.temperamentAndAppeal,
      facialAndBodyAnchor: p.facialAndBodyAnchor,
      hairstyleSummary: p.hairstyleSummary,
      outfitSummary: p.outfitSummary,
      colorPaletteNotes: p.colorPaletteNotes,
    },
    outfitNote: (params.outfitNote || '').trim() || undefined,
    styleReferenceFusion: hasStyleRef
      ? {
          mode: normalizePhotoReferenceFusionMode(params.styleReferenceMode),
          dna: params.styleReferenceDna || undefined,
        }
      : undefined,
    plannedShots:
      effectivePlanned.length > 0
        ? effectivePlanned.map((s, idx) => ({
            index: idx + 1,
            shotTitle: s.shotTitle,
            shotType: s.shotType,
            sceneDetail: s.sceneDetail,
            poseAndMood: s.poseAndMood,
          }))
        : undefined,
    referenceSlots: params.slots.map((s) => ({
      tag: `<Picture ${s.index}>`,
      kind: s.kind,
      role: s.label,
    })),
  };

  return {
    instructions: sections.join('\n\n'),
    input: JSON.stringify(inputPayload, null, 2),
    loadedOverlays: [
      ...overlays.map((o) => o.id),
      ...(realismSkill ? [`realism:${realismSkill.id}`] : []),
    ],
    sceneName: (params.campaignTitle || '').trim() || scene?.name || '创意多场景写真',
    platformName: platform?.name,
    realismSkillId: realismSkill?.id,
    realismSkillName: realismSkill?.shortLabel,
    realismSkill,
  };
}

interface RawMultiShotItem {
  shotTitle?: string;
  shotType?: string;
  sceneDetail?: string;
  poseAndMood?: string;
  imagePrompt?: string;
}

interface RawMultiShotPlan {
  seriesTitle?: string;
  directorSummary?: string;
  shots?: RawMultiShotItem[];
}

export async function planMultiShotPhotoShoot(params: {
  persona: PersonaEntity;
  ideaBrief?: string;
  campaignTitle?: string;
  sceneSetting?: string;
  lightingMood?: string;
  sceneId?: string;
  platformId?: string;
  aspectRatio: AspectRatio;
  shotCount: number;
  outfitNote?: string;
  realismSkillId?: string;
  styleReferenceMode?: PhotoReferenceFusionMode;
  styleReferenceDna?: PhotoReferenceDna | null;
  plannedShots?: PhotoCampaignShotDraft[];
  slots: PhotoShootReferenceSlot[];
  settings: ProviderSettings;
  signal?: AbortSignal;
}): Promise<MultiShotPhotoPlanResult> {
  const effectiveShotCount =
    Array.isArray(params.plannedShots) && params.plannedShots.length > 0
      ? Math.max(1, Math.min(6, params.plannedShots.length))
      : Math.max(1, Math.min(6, Math.round(params.shotCount || 4)));

  const ctx = buildMultiShotPhotoDirectorContext({
    persona: params.persona,
    ideaBrief: params.ideaBrief,
    campaignTitle: params.campaignTitle,
    sceneSetting: params.sceneSetting,
    lightingMood: params.lightingMood,
    sceneId: params.sceneId,
    platformId: params.platformId,
    aspectRatio: params.aspectRatio,
    shotCount: effectiveShotCount,
    outfitNote: params.outfitNote,
    realismSkillId: params.realismSkillId,
    styleReferenceMode: params.styleReferenceMode,
    styleReferenceDna: params.styleReferenceDna,
    plannedShots: params.plannedShots,
    slots: params.slots,
  });

  const realismShelf = createPhotoRealismShelfTools(ctx.realismSkill);
  const { modelProvider, channel } = createAgentsModelProvider(params.settings, params.signal);
  const agent = new Agent({
    name: 'MultiShotPhotoDirectorAgent',
    instructions: ctx.instructions,
    tools: realismShelf.tools,
  });
  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-MultiShotPhotoDirector',
  });

  const maxTurns = realismShelf.tools.length > 0 ? 6 : 3;
  const result = await runner.run(agent, ctx.input, { maxTurns });
  const raw =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');
  const parsed = tryParseJsonFromLlm<RawMultiShotPlan>(raw);
  const rawShots = Array.isArray(parsed?.shots)
    ? parsed.shots.filter((s) => s && typeof s.imagePrompt === 'string' && s.imagePrompt.trim())
    : [];

  if (rawShots.length === 0) {
    throw new Error('多镜头摄影方案生成失败，请稍后重试');
  }

  const shots: MultiShotPlannedItem[] = [];
  for (let i = 0; i < effectiveShotCount; i++) {
    const src = rawShots[i] || rawShots[i % rawShots.length]!;
    const userDraft = params.plannedShots?.[i];
    shots.push({
      id: userDraft?.id || `shot-${crypto.randomUUID().slice(0, 8)}`,
      shotTitle:
        (src.shotTitle || '').trim().slice(0, 28) ||
        userDraft?.shotTitle ||
        `镜头 ${i + 1}`,
      shotType:
        (src.shotType || '').trim().slice(0, 28) ||
        userDraft?.shotType ||
        '自然实拍',
      sceneDetail:
        (src.sceneDetail || '').trim().slice(0, 160) ||
        userDraft?.sceneDetail ||
        ctx.sceneName,
      poseAndMood:
        (src.poseAndMood || '').trim().slice(0, 100) ||
        userDraft?.poseAndMood ||
        '自然松弛的生活状态',
      imagePrompt: src.imagePrompt!.trim(),
    });
  }

  return {
    seriesTitle:
      (parsed?.seriesTitle || '').trim().slice(0, 36) ||
      (params.campaignTitle || '').trim() ||
      ctx.sceneName,
    directorSummary:
      (parsed?.directorSummary || '').trim() ||
      `${ctx.sceneName} · ${shots.length} 张多机位场景系列（${params.aspectRatio}）`,
    shots,
  };
}

async function imageUrlToDataUri(imageUrl: string, maxEdge = 1024): Promise<string | null> {
  const raw = await loadImageUrlAsBuffer(imageUrl);
  if (!raw) return null;
  const jpeg = await sharp(raw)
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 82 })
    .toBuffer();
  return `data:image/jpeg;base64,${jpeg.toString('base64')}`;
}

const REFERENCE_DNA_CACHE_MAX = 48;
const referenceDnaCache = new Map<string, PhotoReferenceDna>();

export function clearReferencePhotoDnaCache(): void {
  referenceDnaCache.clear();
}

export function buildReferencePhotoDnaContext(overlayDir?: string): {
  promptText: string;
  overlayHash: string;
  loadedOverlays: string[];
} {
  const overlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['reference-dna'],
    overlayDir,
  });
  const h = crypto.createHash('sha256');
  const sections: string[] = [];
  for (const ov of overlays) {
    h.update(`${ov.id}:${ov.contentHash}\n`);
    sections.push(`## ${ov.name}\n${ov.content}`);
  }
  return {
    promptText: sections.join('\n\n'),
    overlayHash: h.digest('hex').slice(0, 12),
    loadedOverlays: overlays.map((o) => o.id),
  };
}

export function formatReferenceDnaSummary(dna: PhotoReferenceDna | null | undefined): string | undefined {
  if (!dna) return undefined;
  const pieces = [dna.lightingAndColor, dna.cameraAndLens]
    .map((x) => (x || '').trim().split(/[。；;\n]/)[0]?.trim() || '')
    .filter(Boolean)
    .slice(0, 2);
  const base = pieces.join(' · ').slice(0, 72);
  if (dna.sourceRealismRisk === 'ai_or_heavy_filter' && dna.sourceRiskNote?.trim()) {
    return `${base ? `${base}｜` : ''}提示：${dna.sourceRiskNote.trim().slice(0, 40)}`;
  }
  return base || undefined;
}

/**
 * 视觉拆解用户上传的平台实拍参考图：
 * - 仅提取真实光学、色温、镜头透视、环境杂乱度与松弛感（剥离原图人脸与水印）；
 * - 按（参考图 URL + .md 内容哈希）做内存 LRU 缓存，多镜连拍与批量企划仅调 1 次；
 * - 若当前通道不支持视觉识别则优雅降级返回 null，不阻断多图融图主流程。
 */
export async function extractReferencePhotoDna(params: {
  imageUrl: string;
  settings: ProviderSettings;
  overlayDir?: string;
}): Promise<PhotoReferenceDna | null> {
  const cleanUrl = (params.imageUrl || '').trim();
  if (!cleanUrl) return null;

  const ctx = buildReferencePhotoDnaContext(params.overlayDir);
  if (!ctx.promptText.trim()) return null;

  const urlHash = crypto.createHash('sha256').update(cleanUrl).digest('hex').slice(0, 24);
  const cacheKey = `${urlHash}::${ctx.overlayHash}`;
  const cached = referenceDnaCache.get(cacheKey);
  if (cached) {
    referenceDnaCache.delete(cacheKey);
    referenceDnaCache.set(cacheKey, cached);
    return cached;
  }

  let clientPack;
  try {
    clientPack = createOpenAiSdkClient(params.settings);
  } catch {
    return null;
  }
  if (clientPack.channel.isDeepseekOfficial) {
    return null;
  }

  const dataUri = await imageUrlToDataUri(cleanUrl, 896);
  if (!dataUri) return null;

  try {
    const completion = await clientPack.client.chat.completions.create({
      model: clientPack.channel.modelName,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: ctx.promptText },
            { type: 'image_url', image_url: { url: dataUri } },
          ],
        },
      ],
      max_tokens: 600,
    });
    const raw = completion.choices[0]?.message?.content || '';
    const parsed = tryParseJsonFromLlm<Partial<PhotoReferenceDna>>(raw);
    if (!parsed || (!parsed.lightingAndColor && !parsed.cameraAndLens && !parsed.environmentTexture)) {
      return null;
    }

    const riskRaw = parsed.sourceRealismRisk;
    const sourceRealismRisk: PhotoReferenceDna['sourceRealismRisk'] =
      riskRaw === 'real_candid' || riskRaw === 'polished' || riskRaw === 'ai_or_heavy_filter'
        ? riskRaw
        : 'real_candid';

    const dna: PhotoReferenceDna = {
      lightingAndColor: String(parsed.lightingAndColor || '').trim().slice(0, 140),
      cameraAndLens: String(parsed.cameraAndLens || '').trim().slice(0, 120),
      environmentTexture: String(parsed.environmentTexture || '').trim().slice(0, 140),
      poseAndMood: String(parsed.poseAndMood || '').trim().slice(0, 100),
      sourceRealismRisk,
      sourceRiskNote: String(parsed.sourceRiskNote || '').trim().slice(0, 80) || undefined,
    };

    if (referenceDnaCache.size >= REFERENCE_DNA_CACHE_MAX) {
      const oldest = referenceDnaCache.keys().next().value;
      if (oldest !== undefined) referenceDnaCache.delete(oldest);
    }
    referenceDnaCache.set(cacheKey, dna);
    return dna;
  } catch {
    return null;
  }
}

export function buildPhotoShootQaContext(params: {
  sceneName: string;
  aspectRatio: AspectRatio;
  hasFaceRef: boolean;
  hasStyleRef?: boolean;
  hasProductRef: boolean;
  visualStyle?: PersonaVisualStyle;
  realismSkillId?: string;
  overlayDir?: string;
  styleOverlayDir?: string;
  realismSkillDir?: string;
}): { promptText: string; rubricSource: string } {
  const qaOverlays = scanDiskOverlays({
    stage: 'photo-shoot',
    scopes: ['qa'],
    overlayDir: params.overlayDir,
  });
  const style = getVisualStyleOverlayById(params.visualStyle?.presetId, params.styleOverlayDir);
  const isRealisticStyle = !style || style.category === 'realistic';
  const realismSkill = isRealisticStyle
    ? resolvePhotoRealismSkill(params.realismSkillId, params.realismSkillDir, params.overlayDir)
    : null;
  const skillQaRubrics = realismSkill ? collectPhotoRealismQaRubrics(realismSkill) : [];

  const parts: string[] = [
    `待检图片信息：场景「${params.sceneName}」，目标画幅 ${params.aspectRatio}。`,
    `附图说明：第 1 张为待检场景写真成片${params.hasFaceRef ? '；随后附有【锁脸母版】供核验五官身份一致' : ''}${params.hasStyleRef ? '；附有【实拍氛围参考图】供核验光影同源融合度与防过度雷同' : ''}${params.hasProductRef ? '；并附有【同框商品原图】供核验商品融合度' : ''}。`,
  ];
  for (const ov of qaOverlays) {
    parts.push(`=== ${ov.name} (${ov.id}) ===\n${ov.content}`);
  }
  for (const rub of skillQaRubrics) {
    parts.push(
      `=== 当前去 AI 感 Skill 专项缺陷核验清单（${realismSkill!.id}/${rub.relPath}） ===\n${rub.content}`
    );
  }
  if (style && style.category !== 'realistic') {
    parts.push(`=== 当前画风专项标准（${style.name}） ===\n${style.content}`);
  }

  const rubricIds = [
    ...qaOverlays.map((o) => o.id),
    ...skillQaRubrics.map((r) => `${realismSkill!.id}:${r.relPath}`),
  ];

  return {
    promptText: parts.join('\n\n'),
    rubricSource: rubricIds.join(',') || 'ip-photo-qa',
  };
}

const VisionQaIssueSchema = z.object({
  category: z.string().trim().min(1).default('画面质感'),
  severity: z.enum(['high', 'medium', 'low']).default('medium'),
  description: z.string().trim().min(1),
  fixHint: z.string().trim().default(''),
});

const VisionQaModelOutputSchema = z.object({
  status: z.enum(['pass', 'warning']),
  summary: z.string().trim().optional(),
  issues: z.array(VisionQaIssueSchema).default([]),
  suggestedFixPrompt: z.string().trim().optional(),
});

/**
 * 纯函数解析场景写真视觉 QA 模型输出（P0 误报修复）：
 * - 仅当模型明确返回 status='pass' 且 issues 为空时才返回 pass；
 * - 若存在有效问题则优先判定为 warning；
 * - 损坏 JSON、空对象、缺少状态字段、或 status='warning' 却无具体问题描述，一律返回 error（绝不误判 pass）。
 */
export function parsePhotoShootVisionQaOutput(
  raw: string,
  checkedAt: string,
  rubricSource: string
): VisionQaReview {
  const parsed = tryParseJsonFromLlm<unknown>(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      status: 'error',
      summary: '视觉质检返回格式无法解析，已标记为质检未完成（请人工复核或重试质检）',
      issues: [],
      checkedAt,
      rubricSource,
    };
  }

  const validated = VisionQaModelOutputSchema.safeParse(parsed);
  if (!validated.success) {
    return {
      status: 'error',
      summary: '视觉质检返回缺少必要字段，已标记为质检未完成（请人工复核或重试质检）',
      issues: [],
      checkedAt,
      rubricSource,
    };
  }

  const data = validated.data;
  const issues = data.issues.slice(0, 6);

  if (data.status === 'warning' && issues.length === 0) {
    return {
      status: 'error',
      summary: '视觉质检标出告警但未给出具体缺陷说明，已标记为质检未完成',
      issues: [],
      checkedAt,
      rubricSource,
    };
  }

  if (issues.length > 0) {
    return {
      status: 'warning',
      summary: data.summary || '发现可优化的细节，建议复核或局部重修',
      issues,
      suggestedFixPrompt: data.suggestedFixPrompt || undefined,
      checkedAt,
      rubricSource,
    };
  }

  return {
    status: 'pass',
    summary: data.summary || '场景写真质检通过',
    issues: [],
    checkedAt,
    rubricSource,
  };
}

/**
 * 场景写真异步视觉质检（先展示原图，发现问题挂黄牌+一键重修建议，绝不静默重画）。
 * 先有序读取全部附件，区分「未提供」与「已提供但读取失败」，避免锁脸图读取失败时后续商品图错位顶替身份依据。
 */
export async function runPhotoShootVisionQa(params: {
  candidateImageUrl: string;
  faceLockImageUrl?: string;
  styleReferenceImageUrl?: string;
  productImageUrl?: string;
  sceneName: string;
  aspectRatio: AspectRatio;
  visualStyle?: PersonaVisualStyle;
  realismSkillId?: string;
  settings: ProviderSettings;
}): Promise<VisionQaReview> {
  const checkedAt = new Date().toISOString();

  let clientPack;
  try {
    clientPack = createOpenAiSdkClient(params.settings);
  } catch {
    return {
      status: 'error',
      summary: '未配置多模态质检通道，质检未完成',
      issues: [],
      checkedAt,
      rubricSource: 'ip-photo-qa',
    };
  }

  if (clientPack.channel.isDeepseekOfficial) {
    return {
      status: 'error',
      summary: '当前文本通道不支持视觉审图，质检未完成',
      issues: [],
      checkedAt,
      rubricSource: 'ip-photo-qa',
    };
  }

  const candDataUri = await imageUrlToDataUri(params.candidateImageUrl, 1024);
  if (!candDataUri) {
    return {
      status: 'error',
      summary: '未能读取待检写真图片，质检未完成',
      issues: [],
      checkedAt,
      rubricSource: 'ip-photo-qa',
    };
  }

  // 先按固定顺序读取已提供的参考图，任一已提供参考图读取失败时严禁跳过并错位编号
  const orderedRefs: Array<{ kind: 'face' | 'style' | 'product'; dataUri: string }> = [];
  if (params.faceLockImageUrl) {
    const faceUri = await imageUrlToDataUri(params.faceLockImageUrl, 640);
    if (!faceUri) {
      return {
        status: 'error',
        summary: '已提供的锁脸母版读取失败，无法核验人物身份一致，质检未完成',
        issues: [],
        checkedAt,
        rubricSource: 'ip-photo-qa',
      };
    }
    orderedRefs.push({ kind: 'face', dataUri: faceUri });
  }
  if (params.styleReferenceImageUrl) {
    const styleUri = await imageUrlToDataUri(params.styleReferenceImageUrl, 640);
    if (!styleUri) {
      return {
        status: 'error',
        summary: '已提供的实拍氛围参考图读取失败，质检未完成',
        issues: [],
        checkedAt,
        rubricSource: 'ip-photo-qa',
      };
    }
    orderedRefs.push({ kind: 'style', dataUri: styleUri });
  }
  if (params.productImageUrl) {
    const prodUri = await imageUrlToDataUri(params.productImageUrl, 640);
    if (!prodUri) {
      return {
        status: 'error',
        summary: '已提供的同框商品参考图读取失败，质检未完成',
        issues: [],
        checkedAt,
        rubricSource: 'ip-photo-qa',
      };
    }
    orderedRefs.push({ kind: 'product', dataUri: prodUri });
  }

  const { promptText, rubricSource } = buildPhotoShootQaContext({
    sceneName: params.sceneName,
    aspectRatio: params.aspectRatio,
    hasFaceRef: orderedRefs.some((r) => r.kind === 'face'),
    hasStyleRef: orderedRefs.some((r) => r.kind === 'style'),
    hasProductRef: orderedRefs.some((r) => r.kind === 'product'),
    visualStyle: params.visualStyle,
    realismSkillId: params.realismSkillId,
  });

  const contentParts: Array<
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string } }
  > = [
    { type: 'text', text: promptText },
    { type: 'image_url', image_url: { url: candDataUri } },
    ...orderedRefs.map((r) => ({ type: 'image_url' as const, image_url: { url: r.dataUri } })),
  ];

  try {
    const completion = await clientPack.client.chat.completions.create({
      model: clientPack.channel.modelName,
      messages: [{ role: 'user', content: contentParts }],
      max_tokens: 900,
    });
    const raw = completion.choices[0]?.message?.content || '';
    return parsePhotoShootVisionQaOutput(raw, checkedAt, rubricSource);
  } catch (err) {
    return {
      status: 'error',
      summary: `异步视觉质检暂不可用：${err instanceof Error ? err.message : '未知错误'}`,
      issues: [],
      checkedAt,
      rubricSource,
    };
  }
}
