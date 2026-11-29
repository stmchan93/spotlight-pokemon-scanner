import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';

import type { CardFavoriteEntry, DealAlert, DealAlertsPage, WatchTarget } from '@spotlight/api-client';

import { WishlistScreen } from '@/features/wishlist/screens/wishlist-screen';
import { capturePostHogEvent } from '@/lib/observability/posthog';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

// Price targets on the Watchlist (docs/watchlist-price-targets-plan-2026-11-28.md).

let mockViewMode: 'list' | 'grid' = 'list';
jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (key: string) =>
  key === '@spotlight/wishlist/view-mode' ? mockViewMode : null,
);

jest.mock('expo-router', () => ({ useRouter: jest.fn() }));

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

jest.mock('@/lib/observability/posthog', () => ({
  capturePostHogEvent: jest.fn(),
  capturePostHogException: jest.fn(),
}));

jest.mock('@/features/auth/use-guest-gate', () => ({
  useGuestGate: () => ({ ensureGuestSession: jest.fn(), gate: (fn: () => void) => fn, isGuest: false, openLogin: jest.fn() }),
}));

jest.mock('@/features/auth/access-gate-provider', () => ({
  useAccessGate: () => ({ refresh: jest.fn(), state: 'allowed', status: null }),
}));

jest.mock('iconoir-react-native', () => {
  const React = require('react');
  const { View } = require('react-native');
  const make = (name: string) => {
    const Component = (props: Record<string, unknown>) =>
      React.createElement(View, { ...props, testID: props.testID ?? `iconoir-${name}` });
    Component.displayName = `MockIconoir(${name})`;
    return Component;
  };
  return new Proxy({}, { get: (_target, prop: string) => make(String(prop)) });
});

function favorite(
  overrides: Partial<CardFavoriteEntry> & Pick<CardFavoriteEntry, 'cardId' | 'name'>,
): CardFavoriteEntry {
  return {
    watchVariant: null,
    watchKey: `${overrides.cardId}|`,
    cardNumber: '#4',
    currencyCode: 'USD',
    favoritedAt: '2026-05-01T00:00:00.000Z',
    imageUrl: 'https://example.com/card.png',
    isOwned: false,
    largeImageUrl: null,
    marketPrice: 50,
    setName: 'Base Set',
    smallImageUrl: null,
    ...overrides,
  };
}

function target(overrides: Partial<WatchTarget> = {}): WatchTarget {
  return {
    state: 'far',
    hitBy: null,
    distanceUsd: null,
    distancePct: null,
    startPriceUsd: null,
    momentum30dUsd: null,
    suggestions: [],
    cheapestListing: null,
    ...overrides,
  };
}

const SUGGESTIONS = [
  { kind: 'low_30d', priceUsd: 41 },
  { kind: 'under_market_10', priceUsd: 45 },
];

// One row per state, listed in the wrong order so grouping has to sort them.
const MIXED: CardFavoriteEntry[] = [
  favorite({ cardId: 'none', name: 'Bulbasaur', target: target({ state: 'none', suggestions: SUGGESTIONS }) }),
  favorite({
    cardId: 'far',
    name: 'Abra',
    marketPrice: 52,
    targetPriceCents: 4600,
    target: target({
      startPriceUsd: 60,
      momentum30dUsd: -4,
      cheapestListing: { priceUsd: 49, url: 'https://www.ebay.com/itm/49', source: 'ebay', seenAt: null },
    }),
  }),
  favorite({ cardId: 'hit', name: 'Zubat', marketPrice: 39, targetPriceCents: 4000 }),
  favorite({ cardId: 'close', name: 'Charmander', marketPrice: 48, targetPriceCents: 4500 }),
];

function setup(options: { favorites?: CardFavoriteEntry[]; page?: DealAlertsPage } = {}) {
  const setCardFavoriteTarget = jest.fn(async (cardId: string, targetPriceCents: number | null) => ({
    status: 'ok' as const,
    target: { cardId, targetPriceCents, targetCurrency: 'USD', targetSetAt: null, targetTriggeredAt: null },
  }));
  const page = options.page ?? { alerts: [], limit: 5, unseenCount: 0 };
  const repository = createTestSpotlightRepository({
    getCardFavorites: async () => options.favorites ?? MIXED,
    listDealAlerts: jest.fn(async () => page),
    markDealAlertSeen: jest.fn(async () => null),
    markDealAlertTapped: jest.fn(async () => null),
    setCardFavoriteTarget,
  });
  renderWithProviders(<WishlistScreen />, { spotlightRepository: repository });
  return { setCardFavoriteTarget };
}

function targetSetEvents() {
  return (capturePostHogEvent as jest.Mock).mock.calls.filter(([name]) => name === 'watch_target_set');
}

describe('Watchlist price targets', () => {
  const push = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockViewMode = 'list';
    (useRouter as jest.Mock).mockReturnValue({ back: jest.fn(), push, replace: jest.fn() });
  });

  it('groups rows At target · Close · Watching · No target under a summary line', async () => {
    setup();
    expect(await screen.findByTestId('wishlist-target-summary'))
      .toHaveTextContent('1 at target · 1 close · 1 watching · 1 no target');

    const order = screen.getAllByTestId(/^wishlist-(section-(hit|close|far|none)|row-(hit|close|far|none))$/)
      .map((node) => node.props.testID);
    expect(order).toEqual([
      'wishlist-section-hit', 'wishlist-row-hit',
      'wishlist-section-close', 'wishlist-row-close',
      'wishlist-section-far', 'wishlist-row-far',
      'wishlist-section-none', 'wishlist-row-none',
    ]);
  });

  it('keeps an explicit A-Z sort as one flat list', async () => {
    setup();
    await screen.findByTestId('wishlist-section-hit');
    await act(async () => {
      fireEvent.press(screen.getByTestId('wishlist-filter-az'));
    });
    expect(screen.queryByTestId('wishlist-section-hit')).toBeNull();
    const rows = screen.getAllByTestId(/^wishlist-row-(hit|close|far|none)$/).map((node) => node.props.testID);
    expect(rows).toEqual(['wishlist-row-far', 'wishlist-row-none', 'wishlist-row-close', 'wishlist-row-hit']);
  });

  it('shows distance, momentum and the cheapest listing on a row', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
    setup();

    expect(await screen.findByTestId('wishlist-row-far-distance-label')).toHaveTextContent('$6 away · 12%');
    expect(screen.getByTestId('wishlist-row-far-target-label')).toHaveTextContent('Target $46');
    expect(screen.getByTestId('wishlist-row-far-momentum')).toHaveTextContent('↓ $4 closer this month');
    expect(screen.getByTestId('wishlist-row-close-distance-label')).toHaveTextContent('$3 away · 6%');
    expect(screen.getByTestId('wishlist-row-hit-distance-label')).toHaveTextContent('At target');
    // Start price known → bar; no start price → distance only.
    expect(screen.getByTestId('wishlist-row-far-bar')).toBeTruthy();
    expect(screen.queryByTestId('wishlist-row-close-bar')).toBeNull();
    expect(screen.getByTestId('wishlist-row-far-listing')).toHaveTextContent('eBay $49 shipped');

    await act(async () => {
      fireEvent.press(screen.getByTestId('wishlist-row-far-listing'));
    });
    expect(openURL).toHaveBeenCalledWith('https://www.ebay.com/itm/49');
    expect(capturePostHogEvent).toHaveBeenCalledWith('watchlist_target_listing_opened', {
      listing_source: 'ebay',
      state: 'far',
      surface: 'list',
    });
    openURL.mockRestore();
  });

  it('degrades on an older server: client-side state, no momentum or listing', async () => {
    setup({ favorites: [favorite({ cardId: 'old', name: 'Mew', marketPrice: 52, targetPriceCents: 4600 })] });
    expect(await screen.findByTestId('wishlist-row-old-distance-label')).toHaveTextContent('$6 away · 12%');
    expect(screen.getByTestId('wishlist-section-far')).toBeTruthy();
    expect(screen.queryByTestId('wishlist-row-old-momentum')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-old-listing')).toBeNull();
  });

  it('saves a row suggestion in one tap', async () => {
    const { setCardFavoriteTarget } = setup();
    await act(async () => {
      fireEvent.press(await screen.findByTestId('wishlist-row-none-suggestion-low_30d'));
    });
    expect(setCardFavoriteTarget).toHaveBeenCalledWith('none', 4100, { variant: null });
    await waitFor(() => expect(targetSetEvents()).toEqual([
      ['watch_target_set', { source: 'watchlist', target_source: 'suggestion', cleared: false }],
    ]));
    // The row moved out of "No target" with its new $41 target ($50 market → far).
    expect(await screen.findByTestId('wishlist-row-none-distance-label')).toHaveTextContent('$9 away · 18%');
  });

  it('opens the sheet from "Set a target" and reports row_prompt', async () => {
    const { setCardFavoriteTarget } = setup();
    await act(async () => {
      fireEvent.press(await screen.findByTestId('wishlist-row-none-set-target'));
    });
    const sheet = await screen.findByTestId('wishlist-target-sheet');
    // The sheet offers the same one-tap suggestions.
    expect(within(sheet).getByTestId('wishlist-target-suggestion-under_market_10')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('wishlist-target-input'), '44');
    await act(async () => {
      fireEvent.press(screen.getByTestId('wishlist-target-save'));
    });
    expect(setCardFavoriteTarget).toHaveBeenCalledWith('none', 4400, { variant: null });
    expect(targetSetEvents()[0][1]).toMatchObject({ target_source: 'row_prompt' });
  });

  it('opens the sheet from the distance and saves a sheet suggestion in one tap', async () => {
    const favorites = [favorite({
      cardId: 'far',
      name: 'Abra',
      marketPrice: 52,
      targetPriceCents: 4600,
      target: target({ suggestions: SUGGESTIONS }),
    })];
    const { setCardFavoriteTarget } = setup({ favorites });
    await act(async () => {
      fireEvent.press(await screen.findByTestId('wishlist-row-far-distance'));
    });
    await screen.findByTestId('wishlist-target-sheet');
    await act(async () => {
      fireEvent.press(screen.getByTestId('wishlist-target-suggestion-under_market_10'));
    });
    expect(setCardFavoriteTarget).toHaveBeenCalledWith('far', 4500, { variant: null });
    expect(targetSetEvents()[0][1]).toMatchObject({ target_source: 'suggestion' });
    await waitFor(() => expect(screen.queryByTestId('wishlist-target-sheet')).not.toBeOnTheScreen());
  });

  it('labels a listing hit separately from a market hit', async () => {
    setup({
      favorites: [favorite({
        cardId: 'listing',
        name: 'Mew',
        marketPrice: 52,
        targetPriceCents: 4000,
        target: target({
          cheapestListing: { priceUsd: 38, url: 'https://www.ebay.com/itm/38', source: 'ebay', seenAt: null },
        }),
      })],
    });
    expect(await screen.findByTestId('wishlist-row-listing-distance-label')).toHaveTextContent('Listing at target');
    expect(screen.getByTestId('wishlist-row-listing-listing')).toHaveTextContent('eBay $38 shipped');
    expect(screen.getByTestId('wishlist-section-hit')).toBeTruthy();
  });

  it('draws the target across the row sparkline', async () => {
    setup({
      favorites: [favorite({
        cardId: 'spark',
        name: 'Mew',
        favoritedAt: '2026-01-01T00:00:00.000Z',
        marketPrice: 52,
        sinceAddedBaselinePrice: 60,
        sinceWatchedPoints: [60, 56, 52],
        targetPriceCents: 4600,
      })],
    });
    expect(await screen.findByTestId('wishlist-row-spark-sparkline-target')).toBeTruthy();
    expect(screen.getByTestId('wishlist-row-spark-sparkline-baseline')).toBeTruthy();
  });

  it('gives grid tiles a compact state chip + distance', async () => {
    mockViewMode = 'grid';
    setup();
    expect(await screen.findByTestId('wishlist-grid-tile-close-state')).toHaveTextContent('Close');
    expect(screen.getByTestId('wishlist-grid-tile-close-distance-label')).toHaveTextContent('$3 away · 6%');
    expect(screen.getByTestId('wishlist-grid-tile-hit-state')).toHaveTextContent('At target');
    expect(screen.getByTestId('wishlist-grid-tile-none-set-target')).toBeTruthy();
  });

  it('shows "No price yet" for a target with no market price', async () => {
    setup({
      favorites: [favorite({
        cardId: 'unpriced',
        name: 'Mew',
        marketPrice: null,
        targetPriceCents: 4000,
        target: target({ state: 'far' }),
      })],
    });
    expect(await screen.findByTestId('wishlist-row-unpriced-distance-label')).toHaveTextContent('No price yet');
    expect(screen.queryByTestId('wishlist-row-unpriced-bar')).toBeNull();
  });

  it('renders a LISTING target_hit deal as "At your $40 target", not a % off', async () => {
    const alert: DealAlert = {
      id: 'target-1',
      cardId: 'hit',
      cardName: 'Zubat',
      imageUrl: null,
      listingId: 'listing-9',
      variantKey: null,
      kind: 'target_hit',
      tier: 'often',
      tierLabel: null,
      lowestSeenCents: null,
      totalCents: 3800,
      baselineCents: 4000,
      marketCents: 3900,
      discountPct: null,
      savingsCents: null,
      url: 'https://www.ebay.com/itm/9',
      verificationTier: 'scrydex',
      createdAt: '2026-11-28T00:00:00.000Z',
      seenAt: null,
      tappedAt: null,
    };
    setup({ page: { alerts: [alert], limit: 5, unseenCount: 1 } });

    expect(await screen.findByTestId('wishlist-deal-target-target-1')).toHaveTextContent('At your $40 target');
    expect(screen.queryByTestId('wishlist-deal-discount-target-1')).toBeNull();
    expect(screen.getByTestId('wishlist-deal-watch-price-target-1')).toHaveTextContent('Market Price: $39.00');
    expect(screen.getByTestId('wishlist-deal-list-price-target-1')).toHaveTextContent('List Price: $38.00');
  });
});
