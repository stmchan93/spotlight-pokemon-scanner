import {
  EVENTS_REDIRECT_HREF,
  WISHLIST_REDIRECT_HREF,
  parseHomeTabParam,
  resolveHomeTabRequest,
  socialRedirectHref,
} from '@/lib/home-tab';

const ENV_KEY = 'EXPO_PUBLIC_SPOTLIGHT_NEW_TAB_LAYOUT';

type TabPagerModule = typeof import('@/lib/tab-pager');

/** The pager module as loaded with the switch at `value` (it reads the switch once, at load). */
function loadTabPager(value: string | undefined): TabPagerModule {
  const previous = process.env.EXPO_PUBLIC_SPOTLIGHT_NEW_TAB_LAYOUT;
  if (value === undefined) {
    delete process.env[ENV_KEY];
  } else {
    process.env[ENV_KEY] = value;
  }
  let loaded: TabPagerModule | undefined;
  jest.isolateModules(() => {
    loaded = require('@/lib/tab-pager');
  });
  if (previous === undefined) {
    delete process.env[ENV_KEY];
  } else {
    process.env[ENV_KEY] = previous;
  }
  return loaded!;
}

describe('isNewTabLayoutEnabled', () => {
  afterEach(() => {
    delete process.env[ENV_KEY];
    jest.restoreAllMocks();
  });

  function enabled(): boolean {
    let result = false;
    jest.isolateModules(() => {
      result = require('@/lib/new-tab-layout').isNewTabLayoutEnabled();
    });
    return result;
  }

  it('honours the env override both ways', () => {
    process.env[ENV_KEY] = '1';
    expect(enabled()).toBe(true);
    process.env[ENV_KEY] = '0';
    expect(enabled()).toBe(false);
  });

  it('is off under jest without an override, so existing suites keep today\'s layout', () => {
    expect(enabled()).toBe(false);
  });

  it('is on for staging, development and production (1.5.0)', () => {
    const nodeEnv = process.env.NODE_ENV;
    const check = (appEnv: string) => {
      let result = false;
      jest.isolateModules(() => {
        jest.doMock('@/lib/runtime-config', () => ({ resolveRuntimeAppEnv: () => appEnv }));
        (process.env as Record<string, string>).NODE_ENV = 'production';
        try {
          result = require('@/lib/new-tab-layout').isNewTabLayoutEnabled();
        } finally {
          (process.env as Record<string, string>).NODE_ENV = nodeEnv ?? 'test';
          jest.dontMock('@/lib/runtime-config');
        }
      });
      return result;
    };
    expect(check('staging')).toBe(true);
    expect(check('development')).toBe(true);
    expect(check('production')).toBe(true);
  });
});

describe('tab pager order under the switch', () => {
  it('off: HOME · SEARCH · SCAN · WATCHLIST · SOCIAL, guests on Scan + Social', () => {
    const pager = loadTabPager('0');
    expect(pager.TAB_PAGER_ORDER).toEqual(['index', 'search', 'scan', 'wishlist', 'social']);
    expect(pager.SCAN_PAGE_INDEX).toBe(2);
    expect(pager.guestBlockedPages(true)).toEqual([true, true, false, true, false]);
    // Launch is the same rule today: a guest opening on Social stays there.
    expect(pager.guestLaunchBlockedPages(true)).toEqual([true, true, false, true, false]);
    expect(pager.pageIndexForRoute('chat')).toBe(-1);
    expect(pager.pageIndexForRoute('profile')).toBe(-1);
  });

  it('on: HOME · CHAT · SCAN · WATCHLIST · PROFILE, guests on Scan + Home (Events)', () => {
    const pager = loadTabPager('1');
    expect(pager.TAB_PAGER_ORDER).toEqual(['index', 'chat', 'scan', 'wishlist', 'profile']);
    expect(pager.TAB_PAGE_COUNT).toBe(5);
    // Scan sits in the middle of the strip.
    expect(pager.SCAN_PAGE_INDEX).toBe(2);
    expect(pager.pageIndexForRoute('chat')).toBe(1);
    expect(pager.pageIndexForRoute('wishlist')).toBe(3);
    expect(pager.guestBlockedPages(true)).toEqual([false, true, false, true, true]);
    expect(pager.guestBlockedPages(false)).toEqual([false, false, false, false, false]);
    // …but a guest still LANDS on the Scanner, never on Home.
    expect(pager.guestLaunchBlockedPages(true)).toEqual([true, true, false, true, true]);
    // Old tab routes are redirects now, not pages.
    for (const route of ['search', 'social', 'events']) {
      expect(pager.pageIndexForRoute(route)).toBe(-1);
    }
  });

  it('on: the swipe chain and the Scan blend follow the new order', () => {
    const pager = loadTabPager('1');
    expect(pager.resolveOuterSwipe(0, 'next', null, pager.TAB_PAGE_COUNT)).toEqual({ owner: 'outer', target: 1 });
    expect(pager.resolveOuterSwipe(1, 'next', null, pager.TAB_PAGE_COUNT)).toEqual({ owner: 'outer', target: 2 });
    expect(pager.resolveOuterSwipe(4, 'next', null, pager.TAB_PAGE_COUNT)).toEqual({ owner: 'outer', target: null });
    expect(pager.resolveSettlePage({ position: 3.6, startPage: 3, velocityX: 0 })).toBe(4);
    expect(pager.scanProximity(2)).toBe(1);
    expect(pager.scanProximity(1)).toBe(0);
    expect(pager.scanProximity(3)).toBe(0);
  });
});

describe('new-layout route contract', () => {
  it('parses Home tabs', () => {
    expect(parseHomeTabParam('Events')).toBe('events');
    expect(parseHomeTabParam(['social'])).toBe('social');
    expect(parseHomeTabParam('watchlist')).toBeNull();
    expect(parseHomeTabParam('Overview')).toBe('social');
    expect(parseHomeTabParam('constructor')).toBeNull();
  });

  it('keeps Home tabs on Home and forwards old profile tabs to PROFILE', () => {
    // OVERVIEW left Home (2026-12-10): its old links land on FOR YOU (`social`).
    expect(resolveHomeTabRequest('overview')).toEqual({ kind: 'home', tab: 'social' });
    expect(resolveHomeTabRequest('events')).toEqual({ kind: 'home', tab: 'events' });
    expect(resolveHomeTabRequest('watchlist')).toEqual({ kind: 'profile', tab: 'watchlist' });
    expect(resolveHomeTabRequest('wishlist')).toEqual({ kind: 'profile', tab: 'watchlist' });
    expect(resolveHomeTabRequest('masterset')).toEqual({ kind: 'profile', tab: 'masterset' });
    // Market Analytics has no entry point in the new layout.
    expect(resolveHomeTabRequest('market')).toEqual({ kind: 'profile', tab: 'watchlist' });
    expect(resolveHomeTabRequest(undefined)).toBeNull();
  });

  it('sends old Social / Events / Watchlist links to their new homes', () => {
    expect(socialRedirectHref(undefined)).toBe('/?tab=social');
    expect(socialRedirectHref('forYou')).toBe('/?tab=social');
    expect(socialRedirectHref('events')).toBe('/?tab=events');
    expect(socialRedirectHref('yourPosts')).toBe('/profile?tab=post');
    expect(EVENTS_REDIRECT_HREF).toBe('/?tab=events');
    expect(WISHLIST_REDIRECT_HREF).toBe('/profile?tab=watchlist');
  });
});
