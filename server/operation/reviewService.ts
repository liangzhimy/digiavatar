import crypto from 'node:crypto';
import type { IpPostEntity, PersonaEntity } from '../types.js';
import { getPhotoShootById } from '../ip/photoShootService.js';
import { updateIpPost } from '../ip/ipPostService.js';
import type { BillingService } from '../billing/billingStore.js';
import { createSystemClock, type OperationClock } from './clock.js';
import type { OperationDatabase } from './db.js';
import {
  executeOperationPhotoShoot,
  listShotPlansForContentPlan,
  type ExecuteOperationShootDeps,
} from './photographyService.js';
import { detectGroundedPostConflicts } from './postEditorService.js';
import type {
  OperationContentPlanRecord,
  OperationCurationRecord,
  OperationProfileRecord,
  OperationReviewLogRecord,
  OperationWorkRecord,
  OperationWorkRevisionRecord,
  OperationWorkStatus,
  VerifiedWorkExportManifest,
  WorkReviewIssue,
  WorkRevisionSnapshot,
} from './types.js';

interface WorkRow {
  id: string;
  owner_user_id: string;
  persona_id: string;
  run_id: string | null;
  plan_id: string;
  event_id: string | null;
  shoot_id: string;
  post_id: string;
  local_date: string;
  platform_id: string;
  status: string;
  latest_revision: number;
  approved_revision: number | null;
  approved_content_hash: string | null;
  exported_at: string | null;
  created_at: string;
  updated_at: string;
}

interface WorkRevRow {
  id: string;
  work_id: string;
  revision: number;
  content_hash: string;
  ordered_candidate_ids_json: string;
  snapshot_json: string;
  issues_json: string;
  change_note: string;
  created_at: string;
}

interface ReviewLogRow {
  id: string;
  owner_user_id: string;
  persona_id: string;
  work_id: string;
  work_revision: number;
  actor: string;
  decision: string;
  reason: string;
  target_shot_id: string | null;
  issues_json: string;
  created_at: string;
}

function rowToWork(row: WorkRow): OperationWorkRecord {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    personaId: row.persona_id,
    runId: row.run_id,
    planId: row.plan_id,
    eventId: row.event_id,
    shootId: row.shoot_id,
    postId: row.post_id,
    localDate: row.local_date,
    platformId: row.platform_id,
    status: row.status as OperationWorkStatus,
    latestRevision: Number(row.latest_revision),
    approvedRevision: row.approved_revision === null ? null : Number(row.approved_revision),
    approvedContentHash: row.approved_content_hash,
    exportedAt: row.exported_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToWorkRevision(row: WorkRevRow): OperationWorkRevisionRecord {
  return {
    id: row.id,
    workId: row.work_id,
    revision: Number(row.revision),
    contentHash: row.content_hash,
    orderedCandidateIds: JSON.parse(row.ordered_candidate_ids_json) as string[],
    snapshot: JSON.parse(row.snapshot_json) as WorkRevisionSnapshot,
    issues: JSON.parse(row.issues_json) as WorkReviewIssue[],
    changeNote: row.change_note,
    createdAt: row.created_at,
  };
}

function rowToReviewLog(row: ReviewLogRow): OperationReviewLogRecord {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    personaId: row.persona_id,
    workId: row.work_id,
    workRevision: Number(row.work_revision),
    actor: row.actor,
    decision: row.decision as OperationReviewLogRecord['decision'],
    reason: row.reason,
    targetShotId: row.target_shot_id,
    issues: JSON.parse(row.issues_json) as WorkReviewIssue[],
    createdAt: row.created_at,
  };
}

const FALSE_ENDORSEMENT_RE =
  /(亲测有效|实测根治|真实消费打卡|本人亲访探店|全网第一|绝对有效|100%有效|包治百病|官方代言推荐)/i;

export function computeWorkSnapshotHash(
  orderedCandidateIds: string[],
  snapshot: WorkRevisionSnapshot
): string {
  const payload = JSON.stringify({
    orderedCandidateIds,
    title: snapshot.title,
    body: snapshot.body,
    hashtags: snapshot.hashtags,
    disclosureText: snapshot.disclosureText,
    authorizationOk: snapshot.authorizationOk,
    slides: snapshot.slides.map((s) => ({
      index: s.index,
      candidateId: s.candidateId,
      imageUrl: s.imageUrl,
      caption: s.caption,
    })),
  });
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 20);
}

/**
 * 整篇合规、授权、标识与图文一致性检查（A10 / T11）：
 * 分为 must_fix（阻断批准）、needs_confirm（需人工确认）、suggestion（普通建议）。
 */
export function evaluateWorkComplianceIssues(params: {
  snapshot: WorkRevisionSnapshot;
  curationNeedsHumanReview?: boolean;
  curationReviewReason?: string | null;
  removedTerms?: string[];
  tabooWords?: string[];
}): WorkReviewIssue[] {
  const issues: WorkReviewIssue[] = [];
  const { snapshot } = params;

  // 1. 必选：虚拟角色与 AI 创作标识
  if (
    !snapshot.disclosureText.trim() ||
    !/(虚拟|AI|数字人|虚构)/i.test(snapshot.disclosureText)
  ) {
    issues.push({
      level: 'must_fix',
      category: 'disclosure',
      location: 'disclosure',
      message: '缺少明确的虚拟角色或 AI 创作标识说明',
      fixAction: '请补充显式声明（例如“本内容由虚拟数字人 AI 创作，属虚构生活企划”）',
    });
  }

  // 2. 必选：肖像与关联素材授权状态
  if (!snapshot.authorizationOk) {
    issues.push({
      level: 'must_fix',
      category: 'authorization',
      location: 'authorization',
      message: snapshot.authorizationNote || '缺少必要的人物形象或关联角色/声音授权',
      fixAction: '请确认人物授权或移除未授权关联素材后再批准',
    });
  }

  // 3. 必选：禁止编造真实消费、探店或功效背书（T11）
  const fullText = `${snapshot.title}\n${snapshot.body}`;
  const endorsementHit = fullText.match(FALSE_ENDORSEMENT_RE);
  if (endorsementHit) {
    issues.push({
      level: 'must_fix',
      category: 'compliance',
      location: snapshot.title.includes(endorsementHit[0]) ? 'title' : 'body',
      message: `检测到疑似虚假消费、探店或功效背书表述「${endorsementHit[0]}」`,
      fixAction: '请改写为虚拟角色观察或创作分享口吻，删除绝对化或虚假亲测表述',
    });
  }

  // 4. 必选：禁区词拦截
  for (const word of params.tabooWords || []) {
    const clean = word.trim();
    if (clean && fullText.includes(clean)) {
      issues.push({
        level: 'must_fix',
        category: 'compliance',
        location: snapshot.title.includes(clean) ? 'title' : 'body',
        message: `正文或标题包含人物禁区词「${clean}」`,
        fixAction: `请移除「${clean}」并保持人设合规边界`,
      });
    }
  }

  // 5. 必选：图文与已取消事件冲突检查
  const conflicts = detectGroundedPostConflicts({
    title: snapshot.title,
    body: snapshot.body,
    removedTerms: params.removedTerms || [],
  });
  for (const c of conflicts) {
    issues.push({
      level: 'must_fix',
      category: 'factual_grounding',
      location: c.paragraphIndex < 0 ? 'title' : `body_p${c.paragraphIndex + 1}`,
      message: c.message,
      fixAction: `请移除已失效元素「${c.term}」以保证图文一致`,
    });
  }

  // 6. 必选：至少包含 1 张可用图片
  if (snapshot.slides.length === 0) {
    issues.push({
      level: 'must_fix',
      category: 'quality',
      location: 'slides',
      message: '当前作品没有入选成片',
      fixAction: '请先选入至少一张合格照片',
    });
  }

  // 7. 需人工确认：选片/质检未完成或关键镜头缺口
  if (params.curationNeedsHumanReview) {
    issues.push({
      level: 'needs_confirm',
      category: 'quality',
      location: 'slides',
      message: params.curationReviewReason || '自动视觉质检未完全通过或存在缺口，请人工逐张确认成片',
      fixAction: '核对每张图片细节，如有瑕疵可点击「单镜退回重拍」',
    });
  }

  // 8. 普通建议：标题长度 / 标签数量
  if (snapshot.title.length > 26) {
    issues.push({
      level: 'suggestion',
      category: 'quality',
      location: 'title',
      message: `标题当前 ${snapshot.title.length} 字，略长于小红书推荐 20 字内阅读区`,
      fixAction: '可从标题备选中换用更精炼版本',
    });
  }
  if (snapshot.hashtags.length < 3) {
    issues.push({
      level: 'suggestion',
      category: 'quality',
      location: 'hashtags',
      message: '话题标签少于 3 个，建议补充 3–6 个精准长尾标签',
      fixAction: '在标签栏追加栏目相关标签',
    });
  }

  return issues;
}

export function createWorkWithInitialRevision(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    runId?: string | null;
    plan: OperationContentPlanRecord;
    shootId: string;
    post: IpPostEntity;
    curation?: OperationCurationRecord | null;
    orderedCandidateIds: string[];
    disclosureText: string;
    authorizationOk?: boolean;
    authorizationNote?: string;
    factSources: Array<{ type: string; id: string; summary: string }>;
    tabooWords?: string[];
    shotMethodMap?: Map<string, { shotId: string; methodId: any }>;
    clock?: OperationClock;
  }
): { work: OperationWorkRecord; revision: OperationWorkRevisionRecord } {
  const clock = params.clock || createSystemClock();
  const nowIso = clock.now().toISOString();
  const workId = `opwork-${crypto.randomUUID().slice(0, 10)}`;

  const snapshot: WorkRevisionSnapshot = {
    title: params.post.title,
    titleOptions: params.post.titleOptions,
    body: params.post.body,
    hashtags: params.post.hashtags,
    spokenScript: params.post.spokenScript,
    disclosureText: params.disclosureText,
    layoutMode: params.plan.layoutMode,
    authorizationOk: params.authorizationOk !== false,
    authorizationNote: params.authorizationNote,
    slides: params.post.slides.map((sl, idx) => {
      const cid = params.orderedCandidateIds[idx] || `cand-${idx + 1}`;
      const meta = params.shotMethodMap?.get(cid);
      return {
        index: idx,
        candidateId: cid,
        shotId: meta?.shotId,
        methodId: meta?.methodId,
        imageUrl: sl.imageUrl || '',
        caption: sl.visualBrief || '',
        overlayTemplate: sl.overlayTemplate,
      };
    }),
    factSources: params.factSources,
    selectionRationale: params.curation?.rationaleSummary || '自动选片完成',
  };

  const contentHash = computeWorkSnapshotHash(params.orderedCandidateIds, snapshot);
  const issues = evaluateWorkComplianceIssues({
    snapshot,
    curationNeedsHumanReview: params.curation?.needsHumanReview,
    curationReviewReason: params.curation?.reviewReason,
    tabooWords: params.tabooWords,
  });

  return db.transaction(() => {
    db.raw
      .prepare(
        `INSERT INTO operation_works (
          id, owner_user_id, persona_id, run_id, plan_id, event_id, shoot_id, post_id,
          local_date, platform_id, status, latest_revision, approved_revision,
          approved_content_hash, exported_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', 1, NULL, NULL, NULL, ?, ?)`
      )
      .run(
        workId,
        params.ownerUserId,
        params.personaId,
        params.runId ?? params.plan.runId ?? null,
        params.plan.id,
        params.plan.eventId ?? null,
        params.shootId,
        params.post.id,
        params.plan.localDate,
        params.plan.platformId,
        nowIso,
        nowIso
      );

    const revId = `opwrev-${crypto.randomUUID().slice(0, 10)}`;
    db.raw
      .prepare(
        `INSERT INTO operation_work_revisions (
          id, work_id, revision, content_hash, ordered_candidate_ids_json,
          snapshot_json, issues_json, change_note, created_at
        ) VALUES (?, ?, 1, ?, ?, ?, ?, '初始自主生成成稿，进入待审核箱', ?)`
      )
      .run(
        revId,
        workId,
        contentHash,
        JSON.stringify(params.orderedCandidateIds),
        JSON.stringify(snapshot),
        JSON.stringify(issues),
        nowIso
      );

    const work = getOperationWorkById(db, params.ownerUserId, params.personaId, workId)!;
    const revision = getWorkRevision(db, workId, 1)!;
    return { work, revision };
  });
}

export function getOperationWorkById(
  db: OperationDatabase,
  ownerUserId: string,
  personaId: string,
  workId: string
): OperationWorkRecord | null {
  const row = db.raw
    .prepare(
      `SELECT * FROM operation_works
       WHERE id = ? AND owner_user_id = ? AND persona_id = ?`
    )
    .get(workId, ownerUserId, personaId) as WorkRow | undefined;
  return row ? rowToWork(row) : null;
}

export function getWorkRevision(
  db: OperationDatabase,
  workId: string,
  revision: number
): OperationWorkRevisionRecord | null {
  const row = db.raw
    .prepare('SELECT * FROM operation_work_revisions WHERE work_id = ? AND revision = ?')
    .get(workId, revision) as WorkRevRow | undefined;
  return row ? rowToWorkRevision(row) : null;
}

export function listWorkRevisions(
  db: OperationDatabase,
  workId: string
): OperationWorkRevisionRecord[] {
  const rows = db.raw
    .prepare('SELECT * FROM operation_work_revisions WHERE work_id = ? ORDER BY revision DESC')
    .all(workId) as unknown as WorkRevRow[];
  return rows.map(rowToWorkRevision);
}

export function listWorkReviewLogs(
  db: OperationDatabase,
  workId: string
): OperationReviewLogRecord[] {
  const rows = db.raw
    .prepare('SELECT * FROM operation_review_logs WHERE work_id = ? ORDER BY created_at DESC')
    .all(workId) as unknown as ReviewLogRow[];
  return rows.map(rowToReviewLog);
}

export function listOperationWorks(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    runId?: string;
    status?: OperationWorkStatus;
    limit?: number;
  }
): Array<{
  work: OperationWorkRecord;
  latestRevisionData: OperationWorkRevisionRecord | null;
}> {
  const filters = ['owner_user_id = ?', 'persona_id = ?'];
  const args: Array<string | number> = [params.ownerUserId, params.personaId];
  if (params.runId) {
    filters.push('run_id = ?');
    args.push(params.runId);
  }
  if (params.status) {
    filters.push('status = ?');
    args.push(params.status);
  }
  const limit = Math.max(1, Math.min(200, params.limit ?? 60));
  const rows = db.raw
    .prepare(
      `SELECT * FROM operation_works
       WHERE ${filters.join(' AND ')}
       ORDER BY local_date DESC, created_at DESC
       LIMIT ?`
    )
    .all(...args, limit) as unknown as WorkRow[];

  return rows.map((r) => {
    const w = rowToWork(r);
    return {
      work: w,
      latestRevisionData: getWorkRevision(db, w.id, w.latestRevision),
    };
  });
}

/**
 * 编辑作品文案、标题、标识或换图/调整顺序（A10 / T10）：
 * - 生成新版本 revision + 1
 * - 若作品原已批准或导出，修改后自动撤销原批准（approved_revision=NULL, status='pending_review'），阻断旧版导出！
 */
export function updateWorkWithNewRevision(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    workId: string;
    title?: string;
    body?: string;
    hashtags?: string[];
    spokenScript?: string;
    disclosureText?: string;
    authorizationOk?: boolean;
    authorizationNote?: string;
    orderedCandidateIds?: string[];
    slides?: WorkRevisionSnapshot['slides'];
    removedTerms?: string[];
    tabooWords?: string[];
    changeNote?: string;
    customStorePath?: string;
    clock?: OperationClock;
  }
): {
  work: OperationWorkRecord;
  revision: OperationWorkRevisionRecord;
  approvalRevoked: boolean;
} {
  const clock = params.clock || createSystemClock();
  const nowIso = clock.now().toISOString();

  return db.transaction(() => {
    const work = getOperationWorkById(db, params.ownerUserId, params.personaId, params.workId);
    if (!work) throw new Error('待审核作品不存在');
    const latest = getWorkRevision(db, work.id, work.latestRevision);
    if (!latest) throw new Error('作品版本快照缺失');

    const nextOrderedIds = params.orderedCandidateIds || latest.orderedCandidateIds;
    const nextSlides = params.slides || latest.snapshot.slides;
    const nextSnapshot: WorkRevisionSnapshot = {
      ...latest.snapshot,
      title: params.title !== undefined ? params.title.trim() : latest.snapshot.title,
      body: params.body !== undefined ? params.body : latest.snapshot.body,
      hashtags: params.hashtags !== undefined ? params.hashtags : latest.snapshot.hashtags,
      spokenScript: params.spokenScript !== undefined ? params.spokenScript : latest.snapshot.spokenScript,
      disclosureText:
        params.disclosureText !== undefined ? params.disclosureText : latest.snapshot.disclosureText,
      authorizationOk:
        params.authorizationOk !== undefined ? params.authorizationOk : latest.snapshot.authorizationOk,
      authorizationNote:
        params.authorizationNote !== undefined ? params.authorizationNote : latest.snapshot.authorizationNote,
      slides: nextSlides,
    };

    const nextHash = computeWorkSnapshotHash(nextOrderedIds, nextSnapshot);
    const nextIssues = evaluateWorkComplianceIssues({
      snapshot: nextSnapshot,
      removedTerms: params.removedTerms,
      tabooWords: params.tabooWords,
    });

    const nextRevNum = work.latestRevision + 1;
    const wasApproved = work.approvedRevision !== null || work.status === 'approved' || work.status === 'exported';

    // 换图或改文案后必须撤销旧批准，强制重新审核（T10）
    db.raw
      .prepare(
        `UPDATE operation_works
         SET latest_revision = ?,
             status = 'pending_review',
             approved_revision = NULL,
             approved_content_hash = NULL,
             updated_at = ?
         WHERE id = ?`
      )
      .run(nextRevNum, nowIso, work.id);

    db.raw
      .prepare(
        `INSERT INTO operation_work_revisions (
          id, work_id, revision, content_hash, ordered_candidate_ids_json,
          snapshot_json, issues_json, change_note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `opwrev-${crypto.randomUUID().slice(0, 10)}`,
        work.id,
        nextRevNum,
        nextHash,
        JSON.stringify(nextOrderedIds),
        JSON.stringify(nextSnapshot),
        JSON.stringify(nextIssues),
        params.changeNote || (wasApproved ? '修改内容后撤销原批准，待重新审核' : '修订作品内容'),
        nowIso
      );

    // 同步更新关联 IpPostEntity 保持工坊一致
    updateIpPost(
      work.postId,
      {
        title: nextSnapshot.title,
        body: nextSnapshot.body,
        hashtags: nextSnapshot.hashtags,
        spokenScript: nextSnapshot.spokenScript,
      },
      params.customStorePath
    );

    return {
      work: getOperationWorkById(db, params.ownerUserId, params.personaId, work.id)!,
      revision: getWorkRevision(db, work.id, nextRevNum)!,
      approvalRevoked: wasApproved,
    };
  });
}

/**
 * 提交人工审核决定（A10 / T10 / T11）：
 * - approve：仅当无 must_fix 项且审核版本等于最新版本时批准，并绑定版本与内容哈希
 * - reject_shot：仅重拍指定单镜（不重做整篇其他图片！），生成新版本并撤销旧批准
 * - discard：放弃整篇作品
 */
export async function submitWorkReviewDecision(
  db: OperationDatabase,
  billing: BillingService,
  params: {
    ownerUserId: string;
    persona: PersonaEntity;
    profile: OperationProfileRecord;
    contentPlan?: OperationContentPlanRecord | null;
    workId: string;
    expectedRevision: number;
    decision: 'approve' | 'reject_shot' | 'discard';
    actor?: string;
    reason?: string;
    targetShotId?: string;
    clock?: OperationClock;
  },
  shootDeps: ExecuteOperationShootDeps = {}
): Promise<{
  work: OperationWorkRecord;
  revision: OperationWorkRevisionRecord;
  log: OperationReviewLogRecord;
  reshotCandidateId?: string;
}> {
  const clock = params.clock || createSystemClock();
  const nowIso = clock.now().toISOString();
  const actor = params.actor || params.ownerUserId;

  const work = getOperationWorkById(db, params.ownerUserId, params.persona.id, params.workId);
  if (!work) throw new Error('作品不存在');
  if (work.latestRevision !== params.expectedRevision) {
    throw new Error(
      `作品版本已更新（当前 v${work.latestRevision}，提交审核为 v${params.expectedRevision}），请刷新后再审批`
    );
  }
  const latestRev = getWorkRevision(db, work.id, work.latestRevision);
  if (!latestRev) throw new Error('作品版本记录不存在');

  if (params.decision === 'approve') {
    const mustFixes = latestRev.issues.filter((i) => i.level === 'must_fix');
    if (mustFixes.length > 0) {
      throw new Error(
        `存在 ${mustFixes.length} 项必须修正的问题，禁止批准：${mustFixes
          .map((m) => `[${m.location}] ${m.message}（${m.fixAction}）`)
          .join('；')}`
      );
    }

    return db.transaction(() => {
      db.raw
        .prepare(
          `UPDATE operation_works
           SET status = 'approved',
               approved_revision = ?,
               approved_content_hash = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(latestRev.revision, latestRev.contentHash, nowIso, work.id);

      const logId = `oprevlog-${crypto.randomUUID().slice(0, 10)}`;
      db.raw
        .prepare(
          `INSERT INTO operation_review_logs (
            id, owner_user_id, persona_id, work_id, work_revision, actor, decision,
            reason, target_shot_id, issues_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'approve', ?, NULL, ?, ?)`
        )
        .run(
          logId,
          params.ownerUserId,
          params.persona.id,
          work.id,
          latestRev.revision,
          actor,
          params.reason || '人工审核通过',
          JSON.stringify(latestRev.issues),
          nowIso
        );

      const logRow = db.raw
        .prepare('SELECT * FROM operation_review_logs WHERE id = ?')
        .get(logId) as unknown as ReviewLogRow;

      return {
        work: getOperationWorkById(db, params.ownerUserId, params.persona.id, work.id)!,
        revision: latestRev,
        log: rowToReviewLog(logRow),
      };
    });
  }

  if (params.decision === 'discard') {
    return db.transaction(() => {
      db.raw
        .prepare(
          `UPDATE operation_works
           SET status = 'discarded', approved_revision = NULL, approved_content_hash = NULL, updated_at = ?
           WHERE id = ?`
        )
        .run(nowIso, work.id);
      const logId = `oprevlog-${crypto.randomUUID().slice(0, 10)}`;
      db.raw
        .prepare(
          `INSERT INTO operation_review_logs (
            id, owner_user_id, persona_id, work_id, work_revision, actor, decision,
            reason, target_shot_id, issues_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'discard', ?, NULL, '[]', ?)`
        )
        .run(logId, params.ownerUserId, params.persona.id, work.id, latestRev.revision, actor, params.reason || '人工放弃该作品', nowIso);
      const logRow = db.raw
        .prepare('SELECT * FROM operation_review_logs WHERE id = ?')
        .get(logId) as unknown as ReviewLogRow;
      return {
        work: getOperationWorkById(db, params.ownerUserId, params.persona.id, work.id)!,
        revision: latestRev,
        log: rowToReviewLog(logRow),
      };
    });
  }

  // decision === 'reject_shot'：仅重做指定单镜并产生新版本（保留其他已合格照片）
  const targetShotId = (params.targetShotId || '').trim();
  if (!targetShotId) {
    throw new Error('单镜退回必须指定 targetShotId');
  }

  const allShots = listShotPlansForContentPlan(
    db,
    params.ownerUserId,
    params.persona.id,
    work.planId
  );
  const targetShot = allShots.find(
    (s) => s.shotId === targetShotId || s.candidateId === targetShotId
  );
  if (!targetShot) {
    throw new Error(`未找到可重拍的镜头：${targetShotId}`);
  }

  // 递增该镜头的 reshoot_count 以产生新幂等键，仅重拍这一张
  db.raw
    .prepare(
      `UPDATE operation_shot_plans
       SET status = 'planned', candidate_id = NULL, reshoot_count = reshoot_count + 1, updated_at = ?
       WHERE id = ?`
    )
    .run(nowIso, targetShot.id);

  const refreshedTarget = listShotPlansForContentPlan(
    db,
    params.ownerUserId,
    params.persona.id,
    work.planId
  ).find((s) => s.id === targetShot.id)!;

  const fallbackPlan: OperationContentPlanRecord = params.contentPlan || {
    id: work.planId,
    ownerUserId: work.ownerUserId,
    personaId: work.personaId,
    runId: work.runId,
    localDate: work.localDate,
    eventId: work.eventId,
    revision: 1,
    status: 'produced',
    platformId: work.platformId,
    pillar: '',
    angle: '',
    title: latestRev.snapshot.title,
    layoutMode: latestRev.snapshot.layoutMode,
    seriesId: null,
    selectedReason: null,
    skipReason: null,
    scoreBreakdown: null,
    candidates: [],
    cameraSignature: '',
    estimatedUnits: 1,
    createdAt: work.createdAt,
    updatedAt: nowIso,
  };

  const reshootExec = await executeOperationPhotoShoot(
    db,
    billing,
    {
      ownerUserId: params.ownerUserId,
      persona: params.persona,
      profile: params.profile,
      contentPlan: fallbackPlan,
      shots: [refreshedTarget],
      existingShootId: work.shootId,
      clock,
    },
    shootDeps
  );

  const newShotRecord = reshootExec.shots.find((s) => s.id === targetShot.id);
  const newCandId = newShotRecord?.candidateId;
  if (!newCandId) {
    throw new Error('单镜重拍失败，请检查模型通道或剩余预算');
  }

  const latestShoot = getPhotoShootById(work.shootId, shootDeps.customStorePath);
  const newCand = latestShoot?.candidates.find((c) => c.id === newCandId);
  const oldCandId = targetShot.candidateId;

  const nextOrderedIds = latestRev.orderedCandidateIds.map((cid) =>
    cid === oldCandId ? newCandId : cid
  );
  if (!nextOrderedIds.includes(newCandId)) {
    nextOrderedIds.push(newCandId);
  }
  const nextSlides = latestRev.snapshot.slides.map((sl) =>
    sl.candidateId === oldCandId || sl.shotId === targetShot.shotId
      ? {
          ...sl,
          candidateId: newCandId,
          imageUrl: newCand?.imageUrl || sl.imageUrl,
        }
      : sl
  );

  const updated = updateWorkWithNewRevision(db, {
    ownerUserId: params.ownerUserId,
    personaId: params.persona.id,
    workId: work.id,
    orderedCandidateIds: nextOrderedIds,
    slides: nextSlides,
    changeNote: `单镜退回重拍「${targetShot.shotTitle}」(${params.reason || '人工要求重做该镜头'})`,
    customStorePath: shootDeps.customStorePath,
    clock,
  });

  const logId = `oprevlog-${crypto.randomUUID().slice(0, 10)}`;
  db.raw
    .prepare(
      `INSERT INTO operation_review_logs (
        id, owner_user_id, persona_id, work_id, work_revision, actor, decision,
        reason, target_shot_id, issues_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'reject_shot', ?, ?, ?, ?)`
    )
    .run(
      logId,
      params.ownerUserId,
      params.persona.id,
      work.id,
      updated.revision.revision,
      actor,
      params.reason || '单镜退回重拍',
      targetShot.shotId,
      JSON.stringify(updated.revision.issues),
      nowIso
    );
  const logRow = db.raw
    .prepare('SELECT * FROM operation_review_logs WHERE id = ?')
    .get(logId) as unknown as ReviewLogRow;

  return {
    work: updated.work,
    revision: updated.revision,
    log: rowToReviewLog(logRow),
    reshotCandidateId: newCandId,
  };
}

/**
 * 校验批准版本并生成可下载 ZIP 导出清单（A10 / T10）：
 * - 只能导出当前处于 approved/exported 且与 approved_revision / approved_content_hash 完全匹配的版本；
 * - 换图或改稿撤销原批准后，尝试导出旧版本或未批准版本一律拦截！
 * - 导出状态标记为 exported，始终与「已发布」分开。
 */
export function buildVerifiedWorkExportManifest(
  db: OperationDatabase,
  params: {
    ownerUserId: string;
    personaId: string;
    workId: string;
    requestedRevision?: number;
    actor?: string;
    clock?: OperationClock;
  }
): VerifiedWorkExportManifest {
  const clock = params.clock || createSystemClock();
  const nowIso = clock.now().toISOString();

  const work = getOperationWorkById(db, params.ownerUserId, params.personaId, params.workId);
  if (!work) throw new Error('作品不存在');

  if (work.approvedRevision === null || !work.approvedContentHash) {
    throw new Error('当前作品尚未获得有效批准（可能因改图/改稿已撤销原批准），请重新审核批准后再导出');
  }

  const targetRevNum = params.requestedRevision ?? work.approvedRevision;
  if (targetRevNum !== work.approvedRevision || targetRevNum !== work.latestRevision) {
    throw new Error(
      `禁止导出过期版本 v${targetRevNum}：当前有效批准版本为 v${work.approvedRevision}（最新 v${work.latestRevision}）`
    );
  }

  const rev = getWorkRevision(db, work.id, targetRevNum);
  if (!rev) throw new Error('批准版本快照不存在');

  const recomputedHash = computeWorkSnapshotHash(rev.orderedCandidateIds, rev.snapshot);
  if (recomputedHash !== work.approvedContentHash) {
    throw new Error('内容哈希校验不一致，原批准已失效，请重新审核');
  }

  const mustFixes = rev.issues.filter((i) => i.level === 'must_fix');
  if (mustFixes.length > 0) {
    throw new Error('作品存在未解决的必改合规项，阻止导出');
  }

  const tagsLine = rev.snapshot.hashtags.map((h) => `#${h.replace(/^#+/, '')}`).join(' ');
  const copyText = [
    `【标题】\n${rev.snapshot.title}`,
    '',
    `【正文】\n${rev.snapshot.body}`,
    '',
    tagsLine ? `【标签】\n${tagsLine}\n` : '',
    `【虚拟角色与 AI 创作标识】\n${rev.snapshot.disclosureText}`,
    '',
    rev.snapshot.spokenScript ? `【配套口播脚本】\n${rev.snapshot.spokenScript}\n` : '',
    `【导出校验】作品 ${work.id} · 批准版本 v${rev.revision} · 哈希 ${rev.contentHash}`,
  ]
    .filter((x) => x !== undefined)
    .join('\n')
    .trim() + '\n';

  const files = rev.snapshot.slides.map((sl, idx) => ({
    filename: `${String(idx + 1).padStart(2, '0')}_${idx === 0 ? 'cover' : `photo_${idx + 1}`}.png`,
    index: idx,
    candidateId: sl.candidateId,
    imageUrl: sl.imageUrl,
    caption: sl.caption,
  }));

  db.transaction(() => {
    db.raw
      .prepare("UPDATE operation_works SET status = 'exported', exported_at = ?, updated_at = ? WHERE id = ?")
      .run(nowIso, nowIso, work.id);

    db.raw
      .prepare(
        `INSERT INTO operation_review_logs (
          id, owner_user_id, persona_id, work_id, work_revision, actor, decision,
          reason, target_shot_id, issues_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'export', '已核验批准版本并导出素材包（未自动发布）', NULL, '[]', ?)`
      )
      .run(
        `oprevlog-${crypto.randomUUID().slice(0, 10)}`,
        params.ownerUserId,
        params.personaId,
        work.id,
        rev.revision,
        params.actor || params.ownerUserId,
        nowIso
      );
  });

  return {
    workId: work.id,
    revision: rev.revision,
    contentHash: rev.contentHash,
    platformId: work.platformId,
    title: rev.snapshot.title,
    body: rev.snapshot.body,
    hashtags: rev.snapshot.hashtags,
    spokenScript: rev.snapshot.spokenScript,
    disclosureText: rev.snapshot.disclosureText,
    copyText,
    files,
    declarationChecklist: [
      '请确认在目标平台发布时主动勾选「AI 生成 / 虚拟创作」声明开关',
      '请再次人工核对所有图片编号顺序与正文描述一致',
      '导出成功不代表已公开发布；请由真人完成最终上传与发布',
    ],
    exportedAt: nowIso,
  };
}
