import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  AccountProfile,
  AvatarStageClip,
  AvatarStageClipKind,
  AvatarStageEntity,
  StageActionTemplateCategory,
  StageActionTemplatePublic,
  VideoCreditCosts,
} from '../types.js';
import {
  StageBatchProductionPanel,
  StageStoryBeatsDirectorBox,
  getClientDurationCreditBreakdown,
} from './StageProductionTools.js';
import { IconCheck, IconClose, IconPlus, IconRefresh, IconSparkles, IconTrash, IconUpload } from './Icons.js';
import {
  DEFAULT_STAGE_QUEUE_CONCURRENCY,
  KIND_LABELS,
  STAGE_DURATIONS,
  STAGE_RESOLUTIONS,
  TEMPLATE_CATEGORY_LABELS,
  countChineseChars,
  fileToDataUrl,
  type OneClickGeneratePhase,
} from './stageWizardUtils.js';

export interface StageStepActionsProps {
  stage: AvatarStageEntity;
  templates: StageActionTemplatePublic[];
  creditCosts: VideoCreditCosts;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onAccountUpdated: (user: AccountProfile) => void;
  onRefreshAccount: () => void;
  onOpenMemberCenter: () => void;
  onPrevStep: () => void;
  onNextStep: () => void;
  onNotify: (msg: string) => void;
}

export const StageStepActions: React.FC<StageStepActionsProps> = ({
  stage,
  templates,
  creditCosts,
  onStageUpserted,
  onAccountUpdated,
  onRefreshAccount,
  onOpenMemberCenter,
  onPrevStep,
  onNextStep,
  onNotify,
}) => {
  const [kindFilter, setKindFilter] = useState<'all' | AvatarStageClipKind>('all');
  const [selectedClipId, setSelectedClipId] = useState<string>(stage.clips[0]?.id || '');

  // 动作模板库弹窗
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [templateCatFilter, setTemplateCatFilter] = useState<'all' | StageActionTemplateCategory>('all');
  const [addingTemplateId, setAddingTemplateId] = useState<string | null>(null);
  const [tplSceneId, setTplSceneId] = useState(stage.defaultSceneId);
  const [tplTargetSceneId, setTplTargetSceneId] = useState('');

  // 自定义动作弹窗
  const [customModalOpen, setCustomModalOpen] = useState(false);
  const [newClipKind, setNewClipKind] = useState<AvatarStageClipKind>('action_clip');
  const [newClipLabel, setNewClipLabel] = useState('');
  const [newClipSceneId, setNewClipSceneId] = useState(stage.defaultSceneId);
  const [newClipTargetSceneId, setNewClipTargetSceneId] = useState('');
  const [newClipDuration, setNewClipDuration] = useState(6);

  // 批量生产抽屉条
  const [batchDrawerOpen, setBatchDrawerOpen] = useState(false);

  // 高级细节折叠（默认折叠）
  const [advancedDetailsOpen, setAdvancedDetailsOpen] = useState(false);

  // 一键入队提交状态（仅针对当前点击片段，不阻塞切换生成其他片段）
  const [oneClickState, setOneClickState] = useState<{
    clipId: string;
    phase: OneClickGeneratePhase;
  } | null>(null);
  const [addingAllTemplates, setAddingAllTemplates] = useState(false);
  const [busyClipId, setBusyClipId] = useState<string | null>(null);

  const productUploadRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSelectedClipId((prev) =>
      prev && stage.clips.some((c) => c.id === prev) ? prev : stage.clips[0]?.id || ''
    );
    if (!stage.scenes.some((s) => s.id === tplSceneId)) {
      setTplSceneId(stage.defaultSceneId);
    }
    if (!stage.scenes.some((s) => s.id === newClipSceneId)) {
      setNewClipSceneId(stage.defaultSceneId);
    }
  }, [stage.id, stage.clips.length, stage.scenes.length]);

  const selectedClip = useMemo(
    () => stage.clips.find((c) => c.id === selectedClipId) || stage.clips[0] || null,
    [stage.clips, selectedClipId]
  );

  // 片段草稿编辑态
  const [clipLabelDraft, setClipLabelDraft] = useState('');
  const [clipKeyDraft, setClipKeyDraft] = useState('');
  const [clipSynopsisDraft, setClipSynopsisDraft] = useState('');
  const [clipSpeechDraft, setClipSpeechDraft] = useState('');
  const [draftDirtySincePlan, setDraftDirtySincePlan] = useState(false);

  useEffect(() => {
    if (!selectedClip) return;
    setClipLabelDraft(selectedClip.commandLabel);
    setClipKeyDraft(selectedClip.commandKey);
    setClipSynopsisDraft(selectedClip.synopsis);
    setClipSpeechDraft(selectedClip.speechScript || '');
    setDraftDirtySincePlan(false);
    setAdvancedDetailsOpen(false);
  }, [selectedClip?.id]);

  const readyClipsCount = stage.clips.filter((c) => Boolean(c.videoUrl)).length;
  const totalClipsCount = stage.clips.length;
  const unreadyCount = stage.clips.filter(
    (c) => !c.videoUrl || c.generationStatus === 'error' || c.generationStatus === 'idle'
  ).length;

  const filteredClips = useMemo(() => {
    if (kindFilter === 'all') return stage.clips;
    return stage.clips.filter((c) => c.kind === kindFilter);
  }, [stage.clips, kindFilter]);

  const saveSelectedClip = async (extraPatch?: Record<string, unknown>, silent = false) => {
    if (!selectedClip) return;
    const nextLabel = clipLabelDraft.trim() || selectedClip.commandLabel;
    const res = await api.updateAvatarStageClip(stage.id, selectedClip.id, {
      title: `${KIND_LABELS[selectedClip.kind]} · ${nextLabel}`,
      commandLabel: nextLabel,
      commandKey: clipKeyDraft.trim() || selectedClip.commandKey,
      synopsis: clipSynopsisDraft.trim(),
      speechScript: clipSpeechDraft.trim(),
      ...extraPatch,
    });
    onStageUpserted(res.stage, false);
    if (!silent && !extraPatch) onNotify('已保存动作配置');
  };

  const handleOneClickGenerate = async (clip: AvatarStageClip) => {
    if (
      oneClickState?.clipId === clip.id ||
      clip.generationStatus === 'generating' ||
      clip.generationStatus === 'queued' ||
      clip.generationStatus === 'planning'
    ) {
      return;
    }
    const isContentModified =
      draftDirtySincePlan ||
      clipSynopsisDraft.trim() !== clip.synopsis.trim() ||
      clipSpeechDraft.trim() !== (clip.speechScript || '').trim() ||
      clipLabelDraft.trim() !== clip.commandLabel.trim();

    try {
      if (isContentModified) {
        setOneClickState({ clipId: clip.id, phase: 'saving' });
        await saveSelectedClip(undefined, true);
      }

      setOneClickState({ clipId: clip.id, phase: 'generating' });
      const res = await api.startStageBatchGenerate(stage.id, {
        clipIds: [clip.id],
        includeReady: true,
        concurrency: DEFAULT_STAGE_QUEUE_CONCURRENCY,
        append: true,
      });

      setDraftDirtySincePlan(false);
      if (res.stage) onStageUpserted(res.stage, false);
      if (res.account) onAccountUpdated(res.account);
      const runningNow = res.batch?.currentClipIds.length || 0;
      const pendingNow = res.batch?.items.filter((it) => it.status === 'pending').length || 0;
      onNotify(
        `已将「${clip.commandLabel}」加入并行渲染队列（并行 ${runningNow}/${
          res.batch?.concurrency ?? DEFAULT_STAGE_QUEUE_CONCURRENCY
        }${pendingNow > 0 ? ` · 排队 ${pendingNow}` : ''}），可继续点击其他片段同时生成`
      );
    } catch (err) {
      if (err instanceof ApiError && (err.status === 402 || err.code === 'QUOTA_EXCEEDED')) {
        onNotify(err.message);
        onOpenMemberCenter();
        return;
      }
      onNotify(err instanceof Error ? err.message : '加入渲染队列失败');
    } finally {
      setOneClickState((prev) => (prev?.clipId === clip.id ? null : prev));
    }
  };

  const handleAddAndGenerateAllTemplates = async () => {
    if (addingAllTemplates || templates.length === 0) return;
    setAddingAllTemplates(true);
    try {
      const startId = tplSceneId || stage.defaultSceneId;
      const targetTemplates = templates.filter(
        (t) => templateCatFilter === 'all' || t.category === templateCatFilter
      );
      const createdIds: string[] = [];
      let latestStage = stage;
      for (const tpl of targetTemplates) {
        const targetId =
          tpl.kind === 'scene_transition'
            ? tplTargetSceneId || latestStage.scenes.find((s) => s.id !== startId)?.id
            : undefined;
        const added = await api.addAvatarStageClipFromTemplate(latestStage.id, {
          templateId: tpl.id,
          sceneId: startId,
          targetSceneId: targetId,
        });
        latestStage = added.stage;
        createdIds.push(added.clipId);
      }
      onStageUpserted(latestStage, false);
      if (createdIds.length > 0) {
        const res = await api.startStageBatchGenerate(latestStage.id, {
          clipIds: createdIds,
          includeReady: true,
          concurrency: DEFAULT_STAGE_QUEUE_CONCURRENCY,
          append: true,
        });
        if (res.stage) onStageUpserted(res.stage, false);
        if (res.account) onAccountUpdated(res.account);
        setBatchDrawerOpen(true);
        setTemplateModalOpen(false);
        onNotify(
          `已一键添加 ${createdIds.length} 个模板并加入并行队列（${
            res.batch?.concurrency ?? DEFAULT_STAGE_QUEUE_CONCURRENCY
          } 并发）`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '一键添加全部模板并生成失败');
    } finally {
      setAddingAllTemplates(false);
    }
  };

  const handleManualPlan = async (clip: AvatarStageClip, opts?: { useQaSuggestion?: boolean }) => {
    if (busyClipId) return;
    setBusyClipId(clip.id);
    try {
      await saveSelectedClip(undefined, true);
      const res = await api.planAvatarStageClip(stage.id, clip.id, {
        useQaSuggestion: opts?.useQaSuggestion,
      });
      setDraftDirtySincePlan(false);
      onStageUpserted(res.stage, false);
      onNotify(
        opts?.useQaSuggestion
          ? `已按审片建议重策「${clip.commandLabel}」分镜，可再次点击一键生成`
          : `已更新「${clip.commandLabel}」的分镜脚本`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '分镜策划失败');
    } finally {
      setBusyClipId(null);
    }
  };

  const handleDemoPreviewSingle = async (clip: AvatarStageClip) => {
    if (busyClipId) return;
    setBusyClipId(clip.id);
    try {
      const res = await api.demoPreviewStageClip(stage.id, clip.id);
      onStageUpserted(res.stage, false);
      onNotify(`「${clip.commandLabel}」免费演练视频已就绪`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '合成免费演练视频失败');
    } finally {
      setBusyClipId(null);
    }
  };

  const handleSelectCandidate = async (clipId: string, candidateId: string) => {
    try {
      const res = await api.selectAvatarStageClipCandidate(stage.id, clipId, candidateId);
      onStageUpserted(res.stage, false);
      onNotify('已切换到选定的历史版本');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '切换版本失败');
    }
  };

  const handleAddFromTemplate = async (tpl: StageActionTemplatePublic) => {
    if (addingTemplateId) return;
    setAddingTemplateId(tpl.id);
    try {
      const startId = tplSceneId || stage.defaultSceneId;
      const targetId =
        tpl.kind === 'scene_transition'
          ? tplTargetSceneId || stage.scenes.find((s) => s.id !== startId)?.id
          : undefined;
      const res = await api.addAvatarStageClipFromTemplate(stage.id, {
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

  const handleAddCustomClip = async () => {
    if (!newClipLabel.trim()) {
      onNotify('请输入动作名称');
      return;
    }
    try {
      const res = await api.addAvatarStageClip(stage.id, {
        kind: newClipKind,
        title: `${KIND_LABELS[newClipKind]} · ${newClipLabel.trim()}`,
        commandLabel: newClipLabel.trim(),
        sceneId: newClipSceneId || stage.defaultSceneId,
        targetSceneId: newClipKind === 'scene_transition' ? newClipTargetSceneId : undefined,
        durationSec: newClipDuration,
        synopsis:
          newClipKind === 'scene_transition'
            ? '主播微笑示意自然走动，镜头平稳跟拍过渡到目标场景并站定。'
            : newClipKind === 'idle_loop'
              ? '主播保持固定机位自然呼吸、柔和眨眼微笑与轻柔律动，结尾平稳回到初始姿态。'
              : `主播自然流畅地执行「${newClipLabel.trim()}」动作并伴随真诚微表情，最后从容收回回归站姿。`,
      });
      onStageUpserted(res.stage, false);
      const newest = res.stage.clips[res.stage.clips.length - 1];
      if (newest) setSelectedClipId(newest.id);
      setNewClipLabel('');
      setCustomModalOpen(false);
      onNotify(`已新增自定义动作「${newClipLabel.trim()}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '新增自定义动作失败');
    }
  };

  const handleProductFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedClip) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await api.uploadStageClipProduct(stage.id, selectedClip.id, dataUrl);
      onStageUpserted(res.stage, false);
      onNotify('已挂载带货商品参考图，生成时主播将展示该商品');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '上传商品图失败');
    }
  };

  const speechCount = countChineseChars(clipSpeechDraft);
  const recommendedMinChars = selectedClip ? Math.round(selectedClip.durationSec * 3.5) : 0;
  const recommendedMaxChars = selectedClip ? Math.round(selectedClip.durationSec * 4.5) : 0;

  const currentOneClickLabel = (() => {
    if (!selectedClip) return '一键生成视频';
    if (oneClickState?.clipId === selectedClip.id) {
      if (oneClickState.phase === 'saving') return '正在保存修改…';
      if (oneClickState.phase === 'planning') return '第 1/2 步：AI 编写拍摄分镜…';
      return '第 2/2 步：正在渲染高清视频…';
    }
    if (selectedClip.generationStatus === 'queued') {
      return '🕒 已加入队列，等待空闲并发槽位…';
    }
    if (selectedClip.generationStatus === 'planning') {
      return '正在 AI 编写拍摄分镜…';
    }
    if (selectedClip.generationStatus === 'generating') {
      return selectedClip.generationProgressStage || '正在并行渲染高清视频…';
    }
    const cost = getClientDurationCreditBreakdown(
      creditCosts,
      selectedClip.resolution,
      selectedClip.durationSec
    );
    return `✨ 一键加入队列生成（${cost.totalCost} 积分）`;
  })();

  const isSelectedBusy =
    Boolean(oneClickState && oneClickState.clipId === selectedClip?.id) ||
    selectedClip?.generationStatus === 'generating' ||
    selectedClip?.generationStatus === 'queued' ||
    selectedClip?.generationStatus === 'planning';

  return (
    <div className="avs-wizard-step-shell">
      <input
        ref={productUploadRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleProductFileChange}
      />

      <div className="avs-wizard-scroll-body avs-step2-body">
        {/* 顶部极简汇总条 */}
        <section className="avs-panel-card avs-step2-summary-bar">
          <div className="avs-step2-summary-left">
            <span className="avs-step2-progress-pill">
              <IconCheck size={12} /> 已生成 <strong>{readyClipsCount}/{totalClipsCount}</strong> 段视频
            </span>
            <span className="avs-card-sub">
              挑选动作模板或自定义口播后，点击「一键生成视频」即可自动完成分镜与渲染
            </span>
          </div>

          <div className="avs-inline-actions">
            <button
              type="button"
              className="btn-primary avs-compact-cta"
              onClick={() => setTemplateModalOpen(true)}
              data-testid="open-template-library-btn"
            >
              <IconPlus size={13} /> 从动作库添加 ({templates.length})
            </button>
            <button
              type="button"
              className="avs-tiny-btn"
              onClick={() => setCustomModalOpen((v) => !v)}
            >
              <IconPlus size={12} /> 自定义动作
            </button>
            <button
              type="button"
              className={`avs-tiny-btn ${batchDrawerOpen ? 'primary' : ''}`}
              onClick={() => setBatchDrawerOpen((v) => !v)}
            >
              🚀 批量生成{unreadyCount > 0 ? ` (${unreadyCount}段未完成)` : ''}
            </button>
          </div>
        </section>

        {/* 可展开：批量生产面板 */}
        {batchDrawerOpen && (
          <StageBatchProductionPanel
            stage={stage}
            creditCosts={creditCosts}
            onStageUpserted={onStageUpserted}
            onAccountUpdated={onAccountUpdated}
            onRefreshAccount={onRefreshAccount}
            onOpenMemberCenter={onOpenMemberCenter}
            onNotify={onNotify}
          />
        )}

        {/* 可展开：自定义动作快捷创建条 */}
        {customModalOpen && (
          <section className="avs-panel-card avs-custom-clip-bar">
            <div className="avs-card-head">
              <h3>➕ 新建自定义动作</h3>
              <button
                type="button"
                className="btn-icon-tiny"
                onClick={() => setCustomModalOpen(false)}
                aria-label="关闭自定义动作"
              >
                <IconClose size={13} />
              </button>
            </div>
            <div className="avs-inline-form">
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
                <option value="action_clip">互动动作（6~7s · 如比心/挥手）</option>
                <option value="talking_script">口播带货（15s/30s）</option>
                <option value="idle_loop">待机循环（8~9s）</option>
                <option value="scene_transition">跨场景转场（7s）</option>
              </select>
              <input
                placeholder="动作显示名（如：双手指赞 / 新品介绍口播）"
                value={newClipLabel}
                onChange={(e) => setNewClipLabel(e.target.value)}
              />
              <select
                value={newClipSceneId}
                onChange={(e) => setNewClipSceneId(e.target.value)}
              >
                {stage.scenes.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    场景：{sc.name}
                  </option>
                ))}
              </select>
              {newClipKind === 'scene_transition' && (
                <select
                  value={newClipTargetSceneId}
                  onChange={(e) => setNewClipTargetSceneId(e.target.value)}
                >
                  <option value="">选择目标场景…</option>
                  {stage.scenes
                    .filter((sc) => sc.id !== newClipSceneId)
                    .map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        转场至：{sc.name}
                      </option>
                    ))}
                </select>
              )}
              <button
                type="button"
                className="btn-primary"
                onClick={() => void handleAddCustomClip()}
              >
                确认添加
              </button>
            </div>
          </section>
        )}

        {/* 主体简洁双栏布局 */}
        <section className="avs-builder-split avs-step2-split">
          {/* 左栏：动作清单 */}
          <div className="avs-panel-card avs-clip-list-card">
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

            <div className="avs-clip-list-scroll avs-step2-clip-list">
              {filteredClips.map((c) => {
                const sName = stage.scenes.find((s) => s.id === c.sceneId)?.name || '';
                const tName = c.targetSceneId
                  ? stage.scenes.find((s) => s.id === c.targetSceneId)?.name
                  : '';
                const isGen =
                  c.generationStatus === 'generating' ||
                  c.generationStatus === 'planning' ||
                  oneClickState?.clipId === c.id;
                const isQueued = c.generationStatus === 'queued';
                const statusClass = isGen || isQueued ? 'busy' : c.videoUrl ? 'ready' : 'idle';
                const statusText = isGen
                  ? '生成中'
                  : isQueued
                    ? '排队中'
                    : c.videoUrl
                      ? '✓ 已就绪'
                      : '待生成';
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`avs-clip-row ${selectedClip?.id === c.id ? 'active' : ''}`}
                    onClick={() => setSelectedClipId(c.id)}
                  >
                    <div className="avs-clip-row-top">
                      <span className={`avs-status-dot ${statusClass}`} />
                      <strong>{c.commandLabel}</strong>
                      <span className="avs-clip-dur">{c.durationSec}s</span>
                    </div>
                    <div className="avs-clip-row-sub">
                      <span>{tName ? `${sName} → ${tName}` : sName}</span>
                      <span className={c.videoUrl ? 'ok' : ''}>{statusText}</span>
                    </div>
                  </button>
                );
              })}
              {filteredClips.length === 0 && (
                <div className="avs-log-empty">该分类下暂无动作，可点击上方「从动作库添加」</div>
              )}
            </div>
          </div>

          {/* 右栏：极简动作配置卡 */}
          {selectedClip && (
            <div className="avs-panel-card avs-clip-editor-card avs-step2-editor">
              <div className="avs-card-head">
                <div className="avs-editor-title-group">
                  <span className={`avs-kind-tag kind-${selectedClip.kind}`}>
                    {KIND_LABELS[selectedClip.kind]}
                  </span>
                  <h3>{selectedClip.commandLabel}</h3>
                </div>
                <button
                  type="button"
                  className="btn-icon-tiny"
                  title="删除该动作"
                  onClick={async () => {
                    const res = await api.deleteAvatarStageClip(stage.id, selectedClip.id);
                    onStageUpserted(res.stage, false);
                    onNotify('已删除该动作');
                  }}
                >
                  <IconTrash size={14} />
                </button>
              </div>

              {/* 核心输入 ①：动作显示名 + 所属场景 + 时长与清晰度 */}
              <div className="avs-step2-core-row">
                <div className="avs-form-field">
                  <label>① 动作显示名</label>
                  <input
                    value={clipLabelDraft}
                    onChange={(e) => {
                      setClipLabelDraft(e.target.value);
                      setDraftDirtySincePlan(true);
                    }}
                    onBlur={() => void saveSelectedClip(undefined, true)}
                  />
                </div>

                <div className="avs-form-field">
                  <label>{selectedClip.kind === 'scene_transition' ? '起始场景' : '所属场景'}</label>
                  <select
                    value={selectedClip.sceneId}
                    onChange={(e) => void saveSelectedClip({ sceneId: e.target.value }, true)}
                  >
                    {stage.scenes.map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        {sc.name}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedClip.kind === 'scene_transition' && (
                  <div className="avs-form-field">
                    <label>目标场景</label>
                    <select
                      value={selectedClip.targetSceneId || ''}
                      onChange={(e) =>
                        void saveSelectedClip({ targetSceneId: e.target.value }, true)
                      }
                    >
                      <option value="">选择目标场景…</option>
                      {stage.scenes
                        .filter((sc) => sc.id !== selectedClip.sceneId)
                        .map((sc) => (
                          <option key={sc.id} value={sc.id}>
                            {sc.name}
                          </option>
                        ))}
                    </select>
                  </div>
                )}

                <div className="avs-form-field">
                  <label>清晰度</label>
                  <select
                    value={selectedClip.resolution}
                    onChange={(e) => void saveSelectedClip({ resolution: e.target.value }, true)}
                  >
                    {STAGE_RESOLUTIONS.map((r) => {
                      const cost = getClientDurationCreditBreakdown(
                        creditCosts,
                        r,
                        selectedClip.durationSec
                      );
                      return (
                        <option key={r} value={r}>
                          {r.toUpperCase()}（{cost.totalCost}分）
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              <div className="avs-form-field">
                <label>视频时长（5s ~ 30s）</label>
                <div className="avs-dur-chips">
                  {STAGE_DURATIONS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      className={`avs-dur-chip ${selectedClip.durationSec === sec ? 'active' : ''}`}
                      onClick={() => void saveSelectedClip({ durationSec: sec }, true)}
                    >
                      {sec}s
                    </button>
                  ))}
                </div>
              </div>

              {/* 核心输入 ②：动作描述 / 口播文案 */}
              <div className="avs-form-field">
                <label>② 动作画面描述</label>
                <textarea
                  rows={2}
                  value={clipSynopsisDraft}
                  placeholder="简要描述主播在这段视频中的动作与表情…"
                  onChange={(e) => {
                    setClipSynopsisDraft(e.target.value);
                    setDraftDirtySincePlan(true);
                  }}
                  onBlur={() => void saveSelectedClip(undefined, true)}
                />
              </div>

              {selectedClip.kind !== 'idle_loop' && (
                <div className="avs-form-field">
                  <div className="avs-label-between">
                    <label>口播文案（选填 · 建议按自然语速控制字数）</label>
                    <span
                      className={`avs-char-meter ${
                        speechCount > recommendedMaxChars ? 'over' : ''
                      }`}
                    >
                      {speechCount} 字（{selectedClip.durationSec}s 建议 {recommendedMinChars}～
                      {recommendedMaxChars} 字）
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    placeholder="输入主播这一段要说的带货卖点、互动台词或知识干货…"
                    value={clipSpeechDraft}
                    onChange={(e) => {
                      setClipSpeechDraft(e.target.value);
                      setDraftDirtySincePlan(true);
                    }}
                    onBlur={() => void saveSelectedClip(undefined, true)}
                  />
                </div>
              )}

              {/* 核心输入 ③：可选挂载带货商品图 */}
              {(selectedClip.kind === 'action_clip' || selectedClip.kind === 'talking_script') && (
                <div className="avs-step2-product-row">
                  <span className="avs-step2-product-label">③ 挂载商品图（带货类选填）</span>
                  {selectedClip.extraProductImageUrl ? (
                    <div className="avs-product-preview-bar compact">
                      <img src={selectedClip.extraProductImageUrl} alt="商品参考图" />
                      <span>已挂载商品参考图</span>
                      <button
                        type="button"
                        className="avs-tiny-btn"
                        onClick={() => productUploadRef.current?.click()}
                      >
                        更换
                      </button>
                      <button
                        type="button"
                        className="avs-tiny-btn"
                        onClick={() => void saveSelectedClip({ extraProductImageUrl: null }, true)}
                      >
                        移除
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="avs-tiny-btn"
                      onClick={() => productUploadRef.current?.click()}
                    >
                      <IconUpload size={11} /> 上传带货商品图
                    </button>
                  )}
                </div>
              )}

              {selectedClip.generationError && (
                <div className="avs-err-banner">{selectedClip.generationError}</div>
              )}

              {/* 合并主操作按钮：一键生成视频（自动串联策划→生成） */}
              <div className="avs-step2-primary-action">
                <button
                  type="button"
                  className="btn-primary avs-oneclick-generate-btn"
                  disabled={isSelectedBusy}
                  onClick={() => void handleOneClickGenerate(selectedClip)}
                  data-testid="oneclick-generate-video-btn"
                >
                  <IconSparkles size={14} />
                  {currentOneClickLabel}
                </button>
                <span className="avs-oneclick-hint">
                  {selectedClip.hasPlannedScript && !draftDirtySincePlan
                    ? '已就绪拍摄分镜，点击直接渲染'
                    : '将自动先编写拍摄分镜，再渲染高清视频'}
                </span>
              </div>

              {/* 视频预览 + 像素无缝度徽章 */}
              {selectedClip.videoUrl && (
                <div className="avs-single-preview avs-step2-preview">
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
                          无缝度 {selectedClip.seamReport.seamScore}/100
                          {typeof selectedClip.seamReport.maxPixelShiftPx === 'number'
                            ? ` · ${selectedClip.seamReport.maxPixelShiftPx}px 位移`
                            : ''}
                          {typeof selectedClip.seamReport.fullResPsnrDb === 'number'
                            ? ` · PSNR ${selectedClip.seamReport.fullResPsnrDb}dB`
                            : ''}
                        </strong>
                        <p>{selectedClip.seamReport.note}</p>
                      </div>
                    )}

                    {selectedClip.qaReview?.status === 'pending' && (
                      <div className="avs-qa-badge pending">正在执行异步视觉审片…</div>
                    )}
                    {selectedClip.qaReview?.status === 'pass' && (
                      <div className="avs-qa-badge pass">
                        ✓ 视觉审片通过 · {selectedClip.qaReview.summary}
                      </div>
                    )}
                    {selectedClip.qaReview?.status === 'warning' && (
                      <div className="avs-qa-card">
                        <div className="avs-qa-card-head">
                          <strong>⚠ 视觉审片提示 · {selectedClip.qaReview.summary}</strong>
                          <button
                            type="button"
                            className="avs-tiny-btn primary"
                            disabled={busyClipId === selectedClip.id}
                            onClick={() =>
                              void handleManualPlan(selectedClip, { useQaSuggestion: true })
                            }
                          >
                            {busyClipId === selectedClip.id ? '重策中…' : '按建议重策分镜'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* 默认折叠的高级细节区（分镜 / 历史版本 / 视觉审片 / 免费预演） */}
              <div className="avs-advanced-accordion">
                <button
                  type="button"
                  className="avs-advanced-accordion-trigger"
                  aria-expanded={advancedDetailsOpen}
                  onClick={() => setAdvancedDetailsOpen((v) => !v)}
                  data-testid="toggle-advanced-clip-details"
                >
                  <span>
                    {advancedDetailsOpen ? '▾' : '▸'} 展开高级细节（查看分镜 / 历史版本
                    {selectedClip.candidates?.length ? ` ${selectedClip.candidates.length}` : ''} /
                    视觉审片）
                  </span>
                </button>

                {advancedDetailsOpen && (
                  <div className="avs-advanced-accordion-body">
                    <div className="avs-step2-adv-controls">
                      <div className="avs-form-field">
                        <label>API 指令键 (commandKey)</label>
                        <input
                          value={clipKeyDraft}
                          onChange={(e) => setClipKeyDraft(e.target.value)}
                          onBlur={() => void saveSelectedClip(undefined, true)}
                        />
                      </div>
                      <div className="avs-toggles-row">
                        <label className="avs-check-toggle">
                          <input
                            type="checkbox"
                            checked={selectedClip.strictFirstLastFrame}
                            onChange={(e) =>
                              void saveSelectedClip({ strictFirstLastFrame: e.target.checked }, true)
                            }
                          />
                          <span>首尾锚点双锁</span>
                        </label>
                        <label className="avs-check-toggle">
                          <input
                            type="checkbox"
                            checked={selectedClip.autoPolishEdges}
                            onChange={(e) =>
                              void saveSelectedClip({ autoPolishEdges: e.target.checked }, true)
                            }
                          />
                          <span>自动边缘校准与响度平衡</span>
                        </label>
                      </div>
                    </div>

                    <div className="avs-inline-actions">
                      <button
                        type="button"
                        className="avs-tiny-btn"
                        disabled={busyClipId === selectedClip.id}
                        onClick={() => void handleManualPlan(selectedClip)}
                      >
                        <IconRefresh size={11} />
                        {busyClipId === selectedClip.id ? '策划中…' : '单独刷新分镜脚本'}
                      </button>
                      <button
                        type="button"
                        className="avs-tiny-btn"
                        disabled={busyClipId === selectedClip.id}
                        onClick={() => void handleDemoPreviewSingle(selectedClip)}
                      >
                        ⚡ 单段免费演练预览
                      </button>
                    </div>

                    {selectedClip.directorSummary && (
                      <div className="avs-director-note">
                        <strong>导演编排说明：</strong>
                        {selectedClip.directorSummary}
                      </div>
                    )}

                    <StageStoryBeatsDirectorBox
                      stageId={stage.id}
                      clip={selectedClip}
                      onStageUpserted={onStageUpserted}
                      onNotify={onNotify}
                    />

                    {selectedClip.qaReview?.status === 'warning' &&
                      selectedClip.qaReview.issues.length > 0 && (
                        <div className="avs-qa-card">
                          <strong>视觉审片明细：</strong>
                          <ul className="avs-qa-issues">
                            {selectedClip.qaReview.issues.map((iss, idx) => (
                              <li key={`${iss.category}-${idx}`}>
                                <span>[{iss.category}]</span> {iss.description}
                                {iss.fixHint ? `（建议：${iss.fixHint}）` : ''}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                    {selectedClip.candidates && selectedClip.candidates.length > 0 && (
                      <div className="avs-candidates-bar">
                        <div className="avs-candidates-head">
                          <strong>
                            历史版本（{selectedClip.candidates.length}/8 · 点击回滚）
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
                                  void handleSelectCandidate(selectedClip.id, cand.id)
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
                                </div>
                                <div className="avs-candidate-info">
                                  <strong>
                                    {isSelected
                                      ? '● 当前'
                                      : `版本 #${selectedClip.candidates!.length - idx}`}
                                  </strong>
                                  <span>
                                    {cand.resolution.toUpperCase()} · {cand.durationSec}s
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
            </div>
          )}
        </section>
      </div>

      {/* 底部固定引导条 */}
      <footer className="avs-wizard-footer">
        <button type="button" className="btn-ghost" onClick={onPrevStep}>
          ← 返回第 1 步
        </button>
        <div className="avs-wizard-footer-right">
          <span className="avs-wizard-footer-hint">
            {readyClipsCount > 0
              ? `已有 ${readyClipsCount} 段视频就绪，可立即试播或导成片`
              : '至少生成 1 段视频后开播体验最佳（也可先进入预览）'}
          </span>
          <button
            type="button"
            className="btn-primary avs-wizard-next-btn"
            onClick={onNextStep}
            data-testid="step2-next-btn"
          >
            下一步：去开播实演 & 导成片 →
          </button>
        </div>
      </footer>

      {/* 动作模板库弹窗 */}
      {templateModalOpen && (
        <div
          className="avs-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="动作模板库"
          onClick={() => setTemplateModalOpen(false)}
        >
          <div className="avs-modal-card avs-template-modal" onClick={(e) => e.stopPropagation()}>
            <div className="avs-modal-head">
              <div>
                <h3>✨ 从动作模板库添加（{templates.length} 套内置模板）</h3>
                <p className="avs-card-sub">
                  选择要放入的场景与动作类型，点「+ 添加」即可直接加入动作清单
                </p>
              </div>
              <button
                type="button"
                className="btn-icon-tiny"
                onClick={() => setTemplateModalOpen(false)}
                aria-label="关闭动作模板库"
              >
                <IconClose size={15} />
              </button>
            </div>

            <div className="avs-tpl-controls">
              <select
                value={tplSceneId || stage.defaultSceneId}
                onChange={(e) => setTplSceneId(e.target.value)}
                aria-label="模板添加到哪个场景"
              >
                {stage.scenes.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    放入场景：{sc.name}
                  </option>
                ))}
              </select>
              {stage.scenes.length > 1 && (
                <select
                  value={tplTargetSceneId}
                  onChange={(e) => setTplTargetSceneId(e.target.value)}
                  aria-label="跨景别转场目标场景"
                >
                  <option value="">转场目标（自动选另一场景）</option>
                  {stage.scenes
                    .filter((sc) => sc.id !== (tplSceneId || stage.defaultSceneId))
                    .map((sc) => (
                      <option key={sc.id} value={sc.id}>
                        转场至：{sc.name}
                      </option>
                    ))}
                </select>
              )}
              <button
                type="button"
                className="btn-primary avs-compact-cta"
                disabled={addingAllTemplates || templates.length === 0}
                onClick={() => void handleAddAndGenerateAllTemplates()}
              >
                <IconSparkles size={13} />
                {addingAllTemplates
                  ? '正在添加并入队…'
                  : `一键添加并生成全部 (${
                      templates.filter(
                        (t) => templateCatFilter === 'all' || t.category === templateCatFilter
                      ).length
                    })`}
              </button>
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

            <div className="avs-tpl-modal-grid">
              {templates
                .filter((t) => templateCatFilter === 'all' || t.category === templateCatFilter)
                .map((tpl) => (
                  <div key={tpl.id} className="avs-tpl-item">
                    <div className="avs-tpl-item-main">
                      <strong>{tpl.name}</strong>
                      <div className="avs-tpl-meta">
                        <span>{KIND_LABELS[tpl.kind]}</span>
                        <span>·</span>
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
                        {tpl.supportsProductImage && (
                          <span className="avs-tpl-tag">可挂商品图</span>
                        )}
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
        </div>
      )}
    </div>
  );
};
