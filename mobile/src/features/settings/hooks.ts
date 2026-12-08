import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSQLiteContext } from 'expo-sqlite';

import { apiRequest } from '@/api/client';
import { NetworkError } from '@/api/errors';
import type { Profile, UserSettings } from '@/api/types';
import { tokenStorage } from '@/features/auth/tokenStorage';
import { LOCAL_QUERY_KEY, queryKeys } from '@/features/tasks/queryKeys';
import { deviceTimeZone } from '@/lib/dates';

import { cacheProfile, getCachedProfile } from './profileCache';

export function useProfile() {
  const db = useSQLiteContext();
  return useQuery({
    queryKey: queryKeys.profile(),
    queryFn: async (): Promise<Profile> => {
      const sessionCheck = tokenStorage.sessionCheck();
      try {
        const profile = await apiRequest<Profile>('/profile/');
        await cacheProfile(db, profile, sessionCheck);
        return profile;
      } catch (error) {
        // Offline: the cached profile keeps the timezone (and so "today") correct.
        const cached = error instanceof NetworkError ? await getCachedProfile(db) : null;
        if (cached) return cached;
        throw error;
      }
    },
  });
}

/** The user's timezone, falling back to the device's until the profile is known. */
export function useTimeZone(): string {
  return useProfile().data?.settings.timezone ?? deviceTimeZone();
}

export interface ProfileUpdate {
  display_name?: string;
  settings?: Partial<UserSettings>;
}

export function useUpdateProfile() {
  const db = useSQLiteContext();
  const queryClient = useQueryClient();
  return useMutation({
    // The session the change was sent in: signing out clears the query cache and local
    // data, and an answer arriving after that must not put this profile back.
    onMutate: () => tokenStorage.sessionCheck(),
    mutationFn: (update: ProfileUpdate) =>
      apiRequest<Profile>('/profile/', { method: 'PATCH', body: update }),
    onSuccess: async (profile, _update, sessionCheck) => {
      if (!sessionCheck()) return;
      await cacheProfile(db, profile, sessionCheck);
      queryClient.setQueryData(queryKeys.profile(), profile);
      // A timezone change moves "today" for every local view.
      await queryClient.invalidateQueries({ queryKey: [LOCAL_QUERY_KEY] });
    },
  });
}
