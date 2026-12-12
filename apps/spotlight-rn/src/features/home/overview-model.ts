import type { HotCard, InventoryCardEntry, SpotlightEvent } from '@spotlight/api-client';

import { formatCompactCount } from '@/features/catalog/search-landing';
import { isPastEvent } from '@/features/events/event-toggles';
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

/** Upcoming and live shows, soonest first. */
export function upcomingShows(events: readonly SpotlightEvent[]): SpotlightEvent[] {
  return events
    .filter((event) => !isPastEvent(event))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id));
}
