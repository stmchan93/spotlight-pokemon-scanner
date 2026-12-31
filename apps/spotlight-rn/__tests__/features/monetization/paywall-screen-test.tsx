import { NavigationContext } from '@react-navigation/native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { useRouter } from 'expo-router';
import { AppState, Keyboard, Linking, Text, type AppStateStatus } from 'react-native';

import type { ProEntitlements, SpotlightRepository } from '@spotlight/api-client';
import { openLegalUrl } from '@/features/auth/legal-links';
import { __resetProEntitlementsForTests, setRevenueCatPro } from '@/features/monetization/pro-entitlement-store';
import * as purchases from '@/features/monetization/purchases';
import type { PaywallPackage } from '@/features/monetization/purchases';
import { createRevenueCatPaywall, type RevenueCatPaywallProps } from '@/features/monetization/revenuecat-paywall';
import {
  PaywallScreen,
  annualSavingsPercent,
  priceSummary,
  trialFreeText,
  type PaywallServices,
} from '@/features/monetization/screens/paywall-screen';
import { useProGate } from '@/features/monetization/use-pro-entitlement';
import { useAuth } from '@/providers/auth-provider';

import { fakeScreenNavigation } from '../../../test-support/fake-screen-navigation';
import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';

jest.mock('expo-router', () => ({ useRouter: jest.fn() }));
jest.mock('@/providers/auth-provider', () => ({ useAuth: jest.fn() }));
jest.mock('@/features/auth/legal-links', () => ({
  PRIVACY_POLICY_URL: 'https://ekalight.com/privacy/',
  TERMS_OF_USE_URL: 'https://ekalight.com/terms/',
  openLegalUrl: jest.fn(),
}));
const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));

const PACKAGES: PaywallPackage[] = [
  { id: 'annual', kind: 'annual', title: 'Annual', priceString: '$29.99', periodSuffix: '/yr', trialText: '7-day free trial', priceAmount: 29.99 },
  { id: 'monthly', kind: 'monthly', title: 'Monthly', priceString: '$3.99', periodSuffix: '/mo', trialText: null, priceAmount: 3.99 },
];

function entitlements(overrides: Partial<ProEntitlements> = {}): ProEntitlements {
  return {
    pro: false,
    source: null,
    expiresAt: null,
    paywallEnabled: true,
    limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3 },
    usage: { chatToday: 0, priceAlertCards: 0 },
    ...overrides,
  };
}

function services(overrides: Partial<PaywallServices> = {}): Partial<PaywallServices> {
  return {
    availability: () => 'available',
    loadPackages: jest.fn(async () => PACKAGES),
    purchase: jest.fn(async () => ({ status: 'purchased', pro: true, trial: true }) as const),
    restore: jest.fn(async () => ({ status: 'restored', pro: false }) as const),
    managementUrl: jest.fn(async () => null),
    appEnv: () => 'production',
    ...overrides,
  };
}

const push = jest.fn();

function mockAuth(isGuest = false) {
  (useAuth as jest.Mock).mockReturnValue({
    currentSession: isGuest ? null : { user: { id: 'user-1' } },
    currentUser: isGuest ? null : { id: 'user-1' },
    ensureGuestSession: jest.fn(),
    isGuest,
  });
}

function renderPaywall(
  paywallServices: Partial<PaywallServices>,
  repository: SpotlightRepository = createTestSpotlightRepository({ getEntitlements: async () => entitlements() }),
) {
  return renderWithProviders(
    <PaywallScreen onClose={jest.fn()} services={paywallServices} source="compare_graders" />,
    { spotlightRepository: repository },
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  __resetProEntitlementsForTests();
  (useRouter as jest.Mock).mockReturnValue({ back: jest.fn(), push });
  mockAuth();
});

describe('PaywallScreen', () => {
  it('lists the Pro benefits and the offering with store prices, billing and savings', async () => {
    renderPaywall(services());
    await screen.findByTestId('paywall-ready');
    expect(screen.getByText('Ekalight Pro')).toBeTruthy();
    expect(screen.getByText('Compare every grader')).toBeTruthy();
    expect(screen.getByTestId('paywall-package-annual-price').props.children).toBe('$29.99');
    expect(screen.getByTestId('paywall-package-annual-billing').props.children).toBe('Billed yearly');
    expect(screen.getByTestId('paywall-package-monthly-price').props.children).toBe('$3.99');
    expect(screen.getByTestId('paywall-package-monthly-billing').props.children).toBe('Billed monthly');
    // 1 - 29.99 / (3.99 * 12) = 37%
    expect(screen.getByText('Save 37%')).toBeTruthy();
    expect(screen.queryByTestId('paywall-package-monthly-save')).toBeNull();
    expect(screen.getByTestId('paywall-package-annual').props.accessibilityState?.checked).toBe(true);
    expect(screen.getByText('Try 7 days free')).toBeTruthy();
    expect(screen.getByTestId('paywall-cta-note').props.children).toBe('7 days free, then $29.99 a year. Cancel anytime.');
    expect(screen.getByTestId('paywall-restore')).toBeTruthy();
    expect(mockCapture).toHaveBeenCalledWith('paywall_viewed', { source: 'compare_graders' });
    expect(screen.queryByText(/wishlist/i)).toBeNull();
  });

  it('our own page leads with the headline for the new moments, then with Pro once bought', async () => {
    renderWithProviders(
      <PaywallScreen
        headline="You have 1 more best bet to find" onClose={jest.fn()} services={services()} source="grading_candidate_check"
      />,
      { spotlightRepository: createTestSpotlightRepository({ getEntitlements: async () => entitlements() }) },
    );
    await screen.findByTestId('paywall-ready');
    expect(screen.getByTestId('paywall-title')).toHaveTextContent('You have 1 more best bet to find');
    expect(screen.getByTestId('paywall-product')).toHaveTextContent('Ekalight Pro');
    expect(screen.getByTestId('paywall-subtitle')).toHaveTextContent('See which cards to grade and how much you could make.');
    await act(async () => {
      fireEvent.press(screen.getByTestId('paywall-purchase'));
    });
    await screen.findByTestId('paywall-active');
    expect(screen.getByTestId('paywall-title')).toHaveTextContent('Ekalight Pro');
    expect(screen.queryByTestId('paywall-product')).toBeNull();
  });

  it('keeps today\'s title and subtitle for the other sources', async () => {
    renderPaywall(services());
    await screen.findByTestId('paywall-ready');
    expect(screen.getByTestId('paywall-title')).toHaveTextContent('Ekalight Pro');
    expect(screen.getByTestId('paywall-subtitle')).toHaveTextContent("Don't waste money grading the wrong cards.");
    expect(screen.queryByTestId('paywall-product')).toBeNull();
  });

  it('sells a lifetime plan as one payment, with no renewal line', async () => {
    const lifetime: PaywallPackage = { id: 'life', kind: 'lifetime', title: 'Lifetime', priceString: '$99.99', periodSuffix: null, trialText: null };
    renderPaywall(services({ loadPackages: jest.fn(async () => [...PACKAGES, lifetime]) }));
    await screen.findByTestId('paywall-ready');
    expect(screen.getByTestId('paywall-disclosure')).toBeTruthy();
    fireEvent.press(screen.getByTestId('paywall-package-lifetime'));
    expect(screen.getByTestId('paywall-cta-note').props.children).toBe('$99.99 once. Yours for good.');
    expect(screen.queryByTestId('paywall-disclosure')).toBeNull();
  });

  it('expands and collapses the full feature list', async () => {
    renderPaywall(services());
    await screen.findByTestId('paywall-ready');
    expect(screen.queryByTestId('paywall-features')).toBeNull();
    fireEvent.press(screen.getByText('See everything included'));
    expect(screen.getByTestId('paywall-features')).toBeTruthy();
    expect(screen.getByText('Compare graders')).toBeTruthy();
    expect(screen.getByText('Grade my collection')).toBeTruthy();
    fireEvent.press(screen.getByText('Hide the full list'));
    expect(screen.queryByTestId('paywall-features')).toBeNull();
  });

  it('switches the CTA and price line with the picked package', async () => {
    renderPaywall(services());
    await screen.findByTestId('paywall-ready');
    fireEvent.press(screen.getByTestId('paywall-package-monthly'));
    expect(screen.getByText('Subscribe')).toBeTruthy();
    expect(screen.getByTestId('paywall-cta-note').props.children).toBe('$3.99 a month. Cancel anytime.');
  });

  it('logs the package a user taps, and on close how long it was open with the plan picked', async () => {
    const view = renderPaywall(services());
    await screen.findByTestId('paywall-ready');
    fireEvent.press(screen.getByTestId('paywall-package-monthly'));
    expect(mockCapture).toHaveBeenCalledWith('paywall_package_selected', { source: 'compare_graders', package: 'monthly' });
    expect(mockCapture).not.toHaveBeenCalledWith('paywall_dismissed', expect.anything());

    view.unmount();
    expect(mockCapture).toHaveBeenCalledWith('paywall_dismissed', {
      source: 'compare_graders',
      package: 'monthly',
      seconds_open: expect.any(Number),
      purchased: false,
    });
  });

  it('marks the dismiss as purchased after a completed purchase', async () => {
    const view = renderPaywall(services());
    await screen.findByTestId('paywall-ready');
    await act(async () => {
      fireEvent.press(screen.getByTestId('paywall-purchase'));
    });
    view.unmount();
    expect(mockCapture).toHaveBeenCalledWith('paywall_dismissed', expect.objectContaining({ package: 'annual', purchased: true }));
  });

  it('hides the savings badge when the store gives no numeric prices', async () => {
    const bare = PACKAGES.map(({ priceAmount: _unused, ...pkg }) => pkg);
    renderPaywall(services({ loadPackages: jest.fn(async () => bare) }));
    await screen.findByTestId('paywall-ready');
    expect(screen.queryByTestId('paywall-package-annual-save')).toBeNull();
  });

  it('buys the picked package, logs it, and shows Pro as active', async () => {
    const paywallServices = services();
    renderPaywall(paywallServices);
    await screen.findByTestId('paywall-ready');
    await act(async () => {
      fireEvent.press(screen.getByTestId('paywall-purchase'));
    });
    expect(paywallServices.purchase).toHaveBeenCalledWith('annual');
    expect(mockCapture).toHaveBeenCalledWith('purchase_started', { package: 'annual' });
    expect(mockCapture).toHaveBeenCalledWith('purchase_completed', { package: 'annual', trial: true });
    await screen.findByTestId('paywall-active');
  });

  it.each([['our own'], ['the RevenueCat']])('buying on %s paywall makes the page underneath Pro at once, with the server still behind', async (which) => {
    let hosted: RevenueCatPaywallProps | null = null;
    const FakeHosted = (props: RevenueCatPaywallProps) => {
      hosted = props;
      return null;
    };
    function PageUnderneath() {
      const { gateActive, isPro } = useProGate();
      return <Text testID="underneath">{isPro && !gateActive ? 'pro' : 'free'}</Text>;
    }
    renderWithProviders(
      <>
        <PageUnderneath />
        <PaywallScreen
          onClose={jest.fn()}
          services={services(which === 'our own' ? {} : { hostedPaywall: () => FakeHosted })}
          source="grading_candidates"
        />
      </>,
      {
        spotlightRepository: createTestSpotlightRepository({
          // The webhook hasn't landed: every server read still says free.
          getEntitlements: async () => entitlements(),
          refreshEntitlements: async () => entitlements(),
        }),
      },
    );
    await screen.findByTestId(which === 'our own' ? 'paywall-ready' : 'paywall-hosted');
    expect(screen.getByTestId('underneath')).toHaveTextContent('free');
    await act(async () => {
      if (which === 'our own') {
        fireEvent.press(screen.getByTestId('paywall-purchase'));
      } else {
        hosted?.onPurchaseCompleted(true);
      }
    });
    expect(screen.getByTestId('underneath')).toHaveTextContent('pro');
  });

  it('logs a cancel as purchase_failed and stays on the offer', async () => {
    renderPaywall(services({ purchase: jest.fn(async () => ({ status: 'cancelled' }) as const) }));
    await screen.findByTestId('paywall-ready');
    await act(async () => {
      fireEvent.press(screen.getByTestId('paywall-purchase'));
    });
    expect(mockCapture).toHaveBeenCalledWith('purchase_failed', { reason: 'cancelled' });
    expect(screen.getByTestId('paywall-ready')).toBeTruthy();
    expect(screen.queryByTestId('paywall-notice')).toBeNull();
  });

  it('restores purchases and says so when nothing was found', async () => {
    const paywallServices = services();
    renderPaywall(paywallServices);
    await screen.findByTestId('paywall-ready');
    await act(async () => {
      fireEvent.press(screen.getByTestId('paywall-restore'));
    });
    expect(paywallServices.restore).toHaveBeenCalled();
    expect(mockCapture).toHaveBeenCalledWith('purchase_restored', { pro: false });
    expect(screen.getByTestId('paywall-notice')).toBeTruthy();
  });

  it('offers a retry when the offering cannot load', async () => {
    const loadPackages = jest.fn<Promise<PaywallPackage[] | null>, []>(async () => null);
    renderPaywall(services({ loadPackages }));
    await screen.findByTestId('paywall-error');
    loadPackages.mockResolvedValueOnce(PACKAGES);
    await act(async () => {
      fireEvent.press(screen.getByTestId('paywall-retry'));
    });
    await screen.findByTestId('paywall-ready');
  });

  it('says plans are not available yet (not a connection error) when the store has none', async () => {
    renderPaywall(services({ loadPackages: jest.fn<Promise<PaywallPackage[] | null>, []>(async () => []) }));
    await screen.findByTestId('paywall-no-plans');
    expect(screen.queryByTestId('paywall-error')).toBeNull();
    expect(screen.getByText("Plans aren't available yet")).toBeTruthy();
  });

  it('asks guests to sign in instead of selling', async () => {
    mockAuth(true);
    const paywallServices = services();
    renderPaywall(paywallServices);
    fireEvent.press(await screen.findByTestId('paywall-sign-in'));
    expect(push).toHaveBeenCalledWith('/login');
    expect(paywallServices.loadPackages).not.toHaveBeenCalled();
    expect(screen.queryByTestId('paywall-restore')).toBeNull();
  });

  it('production without the native module: not available, nothing sold or granted', async () => {
    const paywallServices = services({ availability: () => 'no_module', appEnv: () => 'production' });
    renderPaywall(paywallServices);
    await screen.findByTestId('paywall-unavailable');
    expect(screen.getByText("Pro isn't available in this build yet")).toBeTruthy();
    expect(screen.queryByTestId('paywall-preview')).toBeNull();
    expect(screen.queryByTestId('paywall-purchase')).toBeNull();
    expect(screen.queryByTestId('paywall-restore')).toBeNull();
    expect(screen.queryByTestId('paywall-active')).toBeNull();
    expect(paywallServices.loadPackages).not.toHaveBeenCalled();
  });

  it.each(['staging', 'development'])('%s without the native module: a disabled preview with placeholder prices', async (appEnv) => {
    const paywallServices = services({ availability: () => 'no_key', appEnv: () => appEnv });
    renderPaywall(paywallServices);
    await screen.findByTestId('paywall-preview');
    expect(screen.getByTestId('paywall-preview-banner')).toBeTruthy();
    expect(screen.getByText('Purchases arrive with the next build')).toBeTruthy();
    expect(screen.getByTestId('paywall-package-monthly-price').props.children).toBe('$X.XX');
    expect(screen.getByTestId('paywall-package-annual-price').props.children).toBe('$XX.XX');
    expect(screen.getByTestId('paywall-cta-note').props.children).toBe('7 days free, then $XX.XX a year. Cancel anytime.');
    expect(screen.queryByTestId('paywall-package-annual-save')).toBeNull();
    expect(screen.getByTestId('paywall-purchase').props.accessibilityState?.disabled).toBe(true);
    expect(screen.queryByTestId('paywall-restore')).toBeNull();
    expect(screen.queryByTestId('paywall-unavailable')).toBeNull();
    expect(paywallServices.purchase).not.toHaveBeenCalled();
  });

  it('shows Pro as active (with Manage) for a Pro user', async () => {
    renderPaywall(
      services({ managementUrl: jest.fn(async () => 'https://apps.apple.com/account/subscriptions') }),
      createTestSpotlightRepository({ getEntitlements: async () => entitlements({ pro: true, source: 'revenuecat' }) }),
    );
    await screen.findByTestId('paywall-active');
    await screen.findByTestId('paywall-manage');
    expect(screen.getByText('You’re on Pro')).toBeTruthy();
    expect(screen.queryByTestId('paywall-purchase')).toBeNull();
    expect(screen.queryByTestId('paywall-restore')).toBeNull();
  });

  it('opens the Terms and Privacy pages on ekalight.com', async () => {
    renderPaywall(services());
    await screen.findByTestId('paywall-ready');
    fireEvent.press(screen.getByTestId('paywall-terms'));
    fireEvent.press(screen.getByTestId('paywall-privacy'));
    expect(openLegalUrl).toHaveBeenCalledWith('https://ekalight.com/terms/');
    expect(openLegalUrl).toHaveBeenCalledWith('https://ekalight.com/privacy/');
  });

  it('never shows Pro as active just because the paywall flag is off', async () => {
    renderPaywall(
      services({ availability: () => 'no_module' }),
      createTestSpotlightRepository({ getEntitlements: async () => entitlements({ paywallEnabled: false }) }),
    );
    await screen.findByTestId('paywall-unavailable');
    await waitFor(() => expect(screen.queryByTestId('paywall-active')).not.toBeOnTheScreen());
  });
});

describe('PaywallScreen with the RevenueCat dashboard paywall', () => {
  type NativeProps = Parameters<typeof createRevenueCatPaywall>[0] extends import('react').ComponentType<infer P> ? P : never;
  let native: NativeProps = {};
  const Hosted = createRevenueCatPaywall((props: NativeProps) => {
    native = props;
    return null;
  });
  const annual = { identifier: 'annual', packageType: 'ANNUAL', product: { identifier: 'p', priceString: '$59.99' } };
  const customer = (pro: boolean) => ({ customerInfo: { entitlements: { active: pro ? { pro: {} } : {} } } });

  it('sends the visit\'s headline and subtitle for the new moments, and no subtitle for the rest', async () => {
    const open = async (props: Pick<Parameters<typeof PaywallScreen>[0], 'source' | 'headline'>) => {
      const view = renderWithProviders(
        <PaywallScreen {...props} onClose={jest.fn()} services={services({ hostedPaywall: () => Hosted })} />,
        { spotlightRepository: createTestSpotlightRepository({ getEntitlements: async () => entitlements() }) },
      );
      await screen.findByTestId('paywall-hosted');
      view.unmount();
      return native.options?.customVariables;
    };
    expect(await open({ source: 'grading_candidates', headline: '2 of your 5 cards are your best bets' })).toEqual({
      headline: { type: 'string', value: '2 of your 5 cards are your best bets' },
      subtitle: { type: 'string', value: 'See which ones and how much you could make.' },
    });
    expect(await open({ source: 'grading_candidate_check', headline: '{{ bad }}' })).toMatchObject({
      headline: { type: 'string', value: 'Is this card worth grading?' },
    });
    expect(await open({ source: 'chat_limit' })).toEqual({ headline: { type: 'string', value: 'Got more questions?' } });
    // Analytics never carry the text.
    expect(JSON.stringify(mockCapture.mock.calls)).not.toContain('best bets');
    expect(mockCapture).toHaveBeenCalledWith('paywall_viewed', { source: 'grading_candidates' });
  });

  function renderHosted(overrides: Partial<PaywallServices> = {}) {
    const onClose = jest.fn();
    const view = renderWithProviders(
      <PaywallScreen onClose={onClose} services={services({ hostedPaywall: () => Hosted, ...overrides })} source="settings" />,
      { spotlightRepository: createTestSpotlightRepository({ getEntitlements: async () => entitlements() }) },
    );
    return { onClose, view };
  }

  it('replaces our offer once plans load, and its close button closes the screen', async () => {
    const { onClose } = renderHosted();
    await screen.findByTestId('paywall-hosted');
    expect(screen.queryByTestId('paywall-ready')).toBeNull();
    // The dashboard design's title follows what opened the paywall (here: Settings).
    expect(native.options?.customVariables.headline).toEqual({ type: 'string', value: "Don't waste money grading the wrong cards" });
    act(() => native.onDismiss?.());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // iOS draws the SDK's page blank when it is added while the screen is still sliding up.
  it('waits for the parent stack\'s slide to end before showing the SDK view, with a way out', async () => {
    const outer = fakeScreenNavigation();
    const inner = fakeScreenNavigation();
    const navigation = { ...inner.navigation, getParent: () => outer.navigation, getState: () => ({ routes: [{}] }) };
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    const onClose = jest.fn();
    renderWithProviders(
      <NavigationContext.Provider value={navigation as never}>
        <PaywallScreen onClose={onClose} services={services({ hostedPaywall: () => Hosted })} source="chat_limit" />
      </NavigationContext.Provider>,
      { spotlightRepository: createTestSpotlightRepository({ getEntitlements: async () => entitlements() }) },
    );
    await waitFor(() => expect(mockCapture).toHaveBeenCalledWith('paywall_plans_loaded', expect.anything()));
    expect(dismiss).toHaveBeenCalled();
    // The nested stack reports early; only the slide people see counts.
    act(() => inner.emit('transitionEnd', { closing: false }));
    expect(screen.getByTestId('paywall-loading')).toBeTruthy();
    expect(screen.queryByTestId('paywall-hosted')).toBeNull();
    fireEvent.press(screen.getByTestId('paywall-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => outer.emit('transitionEnd', { closing: false }));
    expect(screen.getByTestId('paywall-hosted')).toBeTruthy();
    dismiss.mockRestore();
  });

  it('logs a plan tapped on the hosted paywall, and which one was showing when it closed', async () => {
    const kind = jest.spyOn(purchases, 'paywallPackageKind').mockReturnValue('monthly');
    const { view } = renderHosted();
    await screen.findByTestId('paywall-hosted');
    act(() => native.onInteraction?.({ component_type: 'button' }));
    expect(mockCapture).not.toHaveBeenCalledWith('paywall_package_selected', expect.anything());
    act(() => native.onInteraction?.({ component_type: 'package', destination_package_id: '$rc_monthly' }));
    expect(mockCapture).toHaveBeenCalledWith('paywall_package_selected', { source: 'settings', package: 'monthly' });
    view.unmount();
    expect(mockCapture).toHaveBeenCalledWith('paywall_dismissed', expect.objectContaining({ package: 'monthly' }));
    kind.mockRestore();
  });

  it('a purchase is logged and lands on "on Pro", not closed by the SDK dismissing itself', async () => {
    const { onClose, view } = renderHosted();
    await screen.findByTestId('paywall-hosted');
    act(() => native.onPurchaseStarted?.({ packageBeingPurchased: annual }));
    await act(async () => {
      native.onPurchaseCompleted?.(customer(true));
      native.onDismiss?.();
    });
    await screen.findByTestId('paywall-active');
    expect(onClose).not.toHaveBeenCalled();
    expect(mockCapture).toHaveBeenCalledWith('purchase_started', { package: 'annual' });
    expect(mockCapture).toHaveBeenCalledWith('purchase_completed', { package: 'annual', trial: false });
    view.unmount();
    expect(mockCapture).toHaveBeenCalledWith('paywall_dismissed', expect.objectContaining({ package: 'annual', purchased: true }));
  });

  it('keeps listening when live Pro lands before the purchase is reported', async () => {
    renderHosted();
    await screen.findByTestId('paywall-hosted');
    act(() => native.onPurchaseStarted?.({ packageBeingPurchased: annual }));
    act(() => setRevenueCatPro('anonymous', true));
    expect(screen.getByTestId('paywall-hosted')).toBeTruthy();
    await act(async () => native.onPurchaseCompleted?.(customer(true)));
    await screen.findByTestId('paywall-active');
    expect(mockCapture).toHaveBeenCalledWith('purchase_completed', { package: 'annual', trial: false });
  });

  it('logs a cancel once and a store error by reason, granting nothing', async () => {
    renderHosted();
    await screen.findByTestId('paywall-hosted');
    act(() => {
      native.onPurchaseCancelled?.();
      native.onPurchaseError?.({ error: { code: '1', userCancelled: true } });
      native.onPurchaseError?.({ error: { code: '2' } });
    });
    const failures = mockCapture.mock.calls.filter(([event]) => event === 'purchase_failed').map(([, props]) => props);
    expect(failures).toEqual([{ reason: 'cancelled' }, { reason: 'store_problem' }]);
    expect(screen.queryByTestId('paywall-active')).toBeNull();
  });

  it('a restore that finds Pro unlocks; one that finds nothing stays on the offer', async () => {
    renderHosted();
    await screen.findByTestId('paywall-hosted');
    await act(async () => native.onRestoreCompleted?.(customer(false)));
    expect(screen.getByTestId('paywall-hosted')).toBeTruthy();
    await act(async () => native.onRestoreCompleted?.(customer(true)));
    await screen.findByTestId('paywall-active');
  });

  it('never opens for guests or when the store has no plans', async () => {
    const { view } = renderHosted({ loadPackages: jest.fn(async () => []) });
    await screen.findByTestId('paywall-no-plans');
    expect(screen.queryByTestId('paywall-hosted')).toBeNull();
    view.unmount();
    mockAuth(true);
    renderHosted();
    await screen.findByTestId('paywall-sign-in');
    expect(screen.queryByTestId('paywall-hosted')).toBeNull();
  });
});

describe('trial reminder notifications row', () => {
  const ROW = 'paywall-trial-reminder';
  const getPermissions = Notifications.getPermissionsAsync as unknown as jest.Mock;
  const requestPermissions = Notifications.requestPermissionsAsync as unknown as jest.Mock;
  const permission = (status: 'granted' | 'denied' | 'undetermined') => ({
    canAskAgain: status === 'undetermined',
    granted: status === 'granted',
    status,
  });
  const originalExtra = Constants.expoConfig?.extra;

  beforeEach(() => {
    getPermissions.mockResolvedValue(permission('undetermined'));
    // Answering the system dialog changes what the OS reports afterwards.
    requestPermissions.mockImplementation(async () => {
      getPermissions.mockResolvedValue(permission('granted'));
      return permission('granted');
    });
    (Constants.expoConfig as { extra?: unknown }).extra = { eas: { projectId: 'test-project-id' } };
  });

  afterEach(() => {
    getPermissions.mockResolvedValue(permission('granted'));
    requestPermissions.mockResolvedValue(permission('granted'));
    (Constants.expoConfig as { extra?: unknown }).extra = originalExtra;
  });

  async function buy(overrides: Partial<PaywallServices> = {}) {
    renderPaywall(services(overrides));
    await screen.findByTestId('paywall-ready');
    await act(async () => {
      fireEvent.press(screen.getByTestId('paywall-purchase'));
    });
    await screen.findByTestId('paywall-active');
    await act(async () => {});
  }

  it('shows after a trial starts with notifications off, asks only on tap, then hides', async () => {
    await buy();
    await screen.findByTestId(ROW);
    expect(screen.getByText('Turn on notifications so we can remind you before your trial ends.')).toBeTruthy();
    expect(requestPermissions).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getByText('Turn on'));
    });
    expect(requestPermissions).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId(ROW)).not.toBeOnTheScreen());
    expect(screen.getByTestId('paywall-active')).toBeTruthy();
  });

  it('opens Settings when notifications were denied before, and hides once they are on', async () => {
    getPermissions.mockResolvedValue(permission('denied'));
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    await buy();
    await screen.findByTestId(ROW);
    await act(async () => {
      fireEvent.press(screen.getByText('Open Settings'));
    });
    expect(openSettings).toHaveBeenCalledTimes(1);
    expect(requestPermissions).not.toHaveBeenCalled();
    getPermissions.mockResolvedValue(permission('granted'));
    // React Native's jest setup already mocks AppState; replay "back in the app".
    const listeners = (AppState.addEventListener as unknown as jest.Mock).mock.calls
      .filter(([type]) => type === 'change')
      .map(([, listener]) => listener as (state: AppStateStatus) => void);
    await act(async () => {
      listeners.forEach((listener) => listener('active'));
    });
    await waitFor(() => expect(screen.queryByTestId(ROW)).not.toBeOnTheScreen());
  });

  it('stays hidden for a trial when notifications are already on', async () => {
    getPermissions.mockResolvedValue(permission('granted'));
    await buy();
    expect(getPermissions).toHaveBeenCalled();
    expect(screen.queryByTestId(ROW)).toBeNull();
  });

  it('stays hidden for a purchase with no trial', async () => {
    await buy({ purchase: jest.fn(async () => ({ status: 'purchased', pro: true, trial: false }) as const) });
    expect(screen.queryByTestId(ROW)).toBeNull();
  });

  it('stays hidden after a restore', async () => {
    renderPaywall(services({ restore: jest.fn(async () => ({ status: 'restored', pro: true }) as const) }));
    await screen.findByTestId('paywall-ready');
    await act(async () => {
      fireEvent.press(screen.getByTestId('paywall-restore'));
    });
    await screen.findByTestId('paywall-active');
    await act(async () => {});
    expect(screen.queryByTestId(ROW)).toBeNull();
  });

  it('stays hidden when an existing subscriber opens the screen', async () => {
    renderPaywall(
      services(),
      createTestSpotlightRepository({ getEntitlements: async () => entitlements({ pro: true, source: 'revenuecat' }) }),
    );
    await screen.findByTestId('paywall-active');
    await act(async () => {});
    expect(screen.queryByTestId(ROW)).toBeNull();
  });

  describe('from the RevenueCat dashboard paywall', () => {
    let hosted: RevenueCatPaywallProps | null = null;
    const FakeHosted = (props: RevenueCatPaywallProps) => {
      hosted = props;
      return null;
    };

    async function openHosted() {
      renderPaywall(services({ hostedPaywall: () => FakeHosted }));
      await screen.findByTestId('paywall-hosted');
    }

    it.each([[true], [false]])('purchase with trial=%s shows the row only for a trial', async (trial) => {
      await openHosted();
      act(() => hosted?.onPurchaseStarted({ kind: 'annual', trial }));
      await act(async () => hosted?.onPurchaseCompleted(true));
      await screen.findByTestId('paywall-active');
      await act(async () => {});
      expect(screen.queryByTestId(ROW) != null).toBe(trial);
      expect(requestPermissions).not.toHaveBeenCalled();
    });

    it('stays hidden after a restore, even if a trial purchase was cancelled first', async () => {
      await openHosted();
      act(() => hosted?.onPurchaseStarted({ kind: 'annual', trial: true }));
      act(() => hosted?.onPurchaseFailed('cancelled'));
      await act(async () => hosted?.onRestored(true));
      await screen.findByTestId('paywall-active');
      await act(async () => {});
      expect(screen.queryByTestId(ROW)).toBeNull();
    });
  });
});

describe('paywall price helpers', () => {
  it('computes the annual saving only from real store numbers', () => {
    expect(annualSavingsPercent(PACKAGES)).toBe(37);
    expect(annualSavingsPercent([{ ...PACKAGES[0]!, priceAmount: 60 }, PACKAGES[1]!])).toBeNull();
    expect(annualSavingsPercent([PACKAGES[0]!])).toBeNull();
  });

  it('words the trial and the price line', () => {
    expect(trialFreeText('7-day free trial')).toBe('7 days free');
    expect(trialFreeText('1-week free trial')).toBe('1 week free');
    expect(trialFreeText('something else')).toBeNull();
    expect(priceSummary(PACKAGES[1]!)).toBe('$3.99 a month. Cancel anytime.');
  });
});
