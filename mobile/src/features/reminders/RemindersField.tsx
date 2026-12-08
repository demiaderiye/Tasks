import { randomUUID } from 'expo-crypto';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import type { TaskReminder } from '@/api/types';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { ChoiceChips } from '@/components/ChoiceChips';
import { DateTimeField } from '@/components/DateTimeField';
import { TextField } from '@/components/TextField';
import { MAX_REMINDERS_PER_TASK, REMINDER_PRESET_MINUTES_BEFORE } from '@/constants/tasks';
import { MIN_TOUCH_SIZE, fontSizes, fontWeights, radius, spacing } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';

import {
  OFFSET_UNIT_LABELS,
  OFFSET_UNIT_MINUTES,
  OFFSET_UNITS,
  customOffsetMinutes,
  describeReminder,
  formatOffset,
  hasSameAnchor,
  sortReminders,
  type OffsetUnit,
} from './reminderRules';

interface RemindersFieldProps {
  reminders: TaskReminder[];
  onChange: (reminders: TaskReminder[]) => void;
  /** The schedule puts occurrences on dates (recurring, or one-time with a due date). */
  isDated: boolean;
  hasDueTime: boolean;
  error?: string;
  /** Why this device cannot show the reminders right now, if it cannot. */
  deliveryNotice?: string | null;
}

/** The task form's Reminders section: the task's rules, and a sheet to add or edit one. */
export function RemindersField({
  reminders,
  onChange,
  isDated,
  hasDueTime,
  error,
  deliveryNotice,
}: RemindersFieldProps) {
  const styles = useStyles();
  // The rule being edited, 'new' while adding, null with the sheet closed.
  const [editing, setEditing] = useState<TaskReminder | 'new' | null>(null);
  const editingRule = editing === 'new' ? null : editing;

  const save = (rule: TaskReminder) => {
    const others = reminders.filter((reminder) => reminder.id !== rule.id);
    onChange(sortReminders([...others, rule]));
    setEditing(null);
  };

  return (
    <View style={styles.section}>
      <Text style={styles.hint}>{sectionHint(isDated, hasDueTime)}</Text>
      {reminders.map((reminder) => {
        const description = describeReminder(reminder);
        return (
          <View key={reminder.id} style={styles.row}>
            <Text style={styles.description}>{description}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Edit reminder: ${description}`}
              onPress={() => setEditing(reminder)}
              style={styles.rowAction}
            >
              <Text style={styles.action}>Edit</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Remove reminder: ${description}`}
              onPress={() => onChange(reminders.filter((other) => other.id !== reminder.id))}
              style={styles.rowAction}
            >
              <Text style={[styles.action, styles.danger]}>Remove</Text>
            </Pressable>
          </View>
        );
      })}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button
        label="Add reminder"
        variant="secondary"
        disabled={!isDated || reminders.length >= MAX_REMINDERS_PER_TASK}
        onPress={() => setEditing('new')}
      />
      {reminders.length >= MAX_REMINDERS_PER_TASK ? (
        <Text style={styles.hint}>A task can have up to {MAX_REMINDERS_PER_TASK} reminders.</Text>
      ) : null}
      {reminders.length > 0 && deliveryNotice ? (
        <Text style={styles.notice}>{deliveryNotice}</Text>
      ) : null}

      {editing !== null ? (
        <ReminderEditor
          // Remount per rule, so the editor starts from that rule's values.
          key={editingRule?.id ?? 'new'}
          initial={editingRule}
          hasDueTime={hasDueTime}
          others={reminders.filter((reminder) => reminder.id !== editingRule?.id)}
          onSave={save}
          onCancel={() => setEditing(null)}
        />
      ) : null}
    </View>
  );
}

function sectionHint(isDated: boolean, hasDueTime: boolean): string {
  if (!isDated) return 'Reminders need a due date or a recurring schedule.';
  if (!hasDueTime) return 'Without a due time, a reminder goes off at a time you pick on the day.';
  return 'Get a notification before the due time, or at a set time on the day.';
}

type Anchor = 'before' | 'time';
type OffsetChoice = number | 'custom';

const ANCHOR_OPTIONS: { value: Anchor; label: string }[] = [
  { value: 'before', label: 'Before due time' },
  { value: 'time', label: 'At a time of day' },
];

const OFFSET_OPTIONS: { value: OffsetChoice; label: string }[] = [
  ...REMINDER_PRESET_MINUTES_BEFORE.map((minutes) => ({
    value: minutes,
    label: formatOffset(minutes),
  })),
  { value: 'custom', label: 'Custom' },
];

const UNIT_OPTIONS = OFFSET_UNITS.map((unit) => ({ value: unit, label: OFFSET_UNIT_LABELS[unit] }));

// Where a new time-of-day reminder starts; the user picks the real time.
const DEFAULT_REMINDER_TIME = '09:00';

/** The largest unit that expresses `minutes` exactly, for editing a custom offset. */
function customParts(minutes: number): { amount: string; unit: OffsetUnit } {
  const unit =
    [...OFFSET_UNITS]
      .reverse()
      .find((candidate) => minutes % OFFSET_UNIT_MINUTES[candidate] === 0) ?? 'minutes';
  return { amount: String(minutes / OFFSET_UNIT_MINUTES[unit]), unit };
}

interface ReminderEditorProps {
  initial: TaskReminder | null;
  hasDueTime: boolean;
  others: TaskReminder[];
  onSave: (reminder: TaskReminder) => void;
  onCancel: () => void;
}

function ReminderEditor({ initial, hasDueTime, others, onSave, onCancel }: ReminderEditorProps) {
  const styles = useStyles();
  const initialMinutes = initial?.minutes_before ?? null;
  const isPreset =
    initialMinutes !== null &&
    (REMINDER_PRESET_MINUTES_BEFORE as readonly number[]).includes(initialMinutes);
  const [anchor, setAnchor] = useState<Anchor>(
    hasDueTime && (initial?.time_of_day ?? null) === null ? 'before' : 'time',
  );
  const [offset, setOffset] = useState<OffsetChoice>(
    initialMinutes === null ? 15 : isPreset ? initialMinutes : 'custom',
  );
  const initialCustom = initialMinutes !== null && !isPreset ? customParts(initialMinutes) : null;
  const [amount, setAmount] = useState(initialCustom?.amount ?? '');
  const [unit, setUnit] = useState<OffsetUnit>(initialCustom?.unit ?? 'minutes');
  const [time, setTime] = useState(initial?.time_of_day?.slice(0, 5) ?? DEFAULT_REMINDER_TIME);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const id = initial?.id ?? randomUUID();
    let rule: TaskReminder;
    if (anchor === 'time') {
      rule = { id, minutes_before: null, time_of_day: time };
    } else if (offset === 'custom') {
      const custom = customOffsetMinutes(amount, unit);
      if ('error' in custom) {
        setError(custom.error);
        return;
      }
      rule = { id, minutes_before: custom.minutes, time_of_day: null };
    } else {
      rule = { id, minutes_before: offset, time_of_day: null };
    }
    if (others.some((other) => hasSameAnchor(other, rule))) {
      setError('This reminder is already set.');
      return;
    }
    onSave(rule);
  };

  return (
    <BottomSheet
      visible
      title={initial ? 'Edit reminder' : 'Add reminder'}
      onClose={onCancel}
      doneLabel="Save reminder"
      onDone={submit}
    >
      {hasDueTime ? (
        <ChoiceChips
          label="Remind me"
          options={ANCHOR_OPTIONS}
          isSelected={(value) => value === anchor}
          onPress={(value) => {
            setAnchor(value);
            setError(null);
          }}
        />
      ) : null}
      {anchor === 'before' ? (
        <>
          <ChoiceChips
            label="How long before"
            options={OFFSET_OPTIONS}
            isSelected={(value) => value === offset}
            onPress={(value) => {
              setOffset(value);
              setError(null);
            }}
          />
          {offset === 'custom' ? (
            <>
              <TextField
                label="Amount"
                keyboardType="number-pad"
                value={amount}
                onChangeText={(text) => {
                  setAmount(text);
                  setError(null);
                }}
              />
              <ChoiceChips
                label="Unit"
                options={UNIT_OPTIONS}
                isSelected={(value) => value === unit}
                onPress={(value) => {
                  setUnit(value);
                  setError(null);
                }}
              />
            </>
          ) : null}
        </>
      ) : (
        <DateTimeField
          label="Time on the day"
          mode="time"
          value={time}
          clearable={false}
          onChange={(value) => {
            if (value !== null) setTime(value);
            setError(null);
          }}
        />
      )}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button label="Cancel" variant="secondary" onPress={onCancel} />
    </BottomSheet>
  );
}

const useStyles = createThemedStyles((colors) => ({
  section: { gap: spacing.sm },
  hint: { color: colors.textMuted, fontSize: fontSizes.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
  },
  description: { flex: 1, color: colors.text, fontSize: fontSizes.base },
  rowAction: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center', paddingHorizontal: spacing.xs },
  action: { color: colors.primary, fontWeight: fontWeights.semibold },
  danger: { color: colors.danger },
  error: { color: colors.danger },
  notice: { color: colors.warning, fontSize: fontSizes.sm },
}));
