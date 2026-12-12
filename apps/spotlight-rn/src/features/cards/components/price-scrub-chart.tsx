import { type JSX, memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type LayoutChangeEvent, Platform, StyleSheet, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, ClipPath, Defs, G, Line, LinearGradient, Path, Pattern, Rect, Stop } from 'react-native-svg';

import { Text, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { usePagerTouchGuardGesture } from '@/components/tab-pager/tab-pager-page-context';
import { useReduceMotion } from '@/features/scanner/use-reduce-motion';

import {
  MORPH_SAMPLES,
  salesGapThresholdMs,
  CHART_PAD_BOTTOM,
  areaFillPath,
  baselineSide,
  morphFillPath,
  morphPath,
  nearestIndexByX,
  polylinePath,
  priceYDomain,
  projectPoints,
  referenceLabelPlacement,
  referenceLineY,
  resampleSeries,
  samePoints,
  segmentPaths,
  type PriceYScale,
  type SeriesSamples,
} from './price-scrub-chart-geometry';

export type PriceChartPoint = { t: number; v: number };

export type PriceScrubChartProps = {
  points: PriceChartPoint[];
  windowStartMs: number;
  windowEndMs: number;
  variant: 'line' | 'sales';
  color: string;
  height?: number;
  onScrub: (index: number | null) => void;
  /** 'fit' fills the height with the window's own range; default keeps an 8% floor. */
  yScale?: PriceYScale;
  /** Explicit y-domain (overrides yScale); values outside it draw clamped to the edge. */
  yDomain?: { min: number; max: number };
  /** Gradient + graph-paper fill under a 'line' series (the portfolio look). */
  areaFill?: boolean;
  /** Faint grid texture over the area fill (Portfolio); off = plain gradient. */
  fillGrid?: boolean;
  /**
   * A dashed horizontal line at a fixed value (the PDP's watch target), with a
   * small label at its right end. The y-range widens to keep it on screen.
   */
  referenceLine?: { value: number; label: string; color: string } | null;
  /**
   * Scrub indicator: 'full' = grey hairline the full height; 'drop' = dotted
   * line in the series color from the scrub dot down to the plot baseline only.
   */
  cursor?: 'full' | 'drop';
  testID?: string;
};

const AnimatedPath = Animated.createAnimatedComponent(Path);

const LINE_WIDTH = 2.2;
const SALES_LINE_WIDTH = 2;
const SALES_DOT_RADIUS = 3;
const END_DOT_RADIUS = 4.5;
const MORPH_MS = 420;
const FADE_MS = 350;
const LONG_PRESS_MS = 250;
const FILL_GRID_CELL = 14;
const REFERENCE_DASH = [4, 4];
// Label sits this far off the dashed line, and the series must stay this far
// from the label's box (covers the stroke's half-width).
const REFERENCE_LABEL_GAP = 3;
const REFERENCE_LABEL_CLEARANCE = 2;
const REFERENCE_LABEL_INSET = spacing.xxs;
const CURSOR_DOT_DASH = [1, 4];
// A horizontal drag past this scrubs at once; a vertical one past the fail
// offset is left to the parent ScrollView.
const DRAG_ACTIVE_OFFSET_X = 6;
const DRAG_FAIL_OFFSET_Y = 10;

type Morph = { from: SeriesSamples; to: SeriesSamples; token: number };

function PriceScrubChartImpl({
  points,
  windowStartMs,
  windowEndMs,
  variant,
  color,
  height = 200,
  onScrub,
  yScale = 'padded',
  yDomain,
  areaFill = false,
  fillGrid = true,
  referenceLine = null,
  cursor = 'full',
  testID = 'price-scrub-chart',
}: PriceScrubChartProps) {
  const theme = useSpotlightTheme();
  const reduceMotion = useReduceMotion();
  const [width, setWidth] = useState(0);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [morph, setMorph] = useState<Morph | null>(null);
  const [labelSize, setLabelSize] = useState<{ width: number; height: number } | null>(null);
  const clipId = `psc${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const isEmpty = points.length < 2;

  const referenceValue = referenceLine && Number.isFinite(referenceLine.value) ? referenceLine.value : null;
  // The reference value joins the data when sizing the y-range, so the line is never clipped off.
  const domain = useMemo(
    () => yDomain ?? priceYDomain(
      referenceValue != null ? [...points.map((point) => point.v), referenceValue] : points.map((point) => point.v),
      yScale,
    ),
    [points, referenceValue, yDomain, yScale],
  );
  const coords = useMemo(
    () => (width > 0 && !isEmpty ? projectPoints(points, windowStartMs, windowEndMs, width, height, yScale, domain) : []),
    [domain, height, isEmpty, points, width, windowEndMs, windowStartMs, yScale],
  );
  const referenceY = referenceValue != null ? referenceLineY(referenceValue, domain, height) : null;
  const xs = useMemo(() => coords.map((c) => c.x), [coords]);
  // Keeps the target label off the series: above the dashed line (right end, then left), else below it.
  const labelPlacement = useMemo(
    () => (referenceY != null && labelSize && width > 0
      ? referenceLabelPlacement(
        coords,
        referenceY,
        labelSize,
        { width, height },
        REFERENCE_LABEL_INSET,
        REFERENCE_LABEL_GAP,
        REFERENCE_LABEL_CLEARANCE,
      )
      : null),
    [coords, height, labelSize, referenceY, width],
  );

  const paths = useMemo(() => {
    if (coords.length < 2) {
      return { solid: '', dashed: '' };
    }
    if (variant === 'line') {
      return { solid: polylinePath(coords), dashed: '' };
    }
    return segmentPaths(points, coords, salesGapThresholdMs(windowEndMs - windowStartMs));
  }, [coords, points, variant, windowEndMs, windowStartMs]);

  // --- Range/data change: morph line→line, otherwise fade in. ---
  const morphProgress = useSharedValue(1);
  const fade = useSharedValue(1);
  const prevSamplesRef = useRef<SeriesSamples | null>(null);
  const prevPointsRef = useRef<PriceChartPoint[] | null>(null);
  const morphTokenRef = useRef(0);

  const endMorph = useCallback((token: number) => {
    setMorph((current) => (current && current.token === token ? null : current));
  }, []);

  // Layout effect so the new static path never paints for a frame before the morph starts.
  useLayoutEffect(() => {
    if (width === 0) {
      return;
    }
    const samples = variant === 'line' ? resampleSeries(coords, MORPH_SAMPLES) : null;
    const prevPoints = prevPointsRef.current;
    const prevSamples = prevSamplesRef.current;
    prevPointsRef.current = points;
    prevSamplesRef.current = samples;
    // Width-only changes redraw; only a real data change animates.
    if (prevPoints === null || samePoints(prevPoints, points) || reduceMotion) {
      return;
    }
    if (samples && prevSamples) {
      const token = ++morphTokenRef.current;
      setMorph({ from: prevSamples, to: samples, token });
      morphProgress.value = 0;
      morphProgress.value = withTiming(1, { duration: MORPH_MS, easing: Easing.out(Easing.cubic) }, (finished) => {
        if (finished) {
          runOnJS(endMorph)(token);
        }
      });
      return;
    }
    setMorph(null);
    fade.value = 0;
    fade.value = withTiming(1, { duration: FADE_MS });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- driven by data/geometry; reduceMotion read at change time
  }, [points, coords, variant]);

  const morphFrom = morph?.from;
  const morphTo = morph?.to;
  const morphProps = useAnimatedProps(() => ({
    d: morphFrom && morphTo ? morphPath(morphFrom, morphTo, morphProgress.value) : '',
  }));
  const morphFillProps = useAnimatedProps(() => ({
    d: morphFrom && morphTo ? morphFillPath(morphFrom, morphTo, morphProgress.value, height) : '',
  }));
  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.value }));

  // --- Scrub ---
  const onScrubRef = useRef(onScrub);
  onScrubRef.current = onScrub;
  const activeIndexRef = useRef<number | null>(null);
  const scrubbingRef = useRef(false);
  const lastSideRef = useRef(0);
  const pointsRef = useRef(points);
  pointsRef.current = points;
  const variantRef = useRef(variant);
  variantRef.current = variant;

  const handleStart = useCallback(() => {
    scrubbingRef.current = true;
    lastSideRef.current = 0;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, []);

  const handleIndex = useCallback((index: number) => {
    const series = pointsRef.current;
    if (!scrubbingRef.current || index < 0 || index >= series.length || index === activeIndexRef.current) {
      return;
    }
    const hadIndex = activeIndexRef.current != null;
    activeIndexRef.current = index;
    const side = baselineSide(series[index].v, series[0].v);
    const crossed = side !== 0 && lastSideRef.current !== 0 && side !== lastSideRef.current;
    if (side !== 0) {
      lastSideRef.current = side;
    }
    // Android has no light tick: selection feedback is a full buzz per point.
    if (Platform.OS !== 'android' && ((variantRef.current === 'sales' && hadIndex) || crossed)) {
      void Haptics.selectionAsync().catch(() => {});
    }
    setActiveIndex(index);
    onScrubRef.current(index);
  }, []);

  const handleEnd = useCallback(() => {
    if (!scrubbingRef.current) {
      return;
    }
    scrubbingRef.current = false;
    activeIndexRef.current = null;
    setActiveIndex(null);
    onScrubRef.current(null);
  }, []);

  const lastWorkletIndex = useSharedValue(-1);
  // Inside the bottom-tab pager, a touch that starts on the chart is the chart's:
  // the strip decides at 8pt, too close to the scrub's 6pt to win reliably.
  const pagerGuard = usePagerTouchGuardGesture('both', `${testID}-pager-guard`);
  const gesture = useMemo(() => {
    // onEnd only fires for a gesture that actually activated, so the Race loser never releases the scrub.
    const configure = (pan: ReturnType<typeof Gesture.Pan>) =>
      pan
        .onStart((event) => {
          runOnJS(handleStart)();
          const index = nearestIndexByX(xs, event.x);
          lastWorkletIndex.value = index;
          runOnJS(handleIndex)(index);
        })
        .onUpdate((event) => {
          const index = nearestIndexByX(xs, event.x);
          if (index !== lastWorkletIndex.value) {
            lastWorkletIndex.value = index;
            runOnJS(handleIndex)(index);
          }
        })
        .onEnd(() => {
          lastWorkletIndex.value = -1;
          runOnJS(handleEnd)();
        });
    const drag = configure(
      Gesture.Pan()
        .withTestId(`${testID}-drag`)
        .activeOffsetX([-DRAG_ACTIVE_OFFSET_X, DRAG_ACTIVE_OFFSET_X])
        .failOffsetY([-DRAG_FAIL_OFFSET_Y, DRAG_FAIL_OFFSET_Y]),
    );
    const hold = configure(Gesture.Pan().withTestId(`${testID}-hold`).activateAfterLongPress(LONG_PRESS_MS));
    const scrub = Gesture.Race(drag, hold);
    return pagerGuard ? Gesture.Simultaneous(scrub, pagerGuard) : scrub;
  }, [handleEnd, handleIndex, handleStart, lastWorkletIndex, pagerGuard, testID, xs]);

  // A data swap or unmount mid-scrub must not strand the parent on a stale index.
  useEffect(() => {
    if (activeIndexRef.current != null && activeIndexRef.current >= points.length) {
      handleEnd();
    }
  }, [handleEnd, points]);
  useEffect(() => () => {
    if (scrubbingRef.current) {
      onScrubRef.current(null);
    }
  }, []);

  const onLayout = (event: LayoutChangeEvent) => {
    setWidth(event.nativeEvent.layout.width);
  };

  const dotElements = useMemo(() => {
    if (variant !== 'sales') {
      return null;
    }
    return coords.map((c, index) => <Circle cx={c.x} cy={c.y} key={index} r={SALES_DOT_RADIUS} />);
  }, [coords, variant]);

  if (isEmpty) {
    return <View style={{ height }} testID={`${testID}-empty`} />;
  }

  const active = activeIndex != null ? coords[activeIndex] : undefined;
  // No dot at rest (user, 2026-11-18): it only marks the finger while scrubbing.
  const dot = active;
  const clipWidth = active ? active.x + 10 : width + 20;
  const dimColor = theme.colors.gray200;
  const strokeWidth = variant === 'line' ? LINE_WIDTH : SALES_LINE_WIDTH;

  const showFill = areaFill;
  // Sales paths are split at gaps, so fill under one continuous polyline instead.
  const fillLine = variant === 'line' ? paths.solid : coords.length >= 2 ? polylinePath(coords) : '';
  // Closed under the first and last points, never at the chart's corners.
  const fillD = showFill && coords.length >= 2
    ? areaFillPath(fillLine, coords[0].x, coords[coords.length - 1].x, height)
    : '';
  const fillIds = { gradient: `${clipId}fill`, grid: `${clipId}grid` };
  const renderFill = () => (morph ? (
    <>
      <AnimatedPath animatedProps={morphFillProps} fill={`url(#${fillIds.gradient})`} />
      {fillGrid ? <AnimatedPath animatedProps={morphFillProps} fill={`url(#${fillIds.grid})`} /> : null}
    </>
  ) : fillD ? (
    <>
      <Path d={fillD} fill={`url(#${fillIds.gradient})`} testID={fillGrid ? undefined : `${testID}-fill`} />
      {fillGrid ? <Path d={fillD} fill={`url(#${fillIds.grid})`} testID={`${testID}-fill`} /> : null}
    </>
  ) : null);

  const renderSeries = (stroke: string) => (
    <>
      {morph ? (
        <AnimatedPath animatedProps={morphProps} fill="none" stroke={stroke} strokeWidth={strokeWidth} />
      ) : paths.solid ? (
        <Path d={paths.solid} fill="none" stroke={stroke} strokeWidth={strokeWidth} />
      ) : null}
      {paths.dashed ? (
        <Path d={paths.dashed} fill="none" stroke={stroke} strokeDasharray={[3, 5]} strokeWidth={SALES_LINE_WIDTH} />
      ) : null}
      {dotElements ? <G fill={stroke} stroke="none">{dotElements}</G> : null}
    </>
  );

  return (
    <View onLayout={onLayout} style={[styles.root, { height }]} testID={testID}>
      {width > 0 && coords.length >= 2 ? (
        <GestureDetector gesture={gesture}>
          <Animated.View style={[StyleSheet.absoluteFill, fadeStyle]} testID={`${testID}-canvas`}>
            {/* Numeric width: "100%" on the Svg root renders zero-width on Android. */}
            <Svg height={height} width={width}>
              <Defs>
                <ClipPath id={clipId}>
                  <Rect height={height} testID={`${testID}-clip`} width={clipWidth} x={-10} y={0} />
                </ClipPath>
                {showFill ? (
                  <>
                    <LinearGradient id={fillIds.gradient} x1="0" x2="0" y1="0" y2="1">
                      <Stop offset="0" stopColor={color} stopOpacity="0.35" />
                      <Stop offset="1" stopColor={color} stopOpacity="0" />
                    </LinearGradient>
                    <Pattern height={FILL_GRID_CELL} id={fillIds.grid} patternUnits="userSpaceOnUse" width={FILL_GRID_CELL}>
                      <Path
                        d={`M${FILL_GRID_CELL} 0 L0 0 L0 ${FILL_GRID_CELL}`}
                        fill="none"
                        stroke={color}
                        strokeOpacity={0.16}
                        strokeWidth={0.75}
                      />
                    </Pattern>
                  </>
                ) : null}
              </Defs>
              {showFill ? <G clipPath={`url(#${clipId})`}>{renderFill()}</G> : null}
              <G strokeLinecap="round" strokeLinejoin="round">
                {renderSeries(dimColor)}
              </G>
              <G clipPath={`url(#${clipId})`} strokeLinecap="round" strokeLinejoin="round">
                {renderSeries(color)}
              </G>
              {referenceLine && referenceY != null ? (
                <Line
                  stroke={referenceLine.color}
                  strokeDasharray={REFERENCE_DASH}
                  strokeWidth={1}
                  testID={`${testID}-reference-line`}
                  x1={0}
                  x2={width}
                  y1={referenceY}
                  y2={referenceY}
                />
              ) : null}
              {active && cursor === 'drop' ? (
                <Line
                  stroke={color}
                  strokeDasharray={CURSOR_DOT_DASH}
                  strokeLinecap="round"
                  strokeWidth={1.5}
                  testID={`${testID}-cursor`}
                  x1={active.x}
                  x2={active.x}
                  y1={active.y}
                  // Stops at the plot's baseline, never below the x-axis.
                  y2={Math.max(active.y, height - CHART_PAD_BOTTOM)}
                />
              ) : active ? (
                <Line
                  stroke={theme.colors.gray300}
                  strokeWidth={1}
                  testID={`${testID}-cursor`}
                  x1={active.x}
                  x2={active.x}
                  y1={0}
                  y2={height}
                />
              ) : null}
              {dot ? (
                <Circle
                  cx={dot.x}
                  cy={dot.y}
                  fill={color}
                  r={END_DOT_RADIUS}
                  stroke={theme.colors.gray0}
                  strokeWidth={1.5}
                  testID={`${testID}-dot`}
                />
              ) : null}
            </Svg>
          </Animated.View>
        </GestureDetector>
      ) : null}
      {width > 0 && coords.length >= 2 && referenceLine && referenceY != null ? (
        // Positioned off the series (see labelPlacement); touches pass through to the scrub.
        <View
          onLayout={(event) => {
            const { width: w, height: h } = event.nativeEvent.layout;
            setLabelSize((prev) => (prev && prev.width === w && prev.height === h ? prev : { width: w, height: h }));
          }}
          pointerEvents="none"
          style={[
            styles.referenceLabel,
            labelPlacement
              ? { left: labelPlacement.rect.left, top: labelPlacement.rect.top }
              : { bottom: height - referenceY + REFERENCE_LABEL_GAP, right: REFERENCE_LABEL_INSET },
            // Every spot crossed: a surface chip so the line passes behind the text.
            labelPlacement?.crossed ? { backgroundColor: theme.colors.gray0 } : null,
          ]}
          testID={`${testID}-reference-label-box`}
        >
          <Text
            style={[theme.typography.cardMetaStrong, { color: referenceLine.color }]}
            testID={`${testID}-reference-label`}
          >
            {referenceLine.label}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export const PriceScrubChart = memo(PriceScrubChartImpl) as (props: PriceScrubChartProps) => JSX.Element;

const styles = StyleSheet.create({
  root: {
    position: 'relative',
    width: '100%',
  },
  referenceLabel: {
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    paddingHorizontal: spacing.xxxs,
    position: 'absolute',
  },
});
