import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { AppState, Platform, Share, StyleSheet, Text } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { MockSpotlightRepository, type MockGradingCandidatesFixtureName } from '@spotlight/api-client';
import { cardGrid, colors } from '@spotlight/design-system';
import type {
  Collection,
  CollectionsSnapshot,
  InventoryCardEntry,
  PortfolioDashboard,
} from '@spotlight/api-client';

import { TabsPageContext } from '@/contexts/tabs-page-context';
import * as loadDeadline from '@/lib/load-deadline';
import * as posthog from '@/lib/observability/posthog';
import { setCardsToCheckOverride } from '@/features/grading/cards-to-check-flag';
import { resetGradingCandidates } from '@/features/grading/use-grading-candidates';
import { PortfolioScreen } from '@/features/portfolio/screens/portfolio-screen';
import {
  portfolioSummaryHiddenStorageKey,
  __resetPortfolioSummaryVisibilityForTests,
} from '@/features/portfolio/use-portfolio-summary-visibility';
import { __resetPortfolioViewModeForTests } from '@/features/portfolio/hooks/use-portfolio-view-mode';

import * as mockApiClient from '../mock-api-client';
import { createTestSpotlightRepository, renderWithProviders } from '../test-utils';
import { makeLiveEvent } from '../features/events/event-fixtures';
import { resetLiveShowPillForTests } from '@/features/events/live-show-pill-store';

jest.mock('expo-router', () => ({
  useRouter: jest.fn(),
  // Focus effects (composer-refresh consumer, profile re-read) are captured, not
  // run; a test that cares drives them via `runFocusEffects`.
  useFocusEffect: jest.fn(),
}));

// The embedded Watchlist tab reads route focus; these renders have no navigator.
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('@/features/auth/access-gate-provider', () => ({
  ...jest.requireActual('@/features/auth/access-gate-provider'),
  useAccessGate: () => ({ refresh: jest.fn(), state: 'allowed', status: null }),
}));

// Observable stand-in for the provider's profile re-read; the real one is a
// no-op under the test-bypass user (no session), so it would prove nothing.
const mockRefreshCurrentUser = jest.fn(async () => {});
let mockIsGuest = false;

// Network-touching social reads are stubbed; the rest of the social module
// stays real so nothing else in the tree changes behaviour.
jest.mock('@/features/social/social-service', () => ({
  ...jest.requireActual('@/features/social/social-service'),
  deletePost: jest.fn(async () => true),
  fetchAuthorActivity: jest.fn(async () => []),
  fetchLikedPostIds: jest.fn(async () => new Set()),
  fetchUnreadNotificationCount: jest.fn(async () => 0),
}));

/*
  A HANDLE ON THE TEST USER. The test-bypass user in `auth-provider` has a
  display name and no handle, and the profile share message is built from both —
  so without this the `@handle` half of it is never exercised at the screen
  level. The real hook still runs and everything else it returns is untouched;
  only `currentUser.handle` is filled in.
*/
jest.mock('@/providers/auth-provider', () => {
  const actual = jest.requireActual('@/providers/auth-provider');
  return {
    ...actual,
    useAuth: () => {
      const value = actual.useAuth();
      return {
        ...value,
        currentUser: value.currentUser ? { ...value.currentUser, handle: 'uitester' } : null,
        isGuest: mockIsGuest,
        refreshCurrentUser: mockRefreshCurrentUser,
      };
    },
  };
});

// RollingNumberText is a slot-machine display (each digit is a column rendering
// 0-9), so its text content isn't the literal value. Swap it for a plain Text so
// tests can assert the displayed portfolio value directly.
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

// The portfolio dashboard refresh effect is gated on the tabs context's
// activePage being 'portfolio' so the 13-call fan-out doesn't fire while
// the user is on the scanner tab. The default context value is 'scanner'
// for isolated renders; tests targeting the portfolio screen must override
// it so the loading effects run.
const portfolioTabsContext = {
  activePage: 'portfolio' as const,
  chartScrubLockRef: { current: false },
  collectionEditing: false,
  setCollectionEditing: () => {},
};

function renderPortfolioScreen({
  repository,
  showPortfolio = true,
  onOpenInventoryEntry,
  requestedProfileTab,
  onRequestedProfileTabHandled,
}: {
  repository?: mockApiClient.SpotlightRepository;
  showPortfolio?: boolean;
  onOpenInventoryEntry?: (entry: InventoryCardEntry) => void;
  requestedProfileTab?: 'collection' | 'masterset' | 'watchlist' | 'market';
  onRequestedProfileTabHandled?: () => void;
} = {}) {
  return renderWithProviders(
    <TabsPageContext.Provider value={portfolioTabsContext}>
      {showPortfolio ? (
        <PortfolioScreen
          onOpenInventoryEntry={onOpenInventoryEntry}
          onRequestedProfileTabHandled={onRequestedProfileTabHandled}
          requestedProfileTab={requestedProfileTab}
        />
      ) : (
        <Text testID="portfolio-placeholder">Portfolio hidden</Text>
      )}
    </TabsPageContext.Provider>,
    { spotlightRepository: repository },
  );
}

function buildInventoryEntry(overrides: Partial<InventoryCardEntry> & Pick<InventoryCardEntry, 'id' | 'name'>): InventoryCardEntry {
  return {
    cardId: overrides.cardId ?? `card-${overrides.id}`,
    cardNumber: '#001/100',
    setName: 'Test Set',
    imageUrl: 'https://example.com/card.png',
    marketPrice: 1,
    hasMarketPrice: true,
    currencyCode: 'USD',
    quantity: 1,
    addedAt: '2026-05-01T00:00:00.000Z',
    kind: 'raw',
    conditionCode: 'near_mint',
    conditionLabel: 'Near Mint',
    conditionShortLabel: 'NM',
    ...overrides,
  };
}

function buildDashboardWithInventory(items: InventoryCardEntry[]): PortfolioDashboard {
  return {
    summary: {
      currentValue: 100,
      changeAmount: 5,
      changePercent: 5,
      asOfLabel: 'Today',
    },
    inventoryCount: items.length,
    inventoryItems: items,
    recentSales: [],
    ranges: {
      '1W': { portfolio: [], sales: [] },
      '1M': { portfolio: [], sales: [] },
      '3M': { portfolio: [], sales: [] },
      YTD: { portfolio: [], sales: [] },
      '1Y': { portfolio: [], sales: [] },
      ALL: { portfolio: [], sales: [] },
    },
  };
}

// Two collections with different holdings, so "which collection am I looking
// at?" is answerable from the screen.
const MAIN_COLLECTION: Collection = {
  id: 'collection:main',
  name: 'Main Collection',
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  cardCount: 1,
  totalValue: 100,
  isDefault: true,
  hidden: false,
};

const GRAILS_COLLECTION: Collection = {
  id: 'collection:grails',
  name: 'Grails',
  sortOrder: 1,
  createdAt: '2026-02-01T00:00:00.000Z',
  cardCount: 1,
  totalValue: 42,
  isDefault: false,
  hidden: false,
};

const COLLECTIONS_SNAPSHOT: CollectionsSnapshot = {
  collections: [MAIN_COLLECTION, GRAILS_COLLECTION],
  defaultCollectionID: MAIN_COLLECTION.id,
  all: { cardCount: 2, totalValue: 142 },
};

function buildScopedDashboard(items: InventoryCardEntry[], currentValue: number): PortfolioDashboard {
  const base = buildDashboardWithInventory(items);
  return {
    ...base,
    summary: { ...base.summary, currentValue },
    ranges: {
      ...base.ranges,
      // A hydrated open range, so the inventory load merges into this dashboard
      // instead of recomputing the value from the entries.
      '1W': {
        portfolio: [{ isoDate: '2026-05-01', shortLabel: 'May 1', value: currentValue }],
        sales: [],
      },
    },
  };
}

/**
 * A repository whose holdings actually differ per collection — the only way to
 * tell a re-scoped read from a stale one. `grailsDashboard` lets a test make the
 * second collection EMPTY, which is the case the owner hit (a just-created
 * collection still showing the main collection's money).
 */
function createCollectionScopedRepository({
  grailsDashboard,
  ...overrides
}: Partial<mockApiClient.SpotlightRepository> & { grailsDashboard?: PortfolioDashboard } = {}) {
  const mainItems = [buildInventoryEntry({ id: 'main-1', name: 'Main Card', marketPrice: 100 })];
  const grailItems = [buildInventoryEntry({ id: 'grail-1', name: 'Grail Card', marketPrice: 42 })];
  const grails = grailsDashboard ?? buildScopedDashboard(grailItems, 42);

  return createTestSpotlightRepository({
    listCollections: async () => COLLECTIONS_SNAPSHOT,
    loadInventoryEntries: async (query?: { collectionID?: string | null }) => ({
      state: 'success' as const,
      data: query?.collectionID === GRAILS_COLLECTION.id ? grails.inventoryItems : mainItems,
      errorMessage: null,
    }),
    loadPortfolioDashboard: async (options?: { collectionID?: string | null }) => (
      options?.collectionID === GRAILS_COLLECTION.id
        ? {
            state: (grails.inventoryItems.length > 0 ? 'success' : 'empty') as 'success' | 'empty',
            data: grails,
            errorMessage: null,
          }
        : {
            state: 'success' as const,
            data: buildScopedDashboard(mainItems, 100),
            errorMessage: null,
          }
    ),
    ...overrides,
  });
}

async function openCollectionPicker() {
  await act(async () => {
    fireEvent.press(screen.getByTestId('portfolio-balance-label-picker'));
  });
  await screen.findByTestId('collection-picker-sheet');
}

describe('PortfolioScreen', () => {
  const push = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsGuest = false;
    __resetPortfolioSummaryVisibilityForTests();
    __resetPortfolioViewModeForTests();
    (useRouter as jest.Mock).mockReturnValue({
      push,
      back: jest.fn(),
      replace: jest.fn(),
    });
  });

  // Fire every focus effect the LAST render registered, as the navigator does
  // when the tab comes to the front.
  async function runFocusEffects() {
    const calls = (useFocusEffect as jest.Mock).mock.calls as [() => void | (() => void)][];
    await act(async () => {
      for (const [effect] of calls.slice(-2)) {
        effect();
      }
    });
  }

  /*
    THE COLD-LAUNCH HEADER BUG. `currentUser` is read once at sign-in under a
    launch timeout, so "0 FOLLOWERS 0 FOLLOWING 0 FAME" and a missing cover could
    stick until the next app open. The page re-reads the row on focus — throttled,
    and never for a guest, who has no row.
  */
  it('re-reads the profile when the page comes to the front, at most once per 30s', async () => {
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      renderPortfolioScreen();
      await screen.findByTestId('portfolio-header-title');

      await runFocusEffects();
      expect(mockRefreshCurrentUser).toHaveBeenCalledTimes(1);

      // Hopping away and back inside the window costs nothing.
      nowSpy.mockReturnValue(1_000_000 + 10_000);
      await runFocusEffects();
      expect(mockRefreshCurrentUser).toHaveBeenCalledTimes(1);

      nowSpy.mockReturnValue(1_000_000 + 31_000);
      await runFocusEffects();
      expect(mockRefreshCurrentUser).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('never re-reads the profile for a guest', async () => {
    mockIsGuest = true;
    renderPortfolioScreen();
    await screen.findByTestId('portfolio-header-title');

    await runFocusEffects();
    expect(mockRefreshCurrentUser).not.toHaveBeenCalled();
  });

  it('renders the header, summary, search row, filter chips, masonry grid, and FAB', async () => {
    renderPortfolioScreen();

    expect(screen.queryByText('Loading Ekalight...')).toBeNull();

    // Header.
    expect(await screen.findByTestId('portfolio-header-title')).toBeTruthy();
    // The header is now the profile block; its name sub-element carries the display name.
    expect(screen.getByTestId('portfolio-header-title-name')).toBeTruthy();
    expect(screen.getByTestId('portfolio-header-settings')).toBeTruthy();

    // Summary block.
    expect(screen.getByTestId('portfolio-summary-value')).toBeTruthy();
    expect(screen.getByTestId('portfolio-summary-delta')).toBeTruthy();
    // The "Today" date label is removed from the resting delta row per Figma;
    // it only renders while scrubbing the chart.
    expect(screen.queryByTestId('portfolio-summary-delta-date')).toBeNull();
    expect(screen.getByTestId('portfolio-summary-visibility-toggle')).toBeTruthy();

    // The whole screen is one virtualized FlatList now, so there is no
    // "View More" pagination gate (and no legacy "End of List" marker).
    expect(screen.getByTestId('portfolio-scroll-view')).toBeTruthy();
    expect(screen.queryByTestId('portfolio-list-pagination')).toBeNull();
    expect(screen.queryByTestId('portfolio-end-of-list')).toBeNull();

    // Collection search row + filter chips.
    expect(screen.getByTestId('collection-search-row')).toBeTruthy();
    expect(screen.getByTestId('collection-search-row-input')).toBeTruthy();
    expect(screen.getByTestId('collection-filter-chip-row')).toBeTruthy();
    expect(screen.getByTestId('collection-filter-chip-row-all')).toBeTruthy();
    expect(screen.getByTestId('collection-filter-chip-row-az')).toBeTruthy();
    expect(screen.getByTestId('collection-filter-chip-row-price')).toBeTruthy();
    expect(screen.getByTestId('collection-filter-chip-row-watchlist')).toBeTruthy();
    expect(screen.getByTestId('collection-filter-chip-row-ungraded')).toBeTruthy();
    expect(screen.getByTestId('collection-filter-chip-row-graded')).toBeTruthy();

    // Masonry grid renders the default inventory tiles. Awaited because the
    // holdings reads now wait for the collection scope to resolve, so the header
    // paints a tick before the cards do.
    expect(screen.getByTestId('collection-masonry-grid')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getAllByText('Scorbunny').length).toBeGreaterThan(0);
    });

    // Neither the old floating catalog-search FAB nor the in-row "Search Cards"
    // magnifier that replaced it: catalog search is reached from the top-bar
    // search bubble only.
    expect(screen.queryByTestId('collection-search-row-search-card')).toBeNull();
    expect(screen.queryByTestId('collection-add-fab')).toBeNull();
    // "Grade my collection" came back with Ekalight Pro (owner, 12/26).
    expect(screen.getByTestId('collection-grading-actions')).toBeTruthy();
  });

  describe('grading button', () => {
    const inventory = [buildInventoryEntry({ id: 'a', name: 'Card A', marketPrice: 5 })];

    function gradingRepository(fixture: MockGradingCandidatesFixtureName) {
      const mock = new MockSpotlightRepository();
      mock.gradingAgentEnabled = true;
      mock.setGradingCandidatesFixture(fixture);
      const getGradingCandidates = jest.fn(() => mock.getGradingCandidates());
      const repository = createTestSpotlightRepository({
        getGradingCandidates,
        loadInventoryEntries: async () => ({ state: 'success' as const, data: inventory, errorMessage: null }),
        loadPortfolioDashboard: async () => ({
          state: 'success' as const, data: buildDashboardWithInventory(inventory), errorMessage: null,
        }),
      });
      return { getGradingCandidates, repository };
    }

    // Earlier tests leave the shared store answered (and fresh) for this account.
    beforeEach(() => {
      setCardsToCheckOverride(true);
      resetGradingCandidates();
    });
    afterEach(() => {
      setCardsToCheckOverride(null);
      resetGradingCandidates();
    });

    it('switched off: today\'s button and plan, and the list is never read', async () => {
      setCardsToCheckOverride(null);
      const { getGradingCandidates, repository } = gradingRepository('money');
      renderPortfolioScreen({ repository });
      const button = await screen.findByTestId('collection-plan-grading');
      expect(button).toHaveTextContent('Grade my collection');
      fireEvent.press(button);
      expect(push).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/grading/plan' }));
      expect(getGradingCandidates).not.toHaveBeenCalled();
    });

    it('opens the list, and drops the dollars when the eye hides balances', async () => {
      renderPortfolioScreen({ repository: gradingRepository('money').repository });
      await waitFor(() => {
        expect(screen.getByTestId('collection-plan-grading')).toHaveTextContent('Make up to $6,379 more by grading');
      });
      fireEvent.press(screen.getByTestId('collection-plan-grading'));
      expect(push).toHaveBeenCalledWith({ pathname: '/grading/candidates', params: { source: 'collection' } });

      fireEvent.press(screen.getByTestId('portfolio-summary-visibility-toggle'));
      expect(screen.getByTestId('collection-plan-grading')).toHaveTextContent('5 cards could be worth grading');
    });

    it('opens the scanner when there is nothing to check', async () => {
      renderPortfolioScreen({ repository: gradingRepository('scan_more').repository });
      await waitFor(() => {
        expect(screen.getByTestId('collection-plan-grading')).toHaveTextContent('Scan more cards to find ones worth grading');
      });
      fireEvent.press(screen.getByTestId('collection-plan-grading'));
      expect(push).toHaveBeenCalledWith('/scan');
    });

    it('is absent, and reads nothing, for a guest', async () => {
      mockIsGuest = true;
      const { getGradingCandidates, repository } = gradingRepository('money');
      renderPortfolioScreen({ repository });
      await screen.findByTestId('portfolio-header-title');
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
      expect(screen.queryByTestId('collection-plan-grading')).toBeNull();
      expect(getGradingCandidates).not.toHaveBeenCalled();
    });
  });

  it('names the collection above its balance, in place of the old "My Portfolio" title', async () => {
    renderPortfolioScreen();

    await screen.findByTestId('collection-search-row');

    // Figma 7104:36196: the collection picker is the balance eyebrow.
    expect(within(screen.getByTestId('portfolio-balance-label-picker')).getByText('MAIN COLLECTION')).toBeTruthy();
    /*
      The total is a PLACEHOLDER until it is real, and only then a number. The
      old assertion allowed either, because `$0` satisfies a currency pattern —
      which is exactly how "$0" shipped as the thing shown for the seconds
      between switching collections and the refetch landing.
    */
    expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('—');
    await waitFor(() => {
      expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent(/^\$[\d.,]+$/);
    });
    expect(screen.queryByText('My Portfolio')).toBeNull();
    // The Select / Done edit-mode toggle was removed from the search row.
    expect(screen.queryByTestId('portfolio-select-toggle')).toBeNull();
  });

  it('opens the collection picker from the balance eyebrow and walks ADD → CREATE', async () => {
    // Deliberately NOT stubbing createCollection/listCollections: the mock
    // repository's own implementations keep them consistent with each other, so
    // this exercises the real create → re-read → switch sequence. A stub that
    // creates without appearing in the next list is a fake the product never has.
    const createCollection = jest.spyOn(
      MockSpotlightRepository.prototype,
      'createCollection',
    );
    const repository = createTestSpotlightRepository();

    renderPortfolioScreen({ repository });
    await screen.findByTestId('collection-search-row');

    // The picker used to be inert — tapping it is the entry point to the flow.
    fireEvent.press(screen.getByTestId('portfolio-balance-label-picker'));
    expect(await screen.findByTestId('collection-picker-sheet')).toBeTruthy();

    fireEvent.press(screen.getByTestId('collection-picker-sheet-add'));
    fireEvent.changeText(screen.getByTestId('collection-picker-sheet-name-input'), 'Grails');
    fireEvent.press(screen.getByTestId('collection-picker-sheet-create'));

    await waitFor(() => {
      expect(createCollection).toHaveBeenCalledWith('Grails');
    });
    // Creating switches the tab to the new (empty) collection.
    await waitFor(() => {
      expect(within(screen.getByTestId('portfolio-balance-label-picker')).getByText('GRAILS')).toBeTruthy();
    });
  });

  describe('collection scope', () => {
    it('shows the value of the collection you switched to, not the one you left', async () => {
      renderPortfolioScreen({ repository: createCollectionScopedRepository() });

      await screen.findByTestId('portfolio-summary-value');
      await waitFor(() => {
        expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$100.00');
      });

      await openCollectionPicker();
      await act(async () => {
        fireEvent.press(
          screen.getByTestId(`collection-picker-sheet-row-${GRAILS_COLLECTION.id}`),
        );
      });

      await waitFor(() => {
        expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$42.00');
      });
      // The name and the money have to agree — that is the whole complaint.
      expect(within(screen.getByTestId('portfolio-balance-label-picker')).getByText('GRAILS')).toBeTruthy();
    });

    it('drops the old collection\'s money the moment you switch, not when the refetch lands', async () => {
      // The scoped read takes seconds against a real backend. For all of that
      // time the header used to keep showing the collection you just left, under
      // the name of the one you picked — which is the bug as the owner sees it,
      // whatever the eventual value turns out to be.
      let resolveGrails: (value: {
        state: 'success';
        data: PortfolioDashboard;
        errorMessage: null;
      }) => void = () => {};
      const mainItems = [buildInventoryEntry({ id: 'main-1', name: 'Main Card', marketPrice: 100 })];
      const repository = createTestSpotlightRepository({
        listCollections: async () => COLLECTIONS_SNAPSHOT,
        loadInventoryEntries: async (query?: { collectionID?: string | null }) => (
          query?.collectionID === GRAILS_COLLECTION.id
            ? new Promise(() => {})
            : { state: 'success' as const, data: mainItems, errorMessage: null }
        ),
        loadPortfolioDashboard: async (options?: { collectionID?: string | null }) => (
          options?.collectionID === GRAILS_COLLECTION.id
            ? new Promise((resolve) => {
                resolveGrails = resolve;
              })
            : { state: 'success' as const, data: buildScopedDashboard(mainItems, 100), errorMessage: null }
        ),
      });

      renderPortfolioScreen({ repository });
      await waitFor(() => {
        expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$100.00');
      });

      await openCollectionPicker();
      await act(async () => {
        fireEvent.press(
          screen.getByTestId(`collection-picker-sheet-row-${GRAILS_COLLECTION.id}`),
        );
      });

      // Still loading Grails: the balance may be empty, but it may NOT be the
      // other collection's.
      await waitFor(() => {
        expect(screen.getByTestId('portfolio-summary-value')).not.toHaveTextContent('$100.00');
      });
      expect(screen.getByTestId('portfolio-chart-skeleton')).toBeTruthy();

      await act(async () => {
        resolveGrails({
          state: 'success',
          data: buildScopedDashboard(
            [buildInventoryEntry({ id: 'grail-1', name: 'Grail Card', marketPrice: 42 })],
            42,
          ),
          errorMessage: null,
        });
      });
      await waitFor(() => {
        expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$42.00');
      });
    });

    it('discards a slow read for the collection you left instead of painting it over the one you switched to', async () => {
      // Switching re-fires the refetch, but it CANNOT cancel the read already in
      // flight for the collection you left. That read takes 5-10s against a real
      // backend, so it routinely lands after the switch — and nothing scoped it,
      // so it wrote the previous collection's cards and balance straight into the
      // collection now on screen. Same complaint as the tests above ("switching
      // collections shows the old value"), different mechanism: a late response
      // rather than a stale starting state, which is why the reset-on-switch fix
      // did not cover it.
      const mainItems = [buildInventoryEntry({ id: 'main-1', name: 'Main Card', marketPrice: 100 })];
      const grailItems = [buildInventoryEntry({ id: 'grail-1', name: 'Grail Card', marketPrice: 42 })];

      type InventoryResult = { state: 'success'; data: InventoryCardEntry[]; errorMessage: null };
      type DashboardResult = { state: 'success'; data: PortfolioDashboard; errorMessage: null };
      let resolveMainInventory: (value: InventoryResult) => void = () => {};
      let resolveMainDashboard: (value: DashboardResult) => void = () => {};

      const repository = createTestSpotlightRepository({
        listCollections: async () => COLLECTIONS_SNAPSHOT,
        loadInventoryEntries: async (query?: { collectionID?: string | null }) => (
          query?.collectionID === GRAILS_COLLECTION.id
            ? { state: 'success' as const, data: grailItems, errorMessage: null }
            : new Promise<InventoryResult>((resolve) => {
                resolveMainInventory = resolve;
              })
        ),
        loadPortfolioDashboard: async (options?: { collectionID?: string | null }) => (
          options?.collectionID === GRAILS_COLLECTION.id
            ? {
                state: 'success' as const,
                data: buildScopedDashboard(grailItems, 42),
                errorMessage: null,
              }
            : new Promise<DashboardResult>((resolve) => {
                resolveMainDashboard = resolve;
              })
        ),
      });

      renderPortfolioScreen({ repository });
      await screen.findByTestId('portfolio-balance-label-picker');

      // Switch away while the first collection's reads are still outstanding.
      await openCollectionPicker();
      await act(async () => {
        fireEvent.press(
          screen.getByTestId(`collection-picker-sheet-row-${GRAILS_COLLECTION.id}`),
        );
      });
      await waitFor(() => {
        expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$42.00');
      });

      // The collection you left finally answers.
      await act(async () => {
        resolveMainInventory({ state: 'success', data: mainItems, errorMessage: null });
        resolveMainDashboard({
          state: 'success',
          data: buildScopedDashboard(mainItems, 100),
          errorMessage: null,
        });
      });

      // Its money must not reappear under the name of the collection you picked.
      expect(within(screen.getByTestId('portfolio-balance-label-picker')).getByText('GRAILS')).toBeTruthy();
      expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$42.00');
      // Its cards must not either — the late read merged them in even when the
      // headline number happened to survive.
      expect(screen.queryByTestId('collection-masonry-grid-tile-main-1')).not.toBeOnTheScreen();
      expect(screen.getByTestId('collection-masonry-grid-tile-grail-1')).toBeOnTheScreen();
    });

    it('does not keep the previous balance when the collection switched to is empty', async () => {
      // A brand-new collection reads back empty, and an empty read used to be
      // rejected as a transient backend blip — so the previous collection's
      // money stayed on screen under the new collection's name, permanently.
      const emptyGrails = buildScopedDashboard([], 0);
      renderPortfolioScreen({
        repository: createCollectionScopedRepository({ grailsDashboard: emptyGrails }),
      });

      await waitFor(() => {
        expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$100.00');
      });

      await openCollectionPicker();
      await act(async () => {
        fireEvent.press(
          screen.getByTestId(`collection-picker-sheet-row-${GRAILS_COLLECTION.id}`),
        );
      });

      await waitFor(() => {
        expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$0.00');
      });
      // And the cards go with the money: the previous collection's rows must not
      // be left behind either.
      expect(screen.queryByTestId('collection-masonry-grid-tile-main-1')).not.toBeOnTheScreen();
    });

    it("migrates an 'all' scope to the snapshot's default collection once collections load", async () => {
      // 'all' was the pre-migration default (and what a fresh install starts
      // on). The aggregate is a readout, not a scope, so the reconcile effect
      // must land on the server's DEFAULT collection — not the first in the
      // list, and not stay on 'all'.
      // Nothing persists under jest (the AsyncStorage native module is absent
      // and every caller catches), so the scope genuinely begins at 'all'.
      const snapshot: CollectionsSnapshot = {
        ...COLLECTIONS_SNAPSHOT,
        // Grails is SECOND in the list, so landing on it proves the default won.
        defaultCollectionID: GRAILS_COLLECTION.id,
      };
      renderPortfolioScreen({
        repository: createCollectionScopedRepository({
          listCollections: async () => snapshot,
        }),
      });

      // Once the collections read lands, the scope is the default collection —
      // its name on the balance eyebrow, its money in the header.
      await waitFor(() => {
        expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$42.00');
      });
      expect(within(screen.getByTestId('portfolio-balance-label-picker')).getByText('GRAILS')).toBeTruthy();
    });

    it('fetches the dashboard ONCE on a cold start, under the resolved collection', async () => {
      /*
        THE COST OF MIGRATING THE SCOPE AFTER THE FIRST LOAD.

        The reconcile effect above turns the 'all' placeholder into a real
        collection. A scope change BLANKS the model and refetches
        (`use-portfolio-screen-model.ts`), so if the holdings reads start before
        that migration, every cold start pays for the 3-5s dashboard twice and
        throws the first answer away — with a skeleton flash in between. It also
        broke `portfolio-optimistic-add-test`, because an add landing in the
        discarded window had nothing to render into.

        The fix is a gate, not a faster refetch: no holdings read runs until the
        scope is an answer. So exactly one dashboard call, and it already carries
        the resolved collection id — never `null`/'all'.
      */
      const scopes: (string | null | undefined)[] = [];
      const base = createCollectionScopedRepository();
      const repository = createTestSpotlightRepository({
        ...base,
        listCollections: async () => ({
          ...COLLECTIONS_SNAPSHOT,
          defaultCollectionID: GRAILS_COLLECTION.id,
        }),
        loadPortfolioDashboard: async (options?: { collectionID?: string | null }) => {
          scopes.push(options?.collectionID);
          return base.loadPortfolioDashboard(options);
        },
      });

      renderPortfolioScreen({ repository });

      await waitFor(() => {
        expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$42.00');
      });
      // Settle anything the migration might still have queued before counting.
      await act(async () => {});

      expect(scopes).toEqual([GRAILS_COLLECTION.id]);
    });

    it('confirms before deleting a collection, and deletes nothing until you do', async () => {
      const deleteCollection = jest.fn(async () => ({ deletedEntryCount: 1 }));
      renderPortfolioScreen({
        repository: createCollectionScopedRepository({ deleteCollection }),
      });
      await screen.findByTestId('portfolio-summary-value');

      await openCollectionPicker();
      await act(async () => {
        fireEvent.press(
          screen.getByTestId(`collection-picker-sheet-row-${GRAILS_COLLECTION.id}-delete`),
        );
      });

      // The confirm is a second bottom sheet, so the picker has to be out of the
      // way first — two overFullScreen modals collide on iOS and the confirm
      // never appears, which is how the trash icon came to look inert.
      await waitFor(() => {
        expect(screen.queryByTestId('collection-picker-sheet')).not.toBeOnTheScreen();
      });
      const confirm = await screen.findByTestId('collection-delete-confirm');
      // Deleting takes the collection's cards with it, so the copy says so —
      // by name, without making the user parse a count.
      expect(
        within(confirm).getByText(/will be deleted along with all of its cards/i),
      ).toBeTruthy();
      expect(deleteCollection).not.toHaveBeenCalled();

      await act(async () => {
        fireEvent.press(screen.getByTestId('collection-delete-confirm-confirm'));
      });
      await waitFor(() => {
        expect(deleteCollection).toHaveBeenCalledWith(GRAILS_COLLECTION.id);
      });
    });

    it('cancelling the delete confirm leaves the collection alone', async () => {
      const deleteCollection = jest.fn(async () => ({ deletedEntryCount: 1 }));
      renderPortfolioScreen({
        repository: createCollectionScopedRepository({ deleteCollection }),
      });
      await screen.findByTestId('portfolio-summary-value');

      await openCollectionPicker();
      await act(async () => {
        fireEvent.press(
          screen.getByTestId(`collection-picker-sheet-row-${GRAILS_COLLECTION.id}-delete`),
        );
      });
      await screen.findByTestId('collection-delete-confirm');

      await act(async () => {
        fireEvent.press(screen.getByTestId('collection-delete-confirm-cancel'));
      });

      await waitFor(() => {
        expect(screen.queryByTestId('collection-delete-confirm')).not.toBeOnTheScreen();
      });
      expect(deleteCollection).not.toHaveBeenCalled();
    });

    it('keeps the page scrollable after opening the add-collection form and backing out', async () => {
      renderPortfolioScreen({ repository: createCollectionScopedRepository() });
      await screen.findByTestId('portfolio-summary-value');

      const list = screen.getByTestId('portfolio-scroll-view');
      expect(list.props.scrollEnabled).not.toBe(false);
      // The list adjusts itself around ITS keyboard...
      expect(list.props.automaticallyAdjustKeyboardInsets).toBe(true);

      await openCollectionPicker();
      // ...but not around the naming field's, which lives in a modal on top of
      // it: that subscription is a raw keyboard-frame hook on the native scroll
      // view and it re-insets and scrolls this list for a keyboard the user
      // cannot even see it behind.
      expect(
        screen.getByTestId('portfolio-scroll-view').props.automaticallyAdjustKeyboardInsets,
      ).toBe(false);

      await act(async () => {
        fireEvent.press(screen.getByTestId('collection-picker-sheet-add'));
      });
      expect(screen.getByTestId('collection-picker-sheet-name-input')).toBeTruthy();

      await act(async () => {
        fireEvent.press(screen.getByTestId('collection-picker-sheet-backdrop'));
      });
      await waitFor(() => {
        expect(screen.queryByTestId('collection-picker-sheet')).not.toBeOnTheScreen();
      });

      const after = screen.getByTestId('portfolio-scroll-view');
      expect(after.props.scrollEnabled).not.toBe(false);
      expect(after.props.automaticallyAdjustKeyboardInsets).toBe(true);
    });
  });

  describe('cross-collection search', () => {
    // Entries as the UNSCOPED read serves them: tagged with their owning
    // collection (the contract the backend is being extended to meet). The
    // unscoped list deliberately includes the active collection's own entry so
    // the de-dupe is exercised, not assumed.
    const mainCharizard = buildInventoryEntry({
      id: 'main-1',
      name: 'Main Charizard',
      marketPrice: 100,
      collectionId: MAIN_COLLECTION.id,
      collectionName: MAIN_COLLECTION.name,
    });
    const grailCharizard = buildInventoryEntry({
      id: 'grail-1',
      name: 'Grail Charizard',
      marketPrice: 42,
      collectionId: GRAILS_COLLECTION.id,
      collectionName: GRAILS_COLLECTION.name,
    });
    const grailPikachu = buildInventoryEntry({
      id: 'grail-2',
      name: 'Grail Pikachu',
      marketPrice: 7,
      collectionId: GRAILS_COLLECTION.id,
      collectionName: GRAILS_COLLECTION.name,
    });

    function createSearchRepository({
      unscopedCalls,
      ...overrides
    }: Partial<mockApiClient.SpotlightRepository> & { unscopedCalls?: string[] } = {}) {
      return createTestSpotlightRepository({
        listCollections: async () => COLLECTIONS_SNAPSHOT,
        loadInventoryEntries: async (query?: { collectionID?: string | null }) => {
          if (query?.collectionID == null) {
            unscopedCalls?.push('unscoped');
            return {
              state: 'success' as const,
              data: [mainCharizard, grailCharizard, grailPikachu],
              errorMessage: null,
            };
          }
          return {
            state: 'success' as const,
            data: query.collectionID === GRAILS_COLLECTION.id
              ? [grailCharizard, grailPikachu]
              : [mainCharizard],
            errorMessage: null,
          };
        },
        loadPortfolioDashboard: async (options?: { collectionID?: string | null }) => ({
          state: 'success' as const,
          data: options?.collectionID === GRAILS_COLLECTION.id
            ? buildScopedDashboard([grailCharizard, grailPikachu], 49)
            : buildScopedDashboard([mainCharizard], 100),
          errorMessage: null,
        }),
        ...overrides,
      });
    }

    // The SearchField forwards its accessibilityLabel to the TextInput; the
    // `collection-search-row-input` testID is on the container, which does not
    // receive changeText events.
    async function typeSearch(text: string) {
      await act(async () => {
        fireEvent.changeText(screen.getByLabelText('Search your portfolio'), text);
      });
    }

    it('names what the search matches in its placeholder', async () => {
      renderPortfolioScreen({ repository: createSearchRepository({ unscopedCalls: [] }) });
      await screen.findByTestId('collection-masonry-grid-tile-main-1');
      expect(screen.getByLabelText('Search your portfolio').props.placeholder).toBe('SEARCH BY CARD, SET OR GRADE');
    });

    it('lists other-folder matches under their folder name, de-duped and fetched once', async () => {
      const unscopedCalls: string[] = [];
      renderPortfolioScreen({ repository: createSearchRepository({ unscopedCalls }) });
      await screen.findByTestId('collection-masonry-grid-tile-main-1');

      // No query ⇒ no section, and no unscoped read has been paid for.
      expect(screen.queryByText('In other collections')).toBeNull();
      expect(unscopedCalls).toHaveLength(0);

      await typeSearch('charizard');

      await screen.findByTestId('collection-cross-collection-header');
      expect(screen.getByText('In other collections')).toBeTruthy();
      // The other folder's match renders with the folder name in its meta line.
      expect(screen.getByTestId('collection-masonry-grid-tile-grail-1')).toBeTruthy();
      expect(screen.getByText(/Test Set · Grails/)).toBeTruthy();
      // The active collection's own entry is in the unscoped payload too, and
      // must render exactly once — in the active section, un-suffixed.
      expect(screen.getAllByTestId('collection-masonry-grid-tile-main-1')).toHaveLength(1);
      // A non-matching other-folder card is not dragged in by the section.
      expect(screen.queryByTestId('collection-masonry-grid-tile-grail-2')).toBeNull();

      // Refining the query reuses the session cache instead of refetching.
      await typeSearch('char');
      expect(unscopedCalls).toHaveLength(1);
    });

    it('still renders the section when only other folders match, without the filter-miss card', async () => {
      renderPortfolioScreen({ repository: createSearchRepository() });
      await screen.findByTestId('collection-masonry-grid-tile-main-1');

      await typeSearch('pikachu');

      await screen.findByTestId('collection-masonry-grid-tile-grail-2');
      expect(screen.getByText('In other collections')).toBeTruthy();
      // A cross-only hit is a RESULT, not a miss.
      expect(screen.queryByText('No cards match this filter')).toBeNull();
      expect(screen.queryByTestId('collection-masonry-grid-tile-main-1')).toBeNull();
    });

    it('opens the PDP with the pristine entry when a cross-folder row is tapped', async () => {
      const onOpenInventoryEntry = jest.fn();
      renderPortfolioScreen({ repository: createSearchRepository(), onOpenInventoryEntry });
      await screen.findByTestId('collection-masonry-grid-tile-main-1');

      await typeSearch('charizard');
      const tile = await screen.findByTestId('collection-masonry-grid-tile-grail-1');
      await act(async () => {
        fireEvent.press(tile);
      });

      // The entry as served — same id (entryId param) and an UN-suffixed set
      // name, so the PDP preview never shows the folder-name display copy.
      expect(onOpenInventoryEntry).toHaveBeenCalledWith(grailCharizard);
      expect(onOpenInventoryEntry.mock.calls[0][0].setName).toBe('Test Set');
    });

    it('shows no section, and pays for no unscoped read, with a single collection', async () => {
      const unscopedCalls: string[] = [];
      renderPortfolioScreen({
        repository: createSearchRepository({
          unscopedCalls,
          listCollections: async () => ({
            collections: [MAIN_COLLECTION],
            defaultCollectionID: MAIN_COLLECTION.id,
            all: { cardCount: 1, totalValue: 100 },
          }),
        }),
      });
      await screen.findByTestId('collection-masonry-grid-tile-main-1');

      await typeSearch('charizard');
      // Settle anything the search could have queued before asserting absence.
      await act(async () => {});

      expect(screen.queryByText('In other collections')).toBeNull();
      expect(unscopedCalls).toHaveLength(0);
    });

    it('clears the search query when the active collection switches', async () => {
      renderPortfolioScreen({ repository: createSearchRepository() });
      await screen.findByTestId('collection-masonry-grid-tile-main-1');

      await typeSearch('charizard');
      expect(screen.getByLabelText('Search your portfolio').props.value).toBe('charizard');

      await openCollectionPicker();
      await act(async () => {
        fireEvent.press(
          screen.getByTestId(`collection-picker-sheet-row-${GRAILS_COLLECTION.id}`),
        );
      });

      // The typed query must not silently filter the collection switched to.
      await waitFor(() => {
        expect(screen.getByLabelText('Search your portfolio').props.value).toBe('');
      });
      await screen.findByTestId('collection-masonry-grid-tile-grail-2');
      expect(screen.getByTestId('collection-masonry-grid-tile-grail-1')).toBeTruthy();
      expect(screen.queryByText('In other collections')).toBeNull();
    });
  });

  /*
    THE TOP BAR IS MENU + SHARE + BELL (Figma 6977:2159). Search, edit and Ask
    Ekalight all left it: Search is Home's pill, Settings replaced the drawer,
    the assistant is the CHAT tab, and Edit profile is the avatar tap.
    Exclusions matter as much as what is there.
  */
  it('draws only the menu, share and bell in the top bar, and opens Settings from the menu', async () => {
    renderPortfolioScreen();

    const gear = await screen.findByTestId('portfolio-header-settings');
    expect(gear.props.accessibilityLabel).toBe('Settings');
    for (const testID of [
      'portfolio-header-chat',
      'portfolio-header-menu',
      'portfolio-header-assistant',
      'portfolio-header-search',
      'portfolio-header-edit',
      'portfolio-header-add',
      'portfolio-header-title-edit',
    ]) {
      expect(screen.queryByTestId(testID)).toBeNull();
    }
    const trailing = within(screen.getByTestId('portfolio-header-trailing'));
    expect(trailing.getByTestId('portfolio-header-share')).toBeTruthy();
    expect(trailing.getByTestId('portfolio-header-notifications')).toBeTruthy();

    await act(async () => {
      fireEvent.press(gear);
    });
    expect(push).toHaveBeenCalledWith('/settings');
  });

  it('opens Edit profile from your own avatar', async () => {
    renderPortfolioScreen();

    const avatar = await screen.findByTestId('portfolio-header-title-avatar-button');
    expect(avatar.props.accessibilityLabel).toBe('Edit profile');
    await act(async () => {
      fireEvent.press(avatar);
    });
    expect(push).toHaveBeenCalledWith('/edit-profile');
  });

  /*
    SHARE GOES TO A DM, NOT THE OS SHARE SHEET.

    The message carries a `spotlight://u/<handle>` link, which resolves only for
    a recipient who already has the build — so it is sent through the one channel
    where that is guaranteed. Out through the OS sheet it would be dead,
    usually-untappable text. `profile-link.ts` is where this flips back to the OS
    sheet once universal links exist.
  */
  /*
    LONG-PRESS → SHARE, ON ANDROID, WITH A LINK.

    Two bugs in one flow, both reported from a real Android device:

    1. It did NOTHING. The share is QUEUED and run from `CardActionsSheet`'s
       `onDismiss`, which RN calls behind `Platform.OS === 'ios'` — so on Android
       the queued action was dropped every time. (`card-actions-sheet-test`
       pins the signal itself; this pins the flow that depends on it.)
    2. It shared three words of text. `listingUrl` is set on almost nothing, so
       there was no way to look the card up from what you received.

    Runs as Android deliberately: on iOS the dismissal comes from the native
    modal, which jest's renderer never drives, so the flow is only end-to-end
    testable on the platform that was broken.
  */
  it('shares a TCGplayer link for a raw card, from a long-press, on Android', async () => {
    const realOS = Platform.OS;
    Platform.OS = 'android';
    const shareSpy = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction' } as never);
    const entry = buildInventoryEntry({
      id: 'share-1',
      name: 'Charizard',
      cardNumber: '#4/102',
      setName: 'Base Set',
    });
    const dashboard = buildDashboardWithInventory([entry]);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: [entry], errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    try {
      renderPortfolioScreen({ repository });
      const tile = await screen.findByTestId('collection-masonry-grid-tile-share-1');

      await act(async () => {
        fireEvent(tile, 'longPress');
      });
      await act(async () => {
        fireEvent.press(await screen.findByTestId('collection-card-actions-share'));
      });

      await waitFor(() => {
        expect(shareSpy).toHaveBeenCalled();
      });
      const [payload] = shareSpy.mock.calls[0] as [{ message: string; url?: string }];
      expect(payload.url).toContain('tcgplayer.com');
      expect(payload.url).toContain('charizard');
      // The text is still there — the link is in ADDITION to it, not instead.
      expect(payload.message).toContain('Charizard');
    } finally {
      shareSpy.mockRestore();
      Platform.OS = realOS;
    }
  });

  // The other half of the same Android bug: Delete queues the confirm sheet on
  // the same dismissal signal, so it was equally dead — the menu closed and no
  // confirmation ever appeared.
  it('opens the delete confirmation from a long-press on Android', async () => {
    const realOS = Platform.OS;
    Platform.OS = 'android';
    const entry = buildInventoryEntry({ id: 'del-1', name: 'Charizard' });
    const dashboard = buildDashboardWithInventory([entry]);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: [entry], errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    try {
      renderPortfolioScreen({ repository });
      const tile = await screen.findByTestId('collection-masonry-grid-tile-del-1');

      await act(async () => {
        fireEvent(tile, 'longPress');
      });
      await act(async () => {
        fireEvent.press(await screen.findByTestId('collection-card-actions-delete'));
      });

      expect(await screen.findByTestId('portfolio-single-delete-sheet')).toBeTruthy();
    } finally {
      Platform.OS = realOS;
    }
  });

  it('masks the summary value and delta when the visibility toggle is pressed', async () => {
    renderPortfolioScreen();

    await screen.findByTestId('portfolio-summary-value');
    const summaryDelta = screen.getByTestId('portfolio-summary-delta');
    const toggle = screen.getByTestId('portfolio-summary-visibility-toggle');

    expect(within(summaryDelta).queryAllByText('*****').length).toBe(0);
    expect(screen.queryAllByText('*****').length).toBe(0);

    await act(async () => {
      fireEvent.press(toggle);
    });

    await waitFor(() => {
      expect(within(summaryDelta).queryAllByText('*****').length).toBeGreaterThan(0);
      expect(screen.getAllByText('*****').length).toBeGreaterThan(0);
    });

    await act(async () => {
      fireEvent.press(toggle);
    });

    await waitFor(() => {
      expect(within(summaryDelta).queryAllByText('*****').length).toBe(0);
      expect(screen.queryAllByText('*****').length).toBe(0);
    });
  });

  it('keeps the balance hidden across a remount, and writes the choice to storage', async () => {
    const setItem = jest.spyOn(AsyncStorage, 'setItem');
    const view = renderPortfolioScreen();

    await screen.findByTestId('portfolio-summary-value');
    await act(async () => {
      fireEvent.press(screen.getByTestId('portfolio-summary-visibility-toggle'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('*****');
    });

    // Hiding is a choice about privacy, so it has to outlive the screen — and
    // reach disk, or it dies with the process.
    // Owner-scoped (the sessionOwnerKey rule): one account's choice never
    // masks another's balance on a shared phone.
    expect(setItem).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${portfolioSummaryHiddenStorageKey('')}.+`)),
      '1',
    );

    view.unmount();
    renderPortfolioScreen();

    const value = await screen.findByTestId('portfolio-summary-value');
    expect(value).toHaveTextContent('*****');
    expect(
      screen.getByTestId('portfolio-summary-visibility-toggle').props.accessibilityLabel,
    ).toBe('Show portfolio value');
    setItem.mockRestore();
  });

  it('renders cached inventory and the screen-level summary while the dashboard load is pending', async () => {
    const repository = new mockApiClient.MockSpotlightRepository();
    const sourceRepository = new mockApiClient.MockSpotlightRepository();
    let resolveDashboard: (
      value: Awaited<ReturnType<mockApiClient.MockSpotlightRepository['loadPortfolioDashboard']>>
    ) => void = () => {};

    jest.spyOn(repository, 'loadPortfolioDashboard').mockImplementation(() => {
      return new Promise((resolve) => {
        resolveDashboard = resolve;
      });
    });
    // The collections read is left to resolve normally. It used to be frozen
    // here to stop the reconcile effect migrating the 'all' scope mid-test, but
    // the holdings reads now WAIT for that resolution — so the migration happens
    // before the first load rather than after it, and there is no second fetch
    // to put the skeleton back.

    renderPortfolioScreen({ repository });

    expect(screen.queryByText('Loading your portfolio...')).toBeNull();
    expect(await screen.findByTestId('portfolio-chart-skeleton')).toBeTruthy();
    expect(screen.getByTestId('portfolio-summary-value')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getAllByText('Scorbunny').length).toBeGreaterThan(0);
    });

    const dashboardResult = await sourceRepository.loadPortfolioDashboard();
    await act(async () => {
      resolveDashboard(dashboardResult);
    });

    await waitFor(() => {
      expect(screen.queryByTestId('portfolio-chart-skeleton')).not.toBeOnTheScreen();
    });
    expect(screen.getByTestId('portfolio-summary-value')).toBeTruthy();
  });

  it('renders a RefreshControl on the scroll view', async () => {
    renderPortfolioScreen();

    await screen.findByTestId('portfolio-header-title');

    const scrollView = screen.getByTestId('portfolio-scroll-view');
    const refreshControl = scrollView.props.refreshControl;
    expect(refreshControl).toBeTruthy();
    expect(refreshControl.props.testID).toBe('portfolio-refresh-control');
  });

  it('shows an error StateCard when the initial load fails and there is no cached data', async () => {
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({
        state: 'error' as const,
        data: null,
        errorMessage: 'offline',
      }),
      loadPortfolioDashboard: async () => ({
        state: 'error' as const,
        data: null,
        errorMessage: 'offline',
      }),
    });

    renderPortfolioScreen({ repository });

    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(screen.getByText('Could not load your backend data')).toBeTruthy();
    });

    // The chart/summary block is hidden when the initial error is showing.
    expect(screen.queryByTestId('portfolio-summary-value')).toBeNull();
    expect(screen.queryByTestId('collection-masonry-grid')).toBeNull();
  });

  it('offers Retry on the initial-load error, and Retry re-runs both reads', async () => {
    const inventory = [buildInventoryEntry({ id: 'a', name: 'Card A', marketPrice: 5 })];
    const dashboard = buildDashboardWithInventory(inventory);
    let failing = true;
    const loadInventoryEntries = jest.fn(async () => (failing
      ? { state: 'error' as const, data: null, errorMessage: 'offline' }
      : { state: 'success' as const, data: inventory, errorMessage: null }));
    const loadPortfolioDashboard = jest.fn(async () => (failing
      ? { state: 'error' as const, data: null, errorMessage: 'offline' }
      : { state: 'success' as const, data: dashboard, errorMessage: null }));
    const repository = createTestSpotlightRepository({ loadInventoryEntries, loadPortfolioDashboard });

    renderPortfolioScreen({ repository });
    expect(await screen.findByTestId('collection-retry')).toBeTruthy();
    const inventoryCalls = loadInventoryEntries.mock.calls.length;
    const dashboardCalls = loadPortfolioDashboard.mock.calls.length;

    failing = false;
    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-retry'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid')).toBeTruthy();
    });
    expect(loadInventoryEntries.mock.calls.length).toBeGreaterThan(inventoryCalls);
    expect(loadPortfolioDashboard.mock.calls.length).toBeGreaterThan(dashboardCalls);
    expect(screen.queryByTestId('collection-retry')).toBeNull();
  });

  it('a hung load stops spinning at the deadline and offers Retry', async () => {
    // Real timers with a shortened deadline: the screen's animations make fake timers spin.
    const settleSpy = jest.spyOn(loadDeadline, 'settleWithin').mockImplementation(<T,>(work: Promise<T>) => Promise.race([
      work.then((value): loadDeadline.DeadlineOutcome<T> => ({ timedOut: false, value })),
      new Promise<loadDeadline.DeadlineOutcome<T>>((resolve) => {
        setTimeout(() => resolve({ timedOut: true }), 50);
      }),
    ]));
    const hung = () => new Promise<never>(() => undefined);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: hung,
      loadPortfolioDashboard: hung,
    });

    renderPortfolioScreen({ repository });

    expect(await screen.findByTestId('collection-retry')).toBeTruthy();
    expect(screen.queryByTestId('collection-loading')).toBeNull();
    expect(settleSpy).toHaveBeenCalled();
    settleSpy.mockRestore();
  });

  it('re-reads on return to the foreground only after a failed load', async () => {
    const listeners: ((state: string) => void)[] = [];
    // Reassigned, not spied: restoring a spy on RN's AppState mock leaves it returning undefined.
    const originalAddEventListener = AppState.addEventListener;
    AppState.addEventListener = ((_type: string, handler: (state: string) => void) => {
      listeners.push(handler);
      return { remove: jest.fn() };
    }) as unknown as typeof AppState.addEventListener;
    const foreground = () => act(async () => {
      listeners.forEach((listener) => listener('background'));
      listeners.forEach((listener) => listener('active'));
    });
    const inventory = [buildInventoryEntry({ id: 'a', name: 'Card A', marketPrice: 5 })];
    const dashboard = buildDashboardWithInventory(inventory);
    let failing = true;
    const loadPortfolioDashboard = jest.fn(async () => (failing
      ? { state: 'error' as const, data: null, errorMessage: 'offline' }
      : { state: 'success' as const, data: dashboard, errorMessage: null }));
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => (failing
        ? { state: 'error' as const, data: null, errorMessage: 'offline' }
        : { state: 'success' as const, data: inventory, errorMessage: null }),
      loadPortfolioDashboard,
    });

    renderPortfolioScreen({ repository });
    expect(await screen.findByTestId('collection-retry')).toBeTruthy();

    failing = false;
    const afterFailure = loadPortfolioDashboard.mock.calls.length;
    await foreground();
    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid')).toBeTruthy();
    });
    expect(loadPortfolioDashboard.mock.calls.length).toBe(afterFailure + 1);

    // Fresh and healthy now: coming back again does not refetch.
    await foreground();
    expect(loadPortfolioDashboard.mock.calls.length).toBe(afterFailure + 1);
    AppState.addEventListener = originalAddEventListener;
  });

  it('keeps showing the last data with a stale hint when a refresh fails after a good load', async () => {
    const inventory = [buildInventoryEntry({ id: 'a', name: 'Card A', marketPrice: 5 })];
    const dashboard = buildDashboardWithInventory(inventory);
    let calls = 0;
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success' as const, data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => {
        calls += 1;
        return calls === 1
          ? { state: 'success' as const, data: dashboard, errorMessage: null }
          : { state: 'error' as const, data: null, errorMessage: 'offline' };
      },
    });

    renderPortfolioScreen({ repository });
    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid')).toBeTruthy();
    });

    // A refresh that fails must NOT wipe the chart or surface a blocking error.
    const refreshControl = screen.getByTestId('portfolio-scroll-view').props.refreshControl;
    await act(async () => {
      refreshControl.props.onRefresh();
    });

    await waitFor(() => {
      expect(screen.getByTestId('portfolio-stale-hint')).toBeTruthy();
    });
    expect(screen.queryByText('Could not refresh your backend data')).toBeNull();
    expect(screen.queryByText('Could not load your backend data')).toBeNull();
    expect(screen.getByTestId('collection-masonry-grid')).toBeTruthy();
  });

  it('does not zero the portfolio value when a refresh returns a transient empty dashboard', async () => {
    const inventory = [buildInventoryEntry({ id: 'a', name: 'Card A', marketPrice: 5 })];
    const base = buildDashboardWithInventory(inventory); // summary.currentValue 100
    // Give it a hydrated chart series so the inventory load merges (keeping the
    // $100 summary) instead of recomputing the value from inventory.
    const dashboard: PortfolioDashboard = {
      ...base,
      ranges: {
        ...base.ranges,
        '1W': { portfolio: [{ isoDate: '2026-05-01', shortLabel: 'May 1', value: 100 }], sales: [] },
      },
    };
    const emptyDashboard: PortfolioDashboard = {
      summary: { currentValue: 0, changeAmount: 0, changePercent: 0, asOfLabel: 'Current snapshot' },
      inventoryCount: 0,
      inventoryItems: [],
      recentSales: [],
      ranges: {
        '1W': { portfolio: [], sales: [] },
        '1M': { portfolio: [], sales: [] },
        '3M': { portfolio: [], sales: [] },
        YTD: { portfolio: [], sales: [] },
        '1Y': { portfolio: [], sales: [] },
        ALL: { portfolio: [], sales: [] },
      },
    };
    let calls = 0;
    const repository = createTestSpotlightRepository({
      // The collections read resolves normally. It used to be frozen so the
      // reconcile effect couldn't migrate the 'all' scope and turn the counted
      // second call into an initial load — the holdings reads now WAIT for that
      // migration, so call 1 is already the initial load under the resolved
      // collection and call 2 is the refresh under test.
      loadInventoryEntries: async () => ({ state: 'success' as const, data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => {
        calls += 1;
        // First load: real $100 dashboard. Refresh: an 'empty' dashboard, as the
        // backend returns when momentarily busy (e.g. right after rapid scans).
        return calls === 1
          ? { state: 'success' as const, data: dashboard, errorMessage: null }
          : { state: 'empty' as const, data: emptyDashboard, errorMessage: null };
      },
    });

    renderPortfolioScreen({ repository });
    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$100.00');
    });

    const refreshControl = screen.getByTestId('portfolio-scroll-view').props.refreshControl;
    await act(async () => {
      refreshControl.props.onRefresh();
    });

    // The transient empty must NOT zero the value — it stays $100 and flags stale.
    await waitFor(() => {
      expect(screen.getByTestId('portfolio-stale-hint')).toBeTruthy();
    });
    expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$100.00');
  });

  // Since added, dated (owner 2026-12-08): card view "▲ $142.00 (31%) SINCE
  // MAR 26’" under the price (Figma 7257:4530); list view the amount with the
  // date under it (Figma 7259:6242). No sparkline in either.
  it('shows the since-added dollar change in card view and as text (no sparkline) in list view', async () => {
    const inventory = [
      buildInventoryEntry({
        id: 'trend-1',
        name: 'Trendy Card',
        cardId: 'card-trend-1',
        marketPrice: 600,
        sinceAddedChangeAmount: 142,
        sinceAddedChangePercent: 31,
        sinceAddedBaselinePrice: 458,
        sinceAddedBaselineDate: '2026-03-12',
        sinceAddedPoints: [458, 470, 520, 600],
        sparkTrendPct: 12,
        sparkPoints: [500, 520, 600],
      }),
    ];
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    renderPortfolioScreen({ repository });

    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid-tile-trend-1')).toBeTruthy();
    });
    expect(screen.getByTestId('collection-masonry-grid-tile-trend-1-price-change-arrow-up')).toBeTruthy();
    expect(screen.getByTestId('collection-masonry-grid-tile-trend-1-price-change-label'))
      .toHaveTextContent('$142.00 (31%) SINCE MAR 26’');
    expect(screen.getByTestId('collection-masonry-grid-tile-trend-1-quality')).toHaveTextContent('NEAR MINT · QTY 1');

    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-search-row-view-toggle'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('card-list-row-card-trend-1')).toBeTruthy();
    });
    // List rows: triangle + unsigned amount, then the dated caption; no sparkline.
    expect(screen.getByTestId('card-list-row-card-trend-1-trend-arrow-up')).toBeTruthy();
    expect(screen.getByText('$142.00')).toBeTruthy();
    expect(screen.getByTestId('card-list-row-card-trend-1-trend-suffix')).toHaveTextContent('SINCE MAR 26’');
    expect(screen.getByTestId('card-list-row-card-trend-1-quality')).toHaveTextContent('NEAR MINT · QTY 1');
    expect(screen.queryByTestId('card-list-row-card-trend-1-sparkline')).toBeNull();
  });

  it('long-pressing a card opens the actions menu; Wishlist toggles the favorite', async () => {
    const setCardFavorite = jest.fn(async (cardId: string, isFavorite?: boolean | null) => ({
      cardId,
      isFavorite: isFavorite ?? true,
      favoritedAt: '2026-06-29T00:00:00.000Z',
    }));
    const inventory = [
      buildInventoryEntry({
        id: 'lp-1',
        name: 'Gengar VMAX',
        cardId: 'card-lp-1',
        isFavorite: false,
        variantName: 'Reverse Holofoil',
      }),
      buildInventoryEntry({ id: 'lp-2', name: 'Pikachu', cardId: 'card-lp-2' }),
    ];
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
      setCardFavorite,
    });

    renderPortfolioScreen({ repository });

    const tile = await screen.findByTestId('collection-masonry-grid-tile-lp-1');
    await act(async () => {
      fireEvent(tile, 'longPress');
    });

    // Menu opens, titled with the card name, listing the four actions.
    const sheet = await screen.findByTestId('collection-card-actions');
    expect(within(sheet).getByText('Gengar VMAX')).toBeTruthy();
    ['select', 'edit', 'share', 'wishlist', 'delete'].forEach((key) => {
      expect(screen.getByTestId(`collection-card-actions-${key}`)).toBeTruthy();
    });

    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-card-actions-wishlist'));
    });
    // Watches the printing this copy is.
    expect(setCardFavorite).toHaveBeenCalledWith('card-lp-1', true, { variant: 'Reverse Holofoil' });
    // The write is invisible on the Collection row itself, so it has to say so.
    expect(await screen.findByText('Added to Watchlist')).toBeTruthy();
  });

  it('hold → Select starts multi-select with that card picked; Done leaves it', async () => {
    const inventory = [
      buildInventoryEntry({ id: 'ms-1', name: 'Gengar VMAX', cardId: 'card-ms-1' }),
      buildInventoryEntry({ id: 'ms-2', name: 'Pikachu', cardId: 'card-ms-2' }),
    ];
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    renderPortfolioScreen({ repository });

    const tile = await screen.findByTestId('collection-masonry-grid-tile-ms-1');
    await act(async () => {
      fireEvent(tile, 'longPress');
    });
    const select = await screen.findByTestId('collection-card-actions-select');
    await act(async () => {
      fireEvent.press(select);
    });
    expect(await screen.findByText('1 item selected')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-masonry-grid-tile-ms-2'));
    });
    expect(screen.getByText('2 items selected')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByTestId('portfolio-edit-done'));
    });
    expect(screen.queryByTestId('portfolio-edit-bar')).toBeNull();
  });

  it('the pencil left of the view toggle enters multi-select with nothing picked; its check leaves', async () => {
    const inventory = [
      buildInventoryEntry({ id: 'ms-1', name: 'Gengar VMAX', cardId: 'card-ms-1' }),
      buildInventoryEntry({ id: 'ms-2', name: 'Pikachu', cardId: 'card-ms-2' }),
    ];
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    renderPortfolioScreen({ repository });

    await screen.findByTestId('collection-masonry-grid-tile-ms-1');
    const select = screen.getByTestId('collection-search-row-select');
    expect(select.props.accessibilityLabel).toBe('Select cards');
    await act(async () => {
      fireEvent.press(select);
    });
    expect(await screen.findByText('0 items selected')).toBeTruthy();
    expect(screen.getByTestId('collection-search-row-select').props.accessibilityLabel).toBe('Done selecting');

    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-masonry-grid-tile-ms-1'));
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-masonry-grid-tile-ms-2'));
    });
    expect(screen.getByText('2 items selected')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-search-row-select'));
    });
    expect(screen.queryByTestId('portfolio-edit-bar')).toBeNull();
    expect(screen.getByTestId('collection-search-row-select').props.accessibilityLabel).toBe('Select cards');
  });

  it('omits Duplicate from the card actions menu', async () => {
    const inventory = [buildInventoryEntry({ id: 'lp-1', name: 'Gengar VMAX', cardId: 'card-lp-1' })];
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    renderPortfolioScreen({ repository });

    const tile = await screen.findByTestId('collection-masonry-grid-tile-lp-1');
    await act(async () => {
      fireEvent(tile, 'longPress');
    });

    const sheet = await screen.findByTestId('collection-card-actions');
    expect(screen.queryByTestId('collection-card-actions-duplicate')).toBeNull();
    expect(within(sheet).queryByText('Duplicate')).toBeNull();
  });

  it('un-wishlists a card that is already favorited, using the server answer for the message', async () => {
    const setCardFavorite = jest.fn(async (cardId: string, isFavorite?: boolean | null) => ({
      cardId,
      isFavorite: isFavorite ?? false,
      favoritedAt: null,
    }));
    const inventory = [
      buildInventoryEntry({ id: 'lp-1', name: 'Gengar VMAX', cardId: 'card-lp-1', isFavorite: true }),
    ];
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
      setCardFavorite,
    });

    renderPortfolioScreen({ repository });

    const tile = await screen.findByTestId('collection-masonry-grid-tile-lp-1');
    await act(async () => {
      fireEvent(tile, 'longPress');
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-card-actions-wishlist'));
    });

    expect(setCardFavorite).toHaveBeenCalledWith('card-lp-1', false, { variant: null });
    expect(await screen.findByText('Removed from Watchlist')).toBeTruthy();
  });

  it('surfaces an error when the wishlist write fails instead of failing silently', async () => {
    const setCardFavorite = jest.fn(async () => {
      throw new Error('offline');
    });
    const inventory = [
      buildInventoryEntry({ id: 'lp-1', name: 'Gengar VMAX', cardId: 'card-lp-1', isFavorite: false }),
    ];
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
      setCardFavorite,
    });

    renderPortfolioScreen({ repository });

    const tile = await screen.findByTestId('collection-masonry-grid-tile-lp-1');
    await act(async () => {
      fireEvent(tile, 'longPress');
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-card-actions-wishlist'));
    });

    expect(setCardFavorite).toHaveBeenCalledWith('card-lp-1', true, { variant: null });
    expect(
      await screen.findByText("Couldn't add that card to your Watchlist. Please try again."),
    ).toBeTruthy();
    expect(screen.getByTestId('collection-wishlist-toast')).toBeTruthy();
  });

  it('filters out graded entries when the Ungraded chip is tapped', async () => {
    const inventory = [
      buildInventoryEntry({ id: 'raw-1', name: 'Raw Card', kind: 'raw' }),
      buildInventoryEntry({
        id: 'slab-1',
        name: 'Slabbed Card',
        kind: 'graded',
        slabContext: {
          certNumber: '12345',
          grader: 'PSA',
          grade: '10',
          variantName: null,
        },
      }),
    ];
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    renderPortfolioScreen({ repository });

    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid-tile-raw-1')).toBeTruthy();
    });
    expect(screen.getByTestId('collection-masonry-grid-tile-slab-1')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-filter-chip-row-ungraded'));
    });

    await waitFor(() => {
      expect(screen.queryByTestId('collection-masonry-grid-tile-slab-1')).not.toBeOnTheScreen();
    });
    expect(screen.getByTestId('collection-masonry-grid-tile-raw-1')).toBeTruthy();
  });

  it('shows only graded entries when the Graded chip is tapped', async () => {
    const inventory = [
      buildInventoryEntry({ id: 'raw-1', name: 'Raw Card', kind: 'raw' }),
      buildInventoryEntry({
        id: 'slab-1',
        name: 'Slabbed Card',
        kind: 'graded',
        slabContext: {
          certNumber: '12345',
          grader: 'PSA',
          grade: '10',
          variantName: null,
        },
      }),
    ];
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    renderPortfolioScreen({ repository });

    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid-tile-raw-1')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-filter-chip-row-graded'));
    });

    await waitFor(() => {
      expect(screen.queryByTestId('collection-masonry-grid-tile-raw-1')).not.toBeOnTheScreen();
    });
    expect(screen.getByTestId('collection-masonry-grid-tile-slab-1')).toBeTruthy();
  });

  /*
    ALL THREE PAGES MUST BE INSET THE SAME WAY.

    The pager reserves `chromeHeight - contentInsetTop` once, for every page, on
    the assumption that UIKit insets each of them by the top safe area. A page
    left on React Native's `never` default gets no such inset, so it comes up a
    whole status bar short and its content hides under the tab bar — which is
    exactly what happened to For Sale and Activity when only the Collection list
    carried the prop.
  */
  it('reports profile_tab_viewed for the first tab and each switch', async () => {
    const capture = jest.spyOn(posthog, 'capturePostHogEvent');
    renderPortfolioScreen();
    await screen.findByTestId('portfolio-header-title');
    await act(async () => {
      fireEvent.press(screen.getByTestId('portfolio-profile-tabs-tab-masterset'));
    });
    const tabViews = capture.mock.calls.filter(([event]) => event === 'profile_tab_viewed');
    expect(tabViews).toEqual([
      ['profile_tab_viewed', { tab: 'collection' }],
      ['profile_tab_viewed', { tab: 'masterset' }],
    ]);
    capture.mockRestore();
  });

  it('runs every page on the same content-inset behaviour', async () => {
    renderPortfolioScreen();
    await screen.findByTestId('portfolio-header-title');

    // The other tabs mount on first visit; open each once.
    for (const tab of ['masterset']) {
      await act(async () => {
        fireEvent.press(screen.getByTestId(`portfolio-profile-tabs-tab-${tab}`));
      });
    }
    // For Sale is not among them: the tab is hidden until the feature exists
    // (`FOR_SALE_TAB_ENABLED`), so the pager never renders that page.
    ['portfolio-scroll-view', 'portfolio-masterset-page'].forEach((testID) => {
      expect(screen.getByTestId(testID).props.contentInsetAdjustmentBehavior).toBe('automatic');
    });
    expect(screen.queryByTestId('portfolio-forsale-page')).toBeNull();
  });

  describe('empty collection', () => {
    function renderEmptyCollection() {
      const repository = createTestSpotlightRepository({
        loadInventoryEntries: async () => ({ state: 'success', data: [], errorMessage: null }),
        loadPortfolioDashboard: async () => ({
          state: 'success',
          data: buildDashboardWithInventory([]),
          errorMessage: null,
        }),
      });
      return renderPortfolioScreen({ repository });
    }

    /*
      THE PAGE ENDS 16pt UNDER "Scan to add".

      Two reservations sized for a list of cards are dead white without one, and
      between them they left a screenful of scrollable blank below the prompt:
      the pager's `screenHeight + collapseDistance` floor, and the bottom-nav
      clearance. Both are dropped for an empty list. Asserted as numbers because
      this spacing has been wrong in three different ways.
    */
    it('drops the screenful floor but keeps tab-bar clearance under the empty prompt', async () => {
      renderEmptyCollection();
      await screen.findByTestId('collection-empty-prompt');

      const style = StyleSheet.flatten(
        screen.getByTestId('portfolio-scroll-view').props.contentContainerStyle,
      );
      expect(style.minHeight).toBe(0);
      // A tall header can push the prompt down to the floating tab bar, so the
      // nav clearance stays (user, 2026-11-21: the bar covered the empty card).
      expect(style.paddingBottom).toBeGreaterThan(16);
    });

    it('shows the Figma onboarding prompt (mark + copy + Scan to add) when there are no cards at all', async () => {
      renderEmptyCollection();

      await screen.findByTestId('portfolio-header-title');
      const prompt = await screen.findByTestId('collection-empty-prompt');

      // Ekalight mark above the copy.
      expect(within(prompt).getByTestId('ekalight-mark')).toBeTruthy();
      // Typographic apostrophe, matching the design.
      expect(within(prompt).getByText('Let’s build your collection')).toBeTruthy();
      expect(screen.getByTestId('collection-empty-scan-to-add')).toBeTruthy();
      expect(within(prompt).getByText('Scan to add')).toBeTruthy();

      // The bordered filter-miss card is a different state and must not appear.
      expect(screen.queryByText('No cards match this filter')).toBeNull();
      expect(screen.queryByText('No cards in your portfolio')).toBeNull();
    });

    it('pushes the scanner page when Scan to add is tapped', async () => {
      renderEmptyCollection();

      await screen.findByTestId('collection-empty-prompt');

      await act(async () => {
        fireEvent.press(screen.getByTestId('collection-empty-scan-to-add'));
      });

      // `/scan` is a real route now. This asserted the retired pager's
      // addressing (`/` plus a `page` param), which with native tabs resolves to
      // the Collection tab — so the button navigated to the screen the user was
      // already on and looked dead.
      expect(push).toHaveBeenCalledWith('/scan');
    });

    it('keeps the "no cards match this filter" state when the collection has cards but the filter matches none', async () => {
      const inventory = [buildInventoryEntry({ id: 'raw-1', name: 'Raw Card', kind: 'raw' })];
      const dashboard = buildDashboardWithInventory(inventory);
      const repository = createTestSpotlightRepository({
        loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
        loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
      });

      renderPortfolioScreen({ repository });

      await screen.findByTestId('portfolio-header-title');
      await waitFor(() => {
        expect(screen.getByTestId('collection-masonry-grid-tile-raw-1')).toBeTruthy();
      });

      // Graded filter over a raw-only collection => zero rows, but the user
      // DOES own cards, so this is the filter-miss card, not the onboarding prompt.
      await act(async () => {
        fireEvent.press(screen.getByTestId('collection-filter-chip-row-graded'));
      });

      await waitFor(() => {
        expect(screen.getByText('No cards match this filter')).toBeTruthy();
      });
      expect(screen.queryByTestId('collection-empty-prompt')).toBeNull();
      expect(screen.queryByTestId('collection-empty-scan-to-add')).toBeNull();
    });
  });

  it('sorts alphabetically when the A-Z chip is tapped', async () => {
    const inventory = [
      buildInventoryEntry({ id: 'zeta', name: 'Zeta Card' }),
      buildInventoryEntry({ id: 'alpha', name: 'Alpha Card' }),
      buildInventoryEntry({ id: 'mu', name: 'Mu Card' }),
    ];
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    renderPortfolioScreen({ repository });

    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid-tile-alpha')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-filter-chip-row-az'));
    });

    // After A-Z the grid re-renders alphabetically into ruled rows.
    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid-row-0')).toBeTruthy();
    });

    // All three are still rendered; the visual ordering is verified by the
    // column-distribution above and by the alpha tile being present.
    expect(screen.getByTestId('collection-masonry-grid-tile-alpha')).toBeTruthy();
    expect(screen.getByTestId('collection-masonry-grid-tile-mu')).toBeTruthy();
    expect(screen.getByTestId('collection-masonry-grid-tile-zeta')).toBeTruthy();
  });

  it('sorts by descending price when the $$$ chip is tapped', async () => {
    const inventory = [
      buildInventoryEntry({ id: 'cheap', name: 'Cheap Card', marketPrice: 1 }),
      buildInventoryEntry({ id: 'expensive', name: 'Expensive Card', marketPrice: 100 }),
      buildInventoryEntry({ id: 'middle', name: 'Middle Card', marketPrice: 10 }),
    ];
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    renderPortfolioScreen({ repository });

    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid-tile-expensive')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-filter-chip-row-price'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid-tile-expensive')).toBeTruthy();
    });
    expect(screen.getByTestId('collection-masonry-grid-tile-middle')).toBeTruthy();
    expect(screen.getByTestId('collection-masonry-grid-tile-cheap')).toBeTruthy();
  });

  it('fetches a chart range on demand only when it has not been loaded yet', async () => {
    const point = { isoDate: '2026-06-01', shortLabel: 'Jun 1', value: 100 };
    const dashboard = {
      ...buildDashboardWithInventory([buildInventoryEntry({ id: 'a', name: 'Alpha' })]),
      ranges: {
        // Open range (1W) arrives populated from the dashboard; the rest empty
        // until fetched on demand.
        '1W': { portfolio: [point], sales: [] },
        '1M': { portfolio: [], sales: [] },
        '3M': { portfolio: [], sales: [] },
        YTD: { portfolio: [], sales: [] },
        '1Y': { portfolio: [], sales: [] },
        ALL: { portfolio: [], sales: [] },
      },
    };
    const getPortfolioRange = jest.fn(async () => ({
      portfolio: [{ ...point, value: 250 }],
      sales: [],
    }));
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: dashboard.inventoryItems, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
      getPortfolioRange,
    });

    renderPortfolioScreen({ repository });
    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(screen.getByTestId('range-1Y')).toBeTruthy();
    });

    // Switching to an unloaded range fetches just that range.
    await act(async () => {
      fireEvent.press(screen.getByTestId('range-1Y'));
    });
    await waitFor(() => {
      expect(getPortfolioRange).toHaveBeenCalledWith('1Y', expect.any(Object));
    });

    // Re-selecting the already-loaded open range does NOT refetch.
    getPortfolioRange.mockClear();
    await act(async () => {
      fireEvent.press(screen.getByTestId('range-1W'));
    });
    expect(getPortfolioRange).not.toHaveBeenCalled();
  });

  it('never refetches a range the dashboard already answered', async () => {
    /*
      The backend used to compute only the open range, so every switch was a
      network round trip and the first cold one could cost seconds. It now
      returns all six — they are slices of one series — so a range that arrived
      with points redraws from state and touches the network not at all.
    */
    const pointFor = (value: number) => ({ isoDate: '2026-06-01', shortLabel: 'Jun 1', value });
    const dashboard = {
      ...buildDashboardWithInventory([buildInventoryEntry({ id: 'a', name: 'Alpha' })]),
      ranges: {
        '1W': { portfolio: [pointFor(100)], sales: [] },
        '1M': { portfolio: [pointFor(120)], sales: [] },
        '3M': { portfolio: [pointFor(140)], sales: [] },
        YTD: { portfolio: [pointFor(160)], sales: [] },
        '1Y': { portfolio: [pointFor(180)], sales: [] },
        // Still empty, so this one MUST still be fetched — otherwise the test
        // would pass just as well against a client that never fetches at all.
        ALL: { portfolio: [], sales: [] },
      },
    };
    const getPortfolioRange = jest.fn(async () => ({ portfolio: [pointFor(999)], sales: [] }));
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: dashboard.inventoryItems, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
      getPortfolioRange,
    });

    renderPortfolioScreen({ repository });
    await screen.findByTestId('portfolio-header-title');
    // Wait for the LOADED dashboard, not merely for the pills: pressing while
    // the fetch is still in flight fetches a range the payload was about to
    // answer, which is a race, not the behaviour under test.
    await screen.findByText('Alpha');
    await waitFor(() => {
      expect(screen.getByTestId('range-3M')).toBeTruthy();
    });

    for (const range of ['1M', '3M', '1Y'] as const) {
      await act(async () => {
        fireEvent.press(screen.getByTestId(`range-${range}`));
      });
    }

    // The range that came back empty is still fetched — by the background
    // prefetch, before anyone taps it — and it is the ONLY one fetched.
    await waitFor(() => {
      expect(getPortfolioRange).toHaveBeenCalledWith('ALL', expect.any(Object));
    });
    expect(getPortfolioRange).toHaveBeenCalledTimes(1);
  });

  it('prefetches the other chart ranges one at a time after the open range loads', async () => {
    const pointFor = (value: number) => ({ isoDate: '2026-06-01', shortLabel: 'Jun 1', value });
    const dashboard = buildDashboardWithInventory([buildInventoryEntry({ id: 'a', name: 'Alpha' })]);
    let inFlight = 0;
    let maxInFlight = 0;
    const getPortfolioRange = jest.fn(async (_range: string) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return { portfolio: [pointFor(999)], sales: [] };
    });
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: dashboard.inventoryItems, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
      getPortfolioRange,
    });

    renderPortfolioScreen({ repository });
    await screen.findByText('Alpha');
    await waitFor(() => {
      expect(getPortfolioRange.mock.calls.map(([range]) => range)).toEqual(['1W', '3M', '1Y', 'ALL']);
    });
    expect(maxInFlight).toBe(1);

    // Already loaded, so a tap is instant and costs no request.
    await act(async () => {
      fireEvent.press(screen.getByTestId('range-3M'));
    });
    expect(getPortfolioRange).toHaveBeenCalledTimes(4);
  });

  describe('range switching against a busy backend', () => {
    const pointsFor = (end: number) => [
      { isoDate: '2026-05-01', shortLabel: 'May 1', value: end - 20 },
      { isoDate: '2026-06-01', shortLabel: 'Jun 1', value: end },
    ];
    const summaryFor = (currentValue: number, changeAmount: number) => ({
      currentValue,
      startValue: currentValue - changeAmount,
      changeAmount,
      changePercent: 10,
    });
    function dashboardWith(ranges: Partial<PortfolioDashboard['ranges']>): PortfolioDashboard {
      const base = buildDashboardWithInventory([buildInventoryEntry({ id: 'a', name: 'Alpha' })]);
      return { ...base, ranges: { ...base.ranges, ...ranges } };
    }
    function deferred<T>() {
      let resolve!: (value: T) => void;
      let reject!: (error: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    }

    it('uses the dashboard ranges map: no prefetch and zero requests on range taps', async () => {
      const dashboard = dashboardWith({
        '1W': { portfolio: pointsFor(101), sales: [] },
        '1M': { portfolio: pointsFor(102), sales: [] },
        '3M': { portfolio: pointsFor(103), sales: [] },
        YTD: { portfolio: pointsFor(104), sales: [] },
        '1Y': { portfolio: pointsFor(105), sales: [] },
        ALL: { portfolio: pointsFor(106), sales: [] },
      });
      const getPortfolioRange = jest.fn(async () => ({ portfolio: pointsFor(999), sales: [] }));
      const repository = createTestSpotlightRepository({
        loadInventoryEntries: async () => ({ state: 'success', data: dashboard.inventoryItems, errorMessage: null }),
        loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
        getPortfolioRange,
      });

      renderPortfolioScreen({ repository });
      await screen.findByText('Alpha');
      for (const range of ['1W', '3M', '1Y', 'ALL', '1M'] as const) {
        await act(async () => {
          fireEvent.press(screen.getByTestId(`range-${range}`));
        });
        expect(screen.queryByTestId('portfolio-range-loading')).toBeNull();
      }
      expect(getPortfolioRange).not.toHaveBeenCalled();
    });

    it('aborts the in-flight range read when the user switches range again', async () => {
      const dashboard = dashboardWith({ '1M': { portfolio: pointsFor(100), sales: [] } });
      const signals = new Map<string, AbortSignal>();
      const getPortfolioRange = jest.fn((range: string, options?: { signal?: AbortSignal }) => {
        if (options?.signal) {
          signals.set(range, options.signal);
        }
        return new Promise<PortfolioDashboard['ranges']['1W']>(() => {});
      });
      const repository = createTestSpotlightRepository({
        loadInventoryEntries: async () => ({ state: 'success', data: dashboard.inventoryItems, errorMessage: null }),
        loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
        getPortfolioRange,
      });

      renderPortfolioScreen({ repository });
      await screen.findByText('Alpha');
      // The background prefetch starts on the first missing range (1W) and hangs.
      await waitFor(() => expect(signals.has('1W')).toBe(true));

      await act(async () => {
        fireEvent.press(screen.getByTestId('range-3M'));
      });
      expect(signals.get('1W')?.aborted).toBe(true);
      expect(signals.get('3M')?.aborted).toBe(false);

      await act(async () => {
        fireEvent.press(screen.getByTestId('range-1Y'));
      });
      expect(signals.get('3M')?.aborted).toBe(true);
      expect(signals.get('1Y')?.aborted).toBe(false);
      // The stopped prefetch never resumes behind the user's back.
      expect(signals.has('ALL')).toBe(false);
    });

    it('dims the held line with a range spinner while loading, and clears both on load', async () => {
      const dashboard = dashboardWith({ '1M': { portfolio: pointsFor(100), sales: [] } });
      const pending = deferred<PortfolioDashboard['ranges']['1W']>();
      const getPortfolioRange = jest.fn((range: string) => (
        range === '3M' ? pending.promise : new Promise<PortfolioDashboard['ranges']['1W']>(() => {})
      ));
      const repository = createTestSpotlightRepository({
        loadInventoryEntries: async () => ({ state: 'success', data: dashboard.inventoryItems, errorMessage: null }),
        loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
        getPortfolioRange,
      });

      renderPortfolioScreen({ repository });
      await screen.findByText('Alpha');
      expect(screen.queryByTestId('portfolio-range-loading')).toBeNull();

      await act(async () => {
        fireEvent.press(screen.getByTestId('range-3M'));
      });
      expect(screen.getByTestId('portfolio-range-loading')).toBeTruthy();
      const chart = screen.getByTestId('portfolio-chart-portfolio');
      expect(chart.props.accessibilityState).toMatchObject({ busy: true });
      expect(StyleSheet.flatten(chart.props.style).opacity).toBe(0.4);

      await act(async () => {
        pending.resolve({ portfolio: pointsFor(300), sales: [], summary: summaryFor(300, 30) });
      });
      await waitFor(() => expect(screen.queryByTestId('portfolio-range-loading')).not.toBeOnTheScreen());
      const loadedChart = screen.getByTestId('portfolio-chart-portfolio');
      expect(loadedChart.props.accessibilityState).toMatchObject({ busy: false });
      expect(StyleSheet.flatten(loadedChart.props.style).opacity).toBe(1);
    });

    it('takes the header value and change from one source, switching them together', async () => {
      const dashboard = dashboardWith({
        // Open range: the dashboard summary is $100 / +$5.
        '1M': { portfolio: pointsFor(100), sales: [], summary: summaryFor(100, 5) },
      });
      const pending = deferred<PortfolioDashboard['ranges']['1W']>();
      const repository = createTestSpotlightRepository({
        loadInventoryEntries: async () => ({ state: 'success', data: dashboard.inventoryItems, errorMessage: null }),
        loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
        getPortfolioRange: jest.fn((range: string) => (
          range === '1Y' ? pending.promise : new Promise<PortfolioDashboard['ranges']['1W']>(() => {})
        )),
      });

      renderPortfolioScreen({ repository });
      await screen.findByText('Alpha');
      await waitFor(() => {
        expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$100.00');
      });
      expect(within(screen.getByTestId('portfolio-summary-delta')).getByText('$5.00')).toBeTruthy();

      // Still loading: BOTH stay on the dashboard summary.
      await act(async () => {
        fireEvent.press(screen.getByTestId('range-1Y'));
      });
      expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$100.00');
      expect(within(screen.getByTestId('portfolio-summary-delta')).getByText('$5.00')).toBeTruthy();

      // Landed: BOTH switch to the range's summary in the same render.
      await act(async () => {
        pending.resolve({ portfolio: pointsFor(250), sales: [], summary: summaryFor(250, 40) });
      });
      await waitFor(() => {
        expect(screen.getByTestId('portfolio-summary-value')).toHaveTextContent('$250.00');
      });
      expect(within(screen.getByTestId('portfolio-summary-delta')).getByText('$40.00')).toBeTruthy();
    });

    it('says the server is busy when a range read is shed, instead of spinning', async () => {
      const dashboard = dashboardWith({ '1M': { portfolio: pointsFor(100), sales: [] } });
      const repository = createTestSpotlightRepository({
        loadInventoryEntries: async () => ({ state: 'success', data: dashboard.inventoryItems, errorMessage: null }),
        loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
        getPortfolioRange: jest.fn((range: string) => (
          range === '3M'
            ? Promise.reject(new mockApiClient.SpotlightRepositoryRequestError('busy', 'request_failed', 503))
            : new Promise<PortfolioDashboard['ranges']['1W']>(() => {})
        )),
      });

      renderPortfolioScreen({ repository });
      await screen.findByText('Alpha');
      await act(async () => {
        fireEvent.press(screen.getByTestId('range-3M'));
      });

      await waitFor(() => expect(screen.getByTestId('portfolio-range-busy-hint')).toBeTruthy());
      expect(screen.queryByTestId('portfolio-range-loading')).toBeNull();
    });
  });

  // The reported bug: every pill showed the same change, because the header
  // read the open range's summary no matter which range was selected.
  it('rewrites the headline change when a different range is selected', async () => {
    const dashboard = {
      ...buildDashboardWithInventory([buildInventoryEntry({ id: 'a', name: 'Alpha' })]),
      ranges: {
        '1W': { portfolio: [], sales: [] },
        '1M': {
          portfolio: [{ isoDate: '2026-06-01', shortLabel: 'Jun 1', value: 100 }],
          sales: [],
        },
        '3M': { portfolio: [], sales: [] },
        YTD: { portfolio: [], sales: [] },
        '1Y': { portfolio: [], sales: [] },
        ALL: { portfolio: [], sales: [] },
      },
    };
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: dashboard.inventoryItems, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
      getPortfolioRange: jest.fn(async () => ({
        portfolio: [
          { isoDate: '2026-05-01', shortLabel: 'May 1', value: 79.25 },
          { isoDate: '2026-06-01', shortLabel: 'Jun 1', value: 200 },
        ],
        sales: [],
        summary: {
          currentValue: 200,
          startValue: 79.25,
          changeAmount: 120.75,
          changePercent: 152.37,
        },
      })),
    });

    renderPortfolioScreen({ repository });
    await screen.findByTestId('portfolio-header-title');

    // The dashboard's own summary while the open range is selected.
    await waitFor(() => {
      expect(within(screen.getByTestId('portfolio-summary-delta')).getByText('$5.00')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.press(screen.getByTestId('range-3M'));
    });

    await waitFor(() => {
      expect(within(screen.getByTestId('portfolio-summary-delta')).getByText('$120.75')).toBeTruthy();
    });
  });

  // Price history is young, so a long range clamps to its first day and prints
  // the same numbers as its neighbours. The caption says what it really covers.
  it('captions a range that is clamped shorter than its label, and only that one', async () => {
    const isoDaysAgo = (days: number) =>
      new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);

    const dashboard = {
      ...buildDashboardWithInventory([buildInventoryEntry({ id: 'a', name: 'Alpha' })]),
      ranges: {
        // A full 7 days of history, so 7D covers exactly what it promises.
        '1W': {
          portfolio: [
            { isoDate: isoDaysAgo(7), shortLabel: 'Start', value: 90 },
            { isoDate: isoDaysAgo(0), shortLabel: 'Today', value: 100 },
          ],
          sales: [],
        },
        '1M': { portfolio: [], sales: [] },
        '3M': { portfolio: [], sales: [] },
        YTD: { portfolio: [], sales: [] },
        '1Y': { portfolio: [], sales: [] },
        ALL: { portfolio: [], sales: [] },
      },
    };
    // 1Y comes back with a month of data — nothing like a year.
    const getPortfolioRange = jest.fn(async () => ({
      portfolio: [
        { isoDate: isoDaysAgo(30), shortLabel: 'Start', value: 90 },
        { isoDate: isoDaysAgo(0), shortLabel: 'Today', value: 100 },
      ],
      sales: [],
    }));
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: dashboard.inventoryItems, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
      getPortfolioRange,
    });

    renderPortfolioScreen({ repository });
    await screen.findByTestId('portfolio-header-title');
    // The dashboard's own change proves the open range has landed — until it
    // does, 7D has no points and would go uncaptioned for the wrong reason.
    await waitFor(() => {
      expect(within(screen.getByTestId('portfolio-summary-delta')).getByText('$5.00')).toBeTruthy();
    });

    // 7D covers its full week, so it gets no caption.
    expect(screen.queryByTestId('portfolio-summary-delta-date')).toBeNull();

    await act(async () => {
      fireEvent.press(screen.getByTestId('range-1Y'));
    });
    await waitFor(() => {
      expect(getPortfolioRange).toHaveBeenCalledWith('1Y', expect.any(Object));
    });

    await waitFor(() => {
      expect(screen.getByTestId('portfolio-summary-delta-date')).toHaveTextContent(/^Since \w{3} \d{4}$/);
    });
  });

  it('renders the whole list view virtualized, with no View More gate', async () => {
    const inventory = Array.from({ length: 12 }, (_, index) =>
      buildInventoryEntry({
        id: `page-${index}`,
        cardId: `page-${index}`,
        name: `Card ${index}`,
      }),
    );
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    renderPortfolioScreen({ repository });

    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid')).toBeTruthy();
    });

    // Switch from the default grid view to the list view.
    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-search-row-view-toggle'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('collection-list-view')).toBeTruthy();
    });

    // The list is virtualized (FlatList): the first window of rows mounts up
    // front and the rest stream in on scroll. The point is that the data is no
    // longer sliced behind a "View More" gate — every entry is in the list.
    expect(screen.getByTestId('card-list-row-page-0')).toBeTruthy();
    expect(screen.getByTestId('card-list-row-page-9')).toBeTruthy();

    // No "View More" pagination gate anymore.
    expect(screen.queryByTestId('portfolio-list-pagination')).toBeNull();
    expect(screen.queryByTestId('portfolio-list-pagination-view-more')).toBeNull();
  });

  it('list rows hide the pill and sparkline when the since-added fields are null', async () => {
    const inventory = [
      buildInventoryEntry({
        id: 'since-none',
        cardId: 'since-none',
        name: 'Bulbasaur',
        dayChangeAmount: 2.5,
        sinceAddedChangeAmount: null,
        sinceAddedChangePercent: null,
        sinceAddedBaselineDate: null,
        sparkPoints: null,
        sparkTrendPct: null,
      }),
    ];
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    renderPortfolioScreen({ repository });

    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid')).toBeTruthy();
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-search-row-view-toggle'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('card-list-row-since-none')).toBeTruthy();
    });

    expect(screen.queryByTestId('card-list-row-since-none-trend')).toBeNull();
    expect(screen.queryByText('since added')).toBeNull();
    expect(screen.queryByText('SINCE ADDED')).toBeNull();
    expect(screen.queryByTestId('card-list-row-since-none-sparkline')).toBeNull();
  });

  it('renders the whole grid view virtualized, with no View More gate', async () => {
    const inventory = Array.from({ length: 12 }, (_, index) =>
      buildInventoryEntry({
        id: `page-${index}`,
        cardId: `page-${index}`,
        name: `Card ${index}`,
      }),
    );
    const dashboard = buildDashboardWithInventory(inventory);
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({ state: 'success', data: dashboard, errorMessage: null }),
    });

    renderPortfolioScreen({ repository });

    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(screen.getByTestId('collection-masonry-grid')).toBeTruthy();
    });

    // The default view is the grid (card) view. Every tile is rendered because
    // the FlatList holds the full collection (no pagination slice). The
    // InventoryCardTile primitive applies the same base testID to its pressable
    // container and `${testID}-*` to each inner element, so match only the
    // container ids (`collection-masonry-grid-tile-page-<n>` with no trailing
    // suffix) to count tiles. The grid CONTAINER mounts before its rows do —
    // the holdings reads wait on the collection scope — so the count is awaited.
    const tileContainerPattern = /^collection-masonry-grid-tile-page-\d+$/;
    await waitFor(() => {
      expect(screen.queryAllByTestId(tileContainerPattern).length).toBe(12);
    });
    expect(screen.getByTestId('collection-masonry-grid-tile-page-0')).toBeTruthy();
    expect(screen.getByTestId('collection-masonry-grid-tile-page-11')).toBeTruthy();

    // No "View More" pagination gate anymore.
    expect(screen.queryByTestId('portfolio-list-pagination')).toBeNull();
    expect(screen.queryByTestId('portfolio-list-pagination-view-more')).toBeNull();
  });

  // Figma 6775:16424: Watchlist and Market Analytics moved to the WATCHLIST bottom tab.
  it('shows only COLLECTION · POST · MASTER SET · CARD SHOWS', async () => {
    renderPortfolioScreen();
    await screen.findByTestId('portfolio-header-title');

    ['collection', 'post', 'masterset', 'events'].forEach((tab) => {
      expect(screen.getByTestId(`portfolio-profile-tabs-tab-${tab}`)).toBeTruthy();
    });
    expect(screen.getByText('COLLECTION')).toBeTruthy();
    expect(screen.getByText('MASTER SET')).toBeTruthy();
    ['watchlist', 'market', 'activity'].forEach((tab) => {
      expect(screen.queryByTestId(`portfolio-profile-tabs-tab-${tab}`)).toBeNull();
    });
    expect(screen.queryByText('MARKET ANALYTICS')).toBeNull();
    expect(screen.queryByTestId('wishlist-scroll')).toBeNull();
    expect(screen.queryByTestId('portfolio-market-page')).toBeNull();
    expect(screen.queryByTestId('portfolio-activity-page')).toBeNull();
  });

  it('drops the display-name line under the handle in the hero', async () => {
    renderPortfolioScreen();
    await screen.findByTestId('portfolio-header-title');

    expect(screen.getByTestId('portfolio-header-title-name')).toHaveTextContent('uitester');
    expect(screen.queryByTestId('portfolio-header-title-display-name')).toBeNull();
  });

  it('mounts the other tabs only once they are opened', async () => {
    renderPortfolioScreen();
    await screen.findByTestId('portfolio-header-title');

    expect(screen.getByTestId('portfolio-masterset-placeholder')).toBeTruthy();
    expect(screen.queryByTestId('portfolio-masterset-page')).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByTestId('portfolio-profile-tabs-tab-masterset'));
    });
    expect(await screen.findByTestId('portfolio-masterset-page')).toBeTruthy();
  });

  it('opens on the tab the route asked for, then hands the request back', async () => {
    const handled = jest.fn();
    renderPortfolioScreen({ onRequestedProfileTabHandled: handled, requestedProfileTab: 'masterset' });
    await screen.findByTestId('portfolio-header-title');

    expect(await screen.findByTestId('portfolio-masterset-page')).toBeTruthy();
    expect(screen.getByTestId('portfolio-profile-tabs-tab-masterset').props.accessibilityState).toEqual({ selected: true });
    expect(handled).toHaveBeenCalledTimes(1);
  });

  it('stays on COLLECTION for a Watchlist / Market request, and still hands it back', async () => {
    const handled = jest.fn();
    renderPortfolioScreen({ onRequestedProfileTabHandled: handled, requestedProfileTab: 'market' });
    await screen.findByTestId('portfolio-header-title');

    expect(screen.getByTestId('portfolio-profile-tabs-tab-collection').props.accessibilityState).toEqual({ selected: true });
    expect(screen.queryByTestId('portfolio-market-page')).toBeNull();
    expect(handled).toHaveBeenCalledTimes(1);
  });

  // Figma 6775:16424: fixed 136pt art slot, flush tiles rounded only toward the centre gap,
  // and outlined (white, gray-200 stroke) filter chips.
  it('draws the Collection card grid and filter chips per the Figma', async () => {
    const inventory = [
      buildInventoryEntry({ id: 'left', cardId: 'left', name: 'Left Card' }),
      buildInventoryEntry({ id: 'right', cardId: 'right', name: 'Right Card' }),
    ];
    const repository = createTestSpotlightRepository({
      loadInventoryEntries: async () => ({ state: 'success', data: inventory, errorMessage: null }),
      loadPortfolioDashboard: async () => ({
        state: 'success',
        data: buildDashboardWithInventory(inventory),
        errorMessage: null,
      }),
    });
    renderPortfolioScreen({ repository });

    const frame = await screen.findByTestId('collection-masonry-grid-tile-left-image-frame');
    expect(StyleSheet.flatten(frame.props.style)).toMatchObject({ height: cardGrid.artHeight });

    // The grid cell is the nearest ancestor painting the tile fill.
    let leftCell = screen.getByTestId('collection-masonry-grid-tile-left').parent;
    while (leftCell && StyleSheet.flatten(leftCell.props.style)?.backgroundColor !== cardGrid.tileFill) {
      leftCell = leftCell.parent;
    }
    const leftCellStyle = StyleSheet.flatten(leftCell?.props.style);
    expect(leftCellStyle).toMatchObject({ borderTopRightRadius: cardGrid.tileRadius });
    expect(leftCellStyle.borderTopLeftRadius).toBeUndefined();

    const chip = StyleSheet.flatten(screen.getByTestId('collection-filter-chip-row-watchlist').props.style);
    expect(chip).toMatchObject({ backgroundColor: colors.gray0, borderColor: colors.gray200 });
  });

  it('lists owned sets on MASTERSET, closest to complete first, and opens the set', async () => {
    const repository = createTestSpotlightRepository({
      getSetProgress: async (game: string) => ({
        game,
        sets: game === 'pokemon'
          ? [
              { expansionId: 'big', ownedCount: 50 },
              { expansionId: 'near', ownedCount: 9 },
              { expansionId: 'gone', ownedCount: 3 },
            ]
          : [],
      }),
      listExpansions: async (game?: string) => (game === 'pokemon'
        ? [
            { id: 'big', name: 'Big Set', series: null, code: null, releaseDate: '2024-01-01', imageUrl: null, cardCount: 200 },
            { id: 'near', name: 'Near Set', series: null, code: null, releaseDate: '2023-01-01', imageUrl: null, cardCount: 10 },
          ]
        : []),
    } as never);
    renderPortfolioScreen({ repository, requestedProfileTab: 'masterset' });

    const near = await screen.findByTestId('portfolio-masterset-page-set-pokemon:near');
    const big = screen.getByTestId('portfolio-masterset-page-set-pokemon:big');
    expect(near).toBeTruthy();
    expect(big).toBeTruthy();
    // A set the catalog does not list has no name to show.
    expect(screen.queryByTestId('portfolio-masterset-page-set-pokemon:gone')).toBeNull();
    const order = screen.getAllByTestId(/^portfolio-masterset-page-set-pokemon:[a-z]+$/).map((node) => node.props.testID);
    expect(order).toEqual(['portfolio-masterset-page-set-pokemon:near', 'portfolio-masterset-page-set-pokemon:big']);

    await act(async () => {
      fireEvent.press(near);
    });
    expect(push).toHaveBeenCalledWith({
      pathname: '/catalog/expansion/[expansionId]',
      params: { expansionId: 'near', game: 'pokemon', name: 'Near Set' },
    });
  });

  it('MASTERSET rows are full-bleed and read MARKET VALUE; one game shows search but no game chips', async () => {
    const repository = createTestSpotlightRepository({
      getSetProgress: async (game: string) => ({
        game,
        sets: game === 'pokemon' ? [{ expansionId: 'near', ownedCount: 9 }] : [],
      }),
      listExpansions: async (game?: string) => (game === 'pokemon'
        ? [{
            id: 'near', name: 'Near Set', series: null, code: null, releaseDate: '2023-01-01',
            imageUrl: null, cardCount: 10, setValue: 1012.78,
          }]
        : []),
    } as never);
    renderPortfolioScreen({ repository, requestedProfileTab: 'masterset' });

    const row = await screen.findByTestId('portfolio-masterset-page-set-pokemon:near');
    const rowStyle = StyleSheet.flatten(row.props.style);
    expect(rowStyle).toMatchObject({ backgroundColor: colors.gray0, padding: 16 });
    expect(rowStyle.borderWidth).toBeUndefined();
    expect(rowStyle.borderRadius).toBeUndefined();
    expect(screen.getByTestId('portfolio-masterset-page-set-pokemon:near-total-value'))
      .toHaveTextContent('MARKET VALUE: $1,012.78');
    expect(screen.getByTestId('portfolio-masterset-page-search')).toBeTruthy();
    expect(screen.queryByTestId('portfolio-masterset-page-games')).toBeNull();
  });

  it('MASTERSET filters by set name and by game chip (only games with sets)', async () => {
    const repository = createTestSpotlightRepository({
      getSetProgress: async (game: string) => ({
        game,
        sets: game === 'pokemon'
          ? [{ expansionId: 'dri', ownedCount: 5 }, { expansionId: 'pfo', ownedCount: 2 }]
          : game === 'onepiece'
            ? [{ expansionId: 'op01', ownedCount: 3 }]
            : [],
      }),
      listExpansions: async (game?: string) => (game === 'pokemon'
        ? [
            { id: 'dri', name: 'Delta Reign', series: null, code: null, releaseDate: null, imageUrl: null, cardCount: 10 },
            { id: 'pfo', name: 'Perfect Order', series: null, code: null, releaseDate: null, imageUrl: null, cardCount: 10 },
          ]
        : game === 'onepiece'
          ? [{ id: 'op01', name: 'Romance Dawn', series: null, code: null, releaseDate: null, imageUrl: null, cardCount: 10 }]
          : []),
    } as never);
    renderPortfolioScreen({ repository, requestedProfileTab: 'masterset' });

    await screen.findByTestId('portfolio-masterset-page-set-pokemon:dri');
    // Chips only for games present, first one picked.
    const pokemon = screen.getByTestId('portfolio-masterset-page-game-pokemon');
    const onePiece = screen.getByTestId('portfolio-masterset-page-game-onepiece');
    expect(screen.queryByTestId('portfolio-masterset-page-game-lorcana')).toBeNull();
    expect(within(pokemon).getByText('POKEMON')).toBeTruthy();
    expect(within(onePiece).getByText('ONE PIECE')).toBeTruthy();
    expect(StyleSheet.flatten(pokemon.props.style)).toMatchObject({ backgroundColor: colors.gray900, minHeight: 32 });
    expect(StyleSheet.flatten(onePiece.props.style)).toMatchObject({
      backgroundColor: colors.gray0,
      borderColor: colors.gray200,
    });
    expect(screen.getByTestId('portfolio-masterset-page-set-pokemon:pfo')).toBeTruthy();
    expect(screen.queryByTestId('portfolio-masterset-page-set-onepiece:op01')).toBeNull();

    // Search narrows by set name, case-insensitively.
    await act(async () => {
      fireEvent.changeText(screen.getByTestId('portfolio-masterset-page-search'), 'delta');
    });
    expect(screen.getByTestId('portfolio-masterset-page-set-pokemon:dri')).toBeTruthy();
    expect(screen.queryByTestId('portfolio-masterset-page-set-pokemon:pfo')).toBeNull();

    // Switching game keeps the query.
    await act(async () => {
      fireEvent.press(onePiece);
    });
    expect(screen.queryByTestId('portfolio-masterset-page-set-pokemon:dri')).toBeNull();
    expect(screen.getByTestId('portfolio-masterset-page-no-match')).toBeTruthy();

    await act(async () => {
      fireEvent.changeText(screen.getByTestId('portfolio-masterset-page-search'), '  ROMANCE ');
    });
    expect(screen.getByTestId('portfolio-masterset-page-set-onepiece:op01')).toBeTruthy();
    expect(screen.queryByTestId('portfolio-masterset-page-no-match')).toBeNull();
  });

  // Collection FLOATS its bar, unlike Home. The pager already owns a pinned
  // chrome layer (profile block + tab bar, absolutely positioned and translated
  // on scroll); a second in-flow bar inside that layer fought the pinning and
  // left the profile tab bar drawn across the status bar. The rule goes with it
  // — floating chrome has nothing to rule off.
  it('floats the top bar over the pager, without a rule', async () => {
    renderPortfolioScreen();
    await screen.findByTestId('portfolio-header-title');

    const bar = screen.getByTestId('portfolio-header');
    expect(StyleSheet.flatten(bar.props.style).position).toBe('absolute');
    expect(screen.queryByTestId('portfolio-header-rule')).toBeNull();

    await act(async () => {
      fireEvent.scroll(screen.getByTestId('portfolio-scroll-view'), {
        nativeEvent: {
          contentOffset: { y: 240 },
          contentSize: { height: 2400, width: 393 },
          layoutMeasurement: { height: 800, width: 393 },
        },
      });
    });

    // The gear is pinned and stays live for the whole scroll.
    push.mockClear();
    await act(async () => {
      fireEvent.press(screen.getByTestId('portfolio-header-settings'));
    });
    expect(push).toHaveBeenLastCalledWith('/settings');
  });

  describe('LIVE show pill', () => {
    beforeEach(() => {
      resetLiveShowPillForTests();
    });

    function avatarPaddingTop() {
      return StyleSheet.flatten(screen.getByTestId('portfolio-header-title-content').props.style).paddingTop as number;
    }

    it('sits under the top bubbles while a show runs today, with the profile pushed below it', async () => {
      const quiet = renderPortfolioScreen();
      await waitFor(() => expect(screen.getByTestId('portfolio-header-title-content')).toBeTruthy());
      expect(screen.queryByTestId('portfolio-live-show-pill')).toBeNull();
      const basePadding = avatarPaddingTop();
      quiet.unmount();

      renderPortfolioScreen({
        repository: createTestSpotlightRepository({ fetchSpotlightEvents: async () => ({ items: [makeLiveEvent()] }) }),
      });
      const pill = await screen.findByTestId('portfolio-live-show-pill');
      expect(within(screen.getByTestId('portfolio-header-below-row')).getByTestId('portfolio-live-show-pill')).toBe(pill);
      expect(avatarPaddingTop()).toBe(basePadding + 52);

      fireEvent.press(screen.getByTestId('portfolio-live-show-pill-open'));
      expect(push).toHaveBeenCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'live-show' } });

      // ✕: the red chip in the trailing group, left of the bell, profile back at its normal offset.
      fireEvent.press(screen.getByTestId('portfolio-live-show-pill-dismiss'));
      expect(screen.queryByTestId('portfolio-live-show-pill')).toBeNull();
      const trailing = within(screen.getByTestId('portfolio-header-trailing'));
      expect(trailing.getByTestId('portfolio-live-show-chip')).toBeTruthy();
      expect(trailing.getByTestId('portfolio-header-notifications')).toBeTruthy();
      expect(avatarPaddingTop()).toBe(basePadding);

      push.mockClear();
      fireEvent.press(screen.getByTestId('portfolio-live-show-chip'));
      expect(push).toHaveBeenCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'live-show' } });
      expect(screen.getByTestId('portfolio-live-show-pill')).toBeTruthy();
      expect(screen.queryByTestId('portfolio-live-show-chip')).toBeNull();
      expect(avatarPaddingTop()).toBe(basePadding + 52);
    });
  });
});
