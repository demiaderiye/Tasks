/**
 * Applies the reminder plan to the OS notification schedule.
 *
 * Reminders are local notifications: they must fire offline, and the server already
 * syncs the per-task settings. After every local task write, every sync, a settings
 * change and app foregrounding, `reconcileReminders` replaces this app's pending
 * reminders with a fresh plan. That keeps completion handling trivial: a completed
 * occurrence is simply absent from the next plan, which cancels its follow-ups.
 */
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';

import { getReminderCandidates } from '@/features/tasks/taskRepository';
import { addDaysToIsoDate, todayInTimeZone } from '@/lib/dates';

import { planReminders, REMINDER_IDENTIFIER_PREFIX } from './reminderPlan';

const CHANNEL_ID = 'task-reminders';
// Occurrences further ahead are picked up by later reconciles (each app open / sync).
const LOOKAHEAD_DAYS = 7;

export interface ReminderContext {
  db: SQLiteDatabase;
  notificationsEnabled: boolean;
  timeZone: string;
}

// Reconciles are serialized so an older plan can never be applied after a newer one.
let queue: Promise<void> = Promise.resolve();

export function reconcileReminders(context: ReminderContext): Promise<void> {
  queue = queue
    .then(() => applyPlan(context))
    .catch((error: unknown) => {
      // Reminders are best effort: a scheduling failure must not break task actions.
      console.warn('Could not update task reminders', error);
    });
  return queue;
}

async function applyPlan({ db, notificationsEnabled, timeZone }: ReminderContext) {
  await cancelPendingReminders();
  if (!notificationsEnabled || !(await Notifications.getPermissionsAsync()).granted) return;

  await ensureChannel();
  const today = todayInTimeZone(timeZone);
  // From yesterday: a task zone behind the user's may still be on the previous date.
  const candidates = await getReminderCandidates(
    db,
    addDaysToIsoDate(today, -1),
    addDaysToIsoDate(today, LOOKAHEAD_DAYS),
  );
  const plan = planReminders(candidates, new Date());

  for (const reminder of plan) {
    await Notifications.scheduleNotificationAsync({
      identifier: reminder.identifier,
      content: {
        title: reminder.title,
        body: reminder.body,
        data: { taskId: reminder.taskId, occurrenceId: reminder.occurrenceId },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: reminder.fireAt,
        channelId: CHANNEL_ID,
      },
    });
  }
}

/** Sign-out: remove pending reminders (task titles must not appear on the lock screen). */
export function clearReminders(): Promise<void> {
  refresher = null;
  queue = queue.then(cancelPendingReminders).catch((error: unknown) => {
    console.warn('Could not clear task reminders', error);
  });
  return queue;
}

/** Cancels only this feature's notifications, leaving any others untouched. */
async function cancelPendingReminders(): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((request) => request.identifier.startsWith(REMINDER_IDENTIFIER_PREFIX))
      .map((request) => Notifications.cancelScheduledNotificationAsync(request.identifier)),
  );
}

/**
 * Asks for notification permission when the user sets a reminder (not at app start).
 * Android 13+ only shows the prompt once a channel exists, so the channel comes first.
 */
export async function requestReminderPermission(): Promise<boolean> {
  await ensureChannel();
  const current = await Notifications.getPermissionsAsync();
  if (current.granted || !current.canAskAgain) return current.granted;
  return (await Notifications.requestPermissionsAsync()).granted;
}

/** Show reminders as banners even while the app is open. Call once at startup. */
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

// Installed by useReminderScheduler while signed in, so task actions and sync can ask
// for a reconcile without knowing the current settings.
let refresher: (() => Promise<void>) | null = null;

export function setReminderRefresher(next: (() => Promise<void>) | null): void {
  refresher = next;
}

/** Rebuild the reminder schedule after local data changed. Safe to call anytime. */
export function refreshReminders(): void {
  void refresher?.();
}

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Task reminders',
    importance: AndroidImportance.HIGH,
  });
}
