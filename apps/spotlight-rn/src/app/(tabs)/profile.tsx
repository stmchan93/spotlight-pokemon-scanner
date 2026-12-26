import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect } from 'react';

import { GuestTabSignIn } from '@/features/auth/components/guest-tab-sign-in';
import { OwnProfileScreen } from '@/features/home/screens/own-profile-screen';
import { HOME_PROFILE_TAB_PARAM, parseHomeProfileTabParam } from '@/lib/home-profile-tab';
import { MARKET_ANALYTICS_HREF, WATCHLIST_HREF } from '@/lib/watchlist-tab';
import { useAuth } from '@/providers/auth-provider';

/**
 * PROFILE — the last tab (Figma 6977:2159): the owner's profile,
 * `PortfolioScreen`. `/profile?tab=collection|post|…` opens it on that tab. Watchlist is its own bottom tab now, so `/profile?tab=watchlist`
 * (and `/?tab=watchlist`, which Home forwards here) goes on to `/wishlist`, and
 * `market` to its MARKET ANALYTICS page.
 *
 * Signed-in only: the pager keeps guests off it; the sign-in page is the
 * fallback should one land here anyway.
 */
export default function ProfileRoute() {
  const router = useRouter();
  const { isGuest } = useAuth();
  const requestedProfileTab = parseHomeProfileTabParam(useLocalSearchParams()[HOME_PROFILE_TAB_PARAM]);
  const clearRequestedProfileTab = useCallback(() => {
    router.setParams({ [HOME_PROFILE_TAB_PARAM]: undefined } as never);
  }, [router]);
  const forwardsToWatchlist = requestedProfileTab === 'watchlist' || requestedProfileTab === 'market';
  useEffect(() => {
    if (forwardsToWatchlist) {
      // Clear first, so a later visit to PROFILE doesn't forward again.
      clearRequestedProfileTab();
      router.replace(requestedProfileTab === 'market' ? MARKET_ANALYTICS_HREF : WATCHLIST_HREF);
    }
  }, [clearRequestedProfileTab, forwardsToWatchlist, requestedProfileTab, router]);

  if (isGuest) {
    return <GuestTabSignIn message="Sign in to keep your collection and posts." title="Your profile" />;
  }
  // PortfolioScreen owns its own scroll-aware status bar.
  return (
    <OwnProfileScreen
      onRequestedProfileTabHandled={clearRequestedProfileTab}
      requestedProfileTab={forwardsToWatchlist ? null : requestedProfileTab}
    />
  );
}
