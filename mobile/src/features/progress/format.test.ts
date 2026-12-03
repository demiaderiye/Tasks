import { describe, expect, it } from '@jest/globals';

import {
  dayState,
  describeDay,
  describeWeeklyCompletion,
  describeWeeklyCounts,
  weekSlots,
} from './format';
import { EMPTY_WEEK, MIXED_WEEK, PARTIAL_WEEK } from './testWeeks';

describe('weekSlots', () => {
  it('has seven Monday-first days and leaves days after the cutoff uncounted', () => {
    const slots = weekSlots(PARTIAL_WEEK);

    expect(slots.map((slot) => slot.label)).toEqual([
      'Mon',
      'Tue',
      'Wed',
      'Thu',
      'Fri',
      'Sat',
      'Sun',
    ]);
    expect(slots[0]).toEqual({ date: '2026-11-09', label: 'Mon', scheduled: 2, completed: 2 });
    expect(slots[1]?.scheduled).toBe(0); // nothing scheduled, but counted
    expect(slots.slice(4).map((slot) => slot.scheduled)).toEqual([null, null, null]);
  });

  it('labels weekdays from the dates themselves', () => {
    const sundayStart = { ...PARTIAL_WEEK, week_start: '2026-11-08', days: [] };

    expect(weekSlots(sundayStart)[0]?.label).toBe('Sun');
  });
});

describe('describeWeeklyCompletion', () => {
  it('shows the server percentage and counts', () => {
    expect(describeWeeklyCompletion(PARTIAL_WEEK)).toBe('66% completed');
    expect(describeWeeklyCounts(PARTIAL_WEEK)).toBe('4 of 6 scheduled tasks done');
  });

  it('says there is no data instead of showing 0% or 100%', () => {
    expect(describeWeeklyCompletion(EMPTY_WEEK)).toBe('Nothing scheduled yet');
    expect(describeWeeklyCounts(EMPTY_WEEK)).not.toMatch(/%/);
  });
});

describe('dayState', () => {
  it('tells apart every state the day bars draw', () => {
    expect(weekSlots(MIXED_WEEK).map(dayState)).toEqual([
      'complete',
      'nothingScheduled',
      'partial',
      'noneDone',
      'partial',
      'notCounted',
      'notCounted',
    ]);
  });

  it('never calls a day without tasks complete or missed', () => {
    const slot = { date: '2026-11-10', label: 'Tue', scheduled: 0, completed: 0 };
    expect(dayState(slot)).toBe('nothingScheduled');
    expect(describeDay(slot)).toBe('Tuesday: nothing scheduled');
  });
});
