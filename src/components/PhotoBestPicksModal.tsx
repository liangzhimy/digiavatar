import React, { useEffect, useMemo, useState } from 'react';
import type { CandidateImage, IpPhotoShootEntity } from '../types.js';
import {
  buildCrossShootZipArchive,
  triggerBlobDownload,
  type CrossShootZipItemInput,
} from '../utils/zipPackBuilder.js';
import {
  IconCheck,
  IconClose,
  IconDownload,
  IconHeart,
  IconSearch,
  IconSparkles,
} from './Icons.js';

export interface BestPickEntry {
  key: string;
  shoot: IpPhotoShootEntity;
  candidate: CandidateImage;
}

export interface PhotoBestPicksModalProps {
  open: boolean;
  personaName: string;
  shoots: IpPhotoShootEntity[];
  onClose: () => void;
  onToggleFavorite: (
    shootId: string,
    candidateId: string,
    nextFavorite: boolean
  ) => Promise<void>;
  onLocateCandidate: (shootId: string, candidateId: string) => void;
  onUseAsStyleReference: (item: {
    imageUrl: string;
    title: string;
    shootTitle: string;
  }) => void;
  onNotify: (msg: string) => void;
}

export const PhotoBestPicksModal: React.FC<PhotoBestPicksModalProps> = ({
  open,
  personaName,
  shoots,
  onClose,
  onToggleFavorite,
  onLocateCandidate,
  onUseAsStyleReference,
  onNotify,
}) => {
  const [shootFilterId, setShootFilterId] = useState<string>('all');
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [removingKey, setRemovingKey] = useState<string | null>(null);
  const [zipBusy, setZipBusy] = useState(false);

  const allPicks = useMemo<BestPickEntry[]>(() => {
    const out: BestPickEntry[] = [];
    for (const sh of shoots) {
      for (const c of sh.candidates) {
        if (c.favorite) {
          out.push({
            key: `${sh.id}::${c.id}`,
            shoot: sh,
            candidate: c,
          });
        }
      }
    }
    return out;
  }, [shoots]);

  const sourceGroups = useMemo(() => {
    const map = new Map<string, { id: string; title: string; count: number }>();
    for (const entry of allPicks) {
      const existing = map.get(entry.shoot.id);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(entry.shoot.id, {
          id: entry.shoot.id,
          title: entry.shoot.title,
          count: 1,
        });
      }
    }
    return Array.from(map.values());
  }, [allPicks]);

  const filteredPicks = useMemo(() => {
    if (shootFilterId === 'all') return allPicks;
    return allPicks.filter((e) => e.shoot.id === shootFilterId);
  }, [allPicks, shootFilterId]);

  // 当筛选组被清空时自动回退到全部
  useEffect(() => {
    if (shootFilterId !== 'all' && !sourceGroups.some((g) => g.id === shootFilterId)) {
      setShootFilterId('all');
    }
  }, [shootFilterId, sourceGroups]);

  // 剔除已失效的勾选 key
  useEffect(() => {
    const validSet = new Set(allPicks.map((e) => e.key));
    setSelectedKeys((prev) => {
      const cleaned = prev.filter((k) => validSet.has(k));
      return cleaned.length === prev.length ? prev : cleaned;
    });
  }, [allPicks]);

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

  if (!open) return null;

  const selectedSet = new Set(selectedKeys);

  const toggleSelect = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleSelectAllFiltered = () => {
    const keys = filteredPicks.map((e) => e.key);
    setSelectedKeys((prev) => Array.from(new Set([...prev, ...keys])));
  };

  const handleClearSelection = () => {
    setSelectedKeys([]);
  };

  const handleRemovePick = async (entry: BestPickEntry) => {
    if (removingKey) return;
    setRemovingKey(entry.key);
    try {
      await onToggleFavorite(entry.shoot.id, entry.candidate.id, false);
      setSelectedKeys((prev) => prev.filter((k) => k !== entry.key));
    } finally {
      setRemovingKey(null);
    }
  };

  const exportEntries =
    selectedKeys.length > 0
      ? selectedKeys
          .map((k) => allPicks.find((e) => e.key === k))
          .filter((x): x is BestPickEntry => Boolean(x))
      : filteredPicks;

  const handleDownloadCrossZip = async () => {
    if (zipBusy || exportEntries.length === 0) return;
    setZipBusy(true);
    try {
      const items: CrossShootZipItemInput[] = exportEntries.map((entry) => ({
        shootId: entry.shoot.id,
        shootTitle: entry.shoot.title,
        platformName: entry.shoot.platformName,
        aspectRatio: entry.candidate.aspectRatio || entry.shoot.aspectRatio,
        candidate: entry.candidate,
      }));
      const { blob, filename, count } = await buildCrossShootZipArchive({
        personaName,
        items,
      });
      triggerBlobDownload(blob, filename);
      onNotify(`已混搭打包 ${count} 张跨组精选成片与精选清单（${filename}）`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '跨组混搭打包失败');
    } finally {
      setZipBusy(false);
    }
  };

  return (
    <div
      className="ps-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="跨组精选出片墙"
      data-testid="photo-best-picks-modal"
      onClick={onClose}
    >
      <div className="ps-picks-modal" onClick={(e) => e.stopPropagation()}>
        {/* 顶栏 */}
        <header className="ps-picks-head">
          <div className="ps-picks-title-group">
            <span className="ps-picks-heart-badge">
              <IconHeart size={14} filled />
            </span>
            <div>
              <h2 className="ps-picks-title">「{personaName}」跨组精选出片墙</h2>
              <p className="ps-picks-sub">
                {allPicks.length > 0
                  ? `已沉淀 ${allPicks.length} 张心头好 · 横跨 ${sourceGroups.length} 组历史写真，支持跨组混搭打包或一键设为仿拍氛围参考`
                  : '在任意写真组中点击「♡ 入精选墙」，即可把分散在不同组的满意成片汇聚到这里'}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="ps-modal-close-btn"
            aria-label="关闭跨组精选墙"
            onClick={onClose}
          >
            <IconClose size={16} />
          </button>
        </header>

        {/* 来源组筛选条 + 勾选快捷操作 */}
        {allPicks.length > 0 && (
          <div className="ps-picks-toolbar">
            <div className="ps-picks-filters" role="tablist" aria-label="按来源写真组筛选">
              <button
                type="button"
                role="tab"
                aria-selected={shootFilterId === 'all'}
                className={`ps-picks-filter-pill ${shootFilterId === 'all' ? 'active' : ''}`}
                onClick={() => setShootFilterId('all')}
              >
                全部精选 ({allPicks.length})
              </button>
              {sourceGroups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  role="tab"
                  aria-selected={shootFilterId === g.id}
                  className={`ps-picks-filter-pill ${shootFilterId === g.id ? 'active' : ''}`}
                  title={g.title}
                  onClick={() => setShootFilterId(g.id)}
                >
                  <span className="ps-picks-filter-name">{g.title}</span>
                  <span>({g.count})</span>
                </button>
              ))}
            </div>

            <div className="ps-picks-select-actions">
              <button
                type="button"
                className="ps-contact-link"
                onClick={handleSelectAllFiltered}
              >
                全选当前 ({filteredPicks.length})
              </button>
              {selectedKeys.length > 0 && (
                <button
                  type="button"
                  className="ps-contact-link muted"
                  onClick={handleClearSelection}
                >
                  清空勾选 ({selectedKeys.length})
                </button>
              )}
            </div>
          </div>
        )}

        {/* 主体杂志网格 */}
        <div className="ps-picks-body">
          {allPicks.length === 0 ? (
            <div className="ps-picks-empty">
              <div className="ps-picks-empty-icon">
                <IconHeart size={24} />
              </div>
              <h3>精选出片墙还是空的</h3>
              <p>
                在暗房工具栏、底部缩略条右上角或全屏放大镜中点击 <strong>「入精选墙 ♥」</strong>，就能把不同日期、不同场景里最满意的那几张沉淀到这里，随时跨组混搭打包或继续仿拍裂变。
              </p>
            </div>
          ) : (
            <div className="ps-picks-grid" data-testid="best-picks-grid">
              {filteredPicks.map((entry) => {
                const checked = selectedSet.has(entry.key);
                const isRemoving = removingKey === entry.key;
                const displayTitle =
                  entry.candidate.shotTitle || entry.shoot.sceneName || '精选成片';

                return (
                  <article
                    key={entry.key}
                    className={`ps-pick-card ${checked ? 'selected' : ''}`}
                  >
                    <div className="ps-pick-thumb-box">
                      <button
                        type="button"
                        className="ps-pick-thumb-btn"
                        aria-label={checked ? `取消勾选「${displayTitle}」` : `勾选「${displayTitle}」参与混搭`}
                        onClick={() => toggleSelect(entry.key)}
                      >
                        <img src={entry.candidate.imageUrl} alt={displayTitle} loading="lazy" />
                      </button>

                      {/* 左上角多选复选框（与主图按钮平级，无嵌套） */}
                      <button
                        type="button"
                        className={`ps-pick-check ${checked ? 'checked' : ''}`}
                        aria-label={checked ? '取消勾选此精选图' : '勾选此精选图参与混搭'}
                        aria-pressed={checked}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelect(entry.key);
                        }}
                      >
                        {checked && <IconCheck size={10} />}
                      </button>

                      {/* 右上角移出精选墙按钮 */}
                      <button
                        type="button"
                        className="ps-pick-unheart"
                        title="移出精选墙"
                        aria-label="移出精选墙"
                        disabled={isRemoving}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRemovePick(entry);
                        }}
                      >
                        <IconHeart size={11} filled />
                      </button>

                      {/* 左下角画幅标签 */}
                      <span className="ps-pick-ratio-tag">
                        {entry.candidate.aspectRatio || entry.shoot.aspectRatio}
                      </span>
                    </div>

                    <div className="ps-pick-meta">
                      <div className="ps-pick-source" title={entry.shoot.title}>
                        {entry.shoot.title}
                      </div>
                      <div className="ps-pick-shot-title" title={displayTitle}>
                        {displayTitle}
                      </div>

                      <div className="ps-pick-actions">
                        <button
                          type="button"
                          className="ps-pick-act-btn"
                          title="跳转定位回该写真组的暗房画布"
                          onClick={() => {
                            onLocateCandidate(entry.shoot.id, entry.candidate.id);
                            onClose();
                          }}
                        >
                          <IconSearch size={11} />
                          <span>定位原组</span>
                        </button>
                        <button
                          type="button"
                          className="ps-pick-act-btn accent"
                          title="将这张历史精选设为左侧仿拍氛围参考图，继续裂变同氛围新场景"
                          onClick={() => {
                            onUseAsStyleReference({
                              imageUrl: entry.candidate.imageUrl,
                              title: displayTitle,
                              shootTitle: entry.shoot.title,
                            });
                            onClose();
                          }}
                        >
                          <IconSparkles size={11} />
                          <span>做氛围参考仿拍</span>
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* 底部混搭交付栏 */}
        {allPicks.length > 0 && (
          <footer className="ps-picks-foot">
            <span className="ps-picks-foot-info">
              {selectedKeys.length > 0
                ? `已勾选 ${selectedKeys.length} 张跨组混搭（点击图片可多选）`
                : `未单独勾选，将打包当前视图全部 ${exportEntries.length} 张精选与清单`}
            </span>
            <button
              type="button"
              className="btn-flat primary"
              disabled={zipBusy || exportEntries.length === 0}
              onClick={() => void handleDownloadCrossZip()}
            >
              <IconDownload size={13} />
              {zipBusy
                ? '正在混搭打包 ZIP…'
                : `混搭打包 ZIP (${exportEntries.length}张)`}
            </button>
          </footer>
        )}
      </div>
    </div>
  );
};
