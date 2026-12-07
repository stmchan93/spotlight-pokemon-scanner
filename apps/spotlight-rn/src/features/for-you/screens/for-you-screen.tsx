import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { ForYouCard, ForYouMode } from '@spotlight/api-client';
import {
  CenteredToolbar,
  SkeletonBlock,
  StateCard,
  Text,
  cardGrid,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { CardTileGridCell, cardTileGridStyles } from '@/components/card-tile-grid';
import { ChromeBackButton } from '@/components/chrome-back-button';
import { formatResultsCount } from '@/features/events/show-sections';
import { ForYouModeChips } from '@/features/for-you/components/for-you-mode-chips';
import { ForYouTile } from '@/features/for-you/components/for-you-tile';
import {
  trackForYouCardOpened,
  trackForYouModeChanged,
  trackForYouViewed,
} from '@/features/for-you/for-you-analytics';
import {
  DEFAULT_FOR_YOU_MODE,
  FOR_YOU_DISCLAIMER,
  FOR_YOU_LIST_LIMIT,
  displayableForYouCards,
  forYouEmptyCopy,
} from '@/features/for-you/for-you-model';
import { useForYouCardActions } from '@/features/for-you/use-for-you-card-actions';
import { useForYouCards } from '@/features/for-you/use-for-you-cards';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';

const SKELETON_TILES = 6;
/** Same placeholder height as Trending. */
const TILE_SKELETON_HEIGHT = 240;

/** `null` pads an odd last row so the lone tile keeps half the width. */
type GridSlot = ForYouCard | null;

export type ForYouScreenProps = {
  onBack: () => void;
  onOpenCard: (card: ForYouCard) => void;
  testID?: string;
};

/**
 * `/for-you`, VIEW ALL from Overview's FOR YOU: the Trending screen's toolbar
 * and 2-up grid, DIPPING · RISING · ALL chips, long-press Watch / Not interested,
 * and the "not financial advice" footer.
 */
export function ForYouScreen({ onBack, onOpenCard, testID = 'for-you' }: ForYouScreenProps) {
  const theme = useSpotlightTheme();
  const bottomPadding = usePageBottomPadding();
  const [mode, setMode] = useState<ForYouMode>(DEFAULT_FOR_YOU_MODE);
  const [refreshing, setRefreshing] = useState(false);
  const { data, refresh, removeCard, status } = useForYouCards(mode, FOR_YOU_LIST_LIMIT);
  const cards = useMemo(() => displayableForYouCards(data?.items), [data]);
  const slots = useMemo<GridSlot[]>(() => (cards.length % 2 === 1 ? [...cards, null] : cards), [cards]);
  const actions = useForYouCardActions({ surface: 'all', mode, onDismissed: removeCard, testID });

  const viewedRef = useRef(false);
  useEffect(() => {
    if (!viewedRef.current && data) {
      viewedRef.current = true;
      trackForYouViewed('all', mode, cards.length);
    }
  }, [cards.length, data, mode]);

  const changeMode = useCallback((next: ForYouMode) => {
    if (next === mode) {
      return;
    }
    setMode(next);
    trackForYouModeChanged('all', next);
  }, [mode]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  const renderItem = useCallback(({ index, item }: { index: number; item: GridSlot }) => {
    if (!item) {
      return <View style={cardTileGridStyles.spacer} />;
    }
    return (
      <CardTileGridCell column={index}>
        <ForYouTile
          card={item}
          onLongPress={() => actions.openMenu(item, item.rank)}
          onPress={() => {
            trackForYouCardOpened('all', mode, item.rank);
            onOpenCard(item);
          }}
          testID={`${testID}-tile-${item.cardId}`}
        />
      </CardTileGridCell>
    );
  }, [actions, mode, onOpenCard, testID]);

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
        message="We couldn't load your suggestions. Check your connection and try again."
        onActionPress={() => void refresh()}
        testID={`${testID}-error`}
        title="For you isn't available right now"
      />
    </View>
  ) : (
    <View style={styles.gutter}>
      <StateCard message={forYouEmptyCopy(mode)} testID={`${testID}-empty`} title="Nothing here yet" variant="muted" />
    </View>
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.safeArea, { backgroundColor: theme.colors.gray0 }]} testID={testID}>
      <CenteredToolbar
        leading={<ChromeBackButton accessibilityLabel="Go back" iosGlyphs="iconoir" onPress={onBack} testID={`${testID}-back`} />}
        subtitle={status === 'ready' ? formatResultsCount(cards.length) : undefined}
        testID={`${testID}-header`}
        title="For you"
      />
      <View style={styles.chips}>
        <ForYouModeChips onChange={changeMode} testID={`${testID}-chips`} value={mode} />
      </View>
      <FlatList
        columnWrapperStyle={[cardTileGridStyles.row, styles.gridBand]}
        contentContainerStyle={[styles.list, { paddingBottom: bottomPadding }]}
        data={ready ? slots : []}
        keyExtractor={(item, index) => item?.cardId ?? `spacer-${index}`}
        ListEmptyComponent={listEmpty}
        ListFooterComponent={
          <View>
            {ready ? <View style={styles.gridFooter} /> : null}
            <Text
              style={[theme.typography.caption, styles.disclaimer, { color: theme.colors.gray500 }]}
              testID={`${testID}-disclaimer`}
            >
              {FOR_YOU_DISCLAIMER}
            </Text>
          </View>
        }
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
      {actions.overlay}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  // The chip row insets itself by the gutter, so it scrolls to the screen edge.
  chips: {
    paddingTop: spacing.xs,
  },
  disclaimer: {
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.sm,
    textAlign: 'center',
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
