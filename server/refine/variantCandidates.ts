import type { CandidateImage, PersonaEntity, PersonaVariant } from '../types.js';

export function isUploadedCandidate(cand: {
  id?: string;
  modelLabel?: string;
}): boolean {
  return cand.modelLabel === 'upload' || Boolean(cand.id?.startsWith('cand-up-'));
}

function resolveFallbackPersonaCoverUrl(persona: PersonaEntity): string | undefined {
  const faceMaster = persona.variants.find(
    (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
  );
  const faceImg = faceMaster?.committedImageUrl || faceMaster?.candidates[0]?.imageUrl;
  if (faceImg) return faceImg;

  for (const variant of persona.variants) {
    const img = variant.committedImageUrl || variant.candidates[0]?.imageUrl;
    if (img) return img;
  }
  return undefined;
}

/**
 * 从造型变体中删除指定候选图（允许删除最后一张候选图以撤销上传并回到空态）：
 * - 若删除的是当前已定稿图，自动回退至剩余首张候选或清空定稿；
 * - 若删除后候选为空，将生成状态复位为 idle；
 * - 若人物封面指向该图，自动回退至锁脸母版或其他可用变体图。
 */
export function deleteVariantCandidate(
  persona: PersonaEntity,
  variantId: string,
  candId: string,
  now = new Date().toISOString()
): { deleted: CandidateImage; variant: PersonaVariant } | null {
  const variant = persona.variants.find((v) => v.id === variantId);
  if (!variant) return null;

  const deleted = variant.candidates.find((c) => c.id === candId);
  if (!deleted) return null;

  variant.candidates = variant.candidates.filter((c) => c.id !== candId);

  if (
    variant.committedCandidateId === candId ||
    variant.committedImageUrl === deleted.imageUrl
  ) {
    const nextCommitted = variant.candidates[0];
    variant.committedCandidateId = nextCommitted?.id;
    variant.committedImageUrl = nextCommitted?.imageUrl;
  }

  if (variant.candidates.length === 0) {
    variant.generationStatus = 'idle';
    variant.generationError = undefined;
  }

  if (persona.coverImageUrl === deleted.imageUrl) {
    persona.coverImageUrl = resolveFallbackPersonaCoverUrl(persona);
  }

  variant.updatedAt = now;
  persona.updatedAt = now;
  return { deleted, variant };
}
