/**
 * PERF HARNESS — renders per interaction on the bottom-tab pager and the
 * Profile sub-tabs (owner report 2026-12-08: "scrolling / tapping tabs is kinda
 * slow"). Real Home / Watchlist / Chat / Profile routes on the mock repository with a
 * 300-card collection; Scan is a stub (the camera is its own concern).
 *
 * It records, per interaction: commits of each mounted route subtree
 * (`<Profiler>`), renders of the heavy screens and of the collection rows, and
 * which repository loaders fired. `actualDuration` is printed as a RELATIVE
 * signal only. Set PERF_LOG=1 to print the table.
 *
 * The assertions are ceilings that lock in the 2026-12-08 fixes; loosen one
 * only with a measured reason.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Profiler, createElement, memo, type ComponentType } from 'react';
import { Text } from 'react-native';

import { MockSpotlightRepository, mockInventoryEntries } from '@spotlight/api-client';

import { renderAppRouter } from '../test-utils';

jest.mock('@/lib/new-tab-layout', () => ({ isNewTabLayoutEnabled: () => true }));

// ── Render counters ─────────────────────────────────────────────────────────
const mockRenders: Record<string, number> = {};
const mockDurations: Record<string, number> = {};

function mockCountRenders<P extends object>(name: string, component: ComponentType<P>): ComponentType<P> {
  const react = jest.requireActual('react');
  // Call the function component INSIDE the counter so its own state updates
  // count too (a wrapper would only see parent-driven renders). A memo
  // boundary stays a memo boundary: count inside it.
  const memoType = component as unknown as { $$typeof?: symbol; type?: (props: P) => unknown; compare?: never };
  const isMemo = memoType.$$typeof === Symbol.for('react.memo') && typeof memoType.type === 'function';
  const render = (isMemo ? memoType.type : component) as (props: P) => unknown;
  const counted = (props: P) => {
    mockRenders[name] = (mockRenders[name] ?? 0) + 1;
    return render(props);
  };
  return isMemo ? react.memo(counted, memoType.compare) : counted as unknown as ComponentType<P>;
}

jest.mock('@/features/portfolio/screens/portfolio-screen', () => {
  const actual = jest.requireActual('@/features/portfolio/screens/portfolio-screen');
  return { ...actual, PortfolioScreen: mockCountRenders('PortfolioScreen', actual.PortfolioScreen) };
});
jest.mock('@/features/home/pages/overview-page', () => {
  const actual = jest.requireActual('@/features/home/pages/overview-page');
  return { ...actual, OverviewPage: mockCountRenders('OverviewPage', actual.OverviewPage) };
});
jest.mock('@/features/home/screens/home-screen', () => {
  const actual = jest.requireActual('@/features/home/screens/home-screen');
  return { ...actual, HomeScreen: mockCountRenders('HomeScreen', actual.HomeScreen) };
});
jest.mock('@/features/assistant/screens/assistant-screen', () => {
  const actual = jest.requireActual('@/features/assistant/screens/assistant-screen');
  return { ...actual, AssistantScreen: mockCountRenders('AssistantScreen', actual.AssistantScreen) };
});
jest.mock('@/features/portfolio/components/collection-masonry-grid', () => {
  const actual = jest.requireActual('@/features/portfolio/components/collection-masonry-grid');
  return {
    ...actual,
    CollectionGridRow: mockCountRenders('CollectionGridRow', actual.CollectionGridRow),
    CollectionGridSingleRow: mockCountRenders('CollectionGridSingleRow', actual.CollectionGridSingleRow),
  };
});
jest.mock('@/features/portfolio/components/collection-list-view', () => {
  const actual = jest.requireActual('@/features/portfolio/components/collection-list-view');
  return { ...actual, CollectionListRow: mockCountRenders('CollectionListRow', actual.CollectionListRow) };
});

function onRender(id: string, _phase: string, actualDuration: number) {
  mockRenders[`route:${id}`] = (mockRenders[`route:${id}`] ?? 0) + 1;
  mockDurations[id] = (mockDurations[id] ?? 0) + actualDuration;
}

function profiled(id: string, Route: ComponentType<object>) {
  return function ProfiledRoute(props: object) {
    return createElement(Profiler, { id, onRender }, createElement(Route, props));
  };
}

const ScanStub = memo(function ScanStub() {
  return <Text testID="stub-scan">scan</Text>;
});

// ── Loader spies ────────────────────────────────────────────────────────────
const loaderCalls: Record<string, number> = {};
const proto = MockSpotlightRepository.prototype as unknown as Record<string, unknown>;
for (const name of Object.getOwnPropertyNames(proto)) {
  const value = proto[name];
  if (name === 'constructor' || typeof value !== 'function') continue;
  // Internal helpers called by other methods would double count.
  if (/^(inventoryEntriesForQuery|build|seed|clone)/.test(name)) continue;
  const original = value as (...args: unknown[]) => unknown;
  proto[name] = function spied(this: unknown, ...args: unknown[]) {
    loaderCalls[name] = (loaderCalls[name] ?? 0) + 1;
    return original.apply(this, args);
  };
}

// ── 300-card collection ─────────────────────────────────────────────────────
const seeds = mockInventoryEntries.slice();
for (let index = 0; mockInventoryEntries.length < 300; index += 1) {
  const seed = seeds[index % seeds.length]!;
  mockInventoryEntries.push({ ...seed, id: `${seed.id}-perf-${index}` });
}

function reset() {
  for (const key of Object.keys(mockRenders)) delete mockRenders[key];
  for (const key of Object.keys(mockDurations)) delete mockDurations[key];
  for (const key of Object.keys(loaderCalls)) delete loaderCalls[key];
}

type Snapshot = { renders: Record<string, number>; loaders: Record<string, number>; ms: Record<string, number> };
function snapshot(): Snapshot {
  const ms: Record<string, number> = {};
  for (const [key, value] of Object.entries(mockDurations)) ms[key] = Math.round(value * 10) / 10;
  return { renders: { ...mockRenders }, loaders: { ...loaderCalls }, ms };
}

async function settle() {
  // Let effects, InteractionManager tasks and the mock repository's promises land.
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

const results: Record<string, Snapshot> = {};
async function measure(label: string, run: () => void | Promise<void>) {
  reset();
  await act(async () => {
    await run();
  });
  await settle();
  results[label] = snapshot();
  return results[label]!;
}

afterAll(() => {
  if (process.env.PERF_LOG) {

    console.log(JSON.stringify(results, null, 2));
  }
});

const ROUTES = {
  '(tabs)/index': profiled('home', require('@/app/(tabs)/index').default),
  '(tabs)/wishlist': profiled('watchlist', require('@/app/(tabs)/wishlist').default),
  '(tabs)/chat': profiled('chat', require('@/app/(tabs)/chat').default),
  '(tabs)/profile': profiled('profile', require('@/app/(tabs)/profile').default),
  '(tabs)/scan': profiled('scan', ScanStub),
};

jest.setTimeout(60_000);

describe('tab switching render counts (perf harness)', () => {
  it('measures bottom-tab taps, a swipe settle, Profile sub-tabs and page scroll', async () => {
    const app = renderAppRouter('/', ROUTES);
    await waitFor(() => expect(screen.getByTestId('home-screen')).toBeTruthy());
    await settle();

    // Mount Watchlist once so the steps below don't count its first visit.
    for (const tab of ['wishlist', 'index']) {
      fireEvent.press(screen.getByTestId(`app-tab-${tab}`));
      await settle();
    }

    // (b) a settled SWIPE: Home -> Chat (Home's right-hand neighbour; Scan sits
    // in the middle), measured BEFORE Chat / Profile are otherwise visited — the
    // swipe is Chat's first mount. The harness's swipe always starts at page 0
    // (fireGestureHandler skips onTouchesDown). RNGH is required here, not imported: loaded before expo-router's
    // testing-library mocks it, GestureHandlerRootView throws. Run after Chat or
    // Profile have been visited and frozen, this settle sends jest's act() into an
    // endless re-render of a react-freeze'd page and OOMs (a test-environment
    // artifact: it reproduces with every route stubbed).
    const { State } = jest.requireActual<typeof import('react-native-gesture-handler')>('react-native-gesture-handler');
    const { fireGestureHandler, getByGestureTestId } = jest.requireActual<
      typeof import('react-native-gesture-handler/jest-utils')
    >('react-native-gesture-handler/jest-utils');
    const swipe = await measure('swipe home->chat', () => {
      fireGestureHandler(getByGestureTestId('tab-pager-pan'), [
        { state: State.BEGAN, translationX: 0 },
        { state: State.ACTIVE, translationX: -10 },
        { translationX: -250, velocityX: -900 },
        { state: State.END, translationX: -300, velocityX: -900 },
      ]);
    });
    expect(app.getPathname()).toBe('/chat');

    fireEvent.press(screen.getByTestId('app-tab-index'));
    await settle();

    // Mount every page once (first visits are not the steady state we care about).
    for (const tab of ['profile', 'chat', 'index']) {
      fireEvent.press(screen.getByTestId(`app-tab-${tab}`));
      await settle();
    }
    expect(app.getPathname()).toBe('/');

    // (a) bottom-tab TAPS between mounted pages.
    const tapToProfile = await measure('tap home->profile', () => {
      fireEvent.press(screen.getByTestId('app-tab-profile'));
    });
    expect(app.getPathname()).toBe('/profile');
    const tapToHome = await measure('tap profile->home', () => {
      fireEvent.press(screen.getByTestId('app-tab-index'));
    });
    const tapToChat = await measure('tap home->chat', () => {
      fireEvent.press(screen.getByTestId('app-tab-chat'));
    });
    await measure('tap chat->home', () => {
      fireEvent.press(screen.getByTestId('app-tab-index'));
    });
    const tapToWatchlist = await measure('tap home->watchlist', () => {
      fireEvent.press(screen.getByTestId('app-tab-wishlist'));
    });
    expect(app.getPathname()).toBe('/wishlist');
    await measure('tap watchlist->home', () => {
      fireEvent.press(screen.getByTestId('app-tab-index'));
    });

    // (c) Profile SUB-TABS.
    fireEvent.press(screen.getByTestId('app-tab-profile'));
    await settle();
    // First visits mount the lazy pages; measure the second round.
    for (const tab of ['post', 'masterset', 'events', 'collection']) {
      fireEvent.press(screen.getByTestId(`portfolio-profile-tabs-tab-${tab}`));
      await settle();
    }
    const subTab = await measure('profile sub-tab collection->post', () => {
      fireEvent.press(screen.getByTestId('portfolio-profile-tabs-tab-post'));
    });
    await measure('profile sub-tab post->collection', () => {
      fireEvent.press(screen.getByTestId('portfolio-profile-tabs-tab-collection'));
    });

    // (d) page SCROLL (collapse) on the Collection list: 10 frames.
    const scroll = await measure('collection scroll x10', () => {
      const list = screen.getByTestId('portfolio-scroll-view');
      for (let y = 40; y <= 400; y += 40) {
        fireEvent.scroll(list, {
          nativeEvent: {
            contentInset: { bottom: 0, left: 0, right: 0, top: 0 },
            contentOffset: { x: 0, y },
            contentSize: { height: 20_000, width: 393 },
            layoutMeasurement: { height: 852, width: 393 },
          },
        });
      }
    });

    // Ceilings (2026-12-08 fixes; before → after in the comments). See the file header.
    const rows = (snap: { renders: Record<string, number> }) =>
      (snap.renders.CollectionGridRow ?? 0) + (snap.renders.CollectionGridSingleRow ?? 0) + (snap.renders.CollectionListRow ?? 0);
    const tapToChatBack = results['tap chat->home']!;
    const subTabBack = results['profile sub-tab post->collection']!;
    const tapToWatchlistBack = results['tap watchlist->home']!;
    // Collection rows never re-render on a tab switch, sub-tab switch or scroll (was 10-20 per step in jest's 10-row window).
    for (const snap of [
      tapToProfile, tapToHome, tapToChat, tapToChatBack, tapToWatchlist, tapToWatchlistBack, swipe, subTab, subTabBack, scroll,
    ]) {
      expect(rows(snap)).toBe(0);
    }
    // Profile re-renders only for its own active flip / deferred updates (was 2 / 1 / 1).
    expect(tapToProfile.renders.PortfolioScreen ?? 0).toBeLessThanOrEqual(2);
    expect(tapToHome.renders.PortfolioScreen ?? 0).toBeLessThanOrEqual(1);
    expect(tapToChat.renders.PortfolioScreen ?? 0).toBeLessThanOrEqual(1);
    expect(swipe.renders.PortfolioScreen ?? 0).toBe(0);
    // Returning to Home re-renders neither Home nor Overview (was Home 3, Overview 2).
    expect(tapToHome.renders.HomeScreen ?? 0).toBe(0);
    expect(tapToHome.renders.OverviewPage ?? 0).toBe(0);
    expect(tapToChatBack.renders.OverviewPage ?? 0).toBe(0);
    expect(swipe.renders.OverviewPage ?? 0).toBe(0);
    // A Profile sub-tab revisit reads nothing.
    expect(subTab.loaders).toEqual({});
    expect(subTab.renders.PortfolioScreen ?? 0).toBeLessThanOrEqual(1);
    // No tab tap or swipe fires a repository read — a WATCHLIST revisit inside
    // the freshness window included (was favorites + deal alerts + pro gate).
    for (const snap of [tapToProfile, tapToHome, tapToChat, tapToChatBack, tapToWatchlist, tapToWatchlistBack, swipe]) {
      expect(snap.loaders).toEqual({});
    }
  });
});
