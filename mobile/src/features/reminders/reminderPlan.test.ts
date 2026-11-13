import { describe, expect, it } from '@jest/globals';

import { MAX_REMINDER_REPEATS } from '@/constants/tasks';

import { planReminders, type ReminderCandidate } from './reminderPlan';

const MORNING = new Date('2026-11-12T06:00:00Z'); // 00:00 in Chicago

function candidate(overrides: Partial<ReminderCandidate> = {}): ReminderCandidate {
  return {
    taskId: 't1',
    taskTitle: 'Call the bank',
    occurrenceId: 'o1',
    scheduledFor: '2026-11-12',
    reminderTime: '09:00:00',
    repeatIntervalMinutes: null,
    timeZone: 'America/Chicago',
    ...overrides,
  };
}

const isoTimes = (plan: ReturnType<typeof planReminders>) =>
  plan.map((reminder) => reminder.fireAt.toISOString());

describe('planReminders', () => {
  it('schedules a single reminder at the local reminder time', () => {
    const plan = planReminders([candidate()], MORNING);

    expect(isoTimes(plan)).toEqual(['2026-11-12T15:00:00.000Z']);
    expect(plan[0]).toMatchObject({
      identifier: 'task-reminder:o1:0',
      taskId: 't1',
      title: 'Call the bank',
    });
  });

  it('repeats at the interval, capped at the maximum number of repeats', () => {
    const plan = planReminders([candidate({ repeatIntervalMinutes: 15 })], MORNING);

    expect(plan).toHaveLength(1 + MAX_REMINDER_REPEATS);
    expect(isoTimes(plan).slice(0, 3)).toEqual([
      '2026-11-12T15:00:00.000Z',
      '2026-11-12T15:15:00.000Z',
      '2026-11-12T15:30:00.000Z',
    ]);
    expect(plan.at(-1)?.identifier).toBe(`task-reminder:o1:${MAX_REMINDER_REPEATS}`);
  });

  it('stops repeating when the occurrence day ends', () => {
    // 22:30 local with a 60-minute interval: 22:30 and 23:30 only.
    const plan = planReminders(
      [candidate({ reminderTime: '22:30', repeatIntervalMinutes: 60 })],
      MORNING,
    );

    expect(isoTimes(plan)).toEqual(['2026-11-13T04:30:00.000Z', '2026-11-13T05:30:00.000Z']);
  });

  it('keeps only follow-ups still in the future', () => {
    const now = new Date('2026-11-12T15:20:00Z'); // 09:20 local

    const plan = planReminders([candidate({ repeatIntervalMinutes: 30 })], now);

    expect(isoTimes(plan)[0]).toBe('2026-11-12T15:30:00.000Z');
  });

  it('keeps the soonest reminders within the budget', () => {
    const plan = planReminders(
      [
        candidate({ occurrenceId: 'later', scheduledFor: '2026-11-14' }),
        candidate({ occurrenceId: 'sooner', scheduledFor: '2026-11-13' }),
      ],
      MORNING,
      1,
    );

    expect(plan.map((reminder) => reminder.occurrenceId)).toEqual(['sooner']);
  });

  it("uses the task's timezone", () => {
    const plan = planReminders([candidate({ timeZone: 'Europe/Berlin' })], MORNING);

    expect(isoTimes(plan)).toEqual(['2026-11-12T08:00:00.000Z']);
  });
});
