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
 *
 * Also session isolation (CLAUDE.md): work started in one authentication session writes
 * nothing once it has ended, even if the same account signs in again.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { QueryClient } from '@tanstack/react-query';
import type { SQLiteDatabase } from 'expo-sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { apiRequest } from '@/api/client';
import type { Profile, SyncResponse } from '@/api/types';
import { endSession, startSession } from '@/features/auth/session';
import { tokenStorage } from '@/features/auth/tokenStorage';
import { cacheProfile, getCachedProfile } from '@/features/settings/profileCache';
import { completeOccurrence } from '@/features/tasks/taskCommands';
import { clearUserData, getMeta, migrateDatabase, writeTransaction } from '@/storage/database';
import { metaJsonCache } from '@/storage/jsonCache';
import { memorySecureStore } from '@/testing/memorySecureStore';
import { nodeDatabase } from '@/testing/nodeDatabase';
import { addTaskWithOccurrences } from '@/testing/reminderFixtures';

import { countPendingOperations, SignedOutError } from './outboxRepository';
import { synchronize } from './syncEngine';

jest.mock('@/api/client', () => ({ apiRequest: jest.fn() }));
jest.mock('expo-notifications', () => jest.requireActual('@/testing/fakeNotifications'));

const DAY = '2026-12-10';
const PROFILE: Profile = {
  id: 7,
  email: 'a@example.test',
  display_name: 'A',
  date_joined: '2026-12-01T00:00:00Z',
  settings: { timezone: 'UTC' },
};
const OTHER_ACCOUNT: Profile = { ...PROFILE, id: 8, email: 'b@example.test', display_name: 'B' };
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
  // Signed in as PROFILE.
  memorySecureStore();
  await tokenStorage.save({ access: 'access-a', refresh: 'refresh-a' });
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
        cacheWrite = metaJsonCache(db, 'weekly-completion', tokenStorage.sessionCheck()).write({
          percent: 50,
        });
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
    await metaJsonCache(db, 'weekly-completion', tokenStorage.sessionCheck()).write({
      percent: 50,
    });

    // Only the completion's operation is queued: the failed one left nothing behind.
    expect(await countPendingOperations(db)).toBe(1);
    expect(await getMeta(db, 'weekly-completion')).toBe('{"percent":50}');
  });
});

describe('session isolation', () => {
  const queryClient = new QueryClient();

  /** The sync's request stays unanswered until the returned function answers it. */
  function holdSyncAnswer(): (response: SyncResponse) => void {
    let answer: (response: SyncResponse) => void = () => undefined;
    const pending = new Promise<SyncResponse>((resolve) => {
      answer = resolve;
    });
    // Logout is answered at once; the sync waits.
    jest
      .mocked(apiRequest)
      .mockImplementation(((path: string) =>
        path === '/sync/' ? pending : Promise.resolve(undefined)) as typeof apiRequest);
    return answer;
  }

  async function untilSyncRequestSent() {
    while (!jest.mocked(apiRequest).mock.calls.some(([path]) => path === '/sync/')) {
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
  }

  async function expectNothingFromTheOldSession() {
    expect(await db.getAllAsync('SELECT id FROM categories')).toEqual([]);
    expect(await getMeta(db, 'sync.cursor')).toBeNull();
    expect(await getMeta(db, 'sync.lastSyncedAt')).toBeNull();
  }

  it.each([
    ['A signs out', null],
    ['A signs out and B signs in', OTHER_ACCOUNT],
    ['A signs out and signs in again', PROFILE],
  ] as const)('%s while the sync waits: its answer is dropped', async (_case, nextAccount) => {
    const answer = holdSyncAnswer();
    const sync = synchronize(db);
    await untilSyncRequestSent();

    await endSession(db, queryClient);
    if (nextAccount) {
      await startSession(db, { access: 'access-next', refresh: 'refresh-next' }, nextAccount);
    }
    answer(serverAnswer());
    await sync;

    // The old session's answer must not land in the cleared database, where the next
    // session would see it and continue from its cursor; an account id can't tell two
    // sessions of the same account apart, the session can.
    await expectNothingFromTheOldSession();
    expect((await getCachedProfile(db))?.id ?? null).toBe(nextAccount?.id ?? null);
  });

  it('refuses a change tapped while the sign-out clearing waits in the write queue', async () => {
    const clearing = clearUserData(db);
    const tap = completeOccurrence(db, `a:${DAY}`);

    await clearing;
    await expect(tap).rejects.toBeInstanceOf(SignedOutError);
    // Nothing for the next account to send as its own.
    expect(await countPendingOperations(db)).toBe(0);
  });

  it('drops server values fetched in a session that has ended', async () => {
    // Taken when the requests left, as the streaks, weekly-rate and profile reads do.
    const oldSession = tokenStorage.sessionCheck();
    await endSession(db, queryClient);
    await startSession(db, { access: 'access-again', refresh: 'refresh-again' }, PROFILE);

    await metaJsonCache(db, 'streaks', oldSession).write({ daily: 3 });
    await cacheProfile(db, { ...PROFILE, display_name: 'Old answer' }, oldSession);

    expect(await getMeta(db, 'streaks')).toBeNull();
    expect((await getCachedProfile(db))?.display_name).toBe('A');
  });
});
