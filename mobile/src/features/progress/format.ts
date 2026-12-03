import type { IsoDate, WeeklyCompletion } from '@/api/types';
import { WEEKDAY_SHORT_LABELS } from '@/constants/tasks';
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
