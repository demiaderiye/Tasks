import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, spacing } from '@/constants/theme';

import { useSyncStore } from './syncStore';

/** Offline / pending-changes state plus notices about conflicts and rejected changes. */
export function SyncStatusBanner() {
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
        <Pressable accessibilityRole="button" onPress={dismissNotices}>
          <Text style={styles.dismiss}>Dismiss</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.warningSurface,
    borderColor: colors.warningBorder,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  text: { color: colors.text, fontSize: 13 },
  notice: { color: colors.warning },
  dismiss: { color: colors.primary, fontWeight: '600', marginTop: spacing.xs },
});
