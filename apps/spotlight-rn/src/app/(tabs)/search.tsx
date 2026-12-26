import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useEffect } from 'react';

import { LOGIN_HREF } from '@/features/auth/use-guest-gate';
import { SEARCH_PUSH_HREF } from '@/lib/home-tab';
import { useAuth } from '@/providers/auth-provider';

/**
 * Search is not a tab: `/search` lands on Home with the Search screen pushed
 * over it (`/catalog/search`, the same screen the Home pill opens). The route
 * stays for deep links and pushes. Signed-in only (owner, 2026-12-02).
 */
export default function SearchRedirect() {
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
