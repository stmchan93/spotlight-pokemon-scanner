/**
 * Ekalight Pro entitlement, per session owner (docs/ekalight-pro-revenuecat-plan-2026-11-29.md).
 *
 * Pro = the server's entitlement (RevenueCat webhook / grant) OR RevenueCat's
 * own CustomerInfo, which lands the instant a purchase completes, before the
 * webhook. Owner-scoped like every persisted account read: one owner's Pro
 * can never show under another session.
 *
 * Nothing here can grant Pro by default: no server read and no RevenueCat
 * means free, and a failed read means "paywall off" (today's behaviour).
 */
import type { ProEntitlements, SpotlightRepository } from '@spotlight/api-client';

import { isPurchasesAvailable } from '@/features/monetization/purchases';

/** Re-read on app open/foreground once this old. */
export const PRO_ENTITLEMENT_STALE_MS = 60_000;
/**
 * A failed read is asked again this soon. The read is also how the server learns this app can
 * sell Pro: on the first open of 1.6.0 it was refused (expired sign-in), nothing asked again,
 * and that whole session ran without the free limits or the paywall (owner, 2026-12-30).
 */
export const PRO_ENTITLEMENT_RETRY_MS = [3_000, 10_000, 30_000] as const;

export type ProEntitlementEntry = {
  server: ProEntitlements | null;
  loadedAt: number | null;
  loading: boolean;
  /** The last read got no answer: `loadedAt` doesn't make this entry fresh. */
  failed?: boolean;
  /** RevenueCat's `pro` for this owner (null = no answer yet / unavailable). */
  revenueCatPro: boolean | null;
};

const EMPTY_ENTRY: ProEntitlementEntry = {
  server: null, loadedAt: null, loading: false, failed: false, revenueCatPro: null,
};

const entries = new Map<string, ProEntitlementEntry>();
const inflight = new Map<string, Promise<ProEntitlements | null>>();
const listeners = new Set<() => void>();
const retries = new Map<string, { attempt: number; timer: ReturnType<typeof setTimeout> | null }>();

function stopRetrying(ownerKey: string) {
  const timer = retries.get(ownerKey)?.timer;
  if (timer) {
    clearTimeout(timer);
  }
  retries.delete(ownerKey);
}

function retryLater(repository: SpotlightRepository, ownerKey: string) {
  const { attempt, timer } = retries.get(ownerKey) ?? { attempt: 0, timer: null };
  if (timer || attempt >= PRO_ENTITLEMENT_RETRY_MS.length) {
    return;
  }
  retries.set(ownerKey, {
    attempt: attempt + 1,
    timer: setTimeout(() => {
      retries.set(ownerKey, { attempt: attempt + 1, timer: null });
      void loadProEntitlements(repository, ownerKey, { force: true });
    }, PRO_ENTITLEMENT_RETRY_MS[attempt]),
  });
}

function notify() {
  for (const listener of listeners) {
    listener();
  }
}

function patch(ownerKey: string, next: Partial<ProEntitlementEntry>) {
  entries.set(ownerKey, { ...(entries.get(ownerKey) ?? EMPTY_ENTRY), ...next });
  notify();
}

export function subscribeProEntitlements(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getProEntitlementEntry(ownerKey: string): ProEntitlementEntry {
  return entries.get(ownerKey) ?? EMPTY_ENTRY;
}

/** One read per owner at a time; a fresh entry is reused unless `force`. */
export function loadProEntitlements(
  repository: SpotlightRepository,
  ownerKey: string,
  options: { force?: boolean; staleAfterMs?: number } = {},
): Promise<ProEntitlements | null> {
  const current = getProEntitlementEntry(ownerKey);
  const fresh = current.loadedAt != null && !current.failed
    && Date.now() - current.loadedAt < (options.staleAfterMs ?? PRO_ENTITLEMENT_STALE_MS);
  if (!options.force && fresh) {
    return Promise.resolve(current.server);
  }
  const running = inflight.get(ownerKey);
  if (running) {
    return running;
  }
  patch(ownerKey, { loading: true });
  // Deferred, so a repository without the method (older test doubles) is just "no answer".
  const request = Promise.resolve()
    .then(() => repository.getEntitlements({ purchasesAvailable: isPurchasesAvailable() }))
    .catch(() => null)
    .then((server) => {
      inflight.delete(ownerKey);
      // Signed out meanwhile: nothing to keep or ask again.
      if (!entries.has(ownerKey)) {
        return server;
      }
      if (server) {
        stopRetrying(ownerKey);
      } else {
        retryLater(repository, ownerKey);
      }
      // A failed read keeps the last good answer rather than flipping gates.
      const previous = getProEntitlementEntry(ownerKey).server;
      patch(ownerKey, { server: server ?? previous, loadedAt: Date.now(), loading: false, failed: server == null });
      return server ?? previous;
    });
  inflight.set(ownerKey, request);
  return request;
}

/**
 * After a purchase/restore RevenueCat says Pro before the webhook lands: ask
 * the server to re-check RevenueCat now (throttled server-side). A failure
 * keeps the last answer; RevenueCat's own `pro` still unlocks meanwhile.
 */
export async function recheckProEntitlements(
  repository: SpotlightRepository,
  ownerKey: string,
): Promise<ProEntitlements | null> {
  const server = await Promise.resolve()
    .then(() => repository.refreshEntitlements({ purchasesAvailable: isPurchasesAvailable() }))
    .catch(() => null);
  if (server) {
    stopRetrying(ownerKey);
    patch(ownerKey, { server, loadedAt: Date.now(), failed: false });
  }
  return server ?? getProEntitlementEntry(ownerKey).server;
}

export function setRevenueCatPro(ownerKey: string, active: boolean | null) {
  if (getProEntitlementEntry(ownerKey).revenueCatPro === active) {
    return;
  }
  patch(ownerKey, { revenueCatPro: active });
}

/** Sign-out: drop what this owner had. */
export function clearProEntitlements(ownerKey: string) {
  stopRetrying(ownerKey);
  if (entries.delete(ownerKey)) {
    notify();
  }
}

export type ProEntitlementState = {
  /** Server ∪ RevenueCat. False for guests and whenever nothing has answered. */
  isPro: boolean;
  /**
   * The server itself says Pro. Right after a purchase RevenueCat says so first, and the
   * server still applies free limits until this turns true: reload on this, not on isPro.
   */
  serverPro: boolean;
  /** Pro comes from a store purchase, not (only) a grant we gave them. */
  storePro: boolean;
  /** Server flag; false until the server says otherwise (or when it can't be read). */
  paywallEnabled: boolean;
  /** paywallEnabled && !isPro: the one switch every paywall moment reads. */
  gateActive: boolean;
  limits: ProEntitlements['limits'] | null;
  usage: ProEntitlements['usage'] | null;
  loading: boolean;
};

export function resolveProEntitlementState(entry: ProEntitlementEntry, isGuest: boolean): ProEntitlementState {
  const isPro = !isGuest && (entry.server?.pro === true || entry.revenueCatPro === true);
  const paywallEnabled = entry.server?.paywallEnabled === true;
  return {
    isPro,
    serverPro: !isGuest && entry.server?.pro === true,
    storePro: isPro && (entry.revenueCatPro === true || entry.server?.source === 'revenuecat'),
    paywallEnabled,
    gateActive: paywallEnabled && !isPro,
    limits: entry.server?.limits ?? null,
    usage: entry.server?.usage ?? null,
    loading: entry.loading,
  };
}

export function __resetProEntitlementsForTests() {
  for (const ownerKey of [...retries.keys()]) {
    stopRetrying(ownerKey);
  }
  entries.clear();
  inflight.clear();
  notify();
}
