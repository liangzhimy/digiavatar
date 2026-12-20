import crypto from 'node:crypto';
import { Agent, Runner } from '@openai/agents';
import type {
  AspectRatio,
  IpPostSlide,
  PersonaEntity,
  PhotoRealismSkillMetadata,
  PostOverlayTemplateId,
  PostOverlayThemeId,
  PostSlideRole,
  ProviderSettings,
} from '../types.js';
import {
  createAgentsModelProvider,
  tryParseJsonFromLlm,
} from '../providers/llmProvider.js';
import {
  getIpPlatformCardById,
  getVisualStyleOverlayById,
  resolvePhotoRealismSkill,
  scanDiskOverlays,
  scanPhotoSceneTemplates,
} from '../skills/skillRegistry.js';
import {
  buildPhotoRealismPromptSection,
  createPhotoRealismShelfTools,
} from './skillShelfTools.js';
import { resolvePersonaIpStrategy } from '../ip/ipStrategy.js';

const VALID_TEMPLATES = new Set<PostOverlayTemplateId>([
  'xhs-bold',
  'editorial',
  'minimal-card',
  'wechat-banner',
  'clean-photo',
]);
const VALID_THEMES = new Set<PostOverlayThemeId>([
  'warm-ivory',
  'obsidian-gold',
  'editorial-dark',
  'cream-sage',
]);
const VALID_ROLES = new Set<PostSlideRole>(['cover', 'scene', 'point', 'summary']);
const VALID_POSITIONS = new Set<'top' | 'bottom' | 'left'>(['top', 'bottom', 'left']);

export interface PlannedIpPostDraft {
  title: string;
  titleOptions: string[];
  body: string;
  hashtags: string[];
  spokenScript: string;
  slides: IpPostSlide[];
}

export function defaultOverlayTemplateForPlatform(
  platformId: string,
  slideIndex: number
): PostOverlayTemplateId {
  if (platformId === 'wechat-moments') return 'clean-photo';
  if (platformId === 'wechat-official' || platformId === 'bilibili') {
    return slideIndex === 0 ? 'wechat-banner' : 'editorial';
  }
  if (platformId === 'instagram-x') return slideIndex === 0 ? 'editorial' : 'clean-photo';
  return slideIndex === 0 ? 'xhs-bold' : 'minimal-card';
}

/**
 * 渐进式披露上下文构建器（纯函数，便于单测）：
 * 仅加载 ip-post 阶段规划规范 .md + 当前选定的单份平台定位卡 .md + 精简场景目录摘要（不塞入无关平台或场景全文）。
 */
export function buildIpPostPlannerContext(params: {
  persona: PersonaEntity;
  platformId: string;
  topic: string;
  slideCount: number;
  aspectRatio: AspectRatio;
  realismSkillId?: string;
  platformDir?: string;
  sceneDir?: string;
  overlayDir?: string;
  styleOverlayDir?: string;
  realismSkillDir?: string;
}): {
  instructions: string;
  input: string;
  loadedOverlays: string[];
  platformName: string;
  realismSkillId?: string;
  realismSkillName?: string;
  realismSkill: PhotoRealismSkillMetadata | null;
} {
  const overlays = scanDiskOverlays({
    stage: 'ip-post',
    scopes: ['planning'],
    overlayDir: params.overlayDir,
  });
  const platform = getIpPlatformCardById(params.platformId, params.platformDir);
  const style = getVisualStyleOverlayById(
    params.persona.profile.visualStyle?.presetId,
    params.styleOverlayDir
  );
  const isRealisticStyle = !style || style.category === 'realistic';
  const realismSkill = isRealisticStyle
    ? resolvePhotoRealismSkill(params.realismSkillId, params.realismSkillDir, params.overlayDir)
    : null;
  const scenes = scanPhotoSceneTemplates(params.sceneDir);
  const sceneSummary = scenes
    .map((s) => `- \`${s.id}\`: ${s.name}（${s.tagline}）`)
    .join('\n');

  const sections: string[] = [];
  for (const ov of overlays) {
    sections.push(`## ${ov.name}\n${ov.content}`);
  }
  if (realismSkill) {
    sections.push(buildPhotoRealismPromptSection(realismSkill));
  }
  if (platform) {
    sections.push(
      `## 当前目标平台定位卡：${platform.name}（${platform.id} · 默认画幅 ${platform.defaultAspectRatio}）\n${platform.content}`
    );
  }
  if (sceneSummary) {
    sections.push(`## 可参考的场景目录摘要（按需挑选匹配 sceneId）\n${sceneSummary}`);
  }
  if (style && style.category !== 'realistic') {
    sections.push(`## 当前 IP 视觉画风（${style.name}）\n${style.content}`);
  }

  const strategy = resolvePersonaIpStrategy(params.persona, { platformDir: params.platformDir });
  const p = params.persona.profile;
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
      catchphrases: strategy.catchphrases,
      contentPillars: strategy.contentPillars,
      forbiddenWords: strategy.forbiddenWords,
    },
    personaLook: {
      gender: p.gender,
      ageAndIdentity: p.ageAndIdentity,
      archetype: p.archetype,
      hairstyleSummary: p.hairstyleSummary,
      outfitSummary: p.outfitSummary,
      colorPaletteNotes: p.colorPaletteNotes,
    },
    targetPlatform: platform
      ? { id: platform.id, name: platform.name, defaultAspectRatio: platform.defaultAspectRatio }
      : { id: params.platformId, name: params.platformId },
    aspectRatio: params.aspectRatio,
    slideCount: params.slideCount,
    topic: params.topic.trim(),
  };

  return {
    instructions: sections.join('\n\n'),
    input: JSON.stringify(inputPayload, null, 2),
    loadedOverlays: [
      ...overlays.map((o) => o.id),
      ...(realismSkill ? [`realism:${realismSkill.id}`] : []),
    ],
    platformName: platform?.name || params.platformId,
    realismSkillId: realismSkill?.id,
    realismSkillName: realismSkill?.shortLabel,
    realismSkill,
  };
}

interface RawPlannedSlide {
  role?: string;
  sceneId?: string;
  visualBrief?: string;
  imagePrompt?: string;
  overlayTemplate?: string;
  overlayTheme?: string;
  overlayPosition?: string;
  overlayBadge?: string;
  overlayHeadline?: string;
  overlaySubline?: string;
}

interface RawPlannedPost {
  title?: string;
  titleOptions?: unknown[];
  body?: string;
  hashtags?: unknown[];
  spokenScript?: string;
  slides?: RawPlannedSlide[];
}

export function normalizePlannedIpPost(
  raw: RawPlannedPost,
  opts: { topic: string; platformId: string; slideCount: number }
): PlannedIpPostDraft {
  const titleOptions = (Array.isArray(raw.titleOptions) ? raw.titleOptions : [])
    .map((t) => (typeof t === 'string' ? t.trim() : ''))
    .filter(Boolean)
    .slice(0, 5);
  const title = (typeof raw.title === 'string' && raw.title.trim()) || titleOptions[0] || opts.topic.slice(0, 26);
  if (!titleOptions.includes(title)) titleOptions.unshift(title);

  const hashtags = (Array.isArray(raw.hashtags) ? raw.hashtags : [])
    .map((h) => (typeof h === 'string' ? h.trim().replace(/^#+/, '') : ''))
    .filter(Boolean)
    .slice(0, 10);

  const rawSlides = Array.isArray(raw.slides) ? raw.slides : [];
  const targetCount = Math.max(1, Math.min(9, Math.round(opts.slideCount) || 3));
  const slides: IpPostSlide[] = [];

  for (let i = 0; i < targetCount; i++) {
    const item = rawSlides[i] || {};
    const defaultTpl = defaultOverlayTemplateForPlatform(opts.platformId, i);
    const tpl: PostOverlayTemplateId = VALID_TEMPLATES.has(
      item.overlayTemplate as PostOverlayTemplateId
    )
      ? (item.overlayTemplate as PostOverlayTemplateId)
      : defaultTpl;
    const theme: PostOverlayThemeId = VALID_THEMES.has(item.overlayTheme as PostOverlayThemeId)
      ? (item.overlayTheme as PostOverlayThemeId)
      : i === 0
        ? 'obsidian-gold'
        : 'warm-ivory';
    const role: PostSlideRole = VALID_ROLES.has(item.role as PostSlideRole)
      ? (item.role as PostSlideRole)
      : i === 0
        ? 'cover'
        : i === targetCount - 1 && targetCount > 2
          ? 'summary'
          : 'point';
    const defaultPos = tpl === 'wechat-banner' ? 'left' : i === 0 ? 'top' : 'bottom';
    const pos = VALID_POSITIONS.has(item.overlayPosition as 'top' | 'bottom' | 'left')
      ? (item.overlayPosition as 'top' | 'bottom' | 'left')
      : defaultPos;

    slides.push({
      id: `slide-${crypto.randomUUID().slice(0, 8)}`,
      index: i,
      role,
      sceneId: typeof item.sceneId === 'string' && item.sceneId.trim() ? item.sceneId.trim() : 'custom',
      visualBrief:
        (typeof item.visualBrief === 'string' && item.visualBrief.trim()) ||
        (i === 0 ? `${opts.topic} · 主角封面场景照` : `${opts.topic} · 第 ${i + 1} 页配图`),
      imagePrompt: (typeof item.imagePrompt === 'string' && item.imagePrompt.trim()) || undefined,
      generationStatus: 'idle',
      overlayTemplate: tpl,
      overlayTheme: theme,
      overlayPosition: pos,
      overlayBadge:
        tpl === 'clean-photo'
          ? ''
          : (typeof item.overlayBadge === 'string' ? item.overlayBadge.trim().slice(0, 16) : ''),
      overlayHeadline:
        tpl === 'clean-photo'
          ? ''
          : (typeof item.overlayHeadline === 'string' && item.overlayHeadline.trim().slice(0, 28)) ||
            (i === 0 ? title.slice(0, 18) : `要点 0${i}`),
      overlaySubline:
        tpl === 'clean-photo'
          ? ''
          : (typeof item.overlaySubline === 'string' ? item.overlaySubline.trim().slice(0, 56) : ''),
      overlayFontScale: 1,
    });
  }

  const body = (typeof raw.body === 'string' && raw.body.trim()) || opts.topic;
  const spokenScript =
    (typeof raw.spokenScript === 'string' && raw.spokenScript.trim()) ||
    body.replace(/\s+/g, ' ').slice(0, 110);

  return {
    title,
    titleOptions: titleOptions.slice(0, 4),
    body,
    hashtags,
    spokenScript,
    slides,
  };
}

export async function planIpPost(params: {
  persona: PersonaEntity;
  platformId: string;
  topic: string;
  slideCount: number;
  aspectRatio: AspectRatio;
  realismSkillId?: string;
  settings: ProviderSettings;
  signal?: AbortSignal;
}): Promise<PlannedIpPostDraft> {
  const ctx = buildIpPostPlannerContext({
    persona: params.persona,
    platformId: params.platformId,
    topic: params.topic,
    slideCount: params.slideCount,
    aspectRatio: params.aspectRatio,
    realismSkillId: params.realismSkillId,
  });

  const realismShelf = createPhotoRealismShelfTools(ctx.realismSkill);
  const { modelProvider, channel } = createAgentsModelProvider(params.settings, params.signal);
  const agent = new Agent({
    name: 'IpPostPlannerAgent',
    instructions: ctx.instructions,
    tools: realismShelf.tools,
  });
  const runner = new Runner({
    model: channel.modelName,
    modelProvider,
    workflowName: 'AvatorPlat-IpPostPlanner',
  });

  const maxTurns = realismShelf.tools.length > 0 ? 6 : 3;
  const result = await runner.run(agent, ctx.input, { maxTurns });
  const raw =
    typeof result.finalOutput === 'string'
      ? result.finalOutput
      : JSON.stringify(result.finalOutput ?? '');
  const parsed = tryParseJsonFromLlm<RawPlannedPost>(raw);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('爆款图文方案生成格式异常，请稍后重试');
  }

  return normalizePlannedIpPost(parsed, {
    topic: params.topic,
    platformId: params.platformId,
    slideCount: params.slideCount,
  });
}
