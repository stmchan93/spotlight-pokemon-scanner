import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import { BackHandler, StyleSheet } from 'react-native';
import { MockSpotlightRepository, type CardGame, type CatalogSearchResult } from '@spotlight/api-client';
import { colors } from '@spotlight/design-system';

import { TabPagerPageContext, type TabPagerPageApi } from '@/components/tab-pager/tab-pager-page-context';
import { addRecentSearch, clearRecentSearches } from '@/features/catalog/recent-searches-store';
import { DEFAULT_SEARCH_FILTERS, resetSessionSearchFilters, setSessionSearchFilters } from '@/features/catalog/search-filters';
import { SearchSurface } from '@/features/catalog/search-surface';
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

function liveCard(id: string, name: string): CatalogSearchResult {
  return { ...sealedProduct(id, name), cardNumber: '193/162', marketPrice: 1200, productKind: undefined, setName: 'Perfect Order' };
}

const COLLECTOR = {
  userID: '44444444-4444-4444-8444-444444444444',
  displayName: 'Gengar Collector',
  handle: 'gengarfan',
  avatarURL: null,
  labelerEnabled: false,
  adminEnabled: false,
  followerCount: 0,
  followingCount: 0,
  reputation: 0,
};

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
    expect(screen.getByTestId('search-field').props.placeholder).toBe('Search or ask anything…');
    expect(screen.getByTestId('search-field').props.accessibilityLabel).toBe('Search or ask anything');
    expect(screen.getByTestId('search-filter')).toBeTruthy();

    fireEvent.press(screen.getByTestId('event-card-future-show'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'future-show' } });
  });

  // Owner, 2026-11-28: SHOWS, then CARDS, then SEALED. With no trending data
  // the cards are the newest set's priciest, still titled just CARDS (owner,
  // 2026-11-29), and the filter is the square beside the field.
  it('landing without trending data still shows CARDS, then SEALED, then SHOWS last', async () => {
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
    expect(order).toEqual(['search-cards', 'search-sealed', 'search-shows']);
    // Figma 7037:20617: the 44pt glass filter bubble, in the field's row.
    expect(StyleSheet.flatten(screen.getByTestId('search-filter').props.style).width).toBe(44);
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

  it('a submit shows ALL | SINGLES | SEALED | COLLECTORS, searches ALL games, logs it and saves it to RECENT', async () => {
    const { logSearchEvent, searchPage } = mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);

    await submit('gengar');
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    // Figma 7021:18626 tab set on the underline rail; EVENTS left Search (owner, 2026-12-05).
    const tabOrder = within(screen.getByTestId('search-tabs'))
      .getAllByTestId(/^search-tabs-tab-[a-z]+$/)
      .map((node) => node.props.testID);
    expect(tabOrder).toEqual(['search-tabs-tab-all', 'search-tabs-tab-cards', 'search-tabs-tab-sealed', 'search-tabs-tab-people']);
    for (const label of ['ALL', 'SINGLES', 'SEALED', 'COLLECTORS']) {
      expect(within(screen.getByTestId('search-tabs')).getByText(label)).toBeTruthy();
    }
    expect(screen.queryByText('EVENTS')).toBeNull();
    expect(screen.queryByText('FOR YOU')).toBeNull();
    expect(screen.getByTestId('search-tabs-rail')).toBeTruthy();
    expect(screen.getByTestId('search-tabs-tab-all').props.accessibilityState).toMatchObject({ selected: true });
    expect(StyleSheet.flatten(screen.getByTestId('search-tabs-tab-all-underline').props.style).backgroundColor).not.toBe('transparent');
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

  it('typing lists card rows, a rule, then collector rows; a card row opens the card', async () => {
    const { searchPage } = mockCatalog();
    searchPage.mockImplementation(async (_query, _limit, _offset, options) => ({
      cards: options?.kind === 'sealed' ? [] : [liveCard('gengar-193', 'Gengar')],
      hasMore: false,
    }));
    (searchUsers as jest.Mock).mockResolvedValue([COLLECTOR]);
    renderWithProviders(<SearchSurface mode="tab" />);

    const field = await screen.findByTestId('search-field');
    fireEvent(field, 'focus');
    // Empty and focused: still the landing, no suggestion list.
    expect(screen.getByTestId('search-landing')).toBeTruthy();
    expect(screen.queryByTestId('search-suggestions')).toBeNull();

    fireEvent.changeText(field, 'gen');
    expect(screen.getByTestId('search-suggestions')).toBeTruthy();
    expect(screen.queryByTestId('search-landing')).toBeNull();
    const card = await screen.findByTestId('search-suggestion-card-gengar-193', {}, WAIT);
    expect(within(card).getByText('Gengar · 193/162 · Perfect Order')).toBeTruthy();
    expect(within(card).getByText('$1,200.00')).toBeTruthy();
    const person = await screen.findByTestId(`search-suggestion-person-${COLLECTOR.userID}`, {}, WAIT);
    expect(within(person).getByText('@gengarfan')).toBeTruthy();
    // Card titles gray-700, collector titles gray-900 (Figma 6986:16991).
    expect(StyleSheet.flatten(within(card).getByText('Gengar · 193/162 · Perfect Order').props.style).color).toBe(colors.gray700);
    expect(screen.getByTestId('search-suggestion-rule')).toBeTruthy();
    // Design order: cards, then the rule, then collectors.
    const rows = within(screen.getByTestId('search-suggestions'))
      .getAllByTestId(/^search-suggestion-(card|person|rule)/)
      .map((node) => node.props.testID.replace(/-[^-]+$/, '').replace(/-[0-9a-f-]+$/, ''));
    expect(rows[0]).toMatch(/card/);
    expect(rows[rows.length - 1]).toMatch(/person/);

    // A tap that blurs the field first (device order) still lands.
    fireEvent(field, 'blur');
    await act(async () => {
      fireEvent.press(screen.getByTestId('search-suggestion-card-gengar-193'));
    });
    expect(mockPush).toHaveBeenLastCalledWith(
      expect.objectContaining({ pathname: '/cards/[cardId]', params: expect.objectContaining({ cardId: 'gengar-193' }) }),
    );

    // A second tap while that page is still opening must not stack another one.
    const cardPushes = () => mockPush.mock.calls.filter(([href]) => href?.pathname === '/cards/[cardId]').length;
    const pushesAfterFirstTap = cardPushes();
    await act(async () => {
      fireEvent.press(screen.getByTestId('search-suggestion-card-gengar-193'));
    });
    expect(cardPushes()).toBe(pushesAfterFirstTap);

    // The tapped card is a recent search, by its name and not the letters typed.
    fireEvent.changeText(field, '');
    expect(screen.getByTestId('search-recent-Gengar')).toBeTruthy();
    expect(screen.queryByTestId('search-recent-gen')).toBeNull();
  });

  it('a collector row opens the profile; the rail narrows suggestions', async () => {
    const { searchPage } = mockCatalog();
    searchPage.mockImplementation(async (_query, _limit, _offset, options) => ({
      cards: options?.kind === 'sealed' ? [sealedProduct('etb-1', 'Gengar ETB')] : [liveCard('gengar-193', 'Gengar')],
      hasMore: false,
    }));
    (searchUsers as jest.Mock).mockResolvedValue([COLLECTOR]);
    renderWithProviders(<SearchSurface mode="tab" />);

    const field = await screen.findByTestId('search-field');
    fireEvent(field, 'focus');
    fireEvent.changeText(field, 'gen');
    await screen.findByTestId(`search-suggestion-person-${COLLECTOR.userID}`, {}, WAIT);

    fireEvent.press(screen.getByTestId('search-rail-tab-cards'));
    expect(await screen.findByTestId('search-suggestion-card-gengar-193', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId(`search-suggestion-person-${COLLECTOR.userID}`)).toBeNull();

    fireEvent.press(screen.getByTestId('search-rail-tab-sealed'));
    expect(await screen.findByTestId('search-suggestion-card-etb-1', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('search-suggestion-card-gengar-193')).toBeNull();

    fireEvent.press(screen.getByTestId('search-rail-tab-people'));
    const person = await screen.findByTestId(`search-suggestion-person-${COLLECTOR.userID}`, {}, WAIT);
    expect(screen.queryByTestId('search-suggestion-card-etb-1')).toBeNull();
    fireEvent.press(person);
    expect(mockPush).toHaveBeenLastCalledWith({
      pathname: '/u/[handle]',
      params: { handle: 'gengarfan', userId: COLLECTOR.userID },
    });
  });

  it('the rail picked while typing carries into RESULTS', async () => {
    mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);
    const field = await screen.findByTestId('search-field');
    fireEvent(field, 'focus');
    fireEvent.changeText(field, 'gen');
    fireEvent.press(screen.getByTestId('search-rail-tab-people'));
    await act(async () => {
      fireEvent(field, 'submitEditing');
    });
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(screen.getByTestId('search-tabs-tab-people').props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByTestId('search-people')).toBeTruthy();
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
    // Figma 7037:20326: the glass bubble stays light with filters on; only the badge marks them.
    expect(StyleSheet.flatten(screen.getByTestId('search-filter').props.style).backgroundColor).not.toBe('#1A1A1A');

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

    // An empty focused field keeps the landing and its chips; typing hides them.
    fireEvent(screen.getByTestId('search-field'), 'focus');
    expect(screen.getByTestId('search-applied-filters-game:onepiece')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('search-field'), 'g');
    expect(screen.queryByTestId('search-applied-filters')).toBeNull();
    fireEvent.changeText(screen.getByTestId('search-field'), '');
    fireEvent(screen.getByTestId('search-field'), 'blur');
    expect(await screen.findByTestId('search-applied-filters-game:onepiece')).toBeTruthy();

    fireEvent.press(screen.getByTestId('search-applied-filters-game:onepiece'));
    await waitFor(() => expect(screen.queryByTestId('search-applied-filters')).not.toBeOnTheScreen());
    expect(screen.getByLabelText('Filters')).toBeTruthy();
  });

  it('closing Search clears its filter chips: the next open starts with none', async () => {
    const { searchPage } = mockCatalog();
    const first = renderWithProviders(<SearchSurface mode="tab" />);
    fireEvent.press(await screen.findByTestId('search-filter'));
    fireEvent.press(await screen.findByTestId('search-filter-sheet-sort-newest'));
    fireEvent.press(screen.getByTestId('search-filter-sheet-confirm'));
    expect(await screen.findByLabelText('Filters, 1 on')).toBeTruthy();
    first.unmount();

    renderWithProviders(<SearchSurface mode="tab" />);
    expect(await screen.findByLabelText('Filters')).toBeTruthy();
    await submit('gengar');
    await waitFor(() => expect(searchPage).toHaveBeenCalledWith('gengar', expect.any(Number), 0, expect.anything()));
    const options = searchPage.mock.calls.filter((call) => call[0] === 'gengar').at(-1)?.[3];
    expect(options?.sort).not.toBe('newest');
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

  it('focused + empty: back bubble, AI field with flare, filter bubble over the LANDING; the rail waits for a character', async () => {
    mockCatalog();
    act(() => addRecentSearch('anonymous', 'gengar psa 10'));
    renderWithProviders(<SearchSurface mode="tab" />);
    expect(await screen.findByText('UPCOMING SHOWS')).toBeTruthy();
    expect(screen.queryByTestId('search-back')).toBeNull();
    // The landing keeps RECENT and TRENDING.
    expect(screen.getByTestId('search-recent-gengar psa 10')).toBeTruthy();

    const field = screen.getByTestId('search-field');
    fireEvent(field, 'focus');
    expect(screen.getByTestId('search-back')).toBeTruthy();
    expect(screen.getByTestId('search-filter')).toBeTruthy();
    expect(screen.getByTestId('search-field-flare')).toBeTruthy();
    // The single outlined star, not Social's star-plus-spark.
    expect(within(screen.getByTestId('search-field-flare')).getByTestId('ekalight-ai-sparkle')).toBeTruthy();
    // Owner, 12/7: tapping into search shows the landing first, not an empty body.
    expect(screen.getByTestId('search-landing')).toBeTruthy();
    expect(screen.getByTestId('search-recent-gengar psa 10')).toBeTruthy();
    expect(screen.getByText('UPCOMING SHOWS')).toBeTruthy();
    expect(screen.queryByTestId('search-rail')).toBeNull();
    expect(screen.queryByTestId('search-suggestions')).toBeNull();
    // Keyboard up over the landing: a drag puts it away, taps still land.
    expect(screen.getByTestId('search-landing').props.keyboardDismissMode).toBe('on-drag');
    expect(screen.getByTestId('search-landing').props.keyboardShouldPersistTaps).toBe('handled');

    // One character: the rail and the suggestion list.
    fireEvent.changeText(field, 'g');
    expect(screen.queryByTestId('search-landing')).toBeNull();
    expect(screen.getByTestId('search-suggestions')).toBeTruthy();
    const rail = screen.getByTestId('search-rail');
    const tabs = within(rail).getAllByTestId(/^search-rail-tab-[a-z]+$/).map((node) => node.props.testID);
    expect(tabs).toEqual(['search-rail-tab-all', 'search-rail-tab-cards', 'search-rail-tab-sealed', 'search-rail-tab-people']);
    expect(screen.queryByTestId('search-rail-rail')).toBeNull();
    expect(screen.queryByTestId('search-rail-tab-all-underline')).toBeNull();
    // Active SemiBold 14 gray-900, inactive Medium 14 gray-500.
    const active = StyleSheet.flatten(within(rail).getByText('ALL').props.style);
    const inactive = StyleSheet.flatten(within(rail).getByText('SINGLES').props.style);
    expect(active).toMatchObject({ fontFamily: 'SpotlightBodySemiBold', fontSize: 14, color: '#1A1A1A' });
    expect(inactive).toMatchObject({ fontFamily: 'SpotlightBodyMedium', fontSize: 14, color: '#A0A0A0' });

    // Cleared back to empty: the landing again, no rail.
    fireEvent.changeText(field, '');
    expect(screen.getByTestId('search-landing')).toBeTruthy();
    expect(screen.queryByTestId('search-rail')).toBeNull();
    expect(screen.getByTestId('search-back')).toBeTruthy();

    fireEvent.press(screen.getByTestId('search-back'));
    expect(await screen.findByText('UPCOMING SHOWS')).toBeTruthy();
    expect(screen.queryByTestId('search-back')).toBeNull();
    expect(screen.getByTestId('search-field').props.value).toBe('');
  });

  it('a recent chip tapped with the field focused and empty runs that search', async () => {
    const { searchPage } = mockCatalog();
    act(() => addRecentSearch('anonymous', 'umbreon'));
    renderWithProviders(<SearchSurface mode="tab" />);
    const field = await screen.findByTestId('search-field');
    fireEvent(field, 'focus');
    await act(async () => {
      fireEvent.press(screen.getByTestId('search-recent-umbreon'));
    });
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    expect(screen.getByTestId('search-field').props.value).toBe('umbreon');
    await waitFor(() =>
      expect(searchPage).toHaveBeenCalledWith('umbreon', expect.any(Number), 0, expect.objectContaining({ game: 'all' })),
    );
  });

  it('header metrics: 16 between back, field and filter; rows 20 apart, 24 under the rail', async () => {
    mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);
    const field = await screen.findByTestId('search-field');
    fireEvent(field, 'focus');
    fireEvent.changeText(field, 'g');
    expect(StyleSheet.flatten(screen.getByTestId('search-search-row').props.style).gap).toBe(16);
    expect(StyleSheet.flatten(screen.getByTestId('search-suggestions').props.contentContainerStyle)).toMatchObject({
      gap: 20,
      paddingTop: 24,
    });
  });

  it('SEALED searches sealed product for the query; COLLECTORS searches people', async () => {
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
  });

  it('ALL previews matching collectors over the cards; VIEW ALL opens COLLECTORS', async () => {
    mockCatalog();
    (searchUsers as jest.Mock).mockResolvedValue([COLLECTOR]);
    renderWithProviders(<SearchSurface mode="tab" />);
    await submit('gengar');
    expect(await screen.findByTestId(`search-all-person-${COLLECTOR.userID}`, {}, WAIT)).toBeTruthy();
    fireEvent.press(screen.getByTestId('search-all-people-header-view-all'));
    expect(screen.getByTestId('search-tabs-tab-people').props.accessibilityState).toMatchObject({ selected: true });
  });

  it('a natural query submitted runs smart search at once: its results replace the plain ones, with no chips', async () => {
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
    // One plain list, Amazon-style: the interpretation is not shown as chips (owner, 12/6).
    expect(screen.queryByText('Under $50')).toBeNull();
    // ...and no empty header band between the tabs and the grid.
    expect(screen.queryByTestId('search-results-header')).toBeNull();
  });

  it('says how the search was loosened when nothing matched as read', async () => {
    mockCatalog();
    jest.spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog').mockResolvedValue({
      chips: [],
      intent: 'search',
      interpretation: { filter: { text: 'Pikachu' }, owned: 'any', sort: 'price_desc' },
      nextCursor: null,
      relaxedMessage: 'No Pikachu over $10,000, showing the closest matches.',
      results: [{ ...sealedProduct('pika-top', 'Pikachu'), productKind: undefined } as CatalogSearchResult],
    } as never);
    renderWithProviders(<SearchSurface mode="tab" />);
    await submit('pikachus more than 10000');
    expect(await screen.findByTestId('search-relaxed-note', {}, WAIT)).toHaveTextContent(
      'No Pikachu over $10,000, showing the closest matches.',
    );
    expect(screen.getByTestId('catalog-result-pika-top')).toBeTruthy();
  });

  describe('a natural query (one list: smart results only)', () => {
    const NATURAL = 'eevee alt arts under $50';
    const smartHit = {
      chips: [],
      intent: 'search',
      interpretation: { filter: { text: 'Eevee' }, owned: 'any', sort: 'relevance' },
      nextCursor: null,
      results: [{ ...sealedProduct('eevee-sir', 'Eevee ex'), productKind: undefined } as CatalogSearchResult],
    };

    function mockNameMatches() {
      const mocks = mockCatalog();
      mocks.searchPage.mockImplementation(async (query, _limit, _offset, options) => ({
        cards: options?.kind === 'sealed' || !query ? [] : [{ ...sealedProduct('name-match', 'Eevee'), productKind: undefined }],
        hasMore: false,
      }));
      return mocks;
    }

    it('never shows the name matches while the smart search loads', async () => {
      const { searchPage } = mockNameMatches();
      let land: (value: never) => void = () => undefined;
      jest.spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog').mockImplementation(
        () => new Promise((resolve) => {
          land = resolve as (value: never) => void;
        }),
      );
      renderWithProviders(<SearchSurface mode="tab" />);

      await submit(NATURAL);
      expect(screen.getByTestId('search-cards-loading')).toBeTruthy();
      // The plain search still ran (it backs "Show name matches"); its cards stay hidden.
      await waitFor(() => expect(searchPage).toHaveBeenCalledWith(NATURAL, expect.any(Number), 0, expect.anything()), WAIT);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
      });
      expect(screen.queryByTestId('catalog-result-name-match')).toBeNull();
      expect(screen.getByTestId('search-cards-loading')).toBeTruthy();

      await act(async () => {
        land(smartHit as never);
      });
      expect(await screen.findByTestId('catalog-result-eevee-sir', {}, WAIT)).toBeTruthy();
      expect(screen.queryByTestId('catalog-result-name-match')).toBeNull();
    });

    it('a slow smart search adds "Still searching…" under the loader after ~4s', async () => {
      mockNameMatches();
      jest.spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog').mockImplementation(() => new Promise(() => undefined));
      renderWithProviders(<SearchSurface mode="tab" />);

      await submit(NATURAL);
      expect(screen.getByTestId('search-cards-loading')).toBeTruthy();
      expect(screen.queryByText('Still searching…')).toBeNull();
      expect(await screen.findByText('Still searching…', {}, { timeout: 5500 })).toBeTruthy();
      expect(screen.queryByTestId('catalog-result-name-match')).toBeNull();
    }, 10000);

    it('a failure shows the error, not the name matches; Try again re-runs the smart search', async () => {
      mockNameMatches();
      const smart = jest
        .spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog')
        .mockRejectedValueOnce(new Error('timeout'))
        .mockResolvedValueOnce(smartHit as never);
      renderWithProviders(<SearchSurface mode="tab" />);

      await submit(NATURAL);
      const error = await screen.findByTestId('search-smart-error', {}, WAIT);
      expect(within(error).getByText("Couldn't finish that search")).toBeTruthy();
      expect(screen.queryByTestId('catalog-result-name-match')).toBeNull();
      expect(smart).toHaveBeenCalledTimes(1);

      await act(async () => {
        fireEvent.press(screen.getByTestId('search-smart-retry'));
      });
      expect(await screen.findByTestId('catalog-result-eevee-sir', {}, WAIT)).toBeTruthy();
      expect(smart).toHaveBeenCalledTimes(2);
      expect(smart.mock.calls[1][0]).toEqual({ game: 'all', limit: 30, query: NATURAL });
      expect(screen.queryByTestId('search-smart-error')).toBeNull();
      expect(screen.queryByTestId('catalog-result-name-match')).toBeNull();
    });

    it('"Show name matches instead" shows the plain results for that query', async () => {
      mockNameMatches();
      jest.spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog').mockRejectedValue(new Error('timeout'));
      renderWithProviders(<SearchSurface mode="tab" />);

      await submit(NATURAL);
      await screen.findByTestId('search-smart-error', {}, WAIT);
      await act(async () => {
        fireEvent.press(screen.getByTestId('search-smart-name-matches'));
      });
      expect(await screen.findByTestId('catalog-result-name-match', {}, WAIT)).toBeTruthy();
      expect(screen.queryByTestId('search-smart-error')).toBeNull();
    });

    it('zero smart results is an empty state, not the name matches', async () => {
      mockNameMatches();
      jest.spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog').mockResolvedValue({ ...smartHit, results: [] } as never);
      renderWithProviders(<SearchSurface mode="tab" />);

      await submit(NATURAL);
      const empty = await screen.findByTestId('search-smart-empty', {}, WAIT);
      expect(within(empty).getByText('No cards match that search')).toBeTruthy();
      expect(screen.queryByTestId('catalog-result-name-match')).toBeNull();
    });

    it('the server\'s `fallback` intent shows the name matches as before', async () => {
      mockNameMatches();
      jest.spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog').mockResolvedValue({
        chips: [], intent: 'fallback', interpretation: null, nextCursor: null, results: [],
      } as never);
      renderWithProviders(<SearchSurface mode="tab" />);

      await submit(NATURAL);
      expect(await screen.findByTestId('catalog-result-name-match', {}, WAIT)).toBeTruthy();
      expect(screen.queryByTestId('search-smart-error')).toBeNull();
    });
  });

  it('a plain query shows its name results at once and never asks the smart search', async () => {
    const { searchPage } = mockCatalog();
    searchPage.mockImplementation(async (query, _limit, _offset, options) => ({
      cards: options?.kind === 'sealed' || !query ? [] : [{ ...sealedProduct('gengar-1', 'Gengar'), productKind: undefined }],
      hasMore: false,
    }));
    const smart = jest.spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog');
    renderWithProviders(<SearchSurface mode="tab" />);

    await submit('gengar');
    expect(await screen.findByTestId('catalog-result-gengar-1', {}, WAIT)).toBeTruthy();
    expect(smart).not.toHaveBeenCalled();
  });

  it('a multi-word name asks the server; its `plain` answer shows the name results', async () => {
    const { searchPage } = mockCatalog();
    searchPage.mockImplementation(async (query, _limit, _offset, options) => ({
      cards: options?.kind === 'sealed' || !query ? [] : [{ ...sealedProduct('umbreon-vmax', 'Umbreon VMAX'), productKind: undefined }],
      hasMore: false,
    }));
    const smart = jest.spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog').mockResolvedValue({
      chips: [], intent: 'plain', interpretation: { filter: { text: 'Umbreon VMAX' }, owned: 'any', sort: 'relevance' },
      nextCursor: null, results: [],
    } as never);
    renderWithProviders(<SearchSurface mode="tab" />);

    await submit('umbreon vmax');
    expect(await screen.findByTestId('catalog-result-umbreon-vmax', {}, WAIT)).toBeTruthy();
    expect(smart).toHaveBeenCalledTimes(1);
    expect(smart.mock.calls[0][0]).toEqual({ game: 'all', limit: 30, query: 'umbreon vmax' });
    expect(screen.queryByTestId('search-smart-empty')).toBeNull();
  });

  it('a failed smart search on a plain-looking name quietly shows the name results', async () => {
    const { searchPage } = mockCatalog();
    searchPage.mockImplementation(async (query, _limit, _offset, options) => ({
      cards: options?.kind === 'sealed' || !query ? [] : [{ ...sealedProduct('umbreon-vmax', 'Umbreon VMAX'), productKind: undefined }],
      hasMore: false,
    }));
    jest.spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog').mockRejectedValue(new Error('timeout'));
    renderWithProviders(<SearchSurface mode="tab" />);

    await submit('umbreon vmax');
    expect(await screen.findByTestId('catalog-result-umbreon-vmax', {}, WAIT)).toBeTruthy();
    expect(screen.queryByTestId('search-smart-error')).toBeNull();
  });

  it('a sentence the word list misses still reaches the smart search on submit', async () => {
    mockCatalog();
    const smart = jest.spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog').mockResolvedValue({
      chips: [],
      intent: 'search',
      interpretation: { filter: { price_min_usd: 10000, text: 'Pikachu' }, owned: 'any', sort: 'relevance' },
      nextCursor: null,
      results: [{ ...sealedProduct('pikachu-gold', 'Pikachu'), productKind: undefined } as CatalogSearchResult],
    } as never);
    renderWithProviders(<SearchSurface mode="tab" />);

    await submit('charizards worth a lot to me');
    expect(await screen.findByTestId('catalog-result-pikachu-gold', {}, WAIT)).toBeTruthy();
    expect(smart.mock.calls[0][0]).toEqual({ game: 'all', limit: 30, query: 'charizards worth a lot to me' });
    smart.mockClear();
    await submit('pikachus more than 10000');
    await waitFor(() => expect(smart).toHaveBeenCalledWith({ game: 'all', limit: 30, query: 'pikachus more than 10000' }), WAIT);
  });

  it('typing a sentence never calls the smart search', async () => {
    mockCatalog();
    const smart = jest.spyOn(MockSpotlightRepository.prototype, 'smartSearchCatalog');
    renderWithProviders(<SearchSurface mode="tab" />);

    const field = await screen.findByTestId('search-field');
    fireEvent(field, 'focus');
    fireEvent.changeText(field, 'pikachus more');
    fireEvent.changeText(field, 'pikachus more than 10000');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    });
    expect(smart).not.toHaveBeenCalled();
  });

  it('typing one letter already lists card suggestions beside collectors', async () => {
    const { searchPage } = mockCatalog();
    searchPage.mockImplementation(async (query, _limit, _offset, options) => ({
      cards: options?.kind === 'sealed' || query !== 'Y' ? [] : [liveCard('yveltal-1', 'Yveltal')],
      hasMore: false,
    }));
    (searchUsers as jest.Mock).mockResolvedValue([COLLECTOR]);
    renderWithProviders(<SearchSurface mode="tab" />);

    const field = await screen.findByTestId('search-field');
    fireEvent(field, 'focus');
    fireEvent.changeText(field, 'Y');
    expect(await screen.findByTestId('search-suggestion-card-yveltal-1', {}, WAIT)).toBeTruthy();
    expect(await screen.findByTestId(`search-suggestion-person-${COLLECTOR.userID}`, {}, WAIT)).toBeTruthy();
    expect(searchPage).toHaveBeenCalledWith('Y', expect.any(Number), 0, expect.objectContaining({ game: 'all' }));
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
    ['all', 'cards', 'people', 'sealed'].filter(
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

  it('UPCOMING SHOWS VIEW ALL opens All Shows (EVENTS left Search)', async () => {
    mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);
    fireEvent.press(await screen.findByTestId('search-shows-header-view-all', {}, WAIT));
    expect(mockPush).toHaveBeenLastCalledWith('/events');
    expect(screen.queryByTestId('search-tabs')).toBeNull();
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
    mockCatalog({ sealed: [sealedProduct('etb-1', 'Surging Sparks ETB')] });
    renderInPager();
    const field = await screen.findByTestId('search-field', {}, WAIT);

    fireEvent(field, 'focus');
    expect(stripLocked()).toBe(true);
    fireEvent.press(screen.getByTestId('search-back'));
    expect(await screen.findByTestId('search-landing')).toBeTruthy();
    expect(stripLocked()).toBe(false);

    fireEvent.press(await screen.findByTestId('search-sealed-header-view-all', {}, WAIT));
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
