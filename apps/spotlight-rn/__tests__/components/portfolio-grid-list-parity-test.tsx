import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useRouter } from 'expo-router';

import type { InventoryCardEntry, PortfolioDashboard } from '@spotlight/api-client';

import { TabsPageContext } from '@/contexts/tabs-page-context';
import { PortfolioScreen } from '@/features/portfolio/screens/portfolio-screen';
import { __resetPortfolioSummaryVisibilityForTests } from '@/features/portfolio/use-portfolio-summary-visibility';
import { __resetPortfolioViewModeForTests } from '@/features/portfolio/hooks/use-portfolio-view-mode';

import { createTestSpotlightRepository, renderWithProviders } from '../test-utils';

/*
  Card view and list view are two renderings of ONE list: same holdings, same
  order, same filters. A friend's Collection showed Ditto VMAX and Chansey in
  card view while Magnemite, Raichu, Dragonite... appeared in only one of the
  two views (2026-12).
*/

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

jest.mock('@/providers/auth-provider', () => {
  const actual = jest.requireActual('@/providers/auth-provider');
  return {
    ...actual,
    useAuth: () => {
      const value = actual.useAuth();
      return {
        ...value,
        currentUser: value.currentUser ? { ...value.currentUser, handle: 'uitester' } : null,
        isGuest: false,
        refreshCurrentUser: jest.fn(async () => {}),
      };
    },
  };
});

const portfolioTabsContext = {
  activePage: 'portfolio' as const,
  chartScrubLockRef: { current: false },
  collectionEditing: false,
  setCollectionEditing: () => {},
};

function entry(id: string, name: string, overrides: Partial<InventoryCardEntry> = {}): InventoryCardEntry {
  return {
    id,
    name,
    cardId: `card-${id}`,
    cardNumber: '#001/100',
    setName: 'Fossil',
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

function dashboardWith(items: InventoryCardEntry[]): PortfolioDashboard {
  const empty = { portfolio: [], sales: [] };
  return {
    summary: { currentValue: 100, changeAmount: 0, changePercent: 0, asOfLabel: 'Today' },
    inventoryCount: items.length,
    inventoryItems: items,
    recentSales: [],
    ranges: { '1W': empty, '1M': empty, '3M': empty, YTD: empty, '1Y': empty, ALL: empty },
  };
}

// Holdings in the shape of the report: two copies of one card (separate
// holdings), a graded copy, varied add dates so the sort is exercised.
const INVENTORY: InventoryCardEntry[] = [
  entry('ditto', 'Ditto VMAX', { addedAt: '2026-12-06T00:00:00.000Z', setName: 'Shining Fates' }),
  entry('chansey', 'Chansey', { addedAt: '2026-12-05T00:00:00.000Z', setName: 'Base Set' }),
  entry('magnemite', 'Magnemite', { addedAt: '2026-11-20T00:00:00.000Z' }),
  entry('raichu', 'Raichu', { addedAt: '2026-11-19T00:00:00.000Z' }),
  entry('dragonite', 'Dragonite', { addedAt: '2026-11-18T00:00:00.000Z' }),
  entry('dragonite-2', 'Dragonite', { addedAt: '2026-11-17T00:00:00.000Z', cardId: 'card-dragonite' }),
  entry('kabuto', 'Kabuto', {
    addedAt: '2026-11-16T00:00:00.000Z',
    kind: 'graded',
    slabContext: { grader: 'PSA', grade: '9', certNumber: null, variantName: null },
  }),
];
const EXPECTED_ORDER = ['ditto', 'chansey', 'magnemite', 'raichu', 'dragonite', 'dragonite-2', 'kabuto'];

const EXPECTED_CARD_IDS = EXPECTED_ORDER.map((id) => INVENTORY.find((item) => item.id === id)?.cardId ?? '');

function idPattern(prefix: string, ids: string[]): RegExp {
  return new RegExp(`^${prefix}(${[...new Set(ids)].join('|')})$`);
}

// Card view tiles are keyed by holding id; list rows by card id.
const GRID_TILE = idPattern('collection-masonry-grid-tile-', EXPECTED_ORDER);
const LIST_ROW = idPattern('card-list-row-', EXPECTED_CARD_IDS);

function renderedIds(pattern: RegExp): string[] {
  return screen
    .queryAllByTestId(pattern)
    .map((node) => pattern.exec(String(node.props.testID))?.[1] ?? '')
    .filter(Boolean);
}

function renderScreen() {
  const repository = createTestSpotlightRepository({
    loadInventoryEntries: async () => ({ state: 'success', data: INVENTORY, errorMessage: null }),
    loadPortfolioDashboard: async () => ({ state: 'success', data: dashboardWith(INVENTORY), errorMessage: null }),
  });
  return renderWithProviders(
    <TabsPageContext.Provider value={portfolioTabsContext}>
      <PortfolioScreen />
    </TabsPageContext.Provider>,
    { spotlightRepository: repository },
  );
}

async function toggleView() {
  await act(async () => {
    fireEvent.press(screen.getByTestId('collection-search-row-view-toggle'));
  });
}

describe('Collection card view vs list view', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetPortfolioSummaryVisibilityForTests();
    __resetPortfolioViewModeForTests();
    (useRouter as jest.Mock).mockReturnValue({ push: jest.fn(), back: jest.fn(), replace: jest.fn() });
  });

  it('renders the same holdings in the same order in both views, and back again', async () => {
    renderScreen();
    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(renderedIds(GRID_TILE)).toEqual(EXPECTED_ORDER);
    });

    await toggleView();
    await waitFor(() => {
      expect(renderedIds(LIST_ROW)).toEqual(EXPECTED_CARD_IDS);
    });
    expect(renderedIds(GRID_TILE)).toEqual([]);

    await toggleView();
    await waitFor(() => {
      expect(renderedIds(GRID_TILE)).toEqual(EXPECTED_ORDER);
    });
    expect(renderedIds(LIST_ROW)).toEqual([]);
  });

  it('never reuses a row key across views, so a toggle cannot hand one view the other view\'s cells', async () => {
    renderScreen();
    await screen.findByTestId('portfolio-header-title');
    await waitFor(() => {
      expect(renderedIds(GRID_TILE)).toEqual(EXPECTED_ORDER);
    });
    const rowKeys = () =>
      (screen.getByTestId('portfolio-scroll-view').props.data as { key: string }[]).map((row) => row.key);
    const gridKeys = rowKeys();

    await toggleView();
    await waitFor(() => {
      expect(renderedIds(LIST_ROW)).toEqual(EXPECTED_CARD_IDS);
    });
    const listKeys = rowKeys();

    expect(listKeys).toHaveLength(EXPECTED_ORDER.length);
    expect(gridKeys.filter((key) => listKeys.includes(key))).toEqual([]);
  });

  it('applies the active filter chip identically in both views', async () => {
    renderScreen();
    await waitFor(() => {
      expect(renderedIds(GRID_TILE)).toEqual(EXPECTED_ORDER);
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('collection-filter-chip-row-graded'));
    });
    await waitFor(() => {
      expect(renderedIds(GRID_TILE)).toEqual(['kabuto']);
    });

    await toggleView();
    await waitFor(() => {
      expect(renderedIds(LIST_ROW)).toEqual(['card-kabuto']);
    });
  });
});
