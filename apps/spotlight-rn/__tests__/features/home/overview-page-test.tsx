import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import {
  MockSpotlightRepository,
  type CatalogSearchResult,
  type ForYouCard,
  type ForYouPayload,
  type HotCard,
  type PortfolioDashboard,
  type TrendingCard,
} from '@spotlight/api-client';

import { StyleSheet } from 'react-native';

import { OverviewPage } from '@/features/home/pages/overview-page';

import { makeEvent, pastFeatured } from '../events/event-fixtures';
import { renderWithProviders } from '../../test-utils';

const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  ...jest.requireActual('@/lib/observability/posthog'),
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));

const mockPush = jest.fn();
const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  useRouter: () => ({ back: jest.fn(), navigate: mockNavigate, push: mockPush, replace: jest.fn() }),
}));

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

const WAIT = { timeout: 3000 };
const EMPTY_RANGE = { portfolio: [], sales: [] };
const EMPTY_DASHBOARD = {
  summary: { currentValue: 0, changeAmount: 0, changePercent: 0, asOfLabel: 'Today' },
  inventoryCount: 0,
  inventoryItems: [],
  recentSales: [],
  ranges: { '1W': EMPTY_RANGE, '1M': EMPTY_RANGE, '3M': EMPTY_RANGE, YTD: EMPTY_RANGE, '1Y': EMPTY_RANGE, ALL: EMPTY_RANGE },
} as unknown as PortfolioDashboard;
const SHOW = makeEvent({ id: 'future-show', shortTitle: 'Spotlight Reno', startDate: '2099-03-01', endDate: '2099-03-02' });

function hotCard(id: string, overrides: Partial<HotCard> = {}): HotCard {
  return {
    cardId: id, game: 'pokemon', name: `Card ${id}`, number: '1', setName: 'Perfect Order', imageUrl: null,
    distinctUsers: 5, baselineRatio: 2, priceNow: 12.5, changePercent7d: null, currencyCode: 'USD',
    priceKind: 'raw', condition: 'NM', grader: null, grade: null,
    ...overrides,
  };
}

function trendingCard(id: string, changePercent: number): TrendingCard {
  return {
    cardId: id, game: 'pokemon', name: `Riser ${id}`, number: '4/102', setName: 'Base Set', imageUrl: null,
    priceNow: 120, pricePrev: 100, changePercent, currencyCode: 'USD', setReleaseDate: null,
  };
}

/** Stubs `getTrendingCards` (defined on the mock repo if the api-client predates it). */
function mockTrending(items: TrendingCard[] | Error) {
  const proto = MockSpotlightRepository.prototype as unknown as Record<string, unknown>;
  if (typeof proto.getTrendingCards !== 'function') {
    proto.getTrendingCards = async () => ({ computedAt: '', window: '7d', direction: 'rising', game: 'pokemon', items: [] });
  }
  return jest.spyOn(proto as { getTrendingCards: (...args: unknown[]) => Promise<unknown> }, 'getTrendingCards')
    .mockImplementation(async () => {
      if (items instanceof Error) {
        throw items;
      }
      return { computedAt: new Date().toISOString(), window: '7d', direction: 'rising', game: 'pokemon', items };
    });
}

function forYouCard(id: string, rank: number, changePercent30d: number | null): ForYouCard {
  return {
    rank, cardId: id, game: 'pokemon', name: `Pick ${id}`, number: '1', setName: 'Base Set', imageUrl: null,
    priceNow: 42, currencyCode: 'USD', changePercent30d, changePercent7d: null, averagePrice30d: null,
  };
}

function forYouPayload(items: ForYouCard[], overrides: Partial<ForYouPayload> = {}): ForYouPayload {
  return {
    enabled: true, mode: 'all', reason: items.length ? null : 'no_suggestions', computedAt: null,
    total: items.length, items, nextCursor: null, ...overrides,
  };
}

/** Default: no suggestions (empty collection), so TRENDING CARDS shows. */
function mockForYou(impl: (mode: string) => ForYouPayload | Error = () => forYouPayload([], { reason: 'empty_collection' })) {
  return jest.spyOn(MockSpotlightRepository.prototype, 'getForYouCards').mockImplementation(async (params) => {
    const result = impl(params?.mode ?? 'all');
    if (result instanceof Error) {
      throw result;
    }
    return result;
  });
}

function sealedProduct(id: string, name: string): CatalogSearchResult {
  return {
    cardId: id, cardNumber: '', currencyCode: 'USD', id, imageUrl: '', marketPrice: 700.5,
    name, ownedQuantity: 0, productKind: 'sealed', setName: 'Delta Reign',
  } as CatalogSearchResult;
}

function mockFeeds({
  hot = ['a', 'b', 'c', 'd'].map((id) => hotCard(id)) as HotCard[] | null,
  sealed = [sealedProduct('s1', 'Delta Reign ETB')],
  total = 1234 as number | null,
  events = [SHOW, pastFeatured],
} = {}) {
  jest.spyOn(MockSpotlightRepository.prototype, 'fetchHotCards').mockResolvedValue(
    hot ? { computedAt: '', windowHours: 24, minDistinctUsers: 3, eligible: true, items: hot } : null,
  );
  const searchPage = jest
    .spyOn(MockSpotlightRepository.prototype, 'searchCatalogCardsPage')
    .mockImplementation(async (_query, _limit, _offset, options) => ({
      cards: options?.kind === 'sealed' ? sealed : [],
      hasMore: false,
      ...(total != null ? { total } : {}),
    }));
  jest.spyOn(MockSpotlightRepository.prototype, 'fetchSpotlightEvents').mockResolvedValue({ items: events });
  jest.spyOn(MockSpotlightRepository.prototype, 'listExpansions').mockResolvedValue([]);
  // Hot-card tests run the fallback: no trending list.
  const trending = mockTrending([]);
  const forYou = mockForYou();
  return { searchPage, trending, forYou };
}

describe('OverviewPage', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('collection card: the selected collection balance, and ↗ opens the collection', async () => {
    mockFeeds();
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByTestId('home-overview-collection-balance-header', {}, WAIT)).toBeTruthy();
    expect(screen.getByTestId('home-overview-collection-summary-visibility-toggle')).toBeTruthy();
    fireEvent.press(screen.getByTestId('home-overview-collection-open'));
    expect(mockPush).toHaveBeenLastCalledWith('/portfolio');
  });

  it('MAIN COLLECTION ⌄ opens the collection picker (Figma 7104:36581)', async () => {
    mockFeeds();
    renderWithProviders(<OverviewPage />);

    fireEvent.press(await screen.findByTestId('home-overview-collection-balance-label-picker', {}, WAIT));
    expect(await screen.findByTestId('home-overview-collection-picker', {}, WAIT)).toBeTruthy();
  });

  it('↗ uses the container callback when given', async () => {
    mockFeeds();
    const onOpenCollection = jest.fn();
    renderWithProviders(<OverviewPage onOpenCollection={onOpenCollection} />);
    fireEvent.press(await screen.findByTestId('home-overview-collection-open'));
    expect(onOpenCollection).toHaveBeenCalledTimes(1);
  });

  it('no collection: a StateCard that sends you to scan', async () => {
    mockFeeds();
    jest.spyOn(MockSpotlightRepository.prototype, 'loadInventoryEntries').mockResolvedValue({ state: 'empty', data: [], errorMessage: null } as never);
    jest.spyOn(MockSpotlightRepository.prototype, 'loadPortfolioDashboard').mockResolvedValue({
      state: 'empty', data: EMPTY_DASHBOARD, errorMessage: null,
    } as never);
    renderWithProviders(<OverviewPage />);

    fireEvent.press(await screen.findByTestId('home-overview-collection-empty-scan', {}, WAIT));
    expect(mockPush).toHaveBeenLastCalledWith('/scan');
  });

  it('TRENDING CARDS: top 4 pokemon 7d risers with price and no % badge; VIEW ALL opens Trending', async () => {
    const { trending } = mockFeeds();
    trending.mockResolvedValue({
      computedAt: '', window: '7d', direction: 'rising', game: 'pokemon',
      items: [trendingCard('t1', 18.4), trendingCard('t2', 5), trendingCard('t3', 3), trendingCard('t4', 2), trendingCard('t5', 1)],
    });
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByTestId('home-overview-trend-t1', {}, WAIT)).toBeTruthy();
    expect(trending).toHaveBeenCalledWith({ direction: 'rising', window: '7d', game: 'pokemon', limit: 4 });
    expect(screen.queryByTestId('home-overview-trend-t5')).toBeNull();
    // Figma 7104:36581: no trend % badge (owner 2026-12-06).
    expect(screen.queryByTestId('home-overview-trend-t1-badge')).toBeNull();
    expect(screen.queryByTestId('home-overview-trend-t1-quality')).toBeNull();
    expect(screen.getByTestId('home-overview-trend-t1-price')).toHaveTextContent('$120.00');
    expect(screen.queryByTestId('home-overview-hot-a')).toBeNull();
    expect(screen.getByText('TRENDING CARDS')).toBeTruthy();

    fireEvent.press(screen.getByTestId('home-overview-trending-header-view-all'));
    expect(mockPush).toHaveBeenLastCalledWith('/trending');
    expect(mockCapture).toHaveBeenCalledWith('trending_view_all_tapped');

    fireEvent.press(screen.getByTestId('home-overview-trend-t2'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/cards/[cardId]', params: { cardId: 't2' } });
    expect(mockCapture).toHaveBeenCalledWith('trending_card_opened', { card_id: 't2', rank: 2, direction: 'rising', window: '7d' });
  });

  it('FOR YOU replaces TRENDING CARDS: tiles show price + move, chips re-sort, VIEW ALL opens /for-you', async () => {
    const { forYou } = mockFeeds();
    forYou.mockImplementation(async (params) => (params?.mode === 'dipping'
      ? forYouPayload([forYouCard('d1', 1, -18)], { mode: 'dipping' })
      : params?.mode === 'rising'
        ? forYouPayload([], { mode: 'rising' })
        : forYouPayload([forYouCard('f1', 1, -18.2), forYouCard('f2', 2, null), forYouCard('f3', 3, 6), forYouCard('f4', 4, 12), forYouCard('f5', 5, 1)])));
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByTestId('home-overview-for-you-f1', {}, WAIT)).toBeTruthy();
    expect(forYou).toHaveBeenCalledWith({ mode: 'all', limit: 4 });
    expect(screen.getByText('CARDS FOR YOU')).toBeTruthy();
    expect(screen.queryByText('TRENDING CARDS')).toBeNull();
    expect(screen.queryByTestId('home-overview-for-you-f5')).toBeNull();
    expect(screen.getByTestId('home-overview-for-you-f1-price')).toHaveTextContent('$42.00');
    expect(screen.getByTestId('home-overview-for-you-f1-trend-arrow-down')).toBeTruthy();
    expect(screen.queryByTestId('home-overview-for-you-f2-trend')).toBeNull();
    expect(mockCapture).toHaveBeenCalledWith('for_you_viewed', { surface: 'home', mode: 'all', count: 4 });

    fireEvent.press(screen.getByTestId('home-overview-for-you-f3'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/cards/[cardId]', params: { cardId: 'f3' } });
    expect(mockCapture).toHaveBeenCalledWith('for_you_card_opened', { surface: 'home', mode: 'all', rank: 3 });

    // No mode chips: the section is the ALL list with VIEW ALL.
    expect(screen.queryByTestId('home-overview-for-you-chips-all')).toBeNull();
    expect(screen.getByText('CARDS FOR YOU')).toBeTruthy();

    fireEvent.press(screen.getByTestId('home-overview-for-you-header-view-all'));
    expect(mockPush).toHaveBeenLastCalledWith('/for-you');
    expect(mockCapture).toHaveBeenCalledWith('for_you_view_all_tapped');
  });

  it('FOR YOU long-press: Not interested drops the tile and calls dismiss', async () => {
    const { forYou } = mockFeeds();
    forYou.mockImplementation(async () => forYouPayload([forYouCard('f1', 1, -5), forYouCard('f2', 2, 3)]));
    const dismiss = jest.spyOn(MockSpotlightRepository.prototype, 'dismissForYouCard').mockResolvedValue();
    renderWithProviders(<OverviewPage />);

    const tile = await screen.findByTestId('home-overview-for-you-f1', {}, WAIT);
    await act(async () => {
      fireEvent(tile, 'longPress');
    });
    expect(screen.getByTestId('home-overview-for-you-actions-watch')).toBeTruthy();
    fireEvent.press(await screen.findByTestId('home-overview-for-you-actions-not-interested'));
    expect(dismiss).toHaveBeenCalledWith('f1');
    expect(mockCapture).toHaveBeenCalledWith('for_you_dismissed', { surface: 'home', mode: 'all', rank: 1 });
    await waitFor(() => expect(screen.queryByTestId('home-overview-for-you-f1')).not.toBeOnTheScreen(), WAIT);
    expect(screen.getByTestId('home-overview-for-you-f2')).toBeTruthy();
  });

  it('FOR YOU failing or disabled keeps TRENDING CARDS', async () => {
    const { trending, forYou } = mockFeeds();
    forYou.mockImplementation(async () => { throw new Error('down'); });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    trending.mockResolvedValue({ computedAt: '', window: '7d', direction: 'rising', game: 'pokemon', items: [trendingCard('t1', 18.4)] });
    renderWithProviders(<OverviewPage />);
    expect(await screen.findByTestId('home-overview-trend-t1', {}, WAIT)).toBeTruthy();
    expect(screen.queryByText('CARDS FOR YOU')).toBeNull();
  });

  it('trending fails: falls back to hot cards', async () => {
    const { trending } = mockFeeds();
    trending.mockRejectedValue(new Error('down'));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByTestId('home-overview-hot-a', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('home-overview-trend-t1')).toBeNull();
  });

  it('empty trending: hot-card fallback tiles keep the price condition; VIEW ALL uses the container callback', async () => {
    mockFeeds({ hot: [hotCard('a'), hotCard('b', { priceKind: 'slab', grader: 'PSA', grade: '10' }), hotCard('c'), hotCard('d'), hotCard('e')] });
    const onViewAllCards = jest.fn();
    renderWithProviders(<OverviewPage onViewAllCards={onViewAllCards} />);

    expect(await screen.findByTestId('home-overview-hot-a', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('home-overview-hot-e')).toBeNull();
    expect(screen.getByTestId('home-overview-hot-a-quality')).toHaveTextContent('NEAR MINT');
    expect(screen.getByTestId('home-overview-hot-b-quality')).toHaveTextContent('PSA 10');
    expect(within(screen.getByTestId('home-overview-trending')).queryByText('0')).toBeNull();

    fireEvent.press(screen.getByTestId('home-overview-trending-header-view-all'));
    expect(onViewAllCards).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByTestId('home-overview-hot-a'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/cards/[cardId]', params: { cardId: 'a' } });
  });

  it('no hot cards: falls back to the newest set’s priciest cards', async () => {
    mockFeeds({ hot: null });
    jest.spyOn(MockSpotlightRepository.prototype, 'listExpansions').mockResolvedValue([
      { id: 'sv8', name: 'Surging Sparks', series: null, code: null, language: 'English', releaseDate: '2024-11-08', imageUrl: null, cardCount: 1 } as never,
    ]);
    jest.spyOn(MockSpotlightRepository.prototype, 'listCardsInExpansion').mockResolvedValue([
      { ...sealedProduct('x', 'Pikachu ex'), productKind: 'card', cardId: 'sv8-238', marketPrice: 300 },
    ] as never);
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByTestId('home-overview-card-sv8-238', {}, WAIT)).toBeTruthy();
    expect(screen.getByTestId('home-overview-card-sv8-238-quality')).toHaveTextContent('NEAR MINT');
  });

  it('FINISH YOUR SETS replaces SEALED: unfinished sets, closest first, top 3; VIEW ALL opens MASTER SET', async () => {
    mockFeeds();
    jest.spyOn(MockSpotlightRepository.prototype, 'getSetProgress').mockImplementation(async (game) => ({
      game,
      sets: game === 'pokemon'
        ? [
            { expansionId: 'done', ownedCount: 10 },
            { expansionId: 'near', ownedCount: 9 },
            { expansionId: 'half', ownedCount: 5 },
            { expansionId: 'low', ownedCount: 2 },
            { expansionId: 'tiny', ownedCount: 1 },
          ]
        : [],
    }) as never);
    const set = (id: string, name: string) => ({
      id, name, series: null, code: null, releaseDate: '2023-01-01', imageUrl: null, cardCount: 10, setValue: 100,
    });
    jest.spyOn(MockSpotlightRepository.prototype, 'listExpansions').mockImplementation(async (game) => (game === 'pokemon'
      ? [set('done', 'Done Set'), set('near', 'Near Set'), set('half', 'Half Set'), set('low', 'Low Set'), set('tiny', 'Tiny Set')]
      : []) as never);
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByText('FINISH YOUR SETS', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('home-overview-sealed')).toBeNull();
    expect(screen.queryByTestId('home-overview-finish-sets-pokemon:done')).toBeNull();
    expect(screen.getByTestId('home-overview-finish-sets-pokemon:near')).toBeTruthy();
    expect(screen.getByTestId('home-overview-finish-sets-pokemon:low')).toBeTruthy();
    expect(screen.queryByTestId('home-overview-finish-sets-pokemon:tiny')).toBeNull();

    fireEvent.press(screen.getByTestId('home-overview-finish-sets-pokemon:near'));
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/catalog/expansion/[expansionId]',
      params: { expansionId: 'near', game: 'pokemon', name: 'Near Set' },
    });
    fireEvent.press(screen.getByTestId('home-overview-finish-sets-header-view-all'));
    expect(mockNavigate).toHaveBeenLastCalledWith('/profile?tab=masterset');
  });

  it('SEALED: the all-games total beside the title, tiles from the all-games browse', async () => {
    const { searchPage } = mockFeeds();
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByTestId('home-overview-sealed-tile-s1', {}, WAIT)).toBeTruthy();
    expect(screen.getByTestId('home-overview-sealed-header-count')).toHaveTextContent('1.2K');
    expect(searchPage).toHaveBeenCalledWith('', 4, 0, { game: 'all', kind: 'sealed' });
    // Grid tile type (Figma 7104:36652): name Bold 15.
    expect(StyleSheet.flatten(screen.getByText('Delta Reign ETB').props.style)).toMatchObject({ fontSize: 15 });
  });

  it('SEALED: an older backend (no total) shows the title alone', async () => {
    mockFeeds({ total: null });
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByTestId('home-overview-sealed-tile-s1', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('home-overview-sealed-header-count')).toBeNull();
  });

  it('UPCOMING SHOWS: a rail of upcoming shows only; hidden when there are none', async () => {
    mockFeeds();
    const { unmount } = renderWithProviders(<OverviewPage />);
    expect(await screen.findByTestId('event-card-future-show', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId(`event-card-${pastFeatured.id}`)).toBeNull();
    // Save shows from anywhere: the rail card carries the bookmark.
    expect(screen.getByTestId('event-card-future-show-save')).toBeTruthy();
    fireEvent.press(screen.getByTestId('event-card-future-show'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'future-show' } });
    unmount();

    mockFeeds({ events: [pastFeatured] });
    renderWithProviders(<OverviewPage />);
    expect(await screen.findByTestId('home-overview-sealed-tile-s1', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('home-overview-shows')).toBeNull();
  });
});
