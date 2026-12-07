import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import {
  DEFAULT_CARD_GAME,
  type CardGame,
  type CatalogSearchResult,
  type ForYouMode,
  type SpotlightEvent,
} from '@spotlight/api-client';
import {
  InventoryCardTile,
  SkeletonBlock,
  Text,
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
import { SearchRailTile } from '@/features/catalog/components/search-rail-tile';
import { SearchSectionHeader } from '@/features/catalog/components/search-section-header';
import { SearchSetCard } from '@/features/catalog/components/search-set-card';
import { useGameExpansions } from '@/features/catalog/hooks/use-game-expansions';
import { useSinglesRail } from '@/features/catalog/hooks/use-search-landing-previews';
import { singlesSourceSets } from '@/features/catalog/search-landing';
import { sortNewestFirst } from '@/features/catalog/set-progress';
import { EventListCard } from '@/features/events/components/event-list-card';
import { useEventSave } from '@/features/events/hooks/use-event-save';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { ForYouTile } from '@/features/for-you/components/for-you-tile';
import {
  trackForYouCardOpened,
  trackForYouViewAllTapped,
  trackForYouViewed,
} from '@/features/for-you/for-you-analytics';
import { DEFAULT_FOR_YOU_MODE, displayableForYouCards, forYouEmptyCopy } from '@/features/for-you/for-you-model';
import { useForYouCardActions } from '@/features/for-you/use-for-you-card-actions';
import { useForYouCards } from '@/features/for-you/use-for-you-cards';
import { OverviewCollectionCard } from '@/features/home/components/overview-collection-card';
import { useOverviewSealed } from '@/features/home/hooks/use-overview-sealed';
import { useMasterSetProgress } from '@/features/portfolio/hooks/use-master-set-progress';
import type { MasterSetRow } from '@/features/portfolio/master-set';
import { profileHref } from '@/lib/home-tab';
import { OVERVIEW_TILE_COUNT, hotCardQuality, sealedCountLabel, upcomingShows } from '@/features/home/overview-model';
import { trackTrendingCardOpened, trackTrendingViewAllTapped } from '@/features/market/trending-analytics';
import { displayableTrendingCards } from '@/features/market/trending-model';
import { useTrendingCards } from '@/features/market/use-trending-cards';
import { useHotCards } from '@/features/meta-feed/hooks/use-meta-feed';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';
import { useAppServices } from '@/providers/app-providers';

/** Figma 6977:8003: the rail's show card is 316 wide. */
const EVENT_CARD_WIDTH = 316;
/** Grid tile height for the loading placeholders (art + three lines + price). */
const TILE_SKELETON_HEIGHT = 240;
const SEALED_SKELETON_HEIGHT = 220;
// Closest-to-finished sets shown on Home; VIEW ALL opens MASTER SET.
const FINISH_SETS_COUNT = 3;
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
  /** FOR YOU VIEW ALL. Default: the For You screen. */
  onViewAllForYou?: () => void;
  /** SEALED VIEW ALL. Default: the Search screen. */
  onViewAllSealed?: () => void;
  /** FINISH YOUR SETS VIEW ALL. Default: Profile → MASTER SET. */
  onViewAllMasterSets?: () => void;
  /** UPCOMING SHOWS VIEW ALL. Default: `/events` (redirects to Home → Events). */
  onViewAllShows?: () => void;
};

/**
 * Home → OVERVIEW (Figma 7104:36581): the selected collection's card on a
 * gray-50 band, then FOR YOU (signed in with a collection; otherwise TRENDING
 * CARDS), SEALED (with the all-games total) and UPCOMING SHOWS. The Home container owns the header, search pill and tabs.
 */
export function OverviewPage({
  testID = 'home-overview',
  onOpenCollection,
  onViewAllCards,
  onViewAllForYou,
  onViewAllSealed,
  onViewAllMasterSets,
  onViewAllShows,
}: OverviewPageProps) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const { spotlightRepository } = useAppServices();
  // Full tab-bar padding, as Home → Events uses: the trimmed version hid the last row.
  const bottomPadding = usePageBottomPadding();
  const [scrollLocked, setScrollLocked] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const collectionRefreshRef = useRef<(() => Promise<void>) | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  useScrollToTopOnTabReselect(scrollRef);

  // FOR YOU replaces TRENDING CARDS once the ALL list comes back non-empty;
  // guests, empty collections, the flag off and errors keep TRENDING CARDS.
  const forYouMode: ForYouMode = DEFAULT_FOR_YOU_MODE;
  const [forYouEligible, setForYouEligible] = useState<boolean | null>(null);
  const forYou = useForYouCards(forYouMode, OVERVIEW_TILE_COUNT);
  const forYouCards = displayableForYouCards(forYou.data?.items).slice(0, OVERVIEW_TILE_COUNT);
  useEffect(() => {
    if (forYouEligible === null && forYouMode === 'all') {
      if (forYou.data) {
        setForYouEligible(forYouCards.length > 0);
      } else if (forYou.status === 'error') {
        setForYouEligible(false);
      }
    }
  }, [forYou.data, forYou.status, forYouCards.length, forYouEligible, forYouMode]);
  const viewedRef = useRef(false);
  useEffect(() => {
    if (forYouEligible && !viewedRef.current && forYou.data) {
      viewedRef.current = true;
      trackForYouViewed('home', forYouMode, forYouCards.length);
    }
  }, [forYou.data, forYouCards.length, forYouEligible, forYouMode]);
  const forYouActions = useForYouCardActions({
    surface: 'home',
    mode: forYouMode,
    onDismissed: forYou.removeCard,
    testID: `${testID}-for-you`,
  });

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

  const sealed = useOverviewSealed();
  // FINISH YOUR SETS replaces SEALED once you own cards from an unfinished set;
  // no sets, an error or a guest keep SEALED.
  const masterSets = useMasterSetProgress(true);
  const finishSets = useMemo(
    () => (masterSets.rows ?? [])
      .filter((row) => row.completion != null && row.completion.fraction < 1)
      .slice(0, FINISH_SETS_COUNT),
    [masterSets.rows],
  );
  const finishSetsPending = masterSets.rows === null && masterSets.status !== 'error';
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
  const viewAllForYou = () => {
    trackForYouViewAllTapped();
    if (onViewAllForYou) {
      onViewAllForYou();
    } else {
      router.push('/for-you' as never);
    }
  };
  const viewAllSealed = onViewAllSealed ?? (() => router.push('/search' as never));
  const viewAllShows = onViewAllShows ?? (() => router.push('/events' as never));
  const viewAllMasterSets = onViewAllMasterSets ?? (() => router.navigate(profileHref('masterset') as never));
  const openSet = useCallback((row: MasterSetRow) => {
    router.push({
      pathname: '/catalog/expansion/[expansionId]',
      params: { expansionId: row.expansion.id, game: row.game, name: row.expansion.name },
    });
  }, [router]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([
      collectionRefreshRef.current?.(),
      forYou.refresh(),
      trendingRead.refresh(),
      hot.refresh(),
      refreshEvents(),
    ]);
    masterSets.reload();
    setRefreshing(false);
  }, [forYou, hot, masterSets, refreshEvents, trendingRead]);

  const renderCardGrid = <T,>(items: readonly T[], key: (item: T) => string, tile: (item: T) => ReactNode) => (
    <CardTileGrid items={items} keyExtractor={key} renderTile={(item) => tile(item)} />
  );

  const renderTrending = () => {
    if (showTrendingCards) {
      // Figma 7104:36581: price only, no trend % badge (owner 2026-12-06).
      return renderCardGrid(trendingCards, (card) => card.cardId, (card) => (
        <InventoryCardTile
          artAspect="grid"
          bordered={false}
          cardNumber={card.number}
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
          priceLabel={formatCurrency(card.priceNow, 'USD')}
          quantity={0}
          setName={card.setName ?? ''}
          showFavorite={false}
          showQualityLine={false}
          showQuantity={false}
          testID={`${testID}-trend-${card.cardId}`}
          textPreset="collection"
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
            quantity={0}
            setName={card.setName ?? ''}
            showFavorite={false}
            showQuantity={false}
            testID={`${testID}-hot-${card.cardId}`}
            textPreset="collection"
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
          quantity={0}
          setName={card.setName ?? ''}
          showFavorite={false}
          showQuantity={false}
          testID={`${testID}-card-${card.cardId}`}
          textPreset="collection"
        />
      ));
    }
    return null;
  };

  const trending = renderTrending();

  const skeletonGrid = (loadingTestID: string) => (
    <View style={[styles.skeletonGrid, styles.gutter]} testID={loadingTestID}>
      {[0, 1, 2, 3].map((key) => (
        <SkeletonBlock height={TILE_SKELETON_HEIGHT} key={key} radius={radii.xs} style={styles.skeletonCell} />
      ))}
    </View>
  );

  const renderForYouBody = () => {
    if (forYouCards.length > 0) {
      return renderCardGrid(forYouCards, (card) => card.cardId, (card) => (
        <ForYouTile
          card={card}
          onLongPress={() => forYouActions.openMenu(card, card.rank)}
          onPress={() => {
            trackForYouCardOpened('home', forYouMode, card.rank);
            openCardId(card.cardId, card.imageUrl);
          }}
          testID={`${testID}-for-you-${card.cardId}`}
        />
      ));
    }
    if (forYou.status === 'loading') {
      return skeletonGrid(`${testID}-for-you-loading`);
    }
    return (
      <Text style={[theme.typography.caption, styles.gutter, { color: theme.colors.gray500 }]} testID={`${testID}-for-you-empty`}>
        {forYouEmptyCopy(forYouMode)}
      </Text>
    );
  };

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
          {forYouEligible === null ? (
            // Deciding FOR YOU vs TRENDING: tiles only, no title to swap.
            <View style={styles.section}>{skeletonGrid(`${testID}-cards-pending`)}</View>
          ) : forYouEligible ? (
            <View style={styles.section} testID={`${testID}-for-you`}>
              <View style={styles.gutter}>
                <SearchSectionHeader
                  onViewAll={viewAllForYou}
                  testID={`${testID}-for-you-header`}
                  title="CARDS FOR YOU"
                  variant="home"
                />
              </View>
              {renderForYouBody()}
            </View>
          ) : trending || cardsLoading ? (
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

          {finishSets.length > 0 ? (
            <View style={[styles.section, styles.gutter]} testID={`${testID}-finish-sets`}>
              <SearchSectionHeader
                onViewAll={viewAllMasterSets}
                testID={`${testID}-finish-sets-header`}
                title="FINISH YOUR SETS"
                variant="home"
              />
              <View style={styles.setList}>
                {finishSets.map((row) => (
                  <SearchSetCard
                    completion={row.completion}
                    key={row.key}
                    logoUrl={row.expansion.imageUrl}
                    name={row.expansion.name}
                    onPress={() => openSet(row)}
                    releaseDate={row.expansion.releaseDate}
                    setValue={row.expansion.setValue ?? null}
                    testID={`${testID}-finish-sets-${row.key}`}
                  />
                ))}
              </View>
            </View>
          ) : finishSetsPending ? null : sealed.results.length > 0 || sealed.isLoading ? (
            <View style={[styles.section, styles.gutter]} testID={`${testID}-sealed`}>
              <SearchSectionHeader
                countLabel={sealedCountLabel(sealed.total)}
                onViewAll={viewAllSealed}
                testID={`${testID}-sealed-header`}
                title="SEALED"
                variant="home"
              />
              <View style={styles.sealedGrid}>
                {sealed.results.length > 0
                  ? sealed.results.map((result) => (
                      <View key={result.id} style={styles.sealedCell} testID={`${testID}-sealed-tile-${result.id}`}>
                        <SearchRailTile
                          onPress={() => openResult(result)}
                          placement="grid"
                          result={result}
                          testID={`${testID}-sealed-tile-smoke-${result.cardId}`}
                        />
                      </View>
                    ))
                  : [0, 1, 2, 3].map((key) => (
                      <SkeletonBlock
                        height={SEALED_SKELETON_HEIGHT}
                        key={key}
                        radius={radii.sm}
                        style={styles.sealedCell}
                        testID={key === 0 ? `${testID}-sealed-loading` : undefined}
                      />
                    ))}
              </View>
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
      {forYouActions.overlay}
    </View>
  );
}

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
  // Figma 7104:36581: 16 under the band, 24 between sections.
  sections: {
    gap: spacing.lg,
    paddingTop: layout.sectionGap,
  },
  setList: {
    gap: spacing.xxs,
  },
  sealedCell: {
    flexBasis: '45%',
    flexGrow: 1,
  },
  sealedGrid: {
    columnGap: spacing.xxs,
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: spacing.xxs,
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
