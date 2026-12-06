import { useMemo } from 'react';

import type { SpotlightEvent } from '@spotlight/api-client';

import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { useSavedEvents } from '@/features/events/saved-events-store';

export type UseSavedEventListResult = {
  /** Saved shows in feed order: live, upcoming soonest first, then past newest first. */
  events: SpotlightEvent[];
  loading: boolean;
  failed: boolean;
  refresh: () => Promise<void>;
};

/**
 * The shows this account saved (device-local for now), resolved against the
 * events feed. A saved id the feed no longer carries is skipped.
 */
export function useSavedEventList(): UseSavedEventListResult {
  const { events, loading, failed, refresh } = useSpotlightEvents();
  const { savedIds } = useSavedEvents();
  const saved = useMemo(() => events.filter((event) => savedIds.has(event.id)), [events, savedIds]);
  return { events: saved, loading, failed, refresh };
}
