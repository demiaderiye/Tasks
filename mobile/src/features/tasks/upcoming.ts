/**
 * Upcoming: what the Upcoming screen asks SQLite for, and how it groups the answer.
 *
 * The device holds the server's occurrences up to OCCURRENCE_WINDOW_DAYS ahead (sync
 * change feed), so Upcoming reads them locally like Today: it works offline and runs no
 * recurrence engine of its own. Ranges are inclusive local dates and start tomorrow,
 * because today belongs to the Today screen.
 */
import type { IsoDate, Priority, Uuid } from '@/api/types';
import { OCCURRENCE_WINDOW_DAYS, UPCOMING_DEFAULT_DAYS } from '@/constants/tasks';
import { addDaysToIsoDate, formatDisplayDate } from '@/lib/dates';

import type { OccurrenceEntry } from './taskRepository';

export interface DateRange {
  start: IsoDate;
  end: IsoDate;
}

export type UpcomingRangePreset = 'tomorrow' | 'week' | 'month';
export type RangeChoice = UpcomingRangePreset | 'custom';

/** How many days after today each preset reaches (the last one is the sync horizon). */
const PRESET_DAYS: Record<UpcomingRangePreset, number> = {
  tomorrow: 1,
  week: UPCOMING_DEFAULT_DAYS,
  month: OCCURRENCE_WINDOW_DAYS,
};

export const RANGE_LABELS: Record<RangeChoice, string> = {
  tomorrow: 'Tomorrow',
  week: `Next ${UPCOMING_DEFAULT_DAYS} days`,
  month: `Next ${OCCURRENCE_WINDOW_DAYS} days`,
  custom: 'Custom',
};

/** The task list's filter vocabulary (same names as the API's), applied per occurrence. */
export type ScheduleKindFilter = 'all' | 'one_time' | 'recurring';
export type UpcomingStatusFilter = 'open' | 'completed' | 'all';

export interface UpcomingFilters {
  categoryId: Uuid | null;
  priority: Priority | null;
  kind: ScheduleKindFilter;
  /** "completed" = one-time tasks completed ahead of their date. */
  status: UpcomingStatusFilter;
}

export const DEFAULT_UPCOMING_FILTERS: UpcomingFilters = {
  categoryId: null,
  priority: null,
  kind: 'all',
  status: 'open',
};

export interface UpcomingQuery extends DateRange, UpcomingFilters {}

export interface UpcomingSelection {
  range: RangeChoice;
  /** Kept while another preset is shown, so switching back restores it. */
  custom: DateRange;
  filters: UpcomingFilters;
}

export function initialUpcomingSelection(today: IsoDate): UpcomingSelection {
  return { range: 'week', custom: presetRange('week', today), filters: DEFAULT_UPCOMING_FILTERS };
}

/** "Next N days" = tomorrow through today + N. */
export function presetRange(preset: UpcomingRangePreset, today: IsoDate): DateRange {
  return { start: addDaysToIsoDate(today, 1), end: addDaysToIsoDate(today, PRESET_DAYS[preset]) };
}

/** Dates a custom range may use: tomorrow through the sync horizon. */
export function upcomingBounds(today: IsoDate): DateRange {
  return {
    start: addDaysToIsoDate(today, 1),
    end: addDaysToIsoDate(today, OCCURRENCE_WINDOW_DAYS),
  };
}

export function customRangeError(range: DateRange, today: IsoDate): string | null {
  const bounds = upcomingBounds(today);
  // ISO dates compare correctly as strings.
  if (range.start < bounds.start) return 'Start tomorrow or later; today is on the Today tab.';
  if (range.end > bounds.end) return `Upcoming reaches ${OCCURRENCE_WINDOW_DAYS} days ahead.`;
  if (range.start > range.end) return 'The end date must be on or after the start date.';
  return null;
}

export function selectedRange(selection: UpcomingSelection, today: IsoDate): DateRange {
  return selection.range === 'custom' ? selection.custom : presetRange(selection.range, today);
}

/** The dates a range covers, as shown on the range button ("Thu, Nov 13 – Wed, Nov 19"). */
export function describeRangeDates(range: DateRange): string {
  return range.start === range.end
    ? formatDisplayDate(range.start)
    : `${formatDisplayDate(range.start)} – ${formatDisplayDate(range.end)}`;
}

export interface DateSection {
  date: IsoDate;
  data: OccurrenceEntry[];
}

/** Consecutive sections per scheduled date, keeping the (date-ordered) input order. */
export function groupByDate(entries: readonly OccurrenceEntry[]): DateSection[] {
  const sections: DateSection[] = [];
  for (const entry of entries) {
    const date = entry.occurrence.scheduled_for;
    if (date === null) continue; // undated tasks are never scheduled on a day
    const last = sections.at(-1);
    if (last?.date === date) last.data.push(entry);
    else sections.push({ date, data: [entry] });
  }
  return sections;
}
