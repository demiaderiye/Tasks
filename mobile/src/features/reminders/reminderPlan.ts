/**
 * Which local notifications should be pending right now. Pure, so the rules are tested
 * without the notification system; reminderScheduler.ts applies the plan.
 *
 * Rules (mirroring backend/apps/tasks/config.py):
 * - The first reminder fires at the task's reminder time on the occurrence's date, in the
 *   task's timezone (the same zone that anchors `due_at`).
 * - With a repeat interval, follow-ups fire every N minutes until the occurrence is
 *   completed, its day ends, or MAX_REMINDER_REPEATS follow-ups have fired. Completion
 *   needs no special handling: completed occurrences are not candidates, so the next
 *   reconcile drops their pending follow-ups.
 */
import type { IsoDate, Uuid } from '@/api/types';
import { MAX_REMINDER_REPEATS } from '@/constants/tasks';
import { addDaysToIsoDate, zonedDateTimeToInstant } from '@/lib/dates';

/** An incomplete, live occurrence of an active task that has a reminder time. */
export interface ReminderCandidate {
  taskId: Uuid;
  taskTitle: string;
  occurrenceId: Uuid;
  scheduledFor: IsoDate;
  reminderTime: string;
  repeatIntervalMinutes: number | null;
  timeZone: string;
}

export interface PlannedReminder {
  /** Deterministic, so rescheduling the same reminder replaces rather than duplicates. */
  identifier: string;
  taskId: Uuid;
  occurrenceId: Uuid;
  title: string;
  body: string;
  fireAt: Date;
}

export const REMINDER_IDENTIFIER_PREFIX = 'task-reminder:';

// iOS keeps at most 64 pending local notifications per app; stay under it on every
// platform and keep the soonest ones (the plan is rebuilt often, so later ones follow).
export const MAX_PENDING_REMINDERS = 60;

const MINUTE_MS = 60_000;

export function planReminders(
  candidates: readonly ReminderCandidate[],
  now: Date,
  budget: number = MAX_PENDING_REMINDERS,
): PlannedReminder[] {
  return candidates
    .flatMap((candidate) => remindersFor(candidate))
    .filter((reminder) => reminder.fireAt.getTime() > now.getTime())
    .sort((a, b) => a.fireAt.getTime() - b.fireAt.getTime())
    .slice(0, budget);
}

function remindersFor(candidate: ReminderCandidate): PlannedReminder[] {
  const first = zonedDateTimeToInstant(
    candidate.scheduledFor,
    candidate.reminderTime,
    candidate.timeZone,
  ).getTime();
  const endOfDay = zonedDateTimeToInstant(
    addDaysToIsoDate(candidate.scheduledFor, 1),
    '00:00',
    candidate.timeZone,
  ).getTime();

  const fireTimes = [first];
  const interval = candidate.repeatIntervalMinutes;
  if (interval !== null) {
    for (let repeat = 1; repeat <= MAX_REMINDER_REPEATS; repeat += 1) {
      const fireAt = first + repeat * interval * MINUTE_MS;
      if (fireAt >= endOfDay) break;
      fireTimes.push(fireAt);
    }
  }

  return fireTimes.map((fireAt, index) => ({
    identifier: `${REMINDER_IDENTIFIER_PREFIX}${candidate.occurrenceId}:${index}`,
    taskId: candidate.taskId,
    occurrenceId: candidate.occurrenceId,
    title: candidate.taskTitle,
    body:
      index === 0 ? 'Reminder: this task is due today.' : `Still not done (reminder ${index + 1}).`,
    fireAt: new Date(fireAt),
  }));
}
