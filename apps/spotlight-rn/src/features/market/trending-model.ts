import type { TrendingCard, TrendingDirection, TrendingWindow } from '@spotlight/api-client';

/** Rows on the Trending screen. */
export const TRENDING_LIST_LIMIT = 50;
export const DEFAULT_TRENDING_WINDOW: TrendingWindow = '7d';
export const DEFAULT_TRENDING_DIRECTION: TrendingDirection = 'rising';

export const TRENDING_DIRECTION_TABS: readonly { label: string; value: TrendingDirection }[] = [
  { label: 'Rising', value: 'rising' },
  { label: 'Falling', value: 'falling' },
];

export const TRENDING_WINDOW_CHIPS: readonly { label: string; value: TrendingWindow }[] = [
  { label: '24H', value: '1d' },
  { label: '7D', value: '7d' },
  { label: '30D', value: '30d' },
];

/** Empty-state copy per window ("No big moves this week"). */
export function trendingWindowPhrase(window: TrendingWindow): string {
  return window === '1d' ? 'today' : window === '30d' ? 'this month' : 'this week';
}

export type TrendBadge = {
  /** "▲ 18%" / "▼ 12%" / "0%". */
  label: string;
  /** Sign drives the tint: > 0 green, < 0 red, 0 gray. */
  tone: number;
};

/** One whole-percent badge; null hides it (no data). */
export function formatTrendBadge(changePercent: number | null | undefined): TrendBadge | null {
  if (changePercent == null || !Number.isFinite(changePercent)) {
    return null;
  }
  const rounded = Math.round(Math.abs(changePercent));
  if (rounded === 0) {
    return { label: '0%', tone: 0 };
  }
  return changePercent > 0
    ? { label: `▲ ${rounded}%`, tone: 1 }
    : { label: `▼ ${rounded}%`, tone: -1 };
}

/** USD only — another currency is never rendered. */
export function displayableTrendingCards(items: readonly TrendingCard[] | null | undefined): TrendingCard[] {
  return (items ?? []).filter((item) => item.currencyCode === 'USD' && Number.isFinite(item.priceNow));
}

/** "Updated today" / "Updated yesterday" / "Updated Dec 1"; null when unparseable. */
export function trendingUpdatedCaption(computedAt: string | null | undefined, now: Date = new Date()): string | null {
  if (!computedAt) {
    return null;
  }
  const at = new Date(computedAt);
  if (Number.isNaN(at.getTime())) {
    return null;
  }
  const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((dayStart(now) - dayStart(at)) / 86_400_000);
  if (days <= 0) {
    return 'Updated today';
  }
  if (days === 1) {
    return 'Updated yesterday';
  }
  return `Updated ${at.toLocaleDateString('en-US', { day: 'numeric', month: 'short' })}`;
}

/** "4/102 · Base Set", tolerating either part missing. */
export function trendingSubtitle(card: Pick<TrendingCard, 'number' | 'setName'>): string {
  return [card.number, card.setName].filter((part) => part && part.trim()).join(' · ');
}
