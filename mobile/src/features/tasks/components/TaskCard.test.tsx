import { describe, expect, it, jest } from '@jest/globals';
// React Native Testing Library v14: render and events are async (React 19 concurrent rendering).
import { fireEvent, render, screen } from '@testing-library/react-native';

import { TaskCard } from './TaskCard';

describe('TaskCard', () => {
  const baseProps = {
    title: 'Morning run',
    subtitle: 'Daily at 07:00',
    priority: 3 as const,
    difficulty: 4,
  };

  it('opens the task when pressed', async () => {
    const onPress = jest.fn();
    await render(<TaskCard {...baseProps} onPress={onPress} />);

    await fireEvent.press(screen.getByLabelText('Morning run'));

    expect(onPress).toHaveBeenCalledTimes(1);
    expect(screen.getByText('High')).toBeTruthy();
  });

  it('toggles completion through the checkbox', async () => {
    const onToggle = jest.fn();
    await render(
      <TaskCard
        {...baseProps}
        onPress={jest.fn()}
        completion={{ checked: false, disabled: false, onToggle }}
      />,
    );

    await fireEvent.press(screen.getByRole('checkbox'));

    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('does not toggle a disabled checkbox', async () => {
    const onToggle = jest.fn();
    await render(
      <TaskCard
        {...baseProps}
        onPress={jest.fn()}
        completion={{ checked: false, disabled: true, onToggle }}
      />,
    );

    await fireEvent.press(screen.getByRole('checkbox'));

    expect(onToggle).not.toHaveBeenCalled();
  });
});
