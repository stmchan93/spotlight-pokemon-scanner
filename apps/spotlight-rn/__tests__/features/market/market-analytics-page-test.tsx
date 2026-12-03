import { createRef, type MutableRefObject } from 'react';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Keyboard, Platform, StyleSheet } from 'react-native';
import { getByGestureTestId } from 'react-native-gesture-handler/jest-utils';

import type {
  CatalogSearchResult,
  MarketSetSearchHit,
  MarketSetSearchQuery,
  SmartSearchRequest,
  SmartSearchResult,
} from '@spotlight/api-client';

import { GlassNavBubble } from '@spotlight/design-system';

import type { CollapsiblePageProps } from '@/components/page-tab-pager';
import {
  buildDevMarketAnalytics,
  buildDevMarketHeatmapSet,
  buildDevMarketSetCards,
  buildDevMarketSetPerformance,
} from '@/dev/dev-market-analytics';
import type { AssistantPageExtra } from '@/features/assistant/page-context/assistant-page-context';
import { formatSignedPct } from '@/features/market/components/set-performance-view';
import { MarketAnalyticsPage } from '@/features/market/screens/market-analytics-page';
import { sortSetCards } from '@/features/market/set-cards-model';
import { clearMarketAnalyticsCache } from '@/features/market/use-market-analytics';
import { clearMarketSetCardsCache } from '@/features/market/use-market-set-cards';
import { clearMarketSetPerformanceCache } from '@/features/market/use-market-set-performance';
import { clearMarketSetSearchCache } from '@/features/market/use-market-set-search';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  ...jest.requireActual('@/lib/observability/posthog'),
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useFocusEffect: (callback: () => void) => {
    require('react').useEffect(callback, [callback]);
  },
  useRouter: () => ({ push: mockPush, navigate: jest.fn(), back: jest.fn() }),
}));

const page: CollapsiblePageProps = {
  contentContainerStyle: { minHeight: 800, paddingTop: 100 },
  onScroll: () => {},
  progressViewOffset: 100,
  scrollEventThrottle: 16,
  scrollToOverflowEnabled: true,
};

const ID = 'market-analytics-page';

type ReactTestInstance = ReturnType<typeof screen.getByTestId>;

const RELEASES = {
  items: [
    { id: 'rel', date: '2026-11-06', kind: 'release' as const, game: 'pokemon' as const, title: 'Delta Reign', subtitle: null, setId: 'set-1', url: null, logoUrl: null },
  ],
};

function renderPage(
  overrides: Parameters<typeof createTestSpotlightRepository>[0] = {},
  assistantContextRef?: MutableRefObject<AssistantPageExtra | null>,
) {
  const getMarketAnalytics = jest.fn(async ({ game, window }) => buildDevMarketAnalytics(game, window));
  const getMarketHeatmapSet = jest.fn(async ({ game, setId, window }) => buildDevMarketHeatmapSet(game, setId, window));
  const getMarketSetPerformance = jest.fn(async ({ game, setId, window }) =>
    buildDevMarketSetPerformance(game ?? 'pokemon', setId, window));
  const getMarketSetCards = jest.fn(async ({ game, setId, window }) =>
    buildDevMarketSetCards(game ?? 'pokemon', setId, window));
  const spotlightRepository = createTestSpotlightRepository({
    getMarketAnalytics,
    getMarketHeatmapSet,
    getMarketSetPerformance,
    getMarketSetCards,
    fetchCalendar: async () => ({ items: [] }),
    ...overrides,
  });
  renderWithProviders(<MarketAnalyticsPage assistantContextRef={assistantContextRef} page={page} />, { spotlightRepository });
  return { getMarketAnalytics, getMarketHeatmapSet, getMarketSetPerformance, getMarketSetCards };
}

type JsonNode = { props?: { testID?: unknown }; children?: (JsonNode | string)[] | null };

/** Every host testID in the rendered tree, in document (depth-first) order. */
function renderedTestIDs() {
  const ids: string[] = [];
  const walk = (node: JsonNode | JsonNode[] | string | null) => {
    if (node == null || typeof node === 'string') {
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (typeof node.props?.testID === 'string') {
      ids.push(node.props.testID);
    }
    (node.children ?? []).forEach(walk);
  };
  walk(screen.toJSON() as JsonNode | JsonNode[] | null);
  return ids;
}

/** Position of an exact testID in the rendered tree (document order). */
function treePosition(testID: string) {
  const index = renderedTestIDs().indexOf(testID);
  expect(index).toBeGreaterThanOrEqual(0);
  return index;
}

beforeEach(() => {
  clearMarketAnalyticsCache();
  clearMarketSetPerformanceCache();
  clearMarketSetCardsCache();
  clearMarketSetSearchCache();
  mockCapture.mockClear();
  mockPush.mockClear();
  searchSets.mockClear();
});

describe('MarketAnalyticsPage', () => {
  it('renders sets rising and falling with full-set value, move and sparkline, and no as-of footer', async () => {
    const { getMarketAnalytics } = renderPage();
    expect(screen.getByTestId(`${ID}-loading`)).toBeTruthy();

    const data = buildDevMarketAnalytics('pokemon', '30d');
    const first = data.setsRising[0];
    const row = `${ID}-sets-rising-${first.setId}`;
    expect(await screen.findByTestId(row)).toBeTruthy();
    expect(getMarketAnalytics).toHaveBeenCalledWith({ game: 'pokemon', window: '30d' });
    expect(screen.getByText('SETS RISING')).toBeTruthy();
    expect(screen.getByText('SETS FALLING')).toBeTruthy();
    expect(screen.getByTestId(`${row}-value`)).toHaveTextContent(
      `$${first.fullSetValueUsd!.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    );
    expect(screen.getByTestId(`${row}-change`)).toHaveTextContent(
      new RegExp(`^\\$[\\d,.]+ · ${Math.abs(first.fullSetChangePct!).toFixed(1)}%$`),
    );
    expect(screen.getByTestId(`${row}-spark`)).toBeTruthy();
    expect(screen.getByTestId(row)).toHaveTextContent(/Typical card \+/);
    // Removed from the tab (v2).
    for (const gone of ['yours', 'rising', 'falling', 'pulse']) {
      expect(screen.queryByTestId(`${ID}-${gone}`)).toBeNull();
    }
    expect(screen.queryByTestId(`${ID}-as-of`)).toBeNull();
  });

  it("falls back to the typical card's move without full-set stats (older server)", async () => {
    const base = buildDevMarketAnalytics('pokemon', '30d');
    const bare = base.setsRising.map(({ setId, name, logoUrl, game, changePct }) => ({ setId, name, logoUrl, game, changePct }));
    renderPage({ getMarketAnalytics: jest.fn(async () => ({ ...base, setsRising: bare })) });
    const row = `${ID}-sets-rising-${bare[0].setId}`;
    expect(await screen.findByTestId(`${row}-change`)).toHaveTextContent(`${Math.abs(bare[0].changePct).toFixed(1)}%`);
    expect(screen.queryByTestId(`${row}-spark`)).toBeNull();
    expect(screen.queryByTestId(`${row}-value`)).toBeNull();
  });

  it('orders the controls, upcoming sets, then sets rising and falling', async () => {
    renderPage({ fetchCalendar: async () => RELEASES });
    await screen.findByTestId(`${ID}-sets-rising`);
    await screen.findByTestId(`${ID}-upcoming-rel`);

    const controls = treePosition(`${ID}-window`);
    const upcoming = treePosition(`${ID}-upcoming`);
    expect(controls).toBeLessThan(upcoming);
    expect(upcoming).toBeLessThan(treePosition(`${ID}-sets-rising`));
    expect(treePosition(`${ID}-sets-rising`)).toBeLessThan(treePosition(`${ID}-sets-falling`));
    // The search bar sits above everything; no search controls without a query.
    expect(treePosition(`${ID}-search`)).toBeLessThan(controls);
    expect(screen.queryByTestId(`${ID}-search-controls`)).toBeNull();
  });

  it('renders nothing for a side with no sets', async () => {
    const base = buildDevMarketAnalytics('pokemon', '30d');
    renderPage({ getMarketAnalytics: jest.fn(async () => ({ ...base, setsFalling: [] })) });
    await screen.findByTestId(`${ID}-sets-rising`);
    expect(screen.queryByTestId(`${ID}-sets-falling`)).toBeNull();
    expect(screen.queryByTestId(`${ID}-empty`)).toBeNull();
  });

  it('re-reads on a window change; 1Y is hidden until history reaches a year back', async () => {
    const { getMarketAnalytics } = renderPage();
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.press(screen.getByTestId(`${ID}-window-7d`));
    await waitFor(() => expect(getMarketAnalytics).toHaveBeenLastCalledWith({ game: 'pokemon', window: '7d' }));
    expect(screen.queryByTestId(`${ID}-window-1y`)).toBeNull();
    fireEvent.press(screen.getByTestId(`${ID}-window-90d`));
    await waitFor(() => expect(getMarketAnalytics).toHaveBeenLastCalledWith({ game: 'pokemon', window: '90d' }));
    const data = buildDevMarketAnalytics('pokemon', '90d');
    expect(await screen.findByTestId(`${ID}-sets-rising-${data.setsRising[0].setId}`)).toBeTruthy();
  });

  it('switches game from the sheet and shows the empty state with a 1M suggestion', async () => {
    const { getMarketAnalytics } = renderPage();
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.press(screen.getByTestId(`${ID}-window-7d`));
    fireEvent.press(screen.getByTestId(`${ID}-game`));
    fireEvent.press(screen.getByTestId(`${ID}-game-sheet-option-gundam`));
    await waitFor(() => expect(getMarketAnalytics).toHaveBeenLastCalledWith({ game: 'gundam', window: '7d' }));
    expect(await screen.findByTestId(`${ID}-empty`)).toHaveTextContent(/Not enough sales in this window/);
    expect(screen.getByTestId(`${ID}-empty`)).toHaveTextContent(/Try 1M instead/);
    expect(screen.queryByTestId(`${ID}-sets-rising`)).toBeNull();
    fireEvent.press(screen.getByTestId(`${ID}-empty-action`));
    await waitFor(() => expect(getMarketAnalytics).toHaveBeenLastCalledWith({ game: 'gundam', window: '30d' }));
    await waitFor(() => expect(screen.queryByTestId(`${ID}-empty-action`)).not.toBeOnTheScreen());
  });

  it('shows a retry card when the read fails with nothing cached', async () => {
    const getMarketAnalytics = jest.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(async ({ game, window }) => buildDevMarketAnalytics(game, window));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    renderPage({ getMarketAnalytics });
    fireEvent.press(await screen.findByTestId(`${ID}-retry`));
    expect(await screen.findByTestId(`${ID}-sets-rising`)).toBeTruthy();
    expect(screen.getByTestId(`${ID}-sets-falling`)).toBeTruthy();
    warn.mockRestore();
  });
});

function searchCard(id: string, name: string, changePct?: number): CatalogSearchResult {
  return {
    id,
    cardId: id,
    cardNumber: '#4',
    currencyCode: 'USD',
    imageUrl: '',
    marketPrice: 50,
    name,
    ownedQuantity: 0,
    setName: 'Surging Sparks',
    ...(changePct != null
      ? { trend: { window: '90d' as const, changePct, priceThenUsd: 40, priceNowUsd: 50 } }
      : {}),
  };
}

function setHit(setId: string, name: string, pct: number | null, extra: Partial<MarketSetSearchHit> = {}): MarketSetSearchHit {
  return {
    setId, game: 'pokemon', name, logoUrl: null, releaseDate: '2024-11-08', cardCount: 200,
    fullSetValueUsd: pct == null ? null : 1000, fullSetChangeUsd: pct == null ? null : pct * 10,
    fullSetChangePct: pct, typicalChangePct: pct, spark: pct == null ? [] : [900, 1000], ...extra,
  };
}

const SETS: MarketSetSearchHit[] = [setHit('sv8', 'Surging Sparks', 4), setHit('sv7', 'Stellar Crown', 1)];

/** The server's set search over SETS: every word in the name. */
const searchSets = jest.fn(async ({ query, window }: MarketSetSearchQuery) => ({
  window,
  sets: SETS.filter((set) => query.toLowerCase().split(' ').every((word) => set.name.toLowerCase().includes(word))),
}));

describe('MarketAnalyticsPage top sets', () => {
  it.each(['rising', 'falling'] as const)('shows 5 sets %s, then "Show more" reveals up to 20', async (direction) => {
    renderPage();
    const data = buildDevMarketAnalytics('pokemon', '30d');
    const items = direction === 'rising' ? data.setsRising : data.setsFalling;
    expect(items.length).toBeGreaterThan(5);
    expect(items.length).toBeLessThanOrEqual(20);
    const id = `${ID}-sets-${direction}`;
    await screen.findByTestId(`${id}-list`);
    expect(screen.getByTestId(`${id}-${items[0].setId}-change`)).toHaveTextContent(
      new RegExp(` · ${Math.abs(items[0].fullSetChangePct!).toFixed(1)}%$`),
    );
    expect(screen.queryByTestId(`${id}-${items[5].setId}`)).toBeNull();
    fireEvent.press(screen.getByTestId(`${id}-more-view-more`));
    expect(screen.getByTestId(`${id}-${items[items.length - 1].setId}`)).toBeTruthy();
  });

  it('zooms into a set inside the tab, then back to the overview', async () => {
    const assistantContextRef = createRef<AssistantPageExtra | null>() as MutableRefObject<AssistantPageExtra | null>;
    const { getMarketSetPerformance } = renderPage({}, assistantContextRef);
    const set = buildDevMarketAnalytics('pokemon', '30d').setsRising[0];
    fireEvent.press(await screen.findByTestId(`${ID}-sets-rising-${set.setId}`));

    expect(mockCapture).toHaveBeenCalledWith('market_set_opened', { source: 'top_sets' });
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.queryByTestId(`${ID}-sets-rising`)).toBeNull();
    expect(screen.getByTestId(`${ID}-set-name`)).toHaveTextContent(set.name);

    const perf = buildDevMarketSetPerformance('pokemon', set.setId, '30d')!;
    expect(await screen.findByTestId(`${ID}-set-value`)).toHaveTextContent(
      `$${perf.fullSetValueUsd!.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    );
    expect(getMarketSetPerformance).toHaveBeenCalledWith({ game: 'pokemon', setId: set.setId, window: '30d' });
    expect(screen.getByTestId(`${ID}-set-typical`)).toHaveTextContent(/^Typical card [+−]?\d/);
    expect(screen.getByTestId(`${ID}-set-chart`)).toBeTruthy();
    // Every card in the set replaces the risers / fallers; Gainers leads.
    const top = sortSetCards(buildDevMarketSetCards('pokemon', set.setId, '30d')!.cards, 'gainers')[0];
    expect(await screen.findByTestId(`${ID}-set-cards-${top.cardId}`)).toBeTruthy();
    expect(screen.queryByTestId(`${ID}-set-risers`)).toBeNull();
    await waitFor(() => expect(assistantContextRef.current?.params).toMatchObject({ set_id: set.setId }));

    fireEvent.press(screen.getByTestId(`${ID}-set-cards-${top.cardId}`));
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/cards/[cardId]',
      params: { cardId: top.cardId, name: top.name },
    });

    fireEvent.press(screen.getByTestId(`${ID}-set-back`));
    expect(await screen.findByTestId(`${ID}-sets-rising`)).toBeTruthy();
    expect(screen.queryByTestId(`${ID}-set`)).toBeNull();
    await waitFor(() => expect(assistantContextRef.current?.params).toMatchObject({ set_id: null }));
  });

  it('scrubbing the set chart updates the headline like Collection without touching the page scroll (iOS), and snaps back on release', async () => {
    renderPage();
    const set = buildDevMarketAnalytics('pokemon', '30d').setsRising[0];
    fireEvent.press(await screen.findByTestId(`${ID}-sets-rising-${set.setId}`));
    const perf = buildDevMarketSetPerformance('pokemon', set.setId, '30d')!;
    const money = (value: number) =>
      `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const restingValue = money(perf.fullSetValueUsd!);
    expect(await screen.findByTestId(`${ID}-set-value`)).toHaveTextContent(restingValue);
    expect(screen.getByTestId(`${ID}-set-date`)).toHaveTextContent('Full-set value');
    const restingChange = screen.getByTestId(`${ID}-set-change`).props.children as string;
    expect(restingChange.endsWith(perf.windowLabel)).toBe(true);
    expect(screen.getByTestId(ID).props.scrollEnabled).toBe(true);

    fireEvent(screen.getByTestId(`${ID}-set-chart`), 'layout', {
      nativeEvent: { layout: { width: 300, height: 180, x: 0, y: 0 } },
    });
    const drag = getByGestureTestId(`${ID}-set-chart-drag`);
    const first = perf.series[0];
    const last = perf.series[perf.series.length - 1];

    // Finger at the left edge: the first point, flat against itself.
    act(() => {
      drag.handlers.onStart?.({ x: 0 } as never);
    });
    expect(screen.getByTestId(`${ID}-set-value`)).toHaveTextContent(money(first.value));
    expect(screen.getByTestId(`${ID}-set-date`)).toHaveTextContent(
      new Date(`${first.date}T00:00:00Z`).toLocaleDateString('en-US', {
        month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
      }),
    );
    expect(screen.getByTestId(`${ID}-set-change`).props.children).toMatch(/^0.0% since /);
    // iOS: the page's scrollEnabled never flips mid-touch (UIKit re-clamps the
    // offset when it does — the page jumped); the chart's pan holds the page.
    expect(screen.getByTestId(ID).props.scrollEnabled).toBe(true);

    // Drag to the right edge: the last point, its move from the window start.
    act(() => {
      drag.handlers.onUpdate?.({ x: 300 } as never);
    });
    expect(screen.getByTestId(`${ID}-set-value`)).toHaveTextContent(money(last.value));
    const pct = ((last.value - first.value) / first.value) * 100;
    expect(screen.getByTestId(`${ID}-set-change`).props.children).toBe(
      `${formatSignedPct(pct)} since ${new Date(`${first.date}T00:00:00Z`).toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', timeZone: 'UTC',
      })}`,
    );

    act(() => {
      drag.handlers.onEnd?.({} as never, true);
    });
    expect(screen.getByTestId(`${ID}-set-value`)).toHaveTextContent(restingValue);
    expect(screen.getByTestId(`${ID}-set-date`)).toHaveTextContent('Full-set value');
    expect(screen.getByTestId(`${ID}-set-change`).props.children).toBe(restingChange);
    expect(screen.getByTestId(ID).props.scrollEnabled).toBe(true);
  });

  it('keeps the summary rows mounted while scrubbing so the chart does not jump', async () => {
    renderPage();
    const set = buildDevMarketAnalytics('pokemon', '30d').setsRising[0];
    fireEvent.press(await screen.findByTestId(`${ID}-sets-rising-${set.setId}`));
    await screen.findByTestId(`${ID}-set-value`);
    fireEvent(screen.getByTestId(`${ID}-set-chart`), 'layout', {
      nativeEvent: { layout: { width: 300, height: 180, x: 0, y: 0 } },
    });
    const summaryIds = () => screen.getByTestId(`${ID}-set-summary`)
      .findAll((node: ReactTestInstance) => typeof node.type === 'string' && typeof node.props.testID === 'string')
      .map((node: ReactTestInstance) => node.props.testID as string);
    const before = summaryIds();
    expect(before).toContain(`${ID}-set-change`);
    act(() => {
      getByGestureTestId(`${ID}-set-chart-drag`).handlers.onStart?.({ x: 150 } as never);
    });
    expect(summaryIds()).toEqual(before);
    act(() => {
      getByGestureTestId(`${ID}-set-chart-drag`).handlers.onEnd?.({} as never, true);
    });
    expect(summaryIds()).toEqual(before);
  });

  describe('on Android', () => {
    const originalOS = Platform.OS;
    beforeEach(() => {
      Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
    });
    afterEach(() => {
      Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOS });
    });

    it('locks the page scroll while the set chart scrubs and unlocks on release', async () => {
      renderPage();
      const set = buildDevMarketAnalytics('pokemon', '30d').setsRising[0];
      fireEvent.press(await screen.findByTestId(`${ID}-sets-rising-${set.setId}`));
      await screen.findByTestId(`${ID}-set-value`);
      fireEvent(screen.getByTestId(`${ID}-set-chart`), 'layout', {
        nativeEvent: { layout: { width: 300, height: 180, x: 0, y: 0 } },
      });
      expect(screen.getByTestId(ID).props.scrollEnabled).toBe(true);
      act(() => {
        getByGestureTestId(`${ID}-set-chart-drag`).handlers.onStart?.({ x: 150 } as never);
      });
      expect(screen.getByTestId(ID).props.scrollEnabled).toBe(false);
      act(() => {
        getByGestureTestId(`${ID}-set-chart-drag`).handlers.onEnd?.({} as never, true);
      });
      expect(screen.getByTestId(ID).props.scrollEnabled).toBe(true);
    });

    it('unlocks the page scroll when the set closes mid-scrub', async () => {
      renderPage();
      const set = buildDevMarketAnalytics('pokemon', '30d').setsRising[0];
      fireEvent.press(await screen.findByTestId(`${ID}-sets-rising-${set.setId}`));
      await screen.findByTestId(`${ID}-set-value`);
      fireEvent(screen.getByTestId(`${ID}-set-chart`), 'layout', {
        nativeEvent: { layout: { width: 300, height: 180, x: 0, y: 0 } },
      });
      act(() => {
        getByGestureTestId(`${ID}-set-chart-drag`).handlers.onStart?.({ x: 150 } as never);
      });
      expect(screen.getByTestId(ID).props.scrollEnabled).toBe(false);
      fireEvent.press(screen.getByTestId(`${ID}-set-back`));
      expect(await screen.findByTestId(`${ID}-sets-rising`)).toBeTruthy();
      expect(screen.getByTestId(ID).props.scrollEnabled).toBe(true);
    });

    it("draws the set's back button in frost, like the header's + and bell (not the gray puck)", async () => {
      renderPage();
      const set = buildDevMarketAnalytics('pokemon', '30d').setsRising[0];
      fireEvent.press(await screen.findByTestId(`${ID}-sets-rising-${set.setId}`));
      const back = screen.UNSAFE_getAllByType(GlassNavBubble).find((node) => node.props.testID === `${ID}-set-back`);
      expect(back?.props.material).toBe('frost');
    });

    /*
      Edge-to-edge: the window never resizes for the IME, so the keyboard sat
      over "Search this set". The page's viewport now ends at the keyboard's
      top (reported height + the nav bar it excludes), and Android scrolls the
      focused field into what is left.
    */
    it('ends the page viewport at the keyboard top while it is up', async () => {
      const listeners: Record<string, ((event: unknown) => void)[]> = {};
      const addListener = jest.spyOn(Keyboard, 'addListener').mockImplementation(((
        event: string,
        cb: (e: unknown) => void,
      ) => {
        (listeners[event] ??= []).push(cb);
        return { remove: jest.fn() };
      }) as never);
      const emit = (event: string, payload: unknown) => {
        act(() => {
          (listeners[event] ?? []).forEach((cb) => cb(payload));
        });
      };
      const marginBottom = () => StyleSheet.flatten(screen.getByTestId(ID).props.style)?.marginBottom;

      try {
        renderPage();
        const set = buildDevMarketAnalytics('pokemon', '30d').setsRising[0];
        fireEvent.press(await screen.findByTestId(`${ID}-sets-rising-${set.setId}`));
        await screen.findByTestId(`${ID}-set-cards-search-input`);
        expect(marginBottom()).toBeUndefined();

        emit('keyboardDidShow', { endCoordinates: { height: 300 } });
        // 300 reported + the 34pt bottom inset (the nav bar the report leaves out).
        expect(marginBottom()).toBe(334);

        emit('keyboardDidHide', {});
        expect(marginBottom()).toBeUndefined();
      } finally {
        addListener.mockRestore();
      }
    });
  });

  it('leaves keyboard avoidance to UIKit on iOS (no viewport reserve)', async () => {
    const addListener = jest.spyOn(Keyboard, 'addListener');
    try {
      renderPage();
      const set = buildDevMarketAnalytics('pokemon', '30d').setsRising[0];
      fireEvent.press(await screen.findByTestId(`${ID}-sets-rising-${set.setId}`));
      await screen.findByTestId(`${ID}-set-cards-search-input`);
      expect(screen.getByTestId(ID).props.automaticallyAdjustKeyboardInsets).toBe(true);
      expect(StyleSheet.flatten(screen.getByTestId(ID).props.style)?.marginBottom).toBeUndefined();
      expect(addListener).not.toHaveBeenCalledWith('keyboardDidShow', expect.any(Function));
    } finally {
      addListener.mockRestore();
    }
  });

  it('never flips the page scroll on iOS across a hold scrub, a release, or closing the set mid-scrub', async () => {
    renderPage();
    const set = buildDevMarketAnalytics('pokemon', '30d').setsRising[0];
    fireEvent.press(await screen.findByTestId(`${ID}-sets-rising-${set.setId}`));
    await screen.findByTestId(`${ID}-set-value`);
    fireEvent(screen.getByTestId(`${ID}-set-chart`), 'layout', {
      nativeEvent: { layout: { width: 300, height: 180, x: 0, y: 0 } },
    });
    const seen: boolean[] = [];
    const record = () => seen.push(screen.getByTestId(ID).props.scrollEnabled as boolean);
    record();
    // A still press: the hold pan activates after the long-press delay.
    act(() => {
      getByGestureTestId(`${ID}-set-chart-hold`).handlers.onStart?.({ x: 150 } as never);
    });
    record();
    act(() => {
      getByGestureTestId(`${ID}-set-chart-hold`).handlers.onEnd?.({} as never, true);
    });
    record();
    act(() => {
      getByGestureTestId(`${ID}-set-chart-drag`).handlers.onStart?.({ x: 150 } as never);
    });
    record();
    fireEvent.press(screen.getByTestId(`${ID}-set-back`));
    expect(await screen.findByTestId(`${ID}-sets-rising`)).toBeTruthy();
    record();
    expect(seen).toEqual([true, true, true, true, true]);
  });

  it('re-reads the set on a window change and tracks it', async () => {
    const { getMarketSetPerformance } = renderPage();
    const set = buildDevMarketAnalytics('pokemon', '30d').setsRising[0];
    fireEvent.press(await screen.findByTestId(`${ID}-sets-rising-${set.setId}`));
    await screen.findByTestId(`${ID}-set-value`);
    expect(screen.queryByTestId(`${ID}-set-window-1y`)).toBeNull();
    fireEvent.press(screen.getByTestId(`${ID}-set-window-90d`));
    await waitFor(() => expect(getMarketSetPerformance).toHaveBeenLastCalledWith({ game: 'pokemon', setId: set.setId, window: '90d' }));
    expect(mockCapture).toHaveBeenCalledWith('set_performance_window_changed', { window: '90d' });
  });

  it('shows a skeleton, then a retry card when the set read fails', async () => {
    const getMarketSetPerformance = jest.fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementation(async ({ game, setId, window }) => buildDevMarketSetPerformance(game ?? 'pokemon', setId, window));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    renderPage({ getMarketSetPerformance });
    const set = buildDevMarketAnalytics('pokemon', '30d').setsFalling[0];
    fireEvent.press(await screen.findByTestId(`${ID}-sets-falling-${set.setId}`));
    expect(screen.getByTestId(`${ID}-set-loading`)).toBeTruthy();
    fireEvent.press(await screen.findByTestId(`${ID}-set-retry`));
    expect(await screen.findByTestId(`${ID}-set-value`)).toBeTruthy();
    warn.mockRestore();
  });

  it('says so for a set the server does not know', async () => {
    renderPage({ getMarketSetPerformance: jest.fn(async () => null) });
    const set = buildDevMarketAnalytics('pokemon', '30d').setsRising[0];
    fireEvent.press(await screen.findByTestId(`${ID}-sets-rising-${set.setId}`));
    expect(await screen.findByTestId(`${ID}-set-not-found`)).toBeTruthy();
  });
});

describe('MarketAnalyticsPage search', () => {
  it('lists matching sets above cards; a set opens its performance with source search', async () => {
    renderPage({
      searchMarketSets: searchSets,
      searchCatalogCardsPage: jest.fn(async () => ({ cards: [searchCard('sv8-1', 'Surging Sparks Pikachu')], hasMore: false })),
    });
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), 'surging');

    expect(await screen.findByTestId(`${ID}-results-set-pokemon-sv8`)).toBeTruthy();
    expect(searchSets).toHaveBeenCalledWith({ game: 'pokemon', query: 'surging', window: '30d' });
    expect(screen.queryByTestId(`${ID}-results-set-pokemon-sv7`)).toBeNull();
    expect(screen.queryByTestId(`${ID}-sets-rising`)).toBeNull();
    expect(await screen.findByTestId(`${ID}-results-card-sv8-1`)).toBeTruthy();
    expect(treePosition(`${ID}-results-sets`)).toBeLessThan(treePosition(`${ID}-results-cards`));
    // No Rising / Falling switch, ever.
    expect(screen.queryByTestId(`${ID}-direction`)).toBeNull();
    await waitFor(() => expect(mockCapture).toHaveBeenCalledWith('market_search_performed', {
      intent: 'plain', is_ranking: true, window: '30d', result_count: 0,
    }));

    fireEvent.press(screen.getByTestId(`${ID}-results-set-pokemon-sv8`));
    expect(mockCapture).toHaveBeenCalledWith('market_set_opened', { source: 'search' });
    expect(await screen.findByTestId(`${ID}-set-value`)).toBeTruthy();

    // Back returns to the results, clear returns to the overview.
    fireEvent.press(screen.getByTestId(`${ID}-set-back`));
    expect(await screen.findByTestId(`${ID}-results-set-pokemon-sv8`)).toBeTruthy();
    fireEvent.press(screen.getByTestId(`${ID}-search-clear`));
    expect(await screen.findByTestId(`${ID}-sets-rising`)).toBeTruthy();
  });

  it('finds a set from a sentence and opens it in the window the text named', async () => {
    const { getMarketSetPerformance } = renderPage({ searchMarketSets: searchSets });
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), 'how is surging sparks doing 90 days');

    fireEvent.press(await screen.findByTestId(`${ID}-results-set-pokemon-sv8`));
    // Filler and window words never reach the set search.
    expect(searchSets).toHaveBeenLastCalledWith({ game: 'pokemon', query: 'surging sparks', window: '90d' });
    await waitFor(() => expect(getMarketSetPerformance).toHaveBeenCalledWith(
      expect.objectContaining({ setId: 'sv8', window: '90d' }),
    ));
  });

  it('"sets falling this month" ranks the game\'s sets for that window, no card or set search', async () => {
    const smartSearchCatalog = jest.fn();
    renderPage({ smartSearchCatalog, searchMarketSets: searchSets });
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), 'sets falling this month');

    const falling = buildDevMarketAnalytics('pokemon', '30d').setsFalling;
    expect(await screen.findByTestId(`${ID}-results-ranked-sets-${falling[0].setId}`)).toBeTruthy();
    // The whole list, not the first five.
    expect(screen.getByTestId(`${ID}-results-ranked-sets-${falling[falling.length - 1].setId}`)).toBeTruthy();
    expect(screen.queryByTestId(`${ID}-results-cards`)).toBeNull();
    expect(smartSearchCatalog).not.toHaveBeenCalled();
    expect(searchSets).not.toHaveBeenCalled();
  });

  it('shows ranked cards with a prominent % change, capped at the count', async () => {
    const ranked: SmartSearchResult = {
      chips: [
        { field: 'sort', id: 'sort', label: 'Biggest gainers · 90 days' },
        { field: 'count', id: 'count', label: 'Top 2' },
      ],
      intent: 'search',
      interpretation: { filter: { text: 'charizard' }, owned: 'any', sort: 'change_desc', window: '90d', count: 2 },
      nextCursor: 'next',
      results: [searchCard('a', 'Charizard A', 40.2), searchCard('b', 'Charizard B', -3.1), searchCard('c', 'Charizard C', 1)],
    };
    const smartSearchCatalog = jest.fn(async () => ranked);
    renderPage({ smartSearchCatalog });
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), 'top 2 charizard gainers 90 days');
    fireEvent(screen.getByTestId(`${ID}-search-input`), 'submitEditing');

    expect(await screen.findByTestId(`${ID}-results-card-a`, {}, { timeout: 3000 })).toBeTruthy();
    expect(smartSearchCatalog).toHaveBeenCalledWith(expect.objectContaining({ query: 'top 2 charizard gainers 90 days', game: 'pokemon' }));
    expect(screen.getByTestId(`${ID}-results-card-a-change`)).toHaveTextContent(/^40\.2%$/);
    expect(screen.getByTestId(`${ID}-results-card-a-value`)).toHaveTextContent('$50.00');
    expect(screen.getByTestId(`${ID}-results-cards`)).not.toHaveTextContent(/Ranked by/);
    expect(screen.getByTestId(`${ID}-results-card-b-change`)).toHaveTextContent(/^3\.1%$/);
    // Up green, down red.
    const color = (id: string) => [screen.getByTestId(id).props.style].flat(Infinity).reduce(
      (found: unknown, style: { color?: unknown } | null) => style?.color ?? found, undefined,
    );
    expect(color(`${ID}-results-card-a-change`)).not.toEqual(color(`${ID}-results-card-b-change`));
    // "Top 2": the third row and paging stop at the count.
    expect(screen.queryByTestId(`${ID}-results-card-c`)).toBeNull();
    expect(screen.queryByTestId(`${ID}-results-more-view-more`)).toBeNull();
    expect(screen.getByTestId(`${ID}-results-chips-count`)).toBeTruthy();
    expect(mockCapture).toHaveBeenCalledWith('market_search_performed', {
      intent: 'search', is_ranking: true, window: '90d', result_count: 2,
    });
    // A sentence's own window wins: no toggle.
    expect(screen.queryByTestId(`${ID}-search-window`)).toBeNull();

    fireEvent.press(screen.getByTestId(`${ID}-results-card-a`));
    fireEvent.press(screen.getByTestId(`${ID}-results-card-a`));
    // Double-tap guard: one push.
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it('removing the count chip re-runs without it', async () => {
    const smartSearchCatalog = jest.fn(async (request) => ({
      chips: request.interpretation
        ? [{ field: 'sort', id: 'sort', label: 'Biggest gainers · 90 days' }]
        : [{ field: 'count', id: 'count', label: 'Top 1' }],
      intent: 'search' as const,
      interpretation: request.interpretation ?? { filter: {}, owned: 'any' as const, sort: 'change_desc' as const, window: '90d' as const, count: 1 },
      nextCursor: null,
      results: [searchCard('a', 'Charizard A', 10), searchCard('b', 'Charizard B', 5)],
    }));
    renderPage({ smartSearchCatalog });
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), 'top 1 gainers 90 days');
    fireEvent(screen.getByTestId(`${ID}-search-input`), 'submitEditing');
    fireEvent.press(await screen.findByTestId(`${ID}-results-chips-count`, {}, { timeout: 3000 }));
    await waitFor(() => expect(smartSearchCatalog).toHaveBeenLastCalledWith(expect.objectContaining({
      interpretation: { filter: {}, owned: 'any', sort: 'change_desc', window: '90d' },
    })));
    expect(await screen.findByTestId(`${ID}-results-card-b`)).toBeTruthy();
  });

  it('ranks a plain name by every move with no model call; the rest are "Other matches"', async () => {
    const smartSearchCatalog = jest.fn(async (request: SmartSearchRequest): Promise<SmartSearchResult> => ({
      chips: [{ field: 'text', id: 'text', label: 'charizard' }],
      intent: 'search',
      interpretation: request.interpretation ?? null,
      nextCursor: null,
      results: [
        { ...searchCard('a', 'Charizard A'), trend: { window: '30d', changePct: 12.5, priceThenUsd: 40, priceNowUsd: 45, spark: [40, 42, 45] } },
        { ...searchCard('b', 'Charizard B'), trend: { window: '30d', changePct: -8, priceThenUsd: 50, priceNowUsd: 46, spark: [50, 46] } },
      ],
    }));
    renderPage({
      searchCatalogCardsPage: jest.fn(async () => ({
        cards: [searchCard('a', 'Charizard A'), searchCard('x', 'Charizard X'), searchCard('x', 'Charizard X')],
        hasMore: false,
      })),
      smartSearchCatalog,
    });
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), 'charizard');

    expect(await screen.findByTestId(`${ID}-results-card-a`)).toBeTruthy();
    expect(smartSearchCatalog).toHaveBeenCalledTimes(1);
    expect(smartSearchCatalog).toHaveBeenLastCalledWith({
      game: 'pokemon',
      interpretation: { filter: { name: 'charizard' }, owned: 'any', sort: 'change_movers', window: '30d' },
      limit: 30,
    });
    expect(screen.getByTestId(`${ID}-results-card-a-change`)).toHaveTextContent('12.5%');
    expect(screen.getByTestId(`${ID}-results-card-b-change`)).toHaveTextContent('8.0%');
    expect(screen.getByTestId(`${ID}-results-card-a-spark`)).toBeTruthy();
    expect(treePosition(`${ID}-results-card-a`)).toBeLessThan(treePosition(`${ID}-results-card-b`));
    // Deduped: "a" is ranked and "x" came twice, so one "x" row with no move.
    expect(await screen.findByTestId(`${ID}-results-others`)).toHaveTextContent(/OTHER MATCHES/);
    expect(screen.getAllByTestId(`${ID}-results-card-a`)).toHaveLength(1);
    expect(screen.getAllByTestId(`${ID}-results-card-x`)).toHaveLength(1);
    expect(screen.queryByTestId(`${ID}-results-card-x-change`)).toBeNull();
    // Chips belong to sentences only.
    expect(screen.queryByTestId(`${ID}-results-chips-text`)).toBeNull();

    fireEvent.press(screen.getByTestId(`${ID}-search-window-90d`));
    await waitFor(() => expect(smartSearchCatalog).toHaveBeenLastCalledWith(expect.objectContaining({
      interpretation: { filter: { name: 'charizard' }, owned: 'any', sort: 'change_movers', window: '90d' },
    })));
    await waitFor(() => expect(mockCapture).toHaveBeenCalledWith('market_search_performed', {
      intent: 'plain', is_ranking: true, window: '90d', result_count: 2,
    }));
  });

  it('holds "Other matches" back until the ranking has no more pages', async () => {
    const smartSearchCatalog = jest.fn(async (request: SmartSearchRequest): Promise<SmartSearchResult> => ({
      chips: [],
      intent: 'search',
      interpretation: request.interpretation ?? null,
      nextCursor: request.cursor ? null : 'page-2',
      results: request.cursor ? [searchCard('b', 'Charizard B', -2)] : [searchCard('a', 'Charizard A', 5)],
    }));
    renderPage({
      searchCatalogCardsPage: jest.fn(async () => ({ cards: [searchCard('b', 'Charizard B'), searchCard('x', 'Charizard X')], hasMore: false })),
      smartSearchCatalog,
    });
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), 'charizard');

    expect(await screen.findByTestId(`${ID}-results-card-a`)).toBeTruthy();
    expect(screen.queryByTestId(`${ID}-results-others`)).toBeNull();
    expect(screen.queryByTestId(`${ID}-results-card-x`)).toBeNull();

    fireEvent.press(screen.getByTestId(`${ID}-results-more-view-more`));
    expect(await screen.findByTestId(`${ID}-results-others`)).toBeTruthy();
    // "b" landed in the ranking's last page, so it isn't repeated below.
    expect(screen.getAllByTestId(`${ID}-results-card-b`)).toHaveLength(1);
    expect(screen.getByTestId(`${ID}-results-card-x`)).toBeTruthy();
  });

  it('calls the plain list "Cards" when nothing moved', async () => {
    renderPage({
      searchCatalogCardsPage: jest.fn(async () => ({ cards: [searchCard('x', 'Charizard X')], hasMore: false })),
      smartSearchCatalog: jest.fn(async (request: SmartSearchRequest): Promise<SmartSearchResult> => ({
        chips: [], intent: 'search', interpretation: request.interpretation ?? null, nextCursor: null, results: [],
      })),
    });
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), 'charizard');

    expect(await screen.findByTestId(`${ID}-results-card-x`)).toBeTruthy();
    expect(screen.getByTestId(`${ID}-results-cards`)).toHaveTextContent(/^CARDS/);
    expect(screen.queryByTestId(`${ID}-results-others`)).toBeNull();
  });

  it('debounces typing into one ranking request and one set search', async () => {
    const smartSearchCatalog = jest.fn(async (request: SmartSearchRequest): Promise<SmartSearchResult> => ({
      chips: [], intent: 'search', interpretation: request.interpretation ?? null, nextCursor: null, results: [],
    }));
    renderPage({ searchMarketSets: searchSets, smartSearchCatalog });
    await screen.findByTestId(`${ID}-sets-rising`);
    for (const text of ['ch', 'cha', 'char', 'chari', 'charizard']) {
      fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), text);
    }
    await waitFor(() => expect(smartSearchCatalog).toHaveBeenCalledTimes(1));
    expect(smartSearchCatalog).toHaveBeenLastCalledWith(expect.objectContaining({
      interpretation: expect.objectContaining({ filter: { name: 'charizard' } }),
    }));
    await waitFor(() => expect(searchSets).toHaveBeenCalledTimes(1));
    expect(searchSets).toHaveBeenLastCalledWith({ game: 'pokemon', query: 'charizard', window: '30d' });
  });

  it('keeps only the newest set search when an older one lands late', async () => {
    let releaseFirst: (() => void) | null = null;
    const searchMarketSets = jest.fn(async ({ query, window }: MarketSetSearchQuery) => {
      if (query === 'stellar') {
        await new Promise<void>((resolve) => {
          releaseFirst = resolve;
        });
        return { window, sets: [setHit('sv7', 'Stellar Crown', 1)] };
      }
      return { window, sets: [setHit('sv8', 'Surging Sparks', 4)] };
    });
    renderPage({ searchMarketSets });
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), 'stellar');
    await waitFor(() => expect(searchMarketSets).toHaveBeenCalledTimes(1));
    fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), 'surging');
    expect(await screen.findByTestId(`${ID}-results-set-pokemon-sv8`)).toBeTruthy();
    releaseFirst!();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId(`${ID}-results-set-pokemon-sv7`)).toBeNull();
  });

  it('sorts server sets by full-set change (nulls last) with logo, value, move and sparkline', async () => {
    const searchMarketSets = jest.fn(async ({ window }: MarketSetSearchQuery) => ({
      window,
      sets: [
        setHit('ex4', 'Sandstorm', null, { logoUrl: 'https://logos.test/ex4.png', releaseDate: '2003-09-18' }),
        setHit('sv8', 'Spark Alpha', 2),
        setHit('sv7', 'Spark Beta', -9),
        setHit('sv6', 'Spark Gamma', 9),
      ],
    }));
    renderPage({ searchMarketSets });
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), 'spark');

    const row = (id: string) => `${ID}-results-set-pokemon-${id}`;
    expect(await screen.findByTestId(`${row('sv6')}-spark`)).toBeTruthy();
    expect(screen.getByTestId(`${row('sv6')}-change`)).toHaveTextContent('$90 · 9.0%');
    expect(screen.getByTestId(row('sv6'))).toHaveTextContent(/Typical card \+9\.0%/);
    expect(treePosition(row('sv6'))).toBeLessThan(treePosition(row('sv8')));
    expect(treePosition(row('sv8'))).toBeLessThan(treePosition(row('sv7')));
    expect(treePosition(row('sv7'))).toBeLessThan(treePosition(row('ex4')));
    // No priced basket: plain row with the game and year.
    expect(screen.getByTestId(row('ex4'))).toHaveTextContent(/Pokémon · 2003/);
    expect(screen.queryByTestId(`${row('ex4')}-change`)).toBeNull();
  });

  it('shows no sets when the set search fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    renderPage({
      searchCatalogCardsPage: jest.fn(async () => ({ cards: [searchCard('sv8-1', 'Surging Sparks Pikachu')], hasMore: false })),
      searchMarketSets: jest.fn(async () => {
        throw new Error('offline');
      }),
    });
    await screen.findByTestId(`${ID}-sets-rising`);
    fireEvent.changeText(screen.getByTestId(`${ID}-search-input`), 'surging');
    expect(await screen.findByTestId(`${ID}-results-card-sv8-1`)).toBeTruthy();
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(screen.queryByTestId(`${ID}-results-sets`)).toBeNull();
    warn.mockRestore();
  });
});
