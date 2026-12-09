import {
  NavigationContext,
  TabActions,
  TabRouter,
  createNavigatorFactory,
  useNavigationBuilder,
  type DefaultNavigatorOptions,
  type Descriptor,
  type NavigationHelpers,
  type NavigationProp,
  type ParamListBase,
  type RouteProp,
  type TabActionHelpers,
  type TabNavigationState,
  type TabRouterOptions,
} from '@react-navigation/native';
import { withLayoutContext } from 'expo-router';
import { tabRouterOverride } from 'expo-router/build/layouts/TabRouter';
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState, InteractionManager, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Freeze } from 'react-freeze';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, {
  Easing,
  cancelAnimation,
  runOnJS,
  runOnUI,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withSpring,
  withTiming,
  type FrameInfo,
} from 'react-native-reanimated';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors } from '@spotlight/design-system';

import {
  AppTabBar,
  getAppTabBarHeight,
  useTabBarBottomInset,
  type TabBarTapRoute,
  type TabBarTapSlide,
} from '@/components/tab-pager/app-tab-bar';
import { publishTabPagerPosition, unpublishTabPagerPosition } from '@/components/tab-pager/tab-pager-motion';
import {
  TabPagerPageContext,
  type TabPagerPageApi,
} from '@/components/tab-pager/tab-pager-page-context';
import { TabsPageContext } from '@/contexts/tabs-page-context';
import { tabSwitchHaptic } from '@/lib/haptics';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { TabScreenProvider } from '@/lib/tab-bar-insets';
import {
  SCAN_PAGE_INDEX,
  TAB_PAGE_COUNT,
  TAB_PAGER_ORDER,
  clampWithRubberBand,
  guestBlockedPages,
  guestLaunchBlockedPages,
  isPageLive,
  pageIndexForState,
  resolveOuterSwipe,
  resolveSettlePage,
  swipeDirectionFromDx,
  type InnerPagePosition,
} from '@/lib/tab-pager';
import { useKeyboardVisible } from '@/lib/use-keyboard-visible';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import { useAuth } from '@/providers/auth-provider';

/*
  ─────────────────────────────────────────────────────────────────────────────
  THE TAB PAGER — one horizontal strip of the tab pages, dragged 1:1
  ─────────────────────────────────────────────────────────────────────────────
  Routing: see `src/app/(tabs)/_layout.tsx`. The route picks the page; a settled
  swipe dispatches JUMP_TO. `position` (in pages) is the one animated value: the
  strip's translate, the bar's light->dark blend and its sliding selection pill
  all read it on the UI thread — except during a bar TAP, when the pill and the
  blend run their own slide (`tapRoute` / `tapProgress`) from tab to tab.

  THE GESTURE is a gesture-handler Pan with MANUAL activation. Its worklet makes
  one decision per touch, at 12pt of horizontal travel (or fails at 12pt
  vertical — a scroll is never taken), entirely on the UI thread:
    1. horizontal-dominant (1.35x), single finger;
    2. not stamped by a guarded view (below), not locked by the page;
    3. `resolveOuterSwipe`: if the page's own inner pager (Home, Social) can
       still move this way, FAIL and leave it to that pager (it claims at 14pt);
       otherwise ACTIVATE — a neighbour slides in, or the chain's end
       rubber-bands. That is the whole inner -> outer hand-off: decided once,
       at gesture start, never switched mid-drag.
  Activation cancels the JS responder (RNGH does that natively), so the card or
  inner pager under the finger is cancelled, not tapped.

  GESTURE CONFLICTS, and how each is resolved
   - Inner pagers (Home's profile tabs, Watchlist Watchlist/Market Analytics,
     Social For you/Your posts/Events — JS
     PanResponders): the hand-off rule above, fed by `useTabPagerInnerPosition`.
   - Horizontal chip rows / horizontal lists (`PageSwipeGuard`: Collection
     filters, Watchlist filters, Social game chips + Events regions,
     Market Watch): a never-activating RNGH gesture on the row stamps the
     touch-down on the UI thread (`usePagerTouchGuardGesture`); a stamped touch
     is never taken. Same JS-responder guard as before for the inner pagers.
   - Watchlist + Deal Radar swipe-to-delete rows (`Swipeable`, -15pt): the row
     is wrapped in a `next`-only guard — leftward drags are the row's, rightward
     still page back to the previous tab; an OPEN rail guards both ways.
   - Value charts (Home/Profile collection, Watchlist, PDP — `PriceScrubChart`)
     carry the guard composed `Simultaneous` with their scrub: the scrub's 6pt
     drag was only 2pt ahead of our 8pt, so a brisk drag could page instead.
   - Scanner: the tray carries the guard composed `Simultaneous` with its own
     pan (row swipes, vertical pan, binder review), and `useTabPagerLock` stands
     the strip down while the tray is expanded, binder review or any sheet/menu
     is open. Tap-to-scan and the zoom chips are taps; a Pan never activates on
     a tap. Pinch is multi-touch, which fails us.
   - Edit modes (Collection select, Watchlist edit) and typing (keyboard up —
     e.g. Collection's filter field) lock the strip.
   - Guests: off entirely; a pushed stack screen covers the strip anyway.
*/

/**
 * Horizontal travel at which the outer strip makes its one decision for a touch.
 * Under UIScrollView's ~10pt pan hysteresis, so a sideways swipe over a vertical
 * list is decided before the list starts scrolling (at 12 the list often won).
 */
export const PAGER_ACTIVATE_X = 8;
/**
 * Vertical travel that rules the touch out before then. Matches UIScrollView's
 * ~10pt start: past it the list is already scrolling, and taking the touch
 * then moved the page down AND sideways (user, 2026-11-16).
 */
export const PAGER_FAIL_Y = 10;
/**
 * More sideways than vertical (45°) counts. A thumb swipe is an arc; at 1.35 a
 * natural swipe often failed and the list scrolled instead (user, 2026-11-15).
 */
const HORIZONTAL_BIAS = 1;
/** A guard stamp this close to our own touch-down belongs to the same touch. */
const GUARD_WINDOW_MS = 50;
/** Bar-tap slide of the strip. */
const TAP_SLIDE_MS = 260;
/**
 * Bar-tap slide of the selection pill, on its own clock, started from the tap
 * itself (not from the route change, which waits on the JS render). CSS
 * `ease`: it visibly leaves on the first frame and settles gently — the old
 * 340ms ease-in-out barely moved for its first ~80ms, which read as lag.
 */
const TAP_PILL_SLIDE_MS = 280;
/**
 * Once its slide is done the pill holds the tapped tab until the strip is at
 * rest there, then hands back to the strip. Past this the strip is not coming
 * (the jump was refused or redirected) and the pill follows the strip anyway.
 */
const TAP_PILL_HANDBACK_GRACE_MS = 1000;
/**
 * The most one frame may advance the pill's slide. A tap's first frames stall
 * the UI thread (the destination page unfreezes / mounts); a wall-clock timing
 * skipped that whole stretch and the pill seemed to jump. Clamped, a stall
 * only pauses the slide.
 */
const TAP_PILL_MAX_FRAME_MS = 1000 / 30;
/** Release spring: near-critically damped, clamped so the strip never overshoots a page. */
const SETTLE_SPRING = { damping: 30, mass: 1, overshootClamping: true, stiffness: 260 } as const;
type TabPagerEventMap = {
  tabPress: { canPreventDefault: true; data: undefined };
};

type TabPagerNavigatorProps = DefaultNavigatorOptions<
  ParamListBase,
  string | undefined,
  TabNavigationState<ParamListBase>,
  object,
  TabPagerEventMap,
  NavigationProp<ParamListBase>
> & TabRouterOptions;

type ViewProps = {
  descriptors: Record<string, Descriptor<object, NavigationProp<ParamListBase>, RouteProp<ParamListBase>>>;
  navigation: NavigationHelpers<ParamListBase, TabPagerEventMap> & TabActionHelpers<ParamListBase>;
  state: TabNavigationState<ParamListBase>;
};

/** React Navigation's TabRouter with expo-router's REPLACE -> JUMP_TO override, as `<Tabs>` uses. */
export const ExpoTabRouter = (options: TabRouterOptions) =>
  (tabRouterOverride as unknown as (router: ReturnType<typeof TabRouter>) => ReturnType<typeof TabRouter>)(
    TabRouter(options),
  );

function TabPagerNavigator({
  backBehavior,
  children,
  id,
  initialRouteName,
  screenListeners,
  screenOptions,
}: TabPagerNavigatorProps) {
  const { descriptors, navigation, NavigationContent, state } = useNavigationBuilder<
    TabNavigationState<ParamListBase>,
    TabRouterOptions,
    TabActionHelpers<ParamListBase>,
    object,
    TabPagerEventMap
  >(ExpoTabRouter, {
    backBehavior,
    children,
    id,
    initialRouteName,
    screenListeners,
    screenOptions,
  });

  return (
    <NavigationContent>
      <TabPagerView descriptors={descriptors} navigation={navigation} state={state} />
    </NavigationContent>
  );
}

const createTabPagerNavigator = createNavigatorFactory(TabPagerNavigator);

/** The `(tabs)` layout's navigator: expo-router routes in, a draggable strip out. */
export const TabPager = withLayoutContext(createTabPagerNavigator().Navigator);

/**
 * Focus of the `(tabs)` screen itself in the root stack — false while a pushed
 * screen covers the pager. Listener-based rather than `useIsFocused` so the
 * pager also renders outside a navigator (it never is in the app).
 */
function useParentFocused(): boolean {
  const parent = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => parent?.isFocused() ?? true);
  useEffect(() => {
    if (!parent) {
      return;
    }
    setFocused(parent.isFocused());
    const unsubscribeFocus = parent.addListener('focus', () => setFocused(true));
    const unsubscribeBlur = parent.addListener('blur', () => setFocused(false));
    return () => {
      unsubscribeFocus();
      unsubscribeBlur();
    };
  }, [parent]);
  return focused;
}

/**
 * Bumps whenever the pager comes back from being covered: a pushed or
 * full-screen-presented route leaving (the parent regains focus) or the app
 * returning to the foreground.
 *
 * WHY. While covered, react-native-screens' `enableFreeze` suspends the whole
 * `(tabs)` subtree (React hides it with `display: none`), and a full-screen
 * presentation takes the presenting views out of the window. UIKit's effect
 * views (the bar's Liquid Glass, the blur under it) can come back from that
 * without rendering — the "footer glass disappears sometimes" report. Re-keying
 * them rebuilds fresh effect views on the way back, without ever touching
 * their opacity.
 */
function useCoveredEpoch(parentFocused: boolean): number {
  const [epoch, setEpoch] = useState(0);
  const wasFocusedRef = useRef(parentFocused);
  useEffect(() => {
    if (parentFocused && !wasFocusedRef.current) {
      setEpoch((value) => value + 1);
    }
    wasFocusedRef.current = parentFocused;
  }, [parentFocused]);
  useEffect(() => {
    let backgrounded = false;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') {
        backgrounded = true;
      } else if (next === 'active' && backgrounded) {
        backgrounded = false;
        setEpoch((value) => value + 1);
      }
    });
    return () => subscription.remove();
  }, []);
  return epoch;
}

/** Set or clear `key` in `page`'s key set, returning `current` when nothing changed. */
function togglePageKey(
  current: ReadonlyMap<number, ReadonlySet<string>>,
  page: number,
  key: string,
  on: boolean,
): ReadonlyMap<number, ReadonlySet<string>> {
  const keys = current.get(page);
  if (on ? keys?.has(key) : !keys?.has(key)) {
    return current;
  }
  const nextKeys = new Set(keys);
  if (on) nextKeys.add(key); else nextKeys.delete(key);
  const next = new Map(current);
  next.set(page, nextKeys);
  return next;
}

function TabPagerView({ descriptors, navigation, state }: ViewProps) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bottomInset = useTabBarBottomInset();
  // Every page the pager insets wears the light bar (Scan reserves its own).
  const barHeight = getAppTabBarHeight(bottomInset, 'light');
  const { isGuest } = useAuth();
  const parentFocused = useParentFocused();
  const keyboardUp = useKeyboardVisible();
  // ANDROID: the bar hides while the keyboard is up — see `useKeyboardVisible`.
  // Pages can hide the bar under their own full-screen surfaces (binder review).
  const [barHiddenKeys, setBarHiddenKeys] = useState<ReadonlyMap<number, ReadonlySet<string>>>(() => new Map());
  const setPageBarHidden = useCallback((page: number, key: string, hidden: boolean) => {
    setBarHiddenKeys((current) => togglePageKey(current, page, key, hidden));
  }, []);
  const coveredEpoch = useCoveredEpoch(parentFocused);

  const focusedPage = pageIndexForState(state);
  const pageHidesBar = (barHiddenKeys.get(focusedPage)?.size ?? 0) > 0;
  const barHidden = (Platform.OS === 'android' && keyboardUp) || pageHidesBar;
  const initialPage = focusedPage >= 0 ? focusedPage : 0;

  /** Strip position in PAGES (0 = Home). The single source every animation reads. */
  const position = useSharedValue(initialPage);
  useEffect(() => {
    publishTabPagerPosition(position);
    return () => unpublishTabPagerPosition(position);
  }, [position]);
  // The bar's tap slide (see `AppTabBar`'s `tapSlide`): null = follow the strip.
  const tapRoute = useSharedValue<TabBarTapRoute | null>(null);
  const tapProgress = useSharedValue(0);
  const tapSlide = useMemo<TabBarTapSlide>(() => ({ progress: tapProgress, route: tapRoute }), [tapProgress, tapRoute]);
  const tapElapsed = useSharedValue(0);
  // Local copies: imported values aren't captured by worklets (see the gesture).
  const pillDuration = TAP_PILL_SLIDE_MS;
  const pillMaxFrame = TAP_PILL_MAX_FRAME_MS;
  const pillHandbackGrace = TAP_PILL_HANDBACK_GRACE_MS;
  const pillEasing = useMemo(() => Easing.bezierFn(0.25, 0.1, 0.25, 1), []);
  // Each tap's slide is numbered so a late stop from the previous one (it
  // crosses threads) can't halt the next.
  const tapSerial = useSharedValue(0);
  const tapSerialRef = useRef(0);
  const stopPillFramesRef = useRef<() => void>(() => undefined);
  const stopPillFrames = useCallback((serial: number) => {
    if (serial === tapSerialRef.current) {
      stopPillFramesRef.current();
    }
  }, []);
  // Memoized: useFrameCallback re-registers whenever the callback changes.
  const advancePill = useCallback((frame: FrameInfo) => {
    'worklet';
    const tap = tapRoute.value;
    if (tap === null) {
      runOnJS(stopPillFrames)(tapSerial.value);
      return;
    }
    tapElapsed.value += Math.min(frame.timeSincePreviousFrame ?? 0, pillMaxFrame);
    const t = Math.min(tapElapsed.value / pillDuration, 1);
    tapProgress.value = pillEasing(t);
    // Hand the pill back once the strip is at rest under it (the pill starts
    // at the tap, the strip only after the route has rendered).
    if (t >= 1 && (Math.abs(position.value - tap.to) < 0.001 || tapElapsed.value >= pillDuration + pillHandbackGrace)) {
      tapRoute.value = null;
    }
  }, [
    pillDuration,
    pillEasing,
    pillHandbackGrace,
    pillMaxFrame,
    position,
    stopPillFrames,
    tapElapsed,
    tapProgress,
    tapRoute,
    tapSerial,
  ]);
  const pillFrames = useFrameCallback(advancePill, false);
  const pillFramesRef = useRef(pillFrames);
  pillFramesRef.current = pillFrames;
  stopPillFramesRef.current = () => pillFrames.setActive(false);
  /** Slide the pill (and the bar's Scan blend) to `to`, from wherever it is now — mid-slide if tapped again. */
  const startPillSlide = useCallback((to: number) => {
    tapSerialRef.current += 1;
    runOnUI((target: number, serial: number) => {
      'worklet';
      const tap = tapRoute.value;
      const from = tap ? tap.from + (tap.to - tap.from) * tapProgress.value : position.value;
      tapRoute.value = { from, to: target };
      tapElapsed.value = 0;
      tapProgress.value = 0;
      tapSerial.value = serial;
    })(to, tapSerialRef.current);
    pillFramesRef.current.setActive(true);
  }, [position, tapElapsed, tapProgress, tapRoute, tapSerial]);
  /** The page a bar tap already started the pill toward, so the route change doesn't restart it. */
  const pillStartedForRef = useRef<number | null>(null);
  const widthSV = useSharedValue(width);
  useEffect(() => {
    widthSV.value = width;
  }, [width, widthSV]);

  const [settledPage, setSettledPage] = useState(initialPage);
  const [mountedPages, setMountedPages] = useState<ReadonlySet<number>>(() => new Set([initialPage]));
  const mountPage = useCallback((page: number) => {
    setMountedPages((current) => (current.has(page) ? current : new Set(current).add(page)));
  }, []);

  // Mount the settled page's neighbours once the swipe has finished, so the next
  // reveal slides in an already-built screen instead of building it mid-drag
  // (that build was the biggest swipe hitch).
  useEffect(() => {
    const task = InteractionManager.runAfterInteractions(() => {
      if (settledPage > 0) mountPage(settledPage - 1);
      if (settledPage < TAB_PAGE_COUNT - 1) mountPage(settledPage + 1);
    });
    return () => task.cancel();
  }, [mountPage, settledPage]);

  // ── UI-thread mirrors of what the hand-off rule needs ──────────────────────
  const innerPositions = useSharedValue<(InnerPagePosition | null)[]>(TAB_PAGER_ORDER.map(() => null));
  const lockedPages = useSharedValue<boolean[]>(TAB_PAGER_ORDER.map(() => false));
  // Guests: Scan and Events only, by tapping (no swipe — gestureEnabled below).
  const isGuestRef = useRef(isGuest);
  isGuestRef.current = isGuest;
  const { openLogin } = useGuestGate();
  const globalLock = useSharedValue(false);
  const guardedAt = useSharedValue(0);
  const guardedStep = useSharedValue(0);
  useEffect(() => {
    // While typing nobody is paging; a pushed screen covers the strip.
    globalLock.value = keyboardUp || !parentFocused;
  }, [globalLock, keyboardUp, parentFocused]);

  const locksRef = useRef(TAB_PAGER_ORDER.map(() => new Set<string>()));
  const pageApis = useMemo<TabPagerPageApi[]>(
    () => TAB_PAGER_ORDER.map((_tab, page) => ({
      guardedAt,
      guardedStep,
      page,
      setInner: (inner: InnerPagePosition | null) => {
        const next = innerPositions.value.slice();
        next[page] = inner;
        innerPositions.value = next;
      },
      setLock: (key: string, locked: boolean) => {
        const keys = locksRef.current[page];
        if (!keys) {
          return;
        }
        if (locked) {
          keys.add(key);
        } else {
          keys.delete(key);
        }
        const next = lockedPages.value.slice();
        next[page] = keys.size > 0;
        lockedPages.value = next;
      },
      setBarHidden: (key: string, hidden: boolean) => setPageBarHidden(page, key, hidden),
    })),
    [guardedAt, guardedStep, innerPositions, lockedPages, setPageBarHidden],
  );

  // ── Guests on a signed-in-only tab ─────────────────────────────────────────
  // However a guest got there (launch on `/`, a link, a notification), move
  // them to Scan; anything after launch also opens sign-in. Scan first, so
  // closing sign-in lands on the scanner instead of re-opening it in a loop.
  const guestLaunchHandledRef = useRef(false);
  // Until a guest first reaches Scan, pages open to guests but not launched
  // onto (new layout's Home) still move them there. A ref, not `isLaunch`:
  // this effect can re-run before the first jump lands.
  const guestLandingPendingRef = useRef(true);
  useEffect(() => {
    if (focusedPage < 0) {
      return;
    }
    const isLaunch = !guestLaunchHandledRef.current;
    guestLaunchHandledRef.current = true;
    const blocked = guestLandingPendingRef.current ? guestLaunchBlockedPages(true) : guestBlockedPages(true);
    if (isGuest && !blocked[focusedPage]) {
      guestLandingPendingRef.current = false;
    }
    if (!isGuest || !blocked[focusedPage]) {
      return;
    }
    // At launch the navigator can drop a jump dispatched before it is ready,
    // so retry briefly until the strip is actually on Scan.
    const jumpToScan = () => {
      const current = latest.current;
      if (!blocked[current.focusedPage]) {
        return true;
      }
      const scanRoute = current.state.routes.find((candidate) => candidate.name === 'scan');
      if (scanRoute) {
        current.navigation.dispatch({ ...TabActions.jumpTo(scanRoute.name, scanRoute.params), target: current.state.key });
      }
      return false;
    };
    jumpToScan();
    const retry = setInterval(() => {
      if (jumpToScan()) {
        clearInterval(retry);
      }
    }, 250);
    const stop = setTimeout(() => clearInterval(retry), 3000);
    if (!isLaunch) {
      openLogin();
    }
    return () => {
      clearInterval(retry);
      clearTimeout(stop);
    };
  }, [focusedPage, isGuest, openLogin]);

  // ── Route -> strip ─────────────────────────────────────────────────────────
  /** The page a finished swipe just put the strip on, so the route echo doesn't re-animate. */
  const settledBySwipeRef = useRef<number | null>(null);
  // Until the user has touched the strip (a bar tap or a swipe), route changes
  // are launch routing — the cold-start `/` -> Home redirect, a launch deep
  // link, an auth redirect — and JUMP. Sliding there played a five-page swipe
  // on every app open (owner, 2026-11-16). A time window was not enough: auth
  // can hold the redirect back for seconds on a device.
  const userMovedStripRef = useRef(false);
  /** The page the route was on before this change: where a tap's strip slide starts. */
  const previousFocusedRef = useRef(focusedPage);
  const routeHandledRef = useRef(false);
  useEffect(() => {
    if (focusedPage < 0) {
      return;
    }
    const fromPage = previousFocusedRef.current;
    // Only a route CHANGE moves the strip (and the first run, to place it).
    if (fromPage === focusedPage && routeHandledRef.current) {
      return;
    }
    routeHandledRef.current = true;
    previousFocusedRef.current = focusedPage;
    mountPage(focusedPage);
    if (settledBySwipeRef.current === focusedPage) {
      settledBySwipeRef.current = null;
      setSettledPage(focusedPage);
      return;
    }
    settledBySwipeRef.current = null;
    if (!userMovedStripRef.current) {
      runOnUI(() => {
        'worklet';
        tapRoute.value = null;
      })();
      position.value = focusedPage;
      setSettledPage(focusedPage);
      return;
    }
    // A tap, a deep link, router.navigate, a guest redirect, Android back…
    // The pill slides on its own (see `TAP_PILL_MAX_FRAME_MS`). A bar tap
    // already started it at touch-down (`handleSelectPage`).
    const pillStarted = pillStartedForRef.current === focusedPage;
    pillStartedForRef.current = null;
    if (!pillStarted) {
      startPillSlide(focusedPage);
    }
    // A slide that would carry the strip across Scan (Home/Search <->
    // Watchlist/Social) JUMPS instead, like Instagram's far tabs: the black
    // camera page swept under the translucent bar and flashed it dark, and
    // building the pages on the way cost the slide its frames. The pill still
    // slides; every other tap slides the strip too.
    if (fromPage >= 0 && Math.min(fromPage, focusedPage) < SCAN_PAGE_INDEX && Math.max(fromPage, focusedPage) > SCAN_PAGE_INDEX) {
      cancelAnimation(position);
      position.value = focusedPage;
      setSettledPage(focusedPage);
      return;
    }
    position.value = withTiming(
      focusedPage,
      { duration: TAP_SLIDE_MS, easing: Easing.out(Easing.cubic) },
      (finished) => {
        if (finished) {
          runOnJS(setSettledPage)(focusedPage);
        }
      },
    );
  }, [focusedPage, mountPage, position, startPillSlide, tapRoute]);

  // Pages render through this stable callback so a navigator re-render (every
  // swipe start and settle) does not re-render all five screens: React
  // Navigation hands out fresh `descriptors[key].render` closures each time,
  // which defeated the page memo. A page still re-renders when its own route
  // object changes (params), or its focus / active state flips.
  const descriptorsRef = useRef(descriptors);
  descriptorsRef.current = descriptors;
  const renderRoute = useCallback((key: string) => descriptorsRef.current[key]?.render() ?? null, []);

  // ── Strip -> route ─────────────────────────────────────────────────────────
  const latest = useRef({ focusedPage, navigation, state });
  latest.current = { focusedPage, navigation, state };

  const handleSwipeSettled = useCallback((page: number, fromPage: number) => {
    userMovedStripRef.current = true;
    const current = latest.current;
    if (page === current.focusedPage) {
      setSettledPage(page);
      return;
    }
    const name = TAB_PAGER_ORDER[page];
    if (!name) {
      return;
    }
    settledBySwipeRef.current = page;
    // The swipe's one tick, at commit (a tap ticks in `handleSelectPage` instead).
    tabSwitchHaptic();
    current.navigation.dispatch({ ...TabActions.jumpTo(name), target: current.state.key });
    capturePostHogEvent(AnalyticsEvent.tabSwipeNavigated, {
      direction: page > fromPage ? 'next' : 'previous',
      from_tab: TAB_PAGER_ORDER[fromPage] ?? null,
      to_tab: name,
    });
  }, []);

  /**
   * A neighbour starts sliding in: mount it. Its inner pager stays where it
   * was — a tab swipe never also pages the destination's inner pager (it used
   * to land on the near edge: Search -> Home opened MASTER SET; owner 12/1).
   */
  const handleReveal = useCallback((page: number) => {
    mountPage(page);
  }, [mountPage]);

  const handleSelectPage = useCallback((page: number) => {
    // A guest tapping a signed-in-only tab gets sign-in, not the tab.
    if (guestBlockedPages(isGuestRef.current)[page]) {
      openLogin();
      return;
    }
    userMovedStripRef.current = true;
    const current = latest.current;
    const route = current.state.routes.find((candidate) => candidate.name === TAB_PAGER_ORDER[page]);
    if (!route) {
      return;
    }
    // One tick per tap: a switch, or a reselect (which scrolls the page to top).
    tabSwitchHaptic();
    const event = current.navigation.emit({ canPreventDefault: true, target: route.key, type: 'tabPress' });
    if (page !== current.focusedPage && !event.defaultPrevented) {
      // Selection first, on the UI thread: the pill and tab colours move on
      // the next frame, while JS renders the route change (and mounts the
      // page on a first visit) — the strip follows once that lands.
      pillStartedForRef.current = page;
      startPillSlide(page);
      current.navigation.dispatch({ ...TabActions.jumpTo(route.name, route.params), target: current.state.key });
    }
  }, [openLogin, startPillSlide]);

  // ── The gesture ────────────────────────────────────────────────────────────
  // Imported constants are NOT captured by the worklets plugin; a worklet that
  // reads one throws on the UI thread (the 2026-11-15 swipe crash). Copy them.
  const pageCount = TAB_PAGE_COUNT;
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const downAt = useSharedValue(0);
  const startPage = useSharedValue(0);
  const decided = useSharedValue(false);
  const startPosition = useSharedValue(0);
  const activationTx = useSharedValue(0);

  // Guests don't swipe at all: they tap Scan or Events (owner, 2026-11-20).
  const gestureEnabled = !isGuest && focusedPage >= 0;
  const pan = useMemo(() => Gesture.Pan()
    // Lets the perf harness drive a swipe (__tests__/perf).
    .withTestId('tab-pager-pan')
    .manualActivation(true)
    .enabled(gestureEnabled)
    .failOffsetY([-PAGER_FAIL_Y, PAGER_FAIL_Y])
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
      const page = Math.min(Math.max(Math.round(position.value), 0), pageCount - 1);
      startPage.value = page;
      if (globalLock.value || lockedPages.value[page]) {
        stateManager.fail();
      }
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
      const adx = Math.abs(dx);
      const ady = Math.abs(dy);
      if (adx < PAGER_ACTIVATE_X) {
        if (ady >= PAGER_FAIL_Y) {
          decided.value = true;
          stateManager.fail();
        }
        return;
      }
      decided.value = true;
      const page = startPage.value;
      const direction = swipeDirectionFromDx(dx);
      // A guarded view (chip row, scanner tray, a delete-swipe row) took this
      // touch at touch-down — for both directions, or only for `next`.
      const guarded = guardedAt.value >= downAt.value - GUARD_WINDOW_MS
        && (guardedStep.value === 0 || (guardedStep.value === 1) === (direction === 'next'));
      if (adx <= ady * HORIZONTAL_BIAS || guarded || globalLock.value || lockedPages.value[page]) {
        stateManager.fail();
        return;
      }
      const decision = resolveOuterSwipe(page, direction, innerPositions.value[page], pageCount);
      if (decision.owner === 'inner') {
        // The page's own pager can still move this way; it claims at 14pt.
        stateManager.fail();
        return;
      }
      if (decision.target !== null) {
        runOnJS(handleReveal)(decision.target);
      }
      stateManager.activate();
    })
    .onStart((event) => {
      'worklet';
      cancelAnimation(position);
      // A swipe takes the pill back from a tap slide: it tracks the finger.
      tapRoute.value = null;
      startPosition.value = position.value;
      activationTx.value = event.translationX;
    })
    .onUpdate((event) => {
      'worklet';
      const pageWidth = widthSV.value;
      if (pageWidth <= 0) {
        return;
      }
      // 1:1 with the finger, measured from the activation point so nothing jumps.
      const raw = startPosition.value - (event.translationX - activationTx.value) / pageWidth;
      position.value = clampWithRubberBand(raw, pageCount);
    })
    .onEnd((event, success) => {
      'worklet';
      const from = startPage.value;
      const target = success
        ? resolveSettlePage({ pageCount, position: position.value, startPage: from, velocityX: event.velocityX })
        : from;
      const pageWidth = widthSV.value > 0 ? widthSV.value : 1;
      position.value = withSpring(
        target,
        { ...SETTLE_SPRING, velocity: -event.velocityX / pageWidth },
        (finished) => {
          if (finished) {
            runOnJS(handleSwipeSettled)(target, from);
          }
        },
      );
    }), [
    activationTx,
    decided,
    downAt,
    gestureEnabled,
    globalLock,
    guardedAt,
    guardedStep,
    handleReveal,
    handleSwipeSettled,
    innerPositions,
    lockedPages,
    position,
    startPage,
    startPosition,
    startX,
    startY,
    tapRoute,
    widthSV,
  ]);

  const stripStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -position.value * widthSV.value }],
  }));

  const pageRoutes = TAB_PAGER_ORDER.map((name) => state.routes.find((route) => route.name === name));
  const focusedRoute = state.routes[state.index];
  // `/you` and `/portfolio` are routes but not pages: they only exist to redirect.
  const overlayRoute = focusedPage < 0 ? focusedRoute : undefined;

  return (
    <View style={styles.root} testID="tab-pager">
      <GestureDetector gesture={pan}>
        {/* Static host: the gesture is measured against a view that does not move. */}
        <View collapsable={false} style={styles.root}>
          <Reanimated.View
            collapsable={false}
            style={[styles.strip, { width: width * TAB_PAGE_COUNT }, stripStyle]}
            testID="tab-pager-strip"
          >
            {pageRoutes.map((route, page) => (
              <TabPagerPage
                active={isPageLive({ focusedPage, page, parentFocused, settledPage })}
                api={pageApis[page]!}
                barHeight={barHidden ? 0 : barHeight}
                focused={focusedPage === page}
                insets={insets}
                key={TAB_PAGER_ORDER[page]}
                page={page}
                // Never freeze Scan: hiding the live <Camera> and showing it
                // again left the session running (green dot) behind a black
                // preview (user, 2026-11-16). Its camera already stops off-page.
                frozen={
                  mountedPages.has(page)
                  && page !== focusedPage
                  && TAB_PAGER_ORDER[page] !== 'scan'
                  && Math.abs(page - settledPage) > 1
                }
                renderRoute={renderRoute}
                route={route && mountedPages.has(page) ? route : undefined}
                width={width}
              />
            ))}
          </Reanimated.View>
        </View>
      </GestureDetector>
      {overlayRoute ? (
        <View style={StyleSheet.absoluteFill}>{descriptors[overlayRoute.key]?.render()}</View>
      ) : null}
      {barHidden ? null : (
        <AppTabBar
          bottomInset={bottomInset}
          focusedPage={focusedPage}
          glassEpoch={coveredEpoch}
          onSelectPage={handleSelectPage}
          position={position}
          tapSlide={tapSlide}
        />
      )}
    </View>
  );
}

type TabPagerPageProps = {
  /** Focused route AND the strip at rest on it AND not covered by a pushed screen. */
  active: boolean;
  api: TabPagerPageApi;
  barHeight: number;
  focused: boolean;
  insets: ReturnType<typeof useSafeAreaInsets>;
  /** Two or more pages from where the strip rests: can't be revealed by a drag. */
  frozen: boolean;
  page: number;
  renderRoute: (key: string) => ReactNode;
  /** Undefined until the page is mounted. */
  route: { key: string } | undefined;
  width: number;
};

/**
 * One page of the strip, with everything a tab screen used to get from its
 * native tab: focus (from the navigator itself), `TabsPageContext`, and bottom
 * insets that include the bar.
 */
const TabPagerPage = memo(function TabPagerPage({
  active,
  api,
  barHeight,
  focused,
  frozen,
  insets,
  page,
  renderRoute,
  route,
  width,
}: TabPagerPageProps) {
  const isScan = page === SCAN_PAGE_INDEX;
  const chartScrubLockRef = useRef(false);
  const [collectionEditing, setCollectionEditing] = useState(false);
  useEffect(() => {
    api.setLock('collection-editing', collectionEditing);
  }, [api, collectionEditing]);

  const tabsPageValue = useMemo(() => {
    const mine = isScan ? 'scanner' : 'portfolio';
    const other = isScan ? 'portfolio' : 'scanner';
    return {
      activePage: (active ? mine : other) as 'portfolio' | 'scanner',
      chartScrubLockRef,
      collectionEditing,
      setCollectionEditing,
    };
  }, [active, collectionEditing, isScan]);

  /*
    BOTTOM INSETS, kept to what the native tabs gave every screen:
     - iOS: `useSafeAreaInsets().bottom` INCLUDES the bar, and content runs
       full-bleed under it (it is translucent glass);
     - Android: the CONTAINER is pre-inset above the (opaque) bar, and the
       insets keep reporting the system navigation bar only.
    See `@/lib/tab-bar-insets`. Scan opts out of both: the scanner reserves the
    bar's space itself, from the same `getAppTabBarHeight`.
  */
  const iosInsets = useMemo(
    () => ({ ...insets, bottom: Math.max(barHeight, insets.bottom) }),
    [barHeight, insets],
  );
  let content: ReactNode = route ? renderRoute(route.key) : null;
  if (!isScan && content) {
    content = Platform.OS === 'ios'
      ? <SafeAreaInsetsContext.Provider value={iosInsets}>{content}</SafeAreaInsetsContext.Provider>
      : content;
    content = <TabScreenProvider>{content}</TabScreenProvider>;
  }

  return (
    <View
      accessibilityElementsHidden={!focused}
      collapsable={false}
      importantForAccessibility={focused ? 'auto' : 'no-hide-descendants'}
      style={[
        styles.page,
        { width },
        isScan ? styles.scanPage : null,
        !isScan && Platform.OS === 'android' ? { paddingBottom: barHeight || insets.bottom } : null,
      ]}
      testID={`tab-pager-page-${TAB_PAGER_ORDER[page]}`}
    >
      <TabPagerPageContext.Provider value={api}>
        <TabsPageContext.Provider value={tabsPageValue}>
          {/* Off-screen pages stop re-rendering until they could be seen again. */}
          {/* No `autoFocus` inside tab pages: unfreezing rebuilds native views and re-fires it (keyboard over Scan, 2026-11-16). */}
          <View style={styles.pageContent}>
            <Freeze freeze={frozen}>{content}</Freeze>
          </View>
        </TabsPageContext.Provider>
      </TabPagerPageContext.Provider>
    </View>
  );
});

const styles = StyleSheet.create({
  page: {
    height: '100%',
    overflow: 'hidden',
  },
  pageContent: {
    flex: 1,
  },
  root: {
    flex: 1,
    overflow: 'hidden',
  },
  scanPage: {
    // The viewfinder is black; never flash the white theme background under it.
    backgroundColor: colors.scannerCanvas,
  },
  strip: {
    flex: 1,
    flexDirection: 'row',
  },
});
