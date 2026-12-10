import React, { useEffect, useState } from 'react';
import { Fingerprint, Lock, LogOut } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { unlockVaultWithPassphrase } from '../../lib/encryption';
import {
  isBiometricLockOptedIn,
  isNativeApp,
  triggerHaptic,
  verifyBiometricIdentity,
} from '../../lib/mobile';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import {
  FieldLabel,
  inputClassName,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
} from '../ui/Primitives';

interface VaultLockViewProps {
  requirePassphrase?: boolean;
  onUnlocked: () => void;
}

export const VaultLockView: React.FC<VaultLockViewProps> = ({
  requirePassphrase = true,
  onUnlocked,
}) => {
  const { user, logout } = useAuth();
  const { dict, tr } = useLanguage();
  const [passphrase, setPassphrase] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [bioAvailable, setBioAvailable] = useState(false);

  useEffect(() => {
    if (!user || !isNativeApp()) return;
    void isBiometricLockOptedIn(user.uid).then((optedIn) => {
      setBioAvailable(optedIn);
    });
  }, [user]);

  const handleBiometricUnlock = async () => {
    if (!user) return;
    setChecking(true);
    setError(null);
    try {
      const res = await verifyBiometricIdentity(
        dict.mobile.biometricPromptTitle,
        dict.mobile.biometricPromptReason
      );
      if (!res.verified) {
        setError(dict.mobile.biometricFailedMsg);
        return;
      }

      if (requirePassphrase) {
        if (res.storedPassphrase) {
          const ok = await unlockVaultWithPassphrase(user.uid, res.storedPassphrase);
          if (ok) {
            void triggerHaptic('success');
            onUnlocked();
            return;
          }
        }
        setError(dict.vault.incorrectPassphrase);
      } else {
        void triggerHaptic('success');
        onUnlocked();
      }
    } catch {
      setError(dict.mobile.biometricFailedMsg);
    } finally {
      setChecking(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !passphrase) return;
    setChecking(true);
    setError(null);
    try {
      const ok = await unlockVaultWithPassphrase(user.uid, passphrase);
      if (ok) {
        void triggerHaptic('success');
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
    <div className="min-h-screen flex items-center justify-center p-6 safe-pt safe-pb bg-slate-50 dark:bg-slate-950">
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
          {requirePassphrase
            ? tr(dict.vault.passphrasePrompt, { email: user?.email || '' })
            : dict.mobile.biometricPromptReason}
        </p>

        {bioAvailable && (
          <div className="mt-5">
            <button
              type="button"
              disabled={checking}
              onClick={handleBiometricUnlock}
              className={`${primaryBtnClassName} w-full flex items-center justify-center gap-2 min-h-[44px]`}
            >
              <Fingerprint className="w-4 h-4" />
              <span>{dict.mobile.biometricUnlockBtn}</span>
            </button>
          </div>
        )}

        {requirePassphrase ? (
          <form onSubmit={handleUnlock} className="mt-6 space-y-4">
            <div>
              <FieldLabel htmlFor="vault-passphrase">{dict.vault.passphraseLabel}</FieldLabel>
              <input
                id="vault-passphrase"
                type="password"
                autoFocus={!bioAvailable}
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
                className={`${primaryBtnClassName} flex-1 min-h-[44px]`}
              >
                {checking ? dict.vault.decrypting : dict.vault.unlockVaultBtn}
              </button>
              <button
                type="button"
                onClick={logout}
                className={`${secondaryBtnClassName} flex items-center gap-2 min-h-[44px]`}
              >
                <LogOut className="w-4 h-4" />
                <span>{dict.vault.signOutBtn}</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-4 space-y-4">
            {error && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
            )}
            <button
              type="button"
              onClick={logout}
              className={`${secondaryBtnClassName} w-full flex items-center justify-center gap-2 min-h-[44px]`}
            >
              <LogOut className="w-4 h-4" />
              <span>{dict.vault.signOutBtn}</span>
            </button>
          </div>
        )}
      </Panel>
    </div>
  );
};
