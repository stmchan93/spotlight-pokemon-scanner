import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';

import { FocusedStatusBar } from '@/components/focused-status-bar';
import { GuestScannerRedirect } from '@/features/auth/components/guest-scanner-redirect';
import { WatchlistTabScreen } from '@/features/wishlist/screens/watchlist-tab-screen';
import { WISHLIST_REDIRECT_HREF } from '@/lib/home-tab';
import { NEW_TAB_LAYOUT } from '@/lib/tab-pager';
import { WATCHLIST_TAB_PARAM, parseWatchlistPageTabParam } from '@/lib/watchlist-tab';
import { useAuth } from '@/providers/auth-provider';

/**
 * WATCHLIST — the bottom tab (Figma 6775:16938) with two pages: WATCHLIST and
 * MARKET ANALYTICS. `/wishlist?tab=market` opens on MARKET ANALYTICS. The route
 * keeps its internal `wishlist` name so pushes already sent still land here.
 *
 * New tab layout: not a tab; the watchlist is a chip of PROFILE → Collection.
 */
export default function WatchlistRoute() {
  return NEW_TAB_LAYOUT ? <Redirect href={WISHLIST_REDIRECT_HREF as never} /> : <WatchlistTab />;
}

function WatchlistTab() {
  const { isGuest } = useAuth();
  const router = useRouter();
  const requestedTab = parseWatchlistPageTabParam(useLocalSearchParams()[WATCHLIST_TAB_PARAM]);
  // Consume the param once the page has switched, so the same link again still switches.
  const clearRequestedTab = useCallback(() => {
    router.setParams({ [WATCHLIST_TAB_PARAM]: undefined } as never);
  }, [router]);

  // The watchlist is an account's; guests get the sign-in page in place, as on Home.
  if (isGuest) {
    return <GuestScannerRedirect />;
  }

  return (
    <>
      <FocusedStatusBar style="dark" />
      <WatchlistTabScreen onRequestedTabHandled={clearRequestedTab} requestedTab={requestedTab} />
    </>
  );
}
