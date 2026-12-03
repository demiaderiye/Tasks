import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

import {
  MIN_TOUCH_SIZE,
  fontSizes,
  fontWeights,
  opacity,
  radius,
  spacing,
  type ColorToken,
} from '@/constants/theme';
import { useColors } from '@/features/appearance/theme';

type ButtonVariant = 'primary' | 'secondary' | 'danger';

const VARIANT_COLORS: Record<ButtonVariant, { fill: ColorToken; content: ColorToken }> = {
  primary: { fill: 'primary', content: 'primaryText' },
  secondary: { fill: 'chip', content: 'primary' },
  danger: { fill: 'danger', content: 'primaryText' },
};

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  loading?: boolean;
  disabled?: boolean;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
}: ButtonProps) {
  const colors = useColors();
  const { fill, content } = VARIANT_COLORS[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      // An explicit label keeps the button named while the spinner replaces its text. It
      // also lets Android clear "busy" afterwards: React Native only rewrites the content
      // description when it is non-empty, so without a label "busy" would stick.
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: colors[fill] },
        (pressed || inactive) && styles.dimmed,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={colors[content]} />
      ) : (
        <Text style={[styles.label, { color: colors[content] }]}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { fontSize: fontSizes.lg, fontWeight: fontWeights.semibold },
  dimmed: { opacity: opacity.dimmed },
});
