import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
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
} from '@/features/events/live-show-pill-store';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { resolveRuntimeAppEnv } from '@/lib/runtime-config';
import { capturePostHogEvent } from '@/lib/observability/posthog';

/** Pill height (pt). */
export const LIVE_SHOW_PILL_HEIGHT = 44;
/** Gap between a tab's top buttons and the pill. */
export const LIVE_SHOW_PILL_GAP = 8;
/** Re-check cadence, so the pill comes and goes across midnight. */
export const LIVE_SHOW_RECHECK_MS = 5 * 60_000;

export type LiveShowPill = {
  show: SpotlightEvent | null;
  visible: boolean;
  dismiss: () => void;
  /** Pill height; screens reserve `height + LIVE_SHOW_PILL_GAP` only while `visible`. */
  height: number;
};

/** `now`, refreshed on app foreground and every few minutes. */
function useRecheckedNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, LIVE_SHOW_RECHECK_MS);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        tick();
      }
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  return now;
}

/** The LIVE show pill's state for a main tab: the show running today, unless hidden for today. */
export function useLiveShowPill(): LiveShowPill {
  const { events } = useSpotlightEvents();
  const now = useRecheckedNow();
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
  // Hidden until storage is read, so a dismissed pill never flashes.
  const visible = dayKey != null && store.loaded && !isLiveShowDismissed(store, dayKey);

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

  return { show, visible, dismiss, height: LIVE_SHOW_PILL_HEIGHT };
}

/** Extra top space a screen reserves for the pill (0 when hidden). */
export function liveShowPillOffset(pill: Pick<LiveShowPill, 'visible' | 'height'>): number {
  return pill.visible ? pill.height + LIVE_SHOW_PILL_GAP : 0;
}
