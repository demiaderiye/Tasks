import type { SQLiteDatabase } from 'expo-sqlite';

export const DATABASE_NAME = 'task-app.db';

/**
 * Ordered schema migrations, tracked with PRAGMA user_version. Append new entries;
 * never edit a shipped one.
 *
 * The local tables mirror the API shapes. `tasks.updated_at` always holds the *server*
 * version stamp (local edits leave it untouched) so offline edits can be checked for
 * conflicts. Occurrence completion is stored as `completed_at`; a NULL `completion_id`
 * with a non-NULL `completed_at` means "completed offline, not yet synced".
 */
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE categories (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category_id TEXT,
    priority INTEGER NOT NULL,
    difficulty INTEGER NOT NULL,
    due_date TEXT,
    due_time TEXT,
    timezone TEXT NOT NULL,
    is_active INTEGER NOT NULL,
    recurrence TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE occurrences (
    id TEXT PRIMARY KEY NOT NULL,
    task_id TEXT NOT NULL,
    scheduled_for TEXT,
    due_at TEXT,
    is_cancelled INTEGER NOT NULL DEFAULT 0,
    completion_id TEXT,
    completed_at TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX occurrences_task_idx ON occurrences (task_id, scheduled_for);
  CREATE INDEX occurrences_date_idx ON occurrences (scheduled_for);
  CREATE TABLE outbox (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    operation_id TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    -- 1 while included in a sync request; such entries are never merged into.
    in_flight INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE meta (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  `,
  // 2: per-task reminders.
  `
  ALTER TABLE tasks ADD COLUMN reminder_time TEXT;
  ALTER TABLE tasks ADD COLUMN reminder_repeat_interval_minutes INTEGER;
  `,
  // 3: virtual occurrences. Occurrence rows are re-keyed from server row UUIDs to stable
  // keys ("<task id>:<date | undated:1>"; undated rows only existed for one-time tasks,
  // segment 1). Queued complete/reopen operations get the same key so they keep
  // coalescing. Cancelled tombstones are obsolete. The server no longer accepts the old
  // occurrence_id (backend tasks 0009); this app's installs start at v3 or later with an
  // empty outbox, so no queued operation depends on it. Kept unchanged as history.
  `
  ALTER TABLE tasks ADD COLUMN schedule_version INTEGER NOT NULL DEFAULT 1;
  DELETE FROM occurrences WHERE is_cancelled = 1;
  UPDATE outbox
     SET payload = json_set(payload, '$.occurrence_key', (
           SELECT o.task_id || ':' || COALESCE(o.scheduled_for, 'undated:1')
             FROM occurrences o WHERE o.id = json_extract(outbox.payload, '$.occurrence_id'))),
         entity_id = (
           SELECT o.task_id || ':' || COALESCE(o.scheduled_for, 'undated:1')
             FROM occurrences o WHERE o.id = outbox.entity_id)
   WHERE type IN ('occurrence.complete', 'occurrence.reopen')
     AND EXISTS (SELECT 1 FROM occurrences o WHERE o.id = outbox.entity_id);
  UPDATE occurrences SET id = task_id || ':' || COALESCE(scheduled_for, 'undated:1');
  `,
  // 4: reminder rules (backend tasks 0010). A task's rules are stored as JSON, like its
  // recurrence, in the API shape. A former reminder_time becomes one time-of-day rule, in
  // cached tasks and in queued task operations (so an offline reminder edit still syncs);
  // the repeat interval is retired. The server converts its copy the same way and sends
  // the task again, replacing this temporary rule ID.
  `
  ALTER TABLE tasks ADD COLUMN reminders TEXT NOT NULL DEFAULT '[]';
  UPDATE tasks
     SET reminders = json_array(json_object(
           'id', lower(hex(randomblob(16))), 'minutes_before', NULL, 'time_of_day', reminder_time))
   WHERE reminder_time IS NOT NULL;
  ALTER TABLE tasks DROP COLUMN reminder_time;
  ALTER TABLE tasks DROP COLUMN reminder_repeat_interval_minutes;
  UPDATE outbox
     SET payload = json_remove(
           json_set(payload, '$.reminders', CASE
             WHEN json_extract(payload, '$.reminder_time') IS NULL THEN json('[]')
             ELSE json_array(json_object('id', lower(hex(randomblob(16))), 'minutes_before', NULL,
                                         'time_of_day', json_extract(payload, '$.reminder_time')))
           END),
           '$.reminder_time', '$.reminder_repeat_interval_minutes')
   WHERE type = 'task.create';
  UPDATE outbox
     SET payload = json_set(payload, '$.changes.reminders', CASE
           WHEN json_extract(payload, '$.changes.reminder_time') IS NULL THEN json('[]')
           ELSE json_array(json_object('id', lower(hex(randomblob(16))), 'minutes_before', NULL,
                                       'time_of_day', json_extract(payload, '$.changes.reminder_time')))
         END)
   WHERE type = 'task.update' AND json_type(payload, '$.changes.reminder_time') IS NOT NULL;
  UPDATE outbox
     SET payload = json_remove(payload, '$.changes.reminder_time',
                               '$.changes.reminder_repeat_interval_minutes')
   WHERE type = 'task.update';
  `,
];

// ------------------------------------------------------------------ writes

type TransactionTask = Parameters<SQLiteDatabase['withExclusiveTransactionAsync']>[0];

const writeQueues = new WeakMap<SQLiteDatabase, Promise<unknown>>();

/**
 * Runs `write` after every write already started on `db`: one writer at a time.
 *
 * expo-sqlite runs each exclusive transaction on a connection of its own, and SQLite
 * fails a write that meets another connection's open transaction with "database is
 * locked". A transaction that read first fails the same way at its first write if another
 * connection committed in between (SQLITE_BUSY_SNAPSHOT), which no busy timeout can
 * resolve; and a busy timeout would block the one native thread every expo-sqlite call
 * shares. Reopening the app with an expired access token made this common: the sync and
 * the server-computed reads wait for one token refresh, then their writes land together.
 *
 * Inside a transaction, write through its `txn` only: a write queued on `db` would wait
 * for the transaction it is part of.
 */
export function serializeWrite<T>(db: SQLiteDatabase, write: () => Promise<T>): Promise<T> {
  const result = (writeQueues.get(db) ?? Promise.resolve()).then(write, write);
  writeQueues.set(
    db,
    result.catch(() => undefined),
  );
  return result;
}

/** An exclusive transaction, after any write in progress (see `serializeWrite`). */
export function writeTransaction(db: SQLiteDatabase, task: TransactionTask): Promise<void> {
  return serializeWrite(db, () => db.withExclusiveTransactionAsync(task));
}

/** `targetVersion` is for tests that build an older database and then upgrade it. */
export async function migrateDatabase(
  db: SQLiteDatabase,
  targetVersion: number = MIGRATIONS.length,
): Promise<void> {
  await db.execAsync('PRAGMA journal_mode = WAL;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const currentVersion = row?.user_version ?? 0;
  for (let version = currentVersion; version < targetVersion; version += 1) {
    await writeTransaction(db, async (txn) => {
      await txn.execAsync(MIGRATIONS[version] ?? '');
      await txn.execAsync(`PRAGMA user_version = ${version + 1}`);
    });
  }
}

/** Remove all user data, e.g. on logout, so the next account starts clean. */
export async function clearUserData(db: SQLiteDatabase): Promise<void> {
  await writeTransaction(db, async (txn) => {
    await txn.execAsync(
      'DELETE FROM occurrences; DELETE FROM tasks; DELETE FROM categories; DELETE FROM outbox; DELETE FROM meta;',
    );
  });
}

/**
 * When the last sync finished (ISO), written by the sync engine. Here rather than in the
 * engine so readers (sync status, reminder coverage) do not load the API client.
 */
export const LAST_SYNCED_KEY = 'sync.lastSyncedAt';

export async function getMeta(db: SQLiteDatabase, key: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>('SELECT value FROM meta WHERE key = ?', [
    key,
  ]);
  return row?.value ?? null;
}

/**
 * `stillCurrent` is for values fetched from the server: checked when the write's turn
 * comes, so a value from a session that has since ended (a sign-out's clearing may be
 * queued ahead) is not written.
 */
export async function setMeta(
  db: SQLiteDatabase,
  key: string,
  value: string,
  stillCurrent: () => boolean = () => true,
): Promise<void> {
  await serializeWrite(db, async () => {
    if (!stillCurrent()) return;
    await db.runAsync(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, value],
    );
  });
}

export async function deleteMeta(db: SQLiteDatabase, key: string): Promise<void> {
  await serializeWrite(db, () => db.runAsync('DELETE FROM meta WHERE key = ?', [key]));
}
