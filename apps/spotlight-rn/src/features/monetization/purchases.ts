/**
 * RevenueCat wiring for Ekalight Pro (docs/ekalight-pro-revenuecat-plan-2026-11-29.md).
 *
 * react-native-purchases is a NATIVE module, so it is lazy-required and every
 * call is guarded: OTA'd JS on a binary without the module, or a build without
 * the public SDK key, must never crash. In that state everything here reports
 * "unavailable" and NOTHING grants Pro — the old free-unlock fallback is gone
 * on purpose (it was an App Store blocker).
 *
 * Keys: EXPO_PUBLIC_REVENUECAT_IOS_KEY / EXPO_PUBLIC_REVENUECAT_ANDROID_KEY
 * (read as static `process.env.X` so Expo inlines them). appUserID = the
 * Supabase user id; guests never configure.
 */
import { Linking, NativeModules, Platform } from 'react-native';

/** Must match the RevenueCat dashboard's entitlement identifier. */
export const PRO_ENTITLEMENT_ID = 'pro';

// Just the slice of the SDK this file uses (structural, so tests can fake it).
export type CustomerInfoLike = {
  entitlements?: { active?: Record<string, unknown> };
  managementURL?: string | null;
};
type PeriodLike = { unit?: string; value?: number };
type StoreProductLike = {
  identifier: string;
  title?: string;
  priceString: string;
  /** Numeric price in the store currency (only used to compare plans). */
  price?: number;
  subscriptionPeriod?: string | null;
  introPrice?: { price: number; priceString: string; periodUnit: string; periodNumberOfUnits: number } | null;
  defaultOption?: { freePhase?: { billingPeriod?: PeriodLike | null } | null } | null;
};
export type PurchasesPackageLike = {
  identifier: string;
  packageType?: string;
  product: StoreProductLike;
};
type PurchasesModule = {
  configure: (options: { apiKey: string; appUserID?: string | null }) => void;
  logIn: (appUserID: string) => Promise<{ customerInfo: CustomerInfoLike }>;
  logOut: () => Promise<CustomerInfoLike>;
  getCustomerInfo: () => Promise<CustomerInfoLike>;
  getOfferings: () => Promise<{ current?: { availablePackages?: PurchasesPackageLike[] } | null } | null>;
  purchasePackage: (pkg: PurchasesPackageLike) => Promise<{ customerInfo: CustomerInfoLike }>;
  restorePurchases: () => Promise<CustomerInfoLike>;
  addCustomerInfoUpdateListener: (listener: (info: CustomerInfoLike) => void) => void;
  checkTrialOrIntroductoryPriceEligibility?: (ids: string[]) => Promise<Record<string, { status?: number }>>;
};

export type PurchasesAvailability = 'available' | 'no_module' | 'no_key';

export type PaywallPackageKind = 'annual' | 'monthly' | 'weekly' | 'lifetime' | 'other';

/** One offering package, already in display form (store strings, never computed prices). */
export type PaywallPackage = {
  id: string;
  kind: PaywallPackageKind;
  title: string;
  /** Store-formatted price, e.g. "$4.99". */
  priceString: string;
  /** "/mo", "/yr"… null when the store gave no period. */
  periodSuffix: string | null;
  /** "7-day free trial"; null when there's none (or the user isn't eligible). */
  trialText: string | null;
  /** Numeric store price, for comparing plans ("Save 33%"); never displayed. */
  priceAmount?: number;
};

export type PurchaseOutcome =
  | { status: 'purchased'; pro: boolean; trial: boolean }
  | { status: 'cancelled' }
  | { status: 'pending' }
  | { status: 'error'; reason: string }
  | { status: 'unavailable' };

export type RestoreOutcome =
  | { status: 'restored'; pro: boolean }
  | { status: 'error'; reason: string }
  | { status: 'unavailable' };

// undefined = not injected (use the real loader); null = force "no module".
let moduleOverride: PurchasesModule | null | undefined;
let configured = false;
let identifiedUserId: string | null = null;
/** Who is signed in to the app; differs from identifiedUserId after a failed logIn. */
let currentUserId: string | null = null;
let listenerAttached = false;
const proListeners = new Set<(active: boolean) => void>();
const packagesById = new Map<string, PurchasesPackageLike>();
const trialById = new Map<string, boolean>();

/** Why a plan's free trial does or doesn't show: what the store sent, and what it says about this buyer. */
export type TrialStatus = { offered: boolean; eligibility: 'eligible' | 'ineligible' | 'no_offer' | 'unknown' };
const ELIGIBILITY: Record<number, TrialStatus['eligibility']> = { 1: 'ineligible', 2: 'eligible', 3: 'no_offer' };
let yearlyTrialStatus: TrialStatus | null = null;

/** The yearly plan's, from the last loadPaywallPackages(). */
export function lastYearlyTrialStatus(): TrialStatus | null {
  return yearlyTrialStatus;
}

function loadPurchasesModule(): PurchasesModule | null {
  if (moduleOverride !== undefined) {
    return moduleOverride;
  }
  // Jest never touches the real native module (tests inject a fake).
  if (process.env.NODE_ENV === 'test') {
    return null;
  }
  // The SDK's JS loads fine on a binary without its native half (OTA'd JS), so check that first.
  if (!NativeModules.RNPurchases) {
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-purchases') as PurchasesModule | { default?: PurchasesModule };
    const candidate = typeof (mod as PurchasesModule).configure === 'function'
      ? (mod as PurchasesModule)
      : (mod as { default?: PurchasesModule }).default;
    return candidate && typeof candidate.configure === 'function' ? candidate : null;
  } catch {
    return null;
  }
}

function platformApiKey(): string | null {
  // Static reads: Expo only inlines `process.env.EXPO_PUBLIC_*` written out in full.
  const key = Platform.OS === 'ios'
    ? process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY
    : Platform.OS === 'android'
      ? process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY
      : undefined;
  const trimmed = (key ?? '').trim();
  // eas.json can't hold an empty env value, so it carries `REVENUECAT_*_KEY_TBD`
  // until the real public key is pasted in: a placeholder is no key.
  return trimmed && !trimmed.endsWith('_TBD') ? trimmed : null;
}

export function purchasesAvailability(): PurchasesAvailability {
  if (!loadPurchasesModule()) {
    return 'no_module';
  }
  return platformApiKey() ? 'available' : 'no_key';
}

/** Native module AND a platform key: the only state a purchase can run in. */
export function isPurchasesAvailable(): boolean {
  return purchasesAvailability() === 'available';
}

export function hasProEntitlement(info: CustomerInfoLike | null | undefined): boolean {
  return Boolean(info?.entitlements?.active?.[PRO_ENTITLEMENT_ID]);
}

function notifyPro(active: boolean) {
  for (const listener of proListeners) {
    listener(active);
  }
}

/** Live `pro` from RevenueCat (purchases, renewals, expiry while open). */
export function onPurchasesProChange(listener: (active: boolean) => void): () => void {
  proListeners.add(listener);
  return () => {
    proListeners.delete(listener);
  };
}

function ready(): PurchasesModule | null {
  const purchases = loadPurchasesModule();
  const apiKey = platformApiKey();
  return purchases && apiKey && configured ? purchases : null;
}

/** RevenueCat is on the signed-in account, so what it reads or sells belongs to them. */
function isIdentified(): boolean {
  return currentUserId != null && identifiedUserId === currentUserId;
}

/**
 * Configure (first time) or switch RevenueCat to this signed-in user. Resolves
 * to their current `pro`, or null when unavailable / the call failed.
 */
export async function identifyPurchasesUser(userId: string): Promise<boolean | null> {
  const purchases = loadPurchasesModule();
  const apiKey = platformApiKey();
  const id = userId.trim();
  if (!purchases || !apiKey || !id) {
    return null;
  }
  currentUserId = id;
  try {
    if (!configured) {
      purchases.configure({ apiKey, appUserID: id });
      configured = true;
      identifiedUserId = id;
    }
    if (!listenerAttached) {
      purchases.addCustomerInfoUpdateListener((info) => notifyPro(hasProEntitlement(info)));
      listenerAttached = true;
    }
    if (identifiedUserId !== id) {
      const { customerInfo } = await purchases.logIn(id);
      identifiedUserId = id;
      return hasProEntitlement(customerInfo);
    }
    return hasProEntitlement(await purchases.getCustomerInfo());
  } catch {
    return null;
  }
}

/** Sign-out: back to an anonymous RevenueCat user so the next account starts clean. */
export async function logOutPurchasesUser(): Promise<void> {
  currentUserId = null;
  const purchases = ready();
  if (!purchases || !identifiedUserId) {
    return;
  }
  identifiedUserId = null;
  packagesById.clear();
  try {
    await purchases.logOut();
  } catch {
    // Already anonymous, or offline: nothing to undo.
  }
}

/** The current user's `pro` per RevenueCat; null when unavailable/failed. */
export async function getPurchasesPro(): Promise<boolean | null> {
  const purchases = ready();
  if (!purchases || !isIdentified()) {
    return null;
  }
  try {
    return hasProEntitlement(await purchases.getCustomerInfo());
  } catch {
    return null;
  }
}

/** Where the store lets the user manage/cancel; null when unknown. */
export async function getManagementUrl(): Promise<string | null> {
  const purchases = ready();
  if (!purchases || !isIdentified()) {
    return null;
  }
  try {
    return (await purchases.getCustomerInfo()).managementURL ?? null;
  } catch {
    return null;
  }
}

/** Open the store page to manage/cancel: RevenueCat's link, else the store's general one. */
export async function openManageSubscription(knownUrl?: string | null): Promise<void> {
  const fallback = Platform.OS === 'android'
    ? 'https://play.google.com/store/account/subscriptions'
    : 'https://apps.apple.com/account/subscriptions';
  const url = knownUrl ?? (await getManagementUrl()) ?? fallback;
  await Linking.openURL(url).catch(() => undefined);
}

const UNIT_WORDS: Record<string, string> = { DAY: 'day', WEEK: 'week', MONTH: 'month', YEAR: 'year' };

/** "7-day free trial" from a unit + count; null for anything unrecognised. */
export function trialLabel(unit: string | null | undefined, count: number | null | undefined): string | null {
  const word = unit ? UNIT_WORDS[unit.toUpperCase()] : undefined;
  if (!word || count == null || !Number.isFinite(count) || count <= 0) {
    return null;
  }
  return `${count}-${word} free trial`;
}

function freeTrialText(product: StoreProductLike): string | null {
  // iOS: an introductory price of 0 is a free trial.
  if (product.introPrice && product.introPrice.price === 0) {
    return trialLabel(product.introPrice.periodUnit, product.introPrice.periodNumberOfUnits);
  }
  // Android: the default offer's free phase.
  const period = product.defaultOption?.freePhase?.billingPeriod;
  return period ? trialLabel(period.unit, period.value) : null;
}

const KIND_BY_PACKAGE_TYPE: Record<string, PaywallPackageKind> = {
  ANNUAL: 'annual',
  MONTHLY: 'monthly',
  WEEKLY: 'weekly',
  LIFETIME: 'lifetime',
};
const KIND_BY_PERIOD: Record<string, PaywallPackageKind> = { P1Y: 'annual', P1M: 'monthly', P1W: 'weekly' };
const SUFFIX: Record<PaywallPackageKind, string | null> = { annual: '/yr', monthly: '/mo', weekly: '/wk', lifetime: null, other: null };
const TITLE: Record<PaywallPackageKind, string | null> = { annual: 'Annual', monthly: 'Monthly', weekly: 'Weekly', lifetime: 'Lifetime', other: null };
const ORDER: Record<PaywallPackageKind, number> = { annual: 0, monthly: 1, weekly: 2, lifetime: 3, other: 4 };

export function toPaywallPackage(pkg: PurchasesPackageLike, trialEligible = true): PaywallPackage {
  const kind = KIND_BY_PACKAGE_TYPE[pkg.packageType ?? '']
    ?? KIND_BY_PERIOD[pkg.product.subscriptionPeriod ?? '']
    ?? 'other';
  return {
    id: pkg.identifier,
    kind,
    title: TITLE[kind] ?? pkg.product.title ?? pkg.identifier,
    priceString: pkg.product.priceString,
    periodSuffix: SUFFIX[kind],
    trialText: trialEligible ? freeTrialText(pkg.product) : null,
    ...(typeof pkg.product.price === 'number' && Number.isFinite(pkg.product.price)
      ? { priceAmount: pkg.product.price }
      : {}),
  };
}

// RevenueCat ConfigurationError: the store returned none of the offering's products
// (agreement not active, products not approved yet). Not a connection problem.
const STORE_PRODUCTS_UNAVAILABLE_CODE = '23';

/**
 * The current offering's packages, annual first; [] when the store has no products
 * for it; null when unavailable or the read failed.
 */
export async function loadPaywallPackages(): Promise<PaywallPackage[] | null> {
  // Never sell to an anonymous (or the previous) user: the server would ignore that purchase.
  if (currentUserId && !isIdentified()) {
    await identifyPurchasesUser(currentUserId);
  }
  const purchases = ready();
  if (!purchases || !isIdentified()) {
    return null;
  }
  try {
    const offerings = await purchases.getOfferings();
    const packages = offerings?.current?.availablePackages ?? [];
    packagesById.clear();
    trialById.clear();
    for (const pkg of packages) {
      packagesById.set(pkg.identifier, pkg);
    }
    // iOS can say who already used a trial; unknown/failed leaves the store's text.
    let eligibility: Record<string, { status?: number }> = {};
    if (Platform.OS === 'ios' && purchases.checkTrialOrIntroductoryPriceEligibility && packages.length > 0) {
      eligibility = await purchases
        .checkTrialOrIntroductoryPriceEligibility(packages.map((pkg) => pkg.product.identifier))
        .catch(() => ({}));
    }
    const INELIGIBLE = 1;
    yearlyTrialStatus = null;
    return packages
      .map((pkg) => {
        const status = eligibility[pkg.product.identifier]?.status;
        const display = toPaywallPackage(pkg, status !== INELIGIBLE);
        if (display.kind === 'annual') {
          yearlyTrialStatus = { offered: freeTrialText(pkg.product) != null, eligibility: ELIGIBILITY[status ?? 0] ?? 'unknown' };
        }
        trialById.set(display.id, display.trialText != null);
        return display;
      })
      .sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
  } catch (error) {
    return (error as { code?: unknown } | null)?.code === STORE_PRODUCTS_UNAVAILABLE_CODE ? [] : null;
  }
}

function errorReason(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === '10') {
    return 'network';
  }
  if (code === '2') {
    return 'store_problem';
  }
  return typeof code === 'string' && code ? `code_${code}` : 'unknown';
}

/** Why a store purchase failed, in `purchase_failed.reason` terms. */
export function purchaseErrorReason(error: unknown): string {
  const raw = error as { code?: unknown; userCancelled?: boolean | null } | null;
  if (raw?.userCancelled || raw?.code === '1') {
    return 'cancelled';
  }
  return raw?.code === '20' ? 'pending' : errorReason(error);
}

/** Plan kind + whether this user gets its trial (known once the offering has loaded). */
export function describePurchasesPackage(pkg: PurchasesPackageLike): { kind: PaywallPackageKind; trial: boolean } {
  return { kind: toPaywallPackage(pkg).kind, trial: trialById.get(pkg.identifier) ?? false };
}

/** The plan kind behind a loaded package id (`$rc_annual`); null when it isn't one of ours. */
export function paywallPackageKind(packageId: string | null | undefined): PaywallPackageKind | null {
  const pkg = packageId ? packagesById.get(packageId) : undefined;
  return pkg ? toPaywallPackage(pkg).kind : null;
}

export async function purchasePaywallPackage(packageId: string): Promise<PurchaseOutcome> {
  const purchases = ready();
  const pkg = packagesById.get(packageId);
  if (!purchases || !isIdentified()) {
    return { status: 'unavailable' };
  }
  if (!pkg) {
    return { status: 'error', reason: 'unknown_package' };
  }
  try {
    const { customerInfo } = await purchases.purchasePackage(pkg);
    const pro = hasProEntitlement(customerInfo);
    if (pro) {
      notifyPro(true);
    }
    return { status: 'purchased', pro, trial: trialById.get(packageId) ?? false };
  } catch (error) {
    const reason = purchaseErrorReason(error);
    return reason === 'cancelled' || reason === 'pending' ? { status: reason } : { status: 'error', reason };
  }
}

export async function restorePurchases(): Promise<RestoreOutcome> {
  const purchases = ready();
  if (!purchases || !isIdentified()) {
    return { status: 'unavailable' };
  }
  try {
    const pro = hasProEntitlement(await purchases.restorePurchases());
    notifyPro(pro);
    return { status: 'restored', pro };
  } catch (error) {
    return { status: 'error', reason: errorReason(error) };
  }
}

/** Tests: inject a fake SDK (null = no native module); resets all state. */
export function __setPurchasesModuleForTests(mod: PurchasesModule | null | undefined) {
  moduleOverride = mod;
  configured = false;
  identifiedUserId = null;
  currentUserId = null;
  listenerAttached = false;
  proListeners.clear();
  packagesById.clear();
  trialById.clear();
}
