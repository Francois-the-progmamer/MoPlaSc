import { Capacitor } from '@capacitor/core';
import { getMobilePlatform, getOrCreateDeviceId } from './mobile';

export const DEFAULT_PRODUCTION_API_URL =
  'https://ais-pre-2msc4bjwmbwd7spp2dfo4h-840950640123.europe-west2.run.app';

export function getApiBaseUrl(): string {
  const configured =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_BASE_URL
      ? String(import.meta.env.VITE_API_BASE_URL).trim().replace(/\/+$/, '')
      : '';

  if (configured) {
    return configured;
  }

  try {
    if (Capacitor.isNativePlatform()) {
      return DEFAULT_PRODUCTION_API_URL;
    }
  } catch {
    // Non-Capacitor runtime fallback
  }

  return '';
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalizedPath}`;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  serverRecord?: unknown;
  constructor(message: string, status: number, code?: string, serverRecord?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.serverRecord = serverRecord;
  }
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

export async function apiRequest<T>(
  path: string,
  getToken: (forceRefresh?: boolean) => Promise<string>,
  options: ApiRequestOptions = {},
  householdId?: number | null
): Promise<T> {
  const { timeoutMs, ...fetchOptions } = options;
  const effectiveTimeout =
    timeoutMs ??
    (path.startsWith('/api/assistant/') ||
    path.includes('/repayment-drafts') ||
    path.includes('/parse-pdf')
      ? 65000
      : 30000);

  const targetUrl = resolveApiUrl(path);
  const deviceId = await getOrCreateDeviceId().catch(() => '');
  const devicePlatform = getMobilePlatform();

  const execute = async (forceRefreshToken: boolean): Promise<Response> => {
    const token = await getToken(forceRefreshToken);
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (deviceId) {
      headers.set('X-Device-Id', deviceId);
    }
    headers.set('X-Device-Platform', devicePlatform);
    if (householdId) {
      headers.set('X-Household-Id', String(householdId));
    }
    if (options.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);

    try {
      return await fetch(targetUrl, {
        ...fetchOptions,
        headers,
        signal: options.signal ?? controller.signal,
      });
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new ApiError('The request timed out. Please try again.', 408);
      }
      throw new ApiError(
        err instanceof Error ? err.message : 'Network error while reaching MoPlaSc server.',
        0
      );
    } finally {
      clearTimeout(timer);
    }
  };

  let res = await execute(false);
  let peekedPayload: Record<string, unknown> | null = null;
  if (res.status === 401 && !options.signal?.aborted) {
    try {
      const clonedText = await res.clone().text().catch(() => '');
      if (clonedText) {
        peekedPayload = JSON.parse(clonedText) as Record<string, unknown>;
      }
    } catch {
      peekedPayload = null;
    }

    if (peekedPayload?.code !== 'DEVICE_REVOKED') {
      try {
        res = await execute(true);
        peekedPayload = null;
      } catch (err) {
        if (err instanceof ApiError) throw err;
      }
    }
  }

  let payload: Record<string, unknown> = {};
  if (peekedPayload) {
    payload = peekedPayload;
  } else {
    const rawText = await res.text().catch(() => '');
    if (rawText) {
      try {
        payload = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        payload = {};
      }
    }
  }

  if (!res.ok) {
    const code = typeof payload.code === 'string' ? payload.code : undefined;
    if (res.status === 401 && code === 'DEVICE_REVOKED' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('moplasc:device-revoked'));
    }
    const errMsg =
      typeof payload.error === 'string' && payload.error.trim()
        ? payload.error
        : `Request failed with status ${res.status}`;
    throw new ApiError(errMsg, res.status, code, payload.serverRecord);
  }

  return payload as T;
}
