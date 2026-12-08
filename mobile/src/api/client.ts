import { API_BASE_URL, REQUEST_TIMEOUT_MS } from '@/config/env';
import { tokenStorage } from '@/features/auth/tokenStorage';

import { ApiError, NetworkError } from './errors';
import type { ApiErrorPayload, TokenPair } from './types';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequestOptions {
  method?: HttpMethod;
  body?: unknown;
  /** Defaults to true. Auth endpoints pass false. */
  authenticated?: boolean;
}

let onAuthFailure: () => void = () => undefined;

/** Registered by the session layer: called when tokens are no longer usable. */
export function setAuthFailureHandler(handler: () => void): void {
  onAuthFailure = handler;
}

// Several requests can hit 401 at once when the access token expires; they share one
// refresh call because refresh tokens rotate and a second refresh would be rejected. Only
// requests of the session that started it share it: another session has other tokens.
let refreshInFlight: { session: number; access: Promise<string | null> } | null = null;

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { authenticated = true } = options;
  const session = tokenStorage.session();
  const access = authenticated ? await tokenStorage.getAccess() : null;
  const response = await send(path, options, access);

  if (response.status === 401 && authenticated) {
    const refreshedAccess = await refreshAccessToken(access, session);
    if (!refreshedAccess) {
      // A request of a session that has ended (signed out, or another account signed in)
      // must not end the current one.
      if (session === tokenStorage.session()) onAuthFailure();
      throw await toApiError(response);
    }
    return parse<T>(await send(path, options, refreshedAccess));
  }
  return parse<T>(response);
}

async function send(
  path: string,
  { method = 'GET', body }: RequestOptions,
  accessToken: string | null,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;

  try {
    return await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    // fetch rejects only for transport failures (offline, timeout, DNS).
    throw new NetworkError();
  } finally {
    clearTimeout(timeout);
  }
}

async function parse<T>(response: Response): Promise<T> {
  if (!response.ok) throw await toApiError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

async function toApiError(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as { error?: ApiErrorPayload };
    if (body.error) return new ApiError(response.status, body.error);
  } catch {
    // Non-JSON error page (e.g. proxy); fall through to a generic error.
  }
  return new ApiError(response.status, {
    code: 'http_error',
    message: `Request failed (${response.status}).`,
    details: {},
  });
}

/**
 * A usable access token after `rejected` got a 401. A request answered after another
 * request's refresh finished was sent with the old token: it retries with the stored
 * one, because refreshing again would rotate the refresh token for nothing and spend
 * the auth throttle (a throttled refresh ends the session).
 */
async function refreshAccessToken(
  rejected: string | null,
  session: number,
): Promise<string | null> {
  if (refreshInFlight?.session !== session) {
    const current = await tokenStorage.getAccess();
    // Checked after the read: a sign-in meanwhile stored another account's token.
    if (session !== tokenStorage.session()) return null;
    if (current !== null && current !== rejected) return current;
  }
  if (refreshInFlight?.session !== session) {
    const access: Promise<string | null> = performRefresh(session).finally(() => {
      if (refreshInFlight?.access === access) refreshInFlight = null;
    });
    refreshInFlight = { session, access };
  }
  return refreshInFlight.access;
}

/** Null when the refresh failed or `session` ended before its answer could be stored. */
async function performRefresh(session: number): Promise<string | null> {
  const refresh = await tokenStorage.getRefresh();
  if (!refresh || session !== tokenStorage.session()) return null;
  const response = await send('/auth/refresh/', { method: 'POST', body: { refresh } }, null);
  if (!response.ok) return null;
  const tokens = (await response.json()) as TokenPair;
  return (await tokenStorage.saveRefreshed(tokens, session)) ? tokens.access : null;
}
