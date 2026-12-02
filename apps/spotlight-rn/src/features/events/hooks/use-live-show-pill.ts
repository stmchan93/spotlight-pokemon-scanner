import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import type { SpotlightEvent } from '@spotlight/api-client';

import { eventLocalDate, pickLiveShow } from '@/features/events/live-show';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import {
  dismissLiveShowDay,
  getLiveShowPillState,
  isLiveShowDismissed,
  liveShowDayKey,
  loadLiveShowPillState,
  markLiveShowDayShown,
  subscribeLiveShowPill,
  undismissLiveShowDay,
} from '@/features/events/live-show-pill-store';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { resolveRuntimeAppEnv } from '@/lib/runtime-config';
import { capturePostHogEvent } from '@/lib/observability/posthog';

/** Pill height (pt). */
export const LIVE_SHOW_PILL_HEIGHT = 44;
/** Gap between a tab's top buttons and the pill. */
export const LIVE_SHOW_PILL_GAP = 8;
/** Re-check cadence, so the pill comes and goes at doors open / close. */
export const LIVE_SHOW_RECHECK_MS = 60_000;

export type LiveShowPill = {
  show: SpotlightEvent | null;
  /** The full pill is up (screens reserve space for it). */
  visible: boolean;
  /** ✕'d for today: only the red LIVE chip shows, and nothing is reserved. */
  collapsed: boolean;
  /** ✕: collapse to the chip for the rest of the show-local day. */
  dismiss: () => void;
  /** Chip tap: bring the full pill back for today. */
  expand: () => void;
  /** Pill height; screens reserve `height + LIVE_SHOW_PILL_GAP` only while `visible`. */
  height: number;
};

/** What the pill depends on at `now`; a new value means re-render. */
function liveClockKey(events: readonly SpotlightEvent[], now: Date): string {
  return `${pickLiveShow(events, now)?.id ?? ''}|${now.toDateString()}`;
}

/**
 * `now`, re-checked every minute and on foreground, but only re-set when the
 * live show (or the day) changes, so the host screens don't re-render each tick.
 */
function useRecheckedNow(events: readonly SpotlightEvent[]): Date {
  const [now, setNow] = useState(() => new Date());
  const nowRef = useRef(now);
  const eventsRef = useRef(events);
  eventsRef.current = events;
  useEffect(() => {
    const check = () => {
      const fresh = new Date();
      if (liveClockKey(eventsRef.current, fresh) !== liveClockKey(eventsRef.current, nowRef.current)) {
        nowRef.current = fresh;
        setNow(fresh);
      }
    };
    const timer = setInterval(check, LIVE_SHOW_RECHECK_MS);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        check();
      }
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  return now;
}

/** The LIVE show pill's state for a main tab: the show with doors open now, full or collapsed to the chip. */
export function useLiveShowPill(): LiveShowPill {
  const { events } = useSpotlightEvents();
  const now = useRecheckedNow(events);
  const store = useSyncExternalStore(subscribeLiveShowPill, getLiveShowPillState);
  // TEMP preview (owner, 2026-12-02): staging shows the next upcoming show as live. Delete when told.
  const show = useMemo(() => {
    const live = pickLiveShow(events, now);
    if (live || resolveRuntimeAppEnv() !== 'staging') {
      return live;
    }
    const today = now.toISOString().slice(0, 10);
    return [...events].filter((item) => item.endDate >= today).sort((a, b) => a.startDate.localeCompare(b.startDate))[0] ?? null;
  }, [events, now]);
  const dayKey = show ? liveShowDayKey(show.id, eventLocalDate(show.timezone, now)) : null;
  // Neither shows until storage is read, so a dismissed pill never flashes.
  const ready = dayKey != null && store.loaded;
  const dismissed = ready && isLiveShowDismissed(store, dayKey);
  const visible = ready && !dismissed;
  const collapsed = ready && dismissed;

  useEffect(() => {
    void loadLiveShowPillState();
  }, []);

  const showId = show?.id ?? null;
  useEffect(() => {
    if (visible && dayKey && showId && markLiveShowDayShown(dayKey)) {
      capturePostHogEvent(AnalyticsEvent.liveShowPillShown, { event_id: showId });
    }
  }, [dayKey, showId, visible]);

  const dismiss = useCallback(() => {
    if (!dayKey || !showId) {
      return;
    }
    capturePostHogEvent(AnalyticsEvent.liveShowPillDismissed, { event_id: showId });
    dismissLiveShowDay(dayKey);
  }, [dayKey, showId]);

  const expand = useCallback(() => {
    if (dayKey) {
      undismissLiveShowDay(dayKey);
    }
  }, [dayKey]);

  return { show, visible, collapsed, dismiss, expand, height: LIVE_SHOW_PILL_HEIGHT };
}

/** Extra top space a screen reserves for the pill (0 when hidden). */
export function liveShowPillOffset(pill: Pick<LiveShowPill, 'visible' | 'height'>): number {
  return pill.visible ? pill.height + LIVE_SHOW_PILL_GAP : 0;
}
