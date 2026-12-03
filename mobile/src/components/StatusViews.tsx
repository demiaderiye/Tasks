import { ActivityIndicator, Text, View } from 'react-native';

import { userFacingMessage } from '@/api/errors';
import { fontSizes, fontWeights, spacing } from '@/constants/theme';
import { createThemedStyles, useColors } from '@/features/appearance/theme';

import { Button } from './Button';

export function LoadingState({ label = 'Loading…' }: { label?: string }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.centered} accessibilityLabel={label}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

export function EmptyState({ title, message }: { title: string; message?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.centered}>
      <Text style={styles.title}>{title}</Text>
      {message ? <Text style={styles.message}>{message}</Text> : null}
    </View>
  );
}

export function ErrorMessage({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const styles = useStyles();
  return (
    <View style={styles.centered} accessibilityRole="alert">
      <Text style={styles.errorText}>{userFacingMessage(error)}</Text>
      {onRetry ? <Button label="Try again" variant="secondary" onPress={onRetry} /> : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
    gap: spacing.sm,
  },
  title: {
    color: colors.text,
    fontSize: fontSizes.xl,
    fontWeight: fontWeights.semibold,
    textAlign: 'center',
  },
  message: { color: colors.textMuted, textAlign: 'center' },
  errorText: { color: colors.danger, textAlign: 'center' },
}));
