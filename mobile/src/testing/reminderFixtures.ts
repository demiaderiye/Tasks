/**
 * A recurring task with reminder rules and its synced occurrences, written through the
 * app's repository into a test database (see `nodeDatabase`). Test-only.
 */
import type { SQLiteDatabase } from 'expo-sqlite';

import type { Task, TaskReminder } from '@/api/types';
import { upsertOccurrence, upsertTask } from '@/features/tasks/taskRepository';

export const offset = (minutes: number, id = `r${minutes}`): TaskReminder => ({
  id,
  minutes_before: minutes,
  time_of_day: null,
});

export async function addTaskWithOccurrences(
  db: SQLiteDatabase,
  id: string,
  reminders: TaskReminder[],
  days: string[],
): Promise<Task> {
  const task: Task = {
    id,
    title: `Task ${id}`,
    description: 'Private notes',
    category: null,
    priority: 2,
    difficulty: 2,
    due_date: null,
    due_time: '14:00:00',
    reminders,
    timezone: 'UTC',
    is_active: true,
    recurrence: {
      frequency: 'daily',
      interval: 1,
      weekdays: [],
      month_day: null,
      start_date: days[0] ?? '2026-11-01',
      end_date: null,
    },
    schedule_version: 1,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  };
  await upsertTask(db, task);
  for (const day of days) {
    await upsertOccurrence(db, {
      id: `${id}:${day}`,
      task: id,
      scheduled_for: day,
      due_at: null,
      is_cancelled: false,
      completion_id: null,
      completed_at: null,
      updated_at: '2026-11-01T00:00:00Z',
    });
  }
  return task;
}
