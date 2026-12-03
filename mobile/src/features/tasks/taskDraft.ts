/**
 * Task form model: validation (Zod) and conversion between form values, the editable
 * task fields sent to the API (TaskDraft), and minimal change sets for updates.
 */
import { z } from 'zod';

import {
  FREQUENCIES,
  PRIORITIES,
  type Frequency,
  type IsoDate,
  type Priority,
  type Recurrence,
  type Task,
  type Uuid,
} from '@/api/types';
import {
  DEFAULT_REMINDER_REPEAT_MINUTES,
  TASK_DIFFICULTY_DEFAULT,
  TASK_DIFFICULTY_MAX,
  TASK_DIFFICULTY_MIN,
  MAX_RECURRENCE_INTERVAL,
  REMINDER_REPEAT_INTERVAL_MAX_MINUTES,
  REMINDER_REPEAT_INTERVAL_MIN_MINUTES,
  TASK_TITLE_MAX_LENGTH,
} from '@/constants/tasks';
import { fromIsoDate } from '@/lib/dates';

/** Editable task fields, in API wire format. */
export interface TaskDraft {
  title: string;
  description: string;
  category: Uuid | null;
  priority: Priority;
  difficulty: number;
  due_date: IsoDate | null;
  due_time: string | null;
  recurrence: Recurrence | null;
  reminder_time: string | null;
  reminder_repeat_interval_minutes: number | null;
}

export const taskFormSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required.').max(TASK_TITLE_MAX_LENGTH),
    description: z.string().max(5000),
    category: z.string().nullable(),
    priority: z.literal(PRIORITIES),
    difficulty: z.number().int().min(TASK_DIFFICULTY_MIN).max(TASK_DIFFICULTY_MAX),
    scheduleType: z.enum(['once', 'recurring']),
    dueDate: z.string().nullable(),
    dueTime: z.string().nullable(),
    frequency: z.enum(FREQUENCIES),
    interval: z.number().int().min(1).max(MAX_RECURRENCE_INTERVAL),
    weekdays: z.array(z.number().int().min(0).max(6)),
    monthDay: z.number().int().min(1).max(31).nullable(),
    startDate: z.string(),
    endDate: z.string().nullable(),
    reminderTime: z.string().nullable(),
    /** "Remind again if not completed"; the interval only applies when this is on. */
    repeatReminder: z.boolean(),
    repeatIntervalMinutes: z
      .number()
      .int()
      .min(REMINDER_REPEAT_INTERVAL_MIN_MINUTES)
      .max(REMINDER_REPEAT_INTERVAL_MAX_MINUTES),
  })
  .superRefine((values, context) => {
    // A reminder fires on an occurrence's date; an undated one-time task has none.
    if (values.reminderTime !== null && values.scheduleType === 'once' && !values.dueDate) {
      context.addIssue({
        code: 'custom',
        path: ['reminderTime'],
        message: 'Set a due date to get a reminder.',
      });
    }
    if (values.scheduleType !== 'recurring') return;
    if (values.frequency === 'weekly' && values.weekdays.length === 0) {
      context.addIssue({ code: 'custom', path: ['weekdays'], message: 'Pick at least one day.' });
    }
    if (values.frequency === 'monthly' && values.monthDay === null) {
      context.addIssue({ code: 'custom', path: ['monthDay'], message: 'Pick a day of month.' });
    }
    if (values.endDate !== null && values.endDate < values.startDate) {
      context.addIssue({
        code: 'custom',
        path: ['endDate'],
        message: 'End date must be on or after the start date.',
      });
    }
  });

export type TaskFormValues = z.infer<typeof taskFormSchema>;

export function defaultFormValues(today: IsoDate): TaskFormValues {
  return {
    title: '',
    description: '',
    category: null,
    priority: 2,
    difficulty: TASK_DIFFICULTY_DEFAULT,
    scheduleType: 'once',
    dueDate: null,
    dueTime: null,
    frequency: 'daily',
    interval: 1,
    weekdays: [(fromIsoDate(today).getDay() + 6) % 7],
    monthDay: fromIsoDate(today).getDate(),
    startDate: today,
    endDate: null,
    reminderTime: null,
    repeatReminder: false,
    repeatIntervalMinutes: DEFAULT_REMINDER_REPEAT_MINUTES,
  };
}

export function taskToFormValues(task: Task, today: IsoDate): TaskFormValues {
  const defaults = defaultFormValues(today);
  const recurrence = task.recurrence;
  return {
    ...defaults,
    title: task.title,
    description: task.description,
    category: task.category,
    priority: task.priority,
    difficulty: task.difficulty,
    scheduleType: recurrence ? 'recurring' : 'once',
    dueDate: task.due_date,
    dueTime: task.due_time ? task.due_time.slice(0, 5) : null,
    reminderTime: task.reminder_time ? task.reminder_time.slice(0, 5) : null,
    repeatReminder: task.reminder_repeat_interval_minutes !== null,
    repeatIntervalMinutes: task.reminder_repeat_interval_minutes ?? defaults.repeatIntervalMinutes,
    ...(recurrence && {
      frequency: recurrence.frequency,
      interval: recurrence.interval,
      weekdays: recurrence.weekdays,
      monthDay: recurrence.month_day ?? defaults.monthDay,
      startDate: recurrence.start_date,
      endDate: recurrence.end_date,
    }),
  };
}

export function formValuesToDraft(values: TaskFormValues): TaskDraft {
  const isRecurring = values.scheduleType === 'recurring';
  return {
    title: values.title.trim(),
    description: values.description.trim(),
    category: values.category,
    priority: values.priority,
    difficulty: values.difficulty,
    due_date: isRecurring ? null : values.dueDate,
    due_time: values.dueTime,
    recurrence: isRecurring ? toRecurrence(values) : null,
    reminder_time: values.reminderTime,
    reminder_repeat_interval_minutes:
      values.reminderTime !== null && values.repeatReminder ? values.repeatIntervalMinutes : null,
  };
}

function toRecurrence(values: TaskFormValues): Recurrence {
  const frequency: Frequency = values.frequency;
  return {
    frequency,
    interval: values.interval,
    // The API rejects weekdays/month_day for frequencies that do not use them.
    weekdays: frequency === 'weekly' ? [...values.weekdays].sort((a, b) => a - b) : [],
    month_day: frequency === 'monthly' ? values.monthDay : null,
    start_date: values.startDate,
    end_date: values.endDate,
  };
}

/** Only the fields that differ, so an update sends (and merges) a minimal change set. */
export function changedFields(task: Task, draft: TaskDraft): Partial<TaskDraft> {
  const changes: Partial<TaskDraft> = {};
  for (const key of Object.keys(draft) as (keyof TaskDraft)[]) {
    if (!isSameValue(task[key], draft[key], key)) {
      Object.assign(changes, { [key]: draft[key] });
    }
  }
  return changes;
}

function isSameValue(current: unknown, next: unknown, key: keyof TaskDraft): boolean {
  // The API returns times as HH:MM:SS while the form produces HH:MM.
  const isTime = key === 'due_time' || key === 'reminder_time';
  if (isTime && typeof current === 'string' && typeof next === 'string') {
    return current.slice(0, 5) === next.slice(0, 5);
  }
  return JSON.stringify(current) === JSON.stringify(next);
}
