import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { CardGame, MarketCardTile, MarketWindow } from '@spotlight/api-client';
import { InlineLoader, spacing, StateCard, Text, useSpotlightTheme } from '@spotlight/design-system';

import { PageSwipeGuard } from '@/components/page-tab-pager';
import { ChromeBackButton } from '@/components/chrome-back-button';
import { useTabsPage } from '@/contexts/tabs-page-context';
import { PriceScrubChart, type PriceChartPoint } from '@/features/cards/components/price-scrub-chart';
import {
  capitalize,
  CardMoveRows,
  changeColor,
  MarketAnalyticsSkeleton,
  MarketSectionTitle,
  SectionBand,
  SetLogoTile,
  WindowToggle,
} from '@/features/market/components/market-analytics-sections';
import { SetCardsList, useSetCardsControls } from '@/features/market/components/set-cards-list';
import { useMarketSetCards } from '@/features/market/use-market-set-cards';
import { useMarketSetPerformance } from '@/features/market/use-market-set-performance';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';

const CHART_HEIGHT = 180;

/** The set the tab is zoomed into; name/logo paint before the read lands. */
export type ZoomedSet = {
  setId: string;
  game: CardGame;
  name: string;
  logoUrl: string | null;
};

/** "+4.2%" / "−1.8%". */
export function formatSignedPct(value: number) {
  const magnitude = Math.abs(value).toFixed(Math.abs(value) >= 100 ? 0 : 1);
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${magnitude}%`;
}

/** "November 3, 2026" — the Collection chart's scrub date. */
function formatScrubDate(t: number) {
  return new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function formatShortDate(t: number) {
  return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function toChartPoints(series: { date: string; value: number }[]): PriceChartPoint[] {
  return series
    .map((point) => ({ t: Date.parse(`${point.date}T00:00:00Z`), v: point.value }))
    .filter((point) => Number.isFinite(point.t));
}

/**
 * A set's performance, zoomed inside the Market tab: window toggle, full-set
 * value + change, its chart, the typical card's change, then every card in
 * the set (searchable, sorted by chip). Servers without the card list fall
 * back to the risers / fallers the performance read carries.
 */
export function SetPerformanceView({
  set,
  window,
  onChangeWindow,
  onBack,
  onPressCard,
  onScrubLockChange,
  testID,
}: {
  set: ZoomedSet;
  window: MarketWindow;
  onChangeWindow: (window: MarketWindow) => void;
  onBack: () => void;
  onPressCard: (card: MarketCardTile) => void;
  /** True while the chart is scrubbing: the page should stop scrolling (as Collection does). */
  onScrubLockChange?: (locked: boolean) => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  const performance = useMarketSetPerformance(set.setId, set.game, window);
  // Read alongside the performance so the list is usually in when the chart paints.
  const setCards = useMarketSetCards(set.setId, set.game, window);
  const setCardsControls = useSetCardsControls();
  const data = performance.data;
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const points = useMemo(() => toChartPoints(data?.series ?? []), [data]);
  const scrubbed = scrubIndex != null ? points[scrubIndex] : null;
  const name = data?.name ?? set.name;
  const logoUrl = data?.logoUrl ?? set.logoUrl;

  const valueUsd = scrubbed ? scrubbed.v : data?.fullSetValueUsd ?? null;
  // Scrubbed: the point's move from the window's first point, as Collection's header does.
  const scrubChangePct = scrubbed && points.length > 0 && points[0].v > 0
    ? ((scrubbed.v - points[0].v) / points[0].v) * 100
    : null;
  const changePct = scrubbed ? scrubChangePct : data?.fullSetChangePct ?? null;
  const changeLabel = changePct == null || data == null
    ? null
    : scrubbed
      ? `${formatSignedPct(changePct)} since ${formatShortDate(points[0].t)}`
      : `${formatSignedPct(changePct)} ${data.windowLabel}`;

  // Collection's scrub lock: stands the tab pager down and lets the page stop scrolling.
  const { chartScrubLockRef } = useTabsPage();
  const lockedRef = useRef(false);
  const onScrubLockChangeRef = useRef(onScrubLockChange);
  onScrubLockChangeRef.current = onScrubLockChange;
  const handleScrub = useCallback((index: number | null) => {
    const locked = index != null;
    if (locked !== lockedRef.current) {
      lockedRef.current = locked;
      chartScrubLockRef.current = locked;
      onScrubLockChangeRef.current?.(locked);
    }
    setScrubIndex(index);
  }, [chartScrubLockRef]);
  // Unmounting mid-scrub (back, window swap) must not leave the page or pager locked.
  useEffect(() => () => {
    if (lockedRef.current) {
      lockedRef.current = false;
      chartScrubLockRef.current = false;
      onScrubLockChangeRef.current?.(false);
    }
  }, [chartScrubLockRef]);

  return (
    <View testID={testID}>
      <View style={styles.header}>
        <ChromeBackButton accessibilityLabel="Back" onPress={onBack} testID={`${testID}-back`} />
        <SetLogoTile logoUrl={logoUrl} name={name} />
        <Text
          accessibilityRole="header"
          numberOfLines={2}
          style={[theme.typography.titleSmall, styles.flex, { color: theme.colors.gray900 }]}
          testID={`${testID}-name`}
        >
          {name}
        </Text>
      </View>
      <View style={styles.toggle}>
        <WindowToggle onChange={onChangeWindow} testID={`${testID}-window`} value={window} />
      </View>

      {data == null && performance.failed ? (
        <StateCard
          actionLabel="Retry"
          actionTestID={`${testID}-retry`}
          message="Check your connection and try again."
          onActionPress={() => void performance.refresh()}
          style={styles.stateCard}
          testID={`${testID}-error`}
          title="Couldn't load this set"
          variant="field"
        />
      ) : performance.notFound ? (
        <StateCard
          message="We don't have price history for this set yet."
          style={styles.stateCard}
          testID={`${testID}-not-found`}
          title="No performance yet"
          variant="field"
        />
      ) : data == null ? (
        <MarketAnalyticsSkeleton testID={`${testID}-loading`} />
      ) : (
        <View style={performance.loading ? styles.stale : null}>
          <View style={styles.summary} testID={`${testID}-summary`}>
            <Text
              numberOfLines={1}
              style={[theme.typography.caption, { color: theme.colors.gray600 }]}
              testID={`${testID}-date`}
            >
              {scrubbed ? formatScrubDate(scrubbed.t) : 'Full-set value'}
            </Text>
            <Text style={[theme.typography.headline, { color: theme.colors.gray900 }]} testID={`${testID}-value`}>
              {valueUsd != null ? formatCurrency(valueUsd) : '—'}
            </Text>
            {/* The change line keeps its slot while scrubbing: dropping it moved the chart under the finger. */}
            {changeLabel != null || points.length >= 2 ? (
              <Text
                numberOfLines={1}
                style={[
                  theme.typography.labelStrong,
                  { color: changePct != null ? changeColor(theme, changePct) : theme.colors.gray500 },
                ]}
                testID={`${testID}-change`}
              >
                {changeLabel ?? ' '}
              </Text>
            ) : null}
          </View>

          {points.length >= 2 ? (
            // The chart scrubs horizontally: keep the tab pager from taking the drag.
            <PageSwipeGuard testID={`${testID}-chart-guard`}>
              <PriceScrubChart
                areaFill
                color={theme.colors.purple500}
                fillGrid={false}
                height={CHART_HEIGHT}
                onScrub={handleScrub}
                points={points}
                testID={`${testID}-chart`}
                variant="line"
                windowEndMs={points[points.length - 1].t}
                windowStartMs={points[0].t}
              />
            </PageSwipeGuard>
          ) : null}

          <View style={styles.summary}>
            <Text style={[theme.typography.label, { color: theme.colors.gray700 }]} testID={`${testID}-typical`}>
              {data.typicalChangePct != null
                ? `Typical card ${formatSignedPct(data.typicalChangePct)} · ${data.windowLabel}`
                : 'Too few cards priced at both ends to call a typical move.'}
            </Text>
            {data.cardCount > 0 ? (
              <Text style={[theme.typography.caption, { color: theme.colors.gray500 }]}>
                {`${data.pricedCardCount} of ${data.cardCount} cards priced · USD`}
              </Text>
            ) : null}
          </View>

          {setCards.data ? (
            <>
              <SectionBand />
              <SetCardsList
                cards={setCards.data.cards}
                controls={setCardsControls}
                onPressCard={onPressCard}
                testID={`${testID}-cards`}
              />
            </>
          ) : setCards.notFound || setCards.failed ? (
            // A server without the card list (404) or a failed read: the old risers / fallers.
            data.risers.length > 0 || data.fallers.length > 0 ? (
              <>
                {data.risers.length > 0 ? (
                  <>
                    <SectionBand />
                    <View style={styles.section} testID={`${testID}-risers`}>
                      <MarketSectionTitle caption={capitalize(data.windowLabel)} title="Risers" />
                      <CardMoveRows items={data.risers} onPressCard={onPressCard} testID={`${testID}-risers`} />
                    </View>
                  </>
                ) : null}
                {data.fallers.length > 0 ? (
                  <>
                    <SectionBand />
                    <View style={styles.section} testID={`${testID}-fallers`}>
                      <MarketSectionTitle caption={capitalize(data.windowLabel)} title="Fallers" />
                      <CardMoveRows items={data.fallers} onPressCard={onPressCard} testID={`${testID}-fallers`} />
                    </View>
                  </>
                ) : null}
              </>
            ) : (
              <StateCard
                message="This set's card list isn't available yet."
                style={styles.stateCard}
                testID={`${testID}-cards-unavailable`}
                title="No card list"
                variant="field"
              />
            )
          ) : (
            <InlineLoader style={styles.loader} testID={`${testID}-cards-loading`} />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.xs,
  },
  loader: {
    paddingVertical: spacing.lg,
  },
  section: {
    gap: spacing.xs,
    paddingVertical: spacing.lg,
  },
  stale: {
    opacity: 0.6,
  },
  stateCard: {
    marginHorizontal: spacing.sm,
    marginTop: spacing.sm,
  },
  summary: {
    gap: spacing.xxxs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
  },
  toggle: {
    paddingHorizontal: spacing.sm,
    paddingTop: spacing.sm,
  },
});
