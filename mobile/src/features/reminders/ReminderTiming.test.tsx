import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
// React Native Testing Library v14: render and fireEvent are async.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Linking, Platform } from 'react-native';

import { PENDING_NOTIFICATION_LIMITS } from '@/constants/notifications';
import { queryKeys } from '@/features/tasks/queryKeys';
import { fake, requestExactAlarmPermissionsAsync } from '@/testing/fakeNotifications';
import { memorySecureStore } from '@/testing/memorySecureStore';

import type { ReminderCoverage } from './reminderPlan';
import type { CoverageReport } from './reminderScheduler';
import { describeCoverage, PreciseTimingSetting, ReminderCoverageSummary } from './ReminderTiming';

jest.mock('expo-notifications', () => jest.requireActual('@/testing/fakeNotifications'));

const NOW = new Date(2026, 10, 12, 10, 0); // device-local, as the text is
const DAY_MS = 24 * 3600_000;
let client: QueryClient;
let openSettings: jest.SpiedFunction<typeof Linking.openSettings>;

async function renderWithClient(element: ReactElement) {
  // No garbage-collection timer, which would keep Jest from exiting.
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  await render(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
}

function onPlatform(os: 'android' | 'ios', version: number) {
  jest.replaceProperty(Platform, 'OS', os);
  // Platform.Version is a getter in React Native's Jest setup.
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version);
}
const onAndroid = (version: number) => onPlatform('android', version);

beforeEach(() => {
  fake.reset();
  memorySecureStore();
  openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  client?.clear();
});

describe('PreciseTimingSetting', () => {
  it('shows the OS status and explains before anything opens Android settings', async () => {
    onAndroid(34);

    await renderWithClient(<PreciseTimingSetting />);

    expect(await screen.findByText(/^Off\. Android may deliver reminders/)).toBeTruthy();
    expect(screen.getByText(/needs this app to have “Alarms & reminders” access/)).toBeTruthy();
    // Nothing is requested on its own (not at startup, not on opening Settings).
    expect(requestExactAlarmPermissionsAsync).not.toHaveBeenCalled();
  });

  it('opens the Alarms & reminders page on a tap and shows the result on return', async () => {
    onAndroid(34);
    await renderWithClient(<PreciseTimingSetting />);

    await fireEvent.press(await screen.findByRole('button', { name: 'Allow precise timing' }));

    expect(requestExactAlarmPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/^On\. Reminders arrive at the time you set\./)).toBeTruthy();
    expect(client.getQueryData(queryKeys.alarmPrecision())).toBe('exact');
  });

  it('respects a refusal: says so, keeps approximate timing, and does not ask again', async () => {
    onAndroid(34);
    fake.exactAlarmsAnswer = false;
    await renderWithClient(<PreciseTimingSetting />);

    await fireEvent.press(await screen.findByRole('button', { name: 'Allow precise timing' }));

    expect(await screen.findByText(/^Precise timing is still off/)).toBeTruthy();
    expect(screen.getByText(/^Off\./)).toBeTruthy();
    expect(requestExactAlarmPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('when on, points to app info to turn it off', async () => {
    onAndroid(34);
    fake.exactAlarms = true;
    await renderWithClient(<PreciseTimingSetting />);

    await fireEvent.press(await screen.findByRole('button', { name: 'Open app info' }));

    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Allow precise timing' })).toBeNull();
  });

  it('follows a change made in system settings once a reconcile publishes it', async () => {
    onAndroid(34);
    fake.exactAlarms = true;
    await renderWithClient(<PreciseTimingSetting />);
    await screen.findByText(/^On\./);

    // What the reconcile after returning to the foreground writes.
    await act(async () => {
      client.setQueryData(queryKeys.alarmPrecision(), 'approximate');
    });

    expect(await screen.findByText(/^Off\./)).toBeTruthy();
  });

  it.each([
    ['ios', 17],
    ['android', 30],
  ] as const)('is not shown on %s %i, where alarms are never approximate', async (os, version) => {
    onPlatform(os, version);

    await renderWithClient(<PreciseTimingSetting />);

    expect(screen.queryByText('Precise reminder timing')).toBeNull();
  });
});

describe('describeCoverage', () => {
  const coverage = (overrides: Partial<ReminderCoverage> = {}): CoverageReport => ({
    state: 'current',
    coverage: {
      pendingCount: 3,
      lastFireAt: new Date(2026, 10, 14, 9, 0),
      limitedBy: null,
      completeUntil: new Date(NOW.getTime() + 14 * DAY_MS),
      pendingLimit: PENDING_NOTIFICATION_LIMITS.ios,
      ...overrides,
    },
  });

  it('states the full horizon only when nothing was left out', () => {
    expect(describeCoverage(coverage())).toEqual({
      summary: expect.stringMatching(
        /^3 task reminders scheduled; the last one is on .+ at 09:00\. Every reminder in the next 14 days is scheduled\.$/,
      ),
      warning: null,
    });
  });

  it.each([
    ['iOS', PENDING_NOTIFICATION_LIMITS.ios],
    ['Android', PENDING_NOTIFICATION_LIMITS.android],
  ])(
    'separates the last pending reminder from the guarantee at the %s limit (%i)',
    (_platform, limit) => {
      const text = describeCoverage(
        coverage({
          pendingCount: limit - 2, // two places taken by the daily notifications
          pendingLimit: limit,
          limitedBy: 'pending-limit',
          completeUntil: new Date(2026, 10, 13, 15, 0),
          lastFireAt: new Date(2026, 10, 13, 15, 0),
        }),
      );

      expect(text?.summary).toMatch(new RegExp(`^${limit - 2} task reminders scheduled`));
      expect(text?.summary).not.toMatch(/Every reminder/);
      expect(text?.warning).toMatch(
        new RegExp(
          `keeps at most ${limit} notifications, so reminders after .+ at 15:00 are not scheduled yet`,
        ),
      );
    },
  );

  it('warns when unsynced occurrences cut coverage short', () => {
    const text = describeCoverage(
      coverage({
        completeUntil: new Date(NOW.getTime() + 3 * DAY_MS),
        limitedBy: 'synced-occurrences',
      }),
    );

    expect(text?.warning).toMatch(/^Tasks are synced only until about /);
  });

  it('reports none scheduled, nothing when not delivered, and a failed update', () => {
    expect(describeCoverage(coverage({ pendingCount: 0, lastFireAt: null }))?.summary).toBe(
      'No task reminders are scheduled on this device. Every reminder in the next 14 days is scheduled.',
    );
    expect(describeCoverage({ state: 'current', coverage: null })).toBeNull();
    expect(describeCoverage({ state: 'failed' })?.warning).toMatch(/Reopen the app/);
  });
});

describe('ReminderCoverageSummary', () => {
  it('shows nothing until the first reconcile, then its report', async () => {
    await renderWithClient(<ReminderCoverageSummary />);
    expect(screen.queryByText('Scheduled reminders')).toBeNull();

    await act(async () => {
      client.setQueryData<CoverageReport>(queryKeys.reminderCoverage(), () => ({
        state: 'current',
        coverage: {
          pendingCount: 1,
          lastFireAt: new Date(Date.now() + 3600_000),
          limitedBy: null,
          completeUntil: new Date(Date.now() + 14 * DAY_MS),
          pendingLimit: PENDING_NOTIFICATION_LIMITS.ios,
        },
      }));
    });

    expect(await screen.findByText('Scheduled reminders')).toBeTruthy();
    expect(screen.getByText(/^1 task reminder scheduled/)).toBeTruthy();
  });
});
