import { Platform, StyleSheet, Text } from 'react-native';
import { screen } from '@testing-library/react-native';
import { useRouter } from 'expo-router';

import { layout } from '@spotlight/design-system';

import { getAppTabBarHeight } from '@/components/tab-pager/app-tab-bar';
import { CollectionAddFab } from '@/features/portfolio/components/collection-add-fab';
import {
  LAST_CARD_TO_TAB_BAR_GAP,
  TabScreenProvider,
  floatingAffordanceGap,
  resolveAutomaticInsetListBottomPadding,
  resolveFloatingAffordanceBottom,
  usePageBottomPadding,
} from '@/lib/tab-bar-insets';

import { renderWithProviders } from '../test-utils';

jest.mock('expo-router', () => ({
  useRouter: jest.fn(),
}));

// `test-utils` pins the safe-area metrics for every render below.
const TEST_SAFE_AREA_BOTTOM = 34;

function flattenStyle(node: { props: { style: unknown } } | null) {
  const style = node?.props.style;
  return StyleSheet.flatten(
    typeof style === 'function'
      ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false })
      : style,
  ) as { bottom?: number };
}

/**
 * `ScrollToTopButton` puts the caller's `testID` on its inner `Pressable` and
 * the caller's positioning `style` on the animated wrapper around it, so the
 * placement under test lives on an ANCESTOR of the node the testID finds.
 * Walk up to the nearest absolutely-positioned one rather than hard-coding a
 * depth, which would break on any wrapper the primitive gains later.
 */
/*
  THE REGRESSION THIS FILE EXISTS FOR — twice now.

  Floating affordances used to be placed with
  `insets.bottom + bottomTabBarHeight + 28`, where `bottomTabBarHeight` is 44 —
  the height of the RETIRED JS `BottomTabBar` pill, not of the `NativeTabs` bar
  the app actually draws. The 44 was dead weight on BOTH platforms:

   • iOS — `insets.bottom` inside a native tab screen already includes the tab
     bar (expo-router mounts a per-screen `SafeAreaProvider` inside the UIKit tab
     child), so the 44 was added on top of a number that had already counted the
     bar.
   • Android — the tab container is already padded by the measured
     `BottomNavigationView` height, so BOTH the 44 and `insets.bottom` were dead
     weight.

  See `src/lib/tab-bar-insets.tsx` for the source citations. These assertions are
  exact numbers on purpose: a component that quietly re-adds a bar constant has to
  fail here rather than drift a third time.
*/
describe('floating affordance placement', () => {
  const push = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (useRouter as jest.Mock).mockReturnValue({ push });
  });

  describe('resolveFloatingAffordanceBottom', () => {
    it('adds only the safe-area inset on iOS — UIKit has already counted the bar', () => {
      expect(
        resolveFloatingAffordanceBottom({
          os: 'ios',
          safeAreaBottom: 83, // 49pt tab bar + 34pt home indicator
          isTabScreen: true,
        }),
      ).toBe(83 + floatingAffordanceGap);
    });

    it('is the bare gap on an Android tab screen — the container is pre-inset', () => {
      expect(
        resolveFloatingAffordanceBottom({
          os: 'android',
          safeAreaBottom: 48,
          isTabScreen: true,
        }),
      ).toBe(floatingAffordanceGap);
    });

    it('clears the navigation bar on an Android screen with no tab bar', () => {
      // Pushed stack screens (app/(stack)/insights) are full-bleed and draw no
      // bar, so the system navigation bar is the only thing to clear.
      expect(
        resolveFloatingAffordanceBottom({
          os: 'android',
          safeAreaBottom: 48,
          isTabScreen: false,
        }),
      ).toBe(48 + floatingAffordanceGap);
    });

    it('never lets a negative inset pull the affordance off-screen', () => {
      expect(
        resolveFloatingAffordanceBottom({
          os: 'ios',
          safeAreaBottom: -10,
          isTabScreen: false,
        }),
      ).toBe(floatingAffordanceGap);
    });
  });

  describe('CollectionAddFab', () => {
    it('rests exactly one gap above the chrome the safe area reports', () => {
      renderWithProviders(<CollectionAddFab />);

      expect(flattenStyle(screen.getByTestId('collection-add-fab')).bottom).toBe(
        TEST_SAFE_AREA_BOTTOM + floatingAffordanceGap,
      );
    });
  });

  describe('on Android', () => {
    const realOS = Platform.OS;

    afterEach(() => {
      Object.defineProperty(Platform, 'OS', { value: realOS, configurable: true });
    });

    it('drops the safe-area inset inside a native tab screen', () => {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });

      renderWithProviders(
        <TabScreenProvider>
          <CollectionAddFab />
        </TabScreenProvider>,
      );

      expect(flattenStyle(screen.getByTestId('collection-add-fab')).bottom).toBe(
        floatingAffordanceGap,
      );
    });

    it('keeps it outside one, where nothing has pre-inset the container', () => {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });

      renderWithProviders(<CollectionAddFab />);

      expect(flattenStyle(screen.getByTestId('collection-add-fab')).bottom).toBe(
        TEST_SAFE_AREA_BOTTOM + floatingAffordanceGap,
      );
    });
  });
});

describe('resolveAutomaticInsetListBottomPadding', () => {
  // iPhone 16 Pro: home indicator 34, so the light JS bar is 16 + 54 + 34 = 104.
  const BAR = getAppTabBarHeight(34, 'light');
  const HOME_INDICATOR = 34;

  it('iOS: nets out the home indicator UIKit already adds, so the last card rests exactly 16 above the bar', () => {
    const padding = resolveAutomaticInsetListBottomPadding({
      os: 'ios',
      safeAreaBottom: BAR,
      isTabScreen: true,
      gap: LAST_CARD_TO_TAB_BAR_GAP,
      windowBottomInset: HOME_INDICATOR,
    });
    // Where the list actually ends, measured from the screen bottom, less the bar.
    expect(padding + HOME_INDICATOR - BAR).toBe(16);
  });

  it('Android: the automatic inset is a no-op, so it is the plain gap over the pre-inset container', () => {
    expect(
      resolveAutomaticInsetListBottomPadding({
        os: 'android',
        safeAreaBottom: 48,
        isTabScreen: true,
        gap: LAST_CARD_TO_TAB_BAR_GAP,
        windowBottomInset: 48,
      }),
    ).toBe(16);
  });
});

describe('usePageBottomPadding — the one bottom rule for every page', () => {
  const realOS = Platform.OS;

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { value: realOS, configurable: true });
  });

  function Probe({ trailingSpace }: { trailingSpace?: number }) {
    const padding = usePageBottomPadding({ trailingSpace });
    return <Text testID="page-bottom-padding">{String(padding)}</Text>;
  }

  function rendered() {
    return Number(screen.getByTestId('page-bottom-padding').props.children);
  }

  it('is 16 from the design-system token', () => {
    expect(layout.pageBottomPadding).toBe(16);
  });

  it('clears the safe area (home indicator, or the whole bar on an iOS tab page), then 16', () => {
    renderWithProviders(<Probe />);
    expect(rendered()).toBe(TEST_SAFE_AREA_BOTTOM + 16);
  });

  it('counts space the last element already draws toward the 16', () => {
    renderWithProviders(<Probe trailingSpace={4} />);
    expect(rendered()).toBe(TEST_SAFE_AREA_BOTTOM + 12);
  });

  it('is the bare 16 on an Android tab page, whose container is pre-inset above the bar', () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    renderWithProviders(
      <TabScreenProvider>
        <Probe />
      </TabScreenProvider>,
    );
    expect(rendered()).toBe(16);
  });
});
