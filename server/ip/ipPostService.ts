import crypto from 'node:crypto';
import type {
  AspectRatio,
  IpPostEntity,
  IpPostSlide,
  PersonaEntity,
  PostOverlayTemplateId,
  PostOverlayThemeId,
  ProviderSettings,
  VisionQaReview,
} from '../types.js';
import { getEffectiveSettings, loadStore, mutateStore } from '../store.js';
import {
  computeIpPostContentSignature,
  getIpPlatformCardById,
  getVisualStyleOverlayById,
  PHOTO_REALISM_NONE_ID,
  resolvePhotoRealismSkill,
} from '../skills/skillRegistry.js';
import { planIpPost, type PlannedIpPostDraft } from '../agents/ipPostAgent.js';
import {
  buildPhotoShootReferenceSlots,
  planPhotoShootPrompt,
  runPhotoShootVisionQa,
} from '../agents/photoShootAgent.js';
import {
  generateImageWithProvider,
  type GeneratedImageResult,
} from '../providers/imageProvider.js';
import { normalizePhotoAspectRatio } from './photoShootService.js';

export interface IpPostDeps {
  planPostFn?: typeof planIpPost;
  planSlidePromptFn?: typeof planPhotoShootPrompt;
  generateImageFn?: typeof generateImageWithProvider;
  runQaFn?: typeof runPhotoShootVisionQa;
  customStorePath?: string;
  settingsOverride?: ProviderSettings;
}

const MAX_CONCURRENT_SLIDE_GENERATIONS = 3;

async function runWithConcurrency<T>(
  tasks: Array<() => Promise<T>>,
  concurrency: number
): Promise<void> {
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, tasks.length));
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < tasks.length) {
      const idx = cursor++;
      const fn = tasks[idx];
      if (fn) await fn();
    }
  });
  await Promise.all(workers);
}

export function listIpPosts(personaId?: string, customStorePath?: string): IpPostEntity[] {
  const all = loadStore(customStorePath).ipPosts || [];
  const cleanId = (personaId || '').trim();
  const filtered = cleanId ? all.filter((p) => p.personaId === cleanId) : all;
  return filtered.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getIpPostById(postId: string, customStorePath?: string): IpPostEntity | null {
  const all = loadStore(customStorePath).ipPosts || [];
  return all.find((p) => p.id === postId) || null;
}

function getPersonaFaceLockUrl(persona: PersonaEntity): string | undefined {
  const faceVariant =
    persona.variants.find(
      (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
    ) || null;
  const url = (
    faceVariant?.committedImageUrl ||
    faceVariant?.candidates[0]?.imageUrl ||
    persona.coverImageUrl ||
    ''
  ).trim();
  return url || undefined;
}

export interface CreatePlannedIpPostInput {
  personaId: string;
  platformId?: string;
  topic: string;
  slideCount?: number;
  aspectRatio?: AspectRatio;
  realismSkillId?: string;
}

export async function createPlannedIpPost(
  input: CreatePlannedIpPostInput,
  deps: IpPostDeps = {}
): Promise<IpPostEntity> {
  const store = loadStore(deps.customStorePath);
  const persona = store.personas.find((p) => p.id === input.personaId);
  if (!persona) throw new Error('所选个人 IP 不存在');

  const topic = (input.topic || '').trim();
  if (!topic) throw new Error('请输入图文选题或创作想法');

  const preferredPlatformId =
    (input.platformId || '').trim() ||
    persona.profile.ipStrategy?.primaryPlatforms?.[0] ||
    'xiaohongshu';
  const platform = getIpPlatformCardById(preferredPlatformId) || getIpPlatformCardById('xiaohongshu');
  const platformId = platform?.id || preferredPlatformId;
  const platformName = platform?.name || platformId;
  const aspectRatio = normalizePhotoAspectRatio(
    input.aspectRatio,
    platform?.defaultAspectRatio || '3:4'
  );
  const slideCount = Math.max(1, Math.min(6, Math.round(Number(input.slideCount) || 3)));

  const settings = deps.settingsOverride || getEffectiveSettings();
  const planFn = deps.planPostFn || planIpPost;

  const resolvedRealism = resolvePhotoRealismSkill(input.realismSkillId);
  const effectiveRealismId =
    (input.realismSkillId || '').trim().toLowerCase() === PHOTO_REALISM_NONE_ID
      ? PHOTO_REALISM_NONE_ID
      : resolvedRealism?.id;
  const effectiveRealismName = resolvedRealism?.shortLabel;

  const contentSignature = computeIpPostContentSignature({
    platformId,
    stylePresetId: persona.profile.visualStyle?.presetId,
    realismSkillId: effectiveRealismId,
  });

  const planned: PlannedIpPostDraft = await planFn({
    persona,
    platformId,
    topic,
    slideCount,
    aspectRatio,
    realismSkillId: effectiveRealismId,
    settings,
  });

  const now = new Date().toISOString();
  const entity: IpPostEntity = {
    id: `post-${crypto.randomUUID().slice(0, 8)}`,
    personaId: persona.id,
    personaName: persona.name,
    platformId,
    platformName,
    aspectRatio,
    topic,
    title: planned.title,
    titleOptions: planned.titleOptions,
    body: planned.body,
    hashtags: planned.hashtags,
    spokenScript: planned.spokenScript,
    visualStyle: persona.profile.visualStyle,
    realismSkillId: effectiveRealismId,
    realismSkillName: effectiveRealismName,
    contentSignature,
    slides: planned.slides,
    createdAt: now,
    updatedAt: now,
  };

  mutateStore((s) => {
    if (!Array.isArray(s.ipPosts)) s.ipPosts = [];
    s.ipPosts.unshift(entity);
  }, deps.customStorePath);

  return entity;
}

/**
 * 整组写真零消耗带去图文工坊：
 * 直接复用某组已拍好的多场景写真图片，由图文主编 Agent 按目标平台自动配齐爆款标题、正文、标签、
 * 配套口播脚本与每一页的实时叠字标题，0 生图额度消耗。
 */
export async function createIpPostFromPhotoShoot(
  input: {
    shootId: string;
    platformId?: string;
    customTopic?: string;
    /** 可选：自主运营或人工精排传入的有序候选图 ID，会校验归属、去重与 QA 状态；未传时保留旧行为（取前 6 张有图候选） */
    orderedCandidateIds?: string[];
    layoutMode?: 'life_album' | 'knowledge_card';
  },
  deps: IpPostDeps = {}
): Promise<IpPostEntity> {
  const store = loadStore(deps.customStorePath);
  const shoot = (store.photoShoots || []).find((s) => s.id === input.shootId);
  if (!shoot) throw new Error('场景写真记录不存在');

  let readyPhotos = shoot.candidates.filter((c) => Boolean(c.imageUrl)).slice(0, 6);
  if (Array.isArray(input.orderedCandidateIds) && input.orderedCandidateIds.length > 0) {
    const byId = new Map(shoot.candidates.map((c) => [c.id, c]));
    const seen = new Set<string>();
    const picked: typeof readyPhotos = [];
    for (const rawId of input.orderedCandidateIds) {
      const cid = String(rawId || '').trim();
      if (!cid) continue;
      if (seen.has(cid)) {
        throw new Error(`候选图列表包含重复 ID：${cid}`);
      }
      const hit = byId.get(cid);
      if (!hit) {
        throw new Error(`候选图 ${cid} 不属于当前场景写真（${shoot.id}）`);
      }
      if (!hit.imageUrl) {
        throw new Error(`候选图 ${cid} 尚未生成可用图片`);
      }
      seen.add(cid);
      picked.push(hit);
    }
    if (picked.length === 0) {
      throw new Error('所选候选图列表为空');
    }
    readyPhotos = picked.slice(0, 9);
  }
  if (readyPhotos.length === 0) {
    throw new Error('该组写真还没有已生成的图片，请等待出图完成后再带去图文工坊');
  }

  const persona = store.personas.find((p) => p.id === shoot.personaId);
  if (!persona) throw new Error('关联的个人 IP 不存在');

  const preferredPlatformId =
    (input.platformId || '').trim() ||
    shoot.platformId ||
    persona.profile.ipStrategy?.primaryPlatforms?.[0] ||
    'xiaohongshu';
  const platform = getIpPlatformCardById(preferredPlatformId) || getIpPlatformCardById('xiaohongshu');
  const platformId = platform?.id || preferredPlatformId;
  const platformName = platform?.name || platformId;

  const shotLines = readyPhotos
    .map((c, idx) => `图${idx + 1}：${c.shotTitle || shoot.sceneName}${c.sceneDetail ? `（${c.sceneDetail}）` : ''}`)
    .join('；');
  const topic =
    (input.customTopic || '').trim() ||
    `${shoot.title}${shoot.directorSummary ? `｜${shoot.directorSummary}` : ''}（已有 ${readyPhotos.length} 张同人实拍场景图：${shotLines}）`;

  const settings = deps.settingsOverride || getEffectiveSettings();
  const planFn = deps.planPostFn || planIpPost;
  const contentSignature = computeIpPostContentSignature({
    platformId,
    stylePresetId: persona.profile.visualStyle?.presetId,
    realismSkillId: shoot.realismSkillId,
  });

  const planned: PlannedIpPostDraft = await planFn({
    persona,
    platformId,
    topic,
    slideCount: readyPhotos.length,
    aspectRatio: shoot.aspectRatio,
    realismSkillId: shoot.realismSkillId,
    settings,
  });

  // 将已拍好的真实写真图直接绑定到每一页底图（零生图消耗）
  const isLifeAlbum = input.layoutMode === 'life_album';
  const slides: IpPostSlide[] = readyPhotos.map((photo, idx) => {
    const sl = planned.slides[idx] || planned.slides[planned.slides.length - 1]!;
    return {
      ...sl,
      id: sl?.id && idx < planned.slides.length ? sl.id : `slide-${crypto.randomUUID().slice(0, 8)}`,
      index: idx,
      role: idx === 0 ? 'cover' : idx === readyPhotos.length - 1 && readyPhotos.length > 2 ? 'summary' : 'scene',
      sceneId: shoot.sceneId || sl?.sceneId || 'custom',
      visualBrief: photo.shotTitle
        ? `${photo.shotTitle}${photo.sceneDetail ? ` · ${photo.sceneDetail}` : ''}`.slice(0, 140)
        : sl?.visualBrief || `第 ${idx + 1} 张成片`,
      imageUrl: photo.imageUrl,
      generationStatus: 'ready',
      generationError: undefined,
      qaReview: photo.qaReview,
      // 生活相册不强制添加大字海报封面
      overlayTemplate: isLifeAlbum ? 'clean-photo' : sl?.overlayTemplate || 'xhs-bold',
      overlayHeadline: isLifeAlbum ? '' : sl?.overlayHeadline || '',
      overlaySubline: isLifeAlbum ? '' : sl?.overlaySubline || '',
      overlayBadge: isLifeAlbum ? '' : sl?.overlayBadge || '',
    };
  });

  const now = new Date().toISOString();
  const entity: IpPostEntity = {
    id: `post-${crypto.randomUUID().slice(0, 8)}`,
    personaId: persona.id,
    personaName: persona.name,
    platformId,
    platformName,
    aspectRatio: shoot.aspectRatio,
    topic: (input.customTopic || '').trim() || shoot.title,
    title: planned.title,
    titleOptions: planned.titleOptions,
    body: planned.body,
    hashtags: planned.hashtags,
    spokenScript: planned.spokenScript,
    visualStyle: persona.profile.visualStyle,
    realismSkillId: shoot.realismSkillId,
    realismSkillName: shoot.realismSkillName,
    contentSignature,
    slides,
    createdAt: now,
    updatedAt: now,
  };

  mutateStore((s) => {
    if (!Array.isArray(s.ipPosts)) s.ipPosts = [];
    s.ipPosts.unshift(entity);
  }, deps.customStorePath);

  return entity;
}

function scheduleAsyncSlideQa(params: {
  postId: string;
  slides: Array<{ id: string; imageUrl: string; visualBrief: string }>;
  faceLockImageUrl?: string;
  aspectRatio: AspectRatio;
  visualStyle?: PersonaEntity['profile']['visualStyle'];
  realismSkillId?: string;
  settings: ProviderSettings;
  runQaFn: typeof runPhotoShootVisionQa;
  customStorePath?: string;
}): Promise<void> {
  const tasks = params.slides.map(async (sl) => {
    let review: VisionQaReview;
    try {
      review = await params.runQaFn({
        candidateImageUrl: sl.imageUrl,
        faceLockImageUrl: params.faceLockImageUrl,
        sceneName: sl.visualBrief,
        aspectRatio: params.aspectRatio,
        visualStyle: params.visualStyle,
        realismSkillId: params.realismSkillId,
        settings: params.settings,
      });
    } catch (err) {
      review = {
        status: 'error',
        summary: `异步视觉质检异常：${err instanceof Error ? err.message : '未知错误'}`,
        issues: [],
        checkedAt: new Date().toISOString(),
        rubricSource: 'ip-photo-qa',
      };
    }
    try {
      mutateStore((s) => {
        const post = (s.ipPosts || []).find((p) => p.id === params.postId);
        if (!post) return;
        const target = post.slides.find((x) => x.id === sl.id);
        if (!target) return;
        target.qaReview = review;
        post.updatedAt = new Date().toISOString();
      }, params.customStorePath);
    } catch {
      // ignore if deleted
    }
  });
  return Promise.allSettled(tasks).then(() => undefined);
}

/**
 * 确定本次需要生成底图的目标页清单（用于先计算精准扣费次数）。
 */
export function resolveTargetSlidesForGeneration(
  post: IpPostEntity,
  slideIds?: string[]
): IpPostSlide[] {
  if (Array.isArray(slideIds) && slideIds.length > 0) {
    const wanted = new Set(slideIds);
    return post.slides.filter((s) => wanted.has(s.id));
  }
  const missing = post.slides.filter((s) => !s.imageUrl);
  return missing.length > 0 ? missing : post.slides;
}

export function markIpPostSlidesGenerating(
  postId: string,
  slideIds: string[],
  customStorePath?: string
): IpPostEntity | null {
  let updated: IpPostEntity | null = null;
  mutateStore((s) => {
    const p = (s.ipPosts || []).find((x) => x.id === postId);
    if (!p) return;
    const idSet = new Set(slideIds);
    for (const sl of p.slides) {
      if (idSet.has(sl.id)) {
        sl.generationStatus = 'generating';
        sl.generationError = undefined;
      }
    }
    p.updatedAt = new Date().toISOString();
    updated = { ...p, slides: p.slides.map((sl) => ({ ...sl })) };
  }, customStorePath);
  return updated;
}

/**
 * 并发为图文笔记的指定页（或全部待出图页）生成锁脸场景底图：
 * - 自动绑定 <Picture 1> 锁脸母版；
 * - 生成后立即落盘返回原图（先展示），后台异步执行 Vision QA 挂黄牌。
 */
export async function generateIpPostSlideImages(
  params: {
    postId: string;
    slideIds?: string[];
    realismSkillId?: string;
  },
  deps: IpPostDeps = {}
): Promise<{
  post: IpPostEntity;
  generatedSlideIds: string[];
  succeededCount: number;
  failedCount: number;
  qaPromise: Promise<void>;
}> {
  const store = loadStore(deps.customStorePath);
  const post = (store.ipPosts || []).find((p) => p.id === params.postId);
  if (!post) throw new Error('图文笔记不存在');

  const persona = store.personas.find((p) => p.id === post.personaId);
  if (!persona) throw new Error('关联的个人 IP 不存在');

  const targets = resolveTargetSlidesForGeneration(post, params.slideIds);
  if (targets.length === 0) {
    throw new Error('没有需要生成配图的页面');
  }

  const hasExplicitOverride = typeof params.realismSkillId === 'string' && params.realismSkillId.trim().length > 0;
  const requestedRealismId = hasExplicitOverride ? params.realismSkillId!.trim() : post.realismSkillId;
  const resolvedRealism = resolvePhotoRealismSkill(requestedRealismId);
  const styleOverlay = getVisualStyleOverlayById(persona.profile.visualStyle?.presetId);
  const isRealisticStyle = !styleOverlay || styleOverlay.category === 'realistic';
  const effectiveRealismId =
    (requestedRealismId || '').trim().toLowerCase() === PHOTO_REALISM_NONE_ID
      ? PHOTO_REALISM_NONE_ID
      : resolvedRealism?.id;
  const effectiveRealismName = resolvedRealism?.shortLabel;
  const realismDegrade =
    isRealisticStyle && resolvedRealism && resolvedRealism.degradePreset !== 'off'
      ? { preset: resolvedRealism.degradePreset, strength: resolvedRealism.degradeStrength }
      : undefined;
  const realismChanged =
    hasExplicitOverride && effectiveRealismId !== (post.realismSkillId || undefined);

  const settings = deps.settingsOverride || getEffectiveSettings();
  const genFn = deps.generateImageFn || generateImageWithProvider;
  const planSlideFn = deps.planSlidePromptFn || planPhotoShootPrompt;
  const qaFn = deps.runQaFn || runPhotoShootVisionQa;

  const slots = buildPhotoShootReferenceSlots({ persona });
  const referenceUrls = slots.map((s) => s.imageUrl);
  const cropRightFaceUrls = new Set(
    slots.filter((s) => s.cropRightFace).map((s) => s.imageUrl)
  );

  // 标记生成中（若切换了去 AI 感 Skill，同步更新记录）
  mutateStore((s) => {
    const p = (s.ipPosts || []).find((x) => x.id === params.postId);
    if (!p) return;
    if (effectiveRealismId) {
      p.realismSkillId = effectiveRealismId;
      p.realismSkillName = effectiveRealismName;
    }
    const idSet = new Set(targets.map((t) => t.id));
    for (const sl of p.slides) {
      if (idSet.has(sl.id)) {
        sl.generationStatus = 'generating';
        sl.generationError = undefined;
      }
    }
    p.updatedAt = new Date().toISOString();
  }, deps.customStorePath);

  type SlideExecOutcome =
    | { ok: true; slideId: string; image: GeneratedImageResult; prompt: string; visualBrief: string }
    | { ok: false; slideId: string; error: string };

  const orderedOutcomes: Array<SlideExecOutcome | null> = new Array(targets.length).fill(null);

  const tasks = targets.map((slide, idx) => async () => {
    try {
      let prompt = realismChanged ? '' : (slide.imagePrompt || '').trim();
      if (!prompt) {
        const planned = await planSlideFn({
          persona,
          sceneId: slide.sceneId && slide.sceneId !== 'custom' ? slide.sceneId : undefined,
          platformId: post.platformId,
          aspectRatio: post.aspectRatio,
          customPromptNote: slide.visualBrief,
          realismSkillId: effectiveRealismId,
          slots,
          settings,
        });
        prompt = planned.imagePrompt;
      }
      const image = await genFn({
        prompt,
        aspectRatio: post.aspectRatio,
        referenceUrls,
        cropRightFaceUrls: cropRightFaceUrls.size > 0 ? cropRightFaceUrls : undefined,
        inputFidelity: referenceUrls.length > 0 ? 'high' : undefined,
        quality: isRealisticStyle ? 'high' : undefined,
        realismDegrade,
        settings,
      });

      const finishedAt = new Date().toISOString();
      orderedOutcomes[idx] = {
        ok: true,
        slideId: slide.id,
        image,
        prompt,
        visualBrief: slide.visualBrief,
      };

      // 单张完成立刻落盘，前端轮询可逐张实时展示，不必等待整组最慢的一张
      mutateStore((s) => {
        const p = (s.ipPosts || []).find((x) => x.id === params.postId);
        if (!p) return;
        const sl = p.slides.find((x) => x.id === slide.id);
        if (!sl) return;
        sl.imageUrl = image.imageUrl;
        sl.imagePrompt = prompt;
        sl.generationStatus = 'ready';
        sl.generationError = undefined;
        sl.qaReview = settings.enableVisionQa
          ? {
              status: 'pending',
              summary: '正在后台执行视觉质检，成图已可立即排版导出…',
              issues: [],
              checkedAt: finishedAt,
              rubricSource: 'ip-photo-qa',
            }
          : undefined;
        p.updatedAt = finishedAt;
      }, deps.customStorePath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '配图生成失败';
      orderedOutcomes[idx] = { ok: false, slideId: slide.id, error: msg };
      mutateStore((s) => {
        const p = (s.ipPosts || []).find((x) => x.id === params.postId);
        if (!p) return;
        const sl = p.slides.find((x) => x.id === slide.id);
        if (!sl) return;
        sl.generationStatus = 'error';
        sl.generationError = msg;
        p.updatedAt = new Date().toISOString();
      }, deps.customStorePath);
    }
  });

  await runWithConcurrency(tasks, MAX_CONCURRENT_SLIDE_GENERATIONS);

  const generatedSlideIds: string[] = [];
  const qaTargets: Array<{ id: string; imageUrl: string; visualBrief: string }> = [];
  const errors: string[] = [];

  for (const outcome of orderedOutcomes) {
    if (!outcome) continue;
    if (outcome.ok) {
      generatedSlideIds.push(outcome.slideId);
      qaTargets.push({
        id: outcome.slideId,
        imageUrl: outcome.image.imageUrl,
        visualBrief: outcome.visualBrief,
      });
    } else {
      errors.push(outcome.error);
    }
  }

  const latest = getIpPostById(params.postId, deps.customStorePath);
  const updatedPost: IpPostEntity = latest || post;

  if (generatedSlideIds.length === 0) {
    throw new Error(errors[0] || '图文配图生成失败，请稍后重试');
  }

  const qaPromise =
    settings.enableVisionQa && qaTargets.length > 0
      ? scheduleAsyncSlideQa({
          postId: post.id,
          slides: qaTargets,
          faceLockImageUrl: getPersonaFaceLockUrl(persona),
          aspectRatio: post.aspectRatio,
          visualStyle: post.visualStyle,
          realismSkillId: effectiveRealismId,
          settings,
          runQaFn: qaFn,
          customStorePath: deps.customStorePath,
        })
      : Promise.resolve();

  return {
    post: updatedPost,
    generatedSlideIds,
    succeededCount: generatedSlideIds.length,
    failedCount: targets.length - generatedSlideIds.length,
    qaPromise,
  };
}

export interface UpdateIpPostSlidePatch {
  id: string;
  visualBrief?: string;
  imageUrl?: string;
  overlayTemplate?: PostOverlayTemplateId;
  overlayTheme?: PostOverlayThemeId;
  overlayPosition?: 'top' | 'bottom' | 'left';
  overlayBadge?: string;
  overlayHeadline?: string;
  overlaySubline?: string;
  overlayFontScale?: number;
}

export function updateIpPost(
  postId: string,
  patch: {
    title?: string;
    body?: string;
    hashtags?: string[];
    spokenScript?: string;
    starred?: boolean;
    realismSkillId?: string;
    slides?: UpdateIpPostSlidePatch[];
  },
  customStorePath?: string
): IpPostEntity | null {
  let updated: IpPostEntity | null = null;
  mutateStore((s) => {
    const p = (s.ipPosts || []).find((x) => x.id === postId);
    if (!p) return;

    if (typeof patch.title === 'string') p.title = patch.title.trim().slice(0, 80);
    if (typeof patch.body === 'string') p.body = patch.body.slice(0, 8000);
    if (Array.isArray(patch.hashtags)) {
      p.hashtags = patch.hashtags
        .map((h) => String(h).trim().replace(/^#+/, '').slice(0, 30))
        .filter(Boolean)
        .slice(0, 12);
    }
    if (typeof patch.spokenScript === 'string') {
      p.spokenScript = patch.spokenScript.slice(0, 1200);
    }
    if (typeof patch.starred === 'boolean') p.starred = patch.starred;
    if (typeof patch.realismSkillId === 'string' && patch.realismSkillId.trim()) {
      const clean = patch.realismSkillId.trim();
      if (clean.toLowerCase() === PHOTO_REALISM_NONE_ID) {
        p.realismSkillId = PHOTO_REALISM_NONE_ID;
        p.realismSkillName = undefined;
      } else {
        const matched = resolvePhotoRealismSkill(clean);
        if (matched) {
          p.realismSkillId = matched.id;
          p.realismSkillName = matched.shortLabel;
        }
      }
    }

    if (Array.isArray(patch.slides)) {
      for (const sp of patch.slides) {
        const target = p.slides.find((sl) => sl.id === sp.id);
        if (!target) continue;
        if (typeof sp.visualBrief === 'string') target.visualBrief = sp.visualBrief.trim().slice(0, 160);
        if (typeof sp.imageUrl === 'string' && sp.imageUrl.startsWith('/media/')) {
          target.imageUrl = sp.imageUrl;
          target.generationStatus = 'ready';
          target.generationError = undefined;
        }
        if (sp.overlayTemplate) target.overlayTemplate = sp.overlayTemplate;
        if (sp.overlayTheme) target.overlayTheme = sp.overlayTheme;
        if (sp.overlayPosition) target.overlayPosition = sp.overlayPosition;
        if (typeof sp.overlayBadge === 'string') target.overlayBadge = sp.overlayBadge.slice(0, 24);
        if (typeof sp.overlayHeadline === 'string') {
          target.overlayHeadline = sp.overlayHeadline.slice(0, 48);
        }
        if (typeof sp.overlaySubline === 'string') {
          target.overlaySubline = sp.overlaySubline.slice(0, 96);
        }
        if (typeof sp.overlayFontScale === 'number' && Number.isFinite(sp.overlayFontScale)) {
          target.overlayFontScale = Math.max(0.75, Math.min(1.5, sp.overlayFontScale));
        }
      }
    }

    p.updatedAt = new Date().toISOString();
    updated = { ...p, slides: p.slides.map((sl) => ({ ...sl })) };
  }, customStorePath);
  return updated;
}

export function deleteIpPost(postId: string, customStorePath?: string): boolean {
  let deleted = false;
  mutateStore((s) => {
    if (!Array.isArray(s.ipPosts)) return;
    const idx = s.ipPosts.findIndex((x) => x.id === postId);
    if (idx >= 0) {
      s.ipPosts.splice(idx, 1);
      deleted = true;
    }
  }, customStorePath);
  return deleted;
}
