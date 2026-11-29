import type { CardFavoriteEntry, WatchTarget } from '@spotlight/api-client';
import { normalizeWatchTarget } from '@spotlight/api-client';

import {
  formatTargetUsd,
  resolveWatchTarget,
  targetDistanceLabel,
  targetFraction,
  targetListingLabel,
  targetMomentumLabel,
  targetSuggestionLabel,
} from '@/features/wishlist/watch-target';

function entry(overrides: Partial<CardFavoriteEntry> = {}): CardFavoriteEntry {
  return {
    cardId: 'charizard',
    watchVariant: null,
    watchKey: 'charizard|',
    name: 'Charizard',
    cardNumber: '#4',
    setName: 'Base Set',
    imageUrl: '',
    marketPrice: 52,
    currencyCode: 'USD',
    favoritedAt: null,
    isOwned: false,
    ...overrides,
  };
}

function serverTarget(overrides: Partial<WatchTarget> = {}): WatchTarget {
  return {
    state: 'far',
    hitBy: null,
    distanceUsd: 6,
    distancePct: 13,
    startPriceUsd: 60,
    momentum30dUsd: -4,
    suggestions: [],
    cheapestListing: null,
    ...overrides,
  };
}

describe('resolveWatchTarget', () => {
  it('derives far / close / hit from market + target on an older server (no `target`)', () => {
    const far = resolveWatchTarget(entry({ marketPrice: 52, targetPriceCents: 4600 }));
    expect(far).toMatchObject({ state: 'far', hitBy: null, distanceUsd: 6, momentumUsd: null, listing: null });
    // Percent of today's market price, as the server computes it.
    expect(targetDistanceLabel(far)).toBe('$6 away · 12%');
    // Older server: no momentum, listing or suggestions.
    expect(targetMomentumLabel(far)).toBeNull();
    expect(far.suggestions).toEqual([]);

    // Within 10% → close.
    expect(resolveWatchTarget(entry({ marketPrice: 50, targetPriceCents: 4600 })).state).toBe('close');
    // At or under → hit by the market.
    const hit = resolveWatchTarget(entry({ marketPrice: 46, targetPriceCents: 4600 }));
    expect(hit).toMatchObject({ state: 'hit', hitBy: 'market', fraction: 1 });
    expect(targetDistanceLabel(hit)).toBe('At target');
  });

  it('counts a listing at/under target as a hit, labelled separately', () => {
    const target = resolveWatchTarget(entry({
      marketPrice: 52,
      targetPriceCents: 4000,
      target: serverTarget({
        cheapestListing: { priceUsd: 38, url: 'https://www.ebay.com/itm/1', source: 'ebay', seenAt: null },
      }),
    }));
    expect(target).toMatchObject({ state: 'hit', hitBy: 'listing' });
    expect(targetDistanceLabel(target)).toBe('Listing at target');
    // The listing price includes shipping.
    expect(targetListingLabel(target.listing!)).toBe('eBay $38 shipped');
  });

  it('re-derives the state from a freshly saved target instead of the stale server read', () => {
    // Server said "far" for the old $30 target; the user just set $50.
    const target = resolveWatchTarget(entry({
      marketPrice: 52,
      targetPriceCents: 5000,
      target: serverTarget({ state: 'far', distanceUsd: 22 }),
    }));
    expect(target.state).toBe('close');
    expect(target.distanceUsd).toBe(2);
  });

  it('reads "No price yet" without a market price, and draws no bar', () => {
    const target = resolveWatchTarget(entry({
      marketPrice: null,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'far', distanceUsd: null, distancePct: null }),
    }));
    expect(target).toMatchObject({ state: 'far', distanceUsd: null, fraction: null });
    expect(targetDistanceLabel(target)).toBe('No price yet');
  });

  it('draws no bar without a start price', () => {
    const target = resolveWatchTarget(entry({
      marketPrice: 52,
      targetPriceCents: 4600,
      target: serverTarget({ startPriceUsd: null }),
    }));
    expect(target.fraction).toBeNull();
    expect(targetDistanceLabel(target)).toBe('$6 away · 12%');
  });

  it('calls it a market hit when market AND a listing are at/under target', () => {
    const target = resolveWatchTarget(entry({
      marketPrice: 39,
      targetPriceCents: 4000,
      target: serverTarget({
        cheapestListing: { priceUsd: 35, url: 'https://www.ebay.com/itm/1', source: 'ebay', seenAt: null },
      }),
    }));
    expect(target.hitBy).toBe('market');
  });

  it('ignores a withheld price', () => {
    const target = resolveWatchTarget(entry({ marketPrice: 30, priceStatus: 'stale' as never, targetPriceCents: 4000 }));
    expect(target.state).toBe('far');
    expect(target.distanceUsd).toBeNull();
    expect(targetDistanceLabel(target)).toBe('No price yet');
  });

  it('is `none` with suggestions when no target is set', () => {
    const target = resolveWatchTarget(entry({
      targetPriceCents: null,
      target: serverTarget({
        state: 'none',
        suggestions: [{ kind: 'low_30d', priceUsd: 41 }, { kind: 'under_market_10', priceUsd: 45 }],
      }),
    }));
    expect(target.state).toBe('none');
    expect(target.suggestions.map(targetSuggestionLabel)).toEqual(['30-day low $41', '10% under market $45']);
    expect(targetDistanceLabel(target)).toBeNull();
  });
});

describe('hit only after a crossing since the target was set', () => {
  it('trusts the server\'s "below" for a target set while already under it: neutral, no bar, no momentum', () => {
    const target = resolveWatchTarget(entry({
      marketPrice: 37,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'below', targetPriceCents: 4000, distanceUsd: -3, momentum30dUsd: -1 }),
    }));
    expect(target).toMatchObject({ state: 'below', hitBy: null, fraction: null });
    expect(targetDistanceLabel(target)).toBe('Below target');
    expect(targetMomentumLabel(target)).toBeNull();
  });

  it('trusts the server\'s hit for the same target (a real crossing)', () => {
    const target = resolveWatchTarget(entry({
      marketPrice: 39,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'hit', hitBy: 'market', targetPriceCents: 4000 }),
    }));
    expect(target).toMatchObject({ state: 'hit', hitBy: 'market' });
  });

  it('reads a target saved since the fetch at/above the market as below, not hit', () => {
    // Server read was for the old $30 target; the user just set $40 with the market at $37.
    const target = resolveWatchTarget(entry({
      marketPrice: 37,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'far', targetPriceCents: 3000 }),
    }));
    expect(target.state).toBe('below');
    // First target ever (server read had none): same.
    expect(resolveWatchTarget(entry({
      marketPrice: 37,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'none' }),
    })).state).toBe('below');
  });

  it('counts a listing only when the server does (armed watch, listing after the set)', () => {
    const listing = { priceUsd: 38, url: 'https://www.ebay.com/itm/1', source: 'ebay', seenAt: null };
    // Server says far: the under-target listing predates the target.
    expect(resolveWatchTarget(entry({
      marketPrice: 52,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'far', targetPriceCents: 4000, cheapestListing: listing }),
    })).state).toBe('far');
    // A target saved since the fetch: no listing seen so far counts.
    expect(resolveWatchTarget(entry({
      marketPrice: 52,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'far', targetPriceCents: 3000, cheapestListing: listing }),
    })).state).toBe('far');
    expect(resolveWatchTarget(entry({
      marketPrice: 52,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'hit', hitBy: 'listing', targetPriceCents: 4000, cheapestListing: listing }),
    })).hitBy).toBe('listing');
  });

  it('parses the echo and the below state from the wire', () => {
    expect(normalizeWatchTarget({ state: 'below', targetPriceCents: 4000, suggestions: [] }))
      .toMatchObject({ state: 'below', targetPriceCents: 4000 });
  });
});

describe('labels', () => {
  it('words momentum as closer / further, and drops noise', () => {
    const base = resolveWatchTarget(entry({ targetPriceCents: 4600, target: serverTarget() }));
    expect(targetMomentumLabel(base)).toBe('↓ $4 closer this month');
    expect(targetMomentumLabel({ ...base, momentumUsd: 3 })).toBe('↑ $3 further this month');
    expect(targetMomentumLabel({ ...base, momentumUsd: 0.2 })).toBeNull();
    expect(targetMomentumLabel({ ...base, state: 'hit' })).toBeNull();
  });

  it('formats short dollars: whole from $10, cents below when they matter', () => {
    expect(formatTargetUsd(6)).toBe('$6');
    expect(formatTargetUsd(6.5)).toBe('$6.50');
    expect(formatTargetUsd(-12.4)).toBe('$12');
    expect(formatTargetUsd(1240)).toBe('$1,240');
  });
});

describe('targetFraction', () => {
  it('runs start → target, clamped', () => {
    expect(targetFraction('far', 60, 52, 44)).toBeCloseTo(0.5);
    expect(targetFraction('far', 60, 70, 44)).toBe(0);
    expect(targetFraction('hit', 60, 40, 44)).toBe(1);
  });

  it('is null (no bar) without a usable start or price', () => {
    expect(targetFraction('far', null, 50, 40)).toBeNull();
    expect(targetFraction('far', 30, 50, 40)).toBeNull();
    expect(targetFraction('far', 60, null, 40)).toBeNull();
  });
});

describe('normalizeWatchTarget', () => {
  it('parses the contract and drops a listing without a URL', () => {
    expect(normalizeWatchTarget({
      state: 'close',
      hitBy: null,
      distanceUsd: 4,
      distancePct: 9.5,
      startPriceUsd: 52,
      momentum30dUsd: -4,
      suggestions: [{ kind: 'low_30d', priceUsd: 41 }, { kind: 'bad', priceUsd: 'x' }],
      cheapestListing: { priceUsd: 38, url: null, source: 'ebay' },
    })).toEqual({
      state: 'close',
      hitBy: null,
      distanceUsd: 4,
      distancePct: 9.5,
      startPriceUsd: 52,
      momentum30dUsd: -4,
      suggestions: [{ kind: 'low_30d', priceUsd: 41 }],
      cheapestListing: null,
    });
  });

  it('is undefined for an absent or malformed object (older server)', () => {
    expect(normalizeWatchTarget(undefined)).toBeUndefined();
    expect(normalizeWatchTarget({ state: 'maybe' })).toBeUndefined();
  });
});
