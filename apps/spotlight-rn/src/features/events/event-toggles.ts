import { useState } from 'react';

import type { SpotlightEvent } from '@spotlight/api-client';

import { useGuestGate } from '@/features/auth/use-guest-gate';

/**
 * The SAVED and PAST EVENTS chips, shared by the Events page and Search's
 * EVENTS results. Independent and combinable; guests never get them.
 */
export type EventToggles = { savedOnly: boolean; pastOnly: boolean };

/** Past by the server's end-date status, the same call the Events page makes. */
export function isPastEvent(event: Pick<SpotlightEvent, 'status'>): boolean {
  return event.status === 'past';
}

/**
 * PAST EVENTS on keeps past shows only; off keeps what `whenPastOff` says
 * (Events: upcoming only; Search: everything). SAVED on keeps saved ones.
 */
export function matchesEventToggles(
  event: Pick<SpotlightEvent, 'id' | 'status'>,
  { savedOnly, pastOnly }: EventToggles,
  savedIds: ReadonlySet<string>,
  whenPastOff: 'upcoming' | 'all',
): boolean {
  const inTime = pastOnly ? isPastEvent(event) : whenPastOff === 'all' || !isPastEvent(event);
  return inTime && (!savedOnly || savedIds.has(event.id));
}

/** Chip state; a guest's choices read as off. `initial` seeds it (All Shows deep links). */
export function useEventToggles(initial: Partial<EventToggles> = {}) {
  const { isGuest } = useGuestGate();
  const [savedChoice, setSavedChoice] = useState(initial.savedOnly ?? false);
  const [pastChoice, setPastChoice] = useState(initial.pastOnly ?? false);
  return {
    isGuest,
    savedOnly: !isGuest && savedChoice,
    pastOnly: !isGuest && pastChoice,
    toggleSaved: () => setSavedChoice((value) => !value),
    togglePast: () => setPastChoice((value) => !value),
  };
}
