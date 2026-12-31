import { useMemo, type ComponentType } from 'react';
import { NativeModules, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import {
  describePurchasesPackage,
  hasProEntitlement,
  paywallPackageKind,
  purchaseErrorReason,
  type CustomerInfoLike,
  type PurchasesPackageLike,
} from '@/features/monetization/purchases';

/**
 * The paywall designed in the RevenueCat dashboard (Flows and Paywalls), drawn by
 * react-native-purchases-ui. Same rule as purchases.ts: a NATIVE module, so it is
 * lazy-required and a binary without it gets null (the screen keeps our own paywall).
 */
type NativePaywallProps = {
  /**
   * Text the dashboard design reads as `{{ custom.headline }}` / `{{ custom.subtitle }}` (it has
   * its own defaults). The SDK only looks up names the design uses, so an extra one does nothing.
   */
  options?: { customVariables: Record<string, { type: 'string'; value: string }> };
  style?: StyleProp<ViewStyle>;
  onPurchaseStarted?: (event: { packageBeingPurchased: PurchasesPackageLike }) => void;
  onPurchaseCompleted?: (event: { customerInfo: CustomerInfoLike }) => void;
  onPurchaseError?: (event: { error: unknown }) => void;
  onPurchaseCancelled?: () => void;
  onRestoreStarted?: () => void;
  onRestoreError?: () => void;
  onRestoreCompleted?: (event: { customerInfo: CustomerInfoLike }) => void;
  onDismiss?: () => void;
  onInteraction?: (event: { component_type: string; destination_package_id?: string }) => void;
};

export type RevenueCatPaywallProps = {
  headline: string;
  /** Sent only when given; the design's own line shows otherwise. */
  subtitle?: string;
  onPlanSelected: (kind: string) => void;
  onPurchaseStarted: (plan: { kind: string; trial: boolean }) => void;
  onPurchaseCompleted: (pro: boolean) => void;
  onPurchaseFailed: (reason: string) => void;
  onRestoreStarted: () => void;
  onRestored: (pro: boolean) => void;
  onRestoreFailed: () => void;
  onDismiss: () => void;
};

function loadNativePaywall(): ComponentType<NativePaywallProps> | null {
  // Checked before the require: the package builds its event emitters on import.
  if (process.env.NODE_ENV === 'test' || !NativeModules.RNPaywalls) {
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-purchases-ui') as { default?: { Paywall?: ComponentType<NativePaywallProps> } };
    return mod.default?.Paywall ?? null;
  } catch {
    return null;
  }
}

/** Wraps the SDK's view so the screen deals in plan kinds and `pro`, not SDK objects. */
export function createRevenueCatPaywall(
  NativePaywall: ComponentType<NativePaywallProps>,
): ComponentType<RevenueCatPaywallProps> {
  return function RevenueCatPaywall({
    headline,
    subtitle,
    onPlanSelected,
    onPurchaseStarted,
    onPurchaseCompleted,
    onPurchaseFailed,
    onRestoreStarted,
    onRestored,
    onRestoreFailed,
    onDismiss,
  }: RevenueCatPaywallProps) {
    // Stable, so a re-render never hands the native view new options mid-purchase.
    const options = useMemo(
      () => ({
        customVariables: {
          headline: { type: 'string' as const, value: headline },
          ...(subtitle ? { subtitle: { type: 'string' as const, value: subtitle } } : {}),
        },
      }),
      [headline, subtitle],
    );
    return (
      <NativePaywall
        options={options}
        onDismiss={onDismiss}
        onInteraction={(event) => {
          const kind = event.component_type === 'package' ? paywallPackageKind(event.destination_package_id) : null;
          if (kind) {
            onPlanSelected(kind);
          }
        }}
        onPurchaseCancelled={() => onPurchaseFailed('cancelled')}
        onPurchaseCompleted={({ customerInfo }) => onPurchaseCompleted(hasProEntitlement(customerInfo))}
        onPurchaseError={({ error }) => {
          const reason = purchaseErrorReason(error);
          // A cancel has its own callback; don't log it twice.
          if (reason !== 'cancelled') {
            onPurchaseFailed(reason);
          }
        }}
        onPurchaseStarted={({ packageBeingPurchased }) =>
          onPurchaseStarted(describePurchasesPackage(packageBeingPurchased))}
        onRestoreStarted={onRestoreStarted}
        onRestoreError={onRestoreFailed}
        onRestoreCompleted={({ customerInfo }) => onRestored(hasProEntitlement(customerInfo))}
        style={styles.fill}
      />
    );
  };
}

let cached: ComponentType<RevenueCatPaywallProps> | null | undefined;

/** The dashboard paywall, or null on a binary built without react-native-purchases-ui. */
export function revenueCatPaywall(): ComponentType<RevenueCatPaywallProps> | null {
  if (cached === undefined) {
    const native = loadNativePaywall();
    cached = native ? createRevenueCatPaywall(native) : null;
  }
  return cached;
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
