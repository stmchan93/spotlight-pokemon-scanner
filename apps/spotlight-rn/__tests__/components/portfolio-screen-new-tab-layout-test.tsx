import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { useRouter } from 'expo-router';

import type { CardFavoriteEntry, InventoryCardEntry, PortfolioDashboard } from '@spotlight/api-client';

import { TabsPageContext } from '@/contexts/tabs-page-context';
import { PortfolioScreen } from '@/features/portfolio/screens/portfolio-screen';
import { __resetPortfolioSummaryVisibilityForTests } from '@/features/portfolio/use-portfolio-summary-visibility';
import { __resetPortfolioViewModeForTests } from '@/features/portfolio/hooks/use-portfolio-view-mode';

import { createTestSpotlightRepository, renderWithProviders } from '../test-utils';

/**
 * PortfolioScreen under the `new_tab_layout` switch (Figma 6977:2159), both
 * ways. The long-standing suite in portfolio-screen-test.tsx runs switch-off.
 */

let mockNewTabLayout = false;
jest.mock('@/lib/new-tab-layout', () => ({
  isNewTabLayoutEnabled: () => mockNewTabLayout,
}));

jest.mock('expo-router', () => ({
  useRouter: jest.fn(),
  useFocusEffect: jest.fn(),
}));

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('@/features/auth/access-gate-provider', () => ({
  ...jest.requireActual('@/features/auth/access-gate-provider'),
  useAccessGate: () => ({ refresh: jest.fn(), state: 'allowed', status: null }),
}));

jest.mock('@/features/social/social-service', () => ({
  ...jest.requireActual('@/features/social/social-service'),
  deletePost: jest.fn(async () => true),
  fetchAuthorActivity: jest.fn(async () => []),
  fetchLikedPostIds: jest.fn(async () => new Set()),
  fetchUnreadNotificationCount: jest.fn(async () => 0),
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

const portfolioTabsContext = {
  activePage: 'portfolio' as const,
  chartScrubLockRef: { current: false },
  collectionEditing: false,
  setCollectionEditing: () => {},
};

function buildInventoryEntry(overrides: Partial<InventoryCardEntry> & Pick<InventoryCardEntry, 'id' | 'name'>): InventoryCardEntry {
  return {
    cardId: `card-${overrides.id}`,
    cardNumber: '#001/100',
    setName: 'Test Set',
    imageUrl: 'https://example.com/card.png',
    marketPrice: 1,
    hasMarketPrice: true,
    currencyCode: 'USD',
    quantity: 2,
    addedAt: '2026-05-01T00:00:00.000Z',
    kind: 'raw',
    conditionLabel: 'Near Mint',
    ...overrides,
  };
}

function buildDashboard(items: InventoryCardEntry[]): PortfolioDashboard {
  const empty = { portfolio: [], sales: [] };
  return {
    summary: { currentValue: 100, changeAmount: 5, changePercent: 5, asOfLabel: 'Today' },
    inventoryCount: items.length,
    inventoryItems: items,
    recentSales: [],
    ranges: { '1W': empty, '1M': empty, '3M': empty, YTD: empty, '1Y': empty, ALL: empty },
  };
}

function buildWatch(overrides: Partial<CardFavoriteEntry> & Pick<CardFavoriteEntry, 'cardId' | 'name'>): CardFavoriteEntry {
  return {
    watchVariant: null,
    watchKey: `${overrides.cardId}|`,
    cardNumber: '#002/100',
    setName: 'Watch Set',
    imageUrl: 'https://example.com/watch.png',
    marketPrice: 25,
    currencyCode: 'USD',
    favoritedAt: '2026-06-01T00:00:00.000Z',
    isOwned: false,
    ...overrides,
  };
}

const OWNED = buildInventoryEntry({ id: 'owned-1', name: 'Owned Pikachu' });

function renderScreen(getCardFavorites = jest.fn(async () => [
  buildWatch({ cardId: 'watch-1', name: 'Watched Mew' }),
  buildWatch({ cardId: 'watch-2', name: 'Owned Watch', isOwned: true }),
]), props: Partial<React.ComponentProps<typeof PortfolioScreen>> = {}) {
  const repository = createTestSpotlightRepository({
    getCardFavorites,
    loadInventoryEntries: async () => ({ state: 'success' as const, data: [OWNED], errorMessage: null }),
    loadPortfolioDashboard: async () => ({ state: 'success' as const, data: buildDashboard([OWNED]), errorMessage: null }),
  });
  renderWithProviders(
    <TabsPageContext.Provider value={portfolioTabsContext}>
      <PortfolioScreen {...props} />
    </TabsPageContext.Provider>,
    { spotlightRepository: repository },
  );
  return { getCardFavorites };
}

describe('PortfolioScreen × new_tab_layout', () => {
  const push = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    __resetPortfolioSummaryVisibilityForTests();
    __resetPortfolioViewModeForTests();
    (useRouter as jest.Mock).mockReturnValue({ push, back: jest.fn(), replace: jest.fn() });
  });

  describe('switch off (today)', () => {
    beforeEach(() => {
      mockNewTabLayout = false;
    });

    it('keeps the Chat pill + menu toolbar, today’s tabs, the Watched chip and no avatar badge', async () => {
      const { getCardFavorites } = renderScreen();
      await screen.findByTestId('portfolio-header-title');

      expect(screen.getByTestId('portfolio-header-chat')).toBeOnTheScreen();
      expect(
        within(screen.getByTestId('portfolio-header-trailing')).getByTestId('portfolio-header-settings'),
      ).toBeOnTheScreen();
      expect(screen.queryByTestId('portfolio-header-notifications')).not.toBeOnTheScreen();

      expect(screen.getByTestId('portfolio-profile-tabs-tab-collection')).toBeOnTheScreen();
      expect(screen.getByTestId('portfolio-profile-tabs-tab-masterset')).toBeOnTheScreen();
      expect(screen.queryByTestId('portfolio-profile-tabs-tab-post')).not.toBeOnTheScreen();
      expect(screen.queryByTestId('portfolio-profile-tabs-tab-events')).not.toBeOnTheScreen();

      expect(screen.getByTestId('collection-filter-chip-row-favorites')).toBeOnTheScreen();
      expect(screen.queryByTestId('collection-filter-chip-row-watchlist')).not.toBeOnTheScreen();
      expect(screen.queryByTestId('portfolio-header-title-avatar-edit-badge')).not.toBeOnTheScreen();
      expect(getCardFavorites).not.toHaveBeenCalled();
    });

    it('keeps the name / TOTAL picker row and a plain balance eyebrow', async () => {
      renderScreen();
      expect(await screen.findByTestId('collection-search-row-collection')).toBeOnTheScreen();
      expect(screen.queryByTestId('portfolio-balance-label-picker')).not.toBeOnTheScreen();
    });
  });

  describe('switch on (Figma 6977:2159)', () => {
    beforeEach(() => {
      mockNewTabLayout = true;
    });

    it('draws menu left, bell right, and no Chat pill', async () => {
      renderScreen();
      await screen.findByTestId('portfolio-header-title');

      expect(screen.queryByTestId('portfolio-header-chat')).not.toBeOnTheScreen();
      const trailing = screen.getByTestId('portfolio-header-trailing');
      expect(within(trailing).queryByTestId('portfolio-header-settings')).not.toBeOnTheScreen();
      expect(within(trailing).getByTestId('portfolio-header-notifications')).toBeOnTheScreen();

      fireEvent.press(screen.getByTestId('portfolio-header-settings'));
      expect(push).toHaveBeenCalledWith('/settings');
      fireEvent.press(screen.getByTestId('portfolio-header-notifications'));
      expect(push).toHaveBeenCalledWith('/notifications');
    });

    it('tabs COLLECTION · POST · MASTER SET · CARD SHOWS (Watchlist is its own bottom tab)', async () => {
      renderScreen();
      await screen.findByTestId('portfolio-header-title');

      const row = screen.getByTestId('portfolio-profile-tabs-row');
      const labels = ['collection', 'post', 'masterset', 'events'].map((value) =>
        within(row).getByTestId(`portfolio-profile-tabs-tab-${value}`));
      expect(labels[0]).toHaveTextContent('COLLECTION');
      expect(labels[1]).toHaveTextContent('POST');
      expect(labels[2]).toHaveTextContent('MASTER SET');
      expect(labels[3]).toHaveTextContent('CARD SHOWS');
      // Moved to the WATCHLIST bottom tab, not duplicated here.
      expect(within(row).queryByTestId('portfolio-profile-tabs-tab-watchlist')).toBeNull();
      expect(within(row).queryByText(/watchlist|wishlist/i)).toBeNull();
      expect(screen.queryByTestId('portfolio-watchlist-placeholder')).toBeNull();
    });

    it('ignores a watchlist tab request (the route forwards it) and still clears it', async () => {
      const handled = jest.fn();
      const { getCardFavorites } = renderScreen(undefined, {
        onRequestedProfileTabHandled: handled,
        requestedProfileTab: 'watchlist',
      });
      await screen.findByText('Owned Pikachu');

      expect(handled).toHaveBeenCalled();
      expect(getCardFavorites).not.toHaveBeenCalled();
      expect(screen.getByTestId('portfolio-profile-tabs-tab-collection')).toHaveProp(
        'accessibilityState',
        expect.objectContaining({ selected: true }),
      );
    });

    it('moves the collection picker to the balance eyebrow (Figma 7104:36196)', async () => {
      renderScreen();
      fireEvent.press(await screen.findByTestId('portfolio-balance-label-picker'));
      expect(await screen.findByTestId('collection-picker-sheet')).toBeOnTheScreen();
      expect(screen.queryByTestId('collection-search-row-collection')).not.toBeOnTheScreen();
    });

    it('shows only the UPCOMING rail on CARD SHOWS with nothing saved (Figma 7373:17283)', async () => {
      renderScreen();
      await screen.findByTestId('portfolio-header-title');

      await act(async () => {
        fireEvent.press(screen.getByTestId('portfolio-profile-tabs-tab-events'));
      });
      expect(await screen.findByTestId('portfolio-events-upcoming-rail')).toBeOnTheScreen();
      expect(screen.queryByText('UPCOMING SHOW')).toBeNull();
      expect(screen.queryByText('SAVED SHOWS')).toBeNull();
      expect(screen.queryByText('No saved shows')).toBeNull();
    });

    it('puts an edit badge on the avatar; tapping the avatar still edits', async () => {
      renderScreen();
      await screen.findByTestId('portfolio-header-title');

      expect(screen.getByTestId('portfolio-header-title-avatar-edit-badge')).toBeOnTheScreen();
      fireEvent.press(screen.getByTestId('portfolio-header-title-avatar-button'));
      expect(push).toHaveBeenCalledWith('/edit-profile');
    });

    it('WATCHLIST swaps the grid to unowned watches that open their card page', async () => {
      const { getCardFavorites } = renderScreen();
      await screen.findByText('Owned Pikachu');

      expect(screen.queryByTestId('collection-filter-chip-row-favorites')).not.toBeOnTheScreen();
      expect(getCardFavorites).not.toHaveBeenCalled();

      await act(async () => {
        fireEvent.press(screen.getByTestId('collection-filter-chip-row-watchlist'));
      });

      expect(getCardFavorites).toHaveBeenCalledTimes(1);
      expect(await screen.findByText('Watched Mew')).toBeOnTheScreen();
      expect(screen.queryByText('Owned Watch')).not.toBeOnTheScreen();
      expect(screen.queryByText('Owned Pikachu')).not.toBeOnTheScreen();

      await act(async () => {
        fireEvent.press(screen.getByText('Watched Mew'));
      });
      expect(push).toHaveBeenCalledWith(expect.objectContaining({
        pathname: '/cards/[cardId]',
        params: expect.objectContaining({ cardId: 'watch-1' }),
      }));
    });

    it('says so when the watchlist is empty', async () => {
      renderScreen(jest.fn(async () => []));
      await screen.findByText('Owned Pikachu');

      await act(async () => {
        fireEvent.press(screen.getByTestId('collection-filter-chip-row-watchlist'));
      });
      expect(await screen.findByTestId('collection-watchlist-empty')).toBeOnTheScreen();
    });
  });
});
