import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import type { MarketSetCard } from '@spotlight/api-client';

import type { CollapsiblePageProps } from '@/components/page-tab-pager';
import {
  buildDevMarketAnalytics,
  buildDevMarketSetCards,
  buildDevMarketSetPerformance,
} from '@/dev/dev-market-analytics';
import { SET_CARDS_PAGE } from '@/features/market/components/set-cards-list';
import { MarketAnalyticsPage } from '@/features/market/screens/market-analytics-page';
import { compareCardNumbers, filterSetCards, sortSetCards } from '@/features/market/set-cards-model';
import { clearMarketAnalyticsCache } from '@/features/market/use-market-analytics';
import { clearMarketSetCardsCache } from '@/features/market/use-market-set-cards';
import { clearMarketSetPerformanceCache } from '@/features/market/use-market-set-performance';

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

function card(number: string | null, priceUsd: number | null, changePct: number | null, name = `Card ${number}`): MarketSetCard {
  return {
    cardId: `s-${number ?? name}`,
    name,
    setName: 'Set',
    number,
    imageUrl: null,
    game: 'pokemon',
    rarity: null,
    priceUsd,
    thenPriceUsd: null,
    changePct,
    changeUsd: null,
  };
}

const ids = (cards: readonly MarketSetCard[]) => cards.map((item) => item.number);

describe('set card sorting', () => {
  const cards = [
    card('1', 0.25, 80),   // sub-$1 big gainer
    card('2', 5, 10),
    card('3', 12, -20),
    card('4', 3, null),    // no change
    card('5', 0.5, -60),   // sub-$1 big loser
    card('6', 40, 10),     // ties #2 on %
    card('7', null, null), // unpriced
  ];

  it('Gainers: % desc, sub-$1 below every $1+ card, nulls last, ties by number', () => {
    expect(ids(sortSetCards(cards, 'gainers'))).toEqual(['2', '6', '3', '1', '5', '4', '7']);
  });

  it('Losers: % asc with the same $1 floor and nulls last', () => {
    expect(ids(sortSetCards(cards, 'losers'))).toEqual(['3', '2', '6', '5', '1', '4', '7']);
  });

  it('Price: high to low, unpriced last', () => {
    expect(ids(sortSetCards(cards, 'price'))).toEqual(['6', '3', '2', '4', '5', '1', '7']);
  });

  it('Number: natural order, non-numeric after, none last', () => {
    const mixed = [card('100', 1, 1), card('TG01', 1, 1), card('10', 1, 1), card(null, 1, 1, 'NoNum'), card('2', 1, 1), card('2a', 1, 1)];
    expect(ids(sortSetCards(mixed, 'number'))).toEqual(['2', '2a', '10', '100', 'TG01', null]);
    expect(compareCardNumbers('2', '10')).toBeLessThan(0);
    expect(compareCardNumbers('TG10', 'TG2')).toBeGreaterThan(0);
  });

  it('does not mutate its input', () => {
    const copy = [...cards];
    sortSetCards(cards, 'price');
    expect(cards).toEqual(copy);
  });
});

describe('set card search', () => {
  const cards = [card('25', 1, 1, 'Pikachu'), card('669', 1, 1, 'Flabébé'), card('125', 1, 1, 'Electabuzz')];

  it('matches names ignoring case and accents', () => {
    expect(filterSetCards(cards, 'PIKA').map((item) => item.name)).toEqual(['Pikachu']);
    expect(filterSetCards(cards, 'flabebe').map((item) => item.name)).toEqual(['Flabébé']);
  });

  it('matches numbers, with or without a leading #', () => {
    expect(filterSetCards(cards, '25').map((item) => item.number)).toEqual(['25', '125']);
    expect(filterSetCards(cards, '#669').map((item) => item.number)).toEqual(['669']);
  });

  it('an empty query keeps every card', () => {
    expect(filterSetCards(cards, '  ')).toHaveLength(3);
  });
});

const page: CollapsiblePageProps = {
  contentContainerStyle: { minHeight: 800, paddingTop: 100 },
  onScroll: () => {},
  progressViewOffset: 100,
  scrollEventThrottle: 16,
  scrollToOverflowEnabled: true,
};

const ID = 'market-analytics-page';
const LIST = `${ID}-set-cards`;
const SET = buildDevMarketAnalytics('pokemon', '30d').setsRising[0];

function renderSet(overrides: Parameters<typeof createTestSpotlightRepository>[0] = {}) {
  const getMarketSetCards = jest.fn(async ({ game, setId, window }) => buildDevMarketSetCards(game ?? 'pokemon', setId, window));
  const spotlightRepository = createTestSpotlightRepository({
    getMarketAnalytics: async ({ game, window }) => buildDevMarketAnalytics(game, window),
    getMarketSetPerformance: async ({ game, setId, window }) => buildDevMarketSetPerformance(game ?? 'pokemon', setId, window),
    getMarketSetCards,
    fetchCalendar: async () => ({ items: [] }),
    ...overrides,
  });
  renderWithProviders(
    <MarketAnalyticsPage
      initialZoomedSet={{ setId: SET.setId, game: 'pokemon', name: SET.name, logoUrl: null }}
      page={page}
    />,
    { spotlightRepository },
  );
  return { getMarketSetCards };
}

/** Row card ids in render order. */
function rowIds() {
  const list = screen.getByTestId(`${LIST}-list`);
  return within(list).getAllByRole('button').map((node) => (node.props.testID as string).slice(`${LIST}-`.length));
}

beforeEach(() => {
  clearMarketAnalyticsCache();
  clearMarketSetPerformanceCache();
  clearMarketSetCardsCache();
  mockCapture.mockClear();
  mockPush.mockClear();
});

describe('set page card list', () => {
  const all = buildDevMarketSetCards('pokemon', SET.setId, '30d')!.cards;

  it('reads every card with the window and lists them Gainers-first, a page at a time', async () => {
    const { getMarketSetCards } = renderSet();
    await screen.findByTestId(`${LIST}-list`);
    expect(getMarketSetCards).toHaveBeenCalledWith({ game: 'pokemon', setId: SET.setId, window: '30d' });
    expect(screen.getByTestId(`${LIST}-sort-gainers`).props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId(`${LIST}-search-input`).props.placeholder).toBe('Search this set');

    const gainers = sortSetCards(all, 'gainers');
    expect(all.length).toBeGreaterThan(SET_CARDS_PAGE);
    expect(rowIds()).toEqual(gainers.slice(0, SET_CARDS_PAGE).map((item) => item.cardId));
    fireEvent.press(screen.getByTestId(`${LIST}-more-view-more`));
    expect(rowIds()).toHaveLength(Math.min(all.length, SET_CARDS_PAGE * 2));
  });

  it('shows price and colored % per row, and "—" for a card with no change', async () => {
    renderSet();
    await screen.findByTestId(`${LIST}-list`);
    fireEvent.press(screen.getByTestId(`${LIST}-sort-price`));
    const byPrice = sortSetCards(all, 'price');
    const priced = byPrice.find((item) => item.changePct != null)!;
    expect(screen.getByTestId(`${LIST}-${priced.cardId}-value`)).toHaveTextContent(/^\$[\d,]+\.\d\d$/);
    expect(screen.getByTestId(`${LIST}-${priced.cardId}-change`)).toHaveTextContent(`${Math.abs(priced.changePct!).toFixed(1)}%`);
    const unmoved = byPrice.slice(0, SET_CARDS_PAGE).find((item) => item.changePct == null);
    expect(unmoved).toBeDefined();
    expect(screen.getByTestId(`${LIST}-${unmoved!.cardId}-change`)).toHaveTextContent('—');
  });

  it('sorts by each chip and tracks the sort', async () => {
    renderSet();
    await screen.findByTestId(`${LIST}-list`);
    for (const sort of ['losers', 'price', 'number'] as const) {
      fireEvent.press(screen.getByTestId(`${LIST}-sort-${sort}`));
      expect(rowIds()).toEqual(sortSetCards(all, sort).slice(0, SET_CARDS_PAGE).map((item) => item.cardId));
      expect(mockCapture).toHaveBeenCalledWith('market_set_cards_sorted', { sort });
    }
    // Sub-$1 cards sit below every $1+ mover under Losers.
    fireEvent.press(screen.getByTestId(`${LIST}-sort-losers`));
    const losers = sortSetCards(all, 'losers');
    const firstCheap = losers.findIndex((item) => (item.priceUsd ?? 0) < 1);
    expect(losers.slice(firstCheap).some((item) => (item.priceUsd ?? 0) >= 1 && item.changePct != null)).toBe(false);
  });

  it('filters by name or number and tracks one search per settled query, without the text', async () => {
    jest.useFakeTimers();
    try {
      renderSet();
      await screen.findByTestId(`${LIST}-list`);
      const target = all[all.length - 1];
      fireEvent.changeText(screen.getByTestId(`${LIST}-search-input`), `#${target.number}`);
      expect(rowIds()).toContain(target.cardId);
      expect(rowIds().every((id) => all.find((item) => item.cardId === id)!.number!.includes(target.number!))).toBe(true);
      act(() => {
        jest.advanceTimersByTime(1000);
      });
      const searched = mockCapture.mock.calls.filter(([event]) => event === 'market_set_cards_searched');
      expect(searched).toEqual([['market_set_cards_searched', { result_count: rowIds().length }]]);

      fireEvent.changeText(screen.getByTestId(`${LIST}-search-input`), target.name.toUpperCase());
      expect(rowIds()).toContain(target.cardId);
      fireEvent.changeText(screen.getByTestId(`${LIST}-search-input`), 'zzzz');
      expect(screen.getByTestId(`${LIST}-no-match`)).toBeTruthy();
      act(() => {
        jest.advanceTimersByTime(1000);
      });
      // The intermediate query never settled; 'zzzz' did.
      expect(mockCapture.mock.calls.filter(([event]) => event === 'market_set_cards_searched')).toHaveLength(2);
      fireEvent.press(screen.getByTestId(`${LIST}-search-clear`));
      expect(rowIds()).toHaveLength(SET_CARDS_PAGE);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a row opens the card page once until the tab regains focus', async () => {
    renderSet();
    await screen.findByTestId(`${LIST}-list`);
    const top = sortSetCards(all, 'gainers')[0];
    fireEvent.press(screen.getByTestId(`${LIST}-${top.cardId}`));
    fireEvent.press(screen.getByTestId(`${LIST}-${top.cardId}`));
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/cards/[cardId]', params: { cardId: top.cardId, name: top.name } });
    expect(mockCapture).toHaveBeenCalledWith('market_card_opened', { source: 'set_page' });
  });

  it('falls back to risers / fallers when the server has no card list (404)', async () => {
    renderSet({ getMarketSetCards: jest.fn(async () => null) });
    const perf = buildDevMarketSetPerformance('pokemon', SET.setId, '30d')!;
    expect(await screen.findByTestId(`${ID}-set-risers-${perf.risers[0].cardId}`)).toBeTruthy();
    expect(screen.queryByTestId(`${LIST}-list`)).toBeNull();
    fireEvent.press(screen.getByTestId(`${ID}-set-risers-${perf.risers[0].cardId}`));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/cards/[cardId]',
      params: { cardId: perf.risers[0].cardId, name: perf.risers[0].name },
    });
  });

  it('falls back to risers / fallers when the card list read fails', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    renderSet({ getMarketSetCards: jest.fn(async () => { throw new Error('offline'); }) });
    const perf = buildDevMarketSetPerformance('pokemon', SET.setId, '30d')!;
    expect(await screen.findByTestId(`${ID}-set-risers-${perf.risers[0].cardId}`)).toBeTruthy();
    expect(screen.queryByTestId(`${LIST}-list`)).toBeNull();
    warn.mockRestore();
  });

  it('shows a short empty state on 404 when there are no risers or fallers either', async () => {
    renderSet({
      getMarketSetCards: jest.fn(async () => null),
      getMarketSetPerformance: async ({ game, setId, window }) => ({
        ...buildDevMarketSetPerformance(game ?? 'pokemon', setId, window)!,
        risers: [],
        fallers: [],
      }),
    });
    expect(await screen.findByTestId(`${ID}-set-cards-unavailable`)).toBeTruthy();
  });

  it('says so for a set with no cards', async () => {
    renderSet({
      getMarketSetCards: jest.fn(async () => ({ setId: SET.setId, game: 'pokemon' as const, window: '30d' as const, asOf: null, cards: [] })),
    });
    expect(await screen.findByTestId(`${LIST}-empty`)).toBeTruthy();
  });

  it('keeps the sort when the window changes and re-reads the cards', async () => {
    const { getMarketSetCards } = renderSet();
    await screen.findByTestId(`${LIST}-list`);
    fireEvent.press(screen.getByTestId(`${LIST}-sort-number`));
    fireEvent.press(screen.getByTestId(`${ID}-set-window-90d`));
    await waitFor(() => expect(getMarketSetCards).toHaveBeenLastCalledWith({ game: 'pokemon', setId: SET.setId, window: '90d' }));
    await screen.findByTestId(`${LIST}-list`);
    expect(screen.getByTestId(`${LIST}-sort-number`).props.accessibilityState).toMatchObject({ selected: true });
    const ninety = buildDevMarketSetCards('pokemon', SET.setId, '90d')!.cards;
    expect(rowIds()).toEqual(sortSetCards(ninety, 'number').slice(0, SET_CARDS_PAGE).map((item) => item.cardId));
  });
});
