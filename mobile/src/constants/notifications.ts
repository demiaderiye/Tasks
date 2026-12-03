/**
 * How this device schedules local notifications (docs/architecture.md §4a). Device
 * behavior, not server rules, so these are not generated from the backend.
 */

/**
 * How far ahead reminders are kept pending. Reconciling on every app start, foreground
 * and sync refills the window, so this only bounds how long reminders keep coming while
 * the app is never opened. Within the 30-day synced occurrence window.
 */
export const SCHEDULING_HORIZON_DAYS = 14;

/**
 * At most this many of the app's notifications are pending at once (the soonest first).
 * iOS keeps only 64 per app and Android limits alarms per app, so the budget stays under
 * both; daily notifications and snoozes count against it too.
 */
export const MAX_PENDING_NOTIFICATIONS = 60;

/** "Snooze" on a task reminder shows it again this many minutes later. */
export const SNOOZE_MINUTES = 10;

/**
 * A reminder whose time has passed stays pending this long, in case its alarm is
 * inexact and still on its way (Android delivers those at most an hour late). After
 * that it is cancelled: its alarm was dropped (a force-stop or a revoked exact-alarm
 * access) and it would otherwise hold a place in the budget and count as scheduled.
 */
export const LATE_DELIVERY_GRACE_MINUTES = 60;
