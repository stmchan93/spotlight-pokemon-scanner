import { act, fireEvent, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { AccessibilityInfo, StyleSheet } from 'react-native';

import { HOME_SEARCH_LABEL, HomeScreen } from '@/features/home/screens/home-screen';

import { renderWithProviders } from '../../test-utils';

const mockPush = jest.fn();
const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: () => ({ push: mockPush, navigate: mockNavigate, back: jest.fn(), replace: jest.fn() }),
}));

let mockIsGuest = false;
jest.mock('@/providers/auth-provider', () => ({
  ...jest.requireActual('@/providers/auth-provider'),
  useAuth: () => ({ accessToken: null, currentUser: null, ensureGuestSession: jest.fn(), isGuest: mockIsGuest }),
}));

const mockCapturePostHogEvent = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  ...jest.requireActual('@/lib/observability/posthog'),
  capturePostHogEvent: (...args: unknown[]) => mockCapturePostHogEvent(...args),
}));

let mockUnread = 0;
jest.mock('@/features/social/use-unread-notification-count', () => ({
  useUnreadNotificationCount: () => mockUnread,
}));

// The three pages are their own agents' work; here only which one is shown matters.
jest.mock('@/features/home/pages/overview-page', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    OverviewPage: (props: Record<string, () => void>) => (
      <>
        <Text testID="page-overview">overview</Text>
        <Text onPress={props.onOpenCollection} testID="overview-open-collection">collection</Text>
        <Text onPress={props.onViewAllCards} testID="overview-view-all-cards">cards</Text>
        <Text onPress={props.onViewAllShows} testID="overview-view-all-shows">shows</Text>
      </>
    ),
  };
});
jest.mock('@/features/home/pages/social-page', () => {
  const { Text } = jest.requireActual('react-native');
  const { useContext } = jest.requireActual('react');
  const { TabReselectActiveContext } = jest.requireActual('@/components/tab-pager/use-tab-reselect');
  return {
    SocialPage: () => (
      <>
        <Text testID="page-social">social</Text>
        <Text testID="page-social-reselect-active">{String(useContext(TabReselectActiveContext))}</Text>
      </>
    ),
  };
});
jest.mock('@/features/home/pages/events-page', () => {
  const { Text } = jest.requireActual('react-native');
  return { HomeEventsPage: () => <Text testID="page-events">events</Text> };
});

const visible = (testID: string) =>
  StyleSheet.flatten(screen.getByTestId(testID, { includeHiddenElements: true }).props.style).display !== 'none';

beforeEach(() => {
  jest.clearAllMocks();
  mockIsGuest = false;
  mockUnread = 0;
});

describe('HomeScreen (new tab layout)', () => {
  it('draws the AI search pill and opens the existing Search screen', () => {
    renderWithProviders(<HomeScreen />);
    expect(screen.getByText(HOME_SEARCH_LABEL)).toBeTruthy();
    expect(HOME_SEARCH_LABEL).toBe('Search or ask anything…');
    expect(screen.getByTestId('home-search').props.accessibilityLabel).toBe('Search or ask anything');
    // The gradient ring is drawn once the pill has a width.
    act(() => {
      fireEvent(screen.getByTestId('home-search'), 'layout', { nativeEvent: { layout: { width: 301, height: 44 } } });
    });
    expect(screen.getByTestId('home-search-ai-ring')).toBeTruthy();
    fireEvent.press(screen.getByTestId('home-search'));
    expect(mockPush).toHaveBeenCalledWith('/catalog/search');
  });

  describe('AI pill example hints (owner 2026-12-06)', () => {
    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    it('cycles example queries every few seconds, keeping a fixed screen-reader label', async () => {
      jest.useFakeTimers();
      jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
      renderWithProviders(<HomeScreen />);
      await act(async () => {});
      expect(screen.getByText('Search or ask anything…')).toBeTruthy();

      act(() => jest.advanceTimersByTime(3500));
      expect(screen.getByText('Try “cute Eevee cards under $20”')).toBeTruthy();
      act(() => jest.advanceTimersByTime(3500));
      expect(screen.getByText('Try “Pokémon eating food”')).toBeTruthy();
      expect(screen.getByTestId('home-search').props.accessibilityLabel).toBe('Search or ask anything');
    });

    it('holds the static placeholder under Reduce Motion', async () => {
      jest.useFakeTimers();
      jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
      renderWithProviders(<HomeScreen />);
      await act(async () => {});

      act(() => jest.advanceTimersByTime(3500 * 3));
      expect(screen.getByText('Search or ask anything…')).toBeTruthy();
      expect(screen.queryByText(/^Try /)).toBeNull();
    });
  });

  it('badges the bell with the unread count and opens Notifications', () => {
    mockUnread = 3;
    renderWithProviders(<HomeScreen />);
    expect(screen.getByTestId('home-notifications-badge')).toHaveTextContent('3');
    fireEvent.press(screen.getByTestId('home-notifications'));
    expect(mockPush).toHaveBeenCalledWith('/notifications');
  });

  it('opens on OVERVIEW and switches between OVERVIEW · SOCIAL · SHOW', () => {
    renderWithProviders(<HomeScreen />);
    // Label SHOW, value still `events` (Figma 7073:24819).
    expect(screen.getByTestId('home-tabs-tab-events')).toHaveTextContent('CARD SHOWS');
    expect(screen.getByTestId('home-tabs-tab-overview').props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByTestId('page-overview')).toBeTruthy();
    // Lazy: unvisited pages are not mounted.
    expect(screen.queryByTestId('page-social')).toBeNull();

    fireEvent.press(screen.getByTestId('home-tabs-tab-social'));
    expect(visible('home-page-social')).toBe(true);
    // Visited pages stay mounted, hidden.
    expect(visible('home-page-overview')).toBe(false);

    fireEvent.press(screen.getByTestId('home-tabs-tab-events'));
    expect(visible('home-page-events')).toBe(true);
  });

  it('reports home_tab_viewed for the first tab and each switch, once per tab change', () => {
    renderWithProviders(<HomeScreen />);
    const tabViews = () => mockCapturePostHogEvent.mock.calls.filter(([event]) => event === 'home_tab_viewed');
    expect(tabViews()).toEqual([['home_tab_viewed', { tab: 'overview' }]]);
    fireEvent.press(screen.getByTestId('home-tabs-tab-overview'));
    fireEvent.press(screen.getByTestId('home-tabs-tab-social'));
    fireEvent.press(screen.getByTestId('home-tabs-tab-events'));
    expect(tabViews()).toEqual([
      ['home_tab_viewed', { tab: 'overview' }],
      ['home_tab_viewed', { tab: 'social' }],
      ['home_tab_viewed', { tab: 'events' }],
    ]);
  });

  it('ticks once per top-tab switch, never for the tab already shown', () => {
    renderWithProviders(<HomeScreen />);
    fireEvent.press(screen.getByTestId('home-tabs-tab-overview'));
    expect(Haptics.selectionAsync).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('home-tabs-tab-social'));
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByTestId('home-tabs-tab-events'));
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(2);
  });

  it('a link selecting a top tab does not tick', () => {
    renderWithProviders(<HomeScreen requestedTab="events" />);
    expect(screen.getByTestId('home-tabs-tab-events').props.accessibilityState).toEqual({ selected: true });
    expect(Haptics.selectionAsync).not.toHaveBeenCalled();
  });

  it('lets only the visible page answer a HOME tab reselect', () => {
    renderWithProviders(<HomeScreen />);
    fireEvent.press(screen.getByTestId('home-tabs-tab-social'));
    const active = () =>
      screen.getByTestId('page-social-reselect-active', { includeHiddenElements: true }).props.children;
    expect(active()).toBe('true');
    fireEvent.press(screen.getByTestId('home-tabs-tab-overview'));
    expect(active()).toBe('false');
  });

  it('wires Overview: ↗ to PROFILE → Collection, TRENDING VIEW ALL to Trending, shows to EVENTS', () => {
    renderWithProviders(<HomeScreen />);
    fireEvent.press(screen.getByTestId('overview-open-collection'));
    expect(mockNavigate).toHaveBeenCalledWith('/profile?tab=collection');
    fireEvent.press(screen.getByTestId('overview-view-all-cards'));
    expect(mockPush).toHaveBeenCalledWith('/trending');
    fireEvent.press(screen.getByTestId('overview-view-all-shows'));
    expect(screen.getByTestId('home-tabs-tab-events').props.accessibilityState).toEqual({ selected: true });
  });

  it('selects a requested tab and hands the request back', () => {
    const handled = jest.fn();
    renderWithProviders(<HomeScreen onRequestedTabHandled={handled} requestedTab="events" />);
    expect(screen.getByTestId('home-tabs-tab-events').props.accessibilityState).toEqual({ selected: true });
    expect(handled).toHaveBeenCalled();
  });

  it('guest: EVENTS only — the other tabs, search and the bell ask to sign in', () => {
    mockIsGuest = true;
    renderWithProviders(<HomeScreen requestedTab="social" />);
    expect(screen.getByTestId('home-tabs-tab-events').props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByTestId('page-events')).toBeTruthy();
    expect(screen.queryByTestId('page-overview')).toBeNull();
    expect(screen.queryByTestId('page-social')).toBeNull();
    // The requested Social tab asked for sign-in instead.
    expect(mockPush).toHaveBeenCalledWith('/login');

    mockPush.mockClear();
    fireEvent.press(screen.getByTestId('home-tabs-tab-overview'));
    fireEvent.press(screen.getByTestId('home-search'));
    fireEvent.press(screen.getByTestId('home-notifications'));
    expect(mockPush.mock.calls).toEqual([['/login'], ['/login'], ['/login']]);
    expect(screen.getByTestId('home-tabs-tab-events').props.accessibilityState).toEqual({ selected: true });
  });
});
