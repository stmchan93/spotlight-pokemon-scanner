import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { StyleSheet, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { WatchlistTabScreen } from '@/features/wishlist/screens/watchlist-tab-screen';

import { makeLiveEvent } from '../events/event-fixtures';
import {
  MARKET_ANALYTICS_HREF,
  WATCHLIST_HREF,
  parseWatchlistPageTabParam,
} from '@/lib/watchlist-tab';

const mockWatchlistPage = jest.fn();
const mockMarketPage = jest.fn();

// The two pages have their own suites; here they are stand-ins that record
// what the host hands them.
jest.mock('@/features/wishlist/screens/wishlist-screen', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  return {
    WatchlistPage: (props: Record<string, unknown>) => {
      mockWatchlistPage(props);
      return <MockText testID="stub-watchlist-page">watchlist page</MockText>;
    },
  };
});

jest.mock('@/features/market/screens/market-analytics-page', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  return {
    MarketAnalyticsPage: (props: Record<string, unknown>) => {
      mockMarketPage(props);
      return <MockText testID="stub-market-page">market page</MockText>;
    },
  };
});

// The real pager, with its props recorded (the stand-down hook is asserted below).
const mockPagerProps = jest.fn();
jest.mock('@/components/page-tab-pager', () => {
  const actual = jest.requireActual('@/components/page-tab-pager');
  const { createElement } = jest.requireActual('react');
  return {
    ...actual,
    CollapsibleTabPager: (props: Record<string, unknown>) => {
      mockPagerProps(props);
      return createElement(actual.CollapsibleTabPager, props);
    },
  };
});

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
}));

// The LIVE show pill has its own suite; here it is off unless a test turns it on.
const OFF_PILL = { show: null, visible: false, collapsed: false, dismiss: jest.fn(), expand: jest.fn(), height: 44 };
const mockLiveShowPill = jest.fn((): unknown => OFF_PILL);
jest.mock('@/features/events/hooks/use-live-show-pill', () => ({
  ...jest.requireActual('@/features/events/hooks/use-live-show-pill'),
  useLiveShowPill: () => mockLiveShowPill(),
}));

const mockAssistantContext = jest.fn();
jest.mock('@/features/assistant/page-context/assistant-page-context', () => ({
  useAssistantPageContext: (extra: unknown) => mockAssistantContext(extra),
}));

const SAFE_AREA = {
  frame: { height: 852, width: 393, x: 0, y: 0 },
  insets: { bottom: 34, left: 0, right: 0, top: 59 },
};

function renderScreen(element: ReactElement) {
  return render(<SafeAreaProvider initialMetrics={SAFE_AREA}>{element}</SafeAreaProvider>);
}

describe('WatchlistTabScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockLiveShowPill.mockImplementation(() => OFF_PILL);
  });

  it('shows the WATCHLIST · MARKET ANALYTICS rail, on WATCHLIST', () => {
    renderScreen(<WatchlistTabScreen />);
    const labels = screen.UNSAFE_getAllByType(Text)
      .filter((node) => typeof node.props.children === 'string')
      .map((node) => node.props.children as string);
    expect(labels).toEqual(expect.arrayContaining(['WATCHLIST', 'MARKET ANALYTICS']));
    expect(labels.some((label) => /wishlist/i.test(label))).toBe(false);
    expect(screen.getByTestId('watchlist-tab-tabs-tab-watchlist').props.accessibilityState)
      .toEqual(expect.objectContaining({ selected: true }));
    expect(screen.getByTestId('stub-watchlist-page')).toBeTruthy();
    // Market Analytics mounts on first visit, not with the tab.
    expect(screen.queryByTestId('stub-market-page')).toBeNull();
    expect(screen.getByTestId('watchlist-tab-market-placeholder')).toBeTruthy();
  });

  it('never stands the pager down for a row: a horizontal swipe on a Watchlist row pages the tabs', () => {
    renderScreen(<WatchlistTabScreen />);
    const props = mockPagerProps.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(props).toBeDefined();
    expect(props.shouldStandDown).toBeUndefined();
  });

  it('has no SCAN pill or title bar above the rail (owner, 2026-11-30)', () => {
    renderScreen(<WatchlistTabScreen />);
    expect(screen.queryByTestId('watchlist-tab-scan')).toBeNull();
    expect(screen.queryByTestId('wishlist-header-title')).toBeNull();
  });

  it('hosts the watchlist as an embedded collapsible page', () => {
    renderScreen(<WatchlistTabScreen />);
    const props = mockWatchlistPage.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(props.page).toEqual(expect.objectContaining({ onScroll: expect.anything() }));
    expect(props.scrollRef).toEqual(expect.objectContaining({ current: null }));
    expect(typeof props.onEditModeChange).toBe('function');
    expect(props.isActive).toBe(false); // no tab pager around it: not the live page
  });

  it('switches to MARKET ANALYTICS on tap and back again', () => {
    renderScreen(<WatchlistTabScreen />);
    fireEvent.press(screen.getByTestId('watchlist-tab-tabs-tab-market'));
    expect(screen.getByTestId('watchlist-tab-tabs-tab-market').props.accessibilityState)
      .toEqual(expect.objectContaining({ selected: true }));
    expect(screen.getByTestId('stub-market-page')).toBeTruthy();
    const marketProps = mockMarketPage.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(marketProps.assistantContextRef).toEqual(expect.objectContaining({ current: null }));
    expect(marketProps.testID).toBe('watchlist-tab-market-page');

    fireEvent.press(screen.getByTestId('watchlist-tab-tabs-tab-watchlist'));
    expect(screen.getByTestId('watchlist-tab-tabs-tab-watchlist').props.accessibilityState)
      .toEqual(expect.objectContaining({ selected: true }));
    // Once visited, Market Analytics stays mounted.
    expect(screen.getByTestId('stub-market-page')).toBeTruthy();
  });

  it('opens on the page the route asks for, then lets the route clear it', () => {
    const onHandled = jest.fn();
    renderScreen(<WatchlistTabScreen onRequestedTabHandled={onHandled} requestedTab="market" />);
    expect(screen.getByTestId('watchlist-tab-tabs-tab-market').props.accessibilityState)
      .toEqual(expect.objectContaining({ selected: true }));
    expect(screen.getByTestId('stub-market-page')).toBeTruthy();
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  it('gives the assistant Market Analytics context only while that page is shown', () => {
    renderScreen(<WatchlistTabScreen />);
    const read = () => {
      const source = mockAssistantContext.mock.calls.at(-1)?.[0] as () => unknown;
      return source();
    };
    expect(read()).toBeNull();
    fireEvent.press(screen.getByTestId('watchlist-tab-tabs-tab-market'));
    const marketProps = mockMarketPage.mock.calls.at(-1)?.[0] as { assistantContextRef: { current: unknown } };
    act(() => {
      marketProps.assistantContextRef.current = { label: 'Market · Pokémon' };
    });
    expect(read()).toEqual({ label: 'Market · Pokémon' });
  });

  describe('LIVE show pill', () => {
    function headerHeight() {
      return StyleSheet.flatten(screen.getByTestId('watchlist-tab-header').props.style).height as number;
    }

    it('is absent, and reserves nothing, when no show runs today', () => {
      renderScreen(<WatchlistTabScreen />);
      expect(screen.queryByTestId('watchlist-tab-live-show-pill')).toBeNull();
      // 59 inset + 12 air above the rail.
      expect(headerHeight()).toBe(71);
      expect(mockPagerProps.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({ pinnedTopInset: 71 }));
    });

    it('sits 8 under the safe area and pushes the rail down by its slot', () => {
      const dismiss = jest.fn();
      mockLiveShowPill.mockImplementation(() => ({ ...OFF_PILL, show: makeLiveEvent(), visible: true, dismiss }));
      renderScreen(<WatchlistTabScreen />);
      const pill = screen.getByTestId('watchlist-tab-live-show-pill');
      expect(StyleSheet.flatten(pill.props.style).top).toBe(59 + 8);
      expect(headerHeight()).toBe(71 + 52);
      expect(mockPagerProps.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({ pinnedTopInset: 71 + 52 }));

      fireEvent.press(screen.getByTestId('watchlist-tab-live-show-pill-open'));
      expect(mockPush).toHaveBeenCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'live-show' } });
      fireEvent.press(screen.getByTestId('watchlist-tab-live-show-pill-dismiss'));
      expect(dismiss).toHaveBeenCalledTimes(1);
    });

    it('✕ collapses to a top-right red chip with no offset; a chip tap opens the show and expands it', () => {
      // Stateful stand-in for the hook: ✕ collapses, the chip expands.
      mockLiveShowPill.mockImplementation(() => {
        const { useState } = jest.requireActual<typeof import('react')>('react');
        const [collapsed, setCollapsed] = useState(false);
        return {
          ...OFF_PILL,
          show: makeLiveEvent(),
          visible: !collapsed,
          collapsed,
          dismiss: () => setCollapsed(true),
          expand: () => setCollapsed(false),
        };
      });
      renderScreen(<WatchlistTabScreen />);
      expect(screen.queryByTestId('watchlist-tab-live-show-chip')).toBeNull();
      act(() => {
        fireEvent.press(screen.getByTestId('watchlist-tab-live-show-pill-dismiss'));
      });

      expect(screen.queryByTestId('watchlist-tab-live-show-pill')).toBeNull();
      const chip = screen.getByTestId('watchlist-tab-live-show-chip');
      // Centred on the 44pt row other tabs' buttons sit on: 59 + (44 - 28) / 2.
      expect(StyleSheet.flatten(chip.props.style)).toEqual(expect.objectContaining({ position: 'absolute', right: 16, top: 67 }));
      expect(headerHeight()).toBe(71);
      expect(mockPagerProps.mock.calls.at(-1)?.[0]).toEqual(expect.objectContaining({ pinnedTopInset: 71 }));

      act(() => {
        fireEvent.press(chip);
      });
      expect(mockPush).toHaveBeenCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'live-show' } });
      expect(screen.getByTestId('watchlist-tab-live-show-pill')).toBeTruthy();
      expect(screen.queryByTestId('watchlist-tab-live-show-chip')).toBeNull();
      expect(headerHeight()).toBe(71 + 52);
    });
  });
});

describe('watchlist tab route contract', () => {
  it('points at the WATCHLIST tab and its MARKET ANALYTICS page', () => {
    expect(WATCHLIST_HREF).toBe('/wishlist');
    expect(MARKET_ANALYTICS_HREF).toBe('/wishlist?tab=market');
  });

  it('parses the tab param defensively', () => {
    expect(parseWatchlistPageTabParam('market')).toBe('market');
    expect(parseWatchlistPageTabParam(['Watchlist'])).toBe('watchlist');
    expect(parseWatchlistPageTabParam('wishlist')).toBe('watchlist');
    expect(parseWatchlistPageTabParam('collection')).toBeNull();
    expect(parseWatchlistPageTabParam(undefined)).toBeNull();
    expect(parseWatchlistPageTabParam(42)).toBeNull();
  });
});
