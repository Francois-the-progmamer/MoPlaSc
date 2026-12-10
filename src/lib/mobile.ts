import { App as CapApp } from '@capacitor/app';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Keyboard, KeyboardResize } from '@capacitor/keyboard';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Network } from '@capacitor/network';
import { Preferences } from '@capacitor/preferences';
import { PushNotifications } from '@capacitor/push-notifications';
import { Share } from '@capacitor/share';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { AccessControl, BiometryType, NativeBiometric } from '@capgo/capacitor-native-biometric';
import type { NavSection } from '../types/finance';

const BIOMETRIC_OPT_IN_PREFIX = 'moplasc_biometric_lock_v1_';
const PUSH_TOKEN_KEY = 'moplasc_push_token_v1';
const BIOMETRIC_CREDENTIAL_SERVER = 'com.moplasc.app';
const VALID_SECTIONS: ReadonlySet<string> = new Set([
  'dashboard',
  'forecasting',
  'transactions',
  'reconciliation',
  'accounts',
  'reservations',
  'debts',
  'calendar',
  'budgets',
  'goals',
  'imports',
  'analytics',
  'assistant',
  'household',
  'settings',
]);

export type MobilePlatform = 'android' | 'ios' | 'web';

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function getMobilePlatform(): MobilePlatform {
  try {
    const p = Capacitor.getPlatform();
    if (p === 'android' || p === 'ios') return p;
    return 'web';
  } catch {
    return 'web';
  }
}

export async function triggerHaptic(kind: 'light' | 'medium' | 'success' = 'light'): Promise<void> {
  if (!isNativeApp()) return;
  try {
    if (kind === 'success') {
      await Haptics.notification({ type: NotificationType.Success });
    } else if (kind === 'medium') {
      await Haptics.impact({ style: ImpactStyle.Medium });
    } else {
      await Haptics.impact({ style: ImpactStyle.Light });
    }
  } catch {
    // Non-fatal on unsupported hardware
  }
}

export async function updateNativeStatusBar(isDark: boolean): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
    if (getMobilePlatform() === 'android') {
      await StatusBar.setBackgroundColor({
        color: isDark ? '#0F172A' : '#0F2942',
      });
    }
  } catch {
    // Ignore when status bar plugin is unavailable
  }
}

export async function initNativeChrome(isDark: boolean): Promise<void> {
  if (!isNativeApp()) return;
  await updateNativeStatusBar(isDark);
  try {
    if (getMobilePlatform() === 'ios') {
      await Keyboard.setResizeMode({ mode: KeyboardResize.Body });
      await Keyboard.setAccessoryBarVisible({ isVisible: true });
    }
  } catch {
    // Ignore keyboard resize unsupported errors
  }
  try {
    await SplashScreen.hide({ fadeOutDuration: 220 });
  } catch {
    // Ignore splash screen errors
  }
}

const DEVICE_ID_STORAGE_KEY = 'moplasc_device_id_v1';
let cachedDeviceId: string | null = null;

export async function getOrCreateDeviceId(): Promise<string> {
  if (cachedDeviceId) return cachedDeviceId;

  const existing = await getNativePreference(DEVICE_ID_STORAGE_KEY);
  if (existing && existing.trim().length >= 8) {
    cachedDeviceId = existing.trim().slice(0, 128);
    return cachedDeviceId;
  }

  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  const created = `${getMobilePlatform()}_${rand}`.slice(0, 128);
  cachedDeviceId = created;
  await setNativePreference(DEVICE_ID_STORAGE_KEY, created);
  return created;
}

export function getDeviceDisplayName(): string {
  const platform = getMobilePlatform();
  if (platform === 'android') return 'MoPlaSc Android';
  if (platform === 'ios') return 'MoPlaSc iPhone / iPad';

  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent || '';
    if (/Edg\//i.test(ua)) return 'Web Browser (Edge)';
    if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) return 'Web Browser (Chrome)';
    if (/Firefox\//i.test(ua)) return 'Web Browser (Firefox)';
    if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) return 'Web Browser (Safari)';
  }
  return 'Web Browser';
}

export function registerAndroidBackHandler(handler: () => boolean): () => void {
  if (!isNativeApp() || getMobilePlatform() !== 'android') {
    return () => {};
  }
  let active = true;
  let removeFn: (() => Promise<void>) | null = null;

  void CapApp.addListener('backButton', ({ canGoBack }) => {
    if (!active) return;
    const consumed = handler();
    if (consumed) return;
    if (canGoBack && typeof window !== 'undefined' && window.history.length > 1) {
      window.history.back();
      return;
    }
    void CapApp.minimizeApp().catch(() => {});
  })
    .then((handle) => {
      if (!active) {
        void handle.remove().catch(() => {});
      } else {
        removeFn = () => handle.remove();
      }
    })
    .catch(() => {});

  return () => {
    active = false;
    if (removeFn) {
      void removeFn().catch(() => {});
    }
  };
}

export function addAppResumeListener(onResume: () => void): () => void {
  let active = true;
  let removeNative: (() => Promise<void>) | null = null;

  const onVisibility = () => {
    if (active && typeof document !== 'undefined' && document.visibilityState === 'visible') {
      onResume();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }

  if (isNativeApp()) {
    void CapApp.addListener('appStateChange', ({ isActive }) => {
      if (active && isActive) {
        onResume();
      }
    })
      .then((handle) => {
        if (!active) {
          void handle.remove().catch(() => {});
        } else {
          removeNative = () => handle.remove();
        }
      })
      .catch(() => {});
  }

  return () => {
    active = false;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibility);
    }
    if (removeNative) {
      void removeNative().catch(() => {});
    }
  };
}

export async function getNetworkOnlineStatus(): Promise<boolean> {
  if (!isNativeApp()) {
    return typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
  }
  try {
    const status = await Network.getStatus();
    return Boolean(status.connected);
  } catch {
    return typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
  }
}

export function subscribeNetworkStatus(onChange: (connected: boolean) => void): () => void {
  let active = true;
  let nativeRemove: (() => Promise<void>) | null = null;

  const handleOnline = () => {
    if (active) onChange(true);
  };
  const handleOffline = () => {
    if (active) onChange(false);
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
  }

  if (isNativeApp()) {
    void Network.addListener('networkStatusChange', (status) => {
      if (active) onChange(Boolean(status.connected));
    })
      .then((handle) => {
        if (!active) {
          void handle.remove().catch(() => {});
        } else {
          nativeRemove = () => handle.remove();
        }
      })
      .catch(() => {});
  }

  return () => {
    active = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    }
    if (nativeRemove) {
      void nativeRemove().catch(() => {});
    }
  };
}

export async function setNativePreference(key: string, value: string): Promise<void> {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Ignore
  }
  if (isNativeApp()) {
    try {
      await Preferences.set({ key, value });
    } catch {
      // Ignore
    }
  }
}

export async function getNativePreference(key: string): Promise<string | null> {
  if (isNativeApp()) {
    try {
      const { value } = await Preferences.get({ key });
      if (value !== null) return value;
    } catch {
      // Fallback to localStorage
    }
  }
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export async function removeNativePreference(key: string): Promise<void> {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore
  }
  if (isNativeApp()) {
    try {
      await Preferences.remove({ key });
    } catch {
      // Ignore
    }
  }
}

export interface BiometricSupportInfo {
  available: boolean;
  labelType: 'face' | 'fingerprint' | 'biometric';
}

export async function checkBiometricSupport(): Promise<BiometricSupportInfo> {
  if (!isNativeApp()) {
    return { available: false, labelType: 'biometric' };
  }
  try {
    const res = await NativeBiometric.isAvailable({ useFallback: true });
    if (!res.isAvailable) {
      return { available: false, labelType: 'biometric' };
    }
    const labelType =
      res.biometryType === BiometryType.FACE_ID ||
      res.biometryType === BiometryType.FACE_AUTHENTICATION
        ? 'face'
        : res.biometryType === BiometryType.TOUCH_ID ||
            res.biometryType === BiometryType.FINGERPRINT
          ? 'fingerprint'
          : 'biometric';
    return { available: true, labelType };
  } catch {
    return { available: false, labelType: 'biometric' };
  }
}

export function isBiometricLockOptedInSync(uid: string): boolean {
  try {
    return localStorage.getItem(`${BIOMETRIC_OPT_IN_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export async function isBiometricLockOptedIn(uid: string): Promise<boolean> {
  const val = await getNativePreference(`${BIOMETRIC_OPT_IN_PREFIX}${uid}`);
  return val === '1';
}

export async function enableBiometricAppLock(
  uid: string,
  promptTitle: string,
  promptReason: string,
  optionalVaultPassphrase?: string
): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    await NativeBiometric.verifyIdentity({
      title: promptTitle,
      reason: promptReason,
      useFallback: true,
    });
    if (optionalVaultPassphrase) {
      await NativeBiometric.setCredentials({
        username: uid,
        password: optionalVaultPassphrase,
        server: BIOMETRIC_CREDENTIAL_SERVER,
        accessControl: AccessControl.BIOMETRY_ANY,
        title: promptTitle,
      });
    }
    await setNativePreference(`${BIOMETRIC_OPT_IN_PREFIX}${uid}`, '1');
    return true;
  } catch {
    return false;
  }
}

export async function disableBiometricAppLock(uid: string): Promise<void> {
  await removeNativePreference(`${BIOMETRIC_OPT_IN_PREFIX}${uid}`);
  if (isNativeApp()) {
    try {
      await NativeBiometric.deleteCredentials({ server: BIOMETRIC_CREDENTIAL_SERVER });
    } catch {
      // Ignore if none stored
    }
  }
}

export async function verifyBiometricIdentity(
  promptTitle: string,
  promptReason: string
): Promise<{ verified: boolean; storedPassphrase?: string }> {
  if (!isNativeApp()) return { verified: false };
  try {
    const saved = await NativeBiometric.isCredentialsSaved({
      server: BIOMETRIC_CREDENTIAL_SERVER,
    }).catch(() => ({ isSaved: false }));

    if (saved.isSaved) {
      try {
        const creds = await NativeBiometric.getSecureCredentials({
          server: BIOMETRIC_CREDENTIAL_SERVER,
          title: promptTitle,
          reason: promptReason,
        });
        if (creds?.password) {
          return { verified: true, storedPassphrase: creds.password };
        }
      } catch {
        // Fall through to standard verifyIdentity below
      }
    }

    await NativeBiometric.verifyIdentity({
      title: promptTitle,
      reason: promptReason,
      useFallback: true,
    });
    return { verified: true };
  } catch {
    return { verified: false };
  }
}

export interface CapturedReceiptFile {
  base64: string;
  mimeType: string;
  fileName: string;
  sizeBytes: number;
}

export async function captureReceiptDocument(): Promise<CapturedReceiptFile | null> {
  const photo = await Camera.getPhoto({
    quality: 82,
    allowEditing: false,
    resultType: CameraResultType.Base64,
    source: isNativeApp() ? CameraSource.Prompt : CameraSource.Photos,
    width: 1600,
    height: 1600,
  });

  if (!photo.base64String) {
    return null;
  }

  const ext = (photo.format || 'jpeg').toLowerCase() === 'png' ? 'png' : 'jpeg';
  const mimeType = ext === 'png' ? 'image/png' : 'image/jpeg';
  const estimatedBytes = Math.floor((photo.base64String.length * 3) / 4);
  if (estimatedBytes > 4.5 * 1024 * 1024) {
    throw new Error('Captured photo exceeds 4.5MB limit.');
  }

  return {
    base64: photo.base64String,
    mimeType,
    fileName: `moplasc-receipt-${new Date().toISOString().slice(0, 10)}.${ext === 'jpeg' ? 'jpg' : ext}`,
    sizeBytes: estimatedBytes,
  };
}

export async function shareMessageNatively(opts: {
  title?: string;
  text: string;
  dialogTitle?: string;
}): Promise<boolean> {
  try {
    const canShare = await Share.canShare().catch(() => ({ value: isNativeApp() }));
    if (!canShare.value && !isNativeApp()) {
      return false;
    }
    await Share.share({
      title: opts.title,
      text: opts.text,
      dialogTitle: opts.dialogTitle,
    });
    return true;
  } catch {
    return false;
  }
}

function resolveSectionFromDeepLink(rawUrl: string): NavSection | null {
  try {
    const parsed = new URL(rawUrl);
    const candidate = (parsed.hostname || parsed.pathname.replace(/^\/+/, '')).split('/')[0];
    if (VALID_SECTIONS.has(candidate)) {
      return candidate as NavSection;
    }
    if (candidate === 'home') return 'dashboard';
    if (candidate === 'bills') return 'calendar';
    if (candidate === 'repayments') return 'debts';
  } catch {
    // Ignore malformed URI
  }
  return null;
}

export async function getNotificationPermissionStatus(): Promise<'granted' | 'denied' | 'prompt'> {
  if (!isNativeApp()) {
    if (typeof Notification === 'undefined') return 'denied';
    return Notification.permission === 'default' ? 'prompt' : Notification.permission;
  }
  try {
    const status = await LocalNotifications.checkPermissions();
    if (status.display === 'granted') return 'granted';
    if (status.display === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'prompt';
  }
}

export async function requestAndRegisterNotifications(): Promise<{
  permission: 'granted' | 'denied' | 'prompt';
  pushToken?: string;
}> {
  if (!isNativeApp()) {
    if (typeof Notification !== 'undefined' && Notification.requestPermission) {
      const res = await Notification.requestPermission();
      return { permission: res === 'default' ? 'prompt' : res };
    }
    return { permission: 'denied' };
  }

  let localGranted = false;
  try {
    const perm = await LocalNotifications.requestPermissions();
    localGranted = perm.display === 'granted';
    if (localGranted && getMobilePlatform() === 'android') {
      await LocalNotifications.createChannel({
        id: 'moplasc_reminders',
        name: 'MoPlaSc Reminders',
        description: 'Bills, repayment due dates, and evening manual check-in reminders',
        importance: 3,
        vibration: true,
      }).catch(() => {});
    }
  } catch {
    // Continue to push check
  }

  let pushToken: string | undefined;
  try {
    const pushPerm = await PushNotifications.requestPermissions();
    if (pushPerm.receive === 'granted') {
      await PushNotifications.register().catch(() => {});
      const stored = await getNativePreference(PUSH_TOKEN_KEY);
      if (stored) pushToken = stored;
    }
  } catch {
    // Push registration requires FCM/APNs configuration; local reminders still work
  }

  return {
    permission: localGranted ? 'granted' : 'denied',
    pushToken,
  };
}

export function attachNativeAppListeners(
  onNavigateSection: (section: NavSection) => void
): () => void {
  if (!isNativeApp()) return () => {};
  const removers: Array<() => Promise<void>> = [];

  void CapApp.addListener('appUrlOpen', ({ url }) => {
    const section = resolveSectionFromDeepLink(url);
    if (section) onNavigateSection(section);
  })
    .then((h) => removers.push(() => h.remove()))
    .catch(() => {});

  void LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
    const sec = action.notification?.extra?.actionSection;
    if (typeof sec === 'string' && VALID_SECTIONS.has(sec)) {
      onNavigateSection(sec as NavSection);
    }
  })
    .then((h) => removers.push(() => h.remove()))
    .catch(() => {});

  void PushNotifications.addListener('registration', (token) => {
    if (token?.value) {
      void setNativePreference(PUSH_TOKEN_KEY, token.value);
    }
  })
    .then((h) => removers.push(() => h.remove()))
    .catch(() => {});

  void PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
    const sec = action.notification?.data?.actionSection;
    if (typeof sec === 'string' && VALID_SECTIONS.has(sec)) {
      onNavigateSection(sec as NavSection);
    }
  })
    .then((h) => removers.push(() => h.remove()))
    .catch(() => {});

  return () => {
    for (const rm of removers) {
      void rm().catch(() => {});
    }
  };
}

export async function syncLocalReminders(opts: {
  enabled: boolean;
  dailyCheckinEnabled: boolean;
  dailyReminderTime: string;
  dailyTitle: string;
  dailyBody: string;
  upcomingCommitments: Array<{
    id: number;
    title: string;
    body: string;
    dateIso: string;
    section: NavSection;
  }>;
}): Promise<void> {
  if (!isNativeApp()) return;
  try {
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') return;

    const pending = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
    const existingIds = pending.notifications
      .map((n) => n.id)
      .filter((id) => id === 1001 || (id >= 2000 && id < 2100));
    if (existingIds.length > 0) {
      await LocalNotifications.cancel({
        notifications: existingIds.map((id) => ({ id })),
      }).catch(() => {});
    }

    if (!opts.enabled) return;

    const notifications: Array<{
      id: number;
      title: string;
      body: string;
      channelId?: string;
      schedule: {
        at?: Date;
        on?: { hour: number; minute: number };
        repeats?: boolean;
        allowWhileIdle?: boolean;
      };
      extra: { actionSection: NavSection };
    }> = [];

    if (opts.dailyCheckinEnabled) {
      const [hStr, mStr] = (opts.dailyReminderTime || '20:00').split(':');
      const hour = Math.min(23, Math.max(0, Number(hStr) || 20));
      const minute = Math.min(59, Math.max(0, Number(mStr) || 0));
      notifications.push({
        id: 1001,
        title: opts.dailyTitle,
        body: opts.dailyBody,
        channelId: getMobilePlatform() === 'android' ? 'moplasc_reminders' : undefined,
        schedule: {
          on: { hour, minute },
          repeats: true,
          allowWhileIdle: true,
        },
        extra: { actionSection: 'dashboard' },
      });
    }

    const nowMs = Date.now();
    opts.upcomingCommitments.slice(0, 12).forEach((item, idx) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(item.dateIso)) return;
      const fireDate = new Date(`${item.dateIso}T09:00:00`);
      if (Number.isNaN(fireDate.getTime()) || fireDate.getTime() <= nowMs + 60_000) {
        return;
      }
      notifications.push({
        id: 2000 + idx,
        title: item.title,
        body: item.body,
        channelId: getMobilePlatform() === 'android' ? 'moplasc_reminders' : undefined,
        schedule: { at: fireDate, allowWhileIdle: true },
        extra: { actionSection: item.section },
      });
    });

    if (notifications.length > 0) {
      await LocalNotifications.schedule({ notifications }).catch(() => {});
    }
  } catch {
    // Non-fatal if OS rejects exact alarm or permissions
  }
}
