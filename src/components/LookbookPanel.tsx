import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import type {
  PhotoCampaignShotDraft,
  PhotoLookbookCategory,
  PhotoLookbookItemPublic,
  PhotoReferenceDna,
  PhotoReferenceFusionMode,
  PhotoReferenceItem,
  PhotoReferenceSourceType,
  WebLookbookPhotoItem,
} from '../types.js';
import {
  IconCheck,
  IconClose,
  IconDice,
  IconGlobe,
  IconLink,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconTrash,
  IconUpload,
} from './Icons.js';

export interface ActiveReferenceMeta {
  imageUrl: string;
  title: string;
  sourceType: PhotoReferenceSourceType;
  sourceUrl?: string;
  sourceCredit?: string;
  category?: string;
  tags?: string[];
  lookbookItem?: PhotoLookbookItemPublic;
}

type LookbookCategoryFilter = 'all' | PhotoLookbookCategory | 'web' | 'collection';

const LOOKBOOK_CATEGORIES: Array<{ id: LookbookCategoryFilter; label: string }> = [
  { id: 'all', label: '全部灵感' },
  { id: 'cafe', label: '咖啡日常' },
  { id: 'street', label: '城市街拍' },
  { id: 'home', label: '居家松弛' },
  { id: 'travel', label: '旅行度假' },
  { id: 'outdoor', label: '户外自然' },
  { id: 'web', label: '全网搜图' },
  { id: 'collection', label: '我的灵感夹' },
];

const WEB_SEARCH_HOT_KEYWORDS = [
  '咖啡馆',
  '东京街拍',
  '海边日落',
  '秋日穿搭',
  '巴黎街头',
  '居家晨光',
  '森林漫步',
];

interface LookbookPanelProps {
  activeRef: ActiveReferenceMeta | null;
  fusionMode: PhotoReferenceFusionMode;
  tweakNote: string;
  disabled?: boolean;
  previewSummary?: string;
  previewShots: PhotoCampaignShotDraft[];
  onSelectRef: (
    meta: ActiveReferenceMeta,
    options?: { defaultFusionMode?: PhotoReferenceFusionMode }
  ) => void;
  onClearRef: () => void;
  onFusionModeChange: (mode: PhotoReferenceFusionMode) => void;
  onTweakNoteChange: (note: string) => void;
  onPreviewShotsChange: (shots: PhotoCampaignShotDraft[]) => void;
  onClearPreviewShots: () => void;
  onUploadFile: (file: File) => void;
  onNotify: (msg: string) => void;
}

function buildFallbackLookbookDna(item: PhotoLookbookItemPublic): PhotoReferenceDna {
  return {
    lightingAndColor: item.lightingHint || item.tagline,
    cameraAndLens: item.cameraHint || '自然纪实视角与真实景深层次',
    environmentTexture: item.atmosphereNotes || item.tagline,
    poseAndMood: item.outfitHint
      ? `松弛自然抓拍 · 建议穿搭：${item.outfitHint}`
      : item.sampleIdea || '自然松弛的生活抓拍状态',
    sourceRealismRisk: 'real_candid',
  };
}

export const LookbookPanel: React.FC<LookbookPanelProps> = ({
  activeRef,
  fusionMode,
  tweakNote,
  disabled = false,
  previewSummary,
  previewShots,
  onSelectRef,
  onClearRef,
  onFusionModeChange,
  onTweakNoteChange,
  onPreviewShotsChange,
  onClearPreviewShots,
  onUploadFile,
  onNotify,
}) => {
  // 精选实拍图墙 & 我的灵感夹
  const [lookbookItems, setLookbookItems] = useState<PhotoLookbookItemPublic[]>([]);
  const [loadingLookbook, setLoadingLookbook] = useState(true);
  const [references, setReferences] = useState<PhotoReferenceItem[]>([]);
  const [loadingRefs, setLoadingRefs] = useState(false);

  // 分类筛选
  const [activeCategory, setActiveCategory] = useState<LookbookCategoryFilter>('all');

  // 顶部工具状态：贴图片网址 & 拖拽高亮
  const [urlImportOpen, setUrlImportOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlAutoSave, setUrlAutoSave] = useState(true);
  const [importingUrl, setImportingUrl] = useState(false);
  const [urlImportError, setUrlImportError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  // 全网搜实拍状态
  const [webQuery, setWebQuery] = useState('');
  const [webItems, setWebItems] = useState<WebLookbookPhotoItem[]>([]);
  const [webSource, setWebSource] = useState<'wikimedia' | 'local_fallback' | null>(null);
  const [webSearching, setWebSearching] = useState(false);
  const [webSearchedOnce, setWebSearchedOnce] = useState(false);
  const [webImportingId, setWebImportingId] = useState<string | null>(null);
  const webInputRef = useRef<HTMLInputElement | null>(null);
  const spotlightRef = useRef<HTMLDivElement | null>(null);
  const lookbookCardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // 0 消耗摄影基因 DNA 状态 + 前端内存缓存
  const dnaCacheRef = useRef<Map<string, PhotoReferenceDna>>(new Map());
  const dnaAttemptedRef = useRef<Set<string>>(new Set());
  const [dnaMap, setDnaMap] = useState<Record<string, PhotoReferenceDna>>({});
  const [analyzingDnaUrl, setAnalyzingDnaUrl] = useState<string | null>(null);
  const [dnaErrorUrl, setDnaErrorUrl] = useState<string | null>(null);
  const [dnaExpanded, setDnaExpanded] = useState(false);

  // 收藏中 / 删除中状态
  const [savingCollection, setSavingCollection] = useState(false);
  const [deletingRefId, setDeletingRefId] = useState<string | null>(null);

  // 初始加载 Lookbook 与 个人灵感夹
  useEffect(() => {
    let cancelled = false;
    setLoadingLookbook(true);
    setLoadingRefs(true);

    void Promise.all([
      api.listPhotoLookbook().catch(() => ({ items: [] as PhotoLookbookItemPublic[] })),
      api.listPhotoReferences().catch(() => ({ references: [] as PhotoReferenceItem[] })),
    ]).then(([lbRes, refRes]) => {
      if (cancelled) return;
      setLookbookItems(lbRes.items || []);
      const refs = refRes.references || [];
      setReferences(refs);
      // 用已收藏项自带的 DNA 预热前端缓存
      const nextEntries: Record<string, PhotoReferenceDna> = {};
      for (const r of refs) {
        if (r.dna) {
          dnaCacheRef.current.set(r.imageUrl, r.dna);
          nextEntries[r.imageUrl] = r.dna;
        }
      }
      if (Object.keys(nextEntries).length > 0) {
        setDnaMap((prev) => ({ ...nextEntries, ...prev }));
      }
      setLoadingLookbook(false);
      setLoadingRefs(false);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // 查找当前参考图是否已收藏在「我的灵感夹」中
  const savedReferenceMatch = useMemo(() => {
    if (!activeRef) return null;
    return (
      references.find(
        (r) =>
          r.imageUrl === activeRef.imageUrl ||
          (activeRef.sourceUrl && r.sourceUrl && r.sourceUrl === activeRef.sourceUrl)
      ) || null
    );
  }, [activeRef, references]);

  // 匹配 Lookbook 元数据（即使是从灵感夹选中的 Lookbook 图也能拿回 .md 提示）
  const matchedLookbookItem = useMemo(() => {
    if (!activeRef) return null;
    if (activeRef.lookbookItem) return activeRef.lookbookItem;
    return lookbookItems.find((item) => item.imageUrl === activeRef.imageUrl) || null;
  }, [activeRef, lookbookItems]);

  // 触发 0 消耗摄影基因分析（带前端内存缓存去重）
  const runDnaAnalysis = useCallback(
    async (imageUrl: string, force = false) => {
      const cleanUrl = imageUrl.trim();
      if (!cleanUrl) return;
      if (!force && dnaCacheRef.current.has(cleanUrl)) {
        return;
      }
      dnaAttemptedRef.current.add(cleanUrl);
      setAnalyzingDnaUrl(cleanUrl);
      setDnaErrorUrl((prev) => (prev === cleanUrl ? null : prev));
      try {
        const res = await api.analyzeReferenceDna(cleanUrl);
        if (res.dna) {
          dnaCacheRef.current.set(cleanUrl, res.dna);
          if (res.imageUrl && res.imageUrl !== cleanUrl) {
            dnaCacheRef.current.set(res.imageUrl, res.dna);
          }
          setDnaMap((prev) => ({
            ...prev,
            [cleanUrl]: res.dna!,
            ...(res.imageUrl ? { [res.imageUrl]: res.dna! } : {}),
          }));
          // 同步刷新本地 references 中的 dna 字段
          setReferences((prev) =>
            prev.map((item) =>
              item.imageUrl === cleanUrl || item.imageUrl === res.imageUrl
                ? { ...item, dna: res.dna! }
                : item
            )
          );
        } else {
          setDnaErrorUrl(cleanUrl);
        }
      } catch {
        setDnaErrorUrl(cleanUrl);
      } finally {
        setAnalyzingDnaUrl((cur) => (cur === cleanUrl ? null : cur));
      }
    },
    []
  );

  // 当选中参考图变化时，自动触发 0 消耗 DNA 分析（有缓存则跳过）并复位展开态
  useEffect(() => {
    setDnaExpanded(false);
    if (!activeRef?.imageUrl) return;
    const url = activeRef.imageUrl;
    if (dnaCacheRef.current.has(url) || dnaAttemptedRef.current.has(url)) return;
    void runDnaAnalysis(url, false);
  }, [activeRef?.imageUrl, runDnaAnalysis]);

  // 当前展示的 DNA：优先远端已解析 DNA，其次 Lookbook .md 零等待首屏提示
  const activeRemoteDna = activeRef ? dnaMap[activeRef.imageUrl] || null : null;
  const activeInstantLookbookDna = useMemo(
    () => (matchedLookbookItem ? buildFallbackLookbookDna(matchedLookbookItem) : null),
    [matchedLookbookItem]
  );
  const displayedDna = activeRemoteDna || activeInstantLookbookDna;
  const isAnalyzingActive = Boolean(activeRef && analyzingDnaUrl === activeRef.imageUrl);
  const isShowingLookbookHintOnly = Boolean(!activeRemoteDna && activeInstantLookbookDna);

  // 切换收藏（收藏 / 取消收藏）
  const handleToggleFavoriteActive = async () => {
    if (!activeRef || savingCollection) return;
    setSavingCollection(true);
    try {
      if (savedReferenceMatch) {
        await api.deletePhotoReference(savedReferenceMatch.id);
        setReferences((prev) => prev.filter((r) => r.id !== savedReferenceMatch.id));
        onNotify('已从我的灵感夹移除');
      } else {
        const res = await api.savePhotoReference({
          title: activeRef.title || '实拍参考图',
          imageUrl: activeRef.imageUrl,
          sourceType: activeRef.sourceType,
          sourceUrl: activeRef.sourceUrl,
          sourceCredit: activeRef.sourceCredit,
          category: activeRef.category,
          tags: activeRef.tags,
          dna: activeRemoteDna || undefined,
        });
        setReferences((prev) => [
          res.reference,
          ...prev.filter((r) => r.id !== res.reference.id),
        ]);
        // 若 dataUrl 被服务端落盘为本地 /media/，同步更新已选参考图的 URL 避免重复上传
        if (res.reference.imageUrl && res.reference.imageUrl !== activeRef.imageUrl) {
          if (activeRemoteDna) {
            dnaCacheRef.current.set(res.reference.imageUrl, activeRemoteDna);
            setDnaMap((prev) => ({ ...prev, [res.reference.imageUrl]: activeRemoteDna }));
          }
          onSelectRef({
            ...activeRef,
            imageUrl: res.reference.imageUrl,
          });
        }
        onNotify('已收藏到「我的灵感夹」');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '更新灵感夹失败');
    } finally {
      setSavingCollection(false);
    }
  };

  // 从卡片快捷收藏 Lookbook 项
  const handleSaveLookbookCard = async (
    e: React.MouseEvent,
    item: PhotoLookbookItemPublic
  ) => {
    e.stopPropagation();
    const existing = references.find((r) => r.imageUrl === item.imageUrl);
    try {
      if (existing) {
        await api.deletePhotoReference(existing.id);
        setReferences((prev) => prev.filter((r) => r.id !== existing.id));
        onNotify(`已从灵感夹移除「${item.title}」`);
      } else {
        const res = await api.savePhotoReference({
          title: item.title,
          imageUrl: item.imageUrl,
          sourceType: 'lookbook',
          sourceCredit: item.sourceCredit,
          category: item.category,
          tags: item.vibeTags,
          dna: dnaCacheRef.current.get(item.imageUrl),
        });
        setReferences((prev) => [
          res.reference,
          ...prev.filter((r) => r.id !== res.reference.id),
        ]);
        onNotify(`已收藏「${item.title}」到我的灵感夹`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作失败');
    }
  };

  // 删除我的灵感夹中的项
  const handleDeleteCollectionItem = async (
    e: React.MouseEvent,
    refItem: PhotoReferenceItem
  ) => {
    e.stopPropagation();
    if (deletingRefId) return;
    setDeletingRefId(refItem.id);
    try {
      await api.deletePhotoReference(refItem.id);
      setReferences((prev) => prev.filter((r) => r.id !== refItem.id));
      onNotify(`已删除收藏「${refItem.title}」`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '删除收藏失败');
    } finally {
      setDeletingRefId(null);
    }
  };

  // 贴图片网址采入
  const handleImportUrl = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const raw = urlInput.trim();
    if (!raw) {
      setUrlImportError('请粘贴完整的 http(s):// 图片链接');
      return;
    }
    if (!/^https?:\/\//i.test(raw)) {
      setUrlImportError('链接须以 http:// 或 https:// 开头');
      return;
    }
    setImportingUrl(true);
    setUrlImportError(null);
    try {
      const res = await api.importReferenceFromUrl({
        url: raw,
        saveToCollection: urlAutoSave,
        sourceType: 'url',
      });
      if (res.reference) {
        setReferences((prev) => [
          res.reference!,
          ...prev.filter((r) => r.id !== res.reference!.id),
        ]);
      }
      onSelectRef({
        imageUrl: res.imageUrl,
        title: res.reference?.title || '网址采集实拍图',
        sourceType: 'url',
        sourceUrl: res.sourceUrl,
      });
      setUrlInput('');
      setUrlImportOpen(false);
      onNotify(
        res.reference
          ? '已采集网络实拍图并收入「我的灵感夹」'
          : '已采集网络实拍图，正在拆解摄影基因…'
      );
    } catch (err) {
      setUrlImportError(
        err instanceof Error
          ? err.message
          : '无法抓取该图片链接，请确认地址是可公开访问的 JPG/PNG/WebP 图片'
      );
    } finally {
      setImportingUrl(false);
    }
  };

  // 全网搜实拍
  const runWebSearch = useCallback(
    async (queryStr: string) => {
      const q = queryStr.trim();
      if (!q || webSearching) return;
      setWebSearching(true);
      setWebSearchedOnce(true);
      try {
        const res = await api.searchWebLookbook(q, 12);
        setWebItems(res.items || []);
        setWebSource(res.source);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : '全网实拍搜索失败，请稍后重试');
      } finally {
        setWebSearching(false);
      }
    },
    [webSearching, onNotify]
  );

  const handleOpenWebSearchTab = () => {
    setActiveCategory('web');
    setUrlImportOpen(false);
    setTimeout(() => {
      webInputRef.current?.focus();
    }, 40);
    if (!webSearchedOnce && webItems.length === 0) {
      const defaultQ = '咖啡馆';
      setWebQuery(defaultQ);
      void runWebSearch(defaultQ);
    }
  };

  // 选中全网实拍图（远程 Wikimedia 图先走后端安全采集落盘，本地回退图直接选）
  const handlePickWebItem = async (
    item: WebLookbookPhotoItem,
    saveToCollection: boolean,
    selectForShoot: boolean
  ) => {
    if (webImportingId) return;
    const isRemote = /^https?:\/\//i.test(item.imageUrl);
    if (!isRemote) {
      const lbMatch = lookbookItems.find((lb) => lb.imageUrl === item.imageUrl);
      if (saveToCollection) {
        try {
          const saved = await api.savePhotoReference({
            title: item.title,
            imageUrl: item.imageUrl,
            sourceType: lbMatch ? 'lookbook' : 'web',
            sourceCredit: item.sourceCredit,
            category: item.category,
          });
          setReferences((prev) => [
            saved.reference,
            ...prev.filter((r) => r.id !== saved.reference.id),
          ]);
          onNotify(`已收藏「${item.title}」到我的灵感夹`);
        } catch (err) {
          onNotify(err instanceof Error ? err.message : '收藏失败');
        }
      }
      if (selectForShoot) {
        onSelectRef(
          {
            imageUrl: item.imageUrl,
            title: item.title,
            sourceType: lbMatch ? 'lookbook' : 'web',
            sourceCredit: item.sourceCredit,
            category: item.category,
            lookbookItem: lbMatch,
          },
          { defaultFusionMode: item.defaultFusionMode || lbMatch?.defaultFusionMode }
        );
      }
      return;
    }

    setWebImportingId(item.id);
    try {
      const imported = await api.importReferenceFromUrl({
        url: item.sourceUrl || item.imageUrl,
        title: item.title,
        saveToCollection,
        sourceType: 'web',
        sourceCredit: item.sourceCredit,
        category: item.category,
      });
      if (imported.reference) {
        setReferences((prev) => [
          imported.reference!,
          ...prev.filter((r) => r.id !== imported.reference!.id),
        ]);
      }
      if (selectForShoot) {
        onSelectRef({
          imageUrl: imported.imageUrl,
          title: item.title,
          sourceType: 'web',
          sourceUrl: imported.sourceUrl,
          sourceCredit: item.sourceCredit,
        });
        onNotify(`已载入全网实拍「${item.title}」为仿拍参考图`);
      } else if (saveToCollection) {
        onNotify(`已将「${item.title}」采集并收藏进我的灵感夹`);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '采集该网络实拍图失败，请换一张重试');
    } finally {
      setWebImportingId(null);
    }
  };

  // 文件上传 & 拖拽
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onUploadFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type.startsWith('image/')) {
      onUploadFile(file);
    }
  };

  // 过滤 Lookbook
  const filteredLookbook = useMemo(() => {
    if (activeCategory === 'all') return lookbookItems;
    if (activeCategory === 'web' || activeCategory === 'collection') return [];
    return lookbookItems.filter((item) => item.category === activeCategory);
  }, [lookbookItems, activeCategory]);

  // 「试试手气」零阻力随机挑中一张不同实拍 Lookbook 卡，平滑滚动并触发 0 消耗摄影基因拆解
  const handleLuckyPick = () => {
    if (disabled || loadingLookbook || lookbookItems.length === 0) return;
    const useCurrentPool =
      activeCategory !== 'web' &&
      activeCategory !== 'collection' &&
      filteredLookbook.length > 0;
    const basePool = useCurrentPool ? filteredLookbook : lookbookItems;
    const candidates =
      basePool.length > 1 && activeRef
        ? basePool.filter((item) => item.imageUrl !== activeRef.imageUrl)
        : basePool;
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    if (!picked) return;

    if (!useCurrentPool) {
      setActiveCategory('all');
    }
    onSelectRef(
      {
        imageUrl: picked.imageUrl,
        title: picked.title,
        sourceType: 'lookbook',
        sourceCredit: picked.sourceCredit,
        category: picked.category,
        tags: picked.vibeTags,
        lookbookItem: picked,
      },
      { defaultFusionMode: picked.defaultFusionMode }
    );
    onNotify(`已为你挑中「${picked.title}」实拍氛围，正在 0 消耗拆解摄影基因`);

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (spotlightRef.current && typeof spotlightRef.current.scrollIntoView === 'function') {
          spotlightRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else {
          const el = lookbookCardRefs.current[picked.id];
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        }
      });
    });
  };

  const savedUrlSet = useMemo(() => {
    const s = new Set<string>();
    for (const r of references) {
      s.add(r.imageUrl);
      if (r.sourceUrl) s.add(r.sourceUrl);
    }
    return s;
  }, [references]);

  const renderRiskBadge = (dna: PhotoReferenceDna | null) => {
    const risk = dna?.sourceRealismRisk;
    if (risk === 'ai_or_heavy_filter') {
      return (
        <span
          className="lb-risk-badge warn"
          title={dna?.sourceRiskNote || '检测到重度磨皮或 AI 合成痕迹，建议换真实实拍图以获得更好效果'}
        >
          原图偏AI感，建议换实拍图
        </span>
      );
    }
    if (risk === 'polished') {
      return (
        <span
          className="lb-risk-badge polished"
          title={dna?.sourceRiskNote || '实拍底子不错，略带商业后期调色或精修'}
        >
          轻度精修
        </span>
      );
    }
    if (risk === 'real_candid') {
      return (
        <span className="lb-risk-badge real" title="自然真拍质感，非常适合做去 AI 感融图参考">
          真拍直出 ✓
        </span>
      );
    }
    return null;
  };

  return (
    <div
      className={`lb-panel ${dragOver ? 'drag-over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={handleDrop}
      data-testid="lookbook-panel"
    >
      {/* 顶部紧凑采集条 */}
      <div className="lb-capture-bar">
        <label
          className="lb-capture-btn"
          title="上传本地实拍图，或在任意位置按 ⌘V 直接粘贴截图、拖拽图片到此"
        >
          <IconUpload size={13} />
          <span>上传 / ⌘V 贴图</span>
          <input
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            disabled={disabled}
            onChange={handleFileChange}
          />
        </label>

        <button
          type="button"
          className={`lb-capture-btn ${urlImportOpen ? 'active' : ''}`}
          disabled={disabled}
          onClick={() => {
            setUrlImportOpen((v) => !v);
            setUrlImportError(null);
          }}
        >
          <IconLink size={13} />
          <span>贴图片网址</span>
        </button>

        <button
          type="button"
          className={`lb-capture-btn ${activeCategory === 'web' ? 'active' : ''}`}
          disabled={disabled}
          onClick={handleOpenWebSearchTab}
        >
          <IconGlobe size={13} />
          <span>全网搜实拍</span>
        </button>
      </div>

      {/* 展开的：贴图片网址采入条 */}
      {urlImportOpen && (
        <form className="lb-url-import-box" onSubmit={(e) => void handleImportUrl(e)}>
          <div className="lb-url-input-row">
            <input
              type="url"
              className="studio-input lb-url-input"
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                if (urlImportError) setUrlImportError(null);
              }}
              placeholder="粘贴任意 https://... 图片链接"
              disabled={importingUrl}
              autoFocus
            />
            <button
              type="submit"
              className="btn-flat primary lb-url-submit"
              disabled={importingUrl || !urlInput.trim()}
            >
              {importingUrl ? '采入中…' : '采入'}
            </button>
          </div>
          <div className="lb-url-foot">
            <label className="lb-url-check">
              <input
                type="checkbox"
                checked={urlAutoSave}
                onChange={(e) => setUrlAutoSave(e.target.checked)}
              />
              <span>自动收藏进我的灵感夹</span>
            </label>
            <button
              type="button"
              className="wizard-link-btn"
              onClick={() => {
                setUrlImportOpen(false);
                setUrlImportError(null);
              }}
            >
              收起
            </button>
          </div>
          {urlImportError && <div className="lb-inline-error">{urlImportError}</div>}
        </form>
      )}

      {/* 已选参考图 + 0 消耗摄影基因 DNA 预览卡（Active Reference Spotlight） */}
      {activeRef && (
        <div ref={spotlightRef} className="lb-spotlight" data-testid="lookbook-spotlight">
          <div className="lb-spotlight-top">
            <div className="lb-spotlight-thumb-wrap">
              <img
                src={activeRef.imageUrl}
                alt={activeRef.title || '已选实拍参考图'}
                className="lb-spotlight-thumb"
              />
            </div>

            <div className="lb-spotlight-info">
              <div className="lb-spotlight-head">
                <div className="lb-spotlight-titles">
                  <span className="lb-spotlight-title" title={activeRef.title}>
                    {activeRef.title || '已选实拍参考图'}
                  </span>
                  {activeRef.sourceCredit && (
                    <span className="lb-spotlight-credit">{activeRef.sourceCredit}</span>
                  )}
                </div>
                <div className="lb-spotlight-actions">
                  <button
                    type="button"
                    className={`lb-icon-chip ${savedReferenceMatch ? 'starred' : ''}`}
                    title={savedReferenceMatch ? '已收藏到我的灵感夹（点击取消）' : '收藏到我的灵感夹'}
                    disabled={savingCollection}
                    onClick={() => void handleToggleFavoriteActive()}
                  >
                    {savedReferenceMatch ? '★ 已收藏' : '☆ 收藏'}
                  </button>
                  <button
                    type="button"
                    className="lb-icon-close"
                    title="移除当前参考图"
                    disabled={disabled}
                    onClick={onClearRef}
                  >
                    <IconClose size={12} />
                  </button>
                </div>
              </div>

              {/* 融合模式切换胶囊 */}
              <div className="lb-fusion-row">
                <button
                  type="button"
                  className={`lb-fusion-pill ${fusionMode === 'original' ? 'active' : ''}`}
                  disabled={disabled}
                  title="借参考图真实光线与质感，换穿搭微调构图，原创度更高更安全"
                  onClick={() => onFusionModeChange('original')}
                >
                  <span>原创重构</span>
                  <span className="lb-fusion-hint">推荐·借光换穿搭</span>
                </button>
                <button
                  type="button"
                  className={`lb-fusion-pill ${fusionMode === 'close_vibe' ? 'active' : ''}`}
                  disabled={disabled}
                  title="保留更贴近原图的机位、空间节奏与光影氛围，替换数字人出镜"
                  onClick={() => onFusionModeChange('close_vibe')}
                >
                  <span>贴近氛围</span>
                  <span className="lb-fusion-hint">高还原机位</span>
                </button>
              </div>
            </div>
          </div>

          {/* 0 消耗摄影基因 DNA */}
          <div className="lb-dna-box">
            <div className="lb-dna-head">
              <span className="lb-dna-label">
                <IconSparkles size={11} />
                0 消耗摄影基因 DNA
                {isAnalyzingActive && (
                  <span className="lb-dna-status">
                    {isShowingLookbookHintOnly ? ' · 深度补全中…' : ' · 正在拆解光影与镜头…'}
                  </span>
                )}
              </span>
              <div className="lb-dna-head-right">
                {renderRiskBadge(displayedDna)}
                {displayedDna && (
                  <button
                    type="button"
                    className="lb-dna-expand-btn"
                    onClick={() => setDnaExpanded((v) => !v)}
                  >
                    {dnaExpanded ? '收起' : '展开全文'}
                  </button>
                )}
                <button
                  type="button"
                  className="lb-dna-refresh"
                  title="重新解析参考图摄影基因（0 消耗）"
                  disabled={isAnalyzingActive}
                  onClick={() => void runDnaAnalysis(activeRef.imageUrl, true)}
                >
                  <IconRefresh size={11} />
                </button>
              </div>
            </div>

            {isAnalyzingActive && !displayedDna ? (
              <div className="lb-dna-grid">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="lb-dna-cell lb-dna-skeleton">
                    <span className="lb-skel-line short" />
                    <span className="lb-skel-line" />
                  </div>
                ))}
              </div>
            ) : displayedDna ? (
              <>
                <div className="lb-dna-grid">
                  {(
                    [
                      { key: '光线色温', val: displayedDna.lightingAndColor },
                      { key: '镜头质感', val: displayedDna.cameraAndLens },
                      { key: '场景空气感', val: displayedDna.environmentTexture },
                      { key: '情绪姿态', val: displayedDna.poseAndMood },
                    ] as const
                  ).map((item) => (
                    <div
                      key={item.key}
                      className={`lb-dna-cell clickable ${dnaExpanded ? 'expanded' : ''}`}
                      title={`${item.key}：${item.val}`}
                      role="button"
                      tabIndex={0}
                      onClick={() => setDnaExpanded((v) => !v)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setDnaExpanded((v) => !v);
                        }
                      }}
                    >
                      <span className="lb-dna-key">{item.key}</span>
                      <span className="lb-dna-val">{item.val}</span>
                    </div>
                  ))}
                </div>
                {displayedDna.sourceRealismRisk === 'ai_or_heavy_filter' &&
                  displayedDna.sourceRiskNote && (
                    <div className="lb-dna-risk-note">{displayedDna.sourceRiskNote}</div>
                  )}
              </>
            ) : (
              <div className="lb-dna-empty">
                <span>
                  {dnaErrorUrl === activeRef.imageUrl
                    ? '暂未完成远端视觉拆解（不影响直接仿拍，生图时仍会读取原图氛围）'
                    : '点击右侧刷新图标可 0 消耗拆解这张图的 4 维摄影基因'}
                </span>
                <button
                  type="button"
                  className="wizard-link-btn"
                  onClick={() => void runDnaAnalysis(activeRef.imageUrl, true)}
                >
                  重新解析
                </button>
              </div>
            )}
          </div>

          {/* 紧凑一行：一句仿拍微调（可选） */}
          <div className="lb-tweak-row">
            <input
              type="text"
              className="studio-input lb-tweak-input"
              value={tweakNote}
              maxLength={240}
              disabled={disabled}
              onChange={(e) => onTweakNoteChange(e.target.value)}
              placeholder="一句微调（可选）：如换风衣拿咖啡"
            />
            {tweakNote.trim() && (
              <button
                type="button"
                className="lb-tweak-clear"
                title="清空微调"
                onClick={() => onTweakNoteChange('')}
              >
                <IconClose size={11} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 可选：在灵感仿拍 Tab 内展示并编辑「先看拆解分镜 (0耗)」结果 */}
      {previewShots.length > 0 && (
        <div className="lb-preview-shots-card">
          <div className="ps-card-head">
            <span className="ps-card-title">
              已拆解 {previewShots.length} 镜仿拍分镜（可直接修改）
            </span>
            <button
              type="button"
              className="wizard-link-btn"
              onClick={onClearPreviewShots}
            >
              清空重拆
            </button>
          </div>
          {previewSummary && (
            <div className="ip-muted-note" style={{ lineHeight: 1.45, fontSize: 11.5 }}>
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
                    placeholder="镜头标题"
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
                    placeholder="景别"
                  />
                  {previewShots.length > 1 && (
                    <button
                      type="button"
                      className="ps-shot-rm"
                      title="删除此镜"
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
                  placeholder="画面背景、机位与环境细节"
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
                  placeholder="动作与表情"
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
                      id: `shot-lb-add-${Date.now()}`,
                      shotTitle: `仿拍新视角 ${previewShots.length + 1}`,
                      shotType: '中近景抓拍',
                      sceneDetail:
                        tweakNote.trim() ||
                        matchedLookbookItem?.sampleIdea ||
                        '延续参考图光影氛围，切换新角度与空间景深',
                      poseAndMood: '自然松弛微表情，不刻意摆拍',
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

      {/* 分类筛选胶囊条 + 零阻力「试试手气」按钮 */}
      <div className="lb-cat-bar">
        <div className="lb-cat-strip" role="tablist" aria-label="灵感图墙分类">
          {LOOKBOOK_CATEGORIES.map((cat) => {
            const isCollection = cat.id === 'collection';
            const active = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`lb-cat-pill ${active ? 'active' : ''}`}
                onClick={() => {
                  if (cat.id === 'web') {
                    handleOpenWebSearchTab();
                  } else {
                    setActiveCategory(cat.id);
                  }
                }}
              >
                {isCollection ? `${cat.label} (${references.length})` : cat.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="lb-lucky-btn"
          data-testid="lookbook-lucky-btn"
          disabled={disabled || loadingLookbook || lookbookItems.length === 0}
          title="随机抽一张实拍氛围参考图，零阻力开启灵感仿拍"
          onClick={handleLuckyPick}
        >
          <IconDice size={12} />
          <span>试试手气</span>
        </button>
      </div>

      {/* 视图 A：全网搜实拍 */}
      {activeCategory === 'web' ? (
        <div className="lb-web-search">
          <form
            className="lb-web-search-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void runWebSearch(webQuery);
            }}
          >
            <div className="lb-web-input-wrap">
              <IconSearch size={13} className="lb-web-input-icon" />
              <input
                ref={webInputRef}
                type="text"
                className="studio-input lb-web-input"
                value={webQuery}
                onChange={(e) => setWebQuery(e.target.value)}
                placeholder="搜真实摄影氛围：咖啡馆 / 东京街拍 / 海边日落 / 秋日穿搭"
                disabled={webSearching}
              />
            </div>
            <button
              type="submit"
              className="btn-flat primary lb-web-submit"
              disabled={webSearching || !webQuery.trim()}
            >
              {webSearching ? '搜索中…' : '搜图'}
            </button>
          </form>

          <div className="lb-web-hot-chips">
            {WEB_SEARCH_HOT_KEYWORDS.map((kw) => (
              <button
                key={kw}
                type="button"
                className={`ps-hint-chip ${webQuery === kw ? 'active' : ''}`}
                disabled={webSearching}
                onClick={() => {
                  setWebQuery(kw);
                  void runWebSearch(kw);
                }}
              >
                {kw}
              </button>
            ))}
          </div>

          {webSource === 'local_fallback' && webItems.length > 0 && (
            <div className="lb-web-note">
              外网图库暂不可达，已为你匹配本地精选 CC0 实拍灵感图
            </div>
          )}

          {webSearching ? (
            <div className="lb-grid">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="lb-card lb-card-skeleton" />
              ))}
            </div>
          ) : webItems.length === 0 ? (
            <div className="lb-empty-box">
              <div className="lb-empty-title">搜全网真实 CC0/CC 实拍灵感</div>
              <p className="lb-empty-desc">
                输入中文场景或氛围词（如「咖啡馆」「海边日落」「东京街拍」），即可找真拍照片一键仿拍或收藏。
              </p>
            </div>
          ) : (
            <div className="lb-grid">
              {webItems.map((item) => {
                const isSelected = Boolean(
                  activeRef &&
                    (activeRef.imageUrl === item.imageUrl ||
                      (activeRef.sourceUrl && activeRef.sourceUrl === item.sourceUrl))
                );
                const isSaved =
                  savedUrlSet.has(item.imageUrl) || savedUrlSet.has(item.sourceUrl);
                const isBusy = webImportingId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`lb-card ${isSelected ? 'selected' : ''} ${isBusy ? 'importing' : ''}`}
                    onClick={() => void handlePickWebItem(item, false, true)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        void handlePickWebItem(item, false, true);
                      }
                    }}
                  >
                    <img src={item.imageUrl} alt={item.title} loading="lazy" />
                    <div className="lb-card-scrim" />
                    {isSelected && (
                      <span className="lb-card-check" aria-label="已选为仿拍参考图">
                        <IconCheck size={11} />
                      </span>
                    )}
                    <button
                      type="button"
                      className={`lb-card-star ${isSaved ? 'starred' : ''}`}
                      title={isSaved ? '已收藏在灵感夹' : '收藏到我的灵感夹'}
                      disabled={isBusy}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handlePickWebItem(item, true, false);
                      }}
                    >
                      {isSaved ? '★' : '☆'}
                    </button>
                    <div className="lb-card-hover-cta">
                      {isBusy ? '采入中…' : isSelected ? '已选仿拍' : '选为仿拍'}
                    </div>
                    <div className="lb-card-overlay">
                      <div className="lb-card-title">{item.title}</div>
                      <div className="lb-card-tags">
                        <span className="lb-card-tag">
                          {item.source === 'wikimedia' ? '全网实拍' : '精选实拍'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : activeCategory === 'collection' ? (
        /* 视图 B：我的灵感夹 */
        loadingRefs ? (
          <div className="lb-grid">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="lb-card lb-card-skeleton" />
            ))}
          </div>
        ) : references.length === 0 ? (
          <div className="lb-empty-box">
            <div className="lb-empty-title">我的灵感夹还是空的</div>
            <p className="lb-empty-desc">
              粘贴小红书/抖音截图 ⌘V 或导入网址，收藏你喜欢的实拍氛围；也可以在精选图墙点击卡片右上角 ☆ 快速收藏。
            </p>
            <div className="lb-empty-actions">
              <label className="btn-flat" style={{ cursor: 'pointer', height: 30, fontSize: 12 }}>
                <IconUpload size={12} /> 上传本地实拍图
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={handleFileChange}
                />
              </label>
              <button
                type="button"
                className="btn-flat"
                style={{ height: 30, fontSize: 12 }}
                onClick={() => setUrlImportOpen(true)}
              >
                <IconLink size={12} /> 贴图片网址
              </button>
            </div>
          </div>
        ) : (
          <div className="lb-grid">
            {references.map((refItem) => {
              const isSelected = activeRef?.imageUrl === refItem.imageUrl;
              const isDeleting = deletingRefId === refItem.id;
              return (
                <div
                  key={refItem.id}
                  className={`lb-card ${isSelected ? 'selected' : ''}`}
                  onClick={() =>
                    onSelectRef({
                      imageUrl: refItem.imageUrl,
                      title: refItem.title,
                      sourceType: refItem.sourceType,
                      sourceUrl: refItem.sourceUrl,
                      sourceCredit: refItem.sourceCredit,
                      category: refItem.category,
                      tags: refItem.tags,
                      lookbookItem: lookbookItems.find((lb) => lb.imageUrl === refItem.imageUrl),
                    })
                  }
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectRef({
                        imageUrl: refItem.imageUrl,
                        title: refItem.title,
                        sourceType: refItem.sourceType,
                        sourceUrl: refItem.sourceUrl,
                        sourceCredit: refItem.sourceCredit,
                        category: refItem.category,
                        tags: refItem.tags,
                        lookbookItem: lookbookItems.find((lb) => lb.imageUrl === refItem.imageUrl),
                      });
                    }
                  }}
                >
                  <img src={refItem.imageUrl} alt={refItem.title} loading="lazy" />
                  <div className="lb-card-scrim" />
                  {isSelected && (
                    <span className="lb-card-check" aria-label="已选为仿拍参考图">
                      <IconCheck size={11} />
                    </span>
                  )}
                  <button
                    type="button"
                    className="lb-card-del"
                    title="从我的灵感夹删除"
                    disabled={isDeleting}
                    onClick={(e) => void handleDeleteCollectionItem(e, refItem)}
                  >
                    <IconTrash size={11} />
                  </button>
                  <div className="lb-card-hover-cta">
                    {isSelected ? '已选仿拍' : '选为仿拍'}
                  </div>
                  <div className="lb-card-overlay">
                    <div className="lb-card-title">{refItem.title}</div>
                    {refItem.tags && refItem.tags.length > 0 && (
                      <div className="lb-card-tags">
                        {refItem.tags.slice(0, 2).map((tag) => (
                          <span key={tag} className="lb-card-tag">
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : /* 视图 C：精选实拍图墙（双列杂志感） */
      loadingLookbook ? (
        <div className="lb-grid">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="lb-card lb-card-skeleton" />
          ))}
        </div>
      ) : filteredLookbook.length === 0 ? (
        <div className="lb-empty-box">
          <div className="lb-empty-title">该分类暂无灵感图</div>
          <p className="lb-empty-desc">
            可切换其他分类、点击「全网搜实拍」，或直接 ⌘V 粘贴你的实拍参考图。
          </p>
        </div>
      ) : (
        <div className="lb-grid">
          {filteredLookbook.map((item) => {
            const isSelected = activeRef?.imageUrl === item.imageUrl;
            const isSaved = savedUrlSet.has(item.imageUrl);
            const handlePick = () => {
              onSelectRef(
                {
                  imageUrl: item.imageUrl,
                  title: item.title,
                  sourceType: 'lookbook',
                  sourceCredit: item.sourceCredit,
                  category: item.category,
                  tags: item.vibeTags,
                  lookbookItem: item,
                },
                { defaultFusionMode: item.defaultFusionMode }
              );
            };
            return (
              <div
                key={item.id}
                ref={(el) => {
                  lookbookCardRefs.current[item.id] = el;
                }}
                className={`lb-card ${isSelected ? 'selected' : ''}`}
                onClick={handlePick}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handlePick();
                  }
                }}
              >
                <img src={item.imageUrl} alt={item.title} loading="lazy" />
                <div className="lb-card-scrim" />
                {isSelected ? (
                  <span className="lb-card-check" aria-label="已选为仿拍参考图">
                    <IconCheck size={11} />
                  </span>
                ) : (
                  <button
                    type="button"
                    className={`lb-card-star ${isSaved ? 'starred' : ''}`}
                    title={isSaved ? '已收藏到我的灵感夹' : '收藏到我的灵感夹'}
                    onClick={(e) => void handleSaveLookbookCard(e, item)}
                  >
                    {isSaved ? '★' : '☆'}
                  </button>
                )}
                <div className="lb-card-hover-cta">
                  {isSelected ? '已选仿拍' : '选为仿拍'}
                </div>
                <div className="lb-card-overlay">
                  <div className="lb-card-title">{item.title}</div>
                  {item.vibeTags.length > 0 && (
                    <div className="lb-card-tags">
                      {item.vibeTags.slice(0, 2).map((tag) => (
                        <span key={tag} className="lb-card-tag">
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
