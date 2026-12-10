import type { Request } from 'express';
import { createPool } from '../db/index.ts';

interface CacheEntry {
  status: number;
  body: unknown;
  expiresAt: number;
}

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MEMORY_ENTRIES = 2000;
const KEY_PATTERN = /^[a-zA-Z0-9_.:-]{8,128}$/;

const memoryCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<{ status: number; body: unknown }>>();
let tableInitPromise: Promise<void> | null = null;
let dbUnavailable = false;

async function ensureIdempotencyTable(): Promise<boolean> {
  if (dbUnavailable) return false;
  if (!process.env.SQL_HOST && !process.env.SQL_DB_NAME) {
    return false;
  }
  if (!tableInitPromise) {
    tableInitPromise = (async () => {
      try {
        const pool = createPool();
        await pool.query(`SELECT 1 FROM api_idempotency_keys LIMIT 1`);
      } catch (err) {
        dbUnavailable = true;
        console.warn(
          'Idempotency DB table skipped (using in-memory store):',
          err instanceof Error ? err.message : String(err)
        );
      }
    })();
  }
  await tableInitPromise;
  return !dbUnavailable;
}

function pruneMemoryCache() {
  const now = Date.now();
  for (const [k, v] of memoryCache.entries()) {
    if (v.expiresAt <= now) {
      memoryCache.delete(k);
    }
  }
  while (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (!oldestKey) break;
    memoryCache.delete(oldestKey);
  }
}

export function extractIdempotencyKey(req: Request): string | null {
  const headerVal = req.headers['x-idempotency-key'];
  const rawHeader = Array.isArray(headerVal) ? headerVal[0] : headerVal;
  const bodyKey =
    req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? (req.body as { clientRequestId?: unknown }).clientRequestId
      : undefined;

  const candidate =
    typeof rawHeader === 'string' && rawHeader.trim()
      ? rawHeader.trim()
      : typeof bodyKey === 'string' && bodyKey.trim()
        ? bodyKey.trim()
        : null;

  if (!candidate || !KEY_PATTERN.test(candidate)) {
    return null;
  }
  return candidate;
}

export function buildScopedIdempotencyKey(
  uid: string,
  householdId: number | undefined,
  scopePath: string,
  clientKey: string
): string {
  return `${uid}:${householdId ?? 'default'}:${scopePath}:${clientKey}`;
}

export async function runIdempotent<T>(
  scopedKey: string | null,
  operation: () => Promise<{ status: number; body: T }>
): Promise<{ status: number; body: T; replayed: boolean }> {
  if (!scopedKey) {
    const fresh = await operation();
    return { ...fresh, replayed: false };
  }

  const now = Date.now();
  const cachedMem = memoryCache.get(scopedKey);
  if (cachedMem && cachedMem.expiresAt > now) {
    return {
      status: 200,
      body: cachedMem.body as T,
      replayed: true,
    };
  }

  if (await ensureIdempotencyTable()) {
    try {
      const pool = createPool();
      const existing = await pool.query<{ response_json: string }>(
        `SELECT response_json FROM api_idempotency_keys WHERE cache_key = $1 AND created_at > NOW() - INTERVAL '24 hours' LIMIT 1`,
        [scopedKey]
      );
      if (existing.rows[0]?.response_json) {
        const parsed = JSON.parse(existing.rows[0].response_json) as T;
        pruneMemoryCache();
        memoryCache.set(scopedKey, {
          status: 200,
          body: parsed,
          expiresAt: now + TTL_MS,
        });
        return { status: 200, body: parsed, replayed: true };
      }
    } catch {
      // Fall through to in-memory / execute path
    }
  }

  const existingInFlight = inFlightRequests.get(scopedKey);
  if (existingInFlight) {
    const result = await existingInFlight;
    return { status: 200, body: result.body as T, replayed: true };
  }

  const execPromise = operation();
  inFlightRequests.set(scopedKey, execPromise);

  try {
    const result = await execPromise;
    pruneMemoryCache();
    memoryCache.set(scopedKey, {
      status: result.status,
      body: result.body,
      expiresAt: Date.now() + TTL_MS,
    });

    if (await ensureIdempotencyTable()) {
      try {
        const pool = createPool();
        await pool.query(
          `INSERT INTO api_idempotency_keys (cache_key, response_status, response_json) VALUES ($1, $2, $3) ON CONFLICT (cache_key) DO NOTHING`,
          [scopedKey, result.status, JSON.stringify(result.body)]
        );
      } catch {
        // Non-fatal if DB idempotency persistence unavailable
      }
    }

    return { ...result, replayed: false };
  } finally {
    inFlightRequests.delete(scopedKey);
  }
}

export function clearIdempotencyMemoryCache(): void {
  memoryCache.clear();
  inFlightRequests.clear();
}
