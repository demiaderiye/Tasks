import { describe, expect, it } from '@jest/globals';

import type { Recurrence } from '@/api/types';

import { describeRecurrence } from './format';

function recurrence(overrides: Partial<Recurrence>): Recurrence {
  return {
    frequency: 'daily',
    interval: 1,
    weekdays: [],
    month_day: null,
    start_date: '2026-11-12',
    end_date: null,
    ...overrides,
  };
}

describe('describeRecurrence', () => {
  it.each([
    [recurrence({}), 'Daily'],
    [recurrence({ interval: 3 }), 'Every 3 days'],
    [recurrence({ frequency: 'weekly', weekdays: [0, 2, 4] }), 'Weekly on Mon, Wed, Fri'],
    [recurrence({ frequency: 'weekly', interval: 2, weekdays: [6] }), 'Every 2 weeks on Sun'],
    [recurrence({ frequency: 'monthly', month_day: 31 }), 'Monthly on day 31'],
  ])('%j -> %s', (input, expected) => {
    expect(describeRecurrence(input)).toBe(expected);
  });
});
