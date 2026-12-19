import type { BillingService } from '../billing/billingStore.js';
import { getEffectiveSettings, loadStore } from '../store.js';
import type { ProviderSettings } from '../types.js';
import type { OperationAiAdapter } from '../agents/operationAgents.js';
import {
  addLocalDays,
  createSystemClock,
  localDateTimeToUtcIso,
  type OperationClock,
} from './clock.js';
import type { OperationDatabase } from './db.js';
import { getBudgetSummary } from './budgetService.js';
import {
  getContentPlanById,
  planDailyContentTopic,
} from './contentPlanService.js';
import {
  completeLifeEvent,
  generateSevenDaySchedule,
  getLifeEventById,
  listDailyStates,
  listLifeEvents,
  upsertDailyState,
} from './lifeService.js';
import { curateAndTargetedReshoot } from './photoEditorService.js';
import {
  executeOperationPhotoShoot,
  listShotPlansForContentPlan,
  planAndSaveOperationShots,
  type ExecuteOperationShootDeps,
} from './photographyService.js';
import { generateGroundedOperationPost } from './postEditorService.js';
import { createWorkWithInitialRevision } from './reviewService.js';
import {
  enqueueJob,
  OperationBackgroundRunner,
} from './scheduler.js';
import { getPhotoShootById } from '../ip/photoShootService.js';
import { resolvePersonaIpStrategy } from '../ip/ipStrategy.js';

export interface AutonomousPipelineDeps {
  db: OperationDatabase;
  billing: BillingService;
  clock?: OperationClock;
  customStorePath?: string;
  settingsOverride?: ProviderSettings;
  aiAdapter?: OperationAiAdapter;
  shootDeps?: ExecuteOperationShootDeps;
  operationsSkillDir?: string;
}

/**
 * 串联完整自主创作闭环（A10–A12）：
 * wake_tick -> plan_day_life (含7天日程生成) -> plan_content_topic -> plan_photography
 * -> execute_shoot -> wait_qa_and_curate -> generate_post_work -> 入待审核箱 + 更新记忆 + 调度次日
 */
export function registerAutonomousPipelineHandlers(
  runner: OperationBackgroundRunner,
  deps: AutonomousPipelineDeps
): void {
  const clock = deps.clock || createSystemClock();

  const resolvePersona = (personaId: string) => {
    const store = loadStore(deps.customStorePath);
    const persona = store.personas.find((p) => p.id === personaId);
    if (!persona) throw new Error(`角色不存在：${personaId}`);
    return persona;
  };

  const resolveSettings = () => deps.settingsOverride || getEffectiveSettings();

  // 0. 离线过期日仅补记生活摘要，零生图零费用
  runner.registerHandler('catchup_life_summary', async (job, run) => {
    upsertDailyState(
      deps.db,
      {
        ownerUserId: job.ownerUserId,
        personaId: job.personaId,
        runId: run.id,
        localDate: job.localDate,
        mood: '平静过渡',
        energy: 70,
        weather: '多云',
        statusSummary: '离线期间已跳过创作拍摄，仅补记日常状态摘要',
        isRestDay: true,
        restReason: '离线过期补记生活摘要（不集中补拍）',
        activeGoal: run.profileSnapshot.personaExtension.currentGoal,
      },
      clock
    );
    return { status: 'succeeded', resultRef: { summaryOnly: true } };
  });

  // 1. 定时唤醒：保证七天生活计划存在 -> 推进当日事件 -> 派发选题 -> 预约次日唤醒或结束周期
  runner.registerHandler('wake_tick', async (job, run) => {
    const persona = resolvePersona(job.personaId);
    const settings = resolveSettings();
    const profile = run.profileSnapshot;

    // 若该周期尚无生活计划，先生成七天滚动计划
    const existingStates = listDailyStates(deps.db, {
      ownerUserId: job.ownerUserId,
      personaId: job.personaId,
      startDate: run.startLocalDate,
      endDate: run.endLocalDate,
    });
    if (existingStates.length === 0) {
      await generateSevenDaySchedule(deps.db, {
        ownerUserId: job.ownerUserId,
        persona,
        profile,
        runId: run.id,
        startLocalDate: run.startLocalDate,
        settings,
        aiAdapter: deps.aiAdapter,
        clock,
        operationsSkillDir: deps.operationsSkillDir,
      });
    }

    // 推进当日已计划的生活事件为已完成并沉淀记忆
    const todayEvents = listLifeEvents(deps.db, {
      ownerUserId: job.ownerUserId,
      personaId: job.personaId,
      localDate: job.localDate,
      includeCancelled: false,
    });
    for (const ev of todayEvents) {
      if (ev.state === 'planned') {
        completeLifeEvent(
          deps.db,
          {
            ownerUserId: job.ownerUserId,
            personaId: job.personaId,
            eventId: ev.id,
            outcome: ev.outcome || `顺利完成「${ev.title}」`,
          },
          clock
        );
      }
    }

    // 派发当日选题策划步骤
    enqueueJob(
      deps.db,
      {
        runId: run.id,
        ownerUserId: job.ownerUserId,
        personaId: job.personaId,
        localDate: job.localDate,
        step: 'plan_content_topic',
        planRevision: job.planRevision,
        nextRunAt: clock.now().toISOString(),
        payload: { trigger: 'wake_tick' },
      },
      clock
    );

    // 预约次日唤醒；若今日已达周期最后一日，保留任务链执行完毕后由最后步骤收尾
    const nextDate = addLocalDays(job.localDate, 1);
    if (nextDate <= run.endLocalDate) {
      const nextWakeIso = localDateTimeToUtcIso(nextDate, profile.wakeTimeLocal, run.timezone);
      enqueueJob(
        deps.db,
        {
          runId: run.id,
          ownerUserId: job.ownerUserId,
          personaId: job.personaId,
          localDate: nextDate,
          step: 'wake_tick',
          planRevision: 1,
          nextRunAt: nextWakeIso,
          payload: { trigger: 'next_day_schedule' },
        },
        clock
      );
      deps.db.raw
        .prepare('UPDATE operation_runs SET next_run_at = ?, updated_at = ? WHERE id = ?')
        .run(nextWakeIso, clock.now().toISOString(), run.id);
    }

    return {
      status: 'succeeded',
      resultRef: {
        localDate: job.localDate,
        completedEventIds: todayEvents.map((e) => e.id),
      },
    };
  });

  // 2. 每日选题决策（可合法跳过，0 生图费用）
  runner.registerHandler('plan_content_topic', async (job, run) => {
    const persona = resolvePersona(job.personaId);
    const settings = resolveSettings();
    const profile = run.profileSnapshot;
    const budget = getBudgetSummary(deps.db, deps.billing, {
      ownerUserId: job.ownerUserId,
      personaId: job.personaId,
      timezone: run.timezone,
      limits: profile.budget,
      localDateOverride: job.localDate,
      clock,
    });

    const plan = await planDailyContentTopic(deps.db, {
      ownerUserId: job.ownerUserId,
      persona,
      profile,
      runId: run.id,
      localDate: job.localDate,
      remainingDailyUnits: budget.dailyRemaining,
      remainingMonthlyUnits: budget.monthlyRemaining,
      settings,
      aiAdapter: deps.aiAdapter,
      clock,
      operationsSkillDir: deps.operationsSkillDir,
    });

    if (plan.status === 'skipped') {
      if (job.localDate >= run.endLocalDate) {
        deps.db.raw
          .prepare("UPDATE operation_runs SET status = 'completed', next_run_at = NULL, updated_at = ? WHERE id = ?")
          .run(clock.now().toISOString(), run.id);
      }
      return {
        status: 'skipped',
        resultRef: { planId: plan.id, skipReason: plan.skipReason },
      };
    }

    enqueueJob(
      deps.db,
      {
        runId: run.id,
        ownerUserId: job.ownerUserId,
        personaId: job.personaId,
        localDate: job.localDate,
        step: 'plan_photography',
        planRevision: plan.revision,
        nextRunAt: clock.now().toISOString(),
        payload: { planId: plan.id },
      },
      clock
    );

    return { status: 'succeeded', resultRef: { planId: plan.id, title: plan.title } };
  });

  // 3. AI 摄影导演规划混合相册镜头清单
  runner.registerHandler('plan_photography', async (job, run) => {
    const persona = resolvePersona(job.personaId);
    const settings = resolveSettings();
    const planId = String(job.payload.planId || '');
    const plan = getContentPlanById(deps.db, job.ownerUserId, job.personaId, planId);
    if (!plan || plan.status === 'skipped' || plan.status === 'superseded') {
      return { status: 'skipped', resultRef: { reason: '计划已跳过或失效' } };
    }

    const event =
      (plan.eventId
        ? getLifeEventById(deps.db, job.ownerUserId, job.personaId, plan.eventId)
        : null) ||
      listLifeEvents(deps.db, {
        ownerUserId: job.ownerUserId,
        personaId: job.personaId,
        localDate: job.localDate,
      })[0];
    if (!event) {
      return { status: 'skipped', resultRef: { reason: '未找到对应生活事件' } };
    }

    const shotRes = await planAndSaveOperationShots(deps.db, {
      ownerUserId: job.ownerUserId,
      persona,
      profile: run.profileSnapshot,
      contentPlan: plan,
      event,
      shotCount: 5,
      settings,
      aiAdapter: deps.aiAdapter,
      clock,
      operationsSkillDir: deps.operationsSkillDir,
    });

    enqueueJob(
      deps.db,
      {
        runId: run.id,
        ownerUserId: job.ownerUserId,
        personaId: job.personaId,
        localDate: job.localDate,
        step: 'execute_shoot',
        planRevision: plan.revision,
        nextRunAt: clock.now().toISOString(),
        payload: { planId: plan.id, eventId: event.id },
      },
      clock
    );

    return {
      status: 'succeeded',
      resultRef: { planId: plan.id, shotCount: shotRes.shots.length },
    };
  });

  // 4. 自动执行拍摄（含预算预留结算 + 断点续拍复用）
  runner.registerHandler('execute_shoot', async (job, run) => {
    const persona = resolvePersona(job.personaId);
    const planId = String(job.payload.planId || '');
    const plan = getContentPlanById(deps.db, job.ownerUserId, job.personaId, planId);
    if (!plan || plan.status === 'skipped' || plan.status === 'superseded') {
      return { status: 'skipped', resultRef: { reason: '计划已失效' } };
    }
    const shots = listShotPlansForContentPlan(deps.db, job.ownerUserId, job.personaId, plan.id);
    const existingShootId =
      (typeof job.resultRef?.shootId === 'string' && job.resultRef.shootId) ||
      shots.find((s) => s.shootId)?.shootId ||
      undefined;

    const exec = await executeOperationPhotoShoot(
      deps.db,
      deps.billing,
      {
        ownerUserId: job.ownerUserId,
        persona,
        profile: run.profileSnapshot,
        contentPlan: plan,
        shots,
        existingShootId,
        runId: run.id,
        jobId: job.id,
        clock,
      },
      {
        ...(deps.shootDeps || {}),
        customStorePath: deps.customStorePath ?? deps.shootDeps?.customStorePath,
        settingsOverride: deps.settingsOverride ?? deps.shootDeps?.settingsOverride,
      }
    );

    if (exec.shoot.candidates.length === 0) {
      return {
        status: 'skipped',
        resultRef: {
          planId: plan.id,
          shootId: exec.shoot.id,
          budgetExhausted: exec.budgetExhausted,
        },
      };
    }

    enqueueJob(
      deps.db,
      {
        runId: run.id,
        ownerUserId: job.ownerUserId,
        personaId: job.personaId,
        localDate: job.localDate,
        step: 'wait_qa_and_curate',
        planRevision: plan.revision,
        nextRunAt: clock.now().toISOString(),
        payload: { planId: plan.id, shootId: exec.shoot.id, eventId: job.payload.eventId },
      },
      clock
    );

    return {
      status: 'succeeded',
      resultRef: {
        shootId: exec.shoot.id,
        generatedCount: exec.generatedCount,
        reusedCount: exec.reusedCount,
        totalSettledUnits: exec.totalSettledUnits,
      },
    };
  });

  // 5. 等待视觉 QA + 自动选片 + 受限局部补拍
  runner.registerHandler('wait_qa_and_curate', async (job, run) => {
    const persona = resolvePersona(job.personaId);
    const planId = String(job.payload.planId || '');
    const shootId = String(job.payload.shootId || '');
    const plan = getContentPlanById(deps.db, job.ownerUserId, job.personaId, planId);
    const shoot = getPhotoShootById(shootId, deps.customStorePath ?? deps.shootDeps?.customStorePath);
    if (!plan || !shoot) {
      throw new Error('选片阶段未找到计划或写真记录');
    }

    const curated = await curateAndTargetedReshoot(
      deps.db,
      deps.billing,
      {
        ownerUserId: job.ownerUserId,
        persona,
        profile: run.profileSnapshot,
        contentPlan: plan,
        shoot,
        clock,
      },
      {
        ...(deps.shootDeps || {}),
        customStorePath: deps.customStorePath ?? deps.shootDeps?.customStorePath,
        settingsOverride: deps.settingsOverride ?? deps.shootDeps?.settingsOverride,
      }
    );

    enqueueJob(
      deps.db,
      {
        runId: run.id,
        ownerUserId: job.ownerUserId,
        personaId: job.personaId,
        localDate: job.localDate,
        step: 'generate_post_work',
        planRevision: plan.revision,
        nextRunAt: clock.now().toISOString(),
        payload: {
          planId: plan.id,
          shootId: shoot.id,
          eventId: job.payload.eventId,
          curationId: curated.curation.id,
          orderedCandidateIds: curated.curation.selectedCandidateIds,
          curationNeedsHumanReview: curated.curation.needsHumanReview,
          curationReviewReason: curated.curation.reviewReason,
          rationaleSummary: curated.curation.rationaleSummary,
        },
      },
      clock
    );

    return {
      status: 'succeeded',
      resultRef: {
        curationId: curated.curation.id,
        selectedCandidateIds: curated.curation.selectedCandidateIds,
        needsHumanReview: curated.curation.needsHumanReview,
      },
    };
  });

  // 6. 基于成片生成图文 + 整篇合规体检 + 进入待审核箱 + 周期收尾
  runner.registerHandler('generate_post_work', async (job, run) => {
    const persona = resolvePersona(job.personaId);
    const settings = resolveSettings();
    const planId = String(job.payload.planId || '');
    const shootId = String(job.payload.shootId || '');
    const orderedCandidateIds = Array.isArray(job.payload.orderedCandidateIds)
      ? (job.payload.orderedCandidateIds as string[])
      : [];

    const plan = getContentPlanById(deps.db, job.ownerUserId, job.personaId, planId);
    const shoot = getPhotoShootById(shootId, deps.customStorePath ?? deps.shootDeps?.customStorePath);
    if (!plan || !shoot) throw new Error('生成图文阶段缺少关联计划或写真');

    const event =
      (plan.eventId
        ? getLifeEventById(deps.db, job.ownerUserId, job.personaId, plan.eventId)
        : null) ||
      listLifeEvents(deps.db, {
        ownerUserId: job.ownerUserId,
        personaId: job.personaId,
        localDate: job.localDate,
      })[0];
    if (!event) throw new Error('生成图文阶段缺少生活事件');

    const shots = listShotPlansForContentPlan(deps.db, job.ownerUserId, job.personaId, plan.id);
    const postRes = await generateGroundedOperationPost(deps.db, {
      ownerUserId: job.ownerUserId,
      persona,
      profile: run.profileSnapshot,
      contentPlan: plan,
      event,
      shoot,
      shotPlans: shots,
      orderedCandidateIds,
      settings,
      aiAdapter: deps.aiAdapter,
      customStorePath: deps.customStorePath ?? deps.shootDeps?.customStorePath,
      clock,
      operationsSkillDir: deps.operationsSkillDir,
    });

    const shotMethodMap = new Map<string, { shotId: string; methodId: any }>();
    for (const sp of shots) {
      if (sp.candidateId) {
        shotMethodMap.set(sp.candidateId, { shotId: sp.shotId, methodId: sp.methodId });
      }
    }
    const strategy = resolvePersonaIpStrategy(persona);

    const workRes = createWorkWithInitialRevision(deps.db, {
      ownerUserId: job.ownerUserId,
      personaId: job.personaId,
      runId: run.id,
      plan,
      shootId: shoot.id,
      post: postRes.post,
      curation: {
        id: String(job.payload.curationId || ''),
        ownerUserId: job.ownerUserId,
        personaId: job.personaId,
        planId: plan.id,
        shootId: shoot.id,
        selectedCandidateIds: orderedCandidateIds,
        coverCandidateId: orderedCandidateIds[0] || null,
        rejectedCandidates: [],
        missingRequiredShotIds: [],
        needsHumanReview: Boolean(job.payload.curationNeedsHumanReview),
        reviewReason: (job.payload.curationReviewReason as string | null) || null,
        rationaleSummary: String(job.payload.rationaleSummary || '自动选片完成'),
        createdAt: clock.now().toISOString(),
      },
      orderedCandidateIds,
      disclosureText: postRes.disclosureText,
      authorizationOk: true,
      factSources: [
        { type: 'life_event', id: event.id, summary: `${event.localDate} ${event.title}` },
        { type: 'content_plan', id: plan.id, summary: plan.selectedReason || plan.title },
      ],
      tabooWords: [
        ...strategy.forbiddenWords,
        ...run.profileSnapshot.personaExtension.tabooZones,
      ],
      shotMethodMap,
      clock,
    });

    // 若为运行周期最后一日，标记运行周期完成
    if (job.localDate >= run.endLocalDate) {
      deps.db.raw
        .prepare("UPDATE operation_runs SET status = 'completed', next_run_at = NULL, updated_at = ? WHERE id = ?")
        .run(clock.now().toISOString(), run.id);
    }

    return {
      status: 'succeeded',
      resultRef: {
        workId: workRes.work.id,
        postId: postRes.post.id,
        revision: workRes.revision.revision,
      },
    };
  });
}
