import React, { useState } from 'react';
import { Check, Coins, LogOut } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import {
  normalizeCurrencyCode,
  SUPPORTED_CURRENCIES,
  SupportedCurrency,
} from '../../lib/currency';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import { Panel, primaryBtnClassName, secondaryBtnClassName } from '../ui/Primitives';

interface SessionCurrencyViewProps {
  defaultCurrency?: string | null;
  onConfirm: (currency: SupportedCurrency) => Promise<void>;
}

export const SessionCurrencyView: React.FC<SessionCurrencyViewProps> = ({
  defaultCurrency,
  onConfirm,
}) => {
  const { logout } = useAuth();
  const { dict } = useLanguage();
  const sc = dict.sessionCurrency;

  const initialCurrency = normalizeCurrencyCode(defaultCurrency, 'RWF') as SupportedCurrency;
  const [selected, setSelected] = useState<SupportedCurrency>(initialCurrency);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logoError, setLogoError] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await onConfirm(selected);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 bg-slate-50 dark:bg-slate-950">
      <Panel className="w-full max-w-xl p-6 sm:p-8">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {!logoError ? (
              <img
                src="/assets/aistudio/APP_ICON_7ee20eca.png"
                alt={dict.common.appName}
                referrerPolicy="no-referrer"
                onError={() => setLogoError(true)}
                className="w-9 h-9 rounded-lg object-cover shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-lg bg-[#0F2942] dark:bg-emerald-600 text-white font-bold flex items-center justify-center text-sm shrink-0">
                M
              </div>
            )}
            <div className="w-9 h-9 rounded-lg bg-[#0F2942]/10 dark:bg-emerald-500/15 flex items-center justify-center text-[#0F2942] dark:text-emerald-400">
              <Coins className="w-5 h-5" />
            </div>
          </div>
          <LanguageSwitcher compact />
        </div>

        <h1 className="mt-5 text-xl font-semibold text-slate-900 dark:text-slate-100">
          {sc.title}
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
          {sc.subtitle}
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-5">
          <div
            role="radiogroup"
            aria-label={sc.label}
            className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
          >
            {SUPPORTED_CURRENCIES.map((code) => {
              const isSelected = selected === code;
              const isDefault = initialCurrency === code;
              return (
                <button
                  key={code}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => setSelected(code)}
                  className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-[#0F2942] bg-[#0F2942]/5 dark:border-emerald-500 dark:bg-emerald-950/40'
                      : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold font-mono-num text-slate-900 dark:text-slate-100">
                        {code}
                      </span>
                      {isDefault && (
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          · {sc.currentBadge}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                      {sc.names[code]}
                    </div>
                  </div>
                  <div
                    className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 ${
                      isSelected
                        ? 'border-[#0F2942] bg-[#0F2942] text-white dark:border-emerald-500 dark:bg-emerald-500'
                        : 'border-slate-300 dark:border-slate-700'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                  </div>
                </button>
              );
            })}
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            {sc.sessionNote}
          </p>

          {error && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={saving}
              className={`${primaryBtnClassName} flex-1 py-2.5`}
            >
              {saving ? sc.savingBtn : sc.continueBtn}
            </button>
            <button
              type="button"
              onClick={logout}
              disabled={saving}
              className={`${secondaryBtnClassName} inline-flex items-center justify-center gap-2 py-2.5`}
            >
              <LogOut className="w-4 h-4" />
              <span>{dict.shell.signOut}</span>
            </button>
          </div>
        </form>
      </Panel>
    </div>
  );
};
