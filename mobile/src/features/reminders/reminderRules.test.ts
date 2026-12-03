import { describe, expect, it } from '@jest/globals';

import type { TaskReminder } from '@/api/types';
import { REMINDER_MAX_MINUTES_BEFORE } from '@/constants/tasks';

import {
  customOffsetMinutes,
  describeReminder,
  formatOffset,
  hasSameAnchor,
  sortReminders,
} from './reminderRules';

const before = (minutes: number, id = `o${minutes}`): TaskReminder => ({
  id,
  minutes_before: minutes,
  time_of_day: null,
});
const at = (time: string, id = `t${time}`): TaskReminder => ({
  id,
  minutes_before: null,
  time_of_day: time,
});

describe('formatOffset', () => {
  it.each([
    [0, 'At time'],
    [5, '5 min'],
    [60, '1 h'],
    [90, '1 h 30 min'],
    [1440, '1 day'],
    [2 * 1440 + 120, '2 days 2 h'],
  ])('%i minutes → %s', (minutes, label) => {
    expect(formatOffset(minutes)).toBe(label);
  });
});

describe('describeReminder', () => {
  it.each([
    [before(0), 'At the due time'],
    [before(15), '15 minutes before'],
    [before(61), '1 hour 1 minute before'],
    [before(1440), '1 day before'],
    [at('08:30:00'), 'At 08:30 on the day'],
  ])('%j → %s', (reminder, text) => {
    expect(describeReminder(reminder)).toBe(text);
  });
});

describe('sortReminders', () => {
  it('orders like the server: furthest offset first, then times of day', () => {
    const sorted = sortReminders([at('18:00'), before(5), at('07:00'), before(1440)]);

    expect(sorted.map((reminder) => reminder.id)).toEqual(['o1440', 'o5', 't07:00', 't18:00']);
  });
});

describe('hasSameAnchor', () => {
  it('compares offsets, and times regardless of seconds', () => {
    expect(hasSameAnchor(before(15, 'a'), before(15, 'b'))).toBe(true);
    expect(hasSameAnchor(before(15), before(30))).toBe(false);
    expect(hasSameAnchor(at('08:00:00'), at('08:00'))).toBe(true);
    expect(hasSameAnchor(at('08:00'), at('09:00'))).toBe(false);
  });

  it('never matches an offset with a time of day', () => {
    expect(hasSameAnchor(before(0), at('00:00'))).toBe(false);
  });
});

describe('customOffsetMinutes', () => {
  it('converts whole amounts of each unit', () => {
    expect(customOffsetMinutes('45', 'minutes')).toEqual({ minutes: 45 });
    expect(customOffsetMinutes('3', 'hours')).toEqual({ minutes: 180 });
    expect(customOffsetMinutes('2', 'days')).toEqual({ minutes: 2880 });
  });

  it.each(['', ' ', '0', '-1', '1.5', 'abc'])('refuses %j', (amount) => {
    expect(customOffsetMinutes(amount, 'minutes')).toEqual({
      error: 'Enter a whole number of at least 1.',
    });
  });

  it('accepts the maximum and refuses beyond it', () => {
    const maxDays = REMINDER_MAX_MINUTES_BEFORE / 1440;

    expect(customOffsetMinutes(String(maxDays), 'days')).toEqual({
      minutes: REMINDER_MAX_MINUTES_BEFORE,
    });
    expect(customOffsetMinutes(String(REMINDER_MAX_MINUTES_BEFORE + 1), 'minutes')).toEqual({
      error: 'At most 7 days before.',
    });
  });
});
