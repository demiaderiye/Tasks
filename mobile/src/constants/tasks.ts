import type { Frequency, Priority } from '@/api/types';

// Mirrors backend/apps/tasks/config.py. The backend enforces these; the app uses them for
// form validation and pickers only.
export const DIFFICULTY_MIN = 1;
export const DIFFICULTY_MAX = 5;
export const DIFFICULTY_DEFAULT = 2;
export const MAX_RECURRENCE_INTERVAL = 99;
export const TITLE_MAX_LENGTH = 200;
export const REMINDER_REPEAT_INTERVAL_MIN_MINUTES = 5;
export const REMINDER_REPEAT_INTERVAL_MAX_MINUTES = 240;
export const MAX_REMINDER_REPEATS = 12;

/** Repeat intervals offered in the task form (all within the backend's 5–240 bounds). */
export const REMINDER_REPEAT_OPTIONS = [5, 10, 15, 30, 60, 120] as const;
export const DEFAULT_REMINDER_REPEAT_MINUTES = 15;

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
