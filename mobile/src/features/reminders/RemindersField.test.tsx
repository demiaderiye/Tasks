import { beforeEach, describe, expect, it, jest } from '@jest/globals';
// React Native Testing Library v14: render and fireEvent are async.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import type { TaskReminder } from '@/api/types';
import { MAX_REMINDERS_PER_TASK } from '@/constants/tasks';
import { palettes } from '@/constants/theme';
import { offset } from '@/testing/reminderFixtures';

import { RemindersField } from './RemindersField';

const mockColorScheme = jest.fn<() => 'light' | 'dark' | null>();
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({
  __esModule: true,
  default: () => mockColorScheme(),
}));

interface HarnessProps {
  initial?: TaskReminder[];
  isDated?: boolean;
  hasDueTime?: boolean;
  deliveryNotice?: string | null;
}

let saved: TaskReminder[] = [];

/** The field as the task form uses it: the rules live in the form's state. */
function Harness({
  initial = [],
  isDated = true,
  hasDueTime = true,
  deliveryNotice,
}: HarnessProps) {
  const [reminders, setReminders] = useState(initial);
  return (
    <RemindersField
      reminders={reminders}
      onChange={(next) => {
        saved = next;
        setReminders(next);
      }}
      isDated={isDated}
      hasDueTime={hasDueTime}
      deliveryNotice={deliveryNotice}
    />
  );
}

const button = (name: string) => screen.getByRole('button', { name });
const press = (text: string) => fireEvent.press(screen.getByText(text));

beforeEach(() => {
  saved = [];
  mockColorScheme.mockReturnValue('light');
});

describe('RemindersField', () => {
  it('explains why an undated task cannot have reminders', async () => {
    await render(<Harness isDated={false} hasDueTime={false} />);

    expect(screen.getByText('Reminders need a due date or a recurring schedule.')).toBeTruthy();
    expect(button('Add reminder')).toBeDisabled();
  });

  it('adds a preset offset', async () => {
    await render(<Harness />);

    await fireEvent.press(button('Add reminder'));
    await press('1 h');
    await press('Save reminder');

    expect(screen.getByText('1 hour before')).toBeTruthy();
    expect(saved).toEqual([{ id: expect.any(String), minutes_before: 60, time_of_day: null }]);
  });

  it('adds a custom offset, and refuses an invalid amount', async () => {
    await render(<Harness />);
    await fireEvent.press(button('Add reminder'));
    await press('Custom');

    await fireEvent.changeText(screen.getByLabelText('Amount'), '0');
    await press('Save reminder');
    const refused = screen.getByText('Enter a whole number of at least 1.');
    await fireEvent.changeText(screen.getByLabelText('Amount'), '3');
    await press('Hours');
    await press('Save reminder');

    expect(refused).toBeTruthy();
    expect(screen.getByText('3 hours before')).toBeTruthy();
    expect(saved.map((reminder) => reminder.minutes_before)).toEqual([180]);
  });

  it('refuses a duplicate of an existing rule', async () => {
    await render(<Harness initial={[offset(15)]} />);

    await fireEvent.press(button('Add reminder'));
    // 15 minutes is the preselected offset.
    await press('Save reminder');

    expect(screen.getByText('This reminder is already set.')).toBeTruthy();
    expect(saved).toEqual([]);
  });

  it('edits a rule in place, keeping its id, and starts from its custom value', async () => {
    await render(<Harness initial={[offset(180, 'keep-me')]} />);

    await fireEvent.press(button('Edit reminder: 3 hours before'));
    const amount = screen.getByLabelText('Amount').props.value as string;
    await press('30 min');
    await press('Save reminder');

    expect(amount).toBe('3');
    expect(saved).toEqual([{ id: 'keep-me', minutes_before: 30, time_of_day: null }]);
  });

  it('removes a rule', async () => {
    await render(<Harness initial={[offset(15), offset(60)]} />);

    await fireEvent.press(button('Remove reminder: 15 minutes before'));

    expect(saved).toEqual([offset(60)]);
    expect(screen.queryByText('15 minutes before')).toBeNull();
  });

  it('asks for a time of day when the task has no due time', async () => {
    await render(<Harness hasDueTime={false} />);

    await fireEvent.press(button('Add reminder'));
    const anchorChoice = screen.queryByText('Before due time');
    await press('Save reminder');

    expect(anchorChoice).toBeNull();
    expect(screen.getByText('At 09:00 on the day')).toBeTruthy();
    expect(saved).toEqual([{ id: expect.any(String), minutes_before: null, time_of_day: '09:00' }]);
  });

  it('stops at the maximum number of rules', async () => {
    const full = Array.from({ length: MAX_REMINDERS_PER_TASK }, (_, index) => offset(index + 1));
    await render(<Harness initial={full} />);

    expect(button('Add reminder')).toBeDisabled();
    expect(
      screen.getByText(`A task can have up to ${MAX_REMINDERS_PER_TASK} reminders.`),
    ).toBeTruthy();
  });

  it('shows why this device will not deliver, only when there are rules', async () => {
    const notice = 'Notifications are blocked.';
    await render(<Harness deliveryNotice={notice} />);
    const withoutRules = screen.queryByText(notice);
    await fireEvent.press(button('Add reminder'));
    await press('Save reminder');

    expect(withoutRules).toBeNull();
    expect(screen.getByText(notice)).toBeTruthy();
  });

  it('draws with the dark palette in dark mode', async () => {
    mockColorScheme.mockReturnValue('dark');

    await render(<Harness initial={[offset(15)]} />);

    expect(StyleSheet.flatten(screen.getByText('15 minutes before').props.style)).toMatchObject({
      color: palettes.dark.text,
    });
  });
});
