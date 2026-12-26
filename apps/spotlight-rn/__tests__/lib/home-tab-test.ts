import {
  EVENTS_REDIRECT_HREF,
  WISHLIST_REDIRECT_HREF,
  parseHomeTabParam,
  resolveHomeTabRequest,
  socialRedirectHref,
} from '@/lib/home-tab';

describe('Home / Profile route contract', () => {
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
    // Market Analytics has no entry point of its own.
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
