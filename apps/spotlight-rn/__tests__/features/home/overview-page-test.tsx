import { fireEvent, screen, within } from '@testing-library/react-native';

import {
  MockSpotlightRepository,
  type CatalogSearchResult,
  type HotCard,
  type PortfolioDashboard,
  type TrendingCard,
} from '@spotlight/api-client';
import { colors } from '@spotlight/design-system';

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
  const forYou = jest.spyOn(MockSpotlightRepository.prototype, 'getForYouCards');
  return { searchPage, trending, forYou };
}

/** The active collection owns `owned` copies per cardId (two entries for the first id). */
function mockOwned(owned: Record<string, number>) {
  const original = MockSpotlightRepository.prototype.loadInventoryEntries;
  return jest.spyOn(MockSpotlightRepository.prototype, 'loadInventoryEntries').mockImplementation(async function (
    this: MockSpotlightRepository,
    query,
  ) {
    const seeded = await original.call(this, query);
    const template = seeded.data?.[0];
    if (!template) {
      throw new Error('mock repo has no seeded inventory entry');
    }
    const data = Object.entries(owned).flatMap(([cardId, quantity], index) => (index === 0 && quantity > 1
      ? [
          { ...template, id: `${cardId}-a`, cardId, quantity: quantity - 1 },
          { ...template, id: `${cardId}-b`, cardId, quantity: 1 },
        ]
      : [{ ...template, id: `${cardId}-a`, cardId, quantity }]));
    return { ...seeded, state: 'success', data } as never;
  });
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

  it('TRENDING CARDS: top 6 pokemon 7d risers, price and the 7-day move under it (no date), no quality line when unowned; VIEW ALL opens Trending', async () => {
    const { trending } = mockFeeds();
    trending.mockResolvedValue({
      computedAt: '2026-03-12T12:00:00.000Z', window: '7d', direction: 'rising', game: 'pokemon',
      items: ['t1', 't2', 't3', 't4', 't5', 't6', 't7'].map((id, index) => trendingCard(id, 20 - index)),
    });
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByTestId('home-overview-trend-t1', {}, WAIT)).toBeTruthy();
    expect(trending).toHaveBeenCalledWith({ direction: 'rising', window: '7d', game: 'pokemon', limit: 6 });
    expect(screen.getByTestId('home-overview-trend-t6')).toBeTruthy();
    expect(screen.queryByTestId('home-overview-trend-t7')).toBeNull();
    // No old % badge; the 7-day move sits under the price (owner 2026-12-08).
    expect(screen.queryByTestId('home-overview-trend-t1-badge')).toBeNull();
    expect(screen.getByTestId('home-overview-trend-t1-price-change-label')).toHaveTextContent('$20.00 (20%)');
    expect(screen.getByTestId('home-overview-trend-t1-price-change-arrow-up')).toBeTruthy();
    expect(screen.getByTestId('home-overview-trend-t1-price-change-label')).toHaveStyle({ color: colors.green500, fontSize: 12 });
    expect(screen.getByTestId('home-overview-trend-t6-price-change-label')).toHaveTextContent('$20.00 (15%)');
    // Trending tiles carry no date: it's always the 7-day move (owner, 2026-12-08).
    expect(screen.queryByText(/SINCE/)).toBeNull();
    expect(screen.getByTestId('home-overview-trend-t1-price')).toHaveTextContent('$120.00');
    expect(screen.getByText('Riser t1')).toHaveStyle({ fontSize: 15 });
    expect(screen.getByTestId('home-overview-trend-t1-price')).toHaveStyle({ fontSize: 14 });
    // Nothing owned: no "NEAR MINT · QTY" line at all.
    expect(screen.queryByTestId('home-overview-trend-t1-quality')).toBeNull();
    expect(screen.queryByText(/QTY/)).toBeNull();
    expect(screen.queryByTestId('home-overview-trend-t1-quantity')).toBeNull();
    expect(screen.queryByTestId('home-overview-hot-a')).toBeNull();
    expect(screen.getByText('TRENDING CARDS')).toBeTruthy();

    fireEvent.press(screen.getByTestId('home-overview-trending-header-view-all'));
    expect(mockPush).toHaveBeenLastCalledWith('/trending');
    expect(mockCapture).toHaveBeenCalledWith('trending_view_all_tapped');

    fireEvent.press(screen.getByTestId('home-overview-trend-t2'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/cards/[cardId]', params: { cardId: 't2' } });
    expect(mockCapture).toHaveBeenCalledWith('trending_card_opened', { card_id: 't2', rank: 2, direction: 'rising', window: '7d' });
  });

  it('owned trending cards read "NEAR MINT · QTY n"; unowned ones show no quality line', async () => {
    const { trending } = mockFeeds();
    mockOwned({ t1: 3, t2: 0 });
    trending.mockResolvedValue({
      computedAt: '', window: '7d', direction: 'rising', game: 'pokemon',
      items: [trendingCard('t1', 18.4), trendingCard('t2', 5), trendingCard('t3', 3)],
    });
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByTestId('home-overview-trend-t1-quality', {}, WAIT)).toHaveTextContent('NEAR MINT · QTY 3');
    expect(screen.getByTestId('home-overview-trend-t1-quality')).toHaveStyle({ fontSize: 12 });
    expect(screen.queryByTestId('home-overview-trend-t1-quantity')).toBeNull();
    // Owned or not, the move keeps its own line under the price. No usable
    // computedAt: no date after it.
    expect(screen.getByTestId('home-overview-trend-t1-price-change-label')).toHaveTextContent('$20.00 (18%)');
    expect(screen.getByTestId('home-overview-trend-t2-price-change-label')).toHaveTextContent('$20.00 (5.0%)');
    expect(screen.queryByText(/SINCE/)).toBeNull();
    expect(screen.queryByTestId('home-overview-trend-t2-quality')).toBeNull();
    expect(screen.queryByTestId('home-overview-trend-t3-quality')).toBeNull();
  });

  it('only TODAY\'S MOVERS and TRENDING CARDS: no UPCOMING SHOWS, FOR YOU, FINISH YOUR SETS or SEALED', async () => {
    const { trending, forYou, searchPage } = mockFeeds();
    trending.mockResolvedValue({ computedAt: '', window: '7d', direction: 'rising', game: 'pokemon', items: [trendingCard('t1', 18.4)] });
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByTestId('home-overview-trend-t1', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('home-overview-shows')).toBeNull();
    expect(screen.queryByText('UPCOMING SHOWS')).toBeNull();
    expect(screen.queryByTestId('event-card-future-show')).toBeNull();
    expect(screen.queryByText('CARDS FOR YOU')).toBeNull();
    expect(screen.queryByText('FINISH YOUR SETS')).toBeNull();
    expect(screen.queryByText('SEALED')).toBeNull();
    expect(forYou).not.toHaveBeenCalled();
    expect(searchPage).not.toHaveBeenCalledWith('', expect.anything(), 0, expect.objectContaining({ kind: 'sealed' }));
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
    mockFeeds({ hot: [hotCard('a'), hotCard('b', { priceKind: 'slab', grader: 'PSA', grade: '10' }), ...['c', 'd', 'e', 'f', 'g'].map((id) => hotCard(id))] });
    const onViewAllCards = jest.fn();
    renderWithProviders(<OverviewPage onViewAllCards={onViewAllCards} />);

    expect(await screen.findByTestId('home-overview-hot-a', {}, WAIT)).toBeTruthy();
    expect(screen.getByTestId('home-overview-hot-f')).toBeTruthy();
    expect(screen.queryByTestId('home-overview-hot-g')).toBeNull();
    expect(screen.getByTestId('home-overview-hot-a-quality')).toHaveTextContent('NEAR MINT');
    expect(screen.getByTestId('home-overview-hot-b-quality')).toHaveTextContent('PSA 10');
    expect(within(screen.getByTestId('home-overview-trending')).queryByText('0')).toBeNull();
    // Hot cards carry no window change.
    expect(screen.queryByTestId('home-overview-hot-a-price-change')).toBeNull();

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
    expect(screen.queryByTestId('home-overview-card-sv8-238-price-change')).toBeNull();
  });

  it('TODAY\'S MOVERS: owned cards by dollar impact on the balance, above TRENDING CARDS', async () => {
    const { trending } = mockFeeds();
    trending.mockResolvedValue({ computedAt: '', window: '7d', direction: 'rising', game: 'pokemon', items: [trendingCard('t1', 18.4)] });
    const original = MockSpotlightRepository.prototype.loadInventoryEntries;
    jest.spyOn(MockSpotlightRepository.prototype, 'loadInventoryEntries').mockImplementation(async function (
      this: MockSpotlightRepository,
      query,
    ) {
      const seeded = await original.call(this, query);
      const template = { ...seeded.data![0], hasMarketPrice: true, currencyCode: 'USD', marketPrice: 300 };
      const data = [
        { ...template, id: 'flat', cardId: 'flat', quantity: 1, dayChangeAmount: 0, dayChangePercent: 0 },
        { ...template, id: 'small', cardId: 'small', quantity: 1, dayChangeAmount: 4, dayChangePercent: 2 },
        { ...template, id: 'pair', cardId: 'pair', quantity: 2, dayChangeAmount: 90, dayChangePercent: 30 },
      ];
      return { ...seeded, state: 'success', data } as never;
    });
    renderWithProviders(<OverviewPage />);

    expect(await screen.findByTestId('home-overview-mover-pair', {}, WAIT)).toBeTruthy();
    expect(screen.getByText('TODAY\'S MOVERS')).toBeTruthy();
    expect(screen.getByTestId('home-overview-mover-pair-price-change')).toHaveTextContent(/\$180\.00/);
    expect(screen.getByTestId('home-overview-mover-small')).toBeTruthy();
    expect(screen.queryByTestId('home-overview-mover-flat')).toBeNull();
    // Movers sit above trending.
    expect(await screen.findByTestId('home-overview-trend-t1', {}, WAIT)).toBeTruthy();
    expect(screen.getAllByTestId(/^home-overview-(movers|trending)$/).map((node) => node.props.testID))
      .toEqual(['home-overview-movers', 'home-overview-trending']);
  });
});
