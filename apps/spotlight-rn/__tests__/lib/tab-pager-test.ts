import {
  COMMIT_VELOCITY,
  SCAN_PAGE_INDEX,
  TAB_PAGE_COUNT,
  TAB_PAGER_ORDER,
  clampWithRubberBand,
  isPageLive,
  pageIndexForRoute,
  pageIndexForState,
  pageSelectedness,
  resolveOuterSwipe,
  resolveSettlePage,
  rubberBand,
  scanProximity,
  swipeDirectionFromDx,
  guestBlockedPages,
  guestLaunchBlockedPages,
} from '@/lib/tab-pager';

describe('tab pager order and route <-> page mapping', () => {
  it('lays the strip out Home | Chat | Scan | Watchlist | Profile, Scan in the middle', () => {
    expect(TAB_PAGER_ORDER).toEqual(['index', 'chat', 'scan', 'wishlist', 'profile']);
    expect(TAB_PAGE_COUNT).toBe(5);
    expect(SCAN_PAGE_INDEX).toBe(2);
  });

  it('maps each tab route to its strip index and redirect routes to none', () => {
    expect(pageIndexForRoute('index')).toBe(0);
    expect(pageIndexForRoute('chat')).toBe(1);
    expect(pageIndexForRoute('scan')).toBe(2);
    // The WATCHLIST tab keeps its internal route name.
    expect(pageIndexForRoute('wishlist')).toBe(3);
    expect(pageIndexForRoute('profile')).toBe(4);
    // Settings is a pushed screen behind Profile's menu bubble.
    expect(pageIndexForRoute('settings')).toBe(-1);
    // The old tab routes only redirect.
    expect(pageIndexForRoute('search')).toBe(-1);
    expect(pageIndexForRoute('social')).toBe(-1);
    expect(pageIndexForRoute('events')).toBe(-1);
    expect(pageIndexForRoute('you')).toBe(-1);
    expect(pageIndexForRoute('portfolio')).toBe(-1);
    expect(pageIndexForRoute(undefined)).toBe(-1);
  });

  it('reads the focused page off navigator state, whatever order the routes are in', () => {
    const routes = [{ name: 'you' }, { name: 'profile' }, { name: 'index' }, { name: 'scan' }];
    expect(pageIndexForState({ index: 1, routes })).toBe(4);
    expect(pageIndexForState({ index: 3, routes })).toBe(2);
    expect(pageIndexForState({ index: 0, routes })).toBe(-1);
  });
});

describe('resolveOuterSwipe (inner -> outer hand-off)', () => {
  const HOME = 0;
  const CHAT = 1;
  const SCAN = 2;
  const WATCHLIST = 3;
  const PROFILE = 4;

  it('leaves a swipe the inner pager can still take to the inner pager', () => {
    // FOR YOU -> CARD SHOWS.
    expect(resolveOuterSwipe(HOME, 'next', { count: 2, index: 0 })).toEqual({ owner: 'inner' });
    // POST -> COLLECTION, and POST -> MASTER SET.
    expect(resolveOuterSwipe(PROFILE, 'previous', { count: 3, index: 1 })).toEqual({ owner: 'inner' });
    expect(resolveOuterSwipe(PROFILE, 'next', { count: 3, index: 1 })).toEqual({ owner: 'inner' });
  });

  it('hands a swipe past the inner edge to the outer strip', () => {
    // Home's CARD SHOWS -> Chat.
    expect(resolveOuterSwipe(HOME, 'next', { count: 2, index: 1 })).toEqual({ owner: 'outer', target: CHAT });
    // Profile's COLLECTION -> Watchlist.
    expect(resolveOuterSwipe(PROFILE, 'previous', { count: 3, index: 0 })).toEqual({ owner: 'outer', target: WATCHLIST });
    // MARKET ANALYTICS -> Profile; WATCHLIST -> Scan.
    expect(resolveOuterSwipe(WATCHLIST, 'next', { count: 2, index: 1 })).toEqual({ owner: 'outer', target: PROFILE });
    expect(resolveOuterSwipe(WATCHLIST, 'previous', { count: 2, index: 0 })).toEqual({ owner: 'outer', target: SCAN });
    // WATCHLIST -> MARKET ANALYTICS stays inside the page.
    expect(resolveOuterSwipe(WATCHLIST, 'next', { count: 2, index: 0 })).toEqual({ owner: 'inner' });
  });

  it('takes the drag at the ends of the chain too, as a rubber-band with no target', () => {
    expect(resolveOuterSwipe(HOME, 'previous', { count: 2, index: 0 })).toEqual({ owner: 'outer', target: null });
    expect(resolveOuterSwipe(PROFILE, 'next', { count: 3, index: 2 })).toEqual({ owner: 'outer', target: null });
  });

  it('treats pages without inner pages (or a single one) as plain pages', () => {
    expect(resolveOuterSwipe(SCAN, 'next', null)).toEqual({ owner: 'outer', target: WATCHLIST });
    expect(resolveOuterSwipe(SCAN, 'previous', undefined)).toEqual({ owner: 'outer', target: CHAT });
    expect(resolveOuterSwipe(CHAT, 'next', { count: 1, index: 0 })).toEqual({ owner: 'outer', target: SCAN });
  });

  it('clamps an out-of-range inner index instead of trusting it', () => {
    expect(resolveOuterSwipe(HOME, 'next', { count: 2, index: 9 })).toEqual({ owner: 'outer', target: CHAT });
  });

  it('reads the direction off the finger: right-to-left is next', () => {
    expect(swipeDirectionFromDx(-20)).toBe('next');
    expect(swipeDirectionFromDx(20)).toBe('previous');
  });
});

describe('resolveSettlePage', () => {
  it('springs back on a short, slow drag', () => {
    expect(resolveSettlePage({ position: 1.2, startPage: 1, velocityX: 0 })).toBe(1);
    expect(resolveSettlePage({ position: 0.8, startPage: 1, velocityX: 0 })).toBe(1);
  });

  it('commits past the distance threshold', () => {
    expect(resolveSettlePage({ position: 1.5, startPage: 1, velocityX: 0 })).toBe(2);
    expect(resolveSettlePage({ position: 0.5, startPage: 1, velocityX: 0 })).toBe(0);
  });

  it('commits on a flick, however short', () => {
    expect(resolveSettlePage({ position: 1.05, startPage: 1, velocityX: -COMMIT_VELOCITY })).toBe(2);
    expect(resolveSettlePage({ position: 0.95, startPage: 1, velocityX: COMMIT_VELOCITY })).toBe(0);
  });

  it('returns to the start when flicked back from past the threshold', () => {
    expect(resolveSettlePage({ position: 1.6, startPage: 1, velocityX: COMMIT_VELOCITY * 2 })).toBe(1);
  });

  it('never moves more than one page, nor past either end', () => {
    expect(resolveSettlePage({ position: 2.9, startPage: 1, velocityX: -5000 })).toBe(2);
    expect(resolveSettlePage({ position: -0.3, startPage: 0, velocityX: 5000 })).toBe(0);
    expect(resolveSettlePage({ position: 4.3, startPage: 4, velocityX: -5000 })).toBe(4);
  });
});

describe('rubber band and bar blend', () => {
  it('passes positions inside the strip through untouched', () => {
    expect(clampWithRubberBand(0)).toBe(0);
    expect(clampWithRubberBand(1.4)).toBe(1.4);
    expect(clampWithRubberBand(4)).toBe(4);
  });

  it('resists past either end, lightly and never more than 0.4 of a page', () => {
    expect(rubberBand(0)).toBe(0);
    const small = rubberBand(0.2);
    expect(small).toBeGreaterThan(0);
    expect(small).toBeLessThan(0.2);
    expect(rubberBand(100)).toBeLessThan(0.4);
    expect(clampWithRubberBand(-0.2)).toBeCloseTo(-small);
    expect(clampWithRubberBand(4.2)).toBeCloseTo(4 + small);
  });

  it('blends the bar to the scanner look in step with the drag', () => {
    expect(scanProximity(2)).toBe(1);
    expect(scanProximity(2.5)).toBe(0.5);
    expect(scanProximity(3)).toBe(0);
    expect(scanProximity(1)).toBe(0);
    expect(pageSelectedness(3.25, 3)).toBe(0.75);
    expect(pageSelectedness(1, 3)).toBe(0);
  });
});

describe('isPageLive (camera / data-load gating)', () => {
  const base = { focusedPage: 2, page: 2, parentFocused: true, settledPage: 2 };

  it('is live only when focused, settled, and uncovered', () => {
    expect(isPageLive(base)).toBe(true);
  });

  it('is not live while the strip is still sliding to the focused page', () => {
    expect(isPageLive({ ...base, settledPage: 1 })).toBe(false);
  });

  it('is not live while a drag merely reveals it (route unchanged)', () => {
    expect(isPageLive({ ...base, focusedPage: 1, settledPage: 1 })).toBe(false);
  });

  it('is not live under a pushed stack screen', () => {
    expect(isPageLive({ ...base, parentFocused: false })).toBe(false);
  });
});

describe('guest tabs', () => {
  it('keeps guests off Chat, Watchlist and Profile', () => {
    const blocked = guestBlockedPages(true);
    expect(TAB_PAGER_ORDER.filter((_, page) => !blocked[page])).toEqual(['index', 'scan']);
    expect(guestBlockedPages(false).every((value) => !value)).toBe(true);
  });

  it('still lands a launching guest on Scan, never on Home', () => {
    const blocked = guestLaunchBlockedPages(true);
    expect(TAB_PAGER_ORDER.filter((_, page) => !blocked[page])).toEqual(['scan']);
    expect(guestLaunchBlockedPages(false).every((value) => !value)).toBe(true);
  });
});
