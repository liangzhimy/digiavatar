import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import type {
  PersonaEntity,
  PhotoChannelPublic,
  PhotoReferenceItem,
  RealPhotoFeedItem,
} from '../types.js';
import {
  IconClose,
  IconLink,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconUpload,
} from './Icons.js';
import type { MimicTargetPhoto } from './QuickMimicModal.js';

const COLLECTION_CHANNEL_ID = '__collection__';
const PAGE_LIMIT = 24;

export interface RealPhotoFeedViewProps {
  persona: PersonaEntity;
  references: PhotoReferenceItem[];
  onSelectPhoto: (target: MimicTargetPhoto) => void;
  onToggleSaveFeedItem: (item: RealPhotoFeedItem, channelId: string) => Promise<void>;
  onDeleteReference: (refItem: PhotoReferenceItem) => Promise<void>;
  onUploadFile: (file: File) => void;
  onImportUrlReady: (target: MimicTargetPhoto) => void;
  onOpenFreeCreate: () => void;
  onNotify: (msg: string) => void;
}

function getResponsiveColumnCount(width: number): number {
  if (width >= 1440) return 5;
  if (width >= 1150) return 4;
  if (width >= 860) return 3;
  return 2;
}

/** 按预估高度均衡分配到 N 列，避免加载更多或隐藏裂图时整屏跳动 */
function distributeMasonryColumns<T extends { id: string }>(
  items: T[],
  colCount: number,
  getRatio: (item: T) => number
): T[][] {
  const cols: T[][] = Array.from({ length: colCount }, () => []);
  const heights = new Array<number>(colCount).fill(0);
  for (const item of items) {
    let shortest = 0;
    for (let i = 1; i < colCount; i += 1) {
      if (heights[i]! < heights[shortest]!) {
        shortest = i;
      }
    }
    cols[shortest]!.push(item);
    const ratio = getRatio(item);
    const clamped = Number.isFinite(ratio) && ratio > 0.35 && ratio < 2.8 ? ratio : 0.75;
    // 宽度归一化为 1，则高度近似为 1 / aspectRatio
    heights[shortest] = heights[shortest]! + 1 / clamped + 0.12;
  }
  return cols;
}

interface FeedPhotoCardProps {
  imageUrl: string;
  alt: string;
  aspectRatio?: number;
  saved: boolean;
  onSelect: () => void;
  onToggleStar: (e: React.MouseEvent) => void;
  onError?: () => void;
}

const FeedPhotoCard: React.FC<FeedPhotoCardProps> = ({
  imageUrl,
  alt,
  aspectRatio,
  saved,
  onSelect,
  onToggleStar,
  onError,
}) => {
  const [loaded, setLoaded] = useState(false);

  const safeRatio =
    aspectRatio && Number.isFinite(aspectRatio) && aspectRatio >= 0.45 && aspectRatio <= 2.2
      ? aspectRatio
      : undefined;

  return (
    <article
      className={`ps-feed-card ${loaded ? 'is-loaded' : 'is-loading'}`}
      style={safeRatio ? { aspectRatio: String(safeRatio) } : undefined}
      onClick={onSelect}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      {!loaded && <div className="ps-feed-card-skeleton" aria-hidden="true" />}
      <img
        src={imageUrl}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={() => setLoaded(true)}
        onError={() => onError?.()}
      />
      <div className="ps-feed-card-overlay">
        <button
          type="button"
          className={`ps-feed-star-btn ${saved ? 'saved' : ''}`}
          aria-label={saved ? '移出我的灵感夹' : '收藏到我的灵感夹'}
          title={saved ? '已收藏（点击移除）' : '收藏到我的灵感夹'}
          onClick={onToggleStar}
        >
          {saved ? '★' : '☆'}
        </button>
        <div className="ps-feed-card-bottom">
          <span className="ps-feed-mimic-pill">
            <IconSparkles size={12} />
            <span>拍同款</span>
          </span>
        </div>
      </div>
    </article>
  );
};

export const RealPhotoFeedView: React.FC<RealPhotoFeedViewProps> = ({
  persona,
  references,
  onSelectPhoto,
  onToggleSaveFeedItem,
  onDeleteReference,
  onUploadFile,
  onImportUrlReady,
  onOpenFreeCreate,
  onNotify,
}) => {
  const [channels, setChannels] = useState<PhotoChannelPublic[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string>('');
  const [activeTopicId, setActiveTopicId] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');

  const [items, setItems] = useState<RealPhotoFeedItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failedIds, setFailedIds] = useState<Set<string>>(() => new Set());

  // 传图 / ⌘V / 贴网址轻气泡
  const [uploadPopoverOpen, setUploadPopoverOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [importingUrl, setImportingUrl] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const uploadPopoverRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 瀑布流容器宽度监听（精确控制 5/4/3/2 列）
  const gridHostRef = useRef<HTMLDivElement | null>(null);
  const [colCount, setColCount] = useState<number>(() =>
    typeof window !== 'undefined' ? getResponsiveColumnCount(window.innerWidth) : 4
  );

  // 防止竞态请求覆盖最新结果
  const fetchSeqRef = useRef(0);

  const scrollFeedToTop = useCallback(() => {
    gridHostRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const el = gridHostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      const onResize = () => setColCount(getResponsiveColumnCount(window.innerWidth));
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width || window.innerWidth;
      // 考虑侧边栏宽度，用容器宽度与视口宽度协同判断
      const effectiveW = Math.max(w, window.innerWidth - 260);
      if (w >= 1320 || effectiveW >= 1440) setColCount(5);
      else if (w >= 1020) setColCount(4);
      else if (w >= 720) setColCount(3);
      else setColCount(2);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 点击外部收起传图/网址轻气泡
  useEffect(() => {
    if (!uploadPopoverOpen) return;
    const onDown = (e: MouseEvent) => {
      if (uploadPopoverRef.current && !uploadPopoverRef.current.contains(e.target as Node)) {
        setUploadPopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [uploadPopoverOpen]);

  // 请求图流（支持首次替换或翻页追加）
  const fetchFeed = useCallback(
    async (opts: {
      channelId?: string;
      topicId?: string;
      q?: string;
      pageNum: number;
      append: boolean;
    }) => {
      const seq = ++fetchSeqRef.current;
      if (opts.append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      try {
        const res = await api.searchRealPhotoFeed({
          personaId: persona.id,
          channelId: opts.q ? undefined : opts.channelId || undefined,
          topicId: opts.q ? undefined : opts.topicId || undefined,
          q: opts.q || undefined,
          page: opts.pageNum,
          limit: PAGE_LIMIT,
        });
        if (seq !== fetchSeqRef.current) return;
        const incoming = res.items || [];
        setPage(res.page || opts.pageNum);
        setHasMore(Boolean(res.hasMore && incoming.length > 0));
        if (opts.append) {
          setItems((prev) => {
            const seen = new Set(prev.map((x) => x.sourceUrl));
            const unique = incoming.filter((x) => !seen.has(x.sourceUrl));
            return [...prev, ...unique];
          });
        } else {
          setFailedIds(new Set());
          setItems(incoming);
        }
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        onNotify(err instanceof Error ? err.message : '加载真人实拍图流失败，请稍后重试');
        if (!opts.append) setItems([]);
        setHasMore(false);
      } finally {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [persona.id, onNotify]
  );

  // 切换人物时刷新专属频道与默认实拍流
  useEffect(() => {
    let cancelled = false;
    setSearchInput('');
    setSubmittedQuery('');
    setLoading(true);
    setItems([]);
    setFailedIds(new Set());
    gridHostRef.current?.scrollTo({ top: 0 });

    void api
      .getPhotoFeedChannels(persona.id)
      .then((res) => {
        if (cancelled) return;
        const list = res.channels || [];
        setChannels(list);
        const defChannelId = res.defaultChannelId || list[0]?.id || '';
        const defChannel = list.find((c) => c.id === defChannelId) || list[0];
        const defTopicId = defChannel?.topics[0]?.id || '';
        setActiveChannelId(defChannelId);
        setActiveTopicId(defTopicId);
        void fetchFeed({
          channelId: defChannelId,
          topicId: defTopicId,
          pageNum: 1,
          append: false,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setChannels([]);
        void fetchFeed({ pageNum: 1, append: false });
      });

    return () => {
      cancelled = true;
    };
  }, [persona.id, fetchFeed]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) || null,
    [channels, activeChannelId]
  );

  const isCollectionTab = activeChannelId === COLLECTION_CHANNEL_ID && !submittedQuery;

  const savedSourceUrls = useMemo(() => {
    const set = new Set<string>();
    for (const r of references) {
      if (r.imageUrl) set.add(r.imageUrl);
      if (r.sourceUrl) set.add(r.sourceUrl);
    }
    return set;
  }, [references]);

  const visibleFeedItems = useMemo(
    () => items.filter((item) => !failedIds.has(item.id)),
    [items, failedIds]
  );

  const feedColumns = useMemo(
    () =>
      distributeMasonryColumns(visibleFeedItems, colCount, (item) =>
        item.aspectRatio || (item.width && item.height ? item.width / item.height : 0.75)
      ),
    [visibleFeedItems, colCount]
  );

  const collectionColumns = useMemo(
    () => distributeMasonryColumns(references, colCount, () => 0.78),
    [references, colCount]
  );

  const handleSelectChannel = (chId: string) => {
    setSubmittedQuery('');
    setSearchInput('');
    setActiveChannelId(chId);
    scrollFeedToTop();
    if (chId === COLLECTION_CHANNEL_ID) {
      setActiveTopicId('');
      return;
    }
    const matched = channels.find((c) => c.id === chId);
    const firstTopicId = matched?.topics[0]?.id || '';
    setActiveTopicId(firstTopicId);
    void fetchFeed({
      channelId: chId,
      topicId: firstTopicId,
      pageNum: 1,
      append: false,
    });
  };

  const handleSelectTopic = (topicId: string) => {
    setSubmittedQuery('');
    setActiveTopicId(topicId);
    scrollFeedToTop();
    void fetchFeed({
      channelId: activeChannelId,
      topicId,
      pageNum: 1,
      append: false,
    });
  };

  const handleSubmitSearch = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = searchInput.trim();
    if (!q) {
      if (submittedQuery) {
        setSubmittedQuery('');
        scrollFeedToTop();
        if (activeChannelId !== COLLECTION_CHANNEL_ID) {
          void fetchFeed({
            channelId: activeChannelId,
            topicId: activeTopicId,
            pageNum: 1,
            append: false,
          });
        }
      }
      return;
    }
    setSubmittedQuery(q);
    scrollFeedToTop();
    void fetchFeed({
      q,
      pageNum: 1,
      append: false,
    });
  };

  const handleClearSearch = () => {
    setSearchInput('');
    if (submittedQuery) {
      setSubmittedQuery('');
      scrollFeedToTop();
      const fallbackChannelId =
        activeChannelId && activeChannelId !== COLLECTION_CHANNEL_ID
          ? activeChannelId
          : channels[0]?.id || '';
      const fallbackTopicId =
        activeChannelId === COLLECTION_CHANNEL_ID
          ? channels[0]?.topics[0]?.id || ''
          : activeTopicId;
      setActiveChannelId(fallbackChannelId);
      setActiveTopicId(fallbackTopicId);
      void fetchFeed({
        channelId: fallbackChannelId,
        topicId: fallbackTopicId,
        pageNum: 1,
        append: false,
      });
    }
  };

  const handleShuffleBatch = () => {
    if (loading || loadingMore || isCollectionTab) return;
    scrollFeedToTop();
    const nextPage = page >= 6 ? 1 : page + 1;
    void fetchFeed({
      channelId: submittedQuery ? undefined : activeChannelId,
      topicId: submittedQuery ? undefined : activeTopicId,
      q: submittedQuery || undefined,
      pageNum: nextPage,
      append: false,
    });
  };

  const handleLoadMore = () => {
    if (loading || loadingMore || !hasMore || isCollectionTab) return;
    void fetchFeed({
      channelId: submittedQuery ? undefined : activeChannelId,
      topicId: submittedQuery ? undefined : activeTopicId,
      q: submittedQuery || undefined,
      pageNum: page + 1,
      append: true,
    });
  };

  const handleImportUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = urlInput.trim();
    if (!raw || !/^https?:\/\//i.test(raw)) {
      onNotify('请粘贴完整的 http:// 或 https:// 图片链接');
      return;
    }
    setImportingUrl(true);
    try {
      const res = await api.importReferenceFromUrl({
        url: raw,
        saveToCollection: false,
        sourceType: 'url',
      });
      setUrlInput('');
      setUploadPopoverOpen(false);
      onImportUrlReady({
        previewUrl: res.imageUrl,
        sourceUrl: res.imageUrl,
        isExternalRemote: false,
        title: res.reference?.title || '网址实拍参考图',
        sourceType: 'url',
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导入图片网址失败，请换一个直接图片链接');
    } finally {
      setImportingUrl(false);
    }
  };

  const handleDropFile = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith('image/')) {
      onUploadFile(file);
    }
  };

  return (
    <section
      className={`ps-feed-stage ${dragActive ? 'drag-over' : ''}`}
      data-testid="real-photo-feed-view"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragActive(false);
      }}
      onDrop={handleDropFile}
    >
      {/* 居中大搜索栏 + 2 个轻巧辅助入口 */}
      <div className="ps-feed-hero-bar">
        <form className="ps-feed-search-shell" onSubmit={handleSubmitSearch}>
          <IconSearch size={16} className="ps-feed-search-icon" />
          <input
            type="text"
            className="ps-feed-search-input"
            data-testid="real-feed-search-input"
            value={searchInput}
            maxLength={100}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="搜任意真人实拍场景，如：晚风海边、清吧微醺、法式咖啡馆、雪地暖阳…"
            aria-label="搜索全网真人实拍场景"
          />
          {searchInput && (
            <>
              <button
                type="button"
                className="ps-feed-search-clear"
                aria-label="清除搜索"
                onClick={handleClearSearch}
              >
                <IconClose size={13} />
              </button>
              <button type="submit" className="ps-feed-search-submit">
                搜索
              </button>
            </>
          )}
        </form>

        <div className="ps-feed-hero-helpers">
          <div className="ps-feed-upload-wrap" ref={uploadPopoverRef}>
            <button
              type="button"
              className={`ps-feed-helper-btn ${uploadPopoverOpen ? 'active' : ''}`}
              data-testid="feed-upload-trigger"
              title="上传本地参考图、粘贴图片网址，或在页面任意处按 ⌘V 直接粘贴截图"
              onClick={() => setUploadPopoverOpen((v) => !v)}
            >
              <IconUpload size={13} />
              <span>传图 / ⌘V</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  setUploadPopoverOpen(false);
                  onUploadFile(file);
                }
                e.target.value = '';
              }}
            />

            {uploadPopoverOpen && (
              <div className="ps-feed-upload-popover" data-testid="feed-upload-popover">
                <button
                  type="button"
                  className="ps-feed-upload-local-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <IconUpload size={14} />
                  <span>从电脑选择一张参考图</span>
                </button>
                <div className="ps-feed-upload-divider">或粘贴图片网址</div>
                <form className="ps-feed-url-row" onSubmit={(e) => void handleImportUrl(e)}>
                  <IconLink size={12} className="ps-feed-url-icon" />
                  <input
                    type="url"
                    className="ps-feed-url-input"
                    value={urlInput}
                    disabled={importingUrl}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://... 图片直链"
                  />
                  <button
                    type="submit"
                    className="ps-feed-url-submit"
                    disabled={importingUrl || !urlInput.trim()}
                  >
                    {importingUrl ? '导入中' : '导入'}
                  </button>
                </form>
                <div className="ps-feed-paste-hint">
                  提示：随时按 <strong>⌘V</strong> 粘贴截图，立刻进入拍同款
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            className="ps-feed-helper-btn"
            data-testid="open-free-create-btn"
            onClick={onOpenFreeCreate}
          >
            <IconSparkles size={13} />
            <span>自由写想法</span>
          </button>
        </div>
      </div>

      {/* 一级频道导航 + 二级流行主题胶囊 */}
      <div className="ps-feed-nav-zone">
        <div className="ps-feed-channels" role="tablist" aria-label="实拍频道">
          {channels.map((ch) => {
            const active = !submittedQuery && activeChannelId === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`ps-feed-channel-tab ${active ? 'active' : ''}`}
                onClick={() => handleSelectChannel(ch.id)}
              >
                {ch.isPersonalized && !ch.name.startsWith('✨') ? '✨ ' : ''}
                {ch.name}
              </button>
            );
          })}
          <button
            type="button"
            role="tab"
            aria-selected={isCollectionTab}
            className={`ps-feed-channel-tab ${isCollectionTab ? 'active' : ''}`}
            onClick={() => handleSelectChannel(COLLECTION_CHANNEL_ID)}
          >
            我的灵感夹 ({references.length})
          </button>
        </div>

        {submittedQuery ? (
          <div className="ps-feed-topics-bar">
            <div className="ps-feed-search-status">
              <span>
                搜索「<strong>{submittedQuery}</strong>」的真人实拍
              </span>
              <button type="button" className="wizard-link-btn" onClick={handleClearSearch}>
                返回频道推荐
              </button>
            </div>
            <button
              type="button"
              className="ps-feed-shuffle-btn"
              disabled={loading || loadingMore}
              onClick={handleShuffleBatch}
            >
              <IconRefresh size={12} />
              <span>换一批</span>
            </button>
          </div>
        ) : (
          !isCollectionTab &&
          activeChannel &&
          activeChannel.topics.length > 0 && (
            <div className="ps-feed-topics-bar">
              <div className="ps-feed-topic-pills">
                {activeChannel.topics.slice(0, 8).map((tp) => {
                  const active = activeTopicId === tp.id;
                  return (
                    <button
                      key={tp.id}
                      type="button"
                      className={`ps-feed-topic-pill ${active ? 'active' : ''}`}
                      onClick={() => handleSelectTopic(tp.id)}
                    >
                      {tp.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="ps-feed-shuffle-btn"
                disabled={loading || loadingMore}
                onClick={handleShuffleBatch}
              >
                <IconRefresh size={12} />
                <span>换一批</span>
              </button>
            </div>
          )
        )}
      </div>

      {/* 整屏多列呼吸感瀑布流 */}
      <div className="ps-feed-scroll" ref={gridHostRef}>
        {isCollectionTab ? (
          references.length === 0 ? (
            <div className="ps-feed-empty-box">
              <p className="ps-feed-empty-title">我的灵感夹还是空的</p>
              <p className="ps-feed-empty-desc">
                逛瀑布流时点击任意实拍图右上角的 ☆ 即可收藏，随时回来一键拍同款
              </p>
              <button
                type="button"
                className="btn-flat primary"
                onClick={() => {
                  if (channels[0]) handleSelectChannel(channels[0].id);
                }}
              >
                <IconSparkles size={13} /> 去逛真人实拍灵感
              </button>
            </div>
          ) : (
            <div className="ps-feed-masonry" style={{ '--feed-cols': colCount } as React.CSSProperties}>
              {collectionColumns.map((col, colIdx) => (
                <div key={colIdx} className="ps-feed-masonry-col">
                  {col.map((refItem) => (
                    <FeedPhotoCard
                      key={refItem.id}
                      imageUrl={refItem.imageUrl}
                      alt={refItem.title}
                      saved
                      onSelect={() =>
                        onSelectPhoto({
                          previewUrl: refItem.imageUrl,
                          sourceUrl: refItem.imageUrl,
                          isExternalRemote: false,
                          title: refItem.title,
                          sourceType: refItem.sourceType,
                          sourceCredit: refItem.sourceCredit,
                          category: refItem.category,
                          tags: refItem.tags,
                        })
                      }
                      onToggleStar={(e) => {
                        e.stopPropagation();
                        void onDeleteReference(refItem);
                      }}
                    />
                  ))}
                </div>
              ))}
            </div>
          )
        ) : loading ? (
          <div className="ps-feed-masonry" style={{ '--feed-cols': colCount } as React.CSSProperties}>
            {Array.from({ length: colCount }, (_, cIdx) => (
              <div key={cIdx} className="ps-feed-masonry-col">
                {[0.72, 0.86, 0.68].map((ratio, rIdx) => (
                  <div
                    key={rIdx}
                    className="ps-feed-card is-loading ps-feed-skeleton-placeholder"
                    style={{ aspectRatio: String((cIdx + rIdx) % 2 === 0 ? ratio : 0.8) }}
                  >
                    <div className="ps-feed-card-skeleton" />
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : visibleFeedItems.length === 0 ? (
          <div className="ps-feed-empty-box">
            <p className="ps-feed-empty-title">这一批没有找到合适的实拍图</p>
            <p className="ps-feed-empty-desc">
              试试换一个自然生活关键词，或点击右上角「传图 / ⌘V」直接粘贴你喜欢的截图
            </p>
            <button type="button" className="btn-flat primary" onClick={handleShuffleBatch}>
              <IconRefresh size={13} /> 换一批试试
            </button>
          </div>
        ) : (
          <>
            <div className="ps-feed-masonry" style={{ '--feed-cols': colCount } as React.CSSProperties}>
              {feedColumns.map((col, colIdx) => (
                <div key={colIdx} className="ps-feed-masonry-col">
                  {col.map((item) => {
                    const isLocal = item.sourceEngine === 'local';
                    const isSaved =
                      savedSourceUrls.has(item.sourceUrl) || savedSourceUrls.has(item.previewUrl);
                    return (
                      <FeedPhotoCard
                        key={item.id}
                        imageUrl={item.previewUrl}
                        alt={item.title || '真人实拍灵感'}
                        aspectRatio={
                          item.aspectRatio ||
                          (item.width && item.height ? item.width / item.height : 0.75)
                        }
                        saved={isSaved}
                        onSelect={() =>
                          onSelectPhoto({
                            previewUrl: item.previewUrl,
                            sourceUrl: item.sourceUrl,
                            isExternalRemote: !isLocal,
                            title: item.title || item.topicLabel || '真人实拍同款',
                            sourceType: isLocal ? 'lookbook' : 'web',
                            category: activeChannelId || undefined,
                            topicLabel: item.topicLabel,
                          })
                        }
                        onToggleStar={(e) => {
                          e.stopPropagation();
                          void onToggleSaveFeedItem(item, activeChannelId);
                        }}
                        onError={() => {
                          setFailedIds((prev) => {
                            if (prev.has(item.id)) return prev;
                            const next = new Set(prev);
                            next.add(item.id);
                            return next;
                          });
                        }}
                      />
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="ps-feed-footer">
              {hasMore ? (
                <button
                  type="button"
                  className="ps-feed-load-more-btn"
                  disabled={loadingMore}
                  onClick={handleLoadMore}
                >
                  {loadingMore ? '正在拉取更多真人实拍…' : '加载更多真人实拍'}
                </button>
              ) : (
                <span className="ps-feed-end-note">已展示当前主题全部实拍 · 可点「换一批」或切换主题</span>
              )}
            </div>
          </>
        )}
      </div>

      {dragActive && (
        <div className="ps-feed-drop-veil">
          <div className="ps-feed-drop-card">
            <IconUpload size={22} />
            <span>松开即载入为参考图，马上换「{persona.name}」拍同款</span>
          </div>
        </div>
      )}
    </section>
  );
};
