import { describe, expect, it } from '@jest/globals';

import { ApiError, NetworkError } from '@/api/errors';

import { fetchWithOfflineCache, type CachedEntry, type JsonCache } from './jsonCache';

function memoryCache<T>(initial: T | null = null): JsonCache<T> & { value: T | null } {
  const cache = {
    value: initial,
    read: async () => cache.value,
    write: async (value: T) => {
      cache.value = value;
    },
    clear: async () => {
      cache.value = null;
    },
  };
  return cache;
}

const NOW = () => new Date('2026-11-12T15:00:00Z');

describe('fetchWithOfflineCache', () => {
  it('returns and caches the server answer when online', async () => {
    const cache = memoryCache<CachedEntry<number>>();

    const result = await fetchWithOfflineCache(cache, async () => 66, NOW);

    expect(result).toEqual({ data: 66, fetchedAt: '2026-11-12T15:00:00.000Z', fromCache: false });
    expect(cache.value).toEqual({ data: 66, fetchedAt: '2026-11-12T15:00:00.000Z' });
  });

  it('shows the last server answer, marked as cached, when offline', async () => {
    const cache = memoryCache<CachedEntry<number>>({ data: 50, fetchedAt: '2026-11-11T09:00:00Z' });

    const result = await fetchWithOfflineCache(cache, async () => {
      throw new NetworkError();
    });

    expect(result).toEqual({ data: 50, fetchedAt: '2026-11-11T09:00:00Z', fromCache: true });
  });

  it('never makes up a value when offline without a cached copy', async () => {
    const cache = memoryCache<CachedEntry<number>>();

    await expect(
      fetchWithOfflineCache(cache, async () => {
        throw new NetworkError();
      }),
    ).rejects.toBeInstanceOf(NetworkError);
  });

  it('does not hide server errors behind the cache', async () => {
    const cache = memoryCache<CachedEntry<number>>({ data: 50, fetchedAt: '2026-11-11T09:00:00Z' });
    const failure = new ApiError(500, { code: 'server_error', message: 'Boom', details: {} });

    await expect(
      fetchWithOfflineCache(cache, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
  });
});
