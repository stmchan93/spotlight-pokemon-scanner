import { type Ref, useImperativeHandle } from 'react';
import { StyleSheet, View } from 'react-native';
import Reanimated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { colors, radii } from '@spotlight/design-system';

import { CachedImage, imageCachePolicy } from '@/components/cached-image';
import { EkalightMark } from '@/components/ekalight-mark';
import type { PackCard } from '@/features/pack-rip/pack-rip-cards';

// Laid out at full size and scaled down in its slot, so the reveal stays sharp.
export const PACK_CARD_WIDTH = 252;
export const PACK_CARD_HEIGHT = 352;

export type PackCardPose = { rotate: number; scale: number; x: number; y: number };

export type PackCardHandle = {
  /** Shake in place, growing over `ms`. */
  charge: (ms: number, amount: number) => void;
  dim: (opacity: number) => void;
  flip: (extraTurns: number, ms: number) => void;
  launch: (from: { x: number; y: number }, to: PackCardPose, delayMs: number) => void;
  moveTo: (pose: PackCardPose, ms: number) => void;
  /** Land hard: start oversized and drop onto the pose. */
  slam: (pose: PackCardPose, fromScale: number) => void;
};

export function PackRipCard({ card, ref }: { card: PackCard; ref: Ref<PackCardHandle> }) {
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const scale = useSharedValue(0);
  const rotate = useSharedValue(0);
  const jitter = useSharedValue(0);
  const jitterPhase = useSharedValue(0);
  const flip = useSharedValue(0);
  const opacity = useSharedValue(0);

  useImperativeHandle(ref, () => ({
    charge: (ms, amount) => {
      jitter.value = withTiming(amount, { duration: ms, easing: Easing.in(Easing.quad) });
      jitterPhase.value = withRepeat(withTiming(jitterPhase.value + Math.PI * 2, { duration: 90, easing: Easing.linear }), Math.ceil(ms / 90));
    },
    dim: (value) => {
      opacity.value = withTiming(value, { duration: 260 });
    },
    flip: (extraTurns, ms) => {
      jitter.value = 0;
      flip.value = withTiming(180 + extraTurns * 360, { duration: ms, easing: Easing.out(Easing.cubic) });
    },
    launch: (from, to, delayMs) => {
      x.value = from.x;
      y.value = from.y;
      scale.value = 0.1;
      opacity.value = withDelay(delayMs, withTiming(1, { duration: 60 }));
      const spring = { damping: 13, mass: 0.8, stiffness: 95 };
      x.value = withDelay(delayMs, withSpring(to.x, spring));
      y.value = withDelay(delayMs, withSpring(to.y, spring));
      rotate.value = withDelay(delayMs, withSequence(withTiming(to.rotate + 200, { duration: 1 }), withSpring(to.rotate, { damping: 15, stiffness: 80 })));
      scale.value = withDelay(delayMs, withSequence(withTiming(to.scale * 1.4, { duration: 220 }), withSpring(to.scale, spring)));
    },
    moveTo: (pose, ms) => {
      const config = { duration: ms, easing: Easing.out(Easing.cubic) };
      x.value = withTiming(pose.x, config);
      y.value = withTiming(pose.y, config);
      scale.value = withTiming(pose.scale, config);
      rotate.value = withTiming(pose.rotate, config);
    },
    slam: (pose, fromScale) => {
      scale.value = withSequence(
        withTiming(fromScale, { duration: 1 }),
        withTiming(pose.scale, { duration: 420, easing: Easing.out(Easing.exp) }),
      );
    },
  }), [flip, jitter, jitterPhase, opacity, rotate, scale, x, y]);

  const poseStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [
      { translateX: x.value + Math.sin(jitterPhase.value) * jitter.value },
      { translateY: y.value + Math.cos(jitterPhase.value * 1.7) * jitter.value },
      { rotate: `${rotate.value + Math.sin(jitterPhase.value * 1.3) * jitter.value * 0.3}deg` },
      { scale: scale.value },
    ],
  }));
  const backStyle = useAnimatedStyle(() => ({
    transform: [{ perspective: 1200 }, { rotateY: `${flip.value}deg` }],
  }));
  const frontStyle = useAnimatedStyle(() => ({
    transform: [{ perspective: 1200 }, { rotateY: `${flip.value + 180}deg` }],
  }));

  return (
    <Reanimated.View pointerEvents="none" style={[styles.card, poseStyle]}>
      <Reanimated.View style={[styles.face, styles.back, backStyle]}>
        <View style={styles.backGlow} />
        <EkalightMark color={colors.gray0} height={111} width={120} />
      </Reanimated.View>
      <Reanimated.View style={[styles.face, frontStyle]}>
        <CachedImage
          accessibilityIgnoresInvertColors
          cachePolicy={imageCachePolicy.hero}
          source={{ uri: card.imageUrl }}
          style={StyleSheet.absoluteFill}
        />
      </Reanimated.View>
    </Reanimated.View>
  );
}

const styles = StyleSheet.create({
  back: {
    alignItems: 'center',
    backgroundColor: colors.brandStrong,
    borderColor: colors.gray900,
    borderWidth: 9,
    justifyContent: 'center',
  },
  backGlow: {
    backgroundColor: colors.purple300,
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    height: 190,
    opacity: 0.4,
    position: 'absolute',
    width: 190,
  },
  card: {
    height: PACK_CARD_HEIGHT,
    left: -PACK_CARD_WIDTH / 2,
    position: 'absolute',
    top: -PACK_CARD_HEIGHT / 2,
    width: PACK_CARD_WIDTH,
  },
  face: {
    ...StyleSheet.absoluteFillObject,
    backfaceVisibility: 'hidden',
    borderCurve: 'continuous',
    borderRadius: radii.md,
    overflow: 'hidden',
  },
});
