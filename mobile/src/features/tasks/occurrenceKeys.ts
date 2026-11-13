/**
 * Stable occurrence keys and the local effect of offline schedule edits.
 *
 * Occurrences are virtual on the server (docs/architecture.md §3): an occurrence is
 * identified by "<task id>:<YYYY-MM-DD>" or "<task id>:undated:<segment>", never by a
 * stored row ID. The device does not run the recurrence engine; after a schedule edit it
 * only fixes what it can know for sure, and the next sync replaces the task's
 * occurrences with the server's (the feed lists it in `replaced_occurrence_tasks`).
 */
import type { IsoDate, Task, Uuid } from '@/api/types';

export type OccurrenceKey = string;

/** Segment of a brand-new task's undated one-time instance (its first version). */
export const FIRST_SEGMENT = 1;

export function occurrenceKey(
  taskId: Uuid,
  scheduledFor: IsoDate | null,
  segment: number = FIRST_SEGMENT,
): OccurrenceKey {
  return `${taskId}:${scheduledFor ?? `undated:${segment}`}`;
}

export interface LocalOccurrenceRow {
  id: OccurrenceKey;
  scheduled_for: IsoDate | null;
  completed: boolean;
}

export interface LocalScheduleEdit {
  deleteIds: OccurrenceKey[];
  /** Move the one-time instance to its new date (completion state travels with it). */
  move: { from: OccurrenceKey; to: OccurrenceKey; scheduledFor: IsoDate } | null;
  /** A pending one-time instance the device can create without the server. */
  insert: { id: OccurrenceKey; scheduledFor: IsoDate } | null;
}

/**
 * The one-time instance follows its new date: moved when the date is free, dropped when a
 * row for the new date already exists, created when there was no row to move.
 */
function moveOneTimeInstance(
  current: LocalOccurrenceRow | undefined,
  target: OccurrenceKey,
  scheduledFor: IsoDate,
  targetExists: boolean,
): Partial<LocalScheduleEdit> {
  if (current === undefined) {
    return targetExists ? {} : { insert: { id: target, scheduledFor } };
  }
  return targetExists
    ? { deleteIds: [current.id] }
    : { move: { from: current.id, to: target, scheduledFor } };
}

/**
 * Local rows to drop, move or add after `before` became `after` offline.
 *
 * - One-time → one-time: the task keeps one logical instance, so it moves to the new
 *   date (a completed one stays completed, like on the server).
 * - Any other change applies from today: incomplete rows from today on may no longer
 *   exist, so they are dropped; past and completed rows are history and stay. A new
 *   dated one-time instance is added; recurring ones arrive with the next sync.
 */
export function planLocalScheduleEdit(
  before: Task,
  after: Task,
  rows: readonly LocalOccurrenceRow[],
  today: IsoDate,
): LocalScheduleEdit {
  const plan: LocalScheduleEdit = { deleteIds: [], move: null, insert: null };
  const existing = new Set(rows.map((row) => row.id));

  if (!before.recurrence && !after.recurrence) {
    const current = rows.find((row) => row.scheduled_for === before.due_date);
    if (after.due_date === null) {
      // Undated keys need the segment number, which only the server knows after a move.
      if (current && current.scheduled_for !== null) plan.deleteIds.push(current.id);
      return plan;
    }
    const target = occurrenceKey(after.id, after.due_date);
    return {
      ...plan,
      ...moveOneTimeInstance(current, target, after.due_date, existing.has(target)),
    };
  }

  plan.deleteIds = rows
    .filter((row) => !row.completed && (row.scheduled_for === null || row.scheduled_for >= today))
    .map((row) => row.id);
  if (!after.recurrence && after.due_date !== null) {
    const target = occurrenceKey(after.id, after.due_date);
    if (!existing.has(target) || plan.deleteIds.includes(target)) {
      plan.insert = { id: target, scheduledFor: after.due_date };
    }
  }
  return plan;
}
