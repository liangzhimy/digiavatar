import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  AccountProfile,
  AvatarStageClip,
  AvatarStageEntity,
  PersonaEntity,
  StageActionTemplateCategory,
  StageActionTemplatePublic,
  StageBatchJob,
  StagePrefillHandoff,
  VideoCreditCosts,
  VisualStylePresetPublic,
} from '../types.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import { getClientDurationCreditBreakdown } from './StageProductionTools.js';
import { StageSimpleOptionsDrawer } from './StageSimpleOptionsDrawer.js';
import {
  IconCheck,
  IconClose,
  IconDownload,
  IconFilm,
  IconPlay,
  IconRefresh,
  IconSettings,
  IconSparkles,
  IconSunMoon,
} from './Icons.js';
import {
  DEFAULT_SIMPLE_OVERRIDES,
  DEFAULT_STAGE_QUEUE_CONCURRENCY,
  STAGE_QUEUE_CONCURRENCY_CHOICES,
  countActiveSimpleOverrides,
  countChineseChars,
  findMatchingSceneForFraming,
  findMatchingStageForPersona,
  findReadyTemplateCommandKeys,
  getPersonaThumb,
  orchestrateSimpleBatchTemplatesGenerate,
  orchestrateSimpleDigitalHumanGenerate,
  resolvePreferredFramingForTemplate,
  sortTemplatesForSimpleMode,
  type SimpleAdvancedOverrides,
  type SimpleBatchAllProgress,
  type SimpleGeneratePhase,
} from './stageWizardUtils.js';

export interface StageSimpleGeneratorProps {
  stages: AvatarStageEntity[];
  activeStage: AvatarStageEntity | null;
  personas: PersonaEntity[];
  activePersona?: PersonaEntity | null;
  templates: StageActionTemplatePublic[];
  visualStyles: VisualStylePresetPublic[];
  creditCosts: VideoCreditCosts;
  theme: 'atelier-light' | 'darkroom';
  onToggleTheme: () => void;
  onSelectPersona?: (personaId: string) => void;
  onCreateIp?: () => void;
  onSelectStage: (stageId: string) => void;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onAccountUpdated: (user: AccountProfile) => void;
  onRefreshAccount?: () => void;
  onOpenMemberCenter: () => void;
  onEnterProMode: () => void;
  onNotify: (msg: string) => void;
  prefill?: StagePrefillHandoff | null;
}

const SIMPLE_CAT_SHORT: Record<StageActionTemplateCategory, string> = {
  ecommerce: '带货',
  knowledge: '知识IP',
  'fashion-full': '全身穿搭',
  general: '互动',
  transition: '转场',
};

function getRatioClass(ratio: string): string {
  if (ratio === '16:9') return 'ratio-16-9';
  if (ratio === '3:4') return 'ratio-3-4';
  if (ratio === '1:1') return 'ratio-1-1';
  return 'ratio-9-16';
}

export const StageSimpleGenerator: React.FC<StageSimpleGeneratorProps> = ({
  stages,
  activeStage,
  personas,
  activePersona,
  templates,
  visualStyles,
  creditCosts,
  theme,
  onToggleTheme,
  onSelectPersona,
  onCreateIp,
  onSelectStage,
  onStageUpserted,
  onAccountUpdated,
  onRefreshAccount,
  onOpenMemberCenter,
  onEnterProMode,
  onNotify,
  prefill,
}) => {
  const sortedTemplates = useMemo(() => sortTemplatesForSimpleMode(templates), [templates]);

  // 1. 选中的人物（与全局当前数字人双向同步）
  const [selectedPersonaId, setSelectedPersonaId] = useState<string>(
    () => activePersona?.id || activeStage?.personaId || personas[0]?.id || ''
  );

  // 当用户在侧边栏切换卡或顶栏胶囊切换全局数字人时，自动同步主播台人物
  useEffect(() => {
    if (activePersona?.id && activePersona.id !== selectedPersonaId) {
      setSelectedPersonaId(activePersona.id);
      setPreviewClipId(null);
    }
  }, [activePersona?.id]);

  useEffect(() => {
    if (!personas.length) return;
    if (!selectedPersonaId || !personas.some((p) => p.id === selectedPersonaId)) {
      setSelectedPersonaId(activePersona?.id || activeStage?.personaId || personas[0]!.id);
    }
  }, [personas, activePersona?.id, activeStage?.personaId, selectedPersonaId]);

  const selectedPersona = useMemo(
    () => personas.find((p) => p.id === selectedPersonaId) || personas[0] || null,
    [personas, selectedPersonaId]
  );

  // 2. 选中的模板
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    () => sortedTemplates[0]?.id || ''
  );

  useEffect(() => {
    if (!sortedTemplates.length) return;
    if (!selectedTemplateId || !sortedTemplates.some((t) => t.id === selectedTemplateId)) {
      setSelectedTemplateId(sortedTemplates[0]!.id);
    }
  }, [sortedTemplates, selectedTemplateId]);

  const selectedTemplate = useMemo(
    () => sortedTemplates.find((t) => t.id === selectedTemplateId) || sortedTemplates[0] || null,
    [sortedTemplates, selectedTemplateId]
  );

  // 3. 口播文案（切换模板时若用户未自定义，自动同步新模板默认示例文案）
  const [scriptText, setScriptText] = useState<string>('');
  const scriptTouchedRef = useRef(false);
  const lastTemplateIdRef = useRef<string>('');
  const appliedPrefillNonceRef = useRef<number>(0);
  const appliedTemplateNonceRef = useRef<number>(0);

  // 一鱼多吃联动：从爆款图文工坊一键带入人物与口播稿
  useEffect(() => {
    if (!prefill) return;
    if (prefill.nonce !== appliedPrefillNonceRef.current) {
      appliedPrefillNonceRef.current = prefill.nonce;
      if (prefill.personaId) {
        setSelectedPersonaId(prefill.personaId);
      }
      if (prefill.speechScript.trim()) {
        scriptTouchedRef.current = true;
        setScriptText(prefill.speechScript.trim());
      }
    }
    if (sortedTemplates.length > 0 && prefill.nonce !== appliedTemplateNonceRef.current) {
      appliedTemplateNonceRef.current = prefill.nonce;
      const charCount = prefill.speechScript.replace(/\s+/g, '').length;
      const talkingTemplates = sortedTemplates.filter((t) => t.kind === 'talking_script');
      const talkTpl =
        (charCount > 70
          ? talkingTemplates.find((t) => t.durationSec >= 25)
          : talkingTemplates.find((t) => t.durationSec <= 20)) ||
        talkingTemplates[0] ||
        sortedTemplates[0];
      if (talkTpl) {
        lastTemplateIdRef.current = talkTpl.id;
        setSelectedTemplateId(talkTpl.id);
      }
    }
  }, [prefill, sortedTemplates]);

  useEffect(() => {
    if (!selectedTemplate) return;
    if (lastTemplateIdRef.current !== selectedTemplate.id) {
      lastTemplateIdRef.current = selectedTemplate.id;
      if (!scriptTouchedRef.current || !scriptText.trim()) {
        setScriptText(selectedTemplate.defaultSpeechScript || '');
        scriptTouchedRef.current = false;
      }
    }
  }, [selectedTemplate, scriptText]);

  // 收拢在 1 个按钮里的全部高级选项
  const [optionsDrawerOpen, setOptionsDrawerOpen] = useState(false);
  const [overrides, setOverrides] = useState<SimpleAdvancedOverrides>(DEFAULT_SIMPLE_OVERRIDES);

  // 匹配当前人物对应的主播台与场景
  const matchedStage = useMemo(
    () => findMatchingStageForPersona(stages, selectedPersonaId, activeStage?.id),
    [stages, selectedPersonaId, activeStage?.id]
  );

  const desiredFraming = useMemo(
    () => resolvePreferredFramingForTemplate(selectedTemplate, overrides.framingPreset),
    [selectedTemplate, overrides.framingPreset]
  );

  const matchedScene = useMemo(
    () => findMatchingSceneForFraming(matchedStage, desiredFraming),
    [matchedStage, desiredFraming]
  );

  // 预览、并发队列与一键生成全部模板状态
  const [previewClipId, setPreviewClipId] = useState<string | null>(null);
  const [generatingPhase, setGeneratingPhase] = useState<SimpleGeneratePhase | null>(null);
  const [busyAnchor, setBusyAnchor] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  // 并行渲染队列（默认 3 并发，支持 3~5 并发实时调整）
  const [queueConcurrency, setQueueConcurrency] = useState<number>(
    DEFAULT_STAGE_QUEUE_CONCURRENCY
  );
  const [batchJob, setBatchJob] = useState<StageBatchJob | null>(null);
  const [cancellingItemId, setCancellingItemId] = useState<string | null>(null);
  const [retryingItemId, setRetryingItemId] = useState<string | null>(null);
  const [cancellingQueue, setCancellingQueue] = useState(false);

  // 一键生成全部模板确认弹窗
  const [batchAllModalOpen, setBatchAllModalOpen] = useState(false);
  const [batchAllSelectedIds, setBatchAllSelectedIds] = useState<string[]>([]);
  const [skipReadyTemplates, setSkipReadyTemplates] = useState(false);
  const [batchAllProgress, setBatchAllProgress] = useState<SimpleBatchAllProgress | null>(null);

  // 当前人物的所有已就绪、正在生成或排队中的视频片段（新生成的排前）
  const personaClips = useMemo<AvatarStageClip[]>(() => {
    if (!matchedStage) return [];
    return [...matchedStage.clips]
      .filter(
        (c) =>
          Boolean(c.videoUrl) ||
          c.generationStatus === 'generating' ||
          c.generationStatus === 'queued' ||
          c.generationStatus === 'planning'
      )
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }, [matchedStage]);

  const activePreviewClip = useMemo<AvatarStageClip | null>(() => {
    if (!matchedStage) return null;
    if (previewClipId) {
      const hit = matchedStage.clips.find((c) => c.id === previewClipId);
      if (hit) return hit;
    }
    const readyFirst = personaClips.find((c) => Boolean(c.videoUrl));
    return readyFirst || personaClips[0] || null;
  }, [matchedStage, previewClipId, personaClips]);

  // 切换人物/主播台时同步读取队列状态
  useEffect(() => {
    if (!matchedStage?.id) {
      setBatchJob(null);
      return;
    }
    let alive = true;
    void api
      .getStageBatchStatus(matchedStage.id)
      .then((res) => {
        if (!alive) return;
        setBatchJob(res.batch);
        if (res.batch?.concurrency && res.batch.concurrency >= 3 && res.batch.concurrency <= 5) {
          setQueueConcurrency(res.batch.concurrency);
        }
      })
      .catch(() => {
        // ignore initial fetch error
      });
    return () => {
      alive = false;
    };
  }, [matchedStage?.id]);

  const isQueueActive = batchJob?.status === 'queued' || batchJob?.status === 'running';
  const hasStageInFlightClip = Boolean(
    matchedStage?.clips.some(
      (c) =>
        c.generationStatus === 'generating' ||
        c.generationStatus === 'queued' ||
        c.generationStatus === 'planning'
    )
  );

  // 队列运行时定时拉取队列状态与最新成片
  useEffect(() => {
    if (!matchedStage?.id || (!isQueueActive && !hasStageInFlightClip)) return;
    const stageId = matchedStage.id;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.getStageBatchStatus(stageId);
        setBatchJob(res.batch);
        onStageUpserted(res.stage, false);
        if (
          !res.batch ||
          (res.batch.status !== 'queued' && res.batch.status !== 'running')
        ) {
          onRefreshAccount?.();
        }
      } catch {
        // ignore transient poll error
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [matchedStage?.id, isQueueActive, hasStageInFlightClip, onStageUpserted, onRefreshAccount]);

  // 队列实时计数
  const queueRunningCount = useMemo(
    () => (batchJob ? batchJob.items.filter((it) => it.status === 'running').length : 0),
    [batchJob]
  );
  const queuePendingCount = useMemo(
    () => (batchJob ? batchJob.items.filter((it) => it.status === 'pending').length : 0),
    [batchJob]
  );
  const queueDoneCount = useMemo(
    () => (batchJob ? batchJob.completed + batchJob.failed + batchJob.cancelled : 0),
    [batchJob]
  );
  const queueProgressPct =
    batchJob && batchJob.total > 0 ? Math.round((queueDoneCount / batchJob.total) * 100) : 0;

  // 切换人物时同步关联主播台、默认预览片与全局当前数字人
  const handleSelectPersona = (personaId: string) => {
    setSelectedPersonaId(personaId);
    setPreviewClipId(null);
    onSelectPersona?.(personaId);
    const st = findMatchingStageForPersona(stages, personaId);
    if (st) {
      onSelectStage(st.id);
    }
  };

  const handleSelectTemplate = (tpl: StageActionTemplatePublic) => {
    setSelectedTemplateId(tpl.id);
    if (!scriptTouchedRef.current || !scriptText.trim()) {
      setScriptText(tpl.defaultSpeechScript || '');
      scriptTouchedRef.current = false;
    }
  };

  const isPreviewClipRendering =
    activePreviewClip?.generationStatus === 'generating' ||
    activePreviewClip?.generationStatus === 'planning';
  const isPreviewClipQueued = activePreviewClip?.generationStatus === 'queued';

  useEffect(() => {
    if (!isPreviewClipRendering && !generatingPhase) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isPreviewClipRendering, Boolean(generatingPhase), activePreviewClip?.id]);

  const effectiveDuration = overrides.durationSec ?? selectedTemplate?.durationSec ?? 15;
  const creditEstimate = getClientDurationCreditBreakdown(
    creditCosts,
    overrides.resolution,
    effectiveDuration
  );
  const activeOverridesCount = countActiveSimpleOverrides(
    overrides,
    matchedStage?.visualStyle?.presetId
  );

  const speechCount = countChineseChars(scriptText);
  const recMinChars = Math.round(effectiveDuration * 3.5);
  const recMaxChars = Math.round(effectiveDuration * 4.8);

  const readyTemplateKeys = useMemo(
    () => findReadyTemplateCommandKeys(matchedStage),
    [matchedStage]
  );

  // 打开「一键生成全部模板」确认弹窗
  const handleOpenBatchAllModal = () => {
    if (!selectedPersona) {
      onNotify('请先选择一位人物');
      return;
    }
    if (sortedTemplates.length === 0) {
      onNotify('视频模板正在加载中，请稍候');
      return;
    }
    const initialIds = sortedTemplates
      .filter((t) => !(skipReadyTemplates && readyTemplateKeys.has(t.commandKey)))
      .map((t) => t.id);
    setBatchAllSelectedIds(initialIds.length > 0 ? initialIds : sortedTemplates.map((t) => t.id));
    setBatchAllModalOpen(true);
  };

  const handleToggleSkipReady = (nextSkip: boolean) => {
    setSkipReadyTemplates(nextSkip);
    if (nextSkip) {
      setBatchAllSelectedIds((prev) =>
        prev.filter((id) => {
          const tpl = sortedTemplates.find((t) => t.id === id);
          return !tpl || !readyTemplateKeys.has(tpl.commandKey);
        })
      );
    } else {
      setBatchAllSelectedIds(sortedTemplates.map((t) => t.id));
    }
  };

  const batchAllSelectedTemplates = useMemo(
    () => sortedTemplates.filter((t) => batchAllSelectedIds.includes(t.id)),
    [sortedTemplates, batchAllSelectedIds]
  );

  const batchAllTotalCredits = useMemo(
    () =>
      batchAllSelectedTemplates.reduce((sum, tpl) => {
        const dur = overrides.durationSec ?? tpl.durationSec;
        return sum + getClientDurationCreditBreakdown(creditCosts, overrides.resolution, dur).totalCost;
      }, 0),
    [batchAllSelectedTemplates, creditCosts, overrides.resolution, overrides.durationSec]
  );

  // 单条提交 → 直接追加进入 3~5 并发渲染队列，提交后按钮立刻恢复可继续提交下一个
  const handleGenerate = async () => {
    if (!selectedPersona) {
      onNotify('请先选择一位人物');
      return;
    }
    if (!selectedTemplate) {
      onNotify('请先选择一个视频模板');
      return;
    }
    if (generatingPhase || batchAllProgress) return;

    try {
      const { clipId, didGenerateAnchor, result } = await orchestrateSimpleDigitalHumanGenerate({
        personaId: selectedPersona.id,
        template: selectedTemplate,
        scriptText,
        overrides,
        existingStage: matchedStage,
        skipPlan: true,
        onPhaseChange: setGeneratingPhase,
        createStage: async (payload) => {
          const res = await api.createAvatarStage(payload);
          onStageUpserted(res.stage, true);
          return res.stage;
        },
        updateStage: async (stageId, payload) => {
          const res = await api.updateAvatarStage(stageId, payload);
          onStageUpserted(res.stage, false);
          return res.stage;
        },
        addScene: async (stageId, payload) => {
          const res = await api.addAvatarStageScene(stageId, payload);
          onStageUpserted(res.stage, false);
          return res.stage;
        },
        uploadSceneBackground: async (stageId, sceneId, dataUrl) => {
          const res = await api.uploadSceneBackgroundImage(stageId, sceneId, dataUrl);
          onStageUpserted(res.stage, false);
          return res.stage;
        },
        generateSceneAnchor: async (stageId, sceneId) => {
          const res = await api.generateSceneAnchorImage(stageId, sceneId);
          onStageUpserted(res.stage, false);
          return res.stage;
        },
        addClipFromTemplate: async (stageId, payload) => {
          const res = await api.addAvatarStageClipFromTemplate(stageId, payload);
          onStageUpserted(res.stage, false);
          return { stage: res.stage, clipId: res.clipId };
        },
        updateClipResolution: async (stageId, cid, resolution) => {
          const res = await api.updateAvatarStageClip(stageId, cid, { resolution });
          onStageUpserted(res.stage, false);
          return res.stage;
        },
        uploadClipProduct: async (stageId, cid, dataUrl) => {
          const res = await api.uploadStageClipProduct(stageId, cid, dataUrl);
          onStageUpserted(res.stage, false);
          return res.stage;
        },
        planClip: async (stageId, cid) => {
          const res = await api.planAvatarStageClip(stageId, cid);
          onStageUpserted(res.stage, false);
          return res.stage;
        },
        generateClip: async (stageId, cid) =>
          api.startStageBatchGenerate(stageId, {
            clipIds: [cid],
            includeReady: true,
            concurrency: queueConcurrency,
            append: true,
          }),
      });

      if (result.batch) setBatchJob(result.batch);
      if (result.stage) onStageUpserted(result.stage, true);
      if (result.account) onAccountUpdated(result.account);
      // 若当前没有在看已就绪视频，自动切到刚入队的新片段查看进度；否则不打断当前成片回放
      if (!activePreviewClip?.videoUrl) {
        setPreviewClipId(clipId);
      }
      // 本次自定义背景已融合入场景，清空暂存避免下次重复覆盖
      if (overrides.customBgDataUrl) {
        setOverrides((prev) => ({ ...prev, customBgDataUrl: null, customBgName: null }));
      }
      const runningNow = result.batch?.currentClipIds.length || 0;
      const pendingNow = result.batch?.items.filter((i) => i.status === 'pending').length || 0;
      const cap = result.batch?.concurrency ?? queueConcurrency;
      onNotify(
        didGenerateAnchor
          ? `已完成场景定妆并将「${selectedTemplate.commandLabel}」加入队列（并行 ${runningNow}/${cap}${
              pendingNow > 0 ? ` · 排队 ${pendingNow}` : ''
            }）`
          : `已将「${selectedTemplate.commandLabel}」加入渲染队列（并行 ${runningNow}/${cap}${
              pendingNow > 0 ? ` · 排队 ${pendingNow}` : ''
            }），可继续提交下一条`
      );
    } catch (err) {
      if (err instanceof ApiError && (err.status === 402 || err.code === 'QUOTA_EXCEEDED')) {
        onNotify(err.message);
        onOpenMemberCenter();
        return;
      }
      onNotify(err instanceof Error ? err.message : '加入渲染队列失败');
    } finally {
      setGeneratingPhase(null);
    }
  };

  // 一键生成全部/所选模板
  const handleConfirmBatchAll = async () => {
    if (!selectedPersona || batchAllSelectedTemplates.length === 0 || batchAllProgress) return;
    try {
      const customScriptByTemplateId: Record<string, string> = {};
      if (selectedTemplate && scriptTouchedRef.current && scriptText.trim()) {
        customScriptByTemplateId[selectedTemplate.id] = scriptText.trim();
      }

      const { clipIds, generatedAnchorCount, enqueueResult } =
        await orchestrateSimpleBatchTemplatesGenerate({
          personaId: selectedPersona.id,
          templates: batchAllSelectedTemplates,
          overrides,
          existingStage: matchedStage,
          concurrency: queueConcurrency,
          customScriptByTemplateId,
          onProgress: setBatchAllProgress,
          createStage: async (payload) => {
            const res = await api.createAvatarStage(payload);
            onStageUpserted(res.stage, true);
            return res.stage;
          },
          updateStage: async (stageId, payload) => {
            const res = await api.updateAvatarStage(stageId, payload);
            onStageUpserted(res.stage, false);
            return res.stage;
          },
          addScene: async (stageId, payload) => {
            const res = await api.addAvatarStageScene(stageId, payload);
            onStageUpserted(res.stage, false);
            return res.stage;
          },
          uploadSceneBackground: async (stageId, sceneId, dataUrl) => {
            const res = await api.uploadSceneBackgroundImage(stageId, sceneId, dataUrl);
            onStageUpserted(res.stage, false);
            return res.stage;
          },
          generateSceneAnchor: async (stageId, sceneId) => {
            const res = await api.generateSceneAnchorImage(stageId, sceneId);
            onStageUpserted(res.stage, false);
            return res.stage;
          },
          addClipFromTemplate: async (stageId, payload) => {
            const res = await api.addAvatarStageClipFromTemplate(stageId, payload);
            onStageUpserted(res.stage, false);
            return { stage: res.stage, clipId: res.clipId };
          },
          updateClipResolution: async (stageId, cid, resolution) => {
            const res = await api.updateAvatarStageClip(stageId, cid, { resolution });
            onStageUpserted(res.stage, false);
            return res.stage;
          },
          uploadClipProduct: async (stageId, cid, dataUrl) => {
            const res = await api.uploadStageClipProduct(stageId, cid, dataUrl);
            onStageUpserted(res.stage, false);
            return res.stage;
          },
          enqueueClips: async (stageId, ids, conc) =>
            api.startStageBatchGenerate(stageId, {
              clipIds: ids,
              includeReady: true,
              concurrency: conc,
              append: true,
            }),
        });

      if (enqueueResult.batch) setBatchJob(enqueueResult.batch);
      if (enqueueResult.stage) onStageUpserted(enqueueResult.stage, true);
      if (enqueueResult.account) onAccountUpdated(enqueueResult.account);
      if (!activePreviewClip?.videoUrl && clipIds[0]) {
        setPreviewClipId(clipIds[0]);
      }
      if (overrides.customBgDataUrl) {
        setOverrides((prev) => ({ ...prev, customBgDataUrl: null, customBgName: null }));
      }
      setBatchAllModalOpen(false);
      const anchorTip =
        generatedAnchorCount > 0 ? `已去重生成 ${generatedAnchorCount} 张场景定妆照，` : '';
      onNotify(
        `${anchorTip}已一键将 ${clipIds.length} 个模板视频加入队列（${queueConcurrency} 并发并行生成中，其余自动排队）`
      );
    } catch (err) {
      if (err instanceof ApiError && (err.status === 402 || err.code === 'QUOTA_EXCEEDED')) {
        onNotify(err.message);
        onOpenMemberCenter();
        return;
      }
      onNotify(err instanceof Error ? err.message : '一键生成全部模板失败');
    } finally {
      setBatchAllProgress(null);
    }
  };

  // 运行中实时调整并发档位（3 / 4 / 5）
  const handleSelectConcurrency = async (next: number) => {
    setQueueConcurrency(next);
    if (matchedStage && isQueueActive) {
      try {
        const res = await api.updateStageBatchConcurrency(matchedStage.id, next);
        setBatchJob(res.batch);
        onNotify(`并行并发数已切换为 ${next} 个`);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '切换并发数失败');
      }
    }
  };

  const handleCancelQueueItem = async (clipId: string) => {
    if (!matchedStage || cancellingItemId) return;
    setCancellingItemId(clipId);
    try {
      const res = await api.cancelStageBatchItem(matchedStage.id, clipId);
      setBatchJob(res.batch);
      if (res.stage) onStageUpserted(res.stage, false);
      onNotify('已取消该条排队任务');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '取消排队任务失败');
    } finally {
      setCancellingItemId(null);
    }
  };

  const handleRetryQueueItem = async (clipId: string) => {
    if (!matchedStage || retryingItemId) return;
    setRetryingItemId(clipId);
    try {
      const res = await api.startStageBatchGenerate(matchedStage.id, {
        clipIds: [clipId],
        includeReady: true,
        concurrency: queueConcurrency,
        append: true,
      });
      if (res.batch) setBatchJob(res.batch);
      if (res.stage) onStageUpserted(res.stage, false);
      if (res.account) onAccountUpdated(res.account);
      onNotify('已重新加入渲染队列');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '重试入队失败');
    } finally {
      setRetryingItemId(null);
    }
  };

  const handleCancelAllPending = async () => {
    if (!matchedStage || cancellingQueue) return;
    setCancellingQueue(true);
    try {
      const res = await api.cancelStageBatch(matchedStage.id);
      setBatchJob(res.batch);
      if (res.stage) onStageUpserted(res.stage, false);
      onNotify('已中止队列中所有尚未开始的任务（渲染中任务将自然完成）');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '中止排队任务失败');
    } finally {
      setCancellingQueue(false);
    }
  };

  const handleRegenerateAnchorInDrawer = async () => {
    if (!matchedStage || !matchedScene || busyAnchor) return;
    setBusyAnchor(true);
    try {
      if (overrides.customBgDataUrl) {
        const bgRes = await api.uploadSceneBackgroundImage(
          matchedStage.id,
          matchedScene.id,
          overrides.customBgDataUrl
        );
        onStageUpserted(bgRes.stage, false);
      }
      const res = await api.generateSceneAnchorImage(matchedStage.id, matchedScene.id);
      onStageUpserted(res.stage, false);
      onNotify('场景定妆照已重新生成');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '重新生成场景定妆照失败');
    } finally {
      setBusyAnchor(false);
    }
  };

  const handleUploadAnchorInDrawer = async (dataUrl: string) => {
    if (!matchedStage || !matchedScene || busyAnchor) return;
    setBusyAnchor(true);
    try {
      const res = await api.uploadSceneAnchorImage(matchedStage.id, matchedScene.id, dataUrl);
      onStageUpserted(res.stage, false);
      onNotify('已上传并更新场景定妆照');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '上传场景定妆照失败');
    } finally {
      setBusyAnchor(false);
    }
  };

  const generateButtonLabel = (() => {
    if (generatingPhase === 'stage') return '正在准备人物与场景…';
    if (generatingPhase === 'anchor') return '正在自动生成场景定妆照…';
    if (generatingPhase === 'planning') return '正在准备模板任务…';
    if (generatingPhase === 'generating') return '正在加入并行渲染队列…';
    if (isQueueActive) {
      return `加入生成队列（${creditEstimate.totalCost} 积分 · 并行 ${queueRunningCount}/${
        batchJob?.concurrency ?? queueConcurrency
      }）`;
    }
    return `生成数字人视频（${creditEstimate.totalCost} 积分）`;
  })();

  const previewPosterUrl =
    matchedScene?.anchorImageUrl ||
    (selectedPersona ? getPersonaThumb(selectedPersona) : undefined);

  const previewRatioClass = getRatioClass(
    matchedStage?.aspectRatio || overrides.aspectRatio
  );

  return (
    <div className="avs-simple-shell" data-testid="stage-simple-generator">
      {/* 极简顶部栏：标题 + 数字人切换胶囊 + 「⚙ 高级选项」按钮 */}
      <header className="stage-topbar vwb-topbar avs-simple-topbar">
        <div className="avs-simple-heading">
          <h1 className="stage-serif-title">数字主播台</h1>
          <PersonaSwitcher
            variant="pill"
            personas={personas}
            activePersona={selectedPersona}
            onSelectPersona={handleSelectPersona}
            onCreatePersona={onCreateIp}
            testId="avatar-stage-persona-switcher"
          />
          <span className="avs-simple-sub">选人物 · 选模板 · 写文案，一键出片</span>
        </div>

        <div className="stage-actions avs-simple-topbar-actions">
          <button
            type="button"
            className={`avs-simple-options-btn ${activeOverridesCount > 0 ? 'has-custom' : ''}`}
            onClick={() => setOptionsDrawerOpen(true)}
            data-testid="simple-options-btn"
            title="画幅、清晰度、时长、背景/商品图与完整专业主播台均在此设置"
          >
            <IconSettings size={14} />
            <span>高级选项</span>
            {activeOverridesCount > 0 && (
              <span className="avs-simple-opt-badge">{activeOverridesCount}</span>
            )}
          </button>

          <div className="avs-topbar-util-group">
            <LanguageSwitcher />
            <button
              type="button"
              className="btn-icon"
              onClick={onToggleTheme}
              title={theme === 'darkroom' ? '切换浅色画室' : '切换暗房模式'}
            >
              <IconSunMoon size={15} />
            </button>
          </div>
        </div>
      </header>

      {/* 主体：左侧极简三件事（选人物 + 选模板 + 文案生成），右侧成片监视器 */}
      <section className="avs-simple-workspace">
        <div className="avs-simple-form-col">
          {/* ① 选择人物 */}
          <div className="avs-panel-card avs-simple-section" data-testid="simple-persona-section">
            <div className="avs-simple-sec-head">
              <span className="avs-simple-step-num">1</span>
              <h2>选择人物</h2>
              {selectedPersona && (
                <span className="avs-simple-picked-tag">{selectedPersona.name}</span>
              )}
            </div>

            {personas.length > 0 ? (
              <div className="avs-simple-persona-grid">
                {personas.map((p) => {
                  const thumb = getPersonaThumb(p);
                  const active = p.id === selectedPersona?.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`avs-simple-persona-card ${active ? 'active' : ''}`}
                      onClick={() => handleSelectPersona(p.id)}
                      data-testid={`simple-persona-${p.id}`}
                    >
                      <div className="avs-simple-persona-avatar">
                        {thumb ? (
                          <img src={thumb} alt={p.name} />
                        ) : (
                          <span>{p.name.slice(0, 1)}</span>
                        )}
                        {active && (
                          <span className="avs-simple-check-dot" aria-hidden="true">
                            <IconCheck size={9} />
                          </span>
                        )}
                      </div>
                      <div className="avs-simple-persona-meta">
                        <strong>{p.name}</strong>
                        <span>{p.roleBadge}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="avs-log-empty" style={{ display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'flex-start' }}>
                <span>还没有数字人形象，先新建一位吧。</span>
                {onCreateIp && (
                  <button type="button" className="btn-flat primary" onClick={onCreateIp}>
                    + 新建数字人
                  </button>
                )}
              </div>
            )}
          </div>

          {/* ② 选择模板 */}
          <div className="avs-panel-card avs-simple-section" data-testid="simple-template-section">
            <div className="avs-simple-sec-head">
              <span className="avs-simple-step-num">2</span>
              <h2>选择模板</h2>
              {selectedTemplate && (
                <span className="avs-simple-picked-tag">
                  {selectedTemplate.commandLabel} · {effectiveDuration}s
                </span>
              )}
              <button
                type="button"
                className="avs-simple-batch-all-btn"
                disabled={!selectedPersona || sortedTemplates.length === 0 || Boolean(batchAllProgress)}
                onClick={handleOpenBatchAllModal}
                data-testid="simple-generate-all-btn"
                title="一键勾选并并行生成所有模板内容（默认 3~5 并发，其余自动排队）"
              >
                <IconSparkles size={13} />
                <span>
                  {batchAllProgress
                    ? batchAllProgress.label
                    : `一键生成全部 (${sortedTemplates.length})`}
                </span>
              </button>
            </div>

            <div className="avs-simple-template-grid">
              {sortedTemplates.map((tpl) => {
                const active = tpl.id === selectedTemplate?.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    className={`avs-simple-template-card ${active ? 'active' : ''}`}
                    onClick={() => handleSelectTemplate(tpl)}
                    data-testid={`simple-template-${tpl.id}`}
                  >
                    <div className="avs-simple-tpl-top">
                      <span className={`avs-simple-tpl-cat cat-${tpl.category}`}>
                        {SIMPLE_CAT_SHORT[tpl.category] || '模板'}
                      </span>
                      <span className="avs-simple-tpl-dur">{tpl.durationSec}s</span>
                    </div>
                    <strong className="avs-simple-tpl-title">{tpl.commandLabel}</strong>
                    <span className="avs-simple-tpl-sub">{tpl.name.replace(/^[^·]+·\s*/, '')}</span>
                  </button>
                );
              })}
              {sortedTemplates.length === 0 && (
                <div className="avs-log-empty">正在加载视频模板…</div>
              )}
            </div>
          </div>

          {/* ③ 文案生成 */}
          <div
            className="avs-panel-card avs-simple-section avs-simple-copy-section"
            data-testid="simple-copy-section"
          >
            <div className="avs-simple-sec-head">
              <span className="avs-simple-step-num">3</span>
              <h2>{selectedTemplate?.kind === 'idle_loop' ? '画面补充说明（选填）' : '口播文案'}</h2>
              <div className="avs-simple-copy-tools">
                {selectedTemplate?.kind !== 'idle_loop' && (
                  <span
                    className={`avs-char-meter ${speechCount > recMaxChars ? 'over' : ''}`}
                  >
                    {speechCount} 字 · {effectiveDuration}s 建议 {recMinChars}~{recMaxChars} 字
                  </span>
                )}
                {selectedTemplate?.defaultSpeechScript && (
                  <button
                    type="button"
                    className="avs-link-btn"
                    onClick={() => {
                      setScriptText(selectedTemplate.defaultSpeechScript || '');
                      scriptTouchedRef.current = false;
                    }}
                  >
                    填入示例
                  </button>
                )}
                {scriptText.trim() && (
                  <button
                    type="button"
                    className="avs-link-btn"
                    onClick={() => {
                      setScriptText('');
                      scriptTouchedRef.current = true;
                    }}
                  >
                    清空
                  </button>
                )}
              </div>
            </div>

            <textarea
              className="avs-simple-textarea"
              rows={4}
              value={scriptText}
              placeholder={
                selectedTemplate?.kind === 'idle_loop'
                  ? '纯待机模板无需台词，如需微调表情或姿态可在此补充一句…'
                  : '输入数字人要说的口播文案、产品卖点或干货内容…'
              }
              onChange={(e) => {
                setScriptText(e.target.value);
                scriptTouchedRef.current = true;
              }}
              data-testid="simple-script-textarea"
            />

            <div className="avs-simple-submit-row">
              <button
                type="button"
                className="btn-primary avs-simple-generate-btn"
                disabled={
                  !selectedPersona ||
                  !selectedTemplate ||
                  Boolean(generatingPhase) ||
                  Boolean(batchAllProgress)
                }
                onClick={() => void handleGenerate()}
                data-testid="simple-generate-btn"
              >
                <IconSparkles size={15} />
                <span>{generateButtonLabel}</span>
              </button>
            </div>
            <div className="avs-simple-queue-hint">
              支持 <strong>3~5 并发</strong> 同时生成：点完即可继续切模板提交，超出并发自动排队
            </div>
          </div>
        </div>

        {/* 右侧：干净的数字人成片监视器 + 历史成片条 */}
        <div className="avs-simple-preview-col">
          <div className="avs-panel-card avs-simple-preview-card">
            <div className="avs-simple-preview-head">
              <div className="avs-simple-preview-title">
                <IconFilm size={14} />
                <strong>
                  {activePreviewClip
                    ? activePreviewClip.commandLabel
                    : selectedPersona
                      ? `${selectedPersona.name} · 预览`
                      : '成片预览'}
                </strong>
              </div>
              {activePreviewClip?.videoUrl && (
                <a
                  className="avs-tiny-btn"
                  href={activePreviewClip.videoUrl}
                  download={`${selectedPersona?.name || 'avatar'}-${activePreviewClip.commandLabel}.mp4`}
                >
                  <IconDownload size={12} /> 下载视频
                </a>
              )}
            </div>

            <div className={`avs-simple-viewport ${previewRatioClass}`}>
              {Boolean(generatingPhase) || isPreviewClipRendering ? (
                <div className="avs-simple-rendering-stage">
                  {previewPosterUrl && (
                    <img
                      className="avs-simple-backdrop-img"
                      src={previewPosterUrl}
                      alt={selectedPersona?.name || '预览'}
                    />
                  )}
                  <div className="avs-simple-rendering-overlay">
                    <div className="avs-simple-spinner" aria-hidden="true" />
                    <strong>
                      {generatingPhase === 'anchor'
                        ? '正在生成场景定妆照…'
                        : generatingPhase === 'planning'
                          ? '正在准备任务…'
                          : activePreviewClip?.generationProgressStage || '正在并行渲染数字人视频…'}
                    </strong>
                    <span>
                      已耗时 {elapsedSec}s · 你可以继续在左侧提交其他模板加入队列
                    </span>
                  </div>
                </div>
              ) : isPreviewClipQueued ? (
                <div className="avs-simple-rendering-stage">
                  {previewPosterUrl && (
                    <img
                      className="avs-simple-backdrop-img"
                      src={previewPosterUrl}
                      alt={selectedPersona?.name || '预览'}
                    />
                  )}
                  <div className="avs-simple-rendering-overlay">
                    <strong>🕒 已加入渲染队列，等待空闲并发槽位…</strong>
                    <span>
                      当前并行 {queueRunningCount}/{batchJob?.concurrency ?? queueConcurrency}
                      {queuePendingCount > 0 ? ` · 队列等待 ${queuePendingCount} 条` : ''}
                      ，轮到后自动开始渲染
                    </span>
                  </div>
                </div>
              ) : activePreviewClip?.videoUrl ? (
                <video
                  key={activePreviewClip.videoUrl}
                  className="avs-simple-video"
                  src={activePreviewClip.videoUrl}
                  controls
                  autoPlay
                  loop
                  playsInline
                />
              ) : (
                <div className="avs-simple-empty-preview">
                  {previewPosterUrl ? (
                    <img
                      className="avs-simple-poster-img"
                      src={previewPosterUrl}
                      alt={selectedPersona?.name || '人物预览'}
                    />
                  ) : (
                    <div className="avs-simple-poster-placeholder">
                      <IconPlay size={26} />
                    </div>
                  )}
                  <div className="avs-simple-preview-caption">
                    <strong>
                      {selectedPersona ? selectedPersona.name : '请选择人物'}
                      {selectedTemplate ? ` · ${selectedTemplate.commandLabel}` : ''}
                    </strong>
                    <span>确认左侧文案后点击「生成数字人视频」，系统会自动完成定妆与出片</span>
                  </div>
                </div>
              )}
            </div>

            {activePreviewClip?.generationError && (
              <div className="avs-err-banner">{activePreviewClip.generationError}</div>
            )}

            {/* 视觉审片提示：先展示视频，发现问题挂黄牌不阻断 */}
            {activePreviewClip?.videoUrl && activePreviewClip.qaReview?.status === 'warning' && (
              <div className="avs-qa-card avs-simple-qa-note">
                <strong>⚠ 画面质检提示 · {activePreviewClip.qaReview.summary}</strong>
                {activePreviewClip.qaReview.issues[0]?.fixHint && (
                  <p>{activePreviewClip.qaReview.issues[0].fixHint}</p>
                )}
              </div>
            )}

            {/* 实时并发渲染队列面板 */}
            {batchJob && batchJob.items.length > 0 && (
              <div className="avs-simple-queue-panel" data-testid="simple-render-queue">
                <div className="avs-simple-queue-head">
                  <div className="avs-simple-queue-stats">
                    <strong>渲染队列</strong>
                    <span className="avs-q-pill running">
                      并行 {queueRunningCount}/{batchJob.concurrency}
                    </span>
                    {queuePendingCount > 0 && (
                      <span className="avs-q-pill pending">排队 {queuePendingCount}</span>
                    )}
                    <span className="avs-q-pill done">完成 {batchJob.completed}</span>
                    {batchJob.failed > 0 && (
                      <span className="avs-q-pill fail">失败 {batchJob.failed}</span>
                    )}
                  </div>

                  <div className="avs-simple-queue-controls">
                    <div className="avs-q-conc-group" role="group" aria-label="并行并发数">
                      {STAGE_QUEUE_CONCURRENCY_CHOICES.map((c) => (
                        <button
                          key={c}
                          type="button"
                          className={`avs-q-conc-pill ${
                            (isQueueActive ? batchJob.concurrency : queueConcurrency) === c
                              ? 'active'
                              : ''
                          }`}
                          onClick={() => void handleSelectConcurrency(c)}
                          title={`最多同时并行生成 ${c} 条视频`}
                        >
                          {c}并发
                        </button>
                      ))}
                    </div>
                    {queuePendingCount > 0 && (
                      <button
                        type="button"
                        className="avs-tiny-btn danger-ghost"
                        disabled={cancellingQueue}
                        onClick={() => void handleCancelAllPending()}
                      >
                        {cancellingQueue ? '中止中…' : '中止排队'}
                      </button>
                    )}
                  </div>
                </div>

                <div className="avs-prod-progress-track">
                  <div
                    className="avs-prod-progress-fill"
                    style={{ width: `${queueProgressPct}%` }}
                  />
                </div>

                <div className="avs-simple-queue-list">
                  {(() => {
                    let pendingRank = 0;
                    return batchJob.items.map((item) => {
                      if (item.status === 'pending') pendingRank += 1;
                      const rank = pendingRank;
                      const clipMatch = matchedStage?.clips.find((c) => c.id === item.clipId);
                      const isSelected = activePreviewClip?.id === item.clipId;
                      return (
                        <div
                          key={item.clipId}
                          className={`avs-simple-queue-row status-${item.status} ${
                            isSelected ? 'selected' : ''
                          }`}
                        >
                          <button
                            type="button"
                            className="avs-simple-queue-row-main"
                            onClick={() => setPreviewClipId(item.clipId)}
                            title={item.error || clipMatch?.generationProgressStage || item.title}
                          >
                            <span
                              className={`avs-status-dot ${
                                item.status === 'running'
                                  ? 'busy'
                                  : item.status === 'completed'
                                    ? 'ready'
                                    : item.status === 'pending'
                                      ? 'queued'
                                      : 'idle'
                              }`}
                            />
                            <span className="avs-simple-queue-name">{item.commandLabel}</span>
                            <span className="avs-simple-queue-meta">
                              {item.durationSec}s · {item.resolution.toUpperCase()}
                            </span>
                            <span className="avs-simple-queue-status">
                              {item.status === 'running'
                                ? '⏳ 生成中'
                                : item.status === 'pending'
                                  ? `🕒 排队 #${rank}`
                                  : item.status === 'completed'
                                    ? '✓ 已完成'
                                    : item.status === 'failed'
                                      ? '✕ 失败'
                                      : '已取消'}
                            </span>
                          </button>

                          {item.status === 'pending' && (
                            <button
                              type="button"
                              className="avs-q-row-op"
                              disabled={cancellingItemId === item.clipId}
                              onClick={() => void handleCancelQueueItem(item.clipId)}
                              title="取消该条排队（不扣积分）"
                            >
                              取消
                            </button>
                          )}
                          {(item.status === 'failed' || item.status === 'cancelled') && (
                            <button
                              type="button"
                              className="avs-q-row-op retry"
                              disabled={retryingItemId === item.clipId}
                              onClick={() => void handleRetryQueueItem(item.clipId)}
                              title="重新加入渲染队列"
                            >
                              <IconRefresh size={11} /> 重试
                            </button>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              </div>
            )}

            {/* 最近已生成的视频记录条 */}
            {personaClips.length > 0 && (
              <div className="avs-simple-history-block">
                <div className="avs-simple-history-head">
                  <span>视频记录（{personaClips.length}）</span>
                </div>
                <div className="avs-simple-history-strip">
                  {personaClips.slice(0, 14).map((clip) => {
                    const isActive = clip.id === activePreviewClip?.id;
                    const isGen =
                      clip.generationStatus === 'generating' ||
                      clip.generationStatus === 'planning';
                    const isQ = clip.generationStatus === 'queued';
                    return (
                      <button
                        key={clip.id}
                        type="button"
                        className={`avs-simple-history-pill ${isActive ? 'active' : ''}`}
                        onClick={() => setPreviewClipId(clip.id)}
                      >
                        <span
                          className={`avs-status-dot ${isGen ? 'busy' : isQ ? 'queued' : 'ready'}`}
                        />
                        <span className="avs-simple-history-name">{clip.commandLabel}</span>
                        <span className="avs-simple-history-dur">{clip.durationSec}s</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 一键生成全部模板确认弹窗 */}
      {batchAllModalOpen && (
        <div
          className="avs-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="一键生成全部模板"
          onClick={() => {
            if (!batchAllProgress) setBatchAllModalOpen(false);
          }}
        >
          <div
            className="avs-modal-card avs-simple-batch-modal"
            data-testid="simple-batch-all-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="avs-modal-head">
              <div>
                <h3>✨ 一键生成全部模板</h3>
                <p className="avs-card-sub">
                  主角：<strong>{selectedPersona?.name}</strong> ·{' '}
                  {overrides.resolution.toUpperCase()} · {overrides.aspectRatio} ·
                  同景别定妆照自动去重，仅实际开跑扣费，失败自动退积分
                </p>
              </div>
              <button
                type="button"
                className="btn-icon-tiny"
                disabled={Boolean(batchAllProgress)}
                onClick={() => setBatchAllModalOpen(false)}
                aria-label="关闭弹窗"
              >
                <IconClose size={15} />
              </button>
            </div>

            <div className="avs-simple-batch-toolbar">
              <div className="avs-inline-actions">
                <button
                  type="button"
                  className="avs-tiny-btn"
                  disabled={Boolean(batchAllProgress)}
                  onClick={() => {
                    setSkipReadyTemplates(false);
                    setBatchAllSelectedIds(sortedTemplates.map((t) => t.id));
                  }}
                >
                  全选 ({sortedTemplates.length})
                </button>
                <button
                  type="button"
                  className="avs-tiny-btn"
                  disabled={Boolean(batchAllProgress)}
                  onClick={() => setBatchAllSelectedIds([])}
                >
                  清空
                </button>
                {readyTemplateKeys.size > 0 && (
                  <label className="avs-simple-skip-check">
                    <input
                      type="checkbox"
                      checked={skipReadyTemplates}
                      disabled={Boolean(batchAllProgress)}
                      onChange={(e) => handleToggleSkipReady(e.target.checked)}
                    />
                    <span>跳过已有成片 ({readyTemplateKeys.size})</span>
                  </label>
                )}
              </div>

              <div className="avs-simple-batch-conc">
                <span>并行并发数：</span>
                <div className="avs-q-conc-group" role="group" aria-label="批量并发数">
                  {STAGE_QUEUE_CONCURRENCY_CHOICES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      disabled={Boolean(batchAllProgress)}
                      className={`avs-q-conc-pill ${queueConcurrency === c ? 'active' : ''}`}
                      onClick={() => setQueueConcurrency(c)}
                    >
                      {c}并发{c === 3 ? '·推荐' : ''}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="avs-simple-batch-list">
              {sortedTemplates.map((tpl) => {
                const checked = batchAllSelectedIds.includes(tpl.id);
                const dur = overrides.durationSec ?? tpl.durationSec;
                const cost = getClientDurationCreditBreakdown(
                  creditCosts,
                  overrides.resolution,
                  dur
                ).totalCost;
                const hasReady = readyTemplateKeys.has(tpl.commandKey);
                return (
                  <label
                    key={tpl.id}
                    className={`avs-simple-batch-check-row ${checked ? 'checked' : ''}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={Boolean(batchAllProgress)}
                      onChange={(e) => {
                        const nextChecked = e.target.checked;
                        setBatchAllSelectedIds((prev) =>
                          nextChecked
                            ? prev.includes(tpl.id)
                              ? prev
                              : [...prev, tpl.id]
                            : prev.filter((id) => id !== tpl.id)
                        );
                      }}
                    />
                    <span className={`avs-simple-tpl-cat cat-${tpl.category}`}>
                      {SIMPLE_CAT_SHORT[tpl.category] || '模板'}
                    </span>
                    <div className="avs-simple-batch-row-text">
                      <strong>{tpl.commandLabel}</strong>
                      <span>{tpl.name.replace(/^[^·]+·\s*/, '')}</span>
                    </div>
                    {hasReady && <span className="avs-simple-ready-badge">已有成片</span>}
                    <span className="avs-simple-batch-row-cost">
                      {dur}s · {cost}分
                    </span>
                  </label>
                );
              })}
            </div>

            {batchAllProgress && (
              <div className="avs-simple-batch-busy-bar">
                <div className="avs-simple-spinner small" aria-hidden="true" />
                <span>{batchAllProgress.label}</span>
              </div>
            )}

            <div className="avs-simple-batch-footer">
              <div className="avs-simple-batch-summary">
                已选 <strong>{batchAllSelectedTemplates.length}</strong> 个模板 · 预计总计{' '}
                <strong>{batchAllTotalCredits}</strong> 积分 · 最多同时并行{' '}
                <strong>{queueConcurrency}</strong> 个，其余自动排队
              </div>
              <div className="avs-inline-actions">
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={Boolean(batchAllProgress)}
                  onClick={() => setBatchAllModalOpen(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={batchAllSelectedTemplates.length === 0 || Boolean(batchAllProgress)}
                  onClick={() => void handleConfirmBatchAll()}
                  data-testid="confirm-batch-all-btn"
                >
                  <IconSparkles size={14} />
                  {batchAllProgress
                    ? '正在准备并入队…'
                    : `确认全部加入队列（${batchAllTotalCredits} 积分）`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 唯一「⚙ 高级选项」按钮展开的统一配置抽屉 */}
      <StageSimpleOptionsDrawer
        open={optionsDrawerOpen}
        overrides={overrides}
        activeTemplate={selectedTemplate}
        matchedStage={matchedStage}
        matchedScene={matchedScene}
        visualStyles={visualStyles}
        creditCosts={creditCosts}
        busyAnchor={busyAnchor}
        onChangeOverrides={setOverrides}
        onRegenerateAnchor={handleRegenerateAnchorInDrawer}
        onUploadAnchorImage={handleUploadAnchorInDrawer}
        onEnterProMode={onEnterProMode}
        onClose={() => setOptionsDrawerOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
};
