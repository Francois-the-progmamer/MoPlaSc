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
  const { user, getIdToken, sessionCurrency } = useAuth();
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
  const refreshSeqRef = useRef(0);

  useEffect(() => {
    refreshSeqRef.current += 1;
    setData(null);
    setError(null);
    setVaultLocked(false);
    setActiveHouseholdIdState(readActiveWorkspaceId(currentUid ?? undefined));
  }, [currentUid]);

  const setActiveHouseholdId = useCallback(
    (id: number) => {
      setActiveHouseholdIdState(id);
      if (currentUid) {
        try {
          localStorage.setItem(`${ACTIVE_WS_PREFIX}${currentUid}`, String(id));
        } catch {
          // Ignore storage unavailability
        }
      }
    },
    [currentUid]
  );

  const refresh = useCallback(
    async (overrideHouseholdId?: number) => {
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
      setError(null);
      const unlocked = isVaultUnlocked(uid);
      setVaultLocked(!unlocked);

      if (!unlocked) {
        setLoading(false);
        return;
      }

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

      try {
        const fresh = await apiRequest<WorkspaceData>(
          '/api/workspace',
          getIdToken,
          {},
          targetWsId
        );
        if (seq !== refreshSeqRef.current) return;
        setData(fresh);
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
        setError(err instanceof Error ? err.message : 'Unable to load workspace.');
      } finally {
        if (seq === refreshSeqRef.current) {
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

  const mutate = useCallback(
    async <T,>(
      path: string,
      method: 'POST' | 'PATCH' | 'DELETE',
      body?: unknown,
      overrideHouseholdId?: number
    ): Promise<T> => {
      const result = await apiRequest<T>(
        path,
        getIdToken,
        {
          method,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        },
        overrideHouseholdId ?? activeHouseholdId
      );
      await refresh(overrideHouseholdId);
      return result;
    },
    [getIdToken, refresh, activeHouseholdId]
  );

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
    activeHouseholdId,
    setActiveHouseholdId,
    refresh,
    mutate,
  };
}
