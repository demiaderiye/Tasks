/**
 * How this device schedules local notifications (docs/architecture.md §4a). Device
 * behavior, not server rules, so these are not generated from the backend.
 */
import { Platform } from 'react-native';

/**
 * How far ahead reminders are kept pending. Reconciling on every app start, foreground
 * and sync refills the window, so this only bounds how long reminders keep coming while
 * the app is never opened. Within the 30-day synced occurrence window.
 */
export const SCHEDULING_HORIZON_DAYS = 14;

/**
 * At most this many of the app's notifications are pending at once (the soonest first);
 * daily notifications and snoozes count against it too. iOS keeps only the 64 soonest
 * per app. Android documents no limit, but AlarmManager refuses more than 500 alarms per
 * app (`max_alarms_per_uid`), and each pending notification is one alarm; 200 stays well
 * under it (docs/implementation-progress.md, Phase 3 approval).
 */
export const PENDING_NOTIFICATION_LIMITS: Readonly<Record<'android' | 'ios', number>> = {
  android: 200,
  ios: 60,
};

/** The limit on this device; any other platform gets the smaller one. */
export const MAX_PENDING_NOTIFICATIONS =
  Platform.OS === 'android' ? PENDING_NOTIFICATION_LIMITS.android : PENDING_NOTIFICATION_LIMITS.ios;

/** "Snooze" on a task reminder shows it again this many minutes later. */
export const SNOOZE_MINUTES = 10;

/**
 * A reminder whose time has passed stays pending this long, in case its alarm is
 * inexact and still on its way (Android delivers those at most an hour late). After
 * that it is cancelled: its alarm was dropped (a force-stop or a revoked exact-alarm
 * access) and it would otherwise hold a place in the budget and count as scheduled.
 */
export const LATE_DELIVERY_GRACE_MINUTES = 60;
