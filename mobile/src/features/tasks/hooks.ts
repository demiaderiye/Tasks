import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSQLiteContext } from 'expo-sqlite';

import { apiRequest } from '@/api/client';
import type { Completion, Paginated, Task, Uuid } from '@/api/types';
import {
  refreshReminders,
  requestPermissionIfUndetermined,
} from '@/features/reminders/reminderScheduler';
import { useTimeZone } from '@/features/settings/hooks';
import { syncNow } from '@/features/sync/syncStore';
import { todayInTimeZone } from '@/lib/dates';

import { LOCAL_QUERY_KEY, queryKeys } from './queryKeys';
import * as commands from './taskCommands';
import type { TaskDraft } from './taskDraft';
import type { UpcomingQuery } from './upcoming';
import {
  getTask,
  getTaskOccurrences,
  getTodayEntries,
  getUpcomingEntries,
  listTasks,
  type OccurrenceEntry,
  type TaskListFilters,
} from './taskRepository';

export function useToday() {
  return todayInTimeZone(useTimeZone());
}

export function useTodayEntries() {
  const db = useSQLiteContext();
  const today = useToday();
  return useQuery({
    queryKey: queryKeys.today(today),
    queryFn: () => getTodayEntries(db, today),
  });
}

/** Reads synced occurrences from SQLite, so it works offline; `enabled` skips bad ranges. */
export function useUpcomingEntries(query: UpcomingQuery, { enabled = true } = {}) {
  const db = useSQLiteContext();
  const today = useToday();
  return useQuery({
    queryKey: queryKeys.upcoming(query),
    queryFn: () => getUpcomingEntries(db, query, today),
    enabled,
  });
}

export function useTaskList(filters: TaskListFilters) {
  const db = useSQLiteContext();
  return useQuery({
    queryKey: queryKeys.taskList(filters),
    queryFn: () => listTasks(db, filters),
  });
}

export function useTask(taskId: Uuid) {
  const db = useSQLiteContext();
  return useQuery({ queryKey: queryKeys.task(taskId), queryFn: () => getTask(db, taskId) });
}

export function useTaskOccurrences(taskId: Uuid) {
  const db = useSQLiteContext();
  const today = useToday();
  return useQuery({
    queryKey: queryKeys.taskOccurrences(taskId, today),
    queryFn: () => getTaskOccurrences(db, taskId, today),
  });
}

/** Full completion history lives on the server; offline the screen shows local data. */
export function useTaskHistory(taskId: Uuid) {
  return useQuery({
    queryKey: queryKeys.taskHistory(taskId),
    queryFn: () => apiRequest<Paginated<Completion>>(`/tasks/${taskId}/history/`),
    retry: false,
  });
}

/** Checkbox behavior: complete an open occurrence, reopen a completed one. */
export function useToggleOccurrence() {
  const { complete, reopen } = useTaskActions();
  return (entry: OccurrenceEntry) =>
    entry.facts.isCompleted
      ? reopen.mutate(entry.occurrence.id)
      : complete.mutate(entry.occurrence.id);
}

/** The task is already saved: a failing permission prompt must not report a failed save. */
async function askForNotificationsOnFirstReminder(): Promise<void> {
  await requestPermissionIfUndetermined().catch((error: unknown) => {
    console.warn('Could not ask for notification permission', error);
  });
}

/**
 * Local-first task actions: each writes SQLite + the outbox, refreshes local views
 * immediately, then asks the sync coordinator to push when possible.
 */
export function useTaskActions() {
  const db = useSQLiteContext();
  const queryClient = useQueryClient();
  const timeZone = useTimeZone();

  const afterLocalWrite = async () => {
    await queryClient.invalidateQueries({ queryKey: [LOCAL_QUERY_KEY] });
    // Completing, reopening or editing changes which reminders should be pending.
    refreshReminders();
    void syncNow();
  };
  const localMutation = <Input, Output>(write: (input: Input) => Promise<Output>) =>
    // networkMode 'always': local writes must work offline.
    ({ mutationFn: write, onSuccess: afterLocalWrite, networkMode: 'always' as const });

  return {
    create: useMutation(
      localMutation(async (draft: TaskDraft) => {
        const taskId = await commands.createTask(db, draft, timeZone);
        // Ask for permission when it is first needed, not at app start. Saving never waits
        // on it: the rules are saved (and synced) whatever the answer.
        if (draft.reminders.length > 0) await askForNotificationsOnFirstReminder();
        return taskId;
      }),
    ),
    update: useMutation(
      localMutation(async ({ task, changes }: { task: Task; changes: commands.TaskChanges }) => {
        await commands.updateTask(db, task, changes);
        if (changes.reminders?.length) await askForNotificationsOnFirstReminder();
      }),
    ),
    complete: useMutation(
      localMutation((occurrenceId: Uuid) => commands.completeOccurrence(db, occurrenceId)),
    ),
    reopen: useMutation(
      localMutation((occurrenceId: Uuid) => commands.reopenOccurrence(db, occurrenceId)),
    ),
  };
}
