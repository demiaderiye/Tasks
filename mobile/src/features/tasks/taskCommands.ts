/**
 * User-initiated task writes. Each command updates SQLite for immediate UI feedback and
 * queues the matching server operation in the same transaction, so the local change and
 * its pending sync can never diverge. Nothing here awards or computes rewards.
 */
import { randomUUID } from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { IsoDateTime, Task, Uuid } from '@/api/types';
import { enqueueOperation } from '@/features/sync/outboxRepository';

import { upsertOccurrence, upsertTask } from './taskRepository';
import type { TaskDraft } from './taskDraft';

export async function createTask(db: SQLiteDatabase, draft: TaskDraft, timezone: string) {
  const taskId = randomUUID();
  // One-time tasks get a client occurrence ID so they can be completed before first sync.
  const occurrenceId = draft.recurrence ? null : randomUUID();
  const now = new Date().toISOString();

  await db.withExclusiveTransactionAsync(async (txn) => {
    await upsertTask(txn, {
      ...draft,
      id: taskId,
      timezone,
      is_active: true,
      created_at: now,
      updated_at: now,
    });
    if (occurrenceId) {
      await upsertOccurrence(txn, {
        id: occurrenceId,
        task: taskId,
        scheduled_for: draft.due_date,
        due_at: null,
        is_cancelled: false,
        completion_id: null,
        completed_at: null,
        updated_at: now,
      });
    }
    await enqueueOperation(txn, {
      type: 'task.create',
      entityId: taskId,
      payload: { ...draft, id: taskId, ...(occurrenceId ? { occurrence_id: occurrenceId } : {}) },
    });
  });
  return taskId;
}

export type TaskChanges = Partial<TaskDraft> & { is_active?: boolean };

export async function updateTask(db: SQLiteDatabase, task: Task, changes: TaskChanges) {
  const updated: Task = { ...task, ...changes };
  await db.withExclusiveTransactionAsync(async (txn) => {
    // `updated` keeps the server's updated_at stamp: it is the conflict-check base.
    await upsertTask(txn, updated);
    if (!updated.recurrence && 'due_date' in changes) {
      await txn.runAsync('UPDATE occurrences SET scheduled_for = ? WHERE task_id = ?', [
        updated.due_date,
        task.id,
      ]);
    }
    await enqueueOperation(txn, {
      type: 'task.update',
      entityId: task.id,
      payload: { id: task.id, base_updated_at: task.updated_at, changes },
    });
  });
}

export async function completeOccurrence(db: SQLiteDatabase, occurrenceId: Uuid) {
  // Device time of the tap: the server judges eligibility as of this moment, so a
  // completion made offline late at night still counts for that day.
  const completedAt: IsoDateTime = new Date().toISOString();
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync(
      'UPDATE occurrences SET completed_at = ?, completion_id = NULL WHERE id = ?',
      [completedAt, occurrenceId],
    );
    await enqueueOperation(txn, {
      type: 'occurrence.complete',
      entityId: occurrenceId,
      payload: { occurrence_id: occurrenceId, completed_at: completedAt },
    });
  });
}

export async function reopenOccurrence(db: SQLiteDatabase, occurrenceId: Uuid) {
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync(
      'UPDATE occurrences SET completed_at = NULL, completion_id = NULL WHERE id = ?',
      [occurrenceId],
    );
    await enqueueOperation(txn, {
      type: 'occurrence.reopen',
      entityId: occurrenceId,
      payload: { occurrence_id: occurrenceId },
    });
  });
}
