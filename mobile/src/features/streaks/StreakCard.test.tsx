import { describe, expect, it } from '@jest/globals';
// React Native Testing Library v14: render is async (React 19 concurrent rendering).
import { render, screen } from '@testing-library/react-native';

import { describeTaskStreak } from './format';
import { DailyStreakCard, StreakCard } from './StreakCard';

describe('StreakCard', () => {
  it('shows the current and longest daily streak', async () => {
    await render(<DailyStreakCard status={{ current: 3, longest: 9 }} />);

    expect(screen.getByText('3 perfect days')).toBeTruthy();
    expect(screen.getByText('Longest 9')).toBeTruthy();
    expect(screen.getByLabelText('Daily streak: 3 perfect days. Longest 9.')).toBeTruthy();
  });

  it('describes a task streak in scheduled instances', async () => {
    await render(
      <StreakCard
        title="Morning run"
        status={{ current: 0, longest: 4 }}
        describe={describeTaskStreak}
      />,
    );

    expect(screen.getByText('0 in a row')).toBeTruthy();
    expect(screen.getByText('Longest 4')).toBeTruthy();
  });
});
