import { fireEvent, screen, within } from '@testing-library/react-native';

import {
  MockSpotlightRepository,
  type CatalogSearchResult,
  type HotCard,
  type PortfolioDashboard,
  type TrendingCard,
} from '@spotlight/api-client';

import { OverviewPage } from '@/features/home/pages/overview-page';

import { makeEvent, pastFeatured } from '../events/event-fixtures';
import { renderWithProviders } from '../../test-utils';

const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  ...jest.requireActual('@/lib/observability/posthog'),
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  useRouter: () => ({ back: jest.fn(), push: mockPush, replace: jest.fn() }),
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
  return { searchPage, trending };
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

  it('SEALED: the all-games total beside the title, tiles from the all-games browse', async () => {
    const { searchPage } = mockFeeds();
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByTestId('home-overview-sealed-tile-s1', {}, WAIT)).toBeTruthy();
    expect(screen.getByTestId('home-overview-sealed-header-count')).toHaveTextContent('1.2K');
    expect(searchPage).toHaveBeenCalledWith('', 4, 0, { game: 'all', kind: 'sealed' });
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
    fireEvent.press(screen.getByTestId('event-card-future-show'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'future-show' } });
    unmount();

    mockFeeds({ events: [pastFeatured] });
    renderWithProviders(<OverviewPage />);
    expect(await screen.findByTestId('home-overview-sealed-tile-s1', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('home-overview-shows')).toBeNull();
  });
});
