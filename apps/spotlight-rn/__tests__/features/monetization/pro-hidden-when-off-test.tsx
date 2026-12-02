import { act, screen } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';

import type { CardFavoriteEntry, ProEntitlements } from '@spotlight/api-client';
import ProPaywallRoute from '@/app/(sheet)/pro';
import { __resetProEntitlementsForTests } from '@/features/monetization/pro-entitlement-store';
import { WishlistScreen } from '@/features/wishlist/screens/wishlist-screen';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

// Payments on hold (2026-12-01): no Pro UI and no way to the paywall unless the
// server's paywall flag is on. These cover the surfaces not in pro-gates-screens-test.

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useRouter: jest.fn(),
  useLocalSearchParams: () => ({ source: 'settings' }),
}));
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('@/features/auth/access-gate-provider', () => ({
  useAccessGate: () => ({ refresh: jest.fn(), state: 'allowed', status: null }),
}));
jest.mock('@/features/auth/use-guest-gate', () => ({
  useGuestGate: () => ({
    ensureGuestSession: jest.fn(),
    gate: (fn: () => void) => fn,
    isGuest: false,
    openLogin: jest.fn(),
  }),
}));
jest.mock('@/features/monetization/screens/paywall-screen', () => ({
  PaywallScreen: () => {
    const { Text: MockText } = jest.requireActual('react-native');
    return <MockText testID="paywall-screen">paywall</MockText>;
  },
}));
jest.mock('iconoir-react-native', () => {
  const React = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return new Proxy({}, {
    get: (_target, name: string) => {
      const Component = (props: Record<string, unknown>) => React.createElement(View, { ...props, testID: props.testID ?? `iconoir-${String(name)}` });
      return Component;
    },
  });
});
jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async () => null);

const push = jest.fn();
const back = jest.fn();
const replace = jest.fn();

function entitlements(paywallEnabled: boolean): ProEntitlements {
  return {
    pro: false,
    source: null,
    expiresAt: null,
    paywallEnabled,
    limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3 },
    usage: { chatToday: 0, priceAlertCards: 0 },
  };
}

beforeEach(() => {
  __resetProEntitlementsForTests();
  (useRouter as jest.Mock).mockReturnValue({ push, back, replace, canGoBack: () => true });
});

afterEach(() => {
  jest.clearAllMocks();
});

describe('/pro route', () => {
  it('flag off: closes without showing the paywall', async () => {
    renderWithProviders(<ProPaywallRoute />, {
      spotlightRepository: createTestSpotlightRepository({ getEntitlements: async () => entitlements(false) }),
    });
    await act(async () => {});
    expect(screen.queryByTestId('paywall-screen')).toBeNull();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('flag off with nothing to go back to: replaces with home', async () => {
    (useRouter as jest.Mock).mockReturnValue({ push, back, replace, canGoBack: () => false });
    renderWithProviders(<ProPaywallRoute />, {
      spotlightRepository: createTestSpotlightRepository({ getEntitlements: async () => entitlements(false) }),
    });
    await act(async () => {});
    expect(back).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith('/');
  });

  it('flag on: shows the paywall', async () => {
    renderWithProviders(<ProPaywallRoute />, {
      spotlightRepository: createTestSpotlightRepository({ getEntitlements: async () => entitlements(true) }),
    });
    expect(await screen.findByTestId('paywall-screen')).toBeTruthy();
    expect(back).not.toHaveBeenCalled();
  });
});

describe('Watchlist alert-locked rows', () => {
  const lockedEntry: CardFavoriteEntry = {
    cardId: 'sm7-1',
    watchVariant: null,
    watchKey: 'sm7-1|',
    name: 'Treecko',
    cardNumber: '001/096',
    setName: 'Celestial Storm',
    imageUrl: 'https://example.com/card.png',
    smallImageUrl: null,
    largeImageUrl: null,
    marketPrice: 12,
    currencyCode: 'USD',
    favoritedAt: '2026-11-01T00:00:00Z',
    isOwned: false,
    targetPriceCents: 1000,
    alertsLocked: true,
  };

  function renderWatchlist(paywallEnabled: boolean) {
    renderWithProviders(<WishlistScreen />, {
      spotlightRepository: createTestSpotlightRepository({
        getCardFavorites: async () => [{ ...lockedEntry }],
        getEntitlements: async () => entitlements(paywallEnabled),
      }),
    });
  }

  it('flag on: the server-locked row shows the Pro note', async () => {
    renderWatchlist(true);
    expect(await screen.findByText('Alert paused · Pro')).toBeTruthy();
  });

  it('flag off: the same row shows no Pro note', async () => {
    renderWatchlist(false);
    expect(await screen.findByText('Treecko')).toBeTruthy();
    await act(async () => {});
    expect(screen.queryByText(/Pro/)).toBeNull();
  });
});
