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
  reminder_time: '07:00:00',
  reminder_repeat_interval_minutes: 10,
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
    it('sends no repeat interval unless repeating is on', () => {
      const once = formValuesToDraft(
        values({ dueDate: TODAY, reminderTime: '09:00', repeatIntervalMinutes: 30 }),
      );
      const repeating = formValuesToDraft(
        values({ dueDate: TODAY, reminderTime: '09:00', repeatReminder: true }),
      );

      expect(once.reminder_repeat_interval_minutes).toBeNull();
      expect(repeating.reminder_repeat_interval_minutes).toBe(15);
    });

    it('drops the repeat when the reminder itself is cleared', () => {
      const draft = formValuesToDraft(values({ reminderTime: null, repeatReminder: true }));

      expect(draft.reminder_time).toBeNull();
      expect(draft.reminder_repeat_interval_minutes).toBeNull();
    });

    it('requires a due date for a one-time reminder', () => {
      const undated = taskFormSchema.safeParse(values({ reminderTime: '09:00' }));
      const recurring = taskFormSchema.safeParse(
        values({ scheduleType: 'recurring', reminderTime: '09:00' }),
      );

      expect(undated.success).toBe(false);
      expect(recurring.success).toBe(true);
    });

    it('loads and round-trips existing reminder settings', () => {
      const form = taskToFormValues(existingTask, TODAY);

      expect([form.reminderTime, form.repeatReminder, form.repeatIntervalMinutes]).toEqual([
        '07:00',
        true,
        10,
      ]);
      expect(changedFields(existingTask, formValuesToDraft(form))).toEqual({});
    });
  });
});
