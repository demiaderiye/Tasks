/**
 * Taps and actions on delivered notifications, against the app's real SQLite schema and
 * completion command, with the stateful notification fake.
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import type * as Notifications from 'expo-notifications';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { Profile } from '@/api/types';
import { cacheProfile } from '@/features/settings/profileCache';
import { completeOccurrence } from '@/features/tasks/taskCommands';
import { getOpenOccurrenceKeys } from '@/features/tasks/taskRepository';
import { addDaysToIsoDate, todayInTimeZone } from '@/lib/dates';
import { migrateDatabase } from '@/storage/database';
import { DEFAULT_ACTION_IDENTIFIER, fake, notificationFor } from '@/testing/fakeNotifications';
import { nodeDatabase } from '@/testing/nodeDatabase';
import { addTaskWithOccurrences, offset } from '@/testing/reminderFixtures';

import { handleNotificationResponse, type ResponseActions } from './notificationResponses';
import { COMPLETE_ACTION, createReminderReconciler, SNOOZE_ACTION } from './reminderScheduler';

jest.mock('expo-notifications', () => jest.requireActual('@/testing/fakeNotifications'));

const ACCOUNT = 7;
const DAY1 = addDaysToIsoDate(todayInTimeZone('UTC'), 1);
const OCCURRENCE = `a:${DAY1}`;
const REMINDER = `task-reminder:${OCCURRENCE}:r15`;

let db: SQLiteDatabase;
let actions: ResponseActions & {
  complete: jest.Mock<(key: string) => Promise<void>>;
  openTask: jest.Mock<(taskId: string) => void>;
  openToday: jest.Mock<() => void>;
};

function responseTo(identifier: string, actionIdentifier = DEFAULT_ACTION_IDENTIFIER) {
  return {
    notification: notificationFor(identifier),
    actionIdentifier,
  } as Notifications.NotificationResponse;
}

function respond(identifier: string, actionIdentifier = DEFAULT_ACTION_IDENTIFIER) {
  return handleNotificationResponse(responseTo(identifier, actionIdentifier), actions);
}

beforeEach(async () => {
  fake.reset();
  db = nodeDatabase();
  await migrateDatabase(db);
  await cacheProfile(db, { id: ACCOUNT } as Profile);
  actions = {
    db,
    complete: jest.fn((key: string) => completeOccurrence(db, key)),
    openTask: jest.fn(),
    openToday: jest.fn(),
  };
  await addTaskWithOccurrences(db, 'a', [offset(15)], [DAY1]);
  await createReminderReconciler(db, {
    onPermissions: () => undefined,
    onCoverage: () => undefined,
  }).run();
  fake.deliver(REMINDER);
});

describe('tapping a reminder', () => {
  it('opens its task', async () => {
    await respond(REMINDER);

    expect(actions.openTask).toHaveBeenCalledWith('a');
    expect(actions.complete).not.toHaveBeenCalled();
  });

  it('opens Today when the task no longer exists on this device', async () => {
    await db.runAsync("DELETE FROM occurrences WHERE task_id = 'a'");
    await db.runAsync("DELETE FROM tasks WHERE id = 'a'");

    await respond(REMINDER);

    expect(actions.openTask).not.toHaveBeenCalled();
    expect(actions.openToday).toHaveBeenCalledTimes(1);
  });

  it("never opens another account's task", async () => {
    await cacheProfile(db, { id: ACCOUNT + 1 } as Profile);

    await respond(REMINDER, COMPLETE_ACTION);

    expect(actions.openTask).not.toHaveBeenCalled();
    expect(actions.complete).not.toHaveBeenCalled();
    expect(actions.openToday).toHaveBeenCalledTimes(1);
    expect(fake.presented.size).toBe(0);
  });

  it('ignores a notification without valid reminder data', async () => {
    fake.presented.set('foreign', {
      identifier: 'foreign',
      content: { title: 'x', data: { taskId: 'a' } },
      trigger: null,
    });

    await respond('foreign');

    expect(actions.openTask).not.toHaveBeenCalled();
    expect(actions.openToday).not.toHaveBeenCalled();
  });
});

describe('the Complete action', () => {
  it('completes exactly that occurrence through the completion command, once', async () => {
    // The same response handled twice (delivered again after a restart, say).
    const response = responseTo(REMINDER, COMPLETE_ACTION);
    await handleNotificationResponse(response, actions);
    await handleNotificationResponse(response, actions);

    expect(actions.complete).toHaveBeenCalledTimes(1);
    expect(actions.complete).toHaveBeenCalledWith(OCCURRENCE);
    expect(await getOpenOccurrenceKeys(db, [OCCURRENCE])).toEqual(new Set());
    const outbox = await db.getAllAsync<{ type: string }>('SELECT type FROM outbox');
    expect(outbox.map((row) => row.type)).toEqual(['occurrence.complete']);
    expect(fake.presented.size).toBe(0);
    expect(actions.openTask).toHaveBeenCalledWith('a');
  });

  it('leaves an archived task alone', async () => {
    await db.runAsync("UPDATE tasks SET is_active = 0 WHERE id = 'a'");

    await respond(REMINDER, COMPLETE_ACTION);

    expect(actions.complete).not.toHaveBeenCalled();
  });
});

describe('the Snooze action', () => {
  it('replaces the delivered reminder with one in ten minutes', async () => {
    const before = Date.now();

    await respond(REMINDER, SNOOZE_ACTION);

    const snooze = fake.pending.get(`task-snooze:${OCCURRENCE}`);
    const fireAt = (snooze?.trigger as { date: Date }).date.getTime();
    expect(fireAt - before).toBeGreaterThanOrEqual(10 * 60_000);
    expect(fireAt - Date.now()).toBeLessThanOrEqual(10 * 60_000);
    expect(snooze?.content.title).toBe('Task a');
    expect(fake.presented.size).toBe(0);
    expect(actions.complete).not.toHaveBeenCalled();
  });
});

describe('daily notifications', () => {
  it('open Today', async () => {
    fake.presented.set('daily-planning', {
      identifier: 'daily-planning',
      content: { title: 'Plan', data: { kind: 'dailyPlanning', fingerprint: 'x' } },
      trigger: null,
    });

    await respond('daily-planning');

    expect(actions.openToday).toHaveBeenCalledTimes(1);
  });
});
