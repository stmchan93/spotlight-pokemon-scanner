import { useRouter } from 'expo-router';
import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import {
  DEFAULT_CARD_GAME,
  type CardGame,
  type CatalogSearchResult,
  type SpotlightEvent,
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
import { EventListCard } from '@/features/events/components/event-list-card';
import { useEventSave } from '@/features/events/hooks/use-event-save';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import { OverviewCollectionCard } from '@/features/home/components/overview-collection-card';
import { OVERVIEW_TILE_COUNT, hotCardQuality, ownedQuantityByCard, upcomingShows } from '@/features/home/overview-model';
import { trackTrendingCardOpened, trackTrendingViewAllTapped } from '@/features/market/trending-analytics';
import { displayableTrendingCards, trendingPriceChange, trendingSinceLabel } from '@/features/market/trending-model';
import { useTrendingCards } from '@/features/market/use-trending-cards';
import { useHotCards } from '@/features/meta-feed/hooks/use-meta-feed';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';
import { useAppServices } from '@/providers/app-providers';

/** Figma 6977:8003: the rail's show card is 316 wide. */
const EVENT_CARD_WIDTH = 316;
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
  /** UPCOMING SHOWS VIEW ALL. Default: `/events` (redirects to Home → Events). */
  onViewAllShows?: () => void;
};

/**
 * Home → OVERVIEW (Figma 7251:4321): the selected collection's card on a
 * gray-50 band, then TRENDING CARDS and UPCOMING SHOWS, nothing else (owner:
 * follow Figma exactly). The Home container owns the header, search pill and tabs.
 */
// Memo: Home re-renders on focus/badge updates; its props are stable callbacks.
export const OverviewPage = memo(function OverviewPage({
  testID = 'home-overview',
  onOpenCollection,
  onViewAllCards,
  onViewAllShows,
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
  // "SINCE DEC 26’" after each tile's move: the 7-day window's start date.
  const trendingSince = trendingSinceLabel(
    trendingRead.data?.computedAt,
    trendingRead.data?.window ?? OVERVIEW_TRENDING_QUERY.window,
  );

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
  const { events, refresh: refreshEvents } = useSpotlightEvents();
  const shows = useMemo(() => upcomingShows(events), [events]);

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
  const { isSaved: isEventSaved, toggleSave: toggleEventSave } = useEventSave();
  const openEvent = useCallback(
    (event: SpotlightEvent) => router.push({ pathname: '/events/[eventId]', params: { eventId: event.id } } as never),
    [router],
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
  const viewAllShows = onViewAllShows ?? (() => router.push('/events' as never));

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([
      collectionRefreshRef.current?.(),
      trendingRead.refresh(),
      hot.refresh(),
      refreshEvents(),
    ]);
    setRefreshing(false);
  }, [hot, refreshEvents, trendingRead]);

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
          priceChange={trendingPriceChange(card, trendingSince)}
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

          {/* No upcoming shows: the section hides. */}
          {shows.length > 0 ? (
            <View style={styles.section} testID={`${testID}-shows`}>
              <View style={styles.gutter}>
                <SearchSectionHeader
                  onViewAll={viewAllShows}
                  testID={`${testID}-shows-header`}
                  title="UPCOMING SHOWS"
                  variant="home"
                />
              </View>
              <ScrollView
                contentContainerStyle={styles.eventRail}
                horizontal
                showsHorizontalScrollIndicator={false}
                testID={`${testID}-shows-rail`}
              >
                {shows.map((event) => (
                  <View key={event.id} style={{ width: EVENT_CARD_WIDTH }}>
                    <EventListCard
                      event={event}
                      onPress={() => openEvent(event)}
                      onToggleSave={() => toggleEventSave(event.id, 'rail')}
                      saved={isEventSaved(event.id)}
                      variant="homeRail"
                    />
                  </View>
                ))}
              </ScrollView>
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
  eventRail: {
    gap: spacing.xs,
    paddingHorizontal: layout.pageGutter,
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
