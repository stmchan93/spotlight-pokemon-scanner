import type { SpotlightEvent } from '@spotlight/api-client';

import { eventLocalDate } from '@/features/events/live-show';

import { mockSpotlightEventsFeed } from '../../mock-api-client';

/** Hawaii: featured, upcoming, ticketed, has coordinates. */
export const upcomingFeatured = mockSpotlightEventsFeed.items[0];
/** Ontario: featured, past, no ticket, 275 tables. */
export const pastFeatured = mockSpotlightEventsFeed.items[1];

export function makeEvent(overrides: Partial<SpotlightEvent> = {}): SpotlightEvent {
  return { ...upcomingFeatured, categories: [...upcomingFeatured.categories], ...overrides };
}

export const LIVE_EVENT_TZ = 'America/Los_Angeles';

/** A show live right now (in its own timezone), for the LIVE show pill. */
export function makeLiveEvent(overrides: Partial<SpotlightEvent> = {}): SpotlightEvent {
  const today = eventLocalDate(LIVE_EVENT_TZ, new Date());
  return makeEvent({
    id: 'live-show',
    shortTitle: 'Spotlight Ontario',
    startDate: today,
    endDate: today,
    timezone: LIVE_EVENT_TZ,
    // Doors open all day, so the suite passes at any hour.
    openTime: '00:00',
    closeTime: '24:00',
    ...overrides,
  });
}
