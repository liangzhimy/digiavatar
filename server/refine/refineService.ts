import crypto from 'node:crypto';
import type {
  AspectRatio,
  CandidateImage,
  ChatMessage,
  PersonaEntity,
  PersonaVariant,
  RefineProposal,
  RefineReferenceAttachment,
} from '../types.js';
import {
  getEffectiveSettings,
  loadStore,
  mutateStore,
} from '../store.js';
import { runCharacterRefineAgent } from '../agents/characterAgent.js';
import { runVisionQaCheck } from '../agents/visionQaAgent.js';
import { generateImageWithProvider } from '../providers/imageProvider.js';
import {
  isFaceLockVariant,
  resolveSkillIdAlias,
  stripProcessDirectives,
  TT_CHARACTER_DESIGNER_SKILL_ID,
} from '../skills/characterStandard.js';
import { computeSkillAndOverlayContentSignature } from '../skills/skillRegistry.js';
import {
  computeBodyProfileSignature,
  hasConfiguredBodyProfile,
} from '../bodyProfile.js';
import {
  buildCompositionPlan,
  resolveFaceLockImageForPersona,
  type RefFaceCropMode,
} from './compositionPlan.js';
import { buildDirectFaceBlendPrompt } from './directFaceBlend.js';

export function isVariantPromptStale(
  variant: PersonaVariant,
  stylePresetId?: string,
  bodyProfileSignature?: string
): boolean {
  if (!variant.prompt || !variant.promptHashSignature) return false;
  if (variant.promptLockedByUser) return false;
  const effectiveBodySig = isFaceLockVariant(variant) ? '' : bodyProfileSignature || '';
  const currentHash = computeSkillAndOverlayContentSignature(variant.preferredSkillId, {
    stylePresetId,
    includeBodyOverlay: Boolean(effectiveBodySig),
    bodyProfileSignature: effectiveBodySig || undefined,
  });
  return variant.promptHashSignature !== currentHash;
}

function triggerAsyncVisionQa(params: {
  personaId: string;
  variantId: string;
  candidateId: string;
}): void {
  const settings = getEffectiveSettings();
  if (!settings.enableVisionQa) return;

  void (async () => {
    const store = loadStore();
    const persona = store.personas.find((p) => p.id === params.personaId);
    const variant = persona?.variants.find((v) => v.id === params.variantId);
    const cand = variant?.candidates.find((c) => c.id === params.candidateId);
    if (!persona || !variant || !cand) return;

    const faceLock = resolveFaceLockImageForPersona(persona);
    const review = await runVisionQaCheck({
      candidateImageUrl: cand.imageUrl,
      faceLockMasterImageUrl: faceLock?.imageUrl,
      isFaceLockMaster: isFaceLockVariant(variant),
      skillId: cand.skillIdUsed,
      visualStyle: persona.profile.visualStyle,
      bodyProfile: persona.profile.bodyProfile,
      gender: persona.profile.gender,
      settings,
    });

    mutateStore((s) => {
      const p = s.personas.find((x) => x.id === params.personaId);
      const v = p?.variants.find((x) => x.id === params.variantId);
      const c = v?.candidates.find((x) => x.id === params.candidateId);
      if (c) {
        c.qaReview = review;
      }
    });
  })();
}

export async function chatAndPlanRefine(params: {
  personaId: string;
  variantId: string;
  message: string;
  attachments?: RefineReferenceAttachment[];
  baseCandidateImageUrl?: string;
  skillIdOverride?: string;
  batchCount?: 1 | 2 | 4;
  discardSelfBase?: boolean;
  autoExecute?: boolean;
}): Promise<{
  persona: PersonaEntity;
  assistantMessage: ChatMessage;
  executedCandidates?: CandidateImage[];
}> {
  const store = loadStore();
  const persona = store.personas.find((p) => p.id === params.personaId);
  if (!persona) throw new Error('未找到目标人设');
  const variant = persona.variants.find((v) => v.id === params.variantId);
  if (!variant) throw new Error('未找到目标造型卡片');

  const settings = getEffectiveSettings();
  const cleanInstruction = stripProcessDirectives(params.message);
  if (!cleanInstruction) throw new Error('请输入精修指令或选择参考素材');

  const userMsg: ChatMessage = {
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    role: 'user',
    text: cleanInstruction,
    references: params.attachments && params.attachments.length > 0 ? params.attachments : undefined,
    createdAt: new Date().toISOString(),
  };

  mutateStore((s) => {
    const p = s.personas.find((x) => x.id === params.personaId);
    if (p) {
      p.chatMessages.push(userMsg);
      p.updatedAt = new Date().toISOString();
    }
  });

  const plan = buildCompositionPlan({
    persona,
    variant,
    directorInstruction: cleanInstruction,
    attachments: params.attachments,
    baseCandidateImageUrl: params.baseCandidateImageUrl,
    discardSelfBase: params.discardSelfBase,
  });

  const recentHistory = persona.chatMessages
    .slice(-6)
    .map((m) => `${m.role === 'user' ? '用户' : '定妆Agent'}：${m.text}`)
    .join('\n');

  const effectiveSkillId = resolveSkillIdAlias(
    params.skillIdOverride || variant.preferredSkillId || TT_CHARACTER_DESIGNER_SKILL_ID
  );

  // 3:4 锁脸大头照融脸：走 0-LLM 原图像素直通协议（零文本模型改写、零旧脸文字覆盖）
  const directBlendOut =
    plan.isFaceBlend &&
    (isFaceLockVariant(variant) || variant.aspectRatio === '3:4') &&
    plan.slots.length >= 2
      ? buildDirectFaceBlendPrompt({
          persona,
          ratioMode: plan.faceBlendRatio || 'balanced',
          directorInstruction: cleanInstruction,
        })
      : null;

  const agentOut = directBlendOut
    ? {
        intent: 'generate_asset' as const,
        reply: directBlendOut.reply,
        prompt: directBlendOut.prompt,
        skillIdUsed: effectiveSkillId,
        trace: directBlendOut.trace,
      }
    : await runCharacterRefineAgent({
        persona,
        variant,
        directorInstruction: cleanInstruction,
        refSlotDescriptions: plan.refSlotDescriptions,
        hasSelfBaseSlot: plan.hasSelfBaseSlot,
        hasFaceLockSlot: plan.hasFaceLockSlot,
        isFaceBlend: plan.isFaceBlend,
        isBodyAdjust: plan.isBodyAdjust,
        isPoseSwap: plan.isPoseSwap,
        isFullOutfitSwap: plan.isFullOutfitSwap,
        skillIdOverride: effectiveSkillId,
        recentHistoryText: recentHistory,
        settings,
      });

  const now = new Date().toISOString();
  const targetAspectRatio: AspectRatio = isFaceLockVariant(variant)
    ? '3:4'
    : variant.aspectRatio || '16:9';

  let proposal: RefineProposal | undefined;
  if (agentOut.intent === 'generate_asset' && agentOut.prompt) {
    proposal = {
      id: `prop-${crypto.randomUUID().slice(0, 8)}`,
      variantId: variant.id,
      title: `${persona.name} · ${variant.variantLabel}`,
      replySummary: agentOut.reply,
      prompt: stripProcessDirectives(agentOut.prompt),
      aspectRatio: targetAspectRatio,
      skillId: agentOut.skillIdUsed,
      referenceSlots: plan.slots.map((s) => ({
        index: s.index,
        name: s.name,
        imageUrl: s.imageUrl,
        role: s.role,
      })),
      batchCount: params.batchCount || settings.defaultBatchCount || 1,
      status: 'pending',
      createdAt: now,
    };
  }

  const assistantMsg: ChatMessage = {
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    role: 'assistant',
    text: agentOut.reply,
    proposal,
    skillTrace: agentOut.trace,
    createdAt: now,
  };

  const bodyProfileSig = isFaceLockVariant(variant)
    ? ''
    : computeBodyProfileSignature(persona.profile.bodyProfile);
  const hashSig = computeSkillAndOverlayContentSignature(agentOut.skillIdUsed, {
    stylePresetId: persona.profile.visualStyle?.presetId,
    includeBodyOverlay: Boolean(bodyProfileSig),
    bodyProfileSignature: bodyProfileSig || undefined,
    includePoseOverlay: plan.isPoseSwap,
  });

  const updatedPersona = mutateStore((s) => {
    const p = s.personas.find((x) => x.id === params.personaId)!;
    const v = p.variants.find((x) => x.id === params.variantId)!;
    p.chatMessages.push(assistantMsg);
    if (proposal && !v.promptLockedByUser && !plan.isFaceBlend) {
      v.prompt = proposal.prompt;
      v.preferredSkillId = proposal.skillId;
      v.promptHashSignature = hashSig;
      v.updatedAt = now;
    }
    p.updatedAt = now;
    return p;
  });

  if (proposal && params.autoExecute) {
    const execRes = await executeRefineProposal({
      personaId: params.personaId,
      proposalId: proposal.id,
      cropRightFaceUrls: plan.cropRightFaceUrls,
      faceCropModes: plan.faceCropModes,
      inputFidelity: plan.inputFidelity,
      preferInputFidelitySupport: plan.isFaceBlend,
      preserveVariantPrompt: plan.isFaceBlend,
    });
    return {
      persona: execRes.persona,
      assistantMessage: execRes.assistantMessage || assistantMsg,
      executedCandidates: execRes.candidates,
    };
  }

  return {
    persona: updatedPersona,
    assistantMessage: assistantMsg,
  };
}

export async function executeRefineProposal(params: {
  personaId: string;
  proposalId: string;
  overridePrompt?: string;
  overrideBatchCount?: 1 | 2 | 4;
  cropRightFaceUrls?: Set<string>;
  faceCropModes?: Map<string, RefFaceCropMode>;
  inputFidelity?: 'high' | 'low';
  preferInputFidelitySupport?: boolean;
  preserveVariantPrompt?: boolean;
}): Promise<{
  persona: PersonaEntity;
  candidates: CandidateImage[];
  assistantMessage?: ChatMessage;
}> {
  const settings = getEffectiveSettings();
  const store = loadStore();
  const persona = store.personas.find((p) => p.id === params.personaId);
  if (!persona) throw new Error('未找到目标人设');

  const msgWithProp = persona.chatMessages.find(
    (m) => m.proposal?.id === params.proposalId
  );
  if (!msgWithProp?.proposal) throw new Error('未找到对应的定妆提案');
  const proposal = msgWithProp.proposal;
  const variant = persona.variants.find((v) => v.id === proposal.variantId);
  if (!variant) throw new Error('未找到目标造型卡片');

  const finalPrompt = stripProcessDirectives(
    params.overridePrompt || proposal.prompt
  );
  const batchCount = params.overrideBatchCount || proposal.batchCount || 1;
  const refUrls = proposal.referenceSlots.map((s) => s.imageUrl);
  const execBodySig = isFaceLockVariant(variant)
    ? ''
    : computeBodyProfileSignature(persona.profile.bodyProfile);
  const skillHash = computeSkillAndOverlayContentSignature(proposal.skillId, {
    stylePresetId: persona.profile.visualStyle?.presetId,
    includeBodyOverlay: Boolean(execBodySig),
    bodyProfileSignature: execBodySig || undefined,
  });

  mutateStore((s) => {
    const p = s.personas.find((x) => x.id === params.personaId);
    const v = p?.variants.find((x) => x.id === proposal.variantId);
    const m = p?.chatMessages.find((x) => x.proposal?.id === params.proposalId);
    if (m?.proposal) {
      m.proposal.status = 'running';
      m.proposal.prompt = finalPrompt;
      m.proposal.batchCount = batchCount;
    }
    if (v) {
      v.generationStatus = 'generating';
      v.generationError = undefined;
    }
  });

  try {
    const results = await Promise.all(
      Array.from({ length: batchCount }, async () => {
        const gen = await generateImageWithProvider({
          prompt: finalPrompt,
          aspectRatio: proposal.aspectRatio,
          referenceUrls: refUrls,
          cropRightFaceUrls: params.cropRightFaceUrls,
          faceCropModes: params.faceCropModes,
          inputFidelity:
            params.inputFidelity || (refUrls.length > 0 ? 'high' : 'low'),
          preferInputFidelitySupport: params.preferInputFidelitySupport,
          settings,
        });
        const cand: CandidateImage = {
          id: `cand-${crypto.randomUUID().slice(0, 8)}`,
          imageUrl: gen.imageUrl,
          prompt: finalPrompt,
          viewSpec: variant.viewSpec,
          aspectRatio: proposal.aspectRatio,
          skillIdUsed: proposal.skillId,
          skillHashSignature: skillHash,
          modelLabel: gen.modelLabel,
          referenceUrls: refUrls,
          qaReview: settings.enableVisionQa
            ? {
                status: 'pending',
                summary: '正在后台执行视觉质检…',
                issues: [],
                checkedAt: new Date().toISOString(),
                rubricSource: 'tt-character-designer/references/face-qa-rubric.md',
              }
            : undefined,
          createdAt: new Date().toISOString(),
        };
        return cand;
      })
    );

    const updatedPersona = mutateStore((s) => {
      const p = s.personas.find((x) => x.id === params.personaId)!;
      const v = p.variants.find((x) => x.id === proposal.variantId)!;
      const m = p.chatMessages.find((x) => x.proposal?.id === params.proposalId);

      v.candidates.unshift(...results);
      if (!params.preserveVariantPrompt) {
        v.prompt = finalPrompt;
        v.promptHashSignature = skillHash;
      }
      v.generationStatus = 'ready';
      v.generationError = undefined;
      if (!v.committedImageUrl && results[0]) {
        v.committedImageUrl = results[0].imageUrl;
        v.committedCandidateId = results[0].id;
      }
      if (!p.coverImageUrl && results[0]) {
        p.coverImageUrl = results[0].imageUrl;
      }
      v.updatedAt = new Date().toISOString();
      p.updatedAt = new Date().toISOString();

      if (m?.proposal) {
        m.proposal.status = 'applied';
        m.proposal.appliedCandidateIds = results.map((c) => c.id);
      }
      return p;
    });

    // 先展示原图，后台异步执行 Vision QA（发现问题仅挂黄牌）
    for (const c of results) {
      triggerAsyncVisionQa({
        personaId: params.personaId,
        variantId: proposal.variantId,
        candidateId: c.id,
      });
    }

    const updatedMsg = updatedPersona.chatMessages.find(
      (m) => m.proposal?.id === params.proposalId
    );

    return {
      persona: updatedPersona,
      candidates: results,
      assistantMessage: updatedMsg,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    mutateStore((s) => {
      const p = s.personas.find((x) => x.id === params.personaId);
      const v = p?.variants.find((x) => x.id === proposal.variantId);
      const m = p?.chatMessages.find((x) => x.proposal?.id === params.proposalId);
      if (v) {
        v.generationStatus = 'error';
        v.generationError = errMsg;
      }
      if (m?.proposal) {
        m.proposal.status = 'error';
        m.proposal.error = errMsg;
      }
    });
    throw err;
  }
}

/**
 * 一键直接生成（若当前造型尚无提示词，或 Skill .md 哈希已过期且未锁定，自动先走 CharacterAgent 生成提示词再出图）
 */
export async function generateVariantDirectly(params: {
  personaId: string;
  variantId: string;
  batchCount?: 1 | 2 | 4;
  forceRefreshPrompt?: boolean;
}): Promise<{ persona: PersonaEntity; candidates: CandidateImage[] }> {
  const store = loadStore();
  const persona = store.personas.find((p) => p.id === params.personaId);
  if (!persona) throw new Error('未找到目标人设');
  const variant = persona.variants.find((v) => v.id === params.variantId);
  if (!variant) throw new Error('未找到目标造型卡片');

  const directBodySig = isFaceLockVariant(variant)
    ? ''
    : computeBodyProfileSignature(persona.profile.bodyProfile);
  const needsPromptSynth =
    !variant.prompt.trim() ||
    Boolean(params.forceRefreshPrompt) ||
    isVariantPromptStale(variant, persona.profile.visualStyle?.presetId, directBodySig);

  if (needsPromptSynth) {
    const instruction = isFaceLockVariant(variant)
      ? `请严格按照当前 Skill 规范，为「${persona.name}」撰写 3:4 正面锁脸母版高清定妆提示词。`
      : `请严格按照当前 Skill 规范，结合人设档案与造型要点（${variant.contextNote || variant.variantLabel}），为「${persona.name}」撰写完整标准化人物资产图提示词。`;
    const res = await chatAndPlanRefine({
      personaId: params.personaId,
      variantId: params.variantId,
      message: instruction,
      batchCount: params.batchCount || 1,
      discardSelfBase: true,
      autoExecute: true,
    });
    return {
      persona: res.persona,
      candidates: res.executedCandidates || [],
    };
  }

  // 已有有效提示词，直接按当前提示词与锁脸母版出图
  const settings = getEffectiveSettings();
  const plan = buildCompositionPlan({
    persona,
    variant,
    directorInstruction: '按已确认提示词重新生成候选图',
    discardSelfBase: true,
  });

  const batchCount = params.batchCount || settings.defaultBatchCount || 1;
  const hasBodyCfg = !isFaceLockVariant(variant) && hasConfiguredBodyProfile(persona.profile.bodyProfile);
  const skillHash = computeSkillAndOverlayContentSignature(variant.preferredSkillId, {
    stylePresetId: persona.profile.visualStyle?.presetId,
    includeBodyOverlay: hasBodyCfg,
    bodyProfileSignature: directBodySig || undefined,
  });

  mutateStore((s) => {
    const v = s.personas
      .find((x) => x.id === params.personaId)
      ?.variants.find((x) => x.id === params.variantId);
    if (v) {
      v.generationStatus = 'generating';
      v.generationError = undefined;
    }
  });

  try {
    const candidates = await Promise.all(
      Array.from({ length: batchCount }, async () => {
        const gen = await generateImageWithProvider({
          prompt: variant.prompt,
          aspectRatio: variant.aspectRatio,
          referenceUrls: plan.genRefUrls,
          cropRightFaceUrls: plan.cropRightFaceUrls,
          inputFidelity: plan.inputFidelity,
          settings,
        });
        return {
          id: `cand-${crypto.randomUUID().slice(0, 8)}`,
          imageUrl: gen.imageUrl,
          prompt: variant.prompt,
          viewSpec: variant.viewSpec,
          aspectRatio: variant.aspectRatio,
          skillIdUsed: variant.preferredSkillId,
          skillHashSignature: skillHash,
          modelLabel: gen.modelLabel,
          referenceUrls: plan.genRefUrls,
          qaReview: settings.enableVisionQa
            ? {
                status: 'pending' as const,
                summary: '正在后台执行视觉质检…',
                issues: [],
                checkedAt: new Date().toISOString(),
                rubricSource: 'tt-character-designer/references/face-qa-rubric.md',
              }
            : undefined,
          createdAt: new Date().toISOString(),
        };
      })
    );

    const updated = mutateStore((s) => {
      const p = s.personas.find((x) => x.id === params.personaId)!;
      const v = p.variants.find((x) => x.id === params.variantId)!;
      v.candidates.unshift(...candidates);
      v.generationStatus = 'ready';
      v.generationError = undefined;
      if (!v.committedImageUrl && candidates[0]) {
        v.committedImageUrl = candidates[0].imageUrl;
        v.committedCandidateId = candidates[0].id;
      }
      if (!p.coverImageUrl && candidates[0]) {
        p.coverImageUrl = candidates[0].imageUrl;
      }
      v.updatedAt = new Date().toISOString();
      p.updatedAt = new Date().toISOString();
      return p;
    });

    for (const c of candidates) {
      triggerAsyncVisionQa({
        personaId: params.personaId,
        variantId: params.variantId,
        candidateId: c.id,
      });
    }

    return { persona: updated, candidates };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    mutateStore((s) => {
      const v = s.personas
        .find((x) => x.id === params.personaId)
        ?.variants.find((x) => x.id === params.variantId);
      if (v) {
        v.generationStatus = 'error';
        v.generationError = msg;
      }
    });
    throw err;
  }
}
