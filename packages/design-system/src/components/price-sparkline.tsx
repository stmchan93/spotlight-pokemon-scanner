import { useId } from 'react';
import { Pressable, View, StyleSheet } from 'react-native';

import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { useSpotlightTheme } from '../theme';
import { colors, radii, spacing } from '../tokens';
import { AppText } from './app-text';

export type PriceSparklineProps = {
  /** Market-price series, oldest → newest. */
  points: number[];
  /** Percent change across the series; > 0 tints green, < 0 red, exactly 0 (or a flat series) gray. */
  trendPct?: number | null;
  width?: number;
  height?: number;
  /**
   * Fill behind the chart while the SVG paints. Defaults to `gray0` (white
   * rows); pass the host surface color when the sparkline sits on a tinted
   * card (e.g. `gray50` inside `TopMoverTile`).
   */
  backgroundColor?: string;
  /**
   * Optional reference price (e.g. the price when a card was watched), drawn
   * as a dashed line and included in the vertical range so it stays in frame.
   */
  baseline?: number | null;
  /**
   * Optional target price (watchlist), drawn as a solid horizontal line and
   * included in the vertical range. Independent of `baseline`; both can show.
   */
  target?: number | null;
  /**
   * Optional generic horizontal reference (e.g. a watchlist target), always
   * kept in the vertical range — padded ~10% on both ends so it never rides
   * the chart's edge. `dashed` draws a 3-2 dash; `color` defaults to the
   * `targetLine` token; `label` puts a filled price tag (e.g. "$40") at its
   * right end, clamped inside the chart; else `marker` adds a filled dot
   * there. A flat series with a reference sits mid-chart with no fill.
   * testID suffixes `-reference`, `-reference-marker`, `-reference-label`
   * (text: `-reference-label-text`).
   */
  referenceLine?: SparklineReferenceLine | null;
  testID?: string;
};

export type SparklineReferenceLine = {
  value: number;
  dashed?: boolean;
  color?: string;
  marker?: boolean;
  /** Short text for a trading-chart price tag at the right end (replaces `marker`). */
  label?: string | null;
  /**
   * Makes the `label` tag tappable (e.g. "edit this target"). The tag stays
   * 16pt tall; `labelHitSlop` grows its touch area to a comfortable target.
   * Ignored without a `label`. Not an accessibility element: the host row
   * should expose the same action (`accessibilityActions`).
   */
  onPressLabel?: (() => void) | null;
};

/** Extra touch area around a pressable reference tag (16pt tag → ≈ 44pt target). */
export const SPARKLINE_REFERENCE_LABEL_HIT_SLOP = { top: spacing.xs, bottom: spacing.xs, left: spacing.xs, right: spacing.xxxs } as const;

const DEFAULT_WIDTH = 62;
const DEFAULT_HEIGHT = 22;
// Inset so the stroke does not clip against the SVG edges.
const PADDING_Y = 2;
const REFERENCE_STROKE = 1.5;
const REFERENCE_MARKER_RADIUS = 2.5;
export const SPARKLINE_REFERENCE_LABEL_HEIGHT = 16;
// Share of the value span added above and below when a reference is drawn.
const REFERENCE_RANGE_PAD = 0.1;
// Floor for a flat series' half-span, as a share of its price, so it isn't squashed onto the line.
const FLAT_MIN_HALF_SPAN = 0.02;

type Plotted = { x: number; y: number };

type Scale = { min: number; range: number; usableHeight: number };

function isFiniteNumber(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function scaleFor(
  values: number[],
  height: number,
  references: Array<number | null | undefined>,
  paddedReference: number | null,
): Scale {
  const usableHeight = Math.max(height - PADDING_Y * 2, 1);
  const bounded = [...values, ...references.filter(isFiniteNumber)];
  if (paddedReference !== null) {
    bounded.push(paddedReference);
    const isFlat = values.every((value) => value === values[0]);
    if (isFlat) {
      // Centre the flat price; the reference lands inside the padded half-span.
      const center = values[0];
      const reach = Math.max(...bounded.map((value) => Math.abs(value - center)));
      const halfSpan = Math.max(reach * (1 + REFERENCE_RANGE_PAD * 2), Math.abs(center) * FLAT_MIN_HALF_SPAN, 0.01);
      return { min: center - halfSpan, range: halfSpan * 2, usableHeight };
    }
    const low = Math.min(...bounded);
    const span = Math.max(...bounded) - low;
    const pad = span * REFERENCE_RANGE_PAD;
    return { min: low - pad, range: span + pad * 2, usableHeight };
  }
  const min = Math.min(...bounded);
  return {
    min,
    range: Math.max(...bounded) - min,
    usableHeight,
  };
}

function plotPoints(values: number[], width: number, height: number, scale: Scale): Plotted[] {
  if (values.length === 0) {
    return [];
  }

  const { min, range, usableHeight } = scale;

  // Single point or a flat series → draw a centered horizontal line.
  if (values.length === 1 || range === 0) {
    const midY = PADDING_Y + usableHeight / 2;
    const start = values.length === 1 ? [0, width] : values.map((_, index) => (index / (values.length - 1)) * width);
    return start.map((x) => ({ x, y: midY }));
  }

  const step = width / (values.length - 1);
  return values.map((value, index) => ({
    x: index * step,
    // Invert: higher value → smaller y (toward the top).
    y: PADDING_Y + (1 - (value - min) / range) * usableHeight,
  }));
}

function buildLinePath(plotted: Plotted[]) {
  if (plotted.length === 0) {
    return '';
  }

  return plotted
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`)
    .join(' ');
}

function buildAreaPath(plotted: Plotted[], baseline: number) {
  if (plotted.length === 0) {
    return '';
  }

  const last = plotted[plotted.length - 1];
  const first = plotted[0];
  return `${buildLinePath(plotted)} L ${last.x} ${baseline} L ${first.x} ${baseline} Z`;
}

export function PriceSparkline({
  points,
  trendPct,
  width = DEFAULT_WIDTH,
  height = DEFAULT_HEIGHT,
  backgroundColor = colors.gray0,
  baseline,
  target,
  referenceLine,
  testID,
}: PriceSparklineProps) {
  const theme = useSpotlightTheme();
  const gradientId = useId();

  const referenceValue = referenceLine && isFiniteNumber(referenceLine.value) ? referenceLine.value : null;
  const scale = points.length > 0 ? scaleFor(points, height, [baseline, target], referenceValue) : null;
  const plotted = scale ? plotPoints(points, width, height, scale) : [];
  const yFor = (value: number | null | undefined) => (scale && isFiniteNumber(value) && scale.range > 0
    ? PADDING_Y + (1 - (value - scale.min) / scale.range) * scale.usableHeight
    : null);
  const baselineY = yFor(baseline);
  const targetY = yFor(target);
  // A series sitting exactly on the reference has no range; centre the line on it.
  const referenceY = referenceValue === null || !scale
    ? null
    : yFor(referenceValue) ?? PADDING_Y + scale.usableHeight / 2;
  // A flat series is "no change", not "up": green on a $0.00 move read as a gain.
  const isFlat = points.length > 0 && points.every((point) => point === points[0]);
  const pct = trendPct ?? 0;
  const tint = isFlat || pct === 0
    ? theme.colors.gray400
    : pct > 0 ? theme.colors.green500 : theme.colors.red500;

  if (plotted.length === 0) {
    return <View style={{ width, height }} testID={testID} />;
  }

  const linePath = buildLinePath(plotted);
  // A flat line with a reference reads as calm "no change", not a gray block.
  const areaPath = isFlat && referenceY !== null ? null : buildAreaPath(plotted, height);
  const referenceColor = referenceLine?.color ?? theme.colors.targetLine;
  const referenceLabel = referenceY !== null ? referenceLine?.label?.trim() || null : null;
  const showMarker = referenceY !== null && !referenceLabel && Boolean(referenceLine?.marker);
  // Centred on the line, clamped so it never clips at the top or bottom.
  const labelTop = referenceY === null
    ? 0
    : Math.min(
      Math.max(referenceY - SPARKLINE_REFERENCE_LABEL_HEIGHT / 2, 0),
      Math.max(height - SPARKLINE_REFERENCE_LABEL_HEIGHT, 0),
    );

  const onPressLabel = referenceLabel ? referenceLine?.onPressLabel ?? null : null;
  const labelText = referenceLabel ? (
    <AppText
      maxFontSizeMultiplier={1}
      numberOfLines={1}
      style={{ color: theme.colors.gray0 }}
      testID={testID ? `${testID}-reference-label-text` : undefined}
      variant="captionStrong"
    >
      {referenceLabel}
    </AppText>
  ) : null;

  return (
    <View style={[styles.container, { width, height, backgroundColor }]} testID={testID}>
      <Svg height={height} viewBox={`0 0 ${width} ${height}`} width={width}>
        <Defs>
          <LinearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
            <Stop offset="0" stopColor={tint} stopOpacity={0.22} />
            <Stop offset="1" stopColor={tint} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        {areaPath ? <Path d={areaPath} fill={`url(#${gradientId})`} /> : null}
        {baselineY !== null ? (
          <Path
            d={`M 0 ${baselineY} L ${width} ${baselineY}`}
            stroke={theme.colors.gray400}
            strokeDasharray="2 2"
            strokeWidth={1}
            testID={testID ? `${testID}-baseline` : undefined}
          />
        ) : null}
        {targetY !== null ? (
          <Path
            d={`M 0 ${targetY} L ${width} ${targetY}`}
            stroke={theme.colors.targetLine}
            strokeWidth={1}
            testID={testID ? `${testID}-target` : undefined}
          />
        ) : null}
        {referenceY !== null && referenceLine ? (
          <Path
            d={`M 0 ${referenceY} L ${showMarker ? width - REFERENCE_MARKER_RADIUS * 2 : width} ${referenceY}`}
            stroke={referenceColor}
            strokeDasharray={referenceLine.dashed ? '3 2' : undefined}
            strokeWidth={REFERENCE_STROKE}
            testID={testID ? `${testID}-reference` : undefined}
          />
        ) : null}
        <Path
          d={linePath}
          fill="none"
          stroke={tint}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.5}
        />
        {showMarker && referenceY !== null ? (
          <Circle
            cx={width - REFERENCE_MARKER_RADIUS}
            cy={referenceY}
            fill={referenceColor}
            r={REFERENCE_MARKER_RADIUS}
            testID={testID ? `${testID}-reference-marker` : undefined}
          />
        ) : null}
      </Svg>
      {referenceLabel ? (
        onPressLabel ? (
          <Pressable
            accessibilityElementsHidden
            accessible={false}
            hitSlop={SPARKLINE_REFERENCE_LABEL_HIT_SLOP}
            importantForAccessibility="no-hide-descendants"
            onPress={onPressLabel}
            style={({ pressed }) => [
              styles.referenceLabel,
              { backgroundColor: referenceColor, opacity: pressed ? 0.7 : 1, top: labelTop },
            ]}
            testID={testID ? `${testID}-reference-label` : undefined}
          >
            {labelText}
          </Pressable>
        ) : (
          // Decorative: the host row speaks the value.
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
            style={[styles.referenceLabel, { backgroundColor: referenceColor, top: labelTop }]}
            testID={testID ? `${testID}-reference-label` : undefined}
          >
            {labelText}
          </View>
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Keep the box reserved even while the SVG paints, so rows stay aligned.
  // The fill itself comes from the `backgroundColor` prop.
  container: {},
  referenceLabel: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    height: SPARKLINE_REFERENCE_LABEL_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: spacing.xxxs,
    position: 'absolute',
    right: 0,
  },
});
