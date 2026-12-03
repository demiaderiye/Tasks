import { Pressable, Text, View } from 'react-native';

import {
  MIN_TOUCH_SIZE,
  borderWidths,
  fontSizes,
  fontWeights,
  radius,
  spacing,
} from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';

import { useSyncStore } from './syncStore';

/** Offline / pending-changes state plus notices about conflicts and rejected changes. */
export function SyncStatusBanner() {
  const styles = useStyles();
  const { isOffline, pendingCount, notices, dismissNotices } = useSyncStore();

  if (!isOffline && pendingCount === 0 && notices.length === 0) return null;

  return (
    <View style={styles.container} accessibilityLiveRegion="polite">
      {isOffline ? (
        <Text style={styles.text}>
          Offline.{' '}
          {pendingCount > 0 ? `${pendingCount} change(s) will sync when you reconnect.` : ''}
        </Text>
      ) : pendingCount > 0 ? (
        <Text style={styles.text}>Syncing {pendingCount} change(s)…</Text>
      ) : null}
      {notices.map((notice, index) => (
        <Text key={`${index}-${notice.message}`} style={[styles.text, styles.notice]}>
          {notice.message}
        </Text>
      ))}
      {notices.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss sync notices"
          onPress={dismissNotices}
          style={styles.dismissButton}
        >
          <Text style={styles.dismiss}>Dismiss</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warningBorder,
    borderWidth: borderWidths.thin,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  text: { color: colors.text, fontSize: fontSizes.sm },
  notice: { color: colors.warning },
  dismissButton: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center', alignSelf: 'flex-start' },
  dismiss: { color: colors.primary, fontWeight: fontWeights.semibold },
}));
