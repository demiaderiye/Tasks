import { randomUUID } from 'expo-crypto';
import type { SQLiteBindValue, SQLiteDatabase } from 'expo-sqlite';

import type { OperationType, Uuid } from '@/api/types';
import { getCachedProfile } from '@/features/settings/profileCache';
import { assertNever } from '@/lib/assertNever';
import { serializeWrite } from '@/storage/database';

import { planEnqueue, type NewOperation, type OutboxEntry } from './outboxPlanner';

interface OutboxRow {
  seq: number;
  operation_id: string;
  type: OperationType;
  entity_id: string;
  payload: string;
  in_flight: number;
}

function toEntry(row: OutboxRow): OutboxEntry {
  return {
    seq: row.seq,
    operationId: row.operation_id,
    type: row.type,
    entityId: row.entity_id,
    payload: JSON.parse(row.payload) as Record<string, unknown>,
    inFlight: row.in_flight === 1,
  };
}

/** `where` must be a constant SQL fragment; values always go through `params`. */
async function readEntries(
  db: SQLiteDatabase,
  where = '1 = 1',
  params: SQLiteBindValue[] = [],
  limit = -1,
): Promise<OutboxEntry[]> {
  const rows = await db.getAllAsync<OutboxRow>(
    `SELECT * FROM outbox WHERE ${where} ORDER BY seq LIMIT ?`,
    [...params, limit],
  );
  return rows.map(toEntry);
}

/** A local change made with no account signed in here (after a sign-out's clearing). */
export class SignedOutError extends Error {
  constructor() {
    super('No account is signed in on this device.');
    this.name = 'SignedOutError';
  }
}

/**
 * Call inside the same transaction as the local write it describes. Throws
 * `SignedOutError`, rolling the change back, when local data has no account: a change
 * tapped while a sign-out's clearing waited in the write queue would otherwise land in the
 * emptied database and be sent as the next account's.
 */
export async function enqueueOperation(db: SQLiteDatabase, operation: NewOperation): Promise<void> {
  if ((await getCachedProfile(db)) === null) throw new SignedOutError();
  const plan = planEnqueue(await readEntries(db), operation);
  switch (plan.kind) {
    case 'append':
      await db.runAsync(
        'INSERT INTO outbox (operation_id, type, entity_id, payload, created_at) VALUES (?, ?, ?, ?, ?)',
        [
          randomUUID(),
          plan.operation.type,
          plan.operation.entityId,
          JSON.stringify(plan.operation.payload),
          new Date().toISOString(),
        ],
      );
      return;
    case 'replacePayload':
      await db.runAsync('UPDATE outbox SET payload = ? WHERE seq = ?', [
        JSON.stringify(plan.payload),
        plan.seq,
      ]);
      return;
    case 'remove':
      await db.runAsync('DELETE FROM outbox WHERE seq = ?', [plan.seq]);
      return;
    case 'skip':
      return;
    default:
      assertNever(plan, 'outbox plan');
  }
}

export function readSendableEntries(db: SQLiteDatabase, limit: number): Promise<OutboxEntry[]> {
  return readEntries(db, 'in_flight = 0', [], limit);
}

export async function setInFlight(db: SQLiteDatabase, seqs: number[], inFlight: boolean) {
  if (seqs.length === 0) return;
  const placeholders = seqs.map(() => '?').join(', ');
  await serializeWrite(db, () =>
    db.runAsync(`UPDATE outbox SET in_flight = ? WHERE seq IN (${placeholders})`, [
      inFlight ? 1 : 0,
      ...seqs,
    ]),
  );
}

/** After a crash mid-sync nothing is really in flight; the server replays duplicates safely. */
export async function resetInFlight(db: SQLiteDatabase): Promise<void> {
  await serializeWrite(db, () => db.runAsync('UPDATE outbox SET in_flight = 0'));
}

export async function removeOperations(db: SQLiteDatabase, operationIds: Uuid[]): Promise<void> {
  for (const operationId of operationIds) {
    await db.runAsync('DELETE FROM outbox WHERE operation_id = ?', [operationId]);
  }
}

export async function pendingEntityIds(db: SQLiteDatabase): Promise<Set<Uuid>> {
  const rows = await db.getAllAsync<{ entity_id: string }>('SELECT DISTINCT entity_id FROM outbox');
  return new Set(rows.map((row) => row.entity_id));
}

export async function countPendingOperations(db: SQLiteDatabase): Promise<number> {
  const row = await db.getFirstAsync<{ count: number }>('SELECT COUNT(*) AS count FROM outbox');
  return row?.count ?? 0;
}

/**
 * Point remaining updates for a task at the server version just received. They were made
 * on top of the operation that produced that version, so they are not real conflicts.
 */
export async function rebaseTaskUpdates(
  db: SQLiteDatabase,
  taskId: Uuid,
  serverUpdatedAt: string,
): Promise<void> {
  const entries = await readEntries(db, "type = 'task.update' AND entity_id = ?", [taskId]);
  for (const entry of entries) {
    const payload = { ...entry.payload, base_updated_at: serverUpdatedAt };
    await db.runAsync('UPDATE outbox SET payload = ? WHERE seq = ?', [
      JSON.stringify(payload),
      entry.seq,
    ]);
  }
}
