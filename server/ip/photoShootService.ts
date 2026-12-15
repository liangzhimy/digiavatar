import crypto from 'node:crypto';
import type {
  AspectRatio,
  CandidateImage,
  IpPhotoShootEntity,
  PersonaEntity,
  ProviderSettings,
  VisionQaReview,
} from '../types.js';
import { getEffectiveSettings, loadStore, mutateStore } from '../store.js';
import {
  computePhotoShootContentSignature,
  getIpPlatformCardById,
  getPhotoSceneTemplateById,
} from '../skills/skillRegistry.js';
import {
  buildPhotoShootReferenceSlots,
  planPhotoShootPrompt,
  runPhotoShootVisionQa,
  type PhotoShootPlanResult,
  type PhotoShootReferenceSlot,
} from '../agents/photoShootAgent.js';
import {
  generateImageWithProvider,
  saveDataUrlToMedia,
  type GeneratedImageResult,
} from '../providers/imageProvider.js';

export interface PhotoShootDeps {
  planPromptFn?: typeof planPhotoShootPrompt;
  generateImageFn?: typeof generateImageWithProvider;
  runQaFn?: typeof runPhotoShootVisionQa;
  customStorePath?: string;
  settingsOverride?: ProviderSettings;
}

const VALID_RATIOS = new Set<AspectRatio>(['16:9', '3:4', '4:3', '9:16', '1:1']);

export function normalizePhotoAspectRatio(
  raw: unknown,
  fallback: AspectRatio = '3:4'
): AspectRatio {
  return typeof raw === 'string' && VALID_RATIOS.has(raw as AspectRatio)
    ? (raw as AspectRatio)
    : fallback;
}

export function listPhotoShoots(
  personaId?: string,
  customStorePath?: string
): IpPhotoShootEntity[] {
  const all = loadStore(customStorePath).photoShoots || [];
  const cleanId = (personaId || '').trim();
  const filtered = cleanId ? all.filter((s) => s.personaId === cleanId) : all;
  return filtered.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getPhotoShootById(
  shootId: string,
  customStorePath?: string
): IpPhotoShootEntity | null {
  const all = loadStore(customStorePath).photoShoots || [];
  return all.find((s) => s.id === shootId) || null;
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

function scheduleAsyncPhotoQa(params: {
  shootId: string;
  candidates: CandidateImage[];
  faceLockImageUrl?: string;
  productImageUrl?: string;
  sceneName: string;
  aspectRatio: AspectRatio;
  visualStyle?: PersonaEntity['profile']['visualStyle'];
  settings: ProviderSettings;
  runQaFn: typeof runPhotoShootVisionQa;
  customStorePath?: string;
}): Promise<void> {
  const tasks = params.candidates.map(async (cand) => {
    let review: VisionQaReview;
    try {
      review = await params.runQaFn({
        candidateImageUrl: cand.imageUrl,
        faceLockImageUrl: params.faceLockImageUrl,
        productImageUrl: params.productImageUrl,
        sceneName: params.sceneName,
        aspectRatio: params.aspectRatio,
        visualStyle: params.visualStyle,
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
      mutateStore((store) => {
        const shoot = (store.photoShoots || []).find((s) => s.id === params.shootId);
        if (!shoot) return;
        const target = shoot.candidates.find((c) => c.id === cand.id);
        if (!target) return;
        target.qaReview = review;
        shoot.updatedAt = new Date().toISOString();
      }, params.customStorePath);
    } catch {
      // ignore if shoot was deleted before QA finished
    }
  });
  return Promise.allSettled(tasks).then(() => undefined);
}

export interface CreatePhotoShootInput {
  personaId: string;
  sceneId?: string;
  platformId?: string;
  aspectRatio?: AspectRatio;
  outfitVariantId?: string;
  outfitNote?: string;
  customPromptNote?: string;
  productImageUrl?: string;
  productName?: string;
  batchCount?: 1 | 2 | 4;
}

export interface CreatePhotoShootOutput {
  shoot: IpPhotoShootEntity;
  executedCandidates: CandidateImage[];
  succeededCount: number;
  failedCount: number;
  qaPromise: Promise<void>;
}

/**
 * 创建并并发生成一组个人 IP 场景写真：
 * 1) 动态加载当前场景 .md + 目标平台 .md + 去棚拍实拍规则 Overlay；
 * 2) 并发执行 batchCount (1/2/4) 次图生图；
 * 3) 先落盘并立即返回原图（零阻塞展示），后台异步执行 Vision QA 挂黄牌建议。
 */
export async function createAndGeneratePhotoShoot(
  input: CreatePhotoShootInput,
  deps: PhotoShootDeps = {}
): Promise<CreatePhotoShootOutput> {
  const store = loadStore(deps.customStorePath);
  const persona = store.personas.find((p) => p.id === input.personaId);
  if (!persona) {
    throw new Error('所选个人 IP 不存在');
  }

  const scene = input.sceneId ? getPhotoSceneTemplateById(input.sceneId) : null;
  const customNote = (input.customPromptNote || '').trim();
  if (!scene && !customNote) {
    throw new Error('请选择一个场景模板，或填写自定义拍摄场景描述');
  }

  const platform = input.platformId ? getIpPlatformCardById(input.platformId) : null;
  const fallbackRatio: AspectRatio =
    platform?.defaultAspectRatio || scene?.recommendedRatios[0] || '3:4';
  const aspectRatio = normalizePhotoAspectRatio(input.aspectRatio, fallbackRatio);
  const batchCount: 1 | 2 | 4 =
    input.batchCount === 4 ? 4 : input.batchCount === 2 ? 2 : 1;

  let productImageUrl = (input.productImageUrl || '').trim() || undefined;
  if (productImageUrl && productImageUrl.startsWith('data:image/')) {
    productImageUrl = await saveDataUrlToMedia(productImageUrl, 'shoot-product');
  }
  const productName = (input.productName || '').trim().slice(0, 60) || undefined;
  const outfitNote = (input.outfitNote || '').trim().slice(0, 200) || undefined;

  const slots: PhotoShootReferenceSlot[] = buildPhotoShootReferenceSlots({
    persona,
    outfitVariantId: input.outfitVariantId,
    productImageUrl,
    productName,
  });

  const settings = deps.settingsOverride || getEffectiveSettings();
  const planFn = deps.planPromptFn || planPhotoShootPrompt;
  const genFn = deps.generateImageFn || generateImageWithProvider;
  const qaFn = deps.runQaFn || runPhotoShootVisionQa;

  const contentSignature = computePhotoShootContentSignature({
    sceneId: scene?.id || 'custom',
    platformId: platform?.id,
    stylePresetId: persona.profile.visualStyle?.presetId,
  });

  const planned: PhotoShootPlanResult = await planFn({
    persona,
    sceneId: scene?.id,
    platformId: platform?.id,
    aspectRatio,
    outfitNote,
    customPromptNote: customNote || undefined,
    slots,
    settings,
  });

  const now = new Date().toISOString();
  const shootId = `shoot-${crypto.randomUUID().slice(0, 8)}`;
  const sceneName = scene?.name || '自定义场景';
  const title = `${sceneName}${platform ? ` · ${platform.shortLabel}` : ''}`;

  const draftShoot: IpPhotoShootEntity = {
    id: shootId,
    personaId: persona.id,
    personaName: persona.name,
    title,
    sceneId: scene?.id || 'custom',
    sceneName,
    platformId: platform?.id,
    platformName: platform?.name,
    aspectRatio,
    outfitVariantId: input.outfitVariantId || undefined,
    outfitNote,
    customPromptNote: customNote || undefined,
    productImageUrl,
    productName,
    visualStyle: persona.profile.visualStyle,
    directorPrompt: planned.imagePrompt,
    contentSignature,
    directorSummary: planned.directorSummary,
    candidates: [],
    generationStatus: 'generating',
    createdAt: now,
    updatedAt: now,
  };

  mutateStore((s) => {
    if (!Array.isArray(s.photoShoots)) s.photoShoots = [];
    s.photoShoots.unshift(draftShoot);
  }, deps.customStorePath);

  const referenceUrls = slots.map((s) => s.imageUrl);
  const cropRightFaceUrls = new Set(
    slots.filter((s) => s.cropRightFace).map((s) => s.imageUrl)
  );

    const results = await Promise.allSettled<GeneratedImageResult>(
    Array.from({ length: batchCount }, () =>
      genFn({
        prompt: planned.imagePrompt,
        aspectRatio,
        referenceUrls,
        cropRightFaceUrls: cropRightFaceUrls.size > 0 ? cropRightFaceUrls : undefined,
        inputFidelity: referenceUrls.length > 0 ? 'high' : undefined,
        settings,
      })
    )
  );

  const finishAt = new Date().toISOString();
  const executedCandidates: CandidateImage[] = [];
  const errors: string[] = [];

  for (const r of results) {
    if (r.status === 'fulfilled') {
      executedCandidates.push({
        id: `pcand-${crypto.randomUUID().slice(0, 8)}`,
        imageUrl: r.value.imageUrl,
        prompt: planned.imagePrompt,
        viewSpec: `${sceneName} (${aspectRatio})`,
        aspectRatio,
        skillIdUsed: `photo-scene:${scene?.id || 'custom'}`,
        skillHashSignature: contentSignature,
        modelLabel: r.value.modelLabel,
        referenceUrls,
        qaReview: settings.enableVisionQa
          ? {
              status: 'pending',
              summary: '正在后台执行视觉质检，原图已可直接使用…',
              issues: [],
              checkedAt: finishAt,
              rubricSource: 'ip-photo-qa',
            }
          : undefined,
        createdAt: finishAt,
      });
    } else {
      errors.push(r.reason instanceof Error ? r.reason.message : '生图失败');
    }
  }

  let savedShoot: IpPhotoShootEntity = draftShoot;
  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === shootId);
    if (!target) return;
    target.candidates = [...executedCandidates, ...target.candidates];
    if (executedCandidates[0]) {
      target.selectedCandidateId = executedCandidates[0].id;
    }
    target.generationStatus = executedCandidates.length > 0 ? 'ready' : 'error';
    target.generationError =
      executedCandidates.length === 0 ? errors[0] || '场景写真生成失败' : undefined;
    target.updatedAt = finishAt;
    savedShoot = { ...target, candidates: [...target.candidates] };
  }, deps.customStorePath);

  if (executedCandidates.length === 0) {
    throw new Error(errors[0] || '场景写真生成失败，请稍后重试');
  }

  const qaPromise = settings.enableVisionQa
    ? scheduleAsyncPhotoQa({
        shootId,
        candidates: executedCandidates,
        faceLockImageUrl: getPersonaFaceLockUrl(persona),
        productImageUrl,
        sceneName,
        aspectRatio,
        visualStyle: persona.profile.visualStyle,
        settings,
        runQaFn: qaFn,
        customStorePath: deps.customStorePath,
      })
    : Promise.resolve();

  return {
    shoot: savedShoot,
    executedCandidates,
    succeededCount: executedCandidates.length,
    failedCount: batchCount - executedCandidates.length,
    qaPromise,
  };
}

/**
 * 异步非阻塞拍摄任务入口（彻底避免 2~3 分钟生图触发浏览器/代理超时）：
 * 同步校验并落盘 generating 状态记录后立即返回，后台完成策划→并发出图→部分失败退费→异步 QA。
 */
export async function startPhotoShootBackgroundJob(
  input: CreatePhotoShootInput,
  hooks: {
    onFinished?: (res: { succeededCount: number; failedCount: number }) => void;
    onError?: (err: unknown) => void;
  } = {},
  deps: PhotoShootDeps = {}
): Promise<{ shoot: IpPhotoShootEntity; completionPromise: Promise<void> }> {
  const store = loadStore(deps.customStorePath);
  const persona = store.personas.find((p) => p.id === input.personaId);
  if (!persona) {
    throw new Error('所选个人 IP 不存在');
  }
  const scene = input.sceneId ? getPhotoSceneTemplateById(input.sceneId) : null;
  const customNote = (input.customPromptNote || '').trim();
  if (!scene && !customNote) {
    throw new Error('请选择一个场景模板，或填写自定义拍摄场景描述');
  }

  const platform = input.platformId ? getIpPlatformCardById(input.platformId) : null;
  const fallbackRatio: AspectRatio =
    platform?.defaultAspectRatio || scene?.recommendedRatios[0] || '3:4';
  const aspectRatio = normalizePhotoAspectRatio(input.aspectRatio, fallbackRatio);
  const batchCount: 1 | 2 | 4 =
    input.batchCount === 4 ? 4 : input.batchCount === 2 ? 2 : 1;

  let productImageUrl = (input.productImageUrl || '').trim() || undefined;
  if (productImageUrl && productImageUrl.startsWith('data:image/')) {
    productImageUrl = await saveDataUrlToMedia(productImageUrl, 'shoot-product');
  }
  const productName = (input.productName || '').trim().slice(0, 60) || undefined;
  const outfitNote = (input.outfitNote || '').trim().slice(0, 200) || undefined;

  const now = new Date().toISOString();
  const shootId = `shoot-${crypto.randomUUID().slice(0, 8)}`;
  const sceneName = scene?.name || '自定义场景';
  const title = `${sceneName}${platform ? ` · ${platform.shortLabel}` : ''}`;
  const contentSignature = computePhotoShootContentSignature({
    sceneId: scene?.id || 'custom',
    platformId: platform?.id,
    stylePresetId: persona.profile.visualStyle?.presetId,
  });

  const draftShoot: IpPhotoShootEntity = {
    id: shootId,
    personaId: persona.id,
    personaName: persona.name,
    title,
    sceneId: scene?.id || 'custom',
    sceneName,
    platformId: platform?.id,
    platformName: platform?.name,
    aspectRatio,
    outfitVariantId: input.outfitVariantId || undefined,
    outfitNote,
    customPromptNote: customNote || undefined,
    productImageUrl,
    productName,
    visualStyle: persona.profile.visualStyle,
    contentSignature,
    directorSummary: `正在策划「${sceneName}」拍摄方案并并发生成 ${batchCount} 张写真…`,
    candidates: [],
    generationStatus: 'generating',
    createdAt: now,
    updatedAt: now,
  };

  mutateStore((s) => {
    if (!Array.isArray(s.photoShoots)) s.photoShoots = [];
    s.photoShoots.unshift(draftShoot);
  }, deps.customStorePath);

  const settings = deps.settingsOverride || getEffectiveSettings();
  const planFn = deps.planPromptFn || planPhotoShootPrompt;
  const genFn = deps.generateImageFn || generateImageWithProvider;
  const qaFn = deps.runQaFn || runPhotoShootVisionQa;
  const slots = buildPhotoShootReferenceSlots({
    persona,
    outfitVariantId: input.outfitVariantId,
    productImageUrl,
    productName,
  });
  const referenceUrls = slots.map((s) => s.imageUrl);
  const cropRightFaceUrls = new Set(
    slots.filter((s) => s.cropRightFace).map((s) => s.imageUrl)
  );

  const completionPromise = (async () => {
    try {
      const planned = await planFn({
        persona,
        sceneId: scene?.id,
        platformId: platform?.id,
        aspectRatio,
        outfitNote,
        customPromptNote: customNote || undefined,
        slots,
        settings,
      });

      mutateStore((s) => {
        const target = (s.photoShoots || []).find((x) => x.id === shootId);
        if (!target) return;
        target.directorPrompt = planned.imagePrompt;
        target.directorSummary = planned.directorSummary;
        target.updatedAt = new Date().toISOString();
      }, deps.customStorePath);

      const results = await Promise.allSettled<GeneratedImageResult>(
        Array.from({ length: batchCount }, () =>
          genFn({
            prompt: planned.imagePrompt,
            aspectRatio,
            referenceUrls,
            cropRightFaceUrls: cropRightFaceUrls.size > 0 ? cropRightFaceUrls : undefined,
            inputFidelity: referenceUrls.length > 0 ? 'high' : undefined,
            settings,
          })
        )
      );

      const finishAt = new Date().toISOString();
      const executedCandidates: CandidateImage[] = [];
      const errors: string[] = [];

      for (const r of results) {
        if (r.status === 'fulfilled') {
          executedCandidates.push({
            id: `pcand-${crypto.randomUUID().slice(0, 8)}`,
            imageUrl: r.value.imageUrl,
            prompt: planned.imagePrompt,
            viewSpec: `${sceneName} (${aspectRatio})`,
            aspectRatio,
            skillIdUsed: `photo-scene:${scene?.id || 'custom'}`,
            skillHashSignature: contentSignature,
            modelLabel: r.value.modelLabel,
            referenceUrls,
            qaReview: settings.enableVisionQa
              ? {
                  status: 'pending',
                  summary: '正在后台执行视觉质检，原图已可直接使用…',
                  issues: [],
                  checkedAt: finishAt,
                  rubricSource: 'ip-photo-qa',
                }
              : undefined,
            createdAt: finishAt,
          });
        } else {
          errors.push(r.reason instanceof Error ? r.reason.message : '生图失败');
        }
      }

      mutateStore((s) => {
        const target = (s.photoShoots || []).find((x) => x.id === shootId);
        if (!target) return;
        target.candidates = [...executedCandidates, ...target.candidates];
        if (executedCandidates[0]) {
          target.selectedCandidateId = executedCandidates[0].id;
        }
        target.generationStatus = executedCandidates.length > 0 ? 'ready' : 'error';
        target.generationError =
          executedCandidates.length === 0 ? errors[0] || '场景写真生成失败' : undefined;
        target.updatedAt = finishAt;
      }, deps.customStorePath);

      const failedCount = batchCount - executedCandidates.length;
      hooks.onFinished?.({ succeededCount: executedCandidates.length, failedCount });

      if (executedCandidates.length > 0 && settings.enableVisionQa) {
        await scheduleAsyncPhotoQa({
          shootId,
          candidates: executedCandidates,
          faceLockImageUrl: getPersonaFaceLockUrl(persona),
          productImageUrl,
          sceneName,
          aspectRatio,
          visualStyle: persona.profile.visualStyle,
          settings,
          runQaFn: qaFn,
          customStorePath: deps.customStorePath,
        });
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : '场景写真拍摄失败';
      mutateStore((s) => {
        const target = (s.photoShoots || []).find((x) => x.id === shootId);
        if (!target) return;
        target.generationStatus = 'error';
        target.generationError = errMsg;
        target.updatedAt = new Date().toISOString();
      }, deps.customStorePath);
      hooks.onError?.(err);
    }
  })();

  return { shoot: draftShoot, completionPromise };
}

/**
 * 一键按视觉 QA 黄牌建议重修指定写真候选图：
 * 保留原场景与构图（<Picture 1> 原写真 + <Picture 2> 锁脸母版 + 可选商品图），仅修正被点出的问题。
 */
export async function applyPhotoShootQaFix(
  params: {
    shootId: string;
    candidateId: string;
    extraInstruction?: string;
  },
  deps: PhotoShootDeps = {}
): Promise<{
  shoot: IpPhotoShootEntity;
  fixedCandidate: CandidateImage;
  qaPromise: Promise<void>;
}> {
  const store = loadStore(deps.customStorePath);
  const shoot = (store.photoShoots || []).find((s) => s.id === params.shootId);
  if (!shoot) throw new Error('场景写真记录不存在');
  const targetCand = shoot.candidates.find((c) => c.id === params.candidateId);
  if (!targetCand) throw new Error('待重修的写真图片不存在');

  const persona = store.personas.find((p) => p.id === shoot.personaId);
  const fixNote =
    (params.extraInstruction || '').trim() ||
    (targetCand.qaReview?.suggestedFixPrompt || '').trim() ||
    (targetCand.qaReview?.issues || [])
      .map((i) => i.fixHint || i.description)
      .filter(Boolean)
      .join('；');

  if (!fixNote) {
    throw new Error('该图片暂无可执行的质检重修建议');
  }

  const settings = deps.settingsOverride || getEffectiveSettings();
  const genFn = deps.generateImageFn || generateImageWithProvider;
  const qaFn = deps.runQaFn || runPhotoShootVisionQa;

  const faceUrl = persona ? getPersonaFaceLockUrl(persona) : undefined;
  const referenceUrls: string[] = [targetCand.imageUrl];
  if (faceUrl && !referenceUrls.includes(faceUrl)) referenceUrls.push(faceUrl);
  if (shoot.productImageUrl && !referenceUrls.includes(shoot.productImageUrl)) {
    referenceUrls.push(shoot.productImageUrl);
  }

  const result = await genFn({
    prompt: fixNote,
    aspectRatio: shoot.aspectRatio,
    referenceUrls,
    settings,
  });

  const now = new Date().toISOString();
  const fixedCandidate: CandidateImage = {
    id: `pcand-${crypto.randomUUID().slice(0, 8)}`,
    imageUrl: result.imageUrl,
    prompt: fixNote,
    viewSpec: `${shoot.sceneName} · 质检重修 (${shoot.aspectRatio})`,
    aspectRatio: shoot.aspectRatio,
    skillIdUsed: targetCand.skillIdUsed,
    skillHashSignature: shoot.contentSignature || targetCand.skillHashSignature,
    modelLabel: result.modelLabel,
    referenceUrls,
    qaReview: settings.enableVisionQa
      ? {
          status: 'pending',
          summary: '正在后台复核重修效果…',
          issues: [],
          checkedAt: now,
          rubricSource: 'ip-photo-qa',
        }
      : undefined,
    createdAt: now,
  };

  let updatedShoot: IpPhotoShootEntity = shoot;
  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === params.shootId);
    if (!target) return;
    target.candidates = [fixedCandidate, ...target.candidates];
    target.selectedCandidateId = fixedCandidate.id;
    target.generationStatus = 'ready';
    target.generationError = undefined;
    target.updatedAt = now;
    updatedShoot = { ...target, candidates: [...target.candidates] };
  }, deps.customStorePath);

  const qaPromise = settings.enableVisionQa
    ? scheduleAsyncPhotoQa({
        shootId: shoot.id,
        candidates: [fixedCandidate],
        faceLockImageUrl: faceUrl,
        productImageUrl: shoot.productImageUrl,
        sceneName: shoot.sceneName,
        aspectRatio: shoot.aspectRatio,
        visualStyle: shoot.visualStyle,
        settings,
        runQaFn: qaFn,
        customStorePath: deps.customStorePath,
      })
    : Promise.resolve();

  return { shoot: updatedShoot, fixedCandidate, qaPromise };
}

export function updatePhotoShoot(
  shootId: string,
  patch: {
    selectedCandidateId?: string;
    starred?: boolean;
    title?: string;
  },
  customStorePath?: string
): IpPhotoShootEntity | null {
  let updated: IpPhotoShootEntity | null = null;
  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === shootId);
    if (!target) return;
    if (
      typeof patch.selectedCandidateId === 'string' &&
      target.candidates.some((c) => c.id === patch.selectedCandidateId)
    ) {
      target.selectedCandidateId = patch.selectedCandidateId;
    }
    if (typeof patch.starred === 'boolean') target.starred = patch.starred;
    if (typeof patch.title === 'string' && patch.title.trim()) {
      target.title = patch.title.trim().slice(0, 80);
    }
    target.updatedAt = new Date().toISOString();
    updated = { ...target, candidates: [...target.candidates] };
  }, customStorePath);
  return updated;
}

export function deletePhotoShoot(shootId: string, customStorePath?: string): boolean {
  let deleted = false;
  mutateStore((s) => {
    if (!Array.isArray(s.photoShoots)) return;
    const idx = s.photoShoots.findIndex((x) => x.id === shootId);
    if (idx >= 0) {
      s.photoShoots.splice(idx, 1);
      deleted = true;
    }
  }, customStorePath);
  return deleted;
}

export function deletePhotoShootCandidate(
  shootId: string,
  candidateId: string,
  customStorePath?: string
): IpPhotoShootEntity | null {
  let updated: IpPhotoShootEntity | null = null;
  mutateStore((s) => {
    const target = (s.photoShoots || []).find((x) => x.id === shootId);
    if (!target) return;
    target.candidates = target.candidates.filter((c) => c.id !== candidateId);
    if (target.selectedCandidateId === candidateId) {
      target.selectedCandidateId = target.candidates[0]?.id;
    }
    target.updatedAt = new Date().toISOString();
    updated = { ...target, candidates: [...target.candidates] };
  }, customStorePath);
  return updated;
}
