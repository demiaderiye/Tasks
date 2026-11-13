/**
 * Server-authoritative character data with a read-only offline copy.
 *
 * The sheet is fetched from the API and cached in the SQLite `meta` table (like the
 * profile), so the dashboard still renders offline with a "last updated" time. The cache
 * is never edited locally: allocation and rewards only change it through server answers.
 * `clearUserData` empties `meta` on sign-out, which removes the cached character too.
 */
import type { SQLiteDatabase } from 'expo-sqlite';

import { ApiError, NetworkError } from '@/api/errors';
import type { CharacterSheet, IsoDateTime } from '@/api/types';
import { deleteMeta, getMeta, setMeta } from '@/storage/database';

export type CharacterState =
  | { status: 'none' }
  | { status: 'ready'; sheet: CharacterSheet; fetchedAt: IsoDateTime; fromCache: boolean };

export interface CachedCharacter {
  sheet: CharacterSheet;
  fetchedAt: IsoDateTime;
}

export interface CharacterCache {
  read(): Promise<CachedCharacter | null>;
  write(entry: CachedCharacter): Promise<void>;
  clear(): Promise<void>;
}

const CHARACTER_KEY = 'character';

export function sqliteCharacterCache(db: SQLiteDatabase): CharacterCache {
  return {
    read: async () => {
      const raw = await getMeta(db, CHARACTER_KEY);
      return raw ? (JSON.parse(raw) as CachedCharacter) : null;
    },
    write: (entry) => setMeta(db, CHARACTER_KEY, JSON.stringify(entry)),
    clear: () => deleteMeta(db, CHARACTER_KEY),
  };
}

export interface CharacterSourceDeps {
  fetchSheet: () => Promise<CharacterSheet>;
  cache: CharacterCache;
  now?: () => Date;
}

export async function loadCharacter({
  fetchSheet,
  cache,
  now = () => new Date(),
}: CharacterSourceDeps): Promise<CharacterState> {
  try {
    return await storeServerSheet(cache, await fetchSheet(), now());
  } catch (error) {
    if (error instanceof ApiError && error.code === 'character_not_found') {
      await cache.clear();
      return { status: 'none' };
    }
    if (error instanceof NetworkError) {
      const cached = await cache.read();
      if (cached) return { status: 'ready', ...cached, fromCache: true };
    }
    throw error;
  }
}

/** After a server answer that returns the full sheet (create, allocate). */
export async function storeServerSheet(
  cache: CharacterCache,
  sheet: CharacterSheet,
  now: Date = new Date(),
): Promise<CharacterState> {
  const entry = { sheet, fetchedAt: now.toISOString() };
  await cache.write(entry);
  return { status: 'ready', ...entry, fromCache: false };
}
