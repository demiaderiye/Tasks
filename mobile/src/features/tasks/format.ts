import type { OccurrenceState, Recurrence, Task } from '@/api/types';
import { FREQUENCY_LABELS, WEEKDAY_SHORT_LABELS } from '@/constants/tasks';
import { assertNever } from '@/lib/assertNever';
import { formatDisplayDate, formatTime } from '@/lib/dates';

const UNIT: Record<Recurrence['frequency'], string> = {
  daily: 'day',
  weekly: 'week',
  monthly: 'month',
};

export function describeRecurrence(recurrence: Recurrence): string {
  const base =
    recurrence.interval === 1
      ? FREQUENCY_LABELS[recurrence.frequency]
      : `Every ${recurrence.interval} ${UNIT[recurrence.frequency]}s`;
  switch (recurrence.frequency) {
    case 'daily':
      return base;
    case 'weekly': {
      const days = recurrence.weekdays.map((day) => WEEKDAY_SHORT_LABELS[day]).join(', ');
      return `${base} on ${days}`;
    }
    case 'monthly':
      // The server always sends month_day for monthly rules; degrade to the bare
      // frequency rather than render "day null" if a malformed row ever slips through.
      return recurrence.month_day === null ? base : `${base} on day ${recurrence.month_day}`;
    default:
      return assertNever(recurrence.frequency, 'recurrence frequency');
  }
}

export function describeSchedule(task: Task): string {
  const time = task.due_time ? ` at ${formatTime(task.due_time)}` : '';
  if (task.recurrence) return `${describeRecurrence(task.recurrence)}${time}`;
  if (task.due_date) return `Due ${formatDisplayDate(task.due_date)}${time}`;
  return 'No due date';
}

export const STATE_LABELS: Record<OccurrenceState, string> = {
  completed: 'Done',
  cancelled: 'Cancelled',
  upcoming: 'Upcoming',
  due_today: 'Due today',
  unscheduled: 'Anytime',
  overdue: 'Overdue',
  missed: 'Missed',
};
