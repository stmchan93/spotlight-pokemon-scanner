import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  gameDisplayName,
  isChangeSort,
  type CatalogSearchResult,
  type MarketCardTile,
  type MarketSetMove,
  type MarketSetSearchHit,
} from '@spotlight/api-client';
import { InlineLoader, ListPaginationFooter, spacing, StateCard, Text, useSpotlightTheme } from '@spotlight/design-system';

import { SmartSearchChips } from '@/features/catalog/components/smart-search-chips';
import {
  formatPctMagnitude,
  MarketSectionTitle,
  MoverRow,
  MoveSparkline,
  SectionBand,
  SetMoveRow,
  SetMoversSection,
  TrendValue,
  typicalCardLine,
} from '@/features/market/components/market-analytics-sections';
import { MARKET_WINDOW_WORDS } from '@/features/market/market-window-words';
import type { MarketSearch } from '@/features/market/use-market-search';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';

const SETS_PREVIEW = 5;

function toTile(result: CatalogSearchResult): MarketCardTile {
  return {
    cardId: result.cardId,
    name: result.name,
    setName: result.setName || null,
    number: result.cardNumber ? result.cardNumber.replace(/^#/, '') : null,
    imageUrl: result.smallImageUrl ?? result.imageUrl ?? null,
    game: result.game ?? 'pokemon',
  };
}

function usdPrice(result: CatalogSearchResult) {
  return result.trend?.priceNowUsd ?? ((result.currencyCode ?? 'USD') === 'USD' ? result.marketPrice : null);
}

/** One card per cardId, first occurrence kept. */
function uniqueByCard(results: readonly CatalogSearchResult[], skip: ReadonlySet<string> = new Set()) {
  const seen = new Set(skip);
  return results.filter((result) => {
    if (seen.has(result.cardId)) {
      return false;
    }
    seen.add(result.cardId);
    return true;
  });
}

function CardRows({
  results,
  onOpenCard,
  testID,
}: {
  results: readonly CatalogSearchResult[];
  onOpenCard: (card: MarketCardTile) => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  return (
    <View style={styles.gutter}>
      {results.map((result, index) => {
        const trend = result.trend;
        const price = usdPrice(result);
        const changeUsd = trend && trend.priceNowUsd != null && trend.priceThenUsd != null
          ? trend.priceNowUsd - trend.priceThenUsd
          : null;
        const moveText = trend
          ? `, ${trend.changePct >= 0 ? 'up' : 'down'}${changeUsd != null ? ` ${formatCurrency(Math.abs(changeUsd))},` : ''} ${Math.abs(trend.changePct).toFixed(1)} percent in ${MARKET_WINDOW_WORDS[trend.window]}`
          : '';
        const rowID = `${testID}-${result.cardId}`;
        return (
          <MoverRow
            accessibilityLabel={`${result.name}${price != null ? `, ${formatCurrency(price)}` : ''}${moveText}. Opens the card.`}
            card={toTile(result)}
            chart={trend ? <MoveSparkline changePct={trend.changePct} points={trend.spark} testID={`${rowID}-spark`} /> : null}
            divider={index > 0}
            key={result.id}
            onPress={() => onOpenCard(toTile(result))}
            // The % is the row's headline: price over a large colored move.
            right={(
              <>
                {price != null ? (
                  <Text style={[theme.typography.feedRowTitle, { color: theme.colors.gray900 }]} testID={`${rowID}-value`}>
                    {formatCurrency(price)}
                  </Text>
                ) : null}
                {trend ? (
                  <TrendValue
                    label={formatPctMagnitude(trend.changePct)}
                    prominent
                    testID={`${rowID}-change`}
                    value={trend.changePct}
                  />
                ) : null}
              </>
            )}
            subline={result.setName || null}
            testID={rowID}
          />
        );
      })}
    </View>
  );
}

/**
 * The Market tab's search results, inline: matching SETS (with full-set
 * value, move and sparkline; tap → the set's performance in the tab) above
 * CARDS ranked by % change, then, once the ranking has no more pages,
 * "Other matches" it left out (unmoved or unpriced). A sentence's ranking
 * stops at its asked-for count.
 */
export function MarketSearchResults({
  search,
  onOpenSet,
  onOpenRankedSet,
  onOpenCard,
  testID,
}: {
  search: MarketSearch;
  onOpenSet: (set: MarketSetSearchHit) => void;
  onOpenRankedSet: (set: MarketSetMove) => void;
  onOpenCard: (card: MarketCardTile) => void;
  testID: string;
}) {
  const { cards, sets, smart } = search;
  const ranking = smart.isActive && isChangeSort(smart.interpretation?.sort);
  const [setsExpanded, setSetsExpanded] = useState(false);
  const shownSets = setsExpanded ? sets : sets.slice(0, SETS_PREVIEW);

  // Ranked (or smart) rows; on a direct ranking the plain search's other cards
  // follow once the ranking's last page is in.
  const ranked = smart.isActive ? uniqueByCard(smart.results) : [];
  const rankingDone = !smart.hasMore && !smart.isLoadingMore;
  const others = !smart.isActive
    ? uniqueByCard(cards.results)
    : search.isDirectRanking && rankingDone
      ? uniqueByCard(cards.results, new Set(ranked.map((result) => result.cardId)))
      : [];
  const loading = smart.isLoading || (!smart.isActive && cards.isLoading && cards.results.length === 0);

  const renderCards = () => {
    if (loading) {
      return <InlineLoader style={styles.loader} testID={`${testID}-loading`} />;
    }
    if (!smart.isActive && cards.errorMessage) {
      return (
        <StateCard
          actionLabel="Retry"
          actionTestID={`${testID}-retry`}
          message={cards.errorMessage}
          onActionPress={cards.retry}
          style={styles.stateCard}
          testID={`${testID}-error`}
          title="Search unavailable"
          variant="field"
        />
      );
    }
    if (ranked.length === 0 && others.length === 0) {
      if (!smart.isActive && !cards.hasSearched) {
        return null;
      }
      return sets.length === 0 ? (
        <StateCard
          message={ranking && !search.isDirectRanking ? 'No cards moved enough in this window. Try a longer one.' : 'Try a shorter search.'}
          style={styles.stateCard}
          testID={`${testID}-empty`}
          title="No matching cards"
          variant="field"
        />
      ) : null;
    }
    return (
      <>
        {ranked.length > 0 ? (
          <View style={styles.section} testID={`${testID}-cards`}>
            <MarketSectionTitle
              title="Cards"
            />
            <CardRows onOpenCard={onOpenCard} results={ranked} testID={`${testID}-card`} />
            {smart.isLoadingMore ? <InlineLoader style={styles.loader} testID={`${testID}-loading-more`} /> : null}
            <ListPaginationFooter
              canViewMore={smart.hasMore && !smart.isLoadingMore}
              onViewMore={smart.loadMore}
              testID={`${testID}-more`}
              viewMoreLabel="Show more"
            />
          </View>
        ) : null}
        {ranked.length > 0 && others.length > 0 ? <SectionBand /> : null}
        {others.length > 0 ? (
          <View style={styles.section} testID={ranked.length > 0 ? `${testID}-others` : `${testID}-cards`}>
            <MarketSectionTitle
              title={ranked.length > 0 ? 'Other matches' : 'Cards'}
            />
            <CardRows onOpenCard={onOpenCard} results={others} testID={`${testID}-card`} />
            {cards.isLoadingMore ? <InlineLoader style={styles.loader} testID={`${testID}-others-loading-more`} /> : null}
            <ListPaginationFooter
              canViewMore={cards.hasMore && !cards.isLoadingMore}
              onViewMore={cards.loadMore}
              testID={ranked.length > 0 ? `${testID}-others-more` : `${testID}-more`}
              viewMoreLabel="Show more"
            />
          </View>
        ) : null}
      </>
    );
  };

  if (search.setRanking) {
    const { data, direction, loading: rankingLoading, window: rankingWindow } = search.setRanking;
    const items = data ? (direction === 'rising' ? data.setsRising : data.setsFalling) : [];
    return (
      <View testID={testID}>
        {rankingLoading ? (
          <InlineLoader style={styles.loader} testID={`${testID}-loading`} />
        ) : data && items.length > 0 ? (
          <SetMoversSection
            data={data}
            direction={direction}
            initiallyExpanded
            onPressSet={onOpenRankedSet}
            testID={`${testID}-ranked-sets`}
            windowWords={MARKET_WINDOW_WORDS[rankingWindow]}
          />
        ) : (
          <StateCard
            message="Try a longer window, like 90 days."
            style={styles.stateCard}
            testID={`${testID}-ranked-sets-empty`}
            title={`No sets ${direction === 'rising' ? 'rose' : 'fell'} enough in ${MARKET_WINDOW_WORDS[rankingWindow]}`}
            variant="field"
          />
        )}
      </View>
    );
  }

  const hasCards = ranked.length > 0 || others.length > 0;
  return (
    <View testID={testID}>
      {smart.isActive && !search.isDirectRanking ? (
        <View style={styles.chips}>
          <SmartSearchChips chips={smart.chips} onRemove={smart.removeChip} testID={`${testID}-chips`} />
        </View>
      ) : null}
      {shownSets.length > 0 ? (
        <View style={styles.section} testID={`${testID}-sets`}>
          <MarketSectionTitle title="Sets" />
          <View style={styles.gutter}>
            {shownSets.map((set, index) => {
              const meta = [gameDisplayName(set.game), set.releaseDate?.slice(0, 4)].filter(Boolean).join(' · ');
              return (
                <SetMoveRow
                  divider={index > 0}
                  key={`${set.game}|${set.setId}`}
                  onPress={() => onOpenSet(set)}
                  set={set}
                  subline={typicalCardLine(set.typicalChangePct) ?? meta}
                  testID={`${testID}-set-${set.game}-${set.setId}`}
                />
              );
            })}
          </View>
          <ListPaginationFooter
            canViewMore={!setsExpanded && sets.length > SETS_PREVIEW}
            onViewMore={() => setSetsExpanded(true)}
            testID={`${testID}-sets-more`}
            viewMoreLabel={`Show ${sets.length - SETS_PREVIEW} more`}
          />
        </View>
      ) : null}
      {shownSets.length > 0 && hasCards ? <SectionBand /> : null}
      {renderCards()}
    </View>
  );
}

const styles = StyleSheet.create({
  chips: {
    paddingTop: spacing.xs,
  },
  gutter: {
    paddingHorizontal: spacing.sm,
  },
  loader: {
    paddingVertical: spacing.lg,
  },
  section: {
    gap: spacing.xs,
    paddingVertical: spacing.lg,
  },
  stateCard: {
    marginHorizontal: spacing.sm,
    marginTop: spacing.sm,
  },
});
