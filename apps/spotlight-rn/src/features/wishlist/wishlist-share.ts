import type { CardFavoriteEntry } from '@spotlight/api-client';

import {
  buildEbaySearchUrl,
  buildTcgPlayerCardUrl,
  tcgPlayerProductIdFromCardId,
} from '@/features/cards/marketplace-urls';

/** One card, as a line someone can actually scan: name, number, set. */
function formatEntryLine(entry: CardFavoriteEntry): string {
  return [entry.name, entry.cardNumber, entry.setName]
    .map((part) => (part ?? '').trim())
    .filter((part) => part.length > 0)
    .join(' · ');
}

/**
 * The wishlist as shareable text — "here is what I am hunting", pasted into a
 * chat.
 *
 * This is the MACRO version of the per-card share on card detail: that one
 * shares a single card with a marketplace link, this one shares the list. There
 * is deliberately no link here, because there is nothing to link TO — the
 * wishlist is private and the public profile has no Wishlist tab. Inventing a
 * URL that 404s for the recipient would be worse than plain text.
 *
 * Returns null for an empty list: sharing "here is my wishlist" followed by
 * nothing is a worse outcome than the button appearing to do nothing, and the
 * caller can stay silent instead.
 */
export function buildWishlistShareMessage(
  entries: readonly CardFavoriteEntry[],
  identity?: { displayName?: string | null; handle?: string | null },
): string | null {
  // Still gated on having something to show: "Check out X's wishlist" pointing
  // at an empty page is the same bad outcome the card list guarded against.
  const hasSomethingToShow = entries.some((entry) => formatEntryLine(entry).length > 0);
  if (!hasSomethingToShow) {
    return null;
  }

  const name = (identity?.displayName ?? '').trim();
  const rawHandle = (identity?.handle ?? '').trim().replace(/^@+/, '');
  const who = name || (rawHandle ? `@${rawHandle}` : '');

  // Nameless but non-empty: still worth sending, just without the possessive.
  return who ? `Check out ${who}'s watchlist` : 'Check out this watchlist';
}

/**
 * One watch, for the native share sheet (the row's long-press "Share"). Same
 * shape as Collection's long-press Share and the card page's: "name · number ·
 * set" plus a marketplace link — TCGplayer for the watched printing, eBay sold
 * comps when the watch is on a slab. `url` is null when the entry has too
 * little to identify it; the caller then shares the text alone.
 */
export function buildWatchShareContent(entry: CardFavoriteEntry): { message: string; url: string | null } {
  const message = formatEntryLine(entry);
  const grader = (entry.slabContext?.grader ?? '').trim();
  const url = grader
    ? buildEbaySearchUrl({
      cardNumber: entry.cardNumber,
      grade: entry.slabContext?.grade ?? null,
      grader,
      name: entry.name,
      setName: entry.setName,
      variant: entry.slabContext?.variantName ?? entry.watchVariant ?? null,
      game: entry.game,
    })
    : buildTcgPlayerCardUrl({
      productId: tcgPlayerProductIdFromCardId(entry.cardId),
      cardNumber: entry.cardNumber,
      name: entry.name,
      printing: entry.watchVariant,
      setName: entry.setName,
      game: entry.game,
    });
  return { message, url };
}
