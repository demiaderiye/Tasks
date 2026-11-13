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
  onOpen: (entry: OccurrenceEntry) => void;
  /** Show the occurrence date instead of the task's schedule (e.g. in task history). */
  showDate?: boolean;
  /** The user has a character, so an unsynced completion has a reward waiting on the server. */
  earnsRewards?: boolean;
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
  earnsRewards = false,
}: OccurrenceCardProps) {
  const { task, occurrence, facts, state } = entry;
  const checked = facts.isCompleted;
  // Completed locally, not yet confirmed by the server: no reward is shown as earned.
  const rewardPending = earnsRewards && checked && occurrence.completion_id === null;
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
      note={rewardPending ? 'Rewards pending sync' : undefined}
      onPress={() => onOpen(entry)}
    />
  );
}

function stateTone(state: OccurrenceEntry['state']): 'neutral' | 'warning' | 'success' {
  return state in BADGE_TONES ? BADGE_TONES[state as keyof typeof BADGE_TONES] : 'neutral';
}
