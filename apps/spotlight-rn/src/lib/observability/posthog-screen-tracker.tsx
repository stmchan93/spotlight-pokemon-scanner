import { usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';

import { capturePostHogScreen } from './posthog';
import { noteRunScreen } from './run-marker-runtime';

function isPathOrChild(pathname: string, root: string) {
  return pathname === root || pathname.startsWith(`${root}/`);
}

export function resolveScreenName(pathname: string) {
  if (pathname === '/scan' || pathname.startsWith('/scan/')) {
    return 'scan';
  }

  // Old-layout Social tab; `/feed` redirects to it.
  if (isPathOrChild(pathname, '/social') || pathname === '/feed') {
    return 'feed';
  }

  // `/` is the Home tab (Overview · Social · Events).
  if (pathname === '/' || pathname === '/index') {
    return 'home';
  }

  // The signed-in user's Profile tab (Collection · Master Set · Card Shows).
  // `/you` and `/portfolio` redirect to it.
  if (
    pathname === '/profile'
    || pathname === '/you'
    || isPathOrChild(pathname, '/portfolio')
  ) {
    return 'my_profile';
  }

  if (pathname === '/chat') {
    return 'chat';
  }

  if (pathname === '/for-you') {
    return 'for_you';
  }

  if (pathname === '/edit-profile') {
    return 'edit_profile';
  }

  if (pathname === '/pro') {
    return 'paywall';
  }

  if (isPathOrChild(pathname, '/grading')) {
    return 'grading';
  }

  if (pathname === '/catalog/expansion-browser') {
    return 'set_browser';
  }

  if (pathname.startsWith('/catalog/expansion/')) {
    return 'set_detail';
  }

  if (pathname === '/inventory' || pathname.startsWith('/inventory/')) {
    return 'inventory';
  }

  if (pathname === '/sales-history' || pathname.startsWith('/sales-history/')) {
    return 'sales_history';
  }

  // Before the generic `/account` rule: Alerts is its own screen.
  if (isPathOrChild(pathname, '/account/alerts')) {
    return 'alerts';
  }

  if (pathname === '/account' || pathname.startsWith('/account/')) {
    return 'account';
  }

  // `/wishlist` is the WATCHLIST tab (its MARKET ANALYTICS page included).
  if (isPathOrChild(pathname, '/wishlist')) {
    return 'watchlist';
  }

  // Meta: the group page before the page itself. "Mine" is a query param on
  // the group route (`?mine=1`), not a path, so it reports as `meta_group`.
  if (pathname.startsWith('/meta/group/')) {
    return 'meta_group';
  }

  if (pathname === '/meta') {
    return 'meta';
  }

  if (isPathOrChild(pathname, '/news')) {
    return 'news';
  }

  // `/events` redirects to the Events tab; an event's own page is `/events/<id>`.
  if (pathname === '/events') {
    return 'events';
  }

  if (pathname.startsWith('/events/')) {
    return 'event_detail';
  }

  if (pathname === '/shows') {
    return 'all_shows';
  }

  if (isPathOrChild(pathname, '/trending')) {
    return 'trending';
  }

  if (isPathOrChild(pathname, '/calendar')) {
    return 'calendar';
  }

  if (pathname.startsWith('/set-spotlight/')) {
    return 'set_spotlight';
  }

  if (isPathOrChild(pathname, '/search/people')) {
    return 'people_search';
  }

  // The Search tab (catalog landing hosted as a page).
  if (pathname === '/search') {
    return 'search';
  }

  if (isPathOrChild(pathname, '/settings')) {
    return 'settings';
  }

  // Someone else's profile, including its followers/following lists.
  if (pathname.startsWith('/u/')) {
    return 'user_profile';
  }

  if (pathname.startsWith('/post/')) {
    return 'post';
  }

  if (isPathOrChild(pathname, '/messages')) {
    return 'messages';
  }

  if (isPathOrChild(pathname, '/notifications')) {
    return 'notifications';
  }

  if (isPathOrChild(pathname, '/insights')) {
    return 'insights';
  }

  if (pathname.startsWith('/catalog/game/')) {
    return 'catalog_game';
  }

  if (pathname === '/catalog/search' || pathname.startsWith('/catalog/search/')) {
    return 'catalog_search';
  }

  if (pathname.startsWith('/cards/') && pathname.endsWith('/scan-review')) {
    return 'scan_review';
  }

  if (pathname.startsWith('/cards/')) {
    return 'card_detail';
  }

  if (pathname === '/design-system') {
    return 'design_system';
  }

  // Untracked routes leave `$screen_name` reading whatever came before them,
  // so this screen's crashes arrived labelled `scan`/`feed` — costly, since it
  // owns a camera. No extra events: `$screen` fires on navigation either way.
  if (pathname === '/whos-that-pokemon' || pathname.startsWith('/whos-that-pokemon/')) {
    return 'whos_that_pokemon';
  }

  return null;
}

export function PostHogScreenTracker() {
  const pathname = usePathname();
  const lastTrackedScreenRef = useRef<string | null>(null);

  useEffect(() => {
    const nextScreenName = resolveScreenName(pathname);
    if (!nextScreenName || nextScreenName === lastTrackedScreenRef.current) {
      return;
    }

    lastTrackedScreenRef.current = nextScreenName;
    capturePostHogScreen(nextScreenName);
    noteRunScreen(nextScreenName);
  }, [pathname]);

  return null;
}
