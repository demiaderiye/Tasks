/**
 * Read-only offline copies of server data, stored as JSON in the SQLite `meta` table.
 *
 * Used for server-computed reads (streaks): online the server answer is shown and cached;
 * offline (NetworkError only) the cached copy is shown and marked as such. Nothing here is
 * edited locally. `clearUserData` empties `meta` on sign-out, which removes every cached
 * copy too, and a copy fetched in a session that has since ended is not written.
 */
import type { SQLiteDatabase } from 'expo-sqlite';

import { NetworkError } from '@/api/errors';
import type { IsoDateTime } from '@/api/types';

import { deleteMeta, getMeta, setMeta } from './database';

export interface JsonCache<T> {
  read(): Promise<T | null>;
  write(value: T): Promise<void>;
  clear(): Promise<void>;
}

/** `sessionCheck`: taken before the fetch; the copy is written only while it holds. */
export function metaJsonCache<T>(
  db: SQLiteDatabase,
  key: string,
  sessionCheck: () => boolean,
): JsonCache<T> {
  return {
    read: async () => {
      const raw = await getMeta(db, key);
      return raw ? (JSON.parse(raw) as T) : null;
    },
    write: (value) => setMeta(db, key, JSON.stringify(value), sessionCheck),
    clear: () => deleteMeta(db, key),
  };
}

export interface CachedEntry<T> {
  data: T;
  fetchedAt: IsoDateTime;
}

export interface CachedResult<T> extends CachedEntry<T> {
  fromCache: boolean;
}

/** Fetch and cache; on a network failure fall back to the cached copy (if any). */
export async function fetchWithOfflineCache<T>(
  cache: JsonCache<CachedEntry<T>>,
  fetch: () => Promise<T>,
  now: () => Date = () => new Date(),
): Promise<CachedResult<T>> {
  try {
    const entry = { data: await fetch(), fetchedAt: now().toISOString() };
    await cache.write(entry);
    return { ...entry, fromCache: false };
  } catch (error) {
    if (error instanceof NetworkError) {
      const cached = await cache.read();
      if (cached) return { ...cached, fromCache: true };
    }
    throw error;
  }
}
