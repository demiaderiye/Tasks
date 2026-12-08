import { describe, expect, it } from '@jest/globals';

import type { TaskReminder } from '@/api/types';
import { PENDING_NOTIFICATION_LIMITS, SCHEDULING_HORIZON_DAYS } from '@/constants/notifications';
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
/** Most tests plan with the smaller (iOS) limit; the Android one has its own tests. */
const IOS_LIMIT = PENDING_NOTIFICATION_LIMITS.ios;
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
    precision: 'approximate',
    pendingLimit: IOS_LIMIT,
    rearm: false,
    // A sync on NOW's day: the device holds occurrences through Dec 11.
    syncedThrough: '2026-12-11',
    ...overrides,
  });
}

/** The changes to apply, without the coverage report. */
const changesOf = ({ schedule, cancel }: ReturnType<typeof plan>) => ({ schedule, cancel });

/** What the device holds after applying `scheduled`. */
const pendingOf = (scheduled: PlannedNotification[]): PendingNotification[] =>
  scheduled.map(({ identifier, title, body, data }) => ({ identifier, title, body, data }));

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

    expect(changesOf(second)).toEqual({ schedule: [], cancel: [] });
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
    // Scheduled again under the same identifiers, which replaces them: no cancel needed.
    expect(after.schedule.map((n) => n.identifier).sort()).toEqual(
      before.schedule.map((n) => n.identifier).sort(),
    );
    expect(after.cancel).toEqual([]);
    expect(renamed.schedule).toHaveLength(2);
  });

  it('cancels reminders of occurrences that are no longer open (completed, archived)', () => {
    // A completed occurrence or an archived task is simply not a candidate any more.
    const before = plan();

    const after = plan({ candidates: [], pending: pendingOf(before.schedule) });

    expect(changesOf(after)).toEqual({
      schedule: [],
      cancel: ['task-reminder:task-1:2026-11-12:r15'],
    });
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

    expect(tasksOnly).toHaveLength(IOS_LIMIT);
    expect(fireAt(tasksOnly.at(-1))).toBe('2026-11-24T14:00:00.000Z');
    expect(withDaily).toHaveLength(IOS_LIMIT);
    expect(withDaily.filter((n) => n.data.kind === 'task-reminder')).toHaveLength(IOS_LIMIT - 1);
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
      .slice(0, IOS_LIMIT)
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
    expect(expected.length).toBe(IOS_LIMIT);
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

    expect(changesOf(off)).toEqual({
      schedule: [],
      cancel: ['task-reminder:task-1:2026-11-12:r15'],
    });
  });

  it("never plans or keeps another account's reminders", () => {
    const before = plan({ accountId: 99 });

    const switched = plan({ pending: pendingOf(before.schedule) });
    const signedOut = plan({ accountId: null, pending: pendingOf(before.schedule) });

    // Same identifier, different account in the data: replaced with this account's.
    expect(switched.cancel).toEqual([]);
    expect(switched.schedule.map((n) => [n.identifier, n.data])).toEqual([
      ['task-reminder:task-1:2026-11-12:r15', expect.objectContaining({ accountId: ACCOUNT })],
    ]);
    expect(changesOf(signedOut)).toEqual({
      schedule: [],
      cancel: ['task-reminder:task-1:2026-11-12:r15'],
    });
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

    expect(changesOf(same)).toEqual({ schedule: [], cancel: [] });
    expect(moved.schedule.map((n) => n.identifier)).toEqual(['daily-planning', 'daily-review']);
    expect(moved.cancel).toEqual([]);
  });

  it('keeps a snooze while its occurrence is open, and cancels it once it is not', () => {
    const [reminder] = plan().schedule;
    const snooze: PendingNotification = {
      identifier: snoozeIdentifier('task-1:2026-11-12'),
      title: 'Dentist',
      body: 'Due today at 14:00',
      data:
        reminder?.data.kind === 'task-reminder'
          ? { ...reminder.data, fireAt: '2026-11-12T10:10:00.000Z', fingerprint: 'snooze|x' }
          : null,
    };

    const open = plan({ pending: [snooze, ...pendingOf(plan().schedule)] });
    const completed = plan({ candidates: [], pending: [snooze] });

    expect(changesOf(open)).toEqual({ schedule: [], cancel: [] });
    expect(completed.cancel).toEqual([snooze.identifier]);
  });

  it('lets a passed but undelivered reminder arrive late while its occurrence is open', () => {
    // Inexact alarms can be minutes late; reconciling in between must not drop it.
    const [reminder] = plan().schedule;
    const late = { now: new Date('2026-11-12T13:47:00Z') };
    const pending = pendingOf(reminder ? [reminder] : []);

    expect(changesOf(plan({ ...late, pending }))).toEqual({ schedule: [], cancel: [] });
    expect(plan({ ...late, candidates: [], pending }).cancel).toHaveLength(1);
  });

  it('cancels a reminder or snooze an hour past its time: its alarm is gone', () => {
    // A force-stop or a revoked exact-alarm access drops the alarm but not Expo's entry.
    const [reminder] = plan().schedule;
    const snooze: PendingNotification = {
      identifier: snoozeIdentifier('task-1:2026-11-12'),
      title: 'Dentist',
      body: 'Due today at 14:00',
      data:
        reminder?.data.kind === 'task-reminder'
          ? { ...reminder.data, fireAt: '2026-11-12T13:50:00.000Z', fingerprint: 'snooze|x' }
          : null,
    };
    const pending = [...pendingOf(reminder ? [reminder] : []), snooze];
    // The reminder fired at 13:45 and the snooze at 13:50; the occurrence is still open.
    const withinGrace = plan({ now: new Date('2026-11-12T14:40:00Z'), pending });
    const pastGrace = plan({ now: new Date('2026-11-12T14:51:00Z'), pending });

    expect(changesOf(withinGrace)).toEqual({ schedule: [], cancel: [] });
    expect(withinGrace.coverage?.pendingCount).toBe(2);
    expect(pastGrace.cancel).toEqual([reminder?.identifier, snooze.identifier]);
    expect(pastGrace.coverage?.pendingCount).toBe(0);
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

describe('planNotificationChanges: alarm precision', () => {
  const daily: NotificationPreferences = {
    ...DEFAULT_NOTIFICATION_PREFERENCES,
    dailyReview: { enabled: true, time: '20:30' },
  };
  const snoozeOf = (precision: 'exact' | 'approximate', at: string): PendingNotification => ({
    identifier: snoozeIdentifier('task-1:2026-11-12'),
    title: 'Dentist',
    body: 'Due today at 14:00',
    data: {
      kind: 'task-reminder',
      accountId: ACCOUNT,
      taskId: 'task-1',
      occurrenceKey: 'task-1:2026-11-12',
      fireAt: at,
      precision,
      fingerprint: `snooze|${at}`,
    },
  });

  it('records the precision each notification was scheduled with', () => {
    const { schedule } = plan({ preferences: daily, precision: 'exact' });

    expect(schedule.map((n) => [n.identifier, n.data.precision])).toEqual([
      ['daily-review', 'exact'],
      ['task-reminder:task-1:2026-11-12:r15', 'exact'],
    ]);
  });

  it.each([
    ['granted', 'approximate', 'exact'],
    ['revoked', 'exact', 'approximate'],
  ] as const)(
    'access %s: every pending notification is scheduled again in place, nothing cancelled',
    (_, from, to) => {
      const before = plan({ preferences: daily, precision: from });

      const after = plan({
        preferences: daily,
        precision: to,
        pending: pendingOf(before.schedule),
      });

      expect(after.cancel).toEqual([]);
      expect(after.schedule.map((n) => [n.identifier, n.data.precision])).toEqual(
        before.schedule.map((n) => [n.identifier, to]),
      );
      // Same time and text: only the alarm behind it changes.
      expect(after.schedule.map(fireAt)).toEqual(before.schedule.map(fireAt));
    },
  );

  it('re-arms a future snooze with the new precision, keeping its time and text', () => {
    const snooze = snoozeOf('approximate', '2026-11-12T10:10:00.000Z');

    const { schedule, cancel } = plan({
      precision: 'exact',
      pending: [snooze, ...pendingOf(plan({ precision: 'exact' }).schedule)],
    });

    expect(cancel).toEqual([]);
    expect(schedule).toEqual([
      {
        identifier: snooze.identifier,
        channel: 'task-reminders',
        title: 'Dentist',
        body: 'Due today at 14:00',
        data: { ...snooze.data, precision: 'exact' },
        trigger: { type: 'date', at: new Date('2026-11-12T10:10:00.000Z') },
      },
    ]);
  });

  it('never re-arms a passed reminder (a trigger in the past would be dropped)', () => {
    const [reminder] = plan().schedule;
    const late = new Date('2026-11-12T13:47:00Z');

    const after = plan({
      now: late,
      precision: 'exact',
      pending: pendingOf(reminder ? [reminder] : []),
    });

    expect(changesOf(after)).toEqual({ schedule: [], cancel: [] });
  });
});

describe('planNotificationChanges: re-arming after a process start', () => {
  it('schedules everything wanted again although unchanged, and cancels nothing more', () => {
    const preferences = {
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      dailyPlanning: { enabled: true, time: '08:00' },
    };
    const before = plan({ preferences, candidates: [candidate({ reminders: [offset(15)] })] });
    const snooze: PendingNotification = {
      identifier: snoozeIdentifier('task-1:2026-11-12'),
      title: 'Dentist',
      body: 'Due today at 14:00',
      data: {
        kind: 'task-reminder',
        accountId: ACCOUNT,
        taskId: 'task-1',
        occurrenceKey: 'task-1:2026-11-12',
        fireAt: '2026-11-12T10:10:00.000Z',
        precision: 'approximate',
        fingerprint: 'snooze|x',
      },
    };

    const after = plan({
      preferences,
      rearm: true,
      pending: [...pendingOf(before.schedule), snooze],
    });

    expect(after.cancel).toEqual([]);
    expect(after.schedule.map((n) => n.identifier).sort()).toEqual(
      ['daily-planning', 'task-reminder:task-1:2026-11-12:r15', snooze.identifier].sort(),
    );
  });

  it('re-arms nothing without permission', () => {
    expect(plan({ rearm: true, permissionGranted: false }).schedule).toEqual([]);
  });
});

describe('planNotificationChanges: coverage', () => {
  const HORIZON_END = new Date(NOW.getTime() + SCHEDULING_HORIZON_DAYS * 24 * 3600_000);

  it('is null when task reminders are not delivered on this device', () => {
    expect(plan({ permissionGranted: false }).coverage).toBeNull();
    expect(
      plan({ preferences: { ...DEFAULT_NOTIFICATION_PREFERENCES, taskReminders: false } }).coverage,
    ).toBeNull();
    expect(plan({ accountId: null }).coverage).toBeNull();
  });

  it('reaches the horizon when nothing was left out', () => {
    expect(plan().coverage).toEqual({
      pendingCount: 1,
      lastFireAt: new Date('2026-11-12T13:45:00.000Z'),
      completeUntil: HORIZON_END,
      limitedBy: null,
      pendingLimit: IOS_LIMIT,
    });
    expect(plan({ candidates: [] }).coverage).toEqual({
      pendingCount: 0,
      lastFireAt: null,
      completeUntil: HORIZON_END,
      limitedBy: null,
      pendingLimit: IOS_LIMIT,
    });
  });

  it('counts unchanged pending reminders, not only new ones', () => {
    const first = plan();

    const again = plan({ pending: pendingOf(first.schedule) });

    expect(again.schedule).toEqual([]);
    expect(again.coverage?.pendingCount).toBe(1);
  });

  it('stops short where unsynced occurrences could have reminders', () => {
    // Synced through Nov 30: an occurrence on Dec 1 with a 7-day reminder fires Nov 24,
    // and a zone up to a day either side moves that to Nov 23.
    expect(plan({ syncedThrough: '2026-11-30' }).coverage).toMatchObject({
      completeUntil: new Date('2026-11-23T00:00:00.000Z'),
      limitedBy: 'synced-occurrences',
    });
    expect(plan({ syncedThrough: null, candidates: [] }).coverage).toMatchObject({
      completeUntil: NOW,
      limitedBy: 'synced-occurrences',
    });
  });

  it('counts kept snoozes and late reminders', () => {
    const [reminder] = plan().schedule;
    const snooze: PendingNotification = {
      identifier: snoozeIdentifier('task-1:2026-11-12'),
      title: 'Dentist',
      body: 'Due today at 14:00',
      data:
        reminder?.data.kind === 'task-reminder'
          ? { ...reminder.data, fireAt: '2026-11-12T14:05:00.000Z', fingerprint: 'snooze|x' }
          : null,
    };

    const coverage = plan({ pending: [snooze] }).coverage;

    expect(coverage?.pendingCount).toBe(2);
    expect(coverage?.lastFireAt).toEqual(new Date('2026-11-12T14:05:00.000Z'));
  });
});

describe('planNotificationChanges: realistic workloads', () => {
  const DAYS = 30; // the synced occurrence window

  /** `count` daily tasks due through the day (07:00, 07:30, …), each with `offsets`. */
  function dailyTasks(count: number, offsets: number[]): ReminderCandidate[] {
    return Array.from({ length: count }, (_, task) => {
      const minutes = 7 * 60 + task * 30;
      const dueTime = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
      return Array.from({ length: DAYS }, (__, day) => {
        const scheduledFor = addDaysToIsoDate('2026-11-12', day);
        return candidate({
          taskId: `task-${task}`,
          taskTitle: `Task ${task}`,
          occurrenceKey: `task-${task}:${scheduledFor}`,
          scheduledFor,
          dueTime,
          reminders: offsets.map((minutesBefore) => offset(minutesBefore)),
        });
      });
    }).flat();
  }

  /** Every eligible reminder in fire order: what the plan must take a prefix of. */
  function eligible(candidates: ReminderCandidate[], now = NOW) {
    const horizon = now.getTime() + SCHEDULING_HORIZON_DAYS * 24 * 3600_000;
    return candidates
      .flatMap((item) =>
        item.reminders.map((reminder) => ({
          identifier: `task-reminder:${item.occurrenceKey}:${reminder.id}`,
          at: reminderFireTime(item, reminder)?.getTime() ?? NaN,
        })),
      )
      .filter((due) => due.at > now.getTime() && due.at <= horizon)
      .sort((a, b) => a.at - b.at || a.identifier.localeCompare(b.identifier));
  }

  it.each([
    // tasks, offsets, reminders per day, the last reminder the budget holds
    [5, [15], 5, '2026-11-24T08:45:00.000Z'],
    [10, [15, 60], 20, '2026-11-15T10:00:00.000Z'],
    [20, [15, 60], 40, '2026-11-13T15:00:00.000Z'],
  ])(
    '%i daily tasks with %j: the soonest %i a day fill the budget, and the gap is reported',
    (count, offsets, _perDay, lastIso) => {
      const candidates = dailyTasks(count, offsets);

      const { schedule, coverage } = plan({ candidates });

      const expected = eligible(candidates);
      expect(expected.length).toBeGreaterThan(IOS_LIMIT);
      expect(schedule.map((n) => n.identifier)).toEqual(
        expected.slice(0, IOS_LIMIT).map((due) => due.identifier),
      );
      expect(fireAt(schedule.at(-1))).toBe(lastIso);
      // Nothing left out fires before the last one scheduled.
      const lastScheduled = new Date(lastIso).getTime();
      expect(expected.slice(IOS_LIMIT).every((due) => due.at >= lastScheduled)).toBe(true);
      expect(coverage).toEqual({
        pendingCount: IOS_LIMIT,
        lastFireAt: new Date(lastIso),
        completeUntil: new Date(lastIso),
        limitedBy: 'pending-limit',
        pendingLimit: IOS_LIMIT,
      });
    },
  );

  describe('at the Android limit', () => {
    const ANDROID_LIMIT = PENDING_NOTIFICATION_LIMITS.android;

    it.each([
      // tasks, offsets, the last reminder the budget holds (null: all 14 days fit)
      [5, [15], null],
      [10, [15, 60], '2026-11-22T10:00:00.000Z'],
      [20, [15, 60], '2026-11-17T10:00:00.000Z'],
    ] as const)(
      '%i daily tasks with %j: the soonest fill 200 places, or the horizon',
      (count, offsets, lastIso) => {
        const candidates = dailyTasks(count, [...offsets]);

        const { schedule, coverage } = plan({ candidates, pendingLimit: ANDROID_LIMIT });

        const expected = eligible(candidates);
        const held = expected.slice(0, ANDROID_LIMIT);
        expect(schedule.map((n) => n.identifier)).toEqual(held.map((due) => due.identifier));
        if (lastIso === null) {
          expect(expected.length).toBeLessThan(ANDROID_LIMIT);
          expect(coverage?.limitedBy).toBeNull();
          expect(coverage?.completeUntil).toEqual(
            new Date(NOW.getTime() + SCHEDULING_HORIZON_DAYS * 24 * 3600_000),
          );
          return;
        }
        expect(fireAt(schedule.at(-1))).toBe(lastIso);
        expect(expected.slice(ANDROID_LIMIT).every((due) => due.at >= Date.parse(lastIso))).toBe(
          true,
        );
        expect(coverage).toEqual({
          pendingCount: ANDROID_LIMIT,
          lastFireAt: new Date(lastIso),
          completeUntil: new Date(lastIso),
          limitedBy: 'pending-limit',
          pendingLimit: ANDROID_LIMIT,
        });
      },
    );

    it('schedules what iOS would, earliest first, and then the next ones', () => {
      const candidates = dailyTasks(20, [15, 60]);

      const ios = plan({ candidates }).schedule.map((n) => n.identifier);
      const android = plan({ candidates, pendingLimit: ANDROID_LIMIT }).schedule.map(
        (n) => n.identifier,
      );

      expect(android).toHaveLength(ANDROID_LIMIT);
      expect(android.slice(0, IOS_LIMIT)).toEqual(ios);
      expect(new Set(android).size).toBe(android.length);
    });

    it('daily notifications and a snooze take their share of the 200', () => {
      const candidates = dailyTasks(20, [15, 60]);
      const snooze: PendingNotification = {
        identifier: snoozeIdentifier('task-0:2026-11-12'),
        title: 'Task 0',
        body: 'Due today at 07:00',
        data: {
          kind: 'task-reminder',
          accountId: ACCOUNT,
          taskId: 'task-0',
          occurrenceKey: 'task-0:2026-11-12',
          fireAt: '2026-11-12T10:05:00.000Z',
          precision: 'approximate',
          fingerprint: 'snooze|x',
        },
      };

      const { schedule, coverage } = plan({
        candidates,
        pending: [snooze],
        pendingLimit: ANDROID_LIMIT,
        preferences: {
          ...DEFAULT_NOTIFICATION_PREFERENCES,
          dailyPlanning: { enabled: true, time: '08:00' },
          dailyReview: { enabled: true, time: '20:30' },
        },
      });

      expect(schedule.filter((n) => n.identifier.startsWith('daily-'))).toHaveLength(2);
      expect(
        schedule.filter((n) => n.identifier.startsWith('task-reminder:')).map((n) => n.identifier),
      ).toEqual(
        eligible(candidates)
          .slice(0, ANDROID_LIMIT - 3)
          .map((due) => due.identifier),
      );
      expect(coverage?.pendingCount).toBe(ANDROID_LIMIT - 2);
      expect(coverage?.pendingLimit).toBe(ANDROID_LIMIT);
    });
  });

  it('daily notifications and a snooze take their share of the budget', () => {
    const candidates = dailyTasks(10, [15, 60]);
    const snooze: PendingNotification = {
      identifier: snoozeIdentifier('task-0:2026-11-12'),
      title: 'Task 0',
      body: 'Due today at 07:00',
      data: {
        kind: 'task-reminder',
        accountId: ACCOUNT,
        taskId: 'task-0',
        occurrenceKey: 'task-0:2026-11-12',
        fireAt: '2026-11-12T10:05:00.000Z',
        precision: 'approximate',
        fingerprint: 'snooze|x',
      },
    };

    const { schedule, coverage } = plan({
      candidates,
      pending: [snooze],
      preferences: {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        dailyPlanning: { enabled: true, time: '08:00' },
        dailyReview: { enabled: true, time: '20:30' },
      },
    });

    const reminders = schedule.filter((n) => n.identifier.startsWith('task-reminder:'));
    expect(schedule.filter((n) => n.identifier.startsWith('daily-'))).toHaveLength(2);
    expect(reminders.map((n) => n.identifier)).toEqual(
      eligible(candidates)
        .slice(0, IOS_LIMIT - 3)
        .map((due) => due.identifier),
    );
    expect(coverage?.pendingCount).toBe(IOS_LIMIT - 2);
    expect(coverage?.limitedBy).toBe('pending-limit');
  });

  it('orders mixed one-time and recurring reminders by fire time, across midnight', () => {
    const recurring = dailyTasks(3, [15]);
    const oneTime = [
      // Due 00:10 on Nov 13, 30 minutes before: 23:40 on Nov 12.
      candidate({
        taskId: 'once-midnight',
        occurrenceKey: 'once-midnight:undated:0',
        scheduledFor: '2026-11-13',
        dueTime: '00:10:00',
        reminders: [offset(30)],
      }),
      // Due beyond the horizon (Nov 27 09:00) with 2 days' notice: fires Nov 25, inside it.
      candidate({
        taskId: 'once-far',
        occurrenceKey: 'once-far:undated:0',
        scheduledFor: '2026-11-27',
        dueTime: '09:00:00',
        reminders: [offset(2 * 1440), offset(0)],
      }),
    ];
    const candidates = [...recurring, ...oneTime];

    const { schedule } = plan({ candidates });

    const ids = schedule.map((n) => n.identifier);
    const times = schedule.map((n) => new Date(fireAt(n) ?? '').getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(ids).toEqual(
      eligible(candidates)
        .map((due) => due.identifier)
        .slice(0, 60),
    );
    expect(fireAt(schedule.find((n) => n.identifier.includes('once-midnight')))).toBe(
      '2026-11-12T23:40:00.000Z',
    );
    // The Nov 27 occurrence is outside the horizon, its 2-day reminder is not.
    expect(ids).toContain('task-reminder:once-far:undated:0:r2880');
    expect(ids).not.toContain('task-reminder:once-far:undated:0:r0');
  });

  it('completing or archiving frees capacity for the next reminder', () => {
    const candidates = dailyTasks(10, [15, 60]);
    const before = plan({ candidates });
    const next = eligible(candidates)[IOS_LIMIT];

    // Task 0's occurrences are gone (archived): its reminders leave and the next ones join.
    const after = plan({
      candidates: candidates.filter((item) => item.taskId !== 'task-0'),
      pending: pendingOf(before.schedule),
    });

    expect(after.cancel.every((id) => id.startsWith('task-reminder:task-0:'))).toBe(true);
    expect(after.cancel.length).toBeGreaterThan(0);
    expect(after.schedule.map((n) => n.identifier)).toContain(next?.identifier);
    expect(after.coverage?.pendingCount).toBe(IOS_LIMIT);
  });

  it('after days unopened, the next reconcile schedules from the new now', () => {
    const candidates = dailyTasks(5, [15]);
    const before = plan({ candidates });
    const later = new Date('2026-11-20T10:00:00Z');
    // What fired in between was delivered and left the store.
    const stillPending = pendingOf(before.schedule).filter(
      (n) => n.data?.kind === 'task-reminder' && new Date(n.data.fireAt) > later,
    );

    const after = plan({ candidates, now: later, pending: stillPending });

    const after60 = eligible(candidates, later).slice(0, IOS_LIMIT);
    expect(after.cancel).toEqual([]);
    expect(
      [...stillPending.map((n) => n.identifier), ...after.schedule.map((n) => n.identifier)].sort(),
    ).toEqual(after60.map((due) => due.identifier).sort());
  });
});
