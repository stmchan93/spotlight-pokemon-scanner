import { NavigationContext } from '@react-navigation/native';
import { useContext, useEffect, useRef, useState } from 'react';

import { capturePostHogEvent } from './posthog';

/**
 * Captures `event` with `{ tab }` each time the screen's visible in-page tab
 * changes, plus the first tab once the screen is focused. In-page tabs don't
 * change the URL, so `$screen` misses them. Pager neighbours are mounted but
 * not focused, so they don't report.
 */
export function useInPageTabViewed(event: string, tab: string) {
  const navigation = useContext(NavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused() ?? true);

  useEffect(() => {
    if (!navigation) {
      return undefined;
    }
    setFocused(navigation.isFocused());
    const unsubscribeFocus = navigation.addListener('focus', () => setFocused(true));
    const unsubscribeBlur = navigation.addListener('blur', () => setFocused(false));
    return () => {
      unsubscribeFocus();
      unsubscribeBlur();
    };
  }, [navigation]);

  const lastTabRef = useRef<string | null>(null);
  useEffect(() => {
    if (!focused || lastTabRef.current === tab) {
      return;
    }
    lastTabRef.current = tab;
    capturePostHogEvent(event, { tab });
  }, [event, focused, tab]);
}
