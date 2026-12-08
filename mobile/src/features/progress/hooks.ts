import { useQuery } from '@tanstack/react-query';
import { useSQLiteContext } from 'expo-sqlite';

import { apiRequest } from '@/api/client';
import type { WeeklyCompletion } from '@/api/types';
import { tokenStorage } from '@/features/auth/tokenStorage';
import { useToday } from '@/features/tasks/hooks';
import { queryKeys } from '@/features/tasks/queryKeys';
import { fetchWithOfflineCache, metaJsonCache, type CachedEntry } from '@/storage/jsonCache';

/**
 * This week's completion rate, computed by the server. Like streaks: offline, the last
 * fetched copy is shown (read-only, marked as such); the sync coordinator refetches after
 * every sync, so completions made offline count once the server has them. Without any
 * fetched copy there is nothing to show; the app never computes the rate itself.
 */
export function useWeeklyCompletion() {
  const db = useSQLiteContext();
  const today = useToday();
  return useQuery({
    queryKey: queryKeys.weeklyCompletion(today),
    queryFn: () =>
      fetchWithOfflineCache(
        metaJsonCache<CachedEntry<WeeklyCompletion>>(
          db,
          'weekly-completion',
          tokenStorage.sessionCheck(),
        ),
        () => apiRequest<WeeklyCompletion>('/weekly-completion/'),
      ),
  });
}
