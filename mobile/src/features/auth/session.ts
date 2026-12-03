import type { QueryClient } from '@tanstack/react-query';
import type { SQLiteDatabase } from 'expo-sqlite';

import { apiRequest } from '@/api/client';
import type { Profile, TokenPair } from '@/api/types';
import { clearNotifications } from '@/features/reminders/reminderScheduler';
import { cacheProfile, getCachedProfile } from '@/features/settings/profileCache';
import { useSyncStore } from '@/features/sync/syncStore';
import { clearUserData } from '@/storage/database';

import { useSessionStore } from './sessionStore';
import { tokenStorage } from './tokenStorage';

/**
 * Store tokens and make sure local data belongs to this account. Local data survives an
 * expired session (so unsynced changes are not lost), which means a *different* account
 * signing in on the same device must start from a clean database.
 */
export async function startSession(
  db: SQLiteDatabase,
  tokens: TokenPair,
  profile?: Profile,
): Promise<void> {
  await tokenStorage.save(tokens);
  let currentProfile: Profile;
  try {
    currentProfile = profile ?? (await apiRequest<Profile>('/profile/'));
  } catch (error) {
    // Without the profile we cannot tell whose local data this is; do not half sign in.
    await tokenStorage.clear();
    throw error;
  }
  const previousProfile = await getCachedProfile(db);
  if (previousProfile && previousProfile.id !== currentProfile.id) {
    await clearUserData(db);
  }
  await cacheProfile(db, currentProfile);
  useSessionStore.getState().markSignedIn();
}

/** Deliberate logout: revoke the refresh token and remove this account's local data. */
export async function endSession(db: SQLiteDatabase, queryClient: QueryClient): Promise<void> {
  const refresh = await tokenStorage.getRefresh();
  if (refresh) {
    // Best effort: an offline logout still signs out locally; the token expires anyway.
    await apiRequest('/auth/logout/', {
      method: 'POST',
      body: { refresh },
      authenticated: false,
    }).catch(() => undefined);
  }
  await tokenStorage.clear();
  await clearNotifications();
  await clearUserData(db);
  queryClient.clear();
  useSyncStore.getState().reset();
  useSessionStore.getState().markSignedOut();
}

/** Tokens became unusable (e.g. refresh expired). Keep local data for the next sign-in. */
export async function expireSession(queryClient: QueryClient): Promise<void> {
  await tokenStorage.clear();
  await clearNotifications();
  queryClient.clear();
  useSyncStore.getState().reset();
  useSessionStore.getState().markSignedOut();
}
