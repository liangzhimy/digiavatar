import crypto from 'node:crypto';
import type {
  PersonaEntity,
  PersonaVisualStyle,
  ProviderSettings,
  VideoAspectRatio,
  VideoCandidate,
  VideoClipEntity,
  VideoReferenceSlot,
  VideoResolution,
} from '../types.js';
import { getEffectiveSettings, loadStore, mutateStore } from '../store.js';
import {
  computeSkillAndOverlayContentSignature,
  getVisualStyleOverlayById,
} from '../skills/skillRegistry.js';
import {
  resolveActiveVideoSkillId,
  runVideoDirectorAgent,
} from '../agents/videoDirectorAgent.js';
import {
  generateVideoWithProvider,
  type VideoGenerationRequest,
  type VideoGenerationResult,
} from '../providers/videoProvider.js';
import { extractVideoFrameToMedia } from './frameExtractor.js';
import {
  BillingService,
  billingService,
  getVideoGenerationCreditCost,
} from '../billing/billingStore.js';

export const MAX_VIDEO_REFERENCE_SLOTS = 9;

export function pickPersonaDefaultReferenceSlots(
  persona: PersonaEntity
): VideoReferenceSlot[] {
  const slots: VideoReferenceSlot[] = [];
  const seenUrls = new Set<string>();

  const faceVariant =
    persona.variants.find(
      (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
    ) || null;
  const turnaroundVariant =
    persona.variants.find((v) => !v.isFaceLockMaster) || null;

  const faceUrl = (
    faceVariant?.committedImageUrl ||
    faceVariant?.candidates[0]?.imageUrl ||
    persona.coverImageUrl ||
    ''
  ).trim();

  if (faceUrl) {
    seenUrls.add(faceUrl);
    slots.push({
      id: `slot-${crypto.randomUUID().slice(0, 8)}`,
      name: `${persona.name} · 锁脸照`,
      imageUrl: faceUrl,
      source: 'persona_face',
      personaId: persona.id,
      personaName: persona.name,
      roleHint: '角色五官与气质核心参考',
    });
  }

  const turnaroundUrl = (
    turnaroundVariant?.committedImageUrl ||
    turnaroundVariant?.candidates[0]?.imageUrl ||
    ''
  ).trim();

  if (turnaroundUrl && !seenUrls.has(turnaroundUrl)) {
    seenUrls.add(turnaroundUrl);
    slots.push({
      id: `slot-${crypto.randomUUID().slice(0, 8)}`,
      name: `${persona.name} · 造型三视图`,
      imageUrl: turnaroundUrl,
      source: 'persona_turnaround',
      personaId: persona.id,
      personaName: persona.name,
      roleHint: '角色全身比例与服装穿搭参考',
    });
  }

  return slots;
}

export function mergePersonaSlotsIntoList(
  existingSlots: VideoReferenceSlot[],
  personasToAdd: PersonaEntity[],
  maxSlots = MAX_VIDEO_REFERENCE_SLOTS
): VideoReferenceSlot[] {
  const result = existingSlots.slice(0, maxSlots);
  const existingUrls = new Set(result.map((s) => s.imageUrl.trim()));

  for (const persona of personasToAdd) {
    const newSlots = pickPersonaDefaultReferenceSlots(persona);
    for (const slot of newSlots) {
      if (result.length >= maxSlots) break;
      const cleanUrl = slot.imageUrl.trim();
      if (!cleanUrl || existingUrls.has(cleanUrl)) continue;
      existingUrls.add(cleanUrl);
      result.push(slot);
    }
  }
  return result;
}

export function reorderVideoReferenceSlots(
  slots: VideoReferenceSlot[],
  fromIndex: number,
  toIndex: number
): VideoReferenceSlot[] {
  if (
    !Array.isArray(slots) ||
    slots.length < 2 ||
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    fromIndex >= slots.length ||
    toIndex < 0 ||
    toIndex >= slots.length ||
    fromIndex === toIndex
  ) {
    return slots;
  }
  const next = slots.slice();
  const [moved] = next.splice(fromIndex, 1);
  if (moved) next.splice(toIndex, 0, moved);
  return next;
}

export function replaceVideoReferenceSlotAt(
  slots: VideoReferenceSlot[],
  slotIndex: number,
  replacement: Omit<VideoReferenceSlot, 'id'>
): { slots: VideoReferenceSlot[]; changed: boolean; reason?: string } {
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= slots.length) {
    return { slots, changed: false, reason: 'invalid-index' };
  }
  const cleanUrl = (replacement.imageUrl || '').trim();
  if (!cleanUrl) {
    return { slots, changed: false, reason: 'invalid-url' };
  }
  const duplicateIdx = slots.findIndex(
    (s, i) => i !== slotIndex && s.imageUrl.trim() === cleanUrl
  );
  if (duplicateIdx >= 0) {
    return { slots, changed: false, reason: 'duplicate-url' };
  }
  const next = slots.slice();
  const prev = next[slotIndex]!;
  next[slotIndex] = {
    ...replacement,
    id: prev.id,
    imageUrl: cleanUrl,
  };
  return { slots: next, changed: true };
}

export function removeVideoReferenceSlotAt(
  slots: VideoReferenceSlot[],
  slotIndex: number
): VideoReferenceSlot[] {
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= slots.length) {
    return slots;
  }
  return slots.filter((_, idx) => idx !== slotIndex);
}

export function deriveReferencedPersonaIds(
  slots: VideoReferenceSlot[],
  explicitIds: string[] = []
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of explicitIds) {
    const clean = (id || '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  for (const slot of slots) {
    const pid = (slot.personaId || '').trim();
    if (pid && !seen.has(pid)) {
      seen.add(pid);
      out.push(pid);
    }
  }
  return out;
}

export function listVideoClips(customStorePath?: string): VideoClipEntity[] {
  const store = loadStore(customStorePath);
  return store.videoClips || [];
}

export function getVideoClipById(
  clipId: string,
  customStorePath?: string
): VideoClipEntity | null {
  const clips = listVideoClips(customStorePath);
  return clips.find((c) => c.id === clipId) || null;
}

export function createVideoClip(
  input: {
    title?: string;
    synopsis?: string;
    personaIds?: string[];
    aspectRatio?: VideoAspectRatio;
    durationSec?: number;
    resolution?: VideoResolution;
    visualStyle?: PersonaVisualStyle;
    continueFromClipId?: string;
    continueFromFrameUrl?: string;
    extraSlots?: VideoReferenceSlot[];
  },
  customStorePath?: string
): VideoClipEntity {
  return mutateStore((store) => {
    if (!Array.isArray(store.videoClips)) {
      store.videoClips = [];
    }
    const now = new Date().toISOString();
    const requestedPersonaIds = Array.isArray(input.personaIds)
      ? input.personaIds.filter(Boolean)
      : [];
    const matchedPersonas = requestedPersonaIds
      .map((pid) => store.personas.find((p) => p.id === pid))
      .filter((p): p is PersonaEntity => Boolean(p));

    const primaryPersona = matchedPersonas[0];
    let slots: VideoReferenceSlot[] = [];

    if (input.continueFromFrameUrl?.trim()) {
      slots.push({
        id: `slot-${crypto.randomUUID().slice(0, 8)}`,
        name: '上一段尾帧（连拍承接）',
        imageUrl: input.continueFromFrameUrl.trim(),
        source: 'tail_frame',
        roleHint: '首帧姿态、站位与场景光影无缝承接',
      });
    }

    if (input.extraSlots?.length) {
      for (const s of input.extraSlots) {
        if (slots.length >= MAX_VIDEO_REFERENCE_SLOTS) break;
        if (!slots.some((e) => e.imageUrl === s.imageUrl)) {
          slots.push({ ...s, id: s.id || `slot-${crypto.randomUUID().slice(0, 8)}` });
        }
      }
    }

    slots = mergePersonaSlotsIntoList(slots, matchedPersonas);

    const inheritedStyle =
      input.visualStyle ||
      primaryPersona?.profile.visualStyle || {
        category: 'realistic' as const,
        presetId: 'realistic-film',
      };
    const resolvedStyle = getVisualStyleOverlayById(inheritedStyle.presetId);

    const clipIndex = store.videoClips.length + 1;
    const defaultTitle = primaryPersona
      ? `${primaryPersona.name} · 镜头片段 ${clipIndex}`
      : `人物视频片段 ${clipIndex}`;

    const clip: VideoClipEntity = {
      id: `vclip-${crypto.randomUUID().slice(0, 8)}`,
      title: (input.title || '').trim() || defaultTitle,
      synopsis: (input.synopsis || '').trim(),
      primaryPersonaId: primaryPersona?.id,
      referencedPersonaIds: deriveReferencedPersonaIds(
        slots,
        matchedPersonas.map((p) => p.id)
      ),
      visualStyle: resolvedStyle
        ? { category: resolvedStyle.category, presetId: resolvedStyle.id }
        : inheritedStyle,
      aspectRatio: input.aspectRatio || '9:16',
      durationSec: Math.max(4, Math.min(30, Math.round(input.durationSec || 5))),
      resolution: input.resolution || '480p',
      referenceSlots: slots,
      storyBeats: [],
      directorSummary: '',
      enginePrompt: '',
      continueFromClipId: input.continueFromClipId,
      continueFromFrameUrl: input.continueFromFrameUrl,
      candidates: [],
      generationStatus: 'idle',
      directorMessages: [],
      createdAt: now,
      updatedAt: now,
    };

    store.videoClips.unshift(clip);
    return clip;
  }, customStorePath);
}

export function updateVideoClip(
  clipId: string,
  patch: {
    title?: string;
    synopsis?: string;
    aspectRatio?: VideoAspectRatio;
    durationSec?: number;
    resolution?: VideoResolution;
    visualStyle?: PersonaVisualStyle;
    referenceSlots?: VideoReferenceSlot[];
    addPersonaIds?: string[];
    removePersonaId?: string;
  },
  customStorePath?: string
): VideoClipEntity | null {
  return mutateStore((store) => {
    if (!Array.isArray(store.videoClips)) store.videoClips = [];
    const clip = store.videoClips.find((c) => c.id === clipId);
    if (!clip) return null;

    if (typeof patch.title === 'string' && patch.title.trim()) {
      clip.title = patch.title.trim().slice(0, 80);
    }
    if (typeof patch.synopsis === 'string') {
      clip.synopsis = patch.synopsis.trim();
    }
    if (patch.aspectRatio) {
      clip.aspectRatio = patch.aspectRatio;
    }
    if (typeof patch.durationSec === 'number' && Number.isFinite(patch.durationSec)) {
      clip.durationSec = Math.max(4, Math.min(30, Math.round(patch.durationSec)));
    }
    if (patch.resolution) {
      clip.resolution = patch.resolution;
    }
    if (patch.visualStyle?.presetId) {
      const resolved = getVisualStyleOverlayById(patch.visualStyle.presetId);
      if (resolved) {
        clip.visualStyle = { category: resolved.category, presetId: resolved.id };
      }
    }
    if (Array.isArray(patch.referenceSlots)) {
      clip.referenceSlots = patch.referenceSlots.slice(0, MAX_VIDEO_REFERENCE_SLOTS);
    }
    if (Array.isArray(patch.addPersonaIds) && patch.addPersonaIds.length > 0) {
      const personas = patch.addPersonaIds
        .map((pid) => store.personas.find((p) => p.id === pid))
        .filter((p): p is PersonaEntity => Boolean(p));
      clip.referenceSlots = mergePersonaSlotsIntoList(clip.referenceSlots, personas);
      if (!clip.primaryPersonaId && personas[0]) {
        clip.primaryPersonaId = personas[0].id;
      }
      clip.referencedPersonaIds = deriveReferencedPersonaIds(
        clip.referenceSlots,
        [...clip.referencedPersonaIds, ...personas.map((p) => p.id)]
      );
    }
    if (patch.removePersonaId) {
      clip.referenceSlots = clip.referenceSlots.filter(
        (s) => s.personaId !== patch.removePersonaId
      );
      clip.referencedPersonaIds = clip.referencedPersonaIds.filter(
        (id) => id !== patch.removePersonaId
      );
      if (clip.primaryPersonaId === patch.removePersonaId) {
        clip.primaryPersonaId = clip.referencedPersonaIds[0];
      }
    } else if (Array.isArray(patch.referenceSlots)) {
      clip.referencedPersonaIds = deriveReferencedPersonaIds(
        clip.referenceSlots,
        clip.primaryPersonaId ? [clip.primaryPersonaId] : []
      );
    }

    clip.updatedAt = new Date().toISOString();
    return clip;
  }, customStorePath);
}

export function deleteVideoClip(
  clipId: string,
  customStorePath?: string
): boolean {
  return mutateStore((store) => {
    if (!Array.isArray(store.videoClips)) return false;
    const before = store.videoClips.length;
    store.videoClips = store.videoClips.filter((c) => c.id !== clipId);
    return store.videoClips.length < before;
  }, customStorePath);
}

export async function planOrRefineVideoClip(params: {
  clipId: string;
  instruction?: string;
  settings?: ProviderSettings;
  customStorePath?: string;
}): Promise<VideoClipEntity> {
  const settings = params.settings || getEffectiveSettings();
  const store = loadStore(params.customStorePath);
  const clip = (store.videoClips || []).find((c) => c.id === params.clipId);
  if (!clip) {
    throw new Error('视频片段不存在');
  }

  const effectiveInstruction =
    (params.instruction || '').trim() ||
    clip.synopsis ||
    '请围绕当前挂载的主角人物，设计一段节奏自然、表情克制、极具电影质感的短片镜头。';

  const referencedPersonas = clip.referencedPersonaIds
    .map((pid) => store.personas.find((p) => p.id === pid))
    .filter((p): p is PersonaEntity => Boolean(p));

  // 如果用户改了 synopsis 但未先保存，也同步记录
  mutateStore((s) => {
    const target = (s.videoClips || []).find((c) => c.id === params.clipId);
    if (target) {
      target.generationStatus = 'planning';
      target.generationError = undefined;
      if (!target.synopsis && params.instruction?.trim()) {
        target.synopsis = params.instruction.trim();
      }
    }
  }, params.customStorePath);

  try {
    const planned = await runVideoDirectorAgent({
      clip,
      referencedPersonas,
      directorInstruction: effectiveInstruction,
      settings,
    });

    const contentSig = computeSkillAndOverlayContentSignature(planned.skillIdUsed, {
      stage: 'video',
      stylePresetId: clip.visualStyle?.presetId,
    });

    const updated = mutateStore((s) => {
      const target = (s.videoClips || []).find((c) => c.id === params.clipId);
      if (!target) throw new Error('视频片段不存在');
      const now = new Date().toISOString();
      if (planned.title && target.title.startsWith('人物视频片段')) {
        target.title = planned.title;
      }
      target.directorSummary = planned.directorSummary;
      target.storyBeats = planned.storyBeats;
      target.enginePrompt = planned.enginePrompt;
      target.skillIdUsed = planned.skillIdUsed;
      target.enginePromptHashSignature = contentSig;
      target.generationStatus = target.candidates.length > 0 ? 'ready' : 'idle';
      target.generationError = undefined;
      target.directorMessages.push(
        {
          id: `vmsg-${crypto.randomUUID().slice(0, 8)}`,
          role: 'user',
          text: effectiveInstruction,
          createdAt: now,
        },
        {
          id: `vmsg-${crypto.randomUUID().slice(0, 8)}`,
          role: 'assistant',
          text: planned.directorSummary,
          createdAt: now,
        }
      );
      if (target.directorMessages.length > 40) {
        target.directorMessages = target.directorMessages.slice(-40);
      }
      target.updatedAt = now;
      return target;
    }, params.customStorePath);

    return updated;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '分镜策划失败';
    mutateStore((s) => {
      const target = (s.videoClips || []).find((c) => c.id === params.clipId);
      if (target) {
        target.generationStatus = target.candidates.length > 0 ? 'ready' : 'error';
        target.generationError = msg;
        target.updatedAt = new Date().toISOString();
      }
    }, params.customStorePath);
    throw err;
  }
}

export interface VideoRenderRunner {
  render: (req: VideoGenerationRequest) => Promise<VideoGenerationResult>;
}

const activeRenderJobs = new Set<string>();

export async function startVideoClipGeneration(params: {
  clipId: string;
  userId: string;
  settings?: ProviderSettings;
  customStorePath?: string;
  billing?: BillingService;
  renderer?: VideoRenderRunner;
  awaitCompletion?: boolean;
}): Promise<{
  clip: VideoClipEntity;
  creditsCost: number;
  creditsBalanceAfter: number;
}> {
  const billing = params.billing || billingService;
  const settings = params.settings || getEffectiveSettings();
  let clip = getVideoClipById(params.clipId, params.customStorePath);
  if (!clip) {
    throw new Error('视频片段不存在');
  }
  if (activeRenderJobs.has(clip.id) || clip.generationStatus === 'generating') {
    throw new Error('该片段正在生成视频中，请稍候');
  }

  // 若尚无策划结果或磁盘 Skill/Overlay/画风内容哈希已更新，先自动跑一次导演策划
  const expectedSkillId = resolveActiveVideoSkillId(settings);
  const currentSig = computeSkillAndOverlayContentSignature(expectedSkillId, {
    stage: 'video',
    stylePresetId: clip.visualStyle?.presetId,
  });

  if (
    !clip.enginePrompt.trim() ||
    clip.enginePromptHashSignature !== currentSig
  ) {
    clip = await planOrRefineVideoClip({
      clipId: clip.id,
      instruction:
        clip.synopsis ||
        '请结合当前人物参考图生成可直接渲染的流畅分镜方案。',
      settings,
      customStorePath: params.customStorePath,
    });
  }

  const creditsCost = getVideoGenerationCreditCost(clip.resolution);
  const debit = billing.consumeCredit(
    params.userId,
    creditsCost,
    `视频生成（${clip.title} · ${clip.resolution.toUpperCase()} · ${clip.durationSec}s）`
  );
  if (!debit.ok) {
    const err = new Error('QUOTA_EXCEEDED');
    (err as Error & { code?: string; requiredCredits?: number }).code = 'QUOTA_EXCEEDED';
    (err as Error & { requiredCredits?: number }).requiredCredits = creditsCost;
    throw err;
  }

  activeRenderJobs.add(clip.id);
  const markedClip = mutateStore((s) => {
    const target = (s.videoClips || []).find((c) => c.id === clip!.id);
    if (!target) throw new Error('视频片段不存在');
    target.generationStatus = 'generating';
    target.generationProgressStage = '正在准备人物参考与镜头调度…';
    target.generationError = undefined;
    target.updatedAt = new Date().toISOString();
    return target;
  }, params.customStorePath);

  const runTask = async () => {
    try {
      const liveClip = getVideoClipById(clip!.id, params.customStorePath);
      if (!liveClip) throw new Error('视频片段已被删除');

      const tailSlot = liveClip.referenceSlots.find((s) => s.source === 'tail_frame');
      const refUrls = liveClip.referenceSlots.map((s) => s.imageUrl).filter(Boolean);

      const renderFn = params.renderer?.render || generateVideoWithProvider;
      const result = await renderFn({
        prompt: liveClip.enginePrompt,
        aspectRatio: liveClip.aspectRatio,
        durationSec: liveClip.durationSec,
        resolution: liveClip.resolution,
        firstFrameUrl: tailSlot?.imageUrl,
        referenceImageUrls: refUrls,
        settings,
        onProgress: (stage) => {
          mutateStore((s) => {
            const t = (s.videoClips || []).find((c) => c.id === clip!.id);
            if (t && t.generationStatus === 'generating') {
              t.generationProgressStage = stage;
              t.updatedAt = new Date().toISOString();
            }
          }, params.customStorePath);
        },
      });

      // 尝试自动抽取首帧做视频封面（若无 ffmpeg 静默跳过）
      let coverImageUrl: string | undefined;
      try {
        const frame = await extractVideoFrameToMedia({
          videoUrl: result.videoUrl,
          mode: 'first',
        });
        coverImageUrl = frame.imageUrl;
      } catch {
        coverImageUrl = liveClip.referenceSlots[0]?.imageUrl;
      }

      const candidate: VideoCandidate = {
        id: `vcand-${crypto.randomUUID().slice(0, 8)}`,
        videoUrl: result.videoUrl,
        coverImageUrl,
        enginePrompt: liveClip.enginePrompt,
        storyBeats: liveClip.storyBeats,
        durationSec: result.durationSecUsed,
        aspectRatio: liveClip.aspectRatio,
        resolution: result.resolutionUsed,
        providerUsed: result.providerUsed,
        modelLabel: result.modelUsed,
        skillIdUsed: liveClip.skillIdUsed || expectedSkillId,
        skillHashSignature: liveClip.enginePromptHashSignature || currentSig,
        referenceUrls: refUrls,
        createdAt: new Date().toISOString(),
      };

      mutateStore((s) => {
        const t = (s.videoClips || []).find((c) => c.id === clip!.id);
        if (!t) return;
        t.candidates.unshift(candidate);
        if (!t.committedCandidateId) {
          t.committedCandidateId = candidate.id;
          t.committedVideoUrl = candidate.videoUrl;
        }
        t.generationStatus = 'ready';
        t.generationProgressStage = undefined;
        t.generationError = undefined;
        t.updatedAt = new Date().toISOString();
      }, params.customStorePath);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '视频渲染失败，请重试';
      billing.refundCredit(
        params.userId,
        creditsCost,
        `视频生成失败（${clip!.title}）`
      );
      mutateStore((s) => {
        const t = (s.videoClips || []).find((c) => c.id === clip!.id);
        if (!t) return;
        t.generationStatus = 'error';
        t.generationProgressStage = undefined;
        t.generationError = msg;
        t.updatedAt = new Date().toISOString();
      }, params.customStorePath);
    } finally {
      activeRenderJobs.delete(clip!.id);
    }
  };

  if (params.awaitCompletion) {
    await runTask();
    const latest = getVideoClipById(clip.id, params.customStorePath) || markedClip;
    return {
      clip: latest,
      creditsCost,
      creditsBalanceAfter: billing.getOrDefaultUser(params.userId).creditsRemaining,
    };
  }

  void runTask();
  return {
    clip: markedClip,
    creditsCost,
    creditsBalanceAfter: debit.balanceAfter,
  };
}

export function commitVideoCandidate(
  clipId: string,
  candidateId: string,
  customStorePath?: string
): VideoClipEntity | null {
  return mutateStore((store) => {
    const clip = (store.videoClips || []).find((c) => c.id === clipId);
    if (!clip) return null;
    const cand = clip.candidates.find((c) => c.id === candidateId);
    if (!cand) return null;
    clip.committedCandidateId = cand.id;
    clip.committedVideoUrl = cand.videoUrl;
    clip.updatedAt = new Date().toISOString();
    return clip;
  }, customStorePath);
}

export function deleteVideoCandidate(
  clipId: string,
  candidateId: string,
  customStorePath?: string
): VideoClipEntity | null {
  return mutateStore((store) => {
    const clip = (store.videoClips || []).find((c) => c.id === clipId);
    if (!clip) return null;
    clip.candidates = clip.candidates.filter((c) => c.id !== candidateId);
    if (clip.committedCandidateId === candidateId) {
      const fallback = clip.candidates[0];
      clip.committedCandidateId = fallback?.id;
      clip.committedVideoUrl = fallback?.videoUrl;
    }
    if (clip.candidates.length === 0 && clip.generationStatus === 'ready') {
      clip.generationStatus = 'idle';
    }
    clip.updatedAt = new Date().toISOString();
    return clip;
  }, customStorePath);
}

export async function createContinuationClip(params: {
  sourceClipId: string;
  candidateId?: string;
  synopsis?: string;
  customStorePath?: string;
  frameExtractor?: typeof extractVideoFrameToMedia;
}): Promise<{ clip: VideoClipEntity; tailFrameExtracted: boolean }> {
  const sourceClip = getVideoClipById(params.sourceClipId, params.customStorePath);
  if (!sourceClip) {
    throw new Error('源视频片段不存在');
  }
  const targetCand =
    (params.candidateId
      ? sourceClip.candidates.find((c) => c.id === params.candidateId)
      : sourceClip.candidates.find((c) => c.id === sourceClip.committedCandidateId)) ||
    sourceClip.candidates[0];

  if (!targetCand) {
    throw new Error('当前片段尚无已生成的视频，无法提取尾帧续拍');
  }

  let tailFrameUrl: string | undefined;
  let tailFrameExtracted = false;
  try {
    const extractor = params.frameExtractor || extractVideoFrameToMedia;
    const frame = await extractor({
      videoUrl: targetCand.videoUrl,
      mode: 'tail',
    });
    tailFrameUrl = frame.imageUrl;
    tailFrameExtracted = true;
  } catch {
    // 兜底：若当前机器无 ffmpeg，使用封面图或跳过尾帧
    tailFrameUrl = targetCand.coverImageUrl;
    tailFrameExtracted = false;
  }

  // 继承源片段的自定义场景/道具参考图（排除旧的尾帧，避免多重尾帧混淆）
  const carriedUploadSlots = sourceClip.referenceSlots.filter(
    (s) => s.source === 'upload'
  );

  const nextClip = createVideoClip(
    {
      title: `${sourceClip.title.replace(/\s*·\s*续拍.*$/, '')} · 续拍`,
      synopsis:
        (params.synopsis || '').trim() ||
        `自然承接上一段结尾画面与人物情绪，继续推进后续动作。`,
      personaIds: sourceClip.referencedPersonaIds,
      aspectRatio: sourceClip.aspectRatio,
      durationSec: sourceClip.durationSec,
      resolution: sourceClip.resolution,
      visualStyle: sourceClip.visualStyle,
      continueFromClipId: sourceClip.id,
      continueFromFrameUrl: tailFrameUrl,
      extraSlots: carriedUploadSlots,
    },
    params.customStorePath
  );

  return { clip: nextClip, tailFrameExtracted };
}
