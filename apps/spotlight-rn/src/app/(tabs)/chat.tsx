import { Redirect, useRouter, type Href } from 'expo-router';
import { useCallback } from 'react';

import type { AssistantSetRef } from '@spotlight/api-client';

import { FocusedStatusBar } from '@/components/focused-status-bar';
import { AssistantScreen } from '@/features/assistant/screens/assistant-screen';
import { GuestTabSignIn } from '@/features/auth/components/guest-tab-sign-in';
import { LOGIN_HREF } from '@/features/auth/use-guest-gate';
import { WISHLIST_REDIRECT_HREF } from '@/lib/home-tab';
import { NEW_TAB_LAYOUT } from '@/lib/tab-pager';
import { useAuth } from '@/providers/auth-provider';

/**
 * CHAT — the new tab layout's Ask Ekalight tab: the `/assistant` sheet's
 * screen as a page (no close button). With the switch off it is not a page and
 * opens the sheet instead.
 *
 * Signed-in only: the pager keeps guests off it; the sign-in page is the fallback.
 */
export default function ChatRoute() {
  return NEW_TAB_LAYOUT ? <ChatTab /> : <Redirect href={'/assistant' as never} />;
}

function ChatTab() {
  const router = useRouter();
  const { isGuest } = useAuth();
  const openCard = useCallback(
    (cardId: string) => router.push({ pathname: '/cards/[cardId]', params: { cardId } }),
    [router],
  );
  const openSet = useCallback(
    (set: AssistantSetRef) =>
      router.push({
        pathname: '/catalog/expansion/[expansionId]',
        params: { expansionId: set.setId, name: set.name, ...(set.game ? { game: set.game } : {}) },
      }),
    [router],
  );
  const openWatchlist = useCallback(() => router.navigate(WISHLIST_REDIRECT_HREF as Href), [router]);
  const openLogin = useCallback(() => router.push(LOGIN_HREF), [router]);

  if (isGuest) {
    return <GuestTabSignIn message="Sign in to ask Ekalight about cards, prices and sets." title="Ask Ekalight" />;
  }
  return (
    <>
      <FocusedStatusBar style="dark" />
      <AssistantScreen
        onBack={() => undefined}
        onOpenCard={openCard}
        onOpenLogin={openLogin}
        onOpenSet={openSet}
        onOpenWatchlist={openWatchlist}
        presentation="tab"
        source="home"
      />
    </>
  );
}
