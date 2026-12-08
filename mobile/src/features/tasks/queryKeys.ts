import type { IsoDate, Uuid } from '@/api/types';

import type { TaskListFilters } from './taskRepository';
import type { UpcomingQuery } from './upcoming';

/**
 * Queries reading SQLite all start with LOCAL_QUERY_KEY so a finished sync (or a local
 * write) can refresh every local view with one invalidation.
 */
export const LOCAL_QUERY_KEY = 'local';

/**
 * Server-computed reads with a read-only offline copy (storage/jsonCache.ts) start with
 * SERVER_COMPUTED_QUERY_KEY: every sync can change them (this device's or another's
 * completions), so the sync coordinator refetches them all with one invalidation.
 */
export const SERVER_COMPUTED_QUERY_KEY = 'computed';

export const queryKeys = {
  today: (today: IsoDate) => [LOCAL_QUERY_KEY, 'today', today] as const,
  upcoming: (query: UpcomingQuery) => [LOCAL_QUERY_KEY, 'upcoming', query] as const,
  taskList: (filters: TaskListFilters) => [LOCAL_QUERY_KEY, 'tasks', filters] as const,
  task: (taskId: Uuid) => [LOCAL_QUERY_KEY, 'task', taskId] as const,
  taskOccurrences: (taskId: Uuid, today: IsoDate) =>
    [LOCAL_QUERY_KEY, 'task-occurrences', taskId, today] as const,
  categories: () => [LOCAL_QUERY_KEY, 'categories'] as const,
  // Server-only reads.
  taskHistory: (taskId: Uuid) => ['remote', 'task-history', taskId] as const,
  profile: () => ['profile'] as const,
  // Device state, refreshed by every reminder reconcile (app start, foreground, sync).
  notificationPermission: () => ['device', 'notification-permission'] as const,
  alarmPrecision: () => ['device', 'alarm-precision'] as const,
  reminderCoverage: () => ['device', 'reminder-coverage'] as const,
  streaks: () => [SERVER_COMPUTED_QUERY_KEY, 'streaks'] as const,
  // The local date in the key refetches the rate when the day (or week) changes.
  weeklyCompletion: (today: IsoDate) =>
    [SERVER_COMPUTED_QUERY_KEY, 'weekly-completion', today] as const,
};
