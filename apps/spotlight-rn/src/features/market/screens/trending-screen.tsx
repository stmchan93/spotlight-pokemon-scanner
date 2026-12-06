import { FilterList } from 'iconoir-react-native';
import { useCallback, useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  DEFAULT_CARD_GAME,
  type TrendingCard,
  type TrendingDirection,
  type TrendingWindow,
} from '@spotlight/api-client';
import {
  CenteredToolbar,
  CountBadge,
  GlassNavBubble,
  InventoryCardTile,
  SkeletonBlock,
  StateCard,
  cardGrid,
  glassNavBubbleGlyphSize,
  glassNavBubbleGlyphStrokeWidth,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { CardTileGridCell, cardTileGridStyles } from '@/components/card-tile-grid';
import { ChromeBackButton } from '@/components/chrome-back-button';
import { formatResultsCount } from '@/features/events/show-sections';
import type { GameFilter } from '@/features/market/components/game-filter-chips';
import { TrendChangeBadge } from '@/features/market/components/trend-change-badge';
import { TrendingFilterSheet } from '@/features/market/components/trending-filter-sheet';
import {
  trackTrendingCardOpened,
  trackTrendingGameChanged,
  trackTrendingRangeChanged,
  trackTrendingTabChanged,
} from '@/features/market/trending-analytics';
import {
  DEFAULT_TRENDING_DIRECTION,
  DEFAULT_TRENDING_WINDOW,
  TRENDING_LIST_LIMIT,
  displayableTrendingCards,
  trendingUpdatedCaption,
  trendingWindowPhrase,
} from '@/features/market/trending-model';
import { useTrendingCards } from '@/features/market/use-trending-cards';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';

const SKELETON_TILES = 6;
/** Grid tile height for the loading placeholders (art + two lines + price), as Overview. */
const TILE_SKELETON_HEIGHT = 240;
// Same corner overhang as Search's and All Shows' filter badge.
const BADGE_OVERHANG = -6;

/** `null` pads an odd last row so the lone tile keeps half the width. */
type GridSlot = TrendingCard | null;

export type TrendingScreenProps = {
  onBack: () => void;
  onOpenCard: (card: TrendingCard) => void;
  testID?: string;
};

/**
 * `/trending` (Figma 7037:20029), VIEW ALL from Overview: centred toolbar with
 * the result count and a filter sheet (rising/falling, window, game) over a
 * 2-up tile grid of the ranked cards.
 */
export function TrendingScreen({ onBack, onOpenCard, testID = 'trending' }: TrendingScreenProps) {
  const theme = useSpotlightTheme();
  const bottomPadding = usePageBottomPadding();
  const [direction, setDirection] = useState<TrendingDirection>(DEFAULT_TRENDING_DIRECTION);
  const [window, setWindow] = useState<TrendingWindow>(DEFAULT_TRENDING_WINDOW);
  const [game, setGame] = useState<GameFilter>(DEFAULT_CARD_GAME);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const query = useMemo(
    // The client defaults an omitted game to Pokémon, so ALL is sent as 'all'.
    () => ({ direction, window, game: game ?? 'all', limit: TRENDING_LIST_LIMIT }),
    [direction, game, window],
  );
  const { data, refresh, status } = useTrendingCards(query);
  const cards = useMemo(() => displayableTrendingCards(data?.items), [data]);
  const slots = useMemo<GridSlot[]>(() => (cards.length % 2 === 1 ? [...cards, null] : cards), [cards]);
  const updated = trendingUpdatedCaption(data?.computedAt);
  const filterCount =
    (direction !== DEFAULT_TRENDING_DIRECTION ? 1 : 0) +
    (window !== DEFAULT_TRENDING_WINDOW ? 1 : 0) +
    (game !== DEFAULT_CARD_GAME ? 1 : 0);

  const changeDirection = useCallback((next: TrendingDirection) => {
    if (next === direction) {
      return;
    }
    setDirection(next);
    trackTrendingTabChanged(next);
  }, [direction]);
  const changeWindow = useCallback((next: TrendingWindow) => {
    if (next === window) {
      return;
    }
    setWindow(next);
    trackTrendingRangeChanged(next);
  }, [window]);
  const changeGame = useCallback((next: GameFilter) => {
    if (next === game) {
      return;
    }
    setGame(next);
    trackTrendingGameChanged(next);
  }, [game]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  const openCard = useCallback((card: TrendingCard, rank: number) => {
    trackTrendingCardOpened({ cardId: card.cardId, rank, direction, window });
    onOpenCard(card);
  }, [direction, onOpenCard, window]);

  // Same tile as Overview's TRENDING CARDS: price + the window's badge, no condition or quantity.
  const renderItem = useCallback(({ index, item }: { index: number; item: GridSlot }) => {
    if (!item) {
      return <View style={cardTileGridStyles.spacer} />;
    }
    return (
      <CardTileGridCell column={index}>
        <InventoryCardTile
          artAspect="grid"
          bordered={false}
          cardNumber={item.number}
          footer={<TrendChangeBadge changePercent={item.changePercent} testID={`${testID}-tile-${item.cardId}-change`} />}
          imageUrl={item.imageUrl}
          isFavorite={false}
          kind="raw"
          name={item.name}
          onPress={() => openCard(item, index + 1)}
          priceLabel={formatCurrency(item.priceNow, 'USD')}
          quantity={0}
          setName={item.setName ?? ''}
          showFavorite={false}
          showQualityLine={false}
          showQuantity={false}
          testID={`${testID}-tile-${item.cardId}`}
          textPreset="collection"
        />
      </CardTileGridCell>
    );
  }, [openCard, testID]);

  const ready = status === 'ready' && cards.length > 0;
  const listEmpty = status === 'loading' ? (
    <View style={styles.skeletonGrid} testID={`${testID}-loading`}>
      {Array.from({ length: SKELETON_TILES }).map((_, index) => (
        <SkeletonBlock height={TILE_SKELETON_HEIGHT} key={index} radius={radii.xs} style={styles.skeletonCell} />
      ))}
    </View>
  ) : status === 'error' ? (
    <View style={styles.gutter}>
      <StateCard
        actionLabel="Try again"
        actionTestID={`${testID}-retry`}
        message="We couldn't load trending cards. Check your connection and try again."
        onActionPress={() => void refresh()}
        testID={`${testID}-error`}
        title="Trending isn't available right now"
      />
    </View>
  ) : (
    <View style={styles.gutter}>
      <StateCard
        message="Prices held steady. Try another range or game."
        testID={`${testID}-empty`}
        title={`No big moves ${trendingWindowPhrase(window)}`}
        variant="muted"
      />
    </View>
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.safeArea, { backgroundColor: theme.colors.gray0 }]} testID={testID}>
      <CenteredToolbar
        leading={<ChromeBackButton accessibilityLabel="Go back" iosGlyphs="iconoir" onPress={onBack} testID={`${testID}-back`} />}
        // The endpoint returns a capped list with no total: count what's shown.
        subtitle={status === 'ready' ? formatResultsCount(cards.length) : undefined}
        testID={`${testID}-header`}
        title="Trending cards"
        trailing={
          <View>
            <GlassNavBubble accessibilityLabel="Filters" onPress={() => setFiltersOpen(true)} size="medium" testID={`${testID}-filter`}>
              <FilterList
                color={theme.colors.gray900}
                height={glassNavBubbleGlyphSize}
                strokeWidth={glassNavBubbleGlyphStrokeWidth}
                width={glassNavBubbleGlyphSize}
              />
            </GlassNavBubble>
            <CountBadge count={filterCount} style={styles.filterBadge} testID={`${testID}-filter-badge`} />
          </View>
        }
      />
      <FlatList
        columnWrapperStyle={[cardTileGridStyles.row, styles.gridBand]}
        contentContainerStyle={[styles.list, { paddingBottom: bottomPadding }]}
        data={ready ? slots : []}
        keyExtractor={(item, index) => item?.cardId ?? `spacer-${index}`}
        ListEmptyComponent={listEmpty}
        // The grid's last-row gap, on the gray-50 band.
        ListFooterComponent={ready ? <View style={styles.gridFooter} /> : null}
        numColumns={2}
        refreshControl={
          <RefreshControl
            onRefresh={handleRefresh}
            refreshing={refreshing}
            testID={`${testID}-refresh`}
            tintColor={theme.colors.gray400}
          />
        }
        renderItem={renderItem}
        showsVerticalScrollIndicator={false}
        testID={`${testID}-list`}
      />
      <TrendingFilterSheet
        direction={direction}
        game={game}
        onClose={() => setFiltersOpen(false)}
        onDirectionChange={changeDirection}
        onGameChange={changeGame}
        onWindowChange={changeWindow}
        testID={`${testID}-filter-sheet`}
        updatedCaption={updated}
        visible={filtersOpen}
        window={window}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  filterBadge: {
    position: 'absolute',
    right: BADGE_OVERHANG,
    top: BADGE_OVERHANG,
  },
  gridBand: {
    backgroundColor: cardGrid.background,
  },
  gridFooter: {
    backgroundColor: cardGrid.background,
    height: cardGrid.gap,
  },
  gutter: {
    paddingHorizontal: layout.pageGutter,
  },
  // Figma: 16 from the toolbar to the grid.
  list: {
    flexGrow: 1,
    paddingTop: spacing.sm,
  },
  safeArea: {
    flex: 1,
  },
  skeletonCell: {
    flexBasis: '45%',
    flexGrow: 1,
  },
  skeletonGrid: {
    columnGap: cardGrid.gap,
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: layout.pageGutter,
    rowGap: cardGrid.gap,
  },
});
