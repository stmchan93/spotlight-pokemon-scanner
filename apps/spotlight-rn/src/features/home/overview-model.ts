import type { HotCard, InventoryCardEntry } from '@spotlight/api-client';
import type { InventoryCardTilePriceChange } from '@spotlight/design-system';

import { formatCompactCount } from '@/features/catalog/search-landing';
import { formatTrendingPercent } from '@/features/market/trending-model';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { resolveConditionDisplayLabel } from '@/lib/condition-display';

/** How many tiles Overview's TRENDING CARDS grid shows (3 rows of 2, Figma 7251:4323). */
export const OVERVIEW_TILE_COUNT = 6;

/** Owned copies per cardId, summed across the cached inventory entries. */
export function ownedQuantityByCard(entries: readonly InventoryCardEntry[] | null | undefined): Map<string, number> {
  const owned = new Map<string, number>();
  (entries ?? []).forEach((entry) => {
    const quantity = Number.isFinite(entry.quantity) ? Math.max(0, entry.quantity) : 0;
    if (quantity > 0) {
      owned.set(entry.cardId, (owned.get(entry.cardId) ?? 0) + quantity);
    }
  });
  return owned;
}

export type HotCardQuality = {
  kind: 'raw' | 'slab';
  conditionLabel: string | null;
  graderLabel: string | null;
  gradeLabel: string | null;
};

/**
 * The tile's condition line = what the price is for: the grade for a slab
 * price ("PSA 10"), else the raw condition ("Near Mint"). Older backends send
 * no fields; their hot price is always the raw NM lane.
 */
export function hotCardQuality(card: HotCard): HotCardQuality {
  const grader = card.grader?.trim() || null;
  const grade = card.grade?.trim() || null;
  if (card.priceKind === 'slab' && grader && grade) {
    return { kind: 'slab', conditionLabel: null, graderLabel: grader, gradeLabel: grade };
  }
  if (card.priceNow == null) {
    return { kind: 'raw', conditionLabel: null, graderLabel: null, gradeLabel: null };
  }
  return {
    kind: 'raw',
    conditionLabel: resolveConditionDisplayLabel({ conditionShortLabel: card.condition ?? 'NM', fallback: 'Near Mint' }),
    graderLabel: null,
    gradeLabel: null,
  };
}

/** "1.2K" beside SEALED; null hides it (older backend, or not loaded). */
export function sealedCountLabel(total: number | null | undefined): string | null {
  return total == null || !Number.isFinite(total) ? null : formatCompactCount(total);
}

/** One owned holding's share of today's balance move. */
export type TodaysMover = {
  entry: InventoryCardEntry;
  /** Per-copy day change × copies owned, in the entry's currency. */
  contribution: number;
};

/**
 * TODAY'S MOVERS: the holdings whose price moved since yesterday's snapshot,
 * biggest dollar impact on the balance first (gains and drops alike), so the
 * user can see what moved the chart. `dayChangeAmount` is per copy, so the
 * impact is that times the copies held. USD only; withheld prices and moves
 * that round to under a cent are left out.
 */
export function todaysMovers(
  entries: readonly InventoryCardEntry[] | null | undefined,
  limit: number = OVERVIEW_TILE_COUNT,
): TodaysMover[] {
  return (entries ?? [])
    .flatMap((entry) => {
      const perCopy = entry.dayChangeAmount;
      const quantity = Number.isFinite(entry.quantity) ? Math.max(0, entry.quantity) : 0;
      if (
        !entry.hasMarketPrice
        || entry.currencyCode !== 'USD'
        || perCopy == null
        || !Number.isFinite(perCopy)
        || quantity === 0
      ) {
        return [];
      }
      const contribution = Math.round(perCopy * quantity * 100) / 100;
      return contribution === 0 ? [] : [{ entry, contribution }];
    })
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution) || a.entry.id.localeCompare(b.entry.id))
    .slice(0, limit);
}

/** "▲ $212.40 (8.1%) TODAY": the holding's dollar impact on the balance. */
export function todaysMoverPriceChange({ entry, contribution }: TodaysMover): InventoryCardTilePriceChange {
  const percent = entry.dayChangePercent;
  return {
    amountLabel: formatCurrency(Math.abs(contribution), 'USD'),
    direction: contribution > 0 ? 'up' : 'down',
    percentLabel: percent != null && Number.isFinite(percent) ? formatTrendingPercent(percent) : null,
    sinceLabel: 'today',
  };
}
