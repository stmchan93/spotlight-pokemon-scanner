/**
 * Swallows repeat taps that would push the SAME card page twice.
 *
 * `router.push` always adds a screen, and every tap mints a fresh `previewId`,
 * so tapping a tile again while the first push is still mounting stacked a
 * second (and third) card page on top: the Android session replay showed three
 * taps in ~2s, the pages sliding over the list, and three Backs to get out.
 *
 * A card is claimed when its page is opened and released once that page has
 * finished its entry transition (it now covers the tile) or unmounts. The
 * timeout only matters when a push never produced a page.
 */
export const CARD_DETAIL_OPEN_GUARD_MS = 2000;

const openedAtByCardId = new Map<string, number>();

/** True when this open should go ahead; false for a repeat tap on a card already opening. */
export function claimCardDetailOpen(cardId: string, now: number = Date.now()): boolean {
  const openedAt = openedAtByCardId.get(cardId);
  if (openedAt !== undefined && now - openedAt < CARD_DETAIL_OPEN_GUARD_MS) {
    return false;
  }
  openedAtByCardId.set(cardId, now);
  return true;
}

export function releaseCardDetailOpen(cardId: string): void {
  openedAtByCardId.delete(cardId);
}

/** Test cleanup. */
export function resetCardDetailOpenGuard(): void {
  openedAtByCardId.clear();
}
