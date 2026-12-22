import { useEffect, useRef } from 'react';
import { Heart } from 'iconoir-react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

// The "lively" bounce from the original HeartToggle (e338ab2c), plus a small hop.
const SCALE_FRAMES = [1.4, 0.9, 1.06, 1];
const LIFT_FRAMES = [-6, 1, -1, 0];
const FRAME_MS = 115;

const playFrames = (frames: number[]) =>
  withSequence(
    ...frames.map((target) => withTiming(target, { duration: FRAME_MS, easing: Easing.out(Easing.ease) })),
  );

export type BouncyHeartProps = {
  /** Bump to bounce. Not derived from `liked`, which also flips when saved likes load. */
  bounceKey: number;
  color: string;
  liked: boolean;
  size: number;
  strokeWidth: number;
  testID?: string;
};

/**
 * The like heart: fills with `color` when liked and hops when `bounceKey` changes.
 * Same code path on iOS and Android; Reanimated skips the motion under Reduce Motion.
 */
export function BouncyHeart({ bounceKey, color, liked, size, strokeWidth, testID }: BouncyHeartProps) {
  const lastKeyRef = useRef(bounceKey);
  const scale = useSharedValue(1);
  const lift = useSharedValue(0);

  useEffect(() => {
    if (lastKeyRef.current === bounceKey) {
      return;
    }
    lastKeyRef.current = bounceKey;
    scale.value = playFrames(SCALE_FRAMES);
    lift.value = playFrames(LIFT_FRAMES);
  }, [bounceKey, lift, scale]);

  useEffect(
    () => () => {
      cancelAnimation(scale);
      cancelAnimation(lift);
    },
    [lift, scale],
  );

  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: lift.value }, { scale: scale.value }],
  }));

  return (
    <Animated.View style={style}>
      <Heart
        color={color}
        // The outline is a closed path, so filling it with the same color reads
        // as a single solid shape.
        fill={liked ? color : 'none'}
        height={size}
        strokeWidth={strokeWidth}
        testID={testID}
        width={size}
      />
    </Animated.View>
  );
}
