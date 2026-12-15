import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import type {
  IpAssetHubItem,
  IpAssetHubResponse,
  IpAssetKind,
  IpPhotoShootEntity,
  IpPlatformCardPublic,
  IpPostEntity,
  PersonaEntity,
} from '../types.js';
import type { IpWorkspaceMode } from './IpHomeView.js';
import {
  buildPhotoShootPackZip,
  buildPostCopyText,
  buildPostPublishPackZip,
  sanitizeArchiveFilename,
  triggerBlobDownload,
} from '../utils/zipPackBuilder.js';
import {
  IconClose,
  IconDownload,
  IconFilm,
  IconImagePlus,
  IconLock,
  IconPlay,
  IconSparkles,
  IconSunMoon,
} from './Icons.js';
import { LanguageSwitcher } from './LanguageSwitcher.js';
import { PersonaSwitcher } from './PersonaSwitcher.js';

const KIND_LABELS: Record<IpAssetKind, string> = {
  photo: '场景写真',
  post: '爆款图文',
  video: '短视频',
  anchor: '定妆锚点',
};

interface AssetHubViewProps {
  persona: PersonaEntity | null;
  personas: PersonaEntity[];
  platforms: IpPlatformCardPublic[];
  shoots: IpPhotoShootEntity[];
  posts: IpPostEntity[];
  refreshKey: string;
  theme: 'atelier-light' | 'darkroom';
  onToggleTheme: () => void;
  onSelectPersona: (personaId: string) => void;
  onNavigate: (mode: IpWorkspaceMode) => void;
  onShootUpserted: (shoot: IpPhotoShootEntity) => void;
  onPostUpserted: (post: IpPostEntity) => void;
  onCreateIp: () => void;
  onNotify: (msg: string) => void;
}

export const AssetHubView: React.FC<AssetHubViewProps> = ({
  persona,
  personas,
  platforms,
  shoots,
  posts,
  refreshKey,
  theme,
  onToggleTheme,
  onSelectPersona,
  onNavigate,
  onShootUpserted,
  onPostUpserted,
  onCreateIp,
  onNotify,
}) => {
  const [hub, setHub] = useState<IpAssetHubResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [kindFilter, setKindFilter] = useState<'all' | IpAssetKind>('all');
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [starredOnly, setStarredOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [packingId, setPackingId] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<IpAssetHubItem | null>(null);

  useEffect(() => {
    setPreviewItem(null);
  }, [persona?.id]);

  const loadHub = useCallback(async () => {
    if (!persona) {
      setHub(null);
      return;
    }
    setLoading(true);
    try {
      const res = await api.getPersonaAssetHub(persona.id);
      setHub(res);
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, [persona?.id]);

  useEffect(() => {
    void loadHub();
  }, [loadHub, refreshKey]);

  const filteredItems = useMemo(() => {
    const base = hub?.items || [];
    const q = query.trim().toLowerCase();
    return base.filter((item) => {
      if (kindFilter !== 'all' && item.kind !== kindFilter) return false;
      if (platformFilter !== 'all' && item.platformId !== platformFilter) return false;
      if (starredOnly && !item.starred) return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !(item.subtitle || '').toLowerCase().includes(q) &&
        !(item.platformName || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [hub, kindFilter, platformFilter, starredOnly, query]);

  if (!persona) {
    return (
      <main className="studio-stage ip-home">
        <div className="ip-empty-state">
          <h2 className="champagne-serif-title">先创建你的个人 IP</h2>
          <p className="champagne-sub">
            同一 IP 在定妆、写真、图文和视频工坊产出的所有素材，都会自动沉淀在这里。
          </p>
          <button type="button" className="btn-flat primary" onClick={onCreateIp}>
            <IconSparkles size={14} /> 新建个人 IP
          </button>
        </div>
      </main>
    );
  }

  const counts = hub?.counts || {
    total: 0,
    anchor: 0,
    photo: 0,
    post: 0,
    video: 0,
    starred: 0,
  };

  const handleToggleStar = async (item: IpAssetHubItem) => {
    try {
      if (item.kind === 'photo') {
        const res = await api.updatePhotoShoot(item.sourceId, { starred: !item.starred });
        onShootUpserted(res.shoot);
        void loadHub();
      } else if (item.kind === 'post') {
        const res = await api.updateIpPost(item.sourceId, { starred: !item.starred });
        onPostUpserted(res.post);
        void loadHub();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handlePackPostZip = async (item: IpAssetHubItem) => {
    const post = posts.find((p) => p.id === item.sourceId);
    if (!post) {
      onNotify('未找到图文数据，请刷新后重试');
      return;
    }
    setPackingId(item.id);
    try {
      const zipBlob = await buildPostPublishPackZip(post);
      const fname = `${sanitizeArchiveFilename(`${post.personaName}-${post.platformName}-${post.title}`)}.zip`;
      triggerBlobDownload(zipBlob, fname);
      onNotify(`已打包下载发布包（含文案 + ${post.slides.length} 张 1080P PNG）`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '打包发布包失败');
    } finally {
      setPackingId(null);
    }
  };

  const handlePackPhotoZip = async (item: IpAssetHubItem) => {
    const shoot = shoots.find((s) => s.id === item.sourceId);
    if (!shoot) {
      onNotify('未找到写真数据，请刷新后重试');
      return;
    }
    setPackingId(item.id);
    try {
      const zipBlob = await buildPhotoShootPackZip(shoot);
      const fname = `${sanitizeArchiveFilename(`${shoot.personaName}-${shoot.title}`)}.zip`;
      triggerBlobDownload(zipBlob, fname);
      onNotify(`已打包下载 ${shoot.candidates.length} 张场景写真套图 (.zip)`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '打包套图失败');
    } finally {
      setPackingId(null);
    }
  };

  const handleCopyPostText = async (item: IpAssetHubItem) => {
    const post = posts.find((p) => p.id === item.sourceId);
    if (!post) return;
    try {
      await navigator.clipboard.writeText(buildPostCopyText(post));
      onNotify('已复制完整发布文案与标签');
    } catch {
      onNotify('复制失败，请前往图文工坊手动复制');
    }
  };

  const handleJumpOrigin = (item: IpAssetHubItem) => {
    if (item.kind === 'anchor') onNavigate('persona');
    else if (item.kind === 'photo') onNavigate('photo-shoot');
    else if (item.kind === 'post') onNavigate('post-studio');
    else if (item.subSource === 'video_clip') onNavigate('video');
    else onNavigate('avatar-stage');
  };

  const previewPost =
    previewItem?.kind === 'post' ? posts.find((p) => p.id === previewItem.sourceId) || null : null;

  return (
    <main className="studio-stage asset-hub-stage">
      <header className="stage-topbar">
        <div className="stage-heading">
          <h1 className="stage-serif-title">IP 素材库</h1>
          <PersonaSwitcher
            variant="pill"
            personas={personas}
            activePersona={persona}
            onSelectPersona={onSelectPersona}
            onCreatePersona={onCreateIp}
            testId="asset-hub-persona-switcher"
          />
          <span className="ip-completeness-pill">共沉淀 {counts.total} 份跨工坊资产</span>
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

      <div className="ah-scroll-body">
        {/* 资产类型统计 KPI 条 */}
        <section className="ah-kpi-grid">
          {(
            [
              { id: 'all' as const, label: '全部资产', count: counts.total, star: false },
              { id: 'photo' as const, label: '场景写真', count: counts.photo, star: false },
              { id: 'post' as const, label: '爆款图文', count: counts.post, star: false },
              { id: 'video' as const, label: '短视频 / 主播', count: counts.video, star: false },
              { id: 'anchor' as const, label: '定妆锚点', count: counts.anchor, star: false },
            ]
          ).map((kpi) => {
            const active = !starredOnly && kindFilter === kpi.id;
            return (
              <button
                key={kpi.id}
                type="button"
                className={`ah-kpi-card ${active ? 'active' : ''}`}
                onClick={() => {
                  setStarredOnly(false);
                  setKindFilter(kpi.id);
                }}
              >
                <span className="ah-kpi-num">{kpi.count}</span>
                <span className="ah-kpi-label">{kpi.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            className={`ah-kpi-card ${starredOnly ? 'active' : ''}`}
            onClick={() => {
              setKindFilter('all');
              setStarredOnly((v) => !v);
            }}
          >
            <span className="ah-kpi-num">★ {counts.starred}</span>
            <span className="ah-kpi-label">精选收藏</span>
          </button>
        </section>

        {/* 平台筛选与关键词搜索 */}
        <section className="ah-filter-bar">
          <div className="ps-chip-group">
            <button
              type="button"
              className={`ps-ratio-pill ${platformFilter === 'all' ? 'active' : ''}`}
              onClick={() => setPlatformFilter('all')}
            >
              全部平台
            </button>
            {platforms.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`ps-ratio-pill ${platformFilter === p.id ? 'active' : ''}`}
                onClick={() => setPlatformFilter(platformFilter === p.id ? 'all' : p.id)}
              >
                {p.shortLabel}
              </button>
            ))}
          </div>
          <input
            className="studio-input ah-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索标题、场景或平台…"
          />
        </section>

        {/* 资产卡片网格 */}
        {loading && !hub ? (
          <div className="ip-empty-state" style={{ padding: '48px 0' }}>
            <div className="spinner-ring" />
            <span className="ip-muted-note">正在汇总「{persona.name}」的跨工坊素材…</span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="ip-empty-state" style={{ padding: '48px 0' }}>
            <h2 className="champagne-serif-title" style={{ fontSize: 22 }}>
              {counts.total === 0 ? `「${persona.name}」还没有沉淀内容素材` : '当前筛选条件下暂无素材'}
            </h2>
            <p className="champagne-sub">
              去场景写真工坊拍一组生活照，或在爆款图文工坊生成一篇笔记，都会自动归档在这里。
            </p>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="btn-flat primary"
                onClick={() => onNavigate('photo-shoot')}
              >
                <IconImagePlus size={14} /> 去拍场景写真
              </button>
              <button
                type="button"
                className="btn-flat"
                onClick={() => onNavigate('post-studio')}
              >
                <IconSparkles size={14} /> 去写爆款图文
              </button>
            </div>
          </div>
        ) : (
          <section className="ah-asset-grid">
            {filteredItems.map((item) => {
              const canStar = item.kind === 'photo' || item.kind === 'post';
              const isPacking = packingId === item.id;
              return (
                <article key={item.id} className="ah-asset-card">
                  <button
                    type="button"
                    className="ah-asset-cover"
                    onClick={() => setPreviewItem(item)}
                  >
                    {item.previewUrl ? (
                      <img src={item.previewUrl} alt={item.title} />
                    ) : item.videoUrl ? (
                      <video src={item.videoUrl} muted playsInline preload="metadata" />
                    ) : (
                      <div className="ah-cover-text-fallback">
                        <span className="ah-fallback-badge">
                          {item.platformName || KIND_LABELS[item.kind]}
                        </span>
                        <span className="ah-fallback-title">{item.title}</span>
                      </div>
                    )}
                    <span className={`ah-kind-pill kind-${item.kind}`}>
                      {item.kind === 'anchor' && <IconLock size={10} />}
                      {item.kind === 'photo' && <IconImagePlus size={10} />}
                      {item.kind === 'post' && <IconSparkles size={10} />}
                      {item.kind === 'video' && <IconFilm size={10} />}
                      {KIND_LABELS[item.kind]}
                    </span>
                    {item.kind === 'video' && (
                      <span className="ah-play-overlay">
                        <IconPlay size={16} />
                      </span>
                    )}
                    {item.itemCount > 1 && (
                      <span className="ah-count-badge">
                        {item.itemCount} {item.kind === 'post' ? '页' : item.kind === 'video' ? '段' : '张'}
                      </span>
                    )}
                  </button>

                  <div className="ah-asset-body">
                    <div className="ah-asset-title-row">
                      <h3 className="ah-asset-title" title={item.title}>
                        {item.title}
                      </h3>
                      {canStar && (
                        <button
                          type="button"
                          className={`ah-star-btn ${item.starred ? 'active' : ''}`}
                          title={item.starred ? '取消收藏' : '加入精选收藏'}
                          onClick={() => void handleToggleStar(item)}
                        >
                          {item.starred ? '★' : '☆'}
                        </button>
                      )}
                    </div>
                    {item.subtitle && <p className="ah-asset-sub">{item.subtitle}</p>}
                    <div className="ah-asset-meta">
                      {item.platformName && <span className="ip-chip platform">{item.platformName}</span>}
                      {item.aspectRatio && <span className="ps-ratio-badge">{item.aspectRatio}</span>}
                    </div>

                    <div className="ah-asset-actions">
                      {item.kind === 'post' && (
                        <>
                          <button
                            type="button"
                            className="btn-flat primary"
                            style={{ height: 30, fontSize: 12, flex: 1, justifyContent: 'center' }}
                            disabled={isPacking}
                            onClick={() => void handlePackPostZip(item)}
                          >
                            <IconDownload size={12} />
                            {isPacking ? '打包中…' : '打包发布包 (.zip)'}
                          </button>
                          <button
                            type="button"
                            className="btn-flat"
                            style={{ height: 30, fontSize: 12 }}
                            onClick={() => void handleCopyPostText(item)}
                          >
                            复制文案
                          </button>
                        </>
                      )}

                      {item.kind === 'photo' && (
                        <button
                          type="button"
                          className="btn-flat primary"
                          style={{ height: 30, fontSize: 12, flex: 1, justifyContent: 'center' }}
                          disabled={isPacking}
                          onClick={() => void handlePackPhotoZip(item)}
                        >
                          <IconDownload size={12} />
                          {isPacking ? '打包中…' : `打包套图 (${item.itemCount}张)`}
                        </button>
                      )}

                      {item.kind === 'video' && item.videoUrl && (
                        <a
                          className="btn-flat primary"
                          style={{
                            height: 30,
                            fontSize: 12,
                            flex: 1,
                            justifyContent: 'center',
                            textDecoration: 'none',
                          }}
                          href={item.videoUrl}
                          download={`${sanitizeArchiveFilename(`${persona.name}-${item.title}`)}.mp4`}
                        >
                          <IconDownload size={12} /> 下载 MP4
                        </a>
                      )}

                      {item.kind === 'anchor' && item.previewUrl && (
                        <a
                          className="btn-flat"
                          style={{
                            height: 30,
                            fontSize: 12,
                            flex: 1,
                            justifyContent: 'center',
                            textDecoration: 'none',
                          }}
                          href={item.previewUrl}
                          download={`${sanitizeArchiveFilename(`${persona.name}-${item.title}`)}.png`}
                        >
                          <IconDownload size={12} /> 下载原图
                        </a>
                      )}

                      <button
                        type="button"
                        className="btn-flat"
                        style={{ height: 30, fontSize: 12 }}
                        onClick={() => handleJumpOrigin(item)}
                      >
                        打开工坊
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </section>
        )}
      </div>

      {/* 素材高清预览弹窗 */}
      {previewItem && (
        <div className="modal-backdrop" onClick={() => setPreviewItem(null)}>
          <div className="modal-card ah-preview-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <h3 className="modal-title">{previewItem.title}</h3>
                {previewItem.platformName && (
                  <span className="ip-chip platform">{previewItem.platformName}</span>
                )}
                {previewItem.aspectRatio && (
                  <span className="ps-ratio-badge">{previewItem.aspectRatio}</span>
                )}
              </div>
              <button
                type="button"
                className="icon-pill-btn"
                onClick={() => setPreviewItem(null)}
              >
                <IconClose />
              </button>
            </div>
            <div className="modal-body ah-preview-body">
              {previewItem.videoUrl ? (
                <video
                  src={previewItem.videoUrl}
                  controls
                  autoPlay
                  playsInline
                  className="ah-preview-media"
                />
              ) : previewPost ? (
                <div className="ah-preview-post-detail">
                  <pre className="ah-preview-copy-box">{buildPostCopyText(previewPost)}</pre>
                  {previewItem.mediaUrls.length > 0 && (
                    <div className="ah-preview-strip">
                      {previewItem.mediaUrls.map((url, idx) => (
                        <img key={idx} src={url} alt={`P${idx + 1}`} />
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="ah-preview-strip large">
                  {previewItem.mediaUrls.map((url, idx) => (
                    <img key={idx} src={url} alt={`${previewItem.title}-${idx + 1}`} />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
