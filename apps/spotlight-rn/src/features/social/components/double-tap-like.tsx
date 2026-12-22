import { useCallback, useRef, type ReactNode } from 'react';
import { Pressable } from 'react-native';

/** Two taps within this window count as a double tap (Instagram feels ~300ms). */
export const DOUBLE_TAP_MS = 300;

/**
 * A post photo you double-tap to like. Nothing plays over the photo: the heart
 * in the metrics row bounces instead (owner 2026-12-22). A single tap does nothing.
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
  const lastTapRef = useRef(0);

  const handlePress = useCallback(() => {
    const now = Date.now();
    if (now - lastTapRef.current <= DOUBLE_TAP_MS) {
      lastTapRef.current = 0;
      onDoubleTap();
      return;
    }
    lastTapRef.current = now;
  }, [onDoubleTap]);

  return (
    <Pressable accessibilityHint="Double-tap to like" accessibilityRole="image" onPress={handlePress} testID={testID}>
      {children}
    </Pressable>
  );
}
