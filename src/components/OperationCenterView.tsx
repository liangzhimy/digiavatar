import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import type {
  OpAutonomyMode,
  OpBudgetSummary,
  OpCalendarDay,
  OpCostReservationRecord,
  OpJobRecord,
  OpMemoryRecord,
  OpOverviewResponse,
  OpPreviewResult,
  OpProfileRecord,
  OpRunRecord,
  OpWorkListItem,
  PersonaEntity,
} from '../types.js';
import { buildZipArchive, sanitizeArchiveFilename, triggerBlobDownload } from '../utils/zipPackBuilder.js';
import { IconAlert, IconCheck, IconDownload, IconLock, IconPlus, IconSparkles, IconTrash } from './Icons.js';

export type OperationTabId =
  | 'overview'
  | 'wizard'
  | 'life'
  | 'memory'
  | 'calendar'
  | 'review'
  | 'runs'
  | 'budget';

const TAB_ITEMS: Array<{ id: OperationTabId; label: string }> = [
  { id: 'overview', label: '今日概览' },
  { id: 'wizard', label: '运营设置' },
  { id: 'life', label: '生活动态' },
  { id: 'memory', label: '长期记忆' },
  { id: 'calendar', label: '内容日历' },
  { id: 'review', label: '待审核箱' },
  { id: 'runs', label: '任务记录' },
  { id: 'budget', label: '成本预算' },
];

const WEEKDAY_OPTS = [
  { v: 1, label: '周一' },
  { v: 2, label: '周二' },
  { v: 3, label: '周三' },
  { v: 4, label: '周四' },
  { v: 5, label: '周五' },
  { v: 6, label: '周六' },
  { v: 0, label: '周日' },
];

const STATUS_META: Record<
  OpOverviewResponse['operationalStatus'],
  { label: string; tone: string }
> = {
  unconfigured: { label: '未开启自主运营', tone: 'muted' },
  running: { label: '自主运行中', tone: 'sage' },
  rest: { label: '今日休息', tone: 'calm' },
  low_budget: { label: '预算偏低', tone: 'amber' },
  failed: { label: '存在异常待处理', tone: 'crimson' },
  paused: { label: '已暂停', tone: 'amber' },
};

const MEMORY_KIND_LABELS: Record<OpMemoryRecord['kind'], string> = {
  identity: '身份设定',
  experience: '生活经历',
  relationship: '人际关系',
  item: '物品记录',
  place: '常去地点',
  operation: '运营观察',
  unfinished_promise: '未完成目标',
  user_intervention: '人工干预',
};

const FACT_CLASS_LABELS: Record<OpMemoryRecord['factClass'], string> = {
  locked_setting: '锁定人设',
  fictional_story: '虚构故事',
  verified_fact: '已核实资料',
  operation_observation: '运营观察',
};

interface OperationCenterViewProps {
  persona: PersonaEntity;
  onNotify: (msg: string) => void;
  onNavigateWorkshop?: (mode: 'persona' | 'photo-shoot' | 'post-studio') => void;
}

export const OperationCenterView: React.FC<OperationCenterViewProps> = ({
  persona,
  onNotify,
  onNavigateWorkshop,
}) => {
  const [activeTab, setActiveTab] = useState<OperationTabId>('overview');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [overview, setOverview] = useState<OpOverviewResponse | null>(null);
  const [profileDraft, setProfileDraft] = useState<OpProfileRecord | null>(null);
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [preview, setPreview] = useState<OpPreviewResult | null>(null);

  const [calendarDays, setCalendarDays] = useState<OpCalendarDay[]>([]);
  const [memories, setMemories] = useState<OpMemoryRecord[]>([]);
  const [memoryKindFilter, setMemoryKindFilter] = useState<string>('');
  const [memorySearch, setMemorySearch] = useState('');
  const [newMemTitle, setNewMemTitle] = useState('');
  const [newMemContent, setNewMemContent] = useState('');
  const [newMemKind, setNewMemKind] = useState<OpMemoryRecord['kind']>('experience');

  const [works, setWorks] = useState<OpWorkListItem[]>([]);
  const [activeWorkId, setActiveWorkId] = useState<string>('');
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editDisclosure, setEditDisclosure] = useState('');

  const [runs, setRuns] = useState<OpRunRecord[]>([]);
  const [jobs, setJobs] = useState<OpJobRecord[]>([]);
  const [reportData, setReportData] = useState<Record<string, unknown> | null>(null);

  const [budgetSummary, setBudgetSummary] = useState<OpBudgetSummary | null>(null);
  const [reservations, setReservations] = useState<OpCostReservationRecord[]>([]);

  const [newEventDate, setNewEventDate] = useState('');
  const [newEventTitle, setNewEventTitle] = useState('');
  const [newEventLocation, setNewEventLocation] = useState('');
  const [newEventStart, setNewEventStart] = useState('14:00');
  const [newEventEnd, setNewEventEnd] = useState('16:00');

  const [busyAction, setBusyAction] = useState<string | null>(null);

  // 防止切换数字人后迟到请求覆盖当前角色视图（T02 / A11）
  const requestSeqRef = useRef(0);
  const currentPersonaIdRef = useRef(persona.id);
  currentPersonaIdRef.current = persona.id;

  const loadAllForPersona = useCallback(
    async (targetPersonaId: string) => {
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setErrorMsg(null);
      try {
        const [ov, cal, mems, wks, rns, jbs, bdg] = await Promise.all([
          api.getOperationOverview(targetPersonaId),
          api.getOperationCalendar(targetPersonaId),
          api.listOperationMemories(targetPersonaId),
          api.listOperationWorks(targetPersonaId),
          api.listOperationRuns(targetPersonaId),
          api.listOperationJobs(targetPersonaId),
          api.getOperationBudget(targetPersonaId),
        ]);
        if (seq !== requestSeqRef.current || currentPersonaIdRef.current !== targetPersonaId) {
          return;
        }
        setOverview(ov);
        setProfileDraft(ov.profile);
        setCalendarDays(cal.days);
        setMemories(mems.memories);
        setWorks(wks.works);
        setRuns(rns.runs);
        setJobs(jbs.jobs);
        setBudgetSummary(bdg.summary);
        setReservations(bdg.reservations);
        setNewEventDate(ov.localDate);
        if (wks.works.length > 0) {
          const first = wks.works[0]!;
          setActiveWorkId((prev) => (wks.works.some((w) => w.work.id === prev) ? prev : first.work.id));
        } else {
          setActiveWorkId('');
        }
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : '加载自主运营数据失败');
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    []
  );

  // 切换角色时立刻清空旧角色视图并重新加载（T02）
  useEffect(() => {
    setOverview(null);
    setProfileDraft(null);
    setPreview(null);
    setCalendarDays([]);
    setMemories([]);
    setWorks([]);
    setActiveWorkId('');
    setRuns([]);
    setJobs([]);
    setReportData(null);
    setBudgetSummary(null);
    setReservations([]);
    void loadAllForPersona(persona.id);
  }, [persona.id, loadAllForPersona]);

  const selectedWorkItem = works.find((w) => w.work.id === activeWorkId) || works[0] || null;

  useEffect(() => {
    const snap = selectedWorkItem?.latestRevisionData?.snapshot;
    if (!snap) return;
    setEditTitle(snap.title);
    setEditBody(snap.body);
    setEditTags(snap.hashtags.join(', '));
    setEditDisclosure(snap.disclosureText);
  }, [selectedWorkItem?.work.id, selectedWorkItem?.work.latestRevision]);

  const handleSaveProfile = async (goToStep?: 1 | 2 | 3) => {
    if (!profileDraft) return;
    setBusyAction('save-profile');
    try {
      const res = await api.saveOperationProfile(persona.id, {
        expectedRevision: profileDraft.revision > 0 ? profileDraft.revision : undefined,
        autonomyMode: profileDraft.autonomyMode,
        timezone: profileDraft.timezone,
        wakeTimeLocal: profileDraft.wakeTimeLocal,
        postsPerWeek: profileDraft.postsPerWeek,
        maxPostsPerDay: profileDraft.maxPostsPerDay,
        restWeekdays: profileDraft.restWeekdays,
        budget: profileDraft.budget,
        allowAutoReshoot: profileDraft.allowAutoReshoot,
        maxReshootPerShot: profileDraft.maxReshootPerShot,
        primaryPlatformId: profileDraft.primaryPlatformId,
        personaExtension: profileDraft.personaExtension,
        lockedFields: profileDraft.lockedFields,
      });
      setProfileDraft(res.profile);
      onNotify(`自主运营配置已保存（v${res.profile.revision}）`);
      if (goToStep === 3) {
        const prevRes = await api.previewOperationWeek(persona.id, {
          profileRevision: res.profile.revision,
        });
        setPreview(prevRes.preview);
        setWizardStep(3);
      } else if (goToStep) {
        setWizardStep(goToStep);
      }
      await loadAllForPersona(persona.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存配置失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePreviewOnly = async () => {
    if (!profileDraft) return;
    setBusyAction('preview');
    try {
      const res = await api.previewOperationWeek(persona.id, { draftProfile: profileDraft });
      setPreview(res.preview);
      setWizardStep(3);
      onNotify('已生成七天规则预览（零付费调用）');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '生成预览失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStartRun = async () => {
    if (!profileDraft) return;
    setBusyAction('start-run');
    try {
      const saved = await api.saveOperationProfile(persona.id, {
        expectedRevision: profileDraft.revision > 0 ? profileDraft.revision : undefined,
        autonomyMode: profileDraft.autonomyMode,
        timezone: profileDraft.timezone,
        wakeTimeLocal: profileDraft.wakeTimeLocal,
        postsPerWeek: profileDraft.postsPerWeek,
        maxPostsPerDay: profileDraft.maxPostsPerDay,
        restWeekdays: profileDraft.restWeekdays,
        budget: profileDraft.budget,
        allowAutoReshoot: profileDraft.allowAutoReshoot,
        maxReshootPerShot: profileDraft.maxReshootPerShot,
        primaryPlatformId: profileDraft.primaryPlatformId,
        personaExtension: profileDraft.personaExtension,
        lockedFields: profileDraft.lockedFields,
      });
      const res = await api.startOperationRun(persona.id, {
        profileRevision: saved.profile.revision,
        durationDays: 7,
      });
      onNotify(res.alreadyRunning ? '当前已有进行中的自主运营周期' : '已开启 7 天 AI 自主运营周期');
      setActiveTab('overview');
      await loadAllForPersona(persona.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '启动失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRunControl = async (runId: string, action: 'pause' | 'resume' | 'cancel') => {
    setBusyAction(`run-${action}`);
    try {
      await api.controlOperationRun(persona.id, runId, action);
      onNotify(
        action === 'pause' ? '已暂停自主运营' : action === 'resume' ? '已恢复自主运营' : '已取消本次运行周期'
      );
      await loadAllForPersona(persona.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '周期控制失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGlobalEmergencyToggle = async () => {
    const nextStopped = !overview?.globalStop.emergencyStop;
    setBusyAction('global-stop');
    try {
      await api.setGlobalEmergencyStop(
        nextStopped,
        nextStopped ? '用户一键触发全局紧急停止' : undefined
      );
      onNotify(nextStopped ? '已开启全局紧急停止，全部自主付费任务已拦截' : '已解除全局紧急停止');
      await loadAllForPersona(persona.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '切换紧急开关失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateSevenDayLife = async () => {
    setBusyAction('gen-life');
    try {
      const res = await api.generateOperationSchedule(persona.id, overview?.localDate);
      onNotify(`AI 已规划七天生活主线「${res.arcTitle}」`);
      await loadAllForPersona(persona.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '生成七天计划失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddEvent = async () => {
    if (!newEventTitle.trim() || !newEventDate) {
      onNotify('请填写事件标题与日期');
      return;
    }
    setBusyAction('add-event');
    try {
      await api.createOperationEvent(persona.id, {
        localDate: newEventDate,
        startTime: newEventStart,
        endTime: newEventEnd,
        title: newEventTitle.trim(),
        location: newEventLocation.trim() || '居家画室',
        actionSummary: newEventTitle.trim(),
        isLocked: true,
      });
      setNewEventTitle('');
      setNewEventLocation('');
      onNotify('已添加锁定生活事件');
      await loadAllForPersona(persona.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '添加事件失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleEventAction = async (eventId: string, action: 'lock' | 'unlock' | 'cancel' | 'complete') => {
    setBusyAction(`ev-${eventId}`);
    try {
      const res = await api.patchOperationEvent(persona.id, eventId, { action });
      onNotify(res.replanReason ? `已更新并局部重排：${res.replanReason}` : '已更新生活事件');
      await loadAllForPersona(persona.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新事件失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddMemory = async () => {
    if (!newMemTitle.trim() || !newMemContent.trim()) {
      onNotify('请填写记忆标题与内容');
      return;
    }
    setBusyAction('add-mem');
    try {
      await api.createOperationMemory(persona.id, {
        kind: newMemKind,
        factClass: newMemKind === 'identity' ? 'locked_setting' : 'fictional_story',
        title: newMemTitle.trim(),
        content: newMemContent.trim(),
        isLocked: newMemKind === 'identity',
      });
      setNewMemTitle('');
      setNewMemContent('');
      onNotify('长期记忆已写入');
      await loadAllForPersona(persona.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '写入记忆失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveWorkEdit = async () => {
    if (!selectedWorkItem) return;
    setBusyAction('save-work');
    try {
      const res = await api.updateOperationWork(persona.id, selectedWorkItem.work.id, {
        title: editTitle,
        body: editBody,
        hashtags: editTags
          .split(/[,，\s#]+/)
          .map((x) => x.trim())
          .filter(Boolean),
        disclosureText: editDisclosure,
        changeNote: '人工审核台修订文案与标识',
      });
      onNotify(
        res.approvalRevoked
          ? `已保存为 v${res.revision.revision}（原批准已撤销，请重新审核批准）`
          : `已保存为新版本 v${res.revision.revision}`
      );
      await loadAllForPersona(persona.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存作品失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReviewDecision = async (
    decision: 'approve' | 'reject_shot' | 'discard',
    targetShotId?: string
  ) => {
    if (!selectedWorkItem) return;
    setBusyAction(`rev-${decision}`);
    try {
      await api.reviewOperationWork(persona.id, selectedWorkItem.work.id, {
        revision: selectedWorkItem.work.latestRevision,
        decision,
        targetShotId,
        reason:
          decision === 'approve'
            ? '审核通过，允许导出'
            : decision === 'reject_shot'
              ? '单镜质量需优化，退回重拍'
              : '人工放弃该稿件',
      });
      onNotify(
        decision === 'approve'
          ? `已批准 v${selectedWorkItem.work.latestRevision}`
          : decision === 'reject_shot'
            ? '已重拍指定单镜并生成新版本'
            : '已放弃该稿件'
      );
      await loadAllForPersona(persona.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '提交审核失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportWorkZip = async () => {
    if (!selectedWorkItem) return;
    setBusyAction('export-work');
    try {
      const { manifest } = await api.exportOperationWork(
        persona.id,
        selectedWorkItem.work.id,
        selectedWorkItem.work.approvedRevision ?? undefined
      );
      const enc = new TextEncoder();
      const entries: Array<{ name: string; data: Uint8Array }> = [
        { name: '00_发布文案与标识.txt', data: enc.encode(manifest.copyText) },
        { name: 'manifest.json', data: enc.encode(JSON.stringify(manifest, null, 2)) },
      ];
      for (const file of manifest.files) {
        if (!file.imageUrl) continue;
        try {
          const resp = await fetch(file.imageUrl);
          if (resp.ok) {
            entries.push({ name: file.filename, data: new Uint8Array(await resp.arrayBuffer()) });
          }
        } catch {
          // keep manifest even if mock URL cannot fetch binary
        }
      }
      const zipBytes = buildZipArchive(entries);
      const blob = new Blob([zipBytes as unknown as BlobPart], { type: 'application/zip' });
      triggerBlobDownload(
        blob,
        `${sanitizeArchiveFilename(manifest.title || manifest.workId)}_v${manifest.revision}.zip`
      );
      onNotify(`已校验 v${manifest.revision} 并导出 ZIP 素材包（请由真人审核发布）`);
      await loadAllForPersona(persona.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导出失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleLoadReport = async (runId: string) => {
    setBusyAction(`report-${runId}`);
    try {
      const res = await api.getOperationRunReport(persona.id, runId);
      setReportData(res.report);
      onNotify('已加载脱敏七天运行报告');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '加载报告失败');
    } finally {
      setBusyAction(null);
    }
  };

  const filteredMemories = memories.filter((m) => {
    if (memoryKindFilter && m.kind !== memoryKindFilter) return false;
    const q = memorySearch.trim().toLowerCase();
    if (!q) return true;
    return `${m.title} ${m.content} ${m.items.join(' ')} ${m.places.join(' ')}`.toLowerCase().includes(q);
  });

  const statusInfo = STATUS_META[overview?.operationalStatus || 'unconfigured'];

  return (
    <section className="op-center" data-testid="operation-center">
      {/* 顶部角色状态条 + 全局应急开关 + 子页面导航 */}
      <div className="op-header-bar">
        <div className="op-header-left">
          <span className={`op-status-pill ${statusInfo.tone}`}>{statusInfo.label}</span>
          {overview?.todayState && (
            <span className="op-mood-pill">
              心情：{overview.todayState.mood} · 精力 {overview.todayState.energy}% · {overview.todayState.weather}
            </span>
          )}
          {overview?.budget && (
            <span className="op-budget-pill">
              本月剩余 {overview.budget.monthlyRemaining}/{overview.budget.limits.monthlyUnits || 0}
            </span>
          )}
        </div>
        <div className="op-header-actions">
          {overview?.activeRun && overview.activeRun.status === 'running' && (
            <button
              type="button"
              className="btn-flat subtle"
              disabled={busyAction !== null}
              onClick={() => handleRunControl(overview.activeRun!.id, 'pause')}
            >
              暂停自主运营
            </button>
          )}
          {overview?.activeRun &&
            (overview.activeRun.status === 'paused' || overview.activeRun.status === 'pausing') && (
              <button
                type="button"
                className="btn-flat primary"
                disabled={busyAction !== null}
                onClick={() => handleRunControl(overview.activeRun!.id, 'resume')}
              >
                恢复自主运营
              </button>
            )}
          <button
            type="button"
            className={`btn-flat ${overview?.globalStop.emergencyStop ? 'danger-solid' : 'subtle'}`}
            disabled={busyAction !== null}
            onClick={handleGlobalEmergencyToggle}
          >
            {overview?.globalStop.emergencyStop ? '已全局急停（点击解除）' : '全局紧急停止'}
          </button>
        </div>
      </div>

      <nav className="op-subtabs" aria-label="自主运营视图切换">
        {TAB_ITEMS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className={`op-subtab ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
            {tab.id === 'review' && (overview?.pendingReviewCount || 0) > 0 && (
              <span className="op-tab-badge">{overview?.pendingReviewCount}</span>
            )}
          </button>
        ))}
      </nav>

      {errorMsg && (
        <div className="op-alert-banner error">
          <IconAlert size={14} />
          <span>{errorMsg}</span>
          <button type="button" className="btn-flat subtle" onClick={() => loadAllForPersona(persona.id)}>
            重试加载
          </button>
        </div>
      )}

      {loading && !overview ? (
        <div className="op-loading-box">正在读取「{persona.name}」的自主运营档案与日程…</div>
      ) : null}

      {/* ==================== 1. 今日概览 ==================== */}
      {!loading && overview && activeTab === 'overview' && (
        <div className="op-panel-grid">
          {overview.alerts.map((al, i) => (
            <div key={i} className={`op-alert-banner ${al.level}`}>
              <IconAlert size={14} />
              <div>
                <strong>{al.message}</strong>
                <div className="op-muted">{al.action}</div>
              </div>
            </div>
          ))}

          {!overview.configured || !overview.activeRun ? (
            <div className="op-hero-onboarding">
              <div>
                <h3>让「{persona.name}」开始拥有持续自主生活</h3>
                <p>
                  设定好城市、性格、阶段目标、创作节奏与预算上限后，她将在后台按日推进虚拟生活、发现选题、自主拍摄混合相册并送入待审核箱，全程零自动公开发布。
                </p>
                {!overview.validation.valid && (
                  <ul className="op-missing-list">
                    {overview.validation.missingFields.map((m) => (
                      <li key={m.field}>
                        <strong>{m.message}</strong> — {m.remediation}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="op-onboarding-btns">
                <button
                  type="button"
                  className="btn-flat primary"
                  onClick={() => {
                    setWizardStep(1);
                    setActiveTab('wizard');
                  }}
                >
                  <IconSparkles size={14} /> 进入 3 步开启向导
                </button>
                {onNavigateWorkshop && (
                  <button
                    type="button"
                    className="btn-flat subtle"
                    onClick={() => onNavigateWorkshop('persona')}
                  >
                    <IconLock size={14} /> 检查锁脸母版
                  </button>
                )}
              </div>
            </div>
          ) : null}

          <div className="op-kpi-row">
            <div className="op-kpi-card">
              <span className="op-kpi-label">今日状态（{overview.localDate}）</span>
              <strong className="op-kpi-value">
                {overview.todayState?.mood || (overview.operationalStatus === 'running' ? '等待首日唤醒' : '尚未规划')}
              </strong>
              <span className="op-kpi-sub">
                {overview.todayState?.statusSummary || overview.profile.personaExtension.currentGoal || '尚未设定阶段目标'}
              </span>
            </div>
            <div className="op-kpi-card">
              <span className="op-kpi-label">待审核作品</span>
              <strong className="op-kpi-value">{overview.pendingReviewCount} 篇</strong>
              <span className="op-kpi-sub">累计生成 {overview.totalWorksCount} 篇 · 0 篇自动外发</span>
            </div>
            <div className="op-kpi-card">
              <span className="op-kpi-label">本月可用预算</span>
              <strong className="op-kpi-value">
                {overview.budget.monthlyRemaining} / {overview.budget.limits.monthlyUnits}
              </strong>
              <span className="op-kpi-sub">
                今日剩 {overview.budget.dailyRemaining} · 账户余额 {overview.budget.accountCreditsRemaining}
              </span>
            </div>
            <div className="op-kpi-card">
              <span className="op-kpi-label">下一次后台任务</span>
              <strong className="op-kpi-value">
                {overview.activeRun?.nextRunAt
                  ? new Date(overview.activeRun.nextRunAt).toLocaleString()
                  : overview.activeRun?.status === 'paused'
                    ? '已暂停'
                    : '未排期'}
              </strong>
              <span className="op-kpi-sub">
                {overview.activeRun
                  ? `周期 ${overview.activeRun.startLocalDate} ~ ${overview.activeRun.endLocalDate}`
                  : '完成向导后启动'}
              </span>
            </div>
          </div>

          <div className="op-two-col">
            <div className="op-card">
              <div className="op-card-head">
                <h4>今天正在做什么</h4>
                <button type="button" className="btn-flat subtle" onClick={() => setActiveTab('life')}>
                  查看完整生活线
                </button>
              </div>
              {overview.todayEvents.length === 0 ? (
                <div className="op-empty-inline">
                  今日尚无生活安排。
                  <button
                    type="button"
                    className="btn-flat subtle"
                    disabled={busyAction !== null}
                    onClick={handleGenerateSevenDayLife}
                  >
                    AI 生成本周生活计划
                  </button>
                </div>
              ) : (
                <ul className="op-timeline-list">
                  {overview.todayEvents.map((ev) => (
                    <li key={ev.id} className="op-timeline-item">
                      <span className="op-time-tag">
                        {ev.startTime}-{ev.endTime}
                      </span>
                      <div>
                        <strong>{ev.title}</strong>
                        <span className="op-chip-mini">{ev.location}</span>
                        {ev.isLocked && <span className="op-chip-mini locked">锁定</span>}
                        <p className="op-muted">{ev.actionSummary}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="op-card">
              <div className="op-card-head">
                <h4>本周内容日历</h4>
                <button type="button" className="btn-flat subtle" onClick={() => setActiveTab('calendar')}>
                  展开日历
                </button>
              </div>
              <div className="op-mini-week">
                {overview.weekCalendar.map((day) => (
                  <div key={day.localDate} className="op-mini-day">
                    <div className="op-mini-day-head">
                      <strong>{day.localDate.slice(5)}</strong>
                      {day.dailyState?.isRestDay ? (
                        <span className="op-chip-mini">休息</span>
                      ) : day.contentPlans.some((p) => p.status === 'selected' || p.status === 'produced') ? (
                        <span className="op-chip-mini sage">创作日</span>
                      ) : null}
                    </div>
                    <div className="op-muted">
                      {day.events[0]?.title || day.dailyState?.statusSummary || '待规划'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="op-card">
            <div className="op-card-head">
              <h4>近期 AI 运营动态与待审核作品</h4>
              <button type="button" className="btn-flat subtle" onClick={() => setActiveTab('review')}>
                打开待审核箱
              </button>
            </div>
            {overview.recentWorks.length === 0 ? (
              <div className="op-empty-inline">暂无已生成的自主作品，开启运行后将自动汇入待审核箱。</div>
            ) : (
              <div className="op-work-strip">
                {overview.recentWorks.map((item) => (
                  <button
                    key={item.work.id}
                    type="button"
                    className="op-work-mini-card"
                    onClick={() => {
                      setActiveWorkId(item.work.id);
                      setActiveTab('review');
                    }}
                  >
                    {item.latestRevisionData?.snapshot.slides[0]?.imageUrl && (
                      <img src={item.latestRevisionData.snapshot.slides[0].imageUrl} alt="" />
                    )}
                    <div className="op-work-mini-meta">
                      <span className="op-chip-mini">{item.work.status}</span>
                      <strong>{item.latestRevisionData?.snapshot.title || item.work.id}</strong>
                      <span className="op-muted">{item.work.localDate} · v{item.work.latestRevision}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== 2. 自主运营 3 步设置向导 ==================== */}
      {!loading && profileDraft && activeTab === 'wizard' && (
        <div className="op-card">
          <div className="op-wizard-steps">
            <button type="button" className={wizardStep === 1 ? 'active' : ''} onClick={() => setWizardStep(1)}>
              1. 人物生活与锁定项
            </button>
            <button type="button" className={wizardStep === 2 ? 'active' : ''} onClick={() => setWizardStep(2)}>
              2. 频率、自由度与预算
            </button>
            <button type="button" className={wizardStep === 3 ? 'active' : ''} onClick={handlePreviewOnly}>
              3. 七天预览与确认开启
            </button>
          </div>

          {wizardStep === 1 && (
            <div className="op-form-grid">
              <label>
                <span>所在城市</span>
                <input
                  value={profileDraft.personaExtension.city}
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      personaExtension: { ...profileDraft.personaExtension, city: e.target.value },
                    })
                  }
                  placeholder="例如：上海"
                />
              </label>
              <label>
                <span>职业身份（锁定项）</span>
                <input
                  value={profileDraft.personaExtension.occupation}
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      personaExtension: { ...profileDraft.personaExtension, occupation: e.target.value },
                    })
                  }
                  placeholder="例如：独立插画师"
                />
              </label>
              <label className="full">
                <span>当前阶段目标（必填，驱动七天主线）</span>
                <input
                  value={profileDraft.personaExtension.currentGoal}
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      personaExtension: { ...profileDraft.personaExtension, currentGoal: e.target.value },
                    })
                  }
                  placeholder="例如：准备冬季个人插画展并制作三张配色明信片"
                />
              </label>
              <label className="full">
                <span>性格底色与表达方式</span>
                <textarea
                  rows={2}
                  value={profileDraft.personaExtension.personality}
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      personaExtension: { ...profileDraft.personaExtension, personality: e.target.value },
                    })
                  }
                  placeholder="例如：温和细腻、偶尔拖延，喜欢在街角观察颜色和光影"
                />
              </label>
              <label>
                <span>兴趣爱好（逗号分隔）</span>
                <input
                  value={profileDraft.personaExtension.hobbies.join(', ')}
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      personaExtension: {
                        ...profileDraft.personaExtension,
                        hobbies: e.target.value.split(/[,，]/).map((x) => x.trim()).filter(Boolean),
                      },
                    })
                  }
                  placeholder="逛花市, 水彩速写, 旧书店淘画册"
                />
              </label>
              <label>
                <span>伴侣 / 宠物 / 常驻关系</span>
                <input
                  value={profileDraft.personaExtension.companionSummary || ''}
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      personaExtension: { ...profileDraft.personaExtension, companionSummary: e.target.value },
                    })
                  }
                  placeholder="例如：橘猫年糕、朋友阿梨"
                />
              </label>
              <label className="full">
                <span>虚拟角色与 AI 创作显式标识（必填）</span>
                <input
                  value={profileDraft.personaExtension.disclosureText}
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      personaExtension: { ...profileDraft.personaExtension, disclosureText: e.target.value },
                    })
                  }
                />
              </label>
              <div className="op-form-actions full">
                <button
                  type="button"
                  className="btn-flat primary"
                  disabled={busyAction !== null}
                  onClick={() => handleSaveProfile(2)}
                >
                  保存并进入第 2 步
                </button>
              </div>
            </div>
          )}

          {wizardStep === 2 && (
            <div className="op-form-grid">
              <label>
                <span>自主程度</span>
                <select
                  value={profileDraft.autonomyMode}
                  onChange={(e) =>
                    setProfileDraft({ ...profileDraft, autonomyMode: e.target.value as OpAutonomyMode })
                  }
                >
                  <option value="strict_plan">严格按计划（仅做必要调整）</option>
                  <option value="flexible_daily">允许替换日常活动（推荐）</option>
                  <option value="explore_interests">允许主动探索新兴趣与场景</option>
                </select>
              </label>
              <label>
                <span>时区</span>
                <input
                  value={profileDraft.timezone}
                  onChange={(e) => setProfileDraft({ ...profileDraft, timezone: e.target.value })}
                />
              </label>
              <label>
                <span>每周创作篇数（1~7）</span>
                <input
                  type="number"
                  min={1}
                  max={7}
                  value={profileDraft.postsPerWeek}
                  onChange={(e) =>
                    setProfileDraft({ ...profileDraft, postsPerWeek: Number(e.target.value) || 3 })
                  }
                />
              </label>
              <label>
                <span>每日唤醒时间</span>
                <input
                  value={profileDraft.wakeTimeLocal}
                  onChange={(e) => setProfileDraft({ ...profileDraft, wakeTimeLocal: e.target.value })}
                  placeholder="09:00"
                />
              </label>
              <div className="full">
                <span className="op-field-label">锁定休息日（休息日仅记录状态，零生图）</span>
                <div className="op-weekday-row">
                  {WEEKDAY_OPTS.map((w) => {
                    const checked = profileDraft.restWeekdays.includes(w.v);
                    return (
                      <button
                        key={w.v}
                        type="button"
                        className={`op-weekday-chip ${checked ? 'active' : ''}`}
                        onClick={() => {
                          const next = checked
                            ? profileDraft.restWeekdays.filter((x) => x !== w.v)
                            : [...profileDraft.restWeekdays, w.v];
                          setProfileDraft({ ...profileDraft, restWeekdays: next });
                        }}
                      >
                        {w.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label>
                <span>单篇预算上限（必填 &gt; 0）</span>
                <input
                  type="number"
                  min={1}
                  value={profileDraft.budget.perPostUnits}
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      budget: { ...profileDraft.budget, perPostUnits: Number(e.target.value) || 0 },
                    })
                  }
                />
              </label>
              <label>
                <span>每日预算上限（必填 &gt; 0）</span>
                <input
                  type="number"
                  min={1}
                  value={profileDraft.budget.dailyUnits}
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      budget: { ...profileDraft.budget, dailyUnits: Number(e.target.value) || 0 },
                    })
                  }
                />
              </label>
              <label>
                <span>每月预算上限（必填 &gt; 0）</span>
                <input
                  type="number"
                  min={1}
                  value={profileDraft.budget.monthlyUnits}
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      budget: { ...profileDraft.budget, monthlyUnits: Number(e.target.value) || 0 },
                    })
                  }
                />
              </label>

              <div className="full">
                <button
                  type="button"
                  className="btn-flat subtle"
                  onClick={() => setShowAdvanced((v) => !v)}
                >
                  {showAdvanced ? '收起高级设置' : '展开高级设置（局部补拍与禁区）'}
                </button>
              </div>

              {showAdvanced && (
                <>
                  <label className="op-checkbox-row full">
                    <input
                      type="checkbox"
                      checked={profileDraft.allowAutoReshoot}
                      onChange={(e) =>
                        setProfileDraft({ ...profileDraft, allowAutoReshoot: e.target.checked })
                      }
                    />
                    <span>允许在预算充足时自动局部补拍缺失必需镜头（每镜严格上限 1 次，默认关闭）</span>
                  </label>
                  <label className="full">
                    <span>禁区话题（逗号分隔）</span>
                    <input
                      value={profileDraft.personaExtension.tabooZones.join(', ')}
                      onChange={(e) =>
                        setProfileDraft({
                          ...profileDraft,
                          personaExtension: {
                            ...profileDraft.personaExtension,
                            tabooZones: e.target.value.split(/[,，]/).map((x) => x.trim()).filter(Boolean),
                          },
                        })
                      }
                      placeholder="虚假探店, 功效承诺"
                    />
                  </label>
                </>
              )}

              <div className="op-form-actions full">
                <button type="button" className="btn-flat subtle" onClick={() => setWizardStep(1)}>
                  上一步
                </button>
                <button
                  type="button"
                  className="btn-flat primary"
                  disabled={busyAction !== null}
                  onClick={() => handleSaveProfile(3)}
                >
                  保存并预览下一周（0 费用）
                </button>
              </div>
            </div>
          )}

          {wizardStep === 3 && (
            <div className="op-preview-step">
              {overview && !overview.validation.valid && (
                <div className="op-alert-banner warning">
                  <IconAlert size={14} />
                  <div>
                    <strong>尚未满足启动条件，请先补齐：</strong>
                    {overview.validation.missingFields.map((m) => (
                      <div key={m.field}>• {m.message}</div>
                    ))}
                  </div>
                </div>
              )}
              {preview && (
                <>
                  <div className="op-preview-summary">
                    <span>计划创作 {preview.plannedPostCount} 篇</span>
                    <span>
                      周估算额度：{preview.estimatedWeeklyMinUnits} ~ {preview.estimatedWeeklyMaxUnits} 单位
                    </span>
                    <span>时区：{preview.timezone}</span>
                  </div>
                  <div className="op-preview-list">
                    {preview.days.map((d) => (
                      <div key={d.localDate} className={`op-preview-day ${d.isRestDay ? 'rest' : ''}`}>
                        <strong>
                          {d.localDate}（{d.weekdayLabel}）
                        </strong>
                        <span>{d.summary}</span>
                        <span className="op-muted">
                          {d.plannedCreation ? `估算 ${d.estimatedMinUnits}~${d.estimatedMaxUnits}` : '0 费用'}
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
              <div className="op-form-actions">
                <button type="button" className="btn-flat subtle" onClick={() => setWizardStep(2)}>
                  返回修改
                </button>
                <button
                  type="button"
                  className="btn-flat primary"
                  disabled={busyAction !== null}
                  onClick={handleStartRun}
                >
                  <IconCheck size={14} /> 确认并启动 7 天自主运营
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== 3. 数字人生活动态 ==================== */}
      {!loading && activeTab === 'life' && (
        <div className="op-panel-grid">
          <div className="op-card">
            <div className="op-card-head">
              <h4>添加锁定生活事件 / 触发七天 AI 规划</h4>
              <button
                type="button"
                className="btn-flat primary"
                disabled={busyAction !== null}
                onClick={handleGenerateSevenDayLife}
              >
                <IconSparkles size={14} /> AI 规划七天滚动日程
              </button>
            </div>
            <div className="op-inline-form">
              <input type="date" value={newEventDate} onChange={(e) => setNewEventDate(e.target.value)} />
              <input value={newEventStart} onChange={(e) => setNewEventStart(e.target.value)} style={{ width: 72 }} />
              <input value={newEventEnd} onChange={(e) => setNewEventEnd(e.target.value)} style={{ width: 72 }} />
              <input
                value={newEventTitle}
                onChange={(e) => setNewEventTitle(e.target.value)}
                placeholder="事件名称（如：逛复兴路花市找配色）"
              />
              <input
                value={newEventLocation}
                onChange={(e) => setNewEventLocation(e.target.value)}
                placeholder="地点"
              />
              <button type="button" className="btn-flat subtle" disabled={busyAction !== null} onClick={handleAddEvent}>
                <IconPlus size={14} /> 添加
              </button>
            </div>
          </div>

          {calendarDays.map((day) => (
            <div key={day.localDate} className="op-card">
              <div className="op-card-head">
                <div>
                  <strong>{day.localDate}</strong>
                  {day.dailyState && (
                    <span className="op-muted" style={{ marginLeft: 8 }}>
                      心情：{day.dailyState.mood} · 精力 {day.dailyState.energy}% · {day.dailyState.weather}
                    </span>
                  )}
                </div>
                {day.dailyState?.isRestDay && <span className="op-chip-mini">休息日</span>}
              </div>
              {day.events.length === 0 ? (
                <div className="op-muted">当日暂无安排</div>
              ) : (
                <ul className="op-timeline-list">
                  {day.events.map((ev) => (
                    <li key={ev.id} className={`op-timeline-item ${ev.state === 'cancelled' ? 'cancelled' : ''}`}>
                      <span className="op-time-tag">
                        {ev.startTime}-{ev.endTime}
                      </span>
                      <div style={{ flex: 1 }}>
                        <strong>{ev.title}</strong>
                        <span className="op-chip-mini">{ev.location}</span>
                        <span className="op-chip-mini">{ev.state}</span>
                        {ev.isLocked && <span className="op-chip-mini locked">已锁定</span>}
                        <p className="op-muted">{ev.actionSummary}</p>
                      </div>
                      {ev.state !== 'cancelled' && (
                        <div className="op-row-actions">
                          <button
                            type="button"
                            className="btn-flat subtle"
                            onClick={() => handleEventAction(ev.id, ev.isLocked ? 'unlock' : 'lock')}
                          >
                            {ev.isLocked ? '解锁' : '锁定'}
                          </button>
                          {ev.state === 'planned' && (
                            <button
                              type="button"
                              className="btn-flat subtle"
                              onClick={() => handleEventAction(ev.id, 'complete')}
                            >
                              标记完成
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-flat subtle"
                            onClick={() => handleEventAction(ev.id, 'cancel')}
                          >
                            取消并局部重排
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}

      {/* ==================== 4. 长期记忆管理 ==================== */}
      {!loading && activeTab === 'memory' && (
        <div className="op-panel-grid">
          <div className="op-card">
            <h4>写入或检索「{persona.name}」的长期记忆（严格按角色隔离）</h4>
            <div className="op-inline-form">
              <select
                value={newMemKind}
                onChange={(e) => setNewMemKind(e.target.value as OpMemoryRecord['kind'])}
              >
                {Object.entries(MEMORY_KIND_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
              <input
                value={newMemTitle}
                onChange={(e) => setNewMemTitle(e.target.value)}
                placeholder="记忆标题（如：橘猫年糕）"
              />
              <input
                value={newMemContent}
                onChange={(e) => setNewMemContent(e.target.value)}
                placeholder="详细记忆内容"
              />
              <button type="button" className="btn-flat primary" disabled={busyAction !== null} onClick={handleAddMemory}>
                <IconPlus size={14} /> 写入记忆
              </button>
            </div>
            <div className="op-inline-form" style={{ marginTop: 10 }}>
              <input
                value={memorySearch}
                onChange={(e) => setMemorySearch(e.target.value)}
                placeholder="搜索记忆关键词、物品、地点…"
              />
              <select value={memoryKindFilter} onChange={(e) => setMemoryKindFilter(e.target.value)}>
                <option value="">全部类别</option>
                {Object.entries(MEMORY_KIND_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="op-card">
            {filteredMemories.length === 0 ? (
              <div className="op-empty-inline">暂无匹配的长期记忆。</div>
            ) : (
              <ul className="op-memory-list">
                {filteredMemories.map((m) => (
                  <li key={m.id} className="op-memory-item">
                    <div>
                      <span className="op-chip-mini">{MEMORY_KIND_LABELS[m.kind] || m.kind}</span>
                      <span className="op-chip-mini">{FACT_CLASS_LABELS[m.factClass] || m.factClass}</span>
                      {m.isLocked && <span className="op-chip-mini locked">已锁定</span>}
                      <strong>{m.title}</strong>
                      <p className="op-muted">{m.content}</p>
                    </div>
                    <div className="op-row-actions">
                      <button
                        type="button"
                        className="btn-flat subtle"
                        onClick={async () => {
                          await api.updateOperationMemory(persona.id, m.id, { lockedOnly: !m.isLocked });
                          await loadAllForPersona(persona.id);
                        }}
                      >
                        {m.isLocked ? '解锁' : '锁定'}
                      </button>
                      <button
                        type="button"
                        className="btn-flat subtle"
                        onClick={async () => {
                          await api.deleteOperationMemory(persona.id, m.id);
                          onNotify('记忆已删除，未来计划将不再引用');
                          await loadAllForPersona(persona.id);
                        }}
                      >
                        <IconTrash size={13} /> 删除
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* ==================== 5. 内容日历 ==================== */}
      {!loading && activeTab === 'calendar' && (
        <div className="op-panel-grid">
          {calendarDays.map((day) => (
            <div key={day.localDate} className="op-card">
              <div className="op-card-head">
                <strong>{day.localDate}</strong>
                <span className="op-muted">{day.dailyState?.statusSummary || '—'}</span>
              </div>
              <div className="op-two-col">
                <div>
                  <div className="op-subhead">生活事件</div>
                  {day.events.length === 0 ? (
                    <span className="op-muted">无事件</span>
                  ) : (
                    day.events.map((ev) => (
                      <div key={ev.id} className="op-cal-entry">
                        <strong>{ev.title}</strong>（{ev.location} · {ev.state}）
                      </div>
                    ))
                  )}
                </div>
                <div>
                  <div className="op-subhead">选题与创作计划</div>
                  {day.contentPlans.length === 0 ? (
                    <span className="op-muted">暂无选题决策</span>
                  ) : (
                    day.contentPlans.map((pl) => (
                      <div key={pl.id} className="op-cal-entry">
                        <span className={`op-chip-mini ${pl.status === 'selected' || pl.status === 'produced' ? 'sage' : ''}`}>
                          {pl.status}
                        </span>
                        <strong>{pl.title}</strong>
                        <p className="op-muted">{pl.selectedReason || pl.skipReason || pl.angle}</p>
                        {pl.status === 'selected' && (
                          <button
                            type="button"
                            className="btn-flat subtle"
                            onClick={async () => {
                              await api.actOnOperationPlan(persona.id, pl.id, {
                                action: 'skip',
                                reason: '用户在内容日历中跳过',
                              });
                              onNotify('已跳过该选题并取消关联旧任务');
                              await loadAllForPersona(persona.id);
                            }}
                          >
                            跳过本期
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ==================== 6. 待审核内容中心 ==================== */}
      {!loading && activeTab === 'review' && (
        <div className="op-review-layout">
          <div className="op-card op-review-list">
            <h4>作品列表（{works.length}）</h4>
            {works.length === 0 ? (
              <div className="op-empty-inline">待审核箱为空，开启自主运营后作品将自动汇聚于此。</div>
            ) : (
              works.map((item) => (
                <button
                  key={item.work.id}
                  type="button"
                  className={`op-review-row ${selectedWorkItem?.work.id === item.work.id ? 'active' : ''}`}
                  onClick={() => setActiveWorkId(item.work.id)}
                >
                  <strong>{item.latestRevisionData?.snapshot.title || item.work.id}</strong>
                  <span className="op-muted">
                    {item.work.localDate} · {item.work.status} · v{item.work.latestRevision}
                  </span>
                </button>
              ))
            )}
          </div>

          <div className="op-card op-review-detail">
            {!selectedWorkItem || !selectedWorkItem.latestRevisionData ? (
              <div className="op-empty-inline">请选择左侧待审核作品查看成片、合规体检与导出操作。</div>
            ) : (
              <>
                <div className="op-card-head">
                  <div>
                    <span className="op-chip-mini">{selectedWorkItem.work.status}</span>
                    <span className="op-chip-mini">版本 v{selectedWorkItem.work.latestRevision}</span>
                    {selectedWorkItem.work.approvedRevision && (
                      <span className="op-chip-mini sage">
                        已批准 v{selectedWorkItem.work.approvedRevision}
                      </span>
                    )}
                  </div>
                  <div className="op-row-actions">
                    <button
                      type="button"
                      className="btn-flat subtle"
                      disabled={busyAction !== null}
                      onClick={handleSaveWorkEdit}
                    >
                      保存修订版
                    </button>
                    <button
                      type="button"
                      className="btn-flat primary"
                      disabled={busyAction !== null}
                      onClick={() => handleReviewDecision('approve')}
                    >
                      <IconCheck size={14} /> 批准当前版本
                    </button>
                    <button
                      type="button"
                      className="btn-flat subtle"
                      disabled={busyAction !== null || !selectedWorkItem.work.approvedRevision}
                      onClick={handleExportWorkZip}
                    >
                      <IconDownload size={14} /> 导出 ZIP
                    </button>
                  </div>
                </div>

                {/* 风险与合规检查清单 */}
                {selectedWorkItem.latestRevisionData.issues.length > 0 && (
                  <div className="op-issues-box">
                    {selectedWorkItem.latestRevisionData.issues.map((iss, i) => (
                      <div key={i} className={`op-issue-row ${iss.level}`}>
                        <strong>[{iss.level === 'must_fix' ? '必改' : iss.level === 'needs_confirm' ? '人工确认' : '建议'}]</strong>{' '}
                        {iss.message} — <span className="op-muted">{iss.fixAction}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* 手机相册预览条 */}
                <div className="op-slide-strip">
                  {selectedWorkItem.latestRevisionData.snapshot.slides.map((sl) => (
                    <div key={`${sl.index}-${sl.candidateId}`} className="op-slide-card">
                      {sl.imageUrl ? <img src={sl.imageUrl} alt={sl.caption} /> : <div className="op-slide-empty">无图</div>}
                      <div className="op-slide-meta">
                        <span>
                          P{sl.index + 1} · {sl.methodId || 'photo'}
                        </span>
                        <p className="op-muted">{sl.caption}</p>
                        {sl.shotId && (
                          <button
                            type="button"
                            className="btn-flat subtle"
                            disabled={busyAction !== null}
                            onClick={() => handleReviewDecision('reject_shot', sl.shotId)}
                          >
                            单镜退回重拍
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* 可编辑文案与显式标识 */}
                <div className="op-form-grid" style={{ marginTop: 12 }}>
                  <label className="full">
                    <span>标题</span>
                    <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
                  </label>
                  <label className="full">
                    <span>正文文案</span>
                    <textarea rows={5} value={editBody} onChange={(e) => setEditBody(e.target.value)} />
                  </label>
                  <label>
                    <span>标签（逗号分隔）</span>
                    <input value={editTags} onChange={(e) => setEditTags(e.target.value)} />
                  </label>
                  <label>
                    <span>虚拟角色 / AI 创作标识</span>
                    <input value={editDisclosure} onChange={(e) => setEditDisclosure(e.target.value)} />
                  </label>
                </div>

                <div className="op-muted" style={{ marginTop: 8 }}>
                  选片依据：{selectedWorkItem.latestRevisionData.snapshot.selectionRationale}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ==================== 7. 任务运行记录与七天报告 ==================== */}
      {!loading && activeTab === 'runs' && (
        <div className="op-panel-grid">
          <div className="op-card">
            <h4>运行周期历史（{runs.length}）</h4>
            {runs.length === 0 ? (
              <div className="op-empty-inline">尚未启动任何自主运行周期。</div>
            ) : (
              <ul className="op-timeline-list">
                {runs.map((r) => (
                  <li key={r.id} className="op-timeline-item">
                    <span className="op-chip-mini">{r.status}</span>
                    <div style={{ flex: 1 }}>
                      <strong>
                        {r.startLocalDate} ~ {r.endLocalDate}
                      </strong>
                      <div className="op-muted">
                        周期 ID: {r.id} · 配置 v{r.profileRevision} · 时区 {r.timezone}
                      </div>
                    </div>
                    <div className="op-row-actions">
                      {r.status === 'running' && (
                        <button
                          type="button"
                          className="btn-flat subtle"
                          onClick={() => handleRunControl(r.id, 'pause')}
                        >
                          暂停
                        </button>
                      )}
                      {r.status === 'paused' && (
                        <button
                          type="button"
                          className="btn-flat primary"
                          onClick={() => handleRunControl(r.id, 'resume')}
                        >
                          恢复
                        </button>
                      )}
                      {r.status !== 'cancelled' && r.status !== 'completed' && (
                        <button
                          type="button"
                          className="btn-flat subtle"
                          onClick={() => handleRunControl(r.id, 'cancel')}
                        >
                          取消周期
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-flat subtle"
                        onClick={() => handleLoadReport(r.id)}
                      >
                        查看追溯报告
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {reportData && (
            <div className="op-card">
              <div className="op-card-head">
                <h4>脱敏运行周期报告</h4>
                <button
                  type="button"
                  className="btn-flat subtle"
                  onClick={() => {
                    const blob = new Blob([JSON.stringify(reportData, null, 2)], {
                      type: 'application/json',
                    });
                    triggerBlobDownload(blob, `operation-report-${persona.id}.json`);
                  }}
                >
                  <IconDownload size={14} /> 下载 JSON 报告
                </button>
              </div>
              <pre className="op-report-pre">{JSON.stringify(reportData, null, 2)}</pre>
            </div>
          )}

          <div className="op-card">
            <h4>后台步骤执行流水（{jobs.length}）</h4>
            {jobs.length === 0 ? (
              <div className="op-empty-inline">暂无任务执行记录。</div>
            ) : (
              <ul className="op-timeline-list">
                {jobs.slice(0, 30).map((j) => (
                  <li key={j.id} className="op-timeline-item">
                    <span className="op-time-tag">{j.localDate}</span>
                    <span className="op-chip-mini">{j.step}</span>
                    <span className={`op-chip-mini ${j.status === 'succeeded' ? 'sage' : j.status === 'failed' ? 'crimson' : ''}`}>
                      {j.status}
                    </span>
                    <div style={{ flex: 1 }} className="op-muted">
                      尝试 {j.attempt}/{j.maxAttempts}
                      {j.errorMessage ? ` · ${j.errorMessage}` : ''}
                    </div>
                    {(j.status === 'failed' || j.status === 'reconciling') && (
                      <button
                        type="button"
                        className="btn-flat subtle"
                        onClick={async () => {
                          await api.retryOperationJob(persona.id, j.id);
                          onNotify('已重新加入执行队列');
                          await loadAllForPersona(persona.id);
                        }}
                      >
                        失败重试
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* ==================== 8. 成本与预算管理 ==================== */}
      {!loading && activeTab === 'budget' && budgetSummary && (
        <div className="op-panel-grid">
          <div className="op-kpi-row">
            <div className="op-kpi-card">
              <span className="op-kpi-label">单篇预算上限</span>
              <strong className="op-kpi-value">{budgetSummary.limits.perPostUnits} 单位</strong>
            </div>
            <div className="op-kpi-card">
              <span className="op-kpi-label">今日消耗 / 剩余（{budgetSummary.localDate}）</span>
              <strong className="op-kpi-value">
                {budgetSummary.dailySettled + budgetSummary.dailyReserved} / {budgetSummary.dailyRemaining}
              </strong>
            </div>
            <div className="op-kpi-card">
              <span className="op-kpi-label">本月消耗 / 剩余（{budgetSummary.localMonth}）</span>
              <strong className="op-kpi-value">
                {budgetSummary.monthlySettled + budgetSummary.monthlyReserved} / {budgetSummary.monthlyRemaining}
              </strong>
            </div>
            <div className="op-kpi-card">
              <span className="op-kpi-label">账户总可用积分</span>
              <strong className="op-kpi-value">{budgetSummary.accountCreditsRemaining}</strong>
              <span className="op-kpi-sub">待对账笔数：{budgetSummary.reconcilingCount}</span>
            </div>
          </div>

          <div className="op-card">
            <h4>费用预留与结算账本（{reservations.length}）</h4>
            {reservations.length === 0 ? (
              <div className="op-empty-inline">暂无自主运营费用流水（未开启自主运营或非创作日严格零消耗）。</div>
            ) : (
              <ul className="op-timeline-list">
                {reservations.map((r) => (
                  <li key={r.id} className="op-timeline-item">
                    <span className="op-time-tag">{r.billingPeriodDate}</span>
                    <span className={`op-chip-mini ${r.status === 'settled' ? 'sage' : ''}`}>
                      {r.status}
                    </span>
                    <div style={{ flex: 1 }}>
                      <strong>{r.note}</strong>
                      <div className="op-muted">
                        预留 {r.reservedUnits} · 实结 {r.actualUnits ?? '—'} · 归属月 {r.billingPeriodMonth}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
