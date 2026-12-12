import { NavigationContext, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import { createContext, useContext, useEffect, useRef, type RefObject } from 'react';

/**
 * Tapping the bottom-bar tab you are already on scrolls that tab's main list to
 * the top, as on iOS / Instagram.
 *
 * The pager's bar emits React Navigation's `tabPress` to the tapped route on
 * EVERY tap, before it jumps (`TabPagerView.handleSelectPage`), so a listener
 * that finds its screen already focused is a reselect. Shared code path on iOS
 * and Android: no native tab bar is involved.
 */

/**
 * False for a mounted-but-hidden sub-page (Home keeps OVERVIEW / SOCIAL / CARD
 * SHOWS mounted), so only the visible one answers a reselect. Defaults to true.
 */
export const TabReselectActiveContext = createContext(true);

function nearestTabNavigation(navigation: NavigationProp<ParamListBase> | undefined) {
  let current = navigation;
  while (current) {
    if (current.getState()?.type === 'tab') {
      return current;
    }
    current = current.getParent();
  }
  return null;
}

/**
 * Runs `onReselect` when the bottom-bar tab holding this screen is tapped while
 * already selected. A no-op outside a tab navigator (pushed screens, the
 * dev-screen host, isolated tests) and while `TabReselectActiveContext` is false.
 */
export function useTabReselect(onReselect: () => void) {
  const navigation = useContext(NavigationContext) as NavigationProp<ParamListBase> | undefined;
  const active = useContext(TabReselectActiveContext);
  const handlerRef = useRef(onReselect);
  handlerRef.current = onReselect;

  useEffect(() => {
    if (!active || !navigation) {
      return;
    }
    const tabs = nearestTabNavigation(navigation);
    if (!tabs) {
      return;
    }
    // `tabPress` is not in the generic event map; the pager declares it.
    return (tabs.addListener as (type: string, listener: () => void) => () => void)('tabPress', () => {
      // Read at tap time, before the pager jumps: focused = this tab was already selected.
      if (navigation.isFocused()) {
        handlerRef.current();
      }
    });
  }, [active, navigation]);
}

export type ScrollToTopTarget = {
  scrollTo?: (options: { animated?: boolean; y?: number }) => void;
  scrollToOffset?: (options: { animated?: boolean; offset: number }) => void;
};

/** Scroll a ScrollView / FlatList to `topOffset` (its rest offset), animated. */
export function scrollTargetToTop(target: ScrollToTopTarget | null | undefined, topOffset = 0) {
  if (target?.scrollToOffset) {
    target.scrollToOffset({ animated: true, offset: topOffset });
  } else {
    target?.scrollTo?.({ animated: true, y: topOffset });
  }
}

/**
 * Scroll `ref` to the top on a tab reselect. `topOffset` is the scroller's rest
 * offset (negative for an iOS `contentInsetAdjustmentBehavior="automatic"`
 * list). Already at the top, the scroll is a no-op.
 */
export function useScrollToTopOnTabReselect(ref: RefObject<ScrollToTopTarget | null>, topOffset = 0) {
  useTabReselect(() => scrollTargetToTop(ref.current, topOffset));
}
