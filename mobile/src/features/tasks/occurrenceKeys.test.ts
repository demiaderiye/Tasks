import { describe, expect, it } from '@jest/globals';

import type { Recurrence, Task } from '@/api/types';

import { occurrenceKey, planLocalScheduleEdit, type LocalOccurrenceRow } from './occurrenceKeys';

const TODAY = '2026-11-12';
const DAILY: Recurrence = {
  frequency: 'daily',
  interval: 1,
  weekdays: [],
  month_day: null,
  start_date: TODAY,
  end_date: null,
};

function task(overrides: Partial<Task> = {}): Task {
  return {
    id: 't1',
    title: 'Read',
    description: '',
    category: null,
    priority: 2,
    difficulty: 3,
    due_date: TODAY,
    due_time: null,
    reminder_time: null,
    reminder_repeat_interval_minutes: null,
    timezone: 'UTC',
    is_active: true,
    recurrence: null,
    schedule_version: 1,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    ...overrides,
  };
}

function row(day: string | null, completed = false): LocalOccurrenceRow {
  return { id: occurrenceKey('t1', day), scheduled_for: day, completed };
}

describe('occurrenceKey', () => {
  it('matches the server format', () => {
    expect(occurrenceKey('t1', '2026-11-12')).toBe('t1:2026-11-12');
    expect(occurrenceKey('t1', null)).toBe('t1:undated:1');
    expect(occurrenceKey('t1', null, 3)).toBe('t1:undated:3');
  });
});

describe('planLocalScheduleEdit', () => {
  it('moves a one-time instance (and its completion) to the new date', () => {
    const plan = planLocalScheduleEdit(
      task(),
      task({ due_date: '2026-11-20' }),
      [row(TODAY, true)],
      TODAY,
    );

    expect(plan.move).toEqual({
      from: 't1:2026-11-12',
      to: 't1:2026-11-20',
      scheduledFor: '2026-11-20',
    });
    expect(plan.deleteIds).toEqual([]);
  });

  it('adds the instance when an undated task gets a date', () => {
    const plan = planLocalScheduleEdit(
      task({ due_date: null }),
      task({ due_date: '2026-11-20' }),
      [],
      TODAY,
    );

    expect(plan.insert).toEqual({ id: 't1:2026-11-20', scheduledFor: '2026-11-20' });
  });

  it('leaves the undated key to the server when a dated task loses its date', () => {
    const plan = planLocalScheduleEdit(task(), task({ due_date: null }), [row(TODAY)], TODAY);

    expect(plan.deleteIds).toEqual(['t1:2026-11-12']);
    expect(plan.insert).toBeNull();
  });

  it('converting to recurring drops incomplete rows from today on and keeps history', () => {
    const plan = planLocalScheduleEdit(
      task({ due_date: '2026-11-20' }),
      task({ due_date: null, recurrence: DAILY }),
      [row('2026-11-01', true), row('2026-11-20')],
      TODAY,
    );

    expect(plan.deleteIds).toEqual(['t1:2026-11-20']);
    expect(plan.insert).toBeNull(); // recurring instances arrive with the next sync
  });

  it('converting to one-time keeps completed and past rows and adds the new instance', () => {
    const plan = planLocalScheduleEdit(
      task({ due_date: null, recurrence: DAILY }),
      task({ due_date: '2026-11-25' }),
      [row('2026-11-10'), row(TODAY, true), row('2026-11-13'), row('2026-11-14')],
      TODAY,
    );

    expect(plan.deleteIds).toEqual(['t1:2026-11-13', 't1:2026-11-14']);
    expect(plan.insert).toEqual({ id: 't1:2026-11-25', scheduledFor: '2026-11-25' });
  });

  it('keeps an existing completed row on the new one-time date', () => {
    const plan = planLocalScheduleEdit(
      task({ due_date: null, recurrence: DAILY }),
      task({ due_date: TODAY }),
      [row(TODAY, true)],
      TODAY,
    );

    expect(plan.insert).toBeNull();
    expect(plan.deleteIds).toEqual([]);
  });
});
