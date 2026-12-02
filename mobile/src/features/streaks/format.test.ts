import { describe, expect, it } from '@jest/globals';

import { describeDailyStreak, describeTaskStreak } from './format';

describe('streak descriptions', () => {
  const status = { current: 2, longest: 4 };

  it('counts perfect days and scheduled instances', () => {
    expect(describeDailyStreak({ ...status, current: 1 })).toBe('1 perfect day');
    expect(describeDailyStreak(status)).toBe('2 perfect days');
    expect(describeTaskStreak(status)).toBe('2 in a row');
  });
});
