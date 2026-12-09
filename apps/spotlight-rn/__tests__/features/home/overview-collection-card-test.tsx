import { act, fireEvent, render, screen } from '@testing-library/react-native';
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
  render(
    <SpotlightThemeProvider>
      <OverviewCollectionCard onOpenCollection={onOpenCollection} onScan={jest.fn()} testID={TEST_ID} />
    </SpotlightThemeProvider>,
  );
  return { onOpenCollection };
}

function openRangeMenu() {
  jest.useFakeTimers();
  try {
    fireEvent.press(screen.getByTestId(`${TEST_ID}-range-caption`), { nativeEvent: { pageX: 160, pageY: 120 } });
    act(() => {
      jest.runOnlyPendingTimers();
    });
  } finally {
    jest.useRealTimers();
  }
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

  it('tapping "(7 days)" opens the range menu; picking a range sets it and reports home_overview', () => {
    renderCard();

    openRangeMenu();
    expect(screen.getByTestId(`${TEST_ID}-range-menu`)).toBeTruthy();
    ['1W', '1M', '3M', '1Y', 'ALL'].forEach((range) => {
      expect(screen.getByTestId(`${TEST_ID}-range-menu-${range}`)).toBeTruthy();
    });

    jest.useFakeTimers();
    try {
      fireEvent.press(screen.getByTestId(`${TEST_ID}-range-menu-3M`));
      act(() => {
        jest.runAllTimers();
      });
    } finally {
      jest.useRealTimers();
    }

    expect(mockSetSelectedRange).toHaveBeenCalledWith('3M');
    expect(mockCapture).toHaveBeenCalledWith('collection_chart_range_changed', { range: '3M', surface: 'home_overview' });
    expect(screen.queryByTestId(`${TEST_ID}-range-menu`)).toBeNull();
  });

  it('re-picking the current range just closes the menu', () => {
    renderCard();

    openRangeMenu();
    jest.useFakeTimers();
    try {
      fireEvent.press(screen.getByTestId(`${TEST_ID}-range-menu-1W`));
      act(() => {
        jest.runAllTimers();
      });
    } finally {
      jest.useRealTimers();
    }

    expect(mockSetSelectedRange).not.toHaveBeenCalled();
    expect(mockCapture).not.toHaveBeenCalled();
  });
});
