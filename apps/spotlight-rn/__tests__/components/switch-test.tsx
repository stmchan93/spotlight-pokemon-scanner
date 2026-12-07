import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { SpotlightThemeProvider, Switch } from '@spotlight/design-system';

function renderSwitch(props: Partial<React.ComponentProps<typeof Switch>> = {}) {
  const onValueChange = jest.fn();
  render(
    <SpotlightThemeProvider>
      <Switch onValueChange={onValueChange} testID="switch" value={false} {...props} />
    </SpotlightThemeProvider>,
  );
  return onValueChange;
}

describe('Switch', () => {
  it('exposes switch semantics with the checked state', () => {
    renderSwitch({ value: true, accessibilityLabel: 'Watch this card' });
    const node = screen.getByTestId('switch');
    expect(node.props.accessibilityRole).toBe('switch');
    expect(node.props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
    expect(screen.getByLabelText('Watch this card')).toBeTruthy();
  });

  it('asks for the flipped value on press', () => {
    const onValueChange = renderSwitch({ value: false });
    fireEvent.press(screen.getByTestId('switch'));
    expect(onValueChange).toHaveBeenCalledWith(true);
  });

  it('ignores presses when disabled', () => {
    const onValueChange = renderSwitch({ disabled: true });
    fireEvent.press(screen.getByTestId('switch'));
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('draws the 48×24 track with a 21pt knob at a 1.5pt inset (Figma 7108:40233)', () => {
    renderSwitch();
    const [track, knob] = screen.getByTestId('switch').children as unknown as { props: { style: unknown } }[];
    const trackStyle = StyleSheet.flatten(track.props.style as never) as { width: number; height: number };
    const knobStyle = StyleSheet.flatten(knob.props.style as never) as {
      width: number;
      height: number;
      left: number;
      top: number;
    };
    expect(trackStyle).toEqual(expect.objectContaining({ height: 24, width: 48 }));
    expect(knobStyle).toEqual(expect.objectContaining({ height: 21, left: 1.5, top: 1.5, width: 21 }));
  });
});
