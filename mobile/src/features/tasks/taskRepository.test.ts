import { describe, expect, it } from '@jest/globals';
import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';

import type { Profile } from '@/api/types';
import { cacheProfile } from '@/features/settings/profileCache';
import { migrateDatabase } from '@/storage/database';
import { nodeDatabase } from '@/testing/nodeDatabase';
import { addTaskWithOccurrences, offset } from '@/testing/reminderFixtures';

import { completeOccurrence } from './taskCommands';
import { getOpenOccurrenceKeys, getReminderCandidates, getUpcomingEntries } from './taskRepository';
import { DEFAULT_UPCOMING_FILTERS, type UpcomingQuery } from './upcoming';

const TODAY = '2026-11-12';

const RANGE = { start: '2026-11-13', end: '2026-11-19' };

/** Records the statement and returns canned rows (SQLite itself is native-only). */
function recordingDb(rows: Record<string, unknown>[] = []) {
  const calls: { sql: string; params: SQLiteBindValue[] }[] = [];
  const db = {
    getAllAsync: async (sql: string, params: SQLiteBindValue[]) => {
      calls.push({ sql, params });
      return rows;
    },
  } as unknown as SQLiteDatabase;
  return { db, calls };
}

function query(overrides: Partial<UpcomingQuery> = {}): UpcomingQuery {
  return { ...RANGE, ...DEFAULT_UPCOMING_FILTERS, ...overrides };
}

const ROW = {
  id: 't1:2026-11-14',
  task_id: 't1',
  scheduled_for: '2026-11-14',
  due_at: null,
  is_cancelled: 0,
  completion_id: null,
  completed_at: null,
  updated_at: '2026-11-12T08:00:00Z',
  next_scheduled_for: '2026-11-15',
  task_title: 'Gym',
  task_description: '',
  task_category_id: 'c1',
  task_priority: 3,
  task_difficulty: 2,
  task_due_date: null,
  task_due_time: null,
  task_reminders: '[]',
  task_timezone: 'UTC',
  task_is_active: 1,
  task_recurrence: '{"frequency":"daily","interval":1}',
  task_schedule_version: 1,
  task_created_at: '2026-11-01T08:00:00Z',
  task_updated_at: '2026-11-12T08:00:00Z',
};

describe('getUpcomingEntries', () => {
  it('reads open occurrences of active tasks in the inclusive date range', async () => {
    const { db, calls } = recordingDb();

    await getUpcomingEntries(db, query(), TODAY);

    const [call] = calls;
    expect(call?.params).toEqual([RANGE.start, RANGE.end]);
    expect(call?.sql).toContain('t.is_active = 1');
    expect(call?.sql).toContain('o.scheduled_for BETWEEN ? AND ?');
    expect(call?.sql).toContain('o.completed_at IS NULL');
    // The resulting order is checked against real SQLite in taskOrdering.test.ts.
    expect(call?.sql).toMatch(
      /ORDER BY o\.scheduled_for, t\.priority DESC, o\.due_at IS NULL, o\.due_at, t\.title, o\.id$/,
    );
  });

  it('applies category, priority, type and status filters', async () => {
    const { db, calls } = recordingDb();

    await getUpcomingEntries(
      db,
      query({ categoryId: 'c1', priority: 4, kind: 'recurring', status: 'completed' }),
      TODAY,
    );

    const [call] = calls;
    expect(call?.params).toEqual([RANGE.start, RANGE.end, 'c1', 4]);
    expect(call?.sql).toContain('t.category_id = ?');
    expect(call?.sql).toContain('t.priority = ?');
    expect(call?.sql).toContain('t.recurrence IS NOT NULL');
    expect(call?.sql).toContain('o.completed_at IS NOT NULL');
  });

  it('adds no status or type condition for "all"', async () => {
    const { db, calls } = recordingDb();

    await getUpcomingEntries(db, query({ kind: 'all', status: 'all' }), TODAY);

    expect(calls[0]?.sql).not.toContain('completed_at IS');
    expect(calls[0]?.sql).not.toContain('t.recurrence IS');
  });

  it('maps rows to entries with their derived state', async () => {
    const { db } = recordingDb([ROW]);

    const [entry] = await getUpcomingEntries(db, query(), TODAY);

    expect(entry?.occurrence.id).toBe('t1:2026-11-14');
    expect(entry?.task.title).toBe('Gym');
    expect(entry?.task.recurrence?.frequency).toBe('daily');
    expect(entry?.state).toBe('upcoming');
  });
});

describe('reminder reads', () => {
  async function seeded() {
    const db = nodeDatabase();
    await migrateDatabase(db);
    await cacheProfile(db, { id: 1 } as Profile); // signed in, so the completion can queue
    await addTaskWithOccurrences(db, 'a', [offset(15)], ['2026-11-13', '2026-11-14', '2026-11-20']);
    await addTaskWithOccurrences(db, 'none', [], ['2026-11-13']);
    await addTaskWithOccurrences(db, 'archived', [offset(15)], ['2026-11-13']);
    await db.runAsync("UPDATE tasks SET is_active = 0 WHERE id = 'archived'");
    await db.runAsync("UPDATE occurrences SET is_cancelled = 1 WHERE id = 'a:2026-11-14'");
    return db;
  }

  it('lists open occurrences in range of active tasks that have rules', async () => {
    const db = await seeded();
    await completeOccurrence(db, 'a:2026-11-13');
    await addTaskWithOccurrences(db, 'b', [offset(60)], ['2026-11-19']);

    const candidates = await getReminderCandidates(db, '2026-11-13', '2026-11-19');

    expect(candidates).toEqual([
      {
        taskId: 'b',
        taskTitle: 'Task b',
        occurrenceKey: 'b:2026-11-19',
        scheduledFor: '2026-11-19',
        dueTime: '14:00:00',
        timeZone: 'UTC',
        reminders: [offset(60)],
      },
    ]);
  });

  it('tells which keys are still open', async () => {
    const db = await seeded();

    const open = await getOpenOccurrenceKeys(db, [
      'a:2026-11-13',
      'a:2026-11-14',
      'archived:2026-11-13',
      'a:2026-12-31',
    ]);

    expect(open).toEqual(new Set(['a:2026-11-13']));
    expect(await getOpenOccurrenceKeys(db, [])).toEqual(new Set());
  });
});
