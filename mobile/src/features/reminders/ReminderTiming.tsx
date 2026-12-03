/**
 * Settings → Notifications: precise timing (Android's "Alarms & reminders" access) and how
 * far the pending task reminders reach. Both show what the OS and the last reconcile
 * report; neither stores anything (docs/architecture.md §4a).
 */
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { MAX_PENDING_NOTIFICATIONS, SCHEDULING_HORIZON_DAYS } from '@/constants/notifications';
import { fontSizes, fontWeights, spacing } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';
import { queryKeys } from '@/features/tasks/queryKeys';
import { assertNever } from '@/lib/assertNever';
import { formatDisplayDate, toIsoDate, toTimeString } from '@/lib/dates';

import { useAlarmPrecision, useReminderCoverage } from './hooks';
import type { AlarmPrecision } from './reminderPlan';
import {
  refreshReminders,
  requestExactAlarmAccess,
  type CoverageReport,
} from './reminderScheduler';

// Android 12 (API 31) introduced the access; earlier versions always use exact alarms.
const EXACT_ALARM_ACCESS_API = 31;

export function hasExactAlarmAccessSetting(): boolean {
  return Platform.OS === 'android' && Number(Platform.Version) >= EXACT_ALARM_ACCESS_API;
}

/** Device-local "Mon, Dec 14 at 09:00". */
function formatMoment(moment: Date): string {
  return `${formatDisplayDate(toIsoDate(moment))} at ${toTimeString(moment)}`;
}

export interface CoverageText {
  summary: string;
  /** Present only when reminders were left out or could not be planned. */
  warning: string | null;
}

/**
 * What Settings says about pending task reminders. The last pending reminder and the
 * guarantee are stated separately: only `completeUntil` promises that nothing earlier
 * is missing.
 */
export function describeCoverage(report: CoverageReport): CoverageText | null {
  if (report.state === 'failed') {
    return {
      summary: 'Reminders could not be updated on this device.',
      warning: 'Some reminders may be missing or out of date. Reopen the app to try again.',
    };
  }
  const { coverage } = report;
  if (coverage === null) return null; // Not delivered here; the permission notice explains.
  const summary =
    coverage.lastFireAt === null
      ? 'No task reminders are scheduled on this device.'
      : `${coverage.pendingCount} task ${coverage.pendingCount === 1 ? 'reminder' : 'reminders'} scheduled; the last one is on ${formatMoment(coverage.lastFireAt)}.`;
  switch (coverage.limitedBy) {
    case 'pending-limit':
      return {
        summary,
        warning: `This device keeps at most ${MAX_PENDING_NOTIFICATIONS} notifications, so reminders after ${formatMoment(coverage.completeUntil)} are not scheduled yet. Opening the app schedules the next ones.`,
      };
    case 'synced-occurrences':
      return {
        summary,
        warning: `Tasks are synced only until about ${formatDisplayDate(toIsoDate(coverage.completeUntil))}. Later reminders are scheduled after the app syncs.`,
      };
    case null:
      return {
        summary: `${summary} Every reminder in the next ${SCHEDULING_HORIZON_DAYS} days is scheduled.`,
        warning: null,
      };
    default:
      return assertNever(coverage.limitedBy, 'coverage limit');
  }
}

const PRECISION_STATUS: Record<AlarmPrecision, string> = {
  exact: 'On. Reminders arrive at the time you set.',
  approximate: 'Off. Android may deliver reminders up to about an hour late.',
};

/**
 * Precise timing is the OS permission itself, not an app switch: expo-notifications uses
 * exact alarms whenever it is granted, so a separate toggle could not change anything.
 */
export function PreciseTimingSetting() {
  const styles = useStyles();
  const queryClient = useQueryClient();
  const precision = useAlarmPrecision().data;
  const [message, setMessage] = useState<string | null>(null);

  if (!hasExactAlarmAccessSetting()) return null;

  const allow = async () => {
    setMessage(null);
    try {
      const result = await requestExactAlarmAccess();
      queryClient.setQueryData(queryKeys.alarmPrecision(), result);
      refreshReminders();
      // Declining is respected: nothing asks again unless the user taps this again.
      if (result === 'approximate') {
        setMessage('Precise timing is still off. Reminders keep arriving at approximate times.');
      }
    } catch (error) {
      console.warn('Could not open the Alarms & reminders setting', error);
      setMessage('Could not open Android settings. Use System notification settings instead.');
    }
  };

  return (
    <View style={styles.group}>
      <Text style={styles.label}>Precise reminder timing</Text>
      <Text style={styles.muted}>
        {precision === undefined ? 'Checking…' : PRECISION_STATUS[precision]}
      </Text>
      {precision === 'approximate' ? (
        <>
          <Text style={styles.muted}>
            To deliver reminders on the minute, Android needs this app to have “Alarms & reminders”
            access. It opens Android settings; you can turn it off there at any time.
          </Text>
          <Button label="Allow precise timing" variant="secondary" onPress={() => void allow()} />
        </>
      ) : null}
      {precision === 'exact' ? (
        <>
          <Text style={styles.muted}>
            To turn it off, open app info and choose “Alarms & reminders”.
          </Text>
          <Button
            label="Open app info"
            variant="secondary"
            onPress={() => void Linking.openSettings()}
          />
        </>
      ) : null}
      {message ? <Text style={styles.muted}>{message}</Text> : null}
    </View>
  );
}

export function ReminderCoverageSummary() {
  const styles = useStyles();
  const report = useReminderCoverage().data;
  const text = report ? describeCoverage(report) : null;
  if (text === null) return null;
  return (
    <View style={styles.group}>
      <Text style={styles.label}>Scheduled reminders</Text>
      <Text style={styles.muted}>{text.summary}</Text>
      {text.warning ? <Text style={styles.notice}>{text.warning}</Text> : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  group: { gap: spacing.xs },
  label: { color: colors.text, fontWeight: fontWeights.semibold },
  muted: { color: colors.textMuted, fontSize: fontSizes.sm },
  notice: { color: colors.warning, fontSize: fontSizes.sm },
}));
