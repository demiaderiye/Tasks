import { describe, expect, it } from '@jest/globals';

import type { Task } from '@/api/types';
import { OCCURRENCE_WINDOW_DAYS, UPCOMING_DEFAULT_DAYS } from '@/constants/tasks';
import { formatDisplayDate } from '@/lib/dates';
import { countActiveFilters } from '@/lib/filters';

import type { OccurrenceEntry } from './taskRepository';
import {
  DEFAULT_UPCOMING_FILTERS,
  RANGE_LABELS,
  customRangeError,
  describeRangeDates,
  groupByDate,
  initialUpcomingSelection,
  presetRange,
  selectedRange,
  type UpcomingFilters,
} from './upcoming';

const TODAY = '2026-11-12';

const TASK: Task = {
  id: 't1',
  title: 'Task',
  description: '',
  category: null,
  priority: 2,
  difficulty: 2,
  due_date: null,
  due_time: null,
  reminder_time: null,
  reminder_repeat_interval_minutes: null,
  timezone: 'UTC',
  is_active: true,
  recurrence: null,
  schedule_version: 1,
  created_at: '2026-11-01T08:00:00Z',
  updated_at: '2026-11-01T08:00:00Z',
};

function entry(id: string, scheduledFor: string | null): OccurrenceEntry {
  return {
    task: TASK,
    occurrence: {
      id,
      task: TASK.id,
      scheduled_for: scheduledFor,
      due_at: null,
      is_cancelled: false,
      completion_id: null,
      completed_at: null,
      updated_at: TASK.updated_at,
    },
    facts: {
      isCancelled: false,
      isCompleted: false,
      isRecurring: false,
      scheduledFor,
      nextScheduledFor: null,
    },
    state: 'upcoming',
  };
}

describe('upcoming ranges', () => {
  it('starts every preset tomorrow, because today is on the Today tab', () => {
    expect(presetRange('tomorrow', TODAY)).toEqual({ start: '2026-11-13', end: '2026-11-13' });
    expect(presetRange('week', TODAY)).toEqual({ start: '2026-11-13', end: '2026-11-19' });
    expect(presetRange('month', TODAY)).toEqual({ start: '2026-11-13', end: '2026-12-12' });
  });

  it('labels presets from the backend limits', () => {
    expect(RANGE_LABELS.week).toBe(`Next ${UPCOMING_DEFAULT_DAYS} days`);
    expect(RANGE_LABELS.month).toBe(`Next ${OCCURRENCE_WINDOW_DAYS} days`);
  });

  it('crosses month and year boundaries', () => {
    expect(presetRange('week', '2026-12-29')).toEqual({ start: '2026-12-30', end: '2027-01-05' });
  });

  it('defaults to the next seven days with no filters', () => {
    const selection = initialUpcomingSelection(TODAY);

    expect(selection.range).toBe('week');
    expect(selection.filters).toEqual(DEFAULT_UPCOMING_FILTERS);
    expect(selectedRange(selection, TODAY)).toEqual(presetRange('week', TODAY));
  });

  it('uses the custom range only while "Custom" is chosen', () => {
    const custom = { start: '2026-11-20', end: '2026-11-25' };
    const selection = { ...initialUpcomingSelection(TODAY), custom };

    expect(selectedRange({ ...selection, range: 'custom' }, TODAY)).toEqual(custom);
    expect(selectedRange({ ...selection, range: 'tomorrow' }, TODAY)).toEqual(
      presetRange('tomorrow', TODAY),
    );
  });

  it('describes the dates a range covers', () => {
    expect(describeRangeDates(presetRange('tomorrow', TODAY))).toBe(
      formatDisplayDate('2026-11-13'),
    );
    expect(describeRangeDates(presetRange('week', TODAY))).toBe(
      `${formatDisplayDate('2026-11-13')} – ${formatDisplayDate('2026-11-19')}`,
    );
  });

  it('accepts custom ranges from tomorrow through the sync horizon', () => {
    expect(customRangeError({ start: '2026-11-13', end: '2026-12-12' }, TODAY)).toBeNull();
    expect(customRangeError({ start: '2026-11-20', end: '2026-11-20' }, TODAY)).toBeNull();
  });

  it.each([
    [{ start: TODAY, end: '2026-11-15' }, /today is on the Today tab/],
    [{ start: '2026-11-13', end: '2026-12-13' }, /reaches 30 days ahead/],
    [{ start: '2026-11-20', end: '2026-11-18' }, /on or after the start/],
  ])('rejects the custom range %j', (range, message) => {
    expect(customRangeError(range, TODAY)).toMatch(message);
  });
});

describe('upcoming filters', () => {
  it('counts each filter that differs from the defaults', () => {
    const count = (changes: Partial<UpcomingFilters>) =>
      countActiveFilters({ ...DEFAULT_UPCOMING_FILTERS, ...changes }, DEFAULT_UPCOMING_FILTERS);
    expect(count({})).toBe(0);
    expect(count({ priority: 3 })).toBe(1);
    expect(count({ kind: 'recurring' })).toBe(1);
    expect(count({ status: 'all' })).toBe(1);
    expect(count({ categoryId: 'c1' })).toBe(1);
    expect(count({ categoryId: 'c1', priority: 4, kind: 'one_time', status: 'completed' })).toBe(4);
  });
});

describe('groupByDate', () => {
  it('makes one section per date and keeps the query order inside it', () => {
    const sections = groupByDate([
      entry('a', '2026-11-13'),
      entry('b', '2026-11-13'),
      entry('c', '2026-11-15'),
    ]);

    expect(sections.map((section) => section.date)).toEqual(['2026-11-13', '2026-11-15']);
    expect(sections[0]?.data.map((item) => item.occurrence.id)).toEqual(['a', 'b']);
  });

  it('skips undated entries and handles an empty list', () => {
    expect(groupByDate([entry('x', null)])).toEqual([]);
    expect(groupByDate([])).toEqual([]);
  });
});
