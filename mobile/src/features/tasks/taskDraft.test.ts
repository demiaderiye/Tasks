import { describe, expect, it } from '@jest/globals';

import type { Task } from '@/api/types';

import {
  changedFields,
  defaultFormValues,
  formValuesToDraft,
  taskFormSchema,
  taskToFormValues,
  type TaskFormValues,
} from './taskDraft';

const TODAY = '2026-11-12'; // Thursday

function values(overrides: Partial<TaskFormValues> = {}): TaskFormValues {
  return { ...defaultFormValues(TODAY), title: 'Gym', ...overrides };
}

const existingTask: Task = {
  id: 't1',
  title: 'Gym',
  description: '',
  category: null,
  priority: 2,
  difficulty: 3,
  due_date: null,
  due_time: '07:30:00',
  // As the API sends them: server order, times with seconds.
  reminders: [
    { id: 'r-hour', minutes_before: 60, time_of_day: null },
    { id: 'r-morning', minutes_before: null, time_of_day: '06:00:00' },
  ],
  timezone: 'UTC',
  is_active: true,
  recurrence: {
    frequency: 'weekly',
    interval: 1,
    weekdays: [0, 2],
    month_day: null,
    start_date: TODAY,
    end_date: null,
  },
  schedule_version: 1,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
};

describe('taskFormSchema', () => {
  it('defaults the weekly weekday to today (Thursday = 3)', () => {
    expect(defaultFormValues(TODAY).weekdays).toEqual([3]);
  });

  it('requires a title', () => {
    expect(taskFormSchema.safeParse(values({ title: '   ' })).success).toBe(false);
  });

  it('requires weekdays only for weekly recurrence', () => {
    const weeklyWithoutDays = values({
      scheduleType: 'recurring',
      frequency: 'weekly',
      weekdays: [],
    });
    const onceWithoutDays = values({ scheduleType: 'once', weekdays: [] });

    expect(taskFormSchema.safeParse(weeklyWithoutDays).success).toBe(false);
    expect(taskFormSchema.safeParse(onceWithoutDays).success).toBe(true);
  });

  it('rejects an end date before the start date', () => {
    const result = taskFormSchema.safeParse(
      values({ scheduleType: 'recurring', endDate: '2026-11-01' }),
    );

    expect(result.success).toBe(false);
  });
});

describe('formValuesToDraft', () => {
  it('drops recurrence-only fields for one-time tasks', () => {
    const draft = formValuesToDraft(values({ dueDate: '2026-11-20', title: '  Pay rent ' }));

    expect(draft).toMatchObject({ title: 'Pay rent', due_date: '2026-11-20', recurrence: null });
  });

  it('only sends the fields each frequency uses', () => {
    const weekly = formValuesToDraft(
      values({ scheduleType: 'recurring', frequency: 'weekly', weekdays: [4, 0], dueDate: 'x' }),
    );
    const daily = formValuesToDraft(values({ scheduleType: 'recurring', frequency: 'daily' }));

    expect(weekly.due_date).toBeNull();
    expect(weekly.recurrence).toMatchObject({ weekdays: [0, 4], month_day: null });
    expect(daily.recurrence).toMatchObject({ weekdays: [], month_day: null });
  });
});

describe('changedFields', () => {
  it('round-trips an unchanged task to no changes', () => {
    const draft = formValuesToDraft(taskToFormValues(existingTask, TODAY));

    expect(changedFields(existingTask, draft)).toEqual({});
  });

  it('returns only modified fields', () => {
    const draft = formValuesToDraft(
      taskToFormValues({ ...existingTask, title: 'Gym (heavy)', difficulty: 5 }, TODAY),
    );

    expect(changedFields(existingTask, draft)).toEqual({ title: 'Gym (heavy)', difficulty: 5 });
  });

  describe('reminders', () => {
    const offset = (id: string, minutes: number) => ({
      id,
      minutes_before: minutes,
      time_of_day: null,
    });
    const at = (id: string, time: string) => ({ id, minutes_before: null, time_of_day: time });

    it('loads existing rules and sends nothing when they are unchanged', () => {
      const form = taskToFormValues(existingTask, TODAY);

      expect(form.reminders).toEqual([offset('r-hour', 60), at('r-morning', '06:00')]);
      expect(changedFields(existingTask, formValuesToDraft(form))).toEqual({});
    });

    it('sends the whole rule set, in display order, when one rule changes', () => {
      const form = taskToFormValues(existingTask, TODAY);
      const edited = { ...form, reminders: [at('r-morning', '06:00'), offset('r-hour', 15)] };

      expect(changedFields(existingTask, formValuesToDraft(edited))).toEqual({
        reminders: [offset('r-hour', 15), at('r-morning', '06:00')],
      });
    });

    it('accepts no reminders on any task', () => {
      expect(taskFormSchema.safeParse(values({ reminders: [] })).success).toBe(true);
    });

    it.each([
      ['an undated one-time task', values({ reminders: [at('a', '09:00')] }), 'due date'],
      [
        'an offset without a due time',
        values({ dueDate: TODAY, reminders: [offset('a', 15)] }),
        'due time',
      ],
      [
        'two rules with one anchor',
        values({
          dueDate: TODAY,
          dueTime: '10:00',
          reminders: [offset('a', 15), offset('b', 15)],
        }),
        'already set',
      ],
      [
        'the same time of day twice',
        values({ dueDate: TODAY, reminders: [at('a', '09:00'), at('b', '09:00:00')] }),
        'already set',
      ],
    ])('rejects %s', (_case, invalid, message) => {
      const result = taskFormSchema.safeParse(invalid);

      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.message).join()).toContain(message);
    });

    it('allows a time of day on a dated task without a due time, and on recurring tasks', () => {
      const untimed = values({ dueDate: TODAY, reminders: [at('a', '09:00')] });
      const recurring = values({
        scheduleType: 'recurring',
        dueTime: '07:30',
        reminders: [offset('a', 0), offset('b', 1440), at('c', '06:00')],
      });

      expect(taskFormSchema.safeParse(untimed).success).toBe(true);
      expect(taskFormSchema.safeParse(recurring).success).toBe(true);
    });

    it('rejects more rules than the server allows', () => {
      const tooMany = values({
        dueDate: TODAY,
        dueTime: '10:00',
        reminders: [0, 5, 15, 30, 60, 120].map((minutes) => offset(String(minutes), minutes)),
      });

      expect(taskFormSchema.safeParse(tooMany).success).toBe(false);
    });

    it('keeps the rules when unrelated fields change', () => {
      const form = taskToFormValues(existingTask, TODAY);

      expect(changedFields(existingTask, formValuesToDraft({ ...form, title: 'Run' }))).toEqual({
        title: 'Run',
      });
    });
  });
});
