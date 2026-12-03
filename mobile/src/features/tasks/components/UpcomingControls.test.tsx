import { describe, expect, it, jest } from '@jest/globals';
// React Native Testing Library v14: render and fireEvent are async.
import { fireEvent, render, screen } from '@testing-library/react-native';

import type { Category } from '@/api/types';

import {
  DEFAULT_UPCOMING_FILTERS,
  initialUpcomingSelection,
  type UpcomingSelection,
} from '../upcoming';
import { UpcomingControls } from './UpcomingControls';

const TODAY = '2026-11-12';

const CATEGORIES: Category[] = [
  {
    id: 'c1',
    name: 'Work',
    color: '#000000',
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  },
];

async function renderControls(selection: UpcomingSelection, rangeError: string | null = null) {
  const onChange = jest.fn<(selection: UpcomingSelection) => void>();
  await render(
    <UpcomingControls
      selection={selection}
      onChange={onChange}
      today={TODAY}
      categories={CATEGORIES}
      rangeError={rangeError}
    />,
  );
  return onChange;
}

describe('UpcomingControls', () => {
  const initial = initialUpcomingSelection(TODAY);

  it('offers tomorrow, 7 days, 30 days and a custom range, with 7 days selected', async () => {
    await renderControls(initial);

    for (const label of ['Tomorrow', 'Next 7 days', 'Next 30 days', 'Custom']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'Next 7 days', selected: true })).toBeTruthy();
    expect(screen.queryByText('From')).toBeNull();
  });

  it('switches the range', async () => {
    const onChange = await renderControls(initial);

    await fireEvent.press(screen.getByRole('button', { name: 'Tomorrow' }));

    expect(onChange).toHaveBeenCalledWith({ ...initial, range: 'tomorrow' });
  });

  it('shows the custom dates and explains an invalid range', async () => {
    await renderControls({ ...initial, range: 'custom' }, 'Upcoming reaches 30 days ahead.');

    expect(screen.getByText('From')).toBeTruthy();
    expect(screen.getByText('To')).toBeTruthy();
    expect(screen.getByText('Upcoming reaches 30 days ahead.')).toBeTruthy();
  });

  it('filters by category, priority, type and completion status', async () => {
    const onChange = await renderControls(initial);

    await fireEvent.press(screen.getByRole('button', { name: 'Work' }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...initial,
      filters: { ...DEFAULT_UPCOMING_FILTERS, categoryId: 'c1' },
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Urgent' }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...initial,
      filters: { ...DEFAULT_UPCOMING_FILTERS, priority: 4 },
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Recurring' }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...initial,
      filters: { ...DEFAULT_UPCOMING_FILTERS, kind: 'recurring' },
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Completed early' }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...initial,
      filters: { ...DEFAULT_UPCOMING_FILTERS, status: 'completed' },
    });
  });

  it('offers no reset without active filters', async () => {
    await renderControls(initial);

    expect(screen.queryByRole('button', { name: 'Reset filters' })).toBeNull();
  });

  it('resets the filters but keeps the range', async () => {
    const filtered = {
      ...initial,
      range: 'month' as const,
      filters: { ...initial.filters, priority: 3 as const },
    };
    const onChange = await renderControls(filtered);

    await fireEvent.press(screen.getByRole('button', { name: 'Reset filters' }));

    expect(onChange).toHaveBeenCalledWith({ ...filtered, filters: DEFAULT_UPCOMING_FILTERS });
  });
});
