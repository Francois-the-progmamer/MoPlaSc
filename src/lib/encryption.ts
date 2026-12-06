const VAULT_STORAGE_PREFIX = 'moplasc_encrypted_vault_v1_';
const KEYSTORE_DB_NAME = 'moplasc_secure_keystore';
const KEYSTORE_STORE_NAME = 'keys';
const PBKDF2_ITERATIONS = 150000;

export interface EncryptedEnvelope {
  version: 1;
  alg: 'AES-GCM';
  kdf: 'device-key' | 'pbkdf2-sha256';
  salt?: string;
  iv: string;
  ciphertext: string;
  updatedAt: string;
}

export interface VaultInspection {
  hasEncryptedStore: boolean;
  algorithm: string;
  kdfMode: 'device-key' | 'pbkdf2-sha256' | 'none';
  ciphertextBytes: number;
  ciphertextPreview: string;
  updatedAt: string | null;
  isPassphraseProtected: boolean;
  isUnlocked: boolean;
}

// In-memory key cache (never serialized to localStorage or sessionStorage)
const memoryKeys = new Map<string, CryptoKey>();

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

function openKeystoreDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(KEYSTORE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(KEYSTORE_STORE_NAME)) {
        db.createObjectStore(KEYSTORE_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getStoredDeviceKey(uid: string): Promise<CryptoKey | null> {
  try {
    const db = await openKeystoreDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(KEYSTORE_STORE_NAME, 'readonly');
      const req = tx.objectStore(KEYSTORE_STORE_NAME).get(`device_${uid}`);
      req.onsuccess = () => resolve((req.result as CryptoKey) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function saveStoredDeviceKey(uid: string, key: CryptoKey): Promise<void> {
  try {
    const db = await openKeystoreDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(KEYSTORE_STORE_NAME, 'readwrite');
      const req = tx.objectStore(KEYSTORE_STORE_NAME).put(key, `device_${uid}`);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('IndexedDB keystore unavailable; keeping key in memory only.', err);
  }
}

function getCrypto(): Crypto {
  return globalThis.crypto;
}

async function getOrCreateDeviceKey(uid: string): Promise<CryptoKey> {
  const mem = memoryKeys.get(`device_${uid}`);
  if (mem) return mem;

  const existing = await getStoredDeviceKey(uid);
  if (existing) {
    memoryKeys.set(`device_${uid}`, existing);
    return existing;
  }

  // Non-extractable AES-256-GCM key stored in browser IndexedDB keystore
  const generated = await getCrypto().subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  memoryKeys.set(`device_${uid}`, generated);
  await saveStoredDeviceKey(uid, generated);
  return generated;
}

async function derivePassphraseKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>
): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const baseKey = await getCrypto().subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return getCrypto().subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function getVaultKeyName(uid: string): string {
  return `${VAULT_STORAGE_PREFIX}${uid}`;
}

function getPassphraseMetaKey(uid: string): string {
  return `moplasc_vault_kdf_${uid}`;
}

export function isPassphraseConfigured(uid: string): boolean {
  return localStorage.getItem(getPassphraseMetaKey(uid)) === 'pbkdf2-sha256';
}

export function isVaultUnlocked(uid: string): boolean {
  if (!isPassphraseConfigured(uid)) return true;
  return memoryKeys.has(`pass_${uid}`);
}

export function lockVaultSession(uid: string): void {
  memoryKeys.delete(`pass_${uid}`);
}

export async function unlockVaultWithPassphrase(
  uid: string,
  passphrase: string
): Promise<boolean> {
  const raw = localStorage.getItem(getVaultKeyName(uid));
  if (!raw) {
    const salt = getCrypto().getRandomValues(new Uint8Array(16));
    const key = await derivePassphraseKey(passphrase, salt);
    memoryKeys.set(`pass_${uid}`, key);
    return true;
  }

  try {
    const envelope = JSON.parse(raw) as EncryptedEnvelope;
    if (!envelope.salt) return false;
    const key = await derivePassphraseKey(passphrase, fromBase64(envelope.salt));
    await decryptEnvelopeWithKey(envelope, key);
    memoryKeys.set(`pass_${uid}`, key);
    return true;
  } catch {
    return false;
  }
}

export async function enablePassphraseProtection(
  uid: string,
  passphrase: string,
  currentData: unknown
): Promise<void> {
  const salt = getCrypto().getRandomValues(new Uint8Array(16));
  const key = await derivePassphraseKey(passphrase, salt);
  memoryKeys.set(`pass_${uid}`, key);
  localStorage.setItem(getPassphraseMetaKey(uid), 'pbkdf2-sha256');
  await encryptAndStoreVault(uid, currentData, salt);
}

export async function disablePassphraseProtection(
  uid: string,
  currentData: unknown
): Promise<void> {
  memoryKeys.delete(`pass_${uid}`);
  localStorage.removeItem(getPassphraseMetaKey(uid));
  await encryptAndStoreVault(uid, currentData);
}

async function encryptWithKey(
  payload: unknown,
  key: CryptoKey,
  kdf: 'device-key' | 'pbkdf2-sha256',
  salt?: Uint8Array
): Promise<EncryptedEnvelope> {
  const iv = getCrypto().getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuffer = await getCrypto().subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );

  return {
    version: 1,
    alg: 'AES-GCM',
    kdf,
    ...(salt ? { salt: toBase64(salt) } : {}),
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(cipherBuffer)),
    updatedAt: new Date().toISOString(),
  };
}

async function decryptEnvelopeWithKey<T>(
  envelope: EncryptedEnvelope,
  key: CryptoKey
): Promise<T> {
  const plainBuffer = await getCrypto().subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(envelope.iv) },
    key,
    fromBase64(envelope.ciphertext)
  );
  const json = new TextDecoder().decode(plainBuffer);
  return JSON.parse(json) as T;
}

export async function encryptAndStoreVault(
  uid: string,
  data: unknown,
  explicitSalt?: Uint8Array
): Promise<EncryptedEnvelope> {
  const usePass = isPassphraseConfigured(uid);
  if (usePass) {
    const passKey = memoryKeys.get(`pass_${uid}`);
    if (!passKey) {
      throw new Error('Vault is locked. Unlock with your passphrase to save.');
    }
    const existingRaw = localStorage.getItem(getVaultKeyName(uid));
    let parsedExistingSalt: string | undefined;
    if (existingRaw) {
      try {
        parsedExistingSalt = (JSON.parse(existingRaw) as EncryptedEnvelope).salt;
      } catch {
        parsedExistingSalt = undefined;
      }
    }
    const existingSalt =
      explicitSalt ??
      (parsedExistingSalt
        ? fromBase64(parsedExistingSalt)
        : getCrypto().getRandomValues(new Uint8Array(16)));
    const envelope = await encryptWithKey(
      data,
      passKey,
      'pbkdf2-sha256',
      existingSalt
    );
    localStorage.setItem(getVaultKeyName(uid), JSON.stringify(envelope));
    return envelope;
  }

  const deviceKey = await getOrCreateDeviceKey(uid);
  const envelope = await encryptWithKey(data, deviceKey, 'device-key');
  localStorage.setItem(getVaultKeyName(uid), JSON.stringify(envelope));
  return envelope;
}

export async function loadEncryptedVault<T>(uid: string): Promise<T | null> {
  const raw = localStorage.getItem(getVaultKeyName(uid));
  if (!raw) return null;

  try {
    const envelope = JSON.parse(raw) as EncryptedEnvelope;
    if (envelope.kdf === 'pbkdf2-sha256') {
      const passKey = memoryKeys.get(`pass_${uid}`);
      if (!passKey) return null;
      return await decryptEnvelopeWithKey<T>(envelope, passKey);
    }
    const deviceKey = await getOrCreateDeviceKey(uid);
    return await decryptEnvelopeWithKey<T>(envelope, deviceKey);
  } catch (err) {
    console.warn('Unable to decrypt local vault:', err);
    return null;
  }
}

export async function encryptSensitiveNote(
  uid: string,
  plaintext: string
): Promise<string> {
  if (!plaintext.trim()) return '';
  const deviceKey = await getOrCreateDeviceKey(uid);
  const envelope = await encryptWithKey(
    { text: plaintext },
    deviceKey,
    'device-key'
  );
  return `enc_v1:${JSON.stringify(envelope)}`;
}

export async function decryptSensitiveNote(
  uid: string,
  storedValue: string | null
): Promise<string> {
  if (!storedValue) return '';
  if (!storedValue.startsWith('enc_v1:')) return storedValue;
  try {
    const envelope = JSON.parse(
      storedValue.slice('enc_v1:'.length)
    ) as EncryptedEnvelope;
    const deviceKey = await getOrCreateDeviceKey(uid);
    const decoded = await decryptEnvelopeWithKey<{ text: string }>(
      envelope,
      deviceKey
    );
    return decoded.text;
  } catch {
    return '[Encrypted on another device]';
  }
}

export async function createEncryptedBackupBlob(
  data: unknown,
  passphrase: string
): Promise<string> {
  const salt = getCrypto().getRandomValues(new Uint8Array(16));
  const key = await derivePassphraseKey(passphrase, salt);
  const envelope = await encryptWithKey(data, key, 'pbkdf2-sha256', salt);
  return JSON.stringify(
    {
      format: 'moplasc-encrypted-backup',
      ...envelope,
    },
    null,
    2
  );
}

export async function decryptEncryptedBackupBlob<T = unknown>(
  rawJson: string,
  passphrase: string
): Promise<T> {
  let parsed: EncryptedEnvelope & { format?: string };
  try {
    parsed = JSON.parse(rawJson) as EncryptedEnvelope & { format?: string };
  } catch {
    throw new Error('Invalid backup file format (malformed JSON).');
  }

  if (
    parsed.format !== 'moplasc-encrypted-backup' ||
    parsed.alg !== 'AES-GCM' ||
    parsed.kdf !== 'pbkdf2-sha256' ||
    !parsed.salt ||
    !parsed.iv ||
    !parsed.ciphertext
  ) {
    throw new Error('Unsupported or corrupted MoPlaSc backup file.');
  }

  const key = await derivePassphraseKey(passphrase, fromBase64(parsed.salt));
  try {
    return await decryptEnvelopeWithKey<T>(parsed, key);
  } catch {
    throw new Error('Incorrect backup passcode or corrupted backup file.');
  }
}

export function inspectVaultStorage(uid: string): VaultInspection {
  const raw = localStorage.getItem(getVaultKeyName(uid));
  const passConfigured = isPassphraseConfigured(uid);
  if (!raw) {
    return {
      hasEncryptedStore: false,
      algorithm: 'AES-256-GCM',
      kdfMode: passConfigured ? 'pbkdf2-sha256' : 'device-key',
      ciphertextBytes: 0,
      ciphertextPreview: '',
      updatedAt: null,
      isPassphraseProtected: passConfigured,
      isUnlocked: isVaultUnlocked(uid),
    };
  }

  try {
    const parsed = JSON.parse(raw) as EncryptedEnvelope;
    return {
      hasEncryptedStore: true,
      algorithm: 'AES-256-GCM',
      kdfMode: parsed.kdf,
      ciphertextBytes: raw.length,
      ciphertextPreview: `${parsed.ciphertext.slice(0, 44)}...`,
      updatedAt: parsed.updatedAt,
      isPassphraseProtected: passConfigured,
      isUnlocked: isVaultUnlocked(uid),
    };
  } catch {
    return {
      hasEncryptedStore: false,
      algorithm: 'AES-256-GCM',
      kdfMode: 'none',
      ciphertextBytes: 0,
      ciphertextPreview: '',
      updatedAt: null,
      isPassphraseProtected: passConfigured,
      isUnlocked: true,
    };
  }
}

export function clearLocalVault(uid: string): void {
  localStorage.removeItem(getVaultKeyName(uid));
  localStorage.removeItem(getPassphraseMetaKey(uid));
  memoryKeys.delete(`pass_${uid}`);
}
