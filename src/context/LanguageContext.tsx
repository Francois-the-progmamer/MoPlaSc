import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  dictionaries,
  interpolate,
  intlLocaleFor,
  normalizeLanguage,
  TranslationDictionary,
} from '../i18n';
import { AppLanguage } from '../types/finance';

const STORAGE_KEY = 'moplasc_language';

interface LanguageContextValue {
  language: AppLanguage;
  dict: TranslationDictionary;
  setLanguage: (lang: AppLanguage) => void;
  syncProfileLanguage: (lang?: string | null) => void;
  formatLocale: (profileLocale?: string) => string;
  tr: (template: string, vars?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function readStoredLanguage(): AppLanguage {
  try {
    return normalizeLanguage(localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'en';
  }
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [language, setLanguageState] = useState<AppLanguage>(readStoredLanguage);

  const applyLanguage = useCallback((next: AppLanguage) => {
    setLanguageState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const syncProfileLanguage = useCallback(
    (profileLang?: string | null) => {
      if (!profileLang) return;
      const normalized = normalizeLanguage(profileLang);
      setLanguageState((prev) => {
        if (prev === normalized) return prev;
        try {
          localStorage.setItem(STORAGE_KEY, normalized);
        } catch {
          // ignore
        }
        return normalized;
      });
    },
    []
  );

  const dict = dictionaries[language];

  useEffect(() => {
    document.documentElement.lang = language;
    document.title = dict.meta.appTitle;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) metaDesc.setAttribute('content', dict.meta.appDescription);
  }, [language, dict]);

  const formatLocale = useCallback(
    (profileLocale?: string) => intlLocaleFor(language, profileLocale),
    [language]
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      dict,
      setLanguage: applyLanguage,
      syncProfileLanguage,
      formatLocale,
      tr: interpolate,
    }),
    [language, dict, applyLanguage, syncProfileLanguage, formatLocale]
  );

  return (
    <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
  );
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within LanguageProvider');
  }
  return ctx;
}
