/**
 * Reminder rules as the app shows and edits them (backend TaskReminder). Offsets are
 * minutes; presets are only common values (generated from the backend config), so every
 * offset, preset or custom, goes through the same formatting and validation.
 */
import type { TaskReminder } from '@/api/types';
import { REMINDER_MAX_MINUTES_BEFORE } from '@/constants/tasks';
import { formatTime } from '@/lib/dates';

export const MINUTES_PER_HOUR = 60;
export const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

export const OFFSET_UNITS = ['minutes', 'hours', 'days'] as const;
export type OffsetUnit = (typeof OFFSET_UNITS)[number];

export const OFFSET_UNIT_MINUTES: Record<OffsetUnit, number> = {
  minutes: 1,
  hours: MINUTES_PER_HOUR,
  days: MINUTES_PER_DAY,
};

export const OFFSET_UNIT_LABELS: Record<OffsetUnit, string> = {
  minutes: 'Minutes',
  hours: 'Hours',
  days: 'Days',
};

interface Duration {
  days: number;
  hours: number;
  minutes: number;
}

function splitMinutes(total: number): Duration {
  return {
    days: Math.floor(total / MINUTES_PER_DAY),
    hours: Math.floor((total % MINUTES_PER_DAY) / MINUTES_PER_HOUR),
    minutes: total % MINUTES_PER_HOUR,
  };
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/** "1 day 2 hours", "90 minutes" stays "1 hour 30 minutes". */
function longDuration(total: number): string {
  const { days, hours, minutes } = splitMinutes(total);
  return [
    days > 0 ? plural(days, 'day') : null,
    hours > 0 ? plural(hours, 'hour') : null,
    minutes > 0 ? plural(minutes, 'minute') : null,
  ]
    .filter((part) => part !== null)
    .join(' ');
}

/** Compact offset for chips: "At time", "15 min", "2 h", "1 day", "1 day 2 h". */
export function formatOffset(minutesBefore: number): string {
  if (minutesBefore === 0) return 'At time';
  const { days, hours, minutes } = splitMinutes(minutesBefore);
  return [
    days > 0 ? plural(days, 'day') : null,
    hours > 0 ? `${hours} h` : null,
    minutes > 0 ? `${minutes} min` : null,
  ]
    .filter((part) => part !== null)
    .join(' ');
}

/** Full description for lists and screen readers. */
export function describeReminder(reminder: TaskReminder): string {
  if (reminder.time_of_day !== null) return `At ${formatTime(reminder.time_of_day)} on the day`;
  const minutes = reminder.minutes_before ?? 0;
  return minutes === 0 ? 'At the due time' : `${longDuration(minutes)} before`;
}

/** The server's order: offsets furthest ahead first, then times of day. */
export function sortReminders(reminders: readonly TaskReminder[]): TaskReminder[] {
  return [...reminders].sort((a, b) => {
    if (a.minutes_before !== null && b.minutes_before !== null) {
      return b.minutes_before - a.minutes_before;
    }
    if (a.minutes_before !== null) return -1;
    if (b.minutes_before !== null) return 1;
    return (a.time_of_day ?? '').localeCompare(b.time_of_day ?? '');
  });
}

/** Two rules with the same anchor would fire together; the server refuses them. */
export function hasSameAnchor(a: TaskReminder, b: TaskReminder): boolean {
  if (a.minutes_before !== null || b.minutes_before !== null) {
    return a.minutes_before === b.minutes_before;
  }
  return formatTime(a.time_of_day ?? '') === formatTime(b.time_of_day ?? '');
}

/** A custom offset in minutes, or an error message for the sheet. */
export function customOffsetMinutes(
  amount: string,
  unit: OffsetUnit,
): { minutes: number } | { error: string } {
  const value = Number(amount);
  if (amount.trim() === '' || !Number.isInteger(value) || value < 1) {
    return { error: 'Enter a whole number of at least 1.' };
  }
  const minutes = value * OFFSET_UNIT_MINUTES[unit];
  if (minutes > REMINDER_MAX_MINUTES_BEFORE) {
    return { error: `At most ${longDuration(REMINDER_MAX_MINUTES_BEFORE)} before.` };
  }
  return { minutes };
}
