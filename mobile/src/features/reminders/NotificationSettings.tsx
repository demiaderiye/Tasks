import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Linking, Switch, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { DateTimeField } from '@/components/DateTimeField';
import { fontSizes, fontWeights, spacing } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';
import { queryKeys } from '@/features/tasks/queryKeys';

import { useNotificationPermission } from './hooks';
import { PreciseTimingSetting, ReminderCoverageSummary } from './ReminderTiming';
import {
  loadNotificationPreferences,
  saveNotificationPreferences,
  type DailyNotificationKind,
  type NotificationPreferences,
} from './notificationPreferences';
import {
  refreshReminders,
  requestNotificationPermission,
  requestPermissionIfUndetermined,
  sendTestNotification,
  type NotificationPermission,
} from './reminderScheduler';

const PERMISSION_LABELS: Record<NotificationPermission, string> = {
  granted: 'Allowed',
  undetermined: 'Not asked yet',
  denied: 'Not allowed',
  blocked: 'Blocked in system settings',
};

const DAILY_LABELS: Record<DailyNotificationKind, { title: string; hint: string }> = {
  dailyPlanning: { title: 'Daily planning', hint: 'A morning prompt that opens Today.' },
  dailyReview: { title: 'Daily review', hint: 'An evening prompt to check off what you did.' },
};

/**
 * Settings → Notifications. Everything here applies to this device only; the reminders on
 * each task are account data and stay when notifications are off here.
 */
export function NotificationSettings() {
  const styles = useStyles();
  const queryClient = useQueryClient();
  const permission = useNotificationPermission().data;
  const [preferences, setPreferences] = useState(loadNotificationPreferences);
  const [message, setMessage] = useState<string | null>(null);

  const publishPermission = (next: NotificationPermission) =>
    queryClient.setQueryData(queryKeys.notificationPermission(), next);

  const update = (next: NotificationPreferences) => {
    saveNotificationPreferences(next);
    setPreferences(next);
    refreshReminders();
  };

  /** Turning something on is the moment to ask, once; a refusal is respected. */
  const enable = (next: NotificationPreferences) => {
    update(next);
    requestPermissionIfUndetermined()
      .then((result) => {
        publishPermission(result);
        refreshReminders();
      })
      .catch((error: unknown) => console.warn('Could not ask for notification permission', error));
  };

  const allow = async () => {
    if (permission === 'blocked') {
      await Linking.openSettings();
      return;
    }
    const result = await requestNotificationPermission();
    publishPermission(result);
    refreshReminders();
    // Android stops showing the prompt after repeated refusals; system settings remain.
    if (result === 'blocked') await Linking.openSettings();
  };

  const test = async () => {
    if (permission !== 'granted') {
      setMessage('Allow notifications first.');
      return;
    }
    try {
      await sendTestNotification();
      setMessage('Test notification sent.');
    } catch (error) {
      console.warn('Could not send a test notification', error);
      setMessage('Could not send a test notification.');
    }
  };

  const setDaily = (kind: DailyNotificationKind, enabled: boolean, time: string) => {
    const next = { ...preferences, [kind]: { enabled, time } };
    if (enabled && !preferences[kind].enabled) enable(next);
    else update(next);
  };

  return (
    <View style={styles.container}>
      <Text style={styles.muted}>
        These settings only affect this device. Reminders you set on a task are saved with it and
        sync to your other devices.
      </Text>
      <Text style={styles.label}>
        Permission: {permission ? PERMISSION_LABELS[permission] : 'Checking…'}
      </Text>
      {permission !== undefined && permission !== 'granted' ? (
        <>
          <Text style={styles.notice}>
            Without permission, reminders are kept but this device can’t show them.
          </Text>
          <Button
            label={permission === 'blocked' ? 'Open system settings' : 'Allow notifications'}
            variant="secondary"
            onPress={() => void allow()}
          />
        </>
      ) : null}

      <View style={styles.row}>
        <Text style={styles.label}>Task reminders on this device</Text>
        <Switch
          accessibilityLabel="Task reminders on this device"
          value={preferences.taskReminders}
          onValueChange={(taskReminders) =>
            taskReminders
              ? enable({ ...preferences, taskReminders })
              : update({ ...preferences, taskReminders })
          }
        />
      </View>
      <ReminderCoverageSummary />
      <PreciseTimingSetting />

      {(Object.keys(DAILY_LABELS) as DailyNotificationKind[]).map((kind) => {
        const { title, hint } = DAILY_LABELS[kind];
        const daily = preferences[kind];
        return (
          <View key={kind} style={styles.group}>
            <View style={styles.row}>
              <Text style={styles.label}>{title}</Text>
              <Switch
                accessibilityLabel={title}
                value={daily.enabled}
                onValueChange={(enabled) => setDaily(kind, enabled, daily.time)}
              />
            </View>
            <Text style={styles.muted}>{hint}</Text>
            {daily.enabled ? (
              <DateTimeField
                label={`${title} time`}
                mode="time"
                value={daily.time}
                clearable={false}
                onChange={(time) => {
                  if (time !== null) setDaily(kind, true, time);
                }}
              />
            ) : null}
          </View>
        );
      })}

      <Button
        label="System notification settings"
        variant="secondary"
        onPress={() => void Linking.openSettings()}
      />
      <Button label="Send test notification" variant="secondary" onPress={() => void test()} />
      {message ? <Text style={styles.muted}>{message}</Text> : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { gap: spacing.md },
  group: { gap: spacing.xs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  label: { color: colors.text, fontWeight: fontWeights.semibold, flexShrink: 1 },
  muted: { color: colors.textMuted, fontSize: fontSizes.sm },
  notice: { color: colors.warning, fontSize: fontSizes.sm },
}));
