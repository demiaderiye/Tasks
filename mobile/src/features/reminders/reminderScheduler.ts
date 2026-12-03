/**
 * Applies the notification plan (reminderPlan.ts) to the OS schedule.
 *
 * Notifications are native scheduled local notifications: they fire offline and without
 * the app running, and Android re-arms them after a reboot (expo-notifications declares
 * RECEIVE_BOOT_COMPLETED). Delivery uses inexact alarms: the app does not ask for the
 * exact-alarm permission (Android 14 denies it by default), so Android may deliver a
 * reminder up to 75% of its lead time late, at most an hour (docs/architecture.md §4a).
 *
 * Reconciling compares the plan with what is pending and only schedules, replaces or
 * cancels the differences. It runs through one coalescing runner per mounted scheduler
 * (useReminderScheduler), triggered after local task writes, after every sync attempt
 * (which also covers app start and foregrounding), and after preference changes.
 */
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';

import { SNOOZE_MINUTES } from '@/constants/notifications';
import { getCachedProfile } from '@/features/settings/profileCache';
import { getOpenOccurrenceKeys, getReminderCandidates } from '@/features/tasks/taskRepository';
import { deviceTimeZone } from '@/lib/dates';
import { createSerialRunner, type SerialRunner } from '@/lib/serialRunner';

import { loadNotificationPreferences } from './notificationPreferences';
import {
  candidateDateRange,
  isOwnNotification,
  planNotificationChanges,
  snoozeIdentifier,
  type NotificationChannel,
  type NotificationData,
  type PendingNotification,
  type PlannedNotification,
} from './reminderPlan';

const CHANNELS: Record<
  NotificationChannel,
  { name: string; description: string; importance: AndroidImportance }
> = {
  // The ID is unchanged from the first reminder version, so users keep their channel
  // settings (sound, Do Not Disturb overrides) across the update.
  'task-reminders': {
    name: 'Task reminders',
    description: 'Reminders you set on your tasks.',
    importance: AndroidImportance.HIGH,
  },
  'daily-planning': {
    name: 'Daily planning',
    description: 'A morning prompt to plan your day.',
    importance: AndroidImportance.DEFAULT,
  },
  'daily-review': {
    name: 'Daily review',
    description: 'An evening prompt to review your day.',
    importance: AndroidImportance.DEFAULT,
  },
};

export const TASK_REMINDER_CATEGORY = 'task-reminder';
export const COMPLETE_ACTION = 'complete';
export const SNOOZE_ACTION = 'snooze';

// ------------------------------------------------------------------ permission

/**
 * - undetermined: never asked, so asking shows the system prompt.
 * - denied: refused, but the system would still show the prompt.
 * - blocked: the system will not show the prompt again; only system settings can allow.
 */
export type NotificationPermission = 'granted' | 'undetermined' | 'denied' | 'blocked';

// Set when this app first shows the system prompt; a device fact, kept across sign-out.
const PERMISSION_REQUESTED_KEY = 'notifications.permissionRequested';

function toPermission(
  response: Notifications.NotificationPermissionsStatus,
): NotificationPermission {
  if (response.granted) return 'granted';
  if (response.status === Notifications.PermissionStatus.UNDETERMINED) return 'undetermined';
  if (!response.canAskAgain) return 'blocked';
  // Android 13+ reports a permission it was never asked for as denied (notifications are
  // off until granted), the same as one refusal. Only remembering whether this app asked
  // tells them apart (found on the emulator; iOS reports undetermined itself).
  return SecureStore.getItem(PERMISSION_REQUESTED_KEY) === null ? 'undetermined' : 'denied';
}

export async function getNotificationPermission(): Promise<NotificationPermission> {
  return toPermission(await Notifications.getPermissionsAsync());
}

/** Shows the system prompt unless the system would refuse to. For explicit user actions. */
export async function requestNotificationPermission(): Promise<NotificationPermission> {
  // Android 13+ only shows the prompt once a channel exists.
  await ensureNotificationSetup();
  const current = await getNotificationPermission();
  if (current === 'granted' || current === 'blocked') return current;
  SecureStore.setItem(PERMISSION_REQUESTED_KEY, new Date().toISOString());
  return toPermission(await Notifications.requestPermissionsAsync());
}

/**
 * Asks only if the user was never asked: called when a first reminder is saved, so a user
 * who refused is not prompted again on every save (Settings offers the way back).
 */
export async function requestPermissionIfUndetermined(): Promise<NotificationPermission> {
  const current = await getNotificationPermission();
  return current === 'undetermined' ? requestNotificationPermission() : current;
}

// ------------------------------------------------------------------ native setup

let setup: Promise<void> | null = null;

/** Channels and the reminder actions; idempotent, done once per app process. */
export function ensureNotificationSetup(): Promise<void> {
  setup ??= (async () => {
    if (Platform.OS === 'android') {
      for (const [id, channel] of Object.entries(CHANNELS)) {
        await Notifications.setNotificationChannelAsync(id, channel);
      }
    }
    // Both actions bring the app forward: with the app's process killed, a background
    // action never reaches JavaScript, and handling it would need a second database
    // connection outside the app's SQLite lifecycle. Foregrounded, they run through the
    // same completion command and outbox as a tap in the app.
    await Notifications.setNotificationCategoryAsync(TASK_REMINDER_CATEGORY, [
      {
        identifier: COMPLETE_ACTION,
        buttonTitle: 'Complete',
        options: { opensAppToForeground: true },
      },
      {
        identifier: SNOOZE_ACTION,
        buttonTitle: `Snooze ${SNOOZE_MINUTES} min`,
        options: { opensAppToForeground: true },
      },
    ]);
  })().catch((error: unknown) => {
    setup = null; // retried by the next caller
    throw error;
  });
  return setup;
}

/** Show notifications as banners even while the app is open. Call once at startup. */
export function configureNotificationPresentation(): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

// ------------------------------------------------------------------ data

const DAILY_KINDS = ['dailyPlanning', 'dailyReview'] as const;

/** Notification data written by this version, validated (data is untrusted input). */
export function parseNotificationData(raw: unknown): NotificationData | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const data = raw as Record<string, unknown>;
  if (typeof data.fingerprint !== 'string') return null;
  if (data.kind === 'task-reminder') {
    const { accountId, taskId, occurrenceKey, fireAt } = data;
    if (
      typeof accountId !== 'number' ||
      typeof taskId !== 'string' ||
      typeof occurrenceKey !== 'string' ||
      typeof fireAt !== 'string' ||
      // The key always names its task; anything else was not written by this app.
      !occurrenceKey.startsWith(`${taskId}:`)
    ) {
      return null;
    }
    return {
      kind: 'task-reminder',
      accountId,
      taskId,
      occurrenceKey,
      fireAt,
      fingerprint: data.fingerprint,
    };
  }
  const daily = DAILY_KINDS.find((kind) => kind === data.kind);
  return daily ? { kind: daily, fingerprint: data.fingerprint } : null;
}

function toRequest(planned: PlannedNotification): Notifications.NotificationRequestInput {
  const trigger: Notifications.NotificationTriggerInput =
    planned.trigger.type === 'date'
      ? {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: planned.trigger.at,
          channelId: planned.channel,
        }
      : {
          type: Notifications.SchedulableTriggerInputTypes.DAILY,
          hour: planned.trigger.hour,
          minute: planned.trigger.minute,
          channelId: planned.channel,
        };
  return {
    identifier: planned.identifier,
    content: {
      title: planned.title,
      body: planned.body,
      data: planned.data,
      ...(planned.data.kind === 'task-reminder' && { categoryIdentifier: TASK_REMINDER_CATEGORY }),
    },
    trigger,
  };
}

// ------------------------------------------------------------------ reconciling

async function reconcileOnce(
  db: SQLiteDatabase,
  isDisposed: () => boolean,
  onPermission: (permission: NotificationPermission) => void,
): Promise<void> {
  const permission = await getNotificationPermission();
  onPermission(permission);
  const preferences = loadNotificationPreferences();
  const now = new Date();
  const zone = deviceTimeZone();
  const profile = await getCachedProfile(db);
  const tasksWanted = permission === 'granted' && preferences.taskReminders && profile !== null;
  const range = candidateDateRange(now, zone);
  const candidates = tasksWanted ? await getReminderCandidates(db, range.from, range.to) : [];
  const pending: PendingNotification[] = (await Notifications.getAllScheduledNotificationsAsync())
    .filter((request) => isOwnNotification(request.identifier))
    .map((request) => ({
      identifier: request.identifier,
      data: parseNotificationData(request.content.data),
    }));
  if (isDisposed()) return;

  const changes = planNotificationChanges({
    candidates,
    pending,
    now,
    accountId: profile?.id ?? null,
    preferences,
    permissionGranted: permission === 'granted',
    deviceTimeZone: zone,
  });
  if (changes.schedule.length > 0) await ensureNotificationSetup();
  for (const identifier of changes.cancel) {
    if (isDisposed()) return;
    await Notifications.cancelScheduledNotificationAsync(identifier);
  }
  for (const planned of changes.schedule) {
    if (isDisposed()) return;
    await Notifications.scheduleNotificationAsync(toRequest(planned));
  }
  if (profile !== null) await dismissClosedReminders(db, profile.id, isDisposed);
}

/**
 * Removes delivered reminders from the notification shade once their occurrence is done,
 * archived or gone (e.g. completed in the app or on another device), or belongs to
 * another account. Reminders for occurrences still open stay until acted on.
 */
async function dismissClosedReminders(
  db: SQLiteDatabase,
  accountId: number,
  isDisposed: () => boolean,
): Promise<void> {
  const shown = (await Notifications.getPresentedNotificationsAsync()).flatMap((notification) => {
    const data = parseNotificationData(notification.request.content.data);
    return data?.kind === 'task-reminder' ? [{ id: notification.request.identifier, data }] : [];
  });
  if (shown.length === 0 || isDisposed()) return;
  const open = await getOpenOccurrenceKeys(
    db,
    shown.map(({ data }) => data.occurrenceKey),
  );
  for (const { id, data } of shown) {
    if (isDisposed()) return;
    if (data.accountId !== accountId || !open.has(data.occurrenceKey)) {
      await Notifications.dismissNotificationAsync(id);
    }
  }
}

/**
 * One reconciler per mounted scheduler, bound to that mount's database. Disposing it on
 * unmount stops a run in flight before its next database read or native call: Android
 * activity restarts close the database under it (the Phase 2.1 lifecycle fix applies here
 * too), and the remounted scheduler reconciles again.
 */
export function createReminderReconciler(
  db: SQLiteDatabase,
  onPermission: (permission: NotificationPermission) => void,
): SerialRunner {
  const runner: SerialRunner = createSerialRunner(async () => {
    try {
      await reconcileOnce(db, () => runner.isDisposed, onPermission);
    } catch (error) {
      // Once disposed, a failure is the closed database of an unmounted tree: expected,
      // and the remounted reconciler covers it. Otherwise reminders are best effort: a
      // scheduling failure must never break task actions, so it is logged, not thrown.
      if (!runner.isDisposed) console.warn('Could not update notifications', error);
    }
  });
  return runner;
}

// The mounted scheduler's reconciler, so task actions, sync and settings can ask for a
// reconcile without holding the database.
let active: SerialRunner | null = null;

export function setActiveReconciler(reconciler: SerialRunner | null): void {
  active = reconciler;
}

/** The active reconciler, if `reconciler` is still it (a remount may have replaced it). */
export function releaseActiveReconciler(reconciler: SerialRunner): void {
  if (active === reconciler) active = null;
}

/** Bring pending notifications in line with local data. Safe to call anytime. */
export function refreshReminders(): void {
  void active?.run();
}

/**
 * Sign-out (or an expired session): cancel every notification of this app and clear the
 * shade, so the next account never sees this one's task titles. Waits for a reconcile in
 * flight first, so it cannot schedule anything after the clear.
 */
export async function clearNotifications(): Promise<void> {
  const reconciler = active;
  active = null;
  reconciler?.dispose();
  await reconciler?.settled();
  try {
    const pending = await Notifications.getAllScheduledNotificationsAsync();
    for (const request of pending.filter((r) => isOwnNotification(r.identifier))) {
      await Notifications.cancelScheduledNotificationAsync(request.identifier);
    }
    const shown = await Notifications.getPresentedNotificationsAsync();
    for (const notification of shown.filter((n) => isOwnNotification(n.request.identifier))) {
      await Notifications.dismissNotificationAsync(notification.request.identifier);
    }
  } catch (error) {
    // Signing out must still complete; a notification may outlive it at worst.
    console.warn('Could not clear notifications on sign-out', error);
  }
}

/**
 * Shows a task reminder again SNOOZE_MINUTES from now. One snooze per occurrence (a fixed
 * identifier), so snoozing again replaces it; the schedule, rules and streaks are not
 * touched, and reconciling cancels it once the occurrence is completed or archived.
 */
export async function snoozeReminder(notification: Notifications.Notification): Promise<void> {
  const data = parseNotificationData(notification.request.content.data);
  if (data?.kind !== 'task-reminder') return;
  const fireAt = new Date(Date.now() + SNOOZE_MINUTES * 60_000);
  const snoozed: PlannedNotification = {
    identifier: snoozeIdentifier(data.occurrenceKey),
    channel: 'task-reminders',
    title: notification.request.content.title ?? '',
    body: notification.request.content.body ?? '',
    data: { ...data, fireAt: fireAt.toISOString(), fingerprint: `snooze|${fireAt.toISOString()}` },
    trigger: { type: 'date', at: fireAt },
  };
  await ensureNotificationSetup();
  await Notifications.scheduleNotificationAsync(toRequest(snoozed));
  await Notifications.dismissNotificationAsync(notification.request.identifier);
}

/** Settings troubleshooting: an immediate notification on the task reminder channel. */
export async function sendTestNotification(): Promise<void> {
  await ensureNotificationSetup();
  await Notifications.scheduleNotificationAsync({
    content: { title: 'Test notification', body: 'Notifications work on this device.' },
    trigger: Platform.OS === 'android' ? { channelId: 'task-reminders' } : null,
  });
}
