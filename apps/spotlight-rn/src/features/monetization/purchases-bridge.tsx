import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import type { SpotlightRepository } from '@spotlight/api-client';

import {
  getPurchasesPro,
  identifyPurchasesUser,
  logOutPurchasesUser,
  onPurchasesProChange,
} from '@/features/monetization/purchases';
import {
  clearProEntitlements,
  loadProEntitlements,
  recheckProEntitlements,
  setRevenueCatPro,
} from '@/features/monetization/pro-entitlement-store';
import { useProEntitlement } from '@/features/monetization/use-pro-entitlement';
import { setPostHogPersonProperties } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';
import { useAuth } from '@/providers/auth-provider';

/**
 * RevenueCat says Pro but the server doesn't (missed or missing webhook): have the
 * server ask RevenueCat, so limits it enforces lift too. Throttled server-side.
 */
async function reconcileServerPro(repository: SpotlightRepository, ownerKey: string) {
  const server = await loadProEntitlements(repository, ownerKey);
  if (server && !server.pro) {
    await recheckProEntitlements(repository, ownerKey);
  }
}

/** Foreground: RevenueCat's `pro` again, retrying the login if it failed last time. */
async function refreshRevenueCatPro(repository: SpotlightRepository, ownerKey: string, userId: string) {
  let pro = await getPurchasesPro();
  // The account can change during each await: never log the old one back in or write its Pro.
  if (pro == null && signedInUserId === userId) {
    pro = await identifyPurchasesUser(userId);
  }
  if (pro == null || signedInUserId !== userId) {
    return;
  }
  setRevenueCatPro(ownerKey, pro);
  if (pro) {
    await reconcileServerPro(repository, ownerKey);
  }
}

// Module-level: the provider tree (and this bridge) remounts on every account
// change, so the user to log out has to outlive the instance that logged in.
let signedInUserId: string | null = null;

export function __resetPurchasesBridgeForTests() {
  signedInUserId = null;
}

/**
 * Renderless. Keeps Ekalight Pro in step with the session:
 * - signed in (not a guest) → RevenueCat configured / logged in as the Supabase user id;
 * - signed out → RevenueCat logOut, this owner's entitlement dropped;
 * - back to the foreground → server entitlement + RevenueCat re-read (login retried if it had failed).
 * Every RevenueCat call is a no-op without the native module or key.
 */
export function PurchasesBridge() {
  const { spotlightRepository, sessionOwnerKey } = useAppServices();
  const { currentSession, isGuest } = useAuth();
  const userId = !isGuest ? currentSession?.user.id ?? null : null;
  const ownerRef = useRef(sessionOwnerKey);
  ownerRef.current = sessionOwnerKey;

  useEffect(() => {
    void loadProEntitlements(spotlightRepository, sessionOwnerKey);
  }, [sessionOwnerKey, spotlightRepository]);

  // `is_pro` on the signed-in PostHog person, once the entitlement has answered.
  const { isPro, loading: entitlementLoading } = useProEntitlement();
  useEffect(() => {
    if (userId && !entitlementLoading) {
      setPostHogPersonProperties({ is_pro: isPro });
    }
  }, [entitlementLoading, isPro, userId]);

  useEffect(() => {
    // RevenueCat's live answer always belongs to whoever is signed in now.
    return onPurchasesProChange((active) => {
      if (signedInUserId) {
        setRevenueCatPro(ownerRef.current, active);
        if (active) {
          void reconcileServerPro(spotlightRepository, ownerRef.current);
        }
      }
    });
  }, [spotlightRepository]);

  useEffect(() => {
    let cancelled = false;
    if (userId) {
      signedInUserId = userId;
      void identifyPurchasesUser(userId).then((pro) => {
        if (!cancelled && pro != null) {
          setRevenueCatPro(sessionOwnerKey, pro);
          if (pro) {
            void reconcileServerPro(spotlightRepository, sessionOwnerKey);
          }
        }
      });
    } else if (signedInUserId) {
      const previous = signedInUserId;
      signedInUserId = null;
      clearProEntitlements(previous);
      void logOutPurchasesUser();
    }
    return () => {
      cancelled = true;
    };
  }, [sessionOwnerKey, spotlightRepository, userId]);

  useEffect(() => {
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener('change', (next) => {
      const cameBack = next === 'active' && previous !== 'active';
      previous = next;
      if (!cameBack) {
        return;
      }
      const owner = ownerRef.current;
      void loadProEntitlements(spotlightRepository, owner);
      if (signedInUserId) {
        void refreshRevenueCatPro(spotlightRepository, owner, signedInUserId);
      }
    });
    return () => subscription?.remove?.();
  }, [spotlightRepository]);

  return null;
}
