import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect } from 'react';

import { FocusedStatusBar } from '@/components/focused-status-bar';
import { LOGIN_HREF } from '@/features/auth/use-guest-gate';
import { SearchSurface } from '@/features/catalog/search-surface';
import { SEARCH_PUSH_HREF } from '@/lib/home-tab';
import { NEW_TAB_LAYOUT } from '@/lib/tab-pager';
import { useAuth } from '@/providers/auth-provider';

/**
 * Search — the second tab (Figma 6642:5964 tab bar). The same Search the
 * `/catalog/search` sheet slides up, in `tab` mode: nothing to close, no Ask
 * button, no pull-down. The sheet route stays for deep links and the in-page
 * entry points that still push it.
 *
 * Signed-in only (not in `GUEST_OPEN_TABS`, owner 2026-12-02).
 *
 * New tab layout: not a tab. `/search` lands on Home with the Search screen
 * pushed over it (`/catalog/search`, the same screen the Home pill opens).
 */
export default function SearchRoute() {
  return NEW_TAB_LAYOUT ? <SearchPushRedirect /> : <SearchTab />;
}

function SearchPushRedirect() {
  const router = useRouter();
  const { isGuest } = useAuth();
  const { q } = useLocalSearchParams<{ q?: string }>();
  useEffect(() => {
    router.replace('/' as Href);
    // Search stays signed-in only.
    router.push(isGuest ? LOGIN_HREF : ((q ? { pathname: SEARCH_PUSH_HREF, params: { q } } : SEARCH_PUSH_HREF) as Href));
  }, [isGuest, q, router]);
  return null;
}

function SearchTab() {
  return (
    <>
      {/* Dark, as the `/catalog/search` sheet draws it over the same banner. */}
      <FocusedStatusBar style="dark" />
      <SearchSurface mode="tab" />
    </>
  );
}
