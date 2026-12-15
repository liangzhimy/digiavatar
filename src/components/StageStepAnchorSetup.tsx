import React, { useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import type {
  AvatarStageEntity,
  PersonaEntity,
  StageFramingPreset,
  VideoAspectRatio,
  VideoResolution,
  VisualStylePresetPublic,
} from '../types.js';
import { VisualStyleTopbarSwitcher } from './VisualStylePicker.js';
import { StageSceneEditBar } from './StageProductionTools.js';
import { IconCheck, IconPlus, IconSparkles, IconTrash, IconUpload } from './Icons.js';
import {
  FRAMING_PRESET_OPTIONS,
  STAGE_RATIOS,
  STAGE_RESOLUTIONS,
  computeWizardProgress,
  fileToDataUrl,
  getPersonaThumb,
  getPersonaTurnaroundThumb,
} from './stageWizardUtils.js';

export interface StageStepAnchorSetupProps {
  stage: AvatarStageEntity | null;
  personas: PersonaEntity[];
  visualStyles: VisualStylePresetPublic[];
  creatingStage: boolean;
  onCreateStage: (personaId: string) => Promise<void>;
  onOpenCreateModal: (mode: 'create' | 'clone') => void;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onNextStep: () => void;
  onNotify: (msg: string) => void;
}

export const StageStepAnchorSetup: React.FC<StageStepAnchorSetupProps> = ({
  stage,
  personas,
  visualStyles,
  creatingStage,
  onCreateStage,
  onOpenCreateModal,
  onStageUpserted,
  onNextStep,
  onNotify,
}) => {
  const [busyAnchorSceneId, setBusyAnchorSceneId] = useState<string | null>(null);
  const [sceneOutfitNotes, setSceneOutfitNotes] = useState<Record<string, string>>({});
  const [expandedSceneIds, setExpandedSceneIds] = useState<Record<string, boolean>>({});

  // 新增场景表单
  const [newSceneOpen, setNewSceneOpen] = useState(false);
  const [newSceneName, setNewSceneName] = useState('');
  const [newSceneDesc, setNewSceneDesc] = useState('');
  const [newSceneFraming, setNewSceneFraming] = useState<StageFramingPreset>('desk-half');
  const [addingScene, setAddingScene] = useState(false);

  const anchorUploadRef = useRef<HTMLInputElement | null>(null);
  const anchorUploadTargetSceneRef = useRef<string | null>(null);
  const bgUploadRef = useRef<HTMLInputElement | null>(null);
  const bgUploadTargetSceneRef = useRef<string | null>(null);

  const stagePersona = useMemo(() => {
    if (!stage) return null;
    return personas.find((p) => p.id === stage.personaId) || null;
  }, [stage, personas]);

  const progress = computeWizardProgress(stage);

  const handleGenerateSceneAnchor = async (
    sceneId: string,
    opts?: { useQaSuggestion?: boolean }
  ) => {
    if (!stage || busyAnchorSceneId) return;
    setBusyAnchorSceneId(sceneId);
    try {
      const outfitNote = (sceneOutfitNotes[sceneId] || '').trim() || undefined;
      const res = await api.generateSceneAnchorImage(stage.id, sceneId, {
        outfitNote,
        useQaSuggestion: opts?.useQaSuggestion,
      });
      onStageUpserted(res.stage, false);
      onNotify(
        opts?.useQaSuggestion
          ? '已按审片建议重新生成场景定妆照'
          : '场景定妆照已生成，人物构图与机位已统一锁定'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '生成场景定妆照失败');
    } finally {
      setBusyAnchorSceneId(null);
    }
  };

  const handleAnchorFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const sceneId = anchorUploadTargetSceneRef.current;
    anchorUploadTargetSceneRef.current = null;
    if (!file || !stage || !sceneId) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await api.uploadSceneAnchorImage(stage.id, sceneId, dataUrl);
      onStageUpserted(res.stage, false);
      onNotify('已上传并更新该场景的定妆照');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '上传定妆照失败');
    }
  };

  const handleBackgroundFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const sceneId = bgUploadTargetSceneRef.current;
    bgUploadTargetSceneRef.current = null;
    if (!file || !stage || !sceneId) return;
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await api.uploadSceneBackgroundImage(stage.id, sceneId, dataUrl);
      onStageUpserted(res.stage, false);
      onNotify('已挂载指定背景图！点击「融合指定背景生成」即可将主播无缝置入该背景');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '上传指定背景图失败');
    }
  };

  const handleAddScene = async () => {
    if (!stage || addingScene) return;
    if (!newSceneName.trim()) {
      onNotify('请输入新场景名称');
      return;
    }
    setAddingScene(true);
    try {
      const res = await api.addAvatarStageScene(stage.id, {
        name: newSceneName.trim(),
        description: newSceneDesc.trim() || `${newSceneName.trim()}直播与口播场景`,
        framingPreset: newSceneFraming,
        autoCreateDefaultIdleAndBridge: true,
      });
      onStageUpserted(res.stage, false);
      setNewSceneName('');
      setNewSceneDesc('');
      setNewSceneFraming('desk-half');
      setNewSceneOpen(false);
      onNotify('已新增场景，并自动配好该场景的待机循环与转场模板');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '新增场景失败');
    } finally {
      setAddingScene(false);
    }
  };

  // 空状态：尚未建立任何主播台
  if (!stage) {
    return (
      <section className="avs-empty-stage">
        <div className="avs-empty-hero">
          <span className="avs-hero-tag">三步建台 · ① 选主播定妆 → ② 配置动作出片 → ③ 实时开播导出</span>
          <h2>选择一位人物，开始创建你的数字主播台</h2>
          <p>
            系统会基于你的人物形象自动锁定每个直播场景的<strong>定妆基准照</strong>，
            随后只需选择动作或输入口播文案即可一键出片，支持无缝切换动作与跨场景走位。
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
                    onClick={() => void onCreateStage(p.id)}
                  >
                    <div className="avs-persona-launch-thumb">
                      {thumb ? (
                        <img src={thumb} alt={p.name} />
                      ) : (
                        <span>{p.name.slice(0, 1)}</span>
                      )}
                    </div>
                    <div className="avs-persona-launch-meta">
                      <strong>{p.name}</strong>
                      <span>{p.roleBadge}</span>
                      <em>{creatingStage ? '正在创建…' : '选择并建台 →'}</em>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="avs-muted-tip">还没有数字人，请先点击左侧顶部切换卡新建至少一位数字人。</p>
          )}
        </div>
      </section>
    );
  }

  const personaThumb =
    (stagePersona ? getPersonaThumb(stagePersona) : undefined) ||
    stage.scenes[0]?.anchorImageUrl;
  const personaTurnaroundThumb = stagePersona
    ? getPersonaTurnaroundThumb(stagePersona)
    : undefined;

  return (
    <div className="avs-wizard-step-shell">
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

      <div className="avs-wizard-scroll-body">
        {/* 顶部区块：主播身份卡 */}
        <section className="avs-panel-card avs-identity-card">
          <div className="avs-identity-main">
            <div className="avs-identity-avatar">
              {personaThumb ? (
                <img src={personaThumb} alt={stage.personaName} />
              ) : (
                <span>{stage.personaName.slice(0, 1)}</span>
              )}
            </div>
            <div className="avs-identity-info">
              <div className="avs-identity-title-row">
                <h2>{stage.name}</h2>
                <span className="avs-identity-persona-pill">人物：{stage.personaName}</span>
              </div>
              <p className="avs-card-sub">
                统一设定画面比例、清晰度与画风后，为下方每个场景生成定妆照，即可进入第 2 步配置动作。
              </p>
            </div>
            <div className="avs-identity-cta-group">
              <button
                type="button"
                className="avs-tiny-btn primary"
                onClick={() => onOpenCreateModal('create')}
              >
                <IconPlus size={12} /> 新建其他人物主播
              </button>
              <button
                type="button"
                className="avs-tiny-btn"
                onClick={() => onOpenCreateModal('clone')}
                title="把当前主播台的全部场景、构图、指定背景图与动作蓝图一键复刻给另一位人物"
              >
                📋 克隆到其他人物
              </button>
            </div>
          </div>

          <div className="avs-identity-specs">
            <label className="avs-spec-chip">
              <span>画幅比例</span>
              <select
                value={stage.aspectRatio}
                aria-label="主播台画幅比例"
                onChange={async (e) => {
                  const res = await api.updateAvatarStage(stage.id, {
                    aspectRatio: e.target.value as VideoAspectRatio,
                  });
                  onStageUpserted(res.stage, false);
                  onNotify(`画幅比例已切换为 ${e.target.value}`);
                }}
              >
                {STAGE_RATIOS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>

            <label className="avs-spec-chip">
              <span>默认清晰度</span>
              <select
                value={stage.resolution}
                aria-label="主播台默认清晰度"
                onChange={async (e) => {
                  const res = await api.updateAvatarStage(stage.id, {
                    resolution: e.target.value as VideoResolution,
                  });
                  onStageUpserted(res.stage, false);
                  onNotify(`默认清晰度已切换为 ${e.target.value.toUpperCase()}`);
                }}
              >
                {STAGE_RESOLUTIONS.map((r) => (
                  <option key={r} value={r}>
                    {r.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>

            {visualStyles.length > 0 && (
              <div className="avs-spec-style-wrap">
                <span className="avs-spec-label">视觉画风</span>
                <VisualStyleTopbarSwitcher
                  styles={visualStyles}
                  value={stage.visualStyle}
                  onSelect={async (preset) => {
                    const res = await api.updateAvatarStage(stage.id, {
                      visualStyle: { category: preset.category, presetId: preset.id },
                    });
                    onStageUpserted(res.stage, false);
                    onNotify(`主播台画风已切换为「${preset.shortLabel}」`);
                  }}
                />
              </div>
            )}

            {personaTurnaroundThumb && (
              <div
                className="avs-turnaround-link-chip"
                title="生成各场景定妆照与全身站播照时，将自动传入该人物全身标准定妆照以锁定服饰、发型与鞋履"
              >
                <img src={personaTurnaroundThumb} alt="已关联全身定妆照" />
                <span>
                  <IconCheck size={11} /> 已关联全身定妆照 · 场景生图自动延续穿搭造型
                </span>
              </div>
            )}
          </div>
        </section>

        {/* 核心区块：场景定妆照（黄金基准帧） */}
        <section className="avs-panel-card">
          <div className="avs-card-head">
            <div>
              <h3>🖼️ 场景定妆照（黄金基准帧）</h3>
              <span className="avs-card-sub">
                每个场景只需 1 张定妆照——后续所有待机、互动与口播都以它为基准，画面与机位自然衔接不跳帧
              </span>
            </div>
            <button
              type="button"
              className="avs-tiny-btn primary"
              onClick={() => setNewSceneOpen((v) => !v)}
            >
              <IconPlus size={12} /> {newSceneOpen ? '收起' : '新增场景'}
            </button>
          </div>

          {newSceneOpen && (
            <div className="avs-inline-form avs-new-scene-bar">
              <input
                placeholder="场景名称（如：全身穿搭展厅 / 咖啡馆口播角）"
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
                    景别：{opt.label}
                  </option>
                ))}
              </select>
              <input
                placeholder="背景氛围简述（选填，也可建好后上传真实背景图）…"
                value={newSceneDesc}
                onChange={(e) => setNewSceneDesc(e.target.value)}
              />
              <button
                type="button"
                className="btn-primary"
                disabled={addingScene}
                onClick={() => void handleAddScene()}
              >
                {addingScene ? '添加中…' : '确认新增'}
              </button>
            </div>
          )}

          <div className="avs-wizard-scenes-grid">
            {stage.scenes.map((sc) => {
              const isGenerating = busyAnchorSceneId === sc.id || sc.anchorStatus === 'generating';
              const isExpanded = Boolean(expandedSceneIds[sc.id]);
              return (
                <article key={sc.id} className="avs-wizard-scene-card">
                  <div className="avs-wizard-scene-visual">
                    {sc.anchorImageUrl ? (
                      <img src={sc.anchorImageUrl} alt={sc.name} />
                    ) : (
                      <div className="avs-scene-placeholder">待生成定妆照</div>
                    )}
                    {sc.id === stage.defaultSceneId && (
                      <span className="avs-default-badge">主场景</span>
                    )}
                    {sc.anchorImageUrl && sc.anchorSource !== 'persona_face' && (
                      <span className="avs-scene-ready-pill">
                        <IconCheck size={10} /> 已定妆
                      </span>
                    )}
                  </div>

                  <div className="avs-wizard-scene-body">
                    {/* 1. 场景名称 + 构图景别 */}
                    <div className="avs-wizard-scene-head">
                      <div className="avs-wizard-scene-name-wrap">
                        <strong>{sc.name}</strong>
                        <p className="avs-scene-desc">{sc.description}</p>
                      </div>
                      <select
                        className="avs-framing-select"
                        aria-label={`${sc.name}构图景别`}
                        value={sc.framingPreset || 'desk-half'}
                        onChange={async (e) => {
                          const nextFraming = e.target.value as StageFramingPreset;
                          const res = await api.updateAvatarStageScene(stage.id, sc.id, {
                            framingPreset: nextFraming,
                          });
                          onStageUpserted(res.stage, false);
                          const label =
                            FRAMING_PRESET_OPTIONS.find((o) => o.value === nextFraming)?.label ||
                            nextFraming;
                          onNotify(`场景「${sc.name}」构图已切换为 ${label}`);
                        }}
                      >
                        {FRAMING_PRESET_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* 2. 可选：上传指定背景图预览条 */}
                    {sc.backgroundRefUrl ? (
                      <div className="avs-bg-ref-strip">
                        <img src={sc.backgroundRefUrl} alt="指定背景图" />
                        <span>已挂载指定背景图，点击下方生成将融合此背景</span>
                        <button
                          type="button"
                          className="btn-icon-tiny"
                          title="清除指定背景图"
                          onClick={async () => {
                            const res = await api.updateAvatarStageScene(stage.id, sc.id, {
                              backgroundRefUrl: null,
                            });
                            onStageUpserted(res.stage, false);
                            onNotify('已清除该场景的指定背景图');
                          }}
                        >
                          ×
                        </button>
                      </div>
                    ) : (
                      <div className="avs-bg-optional-row">
                        <button
                          type="button"
                          className="avs-link-btn"
                          onClick={() => {
                            bgUploadTargetSceneRef.current = sc.id;
                            bgUploadRef.current?.click();
                          }}
                        >
                          <IconUpload size={11} /> 上传指定背景图（选填，将主播置入你的真实场地）
                        </button>
                      </div>
                    )}

                    {/* 兜底提示 */}
                    {sc.anchorSource === 'persona_face' && (
                      <div className="avs-anchor-fallback-tip">
                        当前为人像底图占位，建议点击下方按钮一键生成真实场景定妆照
                      </div>
                    )}

                    {/* 4. 视觉审片结果（先展示后建议） */}
                    {sc.qaReview?.status === 'pending' && (
                      <div className="avs-qa-badge pending">视觉审片中…</div>
                    )}
                    {sc.qaReview?.status === 'pass' && (
                      <div className="avs-qa-badge pass">✓ 审片通过 · {sc.qaReview.summary}</div>
                    )}
                    {sc.qaReview?.status === 'warning' && (
                      <div className="avs-qa-card">
                        <div className="avs-qa-card-head">
                          <strong>⚠ 审片提示 · {sc.qaReview.summary}</strong>
                          {sc.qaReview.hasAutoFix && (
                            <button
                              type="button"
                              className="avs-tiny-btn primary"
                              disabled={isGenerating}
                              onClick={() =>
                                void handleGenerateSceneAnchor(sc.id, { useQaSuggestion: true })
                              }
                            >
                              一键按建议重做
                            </button>
                          )}
                        </div>
                        {sc.qaReview.issues.length > 0 && (
                          <ul className="avs-qa-issues">
                            {sc.qaReview.issues.slice(0, 2).map((iss, idx) => (
                              <li key={`${iss.category}-${idx}`}>
                                <span>[{iss.category}]</span> {iss.description}
                                {iss.fixHint ? `（建议：${iss.fixHint}）` : ''}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {sc.anchorError && <p className="avs-err-line">{sc.anchorError}</p>}

                    {/* 3. 核心主按钮：AI 生成定妆照 + 直接上传成图 */}
                    <div className="avs-wizard-scene-actions">
                      <button
                        type="button"
                        className="btn-primary avs-scene-main-btn"
                        disabled={isGenerating}
                        onClick={() => void handleGenerateSceneAnchor(sc.id)}
                      >
                        <IconSparkles size={13} />
                        {isGenerating
                          ? '正在生成定妆照…'
                          : sc.backgroundRefUrl
                            ? '融合指定背景生成'
                            : 'AI 生成场景定妆照'}
                      </button>

                      <button
                        type="button"
                        className="avs-tiny-btn"
                        onClick={() => {
                          anchorUploadTargetSceneRef.current = sc.id;
                          anchorUploadRef.current?.click();
                        }}
                      >
                        <IconUpload size={11} /> 直接上传成图
                      </button>

                      <button
                        type="button"
                        className="avs-link-btn"
                        onClick={() =>
                          setExpandedSceneIds((prev) => ({
                            ...prev,
                            [sc.id]: !prev[sc.id],
                          }))
                        }
                      >
                        {isExpanded ? '收起更多 ▲' : '更多设置 ▼'}
                      </button>
                    </div>

                    {/* 次要折叠区：穿搭说明、重命名、设默认场景、删除场景 */}
                    {isExpanded && (
                      <div className="avs-scene-more-box">
                        <input
                          className="avs-scene-outfit-input"
                          value={sceneOutfitNotes[sc.id] || ''}
                          onChange={(e) =>
                            setSceneOutfitNotes((prev) => ({ ...prev, [sc.id]: e.target.value }))
                          }
                          placeholder="本场景穿搭微调（选填，留空则延续同款穿搭）"
                        />
                        <div className="avs-scene-more-row">
                          <StageSceneEditBar
                            stage={stage}
                            scene={sc}
                            onStageUpserted={onStageUpserted}
                            onNotify={onNotify}
                          />
                          {stage.scenes.length > 1 && (
                            <button
                              type="button"
                              className="avs-tiny-btn danger-ghost"
                              onClick={async () => {
                                const res = await api.deleteAvatarStageScene(stage.id, sc.id);
                                onStageUpserted(res.stage, false);
                                onNotify(`已删除场景「${sc.name}」`);
                              }}
                            >
                              <IconTrash size={11} /> 删除场景
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </div>

      {/* 底部固定引导条 */}
      <footer className="avs-wizard-footer">
        <div className="avs-wizard-footer-status">
          <span className={`avs-status-dot ${progress.step1Done ? 'ok' : ''}`} />
          <span>
            {progress.step1Done
              ? `已就绪 ${progress.readyAnchors}/${progress.totalScenes} 个场景定妆照，可以配置动作与口播`
              : '建议先生成或上传至少 1 张场景定妆照，再进入下一步'}
          </span>
        </div>
        <button
          type="button"
          className="btn-primary avs-wizard-next-btn"
          onClick={onNextStep}
          data-testid="step1-next-btn"
        >
          下一步：配置对应动作 →
        </button>
      </footer>
    </div>
  );
};
