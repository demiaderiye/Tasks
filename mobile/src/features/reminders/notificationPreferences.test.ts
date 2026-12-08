import { afterEach, describe, expect, it, jest } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';

import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  loadNotificationPreferences,
  saveNotificationPreferences,
} from './notificationPreferences';

const getItem = jest.mocked(SecureStore.getItem);
const setItem = jest.mocked(SecureStore.setItem);

afterEach(() => {
  getItem.mockReset();
  getItem.mockReturnValue(null);
  setItem.mockClear();
});

describe('notification preferences', () => {
  it('defaults to task reminders on and both daily notifications off', () => {
    expect(loadNotificationPreferences()).toEqual({
      taskReminders: true,
      dailyPlanning: { enabled: false, time: '08:00' },
      dailyReview: { enabled: false, time: '20:00' },
    });
  });

  it('round-trips what was saved', () => {
    const preferences = {
      taskReminders: false,
      dailyPlanning: { enabled: true, time: '07:15' },
      dailyReview: { enabled: false, time: '21:00' },
    };

    saveNotificationPreferences(preferences);
    getItem.mockReturnValue(setItem.mock.calls[0]?.[1] ?? null);

    expect(loadNotificationPreferences()).toEqual(preferences);
  });

  it.each(['not json', '{"taskReminders":"yes"}', '{}'])(
    'falls back to the defaults for %j',
    (stored) => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      getItem.mockReturnValue(stored);

      expect(loadNotificationPreferences()).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    },
  );

  it('refuses to save an invalid time', () => {
    expect(() =>
      saveNotificationPreferences({
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        dailyReview: { enabled: true, time: '8pm' },
      }),
    ).toThrow();
    expect(setItem).not.toHaveBeenCalled();
  });
});
