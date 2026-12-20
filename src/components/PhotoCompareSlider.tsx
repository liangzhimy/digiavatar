import React, { useCallback, useRef, useState } from 'react';

export interface PhotoCompareSliderProps {
  beforeUrl: string;
  afterUrl: string;
  beforeLabel?: string;
  afterLabel?: string;
  aspectClassName?: string;
  alt?: string;
  initialPosition?: number;
  className?: string;
}

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, value));
}

export const PhotoCompareSlider: React.FC<PhotoCompareSliderProps> = ({
  beforeUrl,
  afterUrl,
  beforeLabel = '原图',
  afterLabel = '精修版',
  aspectClassName,
  alt = '原图与精修对比',
  initialPosition = 50,
  className,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<number>(() => clampPct(initialPosition));
  const [dragging, setDragging] = useState(false);

  const updatePositionFromClientX = useCallback((clientX: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPosition(clampPct(pct));
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    updatePositionFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    e.stopPropagation();
    updatePositionFromClientX(e.clientX);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setDragging(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      setPosition((prev) => clampPct(prev - 4));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      setPosition((prev) => clampPct(prev + 4));
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      setPosition(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      setPosition(100);
    }
  };

  const beforeDimmed = position < 18;
  const afterDimmed = position > 82;

  return (
    <div
      ref={containerRef}
      className={[
        'ps-compare-slider',
        dragging ? 'dragging' : '',
        aspectClassName || '',
        className || '',
      ]
        .filter(Boolean)
        .join(' ')}
      role="slider"
      tabIndex={0}
      aria-label={`${beforeLabel}与${afterLabel}分屏对比`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(position)}
      data-testid="photo-compare-slider"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={handleKeyDown}
    >
      {/* 底层：精修后成品（右侧露出） */}
      <img
        src={afterUrl}
        alt={`${alt} - ${afterLabel}`}
        className="ps-compare-img ps-compare-img-after"
        draggable={false}
      />

      {/* 顶层裁剪：原图（左侧露出） */}
      <div
        className="ps-compare-before-layer"
        style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
      >
        <img
          src={beforeUrl}
          alt={`${alt} - ${beforeLabel}`}
          className="ps-compare-img ps-compare-img-before"
          draggable={false}
        />
      </div>

      {/* 左上 / 右上磨砂标签（滑块靠近时自动降透防遮挡） */}
      <span
        className={`ps-compare-badge before ${beforeDimmed ? 'dimmed' : ''}`}
        aria-hidden="true"
      >
        {beforeLabel}
      </span>
      <span
        className={`ps-compare-badge after ${afterDimmed ? 'dimmed' : ''}`}
        aria-hidden="true"
      >
        {afterLabel}
      </span>

      {/* 竖向分割线与居中圆形双箭头把手 */}
      <div
        className="ps-compare-divider"
        style={{ left: `${position}%` }}
        aria-hidden="true"
      >
        <div className="ps-compare-handle">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="9 7 4 12 9 17" />
            <polyline points="15 7 20 12 15 17" />
          </svg>
        </div>
      </div>
    </div>
  );
};
