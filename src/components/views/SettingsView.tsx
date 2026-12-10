import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BellRing,
  CheckCircle2,
  Download,
  Fingerprint,
  History,
  KeyRound,
  Lock,
  Monitor,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useLanguage } from '../../context/LanguageContext';
import { ThemePreference, useTheme } from '../../context/ThemeContext';
import { SUPPORTED_CURRENCIES } from '../../lib/currency';
import {
  clearLocalVault,
  createEncryptedBackupBlob,
  decryptEncryptedBackupBlob,
  disablePassphraseProtection,
  enablePassphraseProtection,
  inspectVaultStorage,
  lockVaultSession,
} from '../../lib/encryption';
import {
  checkBiometricSupport,
  disableBiometricAppLock,
  enableBiometricAppLock,
  getNotificationPermissionStatus,
  isBiometricLockOptedIn,
  isNativeApp,
  requestAndRegisterNotifications,
} from '../../lib/mobile';
import { AppLanguage, WorkspaceData } from '../../types/finance';
import { LanguageSwitcher } from '../ui/LanguageSwitcher';
import {
  FieldLabel,
  inputClassName,
  Panel,
  primaryBtnClassName,
  secondaryBtnClassName,
} from '../ui/Primitives';

interface SettingsViewProps {
  data: WorkspaceData;
  onUpdateProfile: (payload: {
    displayName: string;
    avatarColor: string;
    currency: string;
    locale: string;
    themePreference: ThemePreference;
    vaultEncryptionEnabled: boolean;
    budgetAlertThreshold: number;
    weeklyDigestEnabled: boolean;
    dailyCheckinEnabled: boolean;
    dailyReminderTime: string;
    weeklyReviewFrequency: 'weekly' | 'biweekly' | 'off';
    weeklyReviewDay: number;
    smartRemindersEnabled: boolean;
  }) => Promise<void>;
  onRestoreBackup?: (backupData: unknown) => Promise<void>;
  onLockVault: () => void;
  onClearOfflineQueue?: () => Promise<void>;
  onBiometricPreferenceChanged?: (enabled: boolean) => void;
  onChangeLanguage?: (lang: AppLanguage) => Promise<void> | void;
  currentDeviceId?: string | null;
  onRevokeDevice?: (deviceId: string) => Promise<void>;
}

const AVATAR_COLORS = [
  '#0F2942',
  '#0F766E',
  '#059669',
  '#1D4ED8',
  '#475569',
  '#9333EA',
];

const LOCALES = [
  { value: 'en-US', label: 'English (US)' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'rw-RW', label: 'Kinyarwanda (RW)' },
  { value: 'fr-FR', label: 'Français (FR)' },
  { value: 'de-DE', label: 'Deutsch (DE)' },
  { value: 'es-ES', label: 'Español (ES)' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  data,
  onUpdateProfile,
  onRestoreBackup,
  onLockVault,
  onClearOfflineQueue,
  onBiometricPreferenceChanged,
  onChangeLanguage,
  currentDeviceId,
  onRevokeDevice,
}) => {
  const { user } = useAuth();
  const { preference, setPreference } = useTheme();
  const { dict, tr, formatLocale } = useLanguage();

  const [displayName, setDisplayName] = useState(data.profile.displayName);
  const [avatarColor, setAvatarColor] = useState(data.profile.avatarColor);
  const [currency, setCurrency] = useState(data.profile.currency);
  const [locale, setLocale] = useState(data.profile.locale);
  const [budgetThreshold, setBudgetThreshold] = useState(
    String(data.profile.budgetAlertThreshold)
  );
  const [weeklyDigest, setWeeklyDigest] = useState(data.profile.weeklyDigestEnabled);
  const [smartRemindersEnabled, setSmartRemindersEnabled] = useState(
    data.profile.smartRemindersEnabled
  );
  const [dailyCheckinEnabled, setDailyCheckinEnabled] = useState(
    data.profile.dailyCheckinEnabled
  );
  const [dailyReminderTime, setDailyReminderTime] = useState(
    data.profile.dailyReminderTime || '20:00'
  );
  const [weeklyReviewFrequency, setWeeklyReviewFrequency] = useState<'weekly' | 'biweekly' | 'off'>(
    data.profile.weeklyReviewFrequency || 'weekly'
  );
  const [weeklyReviewDay, setWeeklyReviewDay] = useState(
    typeof data.profile.weeklyReviewDay === 'number' ? data.profile.weeklyReviewDay : 0
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSaved, setProfileSaved] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [newPassphrase, setNewPassphrase] = useState('');
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [restoreRawJson, setRestoreRawJson] = useState('');
  const [restoreFileName, setRestoreFileName] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restorePreview, setRestorePreview] = useState<WorkspaceData | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [vaultStatusMsg, setVaultStatusMsg] = useState<string | null>(null);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [vaultVersion, setVaultVersion] = useState(0);
  const [bioAvailable, setBioAvailable] = useState(false);
  const [bioEnabled, setBioEnabled] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [notifPerm, setNotifPerm] = useState<'granted' | 'denied' | 'prompt'>('prompt');
  const [enablingNotif, setEnablingNotif] = useState(false);
  const [revokingDeviceId, setRevokingDeviceId] = useState<string | null>(null);
  const [deviceActionMsg, setDeviceActionMsg] = useState<string | null>(null);

  useEffect(() => {
    setDisplayName(data.profile.displayName);
    setAvatarColor(data.profile.avatarColor);
    setCurrency(data.profile.currency);
    setLocale(data.profile.locale);
    setBudgetThreshold(String(data.profile.budgetAlertThreshold));
    setWeeklyDigest(data.profile.weeklyDigestEnabled);
    setSmartRemindersEnabled(data.profile.smartRemindersEnabled);
    setDailyCheckinEnabled(data.profile.dailyCheckinEnabled);
    setDailyReminderTime(data.profile.dailyReminderTime || '20:00');
    setWeeklyReviewFrequency(data.profile.weeklyReviewFrequency || 'weekly');
    setWeeklyReviewDay(
      typeof data.profile.weeklyReviewDay === 'number' ? data.profile.weeklyReviewDay : 0
    );
  }, [data.profile]);

  useEffect(() => {
    let mounted = true;
    void checkBiometricSupport().then((info) => {
      if (mounted) setBioAvailable(info.available);
    });
    if (user) {
      void isBiometricLockOptedIn(user.uid).then((enabled) => {
        if (mounted) setBioEnabled(enabled);
      });
    }
    void getNotificationPermissionStatus().then((perm) => {
      if (mounted) setNotifPerm(perm);
    });
    return () => {
      mounted = false;
    };
  }, [user]);

  const inspection = useMemo(() => {
    void vaultVersion;
    return user ? inspectVaultStorage(user.uid) : null;
  }, [user, vaultVersion]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileSaved(false);
    setProfileError(null);
    try {
      await onUpdateProfile({
        displayName,
        avatarColor,
        currency,
        locale,
        themePreference: preference,
        vaultEncryptionEnabled: data.profile.vaultEncryptionEnabled,
        budgetAlertThreshold: Math.min(100, Math.max(10, Number(budgetThreshold) || 85)),
        weeklyDigestEnabled: weeklyDigest,
        dailyCheckinEnabled,
        dailyReminderTime,
        weeklyReviewFrequency,
        weeklyReviewDay,
        smartRemindersEnabled,
      });
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 3000);
    } catch (err: unknown) {
      setProfileError(err instanceof Error ? err.message : dict.errors.generic);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSetPassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || newPassphrase.length < 6) return;
    setVaultError(null);
    setVaultStatusMsg(null);
    try {
      await enablePassphraseProtection(user.uid, newPassphrase, data);
      setNewPassphrase('');
      setVaultVersion((v) => v + 1);
      setVaultStatusMsg(dict.settings.passphraseAppliedMsg);
    } catch (err: unknown) {
      setVaultError(err instanceof Error ? err.message : dict.errors.generic);
    }
  };

  const handleRemovePassphrase = async () => {
    if (!user) return;
    setVaultError(null);
    setVaultStatusMsg(null);
    try {
      await disablePassphraseProtection(user.uid, data);
      setVaultVersion((v) => v + 1);
      setVaultStatusMsg(dict.settings.revertedDeviceKeyMsg);
    } catch (err: unknown) {
      setVaultError(err instanceof Error ? err.message : dict.errors.generic);
    }
  };

  const handleClearVault = () => {
    if (!user) return;
    setVaultError(null);
    clearLocalVault(user.uid);
    if (onClearOfflineQueue) {
      void onClearOfflineQueue();
    }
    setVaultVersion((v) => v + 1);
    setVaultStatusMsg(dict.settings.cacheClearedMsg);
  };

  const handleToggleBiometric = async () => {
    if (!user) return;
    setBioBusy(true);
    setVaultError(null);
    setVaultStatusMsg(null);
    try {
      if (bioEnabled) {
        await disableBiometricAppLock(user.uid);
        setBioEnabled(false);
        onBiometricPreferenceChanged?.(false);
      } else {
        const ok = await enableBiometricAppLock(
          user.uid,
          dict.mobile.biometricPromptTitle,
          dict.mobile.biometricPromptReason
        );
        if (ok) {
          setBioEnabled(true);
          onBiometricPreferenceChanged?.(true);
          setVaultStatusMsg(dict.mobile.biometricEnabledStatus);
        } else {
          setVaultError(dict.mobile.biometricFailedMsg);
        }
      }
    } finally {
      setBioBusy(false);
    }
  };

  const handleEnableDeviceNotifications = async () => {
    setEnablingNotif(true);
    try {
      const res = await requestAndRegisterNotifications();
      setNotifPerm(res.permission);
    } finally {
      setEnablingNotif(false);
    }
  };

  const handleExportEncryptedBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backupPassphrase) return;
    setVaultError(null);
    setVaultStatusMsg(null);
    try {
      const blobJson = await createEncryptedBackupBlob(data, backupPassphrase);
      const blob = new Blob([blobJson], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `moplasc-backup-${new Date().toISOString().slice(0, 10)}.moplasc`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupPassphrase('');
      setVaultStatusMsg(dict.settings.exportDownloadedMsg);
    } catch (err: unknown) {
      setVaultError(err instanceof Error ? err.message : dict.errors.generic);
    }
  };

  const handleSelectRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setRestoreError(null);
    setRestorePreview(null);
    if (!file) {
      setRestoreRawJson('');
      setRestoreFileName('');
      return;
    }
    const text = await file.text();
    setRestoreRawJson(text);
    setRestoreFileName(file.name);
  };

  const handleVerifyBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setRestoreError(null);
    setRestorePreview(null);
    if (!restoreRawJson || !restorePassphrase) return;
    try {
      const decrypted = await decryptEncryptedBackupBlob<WorkspaceData>(
        restoreRawJson,
        restorePassphrase
      );
      if (!decrypted || !decrypted.household || !Array.isArray(decrypted.accounts)) {
        throw new Error(dict.settings.missingCollectionsErr);
      }
      setRestorePreview(decrypted);
    } catch (err) {
      setRestoreError(
        err instanceof Error ? err.message : dict.settings.unableDecryptErr
      );
    }
  };

  const handleConfirmRestore = async () => {
    if (!restorePreview || !onRestoreBackup) return;
    setRestoring(true);
    setRestoreError(null);
    try {
      await onRestoreBackup(restorePreview);
      setRestorePreview(null);
      setRestoreRawJson('');
      setRestoreFileName('');
      setRestorePassphrase('');
      setVaultStatusMsg(dict.settings.restoredSwitchMsg);
    } catch (err) {
      setRestoreError(
        err instanceof Error ? err.message : dict.settings.restoreFailedErr
      );
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="space-y-6">
      <Panel className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {dict.settings.languageTitle}
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {dict.settings.languageDesc}
          </p>
        </div>
        <div className="w-full md:w-80 shrink-0">
          <LanguageSwitcher
            onSelectLanguage={onChangeLanguage}
            compact={false}
            fullWidth
          />
        </div>
      </Panel>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* User Profile & Preferences */}
        <Panel className="lg:col-span-6 p-6">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {dict.settings.profilePrefsTitle}
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {dict.settings.profilePrefsDesc}
          </p>

          <form onSubmit={handleSaveProfile} className="mt-5 space-y-4">
            <div>
              <FieldLabel htmlFor="prof-email">{dict.settings.signedInEmailLabel}</FieldLabel>
              <input
                id="prof-email"
                disabled
                value={data.profile.email}
                className={`${inputClassName} opacity-70 cursor-not-allowed`}
              />
            </div>

            <div>
              <FieldLabel htmlFor="prof-name">{dict.settings.displayName}</FieldLabel>
              <input
                id="prof-name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className={inputClassName}
              />
            </div>

            <div>
              <FieldLabel>{dict.settings.avatarColor}</FieldLabel>
              <div className="flex items-center gap-2">
                {AVATAR_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAvatarColor(c)}
                    aria-label={tr(dict.settings.avatarColorAria, { color: c })}
                    className={`w-7 h-7 rounded-md cursor-pointer ${
                      avatarColor === c
                        ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-white dark:ring-offset-slate-900'
                        : ''
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <FieldLabel htmlFor="prof-curr">{dict.settings.currencyLabel}</FieldLabel>
                <select
                  id="prof-curr"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className={inputClassName}
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c} — {dict.sessionCurrency.names[c]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <FieldLabel htmlFor="prof-locale">{dict.settings.localeLabel}</FieldLabel>
                <select
                  id="prof-locale"
                  value={locale}
                  onChange={(e) => setLocale(e.target.value)}
                  className={inputClassName}
                >
                  {LOCALES.map((loc) => (
                    <option key={loc.value} value={loc.value}>
                      {loc.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <FieldLabel htmlFor="prof-threshold">
                {tr(dict.settings.budgetThresholdLabel, { pct: budgetThreshold })}
              </FieldLabel>
              <input
                id="prof-threshold"
                type="range"
                min="50"
                max="100"
                step="5"
                value={budgetThreshold}
                onChange={(e) => setBudgetThreshold(e.target.value)}
                className="w-full accent-emerald-600"
              />
            </div>

            <div>
              <FieldLabel>{dict.settings.themeLabel}</FieldLabel>
              <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(['light', 'dark', 'system'] as ThemePreference[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPreference(mode)}
                    className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      preference === mode
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {dict.settings.themes[mode]}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5 pt-1">
              <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={weeklyDigest}
                  onChange={(e) => setWeeklyDigest(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <span>{dict.settings.weeklyDigestLabel}</span>
              </label>
            </div>

            <div className="pt-4 mt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {dict.smartManual.remindersSectionTitle}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {dict.smartManual.remindersSectionDesc}
                </p>
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={smartRemindersEnabled}
                  onChange={(e) => setSmartRemindersEnabled(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <span>{dict.smartManual.smartRemindersToggle}</span>
              </label>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={dailyCheckinEnabled}
                  onChange={(e) => setDailyCheckinEnabled(e.target.checked)}
                  disabled={!smartRemindersEnabled}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-600 disabled:opacity-50"
                />
                <span>{dict.smartManual.dailyCheckinToggle}</span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <FieldLabel htmlFor="prof-daily-time">
                    {dict.smartManual.dailyReminderTimeLabel}
                  </FieldLabel>
                  <input
                    id="prof-daily-time"
                    type="time"
                    value={dailyReminderTime}
                    disabled={!smartRemindersEnabled || !dailyCheckinEnabled}
                    onChange={(e) => setDailyReminderTime(e.target.value)}
                    className={`${inputClassName} font-mono-num disabled:opacity-50`}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="prof-weekly-freq">
                    {dict.smartManual.weeklyReviewFreqLabel}
                  </FieldLabel>
                  <select
                    id="prof-weekly-freq"
                    value={weeklyReviewFrequency}
                    disabled={!smartRemindersEnabled}
                    onChange={(e) =>
                      setWeeklyReviewFrequency(e.target.value as 'weekly' | 'biweekly' | 'off')
                    }
                    className={`${inputClassName} disabled:opacity-50`}
                  >
                    <option value="weekly">{dict.smartManual.weeklyFreqWeekly}</option>
                    <option value="biweekly">{dict.smartManual.weeklyFreqBiweekly}</option>
                    <option value="off">{dict.smartManual.weeklyFreqOff}</option>
                  </select>
                </div>
                <div>
                  <FieldLabel htmlFor="prof-weekly-day">
                    {dict.smartManual.weeklyReviewDayLabel}
                  </FieldLabel>
                  <select
                    id="prof-weekly-day"
                    value={weeklyReviewDay}
                    disabled={!smartRemindersEnabled || weeklyReviewFrequency === 'off'}
                    onChange={(e) => setWeeklyReviewDay(Number(e.target.value))}
                    className={`${inputClassName} disabled:opacity-50`}
                  >
                    {dict.smartManual.weekdaysFull.map((dayName, idx) => (
                      <option key={idx} value={idx}>
                        {dayName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {dict.smartManual.noPressureNote}
              </p>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <BellRing className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>{dict.mobile.notificationsNativeTitle}</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {dict.mobile.notificationsNativeDesc}
                  </p>
                </div>
                {notifPerm === 'granted' ? (
                  <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    {dict.mobile.alertsEnabledStatus}
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={enablingNotif}
                    onClick={handleEnableDeviceNotifications}
                    className={`${secondaryBtnClassName} text-xs px-3 py-1.5`}
                  >
                    {notifPerm === 'denied'
                      ? dict.mobile.alertsDeniedStatus
                      : dict.mobile.enableMobileAlertsBtn}
                  </button>
                )}
              </div>
            </div>

            {profileError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
              >
                {profileError}
              </div>
            )}

            <div className="flex items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={savingProfile}
                className={primaryBtnClassName}
              >
                {savingProfile ? dict.common.saving : dict.settings.saveSettingsBtn}
              </button>
              {profileSaved && (
                <span className="text-xs text-emerald-700 dark:text-emerald-400">
                  {dict.common.saved}
                </span>
              )}
            </div>
          </form>
        </Panel>

        {/* Local Encryption Vault Controls */}
        <div className="lg:col-span-6 space-y-6">
          <Panel className="p-6">
            <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-4 h-4" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {dict.settings.vaultControlsTitle}
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {dict.settings.vaultControlsDesc}
            </p>

            {inspection && (
              <div className="mt-4 px-4 py-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  {dict.settings.keyModeLabel}
                </span>
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {inspection.isPassphraseProtected
                    ? dict.settings.pbkdf2Kdf
                    : dict.settings.deviceKeyKdf}
                </span>
              </div>
            )}

            {vaultStatusMsg && (
              <div className="mt-4 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300">
                {vaultStatusMsg}
              </div>
            )}
            {vaultError && (
              <div
                role="alert"
                className="mt-4 p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300"
              >
                {vaultError}
              </div>
            )}

            <form onSubmit={handleSetPassphrase} className="mt-5 space-y-3">
              <div>
                <FieldLabel htmlFor="vault-pass-set">
                  {inspection?.isPassphraseProtected
                    ? dict.settings.updatePassphraseLabel
                    : dict.settings.setPassphraseLabel}
                </FieldLabel>
                <div className="flex gap-2">
                  <input
                    id="vault-pass-set"
                    type="password"
                    minLength={6}
                    required
                    value={newPassphrase}
                    onChange={(e) => setNewPassphrase(e.target.value)}
                    placeholder={dict.settings.strongPassPlaceholder}
                    className={inputClassName}
                  />
                  <button
                    type="submit"
                    className={`${primaryBtnClassName} inline-flex items-center gap-1.5`}
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>{dict.settings.applyBtn}</span>
                  </button>
                </div>
              </div>
            </form>

            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              {inspection?.isPassphraseProtected && user && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      lockVaultSession(user.uid);
                      onLockVault();
                    }}
                    className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5`}
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{dict.settings.lockNowBtn}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRemovePassphrase}
                    className={`${secondaryBtnClassName} text-xs px-3 py-1.5`}
                  >
                    {dict.settings.revertDeviceKeyBtn}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={handleClearVault}
                className={`${secondaryBtnClassName} inline-flex items-center gap-1.5 text-xs px-3 py-1.5 text-rose-700 dark:text-rose-400`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{dict.settings.clearCacheBtn}</span>
              </button>
            </div>

            <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                  <Fingerprint className="w-4 h-4 text-[#0F2942] dark:text-emerald-400 shrink-0" />
                  <span>{dict.mobile.biometricTitle}</span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {bioAvailable || isNativeApp()
                    ? dict.mobile.biometricDesc
                    : dict.mobile.biometricUnavailableMsg}
                </p>
              </div>
              {bioAvailable && (
                <button
                  type="button"
                  disabled={bioBusy}
                  onClick={handleToggleBiometric}
                  className={`${
                    bioEnabled ? secondaryBtnClassName : primaryBtnClassName
                  } text-xs px-3 py-1.5 shrink-0`}
                >
                  {bioEnabled
                    ? dict.mobile.biometricDisableBtn
                    : dict.mobile.biometricEnableBtn}
                </button>
              )}
            </div>
          </Panel>

          <Panel className="p-6">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {dict.settings.exportTitle}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {dict.settings.exportDesc}
            </p>
            <form onSubmit={handleExportEncryptedBackup} className="mt-4 flex gap-2">
              <input
                type="password"
                minLength={6}
                required
                value={backupPassphrase}
                onChange={(e) => setBackupPassphrase(e.target.value)}
                placeholder={dict.settings.exportPassPlaceholder}
                className={inputClassName}
              />
              <button
                type="submit"
                className={`${secondaryBtnClassName} inline-flex items-center gap-1.5`}
              >
                <Download className="w-3.5 h-3.5" />
                <span>{dict.settings.exportBtn}</span>
              </button>
            </form>
          </Panel>

          <Panel className="p-6">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {dict.settings.verifyRestoreTitle}
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {dict.settings.verifyRestoreDesc}
            </p>

            <form onSubmit={handleVerifyBackup} className="mt-4 space-y-3">
              <div>
                <FieldLabel htmlFor="restore-backup-file">
                  {dict.settings.restoreFileInputLabel}
                </FieldLabel>
                <label
                  htmlFor="restore-backup-file"
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-600 dark:text-slate-300 cursor-pointer hover:border-[#0F2942] dark:hover:border-emerald-500 transition-colors"
                >
                  <span className="truncate">
                    {restoreFileName || dict.settings.chooseFilePlaceholder}
                  </span>
                  <Upload className="w-4 h-4 shrink-0 text-slate-400" />
                </label>
                <input
                  id="restore-backup-file"
                  type="file"
                  accept=".moplasc,.json"
                  onChange={handleSelectRestoreFile}
                  className="sr-only"
                />
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="password"
                  minLength={6}
                  required
                  value={restorePassphrase}
                  onChange={(e) => setRestorePassphrase(e.target.value)}
                  placeholder={dict.settings.restorePassPlaceholder}
                  className={inputClassName}
                />
                <button
                  type="submit"
                  disabled={!restoreRawJson || restorePassphrase.length < 6}
                  className={`${secondaryBtnClassName} inline-flex items-center justify-center gap-1.5 whitespace-nowrap`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{dict.settings.verifyDecryptBtn}</span>
                </button>
              </div>
            </form>

            {restoreError && (
              <div className="mt-3 p-3 rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{restoreError}</span>
              </div>
            )}

            {restorePreview && (
              <div className="mt-4 p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 space-y-3">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {tr(dict.settings.signatureVerified, {
                        name: restorePreview.household.name,
                      })}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                      {tr(dict.settings.backupSummaryCounts, {
                        accounts: restorePreview.accounts.length,
                        txs: restorePreview.transactions.length,
                        debts: (restorePreview.debts || []).length,
                        reservations: (restorePreview.reservations || []).length,
                        goals: (restorePreview.goals || []).length,
                      })}
                    </div>
                  </div>
                </div>

                {onRestoreBackup && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={restoring}
                      onClick={handleConfirmRestore}
                      className={primaryBtnClassName}
                    >
                      {restoring
                        ? dict.settings.restoringWorkspaceBtn
                        : dict.settings.confirmRestoreBtn}
                    </button>
                  </div>
                )}
              </div>
            )}
          </Panel>
        </div>
      </div>

      {/* Connected Devices & Cross-Device Audit Trail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Panel className="lg:col-span-6 p-6">
          <div className="flex items-center gap-2 text-[#0F2942] dark:text-emerald-400">
            <Smartphone className="w-4 h-4 shrink-0" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {dict.sync.devicesTitle}
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {dict.sync.devicesSubtitle}
          </p>

          {deviceActionMsg && (
            <div className="mt-3 p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-300">
              {deviceActionMsg}
            </div>
          )}

          <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
            {(data.devices ?? []).length === 0 ? (
              <p className="py-4 text-xs text-slate-500 dark:text-slate-400">
                {dict.sync.noDevices}
              </p>
            ) : (
              (data.devices ?? []).map((dev) => {
                const isCurrent = Boolean(currentDeviceId && dev.deviceId === currentDeviceId);
                const platformLabel =
                  dev.platform === 'android'
                    ? dict.sync.platformAndroid
                    : dev.platform === 'ios'
                      ? dict.sync.platformIos
                      : dict.sync.platformWeb;
                const Icon = dev.platform === 'web' ? Monitor : Smartphone;
                const formattedLastSeen = new Date(dev.lastSeenAt).toLocaleString(
                  formatLocale(data.profile.locale),
                  { dateStyle: 'medium', timeStyle: 'short' }
                );
                return (
                  <div
                    key={dev.id}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {dev.deviceName}
                          </span>
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {platformLabel}
                          </span>
                          {isCurrent && (
                            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                              · {dict.sync.currentDevice}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {dict.sync.lastSeenPrefix}: {formattedLastSeen}
                        </div>
                      </div>
                    </div>
                    {!isCurrent && onRevokeDevice && (
                      <button
                        type="button"
                        disabled={revokingDeviceId === dev.deviceId}
                        onClick={async () => {
                          setRevokingDeviceId(dev.deviceId);
                          setDeviceActionMsg(null);
                          try {
                            await onRevokeDevice(dev.deviceId);
                            setDeviceActionMsg(dict.sync.deviceRevokedToast);
                          } finally {
                            setRevokingDeviceId(null);
                          }
                        }}
                        className={`${secondaryBtnClassName} text-xs px-2.5 py-1.5 text-rose-700 dark:text-rose-400 shrink-0`}
                      >
                        {revokingDeviceId === dev.deviceId
                          ? dict.sync.revokingDevice
                          : dict.sync.revokeDevice}
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </Panel>

        <Panel className="lg:col-span-6 p-6">
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <History className="w-4 h-4 shrink-0" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {dict.sync.auditTrailTitle}
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {dict.sync.auditTrailSubtitle}
          </p>

          <div className="mt-4 max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {(data.auditLogs ?? []).length === 0 ? (
              <p className="py-4 text-xs text-slate-500 dark:text-slate-400">
                {dict.sync.noAuditLogs}
              </p>
            ) : (
              (data.auditLogs ?? []).slice(0, 20).map((entry) => {
                const platformLabel =
                  entry.platform === 'android'
                    ? dict.sync.platformAndroid
                    : entry.platform === 'ios'
                      ? dict.sync.platformIos
                      : dict.sync.platformWeb;
                return (
                  <div key={entry.id} className="py-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                        {entry.summary}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {platformLabel} · {entry.action}
                      </div>
                    </div>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 font-mono-num shrink-0">
                      {new Date(entry.createdAt).toLocaleString(
                        formatLocale(data.profile.locale),
                        { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
                      )}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
};
