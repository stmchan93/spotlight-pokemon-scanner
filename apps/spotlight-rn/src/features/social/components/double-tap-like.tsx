import { useCallback, useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { HeartSolid } from 'iconoir-react-native';

import { useSpotlightTheme } from '@spotlight/design-system';

/** Two taps within this window count as a double tap (Instagram feels ~300ms). */
export const DOUBLE_TAP_MS = 300;
const HEART_SIZE = 96;

/**
 * A post photo you double-tap to like, like Instagram: a big red heart (the liked color) pops
 * over the photo. A double tap only ever likes (never unlikes); a single tap
 * does nothing.
 */
export function DoubleTapLike({
  children,
  onDoubleTap,
  testID,
}: {
  children: ReactNode;
  onDoubleTap: () => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  const lastTapRef = useRef(0);
  const scale = useSharedValue(0);
  const opacity = useSharedValue(0);

  const handlePress = useCallback(() => {
    const now = Date.now();
    if (now - lastTapRef.current <= DOUBLE_TAP_MS) {
      lastTapRef.current = 0;
      scale.value = withSequence(withSpring(1, { damping: 9, stiffness: 220 }), withDelay(350, withTiming(0, { duration: 180 })));
      opacity.value = withSequence(withTiming(1, { duration: 80 }), withDelay(450, withTiming(0, { duration: 180 })));
      onDoubleTap();
      return;
    }
    lastTapRef.current = now;
  }, [onDoubleTap, opacity, scale]);

  const heartStyle = useAnimatedStyle(() => ({ opacity: opacity.value, transform: [{ scale: scale.value }] }));

  return (
    <Pressable accessibilityHint="Double-tap to like" accessibilityRole="image" onPress={handlePress} testID={testID}>
      {children}
      <View pointerEvents="none" style={styles.overlay}>
        <Animated.View style={heartStyle} testID={`${testID}-heart`}>
          <HeartSolid color={theme.colors.red500} height={HEART_SIZE} width={HEART_SIZE} />
        </Animated.View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
