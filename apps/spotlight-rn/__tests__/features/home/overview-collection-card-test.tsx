import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { getByGestureTestId } from 'react-native-gesture-handler/jest-utils';
import * as mockApiClient from '../../mock-api-client';
import { mockPortfolioDashboard } from '@spotlight/api-client';
import { SpotlightThemeProvider } from '@spotlight/design-system';

import { OverviewCollectionCard } from '@/features/home/components/overview-collection-card';

jest.mock('@spotlight/api-client', () => mockApiClient);

const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));

// Slot-machine digits aren't assertable text; a plain Text is.
jest.mock('@spotlight/design-system', () => {
  const actual = jest.requireActual('@spotlight/design-system');
  const React = require('react');
  const { Text: RNText } = require('react-native');
  return {
    ...actual,
    RollingNumberText: ({ value, testID, style }: { value: string; testID?: string; style?: unknown }) =>
      React.createElement(RNText, { testID, style }, value),
  };
});

const mockReload = jest.fn(() => Promise.resolve());
jest.mock('@/features/home/hooks/use-active-collection-label', () => ({
  useActiveCollectionLabel: () => ({
    name: 'Main Collection',
    isScopeResolved: true,
    snapshot: null,
    setSnapshot: jest.fn(),
    isReloading: false,
    reload: mockReload,
  }),
}));

jest.mock('@/features/home/components/overview-collection-picker', () => ({
  OverviewCollectionPicker: ({ visible, testID }: { visible: boolean; testID: string }) => {
    const React = require('react');
    const { View } = require('react-native');
    return visible ? React.createElement(View, { testID: `${testID}-picker` }) : null;
  },
}));

const mockToggle = jest.fn();
jest.mock('@/features/portfolio/use-portfolio-summary-visibility', () => ({
  usePortfolioSummaryVisibility: () => ({ isHidden: false, toggle: mockToggle }),
}));

const mockSetSelectedRange = jest.fn();
jest.mock('@/features/portfolio/hooks/use-portfolio-screen-model', () => ({
  usePortfolioScreenModel: () => ({
    dashboard: mockPortfolioDashboard,
    selectedRange: '1W',
    setSelectedRange: mockSetSelectedRange,
    selectedRangeSummary: null,
    hasLoadedDashboard: true,
    hasLoadedInventory: true,
    isLoading: false,
    isLoadingDashboard: false,
    isLoadingSelectedRange: false,
    loadError: null,
    refresh: jest.fn(() => Promise.resolve()),
  }),
}));

const TEST_ID = 'home-overview-collection';

function renderCard() {
  const onOpenCollection = jest.fn();
  const onScrubLockChange = jest.fn();
  render(
    <SpotlightThemeProvider>
      <OverviewCollectionCard
        onOpenCollection={onOpenCollection}
        onScan={jest.fn()}
        onScrubLockChange={onScrubLockChange}
        testID={TEST_ID}
      />
    </SpotlightThemeProvider>,
  );
  return { onOpenCollection, onScrubLockChange };
}

describe('OverviewCollectionCard (Figma 7251:4448)', () => {
  beforeEach(() => {
    mockCapture.mockClear();
    mockSetSelectedRange.mockClear();
    mockToggle.mockClear();
  });

  it('is a fixed 240pt card with eyebrow, balance + "(7 days)", change, and a 134pt chart with no pills', () => {
    renderCard();

    expect(screen.getByTestId(`${TEST_ID}-balance-label`)).toHaveTextContent('MAIN COLLECTION');
    expect(screen.getByText('(7 days)')).toBeTruthy();
    expect(screen.getByTestId(`${TEST_ID}-summary-delta`)).toBeTruthy();
    expect(screen.getByTestId('portfolio-chart-portfolio')).toHaveStyle({ height: 134 });
    ['1W', '1M', '3M', '1Y', 'ALL'].forEach((range) => {
      expect(screen.queryByTestId(`range-${range}`)).toBeNull();
    });
  });

  it('keeps ↗, the picker and the hidden-balance toggle', () => {
    const { onOpenCollection } = renderCard();

    fireEvent.press(screen.getByTestId(`${TEST_ID}-open`));
    expect(onOpenCollection).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByTestId(`${TEST_ID}-balance-label-picker`));
    expect(screen.getByTestId(`${TEST_ID}-picker`)).toBeTruthy();

    fireEvent.press(screen.getByTestId(`${TEST_ID}-summary-visibility-toggle`));
    expect(mockToggle).toHaveBeenCalledTimes(1);
  });

  it('press-and-hold, then drag: dot on the line, header shows that day, page scroll locked', () => {
    const { onScrubLockChange } = renderCard();
    fireEvent(screen.getByTestId('portfolio-price-chart'), 'layout', {
      nativeEvent: { layout: { width: 300, height: 134, x: 0, y: 0 } },
    });
    const restingValue = screen.getByTestId(`${TEST_ID}-summary-value`).props.children;
    expect(screen.queryByTestId('portfolio-price-chart-dot')).toBeNull();

    const hold = getByGestureTestId('portfolio-price-chart-hold');
    act(() => {
      hold.handlers.onStart?.({ x: 0 } as never);
    });
    expect(onScrubLockChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByTestId('portfolio-price-chart-dot')).toBeTruthy();
    const firstDate = screen.getByTestId(`${TEST_ID}-summary-delta-date`);
    expect(firstDate).not.toHaveTextContent('(7 days)');
    const firstValue = screen.getByTestId(`${TEST_ID}-summary-value`).props.children;

    act(() => {
      hold.handlers.onUpdate?.({ x: 300 } as never);
    });
    expect(screen.getByTestId('portfolio-price-chart-dot').props.cx).toBeCloseTo(300, 0);
    expect(screen.getByTestId(`${TEST_ID}-summary-value`).props.children).not.toEqual(firstValue);

    act(() => {
      hold.handlers.onEnd?.({} as never, true);
    });
    expect(onScrubLockChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByTestId('portfolio-price-chart-dot')).toBeNull();
    expect(screen.getByText('(7 days)')).toBeTruthy();
    expect(screen.getByTestId(`${TEST_ID}-summary-value`).props.children).toEqual(restingValue);
  });

  it('is always 7 days: the caption is plain text and no other range is ever picked', () => {
    renderCard();

    expect(screen.queryByTestId(`${TEST_ID}-range-menu`)).toBeNull();
    expect(screen.getByText('(7 days)')).toBeTruthy();
    // The mocked model already sits on 1W, so nothing re-selects.
    expect(mockSetSelectedRange).not.toHaveBeenCalled();
    expect(mockCapture).not.toHaveBeenCalled();
  });
});
