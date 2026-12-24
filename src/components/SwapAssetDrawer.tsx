import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useI18n } from '../i18n/index.js';
import type {
  CharacterRefinePart,
  PoseLibraryCatalogResponse,
  VaultCatalogItem,
  VaultCatalogResponse,
} from '../types.js';
import {
  IconAlert,
  IconClose,
  IconPlus,
  IconSearch,
  IconSparkles,
  IconTrash,
  IconUpload,
} from './Icons.js';

export type SwapToolMode = 'face' | 'blend' | 'head' | 'hair' | 'outfit' | 'pose';
export type FaceBlendRatio = 'balanced' | 'keep_more' | 'new_more';

interface SwapAssetDrawerProps {
  mode: SwapToolMode | null;
  blendRatio: FaceBlendRatio;
  onChangeBlendRatio: (ratio: FaceBlendRatio) => void;
  onClose: () => void;
  onApplyItem: (mode: SwapToolMode, item: VaultCatalogItem) => void;
  onUploadRef: (mode: SwapToolMode, dataUrl: string, fileName: string) => void;
  onNotify?: (msg: string) => void;
}

const MODE_TITLE_KEYS: Record<SwapToolMode, string> = {
  face: 'dock.face',
  blend: 'dock.blend',
  head: 'dock.head',
  hair: 'dock.hair',
  outfit: 'dock.outfit',
  pose: 'dock.pose',
};

const MODE_ACTION_KEYS: Record<SwapToolMode, string> = {
  face: 'drawer.actionFace',
  blend: 'drawer.actionBlend',
  head: 'drawer.actionHead',
  hair: 'drawer.actionHair',
  outfit: 'drawer.actionOutfit',
  pose: 'drawer.actionPose',
};

const OUTFIT_SUBS = ['', '女装', '男装', '礼服', '新中式', '职场西装', '街头潮流'];
const HAIR_SUBS = ['', '女长发', '女短发/盘发', '男发型', '古风/编发'];
const FACE_SUBS = ['', '东亚女', '东亚男', '欧美女', '欧美男', '熟龄'];

const BLEND_RATIOS: Array<{ id: FaceBlendRatio; key: string }> = [
  { id: 'balanced', key: 'drawer.ratioBalanced' },
  { id: 'keep_more', key: 'drawer.ratioKeep' },
  { id: 'new_more', key: 'drawer.ratioNew' },
];

export const SwapAssetDrawer: React.FC<SwapAssetDrawerProps> = ({
  mode,
  blendRatio,
  onChangeBlendRatio,
  onClose,
  onApplyItem,
  onUploadRef,
  onNotify,
}) => {
  const { t, formatCategory } = useI18n();
  const [scope, setScope] = useState<'community' | 'mine'>('community');
  const [query, setQuery] = useState('');
  const [subCategory, setSubCategory] = useState('');
  const [limit, setLimit] = useState(60);
  const [data, setData] = useState<VaultCatalogResponse | null>(null);
  const [poseCatalog, setPoseCatalog] = useState<PoseLibraryCatalogResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // 上传到“我的素材 / 社区分享”弹窗状态
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadVis, setUploadVis] = useState<'private' | 'public'>('private');
  const [uploadDataUrl, setUploadDataUrl] = useState('');
  const [uploadAgreed, setUploadAgreed] = useState(true);
  const [uploading, setUploading] = useState(false);

  // 版权反馈 / 申诉下架弹窗状态
  const [reportTarget, setReportTarget] = useState<VaultCatalogItem | null>(null);
  const [reportContact, setReportContact] = useState('');
  const [reportReason, setReportReason] = useState('');
  const [reporting, setReporting] = useState(false);

  // 版权合规声明弹窗
  const [noticeOpen, setNoticeOpen] = useState(false);

  useEffect(() => {
    setQuery('');
    setSubCategory('');
    setLimit(60);
  }, [mode, scope]);

  const apiPart: CharacterRefinePart =
    mode === 'head' || mode === 'blend' || !mode ? 'face' : mode;

  // 姿势库模式一次性拉取 scope=persona 全量并由客户端即时零延迟筛选
  useEffect(() => {
    if (mode !== 'pose') return;
    let cancelled = false;
    setLoading(true);
    void api
      .listPoses({ scope: 'persona' })
      .then((poseRes) => {
        if (!cancelled) setPoseCatalog(poseRes);
      })
      .catch(() => {
        if (!cancelled) setPoseCatalog({ items: [], categories: [], total: 0 });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const fetchItems = useCallback(async () => {
    if (!mode || mode === 'pose') return;
    setLoading(true);
    try {
      const res = await api.getVaultCatalog({
        part: apiPart,
        scope,
        subCategory: scope === 'community' && subCategory ? subCategory : undefined,
        q: query.trim() || undefined,
        limit,
      });
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [mode, apiPart, scope, subCategory, query, limit]);

  useEffect(() => {
    if (!mode || mode === 'pose') return;
    const t = setTimeout(() => {
      void fetchItems();
    }, 80);
    return () => clearTimeout(t);
  }, [mode, fetchItems]);

  const poseMappedData = useMemo<VaultCatalogResponse | null>(() => {
    if (mode !== 'pose' || !poseCatalog) return null;
    const q = query.trim().toLowerCase();
    const filtered = poseCatalog.items.filter((p) => {
      if (subCategory && p.category !== subCategory) return false;
      if (q) {
        const hay = [p.title, p.categoryLabel, p.description, ...p.tags].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const mappedItems: VaultCatalogItem[] = filtered.map((p) => ({
      id: p.id,
      part: 'pose',
      title: p.title,
      categoryLabel: p.categoryLabel,
      tags: p.tags,
      thumbUrl: p.imageUrl,
      fullImageUrl: p.imageUrl,
      source: 'yolioku',
      originBadge: '用户分享',
      uploaderName: 'Musea 姿势库',
      visibility: 'public',
      isOwner: false,
    }));
    return {
      items: mappedItems,
      totalMatched: mappedItems.length,
      totalLibraryCount: poseCatalog.total,
      counts: {
        all: poseCatalog.total,
        face: 0,
        hair: 0,
        eyes: 0,
        outfit: 0,
      },
      subCategories: poseCatalog.categories.map((c) => ({ label: c.id, count: c.count })),
    };
  }, [mode, poseCatalog, subCategory, query]);

  const activeData = mode === 'pose' ? poseMappedData : data;

  if (!mode) return null;

  const readFileAndEmit = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      onUploadRef(mode, String(reader.result || ''), file.name || '粘贴参考图.png');
    };
    reader.readAsDataURL(file);
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    readFileAndEmit(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) readFileAndEmit(file);
  };

  const handleUploadPickFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      setUploadDataUrl(String(reader.result || ''));
      if (!uploadTitle.trim()) {
        setUploadTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 18));
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSubmitCommunityUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadDataUrl || !uploadAgreed || uploading) return;
    setUploading(true);
    try {
      const defaultCat =
        apiPart === 'face'
          ? '东亚女'
          : apiPart === 'hair'
            ? '女长发'
            : '女装';
      const modeLabel = t(MODE_TITLE_KEYS[mode]);
      await api.uploadCommunityAsset({
        part: apiPart,
        title: uploadTitle.trim() || `${modeLabel}`,
        categoryLabel: subCategory || defaultCat,
        visibility: uploadVis,
        dataUrl: uploadDataUrl,
        agreedCopyright: uploadAgreed,
      });
      setUploadOpen(false);
      setUploadDataUrl('');
      setUploadTitle('');
      onNotify?.(uploadVis === 'public' ? t('upload.donePublic') : t('upload.donePrivate'));
      void fetchItems();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '上传失败');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget || !reportReason.trim() || reporting) return;
    setReporting(true);
    try {
      const res = await api.reportCopyright({
        itemId: reportTarget.id,
        itemTitle: reportTarget.title,
        itemThumbUrl: reportTarget.thumbUrl || reportTarget.fullImageUrl,
        contact: reportContact.trim(),
        reason: reportReason.trim(),
      });
      setReportTarget(null);
      setReportReason('');
      setReportContact('');
      onNotify?.(res.message);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : '提交申诉失败');
    } finally {
      setReporting(false);
    }
  };

  const imageItems = (activeData?.items || []).filter((i) => i.thumbUrl || i.fullImageUrl);
  const textPresets =
    mode === 'blend' || mode === 'pose' || scope === 'mine'
      ? []
      : (activeData?.items || []).filter((i) => !i.thumbUrl && !i.fullImageUrl);

  const modeTitle = t(MODE_TITLE_KEYS[mode]);

  return (
    <>
      <aside
        className={`asset-drawer ${dragOver ? 'drag-active' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
      >
        <div className="drawer-head">
          <div className="drawer-title-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <h3 className="drawer-title">{modeTitle}</h3>
              {mode !== 'pose' && (
                <div className="drawer-scope-switch" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={scope === 'community'}
                    className={`drawer-scope-btn ${scope === 'community' ? 'active' : ''}`}
                    onClick={() => setScope('community')}
                  >
                    {t('drawer.scopeCommunity')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={scope === 'mine'}
                    className={`drawer-scope-btn ${scope === 'mine' ? 'active' : ''}`}
                    onClick={() => setScope('mine')}
                  >
                    {t('drawer.scopeMine')}
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              className="icon-pill-btn"
              onClick={onClose}
              title={t('drawer.close')}
            >
              <IconClose />
            </button>
          </div>

          {/* 快捷上传 / 拖拽 / ⌘V 粘贴参考图 + 存为个人素材 */}
          <div style={{ display: 'flex', gap: 6 }}>
            <label className="drawer-drop-strip" style={{ flex: 1 }}>
              <IconUpload size={13} />
              <span>
                {mode === 'blend'
                  ? t('drawer.dropBlend')
                  : t('drawer.dropMode', { mode: modeTitle })}
              </span>
              <input
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={handleFile}
              />
            </label>
            {mode !== 'pose' && (
              <button
                type="button"
                className="drawer-save-asset-btn"
                title={t('drawer.saveAssetTitle')}
                onClick={() => setUploadOpen(true)}
              >
                <IconPlus size={13} /> {t('drawer.saveAsset')}
              </button>
            )}
          </div>

          {mode === 'blend' && (
            <div className="drawer-subtabs">
              {BLEND_RATIOS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`drawer-pill ${blendRatio === r.id ? 'active' : ''}`}
                  onClick={() => onChangeBlendRatio(r.id)}
                >
                  {t(r.key)}
                </button>
              ))}
            </div>
          )}

          <div style={{ position: 'relative' }}>
            <input
              className="drawer-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                mode === 'pose'
                  ? '搜内置姿势：回眸、站姿、坐姿…'
                  : scope === 'mine'
                    ? t('drawer.searchMine')
                    : mode === 'blend'
                      ? t('drawer.searchBlend')
                      : t('drawer.searchMode', { mode: modeTitle })
              }
            />
            <span
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--ink-muted)',
                display: 'flex',
                pointerEvents: 'none',
              }}
            >
              <IconSearch />
            </span>
          </div>

          {mode === 'pose' ? (
            <div className="drawer-subtabs">
              <button
                type="button"
                className={`drawer-pill ${subCategory === '' ? 'active' : ''}`}
                onClick={() => setSubCategory('')}
              >
                全部 ({poseCatalog?.total ?? 0})
              </button>
              {(poseCatalog?.categories || []).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`drawer-pill ${subCategory === c.id ? 'active' : ''}`}
                  onClick={() => setSubCategory(c.id)}
                >
                  {c.label} ({c.count})
                </button>
              ))}
            </div>
          ) : (
            scope === 'community' && (
              <div className="drawer-subtabs">
                {Array.from(
                  new Set([
                    ...(mode === 'outfit' ? OUTFIT_SUBS : mode === 'hair' ? HAIR_SUBS : FACE_SUBS),
                    ...(data?.subCategories || []).map((s) => s.label),
                  ])
                ).map((s) => (
                  <button
                    key={s || 'all'}
                    type="button"
                    className={`drawer-pill ${subCategory === s ? 'active' : ''}`}
                    onClick={() => setSubCategory(s)}
                  >
                    {formatCategory(s)}
                  </button>
                ))}
              </div>
            )
          )}
        </div>

        <div className="drawer-grid-scroll">
          {loading && !activeData ? (
            <div style={{ padding: 36, textAlign: 'center', color: 'var(--ink-muted)' }}>
              {t('drawer.loading')}
            </div>
          ) : imageItems.length === 0 && textPresets.length === 0 ? (
            <div className="drawer-empty-state">
              <div style={{ fontSize: 13.5, fontWeight: 500, color: 'var(--ink-primary)' }}>
                {mode === 'pose'
                  ? '没有找到匹配的内置姿势'
                  : scope === 'mine'
                    ? t('drawer.emptyMineTitle')
                    : t('drawer.emptyCommunityTitle')}
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                {mode === 'pose'
                  ? '可清空搜索词、切换分类，或直接上传自定义姿势参考图'
                  : scope === 'mine'
                    ? t('drawer.emptyMineSub')
                    : t('drawer.emptyCommunitySub')}
              </div>
              {mode !== 'pose' && (
                <button
                  type="button"
                  className="btn-flat primary"
                  style={{ height: 32, fontSize: 12 }}
                  onClick={() => setUploadOpen(true)}
                >
                  <IconPlus size={12} /> {t('drawer.uploadMineBtn')}
                </button>
              )}
            </div>
          ) : (
            <>
              {imageItems.length > 0 && (
                <div className="pure-image-grid">
                  {imageItems.map((item) => (
                    <div
                      key={item.id}
                      className={`pure-tile ${mode === 'pose' ? 'is-pose-tile' : ''}`}
                      title={
                        mode === 'pose'
                          ? `${item.title} · ${item.categoryLabel}`
                          : `${item.title} · @${item.uploaderName || 'Creator'}`
                      }
                      onClick={() => onApplyItem(mode, item)}
                    >
                      <img
                        src={item.thumbUrl || item.fullImageUrl}
                        alt={item.title}
                        loading="lazy"
                      />

                      {mode === 'pose' ? (
                        <div className="pose-tile-caption">{item.title}</div>
                      ) : (
                        <div className="tile-ugc-top">
                          <span className="tile-ugc-author">
                            {item.originBadge === '我的上传'
                              ? item.visibility === 'private'
                                ? t('drawer.myPrivate')
                                : t('drawer.myShare')
                              : `@${item.uploaderName || 'Creator'}`}
                          </span>
                          {item.isOwner ? (
                            <button
                              type="button"
                              className="tile-ugc-flag"
                              title={t('drawer.deleteAsset')}
                              onClick={async (e) => {
                                e.stopPropagation();
                                await api.deleteCommunityAsset(item.id);
                                onNotify?.(t('upload.deleted'));
                                void fetchItems();
                              }}
                            >
                              <IconTrash size={11} />
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="tile-ugc-flag"
                              title={t('drawer.reportTip')}
                              onClick={(e) => {
                                e.stopPropagation();
                                setReportTarget(item);
                              }}
                            >
                              <IconAlert size={11} />
                            </button>
                          )}
                        </div>
                      )}

                      <div className="pure-tile-hover">
                        <span className="tile-apply-btn">
                          <IconSparkles size={12} /> {t(MODE_ACTION_KEYS[mode])}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {textPresets.length > 0 && (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr',
                    gap: 8,
                    marginTop: imageItems.length > 0 ? 12 : 0,
                  }}
                >
                  {textPresets.map((item) => (
                    <div
                      key={item.id}
                      className="preset-minimal-card"
                      onClick={() => onApplyItem(mode, item)}
                    >
                      <div style={{ fontSize: 13, fontWeight: 500 }}>
                        {item.title.replace(/（.*?）/g, '')}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {mode !== 'pose' && activeData && activeData.items.length < activeData.totalMatched && (
                <div style={{ textAlign: 'center', marginTop: 14 }}>
                  <button
                    type="button"
                    className="drawer-pill"
                    onClick={() => setLimit((prev) => prev + 60)}
                  >
                    {t('drawer.loadMore', {
                      shown: activeData.items.length,
                      total: activeData.totalMatched,
                    })}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {activeData && (
          <div className="drawer-footer-bar">
            {mode === 'pose' ? (
              <span>版权自有姿势库 · 共 {activeData.totalMatched} 个</span>
            ) : (
              <>
                <span>
                  {scope === 'mine'
                    ? t('drawer.footerMine', { count: activeData.totalMatched })
                    : t('drawer.footerCommunity', { count: activeData.totalMatched })}
                </span>
                <button
                  type="button"
                  className="drawer-legal-link"
                  onClick={() => setNoticeOpen(true)}
                >
                  {t('drawer.legalLink')}
                </button>
              </>
            )}
          </div>
        )}
      </aside>

      {uploadOpen && (
        <div className="modal-backdrop" onClick={() => setUploadOpen(false)}>
          <form
            className="modal-card"
            style={{ width: 'min(440px, 94vw)' }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmitCommunityUpload}
          >
            <div className="modal-header">
              <h3 className="modal-title">{t('upload.title', { mode: modeTitle })}</h3>
              <button
                type="button"
                className="icon-pill-btn"
                onClick={() => setUploadOpen(false)}
              >
                <IconClose />
              </button>
            </div>
            <div className="modal-body">
              <label className="ugc-upload-dropzone">
                {uploadDataUrl ? (
                  <img src={uploadDataUrl} alt="" className="ugc-upload-preview" />
                ) : (
                  <div style={{ textAlign: 'center', color: 'var(--ink-secondary)' }}>
                    <IconUpload size={20} />
                    <div style={{ marginTop: 6, fontSize: 13, fontWeight: 500 }}>
                      {t('upload.pick')}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                      {t('upload.pickSub')}
                    </div>
                  </div>
                )}
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={handleUploadPickFile}
                />
              </label>

              <div className="field-group">
                <label className="field-label">{t('upload.nameLabel')}</label>
                <input
                  className="studio-input"
                  value={uploadTitle}
                  onChange={(e) => setUploadTitle(e.target.value)}
                  placeholder={t('upload.namePlaceholder', { mode: modeTitle })}
                />
              </div>

              <div className="field-group">
                <label className="field-label">{t('upload.visLabel')}</label>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className={`drawer-pill ${uploadVis === 'private' ? 'active' : ''}`}
                    onClick={() => setUploadVis('private')}
                  >
                    {t('upload.visPrivate')}
                  </button>
                  <button
                    type="button"
                    className={`drawer-pill ${uploadVis === 'public' ? 'active' : ''}`}
                    onClick={() => setUploadVis('public')}
                  >
                    {t('upload.visPublic')}
                  </button>
                </div>
              </div>

              <label className="legal-checkbox-row">
                <input
                  type="checkbox"
                  checked={uploadAgreed}
                  onChange={(e) => setUploadAgreed(e.target.checked)}
                />
                <span>{t('upload.agree')}</span>
              </label>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-flat" onClick={() => setUploadOpen(false)}>
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="btn-flat primary"
                disabled={!uploadDataUrl || !uploadAgreed || uploading}
              >
                {uploading ? t('upload.uploading') : t('upload.confirm')}
              </button>
            </div>
          </form>
        </div>
      )}

      {reportTarget && (
        <div className="modal-backdrop" onClick={() => setReportTarget(null)}>
          <form
            className="modal-card"
            style={{ width: 'min(440px, 94vw)' }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmitReport}
          >
            <div className="modal-header">
              <h3 className="modal-title">{t('report.title')}</h3>
              <button
                type="button"
                className="icon-pill-btn"
                onClick={() => setReportTarget(null)}
              >
                <IconClose />
              </button>
            </div>
            <div className="modal-body">
              <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', lineHeight: 1.55 }}>
                {t('report.desc', {
                  title: reportTarget.title,
                  author: reportTarget.uploaderName || 'Creator',
                })}
              </div>
              <div className="field-group">
                <label className="field-label">{t('report.contactLabel')}</label>
                <input
                  className="studio-input"
                  value={reportContact}
                  onChange={(e) => setReportContact(e.target.value)}
                  placeholder={t('report.contactPlaceholder')}
                />
              </div>
              <div className="field-group">
                <label className="field-label">{t('report.reasonLabel')}</label>
                <textarea
                  className="studio-textarea"
                  rows={3}
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  placeholder={t('report.reasonPlaceholder')}
                  required
                />
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-flat" onClick={() => setReportTarget(null)}>
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="btn-flat primary"
                disabled={!reportReason.trim() || reporting}
              >
                {reporting ? t('report.submitting') : t('report.submit')}
              </button>
            </div>
          </form>
        </div>
      )}

      {noticeOpen && (
        <div className="modal-backdrop" onClick={() => setNoticeOpen(false)}>
          <div
            className="modal-card"
            style={{ width: 'min(480px, 94vw)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 className="modal-title">{t('legal.title')}</h3>
              <button
                type="button"
                className="icon-pill-btn"
                onClick={() => setNoticeOpen(false)}
              >
                <IconClose />
              </button>
            </div>
            <div className="modal-body" style={{ fontSize: 13, lineHeight: 1.65, color: 'var(--ink-secondary)' }}>
              <p style={{ margin: 0 }}>{t('legal.p1')}</p>
              <p style={{ margin: 0 }}>{t('legal.p2')}</p>
              <p style={{ margin: 0 }}>{t('legal.p3')}</p>
              <p style={{ margin: 0 }}>{t('legal.p4')}</p>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-flat primary" onClick={() => setNoticeOpen(false)}>
                {t('legal.ok')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
