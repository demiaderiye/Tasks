import type { IsoDate } from '@/api/types';
import { formatDisplayDate, formatTime } from '@/lib/dates';

import { STATE_LABELS, describeSchedule } from '../format';
import { canReopen, completionBlocker } from '../occurrenceState';
import type { OccurrenceEntry } from '../taskRepository';
import { TaskCard } from './TaskCard';

interface OccurrenceCardProps {
  entry: OccurrenceEntry;
  today: IsoDate;
  categoryColor?: string | null;
  onToggle: (entry: OccurrenceEntry) => void;
  /** Omitted where the row should not open anything (the task's own history). */
  onOpen?: (entry: OccurrenceEntry) => void;
  /** Show the occurrence date instead of the task's schedule (e.g. in task history). */
  showDate?: boolean;
}

const BADGE_TONES = {
  overdue: 'warning',
  missed: 'warning',
  completed: 'success',
} as const;

export function OccurrenceCard({
  entry,
  today,
  categoryColor,
  onToggle,
  onOpen,
  showDate = false,
}: OccurrenceCardProps) {
  const { task, occurrence, facts, state } = entry;
  const checked = facts.isCompleted;
  const enabled = checked ? canReopen(facts, today) : completionBlocker(facts, today) === null;
  const time = task.due_time ? ` at ${formatTime(task.due_time)}` : '';
  const subtitle =
    showDate && occurrence.scheduled_for
      ? `${formatDisplayDate(occurrence.scheduled_for)}${time}`
      : describeSchedule(task);

  return (
    <TaskCard
      title={task.title}
      subtitle={subtitle}
      priority={task.priority}
      difficulty={task.difficulty}
      categoryColor={categoryColor}
      badge={{ label: STATE_LABELS[state], tone: stateTone(state) }}
      completion={{ checked, disabled: !enabled, onToggle: () => onToggle(entry) }}
      onPress={onOpen ? () => onOpen(entry) : undefined}
    />
  );
}

function stateTone(state: OccurrenceEntry['state']): 'neutral' | 'warning' | 'success' {
  return state in BADGE_TONES ? BADGE_TONES[state as keyof typeof BADGE_TONES] : 'neutral';
}
