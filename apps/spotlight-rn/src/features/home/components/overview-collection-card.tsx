import { ArrowUpRight } from 'iconoir-react-native';
import { useCallback, useEffect, useMemo, useState, type MutableRefObject } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { PortfolioHistoryRange } from '@spotlight/api-client';
import {
  SkeletonBlock,
  StateCard,
  borderWidths,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
  type PopoverAnchorRect,
} from '@spotlight/design-system';

import { OverviewCollectionPicker } from '@/features/home/components/overview-collection-picker';
import { useActiveCollectionLabel } from '@/features/home/hooks/use-active-collection-label';
import { PortfolioBalanceHeader } from '@/features/portfolio/components/portfolio-balance-header';
import {
  PORTFOLIO_RANGE_OPTIONS,
  PortfolioChartCard,
  portfolioRangeCaption,
  portfolioRangeLongLabel,
  portfolioRangeSummaryAfterWarmup,
  trimPortfolioWarmup,
  type PortfolioChartActivePoint,
} from '@/features/portfolio/components/portfolio-chart-card';
import { usePortfolioScreenModel } from '@/features/portfolio/hooks/use-portfolio-screen-model';
import { usePortfolioSummaryVisibility } from '@/features/portfolio/use-portfolio-summary-visibility';
import { AnchoredOptionMenu } from '@/features/scanner/components/printing-menu';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

const ARROW_GLYPH = 18;
// Figma 7251:4449: the card is a fixed 240 tall; the chart is 134, flush to its bottom.
const CARD_HEIGHT = 240;
const CHART_HEIGHT = 134;

const rangeMenuOptions = PORTFOLIO_RANGE_OPTIONS.map((option) => ({ key: option.value, label: option.longLabel }));

type OverviewCollectionCardProps = {
  onOpenCollection: () => void;
  onScan: () => void;
  /** The chart's long-press scrub owns the gesture; the page should stop scrolling. */
  onScrubLockChange?: (locked: boolean) => void;
  /** Filled with the collection re-read, for the page's pull-to-refresh. */
  refreshRef?: MutableRefObject<(() => Promise<void>) | null>;
  testID: string;
};

/**
 * Overview's collection card (Figma 7251:4448): a white radius-8, 240-tall card
 * with a 1pt gray-100 stroke on a gray-50 band holding the selected
 * collection's balance, change and chart — the same pieces and data as
 * Profile → Collection, minus the range pills: the "(7 days)" caption opens the
 * range menu instead. ↗ opens that tab.
 */
export function OverviewCollectionCard({
  onOpenCollection,
  onScan,
  onScrubLockChange,
  refreshRef,
  testID,
}: OverviewCollectionCardProps) {
  const theme = useSpotlightTheme();
  const collection = useActiveCollectionLabel();
  const model = usePortfolioScreenModel({ isCollectionScopeResolved: collection.isScopeResolved });
  const { isHidden, toggle } = usePortfolioSummaryVisibility();
  const [activePoint, setActivePoint] = useState<PortfolioChartActivePoint | null>(null);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [isPickerVisible, setIsPickerVisible] = useState(false);
  const [rangeMenuAnchor, setRangeMenuAnchor] = useState<PopoverAnchorRect | null>(null);
  const { reload: reloadCollections } = collection;
  const openPicker = useCallback(() => {
    setIsPickerVisible(true);
    void reloadCollections();
  }, [reloadCollections]);
  const { refresh } = model;
  useEffect(() => {
    if (refreshRef) {
      refreshRef.current = refresh;
    }
  }, [refresh, refreshRef]);

  const rangePoints = model.dashboard.ranges[model.selectedRange]?.portfolio;
  const rangeCaption = useMemo(
    // "Since Apr 2026" when the range is clamped short, else the range itself.
    () => portfolioRangeCaption(model.selectedRange, trimPortfolioWarmup(rangePoints ?? []))
      ?? portfolioRangeLongLabel(model.selectedRange),
    [model.selectedRange, rangePoints],
  );
  const rangeSummary = useMemo(
    () => portfolioRangeSummaryAfterWarmup(rangePoints ?? [], model.selectedRangeSummary),
    [model.selectedRangeSummary, rangePoints],
  );
  // Same rule as PortfolioScreen: the inventory fallback counts only when no dashboard is coming.
  const isTotalKnown = model.hasLoadedDashboard
    || (model.dashboard.inventoryItems.length > 0 && !model.isLoadingDashboard);

  const isFirstLoad = !model.hasLoadedInventory && !model.hasLoadedDashboard;
  const failed = isFirstLoad && !model.isLoading && model.loadError !== null;
  const isEmpty = model.hasLoadedInventory
    && !model.isLoading
    && !model.isLoadingDashboard
    && model.dashboard.inventoryItems.length === 0
    && model.loadError === null;

  const renderBody = () => {
    if (failed) {
      return (
        <StateCard
          actionLabel="Retry"
          message={model.loadError ?? 'Please try again in a moment.'}
          onActionPress={() => void model.refresh()}
          testID={`${testID}-error`}
          title="Couldn't load your collection"
          variant="field"
        />
      );
    }
    if (isEmpty) {
      return (
        <StateCard
          actionLabel="Scan a card"
          actionTestID={`${testID}-empty-scan`}
          message="Scan your first card to see your collection's value here."
          onActionPress={onScan}
          testID={`${testID}-empty`}
          title="Start your collection"
          variant="field"
        />
      );
    }
    if (isFirstLoad && !collection.isScopeResolved) {
      return (
        <View style={styles.skeleton} testID={`${testID}-loading`}>
          <SkeletonBlock height={spacing.sm} radius={radii.xs} width="40%" />
          <SkeletonBlock height={spacing.xxl} radius={radii.xs} width="60%" />
          <SkeletonBlock height={spacing.sm} radius={radii.xs} width="30%" />
        </View>
      );
    }
    return null;
  };

  const stateBody = renderBody();
  const { setSelectedRange } = model;
  const changeRange = useCallback(
    (range: PortfolioHistoryRange) => {
      capturePostHogEvent(AnalyticsEvent.collectionChartRangeChanged, { range, surface: 'home_overview' });
      setSelectedRange(range);
    },
    [setSelectedRange],
  );

  return (
    <View style={[styles.band, { backgroundColor: theme.colors.gray50 }]} testID={testID}>
      <View style={[styles.card, { backgroundColor: theme.colors.gray0, borderColor: theme.colors.gray100 }]}>
        {stateBody ? (
          <View style={styles.statePad}>{stateBody}</View>
        ) : (
          <>
            <View style={styles.balance}>
              <PortfolioBalanceHeader
                activeChartPoint={isScrubbing ? activePoint : null}
                isSummaryHidden={isHidden}
                isValueKnown={isTotalKnown}
                label={collection.name}
                onPressLabel={openPicker}
                onPressRangeCaption={setRangeMenuAnchor}
                onToggleHidden={toggle}
                rangeCaption={rangeCaption}
                rangeSummary={rangeSummary}
                summary={model.dashboard.summary}
                testIDPrefix={testID}
                variant="compact"
              />
            </View>
            <View style={styles.chart}>
              <PortfolioChartCard
                chartHeight={CHART_HEIGHT}
                chartMode="portfolio"
                dashboard={model.dashboard}
                hideRangeControls
                isLoading={(model.isLoadingDashboard && !model.hasLoadedDashboard) || model.isLoadingSelectedRange}
                onActivePointChange={setActivePoint}
                onRangeChange={changeRange}
                onScrubLockChange={(locked) => {
                  setIsScrubbing(locked);
                  onScrubLockChange?.(locked);
                }}
                selectedRange={model.selectedRange}
              />
            </View>
          </>
        )}
        <Pressable
          accessibilityLabel="Open your collection"
          accessibilityRole="button"
          hitSlop={spacing.xs}
          onPress={onOpenCollection}
          style={({ pressed }) => [styles.arrow, { opacity: pressed ? 0.6 : 1 }]}
          testID={`${testID}-open`}
        >
          <ArrowUpRight color={theme.colors.gray900} height={ARROW_GLYPH} strokeWidth={1.5} width={ARROW_GLYPH} />
        </Pressable>
      </View>
      <AnchoredOptionMenu
        accessibilityLabelFor={(option) => `Show ${option.label}`}
        anchor={rangeMenuAnchor}
        onClose={() => setRangeMenuAnchor(null)}
        onSelect={(option) => {
          setRangeMenuAnchor(null);
          if (option.key !== model.selectedRange) {
            changeRange(option.key as PortfolioHistoryRange);
          }
        }}
        options={rangeMenuOptions}
        selectedKey={model.selectedRange}
        testID={`${testID}-range-menu`}
        visible={rangeMenuAnchor !== null}
      />
      <OverviewCollectionPicker
        collection={collection}
        isSummaryHidden={isHidden}
        onClose={() => setIsPickerVisible(false)}
        onTotalsChanged={() => void refresh()}
        testID={testID}
        visible={isPickerVisible}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  arrow: {
    position: 'absolute',
    right: layout.pageGutter,
    top: layout.pageGutter,
  },
  // Figma 7251:4450 sits at 15.5 from the card's outer edge: the gutter less the stroke.
  balance: {
    paddingTop: layout.pageGutter - borderWidths.containerRule,
  },
  band: {
    padding: spacing.xxs,
  },
  card: {
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    borderWidth: borderWidths.containerRule,
    height: CARD_HEIGHT,
    overflow: 'hidden',
  },
  // Figma 7251:4469: full width, 134 tall, top at ≈101.5 — 4 above the card's bottom.
  chart: {
    bottom: spacing.xxxs,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  skeleton: {
    gap: spacing.xxs,
  },
  statePad: {
    padding: layout.pageGutter,
    paddingRight: layout.pageGutter + spacing.lg,
  },
});
