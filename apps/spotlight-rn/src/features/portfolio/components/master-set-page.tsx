import { useCallback, useMemo, useState, type RefObject } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { CARD_GAMES, gameDisplayName, type CardGame } from '@spotlight/api-client';
import {
  InlineLoader,
  PillButton,
  SearchField,
  StateCard,
  layout,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import {
  AnimatedFlatList,
  type CollapsiblePageProps,
  type CollapsibleScrollTarget,
} from '@/components/page-tab-pager';
import { SearchSetCard } from '@/features/catalog/components/search-set-card';
import { useMasterSetProgress } from '@/features/portfolio/hooks/use-master-set-progress';
import type { MasterSetRow } from '@/features/portfolio/master-set';

type MasterSetPageProps = {
  page: CollapsiblePageProps;
  /** Clears the floating bottom bar under the last card. */
  bottomPadding: number;
  /** False until the tab is first opened: nothing is read before that. */
  enabled: boolean;
  scrollRef?: RefObject<CollapsibleScrollTarget | null>;
  testID?: string;
};

/** Chip copy from the capability table, in capitals without accents (Figma "POKEMON"). */
function gameChipLabel(game: CardGame): string {
  return gameDisplayName(game).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
}

/**
 * Home → MASTER SET (owner, 2026-11-22; Figma 6813:14736): your progress
 * through every set you own cards from, closest to finished first (see
 * `compareMasterSetRows`). A SEARCH field filters by set name and, when the
 * sets span more than one game, a game chip row picks one game. Each row is the
 * set card's `masterset` layout — logo, release date, the purple bar with its
 * percent, MARKET VALUE, X of Y CARDS — and opens that set's page.
 */
export function MasterSetPage({
  page,
  bottomPadding,
  enabled,
  scrollRef,
  testID = 'portfolio-masterset-page',
}: MasterSetPageProps) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const { rows, status, reload } = useMasterSetProgress(enabled);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [pickedGame, setPickedGame] = useState<CardGame | null>(null);

  // Only games that have rows, in the catalog's game order. One game: no chips.
  const games = useMemo(() => {
    const present = new Set((rows ?? []).map((row) => row.game));
    return CARD_GAMES.filter((game) => present.has(game));
  }, [rows]);
  const showsGameChips = games.length > 1;
  // A pick that no longer has sets (or none yet) falls back to the first game.
  const activeGame = showsGameChips
    ? (pickedGame && games.includes(pickedGame) ? pickedGame : games[0])
    : null;
  const visibleRows = useMemo(() => {
    if (!rows) {
      return null;
    }
    const needle = query.trim().toLocaleLowerCase();
    return rows.filter((row) => (
      (activeGame === null || row.game === activeGame)
      && (!needle || row.expansion.name.toLocaleLowerCase().includes(needle))
    ));
  }, [activeGame, query, rows]);
  const hasRows = Boolean(rows && rows.length > 0);

  const handleRefresh = useCallback(() => {
    setIsRefreshing(true);
    reload();
  }, [reload]);
  // The spinner belongs to a pull, and a pull is over once the read settles.
  if (isRefreshing && status !== 'loading') {
    setIsRefreshing(false);
  }

  const openSet = useCallback((row: MasterSetRow) => {
    router.push({
      pathname: '/catalog/expansion/[expansionId]',
      params: {
        expansionId: row.expansion.id,
        // `set_id` is unique only WITHIN a game, so the game travels with it.
        game: row.game,
        name: row.expansion.name,
      },
    });
  }, [router]);

  const empty = rows === null ? (
    status === 'error' ? (
      <StateCard
        actionLabel="Retry"
        actionTestID={`${testID}-retry`}
        message="Check your connection and try again."
        onActionPress={reload}
        testID={`${testID}-error`}
        title="Could not load your sets"
        variant="field"
      />
    ) : (
      <InlineLoader label="Loading your sets" testID={`${testID}-loading`} />
    )
  ) : hasRows ? (
    <StateCard
      message="Try another set name."
      testID={`${testID}-no-match`}
      title="No matching sets"
      variant="field"
    />
  ) : (
    <StateCard
      message="Add cards to your collection and each set you collect shows its progress here."
      testID={`${testID}-empty`}
      title="No sets yet"
      variant="field"
    />
  );

  // Search + game chips on white (Figma 6813:14776: 16 under the tab rail, 10
  // between field and chips), then a gray50 strip like the gaps between rows.
  // An element, not a component, so typing never remounts the field.
  const header = hasRows ? (
    <View style={[styles.controls, { backgroundColor: theme.colors.gray0, borderBottomColor: theme.colors.gray50 }]}>
      <SearchField
        accessibilityLabel="Search your sets"
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
        onChangeText={setQuery}
        placeholder="Search"
        returnKeyType="search"
        size="collection"
        surface="muted"
        testID={`${testID}-search`}
        uppercasePlaceholder
        value={query}
      />
      {showsGameChips ? (
        <ScrollView
          contentContainerStyle={styles.chips}
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          style={styles.chipScroller}
          testID={`${testID}-games`}
        >
          {games.map((game) => (
            <PillButton
              key={game}
              label={gameChipLabel(game)}
              labelRole="caption"
              onPress={() => setPickedGame(game)}
              selected={activeGame === game}
              testID={`${testID}-game-${game}`}
              tone="filter"
            />
          ))}
        </ScrollView>
      ) : null}
    </View>
  ) : (
    <View style={styles.header} />
  );

  return (
    <AnimatedFlatList
      ref={scrollRef as never}
      // Same inset behaviour as every other page of the Home pager: the chrome
      // padding is computed once for all of them.
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[page.contentContainerStyle, { paddingBottom: bottomPadding }]}
      data={visibleRows ?? []}
      ItemSeparatorComponent={Separator}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      keyExtractor={(row: MasterSetRow) => row.key}
      ListEmptyComponent={<View style={[styles.empty, hasRows ? styles.emptyUnderControls : null]}>{empty}</View>}
      ListHeaderComponent={header}
      onScroll={page.onScroll}
      refreshControl={(
        <RefreshControl
          onRefresh={handleRefresh}
          progressViewOffset={page.progressViewOffset}
          refreshing={isRefreshing}
          testID={`${testID}-refresh`}
          tintColor={theme.colors.gray400}
        />
      )}
      renderItem={({ item }: { item: MasterSetRow }) => (
        // Full-bleed white blocks (Figma 6813:14788): no gutter, border or radius.
        <SearchSetCard
          completion={item.completion}
          layout="masterset"
          logoUrl={item.expansion.imageUrl}
          name={item.expansion.name}
          onPress={() => openSet(item)}
          releaseDate={item.expansion.releaseDate}
          setValue={item.expansion.setValue ?? null}
          testID={`${testID}-set-${item.key}`}
        />
      )}
      scrollEventThrottle={page.scrollEventThrottle}
      scrollToOverflowEnabled={page.scrollToOverflowEnabled}
      testID={testID}
    />
  );
}

function Separator() {
  const theme = useSpotlightTheme();
  return <View style={[styles.separator, { backgroundColor: theme.colors.gray50 }]} />;
}

// The gray50 band between rows (Figma 6813:14787: 4 apart).
const ROW_GAP = spacing.xxxs;

const styles = StyleSheet.create({
  // No sets to filter: 24 between the tab rail and the state card, as on Collection.
  header: {
    height: spacing.lg,
  },
  controls: {
    borderBottomWidth: ROW_GAP,
    gap: 10,
    paddingBottom: spacing.sm,
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.sm,
  },
  // Chips run to the screen edge and scroll under it.
  chipScroller: {
    marginHorizontal: -layout.pageGutter,
  },
  chips: {
    gap: 10,
    paddingHorizontal: layout.pageGutter,
  },
  empty: {
    paddingHorizontal: spacing.sm,
  },
  emptyUnderControls: {
    paddingTop: spacing.lg,
  },
  separator: {
    height: ROW_GAP,
  },
});
