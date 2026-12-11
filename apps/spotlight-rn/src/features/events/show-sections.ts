import type { SpotlightEvent } from '@spotlight/api-client';

import { isPastEvent } from '@/features/events/event-toggles';

/** Upcoming (and live) shows, soonest first. */
export function upcomingEventsSoonestFirst(events: readonly SpotlightEvent[]): SpotlightEvent[] {
  return events
    .filter((event) => !isPastEvent(event))
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id));
}

/** Past shows, most recent first. */
export function pastEventsNewestFirst(events: readonly SpotlightEvent[]): SpotlightEvent[] {
  return events
    .filter(isPastEvent)
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || a.id.localeCompare(b.id));
}

export type ShowSectionsData = {
  /** The hero: the soonest `featured` upcoming show, else the soonest. */
  hero: SpotlightEvent | null;
  /** The other upcoming shows, soonest first. */
  upcoming: SpotlightEvent[];
  past: SpotlightEvent[];
};

export function splitShows(events: readonly SpotlightEvent[]): ShowSectionsData {
  const upcoming = upcomingEventsSoonestFirst(events);
  const hero = upcoming.find((event) => event.featured) ?? upcoming[0] ?? null;
  return {
    hero,
    upcoming: hero ? upcoming.filter((event) => event.id !== hero.id) : upcoming,
    past: pastEventsNewestFirst(events),
  };
}

export type CardShowsOrder = {
  /** UPCOMING SHOW: the soonest upcoming (or live) show by start date, featured or not. */
  hero: SpotlightEvent | null;
  /** ALL SHOWS: the other upcoming shows soonest first, then past shows most recent first. */
  rows: SpotlightEvent[];
};

/** Home → CARD SHOWS (Figma 7347:6232). `includePast: false` for guests (upcoming only). */
export function cardShowsOrder(
  events: readonly SpotlightEvent[],
  { includePast = true }: { includePast?: boolean } = {},
): CardShowsOrder {
  const [hero = null, ...upcoming] = upcomingEventsSoonestFirst(events);
  return { hero, rows: includePast ? [...upcoming, ...pastEventsNewestFirst(events)] : upcoming };
}

/** "6 RESULTS" / "1 RESULT". */
export function formatResultsCount(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'RESULT' : 'RESULTS'}`;
}

/** `/shows` (All Shows), optionally opened on SAVED and/or PAST. */
export function allShowsHref({ saved = false, past = false }: { saved?: boolean; past?: boolean } = {}): string {
  const params = [saved ? 'saved=1' : null, past ? 'past=1' : null].filter(Boolean);
  return params.length > 0 ? `/shows?${params.join('&')}` : '/shows';
}
