import { describe, expect, it, jest } from '@jest/globals';
// React Native Testing Library v14: render and fireEvent are async.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';

import type { Category } from '@/api/types';

import {
  DEFAULT_UPCOMING_FILTERS,
  customRangeError,
  describeRangeDates,
  initialUpcomingSelection,
  presetRange,
  selectedRange,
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

/** The controls as the Upcoming screen uses them: the state lives outside the sheets. */
function Harness({
  initial,
  onChange,
}: {
  initial: UpcomingSelection;
  onChange: (selection: UpcomingSelection) => void;
}) {
  const [selection, setSelection] = useState(initial);
  const range = selectedRange(selection, TODAY);
  return (
    <UpcomingControls
      selection={selection}
      range={range}
      onChange={(next) => {
        onChange(next);
        setSelection(next);
      }}
      today={TODAY}
      categories={CATEGORIES}
      rangeError={selection.range === 'custom' ? customRangeError(range, TODAY) : null}
    />
  );
}

async function renderControls(initial: UpcomingSelection = initialUpcomingSelection(TODAY)) {
  const onChange = jest.fn<(selection: UpcomingSelection) => void>();
  await render(<Harness initial={initial} onChange={onChange} />);
  return onChange;
}

const openFilters = () => fireEvent.press(screen.getByRole('button', { name: /^Filters/ }));
const openRange = () => fireEvent.press(screen.getByRole('button', { name: /^Date range/ }));

describe('UpcomingControls', () => {
  const initial = initialUpcomingSelection(TODAY);

  it('shows one compact row: the next 7 days and a Filters button, sheets closed', async () => {
    await renderControls();

    const dates = describeRangeDates(presetRange('week', TODAY));
    expect(screen.getByRole('button', { name: `Date range: Next 7 days, ${dates}` })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Filters' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Tomorrow' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Urgent' })).toBeNull();
  });

  it('offers tomorrow, 7 days, 30 days and a custom range, with 7 days selected', async () => {
    await renderControls();
    await openRange();

    for (const label of ['Tomorrow', 'Next 7 days', 'Next 30 days', 'Custom']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: 'Next 7 days', selected: true })).toBeTruthy();
    expect(screen.queryByText('From')).toBeNull();
  });

  it('switches to a preset in one tap and closes the range sheet', async () => {
    const onChange = await renderControls();
    await openRange();

    await fireEvent.press(screen.getByRole('button', { name: 'Tomorrow' }));

    expect(onChange).toHaveBeenCalledWith({ ...initial, range: 'tomorrow' });
    expect(screen.queryByRole('button', { name: 'Next 30 days' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Date range: Tomorrow/ })).toBeTruthy();
  });

  it('keeps the sheet open for a custom range, bounded by the sync horizon', async () => {
    await renderControls();
    await openRange();

    await fireEvent.press(screen.getByRole('button', { name: 'Custom' }));

    expect(screen.getByText('From')).toBeTruthy();
    expect(screen.getByText('To')).toBeTruthy();
  });

  it('explains an invalid custom range on the screen and in the sheet', async () => {
    await renderControls({
      ...initial,
      range: 'custom',
      custom: { start: '2026-11-20', end: '2026-11-15' },
    });
    const message = 'The end date must be on or after the start date.';
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(message)).toBeTruthy();

    await openRange();
    expect(screen.getAllByText(message)).toHaveLength(2);
  });

  it('filters by category, priority, type and completion status', async () => {
    const onChange = await renderControls();
    await openFilters();

    await fireEvent.press(screen.getByRole('button', { name: 'Work' }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...initial,
      filters: { ...DEFAULT_UPCOMING_FILTERS, categoryId: 'c1' },
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Urgent' }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...initial,
      filters: { ...DEFAULT_UPCOMING_FILTERS, categoryId: 'c1', priority: 4 },
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Recurring' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Completed early' }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...initial,
      filters: { categoryId: 'c1', priority: 4, kind: 'recurring', status: 'completed' },
    });
  });

  it('shows the active filter count and keeps the filters after closing the sheet', async () => {
    await renderControls();
    await openFilters();
    await fireEvent.press(screen.getByRole('button', { name: 'Urgent' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Recurring' }));

    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));

    expect(screen.queryByRole('button', { name: 'Urgent' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Filters, 2 active' })).toBeTruthy();
    await openFilters();
    expect(screen.getByRole('button', { name: 'Urgent', selected: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Recurring', selected: true })).toBeTruthy();
  });

  it("closes the filters with Android's back button", async () => {
    await renderControls();
    await openFilters();

    await fireEvent(screen.getByTestId('bottom-sheet'), 'requestClose');

    expect(screen.queryByRole('button', { name: 'Urgent' })).toBeNull();
  });

  it('offers no reset without active filters', async () => {
    await renderControls();
    await openFilters();

    expect(screen.queryByRole('button', { name: 'Reset filters' })).toBeNull();
  });

  it('resets every filter but keeps the range', async () => {
    const filtered: UpcomingSelection = {
      ...initial,
      range: 'month',
      filters: { categoryId: 'c1', priority: 3, kind: 'one_time', status: 'all' },
    };
    const onChange = await renderControls(filtered);
    expect(screen.getByRole('button', { name: 'Filters, 4 active' })).toBeTruthy();
    await openFilters();

    await fireEvent.press(screen.getByRole('button', { name: 'Reset filters' }));

    expect(onChange).toHaveBeenCalledWith({ ...filtered, filters: DEFAULT_UPCOMING_FILTERS });
    expect(screen.getByRole('button', { name: 'Filters' })).toBeTruthy();
  });
});
