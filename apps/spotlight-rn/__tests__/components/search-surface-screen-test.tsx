import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import { MockSpotlightRepository, type CardGame, type CatalogSearchResult } from '@spotlight/api-client';

import { clearRecentSearches } from '@/features/catalog/recent-searches-store';
import { SearchSurface } from '@/features/catalog/search-surface';
import { searchUsers } from '@/features/profile/profile-service';
import * as authProvider from '@/providers/auth-provider';

import { makeEvent } from '../features/events/event-fixtures';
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

    fireEvent.press(screen.getByTestId('event-card-future-show'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'future-show' } });
    fireEvent.press(screen.getByTestId('search-shows-header-view-all'));
    expect(mockPush).toHaveBeenLastCalledWith('/social?tab=events');

    fireEvent.press(await screen.findByTestId('search-sealed-header-view-all'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/catalog/game/[game]', params: { game: 'all', view: 'sealed' } });
  });

  it('a submit shows CARDS | SEALED | COLLECTORS | EVENTS, searches ALL games, logs it and saves it to RECENT', async () => {
    const { logSearchEvent, searchPage } = mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);

    await submit('gengar');
    expect(await screen.findByTestId('search-tabs')).toBeTruthy();
    for (const label of ['CARDS', 'SEALED', 'COLLECTORS', 'EVENTS']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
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

  it('the filter sheet\'s POKEMON re-runs the current search for Pokémon only', async () => {
    const { searchPage } = mockCatalog();
    renderWithProviders(<SearchSurface mode="tab" />);

    await submit('gengar');
    await waitFor(() =>
      expect(searchPage).toHaveBeenCalledWith('gengar', expect.any(Number), 0, expect.objectContaining({ game: 'all' })),
    );
    fireEvent.press(screen.getByTestId('search-filter'));
    fireEvent.press(await screen.findByTestId('search-filter-sheet-game-pokemon'));
    fireEvent.press(screen.getByTestId('search-filter-sheet-apply'));
    await waitFor(() =>
      expect(searchPage).toHaveBeenCalledWith('gengar', expect.any(Number), 0, expect.objectContaining({ game: 'pokemon' })),
    );
    expect(screen.getByLabelText('Filters, 1 on')).toBeTruthy();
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
});
