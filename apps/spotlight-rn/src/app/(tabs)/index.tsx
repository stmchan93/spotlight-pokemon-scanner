import { useCallback, useEffect } from 'react';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';

import { FocusedStatusBar } from '@/components/focused-status-bar';
import { HomeScreen } from '@/features/home/screens/home-screen';
import { HOME_TAB_PARAM, profileHref, resolveHomeTabRequest } from '@/lib/home-tab';

/**
 * Home — the tabs root and the landing surface after login: search pill + bell,
 * then FOR YOU · CARD SHOWS. `/?tab=social|events` picks the tab (old
 * `overview` → FOR YOU); the old `/?tab=collection|watchlist|…` profile links
 * forward to PROFILE.
 */
export default function HomeRoute() {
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
