import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CandidateImage } from '../types.js';
import { IconCheck, IconClose, IconCompare, IconDownload, IconHeart } from './Icons.js';
import { PhotoCompareSlider } from './PhotoCompareSlider.js';

export interface PhotoLightboxModalProps {
  open: boolean;
  candidates: CandidateImage[];
  activeIndex: number;
  shootTitle: string;
  personaName: string;
  selectedIds: Set<string>;
  onClose: () => void;
  onChangeIndex: (nextIndex: number) => void;
  onToggleSelect: (candidateId: string) => void;
  onToggleFavorite?: (candidateId: string) => void;
}

type ZoomLevel = 'fit' | 1 | 1.5 | 2;

export const PhotoLightboxModal: React.FC<PhotoLightboxModalProps> = ({
  open,
  candidates,
  activeIndex,
  shootTitle,
  personaName,
  selectedIds,
  onClose,
  onChangeIndex,
  onToggleSelect,
  onToggleFavorite,
}) => {
  const [zoom, setZoom] = useState<ZoomLevel>('fit');
  const [compareMode, setCompareMode] = useState(false);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  const safeIndex =
    candidates.length > 0 ? Math.max(0, Math.min(activeIndex, candidates.length - 1)) : 0;
  const activeCandidate = candidates[safeIndex] || null;

  const parentCandidate = useMemo(() => {
    if (!activeCandidate?.parentCandidateId) return null;
    return candidates.find((c) => c.id === activeCandidate.parentCandidateId) || null;
  }, [activeCandidate, candidates]);

  const isSelected = activeCandidate ? selectedIds.has(activeCandidate.id) : false;

  // 切张或关闭时重置缩放、平移与对比态
  useEffect(() => {
    setZoom('fit');
    setPan({ x: 0, y: 0 });
    setCompareMode(false);
    setPanning(false);
  }, [safeIndex, open]);

  const goPrev = useCallback(() => {
    if (candidates.length <= 1) return;
    onChangeIndex((safeIndex - 1 + candidates.length) % candidates.length);
  }, [candidates.length, safeIndex, onChangeIndex]);

  const goNext = useCallback(() => {
    if (candidates.length <= 1) return;
    onChangeIndex((safeIndex + 1) % candidates.length);
  }, [candidates.length, safeIndex, onChangeIndex]);

  const selectZoom = useCallback((nextZoom: ZoomLevel) => {
    setCompareMode(false);
    setZoom(nextZoom);
    if (nextZoom === 'fit') {
      setPan({ x: 0, y: 0 });
    }
  }, []);

  const cycleZoom = useCallback(() => {
    setCompareMode(false);
    setZoom((prev) => {
      if (prev === 'fit') return 1;
      if (prev === 1 || prev === 1.5) return 2;
      setPan({ x: 0, y: 0 });
      return 'fit';
    });
  }, []);

  const toggleDoubleClickZoom = useCallback(() => {
    if (compareMode) return;
    setZoom((prev) => {
      if (prev === 'fit') return 1.5;
      setPan({ x: 0, y: 0 });
      return 'fit';
    });
  }, [compareMode]);

  const toggleCompare = useCallback(() => {
    if (!parentCandidate) return;
    setCompareMode((prev) => {
      const next = !prev;
      if (next) {
        setZoom('fit');
        setPan({ x: 0, y: 0 });
      }
      return next;
    });
  }, [parentCandidate]);

  // 键盘快捷键：←/→ 切图、Z 缩放、Space 对比原图、P 精选、Esc 关闭
  useEffect(() => {
    if (!open || !activeCandidate) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      const isSliderFocused = target?.getAttribute('role') === 'slider';

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft' && !isSliderFocused) {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight' && !isSliderFocused) {
        e.preventDefault();
        goNext();
      } else if (e.key === 'z' || e.key === 'Z') {
        e.preventDefault();
        cycleZoom();
      } else if (e.code === 'Space') {
        if (parentCandidate) {
          e.preventDefault();
          toggleCompare();
        }
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        onToggleSelect(activeCandidate.id);
      } else if ((e.key === 'h' || e.key === 'H') && onToggleFavorite) {
        e.preventDefault();
        onToggleFavorite(activeCandidate.id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    open,
    activeCandidate,
    parentCandidate,
    onClose,
    goPrev,
    goNext,
    cycleZoom,
    toggleCompare,
    onToggleSelect,
    onToggleFavorite,
  ]);

  if (!open || !activeCandidate) return null;

  const isZoomed = zoom !== 'fit';
  const zoomScale = zoom === 'fit' ? 1 : zoom === 1 ? 1.35 : zoom === 1.5 ? 1.75 : 2.35;

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isZoomed || compareMode) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setPanning(true);
    dragOriginRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panning || !dragOriginRef.current) return;
    const dx = e.clientX - dragOriginRef.current.x;
    const dy = e.clientY - dragOriginRef.current.y;
    setPan({
      x: dragOriginRef.current.panX + dx,
      y: dragOriginRef.current.panY + dy,
    });
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panning) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setPanning(false);
    dragOriginRef.current = null;
  };

  const afterLabel = activeCandidate.realismRefiner
    ? 'FLUX 真拍'
    : activeCandidate.editScope === 'whole_image_constrained'
      ? '微调版'
      : '精修版';

  return (
    <div
      className="ps-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="暗房看片放大镜"
      data-testid="photo-lightbox-modal"
      onClick={onClose}
    >
      {/* 顶部暗房工具栏 */}
      <header className="ps-lightbox-toolbar" onClick={(e) => e.stopPropagation()}>
        <div className="ps-lightbox-meta">
          <span className="ps-lightbox-index">
            {safeIndex + 1} / {candidates.length}
          </span>
          <span className="ps-lightbox-title">
            {activeCandidate.shotTitle || shootTitle}
          </span>
          {activeCandidate.shotType && (
            <span className="ps-lightbox-tag">{activeCandidate.shotType}</span>
          )}
          <span className="ps-lightbox-tag">{activeCandidate.aspectRatio}</span>
        </div>

        <div className="ps-lightbox-controls">
          <div className="ps-lightbox-zoom-group" role="group" aria-label="缩放比例">
            <button
              type="button"
              className={`ps-lb-seg ${!compareMode && zoom === 'fit' ? 'active' : ''}`}
              onClick={() => selectZoom('fit')}
            >
              适应
            </button>
            <button
              type="button"
              className={`ps-lb-seg ${!compareMode && zoom === 1 ? 'active' : ''}`}
              onClick={() => selectZoom(1)}
            >
              100%
            </button>
            <button
              type="button"
              className={`ps-lb-seg ${!compareMode && zoom === 2 ? 'active' : ''}`}
              onClick={() => selectZoom(2)}
            >
              200%
            </button>
          </div>

          {parentCandidate && (
            <button
              type="button"
              className={`ps-lb-btn ${compareMode ? 'active' : ''}`}
              title="切换分屏对比原图 (Space)"
              onClick={toggleCompare}
            >
              <IconCompare size={13} />
              <span>分屏对比</span>
            </button>
          )}

          {onToggleFavorite && (
            <button
              type="button"
              className={`ps-lb-btn fav ${activeCandidate.favorite ? 'favorited' : ''}`}
              title={
                activeCandidate.favorite
                  ? '移出跨组精选墙 (H)'
                  : '收入跨组精选墙 ♥ (H)'
              }
              onClick={() => onToggleFavorite(activeCandidate.id)}
            >
              <IconHeart size={13} filled={Boolean(activeCandidate.favorite)} />
              <span>{activeCandidate.favorite ? '已入精选墙' : '入精选墙'}</span>
            </button>
          )}

          <button
            type="button"
            className={`ps-lb-btn pick ${isSelected ? 'picked' : ''}`}
            title="切换精选入选 (P)"
            onClick={() => onToggleSelect(activeCandidate.id)}
          >
            <IconCheck size={13} />
            <span>{isSelected ? '已入选' : '精选入选'}</span>
          </button>

          <a
            className="ps-lb-btn"
            href={activeCandidate.imageUrl}
            download={`${personaName}-${activeCandidate.shotTitle || activeCandidate.id}.png`}
            title="下载当前高清原图"
          >
            <IconDownload size={13} />
            <span>下载</span>
          </a>

          <button
            type="button"
            className="ps-lb-close"
            title="关闭暗房 (Esc)"
            aria-label="关闭暗房"
            onClick={onClose}
          >
            <IconClose size={16} />
          </button>
        </div>
      </header>

      {/* 主看片舞台 */}
      <div
        className={`ps-lightbox-stage ${isZoomed ? 'zoomed' : ''} ${panning ? 'panning' : ''}`}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        onPointerCancel={handleStagePointerUp}
        onDoubleClick={toggleDoubleClickZoom}
      >
        {candidates.length > 1 && (
          <button
            type="button"
            className="ps-lightbox-nav prev"
            aria-label="上一张"
            title="上一张 (←)"
            onClick={(e) => {
              e.stopPropagation();
              goPrev();
            }}
          >
            ‹
          </button>
        )}

        <div className="ps-lightbox-canvas-box">
          {compareMode && parentCandidate ? (
            <PhotoCompareSlider
              beforeUrl={parentCandidate.imageUrl}
              afterUrl={activeCandidate.imageUrl}
              beforeLabel="原图"
              afterLabel={afterLabel}
              alt={activeCandidate.shotTitle || shootTitle}
              className="ps-lightbox-compare"
            />
          ) : (
            <img
              src={activeCandidate.imageUrl}
              alt={activeCandidate.shotTitle || shootTitle}
              className={`ps-lightbox-img ${isZoomed ? 'is-zoomed' : ''}`}
              draggable={false}
              style={
                isZoomed
                  ? {
                      transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoomScale})`,
                    }
                  : undefined
              }
            />
          )}
        </div>

        {candidates.length > 1 && (
          <button
            type="button"
            className="ps-lightbox-nav next"
            aria-label="下一张"
            title="下一张 (→)"
            onClick={(e) => {
              e.stopPropagation();
              goNext();
            }}
          >
            ›
          </button>
        )}
      </div>

      {/* 底部快捷键与镜头说明栏 */}
      <footer className="ps-lightbox-footer" onClick={(e) => e.stopPropagation()}>
        <span className="ps-lightbox-caption">
          {activeCandidate.sceneDetail || shootTitle}
        </span>
        <span className="ps-lightbox-hints">
          ←/→ 切图 · 双击或 Z 放大{isZoomed ? '（按住拖动平移）' : ''}
          {parentCandidate ? ' · Space 对比原图' : ''} · P 精选
          {onToggleFavorite ? ' · H 入精选墙' : ''} · Esc 关闭
        </span>
      </footer>
    </div>
  );
};
