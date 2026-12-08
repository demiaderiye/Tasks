/**
 * Sync next to the app's other SQLite writes, with expo-sqlite's connection model (each
 * exclusive transaction on its own connection, no busy timeout; see `nodeDatabase`).
 *
 * Reopening the app with an expired access token sends the sync and the server-computed
 * reads (streaks, weekly rate, profile) together; they all wait for one token refresh and
 * are answered together, so their cache writes land while the sync applies its response.
 * A write committed between the sync transaction's first read and first write used to
 * fail that transaction with "database is locked" (SQLITE_BUSY_SNAPSHOT), shown as
 * "Something went wrong" (docs/implementation-progress.md, Phase 3 closeout).
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { apiRequest } from '@/api/client';
import type { Profile, SyncResponse } from '@/api/types';
import { completeOccurrence } from '@/features/tasks/taskCommands';
import { cacheProfile } from '@/features/settings/profileCache';
import { clearUserData, getMeta, migrateDatabase, writeTransaction } from '@/storage/database';
import { metaJsonCache } from '@/storage/jsonCache';
import { addTaskWithOccurrences } from '@/testing/reminderFixtures';
import { nodeDatabase } from '@/testing/nodeDatabase';

import { countPendingOperations } from './outboxRepository';
import { synchronize } from './syncEngine';

jest.mock('@/api/client', () => ({ apiRequest: jest.fn() }));

const DAY = '2026-12-10';
const PROFILE: Profile = {
  id: 7,
  email: 'a@example.test',
  display_name: 'A',
  date_joined: '2026-12-01T00:00:00Z',
  settings: { timezone: 'UTC' },
};
let directory: string;
let db: SQLiteDatabase;
/** What a test does when the sync transaction reaches a statement; once. */
let onSyncStatement: { match: RegExp; act: () => void } | null;

function serverAnswer(): SyncResponse {
  return {
    results: [],
    changes: {
      categories: [
        {
          id: 'c1',
          name: 'Work',
          color: '#336699',
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
        },
      ],
      tasks: [],
      occurrences: [],
      replaced_occurrence_tasks: [],
    },
    cursor: '2026-12-10T12:00:00Z',
  };
}

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'task-app-sqlite-'));
  onSyncStatement = null;
  db = nodeDatabase({
    path: join(directory, 'app.db'),
    beforeStatement: (sql, connection) => {
      if (connection !== 'transaction' || !onSyncStatement?.match.test(sql)) return;
      const { act } = onSyncStatement;
      onSyncStatement = null;
      act();
    },
  });
  await migrateDatabase(db);
  await addTaskWithOccurrences(db, 'a', [], [DAY]);
  // Signed in: the sync only applies answers for the account cached here.
  await cacheProfile(db, PROFILE);
  jest.mocked(apiRequest).mockResolvedValue(serverAnswer());
});

afterEach(async () => {
  await db.closeAsync();
  rmSync(directory, { recursive: true, force: true });
});

describe('sync beside other writes', () => {
  it('survives a cache write committed between its first read and first write', async () => {
    let cacheWrite: Promise<void> = Promise.resolve();
    // With nothing queued, the transaction reads the outbox first; its first write is
    // replacing the categories. The cache write lands in between.
    onSyncStatement = {
      match: /^DELETE FROM categories/,
      act: () => {
        cacheWrite = metaJsonCache(db, 'weekly-completion').write({ percent: 50 });
      },
    };

    await synchronize(db);
    await cacheWrite;

    expect(await getMeta(db, 'sync.cursor')).toBe('2026-12-10T12:00:00Z');
    expect(await getMeta(db, 'weekly-completion')).toBe('{"percent":50}');
  });

  it('a completion made while the sync applies its answer waits, and keeps its operation', async () => {
    let completion: Promise<void> = Promise.resolve();
    // After its first write: the sync transaction holds the write lock.
    onSyncStatement = {
      match: /^INSERT INTO categories/,
      act: () => {
        completion = completeOccurrence(db, `a:${DAY}`);
      },
    };

    await synchronize(db);
    await completion;

    const row = await db.getFirstAsync<{ completed_at: string | null }>(
      'SELECT completed_at FROM occurrences WHERE id = ?',
      [`a:${DAY}`],
    );
    expect(row?.completed_at).not.toBeNull();
    expect(await countPendingOperations(db)).toBe(1);
    expect(await getMeta(db, 'sync.cursor')).toBe('2026-12-10T12:00:00Z');
  });

  it('a sign-out while the sync waits for the server keeps the cleared data cleared', async () => {
    let answer: (response: SyncResponse) => void = () => undefined;
    jest.mocked(apiRequest).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );

    const sync = synchronize(db);
    await Promise.resolve(); // the request is out
    await clearUserData(db); // endSession, while the server is still answering
    answer(serverAnswer());
    await sync;

    // The previous account's answer must not land in the cleared database, where the next
    // account to sign in would see it (and continue from its cursor).
    expect(await db.getAllAsync('SELECT id FROM categories')).toEqual([]);
    expect(await getMeta(db, 'sync.cursor')).toBeNull();
  });

  it('a failed write rolls back and releases the queue for the next ones', async () => {
    const failed = writeTransaction(db, async (txn) => {
      await txn.runAsync(
        `INSERT INTO outbox (operation_id, type, entity_id, payload, created_at)
         VALUES ('doomed', 'task.update', 'a', '{}', 'now')`,
      );
      throw new Error('constraint broke halfway');
    });
    const queuedBehind = completeOccurrence(db, `a:${DAY}`);

    await expect(failed).rejects.toThrow('constraint broke halfway');
    await queuedBehind;
    await metaJsonCache(db, 'weekly-completion').write({ percent: 50 });

    // Only the completion's operation is queued: the failed one left nothing behind.
    expect(await countPendingOperations(db)).toBe(1);
    expect(await getMeta(db, 'weekly-completion')).toBe('{"percent":50}');
  });
});
