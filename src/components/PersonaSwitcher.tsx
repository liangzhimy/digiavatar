import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PersonaEntity } from '../types.js';
import {
  filterPersonasByQuery,
  getPersonaAvatarUrl,
  getPersonaRoleSummary,
  isPersonaFaceLocked,
} from '../utils/personaWorkspace.js';
import { IconCheck, IconChevronDown, IconLock, IconPlus, IconSearch } from './Icons.js';

export interface PersonaSwitcherProps {
  personas: PersonaEntity[];
  activePersona: PersonaEntity | null;
  onSelectPersona: (personaId: string) => void;
  onCreatePersona?: () => void;
  variant?: 'pill' | 'sidebar';
  disabled?: boolean;
  /** 可选自定义提示文本 */
  placeholder?: string;
  testId?: string;
}

interface PopoverCoords {
  top: number;
  left: number;
  width: number;
}

export const PersonaSwitcher: React.FC<PersonaSwitcherProps> = ({
  personas,
  activePersona,
  onSelectPersona,
  onCreatePersona,
  variant = 'pill',
  disabled = false,
  placeholder = '选择数字人',
  testId,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const updateCoords = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const desiredWidth = variant === 'sidebar' ? 276 : 296;
    const margin = 12;
    const clampedWidth = Math.min(desiredWidth, Math.max(220, window.innerWidth - margin * 2));
    const maxLeft = Math.max(margin, window.innerWidth - clampedWidth - margin);
    const left = Math.min(Math.max(margin, rect.left), maxLeft);
    const top = Math.min(rect.bottom + 8, Math.max(margin, window.innerHeight - 160));
    setCoords({ top, left, width: clampedWidth });
  }, [variant]);

  useLayoutEffect(() => {
    if (!open) {
      setCoords(null);
      return;
    }
    updateCoords();
  }, [open, updateCoords]);

  useEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    const onReposition = () => updateCoords();
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    const focusTimer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 20);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, updateCoords]);

  const filtered = useMemo(
    () => filterPersonasByQuery(personas, query),
    [personas, query]
  );

  const activeAvatar = getPersonaAvatarUrl(activePersona);
  const activeLocked = isPersonaFaceLocked(activePersona);
  const showSearch = personas.length >= 5;
  const resolvedTestId = testId || `persona-switcher-${variant}`;

  const handlePick = (personaId: string) => {
    setOpen(false);
    if (personaId !== activePersona?.id) {
      onSelectPersona(personaId);
    }
  };

  const popoverNode =
    open && coords ? (
      <div
        ref={popoverRef}
        className={`persona-switcher-popover variant-${variant}`}
        style={{
          position: 'fixed',
          top: coords.top,
          left: coords.left,
          width: coords.width,
        }}
        role="listbox"
        aria-label="切换数字人"
      >
        <div className="persona-switcher-head">
          <span className="persona-switcher-title">切换数字人</span>
          <span className="persona-switcher-count">共 {personas.length} 位</span>
        </div>

        {showSearch && (
          <div className="persona-switcher-search">
            <IconSearch size={13} />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索名字、赛道或标签…"
              aria-label="搜索数字人"
            />
          </div>
        )}

        <div className="persona-switcher-list">
          {filtered.length > 0 ? (
            filtered.map((p) => {
              const avatar = getPersonaAvatarUrl(p);
              const locked = isPersonaFaceLocked(p);
              const selected = p.id === activePersona?.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`persona-switcher-item ${selected ? 'active' : ''}`}
                  onClick={() => handlePick(p.id)}
                >
                  <span className="persona-switcher-item-avatar">
                    {avatar ? (
                      <img src={avatar} alt={p.name} />
                    ) : (
                      <span>{p.name.slice(0, 1)}</span>
                    )}
                  </span>
                  <span className="persona-switcher-item-meta">
                    <span className="persona-switcher-item-top">
                      <span className="persona-switcher-item-name">{p.name}</span>
                      {locked ? (
                        <span className="persona-switcher-badge locked" title="已锁定锁脸母版">
                          <IconLock size={9} /> 已锁脸
                        </span>
                      ) : (
                        <span className="persona-switcher-badge unlocked" title="尚未锁脸">
                          未锁脸
                        </span>
                      )}
                    </span>
                    <span className="persona-switcher-item-sub">
                      {getPersonaRoleSummary(p)}
                    </span>
                  </span>
                  {selected && (
                    <span className="lime-check-box" aria-hidden="true">
                      <IconCheck size={10} />
                    </span>
                  )}
                </button>
              );
            })
          ) : (
            <div className="persona-switcher-empty">
              {personas.length === 0 ? '还没有数字人，点击下方创建一个' : '没有找到匹配的数字人'}
            </div>
          )}
        </div>

        {onCreatePersona && (
          <div className="persona-switcher-foot">
            <button
              type="button"
              className="persona-switcher-create-btn"
              onClick={() => {
                setOpen(false);
                onCreatePersona();
              }}
            >
              <IconPlus size={13} />
              <span>新建数字人 / 个人 IP</span>
            </button>
          </div>
        )}
      </div>
    ) : null;

  return (
    <div
      className={`persona-switcher-wrap variant-${variant} ${open ? 'open' : ''}`}
      data-testid={`${resolvedTestId}-wrap`}
    >
      {variant === 'sidebar' ? (
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          className={`sidebar-persona-card ${open ? 'open' : ''}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          data-testid={resolvedTestId}
          title={activePersona ? `当前数字人：${activePersona.name}（点击切换）` : '选择或新建数字人'}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="sidebar-persona-avatar">
            {activeAvatar ? (
              <img src={activeAvatar} alt={activePersona?.name || ''} />
            ) : (
              <span>{activePersona ? activePersona.name.slice(0, 1) : '+'}</span>
            )}
            {activeLocked && (
              <span className="sidebar-persona-lock-dot" title="已锁脸">
                <IconCheck size={8} />
              </span>
            )}
          </span>
          <span className="sidebar-persona-info">
            <span className="sidebar-persona-kicker">当前数字人</span>
            <span className="sidebar-persona-name">
              {activePersona ? activePersona.name : placeholder}
            </span>
            <span className="sidebar-persona-sub">
              {activePersona ? getPersonaRoleSummary(activePersona) : '点击新建第一位数字人'}
            </span>
          </span>
          <span className={`persona-switcher-chevron ${open ? 'open' : ''}`} aria-hidden="true">
            <IconChevronDown size={14} />
          </span>
        </button>
      ) : (
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          className={`ps-ip-pill interactive ${open ? 'open' : ''}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          data-testid={resolvedTestId}
          title="点击切换当前数字人（留在当前工坊）"
          onClick={() => setOpen((v) => !v)}
        >
          <span className="ps-ip-pill-avatar">
            {activeAvatar ? (
              <img src={activeAvatar} alt={activePersona?.name || ''} />
            ) : (
              <span className="ps-ip-pill-fallback">
                {activePersona ? activePersona.name.slice(0, 1) : '?'}
              </span>
            )}
            {activeLocked && (
              <span className="ps-ip-pill-lock-dot" aria-hidden="true" />
            )}
          </span>
          <span className="ps-ip-pill-name">
            {activePersona ? activePersona.name : placeholder}
          </span>
          <span className={`persona-switcher-chevron ${open ? 'open' : ''}`} aria-hidden="true">
            <IconChevronDown size={12} />
          </span>
        </button>
      )}

      {popoverNode && typeof document !== 'undefined'
        ? createPortal(popoverNode, document.body)
        : popoverNode}
    </div>
  );
};
