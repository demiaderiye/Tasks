import type { IsoDate, Uuid } from '@/api/types';

import type { TaskListFilters } from './taskRepository';

/**
 * Queries reading SQLite all start with LOCAL_QUERY_KEY so a finished sync (or a local
 * write) can refresh every local view with one invalidation.
 */
export const LOCAL_QUERY_KEY = 'local';

export const queryKeys = {
  today: (today: IsoDate) => [LOCAL_QUERY_KEY, 'today', today] as const,
  taskList: (filters: TaskListFilters) => [LOCAL_QUERY_KEY, 'tasks', filters] as const,
  task: (taskId: Uuid) => [LOCAL_QUERY_KEY, 'task', taskId] as const,
  taskOccurrences: (taskId: Uuid, today: IsoDate) =>
    [LOCAL_QUERY_KEY, 'task-occurrences', taskId, today] as const,
  categories: () => [LOCAL_QUERY_KEY, 'categories'] as const,
  // Server-only reads.
  taskHistory: (taskId: Uuid) => ['remote', 'task-history', taskId] as const,
  profile: () => ['profile'] as const,
  // Server-computed, with a read-only offline copy (storage/jsonCache.ts).
  streaks: () => ['streaks'] as const,
};
