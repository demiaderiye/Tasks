import type { IsoDate, WeeklyCompletion } from '@/api/types';
import { WEEKDAY_SHORT_LABELS } from '@/constants/tasks';
import { assertNever } from '@/lib/assertNever';
import { addDaysToIsoDate, fromIsoDate } from '@/lib/dates';

const DAYS_PER_WEEK = 7;

export interface WeekDaySlot {
  date: IsoDate;
  label: string;
  /** null: a later day of the current week, not counted yet. */
  scheduled: number | null;
  completed: number;
}

/** Monday-first weekday label of a date (independent of the server's week start). */
function weekdayLabel(date: IsoDate): string {
  const sundayFirst = fromIsoDate(date).getDay();
  return WEEKDAY_SHORT_LABELS[(sundayFirst + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK] ?? '';
}

/** One slot per day of the week; days after `counted_through` have no counts yet. */
export function weekSlots(summary: WeeklyCompletion): WeekDaySlot[] {
  const counted = new Map(summary.days.map((day) => [day.date, day]));
  return Array.from({ length: DAYS_PER_WEEK }, (_, offset) => {
    const date = addDaysToIsoDate(summary.week_start, offset);
    const day = counted.get(date);
    return {
      date,
      label: weekdayLabel(date),
      scheduled: day ? day.scheduled : null,
      completed: day?.completed ?? 0,
    };
  });
}

/** The headline: a percentage, or a no-data message (never a made-up 0 % or 100 %). */
export function describeWeeklyCompletion(summary: WeeklyCompletion): string {
  return summary.completion_percent === null
    ? 'Nothing scheduled yet'
    : `${summary.completion_percent}% completed`;
}

export function describeWeeklyCounts(summary: WeeklyCompletion): string {
  return summary.completion_percent === null
    ? 'The rate appears once tasks are scheduled this week.'
    : `${summary.completed} of ${summary.scheduled} scheduled tasks done`;
}

/**
 * How a day of the week is drawn. Read from the server's per-day counts only: which days
 * count, and what counts as done, is decided by the server.
 */
export type DayState = 'complete' | 'partial' | 'noneDone' | 'nothingScheduled' | 'notCounted';

export function dayState(slot: WeekDaySlot): DayState {
  if (slot.scheduled === null) return 'notCounted';
  if (slot.scheduled === 0) return 'nothingScheduled';
  if (slot.completed === 0) return 'noneDone';
  return slot.completed >= slot.scheduled ? 'complete' : 'partial';
}

/** What a screen reader says for a day: every state in words, not only in shape. */
export function describeDay(slot: WeekDaySlot): string {
  const weekday = fromIsoDate(slot.date).toLocaleDateString(undefined, { weekday: 'long' });
  const state = dayState(slot);
  switch (state) {
    case 'complete':
      return `${weekday}: all ${slot.scheduled} done`;
    case 'partial':
    case 'noneDone':
      return `${weekday}: ${slot.completed} of ${slot.scheduled} done`;
    case 'nothingScheduled':
      return `${weekday}: nothing scheduled`;
    case 'notCounted':
      return `${weekday}: later this week, not counted yet`;
    default:
      return assertNever(state, 'day state');
  }
}
