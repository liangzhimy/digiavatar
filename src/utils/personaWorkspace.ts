import type {
  AvatarStageEntity,
  IpPhotoShootEntity,
  IpPostEntity,
  PersonaEntity,
  VideoClipEntity,
} from '../types.js';
import type { IpWorkspaceMode } from '../components/IpHomeView.js';

export interface SidebarNavGroup {
  id: 'prepare' | 'visual' | 'video' | 'archive';
  label: string;
  modes: IpWorkspaceMode[];
}

export const SIDEBAR_WORKSHOP_GROUPS: SidebarNavGroup[] = [
  {
    id: 'prepare',
    label: '角色准备',
    modes: ['ip-home', 'persona'],
  },
  {
    id: 'visual',
    label: '图文写真',
    modes: ['photo-shoot', 'post-studio'],
  },
  {
    id: 'video',
    label: '视频演艺',
    modes: ['video', 'avatar-stage'],
  },
  {
    id: 'archive',
    label: '资产归档',
    modes: ['asset-hub'],
  },
];

export function getPersonaAvatarUrl(persona: PersonaEntity | null | undefined): string | undefined {
  if (!persona) return undefined;
  const faceVariant = persona.variants.find(
    (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
  );
  return (
    faceVariant?.committedImageUrl ||
    persona.coverImageUrl ||
    persona.variants.find((v) => v.committedImageUrl)?.committedImageUrl ||
    faceVariant?.candidates[0]?.imageUrl
  );
}

export function isPersonaFaceLocked(persona: PersonaEntity | null | undefined): boolean {
  if (!persona) return false;
  const faceVariant = persona.variants.find(
    (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
  );
  return Boolean(faceVariant?.committedImageUrl);
}

export function getPersonaRoleSummary(persona: PersonaEntity): string {
  const isTwin = persona.profile.ipStrategy?.identitySource === 'real_twin';
  const niche = persona.profile.ipStrategy?.niche?.trim();
  if (isTwin) {
    return niche ? `真人分身 · ${niche}` : '真人数字分身';
  }
  if (niche) {
    return `虚拟 IP · ${niche}`;
  }
  if (persona.profile.visualStyle?.category === 'cg') {
    return `CG · ${persona.roleBadge}`;
  }
  if (persona.profile.visualStyle?.category === 'comic') {
    return `二次元 · ${persona.roleBadge}`;
  }
  return persona.roleBadge || '个人 IP';
}

export function filterPersonasByQuery(
  personas: PersonaEntity[],
  query: string
): PersonaEntity[] {
  const clean = query.trim().toLowerCase();
  if (!clean) return personas;
  return personas.filter((p) => {
    const haystack = [
      p.name,
      p.roleBadge,
      p.tagline,
      p.profile.ipStrategy?.niche,
      ...(p.profile.tags || []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(clean);
  });
}

export function doesVideoClipMatchPersona(clip: VideoClipEntity, personaId: string): boolean {
  if (!personaId) return true;
  if (clip.primaryPersonaId === personaId) return true;
  if (Array.isArray(clip.referencedPersonaIds) && clip.referencedPersonaIds.includes(personaId)) {
    return true;
  }
  return clip.referenceSlots.some((slot) => slot.personaId === personaId);
}

export interface WorkspaceBadgeCounts {
  photoShoot: number;
  postStudio: number;
  video: number;
  avatarStage: number;
}

export function countWorkspaceItemsForPersona(params: {
  personaId?: string;
  photoShoots: IpPhotoShootEntity[];
  ipPosts: IpPostEntity[];
  videoClips: VideoClipEntity[];
  avatarStages: AvatarStageEntity[];
}): WorkspaceBadgeCounts {
  const { personaId, photoShoots, ipPosts, videoClips, avatarStages } = params;
  if (!personaId) {
    return {
      photoShoot: photoShoots.length,
      postStudio: ipPosts.length,
      video: videoClips.length,
      avatarStage: avatarStages.length,
    };
  }
  return {
    photoShoot: photoShoots.filter((s) => s.personaId === personaId).length,
    postStudio: ipPosts.filter((p) => p.personaId === personaId).length,
    video: videoClips.filter((c) => doesVideoClipMatchPersona(c, personaId)).length,
    avatarStage: avatarStages.filter((st) => st.personaId === personaId).length,
  };
}

export interface PersonaSwitchOutcome {
  nextWorkspaceMode: IpWorkspaceMode;
  nextPersonaId: string;
  matchedStageId?: string;
  matchedClipId?: string;
}

/**
 * 切换全局当前数字人时的统一路由与子实体对齐策略：
 * - 永远停留在当前工坊（不再从视频/主播台把用户强行踢回 IP 档案室）
 * - 若新数字人已有对应的主播台或视频片段，自动优先对齐到该数字人的最新实体
 */
export function resolvePersonaSwitchOutcome(params: {
  currentWorkspaceMode: IpWorkspaceMode;
  targetPersonaId: string;
  avatarStages: AvatarStageEntity[];
  videoClips: VideoClipEntity[];
}): PersonaSwitchOutcome {
  const { currentWorkspaceMode, targetPersonaId, avatarStages, videoClips } = params;
  const matchedStage = avatarStages.find((st) => st.personaId === targetPersonaId);
  const matchedClip = videoClips.find((c) => doesVideoClipMatchPersona(c, targetPersonaId));
  return {
    nextWorkspaceMode: currentWorkspaceMode,
    nextPersonaId: targetPersonaId,
    matchedStageId: matchedStage?.id,
    matchedClipId: matchedClip?.id,
  };
}
