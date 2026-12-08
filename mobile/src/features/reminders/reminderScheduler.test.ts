/**
 * The scheduler end to end on the device side: the app's real SQLite schema and commands
 * (Node's SQLite) and a stateful fake of the native notification module.
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { Profile, TaskReminder } from '@/api/types';
import { cacheProfile } from '@/features/settings/profileCache';
import { completeOccurrence, reopenOccurrence, updateTask } from '@/features/tasks/taskCommands';
import { getTask } from '@/features/tasks/taskRepository';
import { addDaysToIsoDate, todayInTimeZone } from '@/lib/dates';
import { LAST_SYNCED_KEY, migrateDatabase, setMeta } from '@/storage/database';
import {
  cancelScheduledNotificationAsync,
  fake,
  notificationFor,
  requestExactAlarmPermissionsAsync,
  requestPermissionsAsync,
  scheduleNotificationAsync,
} from '@/testing/fakeNotifications';
import { memorySecureStore } from '@/testing/memorySecureStore';
import { nodeDatabase } from '@/testing/nodeDatabase';
import { addTaskWithOccurrences, offset } from '@/testing/reminderFixtures';

import type { AlarmPrecision } from './reminderPlan';
import {
  clearNotifications,
  createReminderReconciler,
  requestExactAlarmAccess,
  requestPermissionIfUndetermined,
  resetProcessStateForTests,
  setActiveReconciler,
  snoozeReminder,
  type CoverageReport,
  type NotificationPermission,
  type ReminderStatusListener,
} from './reminderScheduler';

jest.mock('expo-notifications', () => jest.requireActual('@/testing/fakeNotifications'));

const ACCOUNT = 7;
// Dates ahead of the real clock, so every reminder below is in the future.
const DAY1 = addDaysToIsoDate(todayInTimeZone('UTC'), 1);
const DAY2 = addDaysToIsoDate(DAY1, 1);

let db: SQLiteDatabase;
let permissions: NotificationPermission[];
let precisions: AlarmPrecision[];
let coverage: CoverageReport[];

const addTask = (id: string, reminders: TaskReminder[], days: string[]) =>
  addTaskWithOccurrences(db, id, reminders, days);

const listener: ReminderStatusListener = {
  onPermissions: (permission, precision) => {
    permissions.push(permission);
    precisions.push(precision);
  },
  onCoverage: (report) => coverage.push(report),
};
const silent: ReminderStatusListener = {
  onPermissions: () => undefined,
  onCoverage: () => undefined,
};

function reconciler() {
  return createReminderReconciler(db, listener);
}

/** The app process was stopped and started again (module state starts over). */
const restartProcess = () => resetProcessStateForTests();

const pendingIds = () => [...fake.pending.keys()].sort();

beforeEach(async () => {
  fake.reset();
  memorySecureStore();
  restartProcess();
  permissions = [];
  precisions = [];
  coverage = [];
  db = nodeDatabase();
  await migrateDatabase(db);
  await cacheProfile(db, { id: ACCOUNT } as Profile);
});

afterEach(() => {
  setActiveReconciler(null);
});

describe('reconciling', () => {
  it('schedules each open occurrence and rule once, and leaves them alone afterwards', async () => {
    await addTask('a', [offset(15), offset(60)], [DAY1, DAY2]);

    await reconciler().run();
    const firstCalls = scheduleNotificationAsync.mock.calls.length;
    await reconciler().run();

    expect(pendingIds()).toEqual([
      `task-reminder:a:${DAY1}:r15`,
      `task-reminder:a:${DAY1}:r60`,
      `task-reminder:a:${DAY2}:r15`,
      `task-reminder:a:${DAY2}:r60`,
    ]);
    expect(firstCalls).toBe(4);
    // No blind cancel-and-recreate: the second run changed nothing.
    expect(scheduleNotificationAsync).toHaveBeenCalledTimes(4);
    expect(cancelScheduledNotificationAsync).not.toHaveBeenCalled();
    expect(permissions).toEqual(['granted', 'granted']);
  });

  it('keeps the description off the notification', async () => {
    await addTask('a', [offset(15)], [DAY1]);

    await reconciler().run();

    const [request] = fake.pending.values();
    expect(request?.content).toMatchObject({
      title: 'Task a',
      body: expect.stringMatching(/^Due /),
    });
    expect(JSON.stringify(request?.content)).not.toContain('Private notes');
  });

  it('cancels a completed occurrence (offline) and restores it when reopened', async () => {
    await addTask('a', [offset(15)], [DAY1, DAY2]);
    await reconciler().run();

    await completeOccurrence(db, `a:${DAY1}`);
    await reconciler().run();
    const afterComplete = pendingIds();
    await reopenOccurrence(db, `a:${DAY1}`);
    await reconciler().run();

    expect(afterComplete).toEqual([`task-reminder:a:${DAY2}:r15`]);
    expect(pendingIds()).toEqual([`task-reminder:a:${DAY1}:r15`, `task-reminder:a:${DAY2}:r15`]);
  });

  it('cancels every reminder of an archived task', async () => {
    const task = await addTask('a', [offset(15)], [DAY1, DAY2]);
    await reconciler().run();

    await updateTask(db, task, { is_active: false });
    await reconciler().run();

    expect(pendingIds()).toEqual([]);
  });

  it('reschedules after an offline edit of the due time or the rules', async () => {
    const task = await addTask('a', [offset(15)], [DAY1]);
    await reconciler().run();

    await updateTask(db, task, { due_time: '16:00', reminders: [offset(15), offset(30)] });
    await reconciler().run();

    const fireTimes = [...fake.pending.values()].map((request) =>
      (request.trigger as { date: Date }).date.toISOString(),
    );
    expect(fireTimes.sort()).toEqual([`${DAY1}T15:30:00.000Z`, `${DAY1}T15:45:00.000Z`]);
  });

  it('cancels everything when permission is revoked, without touching other notifications', async () => {
    await addTask('a', [offset(15)], [DAY1]);
    fake.pending.set('someone-else', { identifier: 'someone-else', content: {}, trigger: null });
    await reconciler().run();

    fake.permission = { granted: false, status: 'denied', canAskAgain: false };
    await reconciler().run();

    expect(pendingIds()).toEqual(['someone-else']);
    expect(permissions.at(-1)).toBe('blocked');
  });

  it('dismisses a delivered reminder once its occurrence is completed', async () => {
    await addTask('a', [offset(15)], [DAY1, DAY2]);
    await reconciler().run();
    fake.deliver(`task-reminder:a:${DAY1}:r15`);
    fake.deliver(`task-reminder:a:${DAY2}:r15`);

    await completeOccurrence(db, `a:${DAY1}`);
    await reconciler().run();

    expect([...fake.presented.keys()]).toEqual([`task-reminder:a:${DAY2}:r15`]);
  });

  it('coalesces requests made during a run into one follow-up run', async () => {
    await addTask('a', [offset(15)], [DAY1]);
    const runner = reconciler();

    await Promise.all([runner.run(), runner.run(), runner.run(), runner.run()]);

    expect(permissions).toHaveLength(2);
  });
});

describe('lifecycle safety', () => {
  it('stops a run in flight when disposed, before any native write', async () => {
    await addTask('a', [offset(15)], [DAY1]);
    const runner = reconciler();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    const run = runner.run();
    runner.dispose();
    await run;

    expect(scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('treats a closed database after unmount as expected, and logs it otherwise', async () => {
    const closed = {
      ...db,
      getFirstAsync: async () => {
        throw new Error('Access to closed resource');
      },
    } as unknown as SQLiteDatabase;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    const unmounted = createReminderReconciler(closed, silent);
    const run = unmounted.run();
    unmounted.dispose();
    await run;
    const quiet = warn.mock.calls.length;
    await createReminderReconciler(closed, silent).run();

    expect(quiet).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('sign-out waits for a run in flight, then clears pending and delivered notifications', async () => {
    await addTask('a', [offset(15)], [DAY1, DAY2]);
    await reconciler().run();
    fake.deliver(`task-reminder:a:${DAY1}:r15`);
    fake.pending.set('someone-else', { identifier: 'someone-else', content: {}, trigger: null });
    const active = reconciler();
    setActiveReconciler(active);
    void active.run();

    await clearNotifications();

    expect(pendingIds()).toEqual(['someone-else']);
    expect(fake.presented.size).toBe(0);
    expect(active.isDisposed).toBe(true);
  });
});

describe('snooze', () => {
  it('shows the reminder again later, once per occurrence, and keeps it while open', async () => {
    await addTask('a', [offset(15)], [DAY1]);
    await reconciler().run();
    const id = `task-reminder:a:${DAY1}:r15`;
    fake.deliver(id);

    await snoozeReminder(notificationFor(id));
    await snoozeReminder(notificationFor(`task-snooze:a:${DAY1}`));
    await reconciler().run();

    // (The fake delivered the reminder before its time, so reconciling planned it again;
    // on a device it is delivered at its time and never planned again.)
    expect(pendingIds().filter((id) => id.startsWith('task-snooze:'))).toEqual([
      `task-snooze:a:${DAY1}`,
    ]);
    expect(fake.presented.size).toBe(0);
    // The task itself is untouched: no new occurrence, same rules.
    expect((await getTask(db, 'a'))?.reminders).toEqual([offset(15)]);

    await completeOccurrence(db, `a:${DAY1}`);
    await reconciler().run();
    expect(pendingIds()).toEqual([]);
  });
});

describe('alarm precision and alarms the OS dropped', () => {
  const REMINDERS = [`task-reminder:a:${DAY1}:r15`, `task-reminder:a:${DAY2}:r15`];
  const allArmed = (precision: AlarmPrecision, ids = REMINDERS) =>
    Object.fromEntries(ids.map((id) => [id, precision]));

  beforeEach(async () => {
    await addTask('a', [offset(15)], [DAY1, DAY2]);
  });

  it('granting access re-arms pending approximate alarms as exact, cancelling nothing', async () => {
    await reconciler().run();
    expect(fake.armed()).toEqual(allArmed('approximate'));

    const granted = await requestExactAlarmAccess();
    await reconciler().run();

    expect(granted).toBe('exact');
    expect(fake.armed()).toEqual(allArmed('exact'));
    expect(cancelScheduledNotificationAsync).not.toHaveBeenCalled();
    expect(precisions).toEqual(['approximate', 'exact']);
  });

  it('declining keeps approximate alarms working, and reconciling never asks again', async () => {
    fake.exactAlarmsAnswer = false;

    const answer = await requestExactAlarmAccess();
    await reconciler().run();
    await reconciler().run();

    expect(answer).toBe('approximate');
    expect(fake.armed()).toEqual(allArmed('approximate'));
    expect(requestExactAlarmPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('after revocation, the restarted app restores every lost alarm (snoozes too) as approximate', async () => {
    fake.exactAlarms = true;
    await reconciler().run();
    fake.deliver(REMINDERS[0] ?? '');
    await snoozeReminder(notificationFor(REMINDERS[0] ?? ''));
    const snooze = `task-snooze:a:${DAY1}`;
    expect(fake.armed()).toEqual(allArmed('exact', [REMINDERS[1] ?? '', snooze]));

    // Android cancels the exact alarms and stops the app; the store still lists them.
    const lost = fake.revokeExactAlarms();
    restartProcess();
    await reconciler().run();

    expect(lost.sort()).toEqual([REMINDERS[1], snooze].sort());
    expect(fake.armed()).toEqual(
      allArmed('approximate', [REMINDERS[0] ?? '', REMINDERS[1] ?? '', snooze]),
    );
  });

  it('revoked and granted again before reopening: the new process re-arms although precision matches', async () => {
    fake.exactAlarms = true;
    await reconciler().run();
    fake.revokeExactAlarms();
    fake.exactAlarms = true; // granted again in system settings, app not opened yet

    restartProcess();
    await reconciler().run();

    expect(fake.armed()).toEqual(allArmed('exact'));
  });

  it('a force-stop (before Android 15) loses every alarm; the next process re-arms them', async () => {
    await reconciler().run();
    fake.dropAllAlarms();

    restartProcess();
    await reconciler().run();

    expect(fake.armed()).toEqual(allArmed('approximate'));
  });

  it('within one process, unchanged notifications are not scheduled again', async () => {
    await reconciler().run();
    const calls = scheduleNotificationAsync.mock.calls.length;

    await reconciler().run();
    await reconciler().run();

    expect(scheduleNotificationAsync).toHaveBeenCalledTimes(calls);
  });

  it('notification permission revoked apart from exact access: cancelled, then restored', async () => {
    fake.exactAlarms = true;
    await reconciler().run();

    fake.permission = { granted: false, status: 'denied', canAskAgain: false };
    await reconciler().run();
    const whileBlocked = fake.armed();
    fake.permission = { granted: true, status: 'granted', canAskAgain: true };
    await reconciler().run();

    expect(whileBlocked).toEqual({});
    expect(fake.armed()).toEqual(allArmed('exact'));
  });

  it('records the precision of a snooze', async () => {
    fake.exactAlarms = true;
    await reconciler().run();
    fake.deliver(REMINDERS[0] ?? '');

    await snoozeReminder(notificationFor(REMINDERS[0] ?? ''));

    expect(fake.pending.get(`task-snooze:a:${DAY1}`)?.content.data).toMatchObject({
      precision: 'exact',
    });
  });
});

describe('coverage report', () => {
  it('reports what the applied plan covers', async () => {
    await setMeta(db, LAST_SYNCED_KEY, new Date().toISOString());
    await addTask('a', [offset(15)], [DAY1, DAY2]);

    await reconciler().run();

    expect(coverage).toEqual([
      {
        state: 'current',
        coverage: expect.objectContaining({
          pendingCount: 2,
          lastFireAt: new Date(`${DAY2}T13:45:00.000Z`),
          limitedBy: null,
        }),
      },
    ]);
  });

  it('reports no coverage when reminders are not delivered, and a failure as failed', async () => {
    fake.permission = { granted: false, status: 'denied', canAskAgain: false };
    await reconciler().run();
    fake.permission = { granted: true, status: 'granted', canAskAgain: true };
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    scheduleNotificationAsync.mockRejectedValueOnce(new Error('native failure'));
    await addTask('a', [offset(15)], [DAY1]);

    await reconciler().run();

    expect(coverage).toEqual([{ state: 'current', coverage: null }, { state: 'failed' }]);
    warn.mockRestore();
  });
});

describe('permission', () => {
  it('asks once: never again after a refusal', async () => {
    fake.permission = { granted: false, status: 'undetermined', canAskAgain: true };
    fake.promptAnswer = { granted: false, status: 'denied', canAskAgain: true };

    const first = await requestPermissionIfUndetermined();
    const second = await requestPermissionIfUndetermined();

    expect([first, second]).toEqual(['denied', 'denied']);
    expect(requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('asks once on Android 13+, where a permission never asked for reads as denied', async () => {
    // What expo-notifications reports there before the first prompt.
    fake.permission = { granted: false, status: 'denied', canAskAgain: true };
    fake.promptAnswer = { granted: false, status: 'denied', canAskAgain: true };

    const first = await requestPermissionIfUndetermined();
    const second = await requestPermissionIfUndetermined();

    expect([first, second]).toEqual(['denied', 'denied']);
    expect(requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('reads as undetermined on Android 13+ until this app has asked', async () => {
    fake.permission = { granted: false, status: 'denied', canAskAgain: true };

    await reconciler().run();

    expect(permissions).toEqual(['undetermined']);
  });
});
