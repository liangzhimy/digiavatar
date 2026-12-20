import React, { useMemo, useState } from 'react';
import type { IpPhotoShootEntity, IpPlatformCardPublic } from '../types.js';
import { IconCheck, IconClose, IconImagePlus, IconRefresh, IconSearch, IconTrash } from './Icons.js';

export interface PhotoAlbumDrawerProps {
  personaName: string;
  shoots: IpPhotoShootEntity[];
  platforms: IpPlatformCardPublic[];
  activeShootId: string;
  hasAnyGenerating: boolean;
  layout?: 'drawer' | 'sidebar';
  onSelectShoot: (shoot: IpPhotoShootEntity) => void;
  onToggleStar: (shoot: IpPhotoShootEntity) => Promise<void>;
  onRenameShoot: (shootId: string, nextTitle: string) => Promise<void>;
  onRefillShoot: (shoot: IpPhotoShootEntity) => void;
  onDeleteShoot: (shootId: string) => Promise<void>;
}

function formatCompactTime(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin}分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}小时前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export const PhotoAlbumDrawer: React.FC<PhotoAlbumDrawerProps> = ({
  personaName,
  shoots,
  platforms,
  activeShootId,
  hasAnyGenerating,
  layout = 'drawer',
  onSelectShoot,
  onToggleStar,
  onRenameShoot,
  onRefillShoot,
  onDeleteShoot,
}) => {
  const isSidebar = layout === 'sidebar';
  const [searchQuery, setSearchQuery] = useState('');
  const [starredOnly, setStarredOnly] = useState(false);
  const [platformFilter, setPlatformFilter] = useState('');
  const [expanded, setExpanded] = useState(false);

  const [editingShootId, setEditingShootId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [savingRenameId, setSavingRenameId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const platformOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const sh of shoots) {
      if (sh.platformId) {
        const matched = platforms.find((p) => p.id === sh.platformId);
        map.set(sh.platformId, matched?.shortLabel || sh.platformName || sh.platformId);
      }
    }
    return Array.from(map.entries());
  }, [shoots, platforms]);

  const filteredShoots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return shoots.filter((sh) => {
      if (starredOnly && !sh.starred) return false;
      if (platformFilter && sh.platformId !== platformFilter) return false;
      if (q) {
        const haystack = [
          sh.title,
          sh.customPromptNote,
          sh.directorSummary,
          sh.sceneName,
          sh.outfitNote,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [shoots, searchQuery, starredOnly, platformFilter]);

  const hasActiveFilter = Boolean(searchQuery.trim() || starredOnly || platformFilter);

  const startRename = (sh: IpPhotoShootEntity) => {
    setConfirmDeleteId(null);
    setEditingShootId(sh.id);
    setEditingTitle(sh.title);
  };

  const commitRename = async (sh: IpPhotoShootEntity) => {
    const next = editingTitle.trim();
    if (!next || next === sh.title) {
      setEditingShootId(null);
      return;
    }
    setSavingRenameId(sh.id);
    try {
      await onRenameShoot(sh.id, next);
      setEditingShootId(null);
    } finally {
      setSavingRenameId(null);
    }
  };

  const handleConfirmDelete = async (shootId: string) => {
    setDeletingId(shootId);
    try {
      await onDeleteShoot(shootId);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  if (shoots.length === 0) return null;

  return (
    <div
      className={
        isSidebar
          ? 'ps-album-sidebar'
          : `ps-history-bar ps-album-drawer ${expanded ? 'expanded' : ''}`
      }
      data-testid="photo-album-drawer"
    >
      {/* 精简管理顶栏 */}
      <div className="ps-album-topbar">
        <div className="ps-album-heading">
          <span className="ps-history-label">
            {isSidebar ? '写真相册' : `${personaName} 的写真相册`}
          </span>
          <span className="ps-album-count">
            {hasActiveFilter ? `${filteredShoots.length} / ${shoots.length}` : `${shoots.length} 组`}
          </span>
          {hasAnyGenerating && (
            <span className="ps-album-live-tag">
              <span className="ps-live-dot" /> 拍摄中
            </span>
          )}
        </div>

        <div className="ps-album-controls">
          <div className="ps-album-search">
            <IconSearch size={12} className="ps-album-search-icon" />
            <input
              type="text"
              className="ps-album-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜标题 / 想法…"
              aria-label="搜索写真相册"
            />
            {searchQuery && (
              <button
                type="button"
                className="ps-album-search-clear"
                aria-label="清空搜索"
                onClick={() => setSearchQuery('')}
              >
                <IconClose size={10} />
              </button>
            )}
          </div>

          <div className="ps-album-filter-row">
            <button
              type="button"
              className={`ps-album-filter-pill ${starredOnly ? 'active' : ''}`}
              onClick={() => setStarredOnly((v) => !v)}
              title="仅显示已收藏的写真组"
            >
              ★ 收藏
            </button>

            {platformOptions.length > 0 && (
              <select
                className="ps-album-platform-select"
                value={platformFilter}
                aria-label="按平台筛选相册"
                onChange={(e) => setPlatformFilter(e.target.value)}
              >
                <option value="">全部平台</option>
                {platformOptions.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            )}

            {!isSidebar && (
              <button
                type="button"
                className={`ps-album-expand-btn ${expanded ? 'active' : ''}`}
                onClick={() => setExpanded((v) => !v)}
              >
                {expanded ? '收起' : '展开全部'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 相册列表（侧边栏纵向顺滑滚动 / 底部横向条或网格） */}
      {filteredShoots.length === 0 ? (
        <div className="ps-album-empty">
          <span>没有匹配的写真组</span>
          {hasActiveFilter && (
            <button
              type="button"
              className="wizard-link-btn"
              onClick={() => {
                setSearchQuery('');
                setStarredOnly(false);
                setPlatformFilter('');
              }}
            >
              重置筛选
            </button>
          )}
        </div>
      ) : (
        <div
          className={
            isSidebar
              ? 'ps-album-sidebar-scroll'
              : expanded
                ? 'ps-album-grid-wrap'
                : 'ps-album-strip-wrap'
          }
        >
          <div
            className={
              isSidebar
                ? 'ps-album-sidebar-list'
                : expanded
                  ? 'ps-album-grid'
                  : 'ps-history-strip ps-album-strip'
            }
          >
            {filteredShoots.map((sh) => {
              const cover =
                sh.candidates.find((c) => c.id === sh.selectedCandidateId)?.imageUrl ||
                sh.candidates[0]?.imageUrl;
              const active = sh.id === activeShootId;
              const shPlanned = sh.plannedShotCount || sh.candidates.length;
              const isEditing = editingShootId === sh.id;
              const isConfirmingDel = confirmDeleteId === sh.id;
              const timeTag = formatCompactTime(sh.updatedAt || sh.createdAt);

              return (
                <article
                  key={sh.id}
                  className={`ps-album-card ${active ? 'active' : ''}`}
                >
                  {isEditing ? (
                    <div className="ps-album-card-main">
                      <div className="ps-history-thumb">
                        {cover ? <img src={cover} alt={sh.title} /> : <IconImagePlus size={14} />}
                      </div>
                      <div className="ps-album-meta">
                        <div className="ps-album-rename-row">
                          <input
                            type="text"
                            className="ps-album-rename-input"
                            value={editingTitle}
                            maxLength={80}
                            autoFocus
                            disabled={savingRenameId === sh.id}
                            onChange={(e) => setEditingTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void commitRename(sh);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingShootId(null);
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="ps-album-mini-icon ok"
                            title="保存标题"
                            disabled={savingRenameId === sh.id}
                            onClick={() => void commitRename(sh)}
                          >
                            <IconCheck size={10} />
                          </button>
                          <button
                            type="button"
                            className="ps-album-mini-icon"
                            title="取消"
                            onClick={() => setEditingShootId(null)}
                          >
                            <IconClose size={10} />
                          </button>
                        </div>
                        <span className="ps-album-sub">
                          {sh.generationStatus === 'generating'
                            ? `拍摄中 ${sh.candidates.length}/${shPlanned}`
                            : sh.generationStatus === 'error'
                              ? '拍摄失败'
                              : `${sh.candidates.length} 张 · ${sh.aspectRatio}${timeTag ? ` · ${timeTag}` : ''}`}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div
                      role="button"
                      tabIndex={0}
                      className="ps-album-card-main ps-album-card-select"
                      onClick={() => onSelectShoot(sh)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectShoot(sh);
                        }
                      }}
                    >
                      <div className="ps-history-thumb">
                        {cover ? <img src={cover} alt={sh.title} /> : <IconImagePlus size={14} />}
                      </div>

                      <div className="ps-album-meta">
                        <div className="ps-album-title-row">
                          <span className="ps-history-title" title={sh.title}>
                            {sh.title}
                          </span>
                          {sh.storylineMode && (
                            <span className="ps-album-story-tag">故事线</span>
                          )}
                        </div>
                        <span className="ps-album-sub">
                          {sh.generationStatus === 'generating'
                            ? `拍摄中 ${sh.candidates.length}/${shPlanned}`
                            : sh.generationStatus === 'error'
                              ? '拍摄失败'
                              : `${sh.candidates.length} 张 · ${sh.aspectRatio}${timeTag ? ` · ${timeTag}` : ''}`}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 轻操作条 / 原地删除确认（与卡片选中区平级，严禁 button 嵌套） */}
                  <div className="ps-album-card-actions">
                    {isConfirmingDel ? (
                      <div className="ps-album-del-confirm">
                        <button
                          type="button"
                          className="ps-album-del-yes"
                          disabled={deletingId === sh.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleConfirmDelete(sh.id);
                          }}
                        >
                          {deletingId === sh.id ? '删除中…' : '确认删除'}
                        </button>
                        <button
                          type="button"
                          className="ps-album-del-no"
                          disabled={deletingId === sh.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmDeleteId(null);
                          }}
                        >
                          取消
                        </button>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className={`ps-album-act-btn star ${sh.starred ? 'starred' : ''}`}
                          title={sh.starred ? '取消收藏' : '收藏这组写真'}
                          onClick={(e) => {
                            e.stopPropagation();
                            void onToggleStar(sh);
                          }}
                        >
                          {sh.starred ? '★' : '☆'}
                        </button>
                        <button
                          type="button"
                          className="ps-album-act-btn"
                          title="重命名这组写真"
                          onClick={(e) => {
                            e.stopPropagation();
                            startRename(sh);
                          }}
                        >
                          ✎
                        </button>
                        <button
                          type="button"
                          className="ps-album-act-btn refill"
                          title="载入该组的参考图、想法、穿搭与画幅，快速再拍一组"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRefillShoot(sh);
                          }}
                        >
                          <IconRefresh size={10} />
                          <span>回填再拍</span>
                        </button>
                        <button
                          type="button"
                          className="ps-album-act-btn danger"
                          title="删除整组写真"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingShootId(null);
                            setConfirmDeleteId(sh.id);
                          }}
                        >
                          <IconTrash size={11} />
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
