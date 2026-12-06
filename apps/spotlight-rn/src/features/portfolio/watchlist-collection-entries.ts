import type { CardFavoriteEntry, InventoryCardEntry } from '@spotlight/api-client';

/** Row-id prefix that marks a Collection grid tile as a watch, not an owned copy. */
export const WATCHLIST_ENTRY_ID_PREFIX = 'watch:';

/**
 * Profile → Collection's WATCHLIST chip: the unowned watches, shaped as grid
 * entries so the Collection grid draws them (quantity hidden, no condition).
 * Owned watches already show under ALL.
 */
export function watchlistCollectionEntries(favorites: readonly CardFavoriteEntry[]): InventoryCardEntry[] {
  return favorites
    .filter((favorite) => !favorite.isOwned)
    .map((favorite) => ({
      id: `${WATCHLIST_ENTRY_ID_PREFIX}${favorite.watchKey}`,
      cardId: favorite.cardId,
      name: favorite.name,
      cardNumber: favorite.cardNumber,
      setName: favorite.setName,
      imageUrl: favorite.imageUrl,
      smallImageUrl: favorite.smallImageUrl ?? null,
      largeImageUrl: favorite.largeImageUrl ?? null,
      ...(favorite.printingImageUrl ? { printingImageUrl: favorite.printingImageUrl } : {}),
      ...(favorite.printingImageSmallUrl ? { printingImageSmallUrl: favorite.printingImageSmallUrl } : {}),
      marketPrice: favorite.marketPrice ?? 0,
      hasMarketPrice: favorite.marketPrice != null,
      priceStatus: favorite.priceStatus ?? null,
      currencyCode: favorite.currencyCode,
      quantity: 0,
      addedAt: favorite.favoritedAt ?? '',
      kind: 'raw',
      variantName: favorite.watchVariant,
      conditionLabel: null,
      rarityBucket: favorite.rarityBucket,
      game: favorite.game,
      catalogSource: favorite.catalogSource,
      isFavorite: true,
      favoritedAt: favorite.favoritedAt,
    }));
}
