/** Sample server answers for the weekly completion tests (Monday-first week). */
import type { WeeklyCompletion } from '@/api/types';

export const PARTIAL_WEEK: WeeklyCompletion = {
  week_start: '2026-11-09',
  week_end: '2026-11-15',
  counted_through: '2026-11-12',
  scheduled: 6,
  completed: 4,
  completion_percent: 66,
  days: [
    { date: '2026-11-09', scheduled: 2, completed: 2 },
    { date: '2026-11-10', scheduled: 0, completed: 0 },
    { date: '2026-11-11', scheduled: 2, completed: 1 },
    { date: '2026-11-12', scheduled: 2, completed: 1 },
  ],
};

export const EMPTY_WEEK: WeeklyCompletion = {
  ...PARTIAL_WEEK,
  scheduled: 0,
  completed: 0,
  completion_percent: null,
  days: PARTIAL_WEEK.days.map((day) => ({ ...day, scheduled: 0, completed: 0 })),
};

/** Every day state, counted through Friday: complete, nothing scheduled, partial, none done,
 * partial, then two days not counted yet. */
export const MIXED_WEEK: WeeklyCompletion = {
  week_start: '2026-11-09',
  week_end: '2026-11-15',
  counted_through: '2026-11-13',
  scheduled: 8,
  completed: 4,
  completion_percent: 50,
  days: [
    { date: '2026-11-09', scheduled: 2, completed: 2 },
    { date: '2026-11-10', scheduled: 0, completed: 0 },
    { date: '2026-11-11', scheduled: 3, completed: 1 },
    { date: '2026-11-12', scheduled: 1, completed: 0 },
    { date: '2026-11-13', scheduled: 2, completed: 1 },
  ],
};
