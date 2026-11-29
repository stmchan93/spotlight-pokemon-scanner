import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState, Linking, StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';

import type { CardFavoriteEntry, DealAlert, DealAlertsPage } from '@spotlight/api-client';
import { colors, layout, radii, spacing, textStyles } from '@spotlight/design-system';

import { buildDealShareMessage, isDealAlertLive } from '@/features/wishlist/deal-radar';
import { WishlistScreen } from '@/features/wishlist/screens/wishlist-screen';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

// These tests are written against LIST view; the screen now opens in card view
// unless the user chose list, so serve that saved choice (as wishlist-screen-test does).
jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (key: string) =>
  key === '@spotlight/wishlist/view-mode' ? 'list' : null,
);

jest.mock('expo-router', () => ({
  useRouter: jest.fn(),
}));

let mockIsFocused = true;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => mockIsFocused,
}));

jest.mock('@/features/auth/use-guest-gate', () => ({
  useGuestGate: () => ({
    ensureGuestSession: jest.fn(),
    gate: (fn: () => void) => fn,
    isGuest: false,
    openLogin: jest.fn(),
  }),
}));

// The deal radar is gated on an access-gate flag that FAILS OPEN. The provider
// wraps the whole app at runtime; here the status is supplied directly.
let mockAccessStatus: { watchDealRadarEnabled?: boolean } | null = null;
jest.mock('@/features/auth/access-gate-provider', () => ({
  useAccessGate: () => ({ refresh: jest.fn(), state: 'allowed', status: mockAccessStatus }),
}));

jest.mock('@/features/social/dm-service', () => ({
  fetchConversations: jest.fn(async () => [
    {
      id: 'conversation-1',
      isGroup: false,
      lastMessageAt: null,
      lastMessagePreview: null,
      otherUser: {
        avatarUrl: null,
        displayName: 'Misty',
        handle: 'misty',
        isVerified: false,
      },
      otherUserId: 'recipient-1',
    },
  ]),
  findOrCreateDm: jest.fn(async () => 'conversation-1'),
  sendMessage: jest.fn(async () => true),
}));
jest.mock('@/features/profile/profile-service', () => ({
  searchUsers: jest.fn(async () => []),
}));

// The shared iconoir mock covers a fixed icon list; the band and header pull
// names outside it, which would otherwise render as `undefined`.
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

function buildFavoriteEntry(
  overrides: Partial<CardFavoriteEntry> & Pick<CardFavoriteEntry, 'cardId' | 'name'>,
): CardFavoriteEntry {
  const watchVariant = overrides.watchVariant ?? null;
  return {
    watchVariant,
    watchKey: `${overrides.cardId}|${watchVariant ?? ''}`,
    cardNumber: '#004/102',
    currencyCode: 'USD',
    favoritedAt: '2026-05-01T00:00:00.000Z',
    imageUrl: 'https://example.com/card.png',
    isOwned: false,
    largeImageUrl: null,
    marketPrice: 46,
    setName: 'Base Set',
    smallImageUrl: null,
    ...overrides,
  };
}

function buildDealAlert(overrides: Partial<DealAlert> = {}): DealAlert {
  return {
    baselineCents: 4600,
    cardId: 'charizard',
    cardName: 'Charizard',
    createdAt: '2026-09-18T00:00:00.000Z',
    imageUrl: null,
    discountPct: 26,
    id: 'deal-1',
    kind: 'under_added',
    listingId: 'listing-1',
    lowestSeenCents: null,
    tier: 'often',
    tierLabel: null,
    variantKey: null,
    marketCents: 4600,
    savingsCents: 1200,
    seenAt: null,
    tappedAt: null,
    totalCents: 3400,
    url: 'https://www.ebay.com/itm/123',
    verificationTier: 'scrydex',
    ...overrides,
  };
}

type DealRadarMocks = {
  listDealAlerts: jest.Mock;
  markDealAlertSeen: jest.Mock;
  markDealAlertTapped: jest.Mock;
  dismissDealAlert: jest.Mock;
  setCardFavoriteTarget: jest.Mock;
};

/**
 * A repository whose deal-radar methods are jest mocks.
 *
 * The four methods never throw in the real client (a failure is an empty page /
 * a null stamp / a `failed` status), so the mocks answer in those shapes rather
 * than rejecting.
 */
function buildRepository(options: {
  favorites?: CardFavoriteEntry[];
  page?: DealAlertsPage;
  setCardFavoriteTarget?: jest.Mock;
}) {
  const favorites = options.favorites
    ?? [buildFavoriteEntry({ cardId: 'charizard', name: 'Charizard' })];
  const page: DealAlertsPage = options.page ?? { alerts: [], limit: 5, unseenCount: 0 };
  const mocks: DealRadarMocks = {
    listDealAlerts: jest.fn(async () => page),
    // The real methods return the stamped alert; null means "unknown id".
    markDealAlertSeen: jest.fn(async (id: string) => ({
      ...(page.alerts.find((alert) => alert.id === id) ?? buildDealAlert({ id })),
      seenAt: '2026-09-19T00:00:00.000Z',
    })),
    markDealAlertTapped: jest.fn(async (id: string) => ({
      ...(page.alerts.find((alert) => alert.id === id) ?? buildDealAlert({ id })),
      tappedAt: '2026-09-19T00:00:00.000Z',
    })),
    dismissDealAlert: jest.fn(async () => true),
    setCardFavoriteTarget: options.setCardFavoriteTarget
      ?? jest.fn(async (cardId: string, targetPriceCents: number | null) => ({
        status: 'ok',
        target: {
          cardId,
          targetPriceCents,
          targetCurrency: targetPriceCents === null ? null : 'USD',
          targetSetAt: targetPriceCents === null ? null : '2026-09-19T00:00:00.000Z',
          targetTriggeredAt: null,
        },
      })),
  };

  const repository = createTestSpotlightRepository({
    getCardFavorites: async () => favorites,
    listDealAlerts: mocks.listDealAlerts,
    markDealAlertSeen: mocks.markDealAlertSeen,
    markDealAlertTapped: mocks.markDealAlertTapped,
    dismissDealAlert: mocks.dismissDealAlert,
    setCardFavoriteTarget: mocks.setCardFavoriteTarget,
  });

  return { mocks, repository };
}

function renderScreen(repository: ReturnType<typeof buildRepository>['repository']) {
  return renderWithProviders(<WishlistScreen />, { spotlightRepository: repository });
}

describe('Watchlist deal radar', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsFocused = true;
    mockAccessStatus = null;
    (useRouter as jest.Mock).mockReturnValue({
      back: jest.fn(),
      push: jest.fn(),
      replace: jest.fn(),
    });
  });

  describe('the band', () => {
    /*
      A deal push opens /wishlist, usually on an app that was already running.
      The band used to load only at mount, so a deal caught since then never
      appeared (staging, 2026-10-02: the Vulpix push).
    */
    it('re-reads deals when the tab comes back into view', async () => {
      const page: DealAlertsPage = { alerts: [], limit: 5, unseenCount: 0 };
      const { mocks, repository } = buildRepository({ page });
      const view = renderScreen(repository);
      await screen.findByText('Charizard');
      expect(screen.queryByTestId('wishlist-deal-band')).not.toBeOnTheScreen();

      mockIsFocused = false;
      view.rerender(<WishlistScreen />);
      page.alerts = [buildDealAlert()];
      page.unseenCount = 1;
      mockIsFocused = true;
      view.rerender(<WishlistScreen />);

      expect(await screen.findByTestId('wishlist-deal-row-deal-1')).toBeTruthy();
      expect(mocks.listDealAlerts).toHaveBeenCalledTimes(2);
    });

    it('re-reads deals when the app returns to the foreground on this tab', async () => {
      // react-native's jest preset already mocks AppState; read the listeners off it.
      const addListener = AppState.addEventListener as jest.Mock;
      const page: DealAlertsPage = { alerts: [], limit: 5, unseenCount: 0 };
      const { repository } = buildRepository({ page });
      renderScreen(repository);
      await screen.findByText('Charizard');

      page.alerts = [buildDealAlert()];
      page.unseenCount = 1;
      act(() => {
        addListener.mock.calls
          .filter(([type]) => type === 'change')
          .forEach(([, listener]) => listener('active'));
      });

      expect(await screen.findByTestId('wishlist-deal-row-deal-1')).toBeTruthy();
    });

    it('renders nothing at all when there are no deals', async () => {
      const { repository } = buildRepository({ page: { alerts: [], limit: 5, unseenCount: 0 } });
      renderScreen(repository);
      await screen.findByText('Charizard');

      // No empty card, no "no deals yet" box — the band appears only when it
      // has something to say.
      expect(screen.queryByTestId('wishlist-deal-band')).not.toBeOnTheScreen();
    });

    it('renders nothing when the radar flag is off, deals or not', async () => {
      mockAccessStatus = { watchDealRadarEnabled: false };
      const { mocks, repository } = buildRepository({
        page: { alerts: [buildDealAlert()], limit: 5, unseenCount: 1 },
      });
      renderScreen(repository);
      await screen.findByText('Charizard');

      expect(screen.queryByTestId('wishlist-deal-band')).not.toBeOnTheScreen();
      // And it does not even ask.
      expect(mocks.listDealAlerts).not.toHaveBeenCalled();
    });

    it('fails OPEN: a status with no flag on it still shows the band', async () => {
      mockAccessStatus = {};
      const { repository } = buildRepository({
        page: { alerts: [buildDealAlert()], limit: 5, unseenCount: 1 },
      });
      renderScreen(repository);

      expect(await screen.findByTestId('wishlist-deal-band')).toBeTruthy();
    });

    it('shows the watch price, then the list price in bold', async () => {
      const { repository } = buildRepository({
        page: { alerts: [buildDealAlert()], limit: 5, unseenCount: 1 },
      });
      renderScreen(repository);

      expect(await screen.findByTestId('wishlist-deal-watch-price-deal-1')).toHaveTextContent('Watch Price: $46.00');
      // No price/shipping split on this alert: the total, with nothing said about shipping.
      expect(screen.getByTestId('wishlist-deal-list-price-deal-1')).toHaveTextContent('List Price: $34.00', {
        exact: true,
      });
      expect(StyleSheet.flatten(screen.getByTestId('wishlist-deal-list-price-value-deal-1').props.style))
        .toMatchObject({
          color: colors.gray900,
          fontFamily: textStyles.labelStrong.fontFamily,
          fontSize: textStyles.labelStrong.fontSize,
        });
      expect(screen.getByTestId('wishlist-deal-row-deal-1').props.accessibilityLabel)
        .toBe('Charizard — Watch Price: $46.00. List Price: $34.00');
      expect(screen.getByTestId('wishlist-deal-discount-deal-1')).toHaveTextContent('26% off');
      // The unread state lives on the band, not on the social notification bell.
      expect(screen.getByTestId('wishlist-deal-band-unseen-dot')).toBeTruthy();
    });

    it('shows the item price plus shipping, so the number matches eBay', async () => {
      // Origin Forme Dialga V: $56 total = $50 item + $6 shipping.
      const { repository } = buildRepository({
        page: {
          alerts: [buildDealAlert({ priceCents: 5000, shippingCents: 600, totalCents: 5600 })],
          limit: 5,
          unseenCount: 1,
        },
      });
      renderScreen(repository);

      expect(await screen.findByTestId('wishlist-deal-list-price-deal-1'))
        .toHaveTextContent('List Price: $50.00 + $6.00 shipping');
      expect(screen.getByTestId('wishlist-deal-list-price-value-deal-1')).toHaveTextContent('$50.00', { exact: true });
      expect(screen.getByTestId('wishlist-deal-row-deal-1').props.accessibilityLabel)
        .toBe('Charizard — Watch Price: $46.00. List Price: $50.00 + $6.00 shipping');
    });

    it('says nothing about shipping when it is free', async () => {
      const { repository } = buildRepository({
        page: {
          alerts: [buildDealAlert({ priceCents: 3400, shippingCents: 0 })],
          limit: 5,
          unseenCount: 1,
        },
      });
      renderScreen(repository);

      expect(await screen.findByTestId('wishlist-deal-list-price-deal-1'))
        .toHaveTextContent('List Price: $34.00', { exact: true });
    });

    it('uses the baseline the listing was judged against as the watch price', async () => {
      const { repository } = buildRepository({
        page: {
          alerts: [
            buildDealAlert({ baselineCents: 4000, baselineSource: 'added', marketCents: 4600, savingsCents: 600 }),
            buildDealAlert({
              baselineCents: 4200,
              baselineSource: 'sales',
              id: 'deal-2',
              listingId: 'listing-2',
              savingsCents: 800,
            }),
          ],
          limit: 5,
          unseenCount: 2,
        },
      });
      renderScreen(repository);

      expect(await screen.findByTestId('wishlist-deal-watch-price-deal-1'))
        .toHaveTextContent('Watch Price: $40.00');
      expect(screen.getByTestId('wishlist-deal-watch-price-deal-2'))
        .toHaveTextContent('Watch Price: $42.00');
    });

    it('never shows a deal whose listing has ended or was swept as dead', async () => {
      const { repository } = buildRepository({
        page: {
          alerts: [
            buildDealAlert({ listingEndsAt: '2999-01-01T00:00:00+00:00' }),
            buildDealAlert({ id: 'deal-ended', listingEndsAt: '2000-01-01T00:00:00+00:00', listingId: 'l-2' }),
            buildDealAlert({ expiredAt: '2026-09-29T00:00:00+00:00', id: 'deal-expired', listingId: 'l-3' }),
          ],
          limit: 5,
          unseenCount: 3,
        },
      });
      renderScreen(repository);

      expect(await screen.findByTestId('wishlist-deal-row-deal-1')).toBeTruthy();
      expect(screen.queryByTestId('wishlist-deal-row-deal-ended')).toBeNull();
      expect(screen.queryByTestId('wishlist-deal-row-deal-expired')).toBeNull();
    });

    it('heads the band with the shared compact SectionHeader: "Deals", the unseen dot, then the count', async () => {
      const { repository } = buildRepository({
        page: { alerts: [buildDealAlert()], limit: 5, unseenCount: 1 },
      });
      renderScreen(repository);

      expect(await screen.findByTestId('wishlist-deal-band-header-title')).toHaveTextContent('Deals');
      expect(screen.getByTestId('wishlist-deal-band-header-count')).toHaveTextContent('1 listing caught');
      // Mixed type sizes share a baseline; the dot is centred inside that row.
      expect(StyleSheet.flatten(screen.getByTestId('wishlist-deal-band-header-title-row').props.style))
        .toMatchObject({ alignItems: 'baseline', flexDirection: 'row' });
      expect(StyleSheet.flatten(screen.getByTestId('wishlist-deal-band-header-title').props.style))
        .toMatchObject({ fontSize: 17 });
    });

    it('draws a deal row from the watchlist row\'s tokens and primitives', async () => {
      const { repository } = buildRepository({
        page: {
          alerts: [buildDealAlert({ tier: 'fewer', tierLabel: 'Fewer sales', variantKey: 'Holofoil' })],
          limit: 5,
          unseenCount: 1,
        },
      });
      renderScreen(repository);

      // Same art slot as `CardListRow`: 58x80, raw-art radius, continuous corners.
      const artFrame = StyleSheet.flatten(
        (await screen.findByTestId('wishlist-deal-art-frame-deal-1')).props.style,
      );
      expect(artFrame).toMatchObject({
        borderCurve: 'continuous',
        borderRadius: layout.inventoryArtRadiusRaw,
        height: layout.rowThumbnailHeight,
        width: layout.rowThumbnailWidth,
      });
      expect(artFrame.borderWidth).toBeUndefined();

      // `CardListRow` insets on a continuous-corner card.
      expect(StyleSheet.flatten(screen.getByTestId('wishlist-deal-card-deal-1').props.style)).toMatchObject({
        borderCurve: 'continuous',
        borderRadius: radii.md,
        paddingHorizontal: spacing.sm,
        padding: spacing.xs,
      });

      // Text roles match the list row: titleSmall name, gray600 Caption meta.
      expect(StyleSheet.flatten(screen.getByTestId('wishlist-deal-name-deal-1').props.style)).toMatchObject({
        fontFamily: textStyles.titleSmall.fontFamily,
        fontSize: textStyles.titleSmall.fontSize,
      });
      for (const id of [
        'wishlist-deal-printing-deal-1',
        'wishlist-deal-watch-price-deal-1',
        'wishlist-deal-list-price-deal-1',
      ]) {
        expect(StyleSheet.flatten(screen.getByTestId(id).props.style)).toMatchObject({
          color: colors.gray600,
          fontFamily: textStyles.caption.fontFamily,
          fontSize: textStyles.caption.fontSize,
        });
      }

      // Chips are the shared DeltaPill: green for the discount, neutral for the caveat.
      expect(StyleSheet.flatten(screen.getByTestId('wishlist-deal-discount-deal-1').props.style)).toMatchObject({
        backgroundColor: colors.deltaUpSurface,
        borderCurve: 'continuous',
      });
      expect(StyleSheet.flatten(screen.getByTestId('wishlist-deal-tier-deal-1').props.style)).toMatchObject({
        backgroundColor: colors.gray100,
        borderCurve: 'continuous',
      });

      // The swipe rail matches the watchlist row's Delete action.
      const dismiss = screen.getByTestId('wishlist-deal-dismiss-deal-1', { includeHiddenElements: true });
      expect(StyleSheet.flatten(dismiss.props.style)).toMatchObject({
        borderCurve: 'continuous',
        width: layout.swipeActionWidth,
      });
    });

    it('pluralizes the caught count', async () => {
      const { repository } = buildRepository({
        page: {
          alerts: [buildDealAlert(), buildDealAlert({ id: 'deal-2' })],
          limit: 5,
          unseenCount: 0,
        },
      });
      renderScreen(repository);

      expect(await screen.findByTestId('wishlist-deal-band-header-count')).toHaveTextContent('2 listings caught');
      expect(screen.queryByTestId('wishlist-deal-band-unseen-dot')).not.toBeOnTheScreen();
    });

    it('still renders a deal whose card has left the watchlist, naming it from the alert', async () => {
      // Un-watching a card must not silently delete the deal you were already
      // told about — the alert carries its own name and art for exactly this.
      const { repository } = buildRepository({
        favorites: [buildFavoriteEntry({ cardId: 'gengar', name: 'Gengar ex' })],
        page: {
          alerts: [buildDealAlert({ cardId: 'charizard', cardName: 'Charizard' })],
          limit: 5,
          unseenCount: 1,
        },
      });
      renderScreen(repository);
      await screen.findByText('Gengar ex');

      expect(screen.queryByTestId('wishlist-deal-band')).toBeOnTheScreen();
      expect(screen.getByText('Charizard')).toBeOnTheScreen();
    });

    it('drops only a deal with no name anywhere, since that row says nothing', async () => {
      const { repository } = buildRepository({
        favorites: [buildFavoriteEntry({ cardId: 'gengar', name: 'Gengar ex' })],
        page: {
          alerts: [buildDealAlert({ cardId: 'charizard', cardName: null })],
          limit: 5,
          unseenCount: 1,
        },
      });
      renderScreen(repository);
      await screen.findByText('Gengar ex');

      expect(screen.queryByTestId('wishlist-deal-band')).not.toBeOnTheScreen();
    });

    it('stays silent when the radar returns an empty page', async () => {
      // `listDealAlerts` never throws — a failed request IS an empty page — so
      // the empty page is the only failure shape the band has to handle.
      const repository = createTestSpotlightRepository({
        getCardFavorites: async () => [buildFavoriteEntry({ cardId: 'charizard', name: 'Charizard' })],
        listDealAlerts: async () => ({ alerts: [], limit: 5, unseenCount: 0 }),
      });
      renderScreen(repository);
      await screen.findByText('Charizard');

      expect(screen.queryByTestId('wishlist-deal-band')).not.toBeOnTheScreen();
    });
  });

  describe('honest deals (printing + liquidity tier)', () => {
    it('shows a new_low as "lowest we\'ve seen" with no percent, plus the printing and tier', async () => {
      const { repository } = buildRepository({
        page: {
          alerts: [
            buildDealAlert({
              discountPct: null,
              kind: 'new_low',
              lowestSeenCents: 12900,
              savingsCents: null,
              tier: 'rarely',
              tierLabel: 'Few sales',
              totalCents: 9500,
              variantKey: 'Reverse Holofoil',
            }),
          ],
          limit: 5,
          unseenCount: 1,
        },
      });
      renderScreen(repository);

      expect(await screen.findByTestId('wishlist-deal-watch-price-deal-1'))
        .toHaveTextContent("Lowest we've seen · usually $129+");
      expect(screen.getByTestId('wishlist-deal-list-price-deal-1')).toHaveTextContent('List Price: $95.00');
      expect(screen.queryByTestId('wishlist-deal-discount-deal-1')).not.toBeOnTheScreen();
      expect(screen.getByTestId('wishlist-deal-printing-deal-1')).toHaveTextContent('REVERSE HOLOFOIL');
      expect(screen.getByTestId('wishlist-deal-tier-deal-1')).toHaveTextContent('Few sales');
    });

    it('shows the tier label next to the percent for a thinner market', async () => {
      const { repository } = buildRepository({
        page: {
          alerts: [buildDealAlert({ tier: 'fewer', tierLabel: 'Fewer sales' })],
          limit: 5,
          unseenCount: 1,
        },
      });
      renderScreen(repository);

      expect(await screen.findByTestId('wishlist-deal-discount-deal-1')).toHaveTextContent('26% off');
      expect(screen.getByTestId('wishlist-deal-tier-deal-1')).toHaveTextContent('Fewer sales');
    });

    it('never shows a percent (or a tier chip) for tier none', async () => {
      const { repository } = buildRepository({
        page: {
          alerts: [buildDealAlert({ tier: 'none', tierLabel: 'Not enough sales to judge' })],
          limit: 5,
          unseenCount: 1,
        },
      });
      renderScreen(repository);

      await screen.findByTestId('wishlist-deal-headline-deal-1');
      expect(screen.queryByTestId('wishlist-deal-discount-deal-1')).not.toBeOnTheScreen();
      expect(screen.queryByTestId('wishlist-deal-tier-deal-1')).not.toBeOnTheScreen();
    });

    it('no tier chip for a liquid market', async () => {
      const { repository } = buildRepository({
        page: { alerts: [buildDealAlert()], limit: 5, unseenCount: 1 },
      });
      renderScreen(repository);

      await screen.findByTestId('wishlist-deal-discount-deal-1');
      expect(screen.queryByTestId('wishlist-deal-tier-deal-1')).not.toBeOnTheScreen();
      expect(screen.queryByTestId('wishlist-deal-printing-deal-1')).not.toBeOnTheScreen();
    });
  });

  describe('dismissing a deal', () => {
    it('swipe-left Dismiss removes the deal and tells the server', async () => {
      const { mocks, repository } = buildRepository({
        page: { alerts: [buildDealAlert()], limit: 5, unseenCount: 1 },
      });
      renderScreen(repository);

      const dismiss = await screen.findByTestId('wishlist-deal-dismiss-deal-1', {
        includeHiddenElements: true,
      });
      await act(async () => {
        fireEvent.press(dismiss);
      });

      expect(mocks.dismissDealAlert).toHaveBeenCalledWith('deal-1');
      expect(screen.queryByTestId('wishlist-deal-band')).not.toBeOnTheScreen();
    });
  });

  describe('seenAt and tappedAt', () => {
    it('marks a deal seen once when it first renders, and not again', async () => {
      const { mocks, repository } = buildRepository({
        page: { alerts: [buildDealAlert()], limit: 5, unseenCount: 1 },
      });
      renderScreen(repository);
      await screen.findByTestId('wishlist-deal-band');

      await waitFor(() => {
        expect(mocks.markDealAlertSeen).toHaveBeenCalledWith('deal-1');
      });

      // Re-render the band (a filter change re-renders the whole list header):
      // the mark is per-alert, not per-render.
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-filter-az'));
      });
      expect(mocks.markDealAlertSeen).toHaveBeenCalledTimes(1);
    });

    it('does not re-mark a deal the backend already recorded as seen', async () => {
      const { mocks, repository } = buildRepository({
        page: {
          alerts: [buildDealAlert({ seenAt: '2026-09-18T01:00:00.000Z' })],
          limit: 5,
          unseenCount: 0,
        },
      });
      renderScreen(repository);
      await screen.findByTestId('wishlist-deal-band');

      expect(mocks.markDealAlertSeen).not.toHaveBeenCalled();
      expect(screen.queryByTestId('wishlist-deal-band-unseen-dot')).not.toBeOnTheScreen();
    });

    it('writes tappedAt on every tap, and only then opens the listing', async () => {
      const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
      const { mocks, repository } = buildRepository({
        page: { alerts: [buildDealAlert()], limit: 5, unseenCount: 1 },
      });
      renderScreen(repository);

      const row = await screen.findByTestId('wishlist-deal-row-deal-1');
      await act(async () => {
        fireEvent.press(row);
      });

      /*
        `tappedAt` is what the deal radar's whole product decision is computed
        from, so the write is a requirement of the tap: it has to land BEFORE
        the listing URL takes the app out to the browser.
      */
      expect(mocks.markDealAlertTapped).toHaveBeenCalledWith('deal-1');
      expect(mocks.markDealAlertTapped.mock.invocationCallOrder[0])
        .toBeLessThan(openURL.mock.invocationCallOrder[0]);
      expect(openURL).toHaveBeenCalledWith('https://www.ebay.com/itm/123');

      openURL.mockRestore();
    });

    it('still opens the listing when the tap write does not land', async () => {
      const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as never);
      const { mocks, repository } = buildRepository({
        page: { alerts: [buildDealAlert()], limit: 5, unseenCount: 1 },
      });
      // null = unknown id or a failed request.
      mocks.markDealAlertTapped.mockResolvedValue(null);
      renderScreen(repository);

      const row = await screen.findByTestId('wishlist-deal-row-deal-1');
      await act(async () => {
        fireEvent.press(row);
      });

      expect(openURL).toHaveBeenCalledWith('https://www.ebay.com/itm/123');
      openURL.mockRestore();
    });
  });

  describe('sharing a caught deal', () => {
    it('sends the savings and the listing link through the in-app share sheet', async () => {
      const { repository } = buildRepository({
        page: { alerts: [buildDealAlert()], limit: 5, unseenCount: 1 },
      });
      renderScreen(repository);

      const shareButton = await screen.findByTestId('wishlist-deal-share-deal-1');
      await act(async () => {
        fireEvent.press(shareButton);
      });

      expect(await screen.findByTestId('wishlist-deal-share-sheet')).toBeTruthy();
      expect(screen.getByText('Send deal to')).toBeTruthy();

      const recipient = await screen.findByText('Misty');
      await act(async () => {
        fireEvent.press(recipient);
      });

      const { sendMessage } = jest.requireMock('@/features/social/dm-service');
      await waitFor(() => {
        expect(sendMessage).toHaveBeenCalledTimes(1);
      });

      /*
        TEXT, not a profile reference: the listing URL is the payload, and it
        has to be openable by the recipient outside the app. "$12.00 under" is
        the sentence that actually travels.
      */
      const [, body] = (sendMessage as jest.Mock).mock.calls[0];
      expect(body).toContain('Charizard');
      expect(body).toContain('$34.00');
      expect(body).toContain('$12.00 under the $46.00 market');
      expect(body).toContain('https://www.ebay.com/itm/123');
    });
  });

  describe('deal copy and liveness (pure)', () => {
    it('shares an added-price deal in the first person', () => {
      const body = buildDealShareMessage(
        buildDealAlert({ baselineCents: 4000, baselineSource: 'added', savingsCents: 600 }),
        { name: 'Charizard' },
      );
      expect(body).toContain('Charizard just listed at $34.00 — $6.00 below the $40.00 I added it at.');
    });

    it('names a legacy alert\'s baseline without claiming where it came from', () => {
      const body = buildDealShareMessage(buildDealAlert({ baselineCents: 4000, savingsCents: 600 }), null);
      expect(body).toContain('— $6.00 under $40.00.');
    });

    it('treats a swept or past-end listing as dead, and an unknown end as live', () => {
      const now = Date.parse('2026-09-29T12:00:00Z');
      expect(isDealAlertLive(buildDealAlert(), now)).toBe(true);
      expect(isDealAlertLive(buildDealAlert({ listingEndsAt: '2026-09-29T13:00:00+00:00' }), now)).toBe(true);
      expect(isDealAlertLive(buildDealAlert({ listingEndsAt: '2026-09-29T11:00:00+00:00' }), now)).toBe(false);
      expect(isDealAlertLive(buildDealAlert({ expiredAt: '2026-09-29T10:00:00+00:00' }), now)).toBe(false);
    });
  });

  describe('target price', () => {
    it('sets a target from a long-press on the row, and shows it once saved', async () => {
      const { mocks, repository } = buildRepository({});
      renderScreen(repository);

      const row = await screen.findByTestId('wishlist-row-charizard');
      await act(async () => {
        fireEvent(row, 'longPress');
      });

      const input = await screen.findByTestId('wishlist-target-input');
      fireEvent.changeText(input, '40');
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-target-save'));
      });

      // Whole cents over the wire — `targetPriceCents`, not the dollars the
      // row's market price is in.
      expect(mocks.setCardFavoriteTarget).toHaveBeenCalledWith('charizard', 4000, { variant: null });
      // Sheet closes, and the row now carries the target.
      await waitFor(() => {
        expect(screen.queryByTestId('wishlist-target-sheet')).not.toBeOnTheScreen();
      });
      // The row's distance footer: $46 market vs a $40 target.
      expect(await screen.findByTestId('wishlist-row-charizard-target-label')).toHaveTextContent('Target $40');
      expect(screen.getByTestId('wishlist-row-charizard-distance-label')).toHaveTextContent('$6 away · 13%');
    });

    it('clears a target by sending null', async () => {
      const { mocks, repository } = buildRepository({});
      renderScreen(repository);

      const row = await screen.findByTestId('wishlist-row-charizard');
      await act(async () => {
        fireEvent(row, 'longPress');
      });
      const clearButton = await screen.findByTestId('wishlist-target-clear');
      await act(async () => {
        fireEvent.press(clearButton);
      });

      expect(mocks.setCardFavoriteTarget).toHaveBeenCalledWith('charizard', null, { variant: null });
    });

    it('explains the server 404 as "not on your watchlist", never as an error', async () => {
      // The write does not throw: `not_watchlisted` IS the 404.
      const setCardFavoriteTarget = jest.fn(async () => ({
        status: 'not_watchlisted',
        target: null,
      }));
      const { repository } = buildRepository({ setCardFavoriteTarget });
      renderScreen(repository);

      const row = await screen.findByTestId('wishlist-row-charizard');
      await act(async () => {
        fireEvent(row, 'longPress');
      });
      fireEvent.changeText(await screen.findByTestId('wishlist-target-input'), '40');
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-target-save'));
      });

      const message = await screen.findByTestId('wishlist-target-message');
      expect(message).toHaveTextContent(
        "Charizard isn't on your watchlist any more, so there's nothing to set a target on.",
      );
      // The sheet stays open on a failure, so the user sees why.
      expect(screen.getByTestId('wishlist-target-sheet')).toBeTruthy();
    });

    it('puts a set target in the distance footer, not on the condition or footnote line', async () => {
      const { repository } = buildRepository({
        favorites: [buildFavoriteEntry({
          cardId: 'charizard',
          conditionLabel: 'Near Mint',
          name: 'Charizard',
          targetPriceCents: 4000,
        })],
      });
      renderScreen(repository);

      expect(await screen.findByTestId('wishlist-row-charizard-target-label')).toHaveTextContent('Target $40');
      expect(screen.queryByTestId('wishlist-row-charizard-footnote')).toBeNull();
      // The condition line says only what lane the price resolved on. It used
      // to carry both as "Near Mint · Target $40.00", which read as one claim
      // about the copy instead of two unrelated facts.
      expect(screen.getByText('NEAR MINT')).toBeTruthy();
      expect(screen.queryByText('NEAR MINT · TARGET $40.00')).toBeNull();
    });

    it('opens the sheet from a long-press in GRID view too, and shows the target on the tile', async () => {
      const { mocks, repository } = buildRepository({});
      renderScreen(repository);
      await screen.findByTestId('wishlist-row-charizard');

      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-view-toggle'));
      });
      const tile = await screen.findByTestId('wishlist-grid-tile-charizard');

      // Same gesture as list view — card view had no way to reach the sheet at
      // all, so a target could only be set from one of the two views.
      await act(async () => {
        fireEvent(tile, 'longPress');
      });
      fireEvent.changeText(await screen.findByTestId('wishlist-target-input'), '40');
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-target-save'));
      });

      expect(mocks.setCardFavoriteTarget).toHaveBeenCalledWith('charizard', 4000, { variant: null });
      // The tile shows the target it just set — otherwise card view would be
      // write-only for targets.
      expect(await screen.findByTestId('wishlist-grid-tile-charizard-state')).toHaveTextContent('Watching');
      expect(screen.getByTestId('wishlist-grid-tile-charizard-distance-label')).toHaveTextContent('$6 away · 13%');
    });

    it('suppresses BOTH long-press entry points in multi-select edit mode', async () => {
      const { mocks, repository } = buildRepository({});
      renderScreen(repository);

      // List view first: in edit mode the row is a selection target and the
      // bottom edit bar owns the screen.
      const row = await screen.findByTestId('wishlist-row-charizard');
      await act(async () => {
        fireEvent.press(await screen.findByTestId('wishlist-header-edit'));
      });
      await act(async () => {
        fireEvent(row, 'longPress');
      });
      expect(screen.queryByTestId('wishlist-target-sheet')).not.toBeOnTheScreen();

      // Grid view, still in edit mode: same answer.
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-view-toggle'));
      });
      const tile = await screen.findByTestId('wishlist-grid-tile-charizard');
      await act(async () => {
        fireEvent(tile, 'longPress');
      });
      expect(screen.queryByTestId('wishlist-target-sheet')).not.toBeOnTheScreen();
      expect(mocks.setCardFavoriteTarget).not.toHaveBeenCalled();
    });

    it('refuses a non-price instead of sending garbage cents', async () => {
      const { mocks, repository } = buildRepository({});
      renderScreen(repository);

      const row = await screen.findByTestId('wishlist-row-charizard');
      await act(async () => {
        fireEvent(row, 'longPress');
      });
      fireEvent.changeText(await screen.findByTestId('wishlist-target-input'), 'soon');
      await act(async () => {
        fireEvent.press(screen.getByTestId('wishlist-target-save'));
      });

      expect(mocks.setCardFavoriteTarget).not.toHaveBeenCalled();
      expect(await screen.findByTestId('wishlist-target-message')).toBeTruthy();
    });
  });
});
