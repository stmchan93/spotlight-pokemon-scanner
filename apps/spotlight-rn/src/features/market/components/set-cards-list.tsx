import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Xmark } from 'iconoir-react-native';

import type { MarketCardTile, MarketSetCard } from '@spotlight/api-client';
import { ListPaginationFooter, SearchField, spacing, StateCard, Text, useSpotlightTheme } from '@spotlight/design-system';

import { FilterChipRow } from '@/components/filter-chip-row';
import { formatPctMagnitude, MoverRow, TrendValue } from '@/features/market/components/market-analytics-sections';
import {
  filterSetCards,
  foldSearchText,
  SET_CARD_SORTS,
  sortSetCards,
  type SetCardSort,
} from '@/features/market/set-cards-model';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

/*
  Rows mount a page at a time: the list lives inside the Market tab's
  ScrollView (no VirtualizedList nesting), and a big set is 250–400 rows, each
  with an image. Mounting them all on zoom is a visible stall on mid Android,
  so 50 paint at once and "Show more" reveals the rest (the Collection's footer).
*/
export const SET_CARDS_PAGE = 50;
const SEARCH_SETTLE_MS = 800;
const CLEAR_ICON_SIZE = 16;

function changeWords(changePct: number | null) {
  if (changePct == null) {
    return 'no change data';
  }
  return Math.abs(changePct) < 0.05 ? 'flat' : `${changePct > 0 ? 'up' : 'down'} ${Math.abs(changePct).toFixed(1)} percent`;
}

function SetCardRow({
  card,
  divider,
  onPress,
  testID,
}: {
  card: MarketSetCard;
  divider: boolean;
  onPress: () => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  const price = card.priceUsd != null ? formatCurrency(card.priceUsd) : null;
  return (
    <MoverRow
      accessibilityLabel={`${card.name}${card.number ? ` number ${card.number}` : ''}, ${price ?? 'no price'}, ${changeWords(card.changePct)}. Opens the card.`}
      card={card}
      divider={divider}
      onPress={onPress}
      right={(
        <>
          <Text style={[theme.typography.feedRowTitle, { color: theme.colors.gray900 }]} testID={`${testID}-value`}>
            {price ?? '—'}
          </Text>
          {card.changePct != null ? (
            <TrendValue label={formatPctMagnitude(card.changePct)} testID={`${testID}-change`} value={card.changePct} />
          ) : (
            <Text style={[theme.typography.captionMedium, { color: theme.colors.gray500 }]} testID={`${testID}-change`}>
              —
            </Text>
          )}
        </>
      )}
      subline={card.rarity}
      testID={testID}
    />
  );
}

export type SetCardsControls = {
  query: string;
  sort: SetCardSort;
  setQuery: (next: string) => void;
  setSort: (next: SetCardSort) => void;
};

/**
 * The list's search text and sort, held by the set view so they survive a
 * window change (the list remounts while the new window loads). Tracks the
 * sort taps; the settled-search event is sent by the list (it knows the count).
 */
export function useSetCardsControls(): SetCardsControls & { trackedQueryRef: { current: string } } {
  const [query, setQuery] = useState('');
  const [sort, setSortState] = useState<SetCardSort>('gainers');
  const trackedQueryRef = useRef('');
  const sortRef = useRef(sort);
  sortRef.current = sort;
  const setSort = useCallback((next: SetCardSort) => {
    if (next === sortRef.current) {
      return;
    }
    capturePostHogEvent(AnalyticsEvent.marketSetCardsSorted, { sort: next });
    setSortState(next);
  }, []);
  return { query, sort, setQuery, setSort, trackedQueryRef };
}

/**
 * Every card in the zoomed set: "Search this set" (name or number, accents and
 * case ignored), single-select sort chips, then the rows a page at a time.
 */
export function SetCardsList({
  cards,
  controls,
  onPressCard,
  testID,
}: {
  cards: readonly MarketSetCard[];
  controls: ReturnType<typeof useSetCardsControls>;
  onPressCard: (card: MarketCardTile) => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  const { query, sort, trackedQueryRef } = controls;
  const [visibleCount, setVisibleCount] = useState(SET_CARDS_PAGE);

  const sorted = useMemo(() => sortSetCards(cards, sort), [cards, sort]);
  const filtered = useMemo(() => filterSetCards(sorted, query), [sorted, query]);
  const visible = filtered.slice(0, visibleCount);
  const remaining = filtered.length - visible.length;

  // One search event per settled query (typing pauses), never the text.
  const folded = foldSearchText(query);
  const resultCount = filtered.length;
  useEffect(() => {
    if (!folded || folded === trackedQueryRef.current) {
      return undefined;
    }
    const timer = setTimeout(() => {
      trackedQueryRef.current = folded;
      capturePostHogEvent(AnalyticsEvent.marketSetCardsSearched, { result_count: resultCount });
    }, SEARCH_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [folded, resultCount, trackedQueryRef]);

  const changeQuery = (next: string) => {
    controls.setQuery(next);
    setVisibleCount(SET_CARDS_PAGE);
  };
  const changeSort = (next: SetCardSort) => {
    controls.setSort(next);
    setVisibleCount(SET_CARDS_PAGE);
  };

  return (
    <View style={styles.section} testID={testID}>
      <View style={styles.gutter}>
        <SearchField
          autoCapitalize="none"
          autoCorrect={false}
          containerTestID={`${testID}-search`}
          onChangeText={changeQuery}
          placeholder="Search this set"
          returnKeyType="search"
          size="collection"
          surface="muted"
          testID={`${testID}-search-input`}
          trailing={query ? (
            <Pressable
              accessibilityLabel="Clear set search"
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
      <FilterChipRow activeKey={sort} inset={spacing.sm} items={SET_CARD_SORTS} onChange={changeSort} testID={`${testID}-sort`} />

      {cards.length === 0 ? (
        <StateCard
          message="We don't have this set's cards yet."
          style={styles.stateCard}
          testID={`${testID}-empty`}
          title="No cards yet"
          variant="field"
        />
      ) : filtered.length === 0 ? (
        <StateCard
          message="Try a card name or number."
          style={styles.stateCard}
          testID={`${testID}-no-match`}
          title="No matching cards"
          variant="field"
        />
      ) : (
        <>
          <View style={styles.gutter} testID={`${testID}-list`}>
            {visible.map((card, index) => (
              <SetCardRow
                card={card}
                divider={index > 0}
                key={`${card.cardId}|${card.variant ?? ''}`}
                onPress={() => onPressCard(card)}
                testID={`${testID}-${card.cardId}`}
              />
            ))}
          </View>
          <ListPaginationFooter
            canViewMore={remaining > 0}
            onViewMore={() => setVisibleCount((count) => count + SET_CARDS_PAGE)}
            testID={`${testID}-more`}
            viewMoreLabel={`Show ${Math.min(remaining, SET_CARDS_PAGE)} more`}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  gutter: {
    paddingHorizontal: spacing.sm,
  },
  section: {
    gap: spacing.xs,
    paddingVertical: spacing.lg,
  },
  stateCard: {
    marginHorizontal: spacing.sm,
  },
});
