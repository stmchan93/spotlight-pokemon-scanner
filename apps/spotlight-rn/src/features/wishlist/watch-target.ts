import type {
  CardFavoriteEntry,
  WatchTargetDirection,
  WatchTargetListing,
  WatchTargetState,
  WatchTargetSuggestion,
} from '@spotlight/api-client';

/*
  The watchlist's "how close am I to my price?" read
  (docs/watchlist-price-targets-plan-2026-11-28.md).

  A target points one way (owner, 2026-11-29): set ABOVE the market it is an
  `up` target (hits when the price rises to it), set at/below it a `down`
  target (hits when the price falls to it). The direction needs the set-time
  price, which only the server has (stored, or derived from history), so its
  `direction` counts when its read echoes THIS target. A target saved since
  the fetch was set against today's price, so today's price decides; an older
  server (no direction) falls back to the same.

  State and distance are then derived here from `marketPrice` +
  `targetPriceCents` with the server's rules (close = within 10%), so a
  target saved a moment ago reads right before the next fetch. The server
  `target` adds what the client cannot know: direction, start price, 30-day
  momentum, the cheapest listing and suggestions.
*/

/** "Close" = within 10% of the target. */
export const TARGET_CLOSE_RATIO = 1.1;

export type ResolvedWatchTarget = {
  state: WatchTargetState;
  hitBy: 'market' | 'listing' | null;
  /** up = waiting for the price to rise to the target; down = to fall to it. */
  direction: WatchTargetDirection;
  targetUsd: number | null;
  marketUsd: number | null;
  /** How far the price still has to move, in `direction`; <= 0 once there; null without a price. */
  distanceUsd: number | null;
  distancePct: number | null;
  /** Bar position: 0 = start price, 1 = target; null = no start price, no bar. */
  fraction: number | null;
  /** 30-day price change (not distance): closer when it moves in `direction`. */
  momentumUsd: number | null;
  listing: WatchTargetListing | null;
  suggestions: WatchTargetSuggestion[];
};

function positive(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** The direction a target set right now, against `marketUsd`, would take. */
export function directionForNewTarget(targetUsd: number, marketUsd: number | null): WatchTargetDirection {
  return marketUsd !== null && targetUsd > marketUsd ? 'up' : 'down';
}

/** At/past the target in its direction. */
export function targetReached(direction: WatchTargetDirection, marketUsd: number, targetUsd: number): boolean {
  return direction === 'up' ? marketUsd >= targetUsd : marketUsd <= targetUsd;
}

/** Within 10%: a down target's price <= target x 1.1; an up target's price x 1.1 >= target. */
export function targetClose(direction: WatchTargetDirection, marketUsd: number, targetUsd: number): boolean {
  return direction === 'up'
    ? marketUsd * TARGET_CLOSE_RATIO >= targetUsd
    : marketUsd <= targetUsd * TARGET_CLOSE_RATIO;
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
      direction: 'down',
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
  /*
    A server read with no target, or for a different one, means the target
    was saved since the fetch: today's price sets its direction and no
    listing seen so far counts. Only an older server (no echo) keeps the plain
    listing <= target read.
  */
  const echo = server?.targetPriceCents;
  const freshTarget = server != null
    && (server.state === 'none' || (echo != null && echo !== entry.targetPriceCents));
  const serverRead = server != null && !freshTarget ? server : null;
  const direction: WatchTargetDirection = serverRead?.direction ?? directionForNewTarget(targetUsd, marketUsd);

  const marketHit = marketUsd !== null && targetReached(direction, marketUsd, targetUsd);
  // A cheap listing is only news for a down (buy) target.
  let listingHit = false;
  if (direction === 'down' && serverRead) {
    listingHit = echo != null
      ? serverRead.state === 'hit' && serverRead.hitBy === 'listing'
      : listing !== null && listing.priceUsd <= targetUsd;
  }

  // Same math as the server: percent of today's market price.
  let distanceUsd = marketUsd !== null
    ? (direction === 'up' ? targetUsd - marketUsd : marketUsd - targetUsd)
    : null;
  let distancePct = distanceUsd !== null && marketUsd !== null ? (distanceUsd / marketUsd) * 100 : null;
  let state: WatchTargetState;
  if (marketHit || listingHit) {
    state = 'hit';
  } else if (marketUsd !== null) {
    state = targetClose(direction, marketUsd, targetUsd) ? 'close' : 'far';
  } else if (serverRead && serverRead.state !== 'none') {
    // No price here: trust the server's read rather than guess.
    state = serverRead.state;
    distanceUsd = serverRead.distanceUsd;
    distancePct = serverRead.distancePct;
  } else {
    state = 'far';
  }

  // Both reached → "market" (server rule).
  const hitBy = state !== 'hit' ? null : marketHit ? 'market' : listingHit ? 'listing' : serverRead?.hitBy ?? 'market';
  const startUsd = positive(server?.startPriceUsd) ?? positive(entry.sinceAddedBaselinePrice);

  return {
    state,
    hitBy,
    direction,
    targetUsd,
    marketUsd,
    distanceUsd,
    distancePct,
    fraction: targetFraction(state, startUsd, marketUsd, targetUsd, direction),
    momentumUsd: server?.momentum30dUsd ?? null,
    listing,
    suggestions,
  };
}

/**
 * Where today's price sits from start (0) to target (1). null = no bar: no
 * price, or no start on the far side of the target to measure from (below
 * it for an up target, above it for a down one).
 */
export function targetFraction(
  state: WatchTargetState,
  startUsd: number | null,
  marketUsd: number | null,
  targetUsd: number,
  direction: WatchTargetDirection = 'down',
): number | null {
  if (state === 'hit') {
    return 1;
  }
  if (marketUsd === null || startUsd === null) {
    return null;
  }
  const span = direction === 'up' ? targetUsd - startUsd : startUsd - targetUsd;
  if (span <= 0) {
    return null;
  }
  const travelled = direction === 'up' ? marketUsd - startUsd : startUsd - marketUsd;
  return Math.min(1, Math.max(0, travelled / span));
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

/** "↑" for an up target, "↓" for a down one. */
export function targetArrow(direction: WatchTargetDirection): string {
  return direction === 'up' ? '↑' : '↓';
}

/** "$6 to go up" / "$7 to drop"; null without a positive distance. */
export function targetGapPhrase(target: ResolvedWatchTarget): string | null {
  if (target.distanceUsd === null || target.distanceUsd <= 0) {
    return null;
  }
  const amount = formatTargetUsd(target.distanceUsd);
  return target.direction === 'up' ? `${amount} to go up` : `${amount} to drop`;
}

/**
 * The headline: "$6 to go up · 5%" / "$7 to drop · 13%" (no percent with
 * `withPercent: false`), "At target", "Listing at target".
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
  const phrase = targetGapPhrase(target);
  if (phrase === null) {
    return 'No price yet';
  }
  const pct = withPercent && target.distancePct !== null ? ` · ${Math.max(1, Math.round(target.distancePct))}%` : '';
  return `${phrase}${pct}`;
}

/**
 * The month's move relative to the target: a down target reads "↓ $4 closer
 * this month" / "↑ $3 further this month"; an up target "↑ $4 closer this
 * month" / "↓ $3 further this month". The arrow is the price's direction.
 * null when flat or unknown.
 */
export function targetMomentumLabel(target: ResolvedWatchTarget): string | null {
  const momentum = target.momentumUsd;
  if (target.state === 'none' || target.state === 'hit' || momentum === null || !Number.isFinite(momentum)) {
    return null;
  }
  // Under 50¢ is noise, and would print "$0".
  if (Math.abs(momentum) < 0.5) {
    return null;
  }
  const arrow = momentum < 0 ? '↓' : '↑';
  const closer = target.direction === 'up' ? momentum > 0 : momentum < 0;
  return `${arrow} ${formatTargetUsd(momentum)} ${closer ? 'closer' : 'further'} this month`;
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
 * missing distance last. Distance is direction-aware (the move still to go),
 * so up and down targets rank on one scale; negative (past it) sorts first.
 */
export function compareTargetDistance(left: number | null, right: number | null): number {
  if (left === null || right === null) {
    return left === right ? 0 : left === null ? 1 : -1;
  }
  return left - right;
}

/** Default Watchlist order: at target, close, watching, then no target. */
export const TARGET_STATE_ORDER = ['hit', 'close', 'far', 'none'] as const satisfies readonly WatchTargetState[];
