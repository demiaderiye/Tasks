import type { Frequency, Priority } from '@/api/types';

// Mirrors backend/apps/tasks/config.py. The backend enforces these; the app uses them for
// form validation and pickers only.
export const DIFFICULTY_MIN = 1;
export const DIFFICULTY_MAX = 5;
export const DIFFICULTY_DEFAULT = 2;
export const MAX_RECURRENCE_INTERVAL = 99;
export const TITLE_MAX_LENGTH = 200;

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
