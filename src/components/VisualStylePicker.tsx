import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n/index.js';
import type {
  PersonaVisualStyle,
  VisualStyleCategory,
  VisualStylePresetPublic,
} from '../types.js';
import { IconCheck, IconPalette } from './Icons.js';

const CATEGORY_ORDER: VisualStyleCategory[] = ['realistic', 'cg', 'comic'];

export function resolveActiveStylePreset(
  styles: VisualStylePresetPublic[],
  value?: PersonaVisualStyle
): VisualStylePresetPublic | null {
  if (styles.length === 0) return null;
  if (value?.presetId) {
    const exact = styles.find((s) => s.id === value.presetId);
    if (exact) return exact;
  }
  if (value?.category) {
    const byCat = styles.find((s) => s.category === value.category);
    if (byCat) return byCat;
  }
  return styles.find((s) => s.isDefault) || styles.find((s) => s.category === 'realistic') || styles[0] || null;
}

interface VisualStyleInlinePickerProps {
  styles: VisualStylePresetPublic[];
  value: PersonaVisualStyle;
  onChange: (next: PersonaVisualStyle) => void;
}

export const VisualStyleInlinePicker: React.FC<VisualStyleInlinePickerProps> = ({
  styles,
  value,
  onChange,
}) => {
  const { t } = useI18n();
  const activePreset = useMemo(
    () => resolveActiveStylePreset(styles, value),
    [styles, value]
  );
  const activeCategory: VisualStyleCategory = activePreset?.category || value.category || 'realistic';

  const grouped = useMemo(() => {
    const map: Record<VisualStyleCategory, VisualStylePresetPublic[]> = {
      realistic: [],
      cg: [],
      comic: [],
    };
    for (const s of styles) {
      map[s.category].push(s);
    }
    return map;
  }, [styles]);

  const activeList = grouped[activeCategory];

  const handleSelectCategory = (cat: VisualStyleCategory) => {
    if (cat === activeCategory) return;
    const first = grouped[cat][0];
    if (first) {
      onChange({ category: first.category, presetId: first.id });
    } else {
      onChange({ category: cat, presetId: value.presetId });
    }
  };

  return (
    <div className="vstyle-inline">
      <div className="vstyle-cat-bar" role="tablist">
        {CATEGORY_ORDER.map((cat) => {
          const list = grouped[cat];
          const isActive = activeCategory === cat;
          const label =
            cat === 'cg'
              ? t('vstyle.catCg')
              : cat === 'comic'
                ? t('vstyle.catComic')
                : t('vstyle.catRealistic');
          return (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`vstyle-cat-btn ${isActive ? 'active' : ''}`}
              onClick={() => handleSelectCategory(cat)}
            >
              <span>{label}</span>
              {list.length > 1 && <span className="vstyle-cat-count">{list.length}</span>}
            </button>
          );
        })}
      </div>

      {activeList.length > 1 ? (
        <div className="vstyle-preset-grid">
          {activeList.map((preset) => {
            const selected = activePreset?.id === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                className={`vstyle-preset-card ${selected ? 'active' : ''}`}
                onClick={() => onChange({ category: preset.category, presetId: preset.id })}
              >
                <div className="vstyle-preset-top">
                  <span className="vstyle-preset-name">{preset.name}</span>
                  {selected && (
                    <span className="lime-check-box">
                      <IconCheck size={9} />
                    </span>
                  )}
                </div>
                {preset.tagline && (
                  <span className="vstyle-preset-sub">{preset.tagline}</span>
                )}
              </button>
            );
          })}
        </div>
      ) : (
        activePreset && (
          <div className="vstyle-single-note">
            <span>{activePreset.name}</span>
            {activePreset.tagline && <span className="vstyle-single-sep">·</span>}
            {activePreset.tagline && (
              <span className="vstyle-single-desc">{activePreset.tagline}</span>
            )}
          </div>
        )
      )}
    </div>
  );
};

interface VisualStyleTopbarSwitcherProps {
  styles: VisualStylePresetPublic[];
  value?: PersonaVisualStyle;
  disabled?: boolean;
  onSelect: (preset: VisualStylePresetPublic) => void;
}

export const VisualStyleTopbarSwitcher: React.FC<VisualStyleTopbarSwitcherProps> = ({
  styles,
  value,
  disabled,
  onSelect,
}) => {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const activePreset = useMemo(
    () => resolveActiveStylePreset(styles, value),
    [styles, value]
  );
  const [browseCat, setBrowseCat] = useState<VisualStyleCategory>(
    activePreset?.category || 'realistic'
  );
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activePreset) {
      setBrowseCat(activePreset.category);
    }
  }, [activePreset?.id]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const grouped = useMemo(() => {
    const map: Record<VisualStyleCategory, VisualStylePresetPublic[]> = {
      realistic: [],
      cg: [],
      comic: [],
    };
    for (const s of styles) {
      map[s.category].push(s);
    }
    return map;
  }, [styles]);

  if (styles.length === 0) return null;

  const isStylized = activePreset && activePreset.category !== 'realistic';
  const catShortLabel = (cat: VisualStyleCategory) =>
    cat === 'cg'
      ? t('vstyle.catCg')
      : cat === 'comic'
        ? t('vstyle.catComic')
        : t('vstyle.catRealistic');

  const triggerText = activePreset
    ? activePreset.category === 'realistic'
      ? activePreset.shortLabel
      : `${catShortLabel(activePreset.category)} · ${activePreset.shortLabel}`
    : t('vstyle.catRealistic');

  return (
    <div className="vstyle-topbar-wrap" ref={wrapRef}>
      <button
        type="button"
        disabled={disabled}
        className={`vstyle-trigger-pill ${isStylized ? 'stylized' : ''} ${open ? 'open' : ''}`}
        title={t('vstyle.switchTitle')}
        onClick={() => setOpen((v) => !v)}
      >
        <IconPalette size={13} />
        <span>{triggerText}</span>
      </button>

      {open && (
        <div className="vstyle-popover" role="dialog" aria-label={t('vstyle.label')}>
          <div className="vstyle-popover-head">
            <span className="vstyle-popover-title">{t('vstyle.label')}</span>
            <span className="vstyle-popover-hint">{t('vstyle.popoverHint')}</span>
          </div>

          <div className="vstyle-cat-bar" role="tablist">
            {CATEGORY_ORDER.map((cat) => {
              const list = grouped[cat];
              const isActive = browseCat === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`vstyle-cat-btn ${isActive ? 'active' : ''}`}
                  onClick={() => setBrowseCat(cat)}
                >
                  <span>{catShortLabel(cat)}</span>
                  {list.length > 1 && <span className="vstyle-cat-count">{list.length}</span>}
                </button>
              );
            })}
          </div>

          <div className="vstyle-popover-list">
            {grouped[browseCat].map((preset) => {
              const selected = activePreset?.id === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`vstyle-popover-item ${selected ? 'active' : ''}`}
                  onClick={() => {
                    setOpen(false);
                    if (preset.id !== activePreset?.id) {
                      onSelect(preset);
                    }
                  }}
                >
                  <div className="vstyle-popover-item-main">
                    <span className="vstyle-popover-item-name">{preset.name}</span>
                    {preset.tagline && (
                      <span className="vstyle-popover-item-sub">{preset.tagline}</span>
                    )}
                  </div>
                  {selected && (
                    <span className="lime-check-box">
                      <IconCheck size={10} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
