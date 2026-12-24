import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import type {
  DailyPhotoPickCard,
  PersonaEntity,
  PhotoChannelPublic,
  PhotoReferenceItem,
  PoseLibraryCatalogResponse,
  PoseLibraryCategory,
  RealPhotoFeedItem,
} from '../types.js';
import {
  IconCheck,
  IconClose,
  IconLink,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconUpload,
} from './Icons.js';
import type { MimicTargetPhoto } from './QuickMimicModal.js';

const COLLECTION_CHANNEL_ID = '__collection__';
const POSE_CHANNEL_ID = '__poses__';
const PAGE_LIMIT = 24;
const MAX_MOODBOARD_ITEMS = 3;

export interface SimilarSearchTrigger {
  id: number;
  target: MimicTargetPhoto;
}

export interface RealPhotoFeedViewProps {
  persona: PersonaEntity;
  references: PhotoReferenceItem[];
  similarSearchRequest?: SimilarSearchTrigger | null;
  moodboardClearToken?: number;
  onSelectPhoto: (target: MimicTargetPhoto) => void;
  onOpenMoodboard: (targets: MimicTargetPhoto[]) => void;
  onClearSimilarSearchRequest?: () => void;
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
  moodboardIndex: number; // -1 表示未选中，0..2 表示情绪板位次
  onSelect: () => void;
  onToggleMoodboard: (e: React.MouseEvent) => void;
  onToggleStar: (e: React.MouseEvent) => void;
  onError?: () => void;
}

const FeedPhotoCard: React.FC<FeedPhotoCardProps> = ({
  imageUrl,
  alt,
  aspectRatio,
  saved,
  moodboardIndex,
  onSelect,
  onToggleMoodboard,
  onToggleStar,
  onError,
}) => {
  const [loaded, setLoaded] = useState(false);
  const inMoodboard = moodboardIndex >= 0;

  const safeRatio =
    aspectRatio && Number.isFinite(aspectRatio) && aspectRatio >= 0.45 && aspectRatio <= 2.2
      ? aspectRatio
      : undefined;

  return (
    <article
      className={`ps-feed-card ${loaded ? 'is-loaded' : 'is-loading'} ${
        inMoodboard ? 'is-moodboard-selected' : ''
      }`}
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
        <div className="ps-feed-card-top">
          <button
            type="button"
            className={`ps-feed-moodboard-check ${inMoodboard ? 'selected' : ''}`}
            aria-label={inMoodboard ? '移出情绪板' : '加入多图情绪板（最多 3 张）'}
            aria-pressed={inMoodboard}
            title={inMoodboard ? `已在情绪板第 ${moodboardIndex + 1} 位（点击移出）` : '加入多图情绪板融合（最多 3 张）'}
            onClick={onToggleMoodboard}
          >
            {inMoodboard ? <span>{moodboardIndex + 1}</span> : <IconCheck size={11} />}
          </button>

          <button
            type="button"
            className={`ps-feed-star-btn ${saved ? 'saved' : ''}`}
            aria-label={saved ? '移出我的灵感夹' : '收藏到我的灵感夹'}
            title={saved ? '已收藏（点击移除）' : '收藏到我的灵感夹'}
            onClick={onToggleStar}
          >
            {saved ? '★' : '☆'}
          </button>
        </div>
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

interface SimilarByImageState {
  sourcePreviewUrl: string;
  sourceTitle: string;
  derivedQuery: string;
  dnaSummary?: string;
  loading: boolean;
}

export const RealPhotoFeedView: React.FC<RealPhotoFeedViewProps> = ({
  persona,
  references,
  similarSearchRequest,
  moodboardClearToken,
  onSelectPhoto,
  onOpenMoodboard,
  onClearSimilarSearchRequest,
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

  // 今日推荐 3 灵感卡
  const [dailyPicks, setDailyPicks] = useState<DailyPhotoPickCard[]>([]);

  // 多图情绪板勾选列表（最多 3 张，未勾选时零首屏占位）
  const [moodboardItems, setMoodboardItems] = useState<MimicTargetPhoto[]>([]);

  // 以图反搜全网同类真拍状态
  const [similarState, setSimilarState] = useState<SimilarByImageState | null>(null);

  const [items, setItems] = useState<RealPhotoFeedItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failedIds, setFailedIds] = useState<Set<string>>(() => new Set());

  // 姿势库频道状态（懒加载，零首屏开销）
  const [poseCatalog, setPoseCatalog] = useState<PoseLibraryCatalogResponse | null>(null);
  const [poseLoading, setPoseLoading] = useState(false);
  const [poseCatFilter, setPoseCatFilter] = useState<'all' | PoseLibraryCategory>('all');
  const poseFetchedRef = useRef(false);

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
  const pendingSimilarRef = useRef<boolean>(Boolean(similarSearchRequest));
  pendingSimilarRef.current = Boolean(similarSearchRequest);
  const similarActiveRef = useRef<boolean>(Boolean(similarState || similarSearchRequest));
  similarActiveRef.current = Boolean(similarState || similarSearchRequest);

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

  // 外部清空情绪板信号（开拍成功后自动清空）
  useEffect(() => {
    if (moodboardClearToken) {
      setMoodboardItems([]);
    }
  }, [moodboardClearToken]);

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

  // 切换人物时刷新专属频道、今日推荐 3 卡与默认实拍流
  useEffect(() => {
    let cancelled = false;
    setSearchInput('');
    setSubmittedQuery('');
    if (!pendingSimilarRef.current) {
      setSimilarState(null);
      setLoading(true);
      setItems([]);
      setFailedIds(new Set());
    }
    setMoodboardItems([]);
    setDailyPicks([]);
    gridHostRef.current?.scrollTo({ top: 0 });

    void api
      .getDailyPhotoPicks(persona.id)
      .then((res) => {
        if (!cancelled) setDailyPicks((res.picks || []).slice(0, 3));
      })
      .catch(() => {
        if (!cancelled) setDailyPicks([]);
      });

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
        // 若挂载时已携带以图反搜请求，严禁覆盖瀑布流或自增 fetchSeqRef 导致反搜结果被丢弃
        if (pendingSimilarRef.current || similarActiveRef.current) return;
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
        if (pendingSimilarRef.current || similarActiveRef.current) return;
        void fetchFeed({ pageNum: 1, append: false });
      });

    return () => {
      cancelled = true;
    };
  }, [persona.id, fetchFeed]);

  // 响应从 QuickMimicModal 发起的「以图反搜全网同类真拍」请求
  const lastHandledSimilarIdRef = useRef<number>(0);
  useEffect(() => {
    if (!similarSearchRequest || similarSearchRequest.id === lastHandledSimilarIdRef.current) {
      return;
    }
    lastHandledSimilarIdRef.current = similarSearchRequest.id;
    const target = similarSearchRequest.target;
    const seq = ++fetchSeqRef.current;

    setSubmittedQuery('');
    setSearchInput('');
    setLoading(true);
    setLoadingMore(false);
    setFailedIds(new Set());
    setHasMore(false);
    setSimilarState({
      sourcePreviewUrl: target.previewUrl,
      sourceTitle: target.title || '参考图',
      derivedQuery: '',
      loading: true,
    });
    gridHostRef.current?.scrollTo({ top: 0, behavior: 'smooth' });

    const fallbackUrls = Array.from(
      new Set(
        [target.fallbackUrl, target.previewUrl].filter(
          (u): u is string => Boolean(u && u.trim() && u !== target.sourceUrl)
        )
      )
    );

    void api
      .findSimilarPhotosByImage({
        imageUrl: target.sourceUrl,
        fallbackUrl: target.fallbackUrl || fallbackUrls[0],
        fallbackUrls: fallbackUrls.length > 0 ? fallbackUrls : undefined,
        personaId: persona.id,
        limit: PAGE_LIMIT,
      })
      .then((res) => {
        if (seq !== fetchSeqRef.current) return;
        setItems(res.items || []);
        setPage(1);
        setHasMore((res.items || []).length >= 12);
        setSimilarState({
          sourcePreviewUrl: target.previewUrl,
          sourceTitle: target.title || '参考图',
          derivedQuery: res.derivedQuery,
          dnaSummary: res.dnaSummary,
          loading: false,
        });
        onNotify(`已按此图氛围找到 ${res.items?.length || 0} 张全网同类真拍`);
      })
      .catch((err) => {
        if (seq !== fetchSeqRef.current) return;
        setSimilarState(null);
        onClearSimilarSearchRequest?.();
        onNotify(err instanceof Error ? err.message : '以图找同类真拍失败，请稍后重试');
      })
      .finally(() => {
        if (seq === fetchSeqRef.current) {
          setLoading(false);
        }
      });
  }, [similarSearchRequest, persona.id, onClearSimilarSearchRequest, onNotify]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId) || null,
    [channels, activeChannelId]
  );

  const isCollectionTab =
    activeChannelId === COLLECTION_CHANNEL_ID && !submittedQuery && !similarState;

  const isPoseTab =
    activeChannelId === POSE_CHANNEL_ID && !submittedQuery && !similarState;

  useEffect(() => {
    if (!isPoseTab || poseFetchedRef.current) return;
    poseFetchedRef.current = true;
    let cancelled = false;
    setPoseLoading(true);
    void api
      .listPoses({ scope: 'photo-shoot' })
      .then((res) => {
        if (!cancelled) setPoseCatalog(res);
      })
      .catch(() => {
        poseFetchedRef.current = false;
        if (!cancelled) setPoseCatalog({ items: [], categories: [], total: 0 });
      })
      .finally(() => {
        if (!cancelled) setPoseLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isPoseTab]);

  const filteredPoseItems = useMemo(() => {
    const list = poseCatalog?.items || [];
    if (poseCatFilter === 'all') return list;
    return list.filter((p) => p.category === poseCatFilter);
  }, [poseCatalog, poseCatFilter]);

  const showDailyPicks =
    activeChannelId === 'for-you' &&
    !submittedQuery &&
    !similarState &&
    !isCollectionTab &&
    !isPoseTab &&
    dailyPicks.length > 0;

  const savedSourceUrls = useMemo(() => {
    const set = new Set<string>();
    for (const r of references) {
      if (r.imageUrl) set.add(r.imageUrl);
      if (r.sourceUrl) set.add(r.sourceUrl);
    }
    return set;
  }, [references]);

  const isFeedItemSaved = useCallback(
    (item: RealPhotoFeedItem): boolean => {
      if (savedSourceUrls.has(item.sourceUrl) || savedSourceUrls.has(item.previewUrl)) {
        return true;
      }
      if (item.previewUrl.startsWith('/api/photo-feed/proxy-image?')) {
        try {
          const inner = new URL(item.previewUrl, window.location.origin).searchParams.get('url');
          if (inner && savedSourceUrls.has(inner.trim())) return true;
        } catch {
          // ignore
        }
      }
      return false;
    },
    [savedSourceUrls]
  );

  const moodboardIndexByUrl = useMemo(() => {
    const map = new Map<string, number>();
    moodboardItems.forEach((it, idx) => {
      map.set(it.sourceUrl, idx);
    });
    return map;
  }, [moodboardItems]);

  const toggleMoodboardItem = useCallback(
    (target: MimicTargetPhoto) => {
      setMoodboardItems((prev) => {
        const exists = prev.some((x) => x.sourceUrl === target.sourceUrl);
        if (exists) {
          return prev.filter((x) => x.sourceUrl !== target.sourceUrl);
        }
        if (prev.length >= MAX_MOODBOARD_ITEMS) {
          onNotify(`情绪板最多支持融合 ${MAX_MOODBOARD_ITEMS} 张参考图`);
          return prev;
        }
        return [...prev, target];
      });
    },
    [onNotify]
  );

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

  const exitSimilarAndRestoreChannel = (overrideChId?: string, overrideTopicId?: string) => {
    setSimilarState(null);
    onClearSimilarSearchRequest?.();
    const targetChId =
      overrideChId ??
      (activeChannelId && activeChannelId !== COLLECTION_CHANNEL_ID
        ? activeChannelId
        : channels[0]?.id || '');
    const targetTopicId =
      overrideTopicId ??
      (targetChId === activeChannelId
        ? activeTopicId
        : channels.find((c) => c.id === targetChId)?.topics[0]?.id || '');
    setActiveChannelId(targetChId);
    setActiveTopicId(targetTopicId);
    scrollFeedToTop();
    if (targetChId && targetChId !== COLLECTION_CHANNEL_ID) {
      void fetchFeed({
        channelId: targetChId,
        topicId: targetTopicId,
        pageNum: 1,
        append: false,
      });
    }
  };

  const handleSelectChannel = (chId: string) => {
    setSubmittedQuery('');
    setSearchInput('');
    setSimilarState(null);
    onClearSimilarSearchRequest?.();
    setActiveChannelId(chId);
    scrollFeedToTop();
    if (chId === COLLECTION_CHANNEL_ID || chId === POSE_CHANNEL_ID) {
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
    setSimilarState(null);
    onClearSimilarSearchRequest?.();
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
    setSimilarState(null);
    onClearSimilarSearchRequest?.();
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
    const activeQ = similarState?.derivedQuery || submittedQuery || undefined;
    void fetchFeed({
      channelId: activeQ ? undefined : activeChannelId,
      topicId: activeQ ? undefined : activeTopicId,
      q: activeQ,
      pageNum: nextPage,
      append: false,
    });
  };

  const handleLoadMore = () => {
    if (loading || loadingMore || !hasMore || isCollectionTab) return;
    const activeQ = similarState?.derivedQuery || submittedQuery || undefined;
    void fetchFeed({
      channelId: activeQ ? undefined : activeChannelId,
      topicId: activeQ ? undefined : activeTopicId,
      q: activeQ,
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

  const handlePickDailyCard = (pick: DailyPhotoPickCard) => {
    const isLocal = pick.sourceUrl.startsWith('/');
    onSelectPhoto({
      previewUrl: pick.previewUrl,
      sourceUrl: pick.sourceUrl,
      fallbackUrl: pick.fallbackUrl || pick.previewUrl,
      isExternalRemote: !isLocal,
      title: pick.title,
      sourceType: isLocal ? 'lookbook' : 'web',
      category: 'for-you',
      topicLabel: pick.topicLabel,
      initialShotCount: pick.recommendedShots,
      initialStorylineMode: pick.storylineMode,
    });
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
            const active = !submittedQuery && !similarState && activeChannelId === ch.id;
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
            aria-selected={isPoseTab}
            className={`ps-feed-channel-tab ${isPoseTab ? 'active' : ''}`}
            data-testid="feed-pose-channel-tab"
            onClick={() => handleSelectChannel(POSE_CHANNEL_ID)}
          >
            姿势库{poseCatalog ? ` (${poseCatalog.total})` : ''}
          </button>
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

        {similarState ? (
          <div className="ps-feed-similar-banner" data-testid="feed-similar-banner">
            <img
              src={similarState.sourcePreviewUrl}
              alt={similarState.sourceTitle}
              className="ps-feed-similar-thumb"
            />
            <div className="ps-feed-similar-text">
              <div className="ps-feed-similar-main">
                {similarState.loading ? (
                  <span>正在解析参考图光影氛围，搜寻全网同类真拍…</span>
                ) : (
                  <span>
                    已按此图氛围找到全网同类真拍 · 「<strong>{similarState.derivedQuery}</strong>」
                  </span>
                )}
              </div>
              {similarState.dnaSummary && !similarState.loading && (
                <div className="ps-feed-similar-sub">{similarState.dnaSummary}</div>
              )}
            </div>
            <div className="ps-feed-similar-actions">
              {!similarState.loading && (
                <button
                  type="button"
                  className="ps-feed-shuffle-btn"
                  disabled={loading || loadingMore}
                  onClick={handleShuffleBatch}
                >
                  <IconRefresh size={12} />
                  <span>换一批</span>
                </button>
              )}
              <button
                type="button"
                className="ps-feed-similar-back-btn"
                onClick={() => exitSimilarAndRestoreChannel()}
              >
                返回原频道
              </button>
            </div>
          </div>
        ) : submittedQuery ? (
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
        ) : isPoseTab ? (
          <div className="ps-feed-topics-bar">
            <div className="ps-feed-topic-pills">
              <button
                type="button"
                className={`ps-feed-topic-pill ${poseCatFilter === 'all' ? 'active' : ''}`}
                onClick={() => setPoseCatFilter('all')}
              >
                全部姿势 ({poseCatalog?.total ?? 0})
              </button>
              {(poseCatalog?.categories || []).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`ps-feed-topic-pill ${poseCatFilter === cat.id ? 'active' : ''}`}
                  onClick={() => setPoseCatFilter(cat.id)}
                >
                  {cat.label} ({cat.count})
                </button>
              ))}
            </div>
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
      <div
        className={`ps-feed-scroll ${moodboardItems.length > 0 ? 'has-moodboard-dock' : ''}`}
        ref={gridHostRef}
      >
        {/* 今日懒人 3 灵感卡（仅默认 for-you 频道、非搜索非反搜态展示） */}
        {showDailyPicks && (
          <div className="ps-daily-picks-row" data-testid="daily-photo-picks-row">
            {dailyPicks.map((pick) => (
              <div
                key={pick.id}
                role="button"
                tabIndex={0}
                className="ps-daily-pick-card"
                onClick={() => handlePickDailyCard(pick)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handlePickDailyCard(pick);
                  }
                }}
              >
                <img
                  src={pick.previewUrl}
                  alt={pick.title}
                  className="ps-daily-pick-thumb"
                  loading="lazy"
                />
                <div className="ps-daily-pick-info">
                  <div className="ps-daily-pick-head">
                    <span className="ps-daily-pick-title">{pick.title}</span>
                    {pick.storylineMode && (
                      <span className="ps-daily-pick-story-tag">故事线</span>
                    )}
                  </div>
                  <span className="ps-daily-pick-tagline">{pick.tagline}</span>
                </div>
                <span className="ps-daily-pick-cta">一键拍</span>
              </div>
            ))}
          </div>
        )}

        {isPoseTab ? (
          poseLoading ? (
            <div className="ps-feed-empty-box">
              <p className="ps-feed-empty-title">正在加载版权自有姿势库…</p>
            </div>
          ) : filteredPoseItems.length === 0 ? (
            <div className="ps-feed-empty-box">
              <p className="ps-feed-empty-title">该分类下暂无姿势参考</p>
            </div>
          ) : (
            <div className="ps-feed-pose-grid" data-testid="feed-pose-grid">
              {filteredPoseItems.map((pose) => {
                const targetObj: MimicTargetPhoto = {
                  previewUrl: pose.imageUrl,
                  sourceUrl: pose.imageUrl,
                  isExternalRemote: false,
                  title: pose.title,
                  sourceType: 'pose',
                  category: pose.category,
                  tags: pose.tags,
                  topicLabel: pose.categoryLabel,
                  initialTweakNote: '',
                };
                return (
                  <article
                    key={pose.id}
                    className="ps-feed-pose-card"
                    role="button"
                    tabIndex={0}
                    title={pose.description}
                    onClick={() => onSelectPhoto(targetObj)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectPhoto(targetObj);
                      }
                    }}
                  >
                    <div className="ps-feed-pose-img-box">
                      <img src={pose.imageUrl} alt={pose.title} loading="lazy" decoding="async" />
                    </div>
                    <div className="ps-feed-pose-footer">
                      <span className="ps-feed-pose-title">{pose.title}</span>
                      <span className="ps-feed-pose-cta">用此姿势拍</span>
                    </div>
                  </article>
                );
              })}
            </div>
          )
        ) : isCollectionTab ? (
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
                  {col.map((refItem) => {
                    const targetObj: MimicTargetPhoto = {
                      previewUrl: refItem.imageUrl,
                      sourceUrl: refItem.imageUrl,
                      isExternalRemote: false,
                      title: refItem.title,
                      sourceType: refItem.sourceType,
                      sourceCredit: refItem.sourceCredit,
                      category: refItem.category,
                      tags: refItem.tags,
                    };
                    const mbIdx = moodboardIndexByUrl.get(refItem.imageUrl) ?? -1;
                    return (
                      <FeedPhotoCard
                        key={refItem.id}
                        imageUrl={refItem.imageUrl}
                        alt={refItem.title}
                        saved
                        moodboardIndex={mbIdx}
                        onSelect={() => onSelectPhoto(targetObj)}
                        onToggleMoodboard={(e) => {
                          e.stopPropagation();
                          toggleMoodboardItem(targetObj);
                        }}
                        onToggleStar={(e) => {
                          e.stopPropagation();
                          void onDeleteReference(refItem);
                        }}
                      />
                    );
                  })}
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
                    const isSaved = isFeedItemSaved(item);
                    const mbIdx = moodboardIndexByUrl.get(item.sourceUrl) ?? -1;
                    const targetObj: MimicTargetPhoto = {
                      previewUrl: item.previewUrl,
                      sourceUrl: item.sourceUrl,
                      fallbackUrl: item.fallbackUrl || item.previewUrl,
                      isExternalRemote: !isLocal,
                      title: item.title || item.topicLabel || '真人实拍同款',
                      sourceType: isLocal ? 'lookbook' : 'web',
                      category: activeChannelId || undefined,
                      topicLabel: item.topicLabel,
                    };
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
                        moodboardIndex={mbIdx}
                        onSelect={() => onSelectPhoto(targetObj)}
                        onToggleMoodboard={(e) => {
                          e.stopPropagation();
                          toggleMoodboardItem(targetObj);
                        }}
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

      {/* 多图情绪板底部居中悬浮条（仅勾选 ≥1 张时浮现，零首屏噪音） */}
      {moodboardItems.length > 0 && (
        <div className="ps-moodboard-dock" data-testid="moodboard-floating-dock">
          <span className="ps-moodboard-dock-label">
            情绪板已选 <strong>{moodboardItems.length}</strong>/{MAX_MOODBOARD_ITEMS} 张
          </span>
          <div className="ps-moodboard-dock-thumbs">
            {moodboardItems.map((it, idx) => (
              <div key={it.sourceUrl} className="ps-moodboard-dock-thumb">
                <img src={it.previewUrl} alt={it.title || `情绪板 ${idx + 1}`} />
                <button
                  type="button"
                  className="ps-moodboard-dock-rm"
                  aria-label={`移除情绪板第 ${idx + 1} 张`}
                  onClick={() =>
                    setMoodboardItems((prev) => prev.filter((x) => x.sourceUrl !== it.sourceUrl))
                  }
                >
                  <IconClose size={9} />
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="ps-moodboard-dock-cta"
            data-testid="moodboard-shoot-btn"
            onClick={() => onOpenMoodboard(moodboardItems)}
          >
            <IconSparkles size={13} />
            <span>{moodboardItems.length >= 2 ? '融合拍一组' : '拍同款'}</span>
          </button>
          <button
            type="button"
            className="ps-moodboard-dock-clear"
            onClick={() => setMoodboardItems([])}
          >
            清空
          </button>
        </div>
      )}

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
