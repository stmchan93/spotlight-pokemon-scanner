import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { useSpotlightTheme } from '../theme';

type SwitchProps = {
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

// Figma 7108:40233 / 7174:10568 — 48×24 track, 21pt knob, 1.5pt inset.
const TRACK_WIDTH = 48;
const TRACK_HEIGHT = 24;
const KNOB_INSET = 1.5;
const KNOB_SIZE = TRACK_HEIGHT - KNOB_INSET * 2;
const KNOB_TRAVEL = TRACK_WIDTH - KNOB_SIZE - KNOB_INSET * 2;

/**
 * Compact monochrome on/off switch: gray/900 track when on, gray/500 at 50%
 * when off, white knob. Controlled — the parent owns `value`.
 */
export function Switch({
  value,
  onValueChange,
  disabled = false,
  accessibilityLabel,
  style,
  testID,
}: SwitchProps) {
  const theme = useSpotlightTheme();
  const progress = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: value ? 1 : 0,
      duration: 160,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, value]);

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      hitSlop={10}
      onPress={() => onValueChange(!value)}
      style={[{ opacity: disabled ? 0.4 : 1 }, style]}
      testID={testID}
    >
      <Animated.View
        style={[
          styles.track,
          {
            backgroundColor: progress.interpolate({
              inputRange: [0, 1],
              outputRange: [theme.colors.gray500, theme.colors.gray900],
            }),
            opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }),
          },
        ]}
      />
      <Animated.View
        style={[
          styles.knob,
          {
            backgroundColor: theme.colors.gray0,
            transform: [
              { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, KNOB_TRAVEL] }) },
            ],
          },
        ]}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  knob: {
    borderCurve: 'continuous',
    borderRadius: KNOB_SIZE / 2,
    height: KNOB_SIZE,
    left: KNOB_INSET,
    position: 'absolute',
    top: KNOB_INSET,
    width: KNOB_SIZE,
  },
  track: {
    borderCurve: 'continuous',
    borderRadius: TRACK_HEIGHT / 2,
    height: TRACK_HEIGHT,
    width: TRACK_WIDTH,
  },
});
