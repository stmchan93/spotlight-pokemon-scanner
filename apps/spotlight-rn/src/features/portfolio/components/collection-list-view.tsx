import { memo } from 'react';
import { CardListRow } from '@spotlight/design-system';
import type { InventoryCardEntry } from '@spotlight/api-client';

import { getCardImageUrl } from '@/lib/card-images';
import { PRICE_UNAVAILABLE_CAPTION } from '@/features/portfolio/components/portfolio-formatting';
import {
  COLLECTION_TREND_ACCESS,
  sinceAddedLabel,
} from '@/features/portfolio/collection-trend-access';

// Printings that read as the card's normal one. The inventory entry carries no
// default-printing signal, so these names stand in for it: anything else
// ("Reverse Holofoil", "1st Edition") is worth naming on the row.
const DEFAULT_PRINTING_NAMES = new Set(['', 'normal', 'holofoil', 'unlimited', 'unlimited holofoil']);

export function nonDefaultVariantName(variantName: string | null | undefined): string | null {
  const variant = (variantName ?? '').trim();
  return DEFAULT_PRINTING_NAMES.has(variant.toLowerCase()) ? null : variant;
}

// Quality line (Figma 7259:6250): the condition in caps ("NEAR MINT") or the
// grade ("PSA 10"), led by the variant only when it isn't the normal printing
// ("Reverse Holofoil · NEAR MINT"). The row appends " · QTY 1".
export function qualityLabelFor(entry: InventoryCardEntry): string | null {
  if (entry.kind === 'graded' && entry.slabContext) {
    const grader = (entry.slabContext.grader ?? '').trim();
    const grade = (entry.slabContext.grade ?? '').trim();
    const gradeText = [grader, grade].filter(Boolean).join(' ').toUpperCase();
    const variant = nonDefaultVariantName(entry.slabContext.variantName);
    const combined = [variant, gradeText].filter(Boolean).join(' · ');
    return combined.length > 0 ? combined : null;
  }
  const variant = nonDefaultVariantName(entry.variantName);
  // Full condition ("NEAR MINT"), not the NM abbreviation.
  const condition = (entry.conditionLabel ?? entry.conditionShortLabel ?? '').trim().toUpperCase();
  const combined = [variant, condition].filter(Boolean).join(' · ');
  return combined.length > 0 ? combined : null;
}

type CollectionListRowProps = {
  entry: InventoryCardEntry;
  firstInSection: boolean;
  onPress: (entry: InventoryCardEntry) => void;
  /** Long-press opens the card actions menu. */
  onLongPress?: (entry: InventoryCardEntry) => void;
  /** Long-press delay in ms (press-and-hold to open the menu). */
  delayLongPress?: number;
  /** Renders the leading selection check-circle while edit mode is active. */
  selectable?: boolean;
  /** Whether this row is currently selected (edit mode). */
  selected?: boolean;
};

/**
 * One full-bleed ruled list row, extracted so the collection screen can render
 * it as a virtualized FlatList item while keeping identical markup/testIDs.
 */
// Memo: the screen re-renders on tab/page flips; unchanged rows skip (props are stable per row).
export const CollectionListRow = memo(function CollectionListRow({
  entry,
  firstInSection,
  onPress,
  onLongPress,
  delayLongPress,
  selectable = false,
  selected = false,
}: CollectionListRowProps) {
  return (
    <CardListRow
      cardNumber={entry.cardNumber}
      currencyCode={entry.currencyCode ?? 'USD'}
      delayLongPress={delayLongPress}
      firstInSection={firstInSection}
      // A withheld (stale / untrusted) price: the row shows "—" and says why.
      footnote={entry.priceStatus ? PRICE_UNAVAILABLE_CAPTION : null}
      gradeLabel={qualityLabelFor(entry)}
      // Slab-case frame on the thumbnail (Figma 2609:6812) — keyed by THIS
      // entry's grader; the text line above stays plain "PSA 10".
      grader={entry.kind === 'graded' ? entry.slabContext?.grader ?? null : null}
      grade={entry.kind === 'graded' ? entry.slabContext?.grade ?? null : null}
      imageUrl={getCardImageUrl(entry, 'small')}
      marketPrice={entry.hasMarketPrice ? entry.marketPrice : null}
      name={entry.name}
      onLongPress={onLongPress ? () => onLongPress(entry) : undefined}
      onPress={() => onPress(entry)}
      quantity={entry.quantity}
      selectable={selectable}
      selected={selected}
      setName={entry.setName}
      textPreset="collection"
      testID={`card-list-row-${entry.cardId}`}
      // Since added as text only — no sparkline (owner, 2026-12-08), captioned
      // with the date ("SINCE MAR 26’"). Same paywall switch as the grid; no
      // baseline or no price hides it.
      trendChangeAmount={
        COLLECTION_TREND_ACCESS === 'hidden' || !entry.hasMarketPrice
          ? null
          : entry.sinceAddedChangeAmount ?? null
      }
      trendSuffix={sinceAddedLabel(entry)}
      variant="collectionList"
    />
  );
});
