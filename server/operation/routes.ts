import type express from 'express';
import type { BillingService, BillingUser } from '../billing/billingStore.js';
import { getEffectiveSettings, loadStore } from '../store.js';
import {
  addLocalDays,
  createSystemClock,
  toLocalDateString,
  type OperationClock,
} from './clock.js';
import { getOperationDb, type OperationDatabase } from './db.js';
import {
  buildDefaultOperationProfileDraft,
  getOperationProfile,
  OperationLockedFieldError,
  OperationRevisionConflictError,
  previewWeekSchedule,
  saveOperationProfile,
  validateOperationActivation,
} from './profileService.js';
import {
  getBudgetSummary,
  listCostReservations,
} from './budgetService.js';
import {
  controlOperationRun,
  getActiveOperationRun,
  getGlobalEmergencyStop,
  listOperationJobs,
  listOperationRuns,
  OperationBackgroundRunner,
  retryJobManually,
  setGlobalEmergencyStop,
  startOperationRun,
} from './scheduler.js';
import {
  correctMemory,
  createMemory,
  deleteMemory,
  listActiveMemories,
  MemoryPolicyError,
  setMemoryLocked,
} from './memoryService.js';
import {
  createLifeEvent,
  generateSevenDaySchedule,
  listDailyStates,
  listLifeEvents,
  patchLifeEventWithReplan,
} from './lifeService.js';
import {
  getContentPlanById,
  getOperationCalendar,
  listContentPlans,
  mutateContentPlanAction,
} from './contentPlanService.js';
import { PHOTOGRAPHY_METHODS_CATALOG } from './photographyService.js';
import {
  buildVerifiedWorkExportManifest,
  getOperationWorkById,
  getWorkRevision,
  listOperationWorks,
  listWorkReviewLogs,
  listWorkRevisions,
  submitWorkReviewDecision,
  updateWorkWithNewRevision,
} from './reviewService.js';
import {
  generateOperationRunReport,
  sanitizeOperationPayloadForClient,
} from './reportService.js';
import { registerAutonomousPipelineHandlers } from './autonomousPipeline.js';
import {
  appendSeriesEpisode,
  approveOperationVideoDraft,
  buildRetrospectiveAlbumSummary,
  createOperationRelationship,
  createOperationSeries,
  createOperationSpace,
  createOperationVideoDraftFromWork,
  createWardrobeItem,
  listOperationRelationships,
  listOperationSeries,
  listOperationSpaces,
  listOperationVideoDrafts,
  listWardrobeItems,
  revokeRelationshipAuthorization,
  revokeSeriesEpisode,
  updateWardrobeItemStatus,
} from './worldAndVideoService.js';
import {
  applyConversationalIntervention,
  assertPlatformActionAllowed,
  listPlatformCapabilities,
  listWorkPlatformVariants,
  previewConversationalIntervention,
  recordManualPublishLog,
  registerAuthorizedDeliveryChannel,
  revokeDeliveryChannel,
  undoConversationalIntervention,
  upsertWorkPlatformVariant,
} from './distributionService.js';
import {
  createPersonaCollaboration,
  createStrategyExperiment,
  deleteCommentSource,
  getAnalyticsDashboard,
  getCommentInsightsSummary,
  importAndClusterComments,
  importMetricsSnapshots,
  revokePersonaCollaboration,
  setAccountGlobalMonthlyCap,
  transitionStrategyExperiment,
} from './analyticsAndScaleService.js';
import type { OperationMemoryFactClass, OperationMemoryKind } from './types.js';

export interface RegisterOperationRoutesDeps {
  getRequestUser: (req: express.Request) => BillingUser;
  billing: BillingService;
  db?: OperationDatabase;
  clock?: OperationClock;
  customStorePath?: string;
}

export function registerOperationRoutes(
  app: express.Express,
  deps: RegisterOperationRoutesDeps
): { runner: OperationBackgroundRunner } {
  const db = deps.db || getOperationDb();
  const clock = deps.clock || createSystemClock();

  const runner = new OperationBackgroundRunner(db, clock, 5_000);
  registerAutonomousPipelineHandlers(runner, {
    db,
    billing: deps.billing,
    clock,
    customStorePath: deps.customStorePath,
  });

  const findPersonaOr404 = (personaId: string, res: express.Response) => {
    const store = loadStore(deps.customStorePath);
    const persona = store.personas.find((p) => p.id === personaId);
    if (!persona) {
      res.status(404).json({ error: '个人 IP 不存在' });
      return null;
    }
    return persona;
  };

  // ==================== 全局紧急停止与结构化摄影方式目录 ====================

  app.get('/api/operations/photography-methods', (_req, res) => {
    res.json({ methods: PHOTOGRAPHY_METHODS_CATALOG });
  });

  app.get('/api/operations/global-stop', (_req, res) => {
    res.json({ state: getGlobalEmergencyStop(db) });
  });

  app.post('/api/operations/global-stop', (req, res) => {
    try {
      const user = deps.getRequestUser(req);
      const stopped = Boolean(req.body?.stopped);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      const state = setGlobalEmergencyStop(db, {
        stopped,
        reason,
        actor: user.displayName || user.id,
        clock,
      });
      res.json({ state });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '操作失败' });
    }
  });

  // ==================== 1. 今日概览 ====================

  app.get('/api/personas/:id/operations/overview', (req, res) => {
    try {
      const user = deps.getRequestUser(req);
      const persona = findPersonaOr404(req.params.id, res);
      if (!persona) return;

      const savedProfile = getOperationProfile(db, user.id, persona.id);
      const profile = savedProfile || buildDefaultOperationProfileDraft(user.id, persona);
      const activeRun = getActiveOperationRun(db, user.id, persona.id);
      const globalStop = getGlobalEmergencyStop(db);
      const localDate =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : toLocalDateString(clock.now(), profile.timezone);

      const budget = getBudgetSummary(db, deps.billing, {
        ownerUserId: user.id,
        personaId: persona.id,
        timezone: profile.timezone,
        limits: profile.budget,
        localDateOverride: localDate,
        clock,
      });

      const todayState =
        listDailyStates(db, {
          ownerUserId: user.id,
          personaId: persona.id,
          startDate: localDate,
          endDate: localDate,
        })[0] || null;
      const todayEvents = listLifeEvents(db, {
        ownerUserId: user.id,
        personaId: persona.id,
        localDate,
      });
      const weekCalendar = getOperationCalendar(db, {
        ownerUserId: user.id,
        personaId: persona.id,
        startDate: localDate,
        endDate: addLocalDays(localDate, 6),
      });
      const works = listOperationWorks(db, {
        ownerUserId: user.id,
        personaId: persona.id,
        limit: 30,
      });
      const recentJobs = listOperationJobs(db, {
        ownerUserId: user.id,
        personaId: persona.id,
        limit: 20,
      });
      const validation = validateOperationActivation({ persona, profile });

      // 判定页面展示的 6 种明确状态：unconfigured / running / rest / low_budget / failed / paused
      const failedJobs = recentJobs.filter((j) => j.status === 'failed' || j.status === 'reconciling');
      let operationalStatus:
        | 'unconfigured'
        | 'running'
        | 'rest'
        | 'low_budget'
        | 'failed'
        | 'paused' = 'unconfigured';
      const alerts: Array<{ level: 'error' | 'warning' | 'info'; message: string; action: string }> = [];

      if (globalStop.emergencyStop) {
        operationalStatus = 'paused';
        alerts.push({
          level: 'error',
          message: `全局紧急停止已激活：${globalStop.reason || '所有自主任务暂停'}`,
          action: '解除全局紧急停止后方可恢复执行',
        });
      } else if (!savedProfile || !activeRun) {
        operationalStatus = 'unconfigured';
      } else if (activeRun.status === 'paused' || activeRun.status === 'pausing') {
        operationalStatus = 'paused';
        alerts.push({
          level: 'info',
          message: `自主运营已暂停${activeRun.pauseReason ? `：${activeRun.pauseReason}` : ''}`,
          action: '点击「恢复运行」继续今日安排',
        });
      } else if (failedJobs.length > 0) {
        operationalStatus = 'failed';
        alerts.push({
          level: 'error',
          message: `有 ${failedJobs.length} 个后台任务执行失败或待对账`,
          action: '前往「任务记录」查看原因并点击重试',
        });
      } else if (
        profile.budget.monthlyUnits > 0 &&
        (budget.monthlyRemaining < 4 || budget.accountCreditsRemaining < 4)
      ) {
        operationalStatus = 'low_budget';
        alerts.push({
          level: 'warning',
          message: `剩余可用预算较低（本月剩 ${budget.monthlyRemaining}，账户积分 ${budget.accountCreditsRemaining}）`,
          action: '前往「成本与预算」调整限额或补充积分',
        });
      } else if (todayState?.isRestDay) {
        operationalStatus = 'rest';
      } else if (activeRun.status === 'running') {
        operationalStatus = 'running';
      }

      const pendingWorks = works.filter((w) => w.work.status === 'pending_review');

      res.json(
        sanitizeOperationPayloadForClient({
          personaId: persona.id,
          localDate,
          operationalStatus,
          configured: Boolean(savedProfile),
          profile,
          validation,
          globalStop,
          activeRun,
          todayState,
          todayEvents,
          weekCalendar,
          pendingReviewCount: pendingWorks.length,
          totalWorksCount: works.length,
          recentWorks: works.slice(0, 6),
          recentJobs: recentJobs.slice(0, 10),
          budget,
          alerts,
        })
      );
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '加载概览失败' });
    }
  });

  // ==================== 2. 配置向导与预览 ====================

  app.get('/api/personas/:id/operations/profile', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    const saved = getOperationProfile(db, user.id, persona.id);
    const profile = saved || buildDefaultOperationProfileDraft(user.id, persona);
    const validation = validateOperationActivation({ persona, profile });
    res.json({ configured: Boolean(saved), profile, validation });
  });

  app.put('/api/personas/:id/operations/profile', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
    if (requestId) {
      const hit = db.getIdempotentResponse(user.id, persona.id, 'PUT:/profile', requestId);
      if (hit) {
        res.status(hit.status).json(hit.body);
        return;
      }
    }

    try {
      const body = req.body || {};
      const saved = saveOperationProfile(
        db,
        {
          ownerUserId: user.id,
          persona,
          expectedRevision:
            typeof body.expectedRevision === 'number' ? body.expectedRevision : undefined,
          actor: 'user',
          enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
          autonomyMode: body.autonomyMode,
          timezone: body.timezone,
          wakeTimeLocal: body.wakeTimeLocal,
          postsPerWeek: body.postsPerWeek,
          maxPostsPerDay: body.maxPostsPerDay,
          restWeekdays: body.restWeekdays,
          budget: body.budget,
          allowAutoReshoot: body.allowAutoReshoot,
          maxReshootPerShot: body.maxReshootPerShot,
          primaryPlatformId: body.primaryPlatformId,
          personaExtension: body.personaExtension,
          lockedFields: body.lockedFields,
        },
        clock
      );
      const validation = validateOperationActivation({ persona, profile: saved });
      const payload = { profile: saved, validation };
      if (requestId) {
        db.saveIdempotentResponse(user.id, persona.id, 'PUT:/profile', requestId, 200, payload);
      }
      res.json(payload);
    } catch (err) {
      if (err instanceof OperationRevisionConflictError) {
        res.status(409).json({
          code: err.code,
          error: err.message,
          currentRevision: err.currentRevision,
          remediation: '请刷新当前配置后再重新提交保存',
        });
        return;
      }
      if (err instanceof OperationLockedFieldError) {
        res.status(403).json({ code: err.code, error: err.message, lockedFields: err.lockedFields });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : '保存配置失败' });
    }
  });

  app.post('/api/personas/:id/operations/preview', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const body = req.body || {};
      const existing =
        getOperationProfile(
          db,
          user.id,
          persona.id,
          typeof body.profileRevision === 'number' ? body.profileRevision : undefined
        ) || buildDefaultOperationProfileDraft(user.id, persona);

      const previewProfile = body.draftProfile
        ? {
            ...existing,
            ...body.draftProfile,
            budget: { ...existing.budget, ...(body.draftProfile.budget || {}) },
            personaExtension: {
              ...existing.personaExtension,
              ...(body.draftProfile.personaExtension || {}),
            },
          }
        : existing;

      const preview = previewWeekSchedule({
        persona,
        profile: previewProfile,
        startLocalDate:
          typeof body.startLocalDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.startLocalDate)
            ? body.startLocalDate
            : undefined,
        clock,
      });
      const validation = validateOperationActivation({ persona, profile: previewProfile });
      res.json({ preview, validation });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '生成预览失败' });
    }
  });

  // ==================== 3. 运行周期控制与报告 ====================

  app.get('/api/personas/:id/operations/runs', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    res.json({ runs: listOperationRuns(db, user.id, persona.id, 30) });
  });

  app.post('/api/personas/:id/operations/runs', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    const requestId = typeof req.body?.requestId === 'string' ? req.body.requestId.trim() : '';
    if (requestId) {
      const hit = db.getIdempotentResponse(user.id, persona.id, 'POST:/runs', requestId);
      if (hit) {
        res.status(hit.status).json(hit.body);
        return;
      }
    }

    try {
      const body = req.body || {};
      const out = startOperationRun(db, {
        ownerUserId: user.id,
        persona,
        profileRevision:
          typeof body.profileRevision === 'number' ? body.profileRevision : undefined,
        startLocalDate:
          typeof body.startLocalDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.startLocalDate)
            ? body.startLocalDate
            : undefined,
        durationDays: typeof body.durationDays === 'number' ? body.durationDays : 7,
        randomSeed: typeof body.randomSeed === 'number' ? body.randomSeed : undefined,
        clock,
      });
      const status = out.alreadyRunning ? 200 : 201;
      if (requestId) {
        db.saveIdempotentResponse(user.id, persona.id, 'POST:/runs', requestId, status, out);
      }
      res.status(status).json(out);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '启动自主运营失败' });
    }
  });

  app.post('/api/personas/:id/operations/runs/:runId/actions', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const action = req.body?.action;
      if (action !== 'pause' && action !== 'resume' && action !== 'cancel') {
        res.status(400).json({ error: '无效操作，仅支持 pause / resume / cancel' });
        return;
      }
      const out = controlOperationRun(db, {
        runId: req.params.runId,
        ownerUserId: user.id,
        action,
        reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
        clock,
      });
      res.json(out);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '周期操作失败' });
    }
  });

  app.post('/api/personas/:id/operations/runs/:runId/tick', async (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const executed = await runner.drainAll(Math.min(10, Math.max(1, Number(req.body?.maxSteps) || 1)), {
        personaId: persona.id,
        runId: req.params.runId,
      });
      res.json({ executedSteps: executed });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : '推进任务失败' });
    }
  });

  app.get('/api/personas/:id/operations/runs/:runId/report', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const report = generateOperationRunReport(db, deps.billing, {
        ownerUserId: user.id,
        personaId: persona.id,
        runId: req.params.runId,
      });
      res.json({ report });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : '获取运行报告失败' });
    }
  });

  // ==================== 4. 日历、生活事件与规划 ====================

  app.get('/api/personas/:id/operations/calendar', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    const profile =
      getOperationProfile(db, user.id, persona.id) ||
      buildDefaultOperationProfileDraft(user.id, persona);
    const startDate =
      typeof req.query.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.startDate)
        ? req.query.startDate
        : toLocalDateString(clock.now(), profile.timezone);
    const endDate =
      typeof req.query.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.endDate)
        ? req.query.endDate
        : addLocalDays(startDate, 6);

    const days = getOperationCalendar(db, {
      ownerUserId: user.id,
      personaId: persona.id,
      startDate,
      endDate,
    });
    res.json(sanitizeOperationPayloadForClient({ startDate, endDate, days }));
  });

  app.post('/api/personas/:id/operations/schedule/generate', async (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const profile =
        getOperationProfile(db, user.id, persona.id) ||
        buildDefaultOperationProfileDraft(user.id, persona);
      const startLocalDate =
        typeof req.body?.startLocalDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.startLocalDate)
          ? req.body.startLocalDate
          : toLocalDateString(clock.now(), profile.timezone);
      const activeRun = getActiveOperationRun(db, user.id, persona.id);

      const schedule = await generateSevenDaySchedule(db, {
        ownerUserId: user.id,
        persona,
        profile,
        runId: activeRun?.id ?? null,
        startLocalDate,
        settings: getEffectiveSettings(),
        clock,
      });
      res.json(sanitizeOperationPayloadForClient(schedule));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'AI 生成七天生活计划失败' });
    }
  });

  app.post('/api/personas/:id/operations/events', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const b = req.body || {};
      const activeRun = getActiveOperationRun(db, user.id, persona.id);
      const ev = createLifeEvent(
        db,
        {
          ownerUserId: user.id,
          personaId: persona.id,
          runId: activeRun?.id ?? null,
          localDate: String(b.localDate || ''),
          startTime: String(b.startTime || '10:00'),
          endTime: String(b.endTime || '11:30'),
          title: String(b.title || ''),
          category: typeof b.category === 'string' ? b.category : 'daily',
          location: String(b.location || '居家'),
          participants: Array.isArray(b.participants) ? b.participants : [persona.name],
          props: Array.isArray(b.props) ? b.props : [],
          actionSummary: String(b.actionSummary || b.title || ''),
          isLocked: Boolean(b.isLocked),
        },
        clock
      );
      res.status(201).json({ event: ev });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '新增生活事件失败' });
    }
  });

  app.patch('/api/personas/:id/operations/events/:eventId', async (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const profile =
        getOperationProfile(db, user.id, persona.id) ||
        buildDefaultOperationProfileDraft(user.id, persona);
      const b = req.body || {};
      const action = b.action || 'update';
      const out = await patchLifeEventWithReplan(db, {
        ownerUserId: user.id,
        persona,
        profile,
        eventId: req.params.eventId,
        action,
        title: b.title,
        localDate: b.localDate,
        startTime: b.startTime,
        endTime: b.endTime,
        location: b.location,
        participants: b.participants,
        props: b.props,
        actionSummary: b.actionSummary,
        outcome: b.outcome,
        replacementEvent: b.replacementEvent,
        reason: b.reason,
        settings: getEffectiveSettings(),
        clock,
      });
      res.json(sanitizeOperationPayloadForClient(out));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '更新生活事件失败' });
    }
  });

  // ==================== 5. 长期记忆管理 ====================

  app.get('/api/personas/:id/operations/memories', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    const memories = listActiveMemories(db, {
      ownerUserId: user.id,
      personaId: persona.id,
      kind: typeof req.query.kind === 'string' && req.query.kind ? (req.query.kind as OperationMemoryKind) : undefined,
      factClass:
        typeof req.query.factClass === 'string' && req.query.factClass
          ? (req.query.factClass as OperationMemoryFactClass)
          : undefined,
      query: typeof req.query.query === 'string' ? req.query.query : undefined,
      limit: 200,
    });
    res.json({ memories });
  });

  app.post('/api/personas/:id/operations/memories', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const b = req.body || {};
      const mem = createMemory(
        db,
        {
          ownerUserId: user.id,
          personaId: persona.id,
          kind: (b.kind || 'identity') as OperationMemoryKind,
          factClass: (b.factClass || 'fictional_story') as OperationMemoryFactClass,
          title: String(b.title || ''),
          content: String(b.content || ''),
          actor: 'user',
          eventDate: typeof b.eventDate === 'string' ? b.eventDate : undefined,
          participants: Array.isArray(b.participants) ? b.participants : [],
          items: Array.isArray(b.items) ? b.items : [],
          places: Array.isArray(b.places) ? b.places : [],
          tags: Array.isArray(b.tags) ? b.tags : [],
          isLocked: Boolean(b.isLocked),
        },
        clock
      );
      res.status(201).json({ memory: mem });
    } catch (err) {
      if (err instanceof MemoryPolicyError) {
        res.status(403).json({ code: err.code, error: err.message });
        return;
      }
      res.status(400).json({ error: err instanceof Error ? err.message : '新增记忆失败' });
    }
  });

  app.patch('/api/personas/:id/operations/memories/:memoryId', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const b = req.body || {};
      if (typeof b.lockedOnly === 'boolean') {
        const mem = setMemoryLocked(
          db,
          {
            ownerUserId: user.id,
            personaId: persona.id,
            memoryId: req.params.memoryId,
            locked: b.lockedOnly,
          },
          clock
        );
        if (!mem) {
          res.status(404).json({ error: '记忆不存在' });
          return;
        }
        res.json({ memory: mem });
        return;
      }

      const mem = correctMemory(
        db,
        {
          ownerUserId: user.id,
          personaId: persona.id,
          memoryId: req.params.memoryId,
          actor: 'user',
          title: b.title,
          content: b.content,
          factClass: b.factClass,
          participants: b.participants,
          items: b.items,
          places: b.places,
          tags: b.tags,
          isLocked: typeof b.isLocked === 'boolean' ? b.isLocked : undefined,
        },
        clock
      );
      res.json({ memory: mem });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '更新记忆失败' });
    }
  });

  app.delete('/api/personas/:id/operations/memories/:memoryId', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    const ok = deleteMemory(
      db,
      { ownerUserId: user.id, personaId: persona.id, memoryId: req.params.memoryId, actor: 'user' },
      clock
    );
    if (!ok) {
      res.status(404).json({ error: '记忆不存在或已删除' });
      return;
    }
    res.json({ ok: true });
  });

  // ==================== 6. 内容计划 ====================

  app.get('/api/personas/:id/operations/plans', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    const plans = listContentPlans(db, {
      ownerUserId: user.id,
      personaId: persona.id,
      startDate: typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      endDate: typeof req.query.endDate === 'string' ? req.query.endDate : undefined,
    });
    res.json({ plans });
  });

  app.post('/api/personas/:id/operations/plans/:planId/action', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const b = req.body || {};
      const out = mutateContentPlanAction(db, {
        ownerUserId: user.id,
        personaId: persona.id,
        planId: req.params.planId,
        action: b.action === 'reschedule' ? 'reschedule' : 'skip',
        newLocalDate: typeof b.newLocalDate === 'string' ? b.newLocalDate : undefined,
        reason: typeof b.reason === 'string' ? b.reason : undefined,
        clock,
      });
      res.json(out);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '操作选题计划失败' });
    }
  });

  // ==================== 7. 待审核内容中心、版本与导出 ====================

  app.get('/api/personas/:id/operations/works', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    const works = listOperationWorks(db, {
      ownerUserId: user.id,
      personaId: persona.id,
      status: typeof req.query.status === 'string' && req.query.status ? (req.query.status as any) : undefined,
    });
    res.json(sanitizeOperationPayloadForClient({ works }));
  });

  app.get('/api/personas/:id/operations/works/:workId', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    const work = getOperationWorkById(db, user.id, persona.id, req.params.workId);
    if (!work) {
      res.status(404).json({ error: '作品不存在' });
      return;
    }
    const reqRev = req.query.revision ? Number(req.query.revision) : work.latestRevision;
    const revision = getWorkRevision(db, work.id, reqRev);
    const revisions = listWorkRevisions(db, work.id);
    const reviewLogs = listWorkReviewLogs(db, work.id);
    res.json(
      sanitizeOperationPayloadForClient({
        work,
        revision,
        revisions,
        reviewLogs,
      })
    );
  });

  app.patch('/api/personas/:id/operations/works/:workId', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const b = req.body || {};
      const out = updateWorkWithNewRevision(db, {
        ownerUserId: user.id,
        personaId: persona.id,
        workId: req.params.workId,
        title: b.title,
        body: b.body,
        hashtags: b.hashtags,
        spokenScript: b.spokenScript,
        disclosureText: b.disclosureText,
        authorizationOk: typeof b.authorizationOk === 'boolean' ? b.authorizationOk : undefined,
        orderedCandidateIds: b.orderedCandidateIds,
        slides: b.slides,
        removedTerms: b.removedTerms,
        changeNote: b.changeNote,
        customStorePath: deps.customStorePath,
        clock,
      });
      res.json(sanitizeOperationPayloadForClient(out));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '更新作品失败' });
    }
  });

  app.post('/api/personas/:id/operations/works/:workId/reviews', async (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const b = req.body || {};
      const profile =
        getOperationProfile(db, user.id, persona.id) ||
        buildDefaultOperationProfileDraft(user.id, persona);
      const work = getOperationWorkById(db, user.id, persona.id, req.params.workId);
      if (!work) {
        res.status(404).json({ error: '作品不存在' });
        return;
      }
      const plan = getContentPlanById(db, user.id, persona.id, work.planId);
      const out = await submitWorkReviewDecision(
        db,
        deps.billing,
        {
          ownerUserId: user.id,
          persona,
          profile,
          contentPlan: plan,
          workId: work.id,
          expectedRevision: Number(b.revision ?? work.latestRevision),
          decision: b.decision,
          actor: user.displayName || user.id,
          reason: typeof b.reason === 'string' ? b.reason : undefined,
          targetShotId: typeof b.targetShotId === 'string' ? b.targetShotId : undefined,
          clock,
        },
        { customStorePath: deps.customStorePath }
      );
      res.json(sanitizeOperationPayloadForClient(out));
    } catch (err) {
      const msg = err instanceof Error ? err.message : '提交审核失败';
      const status = msg.includes('版本已更新') ? 409 : 400;
      res.status(status).json({ error: msg });
    }
  });

  app.get('/api/personas/:id/operations/works/:workId/export', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const requestedRevision = req.query.revision ? Number(req.query.revision) : undefined;
      const manifest = buildVerifiedWorkExportManifest(db, {
        ownerUserId: user.id,
        personaId: persona.id,
        workId: req.params.workId,
        requestedRevision,
        actor: user.displayName || user.id,
        clock,
      });
      res.json({ manifest });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : '导出校验失败' });
    }
  });

  // ==================== 8. 任务记录与预算账本 ====================

  app.get('/api/personas/:id/operations/jobs', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    const jobs = listOperationJobs(db, {
      ownerUserId: user.id,
      personaId: persona.id,
      runId: typeof req.query.runId === 'string' ? req.query.runId : undefined,
      limit: 200,
    });
    res.json(sanitizeOperationPayloadForClient({ jobs }));
  });

  app.post('/api/personas/:id/operations/jobs/:jobId/retry', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    try {
      const job = retryJobManually(db, {
        jobId: req.params.jobId,
        ownerUserId: user.id,
        clock,
      });
      res.json({ job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '重试任务失败' });
    }
  });

  app.get('/api/personas/:id/operations/budget', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;

    const profile =
      getOperationProfile(db, user.id, persona.id) ||
      buildDefaultOperationProfileDraft(user.id, persona);
    const summary = getBudgetSummary(db, deps.billing, {
      ownerUserId: user.id,
      personaId: persona.id,
      timezone: profile.timezone,
      limits: profile.budget,
      clock,
    });
    const reservations = listCostReservations(db, {
      ownerUserId: user.id,
      personaId: persona.id,
      limit: 200,
    });
    res.json({ summary, reservations });
  });

  // ==================== B 阶段：衣橱/物品、空间/关系、连载相册、短视频草稿 ====================

  app.get('/api/personas/:id/operations/world', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    res.json({
      wardrobe: listWardrobeItems(db, user.id, persona.id),
      spaces: listOperationSpaces(db, user.id, persona.id),
      relationships: listOperationRelationships(db, user.id, persona.id),
      series: listOperationSeries(db, user.id, persona.id),
      videoDrafts: listOperationVideoDrafts(db, user.id, persona.id),
    });
  });

  app.post('/api/personas/:id/operations/world/wardrobe', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const item = createWardrobeItem(
        db,
        { ownerUserId: user.id, personaId: persona.id, ...(req.body || {}) },
        clock
      );
      res.status(201).json({ item });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '创建物品失败' });
    }
  });

  app.patch('/api/personas/:id/operations/world/wardrobe/:itemId', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    const item = updateWardrobeItemStatus(
      db,
      user.id,
      persona.id,
      req.params.itemId,
      req.body || {},
      clock
    );
    if (!item) {
      res.status(404).json({ error: '衣橱物品不存在' });
      return;
    }
    res.json({ item });
  });

  app.post('/api/personas/:id/operations/world/spaces', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const space = createOperationSpace(
        db,
        { ownerUserId: user.id, personaId: persona.id, ...(req.body || {}) },
        clock
      );
      res.status(201).json({ space });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '创建空间档案失败' });
    }
  });

  app.post('/api/personas/:id/operations/world/relationships', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const relationship = createOperationRelationship(
        db,
        { ownerUserId: user.id, personaId: persona.id, ...(req.body || {}) },
        clock
      );
      res.status(201).json({ relationship });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '创建关系档案失败' });
    }
  });

  app.post('/api/personas/:id/operations/world/relationships/:relId/revoke', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    const relationship = revokeRelationshipAuthorization(
      db,
      user.id,
      persona.id,
      req.params.relId,
      clock
    );
    if (!relationship) {
      res.status(404).json({ error: '关系档案不存在' });
      return;
    }
    res.json({ relationship });
  });

  app.post('/api/personas/:id/operations/series', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const series = createOperationSeries(
        db,
        { ownerUserId: user.id, personaId: persona.id, ...(req.body || {}) },
        clock
      );
      res.status(201).json({ series });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '创建连载栏目失败' });
    }
  });

  app.post('/api/personas/:id/operations/series/:seriesId/episodes', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const episode = appendSeriesEpisode(
        db,
        { ownerUserId: user.id, personaId: persona.id, seriesId: req.params.seriesId, ...(req.body || {}) },
        clock
      );
      res.status(201).json({ episode });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '新增连载期数失败' });
    }
  });

  app.post('/api/personas/:id/operations/series/episodes/:episodeId/revoke', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const out = revokeSeriesEpisode(db, user.id, persona.id, req.params.episodeId, clock);
      res.json(out);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '撤销连载期数失败' });
    }
  });

  app.get('/api/personas/:id/operations/retrospective', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : '2026-01-01';
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : '2099-12-31';
    res.json({
      retrospective: buildRetrospectiveAlbumSummary(db, user.id, persona.id, startDate, endDate),
    });
  });

  app.post('/api/personas/:id/operations/video-drafts', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const draft = createOperationVideoDraftFromWork(
        db,
        {
          ownerUserId: user.id,
          personaId: persona.id,
          workId: String(req.body?.workId || ''),
          voiceAuthorized: Boolean(req.body?.voiceAuthorized),
          voiceAssetId: typeof req.body?.voiceAssetId === 'string' ? req.body.voiceAssetId : undefined,
        },
        clock
      );
      res.status(201).json({ draft });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '生成短视频预览草稿失败' });
    }
  });

  app.post('/api/personas/:id/operations/video-drafts/:draftId/approve', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const draft = approveOperationVideoDraft(db, user.id, persona.id, req.params.draftId, clock);
      res.json({ draft });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '批准短视频草稿失败' });
    }
  });

  // ==================== C 阶段：平台能力、多平台版本、授权交付与对话式干预 ====================

  app.get('/api/operations/platform-capabilities', (_req, res) => {
    res.json({ capabilities: listPlatformCapabilities(db) });
  });

  app.post('/api/personas/:id/operations/works/:workId/variants', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const variant = upsertWorkPlatformVariant(
        db,
        { ownerUserId: user.id, personaId: persona.id, workId: req.params.workId, ...(req.body || {}) },
        clock
      );
      res.status(201).json({ variant });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '保存多平台版本失败' });
    }
  });

  app.get('/api/personas/:id/operations/works/:workId/variants', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    res.json({
      variants: listWorkPlatformVariants(db, user.id, persona.id, req.params.workId),
    });
  });

  app.post('/api/personas/:id/operations/publish-logs', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const record = recordManualPublishLog(
        db,
        { ownerUserId: user.id, personaId: persona.id, ...(req.body || {}) },
        clock
      );
      res.status(201).json({ record });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : '记录发布状态失败' });
    }
  });

  app.post('/api/personas/:id/operations/delivery-channels', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const perm = assertPlatformActionAllowed(db, String(req.body?.platformId || ''), 'auto_publish');
      if (!perm.allowed) {
        res.status(403).json({ code: perm.code, error: perm.error });
        return;
      }
      const channel = registerAuthorizedDeliveryChannel(
        db,
        { ownerUserId: user.id, personaId: persona.id, ...(req.body || {}) },
        clock
      );
      res.status(201).json({ channel });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : '注册授权交付渠道失败' });
    }
  });

  app.post('/api/personas/:id/operations/delivery-channels/:channelId/revoke', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    const ok = revokeDeliveryChannel(db, user.id, persona.id, req.params.channelId, clock);
    res.json({ ok });
  });

  app.post('/api/personas/:id/operations/interventions/preview', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const profile = getOperationProfile(db, user.id, persona.id);
      const intervention = previewConversationalIntervention(
        db,
        {
          ownerUserId: user.id,
          personaId: persona.id,
          instructionText: String(req.body?.instructionText || ''),
          timezone: profile?.timezone || 'Asia/Shanghai',
        },
        clock
      );
      res.status(201).json({ intervention });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '解析对话干预失败' });
    }
  });

  app.post('/api/personas/:id/operations/interventions/:intId/apply', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const intervention = applyConversationalIntervention(
        db,
        {
          ownerUserId: user.id,
          personaId: persona.id,
          interventionId: req.params.intId,
          confirmed: Boolean(req.body?.confirmed),
        },
        clock
      );
      res.json({ intervention });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '应用干预失败' });
    }
  });

  app.post('/api/personas/:id/operations/interventions/:intId/undo', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const intervention = undoConversationalIntervention(db, user.id, persona.id, req.params.intId, clock);
      res.json({ intervention });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '撤销干预失败' });
    }
  });

  // ==================== D 阶段：运营数据、评论洞察、策略实验与多角色工作台 ====================

  app.post('/api/personas/:id/operations/analytics/import', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const result = importMetricsSnapshots(db, user.id, persona.id, rows, clock);
    res.json({ ...result, dashboard: getAnalyticsDashboard(db, user.id, persona.id) });
  });

  app.get('/api/personas/:id/operations/analytics', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    res.json({ dashboard: getAnalyticsDashboard(db, user.id, persona.id) });
  });

  app.post('/api/personas/:id/operations/comments/import', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    const comments = Array.isArray(req.body?.comments) ? req.body.comments : [];
    const out = importAndClusterComments(db, user.id, persona.id, comments, clock);
    res.json({ ...out, insights: getCommentInsightsSummary(db, user.id, persona.id) });
  });

  app.get('/api/personas/:id/operations/comments/insights', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    res.json({ insights: getCommentInsightsSummary(db, user.id, persona.id) });
  });

  app.delete('/api/personas/:id/operations/comments/:commentId', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    const ok = deleteCommentSource(db, user.id, persona.id, req.params.commentId, clock);
    res.json({ ok, insights: getCommentInsightsSummary(db, user.id, persona.id) });
  });

  app.post('/api/personas/:id/operations/experiments', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const experiment = createStrategyExperiment(
        db,
        { ownerUserId: user.id, personaId: persona.id, ...(req.body || {}) },
        clock
      );
      res.status(201).json({ experiment });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '创建策略实验失败' });
    }
  });

  app.post('/api/personas/:id/operations/experiments/:expId/action', (req, res) => {
    const user = deps.getRequestUser(req);
    const persona = findPersonaOr404(req.params.id, res);
    if (!persona) return;
    try {
      const action = req.body?.action === 'rollback' ? 'rollback' : 'accept';
      const experiment = transitionStrategyExperiment(db, user.id, persona.id, req.params.expId, action, clock);
      res.json({ experiment });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : '更新实验状态失败' });
    }
  });

  app.post('/api/operations/account-limits', (req, res) => {
    const user = deps.getRequestUser(req);
    setAccountGlobalMonthlyCap(db, user.id, Number(req.body?.globalMonthlyCap || 300), clock);
    res.json({ ok: true });
  });

  app.post('/api/operations/collaborations', (req, res) => {
    const user = deps.getRequestUser(req);
    const col = createPersonaCollaboration(
      db,
      {
        ownerUserId: user.id,
        personaAId: String(req.body?.personaAId || ''),
        personaBId: String(req.body?.personaBId || ''),
        sharedFields: Array.isArray(req.body?.sharedFields) ? req.body.sharedFields : ['public_name', 'public_event_title'],
      },
      clock
    );
    res.status(201).json({ collaboration: col });
  });

  app.post('/api/operations/collaborations/:colId/revoke', (req, res) => {
    const user = deps.getRequestUser(req);
    const ok = revokePersonaCollaboration(
      db,
      user.id,
      req.params.colId,
      String(req.body?.revokedByPersonaId || 'user'),
      clock
    );
    res.json({ ok });
  });

  return { runner };
}
