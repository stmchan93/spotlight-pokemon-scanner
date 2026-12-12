import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, useWindowDimensions } from 'react-native';
import { Gesture, type GestureType } from 'react-native-gesture-handler';
import { runOnJS, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { useTabPagerLock, useTabPagerPage } from '@/components/tab-pager/tab-pager-page-context';

/** Same one-decision thresholds as the outer strip (`PAGER_ACTIVATE_X` / `PAGER_FAIL_Y`). */
const BACK_ACTIVATE_X = 8;
const BACK_FAIL_Y = 10;
/** A guard stamp this close to our own touch-down belongs to the same touch. */
const BACK_GUARD_WINDOW_MS = 50;
/** Past this share of the width, or this rightward fling (pt/s), the release goes back. */
const BACK_COMMIT_FRACTION = 0.3;
const BACK_COMMIT_VELOCITY = 500;
const BACK_SLIDE_MS = 180;
const BACK_CANCEL_SPRING = { damping: 30, mass: 1, overshootClamping: true, stiffness: 260 } as const;

/**
 * A drill-down that lives INSIDE a tab page (Search's VIEW ALL / results,
 * Market Analytics' zoomed set) behaves like a pushed screen while `active`:
 *  - the outer tab strip stands down for this page, so a rightward swipe
 *    never switches tabs (owner, 2026-12-01);
 *  - a rightward horizontal drag anywhere on it follows the finger and, on
 *    release past 30% (or a fling), slides off and calls `onBack` — the
 *    iOS interactive back; a leftward drag does nothing, as on a pushed screen;
 *  - Android's hardware back calls `onBack`.
 * Guarded views (`PageSwipeGuard` chip rows, a scrubbing chart) keep their
 * touches, exactly as they do against the strip. Outside the pager (a sheet,
 * the dev-screen host) only the hardware back applies.
 */
export function useInPageBack(active: boolean, onBack: () => void): {
  /** Attach with a `GestureDetector` around the drill-down's root view. Null outside the tab pager. */
  gesture: GestureType | null;
  /** Slides the drill-down with the finger; put it on that same root (a Reanimated view). */
  style: { transform: { translateX: number }[] };
} {
  const api = useTabPagerPage();
  useTabPagerLock(active);

  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onBackRef.current();
      return true;
    });
    return () => sub.remove();
  }, [active]);

  const { width } = useWindowDimensions();
  const translateX = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const downAt = useSharedValue(0);
  const decided = useSharedValue(false);
  const activationTx = useSharedValue(0);
  const fallbackGuardedAt = useSharedValue(0);
  const fallbackGuardedStep = useSharedValue(0);
  const guardedAt = api?.guardedAt ?? fallbackGuardedAt;
  const guardedStep = api?.guardedStep ?? fallbackGuardedStep;
  const inPager = api != null;

  // The slid-off view snaps home in the same commit that swaps in what was behind it.
  const [backs, setBacks] = useState(0);
  useLayoutEffect(() => {
    translateX.value = 0;
  }, [backs, translateX]);
  const goBack = useCallback(() => {
    onBackRef.current();
    setBacks((count) => count + 1);
  }, []);

  const gesture = useMemo(() => {
    if (!inPager) {
      return null;
    }
    // Worklets do not capture module constants: copy them in.
    const activateX = BACK_ACTIVATE_X;
    const failY = BACK_FAIL_Y;
    const guardWindow = BACK_GUARD_WINDOW_MS;
    const commitDistance = width * BACK_COMMIT_FRACTION;
    const commitVelocity = BACK_COMMIT_VELOCITY;
    const slideMs = BACK_SLIDE_MS;
    const cancelSpring = BACK_CANCEL_SPRING;
    const pageWidth = width;
    return Gesture.Pan()
      .manualActivation(true)
      .enabled(active)
      .failOffsetY([-failY, failY])
      .onTouchesDown((event, stateManager) => {
        'worklet';
        const touch = event.changedTouches[0];
        if (!touch || event.numberOfTouches > 1) {
          stateManager.fail();
          return;
        }
        startX.value = touch.absoluteX;
        startY.value = touch.absoluteY;
        downAt.value = Date.now();
        decided.value = false;
      })
      .onTouchesMove((event, stateManager) => {
        'worklet';
        if (decided.value) {
          return;
        }
        const touch = event.allTouches[0];
        if (!touch || event.numberOfTouches > 1) {
          decided.value = true;
          stateManager.fail();
          return;
        }
        const dx = touch.absoluteX - startX.value;
        const dy = touch.absoluteY - startY.value;
        if (Math.abs(dx) < activateX) {
          if (Math.abs(dy) >= failY) {
            decided.value = true;
            stateManager.fail();
          }
          return;
        }
        decided.value = true;
        // A `next`-only guard (a delete-swipe row) leaves rightward drags free.
        const guarded = guardedAt.value >= downAt.value - guardWindow && guardedStep.value === 0;
        if (dx <= 0 || Math.abs(dx) <= Math.abs(dy) || guarded) {
          stateManager.fail();
          return;
        }
        stateManager.activate();
      })
      .onStart((event) => {
        'worklet';
        activationTx.value = event.translationX;
      })
      .onUpdate((event) => {
        'worklet';
        translateX.value = Math.max(0, event.translationX - activationTx.value);
      })
      .onEnd((event, success) => {
        'worklet';
        if (success && (translateX.value > commitDistance || event.velocityX > commitVelocity)) {
          translateX.value = withTiming(pageWidth, { duration: slideMs }, (finished) => {
            if (finished) {
              runOnJS(goBack)();
            }
          });
          return;
        }
        translateX.value = withSpring(0, cancelSpring);
      });
  }, [active, activationTx, decided, downAt, goBack, guardedAt, guardedStep, inPager, startX, startY, translateX, width]);

  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  return { gesture, style };
}
