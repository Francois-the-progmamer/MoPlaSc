import React from 'react';
import { Globe } from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '../../i18n';
import { useLanguage } from '../../context/LanguageContext';
import { AppLanguage } from '../../types/finance';

interface LanguageSwitcherProps {
  onSelectLanguage?: (lang: AppLanguage) => void;
  compact?: boolean;
  fullWidth?: boolean;
}

export const LanguageSwitcher: React.FC<LanguageSwitcherProps> = ({
  onSelectLanguage,
  compact = true,
  fullWidth = false,
}) => {
  const { language, dict, setLanguage } = useLanguage();

  const handleSelect = (lang: AppLanguage) => {
    if (lang === language) return;
    setLanguage(lang);
    onSelectLanguage?.(lang);
  };

  return (
    <div
      className={`inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-900/90 p-0.5 ${
        fullWidth ? 'w-full justify-between' : ''
      }`}
      role="group"
      aria-label={dict.common.selectLanguage}
    >
      {!compact && (
        <span className="pl-2 pr-1 text-slate-500 dark:text-slate-400">
          <Globe className="w-3.5 h-3.5" />
        </span>
      )}
      {SUPPORTED_LANGUAGES.map((lang) => {
        const active = language === lang;
        return (
          <button
            key={lang}
            type="button"
            onClick={() => handleSelect(lang)}
            title={dict.languages[lang]}
            aria-pressed={active}
            className={`px-2 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
              fullWidth ? 'flex-1 text-center' : ''
            } ${
              active
                ? 'bg-slate-900 text-white dark:bg-emerald-600 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {compact ? dict.languageShort[lang] : dict.languages[lang]}
          </button>
        );
      })}
    </div>
  );
};
