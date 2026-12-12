import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { PillButton, SpotlightThemeProvider, colors } from '@spotlight/design-system';

function renderPill(node: React.ReactElement) {
  return render(<SpotlightThemeProvider>{node}</SpotlightThemeProvider>);
}

function flattenPressableStyle(style: unknown): Record<string, unknown> {
  const resolved = typeof style === 'function'
    ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false })
    : style;
  return (StyleSheet.flatten(resolved as never) as Record<string, unknown>) ?? {};
}

describe('PillButton', () => {
  describe("tone='filter'", () => {
    it('renders a white background when not selected', () => {
      renderPill(
        <PillButton
          label="Favorites"
          onPress={jest.fn()}
          selected={false}
          testID="filter-chip"
          tone="filter"
        />,
      );

      const chip = screen.getByTestId('filter-chip');
      expect(chip).toBeTruthy();
      expect(chip.props.accessibilityState).toMatchObject({ selected: false });
      expect(screen.getByText('Favorites')).toBeTruthy();

      const flattened = flattenPressableStyle(chip.props.style);
      // gray0 maps to a white surface in the theme.
      expect(typeof flattened.backgroundColor).toBe('string');
      // gray0 is white in the design system.
      expect(flattened.backgroundColor).toMatch(/^#?[Ff][Ff][Ff]/);
    });

    it("outline='strong' draws a gray900 stroke on the white inactive chip; selected stays solid black", () => {
      const { rerender } = renderPill(
        <PillButton label="All" outline="strong" testID="filter-chip" tone="filter" />,
      );
      let flattened = flattenPressableStyle(screen.getByTestId('filter-chip').props.style);
      expect(flattened.backgroundColor).toBe(colors.gray0);
      expect(flattened.borderColor).toBe(colors.gray900);
      expect(flattened.borderWidth).toBe(1);

      rerender(
        <SpotlightThemeProvider>
          <PillButton label="All" outline="strong" selected testID="filter-chip" tone="filter" />
        </SpotlightThemeProvider>,
      );
      flattened = flattenPressableStyle(screen.getByTestId('filter-chip').props.style);
      expect(flattened.backgroundColor).toBe(colors.gray900);
      expect(flattened.borderColor).toBe(colors.gray900);
    });

    it('keeps the subtle gray200 stroke by default', () => {
      renderPill(<PillButton label="All" testID="filter-chip" tone="filter" />);
      expect(flattenPressableStyle(screen.getByTestId('filter-chip').props.style).borderColor).toBe(colors.gray200);
    });

    it('marks accessibilityState.selected when selected', () => {
      renderPill(
        <PillButton
          label="Favorites"
          onPress={jest.fn()}
          selected
          testID="filter-chip"
          tone="filter"
        />,
      );

      const chip = screen.getByTestId('filter-chip');
      expect(chip.props.accessibilityState).toMatchObject({ selected: true });
    });

    it('fires onPress when tapped', () => {
      const onPress = jest.fn();
      renderPill(
        <PillButton
          label="Favorites"
          onPress={onPress}
          tone="filter"
          testID="filter-chip"
        />,
      );

      fireEvent.press(screen.getByTestId('filter-chip'));
      expect(onPress).toHaveBeenCalledTimes(1);
    });
  });

  it("renders without a tone prop (default) as a regression check", () => {
    const onPress = jest.fn();
    renderPill(<PillButton label="1W" onPress={onPress} testID="default-pill" />);

    const pill = screen.getByTestId('default-pill');
    expect(pill).toBeTruthy();
    expect(screen.getByText('1W')).toBeTruthy();

    fireEvent.press(pill);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('xs + overline: Regular 12 label, 7pt vertical padding, no 32 min height (Figma 6808:13145)', () => {
    renderPill(<PillButton label="Newest" labelRole="overline" size="xs" testID="pill-xs" tone="secondary" />);
    const style = flattenPressableStyle(screen.getByTestId('pill-xs').props.style);
    expect(style).toMatchObject({ minHeight: 0, paddingHorizontal: 12, paddingVertical: 7 });
    expect(StyleSheet.flatten(screen.getByText('Newest').props.style).fontSize).toBe(12);
  });
});
