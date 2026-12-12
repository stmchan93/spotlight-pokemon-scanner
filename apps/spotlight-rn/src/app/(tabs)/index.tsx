import { useCallback, useEffect } from 'react';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';

import { FocusedStatusBar } from '@/components/focused-status-bar';
import { GuestScannerRedirect } from '@/features/auth/components/guest-scanner-redirect';
import { HomeScreen } from '@/features/home/screens/home-screen';
import { OwnProfileScreen } from '@/features/home/screens/own-profile-screen';
import { useAuth } from '@/providers/auth-provider';
import { HOME_PROFILE_TAB_PARAM, parseHomeProfileTabParam } from '@/lib/home-profile-tab';
import { HOME_TAB_PARAM, profileHref, resolveHomeTabRequest } from '@/lib/home-tab';
import { NEW_TAB_LAYOUT } from '@/lib/tab-pager';
import { MARKET_ANALYTICS_HREF, WATCHLIST_HREF } from '@/lib/watchlist-tab';

/**
 * Home — the tabs root and the landing surface after login.
 *
 * Today (switch off): your own collection (`PortfolioScreen`). `(tabs)/you` and
 * `(tabs)/portfolio` redirect here.
 *
 * New tab layout (switch on): the Home screen — search pill + bell, then
 * FOR YOU · CARD SHOWS. `/?tab=social|events` picks the tab (old `overview` → FOR YOU);
 * the old `/?tab=collection|watchlist|…` profile links forward to PROFILE.
 *
 * NO `<StatusBar>` on today's branch: `PortfolioScreen` owns a scroll-aware one,
 * and a second fixed one here kept winning over it.
 */
export default function HomeRoute() {
  return NEW_TAB_LAYOUT ? <NewHomeRoute /> : <LegacyHomeRoute />;
}

function NewHomeRoute() {
  const router = useRouter();
  const request = resolveHomeTabRequest(useLocalSearchParams()[HOME_TAB_PARAM]);
  const clearRequest = useCallback(() => {
    router.setParams({ [HOME_TAB_PARAM]: undefined } as never);
  }, [router]);
  const profileTab = request?.kind === 'profile' ? request.tab : null;
  useEffect(() => {
    if (profileTab) {
      router.replace(profileHref(profileTab) as Href);
    }
  }, [profileTab, router]);

  return (
    <>
      <FocusedStatusBar style="dark" />
      <HomeScreen
        onRequestedTabHandled={clearRequest}
        requestedTab={request?.kind === 'home' ? request.tab : null}
      />
    </>
  );
}

function LegacyHomeRoute() {
  const router = useRouter();
  const { isGuest } = useAuth();
  // `/?tab=watchlist|masterset|market|collection` opens Home on that profile tab.
  const requestedProfileTab = parseHomeProfileTabParam(useLocalSearchParams()[HOME_PROFILE_TAB_PARAM]);
  const clearRequestedProfileTab = useCallback(() => {
    router.setParams({ [HOME_PROFILE_TAB_PARAM]: undefined } as never);
  }, [router]);
  // Watchlist and Market Analytics moved to the WATCHLIST bottom tab; old
  // `/?tab=watchlist|market` links (pushes, assistant replies) land there.
  useEffect(() => {
    if (requestedProfileTab === 'watchlist' || requestedProfileTab === 'market') {
      router.replace(requestedProfileTab === 'market' ? MARKET_ANALYTICS_HREF : WATCHLIST_HREF);
    }
  }, [requestedProfileTab, router]);

  // Collection is gated for guests, so there is nothing to show them here. Send
  // them a sign-in page in place (no redirect: it fought the swipe pager).
  if (isGuest) {
    return <GuestScannerRedirect />;
  }

  return (
    <OwnProfileScreen
      onRequestedProfileTabHandled={clearRequestedProfileTab}
      requestedProfileTab={requestedProfileTab}
    />
  );
}
