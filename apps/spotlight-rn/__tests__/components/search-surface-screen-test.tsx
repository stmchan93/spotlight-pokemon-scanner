import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import { BackHandler, StyleSheet } from 'react-native';
import { MockSpotlightRepository, type CardGame, type CatalogSearchResult } from '@spotlight/api-client';

import { TabPagerPageContext, type TabPagerPageApi } from '@/components/tab-pager/tab-pager-page-context';
import { addRecentSearch, clearRecentSearches } from '@/features/catalog/recent-searches-store';
import { DEFAULT_SEARCH_FILTERS, resetSessionSearchFilters, setSessionSearchFilters } from '@/features/catalog/search-filters';
import { SearchSurface } from '@/features/catalog/search-surface';
import { resetSavedEventsForTests, toggleSavedEvent } from '@/features/events/saved-events-store';
import { searchUsers } from '@/features/profile/profile-service';
import * as authProvider from '@/providers/auth-provider';

import { resetLiveShowPillForTests } from '@/features/events/live-show-pill-store';
import { makeEvent, makeLiveEvent } from '../features/events/event-fixtures';
import { renderWithProviders } from '../test-utils';

/**
 * Search (Figma 6775:18675 landing → 6775:18382 suggestions → 6771:11904
 * results) through `SearchSurface`, so the navigation each tap lands on is
 * checked too.
 */

const mockPush = jest.fn();
jest.mock('expo-router', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    useFocusEffect: (effect: () => void | (() => void)) => {
      React.useEffect(() => effect(), [effect]);
    },
    useGlobalSearchParams: () => ({}),
    usePathname: () => '/search',
    useRouter: () => ({ back: jest.fn(), canGoBack: jest.fn(() => false), push: mockPush, replace: jest.fn() }),
  };
});

jest.mock('@/features/profile/profile-service', () => ({
  ...jest.requireActual('@/features/profile/profile-service'),
  fetchFollowers: jest.fn(async () => []),
  fetchFollowing: jest.fn(async () => []),
  fetchSuggestedUsers: jest.fn(async () => ({ failed: false, profiles: [] })),
  searchUsers: jest.fn(),
}));

jest.mock('@/features/social/social-service', () => ({
  ...jest.requireActual('@/features/social/social-service'),
  fetchUnreadNotificationCount: jest.fn(async () => 0),
}));

const WAIT = { timeout: 3000 };
const SHOW = makeEvent({ id: 'future-show', shortTitle: 'Spotlight Reno', city: 'Reno, NV', startDate: '2099-03-01', endDate: '2099-03-02' });

function sealedProduct(id: string, name: string): CatalogSearchResult {
  return {
    cardId: id,
    cardNumber: '',
    currencyCode: 'USD',
    id,
    imageUrl: '',
    marketPrice: 120,
    name,
    ownedQuantity: 0,
    productKind: 'sealed',
    setName: 'Surging Sparks',
  } as CatalogSearchResult;
}

function mockCatalog({ sealed = [] as CatalogSearchResult[] } = {}) {
  jest.spyOn(MockSpotlightRepository.prototype, 'getSetProgress').mockImplementation(async (game: CardGame) => ({ game, sets: [] }));
  jest.spyOn(MockSpotlightRepository.prototype, 'listExpansions').mockResolvedValue([]);
  jest.spyOn(MockSpotlightRepository.prototype, 'listCardsInExpansion').mockResolvedValue([]);
  jest.spyOn(MockSpotlightRepository.prototype, 'getProfilesTopHoldings').mockResolvedValue([]);
  jest.spyOn(MockSpotlightRepository.prototype, 'fetchSpotlightEvents').mockResolvedValue({ items: [SHOW] });
  jest.spyOn(MockSpotlightRepository.prototype, 'fetchTrendingSearches').mockResolvedValue([
    { query: 'mega charizard', count: 40 },
    { query: 'umbreon', count: 22 },
  ] as never);
  const logSearchEvent = jest.spyOn(MockSpotlightRepository.prototype, 'logSearchEvent').mockResolvedValue();
  const searchPage = jest
    .spyOn(MockSpotlightRepository.prototype, 'searchCatalogCardsPage')
    .mockImplementation(async (_query, _limit, _offset, options) => ({
      cards: options?.kind === 'sealed' ? sealed : [],
      hasMore: false,
    }));
  return { logSearchEvent, searchPage };
}

async function submit(query: string) {
  const field = await screen.findByTestId('search-field');
  fireEvent(field, 'focus');
  fireEvent.changeText(field, query);
  await act(async () => {
    fireEvent(field, 'submitEditing');
  });
}

describe('Search', () => {
  beforeEach(() => {
    (searchUsers as jest.Mock).mockResolvedValue([]);
  });

  afterEach(() => {
    act(() => clearRecentSearches('anonymous'));
    act(() => resetSessionSearchFilters());
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('landing: TRENDING SEARCHES, UPCOMING SHOWS and SEALED, never the old game chips', async () => {
    mockCatalog({ sealed: [sealedProduct('etb-1', 'Surging Sparks ETB')] });
    renderWithProviders(<SearchSurface mode="tab" />);

    expect(await screen.findByTestId('search-trending-mega charizard')).toBeTruthy();
    expect(screen.getByText('TRENDING SEARCHES')).toBeTruthy();
    expect(await screen.findByTestId('event-card-future-show')).toBeTruthy();
    expect(screen.getByText('UPCOMING SHOWS')).toBeTruthy();
    expect(screen.queryByTestId('search-recent')).toBeNull();
    expect(screen.queryByTestId('game-sets-game-chips')).toBeNull();
    expect(screen.queryByTestId('search-tabs')).toBeNull();
    // Figma 6769:10710: SCAN top-left, the filter button beside it on the toolbar.
    expect(screen.queryByTestId('search-scan')).toBeNull();
    expect(StyleSheet.flatten(screen.getByTestId('search-field-gap').props.style).height).toBe(8);
    expect(screen.getByTestId('search-field').props.placeholder).toBe('SEARCH CARDS, PEOPLE, SHOWS');
    expect(screen.getByTestId('search-filter')).toBeTruthy();

    fireEvent.press(screen.getByTestId('event-card-future-show'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'future-show' } });
  });

  // Owner, 2026-11-28: SHOWS, then CARDS, then SEALED. With no trending data
  // the cards are the newest set's priciest, still titled just CARDS (owner,
  // 2026-11-29), and the filter is the square beside the field.
  it('landing without trending data still shows CARDS, between SHOWS and SEALED', async () => {
    mockCatalog({ sealed: [sealedProduct('etb-1', 'Surging Sparks ETB')] });
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchHotCards').mockResolvedValue(null);
    jest.spyOn(MockSpotlightRepository.prototype, 'listExpansions').mockResolvedValue([
      { id: 'sv8', name: 'Surging Sparks', series: null, code: null, language: 'English', releaseDate: '2024-11-08', imageUrl: null, cardCount: 2 } as never,
    ]);
    jest.spyOn(MockSpotlightRepository.prototype, 'listCardsInExpansion').mockResolvedValue([
      { ...sealedProduct('pika', 'Pikachu ex'), productKind: 'card', cardId: 'sv8-238', marketPrice: 300 },
    ] as never);
    renderWithProviders(<SearchSurface mode="tab" />);

    expect(await screen.findByTestId('search-cards')).toBeTruthy();
    expect(screen.getByText('CARDS')).toBeTruthy();
    expect(screen.queryByText('PRICIEST CARDS')).toBeNull();
    expect(screen.queryByText('TRENDING CARDS')).toBeNull();
    expect(screen.getByTestId('search-card-sv8-238')).toBeTruthy();
    expect(await screen.findByTestId('search-sealed')).toBeTruthy();
    const order = screen
      .getAllByTestId(/^search-(shows|cards|sealed)$/)
      .map((node) => node.props.testID);
    expect(order).toEqual(['search-shows', 'search-cards', 'search-sealed']);
    // Figma 6876:2868: the 40pt square filter button, in the field's row.
    expect(StyleSheet.flatten(screen.getByTestId('search-filter').props.style).width).toBe(40);
  });

  // Prod, 2026-12-02: one hot card (Darkness Energy) drew one tile and a blank.
  it('a hot list too short to fill the row loses to the newest set\'s cards', async () => {
    mockCatalog({ sealed: [] });
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchHotCards').mockResolvedValue({
      computedAt: '2026-12-02T00:00:00Z', windowHours: 24, minDistinctUsers: 3, eligible: true,
      items: [{ cardId: 'sm1-170', game: 'pokemon', name: 'Darkness Energy', number: '170', setName: 'Sun & Moon',
        imageUrl: '', distinctUsers: 3, baselineRatio: 2, priceNow: 0.23, changePercent7d: null, currencyCode: 'USD' }],
    } as never);
    jest.spyOn(MockSpotlightRepository.prototype, 'listExpansions').mockResolvedValue([
      { id: 'sv8', name: 'Surging Sparks', series: null, code: null, language: 'English', releaseDate: '2024-11-08', imageUrl: null, cardCount: 2 } as never,
    ]);
    jest.spyOn(MockSpotlightRepository.prototype, 'listCardsInExpansion').mockResolvedValue([
      { ...sealedProduct('pika', 'Pikachu ex'), productKind: 'card', cardId: 'sv8-238', marketPrice: 300 },
    ] as never);
    renderWithProviders(<SearchSurface mode="tab" />);

    expect(await screen.findByTestId('search-card-sv8-238')).toBeTruthy();
    expect(screen.queryByTestId('search-hot-sm1-170')).toBeNull();
  });

  it('a submit shows CARDS | SEALED | COLLECTORS | EVENTS, searches ALL games, logs it and saves it to RECENT', async () => {
    const { logSearchEvent, searchPage } = mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);

    await submit('gengar');
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    // Figma 6771:12533: the underline tab rail in this order, no FOR YOU.
    const tabOrder = within(screen.getByTestId('search-tabs'))
      .getAllByTestId(/^search-tabs-tab-[a-z]+$/)
      .map((node) => node.props.testID);
    expect(tabOrder).toEqual(['search-tabs-tab-cards', 'search-tabs-tab-sealed', 'search-tabs-tab-people', 'search-tabs-tab-events']);
    for (const label of ['CARDS', 'SEALED', 'COLLECTORS', 'EVENTS']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.queryByText('FOR YOU')).toBeNull();
    expect(screen.getByTestId('search-tabs-rail')).toBeTruthy();
    expect(screen.getByTestId('search-tabs-tab-cards').props.accessibilityState).toMatchObject({ selected: true });
    expect(StyleSheet.flatten(screen.getByTestId('search-tabs-tab-cards-underline').props.style).backgroundColor).not.toBe('transparent');
    expect(StyleSheet.flatten(screen.getByTestId('search-tabs-tab-sealed-underline').props.style).backgroundColor).toBe('transparent');
    await waitFor(() =>
      expect(searchPage).toHaveBeenCalledWith('gengar', expect.any(Number), 0, expect.objectContaining({ game: 'all' })),
    );
    expect(logSearchEvent).toHaveBeenCalledWith('gengar', null);
    // SEALED is only searched once its tab is opened.
    expect(searchPage).not.toHaveBeenCalledWith('gengar', expect.any(Number), 0, expect.objectContaining({ kind: 'sealed' }));

    // Clearing returns to the landing, now with RECENT SEARCHES and CLEAR.
    fireEvent.press(screen.getByTestId('search-clear'));
    expect(await screen.findByTestId('search-recent-gengar')).toBeTruthy();
    expect(screen.queryByTestId('search-tabs')).toBeNull();
    fireEvent.press(screen.getByTestId('search-recent-clear'));
    await waitFor(() => expect(screen.queryByTestId('search-recent')).not.toBeOnTheScreen());
  });

  // Owner, 2026-12-02 ("the search occurs twice"): a second submit kept the
  // previous query's cards up until the new page landed, then swapped them.
  it('a new submit never shows the previous query\'s cards while its own load', async () => {
    const { searchPage } = mockCatalog();
    let releasePikachu: () => void = () => undefined;
    const pikachuLanded = new Promise<void>((resolve) => {
      releasePikachu = resolve;
    });
    searchPage.mockImplementation(async (query) => {
      if (query === 'pikachu') {
        await pikachuLanded;
      }
      const name = query === 'gengar' ? 'Gengar' : 'Pikachu';
      return { cards: [{ ...sealedProduct(`${query}-1`, name), productKind: undefined }], hasMore: false };
    });
    renderWithProviders(<SearchSurface mode="tab" />);

    await submit('gengar');
    expect(await screen.findByTestId('catalog-result-gengar-1', {}, WAIT)).toBeTruthy();

    await submit('pikachu');
    expect(screen.queryByTestId('catalog-result-gengar-1')).toBeNull();
    expect(screen.getByTestId('search-cards-loading')).toBeTruthy();
    await waitFor(() => expect(searchPage).toHaveBeenCalledWith('pikachu', expect.any(Number), 0, expect.objectContaining({ game: 'all' })));
    expect(screen.queryByTestId('catalog-result-gengar-1')).toBeNull();

    await act(async () => {
      releasePikachu();
    });
    expect(await screen.findByTestId('catalog-result-pikachu-1', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('catalog-result-gengar-1')).toBeNull();
  });

  it('a trending chip submits its query', async () => {
    const { searchPage } = mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);
    const chip = await screen.findByTestId('search-trending-umbreon');
    await act(async () => {
      fireEvent.press(chip);
    });
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(screen.getByTestId('search-field').props.value).toBe('umbreon');
    await waitFor(() =>
      expect(searchPage).toHaveBeenCalledWith('umbreon', expect.any(Number), 0, expect.objectContaining({ game: 'all' })),
    );
  });

  it('focusing the field lists suggestions; tapping one submits it', async () => {
    const { logSearchEvent } = mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);

    const field = await screen.findByTestId('search-field');
    fireEvent(field, 'focus');
    expect(screen.getByTestId('search-suggestions')).toBeTruthy();
    expect(screen.queryByTestId('search-landing')).toBeNull();

    fireEvent.changeText(field, 'mega');
    const suggestion = await screen.findByTestId('search-suggestion-mega charizard');
    await act(async () => {
      fireEvent.press(suggestion);
    });
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(screen.getByTestId('search-field').props.value).toBe('mega charizard');
    expect(logSearchEvent).toHaveBeenCalledWith('mega charizard', null);
  });

  it('a suggestion tap still fills the field when the tap blurs it first (device order)', async () => {
    mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);

    const field = await screen.findByTestId('search-field');
    fireEvent(field, 'focus');
    fireEvent.changeText(field, 'mega');
    const suggestion = await screen.findByTestId('search-suggestion-mega charizard');
    fireEvent(field, 'blur');
    await act(async () => {
      fireEvent.press(screen.getByTestId('search-suggestion-mega charizard'));
    });
    expect(suggestion).toBeTruthy();
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(screen.getByTestId('search-field').props.value).toBe('mega charizard');
  });

  it('the filter sheet\'s POKEMON re-runs the current search for Pokémon only', async () => {
    const { searchPage } = mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);

    await submit('gengar');
    await waitFor(() =>
      expect(searchPage).toHaveBeenCalledWith('gengar', expect.any(Number), 0, expect.objectContaining({ game: 'all' })),
    );
    fireEvent.press(screen.getByTestId('search-filter'));
    fireEvent.press(await screen.findByTestId('search-filter-sheet-game-pokemon'));
    fireEvent.press(screen.getByTestId('search-filter-sheet-confirm'));
    await waitFor(() =>
      expect(searchPage).toHaveBeenCalledWith('gengar', expect.any(Number), 0, expect.objectContaining({ game: 'pokemon' })),
    );
    expect(screen.getByLabelText('Filters, 1 on')).toBeTruthy();
    expect(screen.getByTestId('search-applied-filters-game:pokemon')).toBeTruthy();
  });

  it('applied filters show as chips and a badge; removing one chip re-runs the search without it', async () => {
    const { searchPage } = mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);
    await submit('gengar');
    expect(screen.queryByTestId('search-applied-filters')).toBeNull();
    expect(screen.queryByTestId('search-filter-badge')).toBeNull();

    fireEvent.press(screen.getByTestId('search-filter'));
    fireEvent.press(await screen.findByTestId('search-filter-sheet-sort-price_asc'));
    fireEvent.press(screen.getByTestId('search-filter-sheet-game-pokemon'));
    fireEvent.press(screen.getByTestId('search-filter-sheet-condition-graded'));
    fireEvent.press(screen.getByTestId('search-filter-sheet-grader-PSA'));
    fireEvent.press(screen.getByTestId('search-filter-sheet-grade-PSA-10'));
    fireEvent.changeText(screen.getByTestId('search-filter-sheet-price-min'), '10');
    fireEvent.press(screen.getByTestId('search-filter-sheet-confirm'));

    await waitFor(() =>
      expect(searchPage).toHaveBeenLastCalledWith('gengar', expect.any(Number), 0, {
        condition: 'graded',
        game: 'pokemon',
        grades: [{ grade: '10', grader: 'PSA' }],
        priceMin: 10,
        sort: 'price_asc',
      }),
    );
    for (const id of ['sort', 'game:pokemon', 'condition', 'price']) {
      expect(screen.getByTestId(`search-applied-filters-${id}`)).toBeTruthy();
    }
    expect(screen.getByText('PRICE: LOW TO HIGH')).toBeTruthy();
    expect(screen.getByText('GRADED · PSA 10')).toBeTruthy();
    // Figma 6813:15735: 10 / 6 from the edge with the 1pt stroke inside.
    expect(StyleSheet.flatten(screen.getByTestId('search-applied-filters-sort').props.style)).toMatchObject({
      borderWidth: 1,
      paddingHorizontal: 9,
      paddingVertical: 5,
    });
    expect(screen.getByLabelText('Filters, 4 on')).toBeTruthy();
    expect(screen.getByTestId('search-filter-badge')).toBeTruthy();
    // Figma 6813:15715: filters on = the black square.
    expect(StyleSheet.flatten(screen.getByTestId('search-filter').props.style)).toMatchObject({
      backgroundColor: '#1A1A1A',
    });

    fireEvent.press(screen.getByTestId('search-applied-filters-price'));
    await waitFor(() =>
      expect(searchPage).toHaveBeenLastCalledWith('gengar', expect.any(Number), 0, {
        condition: 'graded',
        game: 'pokemon',
        grades: [{ grade: '10', grader: 'PSA' }],
        sort: 'price_asc',
      }),
    );
    expect(screen.queryByTestId('search-applied-filters-price')).toBeNull();

    fireEvent.press(screen.getByTestId('search-applied-filters-game:pokemon'));
    await waitFor(() =>
      expect(searchPage).toHaveBeenLastCalledWith('gengar', expect.any(Number), 0, {
        condition: 'graded',
        game: 'all',
        grades: [{ grade: '10', grader: 'PSA' }],
        sort: 'price_asc',
      }),
    );
    expect(screen.getByLabelText('Filters, 2 on')).toBeTruthy();
  });

  // Owner, 2026-12-01: ONE PIECE picked from the landing showed no chip.
  it('a category picked on the landing shows its chip under the field; removing it clears the filter', async () => {
    mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);
    expect(await screen.findByTestId('search-landing')).toBeTruthy();
    expect(screen.queryByTestId('search-applied-filters')).toBeNull();

    fireEvent.press(screen.getByTestId('search-filter'));
    fireEvent.press(await screen.findByTestId('search-filter-sheet-game-onepiece'));
    fireEvent.press(screen.getByTestId('search-filter-sheet-confirm'));

    expect(await screen.findByTestId('search-applied-filters-game:onepiece')).toBeTruthy();
    expect(within(screen.getByTestId('search-applied-filters-game:onepiece')).getByText('ONE PIECE')).toBeTruthy();
    expect(screen.getByTestId('search-landing')).toBeTruthy();
    expect(screen.getByLabelText('Filters, 1 on')).toBeTruthy();

    // Focusing the field hides the filter button, so the chips go with it.
    fireEvent(screen.getByTestId('search-field'), 'focus');
    expect(screen.queryByTestId('search-applied-filters')).toBeNull();
    fireEvent(screen.getByTestId('search-field'), 'blur');
    expect(await screen.findByTestId('search-applied-filters-game:onepiece')).toBeTruthy();

    fireEvent.press(screen.getByTestId('search-applied-filters-game:onepiece'));
    await waitFor(() => expect(screen.queryByTestId('search-applied-filters')).not.toBeOnTheScreen());
    expect(screen.getByLabelText('Filters')).toBeTruthy();
  });

  it('applied filters last for the session: a remounted Search keeps them', async () => {
    const { searchPage } = mockCatalog();
    const first = renderWithProviders(<SearchSurface mode="tab" />);
    fireEvent.press(await screen.findByTestId('search-filter'));
    fireEvent.press(await screen.findByTestId('search-filter-sheet-sort-newest'));
    fireEvent.press(screen.getByTestId('search-filter-sheet-confirm'));
    first.unmount();

    renderWithProviders(<SearchSurface mode="tab" />);
    expect(await screen.findByLabelText('Filters, 1 on')).toBeTruthy();
    await submit('gengar');
    await waitFor(() =>
      expect(searchPage).toHaveBeenCalledWith('gengar', expect.any(Number), 0, expect.objectContaining({ sort: 'newest' })),
    );
  });

  it('a result tile shows the matched price and what it is for; old payloads fall back to the market price', async () => {
    mockCatalog();
    jest.spyOn(MockSpotlightRepository.prototype, 'searchCatalogCardsPage').mockResolvedValue({
      cards: [
        {
          ...sealedProduct('gengar-psa', 'Gengar'),
          displayPrice: { amountUsd: 1450.12, condition: null, grade: '10', grader: 'PSA', kind: 'graded', label: 'PSA 10' },
          productKind: undefined,
        } as CatalogSearchResult,
        { ...sealedProduct('ludicolo', 'Ludicolo'), marketPrice: 10.56, productKind: undefined } as CatalogSearchResult,
      ],
      hasMore: false,
    });
    renderWithProviders(<SearchSurface mode="tab" />);
    await submit('gengar');

    expect(await screen.findByTestId('catalog-result-gengar-psa', {}, WAIT)).toBeTruthy();
    expect(screen.getByText('PSA 10')).toBeTruthy();
    expect(screen.getByText('$1,450.12')).toBeTruthy();
    expect(screen.getByText('$10.56')).toBeTruthy();
  });

  it('while the server builds its price index, results say so instead of "No matching cards"', async () => {
    mockCatalog();
    const page = jest
      .spyOn(MockSpotlightRepository.prototype, 'searchCatalogCardsPage')
      .mockResolvedValue({ cards: [], hasMore: false, priceIndexPending: true });
    renderWithProviders(<SearchSurface mode="tab" />);
    await submit('gengar');
    expect(await screen.findByTestId('search-cards-pending', {}, WAIT)).toBeTruthy();
    expect(screen.getByText('Preparing filters… try again in a moment.')).toBeTruthy();
    expect(screen.queryByTestId('search-cards-empty')).toBeNull();

    page.mockResolvedValue({ cards: [], hasMore: false });
    await act(async () => {
      fireEvent.press(screen.getByText('Try again'));
    });
    expect(await screen.findByTestId('search-cards-empty', {}, WAIT)).toBeTruthy();
  });

  it('focused: a back chevron with RECENT and TRENDING only; typing adds suggestion rows above them', async () => {
    mockCatalog();
    act(() => addRecentSearch('anonymous', 'gengar psa 10'));
    renderWithProviders(<SearchSurface mode="tab" />);
    expect(await screen.findByText('UPCOMING SHOWS')).toBeTruthy();
    expect(screen.queryByTestId('search-back')).toBeNull();

    const field = screen.getByTestId('search-field');
    fireEvent(field, 'focus');
    expect(screen.getByTestId('search-back')).toBeTruthy();
    expect(screen.getByTestId('search-recent-gengar psa 10')).toBeTruthy();
    expect(await screen.findByTestId('search-trending-umbreon')).toBeTruthy();
    expect(screen.queryByText('UPCOMING SHOWS')).toBeNull();
    expect(screen.queryByTestId('search-suggestion-gengar psa 10')).toBeNull();

    fireEvent.changeText(field, 'gen');
    expect(await screen.findByTestId('search-suggestion-gengar psa 10')).toBeTruthy();
    // RECENT and TRENDING stay under the suggestions.
    expect(screen.getByTestId('search-recent')).toBeTruthy();
    expect(screen.getByTestId('search-trending')).toBeTruthy();

    fireEvent.press(screen.getByTestId('search-back'));
    expect(await screen.findByText('UPCOMING SHOWS')).toBeTruthy();
    expect(screen.getByTestId('search-field').props.value).toBe('');
  });

  // Recent and trending are the same white outlined pill (12 / 8 from the edge,
  // stroke inside, Medium 14); section titles SemiBold 15, CLEAR Medium 13;
  // suggestions are 15, 20 apart; FOCUSED spaces its lists 40 apart, TYPING 24.
  // (Owner kept the pre-Figma-pass text sizes, 2026-11-29.)
  it('focused / typing metrics follow the frames', async () => {
    mockCatalog();
    act(() => addRecentSearch('anonymous', 'gengar psa 10'));
    renderWithProviders(<SearchSurface mode="tab" />);
    const field = await screen.findByTestId('search-field');
    fireEvent(field, 'focus');

    const trending = await screen.findByTestId('search-trending-umbreon');
    for (const chip of [screen.getByTestId('search-recent-gengar psa 10'), trending]) {
      const style = StyleSheet.flatten(chip.props.style);
      expect(style).toMatchObject({ backgroundColor: '#FFFFFF', borderWidth: 1, paddingHorizontal: 11, paddingVertical: 7 });
    }
    expect(StyleSheet.flatten(within(trending).getByText('umbreon').props.style)).toMatchObject({
      fontFamily: 'SpotlightBodyMedium',
      fontSize: 14,
    });
    for (const title of ['RECENT SEARCHES', 'TRENDING SEARCHES']) {
      expect(StyleSheet.flatten(screen.getByText(title).props.style)).toMatchObject({
        fontFamily: 'SpotlightBodySemiBold',
        fontSize: 15,
      });
    }
    expect(StyleSheet.flatten(screen.getByText('CLEAR').props.style)).toMatchObject({
      fontFamily: 'SpotlightBodyMedium',
      fontSize: 13,
    });
    expect(StyleSheet.flatten(screen.getByTestId('search-suggestions').props.contentContainerStyle).gap).toBe(40);

    fireEvent.changeText(field, 'gen');
    const suggestion = await screen.findByTestId('search-suggestion-gengar psa 10');
    expect(StyleSheet.flatten(within(suggestion).getByText('gengar psa 10').props.style).fontSize).toBe(15);
    let suggestionList = suggestion.parent;
    while (suggestionList && (suggestionList.props.testID === suggestion.props.testID || StyleSheet.flatten(suggestionList.props.style)?.gap === undefined)) {
      suggestionList = suggestionList.parent;
    }
    expect(StyleSheet.flatten(suggestionList?.props.style).gap).toBe(20);
    expect(StyleSheet.flatten(screen.getByTestId('search-suggestions').props.contentContainerStyle).gap).toBe(24);
  });

  it('SEALED searches sealed product for the query; COLLECTORS searches people; EVENTS matches shows', async () => {
    const { searchPage } = mockCatalog({ sealed: [sealedProduct('etb-1', 'Reno ETB')] });
    (searchUsers as jest.Mock).mockResolvedValue([
      {
        userID: '33333333-3333-4333-8333-333333333333',
        displayName: 'Reno Collector',
        handle: 'reno',
        avatarURL: null,
        labelerEnabled: false,
        adminEnabled: false,
        followerCount: 0,
        followingCount: 0,
        reputation: 0,
      },
    ]);
    renderWithProviders(<SearchSurface mode="tab" />);
    await submit('reno');

    const sealedTab = await screen.findByTestId('search-tabs-tab-sealed');
    await act(async () => {
      fireEvent.press(sealedTab);
    });
    await waitFor(() =>
      expect(searchPage).toHaveBeenCalledWith('reno', expect.any(Number), 0, expect.objectContaining({ kind: 'sealed', game: 'all' })),
    );

    await act(async () => {
      fireEvent.press(screen.getByTestId('search-tabs-tab-people'));
    });
    expect(await screen.findByText('Reno Collector', {}, WAIT)).toBeTruthy();
    expect(searchUsers).toHaveBeenCalledWith('reno');

    await act(async () => {
      fireEvent.press(screen.getByTestId('search-tabs-tab-events'));
    });
    expect(await screen.findByTestId('event-card-future-show')).toBeTruthy();
  });

  it('a natural query submitted runs smart search at once: chips and its results replace the plain ones', async () => {
    mockCatalog();
    const smart = jest.spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog').mockResolvedValue({
      chips: [{ field: 'price_max_usd', id: 'price_max_usd', label: 'Under $50' }],
      intent: 'search',
      interpretation: { filter: { price_max_usd: 50, text: 'Eevee' }, owned: 'any', sort: 'relevance' },
      nextCursor: null,
      results: [{ ...sealedProduct('eevee-sir', 'Eevee ex'), productKind: undefined } as CatalogSearchResult],
    } as never);
    renderWithProviders(<SearchSurface mode="tab" />);

    await submit('eevee alt arts under $50');
    expect(await screen.findByTestId('catalog-result-eevee-sir', {}, WAIT)).toBeTruthy();
    expect(smart).toHaveBeenCalledTimes(1);
    expect(smart.mock.calls[0][0]).toEqual({ game: 'all', limit: 30, query: 'eevee alt arts under $50' });
    expect(screen.getByText('Under $50')).toBeTruthy();
  });

  it('a question gets the Ask Ekalight row, which opens the chat', async () => {
    mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);
    await submit('should I grade my umbreon?');
    fireEvent.press(await screen.findByTestId('search-ask-ekalight'));
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it('a guest can search and open COLLECTORS without a viewer', async () => {
    mockCatalog();
    const realUseAuth = authProvider.useAuth;
    jest.spyOn(authProvider, 'useAuth').mockImplementation(() => ({ ...realUseAuth(), currentUser: null, isGuest: true }));
    renderWithProviders(<SearchSurface mode="tab" />);

    // Guests get no save heart on shows.
    expect(await screen.findByTestId('event-card-future-show')).toBeTruthy();
    expect(screen.queryByTestId('event-card-future-show-save')).toBeNull();

    await submit('gengar');
    const peopleTab = await screen.findByTestId('search-tabs-tab-people');
    await act(async () => {
      fireEvent.press(peopleTab);
    });
    expect(screen.getByTestId('search-people')).toBeTruthy();
  });
  it('SEALED (Figma 6813:13782): the card grid tile with name + price, no set or number line', async () => {
    mockCatalog({ sealed: [sealedProduct('etb-1', 'Surging Sparks ETB')] });
    renderWithProviders(<SearchSurface initialQuery="sparks" initialTab="sealed" mode="tab" />);

    expect(await screen.findByText('Surging Sparks ETB', {}, WAIT)).toBeTruthy();
    expect(screen.getByText('$120.00')).toBeTruthy();
    expect(screen.queryByText('Surging Sparks')).toBeNull();
  });

  it('CARDS: one game in the results draws no per-tile game tag', async () => {
    const { searchPage } = mockCatalog();
    searchPage.mockImplementation(async () => ({
      cards: [{ ...sealedProduct('sm7-1', 'Gengar'), cardNumber: '1/168', game: 'pokemon', productKind: undefined }],
      hasMore: false,
    }));
    renderWithProviders(<SearchSurface initialQuery="gengar" mode="tab" />);

    expect(await screen.findByText('Gengar', {}, WAIT)).toBeTruthy();
    expect(screen.queryByText('Pokémon')).toBeNull();
  });

  it('UPCOMING SHOWS draws the rail card: no save heart, no tags', async () => {
    mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);

    expect(await screen.findByTestId('event-card-future-show', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('event-card-future-show-save')).toBeNull();
  });
});

describe('Search EVENTS: SAVED and PAST EVENTS chips', () => {
  const PAST_SHOW = makeEvent({
    id: 'past-show',
    shortTitle: 'Spotlight Reno Classic',
    city: 'Reno, NV',
    startDate: '2020-03-01',
    endDate: '2020-03-02',
    status: 'past',
  });
  const OTHER_SHOW = makeEvent({ id: 'other-show', shortTitle: 'Spotlight Reno Fall', city: 'Reno, NV', startDate: '2099-09-01', endDate: '2099-09-02' });

  const shownIds = () =>
    ['future-show', 'other-show', 'past-show'].filter((id) => screen.queryByTestId(`event-card-${id}`) != null);
  // Rows have no heart (Figma 6813:14257): a show is saved from its detail page, i.e. the shared store.
  const saveShow = (id: string) => act(() => toggleSavedEvent('anonymous', id));

  async function openEvents() {
    mockCatalog();
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchSpotlightEvents').mockResolvedValue({
      items: [SHOW, OTHER_SHOW, PAST_SHOW],
    });
    renderWithProviders(<SearchSurface initialQuery="reno" initialTab="events" mode="tab" />);
    await screen.findByTestId('event-card-past-show', {}, WAIT);
  }

  beforeEach(() => {
    (searchUsers as jest.Mock).mockResolvedValue([]);
    resetSavedEventsForTests();
  });

  afterEach(() => {
    act(() => resetSessionSearchFilters());
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('both off keeps every match, upcoming first (the old behavior)', async () => {
    await openEvents();
    expect(shownIds()).toEqual(['future-show', 'other-show', 'past-show']);
    const order = screen
      .getAllByTestId(/^event-card-(future|other|past)-show$/)
      .map((node) => node.props.testID);
    expect(order).toEqual(['event-card-future-show', 'event-card-other-show', 'event-card-past-show']);
    expect(screen.getByTestId('search-events-filter-saved')).toBeTruthy();
    expect(screen.getByTestId('search-events-filter-past')).toBeTruthy();
  });

  it('PAST EVENTS keeps past shows only; toggling off restores', async () => {
    await openEvents();
    fireEvent.press(screen.getByTestId('search-events-filter-past'));
    expect(shownIds()).toEqual(['past-show']);
    fireEvent.press(screen.getByTestId('search-events-filter-past'));
    expect(shownIds()).toEqual(['future-show', 'other-show', 'past-show']);
  });

  it('SAVED keeps saved shows; empty until one is saved', async () => {
    await openEvents();
    fireEvent.press(screen.getByTestId('search-events-filter-saved'));
    expect(shownIds()).toEqual([]);
    expect(screen.getByTestId('search-events-saved-empty')).toBeTruthy();

    fireEvent.press(screen.getByTestId('search-events-filter-saved'));
    saveShow('other-show');
    saveShow('past-show');
    fireEvent.press(screen.getByTestId('search-events-filter-saved'));
    expect(shownIds()).toEqual(['other-show', 'past-show']);

    fireEvent.press(screen.getByTestId('search-events-filter-saved'));
    expect(shownIds()).toEqual(['future-show', 'other-show', 'past-show']);
  });

  it('both on = saved past shows, with its own empty state', async () => {
    await openEvents();
    saveShow('future-show');
    fireEvent.press(screen.getByTestId('search-events-filter-saved'));
    fireEvent.press(screen.getByTestId('search-events-filter-past'));
    expect(shownIds()).toEqual([]);
    expect(screen.getByTestId('search-events-saved-past-empty')).toBeTruthy();

    // SAVED off, PAST on: save the past show, then SAVED back on.
    fireEvent.press(screen.getByTestId('search-events-filter-saved'));
    expect(shownIds()).toEqual(['past-show']);
    saveShow('past-show');
    fireEvent.press(screen.getByTestId('search-events-filter-saved'));
    expect(shownIds()).toEqual(['past-show']);
  });

  it('PAST EVENTS with nothing past shows its empty state', async () => {
    mockCatalog();
    renderWithProviders(<SearchSurface initialQuery="reno" initialTab="events" mode="tab" />);
    await screen.findByTestId('event-card-future-show', {}, WAIT);
    fireEvent.press(screen.getByTestId('search-events-filter-past'));
    expect(screen.getByTestId('search-events-past-empty')).toBeTruthy();
  });

  it('chips run LOCATION, DATE, SAVED, PAST EVENTS as white gray-200 chips; rows have no heart', async () => {
    await openEvents();
    const chips = within(screen.getByTestId('search-events-filters'))
      .getAllByTestId(/^search-events-filter-[a-z]+$/)
      .map((node) => node.props.testID);
    expect(chips).toEqual([
      'search-events-filter-location',
      'search-events-filter-date',
      'search-events-filter-saved',
      'search-events-filter-past',
    ]);
    const chip = StyleSheet.flatten(screen.getByTestId('search-events-filter-saved').props.style);
    expect(chip).toMatchObject({ backgroundColor: '#FFFFFF', borderColor: '#E8E8E8', borderRadius: 8 });
    expect(screen.getByText('LOCATION')).toBeTruthy();
    expect(screen.getByText('DATE')).toBeTruthy();
    expect(screen.queryByTestId('event-card-future-show-save')).toBeNull();
  });

  it('LOCATION and DATE narrow the matches, like the Events page', async () => {
    mockCatalog();
    const TEXAS = makeEvent({ id: 'texas-show', shortTitle: 'Spotlight Reno Texas', city: 'Austin, TX', startDate: '2099-05-01', endDate: '2099-05-02' });
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchSpotlightEvents').mockResolvedValue({
      items: [SHOW, OTHER_SHOW, PAST_SHOW, TEXAS],
    });
    renderWithProviders(<SearchSurface initialQuery="reno" initialTab="events" mode="tab" />);
    await screen.findByTestId('event-card-texas-show', {}, WAIT);
    const ids = () => screen.getAllByTestId(/^event-card-[a-z]+-show$/).map((node) => node.props.testID);

    // Default location is all: no device location.
    expect(screen.getByLabelText('Location, Location')).toBeTruthy();
    fireEvent.press(screen.getByTestId('search-events-filter-location'));
    expect(screen.getByTestId('search-events-location-sheet-option-all')).toBeTruthy();
    fireEvent.press(screen.getByTestId('search-events-location-sheet-option-TX'));
    expect(ids()).toEqual(['event-card-texas-show']);
    expect(screen.getByTestId('search-events-filter-location').props.accessibilityState).toMatchObject({ selected: true });

    fireEvent.press(screen.getByTestId('search-events-filter-location'));
    fireEvent.press(screen.getByTestId('search-events-location-sheet-option-NV'));
    expect(ids()).toEqual(['event-card-future-show', 'event-card-other-show', 'event-card-past-show']);

    fireEvent.press(screen.getByTestId('search-events-filter-date'));
    fireEvent.press(screen.getByTestId('search-events-date-sheet-option-2099-09-01'));
    expect(ids()).toEqual(['event-card-other-show']);
    expect(screen.getByTestId('search-events-filter-date').props.accessibilityState).toMatchObject({ selected: true });
  });

  it('guests get LOCATION and DATE only', async () => {
    const realUseAuth = authProvider.useAuth;
    jest.spyOn(authProvider, 'useAuth').mockImplementation(() => ({ ...realUseAuth(), currentUser: null, isGuest: true }));
    await openEvents();
    expect(screen.getByTestId('search-events-filter-location')).toBeTruthy();
    expect(screen.getByTestId('search-events-filter-date')).toBeTruthy();
    expect(screen.queryByTestId('search-events-filter-saved')).toBeNull();
    expect(screen.queryByTestId('search-events-filter-past')).toBeNull();
    expect(shownIds()).toEqual(['future-show', 'other-show', 'past-show']);
  });
});

// Owner, 2026-11-29: a landing VIEW ALL never leaves Search. It opens RESULTS
// as an empty-query browse on the matching chip, its sort a normal applied chip.
describe('Search landing VIEW ALL', () => {
  const HOT = {
    computedAt: '2026-11-29T00:00:00Z',
    eligible: true,
    items: [
      {
        baselineRatio: 4,
        cardId: 'sv8-238',
        changePercent7d: 12,
        currencyCode: 'USD',
        distinctUsers: 9,
        game: 'pokemon',
        imageUrl: null,
        name: 'Pikachu ex',
        number: '238',
        priceNow: 300,
        setName: 'Surging Sparks',
      },
    ],
    minDistinctUsers: 5,
    windowHours: 24,
  };

  beforeEach(() => {
    (searchUsers as jest.Mock).mockResolvedValue([]);
  });

  afterEach(() => {
    act(() => resetSessionSearchFilters());
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  const selectedTab = () =>
    ['cards', 'people', 'events', 'sealed'].filter(
      (tab) => screen.getByTestId(`search-tabs-tab-${tab}`).props.accessibilityState?.selected,
    );

  // Owner, 2026-11-29: the section is just CARDS; its VIEW ALL is the plain
  // CARDS browse: the type row with CARDS on, no sort chip, the scope as `games`.
  const ALL_GAMES = { game: 'all', games: ['pokemon', 'onepiece', 'lorcana', 'riftbound', 'gundam'] };

  it('CARDS (trending) → the type row with CARDS on, no sort chip, an empty-query games browse; back returns to the landing', async () => {
    const { searchPage } = mockCatalog();
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchHotCards').mockResolvedValue(HOT as never);
    renderWithProviders(<SearchSurface mode="tab" />);

    expect(await screen.findByTestId('search-cards', {}, WAIT)).toBeTruthy();
    expect(screen.getByText('CARDS')).toBeTruthy();
    expect(screen.queryByText('TRENDING CARDS')).toBeNull();
    fireEvent.press(screen.getByTestId('search-cards-header-view-all'));
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(selectedTab()).toEqual(['cards']);
    expect(screen.queryByTestId('search-applied-filters')).toBeNull();
    expect(screen.queryByTestId('search-applied-filters-sort')).toBeNull();
    expect(screen.queryByText('TRENDING')).toBeNull();
    expect(screen.getByTestId('search-field').props.value).toBe('');
    await waitFor(() => expect(searchPage).toHaveBeenCalledWith('', expect.any(Number), 0, ALL_GAMES));
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('search-back'));
    expect(await screen.findByTestId('search-landing')).toBeTruthy();
    expect(screen.queryByTestId('search-tabs')).toBeNull();
    expect(screen.queryByTestId('search-applied-filters')).toBeNull();
    expect(screen.queryByTestId('search-filter-badge')).toBeNull();
    expect(screen.getByLabelText('Filters')).toBeTruthy();
  });

  // Owner, 2026-12-01: a VIEW ALL is a drill-down — back (Android hardware back,
  // like the right swipe) returns to the landing, never to another tab.
  it('VIEW ALL: Android hardware back returns to the landing; the landing leaves back alone', async () => {
    mockCatalog();
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchHotCards').mockResolvedValue(HOT as never);
    const handlers: (() => boolean | null | undefined)[] = [];
    const add = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
      handlers.push(handler);
      return { remove: () => handlers.splice(handlers.indexOf(handler), 1) };
    });
    renderWithProviders(<SearchSurface mode="tab" />);

    const viewAll = await screen.findByTestId('search-cards-header-view-all', {}, WAIT);
    expect(handlers).toHaveLength(0);
    fireEvent.press(viewAll);
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(handlers).toHaveLength(1);
    let handled: boolean | null | undefined;
    act(() => {
      handled = handlers[handlers.length - 1]();
    });
    expect(handled).toBe(true);
    expect(await screen.findByTestId('search-landing')).toBeTruthy();
    expect(handlers).toHaveLength(0);
    add.mockRestore();
  });

  // The staging bug: the repository's empty-query guard answered [] without a
  // request, so "No matching cards". Runs the repository's real
  // loadCatalogCards (not a stubbed searchCatalogCardsPage), the device path.
  it('CARDS VIEW ALL renders the returned cards, not the empty state', async () => {
    const { searchPage } = mockCatalog();
    searchPage.mockRestore();
    const load = jest.spyOn(MockSpotlightRepository.prototype, 'loadCatalogCards');
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchHotCards').mockResolvedValue(HOT as never);
    renderWithProviders(<SearchSurface mode="tab" />);

    fireEvent.press(await screen.findByTestId('search-cards-header-view-all', {}, WAIT));
    await waitFor(() => expect(load).toHaveBeenCalledWith('', expect.any(Number), 0, ALL_GAMES));
    const browseCall = load.mock.calls.findIndex(([query, , , options]) => query === '' && options?.kind !== 'sealed');
    const page = await load.mock.results[browseCall].value;
    expect(screen.queryByTestId('search-cards-empty')).toBeNull();
    expect(page.data?.length ?? 0).toBeGreaterThan(0);
    expect(await screen.findByTestId(`catalog-result-${page.data![0].id}`, {}, WAIT)).toBeTruthy();
  });

  it('back puts back the sort that was on before VIEW ALL', async () => {
    const { searchPage } = mockCatalog();
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchHotCards').mockResolvedValue(HOT as never);
    act(() => setSessionSearchFilters({ ...DEFAULT_SEARCH_FILTERS, sort: 'price_asc' }));
    renderWithProviders(<SearchSurface mode="tab" />);

    fireEvent.press(await screen.findByTestId('search-cards-header-view-all', {}, WAIT));
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(screen.queryByText('PRICE: LOW TO HIGH')).toBeNull();
    await waitFor(() => expect(searchPage).toHaveBeenCalledWith('', expect.any(Number), 0, ALL_GAMES));
    fireEvent.press(screen.getByTestId('search-back'));
    expect(await screen.findByTestId('search-landing')).toBeTruthy();
    expect(screen.getByLabelText('Filters, 1 on')).toBeTruthy();
    await submit('gengar');
    expect(await screen.findByText('PRICE: LOW TO HIGH')).toBeTruthy();
  });

  it('keeps the selected game: a Pokémon-only landing browses Pokémon', async () => {
    const { searchPage } = mockCatalog();
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchHotCards').mockResolvedValue(HOT as never);
    act(() => setSessionSearchFilters({ ...DEFAULT_SEARCH_FILTERS, games: ['pokemon'] }));
    renderWithProviders(<SearchSurface mode="tab" />);

    fireEvent.press(await screen.findByTestId('search-cards-header-view-all', {}, WAIT));
    await waitFor(() =>
      expect(searchPage).toHaveBeenCalledWith('', expect.any(Number), 0, { game: 'pokemon', games: ['pokemon'] }),
    );
    expect(screen.getByTestId('search-applied-filters-game:pokemon')).toBeTruthy();
  });

  it('CARDS (fallback, priciest) → the same plain CARDS browse, never a set page', async () => {
    const { searchPage } = mockCatalog();
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchHotCards').mockResolvedValue(null);
    jest.spyOn(MockSpotlightRepository.prototype, 'listExpansions').mockResolvedValue([
      { id: 'sv8', name: 'Surging Sparks', series: null, code: null, language: 'English', releaseDate: '2024-11-08', imageUrl: null, cardCount: 2 } as never,
    ]);
    jest.spyOn(MockSpotlightRepository.prototype, 'listCardsInExpansion').mockResolvedValue([
      { ...sealedProduct('pika', 'Pikachu ex'), productKind: 'card', cardId: 'sv8-238', marketPrice: 300 },
    ] as never);
    renderWithProviders(<SearchSurface mode="tab" />);

    expect(await screen.findByText('CARDS', {}, WAIT)).toBeTruthy();
    expect(screen.queryByText('PRICIEST CARDS')).toBeNull();
    fireEvent.press(await screen.findByTestId('search-cards-header-view-all', {}, WAIT));
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(selectedTab()).toEqual(['cards']);
    expect(screen.queryByTestId('search-applied-filters')).toBeNull();
    expect(screen.queryByText('PRICE: HIGH TO LOW')).toBeNull();
    await waitFor(() => expect(searchPage).toHaveBeenCalledWith('', expect.any(Number), 0, ALL_GAMES));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('SEALED → plain SEALED browse (no sort chip), no /catalog/game push, no hidden cards browse', async () => {
    const { searchPage } = mockCatalog({ sealed: [sealedProduct('etb-1', 'Surging Sparks ETB')] });
    renderWithProviders(<SearchSurface mode="tab" />);

    fireEvent.press(await screen.findByTestId('search-sealed-header-view-all', {}, WAIT));
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(selectedTab()).toEqual(['sealed']);
    expect(screen.queryByText('NEWEST')).toBeNull();
    await waitFor(() =>
      expect(searchPage).toHaveBeenCalledWith('', expect.any(Number), 0, expect.objectContaining({ game: 'all', kind: 'sealed' })),
    );
    const sealedCall = searchPage.mock.calls.find((call) => call[3]?.kind === 'sealed');
    expect([undefined, 'relevance']).toContain(sealedCall?.[3]?.sort);
    expect(await screen.findByText('Surging Sparks ETB', {}, WAIT)).toBeTruthy();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('UPCOMING SHOWS → EVENTS with SAVED / PAST EVENTS: upcoming shows only until PAST EVENTS', async () => {
    mockCatalog();
    const past = makeEvent({ id: 'past-show', shortTitle: 'Old Reno', city: 'Reno, NV', startDate: '2020-03-01', endDate: '2020-03-02', status: 'past' });
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchSpotlightEvents').mockResolvedValue({ items: [SHOW, past] });
    renderWithProviders(<SearchSurface mode="tab" />);

    fireEvent.press(await screen.findByTestId('search-shows-header-view-all', {}, WAIT));
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(selectedTab()).toEqual(['events']);
    expect(screen.getByTestId('event-card-future-show')).toBeTruthy();
    expect(screen.queryByTestId('event-card-past-show')).toBeNull();
    expect(screen.queryByTestId('search-applied-filters')).toBeNull();
    fireEvent.press(screen.getByTestId('search-events-filter-past'));
    expect(screen.getByTestId('event-card-past-show')).toBeTruthy();
    expect(screen.queryByTestId('event-card-future-show')).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId('search-back'));
    expect(await screen.findByTestId('search-landing')).toBeTruthy();
  });
});

describe('Search LIVE show pill', () => {
  beforeEach(() => {
    resetLiveShowPillForTests();
    (searchUsers as jest.Mock).mockResolvedValue([]);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('is absent when no show runs today', async () => {
    mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);
    expect(await screen.findByTestId('event-card-future-show')).toBeTruthy();
    expect(screen.queryByTestId('search-live-show-pill')).toBeNull();
  });

  it('sits 8 under the search row on the tab, steps aside while typing, and opens the show', async () => {
    mockCatalog();
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchSpotlightEvents').mockResolvedValue({ items: [makeLiveEvent()] });
    renderWithProviders(<SearchSurface mode="tab" />);

    const pill = await screen.findByTestId('search-live-show-pill');
    expect(StyleSheet.flatten(pill.props.style).marginTop).toBe(8);

    fireEvent(screen.getByTestId('search-field'), 'focus');
    expect(screen.queryByTestId('search-live-show-pill')).toBeNull();
    fireEvent.press(screen.getByTestId('search-back'));

    fireEvent.press(await screen.findByTestId('search-live-show-pill-open'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'live-show' } });

    // ✕: the red chip at the right end of the search row; nothing reserved under it.
    fireEvent.press(screen.getByTestId('search-live-show-pill-dismiss'));
    expect(screen.queryByTestId('search-live-show-pill')).toBeNull();
    const row = within(screen.getByTestId('search-search-row'));
    const chip = row.getByTestId('search-live-show-chip');
    expect(row.getByTestId('search-filter')).toBeTruthy();

    mockPush.mockClear();
    fireEvent.press(chip);
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'live-show' } });
    expect(screen.getByTestId('search-live-show-pill')).toBeTruthy();
    expect(screen.queryByTestId('search-live-show-chip')).toBeNull();
  });

  it('is not drawn on the search sheet', async () => {
    mockCatalog();
    jest.spyOn(MockSpotlightRepository.prototype, 'fetchSpotlightEvents').mockResolvedValue({ items: [makeLiveEvent()] });
    renderWithProviders(<SearchSurface mode="sheet" />);
    expect(await screen.findByTestId('search-field')).toBeTruthy();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId('search-live-show-pill')).toBeNull();
  });
});

/**
 * Search as a page of the bottom-tab pager (owner, 2026-12-04: "every tab
 * swipes except Search"). Only the drill-downs with a back chevron — the
 * field, a VIEW ALL browse — stand the strip down; the landing and a typed
 * query's RESULTS page like any tab. Horizontal rails carry a swipe guard, so
 * they scroll instead of paging.
 */
describe('Search in the tab pager', () => {
  const locks = new Map<string, boolean>();
  const pagerApi: TabPagerPageApi = {
    guardedAt: { value: 0 } as TabPagerPageApi['guardedAt'],
    guardedStep: { value: 0 } as TabPagerPageApi['guardedStep'],
    page: 1,
    setBackdropHidden: () => {},
    setBarHidden: () => {},
    setInner: () => {},
    setLock: (key, locked) => {
      locks.set(key, locked);
    },
  };
  const stripLocked = () => [...locks.values()].some(Boolean);
  const renderInPager = () =>
    renderWithProviders(
      <TabPagerPageContext.Provider value={pagerApi}>
        <SearchSurface mode="tab" />
      </TabPagerPageContext.Provider>,
    );

  beforeEach(() => {
    locks.clear();
    (searchUsers as jest.Mock).mockResolvedValue([]);
  });

  afterEach(() => {
    act(() => clearRecentSearches('anonymous'));
    act(() => resetSessionSearchFilters());
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('the landing and a typed query\'s results leave the strip free', async () => {
    mockCatalog();
    renderInPager();
    expect(await screen.findByTestId('search-landing', {}, WAIT)).toBeTruthy();
    expect(stripLocked()).toBe(false);

    await submit('umbreon');
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(stripLocked()).toBe(false);
  });

  it('the field and a VIEW ALL browse stand the strip down; back frees it again', async () => {
    mockCatalog();
    renderInPager();
    const field = await screen.findByTestId('search-field', {}, WAIT);

    fireEvent(field, 'focus');
    expect(stripLocked()).toBe(true);
    fireEvent.press(screen.getByTestId('search-back'));
    expect(await screen.findByTestId('search-landing')).toBeTruthy();
    expect(stripLocked()).toBe(false);

    fireEvent.press(await screen.findByTestId('search-shows-header-view-all', {}, WAIT));
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(stripLocked()).toBe(true);
    fireEvent.press(screen.getByTestId('search-back'));
    expect(await screen.findByTestId('search-landing')).toBeTruthy();
    expect(stripLocked()).toBe(false);
  });

  it('the landing\'s horizontal rails are swipe-guarded', async () => {
    mockCatalog();
    act(() => addRecentSearch('anonymous', 'pikachu'));
    renderInPager();
    const trending = await screen.findByTestId('search-trending-rail', {}, WAIT);
    expect(within(trending).getByTestId('search-trending-mega charizard')).toBeTruthy();
    expect(within(screen.getByTestId('search-recent-rail')).getByTestId('search-recent-pikachu')).toBeTruthy();
    const shows = await screen.findByTestId('search-shows-rail', {}, WAIT);
    expect(within(shows).getByTestId('event-card-future-show')).toBeTruthy();
  });
});
