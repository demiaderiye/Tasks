/**
 * Push the outbox, then pull server changes, applying both atomically to SQLite.
 *
 * Rules (see docs/architecture.md §4):
 * - Rows with pending local operations are not overwritten by pulled data; the pending
 *   operation is the newer intent and its result will reconcile the row.
 * - Conflicts replace the local copy with the server copy and produce a notice.
 * - Rejections trigger a full resync so the server state overwrites the local change.
 */
import type { SQLiteDatabase } from 'expo-sqlite';

import { apiRequest } from '@/api/client';
import type { SyncResponse } from '@/api/types';
import { getCachedProfile } from '@/features/settings/profileCache';
import {
  deleteRowsMissingFromServer,
  deleteTaskOccurrences,
  replaceCategories,
  upsertOccurrence,
  upsertTask,
} from '@/features/tasks/taskRepository';
import { getMeta, LAST_SYNCED_KEY, setMeta, writeTransaction } from '@/storage/database';

import type { OutboxEntry } from './outboxPlanner';
import {
  pendingEntityIds,
  readSendableEntries,
  rebaseTaskUpdates,
  removeOperations,
  setInFlight,
} from './outboxRepository';
import { summarizeResults, type ResultSummary, type SyncNotice } from './syncResults';

const BATCH_SIZE = 100; // backend: apps/sync/config.py MAX_OPERATIONS_PER_SYNC
const MAX_ROUNDS = 10;
const CURSOR_KEY = 'sync.cursor';

export interface SyncOutcome {
  notices: SyncNotice[];
}

export async function synchronize(db: SQLiteDatabase): Promise<SyncOutcome> {
  const notices: SyncNotice[] = [];
  // Whose data this run brings in. Signing out clears the database while a request may
  // still be out; the answer then belongs to an account no longer here and is dropped.
  const accountId = (await getCachedProfile(db))?.id ?? null;
  let fullResync = (await getMeta(db, CURSOR_KEY)) === null;

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const entries = await readSendableEntries(db, BATCH_SIZE);
    const response = await sendBatch(db, entries, fullResync);
    const summary = summarizeResults(response.results, entries);
    if (!(await applyResponse(db, accountId, response, summary, fullResync))) {
      return { notices: [] };
    }
    notices.push(...summary.notices);

    if (summary.needsFullResync && !fullResync) {
      fullResync = true;
      continue;
    }
    fullResync = false;
    if ((await readSendableEntries(db, 1)).length === 0) break;
  }
  return { notices };
}

async function sendBatch(
  db: SQLiteDatabase,
  entries: OutboxEntry[],
  fullResync: boolean,
): Promise<SyncResponse> {
  const seqs = entries.map((entry) => entry.seq);
  await setInFlight(db, seqs, true);
  try {
    return await apiRequest<SyncResponse>('/sync/', {
      method: 'POST',
      body: {
        cursor: fullResync ? null : await getMeta(db, CURSOR_KEY),
        operations: entries.map((entry) => ({
          operation_id: entry.operationId,
          type: entry.type,
          payload: entry.payload,
        })),
      },
    });
  } catch (error) {
    // Unanswered: release the entries so they can merge again and be resent later.
    // Resending is safe because the server deduplicates by operation_id.
    await setInFlight(db, seqs, false);
    throw error;
  }
}

/** False, writing nothing, when `accountId` is no longer the account signed in here. */
async function applyResponse(
  db: SQLiteDatabase,
  accountId: number | null,
  response: SyncResponse,
  summary: ResultSummary,
  fullResync: boolean,
): Promise<boolean> {
  let applied = false;
  await writeTransaction(db, async (txn) => {
    // Inside the transaction, so a sign-out's clearing either came first (and is seen
    // here) or waits for this one to commit.
    if ((await getCachedProfile(txn))?.id !== accountId) return;
    await removeOperations(txn, summary.settledOperationIds);
    for (const task of summary.serverTasks) {
      await rebaseTaskUpdates(txn, task.id, task.updated_at);
    }

    const pending = await pendingEntityIds(txn);
    // A schedule revision can drop or add any of a task's occurrences, so the server's
    // set replaces the local one (except rows with operations still queued).
    await deleteTaskOccurrences(txn, response.changes.replaced_occurrence_tasks ?? [], pending);
    // Result entities first, then the change feed, which was read after the operations
    // were applied and is therefore at least as fresh.
    for (const task of [...summary.serverTasks, ...response.changes.tasks]) {
      if (!pending.has(task.id)) await upsertTask(txn, task);
    }
    for (const occurrence of [...summary.serverOccurrences, ...response.changes.occurrences]) {
      if (!pending.has(occurrence.id)) await upsertOccurrence(txn, occurrence);
    }
    await replaceCategories(txn, response.changes.categories);

    if (fullResync) {
      const serverTaskIds = new Set(response.changes.tasks.map((task) => task.id));
      const serverOccurrenceIds = new Set(response.changes.occurrences.map((o) => o.id));
      await deleteRowsMissingFromServer(txn, 'tasks', union(serverTaskIds, pending));
      await deleteRowsMissingFromServer(txn, 'occurrences', union(serverOccurrenceIds, pending), {
        keepTaskIds: pending,
      });
    }

    await setMeta(txn, CURSOR_KEY, response.cursor);
    await setMeta(txn, LAST_SYNCED_KEY, new Date().toISOString());
    applied = true;
  });
  return applied;
}

function union<T>(first: Set<T>, second: Set<T>): Set<T> {
  return new Set([...first, ...second]);
}
