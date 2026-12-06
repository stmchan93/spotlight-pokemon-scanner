import type { ForYouCard } from '@spotlight/api-client';
import { InventoryCardTile } from '@spotlight/design-system';

import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';

type ForYouTileProps = {
  card: ForYouCard;
  onPress: () => void;
  onLongPress?: () => void;
  testID: string;
};

/**
 * A For You grid tile: the Trending tile plus the move vs the 30-day average
 * (green/red trend line, only when the server sent one; penny guard applies).
 */
export function ForYouTile({ card, onPress, onLongPress, testID }: ForYouTileProps) {
  return (
    <InventoryCardTile
      artAspect="grid"
      bordered={false}
      cardNumber={card.number}
      imageUrl={card.imageUrl}
      isFavorite={false}
      kind="raw"
      marketPrice={card.priceNow}
      name={card.name}
      onLongPress={onLongPress}
      onPress={onPress}
      priceLabel={formatCurrency(card.priceNow, 'USD')}
      quantity={0}
      setName={card.setName ?? ''}
      showFavorite={false}
      showQualityLine={false}
      showQuantity={false}
      testID={testID}
      textPreset="collection"
      trendChangePercent={card.changePercent30d}
    />
  );
}
