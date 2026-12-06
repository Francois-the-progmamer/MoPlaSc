import React, { useState } from 'react';
import { Lock, LogOut } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { unlockVaultWithPassphrase } from '../../lib/encryption';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import {
  FieldLabel,
  inputClassName,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
} from '../ui/Primitives';

export const VaultLockView: React.FC<{ onUnlocked: () => void }> = ({
  onUnlocked,
}) => {
  const { user, logout } = useAuth();
  const { dict, tr } = useLanguage();
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !passphrase) return;
    setChecking(true);
    setError(null);
    try {
      const ok = await unlockVaultWithPassphrase(user.uid, passphrase);
      if (ok) {
        onUnlocked();
      } else {
        setError(dict.vault.incorrectPassphrase);
      }
    } catch {
      setError(dict.vault.unableToUnlock);
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950">
      <Panel className="w-full max-w-md p-8">
        <div className="flex items-center justify-between gap-4">
          <div className="w-10 h-10 rounded-lg bg-[#0F2942]/10 dark:bg-emerald-500/15 flex items-center justify-center text-[#0F2942] dark:text-emerald-400">
            <Lock className="w-5 h-5" />
          </div>
          <LanguageSwitcher compact />
        </div>
        <h1 className="mt-4 text-xl font-semibold text-slate-900 dark:text-slate-100">
          {dict.vault.title}
        </h1>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
          {tr(dict.vault.passphrasePrompt, { email: user?.email || '' })}
        </p>

        <form onSubmit={handleUnlock} className="mt-6 space-y-4">
          <div>
            <FieldLabel htmlFor="vault-passphrase">{dict.vault.passphraseLabel}</FieldLabel>
            <input
              id="vault-passphrase"
              type="password"
              autoFocus
              required
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              placeholder={dict.vault.passphrasePlaceholder}
              className={inputClassName}
            />
          </div>

          {error && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
          )}

          <div className="flex items-center gap-3 pt-1">
            <button
              type="submit"
              disabled={checking || !passphrase}
              className={`${primaryBtnClassName} flex-1`}
            >
              {checking ? dict.vault.decrypting : dict.vault.unlockVaultBtn}
            </button>
            <button
              type="button"
              onClick={logout}
              className={`${secondaryBtnClassName} flex items-center gap-2`}
            >
              <LogOut className="w-4 h-4" />
              <span>{dict.vault.signOutBtn}</span>
            </button>
          </div>
        </form>
      </Panel>
    </div>
  );
};
