import { useRouter } from 'expo-router';
import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import {
  DEFAULT_CARD_GAME,
  type CardGame,
  type CatalogSearchResult,
} from '@spotlight/api-client';
import {
  InventoryCardTile,
  SkeletonBlock,
  cardGrid,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { CardTileGrid } from '@/components/card-tile-grid';
import { useScrollToTopOnTabReselect } from '@/components/tab-pager/use-tab-reselect';
import { prefetchCardDetail } from '@/features/cards/card-detail-prefetch';
import { saveCardDetailPreviewFromCatalogResult } from '@/features/cards/card-detail-preview-session';
import { SearchSectionHeader } from '@/features/catalog/components/search-section-header';
import { useGameExpansions } from '@/features/catalog/hooks/use-game-expansions';
import { useSinglesRail } from '@/features/catalog/hooks/use-search-landing-previews';
import { singlesSourceSets } from '@/features/catalog/search-landing';
import { sortNewestFirst } from '@/features/catalog/set-progress';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import { OverviewCollectionCard } from '@/features/home/components/overview-collection-card';
import {
  OVERVIEW_TILE_COUNT,
  hotCardQuality,
  ownedQuantityByCard,
  todaysMoverPriceChange,
  todaysMovers,
} from '@/features/home/overview-model';
import { trackTrendingCardOpened, trackTrendingViewAllTapped } from '@/features/market/trending-analytics';
import { displayableTrendingCards, trendingPriceChange } from '@/features/market/trending-model';
import { useTrendingCards } from '@/features/market/use-trending-cards';
import { useHotCards } from '@/features/meta-feed/hooks/use-meta-feed';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';
import { getCardImageUrl } from '@/lib/card-images';
import { useAppServices } from '@/providers/app-providers';

/** Grid tile height for the loading placeholders (art + three lines + price). */
const TILE_SKELETON_HEIGHT = 240;
const OVERVIEW_TRENDING_QUERY = {
  direction: 'rising',
  window: '7d',
  game: DEFAULT_CARD_GAME,
  limit: OVERVIEW_TILE_COUNT,
} as const;

export type OverviewPageProps = {
  testID?: string;
  /** ↗ on the collection card. Default: the collection route. */
  onOpenCollection?: () => void;
  /** TRENDING VIEW ALL. Default: the Trending screen. */
  onViewAllCards?: () => void;
};

/**
 * Home → OVERVIEW (Figma 7251:4321): the selected collection's card on a
 * gray-50 band, then TODAY'S MOVERS (the owned cards behind the balance's daily
 * move) and TRENDING CARDS. UPCOMING SHOWS was dropped for the movers (owner,
 * 2026-12-16); shows live on Home → Events. The Home container owns the header,
 * search pill and tabs.
 */
// Memo: Home re-renders on focus/badge updates; its props are stable callbacks.
export const OverviewPage = memo(function OverviewPage({
  testID = 'home-overview',
  onOpenCollection,
  onViewAllCards,
}: OverviewPageProps) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const { spotlightRepository, inventoryEntriesCache, portfolioDashboardCache } = useAppServices();
  const { isGuest } = useGuestGate();
  // Full tab-bar padding, as Home → Events uses: the trimmed version hid the last row.
  const bottomPadding = usePageBottomPadding();
  const [scrollLocked, setScrollLocked] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const collectionRefreshRef = useRef<(() => Promise<void>) | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  useScrollToTopOnTabReselect(scrollRef);

  // This week's top risers; empty or failed falls back to hot cards, then singles.
  const trendingRead = useTrendingCards(OVERVIEW_TRENDING_QUERY);
  const trendingCards = displayableTrendingCards(trendingRead.data?.items).slice(0, OVERVIEW_TILE_COUNT);
  const showTrendingCards = trendingCards.length > 0;
  const trendingFallback = trendingRead.status !== 'loading' && !showTrendingCards;

  const hot = useHotCards(undefined, { enabled: trendingFallback });
  const hotCards = trendingFallback ? (hot.data?.items ?? []).slice(0, OVERVIEW_TILE_COUNT) : [];
  // No trending data yet: the newest set's priciest cards, as Search's landing does.
  // `data` null after a read = the server switched hot cards off.
  const needsFallback = trendingFallback
    && (hot.data != null || !hot.loading)
    && hotCards.length < OVERVIEW_TILE_COUNT;
  const { byGame, games, isLoading: setsLoading } = useGameExpansions(needsFallback);
  const { landingSets, gameBySet } = useMemo(() => {
    const map: Record<string, CardGame> = {};
    games.forEach((game) => (byGame[game] ?? []).forEach((set) => {
      map[set.id] = game;
    }));
    return { landingSets: sortNewestFirst(games.flatMap((game) => byGame[game] ?? [])), gameBySet: map };
  }, [byGame, games]);
  const singles = useSinglesRail(
    games[0] ?? DEFAULT_CARD_GAME,
    needsFallback ? singlesSourceSets(landingSets) : [],
    gameBySet,
  );
  const fallbackCards = singles.results.slice(0, OVERVIEW_TILE_COUNT);
  const showHotCards = hotCards.length >= OVERVIEW_TILE_COUNT || (hotCards.length > 0 && fallbackCards.length === 0);
  const cardsLoading = trendingRead.status === 'loading'
    || (trendingFallback && hot.data == null && hot.loading)
    || (needsFallback && !showHotCards && fallbackCards.length === 0 && (setsLoading || singles.isLoading));

  // "· QTY n" on the condition line = copies owned in the selected collection,
  // from the inventory cache the collection card and PDP already read; hidden
  // at 0 and for guests (Figma 7257:4537: only when we really have it).
  const ownedByCard = useMemo(
    () => (isGuest ? new Map<string, number>() : ownedQuantityByCard(inventoryEntriesCache ?? portfolioDashboardCache?.inventoryItems)),
    [inventoryEntriesCache, isGuest, portfolioDashboardCache],
  );
  const ownedProps = (cardId: string) => {
    const owned = ownedByCard.get(cardId) ?? 0;
    return { quantity: owned, quantityPlacement: 'qualityLine' as const, showQuantity: owned > 0 };
  };
  // What moved the balance today: owned cards ranked by dollar impact
  // (per-copy day change × copies), from the same inventory read as QTY above.
  const movers = useMemo(
    () => (isGuest ? [] : todaysMovers(inventoryEntriesCache ?? portfolioDashboardCache?.inventoryItems)),
    [inventoryEntriesCache, isGuest, portfolioDashboardCache],
  );

  const openCardId = useCallback(
    (cardId: string, imageUrl: string | null) => {
      prefetchCardDetail(spotlightRepository, cardId, undefined, imageUrl);
      router.push({ pathname: '/cards/[cardId]', params: { cardId } });
    },
    [router, spotlightRepository],
  );
  const openResult = useCallback(
    (result: CatalogSearchResult) => {
      prefetchCardDetail(spotlightRepository, result.cardId, undefined, result.imageUrl);
      router.push({
        pathname: '/cards/[cardId]',
        params: { cardId: result.cardId, previewId: saveCardDetailPreviewFromCatalogResult(result) },
      });
    },
    [router, spotlightRepository],
  );
  // TODO(new-tab-layout): point these at Profile → Collection and Search RESULTS once those routes exist.
  const openCollection = onOpenCollection ?? (() => router.push('/portfolio' as never));
  const viewAllCards = () => {
    trackTrendingViewAllTapped();
    if (onViewAllCards) {
      onViewAllCards();
    } else {
      router.push('/trending' as never);
    }
  };

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([
      collectionRefreshRef.current?.(),
      trendingRead.refresh(),
      hot.refresh(),
    ]);
    setRefreshing(false);
  }, [hot, trendingRead]);

  const renderCardGrid = <T,>(items: readonly T[], key: (item: T) => string, tile: (item: T) => ReactNode) => (
    <CardTileGrid items={items} keyExtractor={key} renderTile={(item) => tile(item)} />
  );

  const renderTrending = () => {
    if (showTrendingCards) {
      // Figma 7257:4530: the 7-day move under the price ("▲ $18.40 (12%) SINCE
      // DEC 26’"). Trending prices are raw NM market prices, so an owned card's
      // line reads "NEAR MINT · QTY 1"; a card we don't own shows no line.
      return renderCardGrid(trendingCards, (card) => card.cardId, (card) => (
        <InventoryCardTile
          artAspect="grid"
          bordered={false}
          cardNumber={card.number}
          conditionLabel="Near Mint"
          imageUrl={card.imageUrl}
          isFavorite={false}
          kind="raw"
          name={card.name}
          onPress={() => {
            trackTrendingCardOpened({
              cardId: card.cardId,
              rank: trendingCards.indexOf(card) + 1,
              direction: OVERVIEW_TRENDING_QUERY.direction,
              window: OVERVIEW_TRENDING_QUERY.window,
            });
            openCardId(card.cardId, card.imageUrl);
          }}
          // Just the 7-day move: no date on trending tiles (owner, 2026-12-08).
          priceChange={trendingPriceChange(card)}
          priceLabel={formatCurrency(card.priceNow, 'USD')}
          setName={card.setName ?? ''}
          showFavorite={false}
          {...ownedProps(card.cardId)}
          showQualityLine={ownedByCard.has(card.cardId)}
          testID={`${testID}-trend-${card.cardId}`}
          textPreset="home"
        />
      ));
    }
    if (showHotCards) {
      return renderCardGrid(hotCards, (card) => card.cardId, (card) => {
        const quality = hotCardQuality(card);
        return (
          <InventoryCardTile
            artAspect="grid"
            bordered={false}
            cardNumber={card.number}
            conditionLabel={quality.conditionLabel}
            gradeLabel={quality.gradeLabel}
            graderLabel={quality.graderLabel}
            imageUrl={card.imageUrl}
            isFavorite={false}
            kind={quality.kind}
            name={card.name}
            onPress={() => openCardId(card.cardId, card.imageUrl)}
            // USD only: never render another currency.
            priceLabel={card.priceNow != null && card.currencyCode === 'USD' ? formatCurrency(card.priceNow, 'USD') : null}
            setName={card.setName ?? ''}
            showFavorite={false}
            {...ownedProps(card.cardId)}
            testID={`${testID}-hot-${card.cardId}`}
            textPreset="home"
          />
        );
      });
    }
    if (fallbackCards.length > 0) {
      return renderCardGrid(fallbackCards, (card) => card.id, (card) => (
        <InventoryCardTile
          artAspect="grid"
          bordered={false}
          cardNumber={card.cardNumber}
          // The fallback's price is the card's raw market (NM) price.
          conditionLabel={card.marketPrice != null ? 'Near Mint' : null}
          imageUrl={card.smallImageUrl ?? card.imageUrl ?? null}
          isFavorite={false}
          kind="raw"
          name={card.name}
          onPress={() => openResult(card)}
          priceLabel={card.marketPrice != null && (card.currencyCode ?? 'USD') === 'USD' ? formatCurrency(card.marketPrice, 'USD') : null}
          setName={card.setName ?? ''}
          showFavorite={false}
          {...ownedProps(card.cardId)}
          testID={`${testID}-card-${card.cardId}`}
          textPreset="home"
        />
      ));
    }
    return null;
  };

  const trending = renderTrending();

  const skeletonGrid = (loadingTestID: string) => (
    <View style={[styles.skeletonGrid, styles.gutter]} testID={loadingTestID}>
      {Array.from({ length: OVERVIEW_TILE_COUNT }, (_, key) => (
        <SkeletonBlock height={TILE_SKELETON_HEIGHT} key={key} radius={radii.xs} style={styles.skeletonCell} />
      ))}
    </View>
  );

  return (
    <View style={styles.root}>
      <ScrollView
        ref={scrollRef}
        // The Home header sits above this page and owns the safe area.
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={[styles.content, { paddingBottom: bottomPadding }]}
        refreshControl={
          <RefreshControl
            onRefresh={handleRefresh}
            refreshing={refreshing}
            testID={`${testID}-refresh`}
            tintColor={theme.colors.gray400}
          />
        }
        scrollEnabled={!scrollLocked}
        showsVerticalScrollIndicator={false}
        style={{ backgroundColor: theme.colors.gray0 }}
        testID={`${testID}-scroll`}
      >
        <OverviewCollectionCard
          onOpenCollection={openCollection}
          onScan={() => router.push('/scan' as never)}
          onScrubLockChange={setScrollLocked}
          refreshRef={collectionRefreshRef}
          testID={`${testID}-collection`}
        />

        <View style={styles.sections}>
          {/* Nothing moved (or no yesterday snapshot yet): the section hides. */}
          {movers.length > 0 ? (
            <View style={styles.section} testID={`${testID}-movers`}>
              <View style={styles.gutter}>
                <SearchSectionHeader
                  onViewAll={openCollection}
                  testID={`${testID}-movers-header`}
                  title="TODAY'S MOVERS"
                  variant="home"
                />
              </View>
              {renderCardGrid(movers, (mover) => mover.entry.id, (mover) => {
                const { entry } = mover;
                const tileKind = entry.kind === 'graded' ? 'slab' : 'raw';
                return (
                  <InventoryCardTile
                    artAspect="grid"
                    bordered={false}
                    cardNumber={entry.cardNumber ?? null}
                    conditionLabel={tileKind === 'raw' ? entry.conditionLabel ?? null : null}
                    gradeLabel={tileKind === 'slab' ? entry.slabContext?.grade ?? null : null}
                    graderLabel={tileKind === 'slab' ? entry.slabContext?.grader ?? null : null}
                    imageUrl={getCardImageUrl(entry, 'small')}
                    isFavorite={false}
                    kind={tileKind}
                    name={entry.name}
                    onPress={() => openCardId(entry.cardId, getCardImageUrl(entry, 'small'))}
                    // The holding's dollar impact on the balance (change × QTY).
                    priceChange={todaysMoverPriceChange(mover)}
                    priceLabel={formatCurrency(entry.marketPrice, 'USD')}
                    quantity={entry.quantity}
                    quantityPlacement="qualityLine"
                    setName={entry.setName ?? ''}
                    showFavorite={false}
                    showQuantity
                    testID={`${testID}-mover-${entry.id}`}
                    textPreset="home"
                  />
                );
              })}
            </View>
          ) : null}

          {trending || cardsLoading ? (
            <View style={styles.section} testID={`${testID}-trending`}>
              <View style={styles.gutter}>
                <SearchSectionHeader
                  onViewAll={viewAllCards}
                  testID={`${testID}-trending-header`}
                  title="TRENDING CARDS"
                  variant="home"
                />
              </View>
              {trending ?? skeletonGrid(`${testID}-trending-loading`)}
            </View>
          ) : null}

        </View>
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
  },
  root: {
    flex: 1,
  },
  gutter: {
    paddingHorizontal: layout.pageGutter,
  },
  // Header 8 over its content.
  section: {
    gap: spacing.xxs,
  },
  // Figma 7251:4321: 16 under the band, 24 between sections.
  sections: {
    gap: spacing.lg,
    paddingTop: layout.sectionGap,
  },
  skeletonCell: {
    flexBasis: '45%',
    flexGrow: 1,
  },
  skeletonGrid: {
    columnGap: cardGrid.gap,
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: cardGrid.gap,
  },
});
