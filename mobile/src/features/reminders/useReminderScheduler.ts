import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { useProfile } from '@/features/settings/hooks';

import { reconcileReminders, setReminderRefresher } from './reminderScheduler';

// A cold start delivers the tapping response through getLastNotificationResponse and may
// also replay it through the listener; open the task only once per response.
let lastHandledResponse: string | null = null;

/**
 * Keeps local reminder notifications in step with SQLite while signed in, and opens the
 * task when a reminder is tapped. Uses the cached profile, so it also works offline.
 */
export function useReminderScheduler(): void {
  const db = useSQLiteContext();
  const settings = useProfile().data?.settings;
  const notificationsEnabled = settings?.notifications_enabled;
  const timeZone = settings?.timezone;

  useEffect(() => {
    // Until the profile is known we cannot tell whether reminders are wanted.
    if (notificationsEnabled === undefined || timeZone === undefined) return;
    const context = { db, notificationsEnabled, timeZone };
    const refresh = () => reconcileReminders(context);
    setReminderRefresher(refresh);
    void refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      subscription.remove();
      setReminderRefresher(null);
    };
  }, [db, notificationsEnabled, timeZone]);

  useEffect(() => {
    const open = (response: Notifications.NotificationResponse) => {
      const key = `${response.notification.request.identifier}@${response.notification.date}`;
      if (key === lastHandledResponse) return;
      lastHandledResponse = key;
      const taskId = response.notification.request.content.data?.taskId;
      if (typeof taskId === 'string') router.push(`/tasks/${taskId}`);
    };
    const initial = Notifications.getLastNotificationResponse();
    if (initial) open(initial);
    const subscription = Notifications.addNotificationResponseReceivedListener(open);
    return () => subscription.remove();
  }, []);
}
