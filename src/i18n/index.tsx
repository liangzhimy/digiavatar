import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  MESSAGES,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from './messages.js';

export { SUPPORTED_LOCALES, type SupportedLocale };

const LANG_STORAGE_KEY = 'musea-studio-lang';

interface I18nContextValue {
  lang: SupportedLocale;
  setLang: (next: SupportedLocale) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
  formatCategory: (rawCat: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function detectInitialLocale(): SupportedLocale {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY) as SupportedLocale | null;
    if (saved && saved in MESSAGES) return saved;
  } catch {
    // ignore storage errors
  }
  return 'zh-CN';
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<SupportedLocale>(detectInitialLocale);

  const setLang = useCallback((next: SupportedLocale) => {
    setLangState(next);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>): string => {
      const dict = MESSAGES[lang] || MESSAGES['zh-CN'];
      let template = dict[key] ?? MESSAGES.en[key] ?? MESSAGES['zh-CN'][key] ?? key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          template = template.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
        }
      }
      return template;
    },
    [lang]
  );

  const formatCategory = useCallback(
    (rawCat: string): string => {
      if (!rawCat) return t('cat.全部');
      const key = `cat.${rawCat}`;
      const dict = MESSAGES[lang] || MESSAGES['zh-CN'];
      return dict[key] ?? rawCat;
    },
    [lang, t]
  );

  useEffect(() => {
    const meta = SUPPORTED_LOCALES.find((l) => l.code === lang);
    if (meta) {
      document.documentElement.lang = meta.htmlLang;
    }
    document.title = t('app.title');
  }, [lang, t]);

  const value = useMemo(
    () => ({ lang, setLang, t, formatCategory }),
    [lang, setLang, t, formatCategory]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return ctx;
}
