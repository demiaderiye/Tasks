import { describe, expect, it, jest } from '@jest/globals';
// React Native Testing Library v14: render is async (React 19 concurrent rendering).
import { render, screen } from '@testing-library/react-native';

import type { Task } from '@/api/types';

import type { OccurrenceEntry } from '../taskRepository';
import { OccurrenceCard } from './OccurrenceCard';

const TODAY = '2026-11-12';

const TASK: Task = {
  id: 't1',
  title: 'Read a chapter',
  description: '',
  category: null,
  priority: 2,
  difficulty: 3,
  due_date: TODAY,
  due_time: null,
  reminder_time: null,
  reminder_repeat_interval_minutes: null,
  timezone: 'UTC',
  is_active: true,
  recurrence: null,
  schedule_version: 1,
  created_at: '2026-11-12T08:00:00Z',
  updated_at: '2026-11-12T08:00:00Z',
};

function completedEntry(completionId: string | null): OccurrenceEntry {
  return {
    task: TASK,
    occurrence: {
      id: 'o1',
      task: 't1',
      scheduled_for: TODAY,
      due_at: null,
      is_cancelled: false,
      completion_id: completionId,
      completed_at: '2026-11-12T09:00:00Z',
      updated_at: '2026-11-12T09:00:00Z',
    },
    facts: {
      isCancelled: false,
      isCompleted: true,
      isRecurring: false,
      scheduledFor: TODAY,
      nextScheduledFor: null,
    },
    state: 'completed',
  };
}

describe('OccurrenceCard reward hint', () => {
  const handlers = { onToggle: jest.fn(), onOpen: jest.fn() };

  it('marks an offline completion as pending until the server confirms it', async () => {
    await render(
      <OccurrenceCard entry={completedEntry(null)} today={TODAY} earnsRewards {...handlers} />,
    );

    expect(screen.getByText('Rewards pending sync')).toBeTruthy();
  });

  it('shows no hint once synced', async () => {
    await render(
      <OccurrenceCard entry={completedEntry('c1')} today={TODAY} earnsRewards {...handlers} />,
    );

    expect(screen.queryByText('Rewards pending sync')).toBeNull();
  });

  it('shows no hint for users without a character', async () => {
    await render(<OccurrenceCard entry={completedEntry(null)} today={TODAY} {...handlers} />);

    expect(screen.queryByText('Rewards pending sync')).toBeNull();
  });
});
