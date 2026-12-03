import { describe, expect, it } from '@jest/globals';
// React Native Testing Library v14: render is async (React 19 concurrent rendering).
import { render, screen } from '@testing-library/react-native';

import { EMPTY_WEEK, PARTIAL_WEEK } from './testWeeks';
import { WeeklyCompletionCard } from './WeeklyCompletionCard';

describe('WeeklyCompletionCard', () => {
  it('shows the rate, the counts and a bar per day', async () => {
    await render(<WeeklyCompletionCard summary={PARTIAL_WEEK} />);

    expect(screen.getByText('66% completed')).toBeTruthy();
    expect(screen.getByText('4 of 6 scheduled tasks done')).toBeTruthy();
    expect(screen.getByRole('progressbar')).toBeTruthy();
    expect(screen.getByLabelText('Wed: 1 of 2 done')).toBeTruthy();
    expect(screen.getByLabelText('Sat: not due yet')).toBeTruthy();
    expect(screen.queryByText(/Offline/)).toBeNull();
  });

  it('shows a no-data state without a progress bar', async () => {
    await render(<WeeklyCompletionCard summary={EMPTY_WEEK} />);

    expect(screen.getByText('Nothing scheduled yet')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it('marks an offline copy and changes that are not synced yet', async () => {
    await render(
      <WeeklyCompletionCard
        summary={PARTIAL_WEEK}
        offlineSince="2026-11-12T08:00:00Z"
        pendingChanges={2}
      />,
    );

    expect(screen.getByText(/^Offline · from /)).toBeTruthy();
    expect(screen.getByText('Changes waiting to sync are not counted yet.')).toBeTruthy();
  });
});
