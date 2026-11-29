import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { CardGame, MarketCardTile, MarketWindow } from '@spotlight/api-client';
import { spacing, StateCard, Text, useSpotlightTheme } from '@spotlight/design-system';

import { PageSwipeGuard } from '@/components/page-tab-pager';
import { ChromeBackButton } from '@/components/chrome-back-button';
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

function toChartPoints(series: { date: string; value: number }[]): PriceChartPoint[] {
  return series
    .map((point) => ({ t: Date.parse(`${point.date}T00:00:00Z`), v: point.value }))
    .filter((point) => Number.isFinite(point.t));
}

/**
 * A set's performance, zoomed inside the Market tab: window toggle, full-set
 * value + change, its chart, the typical card's change, then risers / fallers.
 */
export function SetPerformanceView({
  set,
  window,
  onChangeWindow,
  onBack,
  onPressCard,
  testID,
}: {
  set: ZoomedSet;
  window: MarketWindow;
  onChangeWindow: (window: MarketWindow) => void;
  onBack: () => void;
  onPressCard: (card: MarketCardTile) => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  const performance = useMarketSetPerformance(set.setId, set.game, window);
  const data = performance.data;
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const points = useMemo(() => toChartPoints(data?.series ?? []), [data]);
  const scrubbed = scrubIndex != null ? points[scrubIndex] : null;
  const name = data?.name ?? set.name;
  const logoUrl = data?.logoUrl ?? set.logoUrl;

  const valueUsd = scrubbed ? scrubbed.v : data?.fullSetValueUsd ?? null;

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
            <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>
              {scrubbed ? new Date(scrubbed.t).toISOString().slice(0, 10) : 'Full-set value'}
            </Text>
            <Text style={[theme.typography.headline, { color: theme.colors.gray900 }]} testID={`${testID}-value`}>
              {valueUsd != null ? formatCurrency(valueUsd) : '—'}
            </Text>
            {data.fullSetChangePct != null && !scrubbed ? (
              <Text
                style={[theme.typography.labelStrong, { color: changeColor(theme, data.fullSetChangePct) }]}
                testID={`${testID}-change`}
              >
                {`${formatSignedPct(data.fullSetChangePct)} ${data.windowLabel}`}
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
                onScrub={setScrubIndex}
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
