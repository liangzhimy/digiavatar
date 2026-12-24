import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import type {
  PoseLibraryCatalogResponse,
  PoseLibraryCategory,
  PoseLibraryItemPublic,
  PoseScope,
} from '../types.js';
import { IconCheck, IconClose, IconSearch, IconSparkles } from './Icons.js';

const FRAMING_LABELS: Record<PoseLibraryItemPublic['framing'], string> = {
  'full-body': '全身',
  'half-body': '半身',
  'close-up': '特写',
};

const poseCatalogCache = new Map<string, PoseLibraryCatalogResponse>();

export function clearPoseCatalogClientCache(): void {
  poseCatalogCache.clear();
}

export interface PosePickerModalProps {
  open: boolean;
  scope?: PoseScope;
  title?: string;
  subtitle?: string;
  selectedPoseId?: string;
  onSelect: (pose: PoseLibraryItemPublic) => void;
  onClear?: () => void;
  onClose: () => void;
}

export const PosePickerModal: React.FC<PosePickerModalProps> = ({
  open,
  scope,
  title = '选择姿势参考',
  subtitle = '白底无脸 3D 灰模仅控制肢体姿态与镜头视角，不干扰人脸、穿搭与背景',
  selectedPoseId,
  onSelect,
  onClear,
  onClose,
}) => {
  const [catalog, setCatalog] = useState<PoseLibraryCatalogResponse | null>(() =>
    poseCatalogCache.get(scope || 'all') || null
  );
  const [loading, setLoading] = useState(false);
  const [category, setCategory] = useState<'all' | PoseLibraryCategory>('all');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    const cacheKey = scope || 'all';
    const cached = poseCatalogCache.get(cacheKey);
    if (cached) {
      setCatalog(cached);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void api
      .listPoses(scope ? { scope } : undefined)
      .then((res) => {
        poseCatalogCache.set(cacheKey, res);
        if (!cancelled) setCatalog(res);
      })
      .catch(() => {
        if (!cancelled) setCatalog({ items: [], categories: [], total: 0 });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, scope]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const filteredItems = useMemo(() => {
    const items = catalog?.items || [];
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (category !== 'all' && item.category !== category) return false;
      if (q) {
        const hay = [
          item.title,
          item.categoryLabel,
          item.description,
          ...item.tags,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalog, category, query]);

  if (!open) return null;

  return (
    <div
      className="pose-picker-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-testid="pose-picker-modal"
      onClick={onClose}
    >
      <div className="pose-picker-dialog" onClick={(e) => e.stopPropagation()}>
        <header className="pose-picker-head">
          <div>
            <h3 className="pose-picker-title">
              <IconSparkles size={14} /> {title}
              {catalog && catalog.total > 0 && (
                <span className="pose-picker-count">{catalog.total} 个</span>
              )}
            </h3>
            <p className="pose-picker-sub">{subtitle}</p>
          </div>
          <div className="pose-picker-head-actions">
            {selectedPoseId && onClear && (
              <button
                type="button"
                className="btn-flat"
                style={{ height: 30, fontSize: 12 }}
                onClick={() => {
                  onClear();
                  onClose();
                }}
              >
                清除已选姿势
              </button>
            )}
            <button
              type="button"
              className="icon-pill-btn"
              aria-label="关闭姿势库"
              onClick={onClose}
            >
              <IconClose size={14} />
            </button>
          </div>
        </header>

        <div className="pose-picker-toolbar">
          <div className="pose-picker-cats" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={category === 'all'}
              className={`pose-picker-cat-pill ${category === 'all' ? 'active' : ''}`}
              onClick={() => setCategory('all')}
            >
              全部 ({catalog?.total ?? 0})
            </button>
            {(catalog?.categories || []).map((cat) => (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={category === cat.id}
                className={`pose-picker-cat-pill ${category === cat.id ? 'active' : ''}`}
                onClick={() => setCategory(cat.id)}
              >
                {cat.label} ({cat.count})
              </button>
            ))}
          </div>

          <div className="pose-picker-search-wrap">
            <IconSearch size={13} />
            <input
              type="search"
              className="pose-picker-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜姿势，如 回眸、坐姿、叉腰…"
            />
          </div>
        </div>

        <div className="pose-picker-body">
          {loading ? (
            <div className="pose-picker-empty">正在加载版权自有姿势库…</div>
          ) : filteredItems.length === 0 ? (
            <div className="pose-picker-empty">
              未找到匹配的姿势，可尝试切换分类或清空搜索词
            </div>
          ) : (
            <div className="pose-picker-grid">
              {filteredItems.map((item) => {
                const isSelected = selectedPoseId === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`pose-picker-card ${isSelected ? 'selected' : ''}`}
                    data-testid={`pose-card-${item.id}`}
                    title={item.description}
                    onClick={() => {
                      onSelect(item);
                      onClose();
                    }}
                  >
                    <div className="pose-picker-thumb-wrap">
                      <img
                        src={item.imageUrl}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                      />
                      <span className="pose-picker-framing-tag">
                        {FRAMING_LABELS[item.framing]}
                      </span>
                      {isSelected && (
                        <span className="pose-picker-selected-badge" aria-label="已选中">
                          <IconCheck size={12} />
                        </span>
                      )}
                    </div>
                    <div className="pose-picker-card-meta">
                      <div className="pose-picker-card-title">{item.title}</div>
                      <div className="pose-picker-card-tags">
                        {item.tags.slice(0, 2).join(' · ')}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
