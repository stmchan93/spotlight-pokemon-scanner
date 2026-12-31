import type { SpotlightRepository } from '@spotlight/api-client';

import { getCardImageUrl } from '@/lib/card-images';

/*
  The "No card? Rip one." pack: a fixed set of real cards for someone who opens
  the scanner with nothing to scan. The cards are chosen here; every price is
  read live. Nothing in it is a scan: no scan log, no training data, no free
  scan used, nothing added to a collection.
*/

export type PackTier = 'common' | 'rare' | 'art' | 'chase';

export type PackCard = {
  cardId: string;
  imageUrl: string;
  name: string;
  number: string;
  priceUsd: number;
  setName: string;
  tier: PackTier;
};

/** Slot order on screen: two on top, one in the middle, two below. */
export const SAMPLE_PACK: readonly { cardId: string; tier: PackTier }[] = [
  { cardId: 'sv3pt5-7', tier: 'common' },
  { cardId: 'sv3pt5-94', tier: 'rare' },
  { cardId: 'sv3pt5-168', tier: 'art' },
  { cardId: 'sv3pt5-25', tier: 'common' },
  { cardId: 'swsh7-215', tier: 'chase' },
];

/** The whole pack with live USD prices, or null: a pack with a missing price is never shown. */
export async function loadSamplePack(
  repository: Pick<SpotlightRepository, 'getCardDetail'>,
): Promise<PackCard[] | null> {
  try {
    const details = await Promise.all(SAMPLE_PACK.map(({ cardId }) => repository.getCardDetail({ cardId })));
    const cards = details.flatMap((detail, index) => {
      const imageUrl = detail ? getCardImageUrl(detail, 'large') : null;
      const price = detail?.marketPrice;
      if (!detail || !imageUrl || detail.currencyCode !== 'USD' || price == null || price <= 0) {
        return [];
      }
      return [{
        cardId: detail.cardId,
        imageUrl,
        name: detail.name,
        number: detail.cardNumber,
        priceUsd: price,
        setName: detail.setName,
        tier: SAMPLE_PACK[index].tier,
      }];
    });
    return cards.length === SAMPLE_PACK.length ? cards : null;
  } catch {
    return null;
  }
}

export function packTotalUsd(cards: readonly PackCard[]): number {
  return cards.reduce((sum, card) => sum + card.priceUsd, 0);
}
