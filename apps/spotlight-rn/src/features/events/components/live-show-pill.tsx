import { useRouter } from 'expo-router';
import { NavArrowRight, Xmark } from 'iconoir-react-native';
import { useEffect } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import {
  GlassSurface,
  Text,
  borderWidths,
  frostStyle,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { LIVE_SHOW_PILL_HEIGHT, type LiveShowPill as LiveShowPillState } from '@/features/events/hooks/use-live-show-pill';
import { useReduceMotion } from '@/features/scanner/use-reduce-motion';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

const DOT_SIZE = spacing.xxs;
const CHEVRON_SIZE = 16;
const CLOSE_GLYPH = 16;
const CLOSE_TAP = 28;
const DIVIDER_HEIGHT = 20;
// Approved mockup metrics with no matching token.
const ROW_GAP = 10;
const PAD_LEFT = 14;
export const LIVE_SHOW_CHIP_HEIGHT = 28;
const CHIP_DOT = 6;
const CHIP_PAD_X = 10;
const CHIP_GAP = 6;
const PULSE_MS = 900;
const PULSE_LOW = 0.35;

function PulseDot({ color, size = DOT_SIZE }: { color: string; size?: number }) {
  const reduceMotion = useReduceMotion();
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (reduceMotion) {
      cancelAnimation(opacity);
      opacity.value = 1;
      return undefined;
    }
    opacity.value = withRepeat(
      withSequence(withTiming(PULSE_LOW, { duration: PULSE_MS }), withTiming(1, { duration: PULSE_MS })),
      -1,
    );
    return () => cancelAnimation(opacity);
  }, [opacity, reduceMotion]);
  const animated = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      style={[styles.dot, { backgroundColor: color, borderRadius: size / 2, height: size, width: size }, animated]}
    />
  );
}

type LiveShowPillProps = {
  pill: LiveShowPillState;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/** Full-width frosted "LIVE · <show> · Map & feed" pill; tap opens the show, ✕ collapses it to the chip for today. */
export function LiveShowPill({ pill, style, testID = 'live-show-pill' }: LiveShowPillProps) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const frost = frostStyle(theme, 'onLight');
  const { show } = pill;
  if (!pill.visible || !show) {
    return null;
  }

  const open = () => {
    capturePostHogEvent(AnalyticsEvent.liveShowPillTapped, { event_id: show.id });
    router.push({ pathname: '/events/[eventId]', params: { eventId: show.id } } as never);
  };

  return (
    <View style={style} testID={testID}>
      <GlassSurface
        fallbackColor={frost.fallback}
        glassColorScheme="light"
        glassEffectStyle="regular"
        glassTintColor={frost.tint}
        style={[styles.shell, { borderColor: theme.colors.gray200, borderWidth: borderWidths.containerRule }]}
      >
        <Pressable
          accessibilityHint="Opens the show's map and feed"
          accessibilityLabel={`Live now: ${show.shortTitle}`}
          accessibilityRole="button"
          onPress={open}
          style={({ pressed }) => [styles.main, { opacity: pressed ? 0.7 : 1 }]}
          testID={`${testID}-open`}
        >
          <PulseDot color={theme.colors.purple500} />
          <Text style={[theme.typography.captionStrong, { color: theme.colors.purple500 }]}>LIVE</Text>
          <Text
            ellipsizeMode="tail"
            numberOfLines={1}
            style={[theme.typography.captionMedium, styles.title, { color: theme.colors.gray900 }]}
            testID={`${testID}-title`}
          >
            {`${show.shortTitle} · Map & feed`}
          </Text>
          <NavArrowRight color={theme.colors.gray600} height={CHEVRON_SIZE} width={CHEVRON_SIZE} />
        </Pressable>
        <View style={[styles.divider, { backgroundColor: theme.colors.gray200 }]} />
        <Pressable
          accessibilityLabel="Hide for today"
          accessibilityRole="button"
          hitSlop={spacing.xxs}
          onPress={pill.dismiss}
          style={styles.close}
          testID={`${testID}-dismiss`}
        >
          <Xmark color={theme.colors.gray600} height={CLOSE_GLYPH} width={CLOSE_GLYPH} />
        </Pressable>
      </GlassSurface>
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: LIVE_SHOW_PILL_HEIGHT / 2,
    flexDirection: 'row',
    gap: ROW_GAP,
    height: LIVE_SHOW_PILL_HEIGHT,
    overflow: 'hidden',
    paddingLeft: PAD_LEFT,
    paddingRight: spacing.xxs,
  },
  main: {
    alignItems: 'center',
    alignSelf: 'stretch',
    flex: 1,
    flexDirection: 'row',
    gap: ROW_GAP,
  },
  dot: {
    borderCurve: 'continuous',
    borderRadius: DOT_SIZE / 2,
    height: DOT_SIZE,
    width: DOT_SIZE,
  },
  title: {
    flex: 1,
    minWidth: 0,
  },
  divider: {
    height: DIVIDER_HEIGHT,
    width: 1,
  },
  close: {
    alignItems: 'center',
    height: CLOSE_TAP,
    justifyContent: 'center',
    width: CLOSE_TAP,
  },
});

/**
 * The red "● LIVE" chip a ✕'d pill collapses to, beside a tab's top buttons.
 * A tap opens the show and brings the full pill back for today.
 */
export function LiveShowChip({ pill, style, testID = 'live-show-chip' }: LiveShowPillProps) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const { show } = pill;
  if (!pill.collapsed || !show) {
    return null;
  }

  const open = () => {
    capturePostHogEvent(AnalyticsEvent.liveShowChipTapped, { event_id: show.id });
    pill.expand();
    router.push({ pathname: '/events/[eventId]', params: { eventId: show.id } } as never);
  };

  return (
    <Pressable
      accessibilityLabel={`${show.shortTitle} is live. Open show`}
      accessibilityRole="button"
      hitSlop={spacing.xxs}
      onPress={open}
      style={({ pressed }) => [
        chipStyles.chip,
        { backgroundColor: theme.colors.red500, opacity: pressed ? 0.8 : 1 },
        style,
      ]}
      testID={testID}
    >
      <PulseDot color={theme.colors.gray0} size={CHIP_DOT} />
      <Text style={[theme.typography.captionMedium, { color: theme.colors.gray0 }]}>LIVE</Text>
    </Pressable>
  );
}

const chipStyles = StyleSheet.create({
  chip: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: LIVE_SHOW_CHIP_HEIGHT / 2,
    flexDirection: 'row',
    gap: CHIP_GAP,
    height: LIVE_SHOW_CHIP_HEIGHT,
    paddingHorizontal: CHIP_PAD_X,
  },
});
