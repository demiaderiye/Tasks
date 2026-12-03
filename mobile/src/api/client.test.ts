/**
 * The API client's token handling against a fake server with the backend's rules: access
 * tokens expire, refresh tokens rotate and a used one is blacklisted (SIMPLE_JWT
 * ROTATE_REFRESH_TOKENS + BLACKLIST_AFTER_ROTATION), and refresh shares the auth throttle.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { tokenStorage } from '@/features/auth/tokenStorage';
import { memorySecureStore } from '@/testing/memorySecureStore';

import { apiRequest, setAuthFailureHandler } from './client';
import { ApiError, NetworkError } from './errors';

jest.mock('@/config/env', () => ({ API_BASE_URL: 'http://api.test', REQUEST_TIMEOUT_MS: 5_000 }));

interface FakeServer {
  validAccess: Set<string>;
  validRefresh: Set<string>;
  refreshCalls: number;
  issued: number;
  /** Holds back the response to a request for `path` until released. */
  hold(path: string): () => void;
  failRefreshWith: 'network' | null;
}

let server: FakeServer;
let authFailures: number;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const unauthorized = () =>
  json(401, { error: { code: 'token_not_valid', message: 'Token is invalid', details: {} } });

function startServer(): FakeServer {
  const held = new Map<string, Promise<void>>();
  const state: FakeServer = {
    validAccess: new Set(),
    validRefresh: new Set(),
    refreshCalls: 0,
    issued: 0,
    failRefreshWith: null,
    hold(path) {
      let release: () => void = () => undefined;
      held.set(
        path,
        new Promise<void>((resolve) => {
          release = resolve;
        }),
      );
      return () => release();
    },
  };
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).replace('http://api.test', '');
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const access = headers.Authorization?.replace('Bearer ', '') ?? null;
    if (path === '/auth/refresh/') {
      state.refreshCalls += 1;
      if (state.failRefreshWith === 'network') throw new TypeError('Network request failed');
      const { refresh } = JSON.parse(String(init?.body)) as { refresh: string };
      if (!state.validRefresh.delete(refresh)) return unauthorized(); // used or unknown
      state.issued += 1;
      const tokens = { access: `access-${state.issued}`, refresh: `refresh-${state.issued}` };
      state.validAccess.add(tokens.access);
      state.validRefresh.add(tokens.refresh);
      return json(200, tokens);
    }
    // Checked when the request arrives; the answer may be held back.
    const authorized = access !== null && state.validAccess.has(access);
    await held.get(path);
    held.delete(path);
    return authorized ? json(200, { path, access }) : unauthorized();
  }) as typeof fetch;
  return state;
}

beforeEach(async () => {
  memorySecureStore();
  server = startServer();
  authFailures = 0;
  setAuthFailureHandler(() => {
    authFailures += 1;
  });
  // Signed in earlier; the access token has expired since.
  server.validRefresh.add('refresh-0');
  await tokenStorage.save({ access: 'expired', refresh: 'refresh-0' });
});

afterEach(() => {
  setAuthFailureHandler(() => undefined);
});

describe('apiRequest with an expired access token', () => {
  it('refreshes once for requests that fail together, and retries each', async () => {
    const results = await Promise.all([
      apiRequest<{ access: string }>('/sync/'),
      apiRequest<{ access: string }>('/streaks/'),
      apiRequest<{ access: string }>('/weekly-completion/'),
    ]);

    expect(server.refreshCalls).toBe(1);
    expect(results.map((result) => result.access)).toEqual(['access-1', 'access-1', 'access-1']);
    expect(await tokenStorage.getRefresh()).toBe('refresh-1');
  });

  it('does not refresh again for a 401 that arrives after the refresh finished', async () => {
    // At app start the sync and server-computed reads leave together; one answer is slow.
    const releaseSlow = server.hold('/weekly-completion/');
    const slow = apiRequest<{ access: string }>('/weekly-completion/');
    const fast = await apiRequest<{ access: string }>('/streaks/');

    releaseSlow();
    const late = await slow;

    expect(fast.access).toBe('access-1');
    expect(late.access).toBe('access-1');
    // A second refresh would rotate the token for nothing and spend the auth throttle.
    expect(server.refreshCalls).toBe(1);
    expect(authFailures).toBe(0);
  });

  it('ends the session when the refresh token is rejected', async () => {
    server.validRefresh.clear(); // expired or revoked

    await expect(apiRequest('/sync/')).rejects.toBeInstanceOf(ApiError);

    expect(authFailures).toBe(1);
  });

  it('keeps the session when the refresh cannot reach the server', async () => {
    server.failRefreshWith = 'network';

    await expect(apiRequest('/sync/')).rejects.toBeInstanceOf(NetworkError);

    expect(authFailures).toBe(0);
    expect(await tokenStorage.getRefresh()).toBe('refresh-0');
  });
});
