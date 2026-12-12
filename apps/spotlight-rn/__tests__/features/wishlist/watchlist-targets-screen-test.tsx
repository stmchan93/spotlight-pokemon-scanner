import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';

import type { CardFavoriteEntry, DealAlert, DealAlertsPage, WatchTarget } from '@spotlight/api-client';

import { Platform, Share, StyleSheet } from 'react-native';

import { colors } from '@spotlight/design-system';

import { WishlistScreen } from '@/features/wishlist/screens/wishlist-screen';
import { resetWatchPillModeForTests } from '@/features/wishlist/watch-pill-mode-store';
import { capturePostHogEvent } from '@/lib/observability/posthog';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

// Price targets on the Watchlist (docs/watchlist-price-targets-plan-2026-11-28.md).

// On-device storage, so the "seen hit" set persists across renders like a device would.
let mockStorage: Record<string, string> = {};
jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (key: string) => mockStorage[key] ?? null);
jest.spyOn(AsyncStorage, 'setItem').mockImplementation(async (key: string, value: string) => {
  mockStorage[key] = value;
});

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
  favorite({
    cardId: 'hit',
    name: 'Zubat',
    marketPrice: 39,
    targetPriceCents: 4000,
    target: target({ state: 'hit', hitBy: 'market', direction: 'down', targetPriceCents: 4000 }),
  }),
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

function pillBorder(testID: string): string | undefined {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style)?.borderColor as string | undefined;
}

function targetSetEvents() {
  return (capturePostHogEvent as jest.Mock).mock.calls.filter(([name]) => name === 'watch_target_set');
}

describe('Watchlist price targets', () => {
  const push = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    // Nothing seen at target yet unless a test says so.
    mockStorage = {};
    resetWatchPillModeForTests();
    (useRouter as jest.Mock).mockReturnValue({ back: jest.fn(), push, replace: jest.fn() });
  });

  it('lists targets first (at target, close, watching), then no-target rows, with no section headers', async () => {
    setup();
    await screen.findByTestId('wishlist-row-hit');
    expect(screen.queryByTestId('wishlist-target-summary')).toBeNull();
    expect(screen.queryAllByTestId(/^wishlist-section-/)).toHaveLength(0);

    const order = screen.getAllByTestId(/^wishlist-row-(hit|close|far|none)$/).map((node) => node.props.testID);
    expect(order).toEqual(['wishlist-row-hit', 'wishlist-row-close', 'wishlist-row-far', 'wishlist-row-none']);
  });

  it('keeps an explicit A-Z sort as one flat list', async () => {
    setup();
    await screen.findByTestId('wishlist-row-hit');
    await act(async () => {
      fireEvent.press(screen.getByTestId('wishlist-filter-az'));
    });
    expect(screen.queryAllByTestId(/^wishlist-section-/)).toHaveLength(0);
    const rows = screen.getAllByTestId(/^wishlist-row-(hit|close|far|none)$/).map((node) => node.props.testID);
    expect(rows).toEqual(['wishlist-row-far', 'wishlist-row-none', 'wishlist-row-close', 'wishlist-row-hit']);
  });

  it('puts only name and number · set in the card column, the price in the pill column, the target on the chart', async () => {
    setup({
      favorites: MIXED.map((entry) => (
        entry.cardId === 'far' || entry.cardId === 'close' ? { ...entry, sparkPoints: [60, 56, 52] } : entry
      )),
    });

    await screen.findByTestId('wishlist-row-far-price');
    expect(screen.getByTestId('wishlist-row-far-price').props.accessibilityLabel).toBe('$52.00');
    // The target is the "$46" tag on the chart's dashed line, in the chart column.
    const chartColumn = screen.getByTestId('wishlist-row-far-col-chart');
    expect(within(chartColumn).getByTestId('wishlist-row-far-sparkline-reference-label-text', { includeHiddenElements: true }))
      .toHaveTextContent(/^\$46$/);
    expect(screen.getByTestId('wishlist-row-close-sparkline-reference-label-text', { includeHiddenElements: true }))
      .toHaveTextContent(/^\$45$/);
    // No caption under the pill (the hit moment aside).
    const pillColumn = screen.getByTestId('wishlist-row-far-col-pill');
    expect(screen.queryByTestId('wishlist-row-far-target-label')).toBeNull();
    expect(within(pillColumn).queryByText(/Target|to drop|to go up/)).toBeNull();
    // No third line in the card column.
    const cardColumn = screen.getByTestId('wishlist-row-far-col-card');
    expect(within(cardColumn).queryByText(/\$46/)).toBeNull();
    // The hit row's caption is its one-time moment on a first view.
    expect(within(screen.getByTestId('wishlist-row-hit-col-pill')).getByTestId('wishlist-row-hit-hit-moment'))
      .toHaveTextContent(/^Hit target$/);
    // No 🎯 anywhere on any row.
    expect(screen.queryAllByText(/🎯/, { includeHiddenElements: true })).toHaveLength(0);
    // The ring and the "+ Target" prompt left the row (G2).
    expect(screen.queryByTestId('wishlist-row-far-ring', { includeHiddenElements: true })).toBeNull();
    // Momentum and the cheapest listing live on the card page, not the row.
    expect(screen.queryByTestId('wishlist-row-far-momentum')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-far-listing')).toBeNull();
    expect(screen.queryByText('eBay $49 shipped')).toBeNull();
    // Number and set stay; printing / condition do not.
    expect(screen.getByTestId('wishlist-row-far-meta')).toHaveTextContent('#4 · Base Set');
    expect(screen.queryByText(/NEAR MINT/)).toBeNull();
  });

  it('badges only a hit watch\'s pill with a filled green dot', async () => {
    setup();
    const badge = await screen.findByTestId('wishlist-row-hit-pill-hit-badge');
    expect(StyleSheet.flatten(badge.props.style).backgroundColor).toBe(colors.targetHit);
    expect(within(badge).queryAllByText(/./, { includeHiddenElements: true })).toHaveLength(0);
    expect(screen.queryByTestId('wishlist-row-far-pill-hit-badge')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-none-pill-hit-badge')).toBeNull();
  });

  it('reads each row as one combined accessibility label', async () => {
    setup();
    const row = await screen.findByTestId('wishlist-row-far');
    expect(row.props.accessibilityLabel).toBe('Abra, #4 · Base Set, $52.00, target $46, $6 to drop');
    expect(screen.getByTestId('wishlist-row-none').props.accessibilityLabel).toBe('Bulbasaur, #4 · Base Set, $50.00, no target');
  });

  it('degrades on an older server: client-side state, no momentum or listing', async () => {
    setup({ favorites: [favorite({ cardId: 'old', name: 'Mew', marketPrice: 52, targetPriceCents: 4600 })] });
    expect((await screen.findByTestId('wishlist-row-old')).props.accessibilityLabel)
      .toBe('Mew, #4 · Base Set, $52.00, target $46, $6 to drop');
    expect(screen.queryByTestId('wishlist-row-old-target-label')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-old-momentum')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-old-listing')).toBeNull();
  });

  // G2 (owner, 2026-11-28): no target → no third line, no prompt, no pills.
  it('a no-target row has no third line and no suggestion pills', async () => {
    setup();
    await screen.findByTestId('wishlist-row-none');
    expect(screen.getByTestId('wishlist-row-none-meta')).toHaveTextContent('#4 · Base Set');
    expect(screen.queryByTestId('wishlist-row-none-target-label')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-none-distance')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-none-set-target')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-none-suggestion-low_30d')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-none-suggestion-under_market_10')).toBeNull();
  });

  it('sets a first target from the row\'s Set target action', async () => {
    const { setCardFavoriteTarget } = setup();
    await act(async () => {
      fireEvent(await screen.findByTestId('wishlist-row-none'), 'accessibilityAction', {
        nativeEvent: { actionName: 'editTarget' },
      });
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

  it('opens the sheet from the row\'s edit-target action and saves a sheet suggestion in one tap', async () => {
    const favorites = [favorite({
      cardId: 'far',
      name: 'Abra',
      marketPrice: 52,
      targetPriceCents: 4600,
      target: target({ suggestions: SUGGESTIONS }),
    })];
    const { setCardFavoriteTarget } = setup({ favorites });
    await act(async () => {
      fireEvent(await screen.findByTestId('wishlist-row-far'), 'accessibilityAction', {
        nativeEvent: { actionName: 'editTarget' },
      });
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
    // A listing hit is still a hit: it gets the one-time moment first.
    expect(await screen.findByTestId('wishlist-row-listing-hit-moment')).toBeTruthy();
    screen.unmount();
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
    // After the moment, only the spoken label tells a listing hit from a market hit.
    const listingRow = await screen.findByTestId('wishlist-row-listing');
    await act(async () => {});
    expect(screen.queryByTestId('wishlist-row-listing-hit-moment')).toBeNull();
    expect(listingRow.props.accessibilityLabel).toMatch(/, target \$40, Listing at target$/);
    expect(screen.getByTestId('wishlist-row-listing-pill-hit-badge')).toBeTruthy();
    expect(screen.queryByTestId('wishlist-row-listing-target-label')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-listing-listing')).toBeNull();
  });

  it('draws the target dashed across the 1M chart, kept in frame', async () => {
    setup({
      favorites: [favorite({
        cardId: 'spark',
        name: 'Mew',
        favoritedAt: '2026-01-01T00:00:00.000Z',
        marketPrice: 52,
        sinceAddedBaselinePrice: 60,
        sparkPoints: [60, 56, 52],
        targetPriceCents: 4000,
      })],
    });
    const reference = await screen.findByTestId('wishlist-row-spark-sparkline-reference');
    // Dashed 1.5pt, in the purple target-line token.
    expect(reference.props.strokeDasharray).toEqual(['3', '2']);
    const referencePath = screen.UNSAFE_getAllByProps({ testID: 'wishlist-row-spark-sparkline-reference' })
      .find((node) => typeof node.props.stroke === 'string');
    expect(referencePath?.props.stroke).toBe(colors.targetLine);
    expect(referencePath?.props.strokeWidth).toBe(1.5);
    // Chart = 35/80 of what the pill leaves: (750 - 32 - 16 - 84) * 35 / 80 → 270.
    // $40 is under every point; the 10% pad keeps it off the 44pt chart's bottom edge.
    const [, y1, x2, y2] = String(reference.props.d).match(/^M 0 ([\d.]+) L ([\d.]+) ([\d.]+)$/) ?? [];
    expect(Number(y1)).toBeCloseTo(38.67, 1);
    expect(Number(y2)).toBe(Number(y1));
    expect(Number(y1)).toBeLessThan(42);
    // H1b: the line runs to the edge under a "$40" price tag (no end dot).
    expect(Number(x2)).toBe(270);
    expect(screen.queryByTestId('wishlist-row-spark-sparkline-reference-marker')).toBeNull();
    const tag = screen.getByTestId('wishlist-row-spark-sparkline-reference-label', { includeHiddenElements: true });
    const tagStyle = StyleSheet.flatten(tag.props.style);
    expect(tagStyle.backgroundColor).toBe(colors.targetLine);
    expect(tagStyle.right).toBe(0);
    // Centred on y≈38.67 would overflow the 44pt chart; clamped to 44 - 16.
    expect(tagStyle.top).toBe(28);
    const tagText = screen.getByTestId('wishlist-row-spark-sparkline-reference-label-text', { includeHiddenElements: true });
    expect(tagText).toHaveTextContent(/^\$40$/);
    expect(StyleSheet.flatten(tagText.props.style).color).toBe(colors.gray0);
    // The watched-at baseline left the row with the since-watched change.
    expect(screen.queryByTestId('wishlist-row-spark-sparkline-baseline')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-spark-sparkline-target')).toBeNull();
  });

  it('draws a flat series as a calm mid-chart line, with the target off the edge', async () => {
    setup({
      favorites: [favorite({
        cardId: 'still',
        name: 'Mew',
        marketPrice: 52,
        sparkPoints: [52, 52, 52],
        targetPriceCents: 4000,
      })],
    });
    const sparkline = await screen.findByTestId('wishlist-row-still-sparkline');
    // No gradient block under a flat line.
    expect(within(sparkline).UNSAFE_queryAllByProps({ fill: expect.stringMatching(/^url\(/) })).toHaveLength(0);
    const line = within(sparkline).UNSAFE_getAllByProps({ strokeWidth: 1.5 })
      .find((node) => node.props.fill === 'none');
    // The 44pt chart's middle is y = 22.
    expect(String(line?.props.d)).toMatch(/^M 0 22 L [\d.]+ 22 L [\d.]+ 22$/);
    const [, y] = String(screen.getByTestId('wishlist-row-still-sparkline-reference').props.d).match(/^M 0 ([\d.]+) /) ?? [];
    expect(Number(y)).toBeGreaterThan(22);
    expect(Number(y)).toBeLessThan(40);
  });

  it('draws no target line on a row without a target', async () => {
    setup({
      favorites: [favorite({
        cardId: 'plain',
        name: 'Mew',
        favoritedAt: '2026-01-01T00:00:00.000Z',
        sparkPoints: [60, 56, 52],
      })],
    });
    expect(await screen.findByTestId('wishlist-row-plain-sparkline')).toBeTruthy();
    expect(screen.queryByTestId('wishlist-row-plain-sparkline-reference')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-plain-sparkline-reference-label', { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId('wishlist-row-plain-target-label')).toBeNull();
  });

  it('has no grid view and no view toggle — list only', async () => {
    setup();
    await screen.findByTestId('wishlist-row-close');
    expect(screen.queryByTestId('wishlist-view-toggle')).toBeNull();
    expect(screen.queryAllByTestId(/^wishlist-grid-tile-/)).toHaveLength(0);
  });

  it('orders closest-to-target first inside each state by default, no-target rows last', async () => {
    setup({
      favorites: [
        favorite({ cardId: 'far-30', name: 'A', marketPrice: 100, targetPriceCents: 7000 }),
        favorite({ cardId: 'none-a', name: 'C', marketPrice: 1 }),
        favorite({ cardId: 'close-9', name: 'B', marketPrice: 100, targetPriceCents: 9100 }),
        favorite({ cardId: 'far-15', name: 'D', marketPrice: 100, targetPriceCents: 8500 }),
        favorite({ cardId: 'close-2', name: 'E', marketPrice: 100, targetPriceCents: 9800 }),
        favorite({
          cardId: 'hit-under',
          name: 'F',
          marketPrice: 80,
          targetPriceCents: 9000,
          // Set while the price was above $90: a down target the price fell through.
          target: target({ state: 'hit', hitBy: 'market', direction: 'down', targetPriceCents: 9000 }),
        }),
        favorite({ cardId: 'hit-at', name: 'G', marketPrice: 90, targetPriceCents: 9000 }),
      ],
    });
    await screen.findByTestId('wishlist-row-close-2');
    const order = screen.getAllByTestId(/^wishlist-row-(far|close|none|hit)-[a-z0-9]+$/)
      .map((node) => node.props.testID);
    expect(order).toEqual([
      'wishlist-row-hit-under', 'wishlist-row-hit-at',
      'wishlist-row-close-2', 'wishlist-row-close-9',
      'wishlist-row-far-15', 'wishlist-row-far-30',
      // No target: below every watch that has one, even fetched earlier.
      'wishlist-row-none-a',
    ]);
  });

  it('marks close rows with a quiet left accent, and leaves far rows plain', async () => {
    setup();
    expect(await screen.findByTestId('wishlist-row-close-accent')).toBeTruthy();
    expect(screen.queryByTestId('wishlist-row-far-accent')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-none-accent')).toBeNull();
  });

  it('rolls the pill price', async () => {
    setup();
    // RollingNumber: one accessible element labelled with the value, digit strips inside.
    const price = await screen.findByTestId('wishlist-row-far-price');
    expect(price.props.accessibilityLabel).toBe('$52.00');
    expect(screen.getByTestId('wishlist-row-far-price-d0', { includeHiddenElements: true })).toBeTruthy();
  });

  it('renders a target set above the price as an up target: the gap to climb, no hit', async () => {
    setup({
      favorites: [
        favorite({
          cardId: 'rebecca',
          name: 'Rebecca',
          marketPrice: 122,
          targetPriceCents: 12800,
          sparkPoints: [120, 121, 122],
          target: target({ state: 'close', direction: 'up', targetPriceCents: 12800, distanceUsd: 6, distancePct: 4.9 }),
        }),
      ],
    });
    const row = await screen.findByTestId('wishlist-row-rebecca');
    await act(async () => {});
    expect(screen.queryByTestId('wishlist-row-rebecca-pill-hit-badge')).toBeNull();
    expect(screen.queryByTestId('wishlist-row-rebecca-hit-moment')).toBeNull();
    expect(Haptics.notificationAsync).not.toHaveBeenCalled();
    expect(row.props.accessibilityLabel).toMatch(/, target \$128, \$6 to go up$/);
    expect(row.props.accessibilityLabel).not.toMatch(/below/i);
    await act(async () => {
      fireEvent.press(screen.getByTestId('wishlist-column-header-mode'));
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('wishlist-pill-mode-menu-toTarget'));
    });
    await waitFor(() => expect(screen.getByTestId('wishlist-row-rebecca-pill-text')).toHaveTextContent(/^↑ \$6$/));
  });

  it('draws the target line in the Ekalight purple', () => {
    expect(colors.targetLine).toBe(colors.purple500);
    expect(colors.targetLine).toBe('#A54BFA');
  });

  describe('the one-time "Hit target" moment', () => {
    const OWNER_KEY = '@spotlight/watchlist/seen-hits/anonymous';

    it('shows once with a success haptic, then never again for the same owner', async () => {
      setup();
      expect(await screen.findByTestId('wishlist-row-hit-hit-moment')).toHaveTextContent(/^Hit target$/);
      expect(Haptics.notificationAsync).toHaveBeenCalledWith(Haptics.NotificationFeedbackType.Success);
      expect(screen.queryByTestId('wishlist-row-close-hit-moment')).toBeNull();
      await waitFor(() => expect(JSON.parse(mockStorage[OWNER_KEY] ?? '[]')).toEqual(['hit|']));

      screen.unmount();
      (Haptics.notificationAsync as jest.Mock).mockClear();
      setup();
      await screen.findByTestId('wishlist-row-hit');
      // Give the seen-set read a chance to land.
      await act(async () => {});
      expect(screen.queryByTestId('wishlist-row-hit-hit-moment')).toBeNull();
      expect(Haptics.notificationAsync).not.toHaveBeenCalled();
      // After the moment: no caption; the hit badge stays and the label says "At target".
      expect(screen.queryByTestId('wishlist-row-hit-target-label')).toBeNull();
      expect(screen.getByTestId('wishlist-row-hit-pill-hit-badge')).toBeTruthy();
      expect(screen.getByTestId('wishlist-row-hit').props.accessibilityLabel).toMatch(/, target \$40, At target$/);
    });

    it('a hit seen by ANOTHER owner still shows for this one', async () => {
      mockStorage['@spotlight/watchlist/seen-hits/someone-else'] = JSON.stringify(['hit|']);
      setup();
      expect(await screen.findByTestId('wishlist-row-hit-hit-moment')).toBeTruthy();
      expect(JSON.parse(mockStorage['@spotlight/watchlist/seen-hits/someone-else'])).toEqual(['hit|']);
    });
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
    // "No price yet" is spoken in the row label; there's no caption for it.
    expect((await screen.findByTestId('wishlist-row-unpriced')).props.accessibilityLabel)
      .toMatch(/, target \$40, No price yet$/);
    expect(screen.queryByTestId('wishlist-row-unpriced-target-label')).toBeNull();
    // No price → a neutral gray pill with a dash.
    expect(screen.getByTestId('wishlist-row-unpriced-price')).toHaveTextContent('—');
    expect(pillBorder('wishlist-row-unpriced-pill')).toBe(colors.gray500);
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
  describe('G2 columns + G3 header (Robinhood)', () => {
    const CHANGES: CardFavoriteEntry[] = [
      favorite({
        cardId: 'up',
        name: 'Abra',
        marketPrice: 52,
        targetPriceCents: 4600,
        sparkPoints: [48, 50, 52],
        change7dPct: -1.5,
        change30dPct: 8.33,
      }),
      favorite({
        cardId: 'down',
        name: 'Zubat',
        marketPrice: 39,
        targetPriceCents: 4000,
        sparkPoints: [45, 41, 39],
        change30dPct: -13.33,
        target: target({ state: 'hit', hitBy: 'market', direction: 'down', targetPriceCents: 4000 }),
      }),
      favorite({ cardId: 'flat', name: 'Bulbasaur', marketPrice: 10 }),
    ];
    const MODE_KEY = '@spotlight/watchlist/pill-mode/anonymous';

    it('gives the card column the most room, the chart the rest, the pill a fixed width', async () => {
      setup({ favorites: CHANGES });
      await screen.findByTestId('wishlist-row-up');
      const style = (id: string) => StyleSheet.flatten(screen.getByTestId(id).props.style);
      expect(style('wishlist-row-up-col-card')).toMatchObject({ flexBasis: 0, flexGrow: 45, flexShrink: 1, minWidth: 0 });
      expect(style('wishlist-row-up-col-chart')).toMatchObject({ flexBasis: 0, flexGrow: 35, flexShrink: 1, minWidth: 0 });
      expect(style('wishlist-row-up-col-pill')).toMatchObject({ flexGrow: 0, flexShrink: 0, width: 84, alignItems: 'flex-end' });
      // The header splits the same way, so labels sit over their columns.
      expect(style('wishlist-column-header-col-card')).toMatchObject({ flexBasis: 0, flexGrow: 45 });
      expect(style('wishlist-column-header-col-chart')).toMatchObject({ flexBasis: 0, flexGrow: 35 });
      expect(style('wishlist-column-header-col-pill')).toMatchObject({ alignItems: 'flex-end', minWidth: 84 });
    });

    it('draws the compact pill at a fixed 84 × 32, 1pt outline', async () => {
      setup({ favorites: CHANGES });
      await screen.findByTestId('wishlist-row-up-pill');
      for (const id of ['up', 'down', 'flat']) {
        expect(StyleSheet.flatten(screen.getByTestId(`wishlist-row-${id}-pill`).props.style))
          .toMatchObject({ width: 84, height: 32, borderWidth: 1, borderRadius: 8, borderCurve: 'continuous' });
      }
    });

    it('fits a long price in the fixed pill by shrinking the font, never truncating', async () => {
      setup({ favorites: [favorite({ cardId: 'big', name: 'Charizard', marketPrice: 16499.99 })] });
      const price = await screen.findByTestId('wishlist-row-big-price');
      expect(price.props.accessibilityLabel).toBe('$16,499.99');
      // Every glyph is rendered (rolling digits) at a reduced size.
      const glyphs = within(price).getAllByText(/[\d$,.]/, { includeHiddenElements: true });
      const sizes = glyphs.map((node) => StyleSheet.flatten(node.props.style)?.fontSize as number);
      expect(Math.max(...sizes)).toBeLessThan(15);
      expect(Math.min(...sizes)).toBeGreaterThanOrEqual(10.5);
    });

    it('labels the columns CARD · 1M CHART · PRICE', async () => {
      setup({ favorites: CHANGES });
      expect(await screen.findByTestId('wishlist-column-header-card')).toHaveTextContent('CARD');
      expect(screen.getByTestId('wishlist-column-header-chart')).toHaveTextContent('1M CHART');
      expect(screen.getByTestId('wishlist-column-header-mode-label')).toHaveTextContent('PRICE');
    });

    it('colours the pill by the 1M change: green up, red down, gray unknown', async () => {
      setup({ favorites: CHANGES });
      await screen.findByTestId('wishlist-row-up-pill');
      expect(pillBorder('wishlist-row-up-pill')).toBe(colors.green500);
      expect(pillBorder('wishlist-row-down-pill')).toBe(colors.red500);
      expect(pillBorder('wishlist-row-flat-pill')).toBe(colors.gray500);
      // The chart line takes the same window's colour.
      // Chart lines, in row order: Zubat (hit, down) then Abra (up); Bulbasaur has no chart.
      const lines = screen.UNSAFE_getAllByProps({ strokeWidth: 1.5 })
        .filter((node) => node.props.fill === 'none')
        .map((node) => node.props.stroke)
        .filter((stroke) => typeof stroke === 'string');
      expect(lines).toEqual([colors.red500, colors.green500]);
    });

    it('speaks the 1M change in the row label', async () => {
      setup({ favorites: CHANGES });
      expect((await screen.findByTestId('wishlist-row-up')).props.accessibilityLabel)
        .toBe('Abra, #4 · Base Set, $52.00, 1M +8.33%, target $46, $6 to drop');
    });

    it('tapping any pill flips every row: price → 7D % → 1M % → to target → price', async () => {
      setup({ favorites: CHANGES });
      await screen.findByTestId('wishlist-row-up-pill');
      const press = async (id: string) => {
        await act(async () => {
          fireEvent.press(screen.getByTestId(id));
        });
      };

      await press('wishlist-row-down-pill');
      expect(screen.getByTestId('wishlist-column-header-mode-label')).toHaveTextContent('7D %');
      expect(screen.getByTestId('wishlist-row-up-pill-text')).toHaveTextContent('−1.50%');
      expect(pillBorder('wishlist-row-up-pill')).toBe(colors.red500);
      // No 7D history → a gray dash.
      expect(screen.getByTestId('wishlist-row-down-pill-text')).toHaveTextContent('—');

      await press('wishlist-row-up-pill');
      expect(screen.getByTestId('wishlist-column-header-mode-label')).toHaveTextContent('1M %');
      expect(screen.getByTestId('wishlist-row-up-pill-text')).toHaveTextContent('+8.33%');
      expect(screen.getByTestId('wishlist-row-down-pill-text')).toHaveTextContent('−13.33%');

      await press('wishlist-row-flat-pill');
      expect(screen.getByTestId('wishlist-column-header-mode-label')).toHaveTextContent('TO TARGET');
      expect(screen.getByTestId('wishlist-row-up-pill-text')).toHaveTextContent(/^↓ \$6$/);
      expect(screen.getByTestId('wishlist-row-down-pill-text')).toHaveTextContent(/^Hit$/);
      expect(screen.getByTestId('wishlist-row-flat-pill-text')).toHaveTextContent('—');

      await press('wishlist-row-up-pill');
      expect(screen.getByTestId('wishlist-row-up-price').props.accessibilityLabel).toBe('$52.00');
    });

    it('picks a mode from the header menu and keeps it on device for this owner', async () => {
      setup({ favorites: CHANGES });
      await act(async () => {
        fireEvent.press(await screen.findByTestId('wishlist-column-header-mode'));
      });
      expect(screen.getByTestId('wishlist-pill-mode-menu-price').props.accessibilityState).toEqual({ selected: true });
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-pill-mode-menu-change7d'));
      });
      await waitFor(() => expect(screen.getByTestId('wishlist-column-header-mode-label')).toHaveTextContent('7D %'));
      expect(mockStorage[MODE_KEY]).toBe('change7d');

      // Next session for the same owner: read back from storage.
      screen.unmount();
      resetWatchPillModeForTests();
      setup({ favorites: CHANGES });
      await waitFor(() => expect(screen.getByTestId('wishlist-column-header-mode-label')).toHaveTextContent('7D %'));
    });

    it('ignores another owner\'s saved mode', async () => {
      mockStorage['@spotlight/watchlist/pill-mode/someone-else'] = 'change30d';
      setup({ favorites: CHANGES });
      await screen.findByTestId('wishlist-row-up');
      await act(async () => {});
      expect(screen.getByTestId('wishlist-column-header-mode-label')).toHaveTextContent('PRICE');
    });

    it('"To target" from the menu drops an A-Z sort: closest to target first', async () => {
      setup();
      await screen.findByTestId('wishlist-row-hit');
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-filter-az'));
      });
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-column-header-mode'));
      });
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-pill-mode-menu-toTarget'));
      });
      await waitFor(() => expect(screen.getByTestId('wishlist-column-header-mode-label')).toHaveTextContent('TO TARGET'));
      const order = screen.getAllByTestId(/^wishlist-row-(hit|close|far|none)$/).map((node) => node.props.testID);
      expect(order).toEqual(['wishlist-row-hit', 'wishlist-row-close', 'wishlist-row-far', 'wishlist-row-none']);
    });
  });
  /*
    Long-press menu (owner 2026-11-30, replaced swipe-to-remove/target, which
    fought the tab pager). Set/Edit target and Share wait for the menu's Modal
    to be gone; jest never drives iOS's native dismissal, so those run as
    Android, where the sheet's own timer reports it.
  */
  describe('row long-press menu', () => {
    const realOS = Platform.OS;

    afterEach(() => {
      Platform.OS = realOS;
    });

    async function openMenu(rowTestID: string) {
      await act(async () => {
        fireEvent(await screen.findByTestId(rowTestID), 'longPress');
      });
      return screen.findByTestId('watchlist-row-menu');
    }

    it('renders plain rows: no swipe wrapper, no menu until a long-press', async () => {
      setup();
      await screen.findByTestId('wishlist-row-far');
      expect(screen.queryAllByTestId(/^watchlist-swipe-/)).toHaveLength(0);
      expect(screen.queryByTestId('watchlist-row-menu')).toBeNull();
    });

    it('offers Set target, Share and Remove on a no-target row, with a haptic tick', async () => {
      setup();
      const menu = await openMenu('wishlist-row-none');
      expect(Haptics.impactAsync).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Medium);
      expect(within(menu).getByText('Bulbasaur')).toBeTruthy();
      expect(within(menu).getByTestId('watchlist-row-menu-target')).toHaveTextContent('SET TARGET…');
      expect(within(menu).getByTestId('watchlist-row-menu-share')).toHaveTextContent('SHARE');
      expect(within(menu).getByTestId('watchlist-row-menu-remove')).toHaveTextContent('REMOVE FROM WATCHLIST');
      // Opening the menu does not navigate.
      expect(push).not.toHaveBeenCalled();
    });

    it('says Edit target on a row that has one, and draws Remove in red', async () => {
      setup();
      const menu = await openMenu('wishlist-row-far');
      expect(within(menu).getByTestId('watchlist-row-menu-target')).toHaveTextContent('EDIT TARGET…');
      const removeLabel = within(screen.getByTestId('watchlist-row-menu-remove')).getByText('REMOVE FROM WATCHLIST');
      expect(StyleSheet.flatten(removeLabel.props.style).color).toBe(colors.deltaDownText);
    });

    it('Set target opens the sheet as a first-target prompt', async () => {
      Platform.OS = 'android';
      const { setCardFavoriteTarget } = setup();
      await openMenu('wishlist-row-none');
      await act(async () => {
        fireEvent.press(screen.getByTestId('watchlist-row-menu-target'));
      });
      fireEvent.changeText(await screen.findByTestId('wishlist-target-input'), '44');
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-target-save'));
      });
      expect(setCardFavoriteTarget).toHaveBeenCalledWith('none', 4400, { variant: null });
      expect(targetSetEvents()[0][1]).toMatchObject({ target_source: 'row_prompt' });
    });

    it('Edit target opens the sheet as an edit', async () => {
      Platform.OS = 'android';
      const { setCardFavoriteTarget } = setup();
      await openMenu('wishlist-row-far');
      await act(async () => {
        fireEvent.press(screen.getByTestId('watchlist-row-menu-target'));
      });
      fireEvent.changeText(await screen.findByTestId('wishlist-target-input'), '44');
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-target-save'));
      });
      expect(setCardFavoriteTarget).toHaveBeenCalledWith('far', 4400, { variant: null });
      expect(targetSetEvents()[0][1]).toMatchObject({ target_source: 'sheet' });
    });

    it('Share hands the native share sheet the card and a TCGplayer link', async () => {
      Platform.OS = 'android';
      const shareSpy = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
      try {
        setup();
        await openMenu('wishlist-row-far');
        await act(async () => {
          fireEvent.press(screen.getByTestId('watchlist-row-menu-share'));
        });
        await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
        const [payload] = shareSpy.mock.calls[0] as [{ message: string; url?: string }];
        expect(payload.message).toBe('Abra · #4 · Base Set');
        expect(payload.url).toContain('tcgplayer.com');
      } finally {
        shareSpy.mockRestore();
      }
    });

    it('Remove drops the row optimistically and logs the removal once the write lands', async () => {
      const setCardFavorite = jest.fn(async () => ({ cardId: 'far', isFavorite: false }));
      const repository = createTestSpotlightRepository({
        getCardFavorites: async () => MIXED,
        listDealAlerts: jest.fn(async () => ({ alerts: [], limit: 5, unseenCount: 0 })),
        setCardFavorite,
      });
      renderWithProviders(<WishlistScreen />, { spotlightRepository: repository });
      await openMenu('wishlist-row-far');
      await act(async () => {
        fireEvent.press(screen.getByTestId('watchlist-row-menu-remove'));
      });
      expect(setCardFavorite).toHaveBeenCalledWith('far', false, { variant: null });
      expect(screen.queryByTestId('wishlist-row-far')).toBeNull();
      expect(screen.getByTestId('wishlist-row-close')).toBeTruthy();
      await waitFor(() => {
        expect(capturePostHogEvent).toHaveBeenCalledWith('watchlist_item_removed', expect.objectContaining({
          count: 1,
          source: 'watchlist_row_menu',
        }));
      });
    });

    it('opens no menu in edit mode (a long-press is just a selection target then)', async () => {
      setup();
      await screen.findByTestId('wishlist-row-far');
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-header-edit'));
      });
      fireEvent(screen.getByTestId('wishlist-row-far'), 'longPress');
      expect(screen.queryByTestId('watchlist-row-menu')).toBeNull();
      expect(screen.getByTestId('wishlist-row-far').props.accessibilityActions).toBeUndefined();
    });

    it('keeps the menu\'s actions reachable without a long-press (VoiceOver)', async () => {
      setup();
      const row = await screen.findByTestId('wishlist-row-far');
      expect(row.props.accessibilityActions).toEqual([
        { name: 'activate' },
        { name: 'editTarget', label: 'Edit target' },
        { name: 'remove', label: 'Remove' },
      ]);
      expect(screen.getByTestId('wishlist-row-none').props.accessibilityActions)
        .toEqual(expect.arrayContaining([{ name: 'editTarget', label: 'Set target' }]));
    });

    it('tapping the "$40" tag edits the target without opening the card', async () => {
      setup({
        favorites: [favorite({ cardId: 'spark', name: 'Mew', marketPrice: 52, sparkPoints: [60, 56, 52], targetPriceCents: 4000 })],
      });
      const tag = await screen.findByTestId('wishlist-row-spark-sparkline-reference-label', { includeHiddenElements: true });
      expect(tag.props.hitSlop).toEqual(expect.objectContaining({ top: 12, bottom: 12 }));
      await act(async () => {
        fireEvent.press(tag);
      });
      expect(await screen.findByTestId('wishlist-target-sheet')).toBeTruthy();
      expect(push).not.toHaveBeenCalled();
      fireEvent.changeText(screen.getByTestId('wishlist-target-input'), '44');
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-target-save'));
      });
      expect(targetSetEvents()[0][1]).toMatchObject({ target_source: 'sheet' });
    });
  });
});
