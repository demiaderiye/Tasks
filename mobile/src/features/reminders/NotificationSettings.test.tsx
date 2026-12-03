import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// React Native Testing Library v14: render and fireEvent are async.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';

import {
  fake,
  requestPermissionsAsync,
  scheduleNotificationAsync,
} from '@/testing/fakeNotifications';
import { memorySecureStore } from '@/testing/memorySecureStore';

import { NotificationSettings } from './NotificationSettings';

jest.mock('expo-notifications', () => jest.requireActual('@/testing/fakeNotifications'));

let store: Map<string, string>;
let openSettings: jest.SpiedFunction<typeof Linking.openSettings>;
let client: QueryClient;

async function renderSettings() {
  // No garbage-collection timer, which would keep Jest from exiting.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <NotificationSettings />
    </QueryClientProvider>,
  );
  await screen.findByText(/^Permission: (?!Checking)/);
}

function savedPreferences(): unknown {
  const value = store.get('notifications.preferences');
  return value === undefined ? undefined : JSON.parse(value);
}

beforeEach(() => {
  fake.reset();
  store = memorySecureStore();
  openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
});

afterEach(() => {
  openSettings.mockRestore();
  client.clear();
});

describe('NotificationSettings', () => {
  it('turns on daily planning at the default time without prompting when allowed', async () => {
    await renderSettings();

    expect(screen.getByText('Permission: Allowed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Allow notifications' })).toBeNull();
    await fireEvent(screen.getByLabelText('Daily planning'), 'valueChange', true);

    expect(savedPreferences()).toMatchObject({
      dailyPlanning: { enabled: true, time: '08:00' },
    });
    expect(screen.getByLabelText('Daily planning time: 08:00')).toBeTruthy();
    expect(requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('asks once when something is turned on and the user was never asked', async () => {
    fake.permission = { granted: false, status: 'undetermined', canAskAgain: true };
    await renderSettings();

    await fireEvent(screen.getByLabelText('Daily review'), 'valueChange', true);

    expect(await screen.findByText('Permission: Allowed')).toBeTruthy();
    expect(requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('shows "Not asked yet" on Android 13+ before the first prompt, then asks', async () => {
    // expo-notifications reports a never-requested permission there as denied.
    fake.permission = { granted: false, status: 'denied', canAskAgain: true };
    await renderSettings();
    const before = screen.queryByText('Permission: Not asked yet');

    await fireEvent(screen.getByLabelText('Daily review'), 'valueChange', true);

    expect(before).toBeTruthy();
    expect(await screen.findByText('Permission: Allowed')).toBeTruthy();
    expect(requestPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('does not prompt again after a refusal when turning something on', async () => {
    fake.permission = { granted: false, status: 'denied', canAskAgain: true };
    store.set('notifications.permissionRequested', '2026-12-01T10:00:00Z');
    await renderSettings();

    await fireEvent(screen.getByLabelText('Daily review'), 'valueChange', true);

    expect(screen.getByText('Permission: Not allowed')).toBeTruthy();
    expect(requestPermissionsAsync).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Allow notifications' })).toBeTruthy();
  });

  it('sends a blocked user to system settings instead of prompting', async () => {
    fake.permission = { granted: false, status: 'denied', canAskAgain: false };
    await renderSettings();

    await fireEvent.press(screen.getByRole('button', { name: 'Open system settings' }));

    expect(screen.getByText('Permission: Blocked in system settings')).toBeTruthy();
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it('keeps task reminders off on this device once turned off', async () => {
    await renderSettings();

    await fireEvent(screen.getByLabelText('Task reminders on this device'), 'valueChange', false);

    expect(savedPreferences()).toMatchObject({ taskReminders: false });
  });

  it('sends a test notification only with permission', async () => {
    fake.permission = { granted: false, status: 'denied', canAskAgain: false };
    await renderSettings();

    await fireEvent.press(screen.getByRole('button', { name: 'Send test notification' }));

    expect(screen.getByText('Allow notifications first.')).toBeTruthy();
    expect(scheduleNotificationAsync).not.toHaveBeenCalled();
  });

  it('sends a test notification', async () => {
    await renderSettings();

    await fireEvent.press(screen.getByRole('button', { name: 'Send test notification' }));

    expect(await screen.findByText('Test notification sent.')).toBeTruthy();
    expect(scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  });
});
