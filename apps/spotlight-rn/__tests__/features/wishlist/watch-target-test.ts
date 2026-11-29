import type { CardFavoriteEntry, WatchTarget } from '@spotlight/api-client';
import { normalizeWatchTarget } from '@spotlight/api-client';

import {
  TARGET_STATE_ORDER,
  compareTargetDistance,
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
    expect(targetDistanceLabel(far)).toBe('$6 to drop · 12%');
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
    expect(targetDistanceLabel(target)).toBe('$6 to drop · 12%');
  });

  it('calls it a market hit when market AND a listing are at/under target', () => {
    const target = resolveWatchTarget(entry({
      marketPrice: 39,
      targetPriceCents: 4000,
      target: serverTarget({
        direction: 'down',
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

describe('direction: up and down targets', () => {
  it("reads Rebecca's $128 target at $122 as an up target: \"$6 to go up\", never below", () => {
    const target = resolveWatchTarget(entry({
      marketPrice: 122,
      targetPriceCents: 12800,
      target: serverTarget({ state: 'close', direction: 'up', targetPriceCents: 12800, distanceUsd: 6, distancePct: 4.9 }),
    }));
    expect(target).toMatchObject({ state: 'close', direction: 'up', hitBy: null, distanceUsd: 6 });
    expect(targetDistanceLabel(target)).toBe('$6 to go up · 5%');
    expect(targetDistanceLabel(target, { withPercent: false })).toBe('$6 to go up');
  });

  it('reads an up target far, close, then hit as the price climbs', () => {
    const up = (marketPrice: number) => resolveWatchTarget(entry({
      marketPrice,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'far', direction: 'up', targetPriceCents: 4000 }),
    }));
    expect(up(30)).toMatchObject({ state: 'far', distanceUsd: 10 });
    expect(targetDistanceLabel(up(30))).toBe('$10 to go up · 33%');
    expect(up(37)).toMatchObject({ state: 'close', distanceUsd: 3 });
    expect(up(40)).toMatchObject({ state: 'hit', hitBy: 'market', fraction: 1 });
    expect(up(45)).toMatchObject({ state: 'hit', hitBy: 'market' });
    expect(targetDistanceLabel(up(45))).toBe('At target');
  });

  it('keeps a down target as before: "$7 to drop", hit at/under', () => {
    const down = (marketPrice: number) => resolveWatchTarget(entry({
      marketPrice,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'far', direction: 'down', targetPriceCents: 4000 }),
    }));
    expect(down(47)).toMatchObject({ state: 'far', direction: 'down', distanceUsd: 7 });
    expect(targetDistanceLabel(down(47))).toBe('$7 to drop · 15%');
    expect(down(43).state).toBe('close');
    expect(down(40)).toMatchObject({ state: 'hit', hitBy: 'market' });
    expect(down(30)).toMatchObject({ state: 'hit', hitBy: 'market' });
  });

  it('never resolves to a "below" state', () => {
    for (const direction of ['up', 'down'] as const) {
      for (const marketPrice of [20, 37, 40, 43, 60]) {
        const target = resolveWatchTarget(entry({
          marketPrice,
          targetPriceCents: 4000,
          target: serverTarget({ direction, targetPriceCents: 4000 }),
        }));
        expect(['hit', 'close', 'far']).toContain(target.state);
        expect(targetDistanceLabel(target)).not.toMatch(/below/i);
      }
    }
  });

  it('sets a target saved since the fetch by today\'s price', () => {
    // Server read was for the old $30 target; the user just set $40 with the market at $37.
    const up = resolveWatchTarget(entry({
      marketPrice: 37,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'far', direction: 'down', targetPriceCents: 3000 }),
    }));
    expect(up).toMatchObject({ state: 'close', direction: 'up', distanceUsd: 3 });
    // First target ever (server read had none), below the price: down.
    expect(resolveWatchTarget(entry({
      marketPrice: 52,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'none' }),
    }))).toMatchObject({ state: 'far', direction: 'down', distanceUsd: 12 });
  });

  it('trusts the server direction over today\'s price for the same target', () => {
    // Set at $45 (down), now $39: a real downward hit even though $40 > $39.
    const target = resolveWatchTarget(entry({
      marketPrice: 39,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'hit', hitBy: 'market', direction: 'down', targetPriceCents: 4000 }),
    }));
    expect(target).toMatchObject({ state: 'hit', hitBy: 'market', direction: 'down' });
  });

  it('counts a listing only for a down target, and only when the server does', () => {
    const listing = { priceUsd: 38, url: 'https://www.ebay.com/itm/1', source: 'ebay', seenAt: null };
    // Server says far: the under-target listing predates the target.
    expect(resolveWatchTarget(entry({
      marketPrice: 52,
      targetPriceCents: 4000,
      target: serverTarget({ state: 'far', direction: 'down', targetPriceCents: 4000, cheapestListing: listing }),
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
      target: serverTarget({ state: 'hit', hitBy: 'listing', direction: 'down', targetPriceCents: 4000, cheapestListing: listing }),
    })).hitBy).toBe('listing');
    // Up target on an older server: a cheap listing is not a hit.
    expect(resolveWatchTarget(entry({
      marketPrice: 30,
      targetPriceCents: 4000,
      target: serverTarget({ cheapestListing: listing }),
    }))).toMatchObject({ state: 'far', direction: 'up', hitBy: null });
  });

  it('parses direction and maps an older server\'s "below" to an up target', () => {
    expect(normalizeWatchTarget({ state: 'close', direction: 'up', targetPriceCents: 12800, suggestions: [] }))
      .toMatchObject({ state: 'close', direction: 'up', targetPriceCents: 12800 });
    expect(normalizeWatchTarget({ state: 'below', targetPriceCents: 4000, suggestions: [] }))
      .toMatchObject({ state: 'far', direction: 'up', targetPriceCents: 4000 });
    expect(normalizeWatchTarget({ state: 'hit', hitBy: 'market', targetPriceCents: 4000, suggestions: [] }))
      .toMatchObject({ state: 'hit', direction: 'down' });
    // An older server's below, resolved: Rebecca's $128 at $122.
    const target = resolveWatchTarget(entry({
      marketPrice: 122,
      targetPriceCents: 12800,
      target: normalizeWatchTarget({ state: 'below', targetPriceCents: 12800, distanceUsd: -6, suggestions: [] }),
    }));
    expect(target).toMatchObject({ state: 'close', direction: 'up', distanceUsd: 6 });
    expect(targetDistanceLabel(target, { withPercent: false })).toBe('$6 to go up');
  });
});

describe('labels', () => {
  it('words momentum as closer / further, and drops noise', () => {
    const base = resolveWatchTarget(entry({ targetPriceCents: 4600, target: serverTarget() }));
    expect(base.direction).toBe('down');
    expect(targetMomentumLabel(base)).toBe('↓ $4 closer this month');
    expect(targetMomentumLabel({ ...base, momentumUsd: 3 })).toBe('↑ $3 further this month');
    expect(targetMomentumLabel({ ...base, momentumUsd: 0.2 })).toBeNull();
    expect(targetMomentumLabel({ ...base, state: 'hit' })).toBeNull();
  });

  it('flips momentum for an up target: a rise is closer', () => {
    const up = resolveWatchTarget(entry({
      marketPrice: 122,
      targetPriceCents: 12800,
      target: serverTarget({ direction: 'up', targetPriceCents: 12800, momentum30dUsd: 4 }),
    }));
    expect(targetMomentumLabel(up)).toBe('↑ $4 closer this month');
    expect(targetMomentumLabel({ ...up, momentumUsd: -3 })).toBe('↓ $3 further this month');
  });

  it('formats short dollars: whole from $10, cents below when they matter', () => {
    expect(formatTargetUsd(6)).toBe('$6');
    expect(formatTargetUsd(6.5)).toBe('$6.50');
    expect(formatTargetUsd(-12.4)).toBe('$12');
    expect(formatTargetUsd(1240)).toBe('$1,240');
  });
});

describe('sorting', () => {
  it('ranks up and down targets on one direction-aware distance', () => {
    const up = resolveWatchTarget(entry({
      marketPrice: 122,
      targetPriceCents: 12800,
      target: serverTarget({ direction: 'up', targetPriceCents: 12800 }),
    }));
    const down = resolveWatchTarget(entry({
      marketPrice: 47,
      targetPriceCents: 4000,
      target: serverTarget({ direction: 'down', targetPriceCents: 4000 }),
    }));
    expect(up.distancePct).toBeCloseTo(4.92, 1);
    expect(down.distancePct).toBeCloseTo(14.9, 1);
    expect(compareTargetDistance(up.distancePct, down.distancePct)).toBeLessThan(0);
    expect(TARGET_STATE_ORDER).toEqual(['hit', 'close', 'far', 'none']);
  });
});

describe('targetFraction', () => {
  it('runs start → target, clamped', () => {
    expect(targetFraction('far', 60, 52, 44)).toBeCloseTo(0.5);
    expect(targetFraction('far', 60, 70, 44)).toBe(0);
    expect(targetFraction('hit', 60, 40, 44)).toBe(1);
  });

  it('runs start → target upward for an up target', () => {
    // Watched at $100, target $128, now $122: 22 of 28 travelled.
    expect(targetFraction('close', 100, 122, 128, 'up')).toBeCloseTo(22 / 28);
    expect(targetFraction('far', 100, 90, 128, 'up')).toBe(0);
    expect(targetFraction('hit', 100, 130, 128, 'up')).toBe(1);
    // No start below the target to measure from: no bar.
    expect(targetFraction('far', 130, 122, 128, 'up')).toBeNull();
    const resolved = resolveWatchTarget(entry({
      marketPrice: 122,
      targetPriceCents: 12800,
      target: serverTarget({ direction: 'up', targetPriceCents: 12800, startPriceUsd: 100 }),
    }));
    expect(resolved.fraction).toBeCloseTo(22 / 28);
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
