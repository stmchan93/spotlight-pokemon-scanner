import type {
  CardFavoriteEntry,
  WatchTargetListing,
  WatchTargetState,
  WatchTargetSuggestion,
} from '@spotlight/api-client';

/*
  The watchlist's "how close am I to my price?" read
  (docs/watchlist-price-targets-plan-2026-11-28.md).

  State and distance are always derived here from `marketPrice` +
  `targetPriceCents`, with the server's rules (close = within 10%), so a target
  saved a moment ago reads right before the next fetch. Hit vs 'below' (was the
  target crossed AFTER it was set?) needs history, so that call is the
  server's when its read matches the target. The server `target`
  only adds what the client cannot know: start price, 30-day momentum, the
  cheapest listing and suggestions. An older server sends no `target`; those
  extras are then simply absent.
*/

/** "Close" = market within 10% above the target. */
export const TARGET_CLOSE_RATIO = 1.1;

export type ResolvedWatchTarget = {
  state: WatchTargetState;
  hitBy: 'market' | 'listing' | null;
  targetUsd: number | null;
  marketUsd: number | null;
  /** market - target, >= 0 while still above; null without a price. */
  distanceUsd: number | null;
  distancePct: number | null;
  /** Bar position: 0 = start price, 1 = target; null = no start price, no bar. */
  fraction: number | null;
  momentumUsd: number | null;
  listing: WatchTargetListing | null;
  suggestions: WatchTargetSuggestion[];
};

function positive(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

export function resolveWatchTarget(entry: CardFavoriteEntry): ResolvedWatchTarget {
  const server = entry.target ?? null;
  const targetUsd = positive(entry.targetPriceCents) !== null ? (entry.targetPriceCents as number) / 100 : null;
  // A withheld price is not a price to measure against.
  const marketUsd = entry.priceStatus ? null : positive(entry.marketPrice);
  const suggestions = server?.suggestions ?? [];

  if (targetUsd === null) {
    return {
      state: 'none',
      hitBy: null,
      targetUsd: null,
      marketUsd,
      distanceUsd: null,
      distancePct: null,
      fraction: null,
      momentumUsd: null,
      listing: null,
      suggestions,
    };
  }

  const listing = server?.cheapestListing ?? null;
  const atOrUnder = marketUsd !== null && marketUsd <= targetUsd;
  const listingAtOrUnder = listing !== null && listing.priceUsd <= targetUsd;

  /*
    A hit is a DOWNWARD crossing after the target was set: a target set at/above
    today's price reads 'below', not 'hit'. The server walks the history for
    that (it alone has the dated series); its read counts when it echoes THIS
    target. A server read with no target, or for a different one, means the
    target was saved since the fetch — at today's price, so at/under is
    'below' and no listing seen so far counts. Only an older server (no echo)
    keeps the plain market <= target read.
  */
  const echo = server?.targetPriceCents;
  const freshTarget = server != null
    && (server.state === 'none' || (echo != null && echo !== entry.targetPriceCents));
  const serverRead = server != null && !freshTarget && echo != null ? server : null;
  let marketHit: boolean;
  let listingHit: boolean;
  if (serverRead) {
    marketHit = atOrUnder && serverRead.state !== 'below';
    listingHit = serverRead.state === 'hit' && serverRead.hitBy === 'listing';
  } else if (freshTarget) {
    marketHit = false;
    listingHit = false;
  } else {
    marketHit = atOrUnder;
    listingHit = listingAtOrUnder;
  }

  // Same math as the server: percent of today's market price.
  let distanceUsd = marketUsd !== null ? marketUsd - targetUsd : null;
  let distancePct = distanceUsd !== null && marketUsd !== null ? (distanceUsd / marketUsd) * 100 : null;
  let state: WatchTargetState;
  if (marketHit || listingHit) {
    state = 'hit';
  } else if (atOrUnder) {
    state = 'below';
  } else if (marketUsd !== null) {
    state = marketUsd <= targetUsd * TARGET_CLOSE_RATIO ? 'close' : 'far';
  } else if (server && server.state !== 'none' && !freshTarget) {
    // No price here: trust the server's read rather than guess.
    state = server.state;
    distanceUsd = server.distanceUsd;
    distancePct = server.distancePct;
  } else {
    state = 'far';
  }

  // Both at/under → "market" (server rule).
  const hitBy = state !== 'hit' ? null : marketHit ? 'market' : listingHit ? 'listing' : server?.hitBy ?? 'market';
  const startUsd = positive(server?.startPriceUsd) ?? positive(entry.sinceAddedBaselinePrice);

  return {
    state,
    hitBy,
    targetUsd,
    marketUsd,
    distanceUsd,
    distancePct,
    fraction: targetFraction(state, startUsd, marketUsd, targetUsd),
    momentumUsd: server?.momentum30dUsd ?? null,
    listing,
    suggestions,
  };
}

/**
 * Where today's price sits from start (0) to target (1). null = no bar: no
 * price, or no start above the target to measure from.
 */
export function targetFraction(
  state: WatchTargetState,
  startUsd: number | null,
  marketUsd: number | null,
  targetUsd: number,
): number | null {
  if (state === 'hit') {
    return 1;
  }
  // Under a target set while already under it: nothing travelled, no bar.
  if (state === 'below' || marketUsd === null || startUsd === null || startUsd <= targetUsd) {
    return null;
  }
  return Math.min(1, Math.max(0, (startUsd - marketUsd) / (startUsd - targetUsd)));
}

/** "$6", "$6.50", "$1,240" — whole dollars from $10 up, cents only when they matter below. */
export function formatTargetUsd(amount: number): string {
  const value = Math.abs(amount);
  const wholeOnly = value >= 10 || Math.round(value * 100) % 100 === 0;
  return new Intl.NumberFormat('en-US', {
    currency: 'USD',
    maximumFractionDigits: wholeOnly ? 0 : 2,
    minimumFractionDigits: wholeOnly ? 0 : 2,
    style: 'currency',
  }).format(wholeOnly ? Math.round(value) : value);
}

/**
 * The headline: "$6 away · 13%" ("$6 away" with `withPercent: false`), "At
 * target", "Listing at target", "Below target" (set while already under it).
 */
export function targetDistanceLabel(
  target: ResolvedWatchTarget,
  { withPercent = true }: { withPercent?: boolean } = {},
): string | null {
  if (target.state === 'none') {
    return null;
  }
  if (target.state === 'hit') {
    return target.hitBy === 'listing' ? 'Listing at target' : 'At target';
  }
  if (target.state === 'below') {
    return 'Below target';
  }
  if (target.distanceUsd === null || target.distanceUsd <= 0) {
    return 'No price yet';
  }
  const pct = withPercent && target.distancePct !== null ? ` · ${Math.max(1, Math.round(target.distancePct))}%` : '';
  return `${formatTargetUsd(target.distanceUsd)} away${pct}`;
}

/** "↓ $4 closer this month" / "↑ $3 further this month"; null when flat or unknown. */
export function targetMomentumLabel(target: ResolvedWatchTarget): string | null {
  const momentum = target.momentumUsd;
  if (target.state === 'none' || target.state === 'hit' || target.state === 'below' || momentum === null || !Number.isFinite(momentum)) {
    return null;
  }
  // Under 50¢ is noise, and would print "$0".
  if (Math.abs(momentum) < 0.5) {
    return null;
  }
  return momentum < 0
    ? `↓ ${formatTargetUsd(momentum)} closer this month`
    : `↑ ${formatTargetUsd(momentum)} further this month`;
}

const LISTING_SOURCE_LABELS: Record<string, string> = { ebay: 'eBay', tcgplayer: 'TCGplayer' };

/** "eBay $38 shipped" — the price includes shipping. */
export function targetListingLabel(listing: WatchTargetListing): string {
  const source = LISTING_SOURCE_LABELS[listing.source.toLowerCase()] ?? 'Listing';
  return `${source} ${formatTargetUsd(listing.priceUsd)} shipped`;
}

/** "30-day low $41", "10% under market $45". */
export function targetSuggestionLabel(suggestion: WatchTargetSuggestion): string {
  const price = formatTargetUsd(suggestion.priceUsd);
  switch (suggestion.kind) {
    case 'low_30d':
      return `30-day low ${price}`;
    case 'under_market_10':
      return `10% under market ${price}`;
    default:
      return price;
  }
}

/** Dollars → the whole cents `setCardFavoriteTarget` takes. */
export function suggestionCents(suggestion: WatchTargetSuggestion): number {
  return Math.round(suggestion.priceUsd * 100);
}

/**
 * "Closest to target" order inside a state: smallest distance (%) first, a
 * missing distance last. Negative (already under the target) sorts first.
 */
export function compareTargetDistance(left: number | null, right: number | null): number {
  if (left === null || right === null) {
    return left === right ? 0 : left === null ? 1 : -1;
  }
  return left - right;
}

/** Default Watchlist order: at target, close, under a target set below, watching, then no target. */
export const TARGET_STATE_ORDER = ['hit', 'close', 'below', 'far', 'none'] as const satisfies readonly WatchTargetState[];
