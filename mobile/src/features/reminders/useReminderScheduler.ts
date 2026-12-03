import { useQueryClient } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef } from 'react';

import { useTaskActions } from '@/features/tasks/hooks';
import { queryKeys } from '@/features/tasks/queryKeys';

import { handleNotificationResponse } from './notificationResponses';
import {
  createReminderReconciler,
  releaseActiveReconciler,
  setActiveReconciler,
} from './reminderScheduler';

// A cold start delivers the response through getLastNotificationResponse, and a remount
// (activity restart) would read it again; act on each response once per app process.
let lastHandledResponse: string | null = null;

/**
 * While signed in: keeps the device's notifications in step with SQLite and handles taps
 * on notifications and their actions. Mounted once, next to the sync coordinator; it adds
 * no app-state listener of its own because every sync attempt (app start, foreground,
 * reconnect) ends with a reconcile.
 */
export function useReminderScheduler(): void {
  const db = useSQLiteContext();
  const queryClient = useQueryClient();
  const { complete } = useTaskActions();
  // The response listener lives as long as the database; it reads the current mutation.
  const completeRef = useRef(complete.mutateAsync);
  useEffect(() => {
    completeRef.current = complete.mutateAsync;
  });

  useEffect(() => {
    const reconciler = createReminderReconciler(db, {
      onPermissions: (permission, precision) => {
        queryClient.setQueryData(queryKeys.notificationPermission(), permission);
        queryClient.setQueryData(queryKeys.alarmPrecision(), precision);
      },
      onCoverage: (report) => queryClient.setQueryData(queryKeys.reminderCoverage(), report),
    });
    setActiveReconciler(reconciler);
    void reconciler.run();
    return () => {
      reconciler.dispose();
      releaseActiveReconciler(reconciler);
    };
  }, [db, queryClient]);

  useEffect(() => {
    let mounted = true;
    const respond = (response: Notifications.NotificationResponse) => {
      const key = [
        response.notification.request.identifier,
        response.notification.date,
        response.actionIdentifier,
      ].join('@');
      if (key === lastHandledResponse) return;
      lastHandledResponse = key;
      void handleNotificationResponse(response, {
        db,
        complete: async (occurrenceKey) => {
          await completeRef.current(occurrenceKey);
        },
        openTask: (taskId) => mounted && router.push(`/tasks/${taskId}`),
        openToday: () => mounted && router.navigate('/'),
      }).catch((error: unknown) => {
        console.warn('Could not handle a notification response', error);
      });
    };
    const initial = Notifications.getLastNotificationResponse();
    if (initial) respond(initial);
    const subscription = Notifications.addNotificationResponseReceivedListener(respond);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [db]);
}
