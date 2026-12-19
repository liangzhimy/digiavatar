import crypto from 'node:crypto';
import type {
  CandidateImage,
  IpPhotoShootEntity,
  IpPostEntity,
  IpPostSlide,
  PersonaEntity,
  ProviderSettings,
} from '../types.js';
import { getEffectiveSettings, mutateStore } from '../store.js';
import {
  computeIpPostContentSignature,
  getIpPlatformCardById,
} from '../skills/skillRegistry.js';
import { createSystemClock, type OperationClock } from './clock.js';
import type { OperationDatabase } from './db.js';
import { listActiveMemories } from './memoryService.js';
import type {
  ContentLayoutMode,
  OperationContentPlanRecord,
  OperationLifeEventRecord,
  OperationProfileRecord,
  OperationShotPlanRecord,
} from './types.js';
import {
  planGroundedPostWithAi,
  type OperationAiAdapter,
} from '../agents/operationAgents.js';

export interface GroundedPostConflict {
  paragraphIndex: number;
  term: string;
  message: string;
}

/**
 * 核对正文与移除/取消事件之间的事实冲突（A09）：
 * - 当用户移除某张关键图片（如花束）或取消某事件（如买花）后，检查手改段落或正文是否仍错误声称该事实。
 */
export function detectGroundedPostConflicts(params: {
  body: string;
  title: string;
  removedTerms: string[];
}): GroundedPostConflict[] {
  const cleanTerms = Array.from(
    new Set(params.removedTerms.map((t) => t.trim()).filter((t) => t.length >= 2))
  );
  if (cleanTerms.length === 0) return [];

  const paragraphs = params.body.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const conflicts: GroundedPostConflict[] = [];

  for (const term of cleanTerms) {
    if (params.title.includes(term)) {
      conflicts.push({
        paragraphIndex: -1,
        term,
        message: `标题仍包含已移除或取消的元素「${term}」，请核对并修订`,
      });
    }
    paragraphs.forEach((para, idx) => {
      if (para.includes(term)) {
        conflicts.push({
          paragraphIndex: idx,
          term,
          message: `第 ${idx + 1} 段仍提及已移除或取消的元素「${term}」，请核对图文一致性`,
        });
      }
    });
  }
  return conflicts;
}

/**
 * 基于最终入选有序照片生成自主运营图文作品（A09）：
 * - 复用已有成片，新增生图费用严格为 0
 * - 严格按 orderedCandidateIds 绑定图片顺序与导出编号
 * - 支持 life_album（纯生活相册，无强制大字海报）与 knowledge_card（知识图文）两种版式
 * - 自动保证显式虚拟角色 / AI 创作标识
 * - 可在换图后保留用户手改段落并输出事实冲突提示
 */
export async function generateGroundedOperationPost(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    persona: PersonaEntity;
    profile: OperationProfileRecord;
    contentPlan: OperationContentPlanRecord;
    event: OperationLifeEventRecord;
    shoot: IpPhotoShootEntity;
    shotPlans: OperationShotPlanRecord[];
    orderedCandidateIds: string[];
    layoutMode?: ContentLayoutMode;
    manualEditedParagraphs?: string[];
    removedTermsToCheck?: string[];
    settings?: ProviderSettings;
    aiAdapter?: OperationAiAdapter;
    customStorePath?: string;
    clock?: OperationClock;
    operationsSkillDir?: string;
  }
): Promise<{
  post: IpPostEntity;
  disclosureText: string;
  newImageUnitsCharged: number;
  conflicts: GroundedPostConflict[];
}> {
  const clock = params.clock || createSystemClock();
  const settings = params.settings || getEffectiveSettings();
  const layoutMode: ContentLayoutMode = params.layoutMode || params.contentPlan.layoutMode || 'life_album';

  // 严格校验 orderedCandidateIds 归属与无重复
  const candById = new Map<string, CandidateImage>(params.shoot.candidates.map((c) => [c.id, c]));
  const shotByCandId = new Map<string, OperationShotPlanRecord>();
  for (const sp of params.shotPlans) {
    if (sp.candidateId) shotByCandId.set(sp.candidateId, sp);
  }

  const seen = new Set<string>();
  const orderedPhotos: Array<{ candidate: CandidateImage; shotPlan?: OperationShotPlanRecord }> = [];
  for (const rawId of params.orderedCandidateIds) {
    const cid = rawId.trim();
    if (!cid) continue;
    if (seen.has(cid)) throw new Error(`入选候选图列表存在重复 ID：${cid}`);
    const cand = candById.get(cid);
    if (!cand || !cand.imageUrl) {
      throw new Error(`候选图 ${cid} 不存在于当前拍摄记录中或尚无成片`);
    }
    seen.add(cid);
    orderedPhotos.push({ candidate: cand, shotPlan: shotByCandId.get(cid) });
  }
  if (orderedPhotos.length === 0) {
    throw new Error('没有可用的入选照片，无法生成图文');
  }

  // 仅向文案模型传入有效活跃记忆（已取消/已删除记忆已被 listActiveMemories 排除）
  const confirmedMemories = listActiveMemories(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.persona.id,
    asOfDate: params.contentPlan.localDate,
    limit: 15,
  });

  const planned = await planGroundedPostWithAi(
    {
      persona: params.persona,
      profile: params.profile,
      contentPlan: params.contentPlan,
      event: params.event,
      selectedPhotos: orderedPhotos.map((p, idx) => ({
        candidateId: p.candidate.id,
        index: idx,
        methodId: p.shotPlan?.methodId || 'natural_candid',
        shotTitle: p.shotPlan?.shotTitle || p.candidate.shotTitle || `图 ${idx + 1}`,
        sceneDetail: p.shotPlan?.sceneDetail || p.candidate.sceneDetail || '',
        requiresPerson: p.shotPlan ? p.shotPlan.requiresPerson : true,
        narrativeRole: p.shotPlan?.narrativeRole || (idx === 0 ? 'opening' : 'process'),
      })),
      layoutMode,
      confirmedMemories,
      manualEditedParagraphs: params.manualEditedParagraphs,
      settings,
      operationsSkillDir: params.operationsSkillDir,
    },
    params.aiAdapter
  );

  // 确保显式虚拟标识落地
  const disclosureText =
    planned.disclosureText.trim() ||
    params.profile.personaExtension.disclosureText.trim() ||
    '本内容由虚拟数字人 AI 创作，属虚构生活企划';

  let finalBody = planned.body.trim();
  // 若有用户手改段落，保证保留在正文中
  for (const manualPara of params.manualEditedParagraphs || []) {
    const clean = manualPara.trim();
    if (clean && !finalBody.includes(clean)) {
      finalBody = `${finalBody}\n\n${clean}`;
    }
  }
  if (!finalBody.includes('虚拟') && !finalBody.includes('AI')) {
    finalBody = `${finalBody}\n\n（${disclosureText}）`;
  }

  const platform = getIpPlatformCardById(params.contentPlan.platformId);
  const platformId = platform?.id || params.contentPlan.platformId || 'xiaohongshu';
  const platformName = platform?.name || platformId;
  const nowIso = clock.now().toISOString();

  const slides: IpPostSlide[] = orderedPhotos.map((item, idx) => {
    const caption =
      planned.slideCaptions[idx]?.trim() ||
      item.shotPlan?.shotTitle ||
      item.candidate.shotTitle ||
      `第 ${idx + 1} 张`;
    const isLifeAlbum = layoutMode === 'life_album';
    return {
      id: `slide-op-${crypto.randomUUID().slice(0, 8)}`,
      index: idx,
      role:
        idx === 0
          ? 'cover'
          : idx === orderedPhotos.length - 1 && orderedPhotos.length > 2
            ? 'summary'
            : 'scene',
      sceneId: 'autonomous',
      visualBrief: caption.slice(0, 140),
      imageUrl: item.candidate.imageUrl,
      generationStatus: 'ready',
      qaReview: item.candidate.qaReview,
      // 生活相册不强制加封面大字海报；知识型图文保留结构化卡片叠字
      overlayTemplate: isLifeAlbum ? 'clean-photo' : idx === 0 ? 'xhs-bold' : 'minimal-card',
      overlayTheme: idx === 0 ? 'obsidian-gold' : 'warm-ivory',
      overlayPosition: idx === 0 ? 'top' : 'bottom',
      overlayBadge: isLifeAlbum ? '' : params.contentPlan.pillar.slice(0, 12),
      overlayHeadline: isLifeAlbum ? '' : (idx === 0 ? planned.title : caption).slice(0, 24),
      overlaySubline: isLifeAlbum ? '' : (item.shotPlan?.sceneDetail || '').slice(0, 40),
      overlayFontScale: 1,
    };
  });

  const hashtags = Array.from(
    new Set([...planned.hashtags.map((h) => h.replace(/^#+/, '').trim()).filter(Boolean), 'AI虚拟日常'])
  ).slice(0, 10);

  const post: IpPostEntity = {
    id: `post-op-${crypto.randomUUID().slice(0, 8)}`,
    personaId: params.persona.id,
    personaName: params.persona.name,
    platformId,
    platformName,
    aspectRatio: params.shoot.aspectRatio,
    topic: params.contentPlan.title,
    title: planned.title.slice(0, 80),
    titleOptions: planned.titleOptions.slice(0, 5),
    body: finalBody,
    hashtags,
    spokenScript: planned.spokenScript || '',
    visualStyle: params.persona.profile.visualStyle,
    realismSkillId: params.shoot.realismSkillId,
    realismSkillName: params.shoot.realismSkillName,
    contentSignature: computeIpPostContentSignature({
      platformId,
      stylePresetId: params.persona.profile.visualStyle?.presetId,
      realismSkillId: params.shoot.realismSkillId,
    }),
    slides,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  mutateStore((s) => {
    if (!Array.isArray(s.ipPosts)) s.ipPosts = [];
    s.ipPosts.unshift(post);
  }, params.customStorePath);

  // 更新内容计划状态为 produced
  db.raw
    .prepare("UPDATE operation_content_plans SET status = 'produced', updated_at = ? WHERE id = ?")
    .run(nowIso, params.contentPlan.id);

  const conflicts = detectGroundedPostConflicts({
    title: post.title,
    body: post.body,
    removedTerms: params.removedTermsToCheck || [],
  });

  return {
    post,
    disclosureText,
    newImageUnitsCharged: 0, // 复用已有成片，新增生图费用严格为 0
    conflicts,
  };
}
