import { Bell, Book, Camera, ChatBubble, Check, CheckCircle, Label, Medal, NavArrowDown, NavArrowUp, Sparks, Trophy, Xmark } from 'iconoir-react-native';
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, View, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  Button,
  IconButton,
  InlineLoader,
  RadioDot,
  StateCard,
  Text,
  borderWidths,
  iconButtonDefaultGlyphSize,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';
import { EkalightMark } from '@/components/ekalight-mark';
import { PRIVACY_POLICY_URL, TERMS_OF_USE_URL, openLegalUrl } from '@/features/auth/legal-links';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import { setRevenueCatPro } from '@/features/monetization/pro-entitlement-store';
import {
  getManagementUrl,
  loadPaywallPackages,
  openManageSubscription,
  purchasePaywallPackage,
  purchasesAvailability,
  restorePurchases,
  lastYearlyTrialStatus,
  type PaywallPackage,
  type PurchaseOutcome,
  type PurchasesAvailability,
  type RestoreOutcome,
} from '@/features/monetization/purchases';
import { revenueCatPaywall, type RevenueCatPaywallProps } from '@/features/monetization/revenuecat-paywall';
import { TrialReminderRow } from '@/features/monetization/trial-reminder-row';
import {
  PAYWALL_HEADLINES,
  PAYWALL_SUBTITLES,
  parsePaywallHeadline,
  useProEntitlement,
  type ProPaywallSource,
} from '@/features/monetization/use-pro-entitlement';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { resolveRuntimeAppEnv } from '@/lib/runtime-config';
import { useScreenTransitionSettled } from '@/lib/use-screen-transition-settled';
import { useAppServices } from '@/providers/app-providers';

export const PAYWALL_SUBTITLE =
  "Don't waste money grading the wrong cards.";

/** The short checklist under the plans: same lines as the paywall designed in RevenueCat. */
export const PRO_HIGHLIGHTS: readonly string[] = [
  'Grade the right cards',
  'Check your whole collection',
  'Compare every grader',
  'Scan your whole binder',
  'Price a pile in one photo',
  'Price alerts and eBay deals',
];

/** One row of "See everything included" (the Pro column of the Free vs Pro table). */
export type ProFeature = {
  key: string;
  Icon: typeof Bell;
  title: string;
  detail: string;
};

export const PRO_FEATURES: readonly ProFeature[] = [
  {
    key: 'grading_checks',
    Icon: Medal,
    title: 'Unlimited grading checks',
    detail: 'Is it worth sending in? Free: 3 a month.',
  },
  {
    key: 'grading_plan',
    Icon: Sparks,
    title: 'Grade my collection',
    detail: 'The full list, up to 1,000 cards. Free: top 3.',
  },
  {
    key: 'compare_graders',
    Icon: Trophy,
    title: 'Compare graders',
    detail: 'PSA, CGC, BGS, TAG and SGC side by side.',
  },
  {
    key: 'binder_scans',
    Icon: Book,
    title: 'Unlimited binder scans',
    detail: 'A whole page in one photo. Free: 3 a month.',
  },
  {
    key: 'chat_photos',
    Icon: Camera,
    title: 'Price many cards from one photo',
    detail: '50 photos a month. Free: 1 a day.',
  },
  {
    key: 'price_alerts',
    Icon: Bell,
    title: 'Price alerts on every card',
    detail: 'Any card, any target. Free: 3 cards.',
  },
  {
    key: 'listing_alerts',
    Icon: Label,
    title: 'eBay deal alerts',
    detail: 'When a card you watch is listed for less.',
  },
  {
    key: 'ask_ekalight',
    Icon: ChatBubble,
    title: 'More Ask Ekalight',
    detail: 'Up to 100 questions a day. Free: 3.',
  },
];

/**
 * Staging/dev builds without the native module show these so the screen can be
 * seen before the store build. Prices are deliberately not real numbers.
 */
export const PREVIEW_PACKAGES: readonly PaywallPackage[] = [
  { id: 'preview-annual', kind: 'annual', title: 'Annual', priceString: '$XX.XX', periodSuffix: '/yr', trialText: '7-day free trial' },
  { id: 'preview-monthly', kind: 'monthly', title: 'Monthly', priceString: '$X.XX', periodSuffix: '/mo', trialText: null },
];

const BILLED: Record<PaywallPackage['kind'], string | null> = {
  annual: 'Billed yearly',
  monthly: 'Billed monthly',
  weekly: 'Billed weekly',
  lifetime: 'One-time payment',
  other: null,
};
const PER_PERIOD: Record<PaywallPackage['kind'], string | null> = {
  annual: 'a year',
  monthly: 'a month',
  weekly: 'a week',
  lifetime: null,
  other: null,
};

/** "Save 33%": annual vs twelve months, from the store's own numbers; null unless both prices exist. */
export function annualSavingsPercent(packages: readonly PaywallPackage[]): number | null {
  const annual = packages.find((pkg) => pkg.kind === 'annual')?.priceAmount;
  const monthly = packages.find((pkg) => pkg.kind === 'monthly')?.priceAmount;
  if (annual == null || monthly == null || annual <= 0 || monthly <= 0) {
    return null;
  }
  const percent = Math.round((1 - annual / (monthly * 12)) * 100);
  return percent > 0 ? percent : null;
}

/** "7-day free trial" -> "7 days free"; null when the store's wording isn't recognised. */
export function trialFreeText(trialText: string | null): string | null {
  const match = trialText ? /^(\d+)-(day|week|month|year) free trial$/.exec(trialText) : null;
  if (!match) {
    return null;
  }
  const count = Number(match[1]);
  return `${count} ${match[2]}${count === 1 ? '' : 's'} free`;
}

/** The pinned line over the CTA: "7 days free, then $39.99 a year. Cancel anytime." */
export function priceSummary(pkg: PaywallPackage): string {
  if (pkg.kind === 'lifetime') {
    return `${pkg.priceString} once. Yours for good.`;
  }
  const period = PER_PERIOD[pkg.kind];
  const price = period ? `${pkg.priceString} ${period}` : `${pkg.priceString}${pkg.periodSuffix ?? ''}`;
  const trial = trialFreeText(pkg.trialText);
  return trial ? `${trial}, then ${price}. Cancel anytime.` : `${price}. Cancel anytime.`;
}

function ctaLabel(pkg: PaywallPackage | null): string {
  if (pkg?.kind === 'lifetime') {
    return 'Get lifetime';
  }
  if (!pkg?.trialText) {
    return 'Subscribe';
  }
  const trial = trialFreeText(pkg.trialText);
  return trial ? `Try ${trial}` : 'Start free trial';
}

/** The store/RevenueCat seam; tests and dev screens pass fakes. */
export type PaywallServices = {
  availability: () => PurchasesAvailability;
  loadPackages: () => Promise<PaywallPackage[] | null>;
  purchase: (packageId: string) => Promise<PurchaseOutcome>;
  restore: () => Promise<RestoreOutcome>;
  managementUrl: () => Promise<string | null>;
  /** The paywall designed in RevenueCat; null = this binary can't draw it, so ours shows. */
  hostedPaywall: () => ComponentType<RevenueCatPaywallProps> | null;
  /** 'staging' | 'development' builds preview the paywall without the native module. */
  appEnv: () => string;
};

const defaultServices: PaywallServices = {
  availability: purchasesAvailability,
  loadPackages: loadPaywallPackages,
  purchase: purchasePaywallPackage,
  restore: restorePurchases,
  managementUrl: getManagementUrl,
  hostedPaywall: revenueCatPaywall,
  appEnv: resolveRuntimeAppEnv,
};

export function isPaywallPreviewEnv(appEnv: string): boolean {
  return appEnv === 'staging' || appEnv === 'development';
}

type PackagesState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; packages: PaywallPackage[] };

type PaywallScreenProps = {
  source: ProPaywallSource;
  /** Title for this visit; anything but short plain text falls back to the source's default. */
  headline?: string | null;
  onClose: () => void;
  services?: Partial<PaywallServices>;
  /** Dev screens only: render the guest state without signing out. */
  forceGuest?: boolean;
  testID?: string;
};

function PlanCard({
  pkg,
  selected,
  disabled,
  savingsPercent,
  onPress,
  testID,
}: {
  pkg: PaywallPackage;
  selected: boolean;
  disabled: boolean;
  savingsPercent: number | null;
  onPress: () => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  const billed = BILLED[pkg.kind];
  return (
    <Pressable
      accessibilityLabel={`${pkg.title}, ${pkg.priceString}${billed ? `, ${billed.toLowerCase()}` : ''}`}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.plan,
        {
          backgroundColor: selected ? theme.colors.gray900 : theme.colors.gray100,
          borderColor: selected ? theme.colors.gray900 : theme.colors.gray200,
        },
      ]}
      testID={testID}
    >
      {savingsPercent != null ? (
        <View
          style={[styles.saveBadge, { backgroundColor: theme.colors.gray900, borderColor: theme.colors.gray0 }]}
          testID={`${testID}-save`}
        >
          <Text style={[theme.typography.captionStrong, { color: theme.colors.gray0 }]}>{`Save ${savingsPercent}%`}</Text>
        </View>
      ) : null}
      {selected ? (
        // Filled radio on the black card: a solid white disc with a black check.
        <View style={[styles.radioOn, { backgroundColor: theme.colors.gray0 }]} testID={`${testID}-radio-on`}>
          <Check
            color={theme.colors.gray900}
            height={layout.paywallCheckIconSize}
            strokeWidth={2}
            width={layout.paywallCheckIconSize}
          />
        </View>
      ) : (
        <RadioDot selected={false} size={layout.paywallCheckBadgeSize} />
      )}
      <Text style={[theme.typography.captionMedium, { color: selected ? theme.colors.gray300 : theme.colors.gray600 }]}>
        {pkg.title}
      </Text>
      <Text
        adjustsFontSizeToFit
        numberOfLines={1}
        style={[theme.typography.titleLarge, { color: selected ? theme.colors.gray0 : theme.colors.gray900 }]}
        testID={`${testID}-price`}
      >
        {pkg.priceString}
      </Text>
      {billed ? (
        <Text
          style={[theme.typography.caption, { color: selected ? theme.colors.gray300 : theme.colors.gray600 }]}
          testID={`${testID}-billing`}
        >
          {billed}
        </Text>
      ) : null}
    </Pressable>
  );
}

function CheckLine({ label }: { label: string }) {
  const theme = useSpotlightTheme();
  return (
    <View style={styles.checkLine}>
      <CheckCircle
        color={theme.colors.gray900}
        height={layout.paywallFeatureIconSize}
        width={layout.paywallFeatureIconSize}
      />
      <Text style={[theme.typography.body, styles.flex, { color: theme.colors.gray900 }]}>{label}</Text>
    </View>
  );
}

function FeatureRow({ feature, first }: { feature: ProFeature; first: boolean }) {
  const theme = useSpotlightTheme();
  const { Icon } = feature;
  return (
    <View
      style={[
        styles.featureRow,
        first ? null : { borderTopColor: theme.colors.gray200, borderTopWidth: borderWidths.ruleSnapped },
      ]}
      testID={`paywall-feature-${feature.key}`}
    >
      <View style={[styles.featureIcon, { backgroundColor: theme.colors.gray200 }]}>
        <Icon color={theme.colors.gray900} height={layout.paywallFeatureIconSize} width={layout.paywallFeatureIconSize} />
      </View>
      <View style={[styles.flex, styles.featureCopy]}>
        <Text style={[theme.typography.titleXsmall, { color: theme.colors.gray900 }]}>{feature.title}</Text>
        <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>{feature.detail}</Text>
      </View>
    </View>
  );
}

/**
 * Ekalight Pro paywall (docs/ekalight-pro-revenuecat-plan-2026-11-29.md).
 * Slide-up, closes with ✕ (top-right, pinned); the CTA bar is pinned to the
 * bottom and everything between scrolls. Monochrome on purpose (owner's
 * reference). Prices, periods and trial text come from the store via
 * RevenueCat; nothing is hard-coded. Without the native module or key it never
 * sells (and never grants) anything.
 *
 * Once the offering has loaded, the offer itself is the paywall designed in the
 * RevenueCat dashboard (`hostedPaywall`). This screen still draws every other
 * state (guest, loading, no plans, already Pro) and the offer on older binaries.
 */
export function PaywallScreen({
  source,
  headline: requestedHeadline,
  onClose,
  services: overrides,
  forceGuest = false,
  testID = 'paywall',
}: PaywallScreenProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const services = { ...defaultServices, ...overrides };
  const servicesRef = useRef(services);
  servicesRef.current = services;
  const { sessionOwnerKey } = useAppServices();
  const guestGate = useGuestGate();
  const isGuest = forceGuest || guestGate.isGuest;
  const { openLogin } = guestGate;
  const entitlement = useProEntitlement();
  const [availability] = useState(() => services.availability());
  const [preview] = useState(() => availability !== 'available' && isPaywallPreviewEnv(services.appEnv()));
  const [packages, setPackages] = useState<PackagesState>({ kind: 'loading' });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'purchase' | 'restore' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [managementUrl, setManagementUrl] = useState<string | null>(null);
  const [HostedPaywall] = useState(() => services.hostedPaywall());
  const hostedTrialRef = useRef(false);
  // A free trial was bought on this visit (never set by a restore or an existing plan).
  const [startedTrial, setStartedTrial] = useState(false);

  // paywall_dismissed on the way out (✕ or swipe down): how long it was open,
  // the plan selected at the time, and whether they bought.
  const selectedKindRef = useRef<string | null>(null);
  const purchasedRef = useRef(false);
  useEffect(() => {
    capturePostHogEvent(AnalyticsEvent.paywallViewed, { source });
    const openedAt = Date.now();
    return () => {
      capturePostHogEvent(AnalyticsEvent.paywallDismissed, {
        source,
        package: selectedKindRef.current,
        seconds_open: Math.round((Date.now() - openedAt) / 1000),
        purchased: purchasedRef.current,
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per open
  }, []);
  const selectPackage = useCallback((pkg: PaywallPackage) => {
    setSelectedId(pkg.id);
    capturePostHogEvent(AnalyticsEvent.paywallPackageSelected, { source, package: pkg.kind });
  }, [source]);

  const sourceRef = useRef(source);
  sourceRef.current = source;
  const loadPackages = useCallback(() => {
    setPackages({ kind: 'loading' });
    void servicesRef.current.loadPackages().then((loaded) => {
      if (!loaded) {
        setPackages({ kind: 'error' });
        return;
      }
      setPackages({ kind: 'ready', packages: loaded });
      const trial = lastYearlyTrialStatus();
      capturePostHogEvent(AnalyticsEvent.paywallPlansLoaded, {
        source: sourceRef.current,
        plans: loaded.length,
        trial_offered: trial?.offered ?? null,
        trial_eligibility: trial?.eligibility ?? null,
      });
      setSelectedId((current) => current ?? loaded[0]?.id ?? null);
    });
  }, []);

  const canSell = availability === 'available' && !isGuest && !entitlement.isPro;
  useEffect(() => {
    if (canSell) {
      loadPackages();
    }
  }, [canSell, loadPackages]);

  useEffect(() => {
    if (entitlement.isPro && availability === 'available') {
      void servicesRef.current.managementUrl().then(setManagementUrl);
    }
  }, [availability, entitlement.isPro]);

  const selected = packages.kind === 'ready' ? packages.packages.find((pkg) => pkg.id === selectedId) ?? null : null;
  // Not entitlement.isPro alone: a purchase that hasn't unlocked yet needs our notice.
  const [hostedDone, setHostedDone] = useState(false);
  // RevenueCat's live `pro` can land before the SDK view reports the purchase or restore:
  // unmounting it then would drop that event (and the server re-check it triggers).
  const [hostedBusy, setHostedBusy] = useState(false);
  const wantsHosted = HostedPaywall != null && (canSell || hostedBusy) && !hostedDone
    && packages.kind === 'ready' && packages.packages.length > 0;
  // iOS never tells a view controller added mid-slide that it appeared, and the SDK's page
  // then draws nothing. With cached plans that was every other open (reproduced 2026-12-26),
  // so "Loading plans…" stays up until the slide ends.
  const slideDone = useScreenTransitionSettled({ outerSlide: true });
  const showHosted = wantsHosted && slideDone;
  // Opened from the chat's composer, the keyboard may still be up.
  useEffect(() => {
    Keyboard.dismiss();
  }, []);
  // The hosted paywall keeps its own selection and reports each plan tapped.
  if (!HostedPaywall) {
    selectedKindRef.current = selected?.kind ?? null;
  }

  const purchase = useCallback(async () => {
    if (!selected || busy) {
      return;
    }
    setNotice(null);
    setBusy('purchase');
    capturePostHogEvent(AnalyticsEvent.purchaseStarted, { package: selected.kind });
    try {
      const outcome = await servicesRef.current.purchase(selected.id);
      if (outcome.status === 'purchased') {
        capturePostHogEvent(AnalyticsEvent.purchaseCompleted, { package: selected.kind, trial: outcome.trial });
        purchasedRef.current = true;
        setStartedTrial(outcome.trial);
        if (outcome.pro) {
          setRevenueCatPro(sessionOwnerKey, true);
        } else {
          setNotice('Your purchase went through. Pro will switch on in a moment.');
        }
        await entitlement.refresh({ recheck: true });
      } else if (outcome.status === 'pending') {
        capturePostHogEvent(AnalyticsEvent.purchaseFailed, { reason: 'pending' });
        setNotice('Your purchase is waiting for approval. Pro switches on once it goes through.');
      } else if (outcome.status === 'cancelled') {
        capturePostHogEvent(AnalyticsEvent.purchaseFailed, { reason: 'cancelled' });
      } else {
        capturePostHogEvent(AnalyticsEvent.purchaseFailed, {
          reason: outcome.status === 'error' ? outcome.reason : 'unavailable',
        });
        setNotice("Couldn't complete the purchase. You weren't charged. Please try again.");
      }
    } finally {
      setBusy(null);
    }
  }, [busy, entitlement, selected, sessionOwnerKey]);

  const restore = useCallback(async () => {
    if (busy) {
      return;
    }
    setNotice(null);
    setBusy('restore');
    try {
      const outcome = await servicesRef.current.restore();
      if (outcome.status === 'restored') {
        capturePostHogEvent(AnalyticsEvent.purchaseRestored, { pro: outcome.pro });
        setRevenueCatPro(sessionOwnerKey, outcome.pro);
        await entitlement.refresh({ recheck: outcome.pro });
        if (!outcome.pro) {
          setNotice('No Ekalight Pro subscription was found for this account.');
        }
      } else {
        setNotice("Couldn't restore purchases. Please try again.");
      }
    } finally {
      setBusy(null);
    }
  }, [busy, entitlement, sessionOwnerKey]);

  const hostedPurchaseCompleted = (pro: boolean) => {
    capturePostHogEvent(AnalyticsEvent.purchaseCompleted, {
      package: selectedKindRef.current,
      trial: hostedTrialRef.current,
    });
    purchasedRef.current = true;
    setStartedTrial(hostedTrialRef.current);
    if (pro) {
      setRevenueCatPro(sessionOwnerKey, true);
    } else {
      setNotice('Your purchase went through. Pro will switch on in a moment.');
    }
    setHostedDone(true);
    setHostedBusy(false);
    void entitlement.refresh({ recheck: true });
  };
  const hostedRestored = (pro: boolean) => {
    setHostedBusy(false);
    capturePostHogEvent(AnalyticsEvent.purchaseRestored, { pro });
    setRevenueCatPro(sessionOwnerKey, pro);
    void entitlement.refresh({ recheck: pro });
  };

  const customHeadline = parsePaywallHeadline(requestedHeadline);
  const headline = customHeadline ?? PAYWALL_HEADLINES[source];
  const momentSubtitle = PAYWALL_SUBTITLES[source];
  // Our own page leads with the headline only for moments that bring one; the rest keep "Ekalight Pro".
  const showHeadline = !entitlement.isPro && (customHeadline != null || momentSubtitle != null);

  const [expanded, setExpanded] = useState(false);
  const showRestore = !isGuest && availability === 'available' && !entitlement.isPro;
  const linkStyle = [theme.typography.overlineMedium, { color: theme.colors.gray600 }];
  const separator = <Text style={[theme.typography.overline, { color: theme.colors.gray500 }]}>·</Text>;
  const links = (
    <View style={styles.links} testID={`${testID}-legal`}>
      {showRestore ? (
        <>
          <Text
            accessibilityRole="button"
            accessibilityState={{ disabled: busy != null }}
            disabled={busy != null}
            onPress={() => {
              void restore();
            }}
            style={linkStyle}
            testID={`${testID}-restore`}
          >
            {busy === 'restore' ? 'Restoring…' : 'Restore purchases'}
          </Text>
          {separator}
        </>
      ) : null}
      <Text
        accessibilityRole="link"
        onPress={() => openLegalUrl(TERMS_OF_USE_URL)}
        style={linkStyle}
        testID={`${testID}-terms`}
      >
        Terms
      </Text>
      {separator}
      <Text
        accessibilityRole="link"
        onPress={() => openLegalUrl(PRIVACY_POLICY_URL)}
        style={linkStyle}
        testID={`${testID}-privacy`}
      >
        Privacy
      </Text>
    </View>
  );

  const planList = (list: readonly PaywallPackage[], disabled: boolean) => {
    const savings = annualSavingsPercent(list);
    return (
      <View
        accessibilityRole="radiogroup"
        style={[styles.plans, list.length > 2 ? styles.plansStacked : styles.plansRow]}
        testID={`${testID}-packages`}
      >
        {list.map((pkg) => (
          <PlanCard
            disabled={disabled}
            key={pkg.id}
            onPress={() => selectPackage(pkg)}
            pkg={pkg}
            savingsPercent={pkg.kind === 'annual' ? savings : null}
            selected={disabled ? pkg.id === list[0]?.id : pkg.id === selectedId}
            testID={`${testID}-package-${pkg.kind}`}
          />
        ))}
      </View>
    );
  };

  // `offer` fills the scroll above the checklist; `cta` + `ctaNote` sit in the pinned bottom bar.
  let offer: ReactNode = null;
  let offered: PaywallPackage | null = null;
  let cta: ReactNode = null;
  if (entitlement.isPro) {
    offer = (
      <>
        {/* The black card of the selected plan on the RevenueCat paywall. */}
        <View style={[styles.activeCard, { backgroundColor: theme.colors.gray900 }]} testID={`${testID}-active`}>
          <View style={[styles.flex, styles.featureCopy]}>
            <Text style={[theme.typography.titleSmall, { color: theme.colors.gray0 }]}>{"You’re on Pro"}</Text>
            <Text style={[theme.typography.caption, { color: theme.colors.gray300 }]}>
              Thanks for supporting Ekalight. Everything below is unlocked.
            </Text>
          </View>
          <View style={[styles.radioOn, { backgroundColor: theme.colors.gray0 }]}>
            <Check
              color={theme.colors.gray900}
              height={layout.paywallCheckIconSize}
              strokeWidth={2}
              width={layout.paywallCheckIconSize}
            />
          </View>
        </View>
        {startedTrial ? <TrialReminderRow testID={`${testID}-trial-reminder`} /> : null}
      </>
    );
    cta = managementUrl ? (
      <Button
        label="Manage subscription"
        onPress={() => {
          void openManageSubscription(managementUrl);
        }}
        size="lg"
        testID={`${testID}-manage`}
        variant="outline"
      />
    ) : null;
  } else if (isGuest) {
    offer = (
      <Text style={[theme.typography.body, styles.centered, { color: theme.colors.gray700 }]} testID={`${testID}-guest`}>
        Sign in so Pro stays with your account on every device.
      </Text>
    );
    cta = <Button label="Sign in to subscribe" onPress={openLogin} size="lg" testID={`${testID}-sign-in`} variant="dark" />;
  } else if (availability !== 'available' && preview) {
    offered = PREVIEW_PACKAGES[0] ?? null;
    offer = <View testID={`${testID}-preview`}>{planList(PREVIEW_PACKAGES, true)}</View>;
    cta = (
      <Button
        disabled
        disabledAppearance="faded"
        label="Purchases arrive with the next build"
        size="lg"
        testID={`${testID}-purchase`}
        variant="dark"
      />
    );
  } else if (availability !== 'available') {
    offer = (
      <StateCard
        message="Update Ekalight to the latest version to subscribe."
        testID={`${testID}-unavailable`}
        title="Pro isn't available in this build yet"
        variant="muted"
      />
    );
  } else if (packages.kind === 'loading' || (wantsHosted && !slideDone)) {
    offer = <InlineLoader label="Loading plans…" testID={`${testID}-loading`} />;
  } else if (packages.kind === 'ready' && packages.packages.length === 0) {
    offer = (
      <StateCard
        actionLabel="Try again"
        actionTestID={`${testID}-retry`}
        message="Subscriptions are being set up. Please check back soon."
        onActionPress={loadPackages}
        testID={`${testID}-no-plans`}
        title="Plans aren't available yet"
        variant="muted"
      />
    );
  } else if (packages.kind === 'error') {
    offer = (
      <StateCard
        actionLabel="Try again"
        actionTestID={`${testID}-retry`}
        message="Check your connection and try again."
        onActionPress={loadPackages}
        testID={`${testID}-error`}
        title="Couldn't load plans"
        variant="muted"
      />
    );
  } else {
    offered = selected;
    offer = <View testID={`${testID}-ready`}>{planList(packages.packages, busy != null)}</View>;
    cta = (
      <Button
        disabled={!selected || busy != null}
        label={busy === 'purchase' ? 'Working…' : ctaLabel(selected)}
        leadingAccessory={
          <Sparks color={theme.colors.gray0} height={iconButtonDefaultGlyphSize} width={iconButtonDefaultGlyphSize} />
        }
        onPress={() => {
          void purchase();
        }}
        size="lg"
        testID={`${testID}-purchase`}
        variant="dark"
      />
    );
  }

  if (showHosted) {
    return (
      <View style={[styles.root, { backgroundColor: theme.colors.gray0 }]} testID={`${testID}-hosted`}>
        {/* Behind the SDK's page: if that ever draws nothing, there is still a way out. */}
        <View style={[styles.header, styles.hostedClose, { paddingHorizontal: theme.layout.pageGutter, top: insets.top }]}>
          <IconButton accessibilityLabel="Close" onPress={onClose} testID={`${testID}-hosted-close`} variant="outlined">
            <Xmark color={theme.colors.gray900} height={iconButtonDefaultGlyphSize} width={iconButtonDefaultGlyphSize} />
          </IconButton>
        </View>
        <HostedPaywall
          headline={headline}
          subtitle={momentSubtitle}
          onDismiss={() => {
            // The SDK also dismisses after a purchase; stay to show "You're on Pro".
            if (!purchasedRef.current) {
              onClose();
            }
          }}
          onPlanSelected={(kind) => {
            selectedKindRef.current = kind;
            capturePostHogEvent(AnalyticsEvent.paywallPackageSelected, { source, package: kind });
          }}
          onPurchaseCompleted={hostedPurchaseCompleted}
          onPurchaseFailed={(reason) => {
            setHostedBusy(false);
            capturePostHogEvent(AnalyticsEvent.purchaseFailed, { reason });
          }}
          onPurchaseStarted={({ kind, trial }) => {
            setHostedBusy(true);
            selectedKindRef.current = kind;
            hostedTrialRef.current = trial;
            capturePostHogEvent(AnalyticsEvent.purchaseStarted, { package: kind });
          }}
          onRestoreFailed={() => setHostedBusy(false)}
          onRestoreStarted={() => setHostedBusy(true)}
          onRestored={hostedRestored}
        />
      </View>
    );
  }

  const selling = offered != null;
  const ctaNote = offered ? priceSummary(offered) : null;

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.gray0, paddingTop: insets.top }]} testID={testID}>
      <View style={[styles.header, { paddingHorizontal: theme.layout.pageGutter }]}>
        {Platform.OS === 'android' ? (
          // Android: the shared puck (matches Home's menu bubble); iOS keeps the outlined circle.
          <ChromeBackButton glyph="close" onPress={onClose} testID={`${testID}-close`} />
        ) : (
          <IconButton accessibilityLabel="Close" onPress={onClose} testID={`${testID}-close`} variant="outlined">
            <Xmark color={theme.colors.gray900} height={iconButtonDefaultGlyphSize} width={iconButtonDefaultGlyphSize} />
          </IconButton>
        )}
      </View>
      <ScrollView
        contentContainerStyle={[styles.body, { paddingHorizontal: theme.layout.pageGutter }]}
        showsVerticalScrollIndicator={false}
        style={styles.flex}
      >
        <View style={styles.intro}>
          <View style={[styles.glyphBadge, { backgroundColor: theme.colors.gray100 }]}>
            <EkalightMark height={layout.paywallMarkHeight} width={layout.paywallMarkWidth} />
          </View>
          {showHeadline ? (
            <Text style={[theme.typography.captionMedium, { color: theme.colors.gray600 }]} testID={`${testID}-product`}>
              Ekalight Pro
            </Text>
          ) : null}
          <Text style={[theme.typography.display, styles.centered, { color: theme.colors.gray900 }]} testID={`${testID}-title`}>
            {showHeadline ? headline : 'Ekalight Pro'}
          </Text>
          <Text style={[theme.typography.body, styles.centered, { color: theme.colors.gray600 }]} testID={`${testID}-subtitle`}>
            {showHeadline && momentSubtitle ? momentSubtitle : PAYWALL_SUBTITLE}
          </Text>
          {preview && !entitlement.isPro && !isGuest ? (
            <View style={[styles.previewPill, { backgroundColor: theme.colors.gray100 }]} testID={`${testID}-preview-banner`}>
              <Text style={[theme.typography.captionMedium, { color: theme.colors.gray600 }]}>Preview</Text>
            </View>
          ) : null}
        </View>
        {offer}
        <View style={[styles.checklist, { borderColor: theme.colors.gray200 }]} testID={`${testID}-benefits`}>
          {PRO_HIGHLIGHTS.map((label) => (
            <CheckLine key={label} label={label} />
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          hitSlop={spacing.xxs}
          onPress={() => setExpanded((value) => !value)}
          style={styles.expander}
          testID={`${testID}-see-all`}
        >
          <Text style={[theme.typography.label, { color: theme.colors.gray900 }]}>
            {expanded ? 'Hide the full list' : 'See everything included'}
          </Text>
          {expanded ? (
            <NavArrowUp color={theme.colors.gray900} height={layout.paywallCheckIconSize} width={layout.paywallCheckIconSize} />
          ) : (
            <NavArrowDown color={theme.colors.gray900} height={layout.paywallCheckIconSize} width={layout.paywallCheckIconSize} />
          )}
        </Pressable>
        {expanded ? (
          <View style={[styles.featureList, { backgroundColor: theme.colors.gray50 }]} testID={`${testID}-features`}>
            {PRO_FEATURES.map((feature, index) => (
              <FeatureRow feature={feature} first={index === 0} key={feature.key} />
            ))}
          </View>
        ) : null}
        {selling && offered?.kind !== 'lifetime' ? (
          <View style={styles.finePrint}>
            <Text style={[theme.typography.overline, styles.centered, { color: theme.colors.gray600 }]} testID={`${testID}-disclosure`}>
              Auto-renews. Cancel in Settings at least 24 hours before it renews.
            </Text>
          </View>
        ) : null}
      </ScrollView>
      <View
        style={[
          styles.bottomBar,
          {
            backgroundColor: theme.colors.gray0,
            borderTopColor: theme.colors.gray200,
            paddingBottom: Math.max(insets.bottom, spacing.sm),
            paddingHorizontal: theme.layout.pageGutter,
          },
        ]}
        testID={`${testID}-bottom-bar`}
      >
        {notice ? (
          <Text style={[theme.typography.caption, styles.centered, { color: theme.colors.gray700 }]} testID={`${testID}-notice`}>
            {notice}
          </Text>
        ) : null}
        {ctaNote ? (
          <Text style={[theme.typography.caption, styles.centered, { color: theme.colors.gray600 }]} testID={`${testID}-cta-note`}>
            {ctaNote}
          </Text>
        ) : null}
        {cta}
        {links}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  activeCard: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.lg,
    flexDirection: 'row',
    gap: spacing.xs,
    padding: spacing.sm,
  },
  body: {
    gap: spacing.lg,
    paddingBottom: spacing.lg,
    paddingTop: spacing.xxs,
  },
  bottomBar: {
    borderTopWidth: borderWidths.rule,
    gap: spacing.xs,
    paddingTop: spacing.xs,
  },
  centered: {
    textAlign: 'center',
  },
  checkLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  checklist: {
    borderCurve: 'continuous',
    borderRadius: radii.lg,
    borderWidth: borderWidths.containerRule,
    gap: spacing.xs,
    padding: spacing.sm,
  },
  expander: {
    alignItems: 'center',
    alignSelf: 'center',
    flexDirection: 'row',
    gap: spacing.xxxs,
  },
  featureCopy: {
    gap: spacing.xxxs,
  },
  featureIcon: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    height: layout.paywallFeatureIconBadgeSize,
    justifyContent: 'center',
    width: layout.paywallFeatureIconBadgeSize,
  },
  featureList: {
    borderCurve: 'continuous',
    borderRadius: radii.lg,
    paddingHorizontal: spacing.sm,
  },
  featureRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.xs,
    paddingVertical: spacing.sm,
  },
  finePrint: {
    gap: spacing.xs,
  },
  flex: {
    flex: 1,
  },
  glyphBadge: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    height: layout.paywallGlyphBadgeSize,
    justifyContent: 'center',
    marginBottom: spacing.xxs,
    width: layout.paywallGlyphBadgeSize,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingVertical: spacing.xxs,
  },
  hostedClose: {
    left: 0,
    position: 'absolute',
    right: 0,
  },
  intro: {
    alignItems: 'center',
    gap: spacing.xxs,
  },
  links: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
    justifyContent: 'center',
  },
  plan: {
    borderCurve: 'continuous',
    borderRadius: radii.lg,
    borderWidth: borderWidths.rule,
    flex: 1,
    gap: spacing.xxxs,
    padding: spacing.sm,
  },
  plans: {
    gap: spacing.xs,
    paddingTop: spacing.xs,
  },
  plansRow: {
    flexDirection: 'row',
  },
  plansStacked: {
    flexDirection: 'column',
  },
  previewPill: {
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    marginTop: spacing.xxxs,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xxxs,
  },
  radioOn: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    height: layout.paywallCheckBadgeSize,
    justifyContent: 'center',
    width: layout.paywallCheckBadgeSize,
  },
  root: {
    flex: 1,
  },
  saveBadge: {
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    borderWidth: borderWidths.containerRule,
    paddingHorizontal: spacing.xxs,
    paddingVertical: spacing.xxxs,
    position: 'absolute',
    right: spacing.sm,
    top: -spacing.xs,
  },
});
