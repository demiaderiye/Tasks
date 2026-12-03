import { describe, expect, it } from '@jest/globals';
// React Native Testing Library v14: render is async (React 19 concurrent rendering).
import { render, screen } from '@testing-library/react-native';

import { ProgressSummary } from './ProgressSummary';

describe('ProgressSummary', () => {
  it('shows done, remaining and overdue for today', async () => {
    await render(<ProgressSummary completed={2} scheduled={5} overdue={1} />);

    expect(screen.getByText('2 / 5 done today')).toBeTruthy();
    expect(screen.getByText('3 remaining')).toBeTruthy();
    expect(screen.getByText('1 overdue')).toBeTruthy();
    expect(screen.getByLabelText('2 of 5 done today, 3 remaining, 1 overdue')).toBeTruthy();
  });

  it('shows no remaining count on a day with nothing scheduled', async () => {
    await render(<ProgressSummary completed={0} scheduled={0} overdue={0} />);

    expect(screen.getByText('0 / 0 done today')).toBeTruthy();
    expect(screen.queryByText(/remaining/)).toBeNull();
    expect(screen.queryByText(/overdue/)).toBeNull();
  });
});
