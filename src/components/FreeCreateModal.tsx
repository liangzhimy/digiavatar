import React, { useEffect, useState } from 'react';
import type {
  AspectRatio,
  IpPhotoShootEntity,
  PersonaEntity,
  PhotoCampaignIdea,
  PhotoCampaignShotDraft,
  PhotoSceneCategory,
  PhotoSceneTemplatePublic,
  PoseLibraryItemPublic,
} from '../types.js';
import { resolveCampaignShootAspectRatio } from '../utils/photoShootRatio.js';
import { IconCheck, IconClose, IconFilm, IconPlus, IconSparkles } from './Icons.js';
import { PosePickerModal } from './PosePickerModal.js';

const CATEGORY_TABS: Array<{ id: 'all' | PhotoSceneCategory; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'lifestyle', label: '生活' },
  { id: 'fashion', label: '街拍' },
  { id: 'workplace', label: '职场' },
  { id: 'commerce', label: '种草' },
  { id: 'outdoor', label: '户外' },
];

const MAX_BATCH_CAMPAIGNS = 6;
const SHOT_COUNT_OPTIONS = [2, 4, 6] as const;

const DIRECTION_HINTS = [
  '一周高频生活照组合',
  '松弛感城市漫游',
  '季节氛围穿搭大片',
  '周末咖啡与看展日常',
  '职场专业与干货封面',
  '居家清晨与微醺时刻',
];

const IDEA_STARTERS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: '东京涩谷·白天到蓝调街头漫游',
    prompt: '去东京涩谷和代官山街头逛一天，从白天拍到傍晚蓝调',
  },
  {
    label: '海边公路·日落咖啡露台胶片感',
    prompt: '周末去海边公路与咖啡露台放松，胶片日落氛围感',
  },
  {
    label: '雨后看展·独立书店与窗边手冲',
    prompt: '雨后美术馆看展、独立书店翻杂志与窗边手冲的文艺日常',
  },
  {
    label: '下班居家·做晚餐听黑胶吹晚风',
    prompt: '下班后的松弛居家生活：做晚餐、窗边听黑胶、阳台晚风',
  },
];

export type FreeCreateTab = 'idea' | 'campaigns';

export interface FreeCreateModalProps {
  open: boolean;
  initialTab?: FreeCreateTab;
  persona: PersonaEntity;
  scenes: PhotoSceneTemplatePublic[];
  aspectRatio: AspectRatio;
  personaShoots: IpPhotoShootEntity[];
  // 自由想法状态
  ideaBrief: string;
  ideaShotCount: 2 | 4 | 6;
  selectedSceneId: string;
  selectedPose: PoseLibraryItemPublic | null;
  candidStoryMode: boolean;
  previewSummary: string;
  previewShots: PhotoCampaignShotDraft[];
  splittingIdea: boolean;
  // AI 企划状态
  campaigns: PhotoCampaignIdea[];
  loadingCampaigns: boolean;
  planningCampaigns: boolean;
  directionHint: string;
  campaignShotsPerSet: 2 | 4 | 6;
  selectedCampaignIds: string[];
  batchShotsPerCampaign: 2 | 4;
  expandedCampaignId: string;
  editedCampaignShots: Record<string, PhotoCampaignShotDraft[]>;
  busyLabel: string | null;
  // 回调
  onClose: () => void;
  onIdeaBriefChange: (v: string) => void;
  onIdeaShotCountChange: (n: 2 | 4 | 6) => void;
  onSelectedSceneIdChange: (id: string) => void;
  onSelectedPoseChange: (pose: PoseLibraryItemPublic | null) => void;
  onToggleCandidStoryMode: () => void;
  onPreviewShotsChange: (shots: PhotoCampaignShotDraft[]) => void;
  onClearPreviewShots: () => void;
  onPreviewIdeaShots: () => Promise<void>;
  onGenerateFromIdea: () => Promise<void>;
  onDirectionHintChange: (v: string) => void;
  onCampaignShotsPerSetChange: (n: 2 | 4 | 6) => void;
  onGenerateCampaigns: (replaceExisting?: boolean) => Promise<void>;
  onToggleSelectCampaign: (id: string) => void;
  onSelectTopCampaigns: (ids: string[]) => void;
  onBatchShotsPerCampaignChange: (n: 2 | 4) => void;
  onExpandedCampaignIdChange: (id: string) => void;
  onUpdateCampaignShotField: (
    camp: PhotoCampaignIdea,
    shotId: string,
    field: keyof PhotoCampaignShotDraft,
    value: string
  ) => void;
  onRemoveCampaignShot: (camp: PhotoCampaignIdea, shotId: string) => void;
  onAddCampaignShot: (camp: PhotoCampaignIdea) => void;
  onDeleteCampaign: (id: string) => Promise<void>;
  onLoadCampaignToIdea: (camp: PhotoCampaignIdea) => void;
  onViewLinkedShoot: (shoot: IpPhotoShootEntity) => void;
  onShootSingleCampaign: (camp: PhotoCampaignIdea) => Promise<void>;
  onBatchShootSelectedCampaigns: () => Promise<void>;
}

export const FreeCreateModal: React.FC<FreeCreateModalProps> = ({
  open,
  initialTab = 'idea',
  persona,
  scenes,
  aspectRatio,
  personaShoots,
  ideaBrief,
  ideaShotCount,
  selectedSceneId,
  selectedPose,
  candidStoryMode,
  previewSummary,
  previewShots,
  splittingIdea,
  campaigns,
  loadingCampaigns,
  planningCampaigns,
  directionHint,
  campaignShotsPerSet,
  selectedCampaignIds,
  batchShotsPerCampaign,
  expandedCampaignId,
  editedCampaignShots,
  busyLabel,
  onClose,
  onIdeaBriefChange,
  onIdeaShotCountChange,
  onSelectedSceneIdChange,
  onSelectedPoseChange,
  onToggleCandidStoryMode,
  onPreviewShotsChange,
  onClearPreviewShots,
  onPreviewIdeaShots,
  onGenerateFromIdea,
  onDirectionHintChange,
  onCampaignShotsPerSetChange,
  onGenerateCampaigns,
  onToggleSelectCampaign,
  onSelectTopCampaigns,
  onBatchShotsPerCampaignChange,
  onExpandedCampaignIdChange,
  onUpdateCampaignShotField,
  onRemoveCampaignShot,
  onAddCampaignShot,
  onDeleteCampaign,
  onLoadCampaignToIdea,
  onViewLinkedShoot,
  onShootSingleCampaign,
  onBatchShootSelectedCampaigns,
}) => {
  const [tab, setTab] = useState<FreeCreateTab>(initialTab);
  const [classicSeedOpen, setClassicSeedOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<'all' | PhotoSceneCategory>('all');
  const [posePickerOpen, setPosePickerOpen] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyLabel) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busyLabel, onClose]);

  if (!open) return null;

  const filteredScenes =
    categoryFilter === 'all' ? scenes : scenes.filter((s) => s.category === categoryFilter);
  const getCampaignShots = (camp: PhotoCampaignIdea) => editedCampaignShots[camp.id] || camp.shots;
  const selectedBatchTotal = selectedCampaignIds.length * batchShotsPerCampaign;
  const reachedCampaignLimit = selectedCampaignIds.length >= MAX_BATCH_CAMPAIGNS;

  return (
    <div
      className="ps-v3-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="自由写想法与 AI 批量企划"
      data-testid="free-create-modal"
      onClick={() => {
        if (!busyLabel) onClose();
      }}
    >
      <div className="ps-v3-create-modal" onClick={(e) => e.stopPropagation()}>
        <header className="ps-v3-create-head">
          <div className="ps-v3-create-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'idea'}
              className={`ps-v3-create-tab ${tab === 'idea' ? 'active' : ''}`}
              onClick={() => setTab('idea')}
            >
              <IconSparkles size={13} />
              <span>一句话自由开拍</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'campaigns'}
              className={`ps-v3-create-tab ${tab === 'campaigns' ? 'active' : ''}`}
              onClick={() => setTab('campaigns')}
            >
              <IconFilm size={13} />
              <span>
                AI 批量企划{campaigns.length > 0 ? ` (${campaigns.length})` : ''}
              </span>
            </button>
          </div>
          <button
            type="button"
            className="icon-pill-btn"
            aria-label="关闭"
            disabled={Boolean(busyLabel)}
            onClick={onClose}
          >
            <IconClose size={14} />
          </button>
        </header>

        <div className="ps-v3-create-body">
          {tab === 'idea' ? (
            <div className="ps-v3-create-stack">
              <div className="ps-card">
                <div className="ps-card-head">
                  <span className="ps-card-title">
                    用一句话写下「{persona.name}」的拍摄想法
                  </span>
                  <button
                    type="button"
                    className={`ps-mini-pill ${candidStoryMode ? 'active' : ''}`}
                    data-testid="photo-candid-story-toggle"
                    title="4 镜情绪递进：低头专注 → 抬头察觉 → 自然笑场 → 侧颜收尾"
                    onClick={onToggleCandidStoryMode}
                  >
                    {candidStoryMode ? '✓ 连续抓拍 4 镜微剧情' : '连续抓拍 · 4 镜微剧情'}
                  </button>
                </div>
                <textarea
                  className="studio-textarea"
                  rows={3}
                  value={ideaBrief}
                  maxLength={400}
                  onChange={(e) => onIdeaBriefChange(e.target.value)}
                  placeholder="例如：去东京涩谷街头逛一天、秋天穿风衣的松弛周末、带这款防晒霜去海边实测…"
                />
                <div className="ps-hint-chips">
                  {IDEA_STARTERS.map((st) => (
                    <button
                      key={st.label}
                      type="button"
                      className={`ps-hint-chip ${ideaBrief === st.prompt ? 'active' : ''}`}
                      onClick={() => onIdeaBriefChange(st.prompt)}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                {/* 可选：指定姿势参考（默认不选走自动，点开从姿势库挑一张） */}
                <div className={`ps-pose-chip-row ${selectedPose ? 'has-pose' : ''}`}>
                  <div className="ps-pose-chip-left">
                    {selectedPose && (
                      <img
                        src={selectedPose.imageUrl}
                        alt={selectedPose.title}
                        className="ps-pose-chip-thumb"
                      />
                    )}
                    <span className="ps-pose-chip-text">
                      {selectedPose
                        ? `已选姿势参考：${selectedPose.title}（仅控姿态，不干扰场景与服装）`
                        : '姿势参考：自动安排（可选从姿势库锁定肢体姿态）'}
                    </span>
                  </div>
                  <div className="ps-pose-chip-actions">
                    <button
                      type="button"
                      className="btn-flat"
                      style={{ height: 28, fontSize: 12 }}
                      data-testid="free-create-pick-pose-btn"
                      onClick={() => setPosePickerOpen(true)}
                    >
                      {selectedPose ? '更换姿势' : '+ 指定姿势'}
                    </button>
                    {selectedPose && (
                      <button
                        type="button"
                        className="icon-pill-btn"
                        aria-label="清除已选姿势"
                        onClick={() => onSelectedPoseChange(null)}
                      >
                        <IconClose size={12} />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {previewShots.length > 0 && (
                <div className="ps-card">
                  <div className="ps-card-head">
                    <span className="ps-card-title">
                      已拆解 {previewShots.length} 张差异化分镜（可直接修改）
                    </span>
                    <button type="button" className="wizard-link-btn" onClick={onClearPreviewShots}>
                      清空重拆
                    </button>
                  </div>
                  {previewSummary && (
                    <div className="ip-muted-note" style={{ lineHeight: 1.45 }}>
                      {previewSummary}
                    </div>
                  )}
                  <div className="ps-shots-editor">
                    {previewShots.map((sh, idx) => (
                      <div key={sh.id} className="ps-shot-edit-item">
                        <div className="ps-shot-edit-top">
                          <span className="ps-shot-idx">镜 {idx + 1}</span>
                          <input
                            className="ps-shot-inline-input title"
                            value={sh.shotTitle}
                            onChange={(e) =>
                              onPreviewShotsChange(
                                previewShots.map((x) =>
                                  x.id === sh.id ? { ...x, shotTitle: e.target.value } : x
                                )
                              )
                            }
                          />
                          <input
                            className="ps-shot-inline-input type"
                            value={sh.shotType}
                            onChange={(e) =>
                              onPreviewShotsChange(
                                previewShots.map((x) =>
                                  x.id === sh.id ? { ...x, shotType: e.target.value } : x
                                )
                              )
                            }
                          />
                          {previewShots.length > 1 && (
                            <button
                              type="button"
                              className="ps-shot-rm"
                              onClick={() =>
                                onPreviewShotsChange(previewShots.filter((x) => x.id !== sh.id))
                              }
                            >
                              <IconClose size={10} />
                            </button>
                          )}
                        </div>
                        <textarea
                          className="ps-shot-detail-input"
                          rows={2}
                          value={sh.sceneDetail}
                          onChange={(e) =>
                            onPreviewShotsChange(
                              previewShots.map((x) =>
                                x.id === sh.id ? { ...x, sceneDetail: e.target.value } : x
                              )
                            )
                          }
                        />
                        <input
                          className="ps-shot-inline-input mood"
                          value={sh.poseAndMood}
                          onChange={(e) =>
                            onPreviewShotsChange(
                              previewShots.map((x) =>
                                x.id === sh.id ? { ...x, poseAndMood: e.target.value } : x
                              )
                            )
                          }
                        />
                      </div>
                    ))}
                    {previewShots.length < 6 && (
                      <button
                        type="button"
                        className="btn-flat"
                        style={{ height: 28, fontSize: 11.5, justifyContent: 'center' }}
                        onClick={() =>
                          onPreviewShotsChange([
                            ...previewShots,
                            {
                              id: `shot-add-${Date.now()}`,
                              shotTitle: `新视角 ${previewShots.length + 1}`,
                              shotType: '近景抓拍',
                              sceneDetail: ideaBrief.trim() || '自然生活场景切换新角度',
                              poseAndMood: '松弛微笑，自然眼神交流',
                            },
                          ])
                        }
                      >
                        <IconPlus size={11} /> 增加一镜（最多 6 张）
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* 经典场景种子（默认折叠） */}
              <div className="ps-card">
                <div className="ps-card-head">
                  <span className="ps-card-title">
                    经典场景灵感种子（{scenes.length} 套可选）
                  </span>
                  <button
                    type="button"
                    className="wizard-link-btn"
                    onClick={() => setClassicSeedOpen((v) => !v)}
                  >
                    {classicSeedOpen ? '收起' : selectedSceneId ? '已选 1 套 · 切换' : '展开挑选'}
                  </button>
                </div>
                {classicSeedOpen && (
                  <>
                    <div className="ps-cat-tabs">
                      {CATEGORY_TABS.map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          className={`ps-cat-tab ${categoryFilter === cat.id ? 'active' : ''}`}
                          onClick={() => setCategoryFilter(cat.id)}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>
                    <div className="ps-scene-grid">
                      {filteredScenes.map((sc) => {
                        const active = selectedSceneId === sc.id;
                        return (
                          <button
                            key={sc.id}
                            type="button"
                            className={`ps-scene-card ${active ? 'active' : ''}`}
                            onClick={() => {
                              onSelectedSceneIdChange(active ? '' : sc.id);
                              if (!active && !ideaBrief.trim()) {
                                onIdeaBriefChange(`${sc.name}：${sc.tagline}`);
                              }
                            }}
                          >
                            <div className="ps-scene-card-top">
                              <span className="ps-scene-name">{sc.name}</span>
                              {active && (
                                <span className="lime-check-box">
                                  <IconCheck size={10} />
                                </span>
                              )}
                            </div>
                            <span className="ps-scene-tagline">{sc.tagline}</span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>
          ) : (
            <div className="ps-v3-create-stack">
              <div className="ps-card">
                <div className="ps-card-head">
                  <span className="ps-card-title">AI 运营策划方向（可选）</span>
                  <div className="ps-inline-pills">
                    <span className="ip-muted-note">每套</span>
                    {SHOT_COUNT_OPTIONS.map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`ps-mini-pill ${campaignShotsPerSet === n ? 'active' : ''}`}
                        onClick={() => onCampaignShotsPerSetChange(n)}
                      >
                        {n}镜
                      </button>
                    ))}
                  </div>
                </div>
                <input
                  className="studio-input"
                  value={directionHint}
                  maxLength={120}
                  onChange={(e) => onDirectionHintChange(e.target.value)}
                  placeholder="留空则按 IP 人设发散，或输入：秋季通勤 / 旅行感 / 周末生活"
                />
                <div className="ps-hint-chips">
                  {DIRECTION_HINTS.map((hint) => (
                    <button
                      key={hint}
                      type="button"
                      className={`ps-hint-chip ${directionHint === hint ? 'active' : ''}`}
                      onClick={() => onDirectionHintChange(directionHint === hint ? '' : hint)}
                    >
                      {hint}
                    </button>
                  ))}
                </div>
                <div className="ps-campaign-trigger-row">
                  <button
                    type="button"
                    className="btn-flat primary"
                    style={{ flex: 1, justifyContent: 'center', height: 36 }}
                    disabled={planningCampaigns}
                    onClick={() => void onGenerateCampaigns(false)}
                  >
                    <IconSparkles size={13} />
                    {planningCampaigns
                      ? 'AI 正在构思 5 套不同场景企划（0 消耗）…'
                      : campaigns.length > 0
                        ? '再策划 5 套新企划（0 消耗）'
                        : `为「${persona.name}」策划 5 套多场景企划`}
                  </button>
                  {campaigns.length > 0 && (
                    <button
                      type="button"
                      className="btn-flat"
                      style={{ height: 36, fontSize: 12 }}
                      disabled={planningCampaigns}
                      onClick={() => void onGenerateCampaigns(true)}
                    >
                      全换一批
                    </button>
                  )}
                </div>
              </div>

              {loadingCampaigns ? (
                <div className="ps-empty-campaigns">正在读取已保存的运营企划…</div>
              ) : campaigns.length === 0 ? (
                <div className="ps-empty-campaigns">
                  <div className="ps-empty-campaigns-title">一次策划一整周的差异化选题</div>
                  <p className="ps-empty-campaigns-desc">
                    结合「{persona.name}」的人设赛道与历史记录（自动避重），一次产出 5 套不同场景、不同光线与分镜的拍摄企划，支持单套开拍或勾选多套批量拍。
                  </p>
                </div>
              ) : (
                <div className="ps-campaign-list">
                  <div className="ps-campaign-list-bar">
                    <span className="ip-muted-note">
                      共 {campaigns.length} 套企划（单次最多勾选 {MAX_BATCH_CAMPAIGNS} 套
                      {reachedCampaignLimit ? ` · 已满 ${MAX_BATCH_CAMPAIGNS}/${MAX_BATCH_CAMPAIGNS} 套` : ''}
                      ）
                    </span>
                    <button
                      type="button"
                      className="wizard-link-btn"
                      onClick={() =>
                        onSelectTopCampaigns(
                          selectedCampaignIds.length > 0
                            ? []
                            : campaigns.slice(0, 4).map((c) => c.id)
                        )
                      }
                    >
                      {selectedCampaignIds.length > 0 ? '取消全选' : '勾选前 4 套批量拍'}
                    </button>
                  </div>

                  {campaigns.map((camp) => {
                    const checked = selectedCampaignIds.includes(camp.id);
                    const disabledByLimit = !checked && reachedCampaignLimit;
                    const expanded = expandedCampaignId === camp.id;
                    const shots = getCampaignShots(camp);
                    const linkedShoot = camp.generatedShootId
                      ? personaShoots.find((s) => s.id === camp.generatedShootId)
                      : null;

                    return (
                      <div
                        key={camp.id}
                        className={`ps-campaign-card ${checked ? 'selected' : ''}`}
                      >
                        <div className="ps-campaign-head">
                          <button
                            type="button"
                            className={`ps-check-box ${checked ? 'checked' : ''}`}
                            aria-label={disabledByLimit ? '单次最多勾选 6 套' : '勾选加入批量拍摄'}
                            title={disabledByLimit ? '单次最多勾选 6 套' : checked ? '取消勾选' : '勾选加入批量拍摄'}
                            disabled={disabledByLimit}
                            onClick={() => onToggleSelectCampaign(camp.id)}
                          >
                            {checked && <IconCheck size={10} />}
                          </button>
                          <div
                            className="ps-campaign-title-wrap"
                            onClick={() => onExpandedCampaignIdChange(expanded ? '' : camp.id)}
                          >
                            <div className="ps-campaign-title-row">
                              <span className="ps-campaign-title">{camp.title}</span>
                              <span className="ps-cat-badge">{camp.categoryLabel}</span>
                              <span className="ps-ratio-mini">
                                {resolveCampaignShootAspectRatio(
                                  aspectRatio,
                                  camp.recommendedAspectRatio
                                )}
                              </span>
                            </div>
                            <div className="ps-campaign-hook">{camp.hookReason}</div>
                          </div>
                          <button
                            type="button"
                            className="ps-campaign-del"
                            title="移除该企划"
                            onClick={() => void onDeleteCampaign(camp.id)}
                          >
                            <IconClose size={11} />
                          </button>
                        </div>

                        <div className="ps-campaign-meta-grid">
                          <div>
                            <span className="ps-meta-key">场景</span>
                            <span>{camp.sceneSetting}</span>
                          </div>
                          <div>
                            <span className="ps-meta-key">穿搭</span>
                            <span>{camp.outfitSuggestion}</span>
                          </div>
                          <div>
                            <span className="ps-meta-key">光影</span>
                            <span>{camp.lightingMood}</span>
                          </div>
                        </div>

                        <div className="ps-shots-strip-bar">
                          <button
                            type="button"
                            className="wizard-link-btn"
                            onClick={() => onExpandedCampaignIdChange(expanded ? '' : camp.id)}
                          >
                            {expanded
                              ? `收起 ${shots.length} 镜分镜`
                              : `查看/微调 ${shots.length} 镜：${shots
                                  .slice(0, 3)
                                  .map((s) => s.shotTitle)
                                  .join(' · ')}…`}
                          </button>
                        </div>

                        {expanded && (
                          <div className="ps-shots-editor">
                            {shots.map((sh, idx) => (
                              <div key={sh.id} className="ps-shot-edit-item">
                                <div className="ps-shot-edit-top">
                                  <span className="ps-shot-idx">镜 {idx + 1}</span>
                                  <input
                                    className="ps-shot-inline-input title"
                                    value={sh.shotTitle}
                                    onChange={(e) =>
                                      onUpdateCampaignShotField(
                                        camp,
                                        sh.id,
                                        'shotTitle',
                                        e.target.value
                                      )
                                    }
                                  />
                                  <input
                                    className="ps-shot-inline-input type"
                                    value={sh.shotType}
                                    onChange={(e) =>
                                      onUpdateCampaignShotField(
                                        camp,
                                        sh.id,
                                        'shotType',
                                        e.target.value
                                      )
                                    }
                                  />
                                  {shots.length > 1 && (
                                    <button
                                      type="button"
                                      className="ps-shot-rm"
                                      onClick={() => onRemoveCampaignShot(camp, sh.id)}
                                    >
                                      <IconClose size={10} />
                                    </button>
                                  )}
                                </div>
                                <textarea
                                  className="ps-shot-detail-input"
                                  rows={2}
                                  value={sh.sceneDetail}
                                  onChange={(e) =>
                                    onUpdateCampaignShotField(
                                      camp,
                                      sh.id,
                                      'sceneDetail',
                                      e.target.value
                                    )
                                  }
                                />
                                <input
                                  className="ps-shot-inline-input mood"
                                  value={sh.poseAndMood}
                                  onChange={(e) =>
                                    onUpdateCampaignShotField(
                                      camp,
                                      sh.id,
                                      'poseAndMood',
                                      e.target.value
                                    )
                                  }
                                />
                              </div>
                            ))}
                            {shots.length < 6 && (
                              <button
                                type="button"
                                className="btn-flat"
                                style={{ height: 28, fontSize: 11.5, justifyContent: 'center' }}
                                onClick={() => onAddCampaignShot(camp)}
                              >
                                <IconPlus size={11} /> 增加一个新机位（最多 6 镜）
                              </button>
                            )}
                          </div>
                        )}

                        <div className="ps-campaign-actions">
                          <button
                            type="button"
                            className="btn-flat"
                            style={{ height: 30, fontSize: 11.5 }}
                            onClick={() => {
                              onLoadCampaignToIdea(camp);
                              setTab('idea');
                            }}
                          >
                            带去自由开拍
                          </button>
                          {linkedShoot && (
                            <button
                              type="button"
                              className="btn-flat"
                              style={{ height: 30, fontSize: 11.5 }}
                              onClick={() => onViewLinkedShoot(linkedShoot)}
                            >
                              查看成片 ({linkedShoot.candidates.length})
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-flat primary"
                            style={{ height: 30, fontSize: 12, marginLeft: 'auto' }}
                            disabled={Boolean(busyLabel)}
                            onClick={() => void onShootSingleCampaign(camp)}
                          >
                            <IconSparkles size={12} /> 一键拍整组（{shots.length} 张）
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 底部动作栏 */}
        <footer className="ps-v3-create-footer">
          {tab === 'idea' ? (
            <>
              <div className="ps-v3-create-count-row">
                <span className="ip-muted-note">
                  {candidStoryMode ? '多镜差异化张数（微剧情固定 4 镜）' : '多镜差异化张数'}
                </span>
                <div className="ps-batch-pills">
                  {SHOT_COUNT_OPTIONS.map((n) => {
                    const disabledByCandid = candidStoryMode && n !== 4;
                    const isActive = candidStoryMode ? n === 4 : ideaShotCount === n;
                    return (
                      <button
                        key={n}
                        type="button"
                        className={`ps-ratio-pill ${isActive ? 'active' : ''}`}
                        disabled={disabledByCandid}
                        title={disabledByCandid ? '微剧情固定 4 镜' : undefined}
                        onClick={() => onIdeaShotCountChange(n)}
                      >
                        {n} 张
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="ps-v3-create-footer-btns">
                <button
                  type="button"
                  className="btn-flat"
                  style={{ height: 38, fontSize: 12.5 }}
                  disabled={(!ideaBrief.trim() && !selectedSceneId) || splittingIdea || Boolean(busyLabel)}
                  onClick={() => void onPreviewIdeaShots()}
                >
                  {splittingIdea ? '拆解中…' : '先看分镜 (0耗)'}
                </button>
                <button
                  type="button"
                  className="btn-flat primary"
                  style={{ flex: 1, height: 38, justifyContent: 'center' }}
                  disabled={
                    (!ideaBrief.trim() && !selectedSceneId && previewShots.length === 0) ||
                    Boolean(busyLabel)
                  }
                  onClick={() => void onGenerateFromIdea()}
                >
                  <IconSparkles size={14} />
                  {busyLabel ||
                    `一键开拍 ${previewShots.length > 0 ? previewShots.length : candidStoryMode ? 4 : ideaShotCount} 张写真`}
                </button>
              </div>
            </>
          ) : selectedCampaignIds.length > 0 ? (
            <>
              <div className="ps-v3-create-count-row">
                <span className="ip-muted-note">
                  已选 <strong>{selectedCampaignIds.length}</strong> 套企划 · 每套
                </span>
                <div className="ps-batch-pills">
                  {([2, 4] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`ps-ratio-pill ${batchShotsPerCampaign === n ? 'active' : ''}`}
                      onClick={() => onBatchShotsPerCampaignChange(n)}
                    >
                      {n} 张
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                className="btn-flat primary"
                style={{ width: '100%', height: 38, justifyContent: 'center' }}
                disabled={Boolean(busyLabel) || selectedBatchTotal > 16}
                onClick={() => void onBatchShootSelectedCampaigns()}
              >
                <IconSparkles size={14} />
                {busyLabel ||
                  `一键批量拍摄 ${selectedCampaignIds.length} 套企划（共 ${selectedBatchTotal} 张）`}
              </button>
            </>
          ) : (
            <div className="ip-muted-note" style={{ textAlign: 'center', width: '100%' }}>
              点击单张企划卡「一键拍整组」，或勾选多套企划一次性批量拍完
            </div>
          )}
        </footer>
      </div>
      <PosePickerModal
        open={posePickerOpen}
        scope="photo-shoot"
        title="为本次写真指定姿势"
        selectedPoseId={selectedPose?.id}
        onSelect={(pose) => onSelectedPoseChange(pose)}
        onClear={() => onSelectedPoseChange(null)}
        onClose={() => setPosePickerOpen(false)}
      />
    </div>
  );
};
