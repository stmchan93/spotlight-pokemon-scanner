import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useIsFocused } from '@react-navigation/native';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Text } from 'react-native';

import { useTabReselect } from '@/components/tab-pager/use-tab-reselect';

import { renderAppRouter } from '../test-utils';

// The whole file runs with the `new_tab_layout` switch ON (read once at load).
jest.mock('@/lib/new-tab-layout', () => ({ isNewTabLayoutEnabled: () => true }));

let mockIsGuest = false;
jest.mock('@/providers/auth-provider', () => {
  const actual = jest.requireActual('@/providers/auth-provider');
  return {
    ...actual,
    useAuth: () => ({ ...actual.useAuth(), isGuest: mockIsGuest }),
  };
});

const mockReselected = jest.fn();

function makeStub(name: string) {
  return function TabStub() {
    const focused = useIsFocused();
    useTabReselect(() => mockReselected(name));
    return <Text testID={`stub-${name}`}>{focused ? 'focused' : 'blurred'}</Text>;
  };
}

// Pages stubbed; the old tab routes (search/social/wishlist/events) stay REAL
// so their new-layout redirects run.
const STUBS = {
  '(tabs)/index': makeStub('index'),
  '(tabs)/scan': makeStub('scan'),
  '(tabs)/chat': makeStub('chat'),
  '(tabs)/profile': makeStub('profile'),
  '(sheet)/catalog/search': makeStub('catalog-search'),
  '(modal)/login': makeStub('login'),
};

beforeEach(() => {
  mockIsGuest = false;
  mockReselected.mockClear();
  jest.mocked(Haptics.selectionAsync).mockClear();
});

describe('tab pager, new tab layout', () => {
  it('draws HOME · SCAN · CHAT · PROFILE and moves the route on a tap', async () => {
    const app = renderAppRouter('/', STUBS);
    await waitFor(() => expect(screen.getByTestId('stub-index')).toBeTruthy());
    expect(screen.getAllByTestId(/^app-tab-(index|search|scan|wishlist|social|chat|profile)$/).map((n) => n.props.testID))
      .toEqual(['app-tab-index', 'app-tab-scan', 'app-tab-chat', 'app-tab-profile']);

    fireEvent.press(screen.getByTestId('app-tab-chat'));
    await waitFor(() => expect(app.getPathname()).toBe('/chat'));
    fireEvent.press(screen.getByTestId('app-tab-profile'));
    await waitFor(() => expect(app.getPathname()).toBe('/profile'));
  });

  it('re-tapping the active tab is a reselect (scroll to top); every tap ticks once', async () => {
    const app = renderAppRouter('/', STUBS);
    await waitFor(() => expect(screen.getByTestId('stub-index')).toBeTruthy());

    fireEvent.press(screen.getByTestId('app-tab-index'));
    expect(mockReselected).toHaveBeenCalledTimes(1);
    expect(mockReselected).toHaveBeenLastCalledWith('index');
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);

    // Switching tabs is not a reselect, and still one tick.
    fireEvent.press(screen.getByTestId('app-tab-profile'));
    await waitFor(() => expect(app.getPathname()).toBe('/profile'));
    expect(mockReselected).toHaveBeenCalledTimes(1);
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(2);

    fireEvent.press(screen.getByTestId('app-tab-profile'));
    expect(mockReselected).toHaveBeenCalledTimes(2);
    expect(mockReselected).toHaveBeenLastCalledWith('profile');
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['/social', '/', { tab: 'social' }],
    ['/social?tab=events', '/', { tab: 'events' }],
    ['/events', '/', { tab: 'events' }],
    ['/social?tab=yourPosts', '/profile', { tab: 'post' }],
    ['/wishlist', '/profile', { tab: 'watchlist' }],
    ['/wishlist?tab=market', '/profile', { tab: 'watchlist' }],
  ])('redirects %s to %s', async (from, pathname, params) => {
    const app = renderAppRouter(from, STUBS);
    await waitFor(() => expect(app.getPathname()).toBe(pathname));
    expect(app.getSearchParams()).toEqual(params);
  });

  it('turns /search into Home with the Search screen pushed over it', async () => {
    const app = renderAppRouter('/', STUBS);
    await waitFor(() => expect(screen.getByTestId('stub-index')).toBeTruthy());
    act(() => {
      router.push('/search');
    });
    await waitFor(() => expect(app.getPathname()).toBe('/catalog/search'));
    expect(screen.getByTestId('stub-catalog-search')).toBeTruthy();
  });

  // Launch landing (a guest opening on `/` is moved to Scan) is the pure
  // `guestLaunchBlockedPages` rule, tested in new-tab-layout-test: its retry
  // timers are created under renderRouter's fake clock and never fire here.
  it('guest: HOME is open, CHAT and PROFILE ask to sign in', async () => {
    mockIsGuest = true;
    const app = renderAppRouter('/scan', STUBS);
    await waitFor(() => expect(app.getPathname()).toBe('/scan'));

    fireEvent.press(screen.getByTestId('app-tab-chat'));
    await waitFor(() => expect(app.getPathname()).toBe('/login'));
    // Sign-in, not a tab switch: no tick.
    expect(Haptics.selectionAsync).not.toHaveBeenCalled();
    act(() => {
      router.back();
    });
    await waitFor(() => expect(app.getPathname()).toBe('/scan'));

    fireEvent.press(screen.getByTestId('app-tab-profile'));
    await waitFor(() => expect(app.getPathname()).toBe('/login'));
    act(() => {
      router.back();
    });
    await waitFor(() => expect(app.getPathname()).toBe('/scan'));

    fireEvent.press(screen.getByTestId('app-tab-index'));
    await waitFor(() => expect(app.getPathname()).toBe('/'));
  });
});
