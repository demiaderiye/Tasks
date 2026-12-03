import { describe, expect, it } from '@jest/globals';

import type { TaskReminder } from '@/api/types';
import { MAX_PENDING_NOTIFICATIONS, SCHEDULING_HORIZON_DAYS } from '@/constants/notifications';
import { addDaysToIsoDate } from '@/lib/dates';

import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  type NotificationPreferences,
} from './notificationPreferences';
import {
  candidateDateRange,
  isOwnNotification,
  planNotificationChanges,
  reminderFireTime,
  snoozeIdentifier,
  type PendingNotification,
  type PlanInput,
  type PlannedNotification,
  type ReminderCandidate,
} from './reminderPlan';

const NOW = new Date('2026-11-12T10:00:00Z');
const ACCOUNT = 7;

const offset = (minutes: number, id = `r${minutes}`): TaskReminder => ({
  id,
  minutes_before: minutes,
  time_of_day: null,
});
const at = (time: string, id = `t${time}`): TaskReminder => ({
  id,
  minutes_before: null,
  time_of_day: time,
});

function candidate(overrides: Partial<ReminderCandidate> = {}): ReminderCandidate {
  return {
    taskId: 'task-1',
    taskTitle: 'Dentist',
    occurrenceKey: 'task-1:2026-11-12',
    scheduledFor: '2026-11-12',
    dueTime: '14:00:00',
    timeZone: 'UTC',
    reminders: [offset(15)],
    ...overrides,
  };
}

function plan(overrides: Partial<PlanInput> = {}) {
  return planNotificationChanges({
    candidates: [candidate()],
    pending: [],
    now: NOW,
    accountId: ACCOUNT,
    preferences: DEFAULT_NOTIFICATION_PREFERENCES,
    permissionGranted: true,
    deviceTimeZone: 'UTC',
    ...overrides,
  });
}

/** What the device holds after applying `scheduled`. */
const pendingOf = (scheduled: PlannedNotification[]): PendingNotification[] =>
  scheduled.map(({ identifier, data }) => ({ identifier, data }));

const fireAt = (notification: PlannedNotification | undefined) =>
  notification?.trigger.type === 'date' ? notification.trigger.at.toISOString() : null;

describe('reminderFireTime', () => {
  const on = (scheduledFor: string, dueTime: string | null, timeZone = 'UTC') => ({
    scheduledFor,
    dueTime,
    timeZone,
  });

  it('counts an offset back from the due time; 0 is the due time itself', () => {
    expect(reminderFireTime(on('2026-11-20', '14:00'), offset(15))?.toISOString()).toBe(
      '2026-11-20T13:45:00.000Z',
    );
    expect(reminderFireTime(on('2026-11-20', '14:00'), offset(0))?.toISOString()).toBe(
      '2026-11-20T14:00:00.000Z',
    );
  });

  it("uses the task's zone for a time of day", () => {
    expect(
      reminderFireTime(on('2026-11-20', null, 'Europe/Berlin'), at('09:00'))?.toISOString(),
    ).toBe('2026-11-20T08:00:00.000Z');
  });

  it('crosses midnight into the previous day', () => {
    expect(reminderFireTime(on('2026-11-20', '00:10'), offset(30))?.toISOString()).toBe(
      '2026-11-19T23:40:00.000Z',
    );
  });

  it('keeps "1 day before" at the same wall time across spring-forward (a 23-hour day)', () => {
    // New York, 2027-03-14 09:00 EDT (13:00Z); the day before at 09:00 is EST (14:00Z).
    const fire = reminderFireTime(on('2027-03-14', '09:00', 'America/New_York'), offset(1440));

    expect(fire?.toISOString()).toBe('2027-03-13T14:00:00.000Z');
  });

  it('keeps "1 day before" at the same wall time across fall-back (a 25-hour day)', () => {
    const fire = reminderFireTime(on('2026-11-01', '09:00', 'America/New_York'), offset(1440));

    expect(fire?.toISOString()).toBe('2026-10-31T13:00:00.000Z');
  });

  it('counts minutes as elapsed time across the spring-forward gap', () => {
    // 03:15 EDT is 07:15Z; 30 real minutes earlier is 01:45 EST (the clock jumped 02:00 → 03:00).
    const fire = reminderFireTime(on('2027-03-14', '03:15', 'America/New_York'), offset(30));

    expect(fire?.toISOString()).toBe('2027-03-14T06:45:00.000Z');
  });

  it('has no fire time for an offset without a due time', () => {
    expect(reminderFireTime(on('2026-11-20', null), offset(15))).toBeNull();
  });
});

describe('planNotificationChanges: task reminders', () => {
  it('schedules one notification per open occurrence and rule, with a stable identity', () => {
    const { schedule, cancel } = plan({
      candidates: [candidate({ reminders: [offset(15), offset(60), at('08:00')] })],
    });

    expect(cancel).toEqual([]);
    expect(schedule.map((n) => [n.identifier, fireAt(n)])).toEqual([
      ['task-reminder:task-1:2026-11-12:r60', '2026-11-12T13:00:00.000Z'],
      ['task-reminder:task-1:2026-11-12:r15', '2026-11-12T13:45:00.000Z'],
    ]);
    // 08:00 had already passed at 10:00: passed reminders are skipped.
  });

  it('shows the title and due moment, never the description', () => {
    const tomorrow = candidate({
      occurrenceKey: 'task-1:2026-11-14',
      scheduledFor: '2026-11-14',
      dueTime: '09:30:00',
      reminders: [offset(1440)],
    });
    const untimed = candidate({ dueTime: null, reminders: [at('18:00')] });

    const [early] = plan({ candidates: [tomorrow] }).schedule;
    const [onTheDay] = plan({ candidates: [untimed] }).schedule;

    expect([early?.title, early?.body]).toEqual(['Dentist', 'Due tomorrow at 09:30']);
    expect(onTheDay?.body).toBe('Due today');
    expect(early?.data).toMatchObject({
      kind: 'task-reminder',
      accountId: ACCOUNT,
      taskId: 'task-1',
      occurrenceKey: 'task-1:2026-11-14',
    });
  });

  it('is idempotent: applying the plan and planning again changes nothing', () => {
    const first = plan({ candidates: [candidate({ reminders: [offset(15), offset(60)] })] });

    const second = plan({
      candidates: [candidate({ reminders: [offset(15), offset(60)] })],
      pending: pendingOf(first.schedule),
    });

    expect(second).toEqual({ schedule: [], cancel: [] });
  });

  it('replaces a reminder whose time or text changed, and nothing else', () => {
    const before = plan({ candidates: [candidate({ reminders: [offset(15), offset(60)] })] });

    const after = plan({
      candidates: [candidate({ dueTime: '15:00:00', reminders: [offset(15), offset(60)] })],
      pending: pendingOf(before.schedule),
    });
    const renamed = plan({
      candidates: [
        candidate({ taskTitle: 'Dentist (moved)', reminders: [offset(15), offset(60)] }),
      ],
      pending: pendingOf(before.schedule),
    });

    expect(after.schedule.map(fireAt)).toEqual([
      '2026-11-12T14:00:00.000Z',
      '2026-11-12T14:45:00.000Z',
    ]);
    expect(after.cancel.sort()).toEqual(before.schedule.map((n) => n.identifier).sort());
    expect(renamed.schedule).toHaveLength(2);
  });

  it('cancels reminders of occurrences that are no longer open (completed, archived)', () => {
    // A completed occurrence or an archived task is simply not a candidate any more.
    const before = plan();

    const after = plan({ candidates: [], pending: pendingOf(before.schedule) });

    expect(after).toEqual({ schedule: [], cancel: ['task-reminder:task-1:2026-11-12:r15'] });
  });

  it('restores reminders when an occurrence is open again (reopened)', () => {
    const reopened = plan({ candidates: [candidate()], pending: [] });

    expect(reopened.schedule).toHaveLength(1);
  });

  it('plans recurring occurrences independently', () => {
    const days = ['2026-11-12', '2026-11-13', '2026-11-14'].map((day) =>
      candidate({ occurrenceKey: `task-1:${day}`, scheduledFor: day }),
    );

    const { schedule } = plan({ candidates: days });

    expect(schedule.map((n) => n.identifier)).toEqual(
      days.map((day) => `task-reminder:${day.occurrenceKey}:r15`),
    );
  });

  it('stays within the scheduling horizon', () => {
    const far = candidate({ occurrenceKey: 'task-1:2026-11-30', scheduledFor: '2026-11-30' });

    expect(plan({ candidates: [far] }).schedule).toEqual([]);
  });

  it('keeps only the soonest reminders within the pending budget', () => {
    const many = Array.from({ length: 13 }, (_, index) => {
      const day = `2026-11-${String(13 + index).padStart(2, '0')}`;
      return candidate({
        occurrenceKey: `task-1:${day}`,
        scheduledFor: day,
        reminders: [offset(0), offset(5), offset(15), offset(30), offset(60)],
      });
    });

    const tasksOnly = plan({ candidates: many }).schedule;
    const withDaily = plan({
      candidates: many,
      preferences: {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        dailyPlanning: { enabled: true, time: '08:00' },
      },
    }).schedule;

    expect(tasksOnly).toHaveLength(MAX_PENDING_NOTIFICATIONS);
    expect(fireAt(tasksOnly.at(-1))).toBe('2026-11-24T14:00:00.000Z');
    expect(withDaily).toHaveLength(MAX_PENDING_NOTIFICATIONS);
    expect(withDaily.filter((n) => n.data.kind === 'task-reminder')).toHaveLength(
      MAX_PENDING_NOTIFICATIONS - 1,
    );
  });
});

describe('planNotificationChanges: choosing the soonest reminders', () => {
  /** Deterministic pseudo-random numbers (mulberry32), so failures reproduce. */
  function random(seed: number) {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const ZONES = [
    'UTC',
    'America/New_York',
    'Europe/London',
    'Pacific/Kiritimati', // UTC+14
    'Pacific/Pago_Pago', // UTC-11
    'Australia/Lord_Howe', // 30-minute DST shift
  ];
  const OFFSETS = [0, 5, 15, 59, 61, 1439, 1441, 2 * 1440 + 7, 7 * 1440];
  const TIMES = ['00:00', '00:30', '02:30', '08:00', '23:59'];

  function randomCandidates(seed: number, today: string): ReminderCandidate[] {
    const next = random(seed);
    const pick = <T>(values: readonly T[]): T => values[Math.floor(next() * values.length)] as T;
    return Array.from({ length: 120 }, (_, index) => {
      const scheduledFor = addDaysToIsoDate(today, Math.floor(next() * 27) - 2);
      const reminders = Array.from({ length: 1 + Math.floor(next() * 3) }, (_, rule) =>
        next() < 0.7 ? offset(pick(OFFSETS), `o${rule}`) : at(pick(TIMES), `t${rule}`),
      );
      return candidate({
        taskId: `task-${index}`,
        occurrenceKey: `task-${index}:${scheduledFor}`,
        scheduledFor,
        dueTime: next() < 0.85 ? pick(TIMES) : null,
        timeZone: pick(ZONES),
        reminders,
      });
    });
  }

  /** Every pair evaluated: the reference the planner must agree with. */
  function bruteForce(candidates: ReminderCandidate[], now: Date): string[] {
    const horizon = now.getTime() + SCHEDULING_HORIZON_DAYS * 24 * 3600_000;
    return candidates
      .flatMap((item) =>
        item.reminders.map((reminder) => ({
          identifier: `task-reminder:${item.occurrenceKey}:${reminder.id}`,
          at: reminderFireTime(item, reminder)?.getTime() ?? null,
        })),
      )
      .filter(
        (due): due is { identifier: string; at: number } =>
          due.at !== null && due.at > now.getTime() && due.at <= horizon,
      )
      .sort((a, b) => a.at - b.at || a.identifier.localeCompare(b.identifier))
      .slice(0, MAX_PENDING_NOTIFICATIONS)
      .map((due) => due.identifier);
  }

  // Around US and European DST starts, and the November date the other tests use.
  it.each([
    ['2026-11-12T10:00:00Z', 1],
    ['2027-03-10T12:00:00Z', 2],
    ['2027-03-26T23:30:00Z', 3],
    ['2027-03-31T05:00:00Z', 4],
  ])('at %s (seed %i) matches evaluating every reminder', (iso, seed) => {
    const now = new Date(iso);
    const candidates = randomCandidates(seed, iso.slice(0, 10));

    const { schedule } = plan({ candidates, now });

    const expected = bruteForce(candidates, now);
    expect(expected.length).toBe(MAX_PENDING_NOTIFICATIONS);
    expect(schedule.map((notification) => notification.identifier)).toEqual(expected);
  });
});

describe('planNotificationChanges: delivery state', () => {
  const daily: NotificationPreferences = {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    dailyPlanning: { enabled: true, time: '08:00' },
    dailyReview: { enabled: true, time: '20:30' },
  };

  it('cancels everything without permission and schedules nothing', () => {
    const before = plan({ preferences: daily });

    const denied = plan({
      preferences: daily,
      permissionGranted: false,
      pending: pendingOf(before.schedule),
    });

    expect(denied.schedule).toEqual([]);
    expect(denied.cancel.sort()).toEqual(before.schedule.map((n) => n.identifier).sort());
  });

  it('turning task reminders off on this device keeps the daily notifications', () => {
    const before = plan({ preferences: daily });

    const off = plan({
      preferences: { ...daily, taskReminders: false },
      pending: pendingOf(before.schedule),
    });

    expect(off).toEqual({ schedule: [], cancel: ['task-reminder:task-1:2026-11-12:r15'] });
  });

  it("never plans or keeps another account's reminders", () => {
    const before = plan({ accountId: 99 });

    const switched = plan({ pending: pendingOf(before.schedule) });
    const signedOut = plan({ accountId: null, pending: pendingOf(before.schedule) });

    // Same identifier, different account in the data: replaced with this account's.
    expect(switched.cancel).toEqual(['task-reminder:task-1:2026-11-12:r15']);
    expect(switched.schedule[0]?.data).toMatchObject({ accountId: ACCOUNT });
    expect(signedOut).toEqual({ schedule: [], cancel: ['task-reminder:task-1:2026-11-12:r15'] });
  });

  it('schedules daily planning and review at device-local wall times', () => {
    const { schedule } = plan({ candidates: [], preferences: daily });

    expect(schedule.map((n) => [n.identifier, n.channel, n.trigger])).toEqual([
      ['daily-planning', 'daily-planning', { type: 'daily', hour: 8, minute: 0 }],
      ['daily-review', 'daily-review', { type: 'daily', hour: 20, minute: 30 }],
    ]);
  });

  it('reschedules daily notifications when the device time zone changes', () => {
    const before = plan({ candidates: [], preferences: daily });

    const same = plan({ candidates: [], preferences: daily, pending: pendingOf(before.schedule) });
    const moved = plan({
      candidates: [],
      preferences: daily,
      deviceTimeZone: 'Asia/Tokyo',
      pending: pendingOf(before.schedule),
    });

    expect(same).toEqual({ schedule: [], cancel: [] });
    expect(moved.schedule.map((n) => n.identifier)).toEqual(['daily-planning', 'daily-review']);
    expect(moved.cancel).toEqual(['daily-planning', 'daily-review']);
  });

  it('keeps a snooze while its occurrence is open, and cancels it once it is not', () => {
    const [reminder] = plan().schedule;
    const snooze: PendingNotification = {
      identifier: snoozeIdentifier('task-1:2026-11-12'),
      data:
        reminder?.data.kind === 'task-reminder'
          ? { ...reminder.data, fireAt: '2026-11-12T10:10:00.000Z', fingerprint: 'snooze|x' }
          : null,
    };

    const open = plan({ pending: [snooze, ...pendingOf(plan().schedule)] });
    const completed = plan({ candidates: [], pending: [snooze] });

    expect(open).toEqual({ schedule: [], cancel: [] });
    expect(completed.cancel).toEqual([snooze.identifier]);
  });

  it('lets a passed but undelivered reminder arrive late while its occurrence is open', () => {
    // Inexact alarms can be minutes late; reconciling in between must not drop it.
    const [reminder] = plan().schedule;
    const late = { now: new Date('2026-11-12T13:47:00Z') };
    const pending = pendingOf(reminder ? [reminder] : []);

    expect(plan({ ...late, pending })).toEqual({ schedule: [], cancel: [] });
    expect(plan({ ...late, candidates: [], pending }).cancel).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('recognizes only its own notifications', () => {
    expect(isOwnNotification('task-reminder:a:2026-11-12:r1')).toBe(true);
    expect(isOwnNotification('task-snooze:a:2026-11-12')).toBe(true);
    expect(isOwnNotification('daily-review')).toBe(true);
    expect(isOwnNotification('some-other-library')).toBe(false);
  });

  it('reads far enough ahead for the longest offset and any task time zone', () => {
    expect(candidateDateRange(NOW, 'UTC')).toEqual({ from: '2026-11-10', to: '2026-12-05' });
  });
});
