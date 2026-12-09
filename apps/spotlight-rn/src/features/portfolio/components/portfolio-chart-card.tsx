import {
  useCallback,
  useEffect,
  memo,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS, useSharedValue } from 'react-native-reanimated';

import { usePagerTouchGuardGesture } from '@/components/tab-pager/tab-pager-page-context';
import { useTabsPage } from '@/contexts/tabs-page-context';
import { PriceScrubChart, type PriceChartPoint } from '@/features/cards/components/price-scrub-chart';
import { nearestIndexByX } from '@/features/cards/components/price-scrub-chart-geometry';
import Svg, {
  Circle,
  Line,
  Path,
  Rect,
} from 'react-native-svg';

import type {
  ChartMode,
  PortfolioDashboard,
  PortfolioHistoryRange,
  PortfolioRangeSummary,
  RecentSaleRecord,
} from '@spotlight/api-client';
import { Text, borderWidths, layout, radii, spacing, textStyles, useSpotlightTheme } from '@spotlight/design-system';

import {
  formatCurrency,
  formatPercent,
  formatSignedCurrency,
} from './portfolio-formatting';

// The held previous line's opacity while its replacement range loads.
const HELD_LINE_OPACITY = 0.4;

// Scrub gesture thresholds, shared with the PDP chart's feel.
const SCRUB_LONG_PRESS_MS = 250;
const SCRUB_DRAG_ACTIVE_OFFSET_X = 6;
const SCRUB_DRAG_FAIL_OFFSET_Y = 10;

// `nominalDays` is what the LABEL promises. Price history starts 2026-04-16, so
// the longer ranges clamp to that first day and print identical numbers under
// different labels — compare against this to caption the ones that fall short.
// ALL promises no particular length, so it can never be short.
const rangeItems = [
  { label: '7D', value: '1W', nominalDays: 7 },
  { label: '1M', value: '1M', nominalDays: 30 },
  { label: '3M', value: '3M', nominalDays: 90 },
  { label: '1Y', value: '1Y', nominalDays: 365 },
  { label: 'ALL', value: 'ALL', nominalDays: null },
] as const;

/** The pills' ranges with a spelled-out label, for range pickers that are not pills. */
export const PORTFOLIO_RANGE_OPTIONS: readonly { value: PortfolioHistoryRange; longLabel: string }[] = [
  { value: '1W', longLabel: '7 days' },
  { value: '1M', longLabel: '1 month' },
  { value: '3M', longLabel: '3 months' },
  { value: '1Y', longLabel: '1 year' },
  { value: 'ALL', longLabel: 'All time' },
];

export function portfolioRangeLongLabel(range: PortfolioHistoryRange): string {
  return PORTFOLIO_RANGE_OPTIONS.find((item) => item.value === range)?.longLabel ?? range;
}

const DAY_MS = 86400000;

// A range whose first day lands within a couple of days of the nominal window
// is honest enough — daily points and timezone edges cost about that much.
const RANGE_CLAMP_TOLERANCE_DAYS = 2;

// The line fits the window's own high and low, like trading apps (owner,
// 2026-11-29): even a $34 week fills the chart, and the $ / % line above it
// carries the real size. This floor only keeps a perfectly flat series from
// collapsing to a zero-height window.
export const LINE_MIN_SPAN_RATIO = 0.0001;
// Headroom above and below the fitted values, as a fraction of their span.
const LINE_HEADROOM_RATIO = 0.1;
// A day further than this many robust standard deviations (1.4826 × MAD) from
// the window's median is an outlier: it is drawn clamped to the plot edge
// instead of setting the scale. P5–P95 can't do this job — a month-long bad
// plateau is 15% of a 7-month window, and a 7D window has no 5th percentile.
const LINE_OUTLIER_SIGMAS = 3;
const MAD_TO_SIGMA = 1.4826;
// Only a SHORT run of outlier days is a glitch to clamp. A longer run is a real
// level (e.g. months before a big card was added) and must set the scale, or
// the real history gets pinned flat to an edge (user, 2026-11-21).
const LINE_OUTLIER_MAX_RUN_DAYS = 3;

// A percent change is shown only when the baseline is at least the larger of
// these: $100, or 5% of the current comparable value. Under that, the ratio is
// noise (a $1.68 first day read +649,789%). Same rule as the backend's
// `deltaPercent`.
const PERCENT_BASELINE_MIN_VALUE = 100;
const PERCENT_BASELINE_MIN_RATIO = 0.05;

const skeletonBarScales = [0.42, 0.62, 0.5, 0.74, 0.58, 0.82, 0.68, 0.9, 0.76, 0.56, 0.72, 0.64];

// Soften each interior corner of the line by rounding it with an arc of up to
// this radius, clamped to half the shorter adjacent segment so neighbouring
// corners never overshoot each other. 72px is large relative to the ~176px
// plot, so the line reads as a smooth curve rather than a sharp polyline.
const LINE_CORNER_RADIUS = 72;

// Where the corner arc enters/exits around an interior vertex — shared by the
// path builder and the scrub-dot math so the dot provably rides the drawn line.
function cornerTrimPoints(
  prev: { x: number; y: number },
  curr: { x: number; y: number },
  next: { x: number; y: number },
) {
  const inLen = Math.hypot(curr.x - prev.x, curr.y - prev.y);
  const outLen = Math.hypot(next.x - curr.x, next.y - curr.y);
  const trim = Math.min(LINE_CORNER_RADIUS, inLen / 2, outLen / 2);

  if (trim <= 0) {
    // Coincident points — keep the hard vertex rather than divide by zero.
    return null;
  }

  return {
    entry: {
      x: curr.x + ((prev.x - curr.x) / inLen) * trim,
      y: curr.y + ((prev.y - curr.y) / inLen) * trim,
    },
    exit: {
      x: curr.x + ((next.x - curr.x) / outLen) * trim,
      y: curr.y + ((next.y - curr.y) / outLen) * trim,
    },
  };
}

function buildLinePath(points: readonly { x: number; y: number }[]) {
  if (points.length === 0) {
    return '';
  }

  if (points.length === 1) {
    const point = points[0];
    return `M ${point.x} ${point.y}`;
  }

  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }

  let path = `M ${points[0].x} ${points[0].y}`;

  for (let index = 1; index < points.length - 1; index += 1) {
    const curr = points[index];
    const corner = cornerTrimPoints(points[index - 1], curr, points[index + 1]);

    if (!corner) {
      path += ` L ${curr.x} ${curr.y}`;
      continue;
    }

    // Stop short of the vertex on the way in, curve toward the vertex (the
    // quadratic control point), and resume short of it on the way out.
    path += ` L ${corner.entry.x} ${corner.entry.y} Q ${curr.x} ${curr.y} ${corner.exit.x} ${corner.exit.y}`;
  }

  const last = points[points.length - 1];
  return `${path} L ${last.x} ${last.y}`;
}

// The point the DRAWN line actually passes through at a data index. The corner
// arc is a quadratic that cuts inside the vertex (the vertex is only its
// control point), so at curvy spots the raw coordinate sits visibly off the
// rendered line. The curve's closest pass is its t=0.5 point:
// (entry + 2·vertex + exit) / 4. Endpoints are drawn exactly, so they pass
// through unchanged.
function renderedLinePointAt(points: readonly { x: number; y: number }[], index: number) {
  const curr = points[index];
  if (!curr || points.length < 3 || index === 0 || index === points.length - 1) {
    return curr ?? null;
  }

  const corner = cornerTrimPoints(points[index - 1], curr, points[index + 1]);
  if (!corner) {
    return curr;
  }

  return {
    x: (corner.entry.x + 2 * curr.x + corner.exit.x) / 4,
    y: (corner.entry.y + 2 * curr.y + corner.exit.y) / 4,
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function normalizeChartPointDate(isoDate: string) {
  return isoDate.includes('T') ? isoDate : `${isoDate}T12:00:00.000Z`;
}

// "May 7, 2026" — used by the parent header when the user is scrubbing the chart.
function formatHoverDateLabel(isoDate: string) {
  const date = new Date(normalizeChartPointDate(isoDate));
  if (Number.isNaN(date.valueOf())) {
    return '';
  }

  return date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

// "JAN, 1, 2026" — the on-chart scrub tooltip headline. Matches the Figma
// modal (uppercase short month, comma-separated day and year).
function formatTooltipDateLabel(isoDate: string) {
  const date = new Date(normalizeChartPointDate(isoDate));
  if (Number.isNaN(date.valueOf())) {
    return '';
  }

  // toLocaleDateString → "Jan 1, 2026"; insert a comma after the month and
  // uppercase the whole thing → "JAN, 1, 2026".
  return date
    .toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    })
    .replace(/^(\w+)\s/, '$1, ')
    .toUpperCase();
}

function median(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// "Now" for a series, robust to a one-day live-pricing spike on the last point:
// the median of the trailing few days.
const LATEST_REFERENCE_DAYS = 3;

function latestComparableValue(values: readonly number[]) {
  const tail = values.slice(-LATEST_REFERENCE_DAYS).filter((value) => Number.isFinite(value));
  return tail.length > 0 ? median(tail) : null;
}

/** Null when the baseline is too small for a ratio to mean anything. */
export function portfolioChangePercent(startValue: number, changeAmount: number, currentComparableValue: number) {
  const minBaseline = Math.max(PERCENT_BASELINE_MIN_VALUE, PERCENT_BASELINE_MIN_RATIO * currentComparableValue);
  if (!(startValue >= minBaseline)) {
    return null;
  }
  return Number(((changeAmount / startValue) * 100).toFixed(2));
}

// The portfolio LINE scales to the window's typical values, not its min/max:
// one bad day ($427K amid $5K–$13K) used to squeeze months of real history
// into the bottom 3% of the plot. Days outside the median ± 3σ (MAD) band are
// clamped to the edge by the renderer; the header still reads their true value.
// The recent level is always in range, so a real recent jump is never clamped.
// A minimum span keeps small moves small, plus headroom off the edges.
export function portfolioLineYDomain(rawValues: readonly number[]) {
  const values = rawValues.filter((value) => Number.isFinite(value));
  if (values.length === 0) {
    return { min: 0, max: 1 };
  }
  const center = median(values);
  const sigma = MAD_TO_SIGMA * median(values.map((value) => Math.abs(value - center)));
  // Floor the band so a flat collection (MAD 0) doesn't call a tiny move an outlier.
  const band = Math.max(LINE_OUTLIER_SIGMAS * sigma, Math.abs(center) * LINE_MIN_SPAN_RATIO);
  // Values arrive in date order; only short runs outside the band are clamped.
  const isOutlier = values.map((value) => Math.abs(value - center) > band);
  for (let start = 0; start < values.length; start += 1) {
    if (!isOutlier[start]) continue;
    let end = start;
    while (end + 1 < values.length && isOutlier[end + 1]) end += 1;
    if (end - start + 1 > LINE_OUTLIER_MAX_RUN_DAYS) {
      for (let index = start; index <= end; index += 1) isOutlier[index] = false;
    }
    start = end;
  }
  const inliers = values.filter((_, index) => !isOutlier[index]);
  const latest = latestComparableValue(values) ?? center;
  const fitMin = Math.min(...inliers, latest);
  const fitMax = Math.max(...inliers, latest);
  const minSpan = Math.abs(fitMax) * LINE_MIN_SPAN_RATIO || 2;
  const span = Math.max((fitMax - fitMin) * (1 + LINE_HEADROOM_RATIO * 2), minSpan);
  const mid = (fitMax + fitMin) / 2;
  return { min: mid - span / 2, max: mid + span / 2 };
}

// The line always shows the whole window from the collection's first day: the
// early build-up is part of the history (user, 2026-11-21 — "why does it start
// July 11, it's wrong"). Kept as a seam so callers stay unchanged.
export function trimPortfolioWarmup<T extends { value: number }>(points: readonly T[]): T[] {
  return [...points];
}

/** The range's change re-based onto the first plotted (post-warm-up) day. */
export function portfolioRangeSummaryAfterWarmup(
  points: readonly { value: number }[],
  summary: PortfolioRangeSummary | null,
): PortfolioRangeSummary | null {
  if (!summary) {
    return summary;
  }
  // The backend's change deliberately excludes value only today's live pricing
  // sees, so "now" for the ratio is its baseline + change, not currentValue.
  const comparableNow = summary.startValue + summary.changeAmount;
  const trimmed = trimPortfolioWarmup(points);
  const newStart = trimmed[0]?.value;
  if (newStart == null || trimmed.length === points.length) {
    // A server that already hid the percent stays hidden; one that didn't gets the same rule.
    return summary.changePercent == null
      || portfolioChangePercent(summary.startValue, summary.changeAmount, comparableNow) != null
      ? summary
      : { ...summary, changePercent: null };
  }
  // Shift the backend's baseline rather than recompute from the last point.
  const changeAmount = Number((summary.changeAmount + summary.startValue - newStart).toFixed(2));
  return {
    ...summary,
    startValue: newStart,
    changeAmount,
    changePercent: portfolioChangePercent(newStart, changeAmount, comparableNow),
  };
}

// "Apr 2026" — the caption for a range that starts later than its label claims.
function formatMonthYearLabel(isoDate: string) {
  const date = new Date(normalizeChartPointDate(isoDate));
  if (Number.isNaN(date.valueOf())) {
    return '';
  }

  return date.toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * "Since Apr 2026" when the range's data starts materially later than its label
 * promises, else null. 3M / 1Y / ALL all clamp to the first day of price
 * history and then read as broken — identical numbers under different labels.
 * Captioning beats widening the pills: 5 pills at gap 24 won't hold the string.
 */
export function portfolioRangeCaption(
  range: PortfolioHistoryRange,
  points: readonly { isoDate: string }[],
  now: Date = new Date(),
): string | null {
  const nominalDays = rangeItems.find((item) => item.value === range)?.nominalDays ?? null;
  const firstPoint = points[0];
  if (nominalDays == null || !firstPoint) {
    return null;
  }

  const firstTimestamp = Date.parse(normalizeChartPointDate(firstPoint.isoDate));
  if (!Number.isFinite(firstTimestamp)) {
    return null;
  }

  const earliestHonestStart = now.getTime() - (nominalDays - RANGE_CLAMP_TOLERANCE_DAYS) * DAY_MS;
  if (firstTimestamp <= earliestHonestStart) {
    return null;
  }

  return `Since ${formatMonthYearLabel(firstPoint.isoDate)}`;
}

function buildRoundedCurrencyTicks(values: number[]) {
  const maxValue = Math.max(...values, 0);
  const upperTick = maxValue > 0 ? Number(maxValue.toFixed(2)) : 1;
  return upperTick;
}

function findPortfolioBaselinePoint(
  points: readonly PortfolioDashboard['ranges'][PortfolioHistoryRange]['portfolio'][number][],
  targetIndex = points.length - 1,
) {
  const boundedTargetIndex = Math.max(0, Math.min(targetIndex, points.length - 1));
  const firstPositivePoint = points.find((point, index) => {
    return index <= boundedTargetIndex && point.value > 0;
  });

  return firstPositivePoint ?? points[0] ?? null;
}

function buildSalesPointCounts(
  points: readonly PortfolioDashboard['ranges'][PortfolioHistoryRange]['sales'][number][],
  recentSales: readonly RecentSaleRecord[],
) {
  const backendCounts = points.map((point) => {
    const count = point.salesCount;
    return typeof count === 'number' && Number.isFinite(count)
      ? Math.max(0, Math.round(count))
      : null;
  });
  if (backendCounts.some((count) => count != null)) {
    return backendCounts.map((count) => count ?? 0);
  }

  const counts = points.map(() => 0);

  if (counts.length === 0) {
    return counts;
  }

  const pointTimestamps = points.map((point) => Date.parse(normalizeChartPointDate(point.isoDate)));
  const rangeStart = pointTimestamps[0] ?? 0;
  const rangeEnd = pointTimestamps[pointTimestamps.length - 1] ?? 0;

  recentSales.forEach((sale) => {
    if (sale.kind !== 'sold') {
      return;
    }

    const saleTimestamp = Date.parse(sale.soldAtISO);
    if (!Number.isFinite(saleTimestamp) || saleTimestamp < rangeStart || saleTimestamp > rangeEnd + 86400000) {
      return;
    }

    let nearestIndex = 0;
    let nearestDistance = Number.POSITIVE_INFINITY;

    pointTimestamps.forEach((timestamp, index) => {
      const distance = Math.abs(timestamp - saleTimestamp);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestIndex = index;
      }
    });

    counts[nearestIndex] = (counts[nearestIndex] ?? 0) + 1;
  });

  return counts;
}

function portfolioChangeForPoint(
  points: PortfolioDashboard['ranges'][PortfolioHistoryRange]['portfolio'],
  index: number,
  fallback: PortfolioDashboard['summary'],
) {
  const point = points[index];
  if (!point) {
    return {
      amount: fallback.changeAmount,
      percent: fallback.changePercent,
    };
  }

  const baselinePoint = findPortfolioBaselinePoint(points, index);
  if (!baselinePoint) {
    return {
      amount: fallback.changeAmount,
      percent: fallback.changePercent,
    };
  }

  const amount = Number((point.value - baselinePoint.value).toFixed(2));
  const percent = portfolioChangePercent(baselinePoint.value, amount, point.value);

  return {
    amount,
    percent,
  };
}

export type PortfolioChartActivePoint = {
  valueLabel: string;
  dateLabel: string;
  changeAmount: number;
  /** Null when the baseline is too near zero for a ratio to mean anything. */
  changePercent: number | null;
  changeAmountLabel: string;
  changePercentLabel: string;
  isHovering: boolean;
};

type PortfolioChartCardProps = {
  chartMode: ChartMode;
  dashboard: PortfolioDashboard;
  isLoading?: boolean;
  selectedRange: PortfolioHistoryRange;
  onRangeChange: (value: PortfolioHistoryRange) => void;
  onActivePointChange?: (active: PortfolioChartActivePoint | null) => void;
  /**
   * Fires true when the long-press lock activates and false when it
   * releases. Parents (e.g. the Portfolio ScrollView) should set their
   * scroll-enabled state from this so vertical scrolling doesn't steal
   * the responder mid-scrub.
   */
  onScrubLockChange?: (locked: boolean) => void;
  /** Drop the range pills (Home → OVERVIEW picks its range from the balance caption). */
  hideRangeControls?: boolean;
  /** Plot height; Profile's default is 200, Home's card is Figma's 134. */
  chartHeight?: number;
};

// Taller than Figma 6502:7716's 134 so the value chart leads Profile (owner, 12/1); 16 under the range pills.
const DEFAULT_CHART_HEIGHT = 200;

function ChartSkeleton() {
  const theme = useSpotlightTheme();
  const pulseOpacity = useRef(new Animated.Value(0.72)).current;

  useEffect(() => {
    if (process.env.NODE_ENV === 'test') {
      return undefined;
    }

    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseOpacity, {
          duration: 780,
          easing: Easing.inOut(Easing.ease),
          toValue: 1,
          useNativeDriver: true,
        }),
        Animated.timing(pulseOpacity, {
          duration: 780,
          easing: Easing.inOut(Easing.ease),
          toValue: 0.72,
          useNativeDriver: true,
        }),
      ]),
    );

    animation.start();

    return () => {
      animation.stop();
    };
  }, [pulseOpacity]);

  return (
    <View pointerEvents="none" style={styles.skeletonChart} testID="portfolio-chart-skeleton">
      <Animated.View style={[styles.skeletonPulseLayer, { opacity: pulseOpacity }]}>
        <View style={styles.skeletonBarRow} testID="portfolio-chart-skeleton-bars">
          {skeletonBarScales.map((heightScale, index) => (
            <View
              key={index}
              style={[
                styles.skeletonBar,
                {
                  backgroundColor: theme.colors.outlineStrong,
                  height: `${Math.round(100 * heightScale)}%`,
                  opacity: 0.46,
                },
              ]}
              testID={`portfolio-chart-skeleton-bar-${index}`}
            />
          ))}
        </View>
      </Animated.View>
    </View>
  );
}

export const PortfolioChartCard = memo(function PortfolioChartCard({
  chartMode,
  dashboard,
  isLoading = false,
  selectedRange,
  onRangeChange,
  onActivePointChange,
  onScrubLockChange,
  hideRangeControls = false,
  chartHeight = DEFAULT_CHART_HEIGHT,
}: PortfolioChartCardProps) {
  const theme = useSpotlightTheme();
  const [chartWidth, setChartWidth] = useState(0);
  const [tooltipWidth, setTooltipWidth] = useState(0);
  const [tooltipHeight, setTooltipHeight] = useState(0);
  const [activePointIndex, setActivePointIndex] = useState<number | null>(null);
  // The chart graphic runs full-bleed to the screen edges horizontally (Figma
  // 1252-1763), so no horizontal inset; keep a small vertical inset so the line
  // peak and the resting end dot don't clip at the top/bottom.
  const chartPaddingX = 0;
  const chartPaddingY = 12;
  const activeRange = dashboard.ranges[selectedRange];
  const portfolioSeries = useMemo(() => trimPortfolioWarmup(activeRange.portfolio), [activeRange.portfolio]);
  const rangeSeries = chartMode === 'portfolio' ? portfolioSeries : activeRange.sales;
  // A range still loading keeps the last line on screen, so its data MORPHS in
  // (as on the card page) instead of a skeleton swap and a cold redraw.
  const heldSeriesRef = useRef<{ mode: typeof chartMode; points: typeof rangeSeries } | null>(null);
  const held = heldSeriesRef.current;
  const holdsPrevious = isLoading && rangeSeries.length === 0 && held !== null && held.mode === chartMode;
  const series = holdsPrevious && held ? held.points : rangeSeries;
  useEffect(() => {
    if (rangeSeries.length > 0) {
      heldSeriesRef.current = { mode: chartMode, points: rangeSeries };
    }
  }, [chartMode, rangeSeries]);
  const isChartSkeletonVisible = isLoading && series.length === 0;
  // Holding the last line must not read as "loaded": dim it while the range is
  // still in flight, and undim when the new series lands.
  const heldLineOpacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const toValue = holdsPrevious ? HELD_LINE_OPACITY : 1;
    if (process.env.NODE_ENV === 'test') {
      heldLineOpacity.setValue(toValue);
      return undefined;
    }
    const animation = Animated.timing(heldLineOpacity, {
      duration: 180,
      easing: Easing.out(Easing.ease),
      toValue,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [heldLineOpacity, holdsPrevious]);
  const salesPointCounts = useMemo(() => {
    return buildSalesPointCounts(activeRange.sales, dashboard.recentSales);
  }, [activeRange.sales, dashboard.recentSales]);
  const chartAccentColor = theme.colors.purple500;

  const yAxisMaxValue = useMemo(() => {
    return buildRoundedCurrencyTicks(series.map((point) => point.value));
  }, [series]);
  // (Sales BARS keep the 0-baseline via `yAxisMaxValue` — they encode magnitude,
  // not trend, so their height must stay proportional from zero.)
  const lineYDomain = useMemo(
    () => portfolioLineYDomain(series.map((point) => point.value)),
    [series],
  );
  const plotWidth = Math.max(chartWidth - chartPaddingX * 2, 1);
  const plotHeight = Math.max(chartHeight - chartPaddingY * 2, 1);

  useEffect(() => {
    setActivePointIndex(null);
  }, [chartMode, dashboard, selectedRange]);

  const coordinates = useMemo(() => {
    if (chartWidth === 0) {
      return [];
    }

    const xStep = series.length > 1 ? plotWidth / (series.length - 1) : plotWidth / 2;

    const domainSpan = Math.max(lineYDomain.max - lineYDomain.min, 1e-6);

    return series.map((point, index) => {
      // Outliers clamp to the plot edge; the header still reads their true value.
      const normalizedY = clamp((point.value - lineYDomain.min) / domainSpan, 0, 1);
      return {
        // A lone point sits on the RIGHT edge so the synthesized rise below
        // (baseline → value) ends on it, instead of a dot floating mid-chart.
        x: chartPaddingX + (series.length > 1 ? index * xStep : plotWidth),
        y: chartPaddingY + plotHeight - normalizedY * plotHeight,
      };
    });
  }, [chartPaddingX, chartPaddingY, chartWidth, lineYDomain, plotHeight, plotWidth, series]);

  // What the line/fill actually draw. Real data passes through untouched; the
  // two sparse states get synthesized shapes so the chart never reads as blank:
  // - no points → a flat baseline line across the full width (the $0 state)
  // - one point → a line rising from the left baseline up to that value on the
  //   right, so the first item reads as growth instead of a lone dot.
  const pathCoordinates = useMemo(() => {
    if (chartWidth === 0) {
      return coordinates;
    }
    const baselineY = chartHeight - chartPaddingY;
    if (coordinates.length === 1) {
      return [{ x: chartPaddingX, y: baselineY }, coordinates[0]];
    }
    if (coordinates.length === 0) {
      // Resting $0 line sits mid-chart (like a flat market line), not on the
      // bottom edge.
      const midY = chartPaddingY + plotHeight / 2;
      return [
        { x: chartPaddingX, y: midY },
        { x: chartPaddingX + plotWidth, y: midY },
      ];
    }
    return coordinates;
  }, [chartHeight, chartPaddingX, chartPaddingY, chartWidth, coordinates, plotHeight, plotWidth]);

  const salesBars = useMemo(() => {
    if (chartWidth === 0 || series.length === 0) {
      return [];
    }

    const segmentWidth = plotWidth / Math.max(series.length, 1);
    const barWidth = Math.max(Math.min(segmentWidth * 0.72, 18), 2);
    const gap = Math.max(segmentWidth - barWidth, 0);

    return series.map((point, index) => {
      const height = ((point.value / yAxisMaxValue) * plotHeight) || 2;
      return {
        height,
        width: barWidth,
        x: chartPaddingX + index * segmentWidth + gap / 2,
        y: chartHeight - chartPaddingY - height,
      };
    });
  }, [chartHeight, chartPaddingX, chartPaddingY, chartWidth, plotHeight, plotWidth, series, yAxisMaxValue]);

  const linePath = useMemo(() => {
    return buildLinePath(pathCoordinates);
  }, [pathCoordinates]);


  const onChartLayout = (event: LayoutChangeEvent) => {
    setChartWidth(event.nativeEvent.layout.width);
  };

  const activeSelection = useMemo(() => {
    if (activePointIndex == null) {
      return null;
    }

    const point = series[activePointIndex];
    if (!point) {
      return null;
    }

    if (chartMode === 'portfolio') {
      // Snap the dot/guide to where the corner-rounded line is DRAWN, not the
      // raw vertex — at curvy points they visibly diverge (dot floats off the
      // line).
      const coordinate = renderedLinePointAt(coordinates, activePointIndex);
      if (!coordinate) {
        return null;
      }

      return {
        point,
        x: coordinate.x,
        y: coordinate.y,
      };
    }

    const bar = salesBars[activePointIndex];
    if (!bar) {
      return null;
    }

    return {
      point,
      x: bar.x + bar.width / 2,
      y: bar.y,
    };
  }, [activePointIndex, chartMode, coordinates, salesBars, series]);

  // Content for the on-chart scrub tooltip (the small Figma modal): the
  // exact date and the point's value.
  const tooltipLabels = useMemo(() => {
    if (!activeSelection) {
      return null;
    }

    return {
      dateLabel: formatTooltipDateLabel(activeSelection.point.isoDate),
      valueLabel: formatCurrency(activeSelection.point.value),
    };
  }, [activeSelection]);

  // Center the tooltip over the active point, clamped so it never spills off
  // either chart edge.
  const tooltipLeft = activeSelection
    ? clamp(activeSelection.x - tooltipWidth / 2, 0, Math.max(chartWidth - tooltipWidth, 0))
    : 0;

  // Pin the scrub tooltip to the TOP of the dashed guide line (Figma 822-2634)
  // instead of floating next to the dot: the modal sits at the very top of the
  // grey dotted line and the line drops from it down to the value point. The
  // line starts at chartPaddingY, so that's the tooltip's top.
  const tooltipTop = activeSelection ? chartPaddingY : 0;

  const isScrubbing = activePointIndex != null;

  // The header payload for a scrubbed point. Built and sent straight from the
  // gesture handler (not an effect), so the big value updates in the same
  // render as the cursor.
  const activePointPayload = (index: number): PortfolioChartActivePoint | null => {
    const point = series[index];
    if (!point) {
      return null;
    }
    if (chartMode === 'portfolio') {
      const change = portfolioChangeForPoint(portfolioSeries, index, dashboard.summary);
      return {
        valueLabel: formatCurrency(point.value),
        dateLabel: formatHoverDateLabel(point.isoDate),
        changeAmount: change.amount,
        changePercent: change.percent,
        changeAmountLabel: formatSignedCurrency(change.amount),
        changePercentLabel: change.percent == null ? '' : formatPercent(change.percent),
        isHovering: true,
      };
    }
    const salesCount = salesPointCounts[index] ?? 0;
    return {
      valueLabel: formatCurrency(point.value),
      dateLabel: formatHoverDateLabel(point.isoDate),
      changeAmount: salesCount,
      changePercent: 0,
      changeAmountLabel: `${salesCount} sale${salesCount === 1 ? '' : 's'}`,
      changePercentLabel: '',
      isHovering: true,
    };
  };
  const activePointPayloadRef = useRef(activePointPayload);
  activePointPayloadRef.current = activePointPayload;
  const onActivePointChangeLatest = useRef(onActivePointChange);
  onActivePointChangeLatest.current = onActivePointChange;

  // ===========================================================================
  // Scrub gesture — the PDP price chart's engine (price-scrub-chart.tsx).
  //
  // The finger is tracked on the UI thread: each frame finds the nearest point
  // there and only crosses to JS when that INDEX changes, so a drag costs a
  // handful of renders instead of one per touch event. A horizontal drag past
  // 6pt scrubs at once; a still press scrubs after 250ms; a vertical drag fails
  // past 10pt and is left to the page scroll. Arming `chartScrubLockRef` on
  // start stands the tab pager down (its threshold is 14pt), as before.
  // ===========================================================================
  const { chartScrubLockRef } = useTabsPage();
  const isScrubLockedRef = useRef(false);
  const onScrubLockChangeLatest = useRef(onScrubLockChange);
  onScrubLockChangeLatest.current = onScrubLockChange;
  const seriesLengthRef = useRef(series.length);
  seriesLengthRef.current = series.length;
  const lastIndexRef = useRef<number | null>(null);

  const xs = useMemo(
    () => (chartMode === 'portfolio'
      ? coordinates.map((coordinate) => coordinate.x)
      : salesBars.map((bar) => bar.x + bar.width / 2)),
    [chartMode, coordinates, salesBars],
  );

  const beginScrub = useCallback(() => {
    isScrubLockedRef.current = true;
    chartScrubLockRef.current = true;
    lastIndexRef.current = null;
    onScrubLockChangeLatest.current?.(true);
    // impactAsync(Light): the noticeable "thump" for gesture-lock confirmation.
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, [chartScrubLockRef]);

  const scrubTo = useCallback((index: number) => {
    if (!isScrubLockedRef.current || index < 0 || index >= seriesLengthRef.current || index === lastIndexRef.current) {
      return;
    }
    const hadIndex = lastIndexRef.current != null;
    lastIndexRef.current = index;
    // Android has no light tick: selection feedback is a full buzz per point.
    if (hadIndex && Platform.OS !== 'android') {
      void Haptics.selectionAsync().catch(() => {});
    }
    setActivePointIndex(index);
    onActivePointChangeLatest.current?.(activePointPayloadRef.current(index));
  }, []);

  const endScrubLock = useCallback(() => {
    if (isScrubLockedRef.current) {
      isScrubLockedRef.current = false;
      chartScrubLockRef.current = false;
      onScrubLockChangeLatest.current?.(false);
    }
    lastIndexRef.current = null;
    setActivePointIndex(null);
    onActivePointChangeLatest.current?.(null);
  }, [chartScrubLockRef]);

  // New data mid-scrub (refetch, range or mode change) drops the cursor; send the
  // header back to resting, and let the next move pick a point in the new series.
  useEffect(() => {
    if (lastIndexRef.current != null) {
      lastIndexRef.current = null;
      onActivePointChangeLatest.current?.(null);
    }
  }, [chartMode, dashboard, selectedRange]);

  // Portfolio line = the PDP price chart (PriceScrubChart), which owns its own
  // gesture + haptics; this just maps its index stream onto the lock + header.
  const usesPriceChart = chartMode === 'portfolio' && series.length >= 2;
  const priceChartPoints = useMemo<PriceChartPoint[]>(
    () => (usesPriceChart
      ? series.map((point) => ({ t: Date.parse(normalizeChartPointDate(point.isoDate)), v: point.value }))
      : []),
    [series, usesPriceChart],
  );
  const onPriceScrub = useCallback((index: number | null) => {
    if (index == null) {
      endScrubLock();
      return;
    }
    if (!isScrubLockedRef.current) {
      isScrubLockedRef.current = true;
      chartScrubLockRef.current = true;
      onScrubLockChangeLatest.current?.(true);
    }
    lastIndexRef.current = index;
    setActivePointIndex(index);
    onActivePointChangeLatest.current?.(activePointPayloadRef.current(index));
  }, [chartScrubLockRef, endScrubLock]);

  const lastWorkletIndex = useSharedValue(-1);
  // Same pager guard as PriceScrubChart: a touch on the chart never pages the tabs.
  const pagerGuard = usePagerTouchGuardGesture('both', 'portfolio-chart-pager-guard');
  const scrubGesture = useMemo(() => {
    // onEnd only fires for a gesture that activated, so the Race loser never ends the scrub.
    const configure = (pan: ReturnType<typeof Gesture.Pan>) =>
      pan
        .onStart((event) => {
          runOnJS(beginScrub)();
          const index = nearestIndexByX(xs, event.x);
          lastWorkletIndex.value = index;
          runOnJS(scrubTo)(index);
        })
        .onUpdate((event) => {
          const index = nearestIndexByX(xs, event.x);
          if (index !== lastWorkletIndex.value) {
            lastWorkletIndex.value = index;
            runOnJS(scrubTo)(index);
          }
        })
        .onEnd(() => {
          lastWorkletIndex.value = -1;
          runOnJS(endScrubLock)();
        });
    const drag = configure(
      Gesture.Pan()
        .withTestId('portfolio-chart-drag')
        .activeOffsetX([-SCRUB_DRAG_ACTIVE_OFFSET_X, SCRUB_DRAG_ACTIVE_OFFSET_X])
        .failOffsetY([-SCRUB_DRAG_FAIL_OFFSET_Y, SCRUB_DRAG_FAIL_OFFSET_Y]),
    );
    const hold = configure(
      Gesture.Pan().withTestId('portfolio-chart-hold').activateAfterLongPress(SCRUB_LONG_PRESS_MS),
    );
    const scrub = Gesture.Race(drag, hold);
    return pagerGuard ? Gesture.Simultaneous(scrub, pagerGuard) : scrub;
  }, [beginScrub, endScrubLock, lastWorkletIndex, pagerGuard, scrubTo, xs]);

  // Keep the latest parent callbacks in refs so the unmount cleanup can notify
  // the parent without re-subscribing on every prop change.
  const onActivePointChangeRef = useRef(onActivePointChange);
  const onScrubLockChangeRef = useRef(onScrubLockChange);
  onActivePointChangeRef.current = onActivePointChange;
  onScrubLockChangeRef.current = onScrubLockChange;

  // If the chart unmounts or remounts while a scrub is active — a tab switch,
  // a transient load error swapping the chart out, a header remount — the
  // release/terminate handlers never fire. That would strand the parent on the
  // last hovered point (often a $0.00 left-edge baseline, which is exactly how
  // the portfolio value "got stuck at 0" until an app restart) and leave the
  // shared scrub-lock engaged, silently disabling the pager's horizontal swipe.
  // Reset everything on unmount so neither can outlive the gesture.
  useEffect(() => {
    return () => {
      chartScrubLockRef.current = false;
      onScrubLockChangeRef.current?.(false);
      onActivePointChangeRef.current?.(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- unmount-only cleanup; every value it touches is a ref
  }, []);

  return (
    <View style={styles.container}>
      {hideRangeControls ? null : (
        <View
          // While scrubbing, the date-range selector is hidden and replaced by
          // the on-chart date/value tooltip. Keep it mounted (opacity 0) so the
          // chart below doesn't shift when the user lifts off.
          pointerEvents={isScrubbing ? 'none' : 'auto'}
          style={[styles.rangeRow, isScrubbing ? styles.rangeRowHidden : null]}
        >
          {rangeItems.map((item) => {
            const isSelected = item.value === selectedRange;
            return (
              <Pressable
                accessibilityRole="button"
                key={item.value}
                onPress={() => onRangeChange(item.value as PortfolioHistoryRange)}
                style={({ pressed }) => [
                  isSelected ? styles.rangePillSelected : styles.rangePill,
                  isSelected ? { backgroundColor: theme.colors.gray100 } : null,
                  pressed ? { opacity: 0.88 } : null,
                ]}
                testID={`range-${item.value}`}
              >
                <Text
                  style={[
                    styles.rangePillLabel,
                    { color: isSelected ? theme.colors.gray900 : theme.colors.gray700 },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
          {holdsPrevious ? (
            <ActivityIndicator
              accessibilityLabel="Loading range"
              color={theme.colors.gray500}
              size="small"
              style={styles.rangeLoadingIndicator}
              testID="portfolio-range-loading"
            />
          ) : null}
        </View>
      )}
      <Animated.View
        accessibilityState={{ busy: holdsPrevious }}
        onLayout={onChartLayout}
        style={[styles.chartArea, { height: chartHeight, opacity: heldLineOpacity }]}
        testID={`portfolio-chart-${chartMode}`}
      >
        {isChartSkeletonVisible ? (
          <ChartSkeleton />
        ) : usesPriceChart ? (
          <PriceScrubChart
            color={chartAccentColor}
            height={chartHeight}
            onScrub={onPriceScrub}
            points={priceChartPoints}
            areaFill
            testID="portfolio-price-chart"
            variant="line"
            yDomain={lineYDomain}
            windowEndMs={priceChartPoints[priceChartPoints.length - 1].t}
            windowStartMs={priceChartPoints[0].t}
          />
        ) : chartWidth > 0 ? (
          <>
            {/* Numeric width, NOT "100%": percentage width on the Svg root
                renders zero-width (invisible chart) on Android. chartWidth is
                the measured layout width and this branch requires it > 0. */}
            <Svg height={chartHeight} width={chartWidth}>

              {chartMode === 'portfolio' ? (
                <>
                  {/* Only the sparse 0/1-point states land here; real series
                      render through PriceScrubChart above. */}
                  <Path
                    d={linePath}
                    fill="none"
                    stroke={chartAccentColor}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2.2}
                  />
                  {activeSelection ? (
                    <>
                      <Line
                        stroke={theme.colors.chartGuide}
                        strokeDasharray={[4, 4]}
                        strokeWidth={1.5}
                        x1={activeSelection.x}
                        x2={activeSelection.x}
                        y1={chartPaddingY}
                        y2={chartHeight - chartPaddingY}
                      />
                      <Circle
                        cx={activeSelection.x}
                        cy={activeSelection.y}
                        fill={chartAccentColor}
                        r={3.5}
                        stroke={theme.colors.gray0}
                        strokeWidth={1}
                      />
                    </>
                  ) : null}
                  {/* Resting end dot removed 2026-09-04 (design): the line just
                      ends at the edge; the dot only appears while scrubbing. */}
                </>
              ) : (
                <>
                  {salesBars.map((bar, index) => {
                    return (
                      <Rect
                        key={series[index]?.isoDate ?? index}
                        fill={chartAccentColor}
                        height={bar.height}
                        opacity={activePointIndex == null || activePointIndex === index ? 1 : 0.45}
                        rx={8}
                        width={bar.width}
                        x={bar.x}
                        y={bar.y}
                      />
                    );
                  })}
                  {activeSelection ? (
                    <Line
                      stroke={theme.colors.chartGuide}
                      strokeDasharray={[4, 4]}
                      strokeWidth={1.5}
                      x1={activeSelection.x}
                      x2={activeSelection.x}
                      y1={chartPaddingY}
                      y2={chartHeight - chartPaddingY}
                    />
                  ) : null}
                </>
              )}
            </Svg>

            {/* Scrub tooltip — the small Figma modal floating just above the
                active point, tracking its x and y and showing the exact date
                and value. Non-interactive so it never steals the scrub touch. */}
            {activeSelection && tooltipLabels ? (
              <View
                onLayout={(event) => {
                  setTooltipWidth(event.nativeEvent.layout.width);
                  setTooltipHeight(event.nativeEvent.layout.height);
                }}
                pointerEvents="none"
                style={[
                  styles.tooltip,
                  {
                    backgroundColor: theme.colors.gray50,
                    borderColor: theme.colors.gray100,
                    left: tooltipLeft,
                    top: tooltipTop,
                    opacity: tooltipWidth > 0 && tooltipHeight > 0 ? 1 : 0,
                  },
                ]}
                testID="portfolio-chart-tooltip"
              >
                <Text style={[styles.tooltipDate, { color: theme.colors.gray800 }]}>
                  {tooltipLabels.dateLabel}
                </Text>
                <Text style={[styles.tooltipValue, { color: theme.colors.gray900 }]}>
                  {tooltipLabels.valueLabel}
                </Text>
              </View>
            ) : null}

            <GestureDetector gesture={scrubGesture}>
              <View collapsable={false} style={styles.chartTouchTarget} testID="portfolio-chart-touch-target" />
            </GestureDetector>
          </>
        ) : null}
      </Animated.View>

    </View>
  );
});

export type { PortfolioChartCardProps };

const styles = StyleSheet.create({
  container: {
    gap: spacing.sm,
  },
  chartArea: {
    position: 'relative',
    width: '100%',
  },
  chartTouchTarget: {
    ...StyleSheet.absoluteFillObject,
  },
  // Figma 5938:21789: left-aligned on the page gutter, so the first pill lines
  // up with the portfolio value above; 8 between pills.
  rangeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'flex-start',
    marginHorizontal: layout.pageGutter,
  },
  rangeRowHidden: {
    opacity: 0,
  },
  // Sits after the last pill, so showing it never shifts the pills.
  rangeLoadingIndicator: {
    transform: [{ scale: 0.8 }],
  },
  tooltip: {
    alignItems: 'flex-start',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    borderWidth: borderWidths.containerRule,
    gap: spacing.xxxs,
    paddingHorizontal: spacing.xxs,
    paddingVertical: 6,
    position: 'absolute',
  },
  tooltipDate: {
    ...textStyles.overline,
  },
  tooltipValue: {
    ...textStyles.labelStrong,
  },
  // Same box selected or not, so switching ranges never shifts the row.
  rangePill: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  rangePillSelected: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  // Figma "Label" (Medium 14), selected and unselected alike.
  rangePillLabel: {
    ...textStyles.label,
    textAlign: 'center',
  },
  skeletonBar: {
    borderCurve: 'continuous',
    borderRadius: 6,
    width: 12,
  },
  skeletonBarRow: {
    alignItems: 'flex-end',
    bottom: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    left: 14,
    position: 'absolute',
    right: 14,
    top: 18,
  },
  skeletonChart: {
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  skeletonPulseLayer: {
    ...StyleSheet.absoluteFillObject,
  },
});
