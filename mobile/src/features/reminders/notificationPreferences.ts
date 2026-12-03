/**
 * How this device delivers notifications. Device settings, not account data: task reminder
 * rules sync with each task, but whether this phone shows them, and the daily planning and
 * review notifications, are chosen per device (turning reminders off on one phone must not
 * silence another). Stored like the theme preference (expo-secure-store, readable
 * synchronously, kept across sign-out because it belongs to the device).
 */
import * as SecureStore from 'expo-secure-store';
import { z } from 'zod';

const timeOfDay = z.string().regex(/^\d{2}:\d{2}$/);

const dailyNotificationSchema = z.object({ enabled: z.boolean(), time: timeOfDay });

const preferencesSchema = z.object({
  /** Show task reminders on this device (the rules themselves stay on each task). */
  taskReminders: z.boolean(),
  /** A morning prompt to plan the day; opens Today. */
  dailyPlanning: dailyNotificationSchema,
  /** An evening prompt to review the day; opens Today. */
  dailyReview: dailyNotificationSchema,
});

export type DailyNotificationPreference = z.infer<typeof dailyNotificationSchema>;
export type NotificationPreferences = z.infer<typeof preferencesSchema>;
export type DailyNotificationKind = 'dailyPlanning' | 'dailyReview';

// Daily notifications are opt-in; the times are only suggestions shown when enabling.
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  taskReminders: true,
  dailyPlanning: { enabled: false, time: '08:00' },
  dailyReview: { enabled: false, time: '20:00' },
};

const STORAGE_KEY = 'notifications.preferences';

/** The stored preferences; anything missing or unreadable falls back to the defaults. */
export function loadNotificationPreferences(): NotificationPreferences {
  const raw = SecureStore.getItem(STORAGE_KEY);
  if (raw === null) return DEFAULT_NOTIFICATION_PREFERENCES;
  try {
    const parsed = preferencesSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch {
    // Unparseable JSON is treated like an invalid shape below.
  }
  console.warn('Ignoring unreadable notification preferences; using the defaults.');
  return DEFAULT_NOTIFICATION_PREFERENCES;
}

export function saveNotificationPreferences(preferences: NotificationPreferences): void {
  SecureStore.setItem(STORAGE_KEY, JSON.stringify(preferencesSchema.parse(preferences)));
}
