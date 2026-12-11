import { isNewTabLayoutEnabled } from '@/lib/new-tab-layout';

/**
 * The pure half of the bottom-tab pager (`@/components/tab-pager`): page order,
 * the route <-> page mapping, the inner -> outer hand-off rule, and the settle
 * maths. Everything a gesture worklet calls is marked `'worklet'` so the same
 * function runs on the UI thread in the app and in plain JS under jest.
 *
 * Two orders, picked once at module load by the `new_tab_layout` switch:
 *
 *   today: Home [Collection, …] | Search | Scan | Watchlist [Watchlist, Market Analytics] | Social [For you, …, Events]
 *   new:   Home [For you, Card shows] | Scan | Watchlist [Watchlist, Market Analytics] | Chat | Profile [Collection, …]
 *
 * Today's order per Figma "Tab Bar - iPhone" (6775:16938), the new one per
 * 6977:15963 plus WATCHLIST back as a tab after SCAN, where the old order had
 * it (owner, 2026-12-10). Settings is not a page. Routes that are not pages in the active
 * order (`/events`, `/wishlist`, … ) are redirect routes.
 */

export const LEGACY_TAB_PAGER_ORDER = ['index', 'search', 'scan', 'wishlist', 'social'] as const;
export const NEW_TAB_PAGER_ORDER = ['index', 'scan', 'wishlist', 'chat', 'profile'] as const;

export type PagerTab = (typeof LEGACY_TAB_PAGER_ORDER)[number] | (typeof NEW_TAB_PAGER_ORDER)[number];

/** The switch, read once: the strip's length and order can't change under a running pager. */
export const NEW_TAB_LAYOUT = isNewTabLayoutEnabled();

/** Bottom-tab route names in strip order, left -> right. The one place it is chosen. */
export const TAB_PAGER_ORDER: readonly PagerTab[] = NEW_TAB_LAYOUT ? NEW_TAB_PAGER_ORDER : LEGACY_TAB_PAGER_ORDER;

export const TAB_PAGE_COUNT = TAB_PAGER_ORDER.length;

export const SCAN_PAGE_INDEX = TAB_PAGER_ORDER.indexOf('scan');

/**
 * The tabs a GUEST can open. Today: Scan and Social (it shows a guest its
 * Events page); Home, Search and Watchlist need an account (Search: owner,
 * 2026-12-02). New layout: Scan and Home (which shows a guest only its Events
 * tab); Watchlist, Chat and Profile need an account. Tapping a gated tab opens sign-in and
 * stays put. Guests can't swipe the strip at all; they tap.
 */
export const GUEST_OPEN_TABS: ReadonlySet<PagerTab> = new Set<PagerTab>(
  NEW_TAB_LAYOUT ? ['scan', 'index'] : ['scan', 'social'],
);

/** Per page, whether a guest is kept off it. Plain array so a worklet can read it. */
export function guestBlockedPages(isGuest: boolean): boolean[] {
  return TAB_PAGER_ORDER.map((tab) => isGuest && !GUEST_OPEN_TABS.has(tab));
}

/**
 * Per page, whether a guest who LAUNCHES onto it is moved to Scan. Guests land
 * on the Scanner: in the new layout Home is open to them but is still not
 * where the app starts them.
 */
export function guestLaunchBlockedPages(isGuest: boolean): boolean[] {
  return TAB_PAGER_ORDER.map((tab) => isGuest && (!GUEST_OPEN_TABS.has(tab) || (NEW_TAB_LAYOUT && tab === 'index')));
}

/** `next` = the page to the RIGHT, reached by a right-to-left finger drag. */
export type SwipeDirection = 'next' | 'previous';

/** Where a page's own inner pager is. `null` for pages without one. */
export type InnerPagePosition = { count: number; index: number };

/** Strip index of a route, or -1 for routes that are not pages in the active order (redirect routes). */
export function pageIndexForRoute(routeName: string | undefined): number {
  return TAB_PAGER_ORDER.indexOf(routeName as PagerTab);
}

/** Strip index of the FOCUSED route of a tab navigator state, or -1. */
export function pageIndexForState(state: {
  index: number;
  routes: readonly { name: string }[];
}): number {
  return pageIndexForRoute(state.routes[state.index]?.name);
}

export function swipeDirectionFromDx(dx: number): SwipeDirection {
  'worklet';
  return dx < 0 ? 'next' : 'previous';
}

export type OuterSwipeDecision =
  /** The page's own inner pager can still move this way: the outer strip stands down. */
  | { owner: 'inner' }
  /** The outer strip takes the drag. `target` null = end of the chain (rubber-band only). */
  | { owner: 'outer'; target: number | null };

/**
 * THE HAND-OFF RULE, decided once per touch at gesture start.
 *
 * A page with inner pages owns every swipe it can still perform itself; only a
 * swipe pointing past its first/last inner page belongs to the outer strip. At
 * the ends of the whole chain the outer strip still takes the drag, so the user
 * gets a rubber-band instead of a dead finger.
 */
export function resolveOuterSwipe(
  page: number,
  direction: SwipeDirection,
  inner: InnerPagePosition | null | undefined,
  pageCountArg?: number,
): OuterSwipeDecision {
  'worklet';
  // Defaults live in the body: the worklets plugin does not capture module
  // constants used in DEFAULT PARAMETERS, and on the UI thread that throws
  // "Property 'TAB_PAGE_COUNT' doesn't exist" (the 2026-11-15 swipe crash).
  const pageCount = pageCountArg ?? TAB_PAGE_COUNT;
  const step = direction === 'next' ? 1 : -1;
  if (inner && inner.count > 1) {
    const current = Math.min(Math.max(inner.index, 0), inner.count - 1);
    const nextInner = current + step;
    if (nextInner >= 0 && nextInner < inner.count) {
      return { owner: 'inner' };
    }
  }
  const target = page + step;
  if (target < 0 || target >= pageCount) {
    return { owner: 'outer', target: null };
  }
  return { owner: 'outer', target };
}

/** Release past this fraction of a page commits the move… */
export const COMMIT_FRACTION = 0.35;
/** …or a flick at least this fast, in points per second. */
export const COMMIT_VELOCITY = 400;

/**
 * Where the strip settles on release. `position` and the result are in PAGES
 * (0 = Home). `velocityX` is the finger's px/s (negative = moving left = next).
 * Never more than one page from where the drag started, like Instagram.
 */
export function resolveSettlePage({
  pageCount: pageCountArg,
  position,
  startPage,
  velocityX,
}: {
  pageCount?: number;
  position: number;
  startPage: number;
  velocityX: number;
}): number {
  'worklet';
  const pageCount = pageCountArg ?? TAB_PAGE_COUNT; // in the body, see resolveOuterSwipe
  const delta = position - startPage;
  let target = startPage;
  if (Math.abs(velocityX) >= COMMIT_VELOCITY) {
    // A flick decides on its own direction, even against the drag so far.
    target = velocityX < 0 ? startPage + 1 : startPage - 1;
    // …but a flick back toward the start from past it only returns to it.
    if (velocityX < 0 && delta < -COMMIT_FRACTION) {
      target = startPage;
    } else if (velocityX > 0 && delta > COMMIT_FRACTION) {
      target = startPage;
    }
  } else if (delta >= COMMIT_FRACTION) {
    target = startPage + 1;
  } else if (delta <= -COMMIT_FRACTION) {
    target = startPage - 1;
  }
  return Math.min(Math.max(target, 0), pageCount - 1);
}

/** Largest rubber-band travel past either end, in pages. */
const RUBBER_LIMIT = 0.4;
const RUBBER_COEFFICIENT = 0.55;

/**
 * Light iOS-style rubber band: `overshoot` pages of finger travel past an end
 * become a diminishing, bounded displacement (never more than `RUBBER_LIMIT`).
 */
export function rubberBand(overshoot: number): number {
  'worklet';
  if (overshoot <= 0) {
    return 0;
  }
  return (1 - 1 / ((overshoot * RUBBER_COEFFICIENT) / RUBBER_LIMIT + 1)) * RUBBER_LIMIT;
}

/** Clamp a raw strip position into [0, last], rubber-banding the excess. */
export function clampWithRubberBand(raw: number, pageCountArg?: number): number {
  'worklet';
  const pageCount = pageCountArg ?? TAB_PAGE_COUNT; // in the body, see resolveOuterSwipe
  const last = pageCount - 1;
  if (raw < 0) {
    return -rubberBand(-raw);
  }
  if (raw > last) {
    return last + rubberBand(raw - last);
  }
  return raw;
}

/**
 * How "on the Scan page" the strip is, 0..1, for the bar's light -> dark blend.
 * 1 when Scan fills the screen, 0 once it is a full page away.
 */
export function scanProximity(position: number): number {
  'worklet';
  return Math.max(0, 1 - Math.abs(position - SCAN_PAGE_INDEX));
}

/** How selected bar item `page` is, 0..1, for its icon blend. */
export function pageSelectedness(position: number, page: number): number {
  'worklet';
  return Math.max(0, 1 - Math.abs(position - page));
}

/**
 * Is `page` LIVE — the one the user is looking at, at rest? Only then does it
 * report itself as the `activePage` (the scanner's camera, Collection's data
 * loads). A page being dragged into view, or one the strip is still sliding
 * toward after a tap, is not live yet; nor is anything under a pushed screen.
 */
export function isPageLive({
  focusedPage,
  page,
  parentFocused,
  settledPage,
}: {
  focusedPage: number;
  page: number;
  parentFocused: boolean;
  settledPage: number;
}): boolean {
  return parentFocused && focusedPage === page && settledPage === page;
}
