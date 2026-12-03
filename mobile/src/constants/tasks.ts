import type { Frequency, Priority } from '@/api/types';

// Limits come from the backend (generated, see api/generatedDefinitions.ts); the backend
// enforces them and the app uses them for form validation and pickers only. Labels and
// picker options below are presentation and live only here.
export {
  MAX_RECURRENCE_INTERVAL,
  MAX_REMINDERS_PER_TASK,
  OCCURRENCE_WINDOW_DAYS,
  REMINDER_MAX_MINUTES_BEFORE,
  REMINDER_PRESET_MINUTES_BEFORE,
  TASK_DIFFICULTY_DEFAULT,
  TASK_DIFFICULTY_MAX,
  TASK_DIFFICULTY_MIN,
  TASK_TITLE_MAX_LENGTH,
  UPCOMING_DEFAULT_DAYS,
} from '@/api/generatedDefinitions';

export const PRIORITY_LABELS: Record<Priority, string> = {
  1: 'Low',
  2: 'Medium',
  3: 'High',
  4: 'Urgent',
};

export const DIFFICULTY_LABELS: Record<number, string> = {
  1: 'Trivial',
  2: 'Easy',
  3: 'Moderate',
  4: 'Hard',
  5: 'Epic',
};

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
};

/** Monday-first, matching the API's weekday numbering (Monday=0). */
export const WEEKDAY_SHORT_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
