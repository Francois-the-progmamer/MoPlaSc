export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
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

  const execute = async (forceRefreshToken: boolean): Promise<Response> => {
    const token = await getToken(forceRefreshToken);
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (householdId) {
      headers.set('X-Household-Id', String(householdId));
    }
    if (options.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);

    try {
      return await fetch(path, {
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
  if (res.status === 401 && !options.signal?.aborted) {
    try {
      res = await execute(true);
    } catch (err) {
      if (err instanceof ApiError) throw err;
    }
  }

  const rawText = await res.text().catch(() => '');
  let payload: Record<string, unknown> = {};
  if (rawText) {
    try {
      payload = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      payload = {};
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof payload.error === 'string' && payload.error.trim()
        ? payload.error
        : `Request failed with status ${res.status}`;
    throw new ApiError(errMsg, res.status);
  }

  return payload as T;
}
