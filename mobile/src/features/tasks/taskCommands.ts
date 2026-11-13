/**
 * User-initiated task writes. Each command updates SQLite for immediate UI feedback and
 * queues the matching server operation in the same transaction, so the local change and
 * its pending sync can never diverge. Nothing here awards or computes rewards.
 */
import { randomUUID } from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { IsoDateTime, Task } from '@/api/types';
import { enqueueOperation } from '@/features/sync/outboxRepository';
import { todayInTimeZone } from '@/lib/dates';

import { occurrenceKey, planLocalScheduleEdit, type OccurrenceKey } from './occurrenceKeys';
import {
  deleteOccurrences,
  getLocalOccurrenceRows,
  moveOccurrence,
  upsertOccurrence,
  upsertTask,
} from './taskRepository';
import type { TaskDraft } from './taskDraft';

export async function createTask(db: SQLiteDatabase, draft: TaskDraft, timezone: string) {
  const taskId = randomUUID();
  // A one-time task's occurrence key is deterministic, so it can be completed before the
  // first sync. Recurring occurrences come from the server (no recurrence engine here).
  const occurrenceId = draft.recurrence ? null : occurrenceKey(taskId, draft.due_date);
  const now = new Date().toISOString();

  await db.withExclusiveTransactionAsync(async (txn) => {
    await upsertTask(txn, {
      ...draft,
      id: taskId,
      timezone,
      is_active: true,
      schedule_version: 1,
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
      payload: { ...draft, id: taskId },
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
    if ('due_date' in changes || 'recurrence' in changes) {
      const plan = planLocalScheduleEdit(
        task,
        updated,
        await getLocalOccurrenceRows(txn, task.id),
        todayInTimeZone(task.timezone),
      );
      await deleteOccurrences(txn, plan.deleteIds);
      if (plan.move)
        await moveOccurrence(txn, plan.move.from, plan.move.to, plan.move.scheduledFor);
      if (plan.insert) {
        await upsertOccurrence(txn, {
          id: plan.insert.id,
          task: task.id,
          scheduled_for: plan.insert.scheduledFor,
          due_at: null,
          is_cancelled: false,
          completion_id: null,
          completed_at: null,
          updated_at: new Date().toISOString(),
        });
      }
    }
    await enqueueOperation(txn, {
      type: 'task.update',
      entityId: task.id,
      payload: { id: task.id, base_updated_at: task.updated_at, changes },
    });
  });
}

export async function completeOccurrence(db: SQLiteDatabase, occurrenceId: OccurrenceKey) {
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
      payload: { occurrence_key: occurrenceId, completed_at: completedAt },
    });
  });
}

export async function reopenOccurrence(db: SQLiteDatabase, occurrenceId: OccurrenceKey) {
  await db.withExclusiveTransactionAsync(async (txn) => {
    await txn.runAsync(
      'UPDATE occurrences SET completed_at = NULL, completion_id = NULL WHERE id = ?',
      [occurrenceId],
    );
    await enqueueOperation(txn, {
      type: 'occurrence.reopen',
      entityId: occurrenceId,
      payload: { occurrence_key: occurrenceId },
    });
  });
}
