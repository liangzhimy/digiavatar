import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { CandidateImage, IpPhotoShootEntity } from '../types.js';
import { buildPhotoShootZipArchive, triggerBlobDownload } from '../utils/zipPackBuilder.js';
import {
  IconClose,
  IconDownload,
  IconHeart,
  IconSmartphone,
  IconSparkles,
} from './Icons.js';

export interface PhotoSocialPreviewModalProps {
  open: boolean;
  shoot: IpPhotoShootEntity;
  personaName: string;
  personaAvatarUrl?: string;
  initialCandidates: CandidateImage[];
  sendingToPost?: boolean;
  onClose: () => void;
  onSendToPostStudio: (orderedCandidateIds: string[]) => Promise<void> | void;
  onNotify: (msg: string) => void;
}

type SocialPlatformTab = 'xhs' | 'moments';

export const PhotoSocialPreviewModal: React.FC<PhotoSocialPreviewModalProps> = ({
  open,
  shoot,
  personaName,
  personaAvatarUrl,
  initialCandidates,
  sendingToPost = false,
  onClose,
  onSendToPostStudio,
  onNotify,
}) => {
  const [platformTab, setPlatformTab] = useState<SocialPlatformTab>('xhs');
  const [orderedIds, setOrderedIds] = useState<string[]>([]);
  const [slideIndex, setSlideIndex] = useState(0);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteCaption, setNoteCaption] = useState('');
  const [momentsCaption, setMomentsCaption] = useState('');
  const [zipBusy, setZipBusy] = useState(false);

  const candidateById = useMemo(
    () => new Map(initialCandidates.map((c) => [c.id, c])),
    [initialCandidates]
  );

  const initializedKeyRef = useRef<string>('');

  // 仅在弹窗从关闭变为打开或切换 shoot.id 时初始化，防止后台 2.2s 轮询重置用户排序/Tab/文案
  useEffect(() => {
    if (!open) {
      initializedKeyRef.current = '';
      return;
    }
    const initKey = `${open}:${shoot.id}`;
    if (initializedKeyRef.current === initKey) return;
    initializedKeyRef.current = initKey;

    const capped = initialCandidates.slice(0, 9);
    setOrderedIds(capped.map((c) => c.id));
    setSlideIndex(0);
    setPlatformTab('xhs');

    const defaultTitle = shoot.title?.trim() || `${personaName}的生活碎片`;
    const firstDetail =
      capped[0]?.sceneDetail ||
      shoot.directorSummary ||
      capped
        .map((c) => c.shotTitle)
        .filter(Boolean)
        .slice(0, 3)
        .join(' · ') ||
      '今天的光线刚刚好，随手记录一组松弛感日常。';

    setNoteTitle(defaultTitle);
    setNoteCaption(firstDetail);
    setMomentsCaption(`${defaultTitle}，${firstDetail.slice(0, 42)}`);
  }, [open, shoot.id, shoot.title, shoot.directorSummary, personaName, initialCandidates]);

  const orderedCandidates = useMemo(() => {
    const out: CandidateImage[] = [];
    for (const id of orderedIds) {
      const hit = candidateById.get(id);
      if (hit) out.push(hit);
    }
    if (out.length === 0 && initialCandidates.length > 0) {
      return initialCandidates.slice(0, 9);
    }
    return out;
  }, [orderedIds, candidateById, initialCandidates]);

  const safeSlideIndex =
    orderedCandidates.length > 0
      ? Math.max(0, Math.min(slideIndex, orderedCandidates.length - 1))
      : 0;
  const activeSlide = orderedCandidates[safeSlideIndex] || orderedCandidates[0] || null;
  const coverSlide = orderedCandidates[0] || null;
  const avatarSrc = personaAvatarUrl || coverSlide?.imageUrl || '';

  // 键盘快捷键：Esc 关闭，←/→ 在小红书轮播切图
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (platformTab === 'xhs' && orderedCandidates.length > 1) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setSlideIndex((i) => (i - 1 + orderedCandidates.length) % orderedCandidates.length);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          setSlideIndex((i) => (i + 1) % orderedCandidates.length);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, platformTab, orderedCandidates.length, onClose]);

  if (!open || orderedCandidates.length === 0) return null;

  const currentIds = orderedCandidates.map((c) => c.id);

  const handleSetAsCover = (idx: number) => {
    if (idx <= 0 || idx >= currentIds.length) return;
    const targetId = currentIds[idx]!;
    const next = [targetId, ...currentIds.filter((id) => id !== targetId)];
    setOrderedIds(next);
    setSlideIndex(0);
  };

  const handleMove = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= currentIds.length) return;
    const next = currentIds.slice();
    const [moved] = next.splice(idx, 1);
    next.splice(nextIdx, 0, moved!);
    setOrderedIds(next);
    setSlideIndex(nextIdx);
  };

  const handleExportZip = async () => {
    if (zipBusy || currentIds.length === 0) return;
    setZipBusy(true);
    try {
      const { blob, filename, count } = await buildPhotoShootZipArchive({
        shoot,
        personaName,
        candidateIds: currentIds,
      });
      triggerBlobDownload(blob, filename);
      onNotify(`已按试发顺序打包下载 ${count} 张高清图与拍摄清单（${filename}）`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '打包 ZIP 失败');
    } finally {
      setZipBusy(false);
    }
  };

  const handleSendToPost = async () => {
    if (sendingToPost || currentIds.length === 0) return;
    onClose();
    await onSendToPostStudio(currentIds);
  };

  const isTallSlide = activeSlide?.aspectRatio === '9:16';
  const isWideSlide =
    activeSlide?.aspectRatio === '16:9' || activeSlide?.aspectRatio === '4:3';
  const momentsGridClass =
    orderedCandidates.length === 1
      ? 'single'
      : orderedCandidates.length === 2 || orderedCandidates.length === 4
        ? 'grid-2'
        : 'grid-3';

  const momentsGridHint =
    orderedCandidates.length === 1
      ? '单图展示模式（保留完整视觉张力）'
      : orderedCandidates.length === 2 || orderedCandidates.length === 4
        ? `当前 ${orderedCandidates.length} 张自动按四宫格（2×2）方图排布`
        : `当前 ${orderedCandidates.length} 张自动按九宫格（3×3）方图排布`;

  return (
    <div
      className="ps-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="发前真机试发预览"
      data-testid="photo-social-preview-modal"
      onClick={onClose}
    >
      <div className="ps-social-modal" onClick={(e) => e.stopPropagation()}>
        {/* 顶部栏：标题 + 双平台切换 + 关闭 */}
        <header className="ps-social-head">
          <div className="ps-social-title-group">
            <span className="ps-social-badge-icon">
              <IconSmartphone size={14} />
            </span>
            <div>
              <h2 className="ps-social-title">发前真机试发预览</h2>
              <p className="ps-social-sub">
                5 秒自查封面吸睛度与出片节奏，调好顺序直接送去图文工坊或打包成片
              </p>
            </div>
          </div>

          <div className="ps-social-tabs" role="tablist" aria-label="试发平台切换">
            <button
              type="button"
              role="tab"
              aria-selected={platformTab === 'xhs'}
              className={`ps-social-tab ${platformTab === 'xhs' ? 'active' : ''}`}
              data-testid="social-preview-tab-xhs"
              onClick={() => setPlatformTab('xhs')}
            >
              小红书笔记试发
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={platformTab === 'moments'}
              className={`ps-social-tab ${platformTab === 'moments' ? 'active' : ''}`}
              data-testid="social-preview-tab-moments"
              onClick={() => setPlatformTab('moments')}
            >
              朋友圈九宫格试发
            </button>
          </div>

          <button
            type="button"
            className="ps-modal-close-btn"
            aria-label="关闭预览"
            onClick={onClose}
          >
            <IconClose size={16} />
          </button>
        </header>

        {/* 中央双栏内容区 */}
        <div className="ps-social-body">
          {/* 左侧：精致真机手机壳 */}
          <div className="ps-phone-column">
            <div className="ps-phone-shell">
              <div className="ps-phone-notch" />
              <div className="ps-phone-statusbar">
                <span className="ps-phone-time">9:41</span>
                <span className="ps-phone-signals">5G · 100%</span>
              </div>

              {platformTab === 'xhs' ? (
                <div className="ps-xhs-screen">
                  {/* 小红书顶部作者条 */}
                  <div className="ps-xhs-nav">
                    <span className="ps-xhs-back">‹</span>
                    <div className="ps-xhs-author">
                      {avatarSrc ? (
                        <img src={avatarSrc} alt={personaName} className="ps-xhs-avatar" />
                      ) : (
                        <span className="ps-xhs-avatar fallback">{personaName.slice(0, 1)}</span>
                      )}
                      <span className="ps-xhs-name">{personaName}</span>
                    </div>
                    <span className="ps-xhs-follow">关注</span>
                  </div>

                  {/* 多图轮播画布 */}
                  <div
                    className={`ps-xhs-carousel ${
                      isTallSlide ? 'ratio-9-16' : isWideSlide ? 'ratio-4-3' : 'ratio-3-4'
                    }`}
                  >
                    {activeSlide && (
                      <img
                        src={activeSlide.imageUrl}
                        alt={activeSlide.shotTitle || noteTitle}
                        className="ps-xhs-slide-img"
                      />
                    )}
                    <span className="ps-xhs-page-pill">
                      {safeSlideIndex + 1} / {orderedCandidates.length}
                    </span>

                    {orderedCandidates.length > 1 && (
                      <>
                        <button
                          type="button"
                          className="ps-xhs-nav-arrow prev"
                          aria-label="上一张"
                          onClick={() =>
                            setSlideIndex(
                              (i) =>
                                (i - 1 + orderedCandidates.length) % orderedCandidates.length
                            )
                          }
                        >
                          ‹
                        </button>
                        <button
                          type="button"
                          className="ps-xhs-nav-arrow next"
                          aria-label="下一张"
                          onClick={() =>
                            setSlideIndex((i) => (i + 1) % orderedCandidates.length)
                          }
                        >
                          ›
                        </button>
                      </>
                    )}
                  </div>

                  {orderedCandidates.length > 1 && (
                    <div className="ps-xhs-dots" aria-label="轮播页码">
                      {orderedCandidates.map((c, idx) => (
                        <button
                          key={c.id}
                          type="button"
                          className={`ps-xhs-dot ${idx === safeSlideIndex ? 'active' : ''}`}
                          aria-label={`查看第 ${idx + 1} 张`}
                          onClick={() => setSlideIndex(idx)}
                        />
                      ))}
                    </div>
                  )}

                  {/* 可编辑模拟标题与正文 */}
                  <div className="ps-xhs-copy">
                    <input
                      type="text"
                      className="ps-xhs-title-input"
                      value={noteTitle}
                      maxLength={40}
                      onChange={(e) => setNoteTitle(e.target.value)}
                      placeholder="输入模拟笔记标题…"
                      aria-label="小红书模拟标题"
                    />
                    <textarea
                      className="ps-xhs-body-input"
                      rows={3}
                      value={noteCaption}
                      maxLength={140}
                      onChange={(e) => setNoteCaption(e.target.value)}
                      placeholder="输入模拟正文摘要…"
                      aria-label="小红书模拟正文"
                    />
                    <div className="ps-xhs-tags-row">
                      <span>#{shoot.sceneName || '今日穿搭'}</span>
                      <span>#胶片日常</span>
                      <span>#生活碎片</span>
                    </div>
                  </div>

                  {/* 逼真互动底栏 */}
                  <div className="ps-xhs-footer-bar">
                    <span className="ps-xhs-comment-pill">说点什么…</span>
                    <div className="ps-xhs-metrics">
                      <span className="liked">
                        <IconHeart size={12} filled /> 1.2k
                      </span>
                      <span>★ 386</span>
                      <span>💬 94</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="ps-moments-screen">
                  <div className="ps-moments-topbar">
                    <span>‹</span>
                    <strong>朋友圈</strong>
                    <span>📷</span>
                  </div>
                  <div className="ps-moments-post">
                    {avatarSrc ? (
                      <img src={avatarSrc} alt={personaName} className="ps-moments-avatar" />
                    ) : (
                      <span className="ps-moments-avatar fallback">
                        {personaName.slice(0, 1)}
                      </span>
                    )}
                    <div className="ps-moments-main">
                      <div className="ps-moments-name">{personaName}</div>
                      <textarea
                        className="ps-moments-caption-input"
                        rows={2}
                        value={momentsCaption}
                        maxLength={120}
                        onChange={(e) => setMomentsCaption(e.target.value)}
                        placeholder="写一句朋友圈心情短句…"
                        aria-label="朋友圈模拟文案"
                      />

                      <div className={`ps-moments-grid ${momentsGridClass}`}>
                        {orderedCandidates.map((c, idx) => (
                          <button
                            key={c.id}
                            type="button"
                            className={`ps-moments-tile ${idx === safeSlideIndex ? 'selected' : ''}`}
                            title={c.shotTitle || `第 ${idx + 1} 张`}
                            onClick={() => setSlideIndex(idx)}
                          >
                            <img src={c.imageUrl} alt={c.shotTitle || `第 ${idx + 1} 张`} />
                            {idx === 0 && orderedCandidates.length > 1 && (
                              <span className="ps-moments-first-tag">首图</span>
                            )}
                          </button>
                        ))}
                      </div>

                      <div className="ps-moments-meta">
                        <span>刚刚 · {shoot.sceneName || '生活日常'}</span>
                        <span className="ps-moments-more">··</span>
                      </div>
                      <div className="ps-moments-likes">
                        <IconHeart size={10} filled /> 林知夏、周安然、摄影师阿泽 等 28 人
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 右侧：封面吸引力自查 + 出片顺序微调台 */}
          <div className="ps-social-workbench">
            {platformTab === 'xhs' ? (
              <section className="ps-social-section">
                <div className="ps-social-sec-head">
                  <h3>双列发现页 · 封面吸引力自查</h3>
                  <span className="ps-social-sec-hint">缩略图对比，一眼看主视觉是否抓人</span>
                </div>
                <div className="ps-xhs-feed-sim">
                  {/* 真实封面卡片 */}
                  <div className="ps-xhs-feed-card mine">
                    <div className="ps-xhs-feed-cover">
                      {coverSlide && (
                        <img
                          src={coverSlide.imageUrl}
                          alt={noteTitle || '封面预览'}
                        />
                      )}
                      <span className="ps-xhs-feed-badge">当前封面</span>
                    </div>
                    <div className="ps-xhs-feed-info">
                      <div className="ps-xhs-feed-title">
                        {noteTitle.trim() || shoot.title || '未命名笔记'}
                      </div>
                      <div className="ps-xhs-feed-author">
                        <div className="ps-xhs-feed-author-left">
                          {avatarSrc ? (
                            <img src={avatarSrc} alt={personaName} />
                          ) : (
                            <span className="dot" />
                          )}
                          <span>{personaName}</span>
                        </div>
                        <span className="ps-xhs-feed-like">♡ 328</span>
                      </div>
                    </div>
                  </div>

                  {/* 柔和占位邻卡（用于信息流真实对比） */}
                  <div className="ps-xhs-feed-card ghost" aria-hidden="true">
                    <div className="ps-xhs-feed-cover ghost-box">
                      <span className="ghost-label">相邻推荐位</span>
                    </div>
                    <div className="ps-xhs-feed-info">
                      <div className="ghost-line long" />
                      <div className="ghost-line short" />
                      <div className="ps-xhs-feed-author">
                        <div className="ps-xhs-feed-author-left">
                          <span className="dot" />
                          <span className="ghost-pill" />
                        </div>
                        <span className="ps-xhs-feed-like">♡ 142</span>
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            ) : (
              <section className="ps-social-section">
                <div className="ps-social-sec-head">
                  <h3>朋友圈排布自查</h3>
                  <span className="ps-social-sec-hint">{momentsGridHint}</span>
                </div>
                <div className="ps-moments-tip-box">
                  朋友圈多图会居中裁切为 1:1 正方形。建议把人物主体居中、光线最抓眼的一张设为首图，并检查边缘是否裁到脸部或手部细节。
                </div>
              </section>
            )}

            {/* 出片顺序微调条 */}
            <section className="ps-social-section ps-social-order-sec">
              <div className="ps-social-sec-head">
                <h3>出片顺序微调（共 {orderedCandidates.length} 张）</h3>
                <span className="ps-social-sec-hint">
                  调好后可直接按此顺序发图文或打 ZIP
                </span>
              </div>

              <div className="ps-order-list" data-testid="social-preview-order-list">
                {orderedCandidates.map((cand, idx) => {
                  const isCurrent = idx === safeSlideIndex;
                  const isFirst = idx === 0;
                  const isLast = idx === orderedCandidates.length - 1;
                  return (
                    <div
                      key={cand.id}
                      className={`ps-order-item ${isCurrent ? 'active' : ''} ${
                        isFirst ? 'cover' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className="ps-order-thumb-btn"
                        onClick={() => setSlideIndex(idx)}
                      >
                        <img
                          src={cand.imageUrl}
                          alt={cand.shotTitle || `第 ${idx + 1} 张`}
                        />
                        <span className={`ps-order-idx ${isFirst ? 'cover' : ''}`}>
                          {isFirst ? (platformTab === 'xhs' ? '封面' : '首图') : `P${idx + 1}`}
                        </span>
                      </button>

                      <div className="ps-order-meta">
                        <div className="ps-order-name" title={cand.shotTitle || `第 ${idx + 1} 镜`}>
                          {cand.shotTitle || `第 ${idx + 1} 镜`}
                        </div>
                        <div className="ps-order-controls">
                          {!isFirst && (
                            <button
                              type="button"
                              className="ps-order-act cover-btn"
                              onClick={() => handleSetAsCover(idx)}
                            >
                              {platformTab === 'xhs' ? '设为封面' : '设为首图'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="ps-order-act"
                            disabled={isFirst}
                            title="左移一位"
                            onClick={() => handleMove(idx, -1)}
                          >
                            ← 左移
                          </button>
                          <button
                            type="button"
                            className="ps-order-act"
                            disabled={isLast}
                            title="右移一位"
                            onClick={() => handleMove(idx, 1)}
                          >
                            → 右移
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        </div>

        {/* 底部直通交付双按钮 */}
        <footer className="ps-social-foot">
          <span className="ps-social-foot-note">
            当前顺序将完整保留至下游导出（P1 为封面图）
          </span>
          <div className="ps-social-foot-actions">
            <button
              type="button"
              className="btn-flat"
              disabled={zipBusy || sendingToPost}
              onClick={() => void handleExportZip()}
            >
              <IconDownload size={13} />
              {zipBusy
                ? '正在打包 ZIP…'
                : `按此顺序打包 ZIP (${orderedCandidates.length}张)`}
            </button>
            <button
              type="button"
              className="btn-flat primary"
              disabled={sendingToPost || zipBusy}
              onClick={() => void handleSendToPost()}
            >
              <IconSparkles size={13} />
              {sendingToPost
                ? '正在送往图文工坊…'
                : `按此顺序带去图文工坊 (${orderedCandidates.length}张)`}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
};
