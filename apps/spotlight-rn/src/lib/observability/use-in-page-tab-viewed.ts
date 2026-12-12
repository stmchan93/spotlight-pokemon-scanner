import { NavigationContext } from '@react-navigation/native';
import { useCallback, useContext, useEffect, useRef } from 'react';

import { capturePostHogEvent } from './posthog';

/**
 * Captures `event` with `{ tab }` each time the screen's visible in-page tab
 * changes, plus the first tab once the screen is focused. In-page tabs don't
 * change the URL, so `$screen` misses them. Pager neighbours are mounted but
 * not focused, so they don't report.
 */
export function useInPageTabViewed(event: string, tab: string) {
  const navigation = useContext(NavigationContext);
  // Refs, not state: a focus flip only decides whether to report, so it must not
  // re-render the whole host screen (Home, Profile) on every tab switch.
  const focusedRef = useRef(navigation?.isFocused() ?? true);
  const latestRef = useRef({ event, tab });
  latestRef.current = { event, tab };
  const lastTabRef = useRef<string | null>(null);

  const report = useCallback(() => {
    const { event: name, tab: current } = latestRef.current;
    if (!focusedRef.current || lastTabRef.current === current) {
      return;
    }
    lastTabRef.current = current;
    capturePostHogEvent(name, { tab: current });
  }, []);

  useEffect(() => {
    if (!navigation) {
      return undefined;
    }
    focusedRef.current = navigation.isFocused();
    report();
    const unsubscribeFocus = navigation.addListener('focus', () => {
      focusedRef.current = true;
      report();
    });
    const unsubscribeBlur = navigation.addListener('blur', () => {
      focusedRef.current = false;
    });
    return () => {
      unsubscribeFocus();
      unsubscribeBlur();
    };
  }, [navigation, report]);

  useEffect(() => {
    report();
  }, [event, report, tab]);
}
