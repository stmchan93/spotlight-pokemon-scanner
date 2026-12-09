import type { InventoryCardEntry } from '@spotlight/api-client';

import type { WatchlistTrendAccess } from '@/features/wishlist/watchlist-trend-access';
import { sinceDateLabel } from '@/lib/since-date-label';

/**
 * How much of the "since added" trend Collection rows and tiles show — the
 * same paywall switch as the Watchlist's (`full` | `percentOnly` | `hidden`).
 */
export const COLLECTION_TREND_ACCESS: WatchlistTrendAccess = 'full';

/** Used only when the entry carries no usable date. */
export const SINCE_ADDED_SUFFIX = 'since added';

/**
 * The since-added caption as a date ("since MAR 26’", owner 2026-12-08): the
 * baseline's date (where the change is measured from), else the add date,
 * else plain "since added".
 */
export function sinceAddedLabel(
  entry: Pick<InventoryCardEntry, 'addedAt' | 'sinceAddedBaselineDate'>,
): string {
  return sinceDateLabel([entry.sinceAddedBaselineDate, entry.addedAt], SINCE_ADDED_SUFFIX);
}
