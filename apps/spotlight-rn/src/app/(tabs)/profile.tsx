import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';

import { GuestTabSignIn } from '@/features/auth/components/guest-tab-sign-in';
import { OwnProfileScreen } from '@/features/home/screens/own-profile-screen';
import { HOME_PROFILE_TAB_PARAM, parseHomeProfileTabParam } from '@/lib/home-profile-tab';
import { NEW_TAB_LAYOUT } from '@/lib/tab-pager';
import { useAuth } from '@/providers/auth-provider';

/**
 * PROFILE — the new tab layout's last tab (Figma 6977:2159): the owner's
 * profile, `PortfolioScreen`. `/profile?tab=collection|watchlist|…` opens it on
 * that tab. With the switch off it is not a page and points at `/`, where
 * today's collection lives.
 *
 * Signed-in only: the pager keeps guests off it; the sign-in page is the
 * fallback should one land here anyway.
 */
export default function ProfileRoute() {
  return NEW_TAB_LAYOUT ? <NewProfileRoute /> : <Redirect href={'/' as never} />;
}

function NewProfileRoute() {
  const router = useRouter();
  const { isGuest } = useAuth();
  const requestedProfileTab = parseHomeProfileTabParam(useLocalSearchParams()[HOME_PROFILE_TAB_PARAM]);
  const clearRequestedProfileTab = useCallback(() => {
    router.setParams({ [HOME_PROFILE_TAB_PARAM]: undefined } as never);
  }, [router]);

  if (isGuest) {
    return <GuestTabSignIn message="Sign in to keep your collection, watchlist and posts." title="Your profile" />;
  }
  // PortfolioScreen owns its own scroll-aware status bar.
  return (
    <OwnProfileScreen
      onRequestedProfileTabHandled={clearRequestedProfileTab}
      requestedProfileTab={requestedProfileTab}
    />
  );
}
