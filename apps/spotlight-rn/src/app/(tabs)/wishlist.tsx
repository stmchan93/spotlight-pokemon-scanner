import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';

import { FocusedStatusBar } from '@/components/focused-status-bar';
import { GuestTabSignIn } from '@/features/auth/components/guest-tab-sign-in';
import { WatchlistTabScreen } from '@/features/wishlist/screens/watchlist-tab-screen';
import { WATCHLIST_TAB_PARAM, parseWatchlistPageTabParam } from '@/lib/watchlist-tab';
import { useAuth } from '@/providers/auth-provider';

/**
 * WATCHLIST — the bottom tab (Figma 6775:16938) with two pages: WATCHLIST and
 * MARKET ANALYTICS. `/wishlist?tab=market` opens on MARKET ANALYTICS. The route
 * keeps its internal `wishlist` name so pushes already sent still land here.
 *
 * It sits between SCAN and PROFILE (owner, 2026-12-10), so PROFILE carries no
 * Watchlist tab.
 */
export default function WatchlistRoute() {
  const { isGuest } = useAuth();
  const router = useRouter();
  const requestedTab = parseWatchlistPageTabParam(useLocalSearchParams()[WATCHLIST_TAB_PARAM]);
  // Consume the param once the page has switched, so the same link again still switches.
  const clearRequestedTab = useCallback(() => {
    router.setParams({ [WATCHLIST_TAB_PARAM]: undefined } as never);
  }, [router]);

  // The watchlist is an account's. The pager keeps guests off it; should one
  // land here anyway, they get a sign-in page in place, like the other gated tabs.
  if (isGuest) {
    return <GuestTabSignIn message="Sign in to watch cards and get price alerts." title="Your watchlist" />;
  }

  return (
    <>
      <FocusedStatusBar style="dark" />
      <WatchlistTabScreen onRequestedTabHandled={clearRequestedTab} requestedTab={requestedTab} />
    </>
  );
}
