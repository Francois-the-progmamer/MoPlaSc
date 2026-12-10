import { ApiError, apiRequest } from './api';
import { getNativePreference, removeNativePreference, setNativePreference } from './mobile';
import type { RecordScope } from '../types/finance';

const OFFLINE_QUEUE_PREFIX = 'moplasc_offline_tx_queue_v1_';
const QUEUE_KEYSTORE_DB = 'moplasc_offline_queue_keys';
const QUEUE_KEYSTORE_STORE = 'keys';

export interface OfflineTransactionPayload {
  accountId: number;
  toAccountId?: number | null;
  categoryId: number | null;
  type: 'expense' | 'income' | 'transfer';
  amount: number;
  merchant: string;
  date: string;
  status: 'cleared' | 'pending';
  scope: RecordScope;
  isRecurring: boolean;
  notes: string;
  deductFromSummaryId?: number | null;
}

export type OfflineDraftStatus = 'pending_sync' | 'sync_failed';

export interface OfflineTransactionDraft {
  clientRequestId: string;
  householdId: number | null;
  createdAt: string;
  updatedAt: string;
  status: OfflineDraftStatus;
  retryCount: number;
  lastError: string | null;
  payload: OfflineTransactionPayload;
}

interface EncryptedQueueEnvelope {
  version: 1;
  alg: 'AES-GCM';
  iv: string;
  ciphertext: string;
  updatedAt: string;
}

const memoryQueueKeys = new Map<string, CryptoKey>();

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function openQueueKeyDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(QUEUE_KEYSTORE_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(QUEUE_KEYSTORE_STORE)) {
        db.createObjectStore(QUEUE_KEYSTORE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getOrCreateQueueKey(uid: string): Promise<CryptoKey> {
  const mem = memoryQueueKeys.get(uid);
  if (mem) return mem;

  try {
    const db = await openQueueKeyDB();
    const existing = await new Promise<CryptoKey | null>((resolve, reject) => {
      const tx = db.transaction(QUEUE_KEYSTORE_STORE, 'readonly');
      const r = tx.objectStore(QUEUE_KEYSTORE_STORE).get(`q_${uid}`);
      r.onsuccess = () => resolve((r.result as CryptoKey) ?? null);
      r.onerror = () => reject(r.error);
    });
    if (existing) {
      memoryQueueKeys.set(uid, existing);
      return existing;
    }
  } catch {
    // Fallback below
  }

  const generated = await globalThis.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  memoryQueueKeys.set(uid, generated);

  try {
    const db = await openQueueKeyDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUEUE_KEYSTORE_STORE, 'readwrite');
      const r = tx.objectStore(QUEUE_KEYSTORE_STORE).put(generated, `q_${uid}`);
      r.onsuccess = () => resolve();
      r.onerror = () => reject(r.error);
    });
  } catch {
    // Key remains in memory when IndexedDB is unavailable
  }
  return generated;
}

function getStorageKey(uid: string): string {
  return `${OFFLINE_QUEUE_PREFIX}${uid}`;
}

export function generateClientRequestId(): string {
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `mob_${rand}`.slice(0, 64);
}

async function saveQueueItems(uid: string, items: OfflineTransactionDraft[]): Promise<void> {
  const storageKey = getStorageKey(uid);
  if (items.length === 0) {
    await removeNativePreference(storageKey);
    return;
  }

  const key = await getOrCreateQueueKey(uid);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(items));
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );
  const envelope: EncryptedQueueEnvelope = {
    version: 1,
    alg: 'AES-GCM',
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipherBuffer)),
    updatedAt: new Date().toISOString(),
  };
  await setNativePreference(storageKey, JSON.stringify(envelope));
}

export async function listOfflineQueue(uid: string): Promise<OfflineTransactionDraft[]> {
  const raw = await getNativePreference(getStorageKey(uid));
  if (!raw) return [];

  try {
    const parsed = JSON.parse(raw) as EncryptedQueueEnvelope;
    if (parsed.alg !== 'AES-GCM' || !parsed.iv || !parsed.ciphertext) {
      return [];
    }
    const key = await getOrCreateQueueKey(uid);
    const plain = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(parsed.iv) },
      key,
      fromBase64(parsed.ciphertext)
    );
    const items = JSON.parse(new TextDecoder().decode(plain)) as OfflineTransactionDraft[];
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export async function enqueueOfflineTransaction(
  uid: string,
  householdId: number | null,
  payload: OfflineTransactionPayload,
  initialError?: string
): Promise<OfflineTransactionDraft> {
  const existing = await listOfflineQueue(uid);
  const now = new Date().toISOString();
  const draft: OfflineTransactionDraft = {
    clientRequestId: generateClientRequestId(),
    householdId,
    createdAt: now,
    updatedAt: now,
    status: initialError ? 'sync_failed' : 'pending_sync',
    retryCount: initialError ? 1 : 0,
    lastError: initialError ?? null,
    payload,
  };
  await saveQueueItems(uid, [...existing, draft]);
  return draft;
}

export async function removeOfflineQueueItem(uid: string, clientRequestId: string): Promise<OfflineTransactionDraft[]> {
  const existing = await listOfflineQueue(uid);
  const next = existing.filter((d) => d.clientRequestId !== clientRequestId);
  await saveQueueItems(uid, next);
  return next;
}

export async function clearOfflineQueue(uid: string): Promise<void> {
  await removeNativePreference(getStorageKey(uid));
}

export interface FlushQueueSummary {
  syncedCount: number;
  failedCount: number;
  remaining: OfflineTransactionDraft[];
}

export async function flushOfflineQueue(
  uid: string,
  getIdToken: (forceRefresh?: boolean) => Promise<string>,
  fallbackHouseholdId: number | null
): Promise<FlushQueueSummary> {
  const current = await listOfflineQueue(uid);
  if (current.length === 0) {
    return { syncedCount: 0, failedCount: 0, remaining: [] };
  }

  let syncedCount = 0;
  let failedCount = 0;
  const remaining: OfflineTransactionDraft[] = [];

  for (const draft of current) {
    try {
      await apiRequest(
        '/api/transactions',
        getIdToken,
        {
          method: 'POST',
          headers: {
            'X-Idempotency-Key': draft.clientRequestId,
          },
          body: JSON.stringify({
            ...draft.payload,
            clientRequestId: draft.clientRequestId,
          }),
        },
        draft.householdId ?? fallbackHouseholdId
      );
      syncedCount += 1;
    } catch (err: unknown) {
      failedCount += 1;
      const errMsg =
        err instanceof ApiError || err instanceof Error
          ? err.message
          : 'Unable to sync offline draft.';
      remaining.push({
        ...draft,
        status: 'sync_failed',
        retryCount: draft.retryCount + 1,
        lastError: errMsg,
        updatedAt: new Date().toISOString(),
      });
    }
  }

  await saveQueueItems(uid, remaining);
  return { syncedCount, failedCount, remaining };
}

export function isLikelyOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof ApiError && err.status === 0) {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  if (
    err instanceof Error &&
    /failed to fetch|networkerror|network request failed|load failed|offline|err_internet_disconnected/i.test(
      err.message
    )
  ) {
    return true;
  }
  return false;
}
