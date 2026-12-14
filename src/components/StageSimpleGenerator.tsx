import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  AccountProfile,
  AvatarStageClip,
  AvatarStageEntity,
  PersonaEntity,
  StageActionTemplateCategory,
  StageActionTemplatePublic,
  VideoCreditCosts,
  VisualStylePresetPublic,
} from '../types.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';
import { getClientDurationCreditBreakdown } from './StageProductionTools.js';
import { StageSimpleOptionsDrawer } from './StageSimpleOptionsDrawer.js';
import {
  IconCheck,
  IconDownload,
  IconFilm,
  IconPlay,
  IconSettings,
  IconSparkles,
  IconSunMoon,
} from './Icons.js';
import {
  DEFAULT_SIMPLE_OVERRIDES,
  countActiveSimpleOverrides,
  countChineseChars,
  findMatchingSceneForFraming,
  findMatchingStageForPersona,
  getPersonaThumb,
  orchestrateSimpleDigitalHumanGenerate,
  resolvePreferredFramingForTemplate,
  sortTemplatesForSimpleMode,
  type SimpleAdvancedOverrides,
  type SimpleGeneratePhase,
} from './stageWizardUtils.js';

export interface StageSimpleGeneratorProps {
  stages: AvatarStageEntity[];
  activeStage: AvatarStageEntity | null;
  personas: PersonaEntity[];
  templates: StageActionTemplatePublic[];
  visualStyles: VisualStylePresetPublic[];
  creditCosts: VideoCreditCosts;
  theme: 'atelier-light' | 'darkroom';
  onToggleTheme: () => void;
  onSelectStage: (stageId: string) => void;
  onStageUpserted: (stage: AvatarStageEntity, select?: boolean) => void;
  onAccountUpdated: (user: AccountProfile) => void;
  onOpenMemberCenter: () => void;
  onEnterProMode: () => void;
  onNotify: (msg: string) => void;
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
  templates,
  visualStyles,
  creditCosts,
  theme,
  onToggleTheme,
  onSelectStage,
  onStageUpserted,
  onAccountUpdated,
  onOpenMemberCenter,
  onEnterProMode,
  onNotify,
}) => {
  const sortedTemplates = useMemo(() => sortTemplatesForSimpleMode(templates), [templates]);

  // 1. 选中的人物
  const [selectedPersonaId, setSelectedPersonaId] = useState<string>(
    () => activeStage?.personaId || personas[0]?.id || ''
  );

  useEffect(() => {
    if (!personas.length) return;
    if (!selectedPersonaId || !personas.some((p) => p.id === selectedPersonaId)) {
      setSelectedPersonaId(activeStage?.personaId || personas[0]!.id);
    }
  }, [personas, activeStage?.personaId, selectedPersonaId]);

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

  // 预览与生成状态
  const [previewClipId, setPreviewClipId] = useState<string | null>(null);
  const [generatingPhase, setGeneratingPhase] = useState<SimpleGeneratePhase | null>(null);
  const [busyAnchor, setBusyAnchor] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  // 当前人物的所有已就绪或正在生成的视频片段（新生成的排前）
  const personaClips = useMemo<AvatarStageClip[]>(() => {
    if (!matchedStage) return [];
    return [...matchedStage.clips]
      .filter((c) => Boolean(c.videoUrl) || c.generationStatus === 'generating')
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }, [matchedStage]);

  const activePreviewClip = useMemo<AvatarStageClip | null>(() => {
    if (!matchedStage) return null;
    if (previewClipId) {
      const hit = matchedStage.clips.find((c) => c.id === previewClipId);
      if (hit) return hit;
    }
    return personaClips[0] || null;
  }, [matchedStage, previewClipId, personaClips]);

  // 切换人物时同步关联主播台和默认预览片
  const handleSelectPersona = (personaId: string) => {
    setSelectedPersonaId(personaId);
    setPreviewClipId(null);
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

  const isClipRendering =
    Boolean(generatingPhase) || activePreviewClip?.generationStatus === 'generating';

  useEffect(() => {
    if (!isClipRendering) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isClipRendering, activePreviewClip?.id]);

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

  const handleGenerate = async () => {
    if (!selectedPersona) {
      onNotify('请先选择一位人物');
      return;
    }
    if (!selectedTemplate) {
      onNotify('请先选择一个视频模板');
      return;
    }
    if (generatingPhase) return;

    try {
      const { clipId, didGenerateAnchor, result } = await orchestrateSimpleDigitalHumanGenerate({
        personaId: selectedPersona.id,
        template: selectedTemplate,
        scriptText,
        overrides,
        existingStage: matchedStage,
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
        generateClip: async (stageId, cid) => api.generateAvatarStageClip(stageId, cid),
      });

      setPreviewClipId(clipId);
      onStageUpserted(result.stage, true);
      if (result.account) onAccountUpdated(result.account);
      // 本次自定义背景已融合入场景，清空暂存避免下次重复覆盖
      if (overrides.customBgDataUrl) {
        setOverrides((prev) => ({ ...prev, customBgDataUrl: null, customBgName: null }));
      }
      onNotify(
        didGenerateAnchor
          ? `已完成场景定妆并提交「${selectedTemplate.commandLabel}」渲染（消耗 ${result.creditsCost} 积分）`
          : `已提交「${selectedTemplate.commandLabel}」视频渲染（消耗 ${result.creditsCost} 积分）`
      );
    } catch (err) {
      if (err instanceof ApiError && (err.status === 402 || err.code === 'QUOTA_EXCEEDED')) {
        onNotify(err.message);
        onOpenMemberCenter();
        return;
      }
      onNotify(err instanceof Error ? err.message : '生成数字人视频失败');
    } finally {
      setGeneratingPhase(null);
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
    if (generatingPhase === 'stage') return '第 1/3 步：正在准备人物与场景…';
    if (generatingPhase === 'anchor') return '第 1/3 步：正在自动生成场景定妆照…';
    if (generatingPhase === 'planning') return '第 2/3 步：AI 编排镜头与口型…';
    if (generatingPhase === 'generating') return '第 3/3 步：正在提交高清视频渲染…';
    if (activePreviewClip?.generationStatus === 'generating') {
      return `视频渲染中 ${elapsedSec}s…`;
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
      {/* 极简顶部栏：标题 + 唯一的「⚙ 高级选项」按钮 */}
      <header className="stage-topbar vwb-topbar avs-simple-topbar">
        <div className="avs-simple-heading">
          <h1 className="stage-serif-title">数字人视频</h1>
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
              <div className="avs-log-empty">
                还没有人物形象，请先在左侧「人物资产」创建一位人物。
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
                  activePreviewClip?.generationStatus === 'generating'
                }
                onClick={() => void handleGenerate()}
                data-testid="simple-generate-btn"
              >
                <IconSparkles size={15} />
                <span>{generateButtonLabel}</span>
              </button>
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
              {isClipRendering ? (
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
                          ? '正在编排口播镜头…'
                          : activePreviewClip?.generationProgressStage || '正在渲染数字人视频…'}
                    </strong>
                    <span>已耗时 {elapsedSec}s · 完成后自动在此播放</span>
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

            {/* 最近已生成的视频记录条 */}
            {personaClips.length > 0 && (
              <div className="avs-simple-history-block">
                <div className="avs-simple-history-head">
                  <span>已生成视频（{personaClips.length}）</span>
                </div>
                <div className="avs-simple-history-strip">
                  {personaClips.slice(0, 8).map((clip) => {
                    const isActive = clip.id === activePreviewClip?.id;
                    const isGen = clip.generationStatus === 'generating';
                    return (
                      <button
                        key={clip.id}
                        type="button"
                        className={`avs-simple-history-pill ${isActive ? 'active' : ''}`}
                        onClick={() => setPreviewClipId(clip.id)}
                      >
                        <span className={`avs-status-dot ${isGen ? 'busy' : 'ready'}`} />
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
