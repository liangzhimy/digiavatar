import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  AccountProfile,
  AvatarStageClip,
  AvatarStageClipKind,
  AvatarStageEntity,
  PersonaEntity,
  StageActionTemplateCategory,
  StageActionTemplatePublic,
  StageFramingPreset,
  VideoAspectRatio,
  VideoCreditCosts,
  VideoResolution,
  VisualStylePresetPublic,
} from '../types.js';
import { VisualStyleTopbarSwitcher } from './VisualStylePicker.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';
import {
  SeamlessStagePlayer,
  type SeamlessStagePlayerHandle,
  type StagePlaybackLogEntry,
  type StageSwitchMode,
} from './SeamlessStagePlayer.js';
import { StageLiveControlPanel } from './StageLiveControlPanel.js';
import {
  IconFilm,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSparkles,
  IconSunMoon,
  IconTrash,
  IconUpload,
} from './Icons.js';
import {
  StageBatchProductionPanel,
  StageHeaderTools,
  StagePackagedExportPanel,
  StageSceneEditBar,
  StageStoryBeatsDirectorBox,
  StageVoiceReferenceCard,
  getClientDurationCreditBreakdown,
} from './StageProductionTools.js';

export interface AvatarStageViewProps {
  stages: AvatarStageEntity[];
  activeStageId: string;
  personas: PersonaEntity[];
  visualStyles: VisualStylePresetPublic[];
  creditCosts: VideoCreditCosts;
  theme: 'atelier-light' | 'darkroom';
  onToggleTheme: () => void;
  onSelectStage: (stageId: string) => void;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onStageDeleted: (stageId: string) => void;
  onAccountUpdated: (user: AccountProfile) => void;
  onRefreshAccount: () => void;
  onOpenMemberCenter: () => void;
  onNotify: (msg: string) => void;
}

const STAGE_DURATIONS = [5, 6, 7, 8, 9, 10, 15, 20, 30];
const STAGE_RESOLUTIONS: VideoResolution[] = ['480p', '720p', '1080p'];
const STAGE_RATIOS: VideoAspectRatio[] = ['9:16', '16:9', '3:4', '1:1'];

const KIND_LABELS: Record<AvatarStageClipKind, string> = {
  idle_loop: '待机闭环',
  action_clip: '指令动作',
  talking_script: '口播带货',
  scene_transition: '跨场景转场',
};

const FRAMING_PRESET_OPTIONS: Array<{ value: StageFramingPreset; label: string }> = [
  { value: 'desk-half', label: '桌前半身坐播' },
  { value: 'standing-full', label: '全身站播像（头脚完整入画）' },
  { value: 'medium-waist', label: '齐腰中景带货' },
  { value: 'custom', label: '自定义构图' },
];

const TEMPLATE_CATEGORY_LABELS: Record<'all' | StageActionTemplateCategory, string> = {
  all: '全部模板',
  general: '通用互动',
  ecommerce: '带货专精',
  'fashion-full': '全身穿搭',
  knowledge: '知识 IP',
  transition: '跨景别转场',
};

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

function getPersonaThumb(p: PersonaEntity): string | undefined {
  const face = p.variants.find((v) => v.id === p.faceLockVariantId || v.isFaceLockMaster);
  return face?.committedImageUrl || face?.candidates[0]?.imageUrl || p.coverImageUrl;
}

function countChineseChars(text: string): number {
  return (text || '').replace(/\s+/g, '').length;
}

export const AvatarStageView: React.FC<AvatarStageViewProps> = ({
  stages,
  activeStageId,
  personas,
  visualStyles,
  creditCosts,
  theme,
  onToggleTheme,
  onSelectStage,
  onStageUpserted,
  onStageDeleted,
  onAccountUpdated,
  onRefreshAccount,
  onOpenMemberCenter,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'live' | 'builder' | 'sequencer'>('live');
  const [switchMode, setSwitchMode] = useState<StageSwitchMode>('beat');
  const [muted, setMuted] = useState<boolean>(true);
  const [currentSceneId, setCurrentSceneId] = useState<string>('');
  const [activePlayingClip, setActivePlayingClip] = useState<AvatarStageClip | null>(null);
  const [queue, setQueue] = useState<AvatarStageClip[]>([]);
  const [logs, setLogs] = useState<StagePlaybackLogEntry[]>([]);

  // 制作间状态
  const [kindFilter, setKindFilter] = useState<'all' | AvatarStageClipKind>('all');
  const [selectedClipId, setSelectedClipId] = useState<string>('');
  const [creatingPersonaId, setCreatingPersonaId] = useState<string>('');
  const [creatingStage, setCreatingStage] = useState(false);
  const [busyClipId, setBusyClipId] = useState<string | null>(null);
  const [busyAnchorSceneId, setBusyAnchorSceneId] = useState<string | null>(null);
  const [sceneOutfitNotes, setSceneOutfitNotes] = useState<Record<string, string>>({});
  const [demoPacking, setDemoPacking] = useState(false);

  // 新增场景弹窗
  const [newSceneOpen, setNewSceneOpen] = useState(false);
  const [newSceneName, setNewSceneName] = useState('');
  const [newSceneDesc, setNewSceneDesc] = useState('');
  const [newSceneFraming, setNewSceneFraming] = useState<StageFramingPreset>('desk-half');

  // 跨人物克隆与热插拔动作模板库状态
  const [cloningStage, setCloningStage] = useState(false);
  const [stageTemplates, setStageTemplates] = useState<StageActionTemplatePublic[]>([]);
  const [templateLibOpen, setTemplateLibOpen] = useState(false);
  const [templateCatFilter, setTemplateCatFilter] = useState<'all' | StageActionTemplateCategory>('all');
  const [addingTemplateId, setAddingTemplateId] = useState<string | null>(null);
  const [tplSceneId, setTplSceneId] = useState('');
  const [tplTargetSceneId, setTplTargetSceneId] = useState('');

  // 新增片段表单
  const [newClipOpen, setNewClipOpen] = useState(false);
  const [newClipKind, setNewClipKind] = useState<AvatarStageClipKind>('action_clip');
  const [newClipLabel, setNewClipLabel] = useState('');
  const [newClipSceneId, setNewClipSceneId] = useState('');
  const [newClipTargetSceneId, setNewClipTargetSceneId] = useState('');
  const [newClipDuration, setNewClipDuration] = useState(6);

  // 离线节目单状态
  const [seqClipIds, setSeqClipIds] = useState<string[]>([]);

  // 隐藏上传 ref
  const anchorUploadRef = useRef<HTMLInputElement | null>(null);
  const anchorUploadTargetSceneRef = useRef<string | null>(null);
  const bgUploadRef = useRef<HTMLInputElement | null>(null);
  const bgUploadTargetSceneRef = useRef<string | null>(null);
  const productUploadRef = useRef<HTMLInputElement | null>(null);
  const playerRef = useRef<SeamlessStagePlayerHandle | null>(null);
  const tabBodyRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (tabBodyRef.current) {
      tabBodyRef.current.scrollTop = 0;
    }
  }, [subTab]);

  const activeStage = useMemo(
    () => stages.find((s) => s.id === activeStageId) || stages[0] || null,
    [stages, activeStageId]
  );

  // 同步当前选中场景与片段
  useEffect(() => {
    if (!activeStage) {
      setCurrentSceneId('');
      setSelectedClipId('');
      return;
    }
    setCurrentSceneId((prev) =>
      prev && activeStage.scenes.some((s) => s.id === prev)
        ? prev
        : activeStage.defaultSceneId
    );
    setSelectedClipId((prev) =>
      prev && activeStage.clips.some((c) => c.id === prev)
        ? prev
        : activeStage.clips[0]?.id || ''
    );
    if (!newClipSceneId || !activeStage.scenes.some((s) => s.id === newClipSceneId)) {
      setNewClipSceneId(activeStage.defaultSceneId);
    }
    if (!tplSceneId || !activeStage.scenes.some((s) => s.id === tplSceneId)) {
      setTplSceneId(activeStage.defaultSceneId);
    }
  }, [activeStage?.id, activeStage?.scenes.length, activeStage?.clips.length]);

  useEffect(() => {
    let cancelled = false;
    void api
      .listAvatarStageTemplates()
      .then((res) => {
        if (!cancelled) setStageTemplates(res.templates || []);
      })
      .catch(() => {
        // ignore template list load error
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 自动轮询正在生成中或正在异步视觉审片中的主播台
  const generatingStagesKey = stages
    .filter(
      (st) =>
        st.clips.some(
          (c) => c.generationStatus === 'generating' || c.qaReview?.status === 'pending'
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
          if (!res.stage.clips.some((c) => c.generationStatus === 'generating')) {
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

  const selectedClip = useMemo(
    () => activeStage?.clips.find((c) => c.id === selectedClipId) || activeStage?.clips[0] || null,
    [activeStage, selectedClipId]
  );

  // 片段草稿编辑态
  const [clipTitleDraft, setClipTitleDraft] = useState('');
  const [clipLabelDraft, setClipLabelDraft] = useState('');
  const [clipKeyDraft, setClipKeyDraft] = useState('');
  const [clipSynopsisDraft, setClipSynopsisDraft] = useState('');
  const [clipSpeechDraft, setClipSpeechDraft] = useState('');
  const [voiceDraft, setVoiceDraft] = useState('');

  useEffect(() => {
    setVoiceDraft(activeStage?.voiceDescriptor || '');
  }, [activeStage?.id, activeStage?.voiceDescriptor]);

  useEffect(() => {
    if (!selectedClip) return;
    setClipTitleDraft(selectedClip.title);
    setClipLabelDraft(selectedClip.commandLabel);
    setClipKeyDraft(selectedClip.commandKey);
    setClipSynopsisDraft(selectedClip.synopsis);
    setClipSpeechDraft(selectedClip.speechScript || '');
  }, [selectedClip?.id]);

  const handleCreateStage = async (personaId: string) => {
    if (!personaId || creatingStage) return;
    setCreatingStage(true);
    try {
      const res = await api.createAvatarStage({
        personaId,
        aspectRatio: '9:16',
        resolution: '480p',
      });
      onStageUpserted(res.stage, true);
      setSubTab('live');
      onNotify(`已创建「${res.stage.name}」，内置多场景与待机/比心/口播全套蓝图`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '创建主播台失败');
    } finally {
      setCreatingStage(false);
    }
  };

  const handleBuildFullDemoPack = async () => {
    if (!activeStage || demoPacking) return;
    setDemoPacking(true);
    try {
      const res = await api.demoPackAvatarStage(activeStage.id);
      onStageUpserted(res.stage, false);
      onNotify('零跳帧演练动作包已全部就绪！现在点击任意指令即可测试无缝切播与切场景');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '合成演练包失败');
    } finally {
      setDemoPacking(false);
    }
  };

  const handleTriggerAction = (clip: AvatarStageClip) => {
    if (!clip.videoUrl) {
      onNotify(`「${clip.commandLabel}」尚未生成视频，可先点一键演练包或进制作间渲染`);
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
  };

  const handleSwitchScene = (targetSceneId: string) => {
    const targetScene = activeStage?.scenes.find((s) => s.id === targetSceneId);
    const res = playerRef.current?.triggerCommand({
      targetSceneId,
      switchMode,
      source: 'scene-switch',
    });
    if (res?.queuedLabels.length) {
      onNotify(`正在经由无缝转场切换到「${targetScene?.name || '新场景'}」`);
    } else if (res?.missingBridge) {
      onNotify(`已切换到「${targetScene?.name || '新场景'}」（建议生成桥接转场视频以获得 100% 真人走位过渡）`);
    }
  };

  const handleGenerateSceneAnchor = async (
    sceneId: string,
    opts?: { useQaSuggestion?: boolean }
  ) => {
    if (!activeStage || busyAnchorSceneId) return;
    setBusyAnchorSceneId(sceneId);
    try {
      const outfitNote = (sceneOutfitNotes[sceneId] || '').trim() || undefined;
      const res = await api.generateSceneAnchorImage(activeStage.id, sceneId, {
        outfitNote,
        useQaSuggestion: opts?.useQaSuggestion,
      });
      onStageUpserted(res.stage, false);
      onNotify(
        opts?.useQaSuggestion
          ? '已按审片建议重新生成场景黄金基准帧'
          : '场景黄金基准帧已生成，构图与机位已统一锁定'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '生成黄金基准帧失败');
    } finally {
      setBusyAnchorSceneId(null);
    }
  };

  const handleAnchorFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const sceneId = anchorUploadTargetSceneRef.current;
    anchorUploadTargetSceneRef.current = null;
    if (!file || !activeStage || !sceneId) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await api.uploadSceneAnchorImage(activeStage.id, sceneId, dataUrl);
      onStageUpserted(res.stage, false);
      onNotify('已更新该场景的黄金基准帧');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '上传锚点图失败');
    }
  };

  const handleBackgroundFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const sceneId = bgUploadTargetSceneRef.current;
    bgUploadTargetSceneRef.current = null;
    if (!file || !activeStage || !sceneId) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await api.uploadSceneBackgroundImage(activeStage.id, sceneId, dataUrl);
      onStageUpserted(res.stage, false);
      onNotify('已上传指定背景图！点击「融合指定背景生锚点」即可将主播无缝置入该背景');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '上传指定背景图失败');
    }
  };

  const handleCloneStageToPersona = async (targetPersonaId: string) => {
    if (!activeStage || !targetPersonaId || cloningStage) return;
    setCloningStage(true);
    try {
      const res = await api.cloneAvatarStage(activeStage.id, {
        targetPersonaId,
        copyBackgroundRefs: true,
      });
      onStageUpserted(res.stage, true);
      setSubTab('builder');
      onNotify(`已将「${activeStage.name}」整套场景与动作蓝图复刻到「${res.stage.personaName}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '克隆主播台模板失败');
    } finally {
      setCloningStage(false);
    }
  };

  const handleAddFromTemplate = async (tpl: StageActionTemplatePublic) => {
    if (!activeStage || addingTemplateId) return;
    setAddingTemplateId(tpl.id);
    try {
      const startId = tplSceneId || activeStage.defaultSceneId;
      const targetId =
        tpl.kind === 'scene_transition'
          ? tplTargetSceneId ||
            activeStage.scenes.find((s) => s.id !== startId)?.id
          : undefined;
      const res = await api.addAvatarStageClipFromTemplate(activeStage.id, {
        templateId: tpl.id,
        sceneId: startId,
        targetSceneId: targetId,
      });
      onStageUpserted(res.stage, false);
      setSelectedClipId(res.clipId);
      onNotify(`已从动作库添加「${tpl.name}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '从动作库添加失败');
    } finally {
      setAddingTemplateId(null);
    }
  };

  const handleProductFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeStage || !selectedClip) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await api.uploadStageClipProduct(activeStage.id, selectedClip.id, dataUrl);
      onStageUpserted(res.stage, false);
      onNotify('已挂载带货商品参考图，渲染时将绑定真实商品外观');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '上传商品图失败');
    }
  };

  const handleSaveSelectedClip = async (extraPatch?: Record<string, unknown>) => {
    if (!activeStage || !selectedClip) return;
    try {
      const res = await api.updateAvatarStageClip(activeStage.id, selectedClip.id, {
        title: clipTitleDraft.trim() || selectedClip.title,
        commandLabel: clipLabelDraft.trim() || selectedClip.commandLabel,
        commandKey: clipKeyDraft.trim() || selectedClip.commandKey,
        synopsis: clipSynopsisDraft.trim(),
        speechScript: clipSpeechDraft.trim(),
        ...extraPatch,
      });
      onStageUpserted(res.stage, false);
      if (!extraPatch) onNotify('已保存片段剧本与指令配置');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存失败');
    }
  };

  const handlePlanClip = async (
    clip: AvatarStageClip,
    opts?: { useQaSuggestion?: boolean }
  ) => {
    if (!activeStage || busyClipId) return;
    setBusyClipId(clip.id);
    try {
      await handleSaveSelectedClip();
      const res = await api.planAvatarStageClip(activeStage.id, clip.id, {
        useQaSuggestion: opts?.useQaSuggestion,
      });
      onStageUpserted(res.stage, false);
      onNotify(
        opts?.useQaSuggestion
          ? `已按视觉审片建议为「${clip.commandLabel}」完成一键重策，可直接重新生成视频`
          : `「${clip.commandLabel}」已完成首尾闭环导演策划`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导演策划失败');
    } finally {
      setBusyClipId(null);
    }
  };

  const handleSelectClipCandidate = async (clipId: string, candidateId: string) => {
    if (!activeStage) return;
    try {
      const res = await api.selectAvatarStageClipCandidate(
        activeStage.id,
        clipId,
        candidateId
      );
      onStageUpserted(res.stage, false);
      onNotify('已切换到选定的历史生成版本');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '切换版本失败');
    }
  };

  const handleGenerateAiClip = async (clip: AvatarStageClip) => {
    if (!activeStage) return;
    try {
      const res = await api.generateAvatarStageClip(activeStage.id, clip.id);
      onStageUpserted(res.stage, false);
      if (res.account) onAccountUpdated(res.account);
      onNotify(`已提交「${clip.commandLabel}」首尾帧双锁 AI 渲染（消耗 ${res.creditsCost} 积分）`);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 402 || err.code === 'QUOTA_EXCEEDED')) {
        onNotify(err.message);
        onOpenMemberCenter();
        return;
      }
      onNotify(err instanceof Error ? err.message : '启动 AI 渲染失败');
    }
  };

  const handleDemoPreviewSingle = async (clip: AvatarStageClip) => {
    if (!activeStage || busyClipId) return;
    setBusyClipId(clip.id);
    try {
      const res = await api.demoPreviewStageClip(activeStage.id, clip.id);
      onStageUpserted(res.stage, false);
      onNotify(`「${clip.commandLabel}」零跳帧演练视频已就绪`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '合成演练预览失败');
    } finally {
      setBusyClipId(null);
    }
  };

  const handleAddScene = async () => {
    if (!activeStage || !newSceneName.trim()) {
      onNotify('请输入新场景名称');
      return;
    }
    try {
      const res = await api.addAvatarStageScene(activeStage.id, {
        name: newSceneName.trim(),
        description: newSceneDesc.trim() || `${newSceneName.trim()}直播与知识分享场景`,
        framingPreset: newSceneFraming,
        autoCreateDefaultIdleAndBridge: true,
      });
      onStageUpserted(res.stage, false);
      setNewSceneName('');
      setNewSceneDesc('');
      setNewSceneFraming('desk-half');
      setNewSceneOpen(false);
      onNotify('已新增场景，并自动配置了待机循环与双向无缝转场模板');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '新增场景失败');
    }
  };

  const handleAddClip = async () => {
    if (!activeStage || !newClipLabel.trim()) {
      onNotify('请输入指令名称');
      return;
    }
    try {
      const res = await api.addAvatarStageClip(activeStage.id, {
        kind: newClipKind,
        title: `${KIND_LABELS[newClipKind]} · ${newClipLabel.trim()}`,
        commandLabel: newClipLabel.trim(),
        sceneId: newClipSceneId || activeStage.defaultSceneId,
        targetSceneId: newClipKind === 'scene_transition' ? newClipTargetSceneId : undefined,
        durationSec: newClipDuration,
        synopsis:
          newClipKind === 'scene_transition'
            ? '主播微笑示意自然走动，镜头平稳跟拍一镜到底过渡到目标场景并站定对齐黄金锚点帧。'
            : newClipKind === 'idle_loop'
              ? '主播保持固定机位自然呼吸、柔和眨眼微笑与轻柔律动，结尾平稳回到初始锚点姿。'
              : `主播自然流畅地执行「${newClipLabel.trim()}」动作并伴随真诚微表情，最后从容收回回归黄金锚点姿。`,
      });
      onStageUpserted(res.stage, false);
      const newest = res.stage.clips[res.stage.clips.length - 1];
      if (newest) setSelectedClipId(newest.id);
      setNewClipLabel('');
      setNewClipOpen(false);
      onNotify('已新增主播指令片段');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '新增片段失败');
    }
  };

  const readyClipsCount = activeStage
    ? activeStage.clips.filter((c) => Boolean(c.videoUrl)).length
    : 0;
  const totalClipsCount = activeStage?.clips.length || 0;

  const filteredClips = useMemo(() => {
    if (!activeStage) return [];
    if (kindFilter === 'all') return activeStage.clips;
    return activeStage.clips.filter((c) => c.kind === kindFilter);
  }, [activeStage, kindFilter]);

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

  // 快捷键 1~9 映射至前 9 个已就绪的动作/口播片段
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

  // 口播字数健康度估算（中文 4.0~4.5 字/秒）
  const speechCount = countChineseChars(clipSpeechDraft);
  const recommendedMinChars = selectedClip ? Math.round(selectedClip.durationSec * 3.5) : 0;
  const recommendedMaxChars = selectedClip ? Math.round(selectedClip.durationSec * 4.5) : 0;

  return (
    <main className="vwb-shell avs-shell">
      <input
        ref={anchorUploadRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleAnchorFileChange}
      />
      <input
        ref={bgUploadRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleBackgroundFileChange}
      />
      <input
        ref={productUploadRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleProductFileChange}
      />

      {/* 顶部统一导航条 */}
      <header className="stage-topbar vwb-topbar avs-topbar">
        <div className="stage-heading">
          <h1 className="stage-serif-title avs-topbar-title" title={activeStage ? activeStage.name : '真人感数字主播台'}>
            {activeStage ? activeStage.name : '真人感数字主播台'}
          </h1>

          {activeStage && (
            <div className="workspace-mode-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'live'}
                className={`workspace-mode-tab ${subTab === 'live' ? 'active' : ''}`}
                onClick={() => setSubTab('live')}
              >
                <IconPlay size={11} /> 实演控台
                <span className="vwb-tab-count">
                  {readyClipsCount}/{totalClipsCount}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'builder'}
                className={`workspace-mode-tab ${subTab === 'builder' ? 'active' : ''}`}
                onClick={() => setSubTab('builder')}
              >
                <IconSparkles size={12} /> 场景锚点 & 动作库
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'sequencer'}
                className={`workspace-mode-tab ${subTab === 'sequencer' ? 'active' : ''}`}
                onClick={() => setSubTab('sequencer')}
              >
                <IconFilm size={12} /> 离线口播合片
                {activeStage.exports.length > 0 && (
                  <span className="vwb-tab-count">{activeStage.exports.length}</span>
                )}
              </button>
            </div>
          )}

          {activeStage && visualStyles.length > 0 && (
            <VisualStyleTopbarSwitcher
              styles={visualStyles}
              value={activeStage.visualStyle}
              onSelect={async (preset) => {
                const res = await api.updateAvatarStage(activeStage.id, {
                  visualStyle: { category: preset.category, presetId: preset.id },
                });
                onStageUpserted(res.stage, false);
                onNotify(`主播台画风已切换为「${preset.shortLabel}」`);
              }}
            />
          )}
        </div>

        <div className="stage-actions">
          {stages.length > 1 && (
            <select
              className="avs-stage-switcher"
              value={activeStage?.id || ''}
              onChange={(e) => onSelectStage(e.target.value)}
              aria-label="切换数字主播台"
            >
              {stages.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>
          )}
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
      </header>

      {/* 空状态：一键从已有人物创建主播台 */}
      {!activeStage ? (
        <section className="avs-empty-stage">
          <div className="avs-empty-hero">
            <span className="avs-hero-tag">单锚点闭环 · 双轨零跳帧 · 多场景无缝转场</span>
            <h2>打造像真人一样丝滑的「数字主播台」</h2>
            <p>
              直接基于你的人物资产，锁定每个场景的<strong>黄金基准帧</strong>，用首尾同帧闭环生成
              <strong>待机循环、比小心心、15s/30s 带货与知识口播、以及跨场景一镜到底转场</strong>
              ——来命令就秒切动作，肉眼几乎零跳帧，也支持离线串联导出完整 MP4。
            </p>

            {personas.length > 0 ? (
              <div className="avs-persona-launch-grid">
                {personas.map((p) => {
                  const thumb = getPersonaThumb(p);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className="avs-persona-launch-card"
                      disabled={creatingStage}
                      onClick={() => void handleCreateStage(p.id)}
                    >
                      <div className="avs-persona-launch-thumb">
                        {thumb ? <img src={thumb} alt={p.name} /> : <span>{p.name.slice(0, 1)}</span>}
                      </div>
                      <div className="avs-persona-launch-meta">
                        <strong>{p.name}</strong>
                        <span>{p.roleBadge}</span>
                        <em>一键建立主播台 →</em>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="avs-muted-tip">请先在左侧人物工作台创建至少一位人物资产。</p>
            )}
          </div>
        </section>
      ) : subTab === 'live' ? (
        /* ==================== TAB 1：实演控台 ==================== */
        <section className="avs-live-layout">
          {/* 左侧：双轨无缝监视器 */}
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
                  title="等待当前短待机自然收尾至锚点帧后切入，达到 100% 像素级零跳帧"
                >
                  🎯 锚点零跳帧切轨
                </button>
                <button
                  type="button"
                  className={`avs-pill-btn ${switchMode === 'instant' ? 'active' : ''}`}
                  onClick={() => setSwitchMode('instant')}
                  title="收到命令 140ms 微叠化立刻响应"
                >
                  ⚡ 极速即时抢占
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

          {/* 右侧：指令触发面板 + 跨场景无缝切换 + 实时事件流 */}
          <div className="avs-live-right">
            {readyClipsCount < totalClipsCount && (
              <div className="avs-quickstart-banner">
                <div>
                  <strong>
                    当前已有 {readyClipsCount}/{totalClipsCount} 段视频就绪
                  </strong>
                  <p>
                    想立刻体验「待机循环 → 比小心心 → 无缝切书房」零跳帧实演？可先免费秒出本地无缝演练包，或进制作间用 AI 引擎逐段渲染真人视频。
                  </p>
                </div>
                <div className="avs-quickstart-actions">
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={demoPacking}
                    onClick={() => void handleBuildFullDemoPack()}
                  >
                    {demoPacking ? '正在合成零跳帧演练包…' : '⚡ 一键合成免费演练包'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => setSubTab('builder')}
                  >
                    进入 AI 制作间
                  </button>
                </div>
              </div>
            )}

            {/* 1. 跨场景无缝切换 */}
            <div className="avs-panel-card">
              <div className="avs-card-head">
                <div>
                  <h3>📍 多场景无缝切换</h3>
                  <span className="avs-card-sub">
                    点击目标场景，自动经由「双锚点桥接转场」平滑走入并切入该场景待机
                  </span>
                </div>
                <button
                  type="button"
                  className="avs-tiny-btn"
                  onClick={() => setSubTab('builder')}
                >
                  管理场景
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
                          <span>无锚点</span>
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

            {/* 2. 互动动作指令 */}
            <div className="avs-panel-card">
              <div className="avs-card-head">
                <div>
                  <h3>💖 实时动作指令</h3>
                  <span className="avs-card-sub">
                    点一下触发对应动作，播完自动精准回归锚点并无缝接回待机循环
                  </span>
                </div>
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
                            : '未生成'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. 带货 & 知识 IP 口播段 */}
            <div className="avs-panel-card">
              <div className="avs-card-head">
                <div>
                  <h3>🎙️ 带货与知识 IP 口播（支持 15s / 30s）</h3>
                  <span className="avs-card-sub">
                    单段一镜到底播完核心卖点或干货，并精准回到待机锚点姿态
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
                        <span>{clip.speechScript ? `${countChineseChars(clip.speechScript)}字口播` : '口播脚本'}</span>
                        <span>{clip.videoUrl ? '点击开播' : '未生成'}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4. OBS 推流源、队列管理、实时弹幕 TTS 问答、Webhook 安全鉴权与防刷屏冷却 */}
            <StageLiveControlPanel
              stage={activeStage}
              currentSceneId={currentSceneId}
              switchMode={switchMode}
              queue={queue}
              shortcutClips={shortcutClips}
              logs={logs}
              playerRef={playerRef}
              onTriggerClip={handleTriggerAction}
              onStageUpserted={onStageUpserted}
              onNotify={onNotify}
            />
          </div>
        </section>
      ) : subTab === 'builder' ? (
        /* ==================== TAB 2：场景锚点 & 动作库制作间 ==================== */
        <section ref={tabBodyRef} className="avs-builder-layout">
          <StageHeaderTools
            stage={activeStage}
            onStageUpserted={onStageUpserted}
            onStageDeleted={onStageDeleted}
            onNotify={onNotify}
          />

          {/* 顶部：主播声线锁 & 全局参数 + 新建主播台 */}
          <div className="avs-panel-card avs-stage-meta-bar">
            <div className="avs-meta-field grow">
              <label>角色固定声线锚定（跨段声音一致锁）</label>
              <input
                value={voiceDraft}
                onChange={(e) => setVoiceDraft(e.target.value)}
                onBlur={async () => {
                  if (voiceDraft.trim() !== activeStage.voiceDescriptor) {
                    const res = await api.updateAvatarStage(activeStage.id, {
                      voiceDescriptor: voiceDraft.trim(),
                    });
                    onStageUpserted(res.stage, false);
                    onNotify('已保存角色声线锚定描述');
                  }
                }}
                placeholder="例如：25岁清澈温柔青年女声，吐字清晰，中速自然有亲和力"
              />
            </div>
            <div className="avs-meta-field">
              <label>画幅</label>
              <select
                value={activeStage.aspectRatio}
                onChange={async (e) => {
                  const res = await api.updateAvatarStage(activeStage.id, {
                    aspectRatio: e.target.value as VideoAspectRatio,
                  });
                  onStageUpserted(res.stage, false);
                }}
              >
                {STAGE_RATIOS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div className="avs-meta-field">
              <label>新建其他人物主播台</label>
              <div className="avs-inline-actions">
                <select
                  value={creatingPersonaId}
                  onChange={(e) => setCreatingPersonaId(e.target.value)}
                >
                  <option value="">选择人物…</option>
                  {personas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="avs-tiny-btn primary"
                  disabled={!creatingPersonaId || creatingStage}
                  onClick={() => void handleCreateStage(creatingPersonaId)}
                >
                  <IconPlus size={12} /> 新建
                </button>
                <button
                  type="button"
                  className="avs-tiny-btn"
                  title="把当前主播台的全部场景、景别、指定背景图与动作蓝图一键复刻给选中人物"
                  disabled={!creatingPersonaId || cloningStage}
                  onClick={() => void handleCloneStageToPersona(creatingPersonaId)}
                >
                  {cloningStage ? '克隆中…' : '📋 克隆当前台到此人物'}
                </button>
              </div>
            </div>
          </div>

          <StageVoiceReferenceCard
            stage={activeStage}
            onStageUpserted={onStageUpserted}
            onNotify={onNotify}
          />

          <StageBatchProductionPanel
            stage={activeStage}
            creditCosts={creditCosts}
            onStageUpserted={onStageUpserted}
            onAccountUpdated={onAccountUpdated}
            onRefreshAccount={onRefreshAccount}
            onOpenMemberCenter={onOpenMemberCenter}
            onNotify={onNotify}
          />

          {/* 中部：多场景黄金基准帧管理 */}
          <div className="avs-panel-card">
            <div className="avs-card-head">
              <div>
                <h3>🖼️ 多场景黄金基准帧（Anchor Frames）</h3>
                <span className="avs-card-sub">
                  每个场景锁定 1 张统一半身正视锚点图——该场景所有待机、比心、口播都以此图为首尾圆心，跨场景转场则从场景 A 锚点平滑走到场景 B 锚点
                </span>
              </div>
              <button
                type="button"
                className="avs-tiny-btn primary"
                onClick={() => setNewSceneOpen((v) => !v)}
              >
                <IconPlus size={12} /> 新增场景
              </button>
            </div>

            {newSceneOpen && (
              <div className="avs-inline-form">
                <input
                  placeholder="场景名称（如：全身穿搭展厅 / 户外阳光咖啡角）"
                  value={newSceneName}
                  onChange={(e) => setNewSceneName(e.target.value)}
                />
                <select
                  value={newSceneFraming}
                  onChange={(e) => setNewSceneFraming(e.target.value as StageFramingPreset)}
                  aria-label="新场景构图景别"
                >
                  {FRAMING_PRESET_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      构图景别：{opt.label}
                    </option>
                  ))}
                </select>
                <input
                  placeholder="环境灯光与背景陈设描述（后续也可上传真实背景空景图融合）…"
                  value={newSceneDesc}
                  onChange={(e) => setNewSceneDesc(e.target.value)}
                />
                <button type="button" className="btn-primary" onClick={() => void handleAddScene()}>
                  确认添加（自动配待机与双向转场）
                </button>
              </div>
            )}

            <div className="avs-scenes-grid">
              {activeStage.scenes.map((sc) => {
                const isGenerating = busyAnchorSceneId === sc.id || sc.anchorStatus === 'generating';
                return (
                  <div key={sc.id} className="avs-scene-card">
                    <div className="avs-scene-preview">
                      {sc.anchorImageUrl ? (
                        <img src={sc.anchorImageUrl} alt={sc.name} />
                      ) : (
                        <div className="avs-scene-placeholder">待生成黄金锚点图</div>
                      )}
                      {sc.id === activeStage.defaultSceneId && (
                        <span className="avs-default-badge">主场景</span>
                      )}
                    </div>
                    <div className="avs-scene-body">
                      <div className="avs-scene-title-row">
                        <strong>{sc.name}</strong>
                        {activeStage.scenes.length > 1 && (
                          <button
                            type="button"
                            className="btn-icon-tiny"
                            title="删除场景"
                            onClick={async () => {
                              const res = await api.deleteAvatarStageScene(activeStage.id, sc.id);
                              onStageUpserted(res.stage, false);
                              onNotify(`已删除场景「${sc.name}」`);
                            }}
                          >
                            <IconTrash size={12} />
                          </button>
                        )}
                      </div>
                      <p className="avs-scene-desc">{sc.description}</p>
                      <div className="avs-scene-framing-row">
                        <label className="avs-scene-framing-label">
                          构图景别
                          <select
                            value={sc.framingPreset || 'desk-half'}
                            onChange={async (e) => {
                              const nextFraming = e.target.value as StageFramingPreset;
                              const res = await api.updateAvatarStageScene(activeStage.id, sc.id, {
                                framingPreset: nextFraming,
                              });
                              onStageUpserted(res.stage, false);
                              onNotify(`场景「${sc.name}」构图已切换为 ${FRAMING_PRESET_OPTIONS.find((o) => o.value === nextFraming)?.label || nextFraming}`);
                            }}
                          >
                            {FRAMING_PRESET_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      {sc.backgroundRefUrl && (
                        <div className="avs-bg-ref-strip">
                          <img src={sc.backgroundRefUrl} alt="指定背景参考" />
                          <span>已挂载指定背景图（生成锚点时三图融合）</span>
                          <button
                            type="button"
                            className="btn-icon-tiny"
                            title="移除指定背景图"
                            onClick={async () => {
                              const res = await api.updateAvatarStageScene(activeStage.id, sc.id, {
                                backgroundRefUrl: null,
                              });
                              onStageUpserted(res.stage, false);
                              onNotify('已移除该场景的指定背景图');
                            }}
                          >
                            ×
                          </button>
                        </div>
                      )}
                      {sc.anchorSource === 'persona_face' && (
                        <div className="avs-anchor-fallback-tip">
                          当前为人物锁脸照兜底，建议点击『AI 生成同人锚点』融入真实直播间环境
                        </div>
                      )}
                      {sc.qaReview?.status === 'pending' && (
                        <div className="avs-qa-badge pending">视觉审片中…</div>
                      )}
                      {sc.qaReview?.status === 'pass' && (
                        <div className="avs-qa-badge pass">✓ 审片通过 · {sc.qaReview.summary}</div>
                      )}
                      {sc.qaReview?.status === 'warning' && (
                        <div className="avs-qa-card">
                          <div className="avs-qa-card-head">
                            <strong>⚠ 审片黄牌 · {sc.qaReview.summary}</strong>
                            {sc.qaReview.hasAutoFix && (
                              <button
                                type="button"
                                className="avs-tiny-btn primary"
                                disabled={isGenerating}
                                onClick={() =>
                                  void handleGenerateSceneAnchor(sc.id, { useQaSuggestion: true })
                                }
                              >
                                一键按建议重策
                              </button>
                            )}
                          </div>
                          {sc.qaReview.issues.length > 0 && (
                            <ul className="avs-qa-issues">
                              {sc.qaReview.issues.slice(0, 3).map((iss, idx) => (
                                <li key={`${iss.category}-${idx}`}>
                                  <span>[{iss.category}]</span> {iss.description}
                                  {iss.fixHint ? `（建议：${iss.fixHint}）` : ''}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                      <input
                        className="avs-scene-outfit-input"
                        value={sceneOutfitNotes[sc.id] || ''}
                        onChange={(e) =>
                          setSceneOutfitNotes((prev) => ({ ...prev, [sc.id]: e.target.value }))
                        }
                        placeholder="本场景穿搭说明（选填，留空默认延续主场景同款穿搭）"
                      />
                      {sc.anchorError && <p className="avs-err-line">{sc.anchorError}</p>}
                      <div className="avs-scene-actions">
                        <button
                          type="button"
                          className="avs-tiny-btn primary"
                          disabled={isGenerating}
                          onClick={() => void handleGenerateSceneAnchor(sc.id)}
                        >
                          <IconSparkles size={11} />
                          {isGenerating
                            ? '生成中…'
                            : sc.backgroundRefUrl
                              ? '融合指定背景生锚点'
                              : 'AI 生成同人锚点'}
                        </button>
                        <button
                          type="button"
                          className="avs-tiny-btn"
                          title="上传真实直播间/门店/书房空景图，点击 AI 生成即可将主播无缝置入该背景"
                          onClick={() => {
                            bgUploadTargetSceneRef.current = sc.id;
                            bgUploadRef.current?.click();
                          }}
                        >
                          <IconUpload size={11} /> 指定背景图
                        </button>
                        <button
                          type="button"
                          className="avs-tiny-btn"
                          onClick={() => {
                            anchorUploadTargetSceneRef.current = sc.id;
                            anchorUploadRef.current?.click();
                          }}
                        >
                          <IconUpload size={11} /> 上传锚点
                        </button>
                      </div>
                      <StageSceneEditBar
                        stage={activeStage}
                        scene={sc}
                        onStageUpserted={onStageUpserted}
                        onNotify={onNotify}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 下部：左右分栏动作库编辑 + AI 渲染 */}
          <div className="avs-builder-split">
            {/* 左列：片段列表 */}
            <div className="avs-panel-card avs-clip-list-card">
              <div className="avs-card-head">
                <h3>🎬 动作 / 待机 / 口播 / 转场库</h3>
                <div className="avs-head-btn-row">
                  <button
                    type="button"
                    className={`avs-tiny-btn ${templateLibOpen ? 'primary' : ''}`}
                    onClick={() => setTemplateLibOpen((v) => !v)}
                  >
                    <IconSparkles size={11} /> 动作模板库 ({stageTemplates.length})
                  </button>
                  <button
                    type="button"
                    className="avs-tiny-btn primary"
                    onClick={() => setNewClipOpen((v) => !v)}
                  >
                    <IconPlus size={12} /> 自定义
                  </button>
                </div>
              </div>

              {templateLibOpen && (
                <div className="avs-tpl-drawer">
                  <div className="avs-tpl-controls">
                    <select
                      value={tplSceneId || activeStage.defaultSceneId}
                      onChange={(e) => setTplSceneId(e.target.value)}
                      aria-label="模板添加到哪个场景"
                    >
                      {activeStage.scenes.map((sc) => (
                        <option key={sc.id} value={sc.id}>
                          放入场景：{sc.name}
                        </option>
                      ))}
                    </select>
                    {activeStage.scenes.length > 1 && (
                      <select
                        value={tplTargetSceneId}
                        onChange={(e) => setTplTargetSceneId(e.target.value)}
                        aria-label="跨景别转场目标场景"
                      >
                        <option value="">转场目标（自动选另一场景）</option>
                        {activeStage.scenes
                          .filter((sc) => sc.id !== (tplSceneId || activeStage.defaultSceneId))
                          .map((sc) => (
                            <option key={sc.id} value={sc.id}>
                              转场至：{sc.name}
                            </option>
                          ))}
                      </select>
                    )}
                  </div>
                  <div className="avs-filter-pills">
                    {(
                      ['all', 'general', 'ecommerce', 'fashion-full', 'knowledge', 'transition'] as const
                    ).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className={`avs-filter-pill ${templateCatFilter === cat ? 'active' : ''}`}
                        onClick={() => setTemplateCatFilter(cat)}
                      >
                        {TEMPLATE_CATEGORY_LABELS[cat]}
                      </button>
                    ))}
                  </div>
                  <div className="avs-tpl-list">
                    {stageTemplates
                      .filter((t) => templateCatFilter === 'all' || t.category === templateCatFilter)
                      .map((tpl) => (
                        <div key={tpl.id} className="avs-tpl-item">
                          <div className="avs-tpl-item-main">
                            <strong>{tpl.name}</strong>
                            <div className="avs-tpl-meta">
                              <span>{tpl.durationSec}s</span>
                              <span>·</span>
                              <span>
                                {tpl.recommendedFramings
                                  .map((f) =>
                                    f === 'standing-full'
                                      ? '全身'
                                      : f === 'desk-half'
                                        ? '半身'
                                        : f === 'medium-waist'
                                          ? '齐腰'
                                          : '自定义'
                                  )
                                  .join('/')}
                              </span>
                              {tpl.supportsProductImage && <span className="avs-tpl-tag">可挂商品图</span>}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="avs-tiny-btn primary"
                            disabled={addingTemplateId === tpl.id}
                            onClick={() => void handleAddFromTemplate(tpl)}
                          >
                            {addingTemplateId === tpl.id ? '添加中…' : '+ 添加'}
                          </button>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {newClipOpen && (
                <div className="avs-new-clip-box">
                  <select
                    value={newClipKind}
                    onChange={(e) => {
                      const k = e.target.value as AvatarStageClipKind;
                      setNewClipKind(k);
                      setNewClipDuration(
                        k === 'talking_script'
                          ? 15
                          : k === 'idle_loop'
                            ? 8
                            : k === 'scene_transition'
                              ? 7
                              : 6
                      );
                    }}
                  >
                    <option value="action_clip">指令动作（6~7s · 如比心/点赞/挥手）</option>
                    <option value="talking_script">口播带货 / 知识IP（15s/30s）</option>
                    <option value="idle_loop">待机循环（8~9s）</option>
                    <option value="scene_transition">跨场景无缝转场（7s）</option>
                  </select>
                  <input
                    placeholder="指令显示名（如：双手指赞 / 30秒护肤口播）"
                    value={newClipLabel}
                    onChange={(e) => setNewClipLabel(e.target.value)}
                  />
                  <select
                    value={newClipSceneId}
                    onChange={(e) => setNewClipSceneId(e.target.value)}
                  >
                    {activeStage.scenes.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        起始场景：{sc.name}
                      </option>
                    ))}
                  </select>
                  {newClipKind === 'scene_transition' && (
                    <select
                      value={newClipTargetSceneId}
                      onChange={(e) => setNewClipTargetSceneId(e.target.value)}
                    >
                      <option value="">选择目标场景…</option>
                      {activeStage.scenes
                        .filter((sc) => sc.id !== newClipSceneId)
                        .map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            目标场景：{sc.name}
                          </option>
                        ))}
                    </select>
                  )}
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => void handleAddClip()}
                  >
                    添加指令片段
                  </button>
                </div>
              )}

              <div className="avs-filter-pills">
                {(['all', 'idle_loop', 'action_clip', 'talking_script', 'scene_transition'] as const).map(
                  (k) => (
                    <button
                      key={k}
                      type="button"
                      className={`avs-filter-pill ${kindFilter === k ? 'active' : ''}`}
                      onClick={() => setKindFilter(k)}
                    >
                      {k === 'all' ? '全部' : KIND_LABELS[k]}
                    </button>
                  )
                )}
              </div>

              <div className="avs-clip-list-scroll">
                {filteredClips.map((c) => {
                  const sName = activeStage.scenes.find((s) => s.id === c.sceneId)?.name || '';
                  const tName = c.targetSceneId
                    ? activeStage.scenes.find((s) => s.id === c.targetSceneId)?.name
                    : '';
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`avs-clip-row ${selectedClip?.id === c.id ? 'active' : ''}`}
                      onClick={() => setSelectedClipId(c.id)}
                    >
                      <div className="avs-clip-row-top">
                        <span className={`avs-kind-tag kind-${c.kind}`}>
                          {KIND_LABELS[c.kind]}
                        </span>
                        <strong>{c.commandLabel}</strong>
                        <span className="avs-clip-dur">{c.durationSec}s</span>
                      </div>
                      <div className="avs-clip-row-sub">
                        <span>{tName ? `${sName} → ${tName}` : sName}</span>
                        <span className={c.videoUrl ? 'ok' : ''}>
                          {c.generationStatus === 'generating'
                            ? '渲染中…'
                            : c.videoUrl
                              ? c.seamReport
                                ? `✓ 无缝 ${c.seamReport.seamScore}`
                                : '✓ 已生成'
                              : '待生成'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 右列：片段详情与生成 */}
            {selectedClip && (
              <div className="avs-panel-card avs-clip-editor-card">
                <div className="avs-card-head">
                  <div>
                    <h3>{selectedClip.title}</h3>
                    <span className="avs-card-sub">
                      指令码：<code>{selectedClip.commandKey}</code> ·{' '}
                      {selectedClip.kind === 'scene_transition'
                        ? '首帧锁源场景锚点，尾帧锁目标场景锚点'
                        : '首尾帧双锁当前场景黄金基准帧（回环零跳帧）'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn-icon-tiny"
                    title="删除该片段"
                    onClick={async () => {
                      const res = await api.deleteAvatarStageClip(activeStage.id, selectedClip.id);
                      onStageUpserted(res.stage, false);
                      onNotify('已删除该片段');
                    }}
                  >
                    <IconTrash size={14} />
                  </button>
                </div>

                <div className="avs-form-grid">
                  <div className="avs-form-field">
                    <label>指令按钮名</label>
                    <input
                      value={clipLabelDraft}
                      onChange={(e) => setClipLabelDraft(e.target.value)}
                      onBlur={() => void handleSaveSelectedClip()}
                    />
                  </div>
                  <div className="avs-form-field">
                    <label>API 指令键 (commandKey)</label>
                    <input
                      value={clipKeyDraft}
                      onChange={(e) => setClipKeyDraft(e.target.value)}
                      onBlur={() => void handleSaveSelectedClip()}
                    />
                  </div>
                  <div className="avs-form-field">
                    <label>时长（MiniMax ≤15s · Seedance ≤30s）</label>
                    <div className="avs-dur-chips">
                      {STAGE_DURATIONS.map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          className={`avs-dur-chip ${selectedClip.durationSec === sec ? 'active' : ''}`}
                          onClick={() => void handleSaveSelectedClip({ durationSec: sec })}
                        >
                          {sec}s
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="avs-form-field">
                    <label>清晰度（按当前 {selectedClip.durationSec}s 阶梯计费）</label>
                    <div className="avs-dur-chips">
                      {STAGE_RESOLUTIONS.map((r) => {
                        const costInfo = getClientDurationCreditBreakdown(
                          creditCosts,
                          r,
                          selectedClip.durationSec
                        );
                        return (
                          <button
                            key={r}
                            type="button"
                            className={`avs-dur-chip ${selectedClip.resolution === r ? 'active' : ''}`}
                            onClick={() => void handleSaveSelectedClip({ resolution: r })}
                            title={`${r.toUpperCase()} 基础 ${costInfo.baseCost}分 × ${costInfo.multiplier}x`}
                          >
                            {r.toUpperCase()} ({costInfo.totalCost}分)
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="avs-form-field">
                  <label>表演动作与镜头剧本</label>
                  <textarea
                    rows={3}
                    value={clipSynopsisDraft}
                    onChange={(e) => setClipSynopsisDraft(e.target.value)}
                    onBlur={() => void handleSaveSelectedClip()}
                  />
                </div>

                {selectedClip.kind !== 'idle_loop' && (
                  <div className="avs-form-field">
                    <div className="avs-label-between">
                      <label>口播逐字稿（可选 · 严格按 4.0~4.5 字/秒自然语速）</label>
                      <span
                        className={`avs-char-meter ${
                          speechCount > recommendedMaxChars ? 'over' : ''
                        }`}
                      >
                        当前 {speechCount} 字（{selectedClip.durationSec}s 建议 {recommendedMinChars}～{recommendedMaxChars} 字）
                      </span>
                    </div>
                    <textarea
                      rows={3}
                      placeholder="输入主播这一段要说的话（带货卖点 / 知识干货 / 互动台词）…"
                      value={clipSpeechDraft}
                      onChange={(e) => setClipSpeechDraft(e.target.value)}
                      onBlur={() => void handleSaveSelectedClip()}
                    />
                  </div>
                )}

                <div className="avs-toggles-row">
                  <label className="avs-check-toggle">
                    <input
                      type="checkbox"
                      checked={selectedClip.strictFirstLastFrame}
                      onChange={(e) =>
                        void handleSaveSelectedClip({ strictFirstLastFrame: e.target.checked })
                      }
                    />
                    <span>首尾锚点双锁（FL2V 零跳帧核心）</span>
                  </label>
                  <label className="avs-check-toggle">
                    <input
                      type="checkbox"
                      checked={selectedClip.autoPolishEdges}
                      onChange={(e) =>
                        void handleSaveSelectedClip({ autoPolishEdges: e.target.checked })
                      }
                    />
                    <span>自动关键帧对齐 + 音频微平滑（零停顿封装）</span>
                  </label>
                  {(selectedClip.kind === 'action_clip' ||
                    selectedClip.kind === 'talking_script') && (
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      onClick={() => productUploadRef.current?.click()}
                    >
                      <IconUpload size={11} />
                      {selectedClip.extraProductImageUrl ? '更换带货商品图' : '挂载带货商品图'}
                    </button>
                  )}
                </div>

                {selectedClip.extraProductImageUrl && (
                  <div className="avs-product-fl2v-hint">
                    提示：当前已挂载商品参考图，渲染引擎会自动切换为多图商品参考模式，不再强制首尾像素双锁，建议保持开启「自动关键帧对齐」结尾微校准。
                  </div>
                )}

                {selectedClip.extraProductImageUrl && (
                  <div className="avs-product-preview-bar">
                    <img src={selectedClip.extraProductImageUrl} alt="商品参考图" />
                    <span>已挂载真实带货商品图（渲染时主播将手持展示此商品）</span>
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      onClick={() => void handleSaveSelectedClip({ extraProductImageUrl: null })}
                    >
                      移除
                    </button>
                  </div>
                )}

                {selectedClip.generationError && (
                  <div className="avs-err-banner">{selectedClip.generationError}</div>
                )}

                {selectedClip.directorSummary && (
                  <div className="avs-director-note">
                    <strong>导演编排说明：</strong>
                    {selectedClip.directorSummary}
                  </div>
                )}

                <StageStoryBeatsDirectorBox
                  stageId={activeStage.id}
                  clip={selectedClip}
                  onStageUpserted={onStageUpserted}
                  onNotify={onNotify}
                />

                <div className="avs-editor-actions">
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={busyClipId === selectedClip.id}
                    onClick={() => void handlePlanClip(selectedClip)}
                  >
                    <IconRefresh size={13} />
                    {busyClipId === selectedClip.id ? '策划中…' : 'AI 策划闭环剧本'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={busyClipId === selectedClip.id}
                    onClick={() => void handleDemoPreviewSingle(selectedClip)}
                  >
                    ⚡ 免费无缝预演
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={selectedClip.generationStatus === 'generating'}
                    onClick={() => void handleGenerateAiClip(selectedClip)}
                  >
                    <IconSparkles size={13} />
                    {selectedClip.generationStatus === 'generating'
                      ? selectedClip.generationProgressStage || 'AI 渲染中…'
                      : (() => {
                          const cost = getClientDurationCreditBreakdown(
                            creditCosts,
                            selectedClip.resolution,
                            selectedClip.durationSec
                          );
                          return `AI 生成视频（${cost.totalCost} 积分 · ${cost.tierLabel}）`;
                        })()}
                  </button>
                </div>

                {selectedClip.videoUrl && (
                  <div className="avs-single-preview">
                    <video
                      key={selectedClip.videoUrl}
                      src={selectedClip.videoUrl}
                      controls
                      loop
                      playsInline
                    />
                    <div className="avs-preview-meta-col">
                      {selectedClip.seamReport && (
                        <div className={`avs-seam-report grade-${selectedClip.seamReport.grade}`}>
                          <strong>
                            无缝度评分：{selectedClip.seamReport.seamScore}/100（首帧{' '}
                            {selectedClip.seamReport.startMatchScore} · 尾帧{' '}
                            {selectedClip.seamReport.endMatchScore}
                            {typeof selectedClip.seamReport.maxPixelShiftPx === 'number'
                              ? ` · 位移 ${selectedClip.seamReport.maxPixelShiftPx}px`
                              : ''}
                            {typeof selectedClip.seamReport.fullResPsnrDb === 'number'
                              ? ` · PSNR ${selectedClip.seamReport.fullResPsnrDb}dB`
                              : ''}
                            ）
                          </strong>
                          <p>{selectedClip.seamReport.note}</p>
                        </div>
                      )}

                      {selectedClip.qaReview?.status === 'pending' && (
                        <div className="avs-qa-badge pending">正在对首/中/尾三帧执行异步视觉审片…</div>
                      )}
                      {selectedClip.qaReview?.status === 'pass' && (
                        <div className="avs-qa-badge pass">
                          ✓ 视觉审片通过 · {selectedClip.qaReview.summary}
                        </div>
                      )}
                      {selectedClip.qaReview?.status === 'warning' && (
                        <div className="avs-qa-card">
                          <div className="avs-qa-card-head">
                            <strong>⚠ 视觉审片黄牌 · {selectedClip.qaReview.summary}</strong>
                            <button
                              type="button"
                              className="avs-tiny-btn primary"
                              disabled={busyClipId === selectedClip.id}
                              onClick={() =>
                                void handlePlanClip(selectedClip, { useQaSuggestion: true })
                              }
                            >
                              {busyClipId === selectedClip.id ? '重策中…' : '一键按建议重策'}
                            </button>
                          </div>
                          {selectedClip.qaReview.issues.length > 0 && (
                            <ul className="avs-qa-issues">
                              {selectedClip.qaReview.issues.map((iss, idx) => (
                                <li key={`${iss.category}-${idx}`}>
                                  <span>[{iss.category}]</span> {iss.description}
                                  {iss.fixHint ? `（建议：${iss.fixHint}）` : ''}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {selectedClip.candidates && selectedClip.candidates.length > 0 && (
                  <div className="avs-candidates-bar">
                    <div className="avs-candidates-head">
                      <strong>
                        历史版本（{selectedClip.candidates.length}/8 · 点击一键切换 / 回滚）
                      </strong>
                    </div>
                    <div className="avs-candidates-strip">
                      {selectedClip.candidates.map((cand, idx) => {
                        const isSelected =
                          selectedClip.selectedCandidateId === cand.id ||
                          (!selectedClip.selectedCandidateId &&
                            selectedClip.videoUrl === cand.videoUrl);
                        return (
                          <button
                            key={cand.id}
                            type="button"
                            className={`avs-candidate-card ${isSelected ? 'active' : ''}`}
                            onClick={() =>
                              void handleSelectClipCandidate(selectedClip.id, cand.id)
                            }
                          >
                            <div className="avs-candidate-thumb">
                              {cand.coverImageUrl ? (
                                <img src={cand.coverImageUrl} alt={`版本 ${idx + 1}`} />
                              ) : (
                                <span>V{selectedClip.candidates!.length - idx}</span>
                              )}
                              <span className="avs-candidate-tag">
                                {cand.isDemo ? '演练' : 'AI'}
                              </span>
                              {cand.qaReview?.status === 'warning' && (
                                <span className="avs-candidate-qa-dot warning" title="审片黄牌">
                                  !
                                </span>
                              )}
                            </div>
                            <div className="avs-candidate-info">
                              <strong>
                                {isSelected ? '● 当前版本' : `版本 #${selectedClip.candidates!.length - idx}`}
                              </strong>
                              <span>
                                {cand.resolution.toUpperCase()} · {cand.durationSec}s
                                {cand.seamReport ? ` · 无缝${cand.seamReport.seamScore}` : ''}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      ) : (
        /* ==================== TAB 3：离线口播节目单 & 一键无缝合片 ==================== */
        <section ref={tabBodyRef} className="avs-seq-layout">
          <div className="avs-panel-card">
            <div className="avs-card-head">
              <div>
                <h3>📚 可用已就绪素材</h3>
                <span className="avs-card-sub">
                  点击添加到右侧离线节目单，跨场景会自动补插对应的无缝桥接转场
                </span>
              </div>
              {readyClipsCount < totalClipsCount && (
                <button
                  type="button"
                  className="avs-tiny-btn primary"
                  disabled={demoPacking}
                  onClick={() => void handleBuildFullDemoPack()}
                >
                  {demoPacking ? '合成中…' : '⚡ 一键补齐演练素材'}
                </button>
              )}
            </div>
            <div className="avs-seq-pool">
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
                    <span className={`avs-kind-tag kind-${c.kind}`}>{KIND_LABELS[c.kind]}</span>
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
                <h3>🎞️ 离线成片节目单（自动跨场景补转场）</h3>
                <span className="avs-card-sub">
                  适合制作完整 60s～180s 带货 / 知识 IP 离线成片，一键拼接导出 MP4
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
                      ? '已自动填充标准「待机 → 比心 → 口播 → 切场景互动」示例节目单'
                      : '请先生成至少 1 条视频片段'
                  );
                }}
              >
                一键填标准模板
              </button>
            </div>

            <div className="avs-seq-list">
              {seqClipIds.length === 0 ? (
                <div className="avs-log-empty">
                  从左侧点击添加片段，或点右上角「一键填标准模板」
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
        </section>
      )}
    </main>
  );
};
