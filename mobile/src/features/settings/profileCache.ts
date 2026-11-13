import type { SQLiteDatabase } from 'expo-sqlite';

import type { Profile } from '@/api/types';
import { getMeta, setMeta } from '@/storage/database';

const PROFILE_KEY = 'profile';

export async function getCachedProfile(db: SQLiteDatabase): Promise<Profile | null> {
  const raw = await getMeta(db, PROFILE_KEY);
  return raw ? (JSON.parse(raw) as Profile) : null;
}

export async function cacheProfile(db: SQLiteDatabase, profile: Profile): Promise<void> {
  await setMeta(db, PROFILE_KEY, JSON.stringify(profile));
}
