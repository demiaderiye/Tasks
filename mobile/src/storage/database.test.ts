/**
 * Schema migration 4 (reminder rules) on a real SQLite: a v3 database with cached tasks
 * and queued operations that use the retired reminder_time / repeat fields upgrades
 * without losing a reminder or a pending edit.
 */
import { beforeEach, describe, expect, it } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';

import { nodeDatabase } from '@/testing/nodeDatabase';

import { migrateDatabase } from './database';

const RULES_VERSION = 4;
let db: SQLiteDatabase;

async function insertV3Task(id: string, reminderTime: string | null, repeat: number | null) {
  await db.runAsync(
    `INSERT INTO tasks (id, title, priority, difficulty, timezone, is_active, created_at,
                        updated_at, reminder_time, reminder_repeat_interval_minutes)
     VALUES (?, 'Task', 2, 2, 'UTC', 1, 'now', 'now', ?, ?)`,
    [id, reminderTime, repeat],
  );
}

async function queue(seq: number, type: string, payload: object) {
  await db.runAsync(
    `INSERT INTO outbox (seq, operation_id, type, entity_id, payload, created_at)
     VALUES (?, ?, ?, 'e', ?, 'now')`,
    [seq, `op-${seq}`, type, JSON.stringify(payload)],
  );
}

async function payload(seq: number): Promise<Record<string, unknown>> {
  const row = await db.getFirstAsync<{ payload: string }>(
    'SELECT payload FROM outbox WHERE seq = ?',
    [seq],
  );
  return JSON.parse(row?.payload ?? 'null') as Record<string, unknown>;
}

const RULE_ID = expect.stringMatching(/^[0-9a-f]{32}$/);

beforeEach(async () => {
  db = nodeDatabase();
  await migrateDatabase(db, RULES_VERSION - 1);
});

describe('migration 4: reminder rules', () => {
  it('turns a cached reminder_time into one time-of-day rule', async () => {
    await insertV3Task('reminded', '07:30:00', 15);
    await insertV3Task('plain', null, null);

    await migrateDatabase(db);

    const rows = await db.getAllAsync<{ id: string; reminders: string }>(
      'SELECT id, reminders FROM tasks ORDER BY id',
    );
    expect(rows.map((row) => [row.id, JSON.parse(row.reminders)])).toEqual([
      ['plain', []],
      ['reminded', [{ id: RULE_ID, minutes_before: null, time_of_day: '07:30:00' }]],
    ]);
    const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(tasks)');
    expect(columns.map((column) => column.name)).not.toContain('reminder_time');
    expect(columns.map((column) => column.name)).not.toContain('reminder_repeat_interval_minutes');
  });

  it('rewrites queued task operations so pending reminder edits still sync', async () => {
    await queue(1, 'task.create', {
      id: 'a',
      title: 'A',
      reminder_time: '09:00',
      reminder_repeat_interval_minutes: 5,
    });
    await queue(2, 'task.create', { id: 'b', title: 'B', reminder_time: null });
    await queue(3, 'task.update', { id: 'c', changes: { title: 'C', reminder_time: '18:00' } });
    await queue(4, 'task.update', { id: 'd', changes: { reminder_time: null } });
    await queue(5, 'task.update', { id: 'e', changes: { reminder_repeat_interval_minutes: 10 } });
    await queue(6, 'task.update', { id: 'f', changes: { title: 'Untouched' } });
    await queue(7, 'occurrence.complete', { occurrence_key: 'f:2026-11-12' });

    await migrateDatabase(db);

    expect(await payload(1)).toEqual({
      id: 'a',
      title: 'A',
      reminders: [{ id: RULE_ID, minutes_before: null, time_of_day: '09:00' }],
    });
    expect(await payload(2)).toEqual({ id: 'b', title: 'B', reminders: [] });
    expect(await payload(3)).toEqual({
      id: 'c',
      changes: {
        title: 'C',
        reminders: [{ id: RULE_ID, minutes_before: null, time_of_day: '18:00' }],
      },
    });
    // Clearing the reminder became clearing the rules; a repeat-only change has no
    // equivalent any more and is dropped.
    expect(await payload(4)).toEqual({ id: 'd', changes: { reminders: [] } });
    expect(await payload(5)).toEqual({ id: 'e', changes: {} });
    expect(await payload(6)).toEqual({ id: 'f', changes: { title: 'Untouched' } });
    expect(await payload(7)).toEqual({ occurrence_key: 'f:2026-11-12' });
  });
});
