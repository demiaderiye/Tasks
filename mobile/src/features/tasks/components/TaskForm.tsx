import { zodResolver } from '@hookform/resolvers/zod';
import { useController, useForm, useWatch, type Control } from 'react-hook-form';
import { Text, View } from 'react-native';

import { FREQUENCIES, PRIORITIES, type Category } from '@/api/types';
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
  PRIORITY_LABELS,
  WEEKDAY_SHORT_LABELS,
} from '@/constants/tasks';
import { fontSizes, fontWeights, spacing } from '@/constants/theme';
import { createThemedStyles } from '@/features/appearance/theme';
import { useReminderDeliveryNotice } from '@/features/reminders/hooks';
import { RemindersField } from '@/features/reminders/RemindersField';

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

const priorityOptions = PRIORITIES.map((value) => ({
  value,
  label: PRIORITY_LABELS[value],
}));
const difficultyOptions = Array.from(
  { length: TASK_DIFFICULTY_MAX - TASK_DIFFICULTY_MIN + 1 },
  (_, index) => TASK_DIFFICULTY_MIN + index,
).map((value) => ({ value, label: `${value} · ${DIFFICULTY_LABELS[value] ?? ''}` }));
const frequencyOptions = FREQUENCIES.map((value) => ({
  value,
  label: FREQUENCY_LABELS[value],
}));
const weekdayOptions = WEEKDAY_SHORT_LABELS.map((label, value) => ({ value, label }));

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

      <Text style={styles.section}>Reminders</Text>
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
  const { field, fieldState } = useController({ control, name: 'reminders' });
  const [scheduleType, dueDate, dueTime] = useWatch({
    control,
    name: ['scheduleType', 'dueDate', 'dueTime'],
  });
  const deliveryNotice = useReminderDeliveryNotice();
  return (
    <RemindersField
      reminders={field.value}
      onChange={field.onChange}
      isDated={scheduleType === 'recurring' || dueDate !== null}
      hasDueTime={dueTime !== null}
      error={fieldState.error?.message}
      deliveryNotice={deliveryNotice}
    />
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
  name: 'dueDate' | 'dueTime' | 'startDate' | 'endDate';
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
}));
