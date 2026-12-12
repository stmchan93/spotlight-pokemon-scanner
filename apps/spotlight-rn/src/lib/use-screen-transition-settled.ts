import { NavigationContext } from '@react-navigation/native';
import { useContext, useEffect, useState } from 'react';

/**
 * Upper bound on waiting for the entry transition. Android's default push runs
 * ~350ms and iOS's ~500ms; this only fires when no `transitionEnd` arrives.
 */
export const SCREEN_TRANSITION_FALLBACK_MS = 700;

/**
 * False while this screen's push transition is still running, then true for
 * good. Lets a screen paint a light first frame and mount its heavy sections
 * once it is on screen, so their native views are not built mid-animation.
 *
 * Driven by native-stack's `transitionEnd` (react-native-screens' didAppear;
 * the first screen of a nested stack gets it when the parent's animation ends,
 * on both platforms). Outside a navigator (tests, previews) it is true at once.
 */
export function useScreenTransitionSettled(): boolean {
  const navigation = useContext(NavigationContext);
  const [settled, setSettled] = useState(navigation == null);

  useEffect(() => {
    if (settled || navigation == null) {
      return;
    }
    const settle = () => setSettled(true);
    const timer = setTimeout(settle, SCREEN_TRANSITION_FALLBACK_MS);
    const unsubscribe = navigation.addListener('transitionEnd' as never, (event: { data?: { closing?: boolean } }) => {
      if (!event?.data?.closing) {
        settle();
      }
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [navigation, settled]);

  return settled;
}
