import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SpotlightThemeProvider } from '@spotlight/design-system';

import { CardDetailHero } from '@/features/cards/components/card-detail-hero';

const safeAreaMetrics = {
  frame: { height: 852, width: 393, x: 0, y: 0 },
  insets: { top: 59, right: 0, bottom: 34, left: 0 },
};

function renderHero(props: Partial<React.ComponentProps<typeof CardDetailHero>> = {}) {
  return render(
    <SafeAreaProvider initialMetrics={safeAreaMetrics}>
      <SpotlightThemeProvider>
        <CardDetailHero
          imageUrl="https://cdn.spotlight.test/card.png"
          name="Treecko"
          onPressAddTo={jest.fn()}
          testID="hero"
          {...props}
        />
      </SpotlightThemeProvider>
    </SafeAreaProvider>,
  );
}

describe('CardDetailHero', () => {
  it('renders the grid-plus ADD TO button', () => {
    renderHero();
    expect(screen.getByTestId('hero')).toBeTruthy();
    expect(screen.getByTestId('hero-add-to').props.accessibilityLabel).toBe('Add to collection or watchlist');
    expect(screen.queryByTestId('hero-favorite')).toBeNull();
  });

  it('hides the button when no handler is given', () => {
    renderHero({ onPressAddTo: undefined });
    expect(screen.queryByTestId('hero-add-to')).toBeNull();
  });

  it('invokes onPressAddTo when pressed', () => {
    const onPressAddTo = jest.fn();
    renderHero({ onPressAddTo });
    fireEvent.press(screen.getByTestId('hero-add-to'));
    expect(onPressAddTo).toHaveBeenCalledTimes(1);
  });

  it('shows the purple grid-plus once the card is owned (Figma 7174:11375)', () => {
    renderHero({ onPressAddTo: jest.fn(), owned: true });
    expect(screen.getByTestId('hero-add-to-owned')).toBeTruthy();
    expect(screen.getByTestId('hero-add-to').props.accessibilityLabel).toMatch(/^In your collection/);
  });

  it('keeps the black plus when not owned', () => {
    renderHero({ onPressAddTo: jest.fn() });
    expect(screen.queryByTestId('hero-add-to-owned')).toBeNull();
  });
});
