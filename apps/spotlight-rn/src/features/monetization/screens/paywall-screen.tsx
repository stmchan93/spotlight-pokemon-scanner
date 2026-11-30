import { Check } from 'iconoir-react-native';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  Button,
  InlineLoader,
  RadioDot,
  StateCard,
  Text,
  borderWidths,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';
import { PRIVACY_POLICY_URL, TERMS_OF_USE_URL, openLegalUrl } from '@/features/auth/legal-links';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import { setRevenueCatPro } from '@/features/monetization/pro-entitlement-store';
import {
  getManagementUrl,
  loadPaywallPackages,
  purchasePaywallPackage,
  purchasesAvailability,
  restorePurchases,
  type PaywallPackage,
  type PurchaseOutcome,
  type PurchasesAvailability,
  type RestoreOutcome,
} from '@/features/monetization/purchases';
import { useProEntitlement, type ProPaywallSource } from '@/features/monetization/use-pro-entitlement';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { resolveRuntimeAppEnv } from '@/lib/runtime-config';
import { useAppServices } from '@/providers/app-providers';

/** The Pro column of the plan's Free vs Pro table. */
export const PRO_BENEFITS: readonly string[] = [
  'Price alerts on every watched card (free: 3 cards)',
  'eBay listing alerts for your Watchlist',
  'Compare graders and Best Value Grader',
  'Your full collection grading plan, up to 1,000 cards',
  'Unlimited Ask Ekalight questions (free: 3 a day)',
];

/**
 * Staging/dev builds without the native module show these so the screen can be
 * seen before the store build. Prices are deliberately not real numbers.
 */
export const PREVIEW_PACKAGES: readonly PaywallPackage[] = [
  { id: 'preview-annual', kind: 'annual', title: 'Annual', priceString: '$XX.XX', periodSuffix: '/yr', trialText: '7-day free trial' },
  { id: 'preview-monthly', kind: 'monthly', title: 'Monthly', priceString: '$X.XX', periodSuffix: '/mo', trialText: null },
];

/** The store/RevenueCat seam; tests and dev screens pass fakes. */
export type PaywallServices = {
  availability: () => PurchasesAvailability;
  loadPackages: () => Promise<PaywallPackage[] | null>;
  purchase: (packageId: string) => Promise<PurchaseOutcome>;
  restore: () => Promise<RestoreOutcome>;
  managementUrl: () => Promise<string | null>;
  /** 'staging' | 'development' builds preview the paywall without the native module. */
  appEnv: () => string;
};

const defaultServices: PaywallServices = {
  availability: purchasesAvailability,
  loadPackages: loadPaywallPackages,
  purchase: purchasePaywallPackage,
  restore: restorePurchases,
  managementUrl: getManagementUrl,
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
  onClose: () => void;
  services?: Partial<PaywallServices>;
  /** Dev screens only: render the guest state without signing out. */
  forceGuest?: boolean;
  testID?: string;
};

function PackageOption({
  pkg,
  selected,
  disabled,
  onPress,
  testID,
}: {
  pkg: PaywallPackage;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.option,
        {
          backgroundColor: selected ? theme.colors.purple50 : theme.colors.gray0,
          borderColor: selected ? theme.colors.brandStrong : theme.colors.gray300,
        },
      ]}
      testID={testID}
    >
      <RadioDot selected={selected} />
      <View style={styles.optionCopy}>
        <Text style={[theme.typography.label, { color: theme.colors.gray900 }]}>{pkg.title}</Text>
        {pkg.trialText ? (
          <Text style={[theme.typography.caption, { color: theme.colors.green500 }]} testID={`${testID}-trial`}>
            {pkg.trialText}
          </Text>
        ) : null}
      </View>
      <Text style={[theme.typography.label, { color: theme.colors.gray900 }]} testID={`${testID}-price`}>
        {`${pkg.priceString}${pkg.periodSuffix ?? ''}`}
      </Text>
    </Pressable>
  );
}

/**
 * Ekalight Pro paywall (docs/ekalight-pro-revenuecat-plan-2026-11-29.md).
 * Slide-up, closes with ✕. Prices, periods and trial text come from the store
 * via RevenueCat; nothing is hard-coded. Without the native module or key it
 * never sells (and never grants) anything.
 */
export function PaywallScreen({
  source,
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

  useEffect(() => {
    capturePostHogEvent(AnalyticsEvent.paywallViewed, { source });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per open
  }, []);

  const loadPackages = useCallback(() => {
    setPackages({ kind: 'loading' });
    void servicesRef.current.loadPackages().then((loaded) => {
      if (!loaded) {
        setPackages({ kind: 'error' });
        return;
      }
      setPackages({ kind: 'ready', packages: loaded });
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

  const legal = (
    <View style={styles.legal} testID={`${testID}-legal`}>
      <Text
        accessibilityRole="link"
        onPress={() => openLegalUrl(TERMS_OF_USE_URL)}
        style={[theme.typography.captionMedium, { color: theme.colors.gray700 }]}
        testID={`${testID}-terms`}
      >
        Terms of Use
      </Text>
      <Text style={[theme.typography.caption, { color: theme.colors.gray500 }]}>·</Text>
      <Text
        accessibilityRole="link"
        onPress={() => openLegalUrl(PRIVACY_POLICY_URL)}
        style={[theme.typography.captionMedium, { color: theme.colors.gray700 }]}
        testID={`${testID}-privacy`}
      >
        Privacy Policy
      </Text>
    </View>
  );

  const packageList = (list: readonly PaywallPackage[], disabled: boolean) => (
    <View accessibilityRole="radiogroup" style={styles.options} testID={`${testID}-packages`}>
      {list.map((pkg) => (
        <PackageOption
          disabled={disabled}
          key={pkg.id}
          onPress={() => setSelectedId(pkg.id)}
          pkg={pkg}
          selected={disabled ? pkg.id === list[0]?.id : pkg.id === selectedId}
          testID={`${testID}-package-${pkg.kind}`}
        />
      ))}
    </View>
  );

  let body: ReactNode;
  if (entitlement.isPro) {
    body = (
      <View style={styles.block} testID={`${testID}-active`}>
        <StateCard
          message="Thanks for supporting Ekalight. Everything above is unlocked."
          title="You have Ekalight Pro"
          variant="muted"
        />
        {managementUrl ? (
          <Button
            label="Manage subscription"
            onPress={() => {
              void Linking.openURL(managementUrl).catch(() => undefined);
            }}
            shape="rounded"
            testID={`${testID}-manage`}
            variant="outline"
          />
        ) : null}
      </View>
    );
  } else if (isGuest) {
    body = (
      <View style={styles.block} testID={`${testID}-guest`}>
        <Text style={[theme.typography.body, { color: theme.colors.gray700 }]}>
          Sign in so Pro stays with your account on every device.
        </Text>
        <Button label="Sign in to subscribe" onPress={openLogin} shape="rounded" testID={`${testID}-sign-in`} />
      </View>
    );
  } else if (availability !== 'available' && preview) {
    body = (
      <View style={styles.block} testID={`${testID}-preview`}>
        <View style={[styles.banner, { backgroundColor: theme.colors.purple50 }]} testID={`${testID}-preview-banner`}>
          <Text style={[theme.typography.captionMedium, { color: theme.colors.brandStrong }]}>
            Preview — purchases arrive with the next app build
          </Text>
        </View>
        {packageList(PREVIEW_PACKAGES, true)}
        <Button disabled label="Start free trial" shape="rounded" testID={`${testID}-purchase`} />
      </View>
    );
  } else if (availability !== 'available') {
    body = (
      <StateCard
        message="Update Ekalight to the latest version to subscribe."
        testID={`${testID}-unavailable`}
        title="Pro isn't available in this build yet"
        variant="muted"
      />
    );
  } else if (packages.kind === 'loading') {
    body = <InlineLoader label="Loading plans…" testID={`${testID}-loading`} />;
  } else if (packages.kind === 'error' || packages.packages.length === 0) {
    body = (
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
    body = (
      <View style={styles.block} testID={`${testID}-ready`}>
        {packageList(packages.packages, busy != null)}
        <Button
          disabled={!selected || busy != null}
          label={busy === 'purchase' ? 'Working…' : selected?.trialText ? 'Start free trial' : 'Subscribe'}
          onPress={() => {
            void purchase();
          }}
          shape="rounded"
          testID={`${testID}-purchase`}
        />
        <Text style={[theme.typography.overline, { color: theme.colors.gray600 }]} testID={`${testID}-disclosure`}>
          {selected?.trialText
            ? `After the ${selected.trialText}, ${selected.priceString}${selected.periodSuffix ?? ''}. `
            : ''}
          Renews automatically until cancelled. Cancel anytime in your store account settings at least 24 hours before
          the period ends.
        </Text>
      </View>
    );
  }

  const showRestore = !isGuest && availability === 'available';

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.safeArea, { backgroundColor: theme.colors.gray0 }]} testID={testID}>
      <View style={[styles.header, { paddingHorizontal: theme.layout.pageGutter }]}>
        <ChromeBackButton glyph="close" onPress={onClose} testID={`${testID}-close`} />
      </View>
      <ScrollView
        contentContainerStyle={[
          styles.body,
          { paddingBottom: insets.bottom + spacing.xxxl, paddingHorizontal: theme.layout.pageGutter },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.hero}>
          <Text style={[theme.typography.display, { color: theme.colors.gray900 }]} testID={`${testID}-title`}>
            Ekalight Pro
          </Text>
          <Text style={[theme.typography.body, { color: theme.colors.gray700 }]}>
            Scanning, your collection and prices stay free. Pro adds:
          </Text>
        </View>
        <View style={styles.benefits} testID={`${testID}-benefits`}>
          {PRO_BENEFITS.map((benefit) => (
            <View key={benefit} style={styles.benefit}>
              <Check color={theme.colors.brandStrong} height={spacing.lg} width={spacing.lg} />
              <Text style={[theme.typography.body, styles.benefitText, { color: theme.colors.gray900 }]}>{benefit}</Text>
            </View>
          ))}
        </View>
        {body}
        {notice ? (
          <Text style={[theme.typography.caption, { color: theme.colors.gray700 }]} testID={`${testID}-notice`}>
            {notice}
          </Text>
        ) : null}
        {showRestore ? (
          <Button
            disabled={busy != null}
            label={busy === 'restore' ? 'Restoring…' : 'Restore purchases'}
            onPress={() => {
              void restore();
            }}
            shape="rounded"
            size="sm"
            testID={`${testID}-restore`}
            variant="ghost"
          />
        ) : null}
        {legal}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  benefit: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  benefitText: {
    flex: 1,
  },
  benefits: {
    gap: spacing.sm,
  },
  block: {
    gap: spacing.sm,
  },
  body: {
    gap: spacing.lg,
    paddingTop: spacing.sm,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    paddingTop: spacing.xxs,
  },
  hero: {
    gap: spacing.xxs,
  },
  legal: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
    justifyContent: 'center',
  },
  option: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.md,
    borderWidth: borderWidths.rule,
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.sm,
  },
  optionCopy: {
    flex: 1,
    gap: spacing.xxxs,
  },
  options: {
    gap: spacing.xs,
  },
  safeArea: {
    flex: 1,
  },
});
