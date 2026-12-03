import { skipToken, useQuery } from '@tanstack/react-query';

import { queryKeys } from '@/features/tasks/queryKeys';

import { loadNotificationPreferences } from './notificationPreferences';
import {
  getAlarmPrecision,
  getNotificationPermission,
  type CoverageReport,
  type NotificationPermission,
} from './reminderScheduler';

/**
 * This device's notification permission. Every reminder reconcile (app start, foreground,
 * after each sync) writes the current value into this query, so a permission granted or
 * revoked in system settings shows up when the user comes back to the app.
 */
export function useNotificationPermission() {
  return useQuery({
    queryKey: queryKeys.notificationPermission(),
    queryFn: getNotificationPermission,
    networkMode: 'always',
  });
}

/** Whether this device's alarms are exact; refreshed like the permission above. */
export function useAlarmPrecision() {
  return useQuery({
    queryKey: queryKeys.alarmPrecision(),
    queryFn: getAlarmPrecision,
    networkMode: 'always',
  });
}

/**
 * How far pending task reminders reach, as the last reconcile planned it. Written only by
 * the reconciler (undefined until its first run): the plan is the single source.
 */
export function useReminderCoverage() {
  return useQuery<CoverageReport>({
    queryKey: queryKeys.reminderCoverage(),
    queryFn: skipToken,
  });
}

/**
 * Why reminders saved on a task will not show on this device, or null when they will.
 * Saving never depends on it: the rules belong to the task and sync to other devices.
 */
export function useReminderDeliveryNotice(): string | null {
  const permission = useNotificationPermission().data;
  if (!loadNotificationPreferences().taskReminders) {
    return 'Reminders are saved with the task, but task reminders are turned off on this device (Settings → Notifications).';
  }
  if (permission === undefined || permission === 'granted') return null;
  return deliveryNotices[permission];
}

const deliveryNotices: Record<Exclude<NotificationPermission, 'granted'>, string> = {
  // Asked on save; this shows only until the user answers.
  undetermined: 'This device will ask to allow notifications when you save.',
  denied:
    "Reminders are saved with the task, but this device can't show notifications until you allow them (Settings → Notifications).",
  blocked:
    'Reminders are saved with the task, but notifications are blocked for this app on this device. Allow them in system settings (Settings → Notifications).',
};
