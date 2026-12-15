import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import type {
  AccountProfile,
  AvatarStageClip,
  AvatarStageEntity,
  PersonaEntity,
  StageActionTemplatePublic,
  StageFramingPreset,
  StagePrefillHandoff,
  VideoAspectRatio,
  VideoCreditCosts,
  VideoResolution,
  VisualStylePresetPublic,
} from '../types.js';
import {
  SeamlessStagePlayer,
  type SeamlessStagePlayerHandle,
  type StagePlaybackLogEntry,
  type StageSwitchMode,
} from './SeamlessStagePlayer.js';
import { StagePackagedExportPanel } from './StageProductionTools.js';
import { StageWizardStepper } from './StageWizardStepper.js';
import { StageStepAnchorSetup } from './StageStepAnchorSetup.js';
import { StageStepActions } from './StageStepActions.js';
import { StageAdvancedDrawer } from './StageAdvancedDrawer.js';
import { StageSimpleGenerator } from './StageSimpleGenerator.js';
import { IconClose, IconFilm, IconPlay, IconPlus, IconSettings } from './Icons.js';
import {
  FRAMING_PRESET_OPTIONS,
  KIND_LABELS,
  STAGE_RATIOS,
  STAGE_RESOLUTIONS,
  countChineseChars,
  getPersonaThumb,
  resolveDefaultWizardStep,
  type StageWizardStep,
} from './stageWizardUtils.js';

export interface AvatarStageViewProps {
  stages: AvatarStageEntity[];
  activeStageId: string;
  personas: PersonaEntity[];
  activePersona?: PersonaEntity | null;
  visualStyles: VisualStylePresetPublic[];
  creditCosts: VideoCreditCosts;
  theme: 'atelier-light' | 'darkroom';
  onToggleTheme: () => void;
  onSelectPersona?: (personaId: string) => void;
  onCreateIp?: () => void;
  onSelectStage: (stageId: string) => void;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onStageDeleted: (stageId: string) => void;
  onAccountUpdated: (user: AccountProfile) => void;
  onRefreshAccount: () => void;
  onOpenMemberCenter: () => void;
  onNotify: (msg: string) => void;
  prefill?: StagePrefillHandoff | null;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

export const AvatarStageView: React.FC<AvatarStageViewProps> = ({
  stages,
  activeStageId,
  personas,
  activePersona,
  visualStyles,
  creditCosts,
  theme,
  onToggleTheme,
  onSelectPersona,
  onCreateIp,
  onSelectStage,
  onStageUpserted,
  onStageDeleted,
  onAccountUpdated,
  onRefreshAccount,
  onOpenMemberCenter,
  onNotify,
  prefill,
}) => {
  const activeStage = useMemo(
    () => stages.find((s) => s.id === activeStageId) || stages[0] || null,
    [stages, activeStageId]
  );

  // 默认极简模式（选人物 + 选模板 + 文案生成），全部复杂功能收拢在「高级选项」按钮内可切入完整专业主播台
  const [viewMode, setViewMode] = useState<'simple' | 'pro'>('simple');

  useEffect(() => {
    if (prefill?.nonce) {
      setViewMode('simple');
    }
  }, [prefill?.nonce]);

  // 顶部 1 → 2 → 3 向导步骤状态（含智能默认着陆）
  const [wizardStep, setWizardStep] = useState<StageWizardStep>(() =>
    resolveDefaultWizardStep(activeStage)
  );
  const initializedStepRef = useRef(Boolean(activeStage));

  useEffect(() => {
    if (!activeStage) {
      setWizardStep(1);
      initializedStepRef.current = false;
      return;
    }
    if (!initializedStepRef.current) {
      initializedStepRef.current = true;
      setWizardStep(resolveDefaultWizardStep(activeStage));
    }
  }, [activeStage?.id]);

  // 第 3 步右侧双切换：实时点播控台 / 一键串联导成片
  const [step3Panel, setStep3Panel] = useState<'live' | 'export'>('live');

  // 播控状态
  const [switchMode, setSwitchMode] = useState<StageSwitchMode>('beat');
  const [muted, setMuted] = useState<boolean>(true);
  const [currentSceneId, setCurrentSceneId] = useState<string>('');
  const [activePlayingClip, setActivePlayingClip] = useState<AvatarStageClip | null>(null);
  const [queue, setQueue] = useState<AvatarStageClip[]>([]);
  const [logs, setLogs] = useState<StagePlaybackLogEntry[]>([]);
  const [seqClipIds, setSeqClipIds] = useState<string[]>([]);

  // 弹窗与高级设置抽屉
  const [advancedDrawerOpen, setAdvancedDrawerOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createModalMode, setCreateModalMode] = useState<'create' | 'clone'>('create');
  const [createPersonaId, setCreatePersonaId] = useState('');
  const [createRatio, setCreateRatio] = useState<VideoAspectRatio>('9:16');
  const [createResolution, setCreateResolution] = useState<VideoResolution>('480p');
  const [createFraming, setCreateFraming] = useState<StageFramingPreset>('desk-half');
  const [cloneSourceStageId, setCloneSourceStageId] = useState('');
  const [creatingStage, setCreatingStage] = useState(false);
  const [demoPacking, setDemoPacking] = useState(false);

  // 热插拔动作模板库
  const [stageTemplates, setStageTemplates] = useState<StageActionTemplatePublic[]>([]);

  const playerRef = useRef<SeamlessStagePlayerHandle | null>(null);

  useEffect(() => {
    if (!activeStage) {
      setCurrentSceneId('');
      setSeqClipIds([]);
      return;
    }
    setCurrentSceneId((prev) =>
      prev && activeStage.scenes.some((s) => s.id === prev)
        ? prev
        : activeStage.defaultSceneId
    );
  }, [activeStage?.id, activeStage?.scenes.length]);

  useEffect(() => {
    let cancelled = false;
    void api
      .listAvatarStageTemplates()
      .then((res) => {
        if (!cancelled) setStageTemplates(res.templates || []);
      })
      .catch(() => {
        // ignore template list error
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 自动轮询正在排队、策划、生成中或异步视觉审片中的主播台
  const generatingStagesKey = stages
    .filter(
      (st) =>
        st.clips.some(
          (c) =>
            c.generationStatus === 'generating' ||
            c.generationStatus === 'queued' ||
            c.generationStatus === 'planning' ||
            c.qaReview?.status === 'pending'
        ) ||
        st.scenes.some(
          (sc) => sc.anchorStatus === 'generating' || sc.qaReview?.status === 'pending'
        )
    )
    .map((st) => st.id)
    .join(',');

  useEffect(() => {
    if (!generatingStagesKey) return;
    const ids = generatingStagesKey.split(',').filter(Boolean);
    const timer = window.setInterval(async () => {
      for (const id of ids) {
        try {
          const res = await api.getAvatarStage(id);
          onStageUpserted(res.stage, false);
          if (
            !res.stage.clips.some(
              (c) =>
                c.generationStatus === 'generating' ||
                c.generationStatus === 'queued' ||
                c.generationStatus === 'planning'
            )
          ) {
            onRefreshAccount();
          }
        } catch {
          // ignore poll error
        }
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [generatingStagesKey, onStageUpserted, onRefreshAccount]);

  const appendLog = useCallback((entry: StagePlaybackLogEntry) => {
    setLogs((prev) => [entry, ...prev].slice(0, 30));
  }, []);

  const openCreateModal = useCallback(
    (mode: 'create' | 'clone' = 'create') => {
      setCreateModalMode(mode === 'clone' && stages.length > 0 ? 'clone' : 'create');
      setCloneSourceStageId(activeStage?.id || stages[0]?.id || '');
      setCreatePersonaId(personas[0]?.id || '');
      setCreateModalOpen(true);
    },
    [activeStage?.id, stages, personas]
  );

  const handleCreateStage = useCallback(
    async (
      personaId: string,
      opts?: {
        aspectRatio?: VideoAspectRatio;
        resolution?: VideoResolution;
        framingPreset?: StageFramingPreset;
      }
    ) => {
      if (!personaId || creatingStage) return;
      setCreatingStage(true);
      try {
        const res = await api.createAvatarStage({
          personaId,
          aspectRatio: opts?.aspectRatio || '9:16',
          resolution: opts?.resolution || '480p',
          framingPreset: opts?.framingPreset,
        });
        onStageUpserted(res.stage, true);
        setWizardStep(1);
        setCreateModalOpen(false);
        onNotify(`已新建「${res.stage.name}」，请先为场景生成定妆照`);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '新建主播台失败');
      } finally {
        setCreatingStage(false);
      }
    },
    [creatingStage, onStageUpserted, onNotify]
  );

  const handleCloneStage = useCallback(
    async (sourceStageId: string, targetPersonaId: string) => {
      if (!sourceStageId || !targetPersonaId || creatingStage) return;
      setCreatingStage(true);
      try {
        const sourceStage = stages.find((s) => s.id === sourceStageId);
        const res = await api.cloneAvatarStage(sourceStageId, {
          targetPersonaId,
          copyBackgroundRefs: true,
        });
        onStageUpserted(res.stage, true);
        setWizardStep(1);
        setCreateModalOpen(false);
        onNotify(
          `已将「${sourceStage?.name || '原主播台'}」的场景与动作蓝图一键克隆到「${res.stage.personaName}」`
        );
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '一键克隆主播台失败');
      } finally {
        setCreatingStage(false);
      }
    },
    [creatingStage, stages, onStageUpserted, onNotify]
  );

  const handleBuildFullDemoPack = useCallback(async () => {
    if (!activeStage || demoPacking) return;
    setDemoPacking(true);
    try {
      const res = await api.demoPackAvatarStage(activeStage.id);
      onStageUpserted(res.stage, false);
      onNotify('免费零跳帧演练动作包已就绪！现在可在第 3 步测试无缝切播');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '合成演练包失败');
    } finally {
      setDemoPacking(false);
    }
  }, [activeStage, demoPacking, onStageUpserted, onNotify]);

  const handleTriggerAction = useCallback(
    (clip: AvatarStageClip) => {
      if (!clip.videoUrl) {
        onNotify(`「${clip.commandLabel}」尚未生成视频，请先返回第 2 步一键生成`);
        return;
      }
      const res = playerRef.current?.triggerCommand({
        clipId: clip.id,
        switchMode,
        source: 'studio-btn',
      });
      if (res?.queuedLabels.length) {
        onNotify(
          `已调度：${res.queuedLabels.join(' → ')}${
            switchMode === 'beat' ? '（待当前节拍收尾零跳帧切入）' : '（即时微叠化响应）'
          }`
        );
      }
    },
    [switchMode, onNotify]
  );

  const handleSwitchScene = useCallback(
    (targetSceneId: string) => {
      const targetScene = activeStage?.scenes.find((s) => s.id === targetSceneId);
      const res = playerRef.current?.triggerCommand({
        targetSceneId,
        switchMode,
        source: 'scene-switch',
      });
      if (res?.queuedLabels.length) {
        onNotify(`正在经由无缝转场切换到「${targetScene?.name || '新场景'}」`);
      } else if (res?.missingBridge) {
        onNotify(`已切换到「${targetScene?.name || '新场景'}」（建议在第 2 步生成桥接转场视频以获得平滑走位）`);
      }
    },
    [activeStage, switchMode, onNotify]
  );

  const readyClipsCount = activeStage
    ? activeStage.clips.filter((c) => Boolean(c.videoUrl)).length
    : 0;

  const actionClips = useMemo(
    () => (activeStage?.clips || []).filter((c) => c.kind === 'action_clip'),
    [activeStage]
  );
  const talkingClips = useMemo(
    () => (activeStage?.clips || []).filter((c) => c.kind === 'talking_script'),
    [activeStage]
  );
  const idleClips = useMemo(
    () => (activeStage?.clips || []).filter((c) => c.kind === 'idle_loop'),
    [activeStage]
  );

  const shortcutClips = useMemo(
    () =>
      [...actionClips, ...talkingClips]
        .filter((c) => Boolean(c.videoUrl))
        .slice(0, 9),
    [actionClips, talkingClips]
  );
  const shortcutIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    shortcutClips.forEach((c, idx) => map.set(c.id, idx + 1));
    return map;
  }, [shortcutClips]);

  // 第 3 步导播快捷键（仅在专业模式第 3 步生效：1~9 触发前 9 个就绪动作，Space 暂停/继续）
  useEffect(() => {
    if (viewMode !== 'pro' || wizardStep !== 3 || !activeStage || createModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (isEditableElement(e.target) || isEditableElement(document.activeElement)) return;

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        const nowPaused = playerRef.current?.togglePause();
        if (typeof nowPaused === 'boolean') {
          onNotify(nowPaused ? '快捷键 [Space]：已暂停主播播流' : '快捷键 [Space]：已继续主播播流');
        }
        return;
      }

      if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const target = shortcutClips[idx];
        if (target) {
          e.preventDefault();
          handleTriggerAction(target);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, wizardStep, activeStage, createModalOpen, shortcutClips, handleTriggerAction, onNotify]);

  if (viewMode === 'simple') {
    return (
      <main className="vwb-shell avs-shell">
        <StageSimpleGenerator
          stages={stages}
          activeStage={activeStage}
          personas={personas}
          activePersona={activePersona}
          templates={stageTemplates}
          visualStyles={visualStyles}
          creditCosts={creditCosts}
          theme={theme}
          onToggleTheme={onToggleTheme}
          onSelectPersona={onSelectPersona}
          onCreateIp={onCreateIp}
          onSelectStage={onSelectStage}
          onStageUpserted={onStageUpserted}
          onAccountUpdated={onAccountUpdated}
          onRefreshAccount={onRefreshAccount}
          onOpenMemberCenter={onOpenMemberCenter}
          onEnterProMode={() => setViewMode('pro')}
          onNotify={onNotify}
          prefill={prefill}
        />
      </main>
    );
  }

  return (
    <main className="vwb-shell avs-shell">
      {/* 顶部 1 → 2 → 3 向导导航栏 */}
      <StageWizardStepper
        stages={stages}
        activeStage={activeStage}
        currentStep={activeStage ? wizardStep : 1}
        theme={theme}
        onSelectStep={(step) => setWizardStep(step)}
        onSelectStage={(nextId) => {
          onSelectStage(nextId);
          const nextStage = stages.find((s) => s.id === nextId) || null;
          if (nextStage && !nextStage.clips.some((c) => Boolean(c.videoUrl)) && wizardStep === 3) {
            setWizardStep(1);
          }
        }}
        onOpenCreateModal={() => openCreateModal('create')}
        onOpenAdvancedDrawer={() => setAdvancedDrawerOpen(true)}
        onBackToSimple={() => setViewMode('simple')}
        onToggleTheme={onToggleTheme}
      />

      {/* ==================== 第 1 步：新建/选主播 & 场景定妆 ==================== */}
      {(!activeStage || wizardStep === 1) && (
        <StageStepAnchorSetup
          stage={activeStage}
          personas={personas}
          visualStyles={visualStyles}
          creatingStage={creatingStage}
          onCreateStage={(pid) => handleCreateStage(pid)}
          onOpenCreateModal={(mode) => openCreateModal(mode)}
          onStageUpserted={onStageUpserted}
          onNextStep={() => setWizardStep(2)}
          onNotify={onNotify}
        />
      )}

      {/* ==================== 第 2 步：配置对应动作 & 一键生成 ==================== */}
      {activeStage && wizardStep === 2 && (
        <StageStepActions
          stage={activeStage}
          templates={stageTemplates}
          creditCosts={creditCosts}
          onStageUpserted={onStageUpserted}
          onAccountUpdated={onAccountUpdated}
          onRefreshAccount={onRefreshAccount}
          onOpenMemberCenter={onOpenMemberCenter}
          onPrevStep={() => setWizardStep(1)}
          onNextStep={() => setWizardStep(3)}
          onNotify={onNotify}
        />
      )}

      {/* ==================== 第 3 步：开播实演 & 导出成片 ==================== */}
      {activeStage && wizardStep === 3 && (
        <section className="avs-live-layout avs-step3-layout">
          {/* 左侧：双轨无缝监视器（保持底层 Pre-Roll 播放器不变） */}
          <div className="avs-live-left">
            <SeamlessStagePlayer
              ref={playerRef}
              stage={activeStage}
              switchMode={switchMode}
              muted={muted}
              onSceneChanged={setCurrentSceneId}
              onActiveClipChanged={setActivePlayingClip}
              onQueueChange={setQueue}
              onLog={appendLog}
            />

            <div className="avs-player-toolbar">
              <div className="avs-mode-pills">
                <button
                  type="button"
                  className={`avs-pill-btn ${switchMode === 'beat' ? 'active' : ''}`}
                  onClick={() => setSwitchMode('beat')}
                  title="等待当前短待机自然收尾至锚点帧后切入，达到零跳帧衔接"
                >
                  🎯 零跳帧切轨
                </button>
                <button
                  type="button"
                  className={`avs-pill-btn ${switchMode === 'instant' ? 'active' : ''}`}
                  onClick={() => setSwitchMode('instant')}
                  title="收到指令后立即微叠化响应"
                >
                  ⚡ 即时抢占
                </button>
              </div>
              <button
                type="button"
                className="avs-pill-btn"
                onClick={() => setMuted((m) => !m)}
              >
                {muted ? '🔇 开启声音' : '🔊 声音已开'}
              </button>
            </div>
          </div>

          {/* 右侧：极简双切换（实时点播控台 / 一键串联导成片） */}
          <div className="avs-live-right avs-step3-right">
            <div className="avs-step3-mode-bar">
              <div className="avs-step3-segmented" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={step3Panel === 'live'}
                  className={`avs-step3-seg-btn ${step3Panel === 'live' ? 'active' : ''}`}
                  onClick={() => setStep3Panel('live')}
                  data-testid="step3-tab-live"
                >
                  <IconPlay size={11} /> 实时点播控台
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={step3Panel === 'export'}
                  className={`avs-step3-seg-btn ${step3Panel === 'export' ? 'active' : ''}`}
                  onClick={() => setStep3Panel('export')}
                  data-testid="step3-tab-export"
                >
                  <IconFilm size={12} /> 一键串联导成片
                  {activeStage.exports.length > 0 && (
                    <span className="vwb-tab-count">{activeStage.exports.length}</span>
                  )}
                </button>
              </div>

              <button
                type="button"
                className="avs-tiny-btn"
                onClick={() => setAdvancedDrawerOpen(true)}
                title="查看 OBS 推流源、队列管理、实时弹幕问答与 Webhook 鉴权"
              >
                <IconSettings size={12} /> OBS / 弹幕 / 队列
                {queue.length > 0 ? ` (${queue.length})` : ''}
              </button>
            </div>

            {step3Panel === 'live' ? (
              <>
                {readyClipsCount === 0 && (
                  <div className="avs-panel-card avs-step3-empty-tip">
                    <div>
                      <strong>还没有已生成的视频片段</strong>
                      <span className="avs-card-sub">
                        返回第 2 步点击「一键生成视频」即可生成真人播控素材，或在右上角「高级设置」合成测试演练包。
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => setWizardStep(2)}
                    >
                      返回第 2 步生成视频 →
                    </button>
                  </div>
                )}

                {/* 1. 多场景无缝切换 */}
                <div className="avs-panel-card">
                  <div className="avs-card-head">
                    <div>
                      <h3>📍 多场景无缝切换</h3>
                      <span className="avs-card-sub">
                        点击任意场景，自动经由转场视频平滑走入并接回该场景待机
                      </span>
                    </div>
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      onClick={() => setWizardStep(1)}
                    >
                      编辑场景
                    </button>
                  </div>
                  <div className="avs-scene-chips-grid">
                    {activeStage.scenes.map((sc) => {
                      const isCurrent = sc.id === currentSceneId;
                      return (
                        <button
                          key={sc.id}
                          type="button"
                          className={`avs-scene-switch-card ${isCurrent ? 'current' : ''}`}
                          onClick={() => handleSwitchScene(sc.id)}
                        >
                          <div className="avs-scene-thumb">
                            {sc.anchorImageUrl ? (
                              <img src={sc.anchorImageUrl} alt={sc.name} />
                            ) : (
                              <span>无定妆照</span>
                            )}
                          </div>
                          <div className="avs-scene-switch-info">
                            <strong>{sc.name}</strong>
                            <span>{isCurrent ? '● 当前所在场景' : '点击无缝切入 →'}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. 实时互动动作 */}
                <div className="avs-panel-card">
                  <div className="avs-card-head">
                    <div>
                      <h3>💖 实时动作指令</h3>
                      <span className="avs-card-sub">
                        点击或按键盘 <code>1~9</code> 触发动作，播完自动回归待机循环
                      </span>
                    </div>
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      onClick={() => setWizardStep(2)}
                    >
                      + 增改动作
                    </button>
                  </div>
                  <div className="avs-cmd-grid">
                    {actionClips.map((clip) => {
                      const sceneName =
                        activeStage.scenes.find((s) => s.id === clip.sceneId)?.name || '';
                      const isPlaying = activePlayingClip?.id === clip.id;
                      const shortcutNum = shortcutIndexMap.get(clip.id);
                      return (
                        <button
                          key={clip.id}
                          type="button"
                          className={`avs-cmd-btn ${isPlaying ? 'playing' : ''} ${
                            clip.videoUrl ? 'ready' : 'pending'
                          }`}
                          onClick={() => handleTriggerAction(clip)}
                        >
                          <div className="avs-cmd-btn-top">
                            <span className="avs-cmd-label">
                              {shortcutNum !== undefined && (
                                <span className="avs-kbd-badge" title={`快捷键 ${shortcutNum}`}>
                                  {shortcutNum}
                                </span>
                              )}
                              {clip.commandLabel}
                            </span>
                            <span className="avs-cmd-dur">{clip.durationSec}s</span>
                          </div>
                          <div className="avs-cmd-btn-sub">
                            <span>{sceneName}</span>
                            <span>
                              {clip.videoUrl
                                ? clip.seamReport
                                  ? `无缝 ${clip.seamReport.seamScore}`
                                  : '已就绪'
                                : '待生成'}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 3. 带货 & 知识 IP 口播 */}
                <div className="avs-panel-card">
                  <div className="avs-card-head">
                    <div>
                      <h3>🎙️ 带货与知识 IP 口播</h3>
                      <span className="avs-card-sub">
                        单段一镜到底播完核心卖点或干货，播完自然回归待机姿态
                      </span>
                    </div>
                  </div>
                  <div className="avs-cmd-grid">
                    {talkingClips.map((clip) => {
                      const isPlaying = activePlayingClip?.id === clip.id;
                      const shortcutNum = shortcutIndexMap.get(clip.id);
                      return (
                        <button
                          key={clip.id}
                          type="button"
                          className={`avs-cmd-btn talking ${isPlaying ? 'playing' : ''} ${
                            clip.videoUrl ? 'ready' : 'pending'
                          }`}
                          onClick={() => handleTriggerAction(clip)}
                        >
                          <div className="avs-cmd-btn-top">
                            <span className="avs-cmd-label">
                              {shortcutNum !== undefined && (
                                <span className="avs-kbd-badge" title={`快捷键 ${shortcutNum}`}>
                                  {shortcutNum}
                                </span>
                              )}
                              {clip.commandLabel}
                            </span>
                            <span className="avs-cmd-dur">{clip.durationSec}s</span>
                          </div>
                          <div className="avs-cmd-btn-sub">
                            <span>
                              {clip.speechScript
                                ? `${countChineseChars(clip.speechScript)}字口播`
                                : '口播脚本'}
                            </span>
                            <span>{clip.videoUrl ? '点击开播' : '待生成'}</span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              /* 右侧切换视图 B：一键串联导成片 */
              <div className="avs-step3-export-stack">
                <div className="avs-panel-card">
                  <div className="avs-card-head">
                    <div>
                      <h3>📚 点击选取已就绪片段</h3>
                      <span className="avs-card-sub">
                        按顺序加入下方节目单，跨场景会自动补插无缝桥接转场
                      </span>
                    </div>
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      onClick={() => {
                        const preset = [
                          ...idleClips.slice(0, 1),
                          ...actionClips.slice(0, 1),
                          ...talkingClips.slice(0, 1),
                          ...actionClips.slice(1, 2),
                        ]
                          .filter((c) => Boolean(c.videoUrl))
                          .map((c) => c.id);
                        setSeqClipIds(preset);
                        onNotify(
                          preset.length
                            ? '已自动填充标准成片节目单'
                            : '请先在第 2 步生成至少 1 条视频片段'
                        );
                      }}
                    >
                      一键填标准模板
                    </button>
                  </div>

                  <div className="avs-seq-pool avs-step3-seq-pool">
                    {activeStage.clips.map((c) => {
                      const sName = activeStage.scenes.find((s) => s.id === c.sceneId)?.name || '';
                      return (
                        <button
                          key={c.id}
                          type="button"
                          disabled={!c.videoUrl}
                          className={`avs-seq-pool-item ${c.videoUrl ? '' : 'disabled'}`}
                          onClick={() => setSeqClipIds((prev) => [...prev, c.id])}
                        >
                          <span className={`avs-kind-tag kind-${c.kind}`}>
                            {KIND_LABELS[c.kind]}
                          </span>
                          <div className="avs-seq-pool-text">
                            <strong>{c.commandLabel}</strong>
                            <span>
                              {sName} · {c.durationSec}s
                            </span>
                          </div>
                          <span className="avs-seq-add">{c.videoUrl ? '+ 加入' : '未生成'}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="avs-panel-card">
                  <div className="avs-card-head">
                    <div>
                      <h3>🎞️ 成片节目单与包装导出（{seqClipIds.length} 段）</h3>
                      <span className="avs-card-sub">
                        支持字幕、BGM 自动压低与最高清混拼，一键输出完整 MP4
                      </span>
                    </div>
                  </div>

                  <div className="avs-seq-list">
                    {seqClipIds.length === 0 ? (
                      <div className="avs-log-empty">
                        从上方点击加入已就绪片段，或点「一键填标准模板」
                      </div>
                    ) : (
                      seqClipIds.map((cid, idx) => {
                        const clip = activeStage.clips.find((c) => c.id === cid);
                        if (!clip) return null;
                        const sName =
                          activeStage.scenes.find((s) => s.id === clip.sceneId)?.name || '';
                        return (
                          <div key={`${cid}-${idx}`} className="avs-seq-row">
                            <span className="avs-seq-idx">{idx + 1}</span>
                            <div className="avs-seq-row-info">
                              <strong>{clip.commandLabel}</strong>
                              <span>
                                {KIND_LABELS[clip.kind]} · {sName} · {clip.durationSec}s
                              </span>
                            </div>
                            <div className="avs-inline-actions">
                              <button
                                type="button"
                                className="avs-tiny-btn"
                                disabled={idx === 0}
                                onClick={() =>
                                  setSeqClipIds((prev) => {
                                    const next = prev.slice();
                                    [next[idx - 1], next[idx]] = [next[idx]!, next[idx - 1]!];
                                    return next;
                                  })
                                }
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="avs-tiny-btn"
                                disabled={idx === seqClipIds.length - 1}
                                onClick={() =>
                                  setSeqClipIds((prev) => {
                                    const next = prev.slice();
                                    [next[idx + 1], next[idx]] = [next[idx]!, next[idx + 1]!];
                                    return next;
                                  })
                                }
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                className="avs-tiny-btn"
                                onClick={() =>
                                  setSeqClipIds((prev) => prev.filter((_, i) => i !== idx))
                                }
                              >
                                移除
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <StagePackagedExportPanel
                    stage={activeStage}
                    seqClipIds={seqClipIds}
                    onStageUpserted={onStageUpserted}
                    onNotify={onNotify}
                  />
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* 右上角「⚙ 高级设置」侧边抽屉 */}
      {activeStage && (
        <StageAdvancedDrawer
          open={advancedDrawerOpen}
          stage={activeStage}
          currentSceneId={currentSceneId}
          switchMode={switchMode}
          queue={queue}
          shortcutClips={shortcutClips}
          logs={logs}
          creditCosts={creditCosts}
          demoPacking={demoPacking}
          playerRef={playerRef}
          onClose={() => setAdvancedDrawerOpen(false)}
          onTriggerClip={handleTriggerAction}
          onBuildFullDemoPack={handleBuildFullDemoPack}
          onStageUpserted={onStageUpserted}
          onStageDeleted={onStageDeleted}
          onAccountUpdated={onAccountUpdated}
          onRefreshAccount={onRefreshAccount}
          onOpenMemberCenter={onOpenMemberCenter}
          onNotify={onNotify}
        />
      )}

      {/* 醒目的「+ 新建主播 / 克隆已有主播」弹窗 */}
      {createModalOpen && (
        <div
          className="avs-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="新建或克隆数字主播"
          onClick={() => setCreateModalOpen(false)}
          data-testid="create-stage-modal"
        >
          <div className="avs-modal-card avs-create-modal" onClick={(e) => e.stopPropagation()}>
            <div className="avs-modal-head">
              <div>
                <h3>
                  <IconPlus size={15} /> 新建数字主播台
                </h3>
                <p className="avs-card-sub">
                  选择人物新建全新主播台，或从已有主播一键克隆全套场景与动作配置
                </p>
              </div>
              <button
                type="button"
                className="btn-icon-tiny"
                onClick={() => setCreateModalOpen(false)}
                aria-label="关闭新建主播弹窗"
              >
                <IconClose size={15} />
              </button>
            </div>

            {stages.length > 0 && (
              <div className="avs-create-mode-tabs">
                <button
                  type="button"
                  className={`avs-step3-seg-btn ${createModalMode === 'create' ? 'active' : ''}`}
                  onClick={() => setCreateModalMode('create')}
                >
                  ✨ 选人物新建主播
                </button>
                <button
                  type="button"
                  className={`avs-step3-seg-btn ${createModalMode === 'clone' ? 'active' : ''}`}
                  onClick={() => setCreateModalMode('clone')}
                >
                  📋 从已有主播一键克隆
                </button>
              </div>
            )}

            {createModalMode === 'clone' && stages.length > 0 && (
              <div className="avs-form-field">
                <label>要克隆的模板主播台（自动复制全部场景、构图、指定背景与动作）</label>
                <select
                  value={cloneSourceStageId}
                  onChange={(e) => setCloneSourceStageId(e.target.value)}
                >
                  {stages.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name}（{st.scenes.length}场景 · {st.clips.length}动作）
                    </option>
                  ))}
                </select>
              </div>
            )}

            {createModalMode === 'create' && (
              <div className="avs-create-specs-row">
                <div className="avs-form-field">
                  <label>画幅比例</label>
                  <select
                    value={createRatio}
                    onChange={(e) => setCreateRatio(e.target.value as VideoAspectRatio)}
                  >
                    {STAGE_RATIOS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="avs-form-field">
                  <label>默认清晰度</label>
                  <select
                    value={createResolution}
                    onChange={(e) => setCreateResolution(e.target.value as VideoResolution)}
                  >
                    {STAGE_RESOLUTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="avs-form-field">
                  <label>默认构图景别</label>
                  <select
                    aria-label="新建主播默认构图景别"
                    value={createFraming}
                    onChange={(e) => setCreateFraming(e.target.value as StageFramingPreset)}
                  >
                    {FRAMING_PRESET_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="avs-form-field">
              <label>
                {createModalMode === 'clone' ? '选择接收复刻的新人物' : '选择主播人物形象'}
              </label>
              {personas.length > 0 ? (
                <div className="avs-modal-persona-grid">
                  {personas.map((p) => {
                    const thumb = getPersonaThumb(p);
                    const selected = createPersonaId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`avs-modal-persona-card ${selected ? 'selected' : ''}`}
                        onClick={() => setCreatePersonaId(p.id)}
                      >
                        <div className="avs-modal-persona-thumb">
                          {thumb ? (
                            <img src={thumb} alt={p.name} />
                          ) : (
                            <span>{p.name.slice(0, 1)}</span>
                          )}
                        </div>
                        <div className="avs-modal-persona-info">
                          <strong>{p.name}</strong>
                          <span>{p.roleBadge}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="avs-muted-tip">还没有数字人，请先点击左侧顶部切换卡或「新建数字人」创建一位。</p>
              )}
            </div>

            <div className="avs-modal-footer">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setCreateModalOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={creatingStage || !createPersonaId}
                onClick={() => {
                  if (createModalMode === 'clone' && cloneSourceStageId) {
                    void handleCloneStage(cloneSourceStageId, createPersonaId);
                  } else {
                    void handleCreateStage(createPersonaId, {
                      aspectRatio: createRatio,
                      resolution: createResolution,
                      framingPreset: createFraming,
                    });
                  }
                }}
              >
                {creatingStage
                  ? '正在创建…'
                  : createModalMode === 'clone'
                    ? '一键克隆并进入第 1 步 →'
                    : '创建主播并进入第 1 步 →'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
