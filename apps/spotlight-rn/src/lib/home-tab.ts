import { parseHomeProfileTabParam, type HomeProfileTabParam } from '@/lib/home-profile-tab';

/**
 * Route contract for the NEW tab layout (`new_tab_layout` on):
 *
 *   `/?tab=social|events`           Home, on FOR YOU (`social`) or CARD SHOWS (`events`)
 *   `/profile?tab=collection|…`     PROFILE, on that profile tab
 *
 * and where each old link goes. Today's `/?tab=watchlist|masterset|…` meant the
 * owner's profile, which is the PROFILE tab now, so those forward there.
 */
export const HOME_TAB_PARAM = 'tab';

export const HOME_TABS = ['social', 'events'] as const;

export type HomeTab = (typeof HOME_TABS)[number];

/** Signed-in Home opens on FOR YOU (owner, 2026-12-10). */
export const DEFAULT_HOME_TAB: HomeTab = 'social';

// OVERVIEW left Home (owner, 2026-12-10); its old links land on FOR YOU.
const LEGACY_HOME_TAB_ALIASES: ReadonlyMap<string, HomeTab> = new Map([['overview', 'social']]);

/** What a guest sees on Home: Events only. */
export const GUEST_HOME_TAB: HomeTab = 'events';

export function homeTabHref(tab: HomeTab): string {
  return `/?${HOME_TAB_PARAM}=${tab}`;
}

export const PROFILE_HREF = '/profile';

export function profileHref(tab?: string | null): string {
  return tab ? `${PROFILE_HREF}?tab=${tab}` : PROFILE_HREF;
}

export function parseHomeTabParam(value: unknown): HomeTab | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  if ((HOME_TABS as readonly string[]).includes(normalized)) {
    return normalized as HomeTab;
  }
  return LEGACY_HOME_TAB_ALIASES.get(normalized) ?? null;
}

/** `/?tab=…` on Home: a Home tab stays, a profile tab forwards to PROFILE. */
export type HomeTabRequest =
  | { kind: 'home'; tab: HomeTab }
  | { kind: 'profile'; tab: HomeProfileTabParam }
  | null;

export function resolveHomeTabRequest(value: unknown): HomeTabRequest {
  const homeTab = parseHomeTabParam(value);
  if (homeTab) {
    return { kind: 'home', tab: homeTab };
  }
  const profileTab = parseHomeProfileTabParam(value);
  if (profileTab) {
    // Market Analytics has no entry point in the new layout; its links show the watchlist.
    return { kind: 'profile', tab: profileTab === 'market' ? 'watchlist' : profileTab };
  }
  return null;
}

/** `/social?tab=…` → Home's Social or Events tab; YOUR POSTS → PROFILE's Post tab. */
export function socialRedirectHref(tab: unknown): string {
  const raw = (Array.isArray(tab) ? tab[0] : tab)?.toString().trim().toLowerCase();
  if (raw === 'events') {
    return homeTabHref('events');
  }
  if (raw === 'yourposts') {
    return profileHref('post');
  }
  return homeTabHref('social');
}

/** `/events` → Home's Events tab. */
export const EVENTS_REDIRECT_HREF = homeTabHref('events');

/** `/wishlist[?tab=…]` → PROFILE's watchlist (Market Analytics is hidden in the new layout). */
export const WISHLIST_REDIRECT_HREF = profileHref('watchlist');

/** `/search` is no longer a tab; this pushed route is today's Search screen. */
export const SEARCH_PUSH_HREF = '/catalog/search';
