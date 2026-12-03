import Ionicons from '@expo/vector-icons/Ionicons';
import { Text, View } from 'react-native';

import type { WeeklyCompletion } from '@/api/types';
import { ProgressBar } from '@/components/ProgressBar';
import { borderWidths, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';
import { createThemedStyles, useColors } from '@/features/appearance/theme';
import { formatDisplayDate } from '@/lib/dates';

import {
  dayState,
  describeDay,
  describeWeeklyCompletion,
  describeWeeklyCounts,
  weekSlots,
  type DayState,
  type WeekDaySlot,
} from './format';

const BAR_HEIGHT = 32;

interface WeeklyCompletionCardProps {
  summary: WeeklyCompletion;
  /** When the shown copy was fetched, if it is an offline copy. */
  offlineSince?: string | null;
  /** Local changes not yet on the server, so not counted yet. */
  pendingChanges?: number;
}

/**
 * The week's completion rate as the server computed it (not a streak: a missed day lowers
 * the rate a little instead of resetting anything).
 */
export function WeeklyCompletionCard({
  summary,
  offlineSince = null,
  pendingChanges = 0,
}: WeeklyCompletionCardProps) {
  const styles = useStyles();
  const headline = describeWeeklyCompletion(summary);
  const counts = describeWeeklyCounts(summary);
  return (
    <View style={styles.card}>
      <Text style={styles.title}>Week of {formatDisplayDate(summary.week_start)}</Text>
      <Text style={styles.value}>{headline}</Text>
      {summary.completion_percent !== null ? (
        // The server's (rounded-down) percent, so the bar and the text always agree.
        <ProgressBar
          ratio={summary.completion_percent / 100}
          accessibilityLabel="Weekly completion"
        />
      ) : null}
      <Text style={styles.muted}>{counts}</Text>
      <View style={styles.days}>
        {weekSlots(summary).map((slot) => (
          <DayBar key={slot.date} slot={slot} />
        ))}
      </View>
      {offlineSince ? (
        <Text style={styles.muted}>Offline · from {new Date(offlineSince).toLocaleString()}</Text>
      ) : null}
      {pendingChanges > 0 ? (
        <Text style={styles.muted}>Changes waiting to sync are not counted yet.</Text>
      ) : null}
    </View>
  );
}

/** Each state has its own shape, so none of them depends on color alone. */
const TRACK_STYLES = {
  complete: 'track',
  partial: 'track',
  noneDone: 'trackOutlined',
  nothingScheduled: 'trackBlank',
  notCounted: 'trackDashed',
} as const satisfies Record<DayState, string>;

function DayBar({ slot }: { slot: WeekDaySlot }) {
  const styles = useStyles();
  const colors = useColors();
  const state = dayState(slot);
  const ratio = slot.scheduled ? slot.completed / slot.scheduled : 0;
  return (
    <View style={styles.day} accessible accessibilityLabel={describeDay(slot)}>
      <View style={[styles.track, styles[TRACK_STYLES[state]]]}>
        {state === 'complete' || state === 'partial' ? (
          <View style={[styles.fill, { height: `${Math.round(ratio * 100)}%` }]}>
            {state === 'complete' ? (
              <Ionicons name="checkmark" size={fontSizes.sm} color={colors.primaryText} />
            ) : null}
          </View>
        ) : null}
        {state === 'nothingScheduled' ? <View style={styles.dash} /> : null}
      </View>
      <Text style={[styles.dayLabel, state === 'notCounted' && styles.dayLabelMuted]}>
        {slot.label.charAt(0)}
      </Text>
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  card: {
    backgroundColor: colors.surface,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.xs,
  },
  title: { color: colors.textMuted, fontWeight: fontWeights.semibold, fontSize: fontSizes.sm },
  value: { color: colors.text, fontWeight: fontWeights.bold, fontSize: fontSizes.xxl },
  muted: { color: colors.textMuted, fontSize: fontSizes.sm },
  days: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  day: { flex: 1, alignItems: 'center', gap: spacing.xxs },
  track: {
    width: '100%',
    height: BAR_HEIGHT,
    borderRadius: radius.md,
    backgroundColor: colors.chip,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  // Scheduled, none done: an empty container with a solid edge.
  trackOutlined: { borderWidth: borderWidths.thin, borderColor: colors.textMuted },
  // Nothing to do: no container, only a short dash.
  trackBlank: { backgroundColor: 'transparent', justifyContent: 'center', alignItems: 'center' },
  // Later this week: an outline of a day still to come.
  trackDashed: {
    backgroundColor: 'transparent',
    borderWidth: borderWidths.thin,
    borderStyle: 'dashed',
    borderColor: colors.textMuted,
  },
  fill: {
    width: '100%',
    backgroundColor: colors.success,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dash: { width: '40%', height: borderWidths.thick, backgroundColor: colors.textMuted },
  dayLabel: { color: colors.text, fontSize: fontSizes.xs },
  dayLabelMuted: { color: colors.textMuted },
}));
