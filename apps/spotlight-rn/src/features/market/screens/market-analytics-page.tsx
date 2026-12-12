import { useCallback, useEffect, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import { Keyboard, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { Xmark } from 'iconoir-react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Reanimated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  CARD_GAMES,
  DEFAULT_CARD_GAME,
  gameDisplayName,
  type CardGame,
  type MarketCardTile,
  type MarketSetMove,
  type MarketSetSearchHit,
  type MarketWindow,
} from '@spotlight/api-client';
import { SearchField, spacing, StateCard, useSpotlightTheme } from '@spotlight/design-system';

import {
  AnimatedScrollView,
  PageSwipeGuard,
  type CollapsiblePageProps,
  type CollapsibleScrollTarget,
} from '@/components/page-tab-pager';
import { useInPageBack } from '@/components/tab-pager/in-page-back';
import type { AssistantPageExtra } from '@/features/assistant/page-context/assistant-page-context';
import { InsightsGameSheet } from '@/features/insights/components/insights-game-sheet';
import {
  GamePickerButton,
  MarketAnalyticsSkeleton,
  MarketSectionTitle,
  WINDOW_OPTIONS,
  SectionBand,
  SetMoversSection,
  WindowToggle,
} from '@/features/market/components/market-analytics-sections';
import { MarketSearchResults } from '@/features/market/components/market-search-results';
import { SetPerformanceView, type ZoomedSet } from '@/features/market/components/set-performance-view';
import { useMarketSearch } from '@/features/market/use-market-search';
import { UpcomingSetCard } from '@/features/market/screens/market-watch-page';
import { useMarketAnalytics } from '@/features/market/use-market-analytics';
import { useCalendar } from '@/features/meta-feed/hooks/use-meta-feed';
import { useMetaFeedNavigation } from '@/features/meta-feed/hooks/use-meta-feed-navigation';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { keyboardClearance } from '@/lib/keyboard-insets';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';

const CLEAR_ICON_SIZE = 16;

/** The window the empty state points to when a shorter or longer one is thin. */
const FALLBACK_WINDOW: MarketWindow = '30d';

type MarketAnalyticsPageProps = {
  page: CollapsiblePageProps;
  scrollRef?: RefObject<CollapsibleScrollTarget | null>;
  /**
   * Written with what the tab shows (game, window, zoomed set) so the host
   * screen can hand it to the floating Ekalight bubble while this tab is active.
   */
  assistantContextRef?: MutableRefObject<AssistantPageExtra | null>;
  initialGame?: CardGame;
  /** Dev screens: open on a query or a zoomed set. */
  initialQuery?: string;
  initialZoomedSet?: ZoomedSet | null;
  /** Told while a set is zoomed, so the host's inner pager stands down (the zoom owns right swipes). */
  onZoomedChange?: (zoomed: boolean) => void;
  testID?: string;
};

/**
 * Home → MARKET ANALYTICS: a search bar, then game + window, Upcoming sets and
 * the game's sets rising / falling. A query swaps the overview for results
 * ranked by movement (window toggle under the bar); a set zooms
 * into its performance in place (back returns to where you were).
 */
export function MarketAnalyticsPage({
  page,
  scrollRef,
  assistantContextRef,
  initialGame = DEFAULT_CARD_GAME,
  initialQuery = '',
  initialZoomedSet = null,
  onZoomedChange,
  testID = 'market-analytics-page',
}: MarketAnalyticsPageProps) {
  const theme = useSpotlightTheme();
  const bottomPadding = usePageBottomPadding({ automaticInset: true });
  const router = useRouter();
  const navigation = useMetaFeedNavigation();
  const [game, setGame] = useState<CardGame>(initialGame);
  const [window, setWindow] = useState<MarketWindow>('30d');
  const [gameSheetOpen, setGameSheetOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState(initialQuery);
  const [zoomed, setZoomed] = useState<ZoomedSet | null>(initialZoomedSet);
  const [zoomWindow, setZoomWindow] = useState<MarketWindow>('30d');
  const [openingCardId, setOpeningCardId] = useState<string | null>(null);
  // The set chart's scrub holds the page still, as on Collection.
  const [isChartScrubbing, setIsChartScrubbing] = useState(false);
  // iOS: the chart's active pan already keeps the page from scrolling, and flipping
  // `scrollEnabled` mid-touch makes UIKit re-clamp the content offset, so the page jumped
  // under a held finger. Android has no such side effect and keeps the explicit lock.
  const lockPageScroll = Platform.OS !== 'ios' && isChartScrubbing;
  const search = useMarketSearch(query, game, window);
  const keyboardReserve = useAndroidKeyboardReserve();

  // A zoomed set is a drill-down: a right swipe (or Android back) returns to
  // the overview / results instead of paging to WATCHLIST.
  const isZoomed = zoomed != null;
  const zoomBack = useInPageBack(isZoomed, () => setZoomed(null));
  useEffect(() => {
    onZoomedChange?.(isZoomed);
  }, [isZoomed, onZoomedChange]);
  useEffect(() => () => onZoomedChange?.(false), [onZoomedChange]);

  // Double-tap guard for the card push; cleared when the tab regains focus.
  useFocusEffect(
    useCallback(() => {
      setOpeningCardId(null);
    }, []),
  );

  const analytics = useMarketAnalytics(game, window);
  const calendar = useCalendar({ game });
  const { refresh: refreshCalendar } = calendar;
  const data = analytics.data;

  useEffect(() => {
    if (!assistantContextRef) {
      return;
    }
    const windowLabel = WINDOW_OPTIONS.find((item) => item.value === window)?.label ?? window;
    assistantContextRef.current = {
      kind: 'insights',
      label: `Market analytics · ${gameDisplayName(game)} · ${windowLabel}`,
      game,
      params: { tab: 'market', window: zoomed ? zoomWindow : window, set_id: zoomed?.setId ?? null, collection: null },
    };
  }, [assistantContextRef, game, window, zoomed, zoomWindow]);
  useEffect(() => () => {
    if (assistantContextRef) {
      assistantContextRef.current = null;
    }
  }, [assistantContextRef]);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    void Promise.all([analytics.refresh(), refreshCalendar()]).finally(() => setRefreshing(false));
  }, [analytics, refreshCalendar]);

  const openCard = useCallback((card: MarketCardTile) => {
    if (openingCardId === card.cardId) {
      return;
    }
    setOpeningCardId(card.cardId);
    capturePostHogEvent(AnalyticsEvent.marketCardOpened, { source: 'set_page' });
    router.push({ pathname: '/cards/[cardId]', params: { cardId: card.cardId, name: card.name } });
  }, [openingCardId, router]);

  const zoomInto = useCallback((set: ZoomedSet, source: 'top_sets' | 'search', openWindow: MarketWindow) => {
    capturePostHogEvent(AnalyticsEvent.marketSetOpened, { source });
    Keyboard.dismiss();
    setZoomWindow(openWindow);
    setZoomed(set);
  }, []);
  const openTopSet = useCallback((set: MarketSetMove) => {
    zoomInto({ setId: set.setId, game: set.game, name: set.name, logoUrl: set.logoUrl }, 'top_sets', window);
  }, [window, zoomInto]);
  // A set from search opens in the window the text named ("evolving skies 90 days").
  const searchWindow = search.setRanking?.window ?? search.effectiveWindow;
  const openSearchSet = useCallback((set: MarketSetSearchHit) => {
    zoomInto({ setId: set.setId, game: set.game, name: set.name, logoUrl: set.logoUrl }, 'search', searchWindow);
  }, [searchWindow, zoomInto]);
  const openRankedSet = useCallback((set: MarketSetMove) => {
    zoomInto({ setId: set.setId, game: set.game, name: set.name, logoUrl: set.logoUrl }, 'search', searchWindow);
  }, [searchWindow, zoomInto]);
  const changeZoomWindow = useCallback((next: MarketWindow) => {
    capturePostHogEvent(AnalyticsEvent.setPerformanceWindowChanged, { window: next });
    setZoomWindow(next);
  }, []);
  const changeQuery = useCallback((next: string) => {
    setQuery(next);
    setZoomed(null);
  }, []);

  const releases = (calendar.data?.items ?? []).filter((event) => event.kind === 'release');
  // No data yet (first read pending) counts as loading, not empty.
  const loading = data == null && !analytics.failed;
  const noSets = data != null && data.setsRising.length === 0 && data.setsFalling.length === 0;
  const fallbackLabel = WINDOW_OPTIONS.find((item) => item.value === FALLBACK_WINDOW)?.label ?? FALLBACK_WINDOW;

  const upcoming = releases.length > 0 ? (
    <>
      <SectionBand />
      <View style={styles.section} testID={`${testID}-upcoming`}>
        <MarketSectionTitle title="Upcoming sets" />
        <PageSwipeGuard>
          <ScrollView contentContainerStyle={styles.upcomingRail} horizontal showsHorizontalScrollIndicator={false}>
            {releases.map((event) => (
              <UpcomingSetCard
                event={event}
                key={event.id}
                onPress={() => {
                  capturePostHogEvent(AnalyticsEvent.marketUpcomingSetOpened);
                  navigation.openCalendarEvent(event);
                }}
                testID={`${testID}-upcoming-${event.id}`}
              />
            ))}
          </ScrollView>
        </PageSwipeGuard>
      </View>
    </>
  ) : null;

  return (
    <AnimatedScrollView
      // iOS: UIKit insets the scroller by the keyboard and scrolls the focused
      // field above it. Android has no equivalent; see `useAndroidKeyboardReserve`.
      automaticallyAdjustKeyboardInsets
      contentContainerStyle={[page.contentContainerStyle, { paddingBottom: bottomPadding }]}
      contentInsetAdjustmentBehavior="automatic"
      onScroll={page.onScroll}
      ref={scrollRef as never}
      refreshControl={
        <RefreshControl
          onRefresh={handleRefresh}
          progressViewOffset={page.progressViewOffset}
          refreshing={refreshing}
          testID={`${testID}-refresh`}
          tintColor={theme.colors.gray400}
        />
      }
      scrollEnabled={!lockPageScroll}
      scrollEventThrottle={page.scrollEventThrottle}
      scrollToOverflowEnabled={page.scrollToOverflowEnabled}
      style={keyboardReserve > 0 ? { marginBottom: keyboardReserve } : null}
      testID={testID}
    >
      {/* Search: results replace the overview while a query is typed. */}
      <View style={styles.searchRow}>
        <SearchField
          autoCapitalize="none"
          autoCorrect={false}
          containerTestID={`${testID}-search`}
          onChangeText={changeQuery}
          onSubmitEditing={search.smart.submit}
          placeholder="Search a card, set, or ask…"
          returnKeyType="search"
          size="collection"
          surface="muted"
          testID={`${testID}-search-input`}
          trailing={query ? (
            <Pressable
              accessibilityLabel="Clear search"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => changeQuery('')}
              testID={`${testID}-search-clear`}
            >
              <Xmark color={theme.colors.gray500} height={CLEAR_ICON_SIZE} width={CLEAR_ICON_SIZE} />
            </Pressable>
          ) : null}
          value={query}
        />
      </View>

      {/* The ranking window while a query is active; a sentence's own window hides it. */}
      {!zoomed && search.showWindowToggle ? (
        <View style={styles.searchControls} testID={`${testID}-search-controls`}>
          <WindowToggle onChange={setWindow} testID={`${testID}-search-window`} value={window} />
        </View>
      ) : null}

      {zoomed ? (
        <ZoomSwipeArea back={zoomBack}>
          <SetPerformanceView
            key={`${zoomed.game}|${zoomed.setId}`}
            onBack={() => setZoomed(null)}
            onChangeWindow={changeZoomWindow}
            onPressCard={openCard}
            onScrubLockChange={setIsChartScrubbing}
            set={zoomed}
            testID={`${testID}-set`}
            window={zoomWindow}
          />
        </ZoomSwipeArea>
      ) : search.active ? (
        <MarketSearchResults
          onOpenCard={openCard}
          onOpenRankedSet={openRankedSet}
          onOpenSet={openSearchSet}
          search={search}
          testID={`${testID}-results`}
        />
      ) : (
      <>
      {/* 0. Game + window */}
      <View style={styles.controls}>
        <GamePickerButton game={game} onPress={() => setGameSheetOpen(true)} testID={`${testID}-game`} />
        <WindowToggle onChange={setWindow} testID={`${testID}-window`} value={window} />
      </View>

      {/* 1. Upcoming sets */}
      {upcoming}

      {loading ? (
        <MarketAnalyticsSkeleton testID={`${testID}-loading`} />
      ) : analytics.failed ? (
        <StateCard
          actionLabel="Retry"
          actionTestID={`${testID}-retry`}
          message="Check your connection and try again."
          onActionPress={() => void analytics.refresh()}
          style={styles.stateCard}
          testID={`${testID}-error`}
          title="Couldn't load the market"
          variant="field"
        />
      ) : data ? (
        <>
          {/* 2. Sets, ranked by the typical card's move. */}
          {noSets ? (
            <StateCard
              actionLabel={window === FALLBACK_WINDOW ? undefined : `Show ${fallbackLabel}`}
              actionTestID={`${testID}-empty-action`}
              message={window === FALLBACK_WINDOW
                ? `Too few ${gameDisplayName(game)} sets have prices at both ends of this window.`
                : `Try ${fallbackLabel} instead.`}
              onActionPress={window === FALLBACK_WINDOW ? undefined : () => setWindow(FALLBACK_WINDOW)}
              style={styles.stateCard}
              testID={`${testID}-empty`}
              title="Not enough sales in this window"
              variant="field"
            />
          ) : (
            // Keyed so "Show more" collapses again per game/window.
            <>
              <SetMoversSection
                data={data}
                direction="rising"
                key={`sets-rising|${game}|${window}`}
                onPressSet={openTopSet}
                testID={`${testID}-sets-rising`}
              />
              <SetMoversSection
                data={data}
                direction="falling"
                key={`sets-falling|${game}|${window}`}
                onPressSet={openTopSet}
                testID={`${testID}-sets-falling`}
              />
            </>
          )}
        </>
      ) : null}

      </>
      )}

      <InsightsGameSheet
        games={CARD_GAMES}
        onClose={() => setGameSheetOpen(false)}
        onSelect={(next) => {
          if (next !== game) {
            capturePostHogEvent(AnalyticsEvent.marketGameChanged, { game: next });
          }
          setGame(next);
          setGameSheetOpen(false);
        }}
        selectedGame={game}
        testID={`${testID}-game-sheet`}
        visible={gameSheetOpen}
      />
    </AnimatedScrollView>
  );
}

/**
 * Android: how far the page's viewport must end above the screen bottom to
 * clear the keyboard (0 while it is down; always 0 on iOS).
 *
 * Edge-to-edge means the window never resizes for the IME, so the keyboard
 * covered the set's "Search this set" field. Shrinking the scroll VIEWPORT
 * (as `edit-profile-screen` does) lets Android's own `ScrollView.onSizeChanged`
 * scroll the focused field into what is left, and adds the scroll room to do it.
 */
function useAndroidKeyboardReserve() {
  const insets = useSafeAreaInsets();
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') {
      return undefined;
    }
    const show = Keyboard.addListener('keyboardDidShow', (event) => {
      setKeyboardHeight(Math.max(0, event?.endCoordinates?.height ?? 0));
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return Platform.OS === 'android' ? keyboardClearance(keyboardHeight, insets.bottom) : 0;
}

/** The zoomed set, slid by its back swipe (a plain view outside the tab pager). */
function ZoomSwipeArea({ back, children }: { back: ReturnType<typeof useInPageBack>; children: ReactNode }) {
  const view = <Reanimated.View style={back.style}>{children}</Reanimated.View>;
  return back.gesture ? <GestureDetector gesture={back.gesture}>{view}</GestureDetector> : view;
}

const styles = StyleSheet.create({
  controls: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
  },
  searchControls: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
  },
  searchRow: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
  },
  section: {
    gap: spacing.xs,
    paddingVertical: spacing.lg,
  },
  stateCard: {
    marginHorizontal: spacing.sm,
    marginTop: spacing.sm,
  },
  upcomingRail: {
    gap: spacing.xxs,
    paddingHorizontal: spacing.sm,
  },
});
