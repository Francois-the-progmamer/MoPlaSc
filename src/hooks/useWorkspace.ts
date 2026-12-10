import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useTheme } from '../context/ThemeContext';
import { apiRequest } from '../lib/api';
import {
  encryptAndStoreVault,
  isVaultUnlocked,
  loadEncryptedVault,
} from '../lib/encryption';
import {
  addAppResumeListener,
  getDeviceDisplayName,
  getMobilePlatform,
  getNetworkOnlineStatus,
  getOrCreateDeviceId,
  isBiometricLockOptedIn,
  isNativeApp,
  subscribeNetworkStatus,
} from '../lib/mobile';
import {
  clearOfflineQueue,
  enqueueOfflineTransaction,
  flushOfflineQueue,
  generateClientRequestId,
  listOfflineQueue,
  removeOfflineQueueItem,
  type FlushQueueSummary,
  type OfflineTransactionDraft,
  type OfflineTransactionPayload,
} from '../lib/offline-queue';
import {
  MoPlaScSyncClient,
  type SyncConnectionStatus,
} from '../lib/sync-client';
import { WorkspaceData } from '../types/finance';

const ACTIVE_WS_PREFIX = 'moplasc_active_workspace_id_';

function readActiveWorkspaceId(uid?: string): number | null {
  if (!uid) return null;
  try {
    const saved = localStorage.getItem(`${ACTIVE_WS_PREFIX}${uid}`);
    const parsed = Number(saved);
    return saved && Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function useWorkspace() {
  const { user, getIdToken, sessionCurrency, logout } = useAuth();
  const { setPreference } = useTheme();
  const { syncProfileLanguage } = useLanguage();
  const currentUid = user?.uid ?? null;
  const [activeHouseholdId, setActiveHouseholdIdState] = useState<number | null>(() =>
    readActiveWorkspaceId(currentUid ?? undefined)
  );
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [vaultLocked, setVaultLocked] = useState(false);
  const [biometricLocked, setBiometricLocked] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineTransactionDraft[]>([]);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncConnectionStatus>('connecting');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [revokedNotice, setRevokedNotice] = useState(false);

  const refreshSeqRef = useRef(0);
  const biometricCheckedUidRef = useRef<string | null>(null);
  const flushingRef = useRef(false);
  const syncVersionRef = useRef<number>(0);
  const syncClientRef = useRef<MoPlaScSyncClient | null>(null);
  const activeHouseholdIdRef = useRef<number | null>(activeHouseholdId);
  const deviceRegisteredForUidRef = useRef<string | null>(null);

  useEffect(() => {
    activeHouseholdIdRef.current = activeHouseholdId;
  }, [activeHouseholdId]);

  useEffect(() => {
    void getOrCreateDeviceId().then((id) => setDeviceId(id)).catch(() => {});
  }, []);

  useEffect(() => {
    refreshSeqRef.current += 1;
    setData(null);
    setError(null);
    setVaultLocked(false);
    setOfflineDrafts([]);
    syncVersionRef.current = 0;
    deviceRegisteredForUidRef.current = null;
    setActiveHouseholdIdState(readActiveWorkspaceId(currentUid ?? undefined));

    if (!currentUid) {
      setBiometricLocked(false);
      biometricCheckedUidRef.current = null;
      return;
    }

    setRevokedNotice(false);

    if (isNativeApp() && biometricCheckedUidRef.current !== currentUid) {
      biometricCheckedUidRef.current = currentUid;
      void isBiometricLockOptedIn(currentUid).then((optedIn) => {
        if (optedIn) {
          setBiometricLocked(true);
        }
      });
    }

    void listOfflineQueue(currentUid).then((drafts) => {
      setOfflineDrafts(drafts);
    });
  }, [currentUid]);

  useEffect(() => {
    void getNetworkOnlineStatus().then((online) => {
      setIsOnline(online);
      if (!online) setSyncStatus('offline');
    });
    const unsubscribe = subscribeNetworkStatus((connected) => {
      setIsOnline(connected);
      if (!connected) {
        setSyncStatus('offline');
      } else {
        syncClientRef.current?.reconnectNow();
      }
    });
    return unsubscribe;
  }, []);

  const setActiveHouseholdId = useCallback(
    (id: number) => {
      setActiveHouseholdIdState(id);
      activeHouseholdIdRef.current = id;
      if (currentUid) {
        try {
          localStorage.setItem(`${ACTIVE_WS_PREFIX}${currentUid}`, String(id));
        } catch {
          // Ignore storage unavailability
        }
      }
      syncClientRef.current?.switchHousehold(id);
    },
    [currentUid]
  );

  const refresh = useCallback(
    async (overrideHouseholdId?: number, silent = false) => {
      const seq = ++refreshSeqRef.current;
      if (!user) {
        setData(null);
        setError(null);
        setVaultLocked(false);
        setLoading(false);
        return;
      }

      const uid = user.uid;
      const targetWsId =
        overrideHouseholdId ?? activeHouseholdId ?? readActiveWorkspaceId(uid);
      if (!silent) {
        setError(null);
      }
      const unlocked = isVaultUnlocked(uid);
      setVaultLocked(!unlocked);

      if (!unlocked) {
        setLoading(false);
        return;
      }

      if (!silent) {
        try {
          const cached = await loadEncryptedVault<WorkspaceData>(uid);
          if (
            seq === refreshSeqRef.current &&
            cached &&
            (!targetWsId || cached.household?.id === targetWsId)
          ) {
            setData(cached);
          }
        } catch {
          // Ignore stale local cache
        }
      }

      try {
        const fresh = await apiRequest<WorkspaceData>(
          '/api/workspace',
          getIdToken,
          {},
          targetWsId
        );
        if (seq !== refreshSeqRef.current) return;
        setData(fresh);
        setLastSyncedAt(new Date().toISOString());
        if (typeof fresh.household?.syncVersion === 'number') {
          syncVersionRef.current = fresh.household.syncVersion;
        }
        if (fresh.household?.id && fresh.household.id !== activeHouseholdId) {
          setActiveHouseholdId(fresh.household.id);
        }
        if (fresh.profile?.language) {
          syncProfileLanguage(fresh.profile.language);
        }
        if (fresh.profile?.themePreference) {
          const savedLocal = localStorage.getItem('moplasc_theme_pref');
          if (!savedLocal) {
            setPreference(fresh.profile.themePreference);
          }
        }
        if (fresh.profile?.vaultEncryptionEnabled !== false) {
          await encryptAndStoreVault(uid, fresh);
        }
      } catch (err: unknown) {
        if (seq !== refreshSeqRef.current) return;
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Unable to load workspace.');
        }
      } finally {
        if (seq === refreshSeqRef.current && !silent) {
          setLoading(false);
        }
      }
    },
    [user, getIdToken, setPreference, syncProfileLanguage, activeHouseholdId, setActiveHouseholdId]
  );

  useEffect(() => {
    setLoading(true);
    refresh();
  }, [refresh]);

  const handleRemoteRevoked = useCallback(() => {
    setRevokedNotice(true);
    syncClientRef.current?.close();
    syncClientRef.current = null;
    void logout();
  }, [logout]);

  // Listen for API-level revocation events (401 DEVICE_REVOKED)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onRevokedEvent = () => {
      handleRemoteRevoked();
    };
    window.addEventListener('moplasc:device-revoked', onRevokedEvent);
    return () => {
      window.removeEventListener('moplasc:device-revoked', onRevokedEvent);
    };
  }, [handleRemoteRevoked]);

  // Register device session + attach real-time WebSocket sync client + foreground resume listener
  useEffect(() => {
    if (!currentUid || vaultLocked || biometricLocked) {
      syncClientRef.current?.close();
      syncClientRef.current = null;
      return;
    }

    let cancelled = false;

    const registerDevice = async () => {
      if (deviceRegisteredForUidRef.current === currentUid) return;
      try {
        const resolvedId = await getOrCreateDeviceId();
        if (cancelled) return;
        setDeviceId(resolvedId);
        await apiRequest(
          '/api/devices/register',
          getIdToken,
          {
            method: 'POST',
            body: JSON.stringify({
              deviceId: resolvedId,
              deviceName: getDeviceDisplayName(),
              platform: getMobilePlatform(),
              appVersion: '1.0.0',
            }),
          },
          activeHouseholdIdRef.current
        );
        deviceRegisteredForUidRef.current = currentUid;
      } catch {
        // Non-fatal if offline; device will register when online
      }
    };

    void registerDevice();

    const client = new MoPlaScSyncClient({
      getIdToken,
      getHouseholdId: () => activeHouseholdIdRef.current,
      onStatusChange: (nextStatus) => {
        if (!cancelled) setSyncStatus(nextStatus);
      },
      onSyncAck: (info) => {
        if (cancelled) return;
        if (info.serverTime) setLastSyncedAt(info.serverTime);
        if (
          typeof info.syncVersion === 'number' &&
          info.syncVersion > syncVersionRef.current
        ) {
          void refresh(undefined, true);
        }
      },
      onWorkspaceUpdated: (event) => {
        if (cancelled) return;
        if (
          typeof event.syncVersion === 'number' &&
          event.syncVersion <= syncVersionRef.current &&
          event.sourceDeviceId === deviceId
        ) {
          return;
        }
        void refresh(undefined, true);
      },
      onDeviceRevoked: () => {
        if (!cancelled) handleRemoteRevoked();
      },
    });

    syncClientRef.current = client;
    client.connect();

    const removeResumeListener = addAppResumeListener(() => {
      if (cancelled) return;
      client.reconnectNow();
      void apiRequest<{ syncVersion: number; serverTime: string }>(
        '/api/sync/status',
        getIdToken,
        {},
        activeHouseholdIdRef.current
      )
        .then((status) => {
          if (cancelled) return;
          setLastSyncedAt(status.serverTime);
          if (status.syncVersion > syncVersionRef.current) {
            void refresh(undefined, true);
          }
        })
        .catch(() => {});
    });

    return () => {
      cancelled = true;
      removeResumeListener();
      client.close();
      if (syncClientRef.current === client) {
        syncClientRef.current = null;
      }
    };
  }, [currentUid, vaultLocked, biometricLocked, getIdToken, refresh, handleRemoteRevoked, deviceId]);

  const mutate = useCallback(
    async <T,>(
      path: string,
      method: 'POST' | 'PATCH' | 'DELETE',
      body?: unknown,
      overrideHouseholdId?: number
    ): Promise<T> => {
      const idempotencyHeaders: Record<string, string> =
        method === 'POST' ? { 'X-Idempotency-Key': generateClientRequestId() } : {};
      const result = await apiRequest<T>(
        path,
        getIdToken,
        {
          method,
          headers: idempotencyHeaders,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        },
        overrideHouseholdId ?? activeHouseholdId
      );
      await refresh(overrideHouseholdId, true);
      return result;
    },
    [getIdToken, refresh, activeHouseholdId]
  );

  const revokeDevice = useCallback(
    async (targetDeviceId: string) => {
      await apiRequest(
        `/api/devices/${encodeURIComponent(targetDeviceId)}/revoke`,
        getIdToken,
        { method: 'POST' },
        activeHouseholdId
      );
      await refresh(undefined, true);
    },
    [getIdToken, activeHouseholdId, refresh]
  );

  const queueOfflineTransaction = useCallback(
    async (
      payload: OfflineTransactionPayload,
      errorMsg?: string
    ): Promise<OfflineTransactionDraft | null> => {
      if (!currentUid) return null;
      const draft = await enqueueOfflineTransaction(
        currentUid,
        activeHouseholdId,
        payload,
        errorMsg
      );
      const next = await listOfflineQueue(currentUid);
      setOfflineDrafts(next);
      return draft;
    },
    [currentUid, activeHouseholdId]
  );

  const discardOfflineDraft = useCallback(
    async (clientRequestId: string) => {
      if (!currentUid) return;
      const next = await removeOfflineQueueItem(currentUid, clientRequestId);
      setOfflineDrafts(next);
    },
    [currentUid]
  );

  const clearWorkspaceOfflineQueue = useCallback(async () => {
    if (!currentUid) return;
    await clearOfflineQueue(currentUid);
    setOfflineDrafts([]);
  }, [currentUid]);

  const syncOfflineDrafts = useCallback(async (): Promise<FlushQueueSummary> => {
    if (!currentUid || flushingRef.current) {
      return { syncedCount: 0, failedCount: 0, remaining: offlineDrafts };
    }
    flushingRef.current = true;
    setSyncingOffline(true);
    try {
      const summary = await flushOfflineQueue(
        currentUid,
        getIdToken,
        activeHouseholdId
      );
      setOfflineDrafts(summary.remaining);
      if (summary.syncedCount > 0) {
        await refresh(undefined, true);
      }
      return summary;
    } finally {
      flushingRef.current = false;
      setSyncingOffline(false);
    }
  }, [currentUid, offlineDrafts, getIdToken, activeHouseholdId, refresh]);

  // Auto-sync queued offline drafts when network returns
  useEffect(() => {
    if (isOnline && currentUid && offlineDrafts.length > 0 && !vaultLocked && !biometricLocked) {
      void syncOfflineDrafts();
    }
  }, [isOnline, currentUid, offlineDrafts.length, vaultLocked, biometricLocked, syncOfflineDrafts]);

  const effectiveData = useMemo(() => {
    if (!data) return null;
    if (!sessionCurrency || data.profile.currency === sessionCurrency) {
      return data;
    }
    return {
      ...data,
      profile: {
        ...data.profile,
        currency: sessionCurrency,
      },
    };
  }, [data, sessionCurrency]);

  return {
    data: effectiveData,
    loading,
    error,
    vaultLocked,
    setVaultLocked,
    biometricLocked,
    setBiometricLocked,
    isOnline,
    offlineDrafts,
    syncingOffline,
    syncStatus: isOnline ? syncStatus : 'offline',
    lastSyncedAt,
    deviceId,
    revokedNotice,
    clearRevokedNotice: () => setRevokedNotice(false),
    revokeDevice,
    queueOfflineTransaction,
    discardOfflineDraft,
    clearWorkspaceOfflineQueue,
    syncOfflineDrafts,
    activeHouseholdId,
    setActiveHouseholdId,
    refresh,
    mutate,
  };
}
