import { NavigationContext, NavigationRouteContext } from '@react-navigation/native';
import { useCallback, useContext, useEffect, useRef } from 'react';

/*
 * The tab pager mounts its pages before anyone visits them, so an event sent on
 * mount counts people who never saw the screen. These report on focus instead.
 * Refs, not state: a focus flip must not re-render the host screen. With no
 * navigator (unit tests, the dev screen host) the screen counts as focused.
 */

/**
 * Calls `onOpen` when the screen is opened: its first focus, and each later
 * return from another tab. Coming back from a screen pushed on top (a card
 * opened from the chat) is the same visit and doesn't count again.
 */
export function useScreenOpened(onOpen: () => void) {
  const navigation = useContext(NavigationContext);
  const routeKey = useContext(NavigationRouteContext)?.key ?? null;
  const latestRef = useRef(onOpen);
  latestRef.current = onOpen;

  useEffect(() => {
    if (!navigation) {
      latestRef.current();
      return undefined;
    }
    let open = false;
    const onFocus = () => {
      if (!open) {
        open = true;
        latestRef.current();
      }
    };
    if (navigation.isFocused()) {
      onFocus();
    }
    const offFocus = navigation.addListener('focus', onFocus);
    const offBlur = navigation.addListener('blur', () => {
      // Only covered: this navigator still points at the screen.
      const state = navigation.getState();
      const covered = routeKey != null && state?.routes[state.index]?.key === routeKey;
      if (!covered) {
        open = false;
      }
    });
    return () => {
      offFocus();
      offBlur();
    };
  }, [navigation, routeKey]);
}

/**
 * Calls `onReport` once when `active` is true while the screen is focused, and
 * re-arms when `active` goes false (a daily limit that reset).
 */
export function useReportWhenFocused(active: boolean, onReport: () => void) {
  const navigation = useContext(NavigationContext);
  const latestRef = useRef({ active, onReport });
  latestRef.current = { active, onReport };
  const reportedRef = useRef(false);

  const report = useCallback(() => {
    const { active: isActive, onReport: send } = latestRef.current;
    if (!isActive) {
      reportedRef.current = false;
      return;
    }
    if (reportedRef.current || !(navigation?.isFocused() ?? true)) {
      return;
    }
    reportedRef.current = true;
    send();
  }, [navigation]);

  useEffect(() => navigation?.addListener('focus', report), [navigation, report]);
  useEffect(() => {
    report();
  }, [active, report]);
}
