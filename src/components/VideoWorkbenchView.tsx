import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  AccountProfile,
  PersonaEntity,
  PoseLibraryItemPublic,
  VideoAspectRatio,
  VideoCandidate,
  VideoClipEntity,
  VideoCreditCosts,
  VideoReferenceSlot,
  VideoResolution,
  VisualStylePresetPublic,
} from '../types.js';
import { VisualStyleTopbarSwitcher } from './VisualStylePicker.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import { PosePickerModal } from './PosePickerModal.js';
import { doesVideoClipMatchPersona } from '../utils/personaWorkspace.js';
import {
  IconAlert,
  IconCheck,
  IconClose,
  IconDownload,
  IconFilm,
  IconGrip,
  IconImagePlus,
  IconLink,
  IconPlay,
  IconPlus,
  IconRefresh,
  IconSparkles,
  IconSunMoon,
  IconTrash,
  IconUpload,
  IconUsers,
} from './Icons.js';

export interface VideoWorkbenchViewProps {
  clips: VideoClipEntity[];
  activeClipId: string;
  personas: PersonaEntity[];
  activePersona?: PersonaEntity | null;
  visualStyles: VisualStylePresetPublic[];
  creditCosts: VideoCreditCosts;
  theme: 'atelier-light' | 'darkroom';
  onToggleTheme: () => void;
  onSelectPersona?: (personaId: string) => void;
  onCreateIp?: () => void;
  onSelectClip: (clipId: string) => void;
  onClipUpserted: (clip: VideoClipEntity, select?: boolean) => void;
  onClipDeleted: (clipId: string) => void;
  onAccountUpdated: (user: AccountProfile) => void;
  onRefreshAccount: () => void;
  onOpenMemberCenter: () => void;
  onNotify: (msg: string) => void;
}

const ASPECT_RATIO_OPTIONS: VideoAspectRatio[] = ['9:16', '16:9', '1:1', '3:4', '4:3'];
const DURATION_OPTIONS = [4, 5, 8, 10, 15, 20, 30];
const RESOLUTION_OPTIONS: VideoResolution[] = ['480p', '720p', '1080p'];

const QUICK_DIRECTOR_PILLS: Array<{ label: string; instruction: string }> = [
  {
    label: '⚡ 节奏更紧凑',
    instruction: '请把分镜节奏调整得更干练紧凑，去掉冗余铺垫，加强镜头切换与情绪张力。',
  },
  {
    label: '🎭 强化微表情',
    instruction: '请细化主角的眼神变化、呼吸停顿和手部微动作，让表演更真实克制有电影感。',
  },
  {
    label: '🎥 增强运镜推拉',
    instruction: '请优化景别递进（中景建立关系后缓推至近景或特写），让镜头运动更流畅高级。',
  },
  {
    label: '💬 精简台词留气口',
    instruction: '请精简人物台词，留出自然的无台词眼神反应气口，避免口型过密。',
  },
  {
    label: '✨ 电影光影氛围',
    instruction: '请加强场景环境光影层次与氛围感，突出人物立体轮廓与质感。',
  },
  {
    label: '🎙️ 固定机位口播带货',
    instruction:
      '请改为真人感固定机位中近景口播/带货风格：面向镜头自然眼神交流、语速约4.2字/秒、配合重点手势与商品展示动作，首尾留自然微笑气口。',
  },
];

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片文件失败'));
    reader.readAsDataURL(file);
  });
}

function getPersonaPreviewUrl(persona: PersonaEntity): string | undefined {
  const face = persona.variants.find(
    (v) => v.id === persona.faceLockVariantId || v.isFaceLockMaster
  );
  const turn = persona.variants.find((v) => !v.isFaceLockMaster);
  return (
    face?.committedImageUrl ||
    face?.candidates[0]?.imageUrl ||
    persona.coverImageUrl ||
    turn?.committedImageUrl ||
    turn?.candidates[0]?.imageUrl
  );
}

function formatSlotSourceBadge(source: VideoReferenceSlot['source']): string {
  switch (source) {
    case 'tail_frame':
      return '尾帧承接';
    case 'persona_face':
      return '锁脸照';
    case 'persona_turnaround':
      return '三视图';
    case 'persona_candidate':
      return '人物图';
    default:
      return '参考图';
  }
}

export const VideoWorkbenchView: React.FC<VideoWorkbenchViewProps> = ({
  clips,
  activeClipId,
  personas,
  activePersona,
  visualStyles,
  creditCosts,
  theme,
  onToggleTheme,
  onSelectPersona,
  onCreateIp,
  onSelectClip,
  onClipUpserted,
  onClipDeleted,
  onAccountUpdated,
  onRefreshAccount,
  onOpenMemberCenter,
  onNotify,
}) => {
  const [stageTab, setStageTab] = useState<'plan' | 'preview'>('plan');
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [synopsisDraft, setSynopsisDraft] = useState('');
  const [refineInstruction, setRefineInstruction] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [planning, setPlanning] = useState(false);
  const [continuing, setContinuing] = useState(false);
  const [personaPickerOpen, setPersonaPickerOpen] = useState(false);
  const [posePickerOpen, setPosePickerOpen] = useState(false);
  const [confirmDeleteSlotIdx, setConfirmDeleteSlotIdx] = useState<number | null>(null);
  const [dragFromIdx, setDragFromIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);
  const [replaceTargetIdx, setReplaceTargetIdx] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [filterByActivePersona, setFilterByActivePersona] = useState(false);
  const replaceFileInputRef = useRef<HTMLInputElement | null>(null);

  const visibleClips = useMemo(() => {
    if (!filterByActivePersona || !activePersona) return clips;
    return clips.filter((c) => doesVideoClipMatchPersona(c, activePersona.id));
  }, [clips, filterByActivePersona, activePersona]);

  const activePersonaClipsCount = useMemo(
    () =>
      activePersona
        ? clips.filter((c) => doesVideoClipMatchPersona(c, activePersona.id)).length
        : clips.length,
    [clips, activePersona]
  );

  const activeClip = useMemo(
    () => visibleClips.find((c) => c.id === activeClipId) || visibleClips[0] || null,
    [visibleClips, activeClipId]
  );

  useEffect(() => {
    if (!activeClip) {
      setSynopsisDraft('');
      setTitleDraft('');
      setSelectedCandidateId(null);
      setConfirmDeleteSlotIdx(null);
      return;
    }
    setSynopsisDraft(activeClip.synopsis || '');
    setTitleDraft(activeClip.title || '');
    setConfirmDeleteSlotIdx(null);
    setSelectedCandidateId((prev) => {
      if (prev && activeClip.candidates.some((c) => c.id === prev)) return prev;
      return activeClip.committedCandidateId || activeClip.candidates[0]?.id || null;
    });
  }, [activeClip?.id]);

  // 渲染计时器
  const isActiveGenerating = activeClip?.generationStatus === 'generating';
  useEffect(() => {
    if (!isActiveGenerating) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isActiveGenerating, activeClip?.id]);

  // 自动轮询所有渲染中的视频片段
  const generatingIdsKey = clips
    .filter((c) => c.generationStatus === 'generating')
    .map((c) => c.id)
    .join(',');

  useEffect(() => {
    if (!generatingIdsKey) return;
    const ids = generatingIdsKey.split(',').filter(Boolean);
    const timer = window.setInterval(async () => {
      for (const id of ids) {
        try {
          const res = await api.getVideoClip(id);
          onClipUpserted(res.clip, false);
          if (res.clip.generationStatus === 'ready') {
            onRefreshAccount();
            onNotify(`「${res.clip.title}」视频已生成完成`);
          } else if (res.clip.generationStatus === 'error') {
            onRefreshAccount();
            onNotify(`「${res.clip.title}」生成失败，已自动退回积分`);
          }
        } catch {
          // ignore transient poll error
        }
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [generatingIdsKey, onClipUpserted, onRefreshAccount, onNotify]);

  const activeCandidate: VideoCandidate | null = useMemo(() => {
    if (!activeClip || activeClip.candidates.length === 0) return null;
    if (selectedCandidateId) {
      const hit = activeClip.candidates.find((c) => c.id === selectedCandidateId);
      if (hit) return hit;
    }
    if (activeClip.committedCandidateId) {
      const committed = activeClip.candidates.find(
        (c) => c.id === activeClip.committedCandidateId
      );
      if (committed) return committed;
    }
    return activeClip.candidates[0] || null;
  }, [activeClip, selectedCandidateId]);

  const activeCreditCost = activeClip ? creditCosts[activeClip.resolution] ?? 5 : 5;

  const handleCreateNewClip = useCallback(
    async (personaIds: string[] = []) => {
      try {
        if (personaIds.length === 1 && personaIds[0]) {
          onSelectPersona?.(personaIds[0]);
        }
        const res = await api.createVideoClip({
          personaIds,
          aspectRatio: '9:16',
          durationSec: 5,
          resolution: '480p',
        });
        onClipUpserted(res.clip, true);
        setStageTab('plan');
        onNotify(personaIds.length ? '已创建人物视频片段并自动挂载人物图' : '已新建空白视频片段');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '新建视频片段失败');
      }
    },
    [onClipUpserted, onNotify, onSelectPersona]
  );

  const handlePatchClip = useCallback(
    async (
      patch: Parameters<typeof api.updateVideoClip>[1],
      toastMsg?: string
    ) => {
      if (!activeClip) return;
      try {
        const res = await api.updateVideoClip(activeClip.id, patch);
        onClipUpserted(res.clip, false);
        if (toastMsg) onNotify(toastMsg);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '更新片段设置失败');
      }
    },
    [activeClip, onClipUpserted, onNotify]
  );

  const handleTogglePersonaRef = useCallback(
    async (persona: PersonaEntity) => {
      if (!activeClip) return;
      const alreadyLinked =
        activeClip.referencedPersonaIds.includes(persona.id) ||
        activeClip.referenceSlots.some((s) => s.personaId === persona.id);
      if (alreadyLinked) {
        await handlePatchClip(
          { removePersonaId: persona.id },
          `已移除人物「${persona.name}」的参考槽位`
        );
      } else {
        const hasImg = Boolean(getPersonaPreviewUrl(persona));
        await handlePatchClip(
          { addPersonaIds: [persona.id] },
          hasImg
            ? `已引用人物「${persona.name}」并挂载其锁脸/造型图`
            : `已关联人物「${persona.name}」人设（建议先为其生成定妆照以锁定长相）`
        );
      }
    },
    [activeClip, handlePatchClip]
  );

  const handleAttachPoseSlot = useCallback(
    async (pose: PoseLibraryItemPublic) => {
      if (!activeClip) return;
      if (activeClip.referenceSlots.length >= 9) {
        onNotify('参考图已达 9 张上限，请先移除一张再添加姿势参考');
        return;
      }
      const nextSlot: VideoReferenceSlot = {
        id: `pose-${pose.id}-${Date.now().toString(36)}`,
        name: `姿势参考：${pose.title}`,
        imageUrl: pose.imageUrl,
        source: 'upload',
      };
      try {
        const res = await api.updateVideoClip(activeClip.id, {
          referenceSlots: [...activeClip.referenceSlots, nextSlot],
        });
        onClipUpserted(res.clip, false);
        onNotify(`已将姿势「${pose.title}」加入视频参考槽位`);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '添加姿势参考失败');
      }
    },
    [activeClip, onClipUpserted, onNotify]
  );

  const handleUploadNewRef = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file || !activeClip) return;
      try {
        const dataUrl = await fileToDataUrl(file);
        const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 28) || '参考素材';
        const res = await api.uploadVideoReference(activeClip.id, {
          dataUrl,
          name: cleanName,
        });
        onClipUpserted(res.clip, false);
        onNotify(`已挂载参考图「${cleanName}」`);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '上传参考图失败');
      }
    },
    [activeClip, onClipUpserted, onNotify]
  );

  const handleReplaceSlotFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file || !activeClip || replaceTargetIdx === null) return;
      const targetIdx = replaceTargetIdx;
      setReplaceTargetIdx(null);
      try {
        const dataUrl = await fileToDataUrl(file);
        const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 28) || '替换参考图';
        const res = await api.uploadVideoReference(activeClip.id, {
          dataUrl,
          name: cleanName,
          replaceSlotIndex: targetIdx,
        });
        onClipUpserted(res.clip, false);
        onNotify(`已替换第 ${targetIdx + 1} 张参考图`);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '替换参考图失败');
      }
    },
    [activeClip, replaceTargetIdx, onClipUpserted, onNotify]
  );

  const handleReorderSlots = useCallback(
    async (fromIdx: number, toIdx: number) => {
      if (!activeClip || fromIdx === toIdx) return;
      const next = activeClip.referenceSlots.slice();
      const [moved] = next.splice(fromIdx, 1);
      if (!moved) return;
      next.splice(toIdx, 0, moved);
      await handlePatchClip({ referenceSlots: next }, '已更新参考图顺位');
    },
    [activeClip, handlePatchClip]
  );

  const handleConfirmDeleteSlot = useCallback(
    async (idx: number) => {
      if (!activeClip) return;
      const next = activeClip.referenceSlots.filter((_, i) => i !== idx);
      setConfirmDeleteSlotIdx(null);
      await handlePatchClip({ referenceSlots: next }, '已移除该参考图槽位');
    },
    [activeClip, handlePatchClip]
  );

  const handleRunDirectorPlan = useCallback(
    async (customInstruction?: string) => {
      if (!activeClip || planning) return;
      const inst = (customInstruction ?? refineInstruction).trim() || synopsisDraft.trim();
      if (!inst) {
        onNotify('请先输入一句话剧情想法或导演调整指令');
        return;
      }
      setPlanning(true);
      try {
        const res = await api.planVideoClip(activeClip.id, {
          synopsis: synopsisDraft.trim() || inst,
          instruction: inst,
        });
        onClipUpserted(res.clip, false);
        if (!customInstruction) setRefineInstruction('');
        onNotify('分镜方案已更新，可直接点击生成视频');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '导演拆镜策划失败');
      } finally {
        setPlanning(false);
      }
    },
    [activeClip, planning, refineInstruction, synopsisDraft, onClipUpserted, onNotify]
  );

  const handleGenerateVideo = useCallback(async () => {
    if (!activeClip || activeClip.generationStatus === 'generating') return;
    try {
      const res = await api.generateVideoClip(activeClip.id, {
        synopsis: synopsisDraft.trim() || undefined,
      });
      onClipUpserted(res.clip, false);
      if (res.account) onAccountUpdated(res.account);
      setStageTab('preview');
      onNotify(`已提交渲染任务（本次消耗 ${res.creditsCost} 积分），请稍候…`);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 402 || err.code === 'QUOTA_EXCEEDED')) {
        onNotify(err.message);
        onOpenMemberCenter();
        return;
      }
      onNotify(err instanceof Error ? err.message : '发起视频生成失败');
    }
  }, [
    activeClip,
    synopsisDraft,
    onClipUpserted,
    onAccountUpdated,
    onOpenMemberCenter,
    onNotify,
  ]);

  const handleContinueFromTail = useCallback(async () => {
    if (!activeClip || !activeCandidate || continuing) return;
    setContinuing(true);
    try {
      const res = await api.continueVideoClip(activeClip.id, {
        candidateId: activeCandidate.id,
      });
      onClipUpserted(res.clip, true);
      setStageTab('plan');
      onNotify(
        res.tailFrameExtracted
          ? '已提取上一段尾帧并创建续拍片段，可直接描述下一段动作'
          : '已创建续拍片段并继承主角配置'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '创建续拍片段失败');
    } finally {
      setContinuing(false);
    }
  }, [activeClip, activeCandidate, continuing, onClipUpserted, onNotify]);

  const handleDeleteClip = useCallback(
    async (clipId: string) => {
      try {
        await api.deleteVideoClip(clipId);
        onClipDeleted(clipId);
        onNotify('已删除该视频片段');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '删除失败');
      }
    },
    [onClipDeleted, onNotify]
  );

  const handleStyleSelect = useCallback(
    async (preset: VisualStylePresetPublic) => {
      await handlePatchClip(
        { visualStyle: { category: preset.category, presetId: preset.id } },
        `片段画风已切换为「${preset.shortLabel}」`
      );
    },
    [handlePatchClip]
  );

  return (
    <main className="vwb-shell">
      {/* 隐藏文件选择框：原位替换参考图 */}
      <input
        ref={replaceFileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleReplaceSlotFile}
      />

      {/* 与人物画布完全等高对齐的统一顶部栏 */}
      <header className="stage-topbar vwb-topbar">
        <div className="stage-heading">
          {activeClip ? (
            <input
              className="vwb-title-input"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                const clean = titleDraft.trim();
                if (clean && clean !== activeClip.title) {
                  void handlePatchClip({ title: clean });
                }
              }}
              aria-label="视频片段标题"
            />
          ) : (
            <h1 className="stage-serif-title">视频工作台</h1>
          )}

          {onSelectPersona && (
            <PersonaSwitcher
              variant="pill"
              personas={personas}
              activePersona={activePersona || null}
              onSelectPersona={onSelectPersona}
              onCreatePersona={onCreateIp}
              testId="video-workbench-persona-switcher"
            />
          )}

          {activeClip && (
            <div className="workspace-mode-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={stageTab === 'plan'}
                className={`workspace-mode-tab ${stageTab === 'plan' ? 'active' : ''}`}
                onClick={() => setStageTab('plan')}
              >
                <IconSparkles size={12} /> 导演策划与参考
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={stageTab === 'preview'}
                className={`workspace-mode-tab ${stageTab === 'preview' ? 'active' : ''}`}
                onClick={() => setStageTab('preview')}
              >
                <IconPlay size={11} /> 成片预览
                {activeClip.candidates.length > 0 && (
                  <span className="vwb-tab-count">{activeClip.candidates.length}</span>
                )}
                {isActiveGenerating && <span className="vwb-live-dot" />}
              </button>
            </div>
          )}

          {activeClip && visualStyles.length > 0 && (
            <VisualStyleTopbarSwitcher
              styles={visualStyles}
              value={activeClip.visualStyle}
              disabled={isActiveGenerating}
              onSelect={(preset) => void handleStyleSelect(preset)}
            />
          )}
        </div>

        <div className="topbar-tools vwb-topbar-tools">
          {activeClip ? (
            <div className="vwb-params-strip">
              <select
                className="vwb-param-select"
                value={activeClip.aspectRatio}
                disabled={isActiveGenerating}
                title="视频画幅比例"
                onChange={(e) =>
                  void handlePatchClip({ aspectRatio: e.target.value as VideoAspectRatio })
                }
              >
                {ASPECT_RATIO_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>

              <span className="vwb-param-divider" aria-hidden="true" />

              <select
                className="vwb-param-select"
                value={activeClip.durationSec}
                disabled={isActiveGenerating}
                title="视频时长"
                onChange={(e) =>
                  void handlePatchClip({ durationSec: Number(e.target.value) })
                }
              >
                {DURATION_OPTIONS.map((d) => (
                  <option key={d} value={d}>
                    {d}秒
                  </option>
                ))}
              </select>

              <span className="vwb-param-divider" aria-hidden="true" />

              <select
                className="vwb-param-select"
                value={activeClip.resolution}
                disabled={isActiveGenerating}
                title="清晰度与积分消耗"
                onChange={(e) =>
                  void handlePatchClip({ resolution: e.target.value as VideoResolution })
                }
              >
                {RESOLUTION_OPTIONS.map((res) => (
                  <option key={res} value={res}>
                    {res.toUpperCase()} · {creditCosts[res] ?? 5}分
                  </option>
                ))}
              </select>

              <button
                type="button"
                className="btn-flat primary vwb-gen-cta"
                disabled={isActiveGenerating || planning}
                onClick={() => void handleGenerateVideo()}
              >
                <IconFilm size={13} />
                {isActiveGenerating
                  ? `渲染中 ${elapsedSec}s…`
                  : `生成视频 · ${activeCreditCost}积分`}
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn-flat vwb-topbar-new-btn"
              onClick={() => void handleCreateNewClip(activePersona ? [activePersona.id] : [])}
            >
              <IconPlus size={13} /> {activePersona ? `以「${activePersona.name}」新建片段` : '新建片段'}
            </button>
          )}

          <div className="white-pill-group">
            <button
              type="button"
              className="icon-pill-btn"
              title={theme === 'atelier-light' ? '切换暗房主题' : '切换瓷白主题'}
              onClick={onToggleTheme}
            >
              <IconSunMoon />
            </button>
            <LanguageSwitcher />
          </div>
        </div>
      </header>

      {/* 轻量横向片段序列带（支持一键按当前数字人筛选，不丢弃旧自由片段） */}
      {clips.length > 0 && (
        <div className="vwb-clip-ribbon" aria-label="视频片段序列">
          {activePersona && (
            <button
              type="button"
              className={`vwb-ribbon-filter-btn ${filterByActivePersona ? 'active' : ''}`}
              title={
                filterByActivePersona
                  ? '点击查看全部视频片段'
                  : `点击仅看与「${activePersona.name}」相关的片段`
              }
              onClick={() => setFilterByActivePersona((v) => !v)}
            >
              {filterByActivePersona
                ? `仅看 ${activePersona.name} (${activePersonaClipsCount})`
                : `全部 (${clips.length})`}
            </button>
          )}
          <div className="vwb-clip-ribbon-scroll">
            {visibleClips.map((clip, idx) => {
              const isSelected = clip.id === activeClip?.id;
              const thumb =
                clip.candidates[0]?.coverImageUrl || clip.referenceSlots[0]?.imageUrl;
              return (
                <div
                  key={clip.id}
                  role="button"
                  tabIndex={0}
                  className={`vwb-ribbon-pill ${isSelected ? 'active' : ''}`}
                  onClick={() => onSelectClip(clip.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectClip(clip.id);
                    }
                  }}
                >
                  <div className="vwb-ribbon-thumb">
                    {thumb ? (
                      <img src={thumb} alt={clip.title} />
                    ) : (
                      <IconFilm size={13} />
                    )}
                    {clip.generationStatus === 'generating' && (
                      <span className="vwb-clip-status-badge generating" />
                    )}
                    {clip.generationStatus === 'ready' && clip.committedVideoUrl && (
                      <span className="vwb-clip-status-badge ready">
                        <IconCheck size={8} />
                      </span>
                    )}
                  </div>
                  <div className="vwb-ribbon-meta">
                    <div className="vwb-ribbon-name">
                      <span className="vwb-ribbon-idx">#{visibleClips.length - idx}</span>
                      <span>{clip.title}</span>
                    </div>
                    <div className="vwb-ribbon-sub">
                      {clip.aspectRatio} · {clip.durationSec}s · {clip.resolution.toUpperCase()}
                      {clip.continueFromClipId && (
                        <span className="vwb-continue-tag">续拍</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="vwb-clip-del-btn"
                    title="删除此片段"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeleteClip(clip.id);
                    }}
                  >
                    <IconTrash size={12} />
                  </button>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="vwb-ribbon-new-btn"
            onClick={() => void handleCreateNewClip(activePersona ? [activePersona.id] : [])}
            title={activePersona ? `以「${activePersona.name}」为主角新建视频片段` : '新建空白视频片段'}
          >
            <IconPlus size={13} /> 新建片段
          </button>
        </div>
      )}

      {/* 统一瓷白主工作舞台 */}
      <section className="vwb-stage">
        {!activeClip ? (
          <div className="vwb-empty-stage">
            <div className="artwork-frame empty-champagne vwb-empty-hero">
              <div className="vwb-empty-hero-inner">
                <div className="vwb-hero-top">
                  <div className="champagne-top-badge">
                    <span className="black-dot-icon">
                      <IconFilm size={13} />
                    </span>
                    <span>人物视频工作台 · 主角一致性锁定</span>
                  </div>
                  <div className="vwb-hero-tags">
                    <span className="vwb-hero-tag">多人同框</span>
                    <span className="vwb-hero-tag">一句话拆镜</span>
                    <span className="vwb-hero-tag">尾帧连拍</span>
                  </div>
                </div>

                <div className="vwb-hero-copy">
                  <h2 className="champagne-serif-title">让你的专属人物动起来</h2>
                  <p className="champagne-sub vwb-hero-sub">
                    选中已建立的人物自动挂载锁脸大头照与三视图造型，保持面部与穿搭高度一致，一键拆镜并续写下一段画面。
                  </p>
                </div>

                <div className="vwb-hero-footer">
                  {personas.length > 0 && (
                    <div className="vwb-hero-personas-block">
                      <div className="vwb-hero-section-label">选择主角直接开拍</div>
                      <div className="vwb-empty-personas">
                        {personas.slice(0, 6).map((p) => {
                          const thumb = getPersonaPreviewUrl(p);
                          return (
                            <button
                              key={p.id}
                              type="button"
                              className="vwb-quick-persona-pill"
                              onClick={() => void handleCreateNewClip([p.id])}
                            >
                              <span className="persona-avatar-dot">
                                {thumb ? <img src={thumb} alt={p.name} /> : p.name.slice(0, 1)}
                              </span>
                              <span className="vwb-quick-persona-text">
                                <span className="vwb-quick-persona-name">{p.name}</span>
                                {p.roleBadge && (
                                  <span className="vwb-quick-persona-role">{p.roleBadge}</span>
                                )}
                              </span>
                              <span className="vwb-quick-persona-play" aria-hidden="true">
                                <IconPlay size={9} />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="vwb-hero-cta-row">
                    <button
                      type="button"
                      className="btn-flat primary vwb-hero-primary-btn"
                      onClick={() => void handleCreateNewClip([])}
                    >
                      <IconPlus size={14} /> 新建自由视频片段
                    </button>
                    <span className="vwb-hero-footnote">
                      支持自定义场景/道具参考图，也可随时在片中追加人物
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : stageTab === 'plan' ? (
          <div className="vwb-plan-grid">
            {/* 左列：主角与参考素材 */}
            <div className="vwb-card vwb-refs-panel">
              <div className="vwb-card-head">
                <div>
                  <div className="vwb-card-title">
                    主角与参考素材
                    <span className="vwb-slot-counter">{activeClip.referenceSlots.length}/9</span>
                  </div>
                  <div className="vwb-card-sub">
                    拖拽调整顺位，自动绑定人物脸型、造型与场景参考
                  </div>
                </div>
                <div className="vwb-card-actions">
                  <button
                    type="button"
                    className="btn-flat primary vwb-sm-btn"
                    onClick={() => setPersonaPickerOpen(true)}
                  >
                    <IconUsers size={13} /> 引用人物
                  </button>
                  <label className="btn-flat vwb-sm-btn" style={{ cursor: 'pointer' }}>
                    <IconUpload size={13} /> 上传
                    <input
                      type="file"
                      accept="image/*"
                      style={{ display: 'none' }}
                      onChange={handleUploadNewRef}
                    />
                  </label>
                </div>
              </div>

              {confirmDeleteSlotIdx !== null &&
                activeClip.referenceSlots[confirmDeleteSlotIdx] && (
                  <div className="vwb-slot-confirm-bar" role="alertdialog">
                    <span>
                      移除 #{confirmDeleteSlotIdx + 1}（
                      {activeClip.referenceSlots[confirmDeleteSlotIdx]!.name}）后顺位自动前移？
                    </span>
                    <div className="vwb-slot-confirm-actions">
                      <button
                        type="button"
                        className="vwb-confirm-danger"
                        onClick={() => void handleConfirmDeleteSlot(confirmDeleteSlotIdx)}
                      >
                        移除
                      </button>
                      <button
                        type="button"
                        className="vwb-confirm-cancel"
                        onClick={() => setConfirmDeleteSlotIdx(null)}
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}

              <div className="vwb-refs-scroll">
                {activeClip.referenceSlots.length === 0 ? (
                  <div className="vwb-slots-empty">
                    <div className="vwb-slots-empty-icon">
                      <IconUsers size={18} />
                    </div>
                    <div className="vwb-slots-empty-title">尚未挂载参考图</div>
                    <div className="vwb-slots-empty-sub">
                      点击上方「引用人物」带入主角锁脸照与三视图，或上传场景/道具参考图。
                    </div>
                    <div className="vwb-slots-empty-btns">
                      <button
                        type="button"
                        className="btn-flat primary vwb-sm-btn"
                        onClick={() => setPersonaPickerOpen(true)}
                      >
                        <IconUsers size={12} /> 选择人物
                      </button>
                      <label className="btn-flat vwb-sm-btn" style={{ cursor: 'pointer' }}>
                        <IconUpload size={12} /> 上传本地图
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: 'none' }}
                          onChange={handleUploadNewRef}
                        />
                      </label>
                    </div>
                  </div>
                ) : (
                  <div className="vwb-slots-grid">
                    {activeClip.referenceSlots.map((slot, idx) => (
                      <div
                        key={slot.id}
                        className={`vwb-slot-card ${dragOverIdx === idx ? 'drag-over' : ''}`}
                        draggable
                        onDragStart={() => setDragFromIdx(idx)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDragOverIdx(idx);
                        }}
                        onDragLeave={() => setDragOverIdx(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDragOverIdx(null);
                          if (dragFromIdx !== null && dragFromIdx !== idx) {
                            void handleReorderSlots(dragFromIdx, idx);
                          }
                          setDragFromIdx(null);
                        }}
                      >
                        <div className="vwb-slot-head">
                          <span className="vwb-slot-index">
                            <IconGrip size={11} /> #{idx + 1}
                          </span>
                          <span className={`vwb-slot-badge source-${slot.source}`}>
                            {formatSlotSourceBadge(slot.source)}
                          </span>
                        </div>
                        <div
                          className={`vwb-slot-img-wrap ${
                            slot.source === 'persona_turnaround' ? 'is-contain' : ''
                          }`}
                        >
                          <img src={slot.imageUrl} alt={slot.name} />
                        </div>
                        <div className="vwb-slot-name" title={slot.name}>
                          {slot.name}
                        </div>
                        <div className="vwb-slot-ops">
                          <button
                            type="button"
                            className="vwb-slot-op-btn"
                            title="替换为本地图片"
                            onClick={() => {
                              setReplaceTargetIdx(idx);
                              replaceFileInputRef.current?.click();
                            }}
                          >
                            <IconImagePlus size={12} /> 替换
                          </button>
                          <button
                            type="button"
                            className="vwb-slot-op-btn danger"
                            title="移除此参考图"
                            onClick={() => setConfirmDeleteSlotIdx(idx)}
                          >
                            <IconTrash size={12} />
                          </button>
                        </div>
                      </div>
                    ))}

                    {activeClip.referenceSlots.length < 9 && (
                      <>
                        <label className="vwb-slot-add-tile" title="上传场景或道具参考图">
                          <IconPlus size={18} />
                          <span>添加参考图</span>
                          <input
                            type="file"
                            accept="image/*"
                            style={{ display: 'none' }}
                            onChange={handleUploadNewRef}
                          />
                        </label>
                        <button
                          type="button"
                          className="vwb-slot-add-tile"
                          title="从版权自有姿势库选择首帧/关键帧姿态参考"
                          data-testid="vwb-add-pose-slot-btn"
                          onClick={() => setPosePickerOpen(true)}
                        >
                          <IconSparkles size={16} />
                          <span>从姿势库选</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 右列：剧情想法与导演分镜 */}
            <div className="vwb-card vwb-director-panel">
              <div className="vwb-card-head">
                <div>
                  <div className="vwb-card-title">剧情想法与分镜策划</div>
                  <div className="vwb-card-sub">
                    描述画面、动作或对白，AI 导演将结合人物设定自动生成可读镜头方案
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-flat primary vwb-sm-btn"
                  disabled={planning || isActiveGenerating}
                  onClick={() => void handleRunDirectorPlan(synopsisDraft)}
                >
                  <IconSparkles size={13} />
                  {planning
                    ? '策划分镜中…'
                    : activeClip.storyBeats.length > 0
                      ? '重新拆镜策划'
                      : 'AI 拆镜策划'}
                </button>
              </div>

              <textarea
                className="vwb-synopsis-input"
                rows={3}
                value={synopsisDraft}
                onChange={(e) => setSynopsisDraft(e.target.value)}
                onBlur={() => {
                  if (synopsisDraft.trim() !== (activeClip.synopsis || '').trim()) {
                    void handlePatchClip({ synopsis: synopsisDraft.trim() });
                  }
                }}
                placeholder="例如：黄昏落地窗前，林知夏合上手中的建筑图纸，微微侧首望向窗外车水马龙，神色冷静克制，低声说了一句“方案照旧，明天准时开工”。"
              />

              <div className="vwb-director-scroll">
                {activeClip.directorSummary && (
                  <div className="vwb-director-summary">
                    <IconSparkles size={13} />
                    <span>{activeClip.directorSummary}</span>
                  </div>
                )}

                {activeClip.storyBeats.length > 0 ? (
                  <div className="vwb-beats-list">
                    {activeClip.storyBeats.map((beat) => (
                      <div key={beat.shotIndex} className="vwb-beat-card">
                        <div className="vwb-beat-head">
                          <span className="vwb-beat-num">镜 {beat.shotIndex}</span>
                          <span className="vwb-beat-time">{beat.timeRange}</span>
                          <span className="vwb-beat-scale">{beat.shotType}</span>
                        </div>
                        <div className="vwb-beat-visual">{beat.visualSummary}</div>
                        {beat.dialogue && (
                          <div className="vwb-beat-dialogue">“{beat.dialogue}”</div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="vwb-beats-empty">
                    <div className="vwb-slots-empty-icon">
                      <IconSparkles size={16} />
                    </div>
                    <div className="vwb-slots-empty-title">分镜方案画板</div>
                    <div className="vwb-beats-empty-sub">
                      输入剧情想法后点击「AI 拆镜策划」即可预览可读镜头卡片；也可直接点击右上角「生成视频」，系统会自动先策划再渲染。
                    </div>
                  </div>
                )}
              </div>

              {/* 底部导演微调栏 */}
              <div className="vwb-refine-box">
                <div className="vwb-quick-pills">
                  {QUICK_DIRECTOR_PILLS.map((pill) => (
                    <button
                      key={pill.label}
                      type="button"
                      className="vwb-quick-pill"
                      disabled={planning || isActiveGenerating}
                      onClick={() => void handleRunDirectorPlan(pill.instruction)}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>
                <form
                  className="vwb-refine-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleRunDirectorPlan();
                  }}
                >
                  <input
                    className="vwb-refine-input"
                    value={refineInstruction}
                    onChange={(e) => setRefineInstruction(e.target.value)}
                    disabled={planning || isActiveGenerating}
                    placeholder="告诉导演怎么微调分镜（例如：第二镜切到眼睛特写，背景加一点雨丝）"
                  />
                  <button
                    type="submit"
                    className="btn-flat vwb-sm-btn"
                    disabled={planning || isActiveGenerating || !refineInstruction.trim()}
                  >
                    <IconRefresh size={12} /> 调整分镜
                  </button>
                </form>
              </div>
            </div>
          </div>
        ) : (
          /* Tab 2：成片预览与多版选片舞台 */
          <div className="vwb-preview-stage">
            {activeClip.generationStatus === 'error' && activeClip.generationError && (
              <div className="vwb-error-banner" role="alert">
                <div className="vwb-error-left">
                  <IconAlert size={15} />
                  <span>
                    {activeClip.generationError}（如已扣费，积分已自动退回）
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-flat vwb-sm-btn"
                  onClick={() => void handleGenerateVideo()}
                >
                  重试生成
                </button>
              </div>
            )}

            <div className="vwb-player-area">
              <div
                className={`vwb-video-frame ${
                  activeClip.aspectRatio === '9:16' || activeClip.aspectRatio === '3:4'
                    ? 'portrait'
                    : activeClip.aspectRatio === '1:1'
                      ? 'square'
                      : 'landscape'
                } ${!activeCandidate ? 'empty-champagne' : ''}`}
              >
                {activeCandidate ? (
                  <video
                    key={activeCandidate.id}
                    src={activeCandidate.videoUrl}
                    poster={activeCandidate.coverImageUrl}
                    controls
                    playsInline
                    className="vwb-video-el"
                  />
                ) : (
                  <div className="vwb-video-placeholder">
                    <span className="black-dot-icon vwb-placeholder-dot">
                      <IconFilm size={15} />
                    </span>
                    <div className="vwb-placeholder-title">尚未生成成片</div>
                    <div className="vwb-placeholder-sub">
                      确认主角参考与剧情后即可发起渲染，渲染期间可自由切换查看其他人物或片段
                    </div>
                    <div className="vwb-placeholder-actions">
                      <button
                        type="button"
                        className="btn-flat primary vwb-sm-btn"
                        disabled={isActiveGenerating || planning}
                        onClick={() => void handleGenerateVideo()}
                      >
                        <IconFilm size={13} /> 生成视频 · {activeCreditCost}积分
                      </button>
                      <button
                        type="button"
                        className="btn-flat vwb-sm-btn"
                        onClick={() => setStageTab('plan')}
                      >
                        返回策划
                      </button>
                    </div>
                  </div>
                )}

                {isActiveGenerating && (
                  <div className="artwork-generating-veil">
                    <div className="spinner-ring" />
                    <span>
                      {activeClip.generationProgressStage || '正在渲染人物动态视频…'}
                    </span>
                    <span style={{ fontSize: 11.5, opacity: 0.72 }}>
                      已用时 {elapsedSec}s · 完成后自动入库
                    </span>
                  </div>
                )}
              </div>

              {activeCandidate && (
                <div className="vwb-player-actions">
                  {activeClip.committedCandidateId === activeCandidate.id ? (
                    <span className="micro-pill">
                      <span className="lime-check-box">
                        <IconCheck size={10} />
                      </span>
                      当前已定稿
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn-flat vwb-sm-btn"
                      onClick={async () => {
                        const res = await api.commitVideoCandidate(
                          activeClip.id,
                          activeCandidate.id
                        );
                        onClipUpserted(res.clip, false);
                        onNotify('已将该版本设为定稿成片');
                      }}
                    >
                      <IconCheck size={13} /> 设为定稿
                    </button>
                  )}

                  <button
                    type="button"
                    className="btn-flat primary vwb-sm-btn"
                    disabled={continuing}
                    onClick={() => void handleContinueFromTail()}
                  >
                    <IconLink size={13} />
                    {continuing ? '提取尾帧中…' : '尾帧接续下一段（连拍）'}
                  </button>

                  <a
                    className="btn-flat vwb-sm-btn"
                    href={activeCandidate.videoUrl}
                    download={`${activeClip.title || 'musea-video'}.mp4`}
                    style={{ textDecoration: 'none' }}
                  >
                    <IconDownload size={13} /> 下载 MP4
                  </a>

                  <button
                    type="button"
                    className="btn-flat vwb-sm-btn"
                    title="删除当前候选版本"
                    onClick={async () => {
                      const res = await api.deleteVideoCandidate(
                        activeClip.id,
                        activeCandidate.id
                      );
                      onClipUpserted(res.clip, false);
                      setSelectedCandidateId(null);
                      onNotify('已删除该候选版本');
                    }}
                  >
                    <IconTrash size={13} />
                  </button>
                </div>
              )}

              {activeClip.candidates.length > 0 && (
                <div className="vwb-candidates-strip">
                  {activeClip.candidates.map((cand, idx) => {
                    const active = cand.id === activeCandidate?.id;
                    const committed = activeClip.committedCandidateId === cand.id;
                    return (
                      <button
                        key={cand.id}
                        type="button"
                        className={`vwb-cand-chip ${active ? 'active' : ''}`}
                        onClick={() => setSelectedCandidateId(cand.id)}
                      >
                        <div className="vwb-cand-thumb">
                          {cand.coverImageUrl ? (
                            <img src={cand.coverImageUrl} alt={`版本 ${idx + 1}`} />
                          ) : (
                            <IconPlay size={14} />
                          )}
                        </div>
                        <div className="vwb-cand-info">
                          <span>版本 {activeClip.candidates.length - idx}</span>
                          <span className="vwb-cand-meta">
                            {cand.resolution.toUpperCase()} · {cand.durationSec}s
                          </span>
                        </div>
                        {committed && <span className="vwb-cand-dot" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* 引用人物选择弹窗 */}
      {personaPickerOpen && activeClip && (
        <div
          className="modal-backdrop"
          onClick={() => setPersonaPickerOpen(false)}
        >
          <div
            className="modal-card vwb-persona-picker-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <h3 className="modal-title">选择要引用的人物</h3>
                <p className="modal-sub">
                  支持多人物同框：勾选后自动挂载其锁脸大头照与定稿三视图至参考槽位
                </p>
              </div>
              <button
                type="button"
                className="icon-pill-btn"
                onClick={() => setPersonaPickerOpen(false)}
              >
                <IconClose />
              </button>
            </div>

            <div className="vwb-persona-picker-grid">
              {personas.map((p) => {
                const thumb = getPersonaPreviewUrl(p);
                const linked =
                  activeClip.referencedPersonaIds.includes(p.id) ||
                  activeClip.referenceSlots.some((s) => s.personaId === p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`vwb-persona-option ${linked ? 'selected' : ''}`}
                    onClick={() => void handleTogglePersonaRef(p)}
                  >
                    <div className="vwb-persona-option-thumb">
                      {thumb ? (
                        <img src={thumb} alt={p.name} />
                      ) : (
                        <span>{p.name.slice(0, 1)}</span>
                      )}
                      {linked && (
                        <span className="vwb-persona-option-check">
                          <IconCheck size={11} />
                        </span>
                      )}
                    </div>
                    <div className="vwb-persona-option-info">
                      <div className="vwb-persona-option-name">{p.name}</div>
                      <div className="vwb-persona-option-role">{p.roleBadge}</div>
                      <div className="vwb-persona-option-hint">
                        {thumb ? '含定妆参考图' : '暂未出图（仅带入人设）'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="modal-foot">
              <button
                type="button"
                className="btn-flat primary"
                onClick={() => setPersonaPickerOpen(false)}
              >
                完成选择
              </button>
            </div>
          </div>
        </div>
      )}
      <PosePickerModal
        open={posePickerOpen}
        scope="video"
        title="为视频分镜选择姿态参考"
        subtitle="将白底无脸姿势图作为参考槽位送入导演分镜，用于锁定首帧或关键帧动作起势"
        onSelect={(pose) => void handleAttachPoseSlot(pose)}
        onClose={() => setPosePickerOpen(false)}
      />
    </main>
  );
};
