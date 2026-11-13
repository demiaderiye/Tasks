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
  // Progression: server-authoritative, the sheet has a read-only offline copy.
  character: () => ['character'] as const,
  catalog: () => ['remote', 'character-catalog'] as const,
  rewardHistory: () => ['remote', 'reward-history'] as const,
  categorySkills: () => ['remote', 'category-skills'] as const,
  inventory: () => ['inventory'] as const,
  streaks: () => ['streaks'] as const,
  chestHistory: () => ['remote', 'chest-history'] as const,
};
