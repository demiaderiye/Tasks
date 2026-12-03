import { zodResolver } from '@hookform/resolvers/zod';
import { useController, useForm, useWatch, type Control } from 'react-hook-form';
import { Switch, Text, View } from 'react-native';

import type { Category } from '@/api/types';
import { Button } from '@/components/Button';
import { ChoiceChips } from '@/components/ChoiceChips';
import { DateTimeField } from '@/components/DateTimeField';
import { FormTextField } from '@/components/FormTextField';
import { TextField } from '@/components/TextField';
import {
  DIFFICULTY_LABELS,
  TASK_DIFFICULTY_MAX,
  TASK_DIFFICULTY_MIN,
  FREQUENCY_LABELS,
  MAX_REMINDER_REPEATS,
  PRIORITY_LABELS,
  REMINDER_REPEAT_OPTIONS,
  WEEKDAY_SHORT_LABELS,
} from '@/constants/tasks';
import { fontSizes, fontWeights, spacing } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';

import { taskFormSchema, type TaskFormValues } from '../taskDraft';

interface TaskFormProps {
  initialValues: TaskFormValues;
  categories: Category[];
  /** Editing an existing task: explain how schedule changes apply. */
  isEditing: boolean;
  submitLabel: string;
  submitting: boolean;
  onSubmit: (values: TaskFormValues) => void;
}

const priorityOptions = ([1, 2, 3, 4] as const).map((value) => ({
  value,
  label: PRIORITY_LABELS[value],
}));
const difficultyOptions = Array.from(
  { length: TASK_DIFFICULTY_MAX - TASK_DIFFICULTY_MIN + 1 },
  (_, index) => TASK_DIFFICULTY_MIN + index,
).map((value) => ({ value, label: `${value} · ${DIFFICULTY_LABELS[value] ?? ''}` }));
const frequencyOptions = (['daily', 'weekly', 'monthly'] as const).map((value) => ({
  value,
  label: FREQUENCY_LABELS[value],
}));
const weekdayOptions = WEEKDAY_SHORT_LABELS.map((label, value) => ({ value, label }));
const repeatOptions = REMINDER_REPEAT_OPTIONS.map((minutes) => ({
  value: minutes,
  label: minutes < 60 ? `${minutes} min` : `${minutes / 60} h`,
}));

export function TaskForm({
  initialValues,
  categories,
  isEditing,
  submitLabel,
  submitting,
  onSubmit,
}: TaskFormProps) {
  const styles = useStyles();
  const { control, handleSubmit } = useForm<TaskFormValues>({
    defaultValues: initialValues,
    resolver: zodResolver(taskFormSchema),
  });
  const scheduleType = useWatch({ control, name: 'scheduleType' });
  const categoryOptions = [
    { value: null, label: 'None' },
    ...categories.map((category) => ({ value: category.id, label: category.name })),
  ];

  return (
    <View style={styles.form}>
      <FormTextField control={control} name="title" label="Title" maxLength={200} />
      <FormTextField
        control={control}
        name="description"
        label="Description"
        multiline
        placeholder="Optional details"
      />
      <SingleChoice control={control} name="category" label="Category" options={categoryOptions} />
      <SingleChoice control={control} name="priority" label="Priority" options={priorityOptions} />
      <SingleChoice
        control={control}
        name="difficulty"
        label="Difficulty (effort)"
        options={difficultyOptions}
      />

      <Text style={styles.section}>Schedule</Text>
      <SingleChoice
        control={control}
        name="scheduleType"
        label="Repeats"
        options={[
          { value: 'once', label: 'One time' },
          { value: 'recurring', label: 'Recurring' },
        ]}
      />
      {isEditing ? (
        <Text style={styles.hint}>
          Schedule changes, including switching between one-time and recurring, apply from today.
          Past completions are kept.
        </Text>
      ) : null}
      {scheduleType === 'once' ? (
        <DateField control={control} name="dueDate" label="Due date" />
      ) : (
        <RecurrenceFields control={control} />
      )}
      <DateField control={control} name="dueTime" label="Due time" mode="time" />

      <Text style={styles.section}>Reminder</Text>
      <ReminderFields control={control} />

      <Button label={submitLabel} loading={submitting} onPress={handleSubmit(onSubmit)} />
    </View>
  );
}

function RecurrenceFields({ control }: { control: Control<TaskFormValues> }) {
  const frequency = useWatch({ control, name: 'frequency' });
  const weekdays = useController({ control, name: 'weekdays' });
  return (
    <>
      <SingleChoice
        control={control}
        name="frequency"
        label="Frequency"
        options={frequencyOptions}
      />
      <IntervalField control={control} unit={INTERVAL_UNITS[frequency]} />
      {frequency === 'weekly' ? (
        <ChoiceChips
          label="On"
          options={weekdayOptions}
          isSelected={(day) => weekdays.field.value.includes(day)}
          onPress={(day) =>
            weekdays.field.onChange(
              weekdays.field.value.includes(day)
                ? weekdays.field.value.filter((selected) => selected !== day)
                : [...weekdays.field.value, day],
            )
          }
          error={weekdays.fieldState.error?.message}
        />
      ) : null}
      {frequency === 'monthly' ? <MonthDayField control={control} /> : null}
      <DateField control={control} name="startDate" label="Starts" clearable={false} />
      <DateField control={control} name="endDate" label="Ends (optional)" />
    </>
  );
}

function ReminderFields({ control }: { control: Control<TaskFormValues> }) {
  const styles = useStyles();
  const reminderTime = useWatch({ control, name: 'reminderTime' });
  const repeat = useController({ control, name: 'repeatReminder' });
  const interval = useController({ control, name: 'repeatIntervalMinutes' });
  return (
    <>
      <DateField control={control} name="reminderTime" label="Remind me at" mode="time" />
      {reminderTime !== null ? (
        <>
          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>Remind again if not completed</Text>
            <Switch
              accessibilityLabel="Remind again if not completed"
              value={repeat.field.value}
              onValueChange={repeat.field.onChange}
            />
          </View>
          {repeat.field.value ? (
            <>
              <ChoiceChips
                label="Repeat every"
                options={repeatOptions}
                isSelected={(minutes) => interval.field.value === minutes}
                onPress={interval.field.onChange}
                error={interval.fieldState.error?.message}
              />
              <Text style={styles.hint}>
                Repeats until you complete it, the day ends, or {MAX_REMINDER_REPEATS} more
                reminders have gone off.
              </Text>
            </>
          ) : null}
        </>
      ) : (
        <Text style={styles.hint}>
          No reminder. Reminders need a due date or a recurring schedule.
        </Text>
      )}
    </>
  );
}

const INTERVAL_UNITS = { daily: 'days', weekly: 'weeks', monthly: 'months' } as const;

function IntervalField({ control, unit }: { control: Control<TaskFormValues>; unit: string }) {
  const { field, fieldState } = useController({ control, name: 'interval' });
  return (
    <TextField
      label={`Repeat every how many ${unit}?`}
      keyboardType="number-pad"
      value={Number.isNaN(field.value) ? '' : String(field.value)}
      // Text input yields strings; the schema validates a number (NaN fails validation).
      onChangeText={(text) => field.onChange(text === '' ? Number.NaN : Number(text))}
      onBlur={field.onBlur}
      error={fieldState.error ? 'Enter a whole number from 1 to 99.' : undefined}
    />
  );
}

function MonthDayField({ control }: { control: Control<TaskFormValues> }) {
  const { field, fieldState } = useController({ control, name: 'monthDay' });
  return (
    <ChoiceChips
      label="Day of month (shorter months use their last day)"
      options={Array.from({ length: 31 }, (_, index) => ({
        value: index + 1,
        label: `${index + 1}`,
      }))}
      isSelected={(day) => field.value === day}
      onPress={field.onChange}
      error={fieldState.error?.message}
    />
  );
}

type ChoiceFieldName = 'category' | 'priority' | 'difficulty' | 'scheduleType' | 'frequency';

function SingleChoice<Value extends string | number | null>({
  control,
  name,
  label,
  options,
  disabled,
}: {
  control: Control<TaskFormValues>;
  name: ChoiceFieldName;
  label: string;
  options: { value: Value; label: string }[];
  disabled?: boolean;
}) {
  const { field, fieldState } = useController({ control, name });
  return (
    <ChoiceChips
      label={label}
      options={options}
      isSelected={(value) => field.value === value}
      onPress={field.onChange}
      error={fieldState.error?.message}
      disabled={disabled}
    />
  );
}

function DateField({
  control,
  name,
  label,
  mode = 'date',
  clearable = true,
}: {
  control: Control<TaskFormValues>;
  name: 'dueDate' | 'dueTime' | 'startDate' | 'endDate' | 'reminderTime';
  label: string;
  mode?: 'date' | 'time';
  clearable?: boolean;
}) {
  const { field, fieldState } = useController({ control, name });
  return (
    <DateTimeField
      label={label}
      mode={mode}
      value={field.value}
      onChange={field.onChange}
      clearable={clearable}
      error={fieldState.error?.message}
    />
  );
}

const useStyles = createThemedStyles((colors) => ({
  form: { gap: spacing.lg },
  section: {
    color: colors.text,
    fontSize: fontSizes.xl,
    fontWeight: fontWeights.bold,
    marginTop: spacing.sm,
  },
  hint: { color: colors.textMuted, fontSize: fontSizes.sm },
  switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  switchLabel: { color: colors.text, fontWeight: fontWeights.semibold, flex: 1 },
}));
