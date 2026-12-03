import DateTimePicker from '@react-native-community/datetimepicker';
import { useState } from 'react';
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
import {
  formatDisplayDate,
  formatTime,
  fromIsoDate,
  timeStringToDate,
  toIsoDate,
  toTimeString,
} from '@/lib/dates';

interface DateTimeFieldProps {
  label: string;
  mode: 'date' | 'time';
  /** YYYY-MM-DD for dates, HH:MM for times. */
  value: string | null;
  onChange: (value: string | null) => void;
  clearable?: boolean;
  placeholder?: string;
  error?: string;
  /** Date mode only: the earliest and latest pickable dates (YYYY-MM-DD). */
  minDate?: string;
  maxDate?: string;
}

export function DateTimeField({
  label,
  mode,
  value,
  onChange,
  clearable = true,
  placeholder = 'Not set',
  error,
  minDate,
  maxDate,
}: DateTimeFieldProps) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const display = value ? (mode === 'date' ? formatDisplayDate(value) : formatTime(value)) : null;
  const pickerValue = value
    ? mode === 'date'
      ? fromIsoDate(value)
      : timeStringToDate(value)
    : new Date();

  return (
    <View style={styles.container}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${display ?? placeholder}`}
          onPress={() => setOpen(true)}
          style={[styles.field, error && styles.fieldError]}
        >
          <Text style={display ? styles.value : styles.placeholder}>{display ?? placeholder}</Text>
        </Pressable>
        {clearable && value ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Clear ${label}`}
            onPress={() => onChange(null)}
            style={styles.clear}
          >
            <Text style={styles.clearText}>Clear</Text>
          </Pressable>
        ) : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {open ? (
        <DateTimePicker
          mode={mode}
          value={pickerValue}
          minimumDate={minDate ? fromIsoDate(minDate) : undefined}
          maximumDate={maxDate ? fromIsoDate(maxDate) : undefined}
          onValueChange={(_event, date) => {
            setOpen(false);
            onChange(mode === 'date' ? toIsoDate(date) : toTimeString(date));
          }}
          onDismiss={() => setOpen(false)}
        />
      ) : null}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  container: { gap: spacing.xs },
  label: { color: colors.text, fontWeight: fontWeights.semibold },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  field: {
    flex: 1,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: borderWidths.thin,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  fieldError: { borderColor: colors.danger },
  value: { color: colors.text, fontSize: fontSizes.lg },
  placeholder: { color: colors.textMuted, fontSize: fontSizes.lg },
  clear: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center', paddingHorizontal: spacing.sm },
  clearText: { color: colors.primary, fontWeight: fontWeights.semibold },
  error: { color: colors.danger, fontSize: fontSizes.sm },
}));
