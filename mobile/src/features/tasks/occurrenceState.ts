/**
 * Client mirror of backend/apps/tasks/occurrence_state.py, used to display state and
 * enable completion controls while offline. The backend stays authoritative: if the two
 * ever disagree, the server rejects the operation and the next sync corrects local data.
 * ISO dates (YYYY-MM-DD) compare correctly as strings.
 */
import type { IsoDate, OccurrenceState } from '@/api/types';

export interface OccurrenceFacts {
  isCancelled: boolean;
  isCompleted: boolean;
  isRecurring: boolean;
  scheduledFor: IsoDate | null;
  /** Date of the next non-cancelled occurrence of the same task, if any. */
  nextScheduledFor: IsoDate | null;
}

export function resolveState(facts: OccurrenceFacts, today: IsoDate): OccurrenceState {
  if (facts.isCancelled) return 'cancelled';
  if (facts.isCompleted) return 'completed';
  if (facts.scheduledFor === null) return 'unscheduled';
  if (facts.scheduledFor > today) return 'upcoming';
  if (facts.scheduledFor === today) return 'due_today';
  // A recurring occurrence is "missed" once its successor has come due, so an ignored
  // daily task does not pile up an unbounded overdue list.
  const superseded = facts.nextScheduledFor !== null && facts.nextScheduledFor <= today;
  return facts.isRecurring && superseded ? 'missed' : 'overdue';
}

/** The state preventing completion, or null when completion is allowed. */
export function completionBlocker(facts: OccurrenceFacts, asOf: IsoDate): OccurrenceState | null {
  const state = resolveState(facts, asOf);
  if (state === 'cancelled' || state === 'completed') return state;
  if (!facts.isRecurring) return null;
  return state === 'due_today' || state === 'overdue' ? null : state;
}

/** Reopening is allowed only where completing again would be allowed. */
export function canReopen(facts: OccurrenceFacts, today: IsoDate): boolean {
  return facts.isCompleted && completionBlocker({ ...facts, isCompleted: false }, today) === null;
}
