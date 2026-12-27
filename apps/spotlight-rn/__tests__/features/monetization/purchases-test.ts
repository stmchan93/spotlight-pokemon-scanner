import { Linking, NativeModules, Platform } from 'react-native';

import {
  __setPurchasesModuleForTests,
  getPurchasesPro,
  identifyPurchasesUser,
  isPurchasesAvailable,
  lastYearlyTrialStatus,
  loadPaywallPackages,
  logOutPurchasesUser,
  onPurchasesProChange,
  openManageSubscription,
  purchasePaywallPackage,
  purchasesAvailability,
  restorePurchases,
  toPaywallPackage,
  trialLabel,
  type PurchasesPackageLike,
} from '@/features/monetization/purchases';

type Info = { entitlements: { active: Record<string, unknown> } };
const PRO: Info = { entitlements: { active: { pro: {} } } };
const FREE: Info = { entitlements: { active: {} } };

const annual: PurchasesPackageLike = {
  identifier: '$rc_annual',
  packageType: 'ANNUAL',
  product: {
    identifier: 'ekalight_pro_annual',
    priceString: '$29.99',
    subscriptionPeriod: 'P1Y',
    introPrice: { price: 0, priceString: '$0.00', periodUnit: 'DAY', periodNumberOfUnits: 7 },
  },
};
const monthly: PurchasesPackageLike = {
  identifier: '$rc_monthly',
  packageType: 'MONTHLY',
  product: { identifier: 'ekalight_pro_monthly', priceString: '$3.99', subscriptionPeriod: 'P1M', introPrice: null },
};

function fakeSdk() {
  let listener: ((info: unknown) => void) | null = null;
  const sdk = {
    configure: jest.fn(),
    logIn: jest.fn(async () => ({ customerInfo: FREE })),
    logOut: jest.fn(async () => FREE),
    getCustomerInfo: jest.fn(async () => FREE),
    getOfferings: jest.fn(async () => ({ current: { availablePackages: [monthly, annual] } })),
    purchasePackage: jest.fn(async () => ({ customerInfo: PRO })),
    restorePurchases: jest.fn(async () => PRO),
    addCustomerInfoUpdateListener: jest.fn((next: (info: unknown) => void) => {
      listener = next;
    }),
    emit: (info: unknown) => listener?.(info),
  };
  return sdk;
}

const originalIosKey = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY;

beforeEach(() => {
  Platform.OS = 'ios';
  process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = 'appl_test_key';
});

afterEach(() => {
  __setPurchasesModuleForTests(undefined);
  process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = originalIosKey;
});

it('the SDK JS alone is not enough: an old binary without RNPurchases cannot buy', () => {
  const env = process.env as Record<string, string | undefined>;
  const nodeEnv = env.NODE_ENV;
  jest.doMock('react-native-purchases', () => ({ configure: jest.fn() }), { virtual: true });
  try {
    env.NODE_ENV = 'production';
    expect(purchasesAvailability()).toBe('no_module');
    NativeModules.RNPurchases = {};
    expect(purchasesAvailability()).toBe('available');
  } finally {
    env.NODE_ENV = nodeEnv;
    delete NativeModules.RNPurchases;
    jest.dontMock('react-native-purchases');
  }
});

describe('purchases without the native module (OTA on an old binary)', () => {
  beforeEach(() => __setPurchasesModuleForTests(null));

  it('reports unavailable and never grants Pro', async () => {
    expect(purchasesAvailability()).toBe('no_module');
    expect(isPurchasesAvailable()).toBe(false);
    await expect(identifyPurchasesUser('user-1')).resolves.toBeNull();
    await expect(getPurchasesPro()).resolves.toBeNull();
    await expect(loadPaywallPackages()).resolves.toBeNull();
    await expect(purchasePaywallPackage('$rc_annual')).resolves.toEqual({ status: 'unavailable' });
    await expect(restorePurchases()).resolves.toEqual({ status: 'unavailable' });
    await expect(logOutPurchasesUser()).resolves.toBeUndefined();
  });

  it('defaults to no module under jest (the real SDK is never required)', () => {
    __setPurchasesModuleForTests(undefined);
    expect(purchasesAvailability()).toBe('no_module');
  });
});

describe('purchases with the module but no key', () => {
  it.each(['', '   ', 'REVENUECAT_IOS_KEY_TBD'])('treats %p as no key', async (key) => {
    const sdk = fakeSdk();
    __setPurchasesModuleForTests(sdk as never);
    process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY = key;
    expect(purchasesAvailability()).toBe('no_key');
    await expect(identifyPurchasesUser('user-1')).resolves.toBeNull();
    expect(sdk.configure).not.toHaveBeenCalled();
  });
});

describe('purchases with the module and a key', () => {
  it('configures once with the Supabase user id, logs in on a switch, logs out on sign-out', async () => {
    const sdk = fakeSdk();
    __setPurchasesModuleForTests(sdk as never);
    expect(isPurchasesAvailable()).toBe(true);

    await expect(identifyPurchasesUser('user-1')).resolves.toBe(false);
    expect(sdk.configure).toHaveBeenCalledWith({ apiKey: 'appl_test_key', appUserID: 'user-1' });
    expect(sdk.logIn).not.toHaveBeenCalled();

    sdk.logIn.mockResolvedValueOnce({ customerInfo: PRO });
    await expect(identifyPurchasesUser('user-2')).resolves.toBe(true);
    expect(sdk.configure).toHaveBeenCalledTimes(1);
    expect(sdk.logIn).toHaveBeenCalledWith('user-2');

    await logOutPurchasesUser();
    expect(sdk.logOut).toHaveBeenCalledTimes(1);
    // Logged out: nothing to read until the next sign-in.
    await expect(getPurchasesPro()).resolves.toBeNull();
  });

  it('pushes live CustomerInfo changes to listeners', async () => {
    const sdk = fakeSdk();
    __setPurchasesModuleForTests(sdk as never);
    const seen: boolean[] = [];
    onPurchasesProChange((active) => seen.push(active));
    await identifyPurchasesUser('user-1');
    sdk.emit(PRO);
    sdk.emit(FREE);
    expect(seen).toEqual([true, false]);
  });

  it('maps the current offering to store strings, annual first, with trial text', async () => {
    const sdk = fakeSdk();
    __setPurchasesModuleForTests(sdk as never);
    await identifyPurchasesUser('user-1');
    await expect(loadPaywallPackages()).resolves.toEqual([
      { id: '$rc_annual', kind: 'annual', title: 'Annual', priceString: '$29.99', periodSuffix: '/yr', trialText: '7-day free trial' },
      { id: '$rc_monthly', kind: 'monthly', title: 'Monthly', priceString: '$3.99', periodSuffix: '/mo', trialText: null },
    ]);
  });

  it.each([true, false])('a failed account switch (signed out first: %p) sells nothing until the login works', async (signedOutFirst) => {
    const sdk = fakeSdk();
    __setPurchasesModuleForTests(sdk as never);
    await identifyPurchasesUser('user-1');
    if (signedOutFirst) {
      await logOutPurchasesUser();
    }
    sdk.logIn.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
    await expect(identifyPurchasesUser('user-2')).resolves.toBeNull();
    await expect(getPurchasesPro()).resolves.toBeNull();

    await expect(loadPaywallPackages()).resolves.toBeNull();
    expect(sdk.getOfferings).not.toHaveBeenCalled();
    await expect(purchasePaywallPackage('$rc_annual')).resolves.toEqual({ status: 'unavailable' });

    // "Try again" once the connection is back.
    await expect(loadPaywallPackages()).resolves.toHaveLength(2);
    expect(sdk.logIn).toHaveBeenCalledTimes(3);
    expect(sdk.logIn).toHaveBeenLastCalledWith('user-2');
  });

  it('loads plans without another login when the user is already identified, and none after sign-out', async () => {
    const sdk = fakeSdk();
    __setPurchasesModuleForTests(sdk as never);
    await identifyPurchasesUser('user-1');
    await loadPaywallPackages();
    expect(sdk.logIn).not.toHaveBeenCalled();
    await logOutPurchasesUser();
    await expect(loadPaywallPackages()).resolves.toBeNull();
    expect(sdk.logIn).not.toHaveBeenCalled();
  });

  it('reports no plans (not a failure) when the store returns none of the products', async () => {
    const sdk = fakeSdk();
    sdk.getOfferings.mockRejectedValueOnce(Object.assign(new Error('configuration'), { code: '23' }));
    __setPurchasesModuleForTests(sdk as never);
    await identifyPurchasesUser('user-1');
    await expect(loadPaywallPackages()).resolves.toEqual([]);
    sdk.getOfferings.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: '10' }));
    await expect(loadPaywallPackages()).resolves.toBeNull();
  });

  it('drops the trial text for users the store says already used it', async () => {
    const sdk = {
      ...fakeSdk(),
      checkTrialOrIntroductoryPriceEligibility: jest.fn(async () => ({ ekalight_pro_annual: { status: 1 } })),
    };
    __setPurchasesModuleForTests(sdk as never);
    await identifyPurchasesUser('user-1');
    const packages = await loadPaywallPackages();
    expect(packages?.[0]).toMatchObject({ kind: 'annual', trialText: null });
    // The store has the offer; this buyer can't use it.
    expect(lastYearlyTrialStatus()).toEqual({ offered: true, eligibility: 'ineligible' });
  });

  it('purchases a loaded package and reports pro + trial', async () => {
    const sdk = fakeSdk();
    __setPurchasesModuleForTests(sdk as never);
    await identifyPurchasesUser('user-1');
    await loadPaywallPackages();
    await expect(purchasePaywallPackage('$rc_annual')).resolves.toEqual({ status: 'purchased', pro: true, trial: true });
    expect(sdk.purchasePackage).toHaveBeenCalledWith(annual);
    await expect(purchasePaywallPackage('nope')).resolves.toEqual({ status: 'error', reason: 'unknown_package' });
  });

  it('separates a cancel, a pending payment and an error', async () => {
    const sdk = fakeSdk();
    __setPurchasesModuleForTests(sdk as never);
    await identifyPurchasesUser('user-1');
    await loadPaywallPackages();
    sdk.purchasePackage.mockRejectedValueOnce({ code: '1', userCancelled: true });
    await expect(purchasePaywallPackage('$rc_monthly')).resolves.toEqual({ status: 'cancelled' });
    sdk.purchasePackage.mockRejectedValueOnce({ code: '20' });
    await expect(purchasePaywallPackage('$rc_monthly')).resolves.toEqual({ status: 'pending' });
    sdk.purchasePackage.mockRejectedValueOnce({ code: '10' });
    await expect(purchasePaywallPackage('$rc_monthly')).resolves.toEqual({ status: 'error', reason: 'network' });
  });

  it('restores and reports whether Pro came back', async () => {
    const sdk = fakeSdk();
    __setPurchasesModuleForTests(sdk as never);
    await identifyPurchasesUser('user-1');
    await expect(restorePurchases()).resolves.toEqual({ status: 'restored', pro: true });
    sdk.restorePurchases.mockResolvedValueOnce(FREE);
    await expect(restorePurchases()).resolves.toEqual({ status: 'restored', pro: false });
  });

  it('never throws when the SDK does', async () => {
    const sdk = fakeSdk();
    sdk.configure.mockImplementation(() => {
      throw new Error('native crash');
    });
    __setPurchasesModuleForTests(sdk as never);
    await expect(identifyPurchasesUser('user-1')).resolves.toBeNull();
  });
});

describe('openManageSubscription', () => {
  it.each([
    ['ios', 'https://apps.apple.com/account/subscriptions'],
    ['android', 'https://play.google.com/store/account/subscriptions'],
  ] as const)('falls back to the %s subscriptions page', async (os, url) => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    Platform.OS = os;
    await openManageSubscription();
    expect(openURL).toHaveBeenCalledWith(url);
    openURL.mockRestore();
  });

  it("prefers RevenueCat's own link", async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const sdk = fakeSdk();
    sdk.getCustomerInfo.mockResolvedValue({ ...PRO, managementURL: 'https://store.example/manage' } as never);
    __setPurchasesModuleForTests(sdk as never);
    await identifyPurchasesUser('user-1');
    await openManageSubscription();
    expect(openURL).toHaveBeenCalledWith('https://store.example/manage');
    openURL.mockRestore();
  });
});

describe('display helpers', () => {
  it('words a trial period', () => {
    expect(trialLabel('DAY', 7)).toBe('7-day free trial');
    expect(trialLabel('MONTH', 1)).toBe('1-month free trial');
    expect(trialLabel('UNKNOWN', 3)).toBeNull();
    expect(trialLabel('WEEK', 0)).toBeNull();
  });

  it('reads an Android free phase and falls back to the period for the kind', () => {
    expect(toPaywallPackage({
      identifier: 'custom',
      packageType: 'CUSTOM',
      product: {
        identifier: 'x',
        priceString: '$1.99',
        subscriptionPeriod: 'P1M',
        defaultOption: { freePhase: { billingPeriod: { unit: 'WEEK', value: 1 } } },
      },
    })).toEqual({ id: 'custom', kind: 'monthly', title: 'Monthly', priceString: '$1.99', periodSuffix: '/mo', trialText: '1-week free trial' });
  });

  it('carries the numeric store price for plan comparison only when the store gives one', () => {
    const annual = toPaywallPackage({
      identifier: '$rc_annual',
      packageType: 'ANNUAL',
      product: { identifier: 'a', priceString: '$39.99', price: 39.99, subscriptionPeriod: 'P1Y' },
    });
    expect(annual.priceAmount).toBe(39.99);
    const noPrice = toPaywallPackage({
      identifier: '$rc_monthly',
      packageType: 'MONTHLY',
      product: { identifier: 'm', priceString: '$4.99', subscriptionPeriod: 'P1M' },
    });
    expect(noPrice).not.toHaveProperty('priceAmount');
  });
});
