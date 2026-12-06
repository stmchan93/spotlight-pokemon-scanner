import { fireEvent, render, screen } from '@testing-library/react-native';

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
});
