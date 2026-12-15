import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../api/client.js';
import type {
  AccountProfile,
  AspectRatio,
  IpPhotoShootEntity,
  IpPlatformCardPublic,
  IpPostEntity,
  IpPostSlide,
  PersonaEntity,
  PhotoRealismSkillPublic,
} from '../types.js';
import {
  exportPostSlidePng,
  POST_TEMPLATE_OPTIONS,
  POST_THEME_OPTIONS,
  renderPostSlideToCanvas,
} from '../utils/postCanvasRenderer.js';
import {
  buildPostPublishPackZip,
  sanitizeArchiveFilename,
  triggerBlobDownload,
} from '../utils/zipPackBuilder.js';
import {
  IconAlert,
  IconCheck,
  IconDownload,
  IconFilm,
  IconImagePlus,
  IconPlus,
  IconSparkles,
  IconSunMoon,
  IconTrash,
} from './Icons.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';
import {
  RealismSkillPicker,
  resolveDefaultRealismSkillId,
} from './RealismSkillPicker.js';

const SLIDE_COUNTS = [1, 3, 4, 6] as const;

const ROLE_LABELS: Record<IpPostSlide['role'], string> = {
  cover: '封面',
  scene: '场景',
  point: '要点',
  summary: '总结',
};

interface PostStudioViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  platforms: IpPlatformCardPublic[];
  realismSkills: PhotoRealismSkillPublic[];
  posts: IpPostEntity[];
  shoots: IpPhotoShootEntity[];
  theme: 'atelier-light' | 'darkroom';
  onToggleTheme: () => void;
  onSelectPersona: (personaId: string) => void;
  onPostUpserted: (post: IpPostEntity) => void;
  onPostDeleted: (postId: string) => void;
  onAccountUpdated: (user: AccountProfile) => void;
  onOpenMemberCenter: () => void;
  onCreateIp: () => void;
  onConvertToSpokenVideo: (post: IpPostEntity) => void;
  onNotify: (msg: string) => void;
}

export const PostStudioView: React.FC<PostStudioViewProps> = ({
  persona,
  personas,
  platforms,
  realismSkills,
  posts,
  shoots,
  theme,
  onToggleTheme,
  onSelectPersona,
  onPostUpserted,
  onPostDeleted,
  onAccountUpdated,
  onOpenMemberCenter,
  onCreateIp,
  onConvertToSpokenVideo,
  onNotify,
}) => {
  const personaPosts = useMemo(
    () => (persona ? posts.filter((p) => p.personaId === persona.id) : []),
    [posts, persona]
  );

  // 可零消耗复用的本 IP 写真相册图片
  const reusablePhotos = useMemo(() => {
    if (!persona) return [];
    const out: Array<{ id: string; imageUrl: string; label: string }> = [];
    for (const sh of shoots) {
      if (sh.personaId !== persona.id) continue;
      for (const c of sh.candidates) {
        out.push({ id: c.id, imageUrl: c.imageUrl, label: sh.title });
      }
    }
    return out;
  }, [shoots, persona]);

  const [creatingNew, setCreatingNew] = useState(false);
  const [activePostId, setActivePostId] = useState<string>('');
  const [activeSlideIdx, setActiveSlideIdx] = useState<number>(0);

  // 新建选题表单
  const [planPlatformId, setPlanPlatformId] = useState<string>('xiaohongshu');
  const [planAspectRatio, setPlanAspectRatio] = useState<AspectRatio>('3:4');
  const [planSlideCount, setPlanSlideCount] = useState<number>(3);
  const [planRealismSkillId, setPlanRealismSkillId] = useState<string>('');
  const [editorRealismSkillId, setEditorRealismSkillId] = useState<string>('');
  const [planTopic, setPlanTopic] = useState<string>('');

  // 当前编辑草稿（实时改字零延迟）
  const [draft, setDraft] = useState<IpPostEntity | null>(null);
  const [hashtagText, setHashtagText] = useState<string>('');
  const [photoPickerOpen, setPhotoPickerOpen] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // 初始化默认去 AI 感摄影 Skill
  useEffect(() => {
    if (realismSkills.length === 0) return;
    const defId = resolveDefaultRealismSkillId(realismSkills);
    setPlanRealismSkillId((prev) => prev || defId);
    setEditorRealismSkillId((prev) => prev || defId);
  }, [realismSkills]);

  // 同步当前编辑图文所用的去 AI 感 Skill
  useEffect(() => {
    if (!draft) return;
    if (draft.realismSkillId) {
      setEditorRealismSkillId(draft.realismSkillId);
    } else if (realismSkills.length > 0) {
      setEditorRealismSkillId(resolveDefaultRealismSkillId(realismSkills));
    }
  }, [draft?.id, draft?.realismSkillId, realismSkills]);

  // 切换人物时初始化默认平台与选中笔记
  useEffect(() => {
    if (!persona) return;
    const primary = persona.profile.ipStrategy?.primaryPlatforms?.[0];
    const matched =
      (primary && platforms.find((p) => p.id === primary)) ||
      platforms.find((p) => p.id === 'xiaohongshu') ||
      platforms[0];
    if (matched) {
      setPlanPlatformId(matched.id);
      setPlanAspectRatio(matched.defaultAspectRatio);
    }
    setCreatingNew(false);
    setActivePostId('');
    setActiveSlideIdx(0);
    setPhotoPickerOpen(false);
  }, [persona?.id, platforms]);

  const activePost = useMemo(() => {
    if (creatingNew || personaPosts.length === 0) return null;
    return personaPosts.find((p) => p.id === activePostId) || personaPosts[0] || null;
  }, [creatingNew, personaPosts, activePostId]);

  const activePostIdRef = useRef<string>('');
  useEffect(() => {
    if (!activePost) {
      activePostIdRef.current = '';
      setDraft(null);
      setHashtagText('');
      return;
    }
    if (activePostIdRef.current !== activePost.id) {
      activePostIdRef.current = activePost.id;
      setDraft(activePost);
      setHashtagText(activePost.hashtags.map((h) => `#${h}`).join(' '));
      setActiveSlideIdx((idx) => Math.min(idx, Math.max(0, activePost.slides.length - 1)));
      return;
    }
    // 同篇图文轮询刷新时，仅同步后台生成的底图/状态/质检结果，保留用户正在编辑的文案与叠字
    setDraft((prev) => {
      if (!prev || prev.id !== activePost.id) return activePost;
      return {
        ...prev,
        updatedAt: activePost.updatedAt,
        slides: prev.slides.map((sl) => {
          const fresh = activePost.slides.find((f) => f.id === sl.id);
          if (!fresh) return sl;
          return {
            ...sl,
            imageUrl: fresh.imageUrl || sl.imageUrl,
            generationStatus: fresh.generationStatus,
            generationError: fresh.generationError,
            qaReview: fresh.qaReview,
          };
        }),
      };
    });
  }, [activePost]);

  // 后台异步配图生成 & QA 轻量轮询
  const hasGeneratingSlides = Boolean(
    activePost?.slides.some((s) => s.generationStatus === 'generating')
  );
  const hasPendingQa = Boolean(
    activePost?.slides.some((s) => s.qaReview?.status === 'pending')
  );
  useEffect(() => {
    if (!activePost || (!hasGeneratingSlides && !hasPendingQa)) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.getIpPost(activePost.id);
        if (!cancelled) onPostUpserted(res.post);
      } catch {
        // ignore transient poll errors
      }
    }, 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activePost?.id, hasGeneratingSlides, hasPendingQa, onPostUpserted]);

  const activeSlide: IpPostSlide | null =
    draft && draft.slides.length > 0 ? draft.slides[activeSlideIdx] || draft.slides[0] || null : null;

  // 实时 Canvas 叠字渲染（<50ms，零生图消耗）
  useEffect(() => {
    if (!canvasRef.current || !draft || !activeSlide) return;
    let cancelled = false;
    void renderPostSlideToCanvas(canvasRef.current, activeSlide, {
      aspectRatio: draft.aspectRatio,
      personaName: draft.personaName,
      slideTotal: draft.slides.length,
    }).catch(() => {
      if (!cancelled) {
        // ignore canvas errors
      }
    });
    return () => {
      cancelled = true;
    };
  }, [draft, activeSlide]);

  if (!persona) {
    return (
      <main className="studio-stage ip-home">
        <div className="ip-empty-state">
          <h2 className="champagne-serif-title">先创建你的个人 IP</h2>
          <p className="champagne-sub">
            输入一个选题，AI 按你的 IP 口吻写爆款文案、批量配同人场景图，并支持零成本实时改字排版。
          </p>
          <button type="button" className="btn-flat primary" onClick={onCreateIp}>
            <IconSparkles size={14} /> 新建个人 IP
          </button>
        </div>
      </main>
    );
  }

  const pillars = persona.profile.ipStrategy?.contentPillars || [];

  const handlePlanPost = async () => {
    if (!planTopic.trim() || busyLabel) return;
    setBusyLabel('AI 正在按 IP 人设与平台规范策划图文方案…');
    try {
      const res = await api.planIpPost({
        personaId: persona.id,
        platformId: planPlatformId,
        topic: planTopic.trim(),
        slideCount: planSlideCount,
        aspectRatio: planAspectRatio,
        realismSkillId: planRealismSkillId || undefined,
      });
      onPostUpserted(res.post);
      setActivePostId(res.post.id);
      setActiveSlideIdx(0);
      setCreatingNew(false);
      setPlanTopic('');
      onNotify(`已生成「${res.post.title}」图文方案，可直接修改文案或一键配图`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '图文策划生成失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const patchActiveSlide = (patch: Partial<IpPostSlide>) => {
    if (!draft || !activeSlide) return;
    setDraft({
      ...draft,
      slides: draft.slides.map((sl) => (sl.id === activeSlide.id ? { ...sl, ...patch } : sl)),
    });
  };

  const handleSaveDraft = async (): Promise<IpPostEntity | null> => {
    if (!draft || saving) return null;
    setSaving(true);
    try {
      const parsedTags = hashtagText
        .split(/[\s,，、#]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await api.updateIpPost(draft.id, {
        title: draft.title,
        body: draft.body,
        hashtags: parsedTags,
        spokenScript: draft.spokenScript,
        slides: draft.slides.map((sl) => ({
          id: sl.id,
          visualBrief: sl.visualBrief,
          imageUrl: sl.imageUrl,
          overlayTemplate: sl.overlayTemplate,
          overlayTheme: sl.overlayTheme,
          overlayPosition: sl.overlayPosition,
          overlayBadge: sl.overlayBadge,
          overlayHeadline: sl.overlayHeadline,
          overlaySubline: sl.overlaySubline,
          overlayFontScale: sl.overlayFontScale,
        })),
      });
      onPostUpserted(res.post);
      onNotify('图文文案与排版已保存');
      return res.post;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '保存失败');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateSlides = async (slideIds?: string[]) => {
    if (!draft || busyLabel || hasGeneratingSlides) return;
    const count = slideIds
      ? slideIds.length
      : draft.slides.filter((s) => !s.imageUrl).length || draft.slides.length;
    setBusyLabel(`正在启动 ${count} 张锁脸配图任务…`);
    try {
      const res = await api.generateIpPostImages(
        draft.id,
        slideIds,
        true,
        editorRealismSkillId || undefined
      );
      onPostUpserted(res.post);
      if (res.user) onAccountUpdated(res.user);
      onNotify(`已启动 ${count} 张锁脸配图并发生成，完成后自动叠加排版`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'QUOTA_EXCEEDED') {
        onOpenMemberCenter();
      }
      onNotify(err instanceof Error ? err.message : '生成配图失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleCopyFullCopy = async () => {
    if (!draft) return;
    const tags = hashtagText.trim();
    const full = `${draft.title}\n\n${draft.body}${tags ? `\n\n${tags}` : ''}`;
    try {
      await navigator.clipboard.writeText(full);
      onNotify('已复制标题、正文与标签到剪贴板');
    } catch {
      onNotify('复制失败，请手动选中文本复制');
    }
  };

  const handleExportSlide = async (slide: IpPostSlide) => {
    if (!draft) return;
    await exportPostSlidePng(slide, {
      aspectRatio: draft.aspectRatio,
      personaName: draft.personaName,
      slideTotal: draft.slides.length,
      filename: `${draft.personaName}-${draft.platformId}-p${slide.index + 1}.png`,
    });
    onNotify(`已导出第 ${slide.index + 1} 页高清 PNG`);
  };

  const handleExportAllSlides = async () => {
    if (!draft) return;
    setBusyLabel('正在打包完整发布包 (.zip)…');
    try {
      const zipBlob = await buildPostPublishPackZip(draft);
      const fname = `${sanitizeArchiveFilename(`${draft.personaName}-${draft.platformName}-${draft.title}`)}.zip`;
      triggerBlobDownload(zipBlob, fname);
      onNotify(`已打包下载发布包（含文案 + ${draft.slides.length} 张 1080P PNG）`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '打包发布包失败');
    } finally {
      setBusyLabel(null);
    }
  };

  const handleDeletePost = async () => {
    if (!draft) return;
    try {
      await api.deleteIpPost(draft.id);
      onPostDeleted(draft.id);
      setActivePostId('');
      onNotify('已删除该篇图文');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除失败');
    }
  };

  const showPlannerForm = creatingNew || !draft;
  const spokenChars = (draft?.spokenScript || '').replace(/\s+/g, '').length;
  const estSeconds = Math.max(5, Math.round(spokenChars / 4.2));
  const missingImagesCount = draft ? draft.slides.filter((s) => !s.imageUrl).length : 0;

  return (
    <main className="studio-stage post-studio-stage">
      <header className="stage-topbar">
        <div className="stage-heading">
          <h1 className="stage-serif-title">爆款图文工坊</h1>
          <PersonaSwitcher
            variant="pill"
            personas={personas}
            activePersona={persona}
            onSelectPersona={onSelectPersona}
            onCreatePersona={onCreateIp}
            testId="post-studio-persona-switcher"
          />
          {personaPosts.length > 0 && !showPlannerForm && (
            <select
              className="studio-input post-switcher-select"
              value={draft?.id || ''}
              onChange={(e) => {
                setActivePostId(e.target.value);
                setActiveSlideIdx(0);
              }}
            >
              {personaPosts.map((p) => (
                <option key={p.id} value={p.id}>
                  [{p.platformName}] {p.title}
                </option>
              ))}
            </select>
          )}
          {!showPlannerForm && (
            <button
              type="button"
              className="btn-flat"
              style={{ height: 32, fontSize: 12.5 }}
              onClick={() => setCreatingNew(true)}
            >
              <IconPlus size={13} /> 新建选题
            </button>
          )}
        </div>

        <div className="topbar-tools">
          <div className="white-pill-group">
            <button
              type="button"
              className="icon-pill-btn"
              title={theme === 'atelier-light' ? '暗色' : '亮色'}
              onClick={onToggleTheme}
            >
              <IconSunMoon />
            </button>
            <LanguageSwitcher />
          </div>
        </div>
      </header>

      {showPlannerForm ? (
        <section className="post-planner-shell">
          <div className="post-planner-card">
            <div className="post-planner-head">
              <div>
                <h2 className="champagne-serif-title" style={{ fontSize: 24, margin: 0 }}>
                  输入一个选题，产出全套图文 + 配套口播稿
                </h2>
                <p className="ip-muted-note" style={{ marginTop: 4 }}>
                  AI 自动结合「{persona.name}」的运营定位与目标平台规则，生成标题、正文、多页配图规划与实时叠字封面。
                </p>
              </div>
              {personaPosts.length > 0 && (
                <button
                  type="button"
                  className="btn-flat"
                  onClick={() => setCreatingNew(false)}
                >
                  返回已有图文
                </button>
              )}
            </div>

            <div className="field-group">
              <label className="field-label">1. 选择目标发布平台（自动联动画幅与文风）</label>
              <div className="ps-chip-group">
                {platforms.map((plat) => {
                  const active = planPlatformId === plat.id;
                  const isPrimary = persona.profile.ipStrategy?.primaryPlatforms?.includes(plat.id);
                  return (
                    <button
                      key={plat.id}
                      type="button"
                      className={`option-pill ${active ? 'active' : ''}`}
                      onClick={() => {
                        setPlanPlatformId(plat.id);
                        setPlanAspectRatio(plat.defaultAspectRatio);
                      }}
                    >
                      {isPrimary ? '★ ' : ''}
                      {plat.name} · {plat.defaultAspectRatio}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="field-group">
              <label className="field-label">2. 配图页数</label>
              <div className="ps-chip-group">
                {SLIDE_COUNTS.map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    className={`option-pill ${planSlideCount === cnt ? 'active' : ''}`}
                    onClick={() => setPlanSlideCount(cnt)}
                  >
                    {cnt} 页{cnt === 1 ? '（单图封面）' : cnt === 3 ? '（推荐轻量组图）' : ''}
                  </button>
                ))}
              </div>
            </div>

            <div className="field-group">
              <label className="field-label">3. 去 AI 感摄影 Skill（默认开启，可随时切换风格或关闭对比）</label>
              <RealismSkillPicker
                skills={realismSkills}
                value={planRealismSkillId}
                onChange={setPlanRealismSkillId}
                disabled={Boolean(busyLabel)}
                title="配图去 AI 感规则"
              />
            </div>

            <div className="field-group">
              <label className="field-label">4. 选题想法 / 要表达的核心观点</label>
              {pillars.length > 0 && (
                <div className="ps-chip-group" style={{ marginBottom: 6 }}>
                  <span className="ip-muted-note">快捷栏目灵感：</span>
                  {pillars.map((pillar) => (
                    <button
                      key={pillar}
                      type="button"
                      className="ps-ratio-pill"
                      onClick={() =>
                        setPlanTopic((prev) =>
                          prev.trim() ? `${prev}（围绕「${pillar}」）` : `分享一期「${pillar}」的实战避坑指南`
                        )
                      }
                    >
                      + {pillar}
                    </button>
                  ))}
                </div>
              )}
              <textarea
                className="studio-textarea"
                rows={4}
                value={planTopic}
                maxLength={600}
                onChange={(e) => setPlanTopic(e.target.value)}
                placeholder="例如：30岁职场女性秋冬通勤穿搭的3个显贵法则，不买大牌也能穿出松弛高级感…"
              />
            </div>

            <div className="post-planner-footer">
              <span className="ip-muted-note">
                画幅：{planAspectRatio} · 先免费出文案与叠字排版，满意后再按需并发生成配图底图
              </span>
              <button
                type="button"
                className="btn-flat primary"
                disabled={!planTopic.trim() || Boolean(busyLabel)}
                onClick={() => void handlePlanPost()}
              >
                <IconSparkles size={14} />
                {busyLabel || 'AI 生成图文方案'}
              </button>
            </div>
          </div>
        </section>
      ) : (
        <div className="post-workspace-grid">
          {/* 左列：文案编辑 + 一鱼多吃转口播短视频 */}
          <section className="post-copy-column">
            <div className="post-copy-scroll">
              <div className="post-meta-row">
                <span className="ip-chip strong">
                  {draft.platformName} · {draft.aspectRatio}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn-flat"
                    style={{ height: 30, fontSize: 12 }}
                    onClick={() => void handleCopyFullCopy()}
                  >
                    复制全文
                  </button>
                  <button
                    type="button"
                    className="btn-flat primary"
                    style={{ height: 30, fontSize: 12 }}
                    disabled={saving}
                    onClick={() => void handleSaveDraft()}
                  >
                    {saving ? '保存中…' : '保存修改'}
                  </button>
                  <button
                    type="button"
                    className="icon-pill-btn"
                    style={{ width: 30, height: 30 }}
                    title="删除这篇图文"
                    onClick={() => void handleDeletePost()}
                  >
                    <IconTrash size={13} />
                  </button>
                </div>
              </div>

              {draft.titleOptions.length > 1 && (
                <div className="field-group">
                  <label className="field-label">爆款备选标题（点击切换）</label>
                  <div className="post-title-options">
                    {draft.titleOptions.map((opt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className={`post-title-opt ${draft.title === opt ? 'active' : ''}`}
                        onClick={() => setDraft({ ...draft, title: opt })}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="field-group">
                <label className="field-label">发布标题</label>
                <input
                  className="studio-input"
                  value={draft.title}
                  maxLength={80}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                />
              </div>

              <div className="field-group">
                <label className="field-label">正文文案</label>
                <textarea
                  className="studio-textarea"
                  rows={8}
                  value={draft.body}
                  onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                />
              </div>

              <div className="field-group">
                <label className="field-label">话题标签</label>
                <input
                  className="studio-input"
                  value={hashtagText}
                  onChange={(e) => setHashtagText(e.target.value)}
                  placeholder="#职场干货 #个人IP #效率工具"
                />
              </div>

              {/* 一鱼多吃：一键转口播短视频 */}
              <div className="post-repurpose-card">
                <div className="post-repurpose-head">
                  <span className="ps-card-title">一鱼多吃 · 配套口播短视频</span>
                  <span className="ip-muted-note">
                    约 {spokenChars} 字 / {estSeconds} 秒
                  </span>
                </div>
                <textarea
                  className="studio-textarea"
                  rows={3}
                  value={draft.spokenScript}
                  onChange={(e) => setDraft({ ...draft, spokenScript: e.target.value })}
                  placeholder="提炼好的 15~30 秒自然口播稿…"
                />
                <button
                  type="button"
                  className="btn-flat primary"
                  style={{ width: '100%', justifyContent: 'center' }}
                  onClick={async () => {
                    const saved = (await handleSaveDraft()) || draft;
                    onConvertToSpokenVideo(saved);
                  }}
                >
                  <IconFilm size={14} /> 一键带入数字主播台拍口播视频
                </button>
              </div>
            </div>
          </section>

          {/* 右列：多页配图 + 0 成本实时 Canvas 叠字编辑器 */}
          <section className="post-visual-column">
            {/* 页签与批量出图栏 */}
            <div className="post-slide-bar">
              <div className="post-slide-tabs">
                {draft.slides.map((sl, idx) => (
                  <button
                    key={sl.id}
                    type="button"
                    className={`post-slide-tab ${idx === activeSlideIdx ? 'active' : ''}`}
                    onClick={() => {
                      setActiveSlideIdx(idx);
                      setPhotoPickerOpen(false);
                    }}
                  >
                    <span>
                      P{idx + 1} · {ROLE_LABELS[sl.role]}
                    </span>
                    {sl.imageUrl && (
                      <span className="lime-check-box" style={{ width: 13, height: 13 }}>
                        <IconCheck size={9} />
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn-flat primary"
                style={{ height: 32, fontSize: 12 }}
                disabled={Boolean(busyLabel) || hasGeneratingSlides}
                onClick={() => void handleGenerateSlides()}
              >
                <IconSparkles size={13} />
                {busyLabel
                  ? busyLabel
                  : hasGeneratingSlides
                    ? '配图生成中…'
                    : missingImagesCount > 0
                      ? `一键并发生成 ${missingImagesCount} 张配图`
                      : '重新生成全部配图'}
              </button>
            </div>

            {/* 实时切换去 AI 感 Skill（点击生成/重绘底图即按新 Skill 重新写词出图） */}
            <RealismSkillPicker
              variant="inline"
              skills={realismSkills}
              value={editorRealismSkillId}
              onChange={setEditorRealismSkillId}
              disabled={Boolean(busyLabel) || hasGeneratingSlides}
              title="配图去 AI 感"
            />

            {activeSlide && (
              <div className="post-editor-split">
                {/* 实时高分 Canvas 预览 */}
                <div className="post-canvas-stage">
                  <div className="post-canvas-wrap">
                    <canvas ref={canvasRef} className="post-live-canvas" />
                    {activeSlide.qaReview?.status === 'warning' && (
                      <div className="corner-badges">
                        <span
                          className="micro-pill amber"
                          title={activeSlide.qaReview.summary}
                        >
                          <IconAlert size={11} /> {activeSlide.qaReview.summary}
                        </span>
                      </div>
                    )}
                    {(busyLabel || activeSlide.generationStatus === 'generating') && (
                      <div className="artwork-generating-veil">
                        <div className="spinner-ring" />
                        <span>{busyLabel || '正在生成本页锁脸配图底图（约 1~3 分钟）…'}</span>
                      </div>
                    )}
                  </div>

                  <div className="post-canvas-actions">
                    <button
                      type="button"
                      className="btn-flat"
                      disabled={Boolean(busyLabel)}
                      onClick={() => void handleGenerateSlides([activeSlide.id])}
                    >
                      <IconSparkles size={13} /> {activeSlide.imageUrl ? '重绘本页底图' : '生成本页底图'}
                    </button>
                    {reusablePhotos.length > 0 && (
                      <button
                        type="button"
                        className={`btn-flat ${photoPickerOpen ? 'primary' : ''}`}
                        onClick={() => setPhotoPickerOpen((v) => !v)}
                      >
                        <IconImagePlus size={13} /> 从写真相册选底图（0 消耗）
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-flat primary"
                      onClick={() => void handleExportSlide(activeSlide)}
                    >
                      <IconDownload size={13} /> 导出本页 PNG
                    </button>
                    <button
                      type="button"
                      className="btn-flat"
                      disabled={Boolean(busyLabel)}
                      onClick={() => void handleExportAllSlides()}
                    >
                      <IconDownload size={13} /> 打包发布包 (.zip)
                    </button>
                  </div>

                  {photoPickerOpen && reusablePhotos.length > 0 && (
                    <div className="post-reuse-picker">
                      {reusablePhotos.slice(0, 12).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`post-reuse-thumb ${activeSlide.imageUrl === item.imageUrl ? 'active' : ''}`}
                          title={item.label}
                          onClick={() => {
                            patchActiveSlide({ imageUrl: item.imageUrl, generationStatus: 'ready' });
                            setPhotoPickerOpen(false);
                            onNotify('已换用已有写真作为本页底图（零消耗）');
                          }}
                        >
                          <img src={item.imageUrl} alt={item.label} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* 右侧：实时叠字排版参数面板（零消耗改字） */}
                <div className="post-overlay-inspector">
                  <div className="ps-card-head">
                    <span className="ps-card-title">实时叠字排版（改字 0 消耗）</span>
                    <span className="ip-muted-note">1080P 高清导出</span>
                  </div>

                  <div className="field-group">
                    <label className="field-label">版式模板</label>
                    <div className="ps-chip-group">
                      {POST_TEMPLATE_OPTIONS.map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          className={`ps-ratio-pill ${activeSlide.overlayTemplate === tpl.id ? 'active' : ''}`}
                          onClick={() => patchActiveSlide({ overlayTemplate: tpl.id })}
                        >
                          {tpl.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {activeSlide.overlayTemplate !== 'clean-photo' && (
                    <>
                      <div className="field-group">
                        <label className="field-label">配色风格</label>
                        <div className="ps-chip-group">
                          {POST_THEME_OPTIONS.map((th) => (
                            <button
                              key={th.id}
                              type="button"
                              className={`ps-ratio-pill ${activeSlide.overlayTheme === th.id ? 'active' : ''}`}
                              onClick={() => patchActiveSlide({ overlayTheme: th.id })}
                            >
                              <span
                                className="post-theme-dot"
                                style={{ background: th.swatch }}
                              />
                              {th.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="field-group">
                        <label className="field-label">文字位置 & 字号（{Math.round(activeSlide.overlayFontScale * 100)}%）</label>
                        <div className="post-pos-row">
                          {(
                            [
                              ['top', '顶部'],
                              ['bottom', '底部'],
                              ['left', '左侧'],
                            ] as const
                          ).map(([pos, label]) => (
                            <button
                              key={pos}
                              type="button"
                              className={`ps-ratio-pill ${activeSlide.overlayPosition === pos ? 'active' : ''}`}
                              onClick={() => patchActiveSlide({ overlayPosition: pos })}
                            >
                              {label}
                            </button>
                          ))}
                          <input
                            type="range"
                            min={0.8}
                            max={1.4}
                            step={0.05}
                            value={activeSlide.overlayFontScale}
                            onChange={(e) =>
                              patchActiveSlide({ overlayFontScale: Number(e.target.value) })
                            }
                            style={{ flex: 1 }}
                          />
                        </div>
                      </div>

                      <div className="field-group">
                        <label className="field-label">顶标徽章</label>
                        <input
                          className="studio-input"
                          value={activeSlide.overlayBadge}
                          maxLength={24}
                          onChange={(e) => patchActiveSlide({ overlayBadge: e.target.value })}
                          placeholder="如：01 · 避坑指南"
                        />
                      </div>

                      <div className="field-group">
                        <label className="field-label">封面 / 卡片主标题大字</label>
                        <textarea
                          className="studio-textarea"
                          rows={2}
                          value={activeSlide.overlayHeadline}
                          maxLength={48}
                          onChange={(e) => patchActiveSlide({ overlayHeadline: e.target.value })}
                          placeholder="输入醒目主标题（自动换行，零乱码）"
                        />
                      </div>

                      <div className="field-group">
                        <label className="field-label">副标题 / 核心金句</label>
                        <textarea
                          className="studio-textarea"
                          rows={2}
                          value={activeSlide.overlaySubline}
                          maxLength={96}
                          onChange={(e) => patchActiveSlide({ overlaySubline: e.target.value })}
                          placeholder="补充一句干货要点或情绪钩子"
                        />
                      </div>
                    </>
                  )}

                  <div className="field-group">
                    <label className="field-label">本页画面规划说明</label>
                    <textarea
                      className="studio-textarea"
                      rows={2}
                      value={activeSlide.visualBrief}
                      maxLength={160}
                      onChange={(e) => patchActiveSlide({ visualBrief: e.target.value })}
                    />
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
};
