/**
 * Which of the app's local notifications should be pending, and what to change to get
 * there. Pure, so every rule is tested without the notification system;
 * reminderScheduler.ts reads the inputs and applies the changes (docs/architecture.md §4a).
 *
 * - Task reminders: one per open occurrence and rule, inside the synced occurrence window
 *   (the device never expands recurrence itself). Identity is
 *   `task-reminder:<occurrence key>:<rule id>`, so rescheduling the same reminder is a
 *   no-op and a changed one replaces itself.
 * - Snoozes: at most one per occurrence (`task-snooze:<occurrence key>`), kept while the
 *   occurrence stays open.
 * - Daily planning and review: repeating notifications at a device-local wall time.
 *
 * Only the differences are applied: unchanged notifications are left alone.
 */
import type { IsoDate, TaskReminder, Uuid } from '@/api/types';
import { MAX_PENDING_NOTIFICATIONS, SCHEDULING_HORIZON_DAYS } from '@/constants/notifications';
import { REMINDER_MAX_MINUTES_BEFORE } from '@/constants/tasks';
import {
  addDaysToIsoDate,
  formatDisplayDate,
  formatTime,
  todayInTimeZone,
  zonedDateTimeToInstant,
} from '@/lib/dates';

import type { DailyNotificationKind, NotificationPreferences } from './notificationPreferences';
import { MINUTES_PER_DAY } from './reminderRules';

/** An open occurrence of an active task that has reminder rules. */
export interface ReminderCandidate {
  taskId: Uuid;
  taskTitle: string;
  occurrenceKey: string;
  scheduledFor: IsoDate;
  /** The task's due time (HH:MM[:SS]) in `timeZone`; offsets count back from it. */
  dueTime: string | null;
  timeZone: string;
  reminders: TaskReminder[];
}

export type NotificationChannel = 'task-reminders' | 'daily-planning' | 'daily-review';

/** What a notification is; travels in its data so a tap can be routed and validated. */
export type NotificationData =
  | {
      kind: 'task-reminder';
      accountId: number;
      taskId: Uuid;
      occurrenceKey: string;
      /** When it was due to fire (ISO); a late delivery is still let through. */
      fireAt: string;
      fingerprint: string;
    }
  | { kind: DailyNotificationKind; fingerprint: string };

export type NotificationTrigger =
  { type: 'date'; at: Date } | { type: 'daily'; hour: number; minute: number };

export interface PlannedNotification {
  identifier: string;
  channel: NotificationChannel;
  title: string;
  body: string;
  data: NotificationData;
  trigger: NotificationTrigger;
}

/** One of the app's notifications pending on the device. */
export interface PendingNotification {
  identifier: string;
  /** Its data as scheduled; null when it is not in the shape this version writes. */
  data: NotificationData | null;
}

export interface PlanInput {
  candidates: readonly ReminderCandidate[];
  pending: readonly PendingNotification[];
  now: Date;
  /** The signed-in account; task reminders are only planned for it. */
  accountId: number | null;
  preferences: NotificationPreferences;
  permissionGranted: boolean;
  deviceTimeZone: string;
}

export interface NotificationChanges {
  schedule: PlannedNotification[];
  cancel: string[];
}

export const TASK_REMINDER_PREFIX = 'task-reminder:';
export const SNOOZE_PREFIX = 'task-snooze:';
const DAILY_IDENTIFIERS: Record<DailyNotificationKind, string> = {
  dailyPlanning: 'daily-planning',
  dailyReview: 'daily-review',
};

const DAILY_CONTENT: Record<
  DailyNotificationKind,
  { channel: NotificationChannel; title: string; body: string }
> = {
  // Generic on purpose: a repeating notification is written once, so a count of today's
  // tasks would be stale on every later day.
  dailyPlanning: {
    channel: 'daily-planning',
    title: 'Plan your day',
    body: "See what's due today.",
  },
  dailyReview: {
    channel: 'daily-review',
    title: 'Review your day',
    body: 'Check off what you finished today.',
  },
};

const MINUTE_MS = 60_000;

/** Whether `identifier` is one of this feature's notifications (others are left alone). */
export function isOwnNotification(identifier: string): boolean {
  return (
    identifier.startsWith(TASK_REMINDER_PREFIX) ||
    identifier.startsWith(SNOOZE_PREFIX) ||
    Object.values(DAILY_IDENTIFIERS).includes(identifier)
  );
}

export function snoozeIdentifier(occurrenceKey: string): string {
  return `${SNOOZE_PREFIX}${occurrenceKey}`;
}

/**
 * Occurrence dates to read so every reminder firing inside the horizon is found: a rule
 * can fire up to REMINDER_MAX_MINUTES_BEFORE ahead of its occurrence, and task time
 * zones can be up to a day either side of the device's.
 */
export function candidateDateRange(
  now: Date,
  deviceTimeZone: string,
): { from: IsoDate; to: IsoDate } {
  const today = todayInTimeZone(deviceTimeZone, now);
  const maxOffsetDays = Math.ceil(REMINDER_MAX_MINUTES_BEFORE / MINUTES_PER_DAY);
  return {
    from: addDaysToIsoDate(today, -2),
    to: addDaysToIsoDate(today, SCHEDULING_HORIZON_DAYS + maxOffsetDays + 2),
  };
}

/**
 * When a rule fires for an occurrence, or null when it has no anchor (an offset on a task
 * without a due time; the server refuses those, so only stale local data hits this).
 *
 * A time of day is the wall time on the occurrence's date in the task's zone. An offset
 * counts back from the due time: whole days as calendar days ("1 day before" a 09:00 task
 * is 09:00 the day before, even when DST makes that day 23 or 25 hours long), the rest as
 * elapsed minutes ("30 minutes before" is always 30 real minutes). DST gaps resolve like
 * the server (zonedDateTimeToInstant).
 */
export function reminderFireTime(
  occurrence: Pick<ReminderCandidate, 'scheduledFor' | 'dueTime' | 'timeZone'>,
  reminder: TaskReminder,
): Date | null {
  if (reminder.time_of_day !== null) {
    return zonedDateTimeToInstant(
      occurrence.scheduledFor,
      reminder.time_of_day,
      occurrence.timeZone,
    );
  }
  if (reminder.minutes_before === null || occurrence.dueTime === null) return null;
  const days = Math.floor(reminder.minutes_before / MINUTES_PER_DAY);
  const minutes = reminder.minutes_before % MINUTES_PER_DAY;
  const sameTimeDaysBefore = zonedDateTimeToInstant(
    addDaysToIsoDate(occurrence.scheduledFor, -days),
    occurrence.dueTime,
    occurrence.timeZone,
  );
  return new Date(sameTimeDaysBefore.getTime() - minutes * MINUTE_MS);
}

/**
 * The notification body: the due moment relative to when it fires ("Due today at 14:00",
 * "Due tomorrow"). Never a countdown, which would be wrong once delivered late. No task
 * description: notifications can show on the lock screen.
 */
function reminderBody(candidate: ReminderCandidate, fireAt: Date): string {
  const fireDay = todayInTimeZone(candidate.timeZone, fireAt);
  let day: string;
  if (candidate.scheduledFor === fireDay) day = 'today';
  else if (candidate.scheduledFor === addDaysToIsoDate(fireDay, 1)) day = 'tomorrow';
  else day = `on ${formatDisplayDate(candidate.scheduledFor)}`;
  return candidate.dueTime ? `Due ${day} at ${formatTime(candidate.dueTime)}` : `Due ${day}`;
}

interface DueReminder {
  identifier: string;
  fireAt: Date;
  candidate: ReminderCandidate;
}

/**
 * A lower bound on when a rule fires for an occurrence, without time zone math. The fire
 * time's wall-clock date is never before the occurrence date minus the offset's whole
 * days rounded up (see reminderFireTime), give or take a DST shift inside the elapsed
 * part (at most 2 hours); a zone is at most 14 hours ahead of UTC. A day of slack covers
 * both.
 */
function earliestPossibleFire(candidate: ReminderCandidate, reminder: TaskReminder): number {
  const leadDays = Math.ceil((reminder.minutes_before ?? 0) / MINUTES_PER_DAY);
  const [year = 1970, month = 1, day = 1] = candidate.scheduledFor.split('-').map(Number);
  return Date.UTC(year, month - 1, day - leadDays - 1);
}

const byFireTime = (a: DueReminder, b: DueReminder) =>
  a.fireAt.getTime() - b.fireAt.getTime() || a.identifier.localeCompare(b.identifier);

/**
 * The `limit` soonest task reminders firing inside the horizon, soonest first (ties by
 * identifier, so stable), leaving out `exclude`. Identities and times only: content is
 * built for these alone.
 *
 * Converting a zoned time is the costly step, and a synced window holds far more
 * reminders than can be pending, so pairs are visited in order of their lower bound and
 * the search stops once no remaining pair can fire before the `limit` already found.
 * The work then follows the budget rather than the number of tasks and days.
 */
function soonestDueReminders(
  input: PlanInput,
  limit: number,
  exclude: ReadonlySet<string>,
): DueReminder[] {
  if (limit === 0) return [];
  const now = input.now.getTime();
  const horizon = now + SCHEDULING_HORIZON_DAYS * MINUTES_PER_DAY * MINUTE_MS;
  const pairs = input.candidates
    .flatMap((candidate) =>
      candidate.reminders.map((reminder) => ({
        candidate,
        reminder,
        notBefore: earliestPossibleFire(candidate, reminder),
      })),
    )
    .filter((pair) => pair.notBefore <= horizon)
    .sort((a, b) => a.notBefore - b.notBefore);

  const due: DueReminder[] = [];
  let checkedBound: number | null = null;
  for (const { candidate, reminder, notBefore } of pairs) {
    // Bounds are whole days, so this check runs about once per day of the window.
    if (notBefore !== checkedBound && due.length >= limit) {
      checkedBound = notBefore;
      due.sort(byFireTime);
      const cutoff = due[limit - 1]?.fireAt.getTime() ?? Infinity;
      if (cutoff < notBefore) break;
    }
    const identifier = `${TASK_REMINDER_PREFIX}${candidate.occurrenceKey}:${reminder.id}`;
    if (exclude.has(identifier)) continue;
    const fireAt = reminderFireTime(candidate, reminder);
    // Passed reminders are skipped: a reminder for a time already gone is noise.
    if (fireAt === null || fireAt.getTime() <= now || fireAt.getTime() > horizon) continue;
    due.push({ identifier, fireAt, candidate });
  }
  return due.sort(byFireTime).slice(0, limit);
}

function taskReminderNotification(
  { identifier, fireAt, candidate }: DueReminder,
  accountId: number,
): PlannedNotification {
  const body = reminderBody(candidate, fireAt);
  const fireAtIso = fireAt.toISOString();
  return {
    identifier,
    channel: 'task-reminders',
    title: candidate.taskTitle,
    body,
    data: {
      kind: 'task-reminder',
      accountId,
      taskId: candidate.taskId,
      occurrenceKey: candidate.occurrenceKey,
      fireAt: fireAtIso,
      fingerprint: [fireAtIso, candidate.taskTitle, body, accountId].join('|'),
    },
    trigger: { type: 'date', at: fireAt },
  };
}

function dailyNotifications(input: PlanInput): PlannedNotification[] {
  return (Object.keys(DAILY_IDENTIFIERS) as DailyNotificationKind[]).flatMap((kind) => {
    const preference = input.preferences[kind];
    if (!preference.enabled) return [];
    const [hour = 0, minute = 0] = preference.time.split(':').map(Number);
    const content = DAILY_CONTENT[kind];
    return [
      {
        identifier: DAILY_IDENTIFIERS[kind],
        ...content,
        // The native daily trigger works out its next date in the device's zone when it is
        // scheduled, so a zone change reschedules it (the zone is part of the fingerprint).
        data: {
          kind,
          fingerprint: [preference.time, input.deviceTimeZone, content.title, content.body].join(
            '|',
          ),
        },
        trigger: { type: 'daily', hour, minute },
      },
    ];
  });
}

/**
 * Pending task notifications left as they are although not planned again: snoozes, and
 * reminders whose time has passed but that Android has not delivered yet (inexact alarms
 * can be minutes late). Both only while their occurrence is still open and theirs.
 */
function keptPending(
  input: PlanInput,
  accountId: number | null,
  tasksWanted: boolean,
): Set<string> {
  if (!tasksWanted || accountId === null) return new Set();
  const openKeys = new Set(input.candidates.map((candidate) => candidate.occurrenceKey));
  const kept = input.pending.filter(({ identifier, data }) => {
    if (data?.kind !== 'task-reminder' || data.accountId !== accountId) return false;
    if (!openKeys.has(data.occurrenceKey)) return false;
    return (
      identifier.startsWith(SNOOZE_PREFIX) || new Date(data.fireAt).getTime() <= input.now.getTime()
    );
  });
  return new Set(kept.map((notification) => notification.identifier));
}

export function planNotificationChanges(input: PlanInput): NotificationChanges {
  const { accountId } = input;
  const tasksWanted = input.permissionGranted && input.preferences.taskReminders;
  const kept = keptPending(input, accountId, tasksWanted);
  const daily = input.permissionGranted ? dailyNotifications(input) : [];
  const reminderBudget = Math.max(0, MAX_PENDING_NOTIFICATIONS - daily.length - kept.size);
  const reminders =
    tasksWanted && accountId !== null
      ? soonestDueReminders(input, reminderBudget, kept).map((due) =>
          taskReminderNotification(due, accountId),
        )
      : [];
  const desired = [...daily, ...reminders];

  const pendingById = new Map(
    input.pending.map((notification) => [notification.identifier, notification]),
  );
  const desiredIds = new Set(desired.map((notification) => notification.identifier));
  // New or changed (different time or text): schedule. Unchanged: leave alone.
  const schedule = desired.filter(
    (notification) =>
      pendingById.get(notification.identifier)?.data?.fingerprint !== notification.data.fingerprint,
  );
  const replaced = new Set(schedule.map((notification) => notification.identifier));
  // Obsolete (completed, archived, edited away, other account, beyond the budget) or
  // about to be replaced: cancel.
  const cancel = input.pending
    .map((notification) => notification.identifier)
    .filter((identifier) => !kept.has(identifier))
    .filter((identifier) => !desiredIds.has(identifier) || replaced.has(identifier));
  return { schedule, cancel };
}
