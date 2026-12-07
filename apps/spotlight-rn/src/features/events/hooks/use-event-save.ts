import { useCallback } from 'react';

import { useGuestGate } from '@/features/auth/use-guest-gate';
import { useSavedEvents } from '@/features/events/saved-events-store';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

export type EventSaveSource = 'detail' | 'hero' | 'compact' | 'poster' | 'rail';

/**
 * The show bookmark, from any surface (owner, 2026-12-05). The store flips in
 * memory first, so the icon updates on tap; a guest is sent to sign in.
 */
export function useEventSave() {
  const { isSaved, toggle } = useSavedEvents();
  const { gate } = useGuestGate();

  const toggleSave = useCallback(
    (eventId: string, source: EventSaveSource) =>
      gate(() => {
        capturePostHogEvent(AnalyticsEvent.eventSaveToggled, {
          event_id: eventId,
          saved: !isSaved(eventId),
          source,
        });
        toggle(eventId);
      })(),
    [gate, isSaved, toggle],
  );

  return { isSaved, toggleSave };
}
