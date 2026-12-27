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

export type ProWouldHitProperties = Record<string, string | number | boolean | null>;

/** Where the paywall was opened from (`paywall_viewed.source`, `pro_gate_hit.gate`). */
export type ProPaywallSource =
  | 'grading_plan'
  | 'price_alert'
  | 'listing_alerts'
  | 'chat_limit'
  | 'compare_graders'
  | 'best_value_grader'
  | 'grading_checks'
  | 'chat_photos'
  | 'binder_scans'
  | 'settings';

const PAYWALL_SOURCES: readonly ProPaywallSource[] = [
  'grading_plan',
  'price_alert',
  'listing_alerts',
  'chat_limit',
  'compare_graders',
  'best_value_grader',
  'grading_checks',
  'chat_photos',
  'binder_scans',
  'settings',
];

/** The paywall's title: what the person was reaching for when it opened. */
export const PAYWALL_HEADLINES: Record<ProPaywallSource, string> = {
  grading_plan: 'You have more cards worth grading',
  grading_checks: "Don't waste money grading the wrong cards",
  compare_graders: "Don't pay the wrong grader",
  best_value_grader: "Don't pay the wrong grader",
  price_alert: 'Never miss your price',
  listing_alerts: 'Never miss a deal',
  chat_limit: 'Got more questions?',
  chat_photos: 'Price the whole pile',
  binder_scans: 'Scan your whole binder',
  settings: "Don't waste money grading the wrong cards",
};

export function parsePaywallSource(value: unknown): ProPaywallSource {
  return PAYWALL_SOURCES.find((source) => source === value) ?? 'settings';
}

export function paywallHref(source: ProPaywallSource): Href {
  return { pathname: '/pro', params: { source } } as unknown as Href;
}

export type ProEntitlementHook = ProEntitlementState & {
  /** The server has answered at least once for this owner (paywallEnabled is real, not the default). */
  answered: boolean;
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

  return { ...resolveProEntitlementState(entry, isGuest), answered: entry.loadedAt != null, refresh };
}

/**
 * The paywall moments' one entry point. `requirePro(gate)` returns true (and
 * opens the paywall, logging `pro_gate_hit`) when the gate is active; false
 * means go ahead. Inert while the server flag is off.
 *
 * The one rule: no Pro UI and no way to the paywall unless `paywallEnabled`
 * (owner, 2026-12-01: payments on hold). Callers gate what they render on it;
 * `openPaywall` / `openGate` are no-ops while it is off.
 */
export function useProGate() {
  const entitlement = useProEntitlement();
  const router = useRouter();
  const { gateActive, isPro, limits, paywallEnabled } = entitlement;
  const openPaywall = useCallback((source: ProPaywallSource) => {
    if (!paywallEnabled) {
      return;
    }
    router.push(paywallHref(source));
  }, [paywallEnabled, router]);
  // Only once the server has answered (limits arrive with it): before that the flag reads off.
  const serverAnswered = limits != null;
  const auth = useAuth();
  const isGuest = auth?.isGuest === true;
  /**
   * Paywall OFF only: log that a free user just did what WOULD hit `gate`
   * (`pro_limit_would_hit`), to size demand before launch. No-op for Pro and
   * once the paywall is on (`pro_gate_hit` covers that).
   */
  const noteWouldHit = useCallback((gate: ProPaywallSource, properties?: ProWouldHitProperties) => {
    if (!serverAnswered || paywallEnabled || isPro) {
      return;
    }
    capturePostHogEvent(AnalyticsEvent.proLimitWouldHit, { ...properties, gate, is_guest: isGuest });
  }, [isGuest, isPro, paywallEnabled, serverAnswered]);
  const requirePro = useCallback((gate: ProPaywallSource): boolean => {
    if (!gateActive) {
      noteWouldHit(gate);
      return false;
    }
    capturePostHogEvent(AnalyticsEvent.proGateHit, { gate });
    openPaywall(gate);
    return true;
  }, [gateActive, noteWouldHit, openPaywall]);
  /** Open the paywall for a gate the SERVER already applied (locked rows, limit hit). */
  const openGate = useCallback((gate: ProPaywallSource) => {
    if (!paywallEnabled) {
      return;
    }
    capturePostHogEvent(AnalyticsEvent.proGateHit, { gate });
    openPaywall(gate);
  }, [openPaywall, paywallEnabled]);
  return { ...entitlement, noteWouldHit, requirePro, openGate, openPaywall };
}
