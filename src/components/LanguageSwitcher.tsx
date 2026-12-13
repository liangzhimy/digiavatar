import React, { useEffect, useRef, useState } from 'react';
import { SUPPORTED_LOCALES, useI18n } from '../i18n/index.js';
import { IconCheck, IconGlobe } from './Icons.js';

export const LanguageSwitcher: React.FC = () => {
  const { lang, setLang, t } = useI18n();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const current = SUPPORTED_LOCALES.find((l) => l.code === lang) || SUPPORTED_LOCALES[0]!;

  return (
    <div className="lang-switcher" ref={wrapRef}>
      <button
        type="button"
        className={`lang-pill-btn ${open ? 'active' : ''}`}
        title={t('stage.language')}
        aria-label={t('stage.language')}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <IconGlobe size={14} />
        <span>{current.shortLabel}</span>
      </button>

      {open && (
        <div className="lang-menu" role="menu">
          {SUPPORTED_LOCALES.map((item) => (
            <button
              key={item.code}
              type="button"
              role="menuitem"
              className={`lang-menu-item ${item.code === lang ? 'active' : ''}`}
              onClick={() => {
                setLang(item.code);
                setOpen(false);
              }}
            >
              <span>{item.nativeName}</span>
              {item.code === lang && <IconCheck size={12} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
