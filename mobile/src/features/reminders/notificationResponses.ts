/**
 * What happens when the user taps a notification or one of its actions. The payload is
 * validated, checked against the signed-in account and the local data, and then routed
 * through the app's usual paths: navigation, and the same completion command and outbox
 * as completing in the app (there is no notification-specific completion).
 */
import * as Notifications from 'expo-notifications';
import type { SQLiteDatabase } from 'expo-sqlite';

import type { Uuid } from '@/api/types';
import { getCachedProfile } from '@/features/settings/profileCache';
import { getOpenOccurrenceKeys, getTask } from '@/features/tasks/taskRepository';

import {
  COMPLETE_ACTION,
  parseNotificationData,
  SNOOZE_ACTION,
  snoozeReminder,
} from './reminderScheduler';

export interface ResponseActions {
  db: SQLiteDatabase;
  /** Completes an occurrence through the app's task actions (SQLite, outbox, sync). */
  complete: (occurrenceKey: string) => Promise<void>;
  openTask: (taskId: Uuid) => void;
  openToday: () => void;
}

export async function handleNotificationResponse(
  response: Notifications.NotificationResponse,
  actions: ResponseActions,
): Promise<void> {
  const { notification, actionIdentifier } = response;
  const data = parseNotificationData(notification.request.content.data);
  if (data === null) {
    // Not ours, or from an older app version: nothing to route to, so just open the app.
    return;
  }
  if (data.kind !== 'task-reminder') {
    actions.openToday();
    return;
  }

  const profile = await getCachedProfile(actions.db);
  if (profile?.id !== data.accountId) {
    // A reminder of an account that signed out: never reveal or change its tasks.
    await Notifications.dismissNotificationAsync(notification.request.identifier);
    actions.openToday();
    return;
  }

  switch (actionIdentifier) {
    case COMPLETE_ACTION: {
      // The exact occurrence the reminder was for, only while still open: completing is
      // idempotent, and an already completed, archived or dropped occurrence is left alone.
      const open = await getOpenOccurrenceKeys(actions.db, [data.occurrenceKey]);
      if (open.has(data.occurrenceKey)) await actions.complete(data.occurrenceKey);
      await Notifications.dismissNotificationAsync(notification.request.identifier);
      await openTaskIfPresent(actions, data.taskId);
      return;
    }
    case SNOOZE_ACTION:
      await snoozeReminder(notification);
      return;
    default:
      // A tap on the notification itself (DEFAULT_ACTION_IDENTIFIER), or an action this
      // version does not define: open the task.
      await openTaskIfPresent(actions, data.taskId);
  }
}

async function openTaskIfPresent(actions: ResponseActions, taskId: Uuid): Promise<void> {
  // A task deleted with its account, or not synced to this device, opens Today instead of
  // an error screen.
  if (await getTask(actions.db, taskId)) actions.openTask(taskId);
  else actions.openToday();
}
