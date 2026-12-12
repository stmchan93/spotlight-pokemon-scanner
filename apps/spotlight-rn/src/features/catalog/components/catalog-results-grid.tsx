import type { ReactElement } from 'react';
import {
  ActivityIndicator,
  FlatList,
  type FlatListProps,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import {
  DEFAULT_CARD_GAME,
  gameDisplayName,
  type CardGame,
  type CatalogSearchResult,
} from '@spotlight/api-client';
import { InventoryCardTile, cardGrid, colors, layout } from '@spotlight/design-system';

import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';

/**
 * The two-up grid of card results, shared by every catalog search surface.
 *
 * Collectr-style chunked rows of two shared tiles (the repo's grid convention —
 * see wishlist-screen.tsx), NOT `FlatList` `numColumns`.
 */

const GRID_COLUMNS = 2;

export function chunkResultRows(entries: CatalogSearchResult[]): CatalogSearchResult[][] {
  const rows: CatalogSearchResult[][] = [];
  for (let index = 0; index < entries.length; index += GRID_COLUMNS) {
    rows.push(entries.slice(index, index + GRID_COLUMNS));
  }
  return rows;
}

/**
 * Whether these results need a per-tile game tag.
 *
 * A TYPED QUERY ON THE TOP-LEVEL SEARCH SPANS EVERY GAME, so mixed results are
 * the normal case there and a tile saying only "Ace" has to say which game it
 * came from. Tagging every tile when they all share one game would just repeat
 * one word down the page — which is also why a search scoped to a single game
 * never shows the tag.
 */
export function resultsSpanMultipleGames(results: CatalogSearchResult[]): boolean {
  const games = new Set<CardGame>();
  for (const result of results) {
    games.add(result.game ?? DEFAULT_CARD_GAME);
    if (games.size > 1) {
      return true;
    }
  }
  return false;
}

/** One result tile — the grid's cell, and the sealed row's item on the search screen. */
/**
 * The price a result tile shows and what it is for. A filtered search's
 * `displayPrice` ("PSA 10" $1,450) wins; without one (older backends, no
 * match) the market price shows with no label. USD only, never another currency.
 */
export function resultTilePrice(result: CatalogSearchResult): { priceLabel: string | null; qualityLabel: string | null } {
  if (result.displayPrice) {
    return {
      priceLabel: formatCurrency(result.displayPrice.amountUsd, 'USD'),
      // Sealed has one price ("MARKET PRICE"); the label only means something for a card's condition / grade.
      qualityLabel: result.productKind === 'sealed' ? null : result.displayPrice.label,
    };
  }
  const isUsd = (result.currencyCode ?? 'USD') === 'USD';
  return {
    priceLabel: result.marketPrice != null && isUsd ? formatCurrency(result.marketPrice, 'USD') : null,
    qualityLabel: null,
  };
}

export function SearchResultTile({
  result,
  onPress,
  showGameTag = false,
  artAspect = 'card',
  variant = 'default',
  style = styles.gridCell,
  testIDPrefix = 'catalog-result',
}: {
  result: CatalogSearchResult;
  onPress: () => void;
  showGameTag?: boolean;
  artAspect?: 'square' | 'card';
  /** `cardGrid`: the flush white tile of the Collection-style card grid (Figma 6813:15575). */
  variant?: 'default' | 'cardGrid';
  style?: StyleProp<ViewStyle>;
  /** Wrapper is `${prefix}-${id}`, the tile `${prefix}-smoke-${cardId}`. */
  testIDPrefix?: string;
}) {
  const { priceLabel, qualityLabel } = resultTilePrice(result);
  const isCardGrid = variant === 'cardGrid';
  const isSealed = result.productKind === 'sealed';
  // Sealed has no number or condition: on the card grid it is name + price only.
  const bareSealed = isCardGrid && isSealed;
  return (
    <View style={style} testID={`${testIDPrefix}-${result.id}`}>
      <InventoryCardTile
        artAspect={isCardGrid && artAspect === 'card' ? 'grid' : artAspect}
        bordered={!isCardGrid}
        conditionLabel={qualityLabel}
        // Sealed product has no number; its type ("Elite Trainer Box") takes the slot.
        cardNumber={bareSealed ? null : isSealed ? result.sealedProductType ?? null : result.cardNumber}
        /*
          Game UNDER THE PRICE, inside the tile's caption — it used to render
          after the tile entirely, which put it past the tile's padding where it
          read as a label on the row rather than on the card.
        */
        footnote={showGameTag ? gameDisplayName(result.game) : null}
        imageUrl={result.smallImageUrl ?? result.imageUrl ?? null}
        isFavorite={false}
        kind="raw"
        name={result.name}
        onPress={onPress}
        priceLabel={priceLabel}
        quantity={result.ownedQuantity ?? 0}
        // Set name only — no per-row rarity tag; the chips above already say it.
        setName={bareSealed ? '' : result.subtitle?.trim() ? result.subtitle : result.setName}
        showFavorite={false}
        // What the price is for ("PSA 10", "NEAR MINT"), under the set line.
        showQualityLine={qualityLabel != null}
        textPreset={isCardGrid ? 'collection' : 'default'}
        // The tile's quantity readout IS the "Owned N" signal; hidden when 0.
        showQuantity={Boolean(result.ownedQuantity)}
        quantityIcon={isCardGrid ? 'leading' : 'trailing'}
        testID={`${testIDPrefix}-smoke-${result.cardId}`}
      />
    </View>
  );
}

export type CatalogResultsGridProps = {
  results: CatalogSearchResult[];
  onOpenResult: (result: CatalogSearchResult) => void;
  /** The tile mid-navigation; it ignores re-taps until the push settles. */
  openingResultId?: string | null;
  isLoadingMore?: boolean;
  onEndReached?: () => void;
  /**
   * Tag each tile with its game. Recomputed by the caller per results change so
   * a "load more" page that brings in a second game turns the tags on for the
   * whole list rather than only the new rows.
   */
  showGameTags?: boolean;
  /** Tile art shape: `square` for a sealed-only list. */
  artAspect?: 'square' | 'card';
  /**
   * `cardGrid`: Search's results (Figma 6813:15573) — white tiles flush to the
   * screen edges on a gray-50 grid with 4pt gaps, like Collection's card view.
   * The header and footer keep the page gutter.
   */
  variant?: 'default' | 'cardGrid';
  /** Scrolls with the rows, above the first one (the sealed row on search). */
  header?: ReactElement | null;
  /** Scrolls with the rows, below the last one (sealed on the Search landing). */
  footer?: ReactElement | null;
  /** Scroll wiring from the host screen (e.g. pull-down-to-dismiss). */
  scrollProps?: Pick<
    FlatListProps<CatalogSearchResult[]>,
    'onScroll' | 'onScrollEndDrag' | 'onMomentumScrollEnd' | 'scrollEventThrottle' | 'bounces' | 'overScrollMode'
  >;
  testID?: string;
};

export function CatalogResultsGrid({
  results,
  onOpenResult,
  openingResultId = null,
  isLoadingMore = false,
  onEndReached,
  showGameTags = false,
  artAspect = 'card',
  variant = 'default',
  header = null,
  footer = null,
  scrollProps,
  testID = 'catalog-results-list',
}: CatalogResultsGridProps) {
  const isCardGrid = variant === 'cardGrid';
  const rows = chunkResultRows(results);
  // The card grid's last row closes with its own 4pt band (`cardGridLastRow`).
  const bottomPadding = usePageBottomPadding({ trailingSpace: isCardGrid ? cardGrid.gap : 0 });
  return (
    <FlatList
      {...scrollProps}
      contentContainerStyle={[isCardGrid ? null : styles.listContent, { paddingBottom: bottomPadding }]}
      data={rows}
      key="results"
      keyExtractor={(row) => row[0].id}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={isCardGrid && header ? <View style={styles.cardGridHeader}>{header}</View> : header}
      ListFooterComponent={isLoadingMore || footer ? (
        <>
          {isLoadingMore ? (
            <View style={styles.loadMoreFooter} testID="catalog-load-more-spinner">
              <ActivityIndicator color={colors.gray400} />
            </View>
          ) : null}
          {footer}
        </>
      ) : null}
      onEndReached={onEndReached}
      onEndReachedThreshold={0.5}
      renderItem={({ item: row, index }) => (
        <View
          style={
            isCardGrid
              ? [
                  styles.cardGridRow,
                  // Without a header the first row sits right under the tabs (Figma 6813:13618).
                  index === 0 && !header ? styles.cardGridFirstRow : null,
                  index === rows.length - 1 ? styles.cardGridLastRow : null,
                ]
              : styles.gridRow
          }
        >
          {row.map((result, column) => (
            <SearchResultTile
              artAspect={artAspect}
              key={result.id}
              style={
                isCardGrid
                  ? [styles.gridCell, styles.cardGridCell, column === 0 ? styles.cardGridLeading : styles.cardGridTrailing]
                  : styles.gridCell
              }
              variant={variant}
              onPress={() => {
                if (openingResultId === result.id) {
                  return;
                }
                onOpenResult(result);
              }}
              result={result}
              showGameTag={showGameTags}
            />
          ))}
          {/* A lone tile keeps one column's width, not the full row. */}
          {row.length < GRID_COLUMNS ? <View style={styles.gridCell} /> : null}
        </View>
      )}
      showsVerticalScrollIndicator={false}
      style={styles.body}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
  },
  cardGridCell: {
    backgroundColor: cardGrid.tileFill,
    overflow: 'hidden',
  },
  cardGridHeader: {
    paddingBottom: 12,
    paddingHorizontal: layout.pageGutter,
  },
  cardGridFirstRow: {
    paddingTop: 0,
  },
  cardGridLastRow: {
    paddingBottom: cardGrid.gap,
  },
  // Tiles run flush to the screen edges, so only the corners facing the centre gap round.
  cardGridLeading: {
    borderBottomRightRadius: cardGrid.tileRadius,
    borderCurve: 'continuous',
    borderTopRightRadius: cardGrid.tileRadius,
  },
  cardGridRow: {
    alignItems: 'stretch',
    backgroundColor: cardGrid.background,
    flexDirection: 'row',
    gap: cardGrid.gap,
    paddingTop: cardGrid.gap,
  },
  cardGridTrailing: {
    borderBottomLeftRadius: cardGrid.tileRadius,
    borderCurve: 'continuous',
    borderTopLeftRadius: cardGrid.tileRadius,
  },
  gridCell: {
    flex: 1,
  },
  gridRow: {
    alignItems: 'stretch',
    flexDirection: 'row',
    gap: 12,
  },
  listContent: {
    gap: 12,
    paddingHorizontal: 16,
    // Matches the browse grid that shares this slot — differing top padding
    // would shift the row above as you type.
    paddingTop: 0,
  },
  loadMoreFooter: {
    alignItems: 'center',
    paddingVertical: 16,
  },
});
