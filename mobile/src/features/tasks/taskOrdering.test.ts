/// <reference types="node" />
/**
 * The local lists' order, run against a real SQLite (Node's built-in one) with the app's
 * own migrations, writes and reads: an ORDER BY can only be checked by executing it.
 * The expected orders match the server's (backend tests/test_today.py, test_upcoming.py,
 * test_tasks_api.py).
 */
import { beforeEach, describe, expect, it } from '@jest/globals';
import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';
import { DatabaseSync } from 'node:sqlite';

import type { Priority, Task } from '@/api/types';
import { migrateDatabase } from '@/storage/database';

import {
  getTodayEntries,
  getUpcomingEntries,
  listTasks,
  upsertOccurrence,
  upsertTask,
} from './taskRepository';
import { DEFAULT_UPCOMING_FILTERS } from './upcoming';

const TODAY = '2026-11-12';
const TOMORROW = '2026-11-13';

/** The part of expo-sqlite's async API the repository and migrations use. */
function nodeDatabase(): SQLiteDatabase {
  const sqlite = new DatabaseSync(':memory:');
  const db = {
    execAsync: async (sql: string) => sqlite.exec(sql),
    runAsync: async (sql: string, params: SQLiteBindValue[] = []) =>
      sqlite.prepare(sql).run(...(params as (string | number | null)[])),
    getAllAsync: async (sql: string, params: SQLiteBindValue[] = []) =>
      sqlite.prepare(sql).all(...(params as (string | number | null)[])),
    getFirstAsync: async (sql: string, params: SQLiteBindValue[] = []) =>
      sqlite.prepare(sql).get(...(params as (string | number | null)[])) ?? null,
    withExclusiveTransactionAsync: async (task: (txn: unknown) => Promise<void>) => {
      sqlite.exec('BEGIN');
      await task(db);
      sqlite.exec('COMMIT');
    },
  };
  return db as unknown as SQLiteDatabase;
}

let db: SQLiteDatabase;
let created = 0;

interface TaskSpec {
  id: string;
  title: string;
  priority: Priority;
  /** Scheduled date; omitted for list-only tasks. */
  on?: string;
  /** UTC due timestamp, as the server sends it. */
  dueAt?: string;
}

async function addTask({ id, title, priority, on, dueAt }: TaskSpec): Promise<void> {
  created += 1;
  const task: Task = {
    id,
    title,
    description: '',
    category: null,
    priority,
    difficulty: 2,
    due_date: on ?? null,
    due_time: null,
    reminder_time: null,
    reminder_repeat_interval_minutes: null,
    timezone: 'UTC',
    is_active: true,
    recurrence: null,
    schedule_version: 1,
    // Later tasks are newer.
    created_at: `2026-11-01T08:${String(created).padStart(2, '0')}:00Z`,
    updated_at: '2026-11-01T08:00:00Z',
  };
  await upsertTask(db, task);
  if (on) {
    await upsertOccurrence(db, {
      id: `${id}:${on}`,
      task: id,
      scheduled_for: on,
      due_at: dueAt ?? null,
      is_cancelled: false,
      completion_id: null,
      completed_at: null,
      updated_at: '2026-11-01T08:00:00Z',
    });
  }
}

const titles = (entries: readonly { task: Task }[]) => entries.map((entry) => entry.task.title);

describe('local list order', () => {
  beforeEach(async () => {
    db = nodeDatabase();
    created = 0;
    await migrateDatabase(db);
  });

  it('shows higher priority first on Today, whatever the due time', async () => {
    await addTask({
      id: 'a',
      title: 'Low early',
      priority: 1,
      on: TODAY,
      dueAt: `${TODAY}T07:00:00Z`,
    });
    await addTask({ id: 'b', title: 'Urgent untimed', priority: 4, on: TODAY });
    await addTask({
      id: 'c',
      title: 'High A, late',
      priority: 3,
      on: TODAY,
      dueAt: `${TODAY}T18:00:00Z`,
    });
    await addTask({
      id: 'd',
      title: 'High B, early',
      priority: 3,
      on: TODAY,
      dueAt: `${TODAY}T09:00:00Z`,
    });
    await addTask({ id: 'e', title: 'Medium B', priority: 2, on: TODAY });
    await addTask({ id: 'f', title: 'Medium A', priority: 2, on: TODAY });

    const { dueToday } = await getTodayEntries(db, TODAY);

    expect(titles(dueToday)).toEqual([
      'Urgent untimed',
      'High B, early',
      'High A, late',
      'Medium A',
      'Medium B',
      'Low early',
    ]);
  });

  it('keeps identical tasks in occurrence-key order', async () => {
    for (const id of ['t3', 't1', 't2'])
      await addTask({ id, title: 'Same', priority: 2, on: TODAY });

    const { dueToday } = await getTodayEntries(db, TODAY);

    expect(dueToday.map((entry) => entry.occurrence.id)).toEqual([
      `t1:${TODAY}`,
      `t2:${TODAY}`,
      `t3:${TODAY}`,
    ]);
  });

  it('orders Upcoming by date, then priority within each date', async () => {
    const dayAfter = '2026-11-14';
    await addTask({
      id: 'a',
      title: 'Day 2 low',
      priority: 1,
      on: dayAfter,
      dueAt: `${dayAfter}T06:00:00Z`,
    });
    await addTask({ id: 'b', title: 'Day 2 urgent', priority: 4, on: dayAfter });
    await addTask({ id: 'c', title: 'Day 1 low', priority: 1, on: TOMORROW });
    await addTask({ id: 'd', title: 'Day 1 high', priority: 3, on: TOMORROW });

    const entries = await getUpcomingEntries(
      db,
      { start: TOMORROW, end: '2026-11-19', ...DEFAULT_UPCOMING_FILTERS },
      TODAY,
    );

    expect(titles(entries)).toEqual(['Day 1 high', 'Day 1 low', 'Day 2 urgent', 'Day 2 low']);
  });

  it('lists all tasks by priority, then newest first', async () => {
    await addTask({ id: 'a', title: 'Old urgent', priority: 4 });
    await addTask({ id: 'b', title: 'Low', priority: 1 });
    await addTask({ id: 'c', title: 'New urgent', priority: 4 });

    const tasks = await listTasks(db, {
      search: '',
      status: 'open',
      priority: null,
      categoryId: null,
    });

    expect(tasks.map((task) => task.title)).toEqual(['New urgent', 'Old urgent', 'Low']);
  });
});
