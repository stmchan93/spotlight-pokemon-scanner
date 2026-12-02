import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import { Text } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import { useTabsPage } from '@/contexts/tabs-page-context';

import { renderAppRouter } from '../test-utils';

// The real Watchlist tab host (it has an inner pager), with its two pages stubbed.
jest.mock('@/features/wishlist/screens/wishlist-screen', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  return { WatchlistPage: () => <MockText>watchlist page</MockText> };
});
jest.mock('@/features/market/screens/market-analytics-page', () => {
  const { Text: MockText } = jest.requireActual('react-native');
  return { MarketAnalyticsPage: () => <MockText>market page</MockText> };
});

/** A tab stub that reports what the pager tells it: navigation focus + activePage. */
function makeStub(name: string) {
  return function TabStub() {
    const focused = useIsFocused();
    const { activePage } = useTabsPage();
    return (
      <Text testID={`stub-${name}`}>
        {`${focused ? 'focused' : 'blurred'}:${activePage}`}
      </Text>
    );
  };
}

const STUBS = {
  '(tabs)/index': makeStub('index'),
  '(tabs)/search': makeStub('search'),
  '(tabs)/scan': makeStub('scan'),
  '(tabs)/wishlist': makeStub('wishlist'),
  '(tabs)/social': makeStub('social'),
};

// Off-screen pages are hidden from accessibility, so include hidden elements.
type TestNode = ReturnType<typeof screen.getByTestId>;

const stubText = (name: string) =>
  screen.getByTestId(`stub-${name}`, { includeHiddenElements: true }).props.children as string;

describe('tab pager <-> expo-router', () => {
  it('hides the tab bar while the page asks (binder review covers its footer)', async () => {
    // Required lazily: importing the pager module at the top of this file loads
    // gesture-handler before the test environment's mock is in place.
    const { useTabPagerHideBar } = require('@/components/tab-pager/tab-pager-page-context');
    function HidingScan() {
      useTabPagerHideBar(true);
      return <Text testID="stub-scan">hiding</Text>;
    }
    const app = renderAppRouter('/scan', { ...STUBS, '(tabs)/scan': HidingScan });
    await waitFor(() => expect(app.getPathname()).toBe('/scan'));
    await waitFor(() => expect(screen.queryByTestId('app-tab-bar')).not.toBeOnTheScreen());
  });

  it('draws the same blur under the bar on every tab page, and none on Scan', async () => {
    renderAppRouter('/', STUBS);
    await waitFor(() => expect(screen.getByTestId('stub-index')).toBeTruthy());
    for (const path of ['/scan', '/search', '/wishlist', '/social'] as const) {
      act(() => {
        router.push(path);
      });
    }
    await waitFor(() => expect(screen.getByTestId('stub-social', { includeHiddenElements: true })).toBeTruthy());
    const backdropOn = (page: string) =>
      screen.getByTestId(`tab-pager-page-${page}`, { includeHiddenElements: true })
        .findAll((node: { props: { testID?: string } }) => node.props.testID === 'tab-bar-backdrop-blur').length > 0;
    expect(['index', 'search', 'wishlist', 'social'].map(backdropOn)).toEqual([true, true, true, true]);
    expect(backdropOn('scan')).toBe(false);
  });

  it('drops the blur on a page that asks (an edit bar sits above the tab bar)', async () => {
    const { useTabPagerHideBackdrop } = require('@/components/tab-pager/tab-pager-page-context');
    function EditingSearch() {
      useTabPagerHideBackdrop(true);
      return <Text testID="stub-search">editing</Text>;
    }
    renderAppRouter('/search', { ...STUBS, '(tabs)/search': EditingSearch });
    await waitFor(() => expect(screen.getByTestId('stub-search')).toBeTruthy());
    await waitFor(() =>
      expect(
        screen.getByTestId('tab-pager-page-search').findAll((node: { props: { testID?: string } }) => node.props.testID === 'tab-bar-backdrop-blur'),
      ).toHaveLength(0),
    );
    expect(screen.getByTestId('app-tab-bar')).toBeTruthy();
  });

  it('opens on the route the URL names, mounting only that page', async () => {
    const app = renderAppRouter('/social', STUBS);
    await waitFor(() => expect(app.getPathname()).toBe('/social'));
    expect(stubText('social')).toBe('focused:portfolio');
    // Lazy: nothing else has been visited.
    expect(screen.queryByTestId('stub-index')).toBeNull();
    expect(screen.queryByTestId('stub-scan')).toBeNull();
    // The bar is ours and says which page is selected.
    expect(screen.getByTestId('app-tab-social').props.accessibilityState).toEqual({ selected: true });
  });

  it('moves the strip when the route changes (router.push to a tab)', async () => {
    const app = renderAppRouter('/', STUBS);
    await waitFor(() => expect(screen.getByTestId('stub-index')).toBeTruthy());

    act(() => {
      router.push('/search');
    });
    await waitFor(() => expect(app.getPathname()).toBe('/search'));
    expect(stubText('search')).toBe('focused:portfolio');
    // Visited pages stay mounted, and lose focus.
    expect(stubText('index')).toBe('blurred:scanner');
    expect(screen.getByTestId('app-tab-search').props.accessibilityState).toEqual({ selected: true });
  });

  it('updates the route when a bar item is tapped', async () => {
    const app = renderAppRouter('/', STUBS);
    await waitFor(() => expect(screen.getByTestId('stub-index')).toBeTruthy());

    fireEvent.press(screen.getByTestId('app-tab-social'));
    await waitFor(() => expect(app.getPathname()).toBe('/social'));
    expect(stubText('social')).toBe('focused:portfolio');
  });

  it('jumps (no slide) for launch routing before the user has touched the strip', async () => {
    const app = renderAppRouter('/', STUBS);
    await waitFor(() => expect(screen.getByTestId('stub-index')).toBeTruthy());
    const withTiming = jest.spyOn(Reanimated, 'withTiming');

    // A redirect / deep link nobody tapped: the strip must not play a swipe.
    act(() => {
      router.navigate('/search');
    });
    await waitFor(() => expect(app.getPathname()).toBe('/search'));
    expect(withTiming).not.toHaveBeenCalled();
    withTiming.mockRestore();
  });

  it('keeps the camera off until the strip has SETTLED on Scan', async () => {
    const app = renderAppRouter('/', STUBS);
    await waitFor(() => expect(screen.getByTestId('stub-index')).toBeTruthy());

    // Hold the slide mid-flight: the route has changed, the strip has not arrived.
    let finishSlide: ((finished: boolean) => void) | undefined;
    const withTiming = jest
      .spyOn(Reanimated, 'withTiming')
      .mockImplementation(((toValue: number, _config: unknown, callback?: (finished: boolean) => void) => {
        finishSlide = callback;
        return toValue;
      }) as never);

    fireEvent.press(screen.getByTestId('app-tab-scan'));
    await waitFor(() => expect(app.getPathname()).toBe('/scan'));
    // Focused route, but not live: `activePage` is what gates the camera.
    expect(stubText('scan')).toBe('focused:portfolio');

    act(() => finishSlide?.(true));
    expect(stubText('scan')).toBe('focused:scanner');
    withTiming.mockRestore();
  });

  it('slides the strip on a tap, but jumps it rather than sweep the camera page past', async () => {
    const app = renderAppRouter('/', STUBS);
    await waitFor(() => expect(screen.getByTestId('stub-index')).toBeTruthy());
    const withTiming = jest.spyOn(Reanimated, 'withTiming');

    // Adjacent: slides.
    fireEvent.press(screen.getByTestId('app-tab-search'));
    await waitFor(() => expect(app.getPathname()).toBe('/search'));
    expect(withTiming).toHaveBeenCalledWith(1, expect.anything(), expect.any(Function));
    withTiming.mockClear();

    // Search -> Social would cross Scan: the strip jumps, live at once.
    fireEvent.press(screen.getByTestId('app-tab-social'));
    await waitFor(() => expect(app.getPathname()).toBe('/social'));
    expect(withTiming).not.toHaveBeenCalled();
    expect(stubText('social')).toBe('focused:portfolio');
    withTiming.mockRestore();
  });

  it('turns the bar dark on Scan by blending, not by swapping bars', async () => {
    renderAppRouter('/scan', STUBS);
    await waitFor(() => expect(screen.getByTestId('stub-scan')).toBeTruthy());
    // One bar everywhere; the scanner slab is a layer of it.
    expect(screen.getAllByTestId('app-tab-bar')).toHaveLength(1);
    expect(screen.getByTestId('app-tab-bar-dark')).toBeTruthy();
  });

  it('opens /wishlist as the WATCHLIST page of the strip', async () => {
    const app = renderAppRouter('/wishlist', STUBS);
    await waitFor(() => expect(screen.getByTestId('stub-wishlist')).toBeTruthy());
    expect(app.getPathname()).toBe('/wishlist');
    expect(stubText('wishlist')).toBe('focused:portfolio');
    expect(screen.getByTestId('app-tab-wishlist').props.accessibilityState).toEqual({ selected: true });
    fireEvent.press(screen.getByTestId('app-tab-social'));
    await waitFor(() => expect(app.getPathname()).toBe('/social'));
  });

  it('a tab swipe never pages the destination tab\'s inner pager (Social -> Watchlist stays on WATCHLIST)', async () => {
    // Required lazily: loading gesture-handler before the router harness breaks its setup.
    const { WatchlistTabScreen } = jest.requireActual('@/features/wishlist/screens/watchlist-tab-screen');
    const { GestureDetector } = jest.requireActual<typeof import('react-native-gesture-handler')>('react-native-gesture-handler');
    const app = renderAppRouter('/wishlist', { ...STUBS, '(tabs)/wishlist': () => <WatchlistTabScreen /> });
    const watchlistTab = () => screen.getByTestId('watchlist-tab-tabs-tab-watchlist', { includeHiddenElements: true });
    await waitFor(() => expect(watchlistTab().props.accessibilityState).toEqual(expect.objectContaining({ selected: true })));
    fireEvent.press(screen.getByTestId('app-tab-social'));
    await waitFor(() => expect(app.getPathname()).toBe('/social'));

    // Drive the strip's own Pan (RNGH's jest utils don't fire touch events).
    const pager = screen.UNSAFE_getAllByType(GestureDetector).find(
      (detector: TestNode) => detector.findAll((node: TestNode) => node.props.testID === 'tab-pager-strip').length > 0,
    );
    const handlers = (pager?.props.gesture as { handlers: Record<string, (...args: unknown[]) => void> }).handlers;
    const stateManager = { activate: jest.fn(), begin: jest.fn(), end: jest.fn(), fail: jest.fn() };
    const touch = (x: number) => ({ absoluteX: x, absoluteY: 400, id: 0, x, y: 400 });
    act(() => {
      handlers.onTouchesDown!({ allTouches: [touch(40)], changedTouches: [touch(40)], numberOfTouches: 1 }, stateManager);
      // Rightward drag = the previous tab, Watchlist.
      handlers.onTouchesMove!({ allTouches: [touch(80)], changedTouches: [touch(80)], numberOfTouches: 1 }, stateManager);
    });
    expect(stateManager.fail).not.toHaveBeenCalled();
    expect(stateManager.activate).toHaveBeenCalled();
    act(() => {
      handlers.onStart!({ translationX: 40, velocityX: 0 });
      handlers.onUpdate!({ translationX: 300, velocityX: 1200 });
      handlers.onEnd!({ translationX: 300, velocityX: 1200 }, true);
    });

    await waitFor(() => expect(app.getPathname()).toBe('/wishlist'));
    // Not MARKET ANALYTICS: it used to land on the "near edge" inner page.
    expect(watchlistTab().props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    expect(screen.getByTestId('watchlist-tab-tabs-tab-market', { includeHiddenElements: true }).props.accessibilityState)
      .toEqual(expect.objectContaining({ selected: false }));
  });

  it('redirects /events onto Social, opening its Events page', async () => {
    const app = renderAppRouter('/events', STUBS);
    await waitFor(() => expect(app.getPathname()).toBe('/social'));
    expect(app.getSearchParams().tab).toBe('events');
    expect(stubText('social')).toBe('focused:portfolio');
  });

  it('redirects /you onto the Home page', async () => {
    const app = renderAppRouter('/you', STUBS);
    await waitFor(() => expect(app.getPathname()).toBe('/'));
    expect(stubText('index')).toBe('focused:portfolio');
  });
});
