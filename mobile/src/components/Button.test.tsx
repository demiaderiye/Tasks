import { describe, expect, it, jest } from '@jest/globals';
// React Native Testing Library v14: render and events are async (React 19 concurrent rendering).
import { fireEvent, render, screen } from '@testing-library/react-native';

import { Button } from './Button';

describe('Button', () => {
  it('stays labelled and inert while loading', async () => {
    const onPress = jest.fn();
    await render(<Button label="Archive" onPress={onPress} loading />);

    const button = screen.getByRole('button', { name: 'Archive' });
    expect(button.props.accessibilityState).toEqual({ disabled: true, busy: true });

    await fireEvent.press(button);
    expect(onPress).not.toHaveBeenCalled();
  });

  it('reports idle state once loading ends', async () => {
    const onPress = jest.fn();
    await render(<Button label="Archive" onPress={onPress} />);

    const button = screen.getByRole('button', { name: 'Archive' });
    expect(button.props.accessibilityState).toEqual({ disabled: false, busy: false });

    await fireEvent.press(button);
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
