import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BillingService } from '../billing/billingStore.js';
import { createPersonaEntity } from '../store.js';
import { createFixedClock, toLocalDateString, toLocalMonthString } from '../operation/clock.js';
import {
  createOperationDb,
  restoreOperationDatabaseFromBackup,
} from '../operation/db.js';
import {
  getOperationProfile,
  OperationLockedFieldError,
  OperationRevisionConflictError,
  previewWeekSchedule,
  saveOperationProfile,
  validateOperationActivation,
} from '../operation/profileService.js';
import {
  freezeReservationForReconciliation,
  getBudgetSummary,
  releaseReservation,
  reserveBudget,
  resolveChannelUnitPrice,
  settleReservation,
} from '../operation/budgetService.js';
import {
  claimNextJob,
  completeJob,
  controlOperationRun,
  enqueueJob,
  failJob,
  getGlobalEmergencyStop,
  listOperationJobs,
  OperationBackgroundRunner,
  recoverOperationsAfterRestart,
  recordJobProviderRequest,
  setGlobalEmergencyStop,
  startOperationRun,
} from '../operation/scheduler.js';
import { parsePhotoShootVisionQaOutput } from '../agents/photoShootAgent.js';

function makeTempEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-op-stage0-'));
  const dbPath = path.join(dir, 'operations.db');
  const billingPath = path.join(dir, 'billing.json');
  const db = createOperationDb(dbPath);
  const billing = new BillingService(billingPath);
  // 给默认用户充足余额便于预算测试
  billing.mutate((d) => {
    d.users[0]!.creditsRemaining = 200;
  });
  return {
    dir,
    dbPath,
    billingPath,
    db,
    billing,
    userId: 'user-default',
    cleanup: () => {
      try {
        db.close();
      } catch {
        // ignore
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeVirtualPersona(withFace = true) {
  return createPersonaEntity({
    name: '林小满',
    tagline: '插画师的日常与颜色收集',
    roleBadge: '虚拟插画师',
    initialImageUrl: withFace ? '/media/linxiaoman-face.png' : undefined,
    profile: {
      ipStrategy: {
        identitySource: 'virtual_ip',
        bioOneLiner: '上海插画师 · 用颜色记录每一周',
        niche: '插画与生活美学',
        targetAudience: '喜欢插画与慢生活的年轻创作者',
        voiceTone: '温暖真诚、带点观察细节',
        catchphrases: ['记在配色本里'],
        contentPillars: ['插画进度', '配色灵感', '日常碎片'],
        primaryPlatforms: ['xiaohongshu'],
        forbiddenWords: ['全网第一', '绝对有效'],
      },
    },
  });
}

test('A01：旧角色默认关闭、真人分身禁止首版自主、缺项拦截、预览零费用、锁定项禁 AI 改写、重复开启幂等', () => {
  const env = makeTempEnv();
  try {
    const clock = createFixedClock('2026-12-21T01:00:00.000Z'); // 上海 2026-12-21 09:00 周一
    const personaNoFace = makeVirtualPersona(false);
    const persona = makeVirtualPersona(true);
    const twinPersona = createPersonaEntity({
      name: '真人主播甲',
      initialImageUrl: '/media/twin.png',
      profile: {
        ipStrategy: {
          identitySource: 'real_twin',
          portraitConsentAt: '2026-12-20T00:00:00.000Z',
          bioOneLiner: '真人',
          niche: '职场',
          targetAudience: '职场人',
          voiceTone: '干练',
          catchphrases: [],
          contentPillars: ['职场'],
          primaryPlatforms: ['xiaohongshu'],
          forbiddenWords: [],
        },
      },
    });

    // 1. 旧角色默认没有自主配置（等价关闭）
    assert.equal(getOperationProfile(env.db, env.userId, persona.id), null);

    // 2. 缺少锚点、目标和预算时指出具体缺项且无法启动
    const emptyProfile = saveOperationProfile(
      env.db,
      {
        ownerUserId: env.userId,
        persona: personaNoFace,
        budget: { perPostUnits: 0, dailyUnits: 0, monthlyUnits: 0 },
        personaExtension: { currentGoal: '' },
      },
      clock
    );
    const v1 = validateOperationActivation({ persona: personaNoFace, profile: emptyProfile });
    assert.equal(v1.valid, false);
    const missingFields = new Set(v1.missingFields.map((m) => m.field));
    assert.equal(missingFields.has('faceLockAnchor'), true);
    assert.equal(missingFields.has('personaExtension.currentGoal'), true);
    assert.equal(missingFields.has('budget.perPostUnits'), true);
    assert.equal(missingFields.has('budget.monthlyUnits'), true);

    // 3. 真人分身禁止首版自主开启
    const twinProfile = saveOperationProfile(
      env.db,
      {
        ownerUserId: env.userId,
        persona: twinPersona,
        budget: { perPostUnits: 20, dailyUnits: 25, monthlyUnits: 100 },
        personaExtension: { currentGoal: '更新一周职场分享' },
      },
      clock
    );
    const vTwin = validateOperationActivation({ persona: twinPersona, profile: twinProfile });
    assert.equal(vTwin.valid, false);
    assert.equal(vTwin.missingFields.some((m) => m.field === 'identitySource'), true);

    // 4. 正常虚拟角色保存配置、预览零扣费、乐观锁防覆盖、锁定项 AI 不可修改
    const creditsBefore = env.billing.getOrDefaultUser(env.userId).creditsRemaining;
    const saved = saveOperationProfile(
      env.db,
      {
        ownerUserId: env.userId,
        persona,
        autonomyMode: 'flexible_daily',
        timezone: 'Asia/Shanghai',
        postsPerWeek: 3,
        restWeekdays: [3],
        budget: { perPostUnits: 20, dailyUnits: 25, monthlyUnits: 100 },
        personaExtension: {
          city: '上海',
          occupation: '独立插画师',
          currentGoal: '准备冬季插画展',
          companionSummary: '橘猫年糕',
        },
        lockedFields: ['occupation', 'companionSummary', 'disclosureText'],
      },
      clock
    );
    assert.equal(saved.revision, 1);
    assert.equal(saved.enabled, false, '保存配置本身不得自动开启运行');

    const preview = previewWeekSchedule({
      persona,
      profile: saved,
      startLocalDate: '2026-12-21',
      clock,
    });
    assert.equal(preview.days.length, 7);
    assert.equal(preview.plannedPostCount, 3);
    assert.equal(preview.days[2]?.isRestDay, true, '周三应为休息日');
    assert.equal(preview.days[2]?.estimatedMaxUnits, 0, '休息日估算费用必须为 0');
    assert.equal(
      env.billing.getOrDefaultUser(env.userId).creditsRemaining,
      creditsBefore,
      '预览绝不能触发实际扣款'
    );

    // 乐观锁冲突检测
    assert.throws(
      () =>
        saveOperationProfile(
          env.db,
          {
            ownerUserId: env.userId,
            persona,
            expectedRevision: 99,
            postsPerWeek: 2,
          },
          clock
        ),
      OperationRevisionConflictError
    );

    // AI 试图改写锁定字段必须被拦截
    assert.throws(
      () =>
        saveOperationProfile(
          env.db,
          {
            ownerUserId: env.userId,
            persona,
            actor: 'ai',
            personaExtension: { occupation: '美食探店博主' },
          },
          clock
        ),
      OperationLockedFieldError
    );

    // 5. 重复点击开启仅产生一个活跃周期
    const r1 = startOperationRun(env.db, {
      ownerUserId: env.userId,
      persona,
      startLocalDate: '2026-12-21',
      clock,
    });
    const r2 = startOperationRun(env.db, {
      ownerUserId: env.userId,
      persona,
      startLocalDate: '2026-12-21',
      clock,
    });
    assert.equal(r1.alreadyRunning, false);
    assert.equal(r2.alreadyRunning, true);
    assert.equal(r2.run.id, r1.run.id);
  } finally {
    env.cleanup();
  }
});

test('A02 / T03 / T04 / T12：并发抢占仅一胜出、重启复用已完成产物、未知受理冻结对账、暂停恢复不集中补拍', async () => {
  const env = makeTempEnv();
  try {
    const clock = createFixedClock('2026-12-21T01:00:00.000Z'); // 2026-12-21 09:00 上海
    const persona = makeVirtualPersona(true);
    saveOperationProfile(
      env.db,
      {
        ownerUserId: env.userId,
        persona,
        budget: { perPostUnits: 20, dailyUnits: 25, monthlyUnits: 100 },
        personaExtension: { currentGoal: '准备插画展' },
      },
      clock
    );
    const { run } = startOperationRun(env.db, {
      ownerUserId: env.userId,
      persona,
      startLocalDate: '2026-12-21',
      clock,
    });

    // 1. 同一时刻两个执行器争抢同一任务，仅一个成功
    const j1 = claimNextJob(env.db, { workerId: 'worker-A', leaseMs: 60_000, clock });
    const j2 = claimNextJob(env.db, { workerId: 'worker-B', leaseMs: 60_000, clock });
    assert.ok(j1);
    assert.equal(j2, null, '并发第二个执行器不得领取同一任务');

    // 2. 模拟已完成 2 张图后进程宕机（租约过期），重启恢复后保留已完成结果且不重复做已完成部分
    const shootJob = enqueueJob(
      env.db,
      {
        runId: run.id,
        ownerUserId: env.userId,
        personaId: persona.id,
        localDate: '2026-12-21',
        step: 'execute_shoot',
        planRevision: 1,
        nextRunAt: clock.now().toISOString(),
      },
      clock
    ).job;
    completeJob(env.db, { jobId: j1.id, leaseVersion: j1.leaseVersion, clock });

    const claimedShoot = claimNextJob(env.db, { workerId: 'worker-A', leaseMs: 30_000, clock })!;
    assert.equal(claimedShoot.id, shootJob.id);

    // 写入部分已完成的 2 张图片 URL（尚未完成全部 4 张）并模拟宕机超时
    recordJobProviderRequest(env.db, {
      jobId: claimedShoot.id,
      leaseVersion: claimedShoot.leaseVersion,
      providerRequestId: 'req-001',
      providerTaskId: 'task-confirmed-partial',
      partialResultRef: { completedShotUrls: ['/media/s1.png', '/media/s2.png'] },
      clock,
    });

    clock.advanceMinutes(2); // 租约过期，模拟重启
    const rec = recoverOperationsAfterRestart(env.db, clock);
    assert.equal(rec.reclaimedLeaseJobs, 1);

    const reclaimed = claimNextJob(env.db, { workerId: 'worker-B', leaseMs: 60_000, clock })!;
    assert.equal(reclaimed.id, shootJob.id);
    assert.deepEqual(reclaimed.resultRef, { completedShotUrls: ['/media/s1.png', '/media/s2.png'] });

    // 旧执行器尝试用过期 leaseVersion 提交必须被拒绝
    const staleCommit = completeJob(env.db, {
      jobId: claimedShoot.id,
      leaseVersion: claimedShoot.leaseVersion,
      clock,
    });
    assert.equal(staleCommit.ok, false);

    // 3. T04：供应商已受理但响应丢失 -> 进入 reconciling，不自动重试
    failJob(env.db, {
      jobId: reclaimed.id,
      leaseVersion: reclaimed.leaseVersion,
      errorCode: 'UPSTREAM_TIMEOUT',
      errorMessage: '响应丢失',
      unknownAcceptance: true,
      clock,
    });
    const afterUnknown = listOperationJobs(env.db, {
      ownerUserId: env.userId,
      personaId: persona.id,
      runId: run.id,
    }).find((j) => j.id === reclaimed.id)!;
    assert.equal(afterUnknown.status, 'reconciling');
    assert.equal(claimNextJob(env.db, { workerId: 'worker-C', clock }), null, '待对账任务不得被再次领取');

    // 4. T12：暂停后离线三天再恢复 -> 跳过过期天仅补生活摘要，当天最多一篇；取消后终态不可恢复
    const pauseRes = controlOperationRun(env.db, {
      runId: run.id,
      ownerUserId: env.userId,
      action: 'pause',
      clock,
    });
    assert.equal(pauseRes.run.status, 'paused');

    // 离线推进 3 天到 2026-12-24
    clock.advanceDays(3);
    const resumeRes = controlOperationRun(env.db, {
      runId: run.id,
      ownerUserId: env.userId,
      action: 'resume',
      clock,
    });
    assert.equal(resumeRes.run.status, 'running');
    assert.deepEqual(resumeRes.skippedMissedDays, ['2026-12-22', '2026-12-23']);

    const jobsAfterResume = listOperationJobs(env.db, {
      ownerUserId: env.userId,
      personaId: persona.id,
      runId: run.id,
    });
    assert.equal(
      jobsAfterResume.filter((j) => j.step === 'catchup_life_summary').length,
      2,
      '离线两天应仅生成 2 条生活摘要补记任务'
    );
    assert.equal(
      jobsAfterResume.filter((j) => j.step === 'wake_tick' && j.localDate === '2026-12-24').length,
      1,
      '恢复当天应仅安排一个唤醒任务'
    );

    // 全局紧急停止阻断领取
    setGlobalEmergencyStop(env.db, { stopped: true, reason: '紧急演练', clock });
    assert.equal(getGlobalEmergencyStop(env.db).emergencyStop, true);
    assert.equal(claimNextJob(env.db, { workerId: 'worker-D', clock }), null);
    setGlobalEmergencyStop(env.db, { stopped: false, clock });

    // 取消后进入终态，不能再次恢复
    const cancelRes = controlOperationRun(env.db, {
      runId: run.id,
      ownerUserId: env.userId,
      action: 'cancel',
      clock,
    });
    assert.equal(cancelRes.run.status, 'cancelled');
    assert.throws(() =>
      controlOperationRun(env.db, {
        runId: run.id,
        ownerUserId: env.userId,
        action: 'resume',
        clock,
      })
    );

    // 验证 BackgroundRunner 执行与注册机制
    const runner = new OperationBackgroundRunner(env.db, clock);
    runner.registerHandler('wake_tick', async () => ({ status: 'succeeded' }));
    assert.equal(await runner.drainAll(5), 0, '取消后的周期不会执行任何任务');
  } finally {
    env.cleanup();
  }
});

test('A03 / T05 / T15：余额 10 并发预留 7+7 仅一通过、重复结算零重复扣费、价格未知阻断、跨月归属原周期、备份回滚', () => {
  const env = makeTempEnv();
  try {
    const persona = makeVirtualPersona(true);
    // 设定上海时区 2026-12-31 23:55（UTC 2026-12-31T15:55:00Z）
    const clock = createFixedClock('2026-12-31T15:55:00.000Z');
    assert.equal(toLocalDateString(clock.now(), 'Asia/Shanghai'), '2026-12-31');
    assert.equal(toLocalMonthString(clock.now(), 'Asia/Shanghai'), '2026-12');

    const limits = { perPostUnits: 10, dailyUnits: 10, monthlyUnits: 10 };

    // 1. 价格未知直接阻断
    assert.equal(resolveChannelUnitPrice('unknown-channel-xyz', 'image'), null);
    const unknownPriceRes = reserveBudget(env.db, env.billing, {
      ownerUserId: env.userId,
      personaId: persona.id,
      operationKey: 'op-unknown-price',
      estimatedUnits: resolveChannelUnitPrice('unknown-channel-xyz', 'image'),
      timezone: 'Asia/Shanghai',
      limits,
      note: '未知价格通道测试',
      clock,
    });
    assert.equal(unknownPriceRes.ok, false);
    if (!unknownPriceRes.ok) assert.equal(unknownPriceRes.code, 'PRICING_UNKNOWN');

    // 2. T05：余额 10 时连续/并发申请两笔 7 单位，仅一笔通过，余额 3
    const startAccountCredits = env.billing.getOrDefaultUser(env.userId).creditsRemaining;
    const resA = reserveBudget(env.db, env.billing, {
      ownerUserId: env.userId,
      personaId: persona.id,
      operationKey: 'op-shot-A',
      estimatedUnits: 7,
      timezone: 'Asia/Shanghai',
      limits,
      note: '并发预留 A',
      clock,
    });
    const resB = reserveBudget(env.db, env.billing, {
      ownerUserId: env.userId,
      personaId: persona.id,
      operationKey: 'op-shot-B',
      estimatedUnits: 7,
      timezone: 'Asia/Shanghai',
      limits,
      note: '并发预留 B',
      clock,
    });
    assert.equal(resA.ok, true);
    assert.equal(resB.ok, false);

    // 重复调用相同 operationKey 幂等返回首次结果，不重复扣账户积分
    const resADup = reserveBudget(env.db, env.billing, {
      ownerUserId: env.userId,
      personaId: persona.id,
      operationKey: 'op-shot-A',
      estimatedUnits: 7,
      timezone: 'Asia/Shanghai',
      limits,
      note: '并发预留 A 重试',
      clock,
    });
    assert.equal(resADup.ok, true);
    if (resADup.ok) assert.equal(resADup.idempotentHit, true);
    assert.equal(env.billing.getOrDefaultUser(env.userId).creditsRemaining, startAccountCredits - 7);

    // T04 对账冻结状态不释放额度
    const frozen = freezeReservationForReconciliation(env.db, 'op-shot-A', '上游超时待查', clock);
    assert.equal(frozen?.status, 'reconciling');

    // 3. T15：推进 10 分钟跨上海零点进入 2027-01-01，结算旧任务（实际 7 单位）+ 重复结算幂等
    clock.advanceMinutes(10); // 上海 2027-01-01 00:05
    assert.equal(toLocalDateString(clock.now(), 'Asia/Shanghai'), '2027-01-01');
    assert.equal(toLocalMonthString(clock.now(), 'Asia/Shanghai'), '2027-01');

    const settle1 = settleReservation(env.db, env.billing, {
      operationKey: 'op-shot-A',
      actualUnits: 7,
      clock,
    });
    const settle2 = settleReservation(env.db, env.billing, {
      operationKey: 'op-shot-A',
      actualUnits: 7,
      clock,
    });
    assert.equal(settle1.ok, true);
    assert.equal(settle2.ok, true);
    if (settle1.ok && settle2.ok) {
      assert.equal(settle1.alreadySettled, false);
      assert.equal(settle2.alreadySettled, true);
      assert.equal(settle1.reservation.billingPeriodMonth, '2026-12', '费用应归属原预留月份');
    }
    assert.equal(env.billing.getOrDefaultUser(env.userId).creditsRemaining, startAccountCredits - 7);

    // 核对上月余额为 3，新月（2027-01）余额为满额 10
    const decSummary = getBudgetSummary(env.db, env.billing, {
      ownerUserId: env.userId,
      personaId: persona.id,
      timezone: 'Asia/Shanghai',
      limits,
      localDateOverride: '2026-12-31',
      clock,
    });
    assert.equal(decSummary.monthlySettled, 7);
    assert.equal(decSummary.monthlyRemaining, 3);

    const janSummary = getBudgetSummary(env.db, env.billing, {
      ownerUserId: env.userId,
      personaId: persona.id,
      timezone: 'Asia/Shanghai',
      limits,
      clock,
    });
    assert.equal(janSummary.localMonth, '2027-01');
    assert.equal(janSummary.monthlySettled, 0);
    assert.equal(janSummary.monthlyRemaining, 10);

    // 4. 失败释放退费幂等
    const resC = reserveBudget(env.db, env.billing, {
      ownerUserId: env.userId,
      personaId: persona.id,
      operationKey: 'op-shot-C',
      estimatedUnits: 4,
      timezone: 'Asia/Shanghai',
      limits,
      note: '测试退费',
      clock,
    });
    assert.equal(resC.ok, true);
    const rel1 = releaseReservation(env.db, env.billing, 'op-shot-C', '上游明确拒绝', clock);
    const rel2 = releaseReservation(env.db, env.billing, 'op-shot-C', '重复释放', clock);
    assert.equal(rel1.ok && rel1.refundedUnits, 4);
    assert.equal(rel2.ok && rel2.alreadyReleased, true);
    assert.equal(env.billing.getOrDefaultUser(env.userId).creditsRemaining, startAccountCredits - 7);

    // 5. 数据库备份与回滚演练
    const backupFile = path.join(env.dir, 'backup-v1.db');
    env.db.backupTo(backupFile);
    assert.equal(fs.existsSync(backupFile), true);
    const restorePath = path.join(env.dir, 'restored.db');
    restoreOperationDatabaseFromBackup(backupFile, restorePath);
    const restoredDb = createOperationDb(restorePath);
    assert.equal(restoredDb.getSchemaVersion(), env.db.getSchemaVersion());
    restoredDb.close();
  } finally {
    env.cleanup();
  }
});

test('P0 场景写真视觉 QA 误报修复：损坏 JSON / 空对象 / 空 warning 均返回 error，有效缺陷覆盖 pass', () => {
  const ts = '2026-12-20T00:00:00.000Z';

  // 1. 合法 pass
  const ok = parsePhotoShootVisionQaOutput(
    JSON.stringify({ status: 'pass', summary: '自然可信', issues: [] }),
    ts,
    'ip-photo-qa'
  );
  assert.equal(ok.status, 'pass');

  // 2. pass 带缺陷 -> 缺陷优先，判定为 warning
  const passWithIssue = parsePhotoShootVisionQaOutput(
    JSON.stringify({
      status: 'pass',
      summary: '看似正常',
      issues: [{ category: '手部', severity: 'high', description: '右手多出一根手指', fixHint: '修正手指数量' }],
    }),
    ts,
    'ip-photo-qa'
  );
  assert.equal(passWithIssue.status, 'warning');
  assert.equal(passWithIssue.issues.length, 1);

  // 3. 空对象 -> error（绝不误报 pass）
  const emptyObj = parsePhotoShootVisionQaOutput('{}', ts, 'ip-photo-qa');
  assert.equal(emptyObj.status, 'error');

  // 4. 损坏 JSON -> error（绝不误报 pass）
  const broken = parsePhotoShootVisionQaOutput('not valid json {{{', ts, 'ip-photo-qa');
  assert.equal(broken.status, 'error');

  // 5. 空 warning -> error
  const emptyWarn = parsePhotoShootVisionQaOutput(
    JSON.stringify({ status: 'warning', summary: '有点问题', issues: [] }),
    ts,
    'ip-photo-qa'
  );
  assert.equal(emptyWarn.status, 'error');
});
