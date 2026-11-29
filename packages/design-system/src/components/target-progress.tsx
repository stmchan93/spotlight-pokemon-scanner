import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { useSpotlightTheme } from '../theme';
import { radii, type SpotlightTheme } from '../tokens';
import { AppText } from './app-text';

/** far = still a way off, close = within 10% of the target, hit = at/under it. */
export type TargetProgressState = 'far' | 'close' | 'hit';

export type TargetStatePalette = { fill: string; surface: string; text: string };

export function targetStatePalette(
  colors: SpotlightTheme['colors'],
  state: TargetProgressState,
): TargetStatePalette {
  switch (state) {
    case 'hit':
      return { fill: colors.targetHit, surface: colors.targetHitSurface, text: colors.targetHit };
    case 'close':
      return { fill: colors.targetClose, surface: colors.targetCloseSurface, text: colors.targetClose };
    default:
      return { fill: colors.targetFar, surface: colors.targetFarSurface, text: colors.targetFar };
  }
}

const TRACK_HEIGHT = 4;
const DOT_SIZE = 10;
const DOT_RING = 2;
const TICK_WIDTH = 2;
const TICK_HEIGHT = 10;

export type TargetDistanceBarProps = {
  /** 0 = the start price (left), 1 = the target (right). Clamped; NaN → 0. */
  fraction: number;
  state: TargetProgressState;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

export function clampTargetFraction(fraction: number): number {
  return Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
}

/**
 * Start price → target: a 4pt track filled in the state color up to a dot at
 * today's price, with a tick marking the target at the right end.
 */
export function TargetDistanceBar({
  fraction,
  state,
  accessibilityLabel,
  style,
  testID = 'target-distance-bar',
}: TargetDistanceBarProps) {
  const theme = useSpotlightTheme();
  const palette = targetStatePalette(theme.colors, state);
  const value = clampTargetFraction(fraction);
  const percent = `${value * 100}%` as const;

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      accessible={accessibilityLabel ? true : undefined}
      style={[styles.root, style]}
      testID={testID}
    >
      <View style={[styles.track, { backgroundColor: theme.colors.gray200 }]} testID={`${testID}-track`}>
        <View style={[styles.fill, { backgroundColor: palette.fill, width: percent }]} testID={`${testID}-fill`} />
      </View>
      <View style={[styles.tick, { backgroundColor: theme.colors.gray600 }]} testID={`${testID}-target`} />
      {/* The dot rides a rail inset by half a dot, so it never overhangs the ends. */}
      <View pointerEvents="none" style={styles.rail}>
        <View
          style={[
            styles.dot,
            { backgroundColor: palette.fill, borderColor: theme.colors.gray0, left: percent },
          ]}
          testID={`${testID}-dot`}
        />
      </View>
    </View>
  );
}

export type TargetProgressRingProps = {
  /** 0 = start price (empty), 1 = at the target (full). Clamped; NaN → 0. */
  fraction: number;
  state: TargetProgressState;
  /** Outer diameter in pt. Default 14. */
  size?: number;
  testID?: string;
};

const RING_STROKE = 2;

/**
 * The list-row read of `TargetDistanceBar`: a small ring filled clockwise from
 * 12 o'clock in the state color over a gray200 track. Decorative — the row
 * carries the words. Test ids `${testID}` and `${testID}-fill`.
 */
export function TargetProgressRing({
  fraction,
  state,
  size = 14,
  testID = 'target-progress-ring',
}: TargetProgressRingProps) {
  const theme = useSpotlightTheme();
  const palette = targetStatePalette(theme.colors, state);
  const value = clampTargetFraction(fraction);
  const radius = (size - RING_STROKE) / 2;
  const circumference = 2 * Math.PI * radius;
  const center = size / 2;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ height: size, width: size }}
      testID={testID}
    >
      <Svg height={size} width={size}>
        <Circle cx={center} cy={center} fill="none" r={radius} stroke={theme.colors.gray200} strokeWidth={RING_STROKE} />
        {value > 0 ? (
          <Circle
            cx={center}
            cy={center}
            fill="none"
            r={radius}
            stroke={palette.fill}
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={circumference * (1 - value)}
            strokeLinecap={value < 1 ? 'round' : 'butt'}
            strokeWidth={RING_STROKE}
            testID={`${testID}-fill`}
            transform={`rotate(-90 ${center} ${center})`}
          />
        ) : null}
      </Svg>
    </View>
  );
}

export type TargetStatePillProps = {
  state: TargetProgressState;
  label: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/** Compact state chip ("At target", "Close") on the state's surface color. */
export function TargetStatePill({ state, label, style, testID }: TargetStatePillProps) {
  const theme = useSpotlightTheme();
  const palette = targetStatePalette(theme.colors, state);
  return (
    <View style={[styles.pill, { backgroundColor: palette.surface }, style]} testID={testID}>
      <AppText numberOfLines={1} style={{ color: palette.text }} variant="chipLabel">
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  dot: {
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    borderWidth: DOT_RING,
    height: DOT_SIZE,
    marginLeft: -DOT_SIZE / 2,
    position: 'absolute',
    top: 0,
    width: DOT_SIZE,
  },
  fill: {
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    height: TRACK_HEIGHT,
  },
  pill: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    flexDirection: 'row',
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  rail: {
    bottom: 0,
    left: DOT_SIZE / 2,
    position: 'absolute',
    right: DOT_SIZE / 2,
    top: 0,
  },
  root: {
    height: DOT_SIZE,
    justifyContent: 'center',
  },
  tick: {
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    height: TICK_HEIGHT,
    position: 'absolute',
    right: 0,
    top: (DOT_SIZE - TICK_HEIGHT) / 2,
    width: TICK_WIDTH,
  },
  track: {
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    height: TRACK_HEIGHT,
    overflow: 'hidden',
  },
});
