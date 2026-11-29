import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { EditPencil, Trash } from 'iconoir-react-native';
import * as Haptics from 'expo-haptics';
import { type LayoutChangeEvent, Pressable, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { spacing, Text, useSpotlightTheme } from '@spotlight/design-system';

import { usePagerTouchGuardGesture } from '@/components/tab-pager/tab-pager-page-context';
import {
  clampWatchlistSwipe,
  resolveWatchlistSwipeRelease,
  watchlistSwipeActionWidth,
  watchlistSwipeArmedSide,
  watchlistSwipeCoordinator,
  watchlistSwipeOpenOffset,
  watchlistSwipeRemoveDistance,
  type WatchlistSwipeSide,
} from './watchlist-swipe';

// Same 10pt gate as the scanner tray / Wishlist rows: clear horizontal intent
// activates, a vertical wobble fails the pan so the list keeps scrolling.
const activeOffsetX = 10;
const failOffsetY = 10;
const snapSpring = { damping: 22, stiffness: 260, mass: 0.6 } as const;
const commitSlideMs = 180;
// If the parent keeps the row after Remove (undo, failed write), bring it back.
const removedRowReturnDelayMs = 400;

export type WatchlistSwipeRowProps = {
  children: ReactNode;
  /** Full swipe LEFT, or tap on the revealed Remove action. */
  onRemove: () => void;
  /** Full swipe RIGHT, or tap on the revealed Set/Edit target action. */
  onEditTarget: () => void;
  /** Picks the right-swipe label: "Edit target" vs "Set target". */
  hasTarget: boolean;
  /** Edit mode etc.: no gesture, no actions, children render as-is. */
  disabled?: boolean;
  /** Also the row's identity for the one-open-row coordinator. */
  testID: string;
};

function WatchlistSwipeRowInner({
  children,
  disabled = false,
  hasTarget,
  onEditTarget,
  onRemove,
  testID,
}: WatchlistSwipeRowProps) {
  const theme = useSpotlightTheme();
  const translateX = useSharedValue(0);
  const startX = useSharedValue(0);
  const rowWidth = useSharedValue(0);
  // 0 none, -1 remove armed, 1 target armed — compared on the UI thread so the
  // haptic fires once per threshold crossing, not every frame.
  const armed = useSharedValue(0);
  // JS mirror of the resting state: gates the action buttons (an off-screen
  // Remove must not be reachable by a screen reader or a stray tap).
  const [openSide, setOpenSide] = useState<WatchlistSwipeSide | null>(null);
  const targetLabel = hasTarget ? 'Edit target' : 'Set target';

  const onRemoveRef = useRef(onRemove);
  const onEditTargetRef = useRef(onEditTarget);
  onRemoveRef.current = onRemove;
  onEditTargetRef.current = onEditTarget;

  const close = useCallback(() => {
    translateX.value = withSpring(0, snapSpring);
    armed.value = 0;
    setOpenSide(null);
    watchlistSwipeCoordinator.didClose(testID);
  }, [armed, testID, translateX]);

  // --- JS-side handlers. Everything below is reached from worklets via runOnJS
  // (a direct JS call from a UI-thread gesture callback crashes on swipe).
  const handleArmedChange = useCallback((nowArmed: boolean) => {
    if (nowArmed) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    } else {
      void Haptics.selectionAsync().catch(() => {});
    }
  }, []);

  const handleOpened = useCallback((side: WatchlistSwipeSide) => {
    setOpenSide(side);
    watchlistSwipeCoordinator.didOpen(testID, close);
  }, [close, testID]);

  const handleClosed = useCallback(() => {
    setOpenSide(null);
    watchlistSwipeCoordinator.didClose(testID);
  }, [testID]);

  const handleCommit = useCallback((side: WatchlistSwipeSide) => {
    setOpenSide(null);
    watchlistSwipeCoordinator.didClose(testID);
    if (side === 'remove') {
      onRemoveRef.current();
      translateX.value = withDelay(removedRowReturnDelayMs, withTiming(0, { duration: 0 }));
    } else {
      onEditTargetRef.current();
    }
  }, [testID, translateX]);

  const handleTouchBegan = useCallback(() => {
    watchlistSwipeCoordinator.touchBegan(testID);
  }, [testID]);

  const handleTouchEnded = useCallback(() => {
    watchlistSwipeCoordinator.touchEnded(testID);
  }, [testID]);

  // Rows reveal BOTH ways, so a horizontal drag that starts on one never moves
  // the outer bottom-tab strip (RNGH). The inner Watchlist/Market pager is a
  // PanResponder and needs `watchlistSwipeCoordinator.isRowTouchActive` in its
  // `shouldStandDown` (see the integration note in the coordinator).
  const pagerGuard = usePagerTouchGuardGesture('both');

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .withTestId(`${testID}-pan`)
      .enabled(!disabled)
      .activeOffsetX([-activeOffsetX, activeOffsetX])
      .failOffsetY([-failOffsetY, failOffsetY])
      .onBegin(() => {
        runOnJS(handleTouchBegan)();
      })
      .onStart(() => {
        startX.value = translateX.value;
      })
      .onUpdate((event) => {
        const next = clampWatchlistSwipe(startX.value + event.translationX, rowWidth.value);
        translateX.value = next;
        const side = watchlistSwipeArmedSide(next, rowWidth.value);
        const nextArmed = side === 'remove' ? -1 : side === 'target' ? 1 : 0;
        if (nextArmed !== armed.value) {
          armed.value = nextArmed;
          runOnJS(handleArmedChange)(nextArmed !== 0);
        }
      })
      .onEnd((event) => {
        const release = resolveWatchlistSwipeRelease(translateX.value, event.velocityX, rowWidth.value);
        armed.value = 0;
        if (release.kind === 'commit') {
          if (release.side === 'remove') {
            translateX.value = withTiming(-watchlistSwipeRemoveDistance(rowWidth.value), { duration: commitSlideMs }, (finished) => {
              if (finished) {
                runOnJS(handleCommit)('remove');
              }
            });
          } else {
            // Target opens a sheet: the row snaps home and stays.
            translateX.value = withSpring(0, snapSpring);
            runOnJS(handleCommit)('target');
          }
          return;
        }
        if (release.kind === 'open') {
          translateX.value = withSpring(watchlistSwipeOpenOffset(release.side), snapSpring);
          runOnJS(handleOpened)(release.side);
          return;
        }
        translateX.value = withSpring(0, snapSpring);
        runOnJS(handleClosed)();
      })
      .onFinalize(() => {
        runOnJS(handleTouchEnded)();
      });
    return pagerGuard ? Gesture.Simultaneous(pan, pagerGuard) : pan;
  }, [
    armed,
    disabled,
    handleArmedChange,
    handleClosed,
    handleCommit,
    handleOpened,
    handleTouchBegan,
    handleTouchEnded,
    pagerGuard,
    rowWidth,
    startX,
    testID,
    translateX,
  ]);

  // Recycled cell now shows another entry: snap shut without animating.
  const idRef = useRef(testID);
  useLayoutEffect(() => {
    if (idRef.current === testID) {
      return;
    }
    watchlistSwipeCoordinator.didClose(idRef.current);
    idRef.current = testID;
    translateX.value = 0;
    armed.value = 0;
    setOpenSide(null);
  }, [armed, testID, translateX]);

  useEffect(() => {
    if (disabled) {
      translateX.value = 0;
      setOpenSide(null);
      watchlistSwipeCoordinator.didClose(testID);
    }
  }, [disabled, testID, translateX]);

  useEffect(() => () => {
    watchlistSwipeCoordinator.didClose(idRef.current);
    watchlistSwipeCoordinator.touchEnded(idRef.current);
  }, []);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    rowWidth.value = event.nativeEvent.layout.width;
  }, [rowWidth]);

  const handleRemovePress = useCallback(() => {
    translateX.value = withTiming(-watchlistSwipeRemoveDistance(rowWidth.value), { duration: commitSlideMs }, (finished) => {
      if (finished) {
        runOnJS(handleCommit)('remove');
      }
    });
  }, [handleCommit, rowWidth, translateX]);

  const handleTargetPress = useCallback(() => {
    close();
    onEditTargetRef.current();
  }, [close]);

  const handleAccessibilityAction = useCallback((event: { nativeEvent: { actionName: string } }) => {
    if (event.nativeEvent.actionName === 'remove') {
      onRemoveRef.current();
    } else if (event.nativeEvent.actionName === 'editTarget') {
      onEditTargetRef.current();
    }
  }, []);

  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));
  // Only the side being uncovered is drawn, so the two fills never bleed into
  // each other mid-swipe.
  const removeUnderlayStyle = useAnimatedStyle(() => ({
    opacity: translateX.value < 0 ? 1 : 0,
  }));
  const targetUnderlayStyle = useAnimatedStyle(() => ({
    opacity: translateX.value > 0 ? 1 : 0,
  }));

  if (disabled) {
    return <View testID={testID}>{children}</View>;
  }

  const removeOpen = openSide === 'remove';
  const targetOpen = openSide === 'target';

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessibilityActions={[
          { name: 'remove', label: 'Remove' },
          { name: 'editTarget', label: targetLabel },
        ]}
        collapsable={false}
        onAccessibilityAction={handleAccessibilityAction}
        onLayout={handleLayout}
        style={styles.shell}
        testID={testID}
      >
        <Animated.View
          pointerEvents="box-none"
          style={[styles.underlay, styles.underlayTarget, { backgroundColor: theme.colors.brandStrong }, targetUnderlayStyle]}
          testID={`${testID}-target-underlay`}
        >
          <Pressable
            accessibilityElementsHidden={!targetOpen}
            accessibilityLabel={targetLabel}
            accessibilityRole="button"
            accessibilityState={{ disabled: !targetOpen }}
            importantForAccessibility={targetOpen ? 'auto' : 'no-hide-descendants'}
            onPress={targetOpen ? handleTargetPress : undefined}
            style={({ pressed }) => [styles.action, pressed ? styles.actionPressed : null]}
            testID={`${testID}-target-action`}
          >
            <EditPencil color={theme.colors.gray0} height={20} width={20} />
            <Text style={[theme.typography.captionMedium, { color: theme.colors.gray0 }]}>{targetLabel}</Text>
          </Pressable>
        </Animated.View>
        <Animated.View
          pointerEvents="box-none"
          style={[styles.underlay, styles.underlayRemove, { backgroundColor: theme.colors.dangerStrong }, removeUnderlayStyle]}
          testID={`${testID}-remove-underlay`}
        >
          <Pressable
            accessibilityElementsHidden={!removeOpen}
            accessibilityLabel="Remove"
            accessibilityRole="button"
            accessibilityState={{ disabled: !removeOpen }}
            importantForAccessibility={removeOpen ? 'auto' : 'no-hide-descendants'}
            onPress={removeOpen ? handleRemovePress : undefined}
            style={({ pressed }) => [styles.action, pressed ? styles.actionPressed : null]}
            testID={`${testID}-remove-action`}
          >
            <Trash color={theme.colors.gray0} height={20} width={20} />
            <Text style={[theme.typography.captionMedium, { color: theme.colors.gray0 }]}>Remove</Text>
          </Pressable>
        </Animated.View>
        <Animated.View style={[styles.content, { backgroundColor: theme.colors.gray0 }, contentStyle]}>
          {children}
          {/* While open, a tap on the row closes it rather than opening the card. */}
          {openSide ? (
            <Pressable
              accessibilityLabel="Close row actions"
              onPress={close}
              style={StyleSheet.absoluteFill}
              testID={`${testID}-close-overlay`}
            />
          ) : null}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

export const WatchlistSwipeRow = memo(WatchlistSwipeRowInner);

const styles = StyleSheet.create({
  action: {
    alignItems: 'center',
    gap: spacing.xxxs,
    height: '100%',
    justifyContent: 'center',
    width: watchlistSwipeActionWidth,
  },
  actionPressed: {
    opacity: 0.8,
  },
  content: {
    width: '100%',
  },
  shell: {
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  underlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    flexDirection: 'row',
  },
  underlayRemove: {
    justifyContent: 'flex-end',
  },
  underlayTarget: {
    justifyContent: 'flex-start',
  },
});
