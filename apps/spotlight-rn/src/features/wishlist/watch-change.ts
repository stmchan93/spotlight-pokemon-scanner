import type { CardFavoriteEntry } from '@spotlight/api-client';

import {
  formatTargetUsd,
  type ResolvedWatchTarget,
} from '@/features/wishlist/watch-target';

/*
  The Watchlist row's Robinhood columns (owner "G2 + G3", 2026-11-28): a 1M
  chart and a price pill that flips between price, 7D %, 1M % and distance to
  target. Everything here reads the favorites payload — no extra request.
*/

export type WatchPillMode = 'price' | 'change7d' | 'change30d' | 'toTarget';

/** Tap-to-flip order. */
export const WATCH_PILL_MODES: readonly WatchPillMode[] = ['price', 'change7d', 'change30d', 'toTarget'];

/** Menu rows. */
export const WATCH_PILL_MODE_LABELS: Record<WatchPillMode, string> = {
  price: 'Price',
  change7d: '7D % change',
  change30d: '1M % change',
  toTarget: 'To target',
};

/** The column header's short read of the current mode. */
export const WATCH_PILL_MODE_HEADERS: Record<WatchPillMode, string> = {
  price: 'PRICE',
  change7d: '7D %',
  change30d: '1M %',
  toTarget: 'TO TARGET',
};

/** The chart window (cards price daily, so 1D is usually flat). */
export const WATCH_CHART_WINDOW_LABEL = '1M';

export function isWatchPillMode(value: unknown): value is WatchPillMode {
  return typeof value === 'string' && (WATCH_PILL_MODES as readonly string[]).includes(value);
}

export function nextWatchPillMode(mode: WatchPillMode): WatchPillMode {
  return WATCH_PILL_MODES[(WATCH_PILL_MODES.indexOf(mode) + 1) % WATCH_PILL_MODES.length];
}

function finite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The 1M chart series, or null with fewer than two points. */
export function watchChartPoints(entry: Pick<CardFavoriteEntry, 'sparkPoints'>): number[] | null {
  const points = entry.sparkPoints ?? null;
  return Array.isArray(points) && points.length >= 2 ? points : null;
}

/**
 * % change across the chart window: the server's `change30dPct`, else (older
 * server) `sparkTrendPct`, else the chart's own first → last.
 */
export function watchWindowChangePct(
  entry: Pick<CardFavoriteEntry, 'change30dPct' | 'sparkTrendPct' | 'sparkPoints'>,
): number | null {
  const served = finite(entry.change30dPct) ?? finite(entry.sparkTrendPct);
  if (served !== null) {
    return served;
  }
  const points = watchChartPoints(entry);
  if (!points || !(points[0] > 0)) {
    return null;
  }
  return ((points[points.length - 1] - points[0]) / points[0]) * 100;
}

/** "+2.31%", "−1.20%" (a true minus), "+0.00%". */
export function formatChangePct(pct: number): string {
  const rounded = Math.round(pct * 100) / 100;
  const sign = rounded < 0 ? '−' : '+';
  return `${sign}${Math.abs(rounded).toFixed(2)}%`;
}

export function formatWatchPrice(amount: number, currencyCode: string): string {
  return new Intl.NumberFormat('en-US', {
    currency: currencyCode,
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
    style: 'currency',
  }).format(amount);
}

/** up = change ≥ 0, down = < 0, neutral = unknown. */
export type WatchPillTone = 'up' | 'down' | 'neutral';

export function toneForChange(pct: number | null): WatchPillTone {
  if (pct === null) {
    return 'neutral';
  }
  return pct < 0 ? 'down' : 'up';
}

export type WatchPillContent = {
  text: string;
  tone: WatchPillTone;
  /** Spoken form of the pill. */
  accessibilityLabel: string;
};

/** The shown (not withheld) market price, or null. */
export function watchShownPrice(entry: Pick<CardFavoriteEntry, 'marketPrice' | 'priceStatus'>): number | null {
  return !entry.priceStatus && finite(entry.marketPrice) !== null ? (entry.marketPrice as number) : null;
}

const DASH = '—';

export function watchPillContent(
  mode: WatchPillMode,
  entry: CardFavoriteEntry,
  target: ResolvedWatchTarget,
): WatchPillContent {
  const windowPct = watchWindowChangePct(entry);
  const windowTone = toneForChange(windowPct);
  const price = watchShownPrice(entry);
  switch (mode) {
    case 'change7d':
    case 'change30d': {
      const pct = mode === 'change7d' ? finite(entry.change7dPct) : windowPct;
      const window = mode === 'change7d' ? '7D' : '1M';
      return pct === null
        ? { text: DASH, tone: 'neutral', accessibilityLabel: `No ${window} change` }
        : { text: formatChangePct(pct), tone: toneForChange(pct), accessibilityLabel: `${window} ${formatChangePct(pct)}` };
    }
    case 'toTarget': {
      if (target.state === 'none' || target.targetUsd === null) {
        return { text: DASH, tone: 'neutral', accessibilityLabel: 'No target' };
      }
      if (target.state === 'hit') {
        return { text: '🎯 Hit', tone: 'up', accessibilityLabel: 'At target' };
      }
      if (target.distanceUsd === null || target.distanceUsd <= 0) {
        return { text: DASH, tone: 'neutral', accessibilityLabel: 'No price yet' };
      }
      const amount = formatTargetUsd(target.distanceUsd);
      return { text: `−${amount} 🎯`, tone: windowTone, accessibilityLabel: `${amount} to target` };
    }
    case 'price':
    default: {
      if (price === null) {
        return { text: DASH, tone: 'neutral', accessibilityLabel: 'No price' };
      }
      const label = formatWatchPrice(price, entry.currencyCode ?? 'USD');
      return { text: label, tone: windowTone, accessibilityLabel: label };
    }
  }
}

/**
 * Column 1's third line, only for a watch with a target: "🎯 $40 · $9 away",
 * "🎯 At target". null without a target.
 */
export function watchTargetLine(target: ResolvedWatchTarget): string | null {
  if (target.state === 'none' || target.targetUsd === null) {
    return null;
  }
  if (target.state === 'hit') {
    return target.hitBy === 'listing' ? '🎯 Listing at target' : '🎯 At target';
  }
  const goal = formatTargetUsd(target.targetUsd);
  if (target.distanceUsd === null || target.distanceUsd <= 0) {
    return `🎯 ${goal} · No price yet`;
  }
  return `🎯 ${goal} · ${formatTargetUsd(target.distanceUsd)} away`;
}
