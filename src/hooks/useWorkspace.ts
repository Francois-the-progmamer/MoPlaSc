import { useCallback, useEffect, useMemo, useState } from 'react';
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

const ACTIVE_WS_KEY = 'moplasc_active_workspace_id';

export function useWorkspace() {
  const { user, getIdToken, sessionCurrency } = useAuth();
  const { setPreference } = useTheme();
  const { syncProfileLanguage } = useLanguage();
  const [activeHouseholdId, setActiveHouseholdIdState] = useState<number | null>(() => {
    const saved = localStorage.getItem(ACTIVE_WS_KEY);
    return saved && Number.isInteger(Number(saved)) ? Number(saved) : null;
  });
  const [data, setData] = useState<WorkspaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [vaultLocked, setVaultLocked] = useState(false);

  const setActiveHouseholdId = useCallback((id: number) => {
    setActiveHouseholdIdState(id);
    localStorage.setItem(ACTIVE_WS_KEY, String(id));
  }, []);

  const refresh = useCallback(async (overrideHouseholdId?: number) => {
    if (!user) {
      setData(null);
      setLoading(false);
      return;
    }

    const targetWsId = overrideHouseholdId ?? activeHouseholdId;
    setError(null);
    const unlocked = isVaultUnlocked(user.uid);
    setVaultLocked(!unlocked);

    if (!unlocked) {
      setLoading(false);
      return;
    }

    try {
      const cached = await loadEncryptedVault<WorkspaceData>(user.uid);
      if (cached && (!targetWsId || cached.household?.id === targetWsId)) {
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
        await encryptAndStoreVault(user.uid, fresh);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load workspace.');
    } finally {
      setLoading(false);
    }
  }, [user, getIdToken, setPreference, syncProfileLanguage, activeHouseholdId, setActiveHouseholdId]);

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
