import { NavigationContext } from '@react-navigation/native';
import { act, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Text } from 'react-native';

import {
  SCREEN_TRANSITION_FALLBACK_MS,
  useScreenTransitionSettled,
} from '@/lib/use-screen-transition-settled';

import { fakeScreenNavigation } from '../../test-support/fake-screen-navigation';

function Probe() {
  return <Text testID="settled">{useScreenTransitionSettled() ? 'yes' : 'no'}</Text>;
}

function withNavigation(navigation: object, children: ReactNode) {
  return (
    <NavigationContext.Provider value={navigation as never}>{children}</NavigationContext.Provider>
  );
}

describe('useScreenTransitionSettled', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('is settled at once outside a navigator', () => {
    render(<Probe />);
    expect(screen.getByTestId('settled').props.children).toBe('yes');
  });

  it('waits for the push to finish, ignoring a closing transition', () => {
    const { emit, navigation } = fakeScreenNavigation();
    render(withNavigation(navigation, <Probe />));
    expect(screen.getByTestId('settled').props.children).toBe('no');

    act(() => emit('transitionEnd', { closing: true }));
    expect(screen.getByTestId('settled').props.children).toBe('no');

    act(() => emit('transitionEnd', { closing: false }));
    expect(screen.getByTestId('settled').props.children).toBe('yes');
  });

  it('settles on its own when no transitionEnd ever arrives', () => {
    jest.useFakeTimers();
    const { navigation } = fakeScreenNavigation();
    render(withNavigation(navigation, <Probe />));
    expect(screen.getByTestId('settled').props.children).toBe('no');

    act(() => {
      jest.advanceTimersByTime(SCREEN_TRANSITION_FALLBACK_MS);
    });
    expect(screen.getByTestId('settled').props.children).toBe('yes');
  });
});
