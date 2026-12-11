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

// The pages are their own agents' work; here only which one is shown matters.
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

  it('opens on FOR YOU and switches between FOR YOU · CARD SHOWS (no OVERVIEW)', () => {
    renderWithProviders(<HomeScreen />);
    // Labels FOR YOU / CARD SHOWS, values still `social` / `events` (Figma 7347:6232).
    expect(screen.getByTestId('home-tabs-tab-social')).toHaveTextContent('FOR YOU');
    expect(screen.getByTestId('home-tabs-tab-events')).toHaveTextContent('CARD SHOWS');
    expect(screen.queryByTestId('home-tabs-tab-overview')).toBeNull();
    expect(screen.getByTestId('home-tabs-tab-social').props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByTestId('page-social')).toBeTruthy();
    // Lazy: unvisited pages are not mounted.
    expect(screen.queryByTestId('page-events')).toBeNull();

    fireEvent.press(screen.getByTestId('home-tabs-tab-events'));
    expect(visible('home-page-events')).toBe(true);
    // Visited pages stay mounted, hidden.
    expect(visible('home-page-social')).toBe(false);
  });

  it('reports home_tab_viewed for the first tab and each switch, once per tab change', () => {
    renderWithProviders(<HomeScreen />);
    const tabViews = () => mockCapturePostHogEvent.mock.calls.filter(([event]) => event === 'home_tab_viewed');
    expect(tabViews()).toEqual([['home_tab_viewed', { tab: 'social' }]]);
    fireEvent.press(screen.getByTestId('home-tabs-tab-social'));
    fireEvent.press(screen.getByTestId('home-tabs-tab-events'));
    fireEvent.press(screen.getByTestId('home-tabs-tab-social'));
    expect(tabViews()).toEqual([
      ['home_tab_viewed', { tab: 'social' }],
      ['home_tab_viewed', { tab: 'events' }],
      ['home_tab_viewed', { tab: 'social' }],
    ]);
  });

  it('ticks once per top-tab switch, never for the tab already shown', () => {
    renderWithProviders(<HomeScreen />);
    fireEvent.press(screen.getByTestId('home-tabs-tab-social'));
    expect(Haptics.impactAsync).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('home-tabs-tab-events'));
    expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByTestId('home-tabs-tab-social'));
    expect(Haptics.impactAsync).toHaveBeenCalledTimes(2);
  });

  it('a link selecting a top tab does not tick', () => {
    renderWithProviders(<HomeScreen requestedTab="events" />);
    expect(screen.getByTestId('home-tabs-tab-events').props.accessibilityState).toEqual({ selected: true });
    expect(Haptics.impactAsync).not.toHaveBeenCalled();
  });

  it('lets only the visible page answer a HOME tab reselect', () => {
    renderWithProviders(<HomeScreen />);
    const active = () =>
      screen.getByTestId('page-social-reselect-active', { includeHiddenElements: true }).props.children;
    expect(active()).toBe('true');
    fireEvent.press(screen.getByTestId('home-tabs-tab-events'));
    expect(active()).toBe('false');
  });

  it('selects a requested tab and hands the request back', () => {
    const handled = jest.fn();
    renderWithProviders(<HomeScreen onRequestedTabHandled={handled} requestedTab="events" />);
    expect(screen.getByTestId('home-tabs-tab-events').props.accessibilityState).toEqual({ selected: true });
    expect(handled).toHaveBeenCalled();
  });

  it('guest: CARD SHOWS only — FOR YOU, search and the bell ask to sign in', () => {
    mockIsGuest = true;
    renderWithProviders(<HomeScreen requestedTab="social" />);
    expect(screen.getByTestId('home-tabs-tab-events').props.accessibilityState).toEqual({ selected: true });
    expect(screen.getByTestId('page-events')).toBeTruthy();
    expect(screen.queryByTestId('page-social')).toBeNull();
    // The requested Social tab asked for sign-in instead.
    expect(mockPush).toHaveBeenCalledWith('/login');

    mockPush.mockClear();
    fireEvent.press(screen.getByTestId('home-tabs-tab-social'));
    fireEvent.press(screen.getByTestId('home-search'));
    fireEvent.press(screen.getByTestId('home-notifications'));
    expect(mockPush.mock.calls).toEqual([['/login'], ['/login'], ['/login']]);
    expect(screen.getByTestId('home-tabs-tab-events').props.accessibilityState).toEqual({ selected: true });
  });
});
