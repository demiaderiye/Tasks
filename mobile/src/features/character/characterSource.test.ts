import { describe, expect, it } from '@jest/globals';

import { ApiError, NetworkError } from '@/api/errors';
import type { CharacterSheet } from '@/api/types';

import { loadCharacter, type CachedCharacter, type CharacterCache } from './characterSource';

const SHEET = { id: 'c1', name: 'Aria', character_class: 'warrior' } as CharacterSheet;
const NOW = new Date('2026-11-12T15:00:00Z');

function memoryCache(initial: CachedCharacter | null = null) {
  let stored = initial;
  const cache: CharacterCache = {
    read: async () => stored,
    write: async (entry) => {
      stored = entry;
    },
    clear: async () => {
      stored = null;
    },
  };
  return { cache, stored: () => stored };
}

describe('loadCharacter', () => {
  it('returns and caches the server sheet when online', async () => {
    const memory = memoryCache();

    const state = await loadCharacter({
      fetchSheet: async () => SHEET,
      cache: memory.cache,
      now: () => NOW,
    });

    expect(state).toEqual({
      status: 'ready',
      sheet: SHEET,
      fetchedAt: NOW.toISOString(),
      fromCache: false,
    });
    expect(memory.stored()?.sheet).toBe(SHEET);
  });

  it('falls back to the cached sheet offline and marks it as cached', async () => {
    const memory = memoryCache({ sheet: SHEET, fetchedAt: '2026-11-11T08:00:00.000Z' });

    const state = await loadCharacter({
      fetchSheet: async () => {
        throw new NetworkError();
      },
      cache: memory.cache,
    });

    expect(state).toEqual({
      status: 'ready',
      sheet: SHEET,
      fetchedAt: '2026-11-11T08:00:00.000Z',
      fromCache: true,
    });
  });

  it('reports no character and drops a stale cache when the server has none', async () => {
    const memory = memoryCache({ sheet: SHEET, fetchedAt: NOW.toISOString() });
    const notFound = new ApiError(404, {
      code: 'character_not_found',
      message: 'Create a character first.',
      details: {},
    });

    const state = await loadCharacter({
      fetchSheet: async () => {
        throw notFound;
      },
      cache: memory.cache,
    });

    expect(state).toEqual({ status: 'none' });
    expect(memory.stored()).toBeNull();
  });

  it('surfaces the error offline when nothing was cached yet', async () => {
    const offline = new NetworkError();

    await expect(
      loadCharacter({
        fetchSheet: async () => {
          throw offline;
        },
        cache: memoryCache().cache,
      }),
    ).rejects.toBe(offline);
  });

  it('does not hide server errors behind the cache', async () => {
    const memory = memoryCache({ sheet: SHEET, fetchedAt: NOW.toISOString() });
    const serverError = new ApiError(500, { code: 'server_error', message: 'x', details: {} });

    await expect(
      loadCharacter({
        fetchSheet: async () => {
          throw serverError;
        },
        cache: memory.cache,
      }),
    ).rejects.toBe(serverError);
  });
});
