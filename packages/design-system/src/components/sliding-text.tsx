import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import { MAX_FONT_SIZE_MULTIPLIER } from '../tokens';
import { useSystemReduceMotion } from './use-rotating-placeholder';

export const SLIDING_TEXT_DURATION_MS = 320;

type SlidingTextProps = {
  text: string;
  /** Typography + colour for the line. */
  textStyle?: StyleProp<TextStyle>;
  /** Layout for the clipping box (flex, margins). */
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * One line of text that, when `text` changes, slides the old line down and out
 * while the new one slides down into place (the rotating search hints). Reduce
 * Motion swaps instantly.
 */
export function SlidingText({ text, textStyle, style, testID }: SlidingTextProps) {
  const reduceMotion = useSystemReduceMotion();
  const [current, setCurrent] = useState(text);
  const [previous, setPrevious] = useState<string | null>(null);
  const [lineHeight, setLineHeight] = useState(0);
  const progress = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (text === current) {
      return;
    }
    if (reduceMotion) {
      setPrevious(null);
      setCurrent(text);
      return;
    }
    setPrevious(current);
    setCurrent(text);
    progress.setValue(0);
    Animated.timing(progress, {
      duration: SLIDING_TEXT_DURATION_MS,
      easing: Easing.out(Easing.cubic),
      toValue: 1,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        setPrevious(null);
      }
    });
    // `current` is read, not tracked: only a new `text` starts a slide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, reduceMotion]);

  const distance = lineHeight || 16;
  const onLayout = (event: LayoutChangeEvent) => setLineHeight(event.nativeEvent.layout.height);

  return (
    <View onLayout={onLayout} pointerEvents="none" style={[styles.clip, style]} testID={testID}>
      <Animated.Text
        maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
        numberOfLines={1}
        style={[
          textStyle,
          {
            opacity: progress,
            transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-distance, 0] }) }],
          },
        ]}
      >
        {current}
      </Animated.Text>
      {previous != null ? (
        <Animated.Text
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER}
          numberOfLines={1}
          style={[
            textStyle,
            styles.outgoing,
            {
              opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
              transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, distance] }) }],
            },
          ]}
          testID={testID ? `${testID}-outgoing` : undefined}
        >
          {previous}
        </Animated.Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  clip: {
    justifyContent: 'center',
    overflow: 'hidden',
  },
  outgoing: {
    left: 0,
    position: 'absolute',
    right: 0,
  },
});
