import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, Text, View } from 'react-native';

import type { Priority } from '@/api/types';
import { PRIORITY_LABELS } from '@/constants/tasks';
import { borderWidths, fontSizes, fontWeights, opacity, radius, spacing } from '@/constants/theme';
import { createThemedStyles, useColors } from '@/features/appearance/theme';

export interface CompletionControl {
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
}

interface TaskCardProps {
  title: string;
  subtitle: string;
  priority: Priority;
  difficulty: number;
  categoryColor?: string | null;
  badge?: { label: string; tone: 'neutral' | 'warning' | 'success' };
  completion?: CompletionControl;
  /** Opens the task; without it the row is not a button (e.g. history rows). */
  onPress?: () => void;
}

/** Presentational task row; callers own data loading and actions. */
export function TaskCard({
  title,
  subtitle,
  priority,
  difficulty,
  categoryColor,
  badge,
  completion,
  onPress,
}: TaskCardProps) {
  const styles = useStyles();
  const colors = useColors();
  // Everything the row shows, in words: the difficulty diamonds and the badge's color
  // mean nothing to a screen reader on their own.
  const description = [
    title,
    subtitle,
    `${PRIORITY_LABELS[priority]} priority`,
    `difficulty ${difficulty}`,
    badge?.label,
  ]
    .filter(Boolean)
    .join(', ');
  const content = (
    <>
      <View style={[styles.categoryStripe, { backgroundColor: categoryColor ?? colors.border }]} />
      {completion ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={`Complete ${title}`}
          accessibilityState={{ checked: completion.checked, disabled: completion.disabled }}
          disabled={completion.disabled}
          hitSlop={12}
          onPress={completion.onToggle}
          style={styles.checkbox}
        >
          <Ionicons
            name={completion.checked ? 'checkmark-circle' : 'ellipse-outline'}
            size={28}
            color={completion.disabled ? colors.border : colors.primary}
          />
        </Pressable>
      ) : null}
      <View style={styles.body}>
        <Text style={[styles.title, completion?.checked && styles.done]} numberOfLines={2}>
          {title}
        </Text>
        <Text style={styles.subtitle} numberOfLines={1}>
          {subtitle}
        </Text>
        <View style={styles.metaRow}>
          <Text style={styles.meta}>{PRIORITY_LABELS[priority]}</Text>
          <Text style={styles.meta}>{'◆'.repeat(difficulty)}</Text>
          {badge ? <Text style={[styles.badge, styles[badge.tone]]}>{badge.label}</Text> : null}
        </View>
      </View>
    </>
  );
  if (!onPress) {
    return (
      <View style={styles.card} accessibilityLabel={description}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={description}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  );
}

const useStyles = createThemedStyles((colors) => ({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: borderWidths.thin,
    borderColor: colors.border,
    overflow: 'hidden',
    minHeight: 72,
  },
  pressed: { opacity: opacity.pressed },
  categoryStripe: { width: 5, alignSelf: 'stretch' },
  checkbox: { paddingLeft: spacing.md },
  body: { flex: 1, padding: spacing.md, gap: spacing.xxs },
  title: { color: colors.text, fontSize: fontSizes.lg, fontWeight: fontWeights.semibold },
  done: { textDecorationLine: 'line-through', color: colors.textMuted },
  subtitle: { color: colors.textMuted, fontSize: fontSizes.sm },
  metaRow: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.xxs, alignItems: 'center' },
  meta: { color: colors.textMuted, fontSize: fontSizes.xs },
  badge: { fontSize: fontSizes.xs, fontWeight: fontWeights.semibold },
  // Badge tones.
  neutral: { color: colors.textMuted },
  warning: { color: colors.warning },
  success: { color: colors.success },
}));
