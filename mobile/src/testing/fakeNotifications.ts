/**
 * A stateful stand-in for expo-notifications, for tests of the scheduler and of
 * notification responses: it keeps the pending and presented notifications in memory and
 * counts native calls. Use with
 * `jest.mock('expo-notifications', () => jest.requireActual('@/testing/fakeNotifications'))`.
 * Test-only.
 */
import { jest } from '@jest/globals';
import type * as Notifications from 'expo-notifications';

type Request = Notifications.NotificationRequestInput & { identifier: string };

export const AndroidImportance = { HIGH: 4, DEFAULT: 3 } as const;
export const PermissionStatus = {
  GRANTED: 'granted',
  UNDETERMINED: 'undetermined',
  DENIED: 'denied',
} as const;
export const SchedulableTriggerInputTypes = { DATE: 'date', DAILY: 'daily' } as const;
export const DEFAULT_ACTION_IDENTIFIER = 'expo.modules.notifications.actions.DEFAULT';

export const fake = {
  pending: new Map<string, Request>(),
  presented: new Map<string, Request>(),
  permission: { granted: true, status: 'granted', canAskAgain: true } as {
    granted: boolean;
    status: string;
    canAskAgain: boolean;
  },
  /** What the system prompt answers. */
  promptAnswer: { granted: true, status: 'granted', canAskAgain: true },
  /** Android's "Alarms & reminders" access (canScheduleExactAlarms). */
  exactAlarms: false,
  /** What the user leaves "Alarms & reminders" set to before returning to the app. */
  exactAlarmsAnswer: true,
  /**
   * The precision of each pending alarm, as expo-notifications picks it: from the access
   * at the moment of scheduling.
   */
  alarmPrecision: new Map<string, 'exact' | 'approximate'>(),
  reset() {
    this.pending.clear();
    this.presented.clear();
    this.alarmPrecision.clear();
    this.permission = { granted: true, status: 'granted', canAskAgain: true };
    this.promptAnswer = { granted: true, status: 'granted', canAskAgain: true };
    this.exactAlarms = false;
    this.exactAlarmsAnswer = true;
    for (const mock of Object.values(calls)) mock.mockClear();
  },
  /** Delivers a pending notification: it moves to the notification shade. */
  deliver(identifier: string) {
    const request = this.pending.get(identifier);
    if (!request) throw new Error(`Nothing pending as ${identifier}`);
    this.pending.delete(identifier);
    this.alarmPrecision.delete(identifier);
    this.presented.set(identifier, request);
  },
  /**
   * Android revoking "Alarms & reminders": exact alarms are cancelled, but the library's
   * store still lists their notifications (and the app process is stopped).
   */
  revokeExactAlarms(): string[] {
    this.exactAlarms = false;
    const lost = [...this.alarmPrecision].filter(([, precision]) => precision === 'exact');
    for (const [identifier] of lost) this.alarmPrecision.delete(identifier);
    return lost.map(([identifier]) => identifier);
  },
  /** A force-stop (before Android 15): every alarm is gone, the store keeps its records. */
  dropAllAlarms() {
    this.alarmPrecision.clear();
  },
  /** Pending notifications that have an OS alarm behind them, by precision. */
  armed(): Record<string, 'exact' | 'approximate'> {
    return Object.fromEntries([...this.alarmPrecision].sort(([a], [b]) => a.localeCompare(b)));
  },
};

const toScheduled = (request: Request) => ({
  identifier: request.identifier,
  content: request.content,
  trigger: request.trigger,
});

export const getPermissionsAsync = jest.fn(async () => fake.permission);
export const requestPermissionsAsync = jest.fn(async () => {
  fake.permission = fake.promptAnswer;
  return fake.permission;
});
export const setNotificationChannelAsync = jest.fn(async () => null);
export const setNotificationCategoryAsync = jest.fn(async () => null);
export const setNotificationHandler = jest.fn();
export const getAllScheduledNotificationsAsync = jest.fn(async () =>
  [...fake.pending.values()].map(toScheduled),
);
export const getExactAlarmPermissionsAsync = jest.fn(async () => ({
  granted: fake.exactAlarms,
  status: fake.exactAlarms ? 'granted' : 'denied',
  canAskAgain: true,
}));
export const requestExactAlarmPermissionsAsync = jest.fn(async () => {
  fake.exactAlarms = fake.exactAlarmsAnswer;
  return getExactAlarmPermissionsAsync();
});
export const scheduleNotificationAsync = jest.fn(
  async (request: Notifications.NotificationRequestInput) => {
    const identifier = request.identifier ?? `generated-${fake.pending.size}`;
    // Like expo-notifications: the same identifier replaces the request and its alarm.
    fake.pending.set(identifier, { ...request, identifier });
    if (request.trigger !== null && 'type' in request.trigger) {
      fake.alarmPrecision.set(identifier, fake.exactAlarms ? 'exact' : 'approximate');
    }
    return identifier;
  },
);
export const cancelScheduledNotificationAsync = jest.fn(async (identifier: string) => {
  fake.pending.delete(identifier);
  fake.alarmPrecision.delete(identifier);
});
export const getPresentedNotificationsAsync = jest.fn(async () =>
  [...fake.presented.values()].map((request) => ({ request: toScheduled(request), date: 0 })),
);
export const dismissNotificationAsync = jest.fn(async (identifier: string) => {
  fake.presented.delete(identifier);
});
export const getLastNotificationResponse = jest.fn(() => null);
export const addNotificationResponseReceivedListener = jest.fn(() => ({ remove: jest.fn() }));

const calls = {
  getPermissionsAsync,
  requestPermissionsAsync,
  getExactAlarmPermissionsAsync,
  requestExactAlarmPermissionsAsync,
  setNotificationChannelAsync,
  setNotificationCategoryAsync,
  getAllScheduledNotificationsAsync,
  scheduleNotificationAsync,
  cancelScheduledNotificationAsync,
  getPresentedNotificationsAsync,
  dismissNotificationAsync,
};

/** A notification as the response listener receives it, for an item in the shade. */
export function notificationFor(identifier: string): Notifications.Notification {
  const request = fake.presented.get(identifier) ?? fake.pending.get(identifier);
  if (!request) throw new Error(`No notification ${identifier}`);
  return { request: toScheduled(request), date: 0 } as unknown as Notifications.Notification;
}
