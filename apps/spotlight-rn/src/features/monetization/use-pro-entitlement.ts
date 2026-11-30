import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useRouter, type Href } from 'expo-router';

import {
  getProEntitlementEntry,
  loadProEntitlements,
  recheckProEntitlements,
  resolveProEntitlementState,
  subscribeProEntitlements,
  type ProEntitlementState,
} from '@/features/monetization/pro-entitlement-store';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';
import { useAuth } from '@/providers/auth-provider';

/** Where the paywall was opened from (`paywall_viewed.source`, `pro_gate_hit.gate`). */
export type ProPaywallSource =
  | 'grading_plan'
  | 'price_alert'
  | 'listing_alerts'
  | 'chat_limit'
  | 'compare_graders'
  | 'best_value_grader'
  | 'settings';

const PAYWALL_SOURCES: readonly ProPaywallSource[] = [
  'grading_plan',
  'price_alert',
  'listing_alerts',
  'chat_limit',
  'compare_graders',
  'best_value_grader',
  'settings',
];

export function parsePaywallSource(value: unknown): ProPaywallSource {
  return PAYWALL_SOURCES.find((source) => source === value) ?? 'settings';
}

export function paywallHref(source: ProPaywallSource): Href {
  return { pathname: '/pro', params: { source } } as unknown as Href;
}

export type ProEntitlementHook = ProEntitlementState & {
  /**
   * Re-read the server entitlement. `recheck`: RevenueCat just said Pro, so the
   * server re-checks RevenueCat instead of waiting for the webhook.
   */
  refresh: (options?: { recheck?: boolean }) => Promise<void>;
};

/**
 * `useProEntitlement()`: server entitlement ∪ RevenueCat CustomerInfo, for the
 * current session owner. Loads on first use; the PurchasesBridge refreshes it
 * on foreground and keeps RevenueCat's half live.
 */
export function useProEntitlement(): ProEntitlementHook {
  const { spotlightRepository, sessionOwnerKey } = useAppServices();
  const auth = useAuth();
  const isGuest = auth?.isGuest === true;
  const entry = useSyncExternalStore(
    subscribeProEntitlements,
    () => getProEntitlementEntry(sessionOwnerKey),
    () => getProEntitlementEntry(sessionOwnerKey),
  );

  useEffect(() => {
    void loadProEntitlements(spotlightRepository, sessionOwnerKey);
  }, [sessionOwnerKey, spotlightRepository]);

  const refresh = useCallback(async (options?: { recheck?: boolean }) => {
    if (options?.recheck) {
      const server = await recheckProEntitlements(spotlightRepository, sessionOwnerKey);
      if (server?.pro) {
        return;
      }
    }
    await loadProEntitlements(spotlightRepository, sessionOwnerKey, { force: true });
  }, [sessionOwnerKey, spotlightRepository]);

  return { ...resolveProEntitlementState(entry, isGuest), refresh };
}

/**
 * The paywall moments' one entry point. `requirePro(gate)` returns true (and
 * opens the paywall, logging `pro_gate_hit`) when the gate is active; false
 * means go ahead. Inert while the server flag is off.
 */
export function useProGate() {
  const entitlement = useProEntitlement();
  const router = useRouter();
  const openPaywall = useCallback((source: ProPaywallSource) => {
    router.push(paywallHref(source));
  }, [router]);
  const { gateActive } = entitlement;
  const requirePro = useCallback((gate: ProPaywallSource): boolean => {
    if (!gateActive) {
      return false;
    }
    capturePostHogEvent(AnalyticsEvent.proGateHit, { gate });
    openPaywall(gate);
    return true;
  }, [gateActive, openPaywall]);
  /** Open the paywall for a gate the SERVER already applied (locked rows, limit hit). */
  const openGate = useCallback((gate: ProPaywallSource) => {
    capturePostHogEvent(AnalyticsEvent.proGateHit, { gate });
    openPaywall(gate);
  }, [openPaywall]);
  return { ...entitlement, requirePro, openGate, openPaywall };
}
