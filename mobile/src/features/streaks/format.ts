import type { StreakStatus } from '@/api/types';

/** A perfect day = every task scheduled that day was completed by its end. */
export function describeDailyStreak(status: StreakStatus): string {
  return status.current === 1 ? '1 perfect day' : `${status.current} perfect days`;
}

/** Task streaks count scheduled instances in a row, not calendar days. */
export function describeTaskStreak(status: StreakStatus): string {
  return `${status.current} in a row`;
}
