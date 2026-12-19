import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { CandidateImage, IpPhotoShootEntity, PersonaEntity } from '../types.js';
import { MEDIA_DIR } from '../paths.js';
import type { BillingService } from '../billing/billingStore.js';
import { createSystemClock, type OperationClock } from './clock.js';
import type { OperationDatabase } from './db.js';
import {
  executeOperationPhotoShoot,
  listShotPlansForContentPlan,
  type ExecuteOperationShootDeps,
} from './photographyService.js';
import type {
  CurationRejectedCandidate,
  OperationContentPlanRecord,
  OperationCurationRecord,
  OperationProfileRecord,
  OperationShotPlanRecord,
  ShotNarrativeRole,
} from './types.js';

const NARRATIVE_ORDER: Record<ShotNarrativeRole, number> = {
  opening: 0,
  process: 1,
  detail: 2,
  climax: 3,
  closing: 4,
};

const FACE_IDENTITY_ISSUE_RE = /(换脸|人脸|五官|身份|人物缺失|没人|找不到人物)/;
const SEVERE_ANATOMY_RE = /(多指|畸形|断手|肢体|扭曲|崩坏|融化|鬼脸)/;

/**
 * 针对本地媒体文件计算 64-bit 差异哈希（dHash）用于真实像素级重复图检测；
 * 测试或非本地路径时退化为指纹特征字符串，确保真实和模拟环境均能准确去重。
 */
async function computeCandidateFingerprint(cand: CandidateImage): Promise<{
  dhashBits: string | null;
  metaKey: string;
}> {
  let dhashBits: string | null = null;
  if (cand.imageUrl.startsWith('/media/')) {
    const absPath = path.join(MEDIA_DIR, path.basename(cand.imageUrl));
    if (fs.existsSync(absPath)) {
      try {
        const raw = await sharp(absPath)
          .greyscale()
          .resize(9, 8, { fit: 'fill' })
          .raw()
          .toBuffer();
        let bits = '';
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            const left = raw[y * 9 + x] ?? 0;
            const right = raw[y * 9 + x + 1] ?? 0;
            bits += left > right ? '1' : '0';
          }
        }
        dhashBits = bits;
      } catch {
        dhashBits = null;
      }
    }
  }
  const metaKey = `${cand.imageUrl.trim()}::${(cand.shotTitle || '').trim()}::${(cand.sceneDetail || '').trim()}`;
  return { dhashBits, metaKey };
}

function hammingDistance(a: string, b: string): number {
  const len = Math.min(a.length, b.length);
  let dist = 0;
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) dist++;
  }
  return dist;
}

export interface CandidateWithShotMeta {
  candidate: CandidateImage;
  shotPlan?: OperationShotPlanRecord;
  /** 显式标记的重复源 ID（兼容测试注入或外部去重线索） */
  duplicateOfCandidateId?: string;
}

export interface AutoCurateInput {
  ownerUserId: string;
  personaId: string;
  planId: string;
  shootId: string;
  candidates: CandidateWithShotMeta[];
  requiredShotPlans?: OperationShotPlanRecord[];
  manualSelectedCandidateIds?: string[];
  manualCoverCandidateId?: string;
  minCount?: number;
  maxCount?: number;
  clock?: OperationClock;
}

export interface AutoCurateOutput {
  curation: OperationCurationRecord;
  orderedCandidates: CandidateImage[];
}

function evaluateCandidateQuality(item: CandidateWithShotMeta): {
  qualified: boolean;
  needsHumanReview: boolean;
  score: number;
  rejectReason?: string;
  reviewReason?: string;
} {
  const { candidate, shotPlan } = item;
  if (!candidate.imageUrl || !candidate.imageUrl.trim()) {
    return { qualified: false, needsHumanReview: false, score: 0, rejectReason: '图片生成失败或地址为空' };
  }

  const requiresPerson = shotPlan ? shotPlan.requiresPerson : true;
  const qa = candidate.qaReview;

  if (!qa) {
    return {
      qualified: true,
      needsHumanReview: true,
      score: 50,
      reviewReason: '缺少视觉质检结果，需人工复核确认',
    };
  }

  if (qa.status === 'pending' || qa.status === 'error') {
    return {
      qualified: true,
      needsHumanReview: true,
      score: 40,
      reviewReason: `视觉质检未完成或服务不可用（${qa.summary || qa.status}），已转待人工复核`,
    };
  }

  // 非人物镜头（空镜/静物/食物/宠物）严禁因“无人脸/未检出人物”而判不合格（T08）
  const relevantIssues = qa.issues.filter((iss) => {
    if (!requiresPerson && FACE_IDENTITY_ISSUE_RE.test(`${iss.category} ${iss.description}`)) {
      return false;
    }
    return true;
  });

  const severeIssue = relevantIssues.find(
    (iss) =>
      iss.severity === 'high' ||
      (requiresPerson && FACE_IDENTITY_ISSUE_RE.test(`${iss.category} ${iss.description}`)) ||
      SEVERE_ANATOMY_RE.test(`${iss.category} ${iss.description}`)
  );

  if (severeIssue) {
    return {
      qualified: false,
      needsHumanReview: false,
      score: 0,
      rejectReason: `视觉质检淘汰（${severeIssue.category}）：${severeIssue.description}`,
    };
  }

  const mediumCount = relevantIssues.filter((i) => i.severity === 'medium').length;
  const baseScore = qa.status === 'pass' || relevantIssues.length === 0 ? 100 : Math.max(60, 90 - mediumCount * 15);

  return {
    qualified: true,
    needsHumanReview: false,
    score: baseScore,
  };
}

/**
 * AI 自动选片引擎（A08 / T08 / T09）：
 * 1) 区分人物镜头与非人物空镜/静物分别质检评估（空镜绝不因无人脸失败）
 * 2) 剔除失败图与严重身份/肢体畸变图
 * 3) 像素 dHash + 元数据相似度去重，淘汰重复图
 * 4) 合格的手选封面与手选照片享有最高优先级
 * 5) 按叙事弧线排序并检查必需镜头缺口，视觉服务异常时标记待人工复核
 */
export async function curateShootCandidates(
  db: OperationDatabase,
  input: AutoCurateInput
): Promise<AutoCurateOutput> {
  const clock = input.clock || createSystemClock();
  const nowIso = clock.now().toISOString();
  const maxCount = Math.max(1, Math.min(8, input.maxCount ?? 6));
  const manualSelectSet = new Set(input.manualSelectedCandidateIds || []);
  const manualCoverId = (input.manualCoverCandidateId || '').trim() || null;

  const rejected: CurationRejectedCandidate[] = [];
  const reviewReasons: string[] = [];
  let needsHumanReview = false;

  interface ScoredCandidate {
    item: CandidateWithShotMeta;
    score: number;
    isManualSelected: boolean;
    isManualCover: boolean;
    dhashBits: string | null;
    metaKey: string;
  }

  const qualifiedPool: ScoredCandidate[] = [];

  for (const item of input.candidates) {
    const evalRes = evaluateCandidateQuality(item);
    if (evalRes.needsHumanReview) {
      needsHumanReview = true;
      if (evalRes.reviewReason) reviewReasons.push(evalRes.reviewReason);
    }
    if (!evalRes.qualified) {
      rejected.push({
        candidateId: item.candidate.id,
        shotId: item.shotPlan?.shotId,
        reason: evalRes.rejectReason || '质量不合格',
      });
      continue;
    }

    const fp = await computeCandidateFingerprint(item.candidate);
    const isManualCover = manualCoverId === item.candidate.id;
    const isManualSelected = isManualCover || manualSelectSet.has(item.candidate.id);
    const diversityBonus = item.shotPlan && !item.shotPlan.requiresPerson ? 8 : 5;

    qualifiedPool.push({
      item,
      score: evalRes.score + diversityBonus + (isManualSelected ? 30 : 0) + (isManualCover ? 50 : 0),
      isManualSelected,
      isManualCover,
      dhashBits: fp.dhashBits,
      metaKey: fp.metaKey,
    });
  }

  // 相似度去重（手选项优先保留，先按优先级排序再逐一去重）
  const priorityOrder = qualifiedPool.slice().sort((a, b) => {
    if (a.isManualCover !== b.isManualCover) return a.isManualCover ? -1 : 1;
    if (a.isManualSelected !== b.isManualSelected) return a.isManualSelected ? -1 : 1;
    return b.score - a.score;
  });

  const deduped: ScoredCandidate[] = [];
  const keptIds = new Set<string>();

  for (const cand of priorityOrder) {
    // 显式重复标记或同 URL / 高相似 dHash（汉明距离 <= 4）判定为重复图
    const dupSource =
      (cand.item.duplicateOfCandidateId && keptIds.has(cand.item.duplicateOfCandidateId)
        ? cand.item.duplicateOfCandidateId
        : null) ||
      deduped.find((prev) => {
        if (prev.item.candidate.imageUrl === cand.item.candidate.imageUrl) return true;
        if (prev.dhashBits && cand.dhashBits && hammingDistance(prev.dhashBits, cand.dhashBits) <= 4) {
          return true;
        }
        if (
          prev.item.candidate.shotTitle &&
          cand.item.candidate.shotTitle &&
          prev.item.candidate.shotTitle === cand.item.candidate.shotTitle &&
          prev.item.candidate.sceneDetail === cand.item.candidate.sceneDetail &&
          !cand.isManualSelected
        ) {
          return true;
        }
        return false;
      })?.item.candidate.id ||
      null;

    if (dupSource) {
      rejected.push({
        candidateId: cand.item.candidate.id,
        shotId: cand.item.shotPlan?.shotId,
        reason: `与已入选照片（${dupSource}）画面高度重复，已去重淘汰`,
      });
      continue;
    }

    deduped.push(cand);
    keptIds.add(cand.item.candidate.id);
  }

  // 挑选封面：合格的手选封面必为第一顺位；否则挑选质量最高且优先人物/opening 的封面
  let coverEntry: ScoredCandidate | null =
    deduped.find((c) => c.isManualCover) ||
    deduped
      .slice()
      .sort((a, b) => {
        const aRole = a.item.shotPlan?.narrativeRole === 'opening' ? 1 : 0;
        const bRole = b.item.shotPlan?.narrativeRole === 'opening' ? 1 : 0;
        if (aRole !== bRole) return bRole - aRole;
        return b.score - a.score;
      })[0] ||
    null;

  // 选出最终入选集（最多 maxCount 张）：先保证封面 + 其余手选 + 剩余最高分，最后按叙事顺序排列非封面照片
  const chosenSet: ScoredCandidate[] = [];
  if (coverEntry) chosenSet.push(coverEntry);
  for (const c of deduped) {
    if (chosenSet.length >= maxCount) break;
    if (c === coverEntry) continue;
    chosenSet.push(c);
  }
  for (const c of deduped) {
    if (!chosenSet.includes(c)) {
      rejected.push({
        candidateId: c.item.candidate.id,
        shotId: c.item.shotPlan?.shotId,
        reason: `超出本篇最大张数上限（${maxCount} 张），按综合评分落选`,
      });
    }
  }

  const coverCandidate = coverEntry ? coverEntry.item.candidate : null;
  const restOrdered = chosenSet
    .filter((c) => c !== coverEntry)
    .sort((a, b) => {
      const aRole = a.item.shotPlan ? NARRATIVE_ORDER[a.item.shotPlan.narrativeRole] ?? 2 : 2;
      const bRole = b.item.shotPlan ? NARRATIVE_ORDER[b.item.shotPlan.narrativeRole] ?? 2 : 2;
      if (aRole !== bRole) return aRole - bRole;
      const aIdx = a.item.shotPlan?.shotIndex ?? 99;
      const bIdx = b.item.shotPlan?.shotIndex ?? 99;
      return aIdx - bIdx;
    })
    .map((c) => c.item.candidate);

  const orderedCandidates = coverCandidate ? [coverCandidate, ...restOrdered] : restOrdered;

  // 检查必需镜头缺口
  const selectedShotIds = new Set(
    chosenSet.map((c) => c.item.shotPlan?.shotId).filter((x): x is string => Boolean(x))
  );
  const missingRequiredShotIds = (input.requiredShotPlans || [])
    .filter((sp) => sp.required && !selectedShotIds.has(sp.shotId))
    .map((sp) => sp.shotId);

  if (missingRequiredShotIds.length > 0) {
    needsHumanReview = true;
    reviewReasons.push(`缺少必需关键镜头（${missingRequiredShotIds.join('、')}）`);
  }

  if (orderedCandidates.length === 0) {
    needsHumanReview = true;
    reviewReasons.push('没有合格入选照片，已拦截并转人工复核');
  }

  const rationaleParts = [
    `共评审 ${input.candidates.length} 张候选，入选 ${orderedCandidates.length} 张、淘汰 ${rejected.length} 张`,
    coverCandidate
      ? `封面选用 ${coverCandidate.shotTitle || coverCandidate.id}${coverEntry?.isManualCover ? '（尊重用户手选封面）' : ''}`
      : '暂无可用封面',
    missingRequiredShotIds.length > 0 ? `缺失必需镜头：${missingRequiredShotIds.join('、')}` : '关键叙事镜头齐全',
  ];

  const recordId = `opcur-${crypto.randomUUID().slice(0, 10)}`;
  const curation: OperationCurationRecord = {
    id: recordId,
    ownerUserId: input.ownerUserId,
    personaId: input.personaId,
    planId: input.planId,
    shootId: input.shootId,
    selectedCandidateIds: orderedCandidates.map((c) => c.id),
    coverCandidateId: coverCandidate?.id || null,
    rejectedCandidates: rejected,
    missingRequiredShotIds,
    needsHumanReview,
    reviewReason: reviewReasons.length > 0 ? Array.from(new Set(reviewReasons)).join('；') : null,
    rationaleSummary: rationaleParts.join('；'),
    createdAt: nowIso,
  };

  db.transaction(() => {
    db.raw
      .prepare(
        `INSERT INTO operation_curation_records (
          id, owner_user_id, persona_id, plan_id, shoot_id,
          selected_candidate_ids_json, cover_candidate_id, rejected_candidates_json,
          missing_required_shot_ids_json, needs_human_review, review_reason,
          rationale_summary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        curation.id,
        curation.ownerUserId,
        curation.personaId,
        curation.planId,
        curation.shootId,
        JSON.stringify(curation.selectedCandidateIds),
        curation.coverCandidateId,
        JSON.stringify(curation.rejectedCandidates),
        JSON.stringify(curation.missingRequiredShotIds),
        curation.needsHumanReview ? 1 : 0,
        curation.reviewReason,
        curation.rationaleSummary,
        curation.createdAt
      );
  });

  return { curation, orderedCandidates };
}

/**
 * 局部补拍协调器（A08 / T09）：
 * - 默认不自动付费补拍；仅当用户开启 allowAutoReshoot 且每镜补拍次数 < maxReshootPerShot（上限 1）且预算充足时补拍缺失必需镜头；
 * - 补拍失败、预算不足或再次未通过时立即停止并标记 needsHumanReview=true，绝不无限重试！
 */
export async function curateAndTargetedReshoot(
  db: OperationDatabase,
  billing: BillingService,
  params: {
    ownerUserId: string;
    persona: PersonaEntity;
    profile: OperationProfileRecord;
    contentPlan: OperationContentPlanRecord;
    shoot: IpPhotoShootEntity;
    manualSelectedCandidateIds?: string[];
    manualCoverCandidateId?: string;
    clock?: OperationClock;
  },
  deps: ExecuteOperationShootDeps = {}
): Promise<{
  curation: OperationCurationRecord;
  orderedCandidates: CandidateImage[];
  reshotShotIds: string[];
  reshootStoppedReason: string | null;
}> {
  const clock = params.clock || createSystemClock();
  const buildMetaList = (shoot: IpPhotoShootEntity, shots: OperationShotPlanRecord[]): CandidateWithShotMeta[] => {
    const byCandId = new Map<string, OperationShotPlanRecord>();
    for (const sp of shots) {
      if (sp.candidateId) byCandId.set(sp.candidateId, sp);
    }
    return shoot.candidates.map((c) => ({
      candidate: c,
      shotPlan: byCandId.get(c.id),
    }));
  };

  let currentShoot = params.shoot;
  let shots = listShotPlansForContentPlan(db, params.ownerUserId, params.persona.id, params.contentPlan.id);

  let result = await curateShootCandidates(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.persona.id,
    planId: params.contentPlan.id,
    shootId: currentShoot.id,
    candidates: buildMetaList(currentShoot, shots),
    requiredShotPlans: shots,
    manualSelectedCandidateIds: params.manualSelectedCandidateIds,
    manualCoverCandidateId: params.manualCoverCandidateId,
    clock,
  });

  const reshotShotIds: string[] = [];
  let reshootStoppedReason: string | null = null;

  if (result.curation.missingRequiredShotIds.length === 0) {
    return { ...result, reshotShotIds, reshootStoppedReason };
  }

  if (!params.profile.allowAutoReshoot) {
    reshootStoppedReason = '未开启自动局部补拍，已保留原图并转待人工复核';
    return { ...result, reshotShotIds, reshootStoppedReason };
  }

  const maxPerShot = Math.min(1, Math.max(0, params.profile.maxReshootPerShot));
  const missingSet = new Set(result.curation.missingRequiredShotIds);
  const eligible = shots.filter((sp) => missingSet.has(sp.shotId) && sp.reshootCount < maxPerShot);

  if (eligible.length === 0) {
    reshootStoppedReason = `缺失镜头已达每镜最多补拍 ${maxPerShot} 次上限，已停止重试并转待人工复核`;
    return { ...result, reshotShotIds, reshootStoppedReason };
  }

  // 标记待补拍镜头并递增 reshootCount（确保绝不超过 1 次）
  db.transaction(() => {
    for (const sp of eligible) {
      db.raw
        .prepare(
          `UPDATE operation_shot_plans
           SET status = 'planned', candidate_id = NULL, reshoot_count = reshoot_count + 1, updated_at = ?
           WHERE id = ?`
        )
        .run(clock.now().toISOString(), sp.id);
    }
  });

  const refreshedForReshoot = listShotPlansForContentPlan(
    db,
    params.ownerUserId,
    params.persona.id,
    params.contentPlan.id
  ).filter((sp) => eligible.some((e) => e.id === sp.id));

  const reshootExec = await executeOperationPhotoShoot(
    db,
    billing,
    {
      ownerUserId: params.ownerUserId,
      persona: params.persona,
      profile: params.profile,
      contentPlan: params.contentPlan,
      shots: refreshedForReshoot,
      existingShootId: currentShoot.id,
      clock,
    },
    deps
  );

  currentShoot = reshootExec.shoot;
  reshotShotIds.push(...refreshedForReshoot.map((s) => s.shotId));
  if (reshootExec.budgetExhausted) {
    reshootStoppedReason = '预算不足已中止局部补拍并转人工复核';
  } else if (reshootExec.failedCount > 0) {
    reshootStoppedReason = '局部补拍未全部成功，已达单次补拍上限并转人工复核';
  }

  shots = listShotPlansForContentPlan(db, params.ownerUserId, params.persona.id, params.contentPlan.id);
  result = await curateShootCandidates(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.persona.id,
    planId: params.contentPlan.id,
    shootId: currentShoot.id,
    candidates: buildMetaList(currentShoot, shots),
    requiredShotPlans: shots,
    manualSelectedCandidateIds: params.manualSelectedCandidateIds,
    manualCoverCandidateId: params.manualCoverCandidateId,
    clock,
  });

  return {
    ...result,
    reshotShotIds,
    reshootStoppedReason,
  };
}
