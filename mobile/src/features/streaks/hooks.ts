import { useQuery } from '@tanstack/react-query';
import { useSQLiteContext } from 'expo-sqlite';

import { apiRequest } from '@/api/client';
import type { StreakSummary } from '@/api/types';
import { tokenStorage } from '@/features/auth/tokenStorage';
import { queryKeys } from '@/features/tasks/queryKeys';
import { fetchWithOfflineCache, metaJsonCache, type CachedEntry } from '@/storage/jsonCache';

/**
 * The daily streak and each recurring task's streak, computed by the server from completion
 * history. Offline, the last fetched copy is shown (read-only); the sync coordinator
 * refetches after every sync, so offline completions appear once they are confirmed.
 */
export function useStreaks() {
  const db = useSQLiteContext();
  return useQuery({
    queryKey: queryKeys.streaks(),
    queryFn: () =>
      fetchWithOfflineCache(
        metaJsonCache<CachedEntry<StreakSummary>>(db, 'streaks', tokenStorage.sessionCheck()),
        () => apiRequest<StreakSummary>('/streaks/'),
      ),
  });
}
