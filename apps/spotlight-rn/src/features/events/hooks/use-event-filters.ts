import { useMemo, useState } from 'react';

import type { SpotlightEvent } from '@spotlight/api-client';

import type { EventFilterOption } from '@/features/events/components/event-filter-sheet';
import { eventRegion, eventRegions, formatEventDateRange } from '@/features/events/event-format';

export const ALL_EVENTS_FILTER = 'all';

/**
 * The LOCATION and DATE dropdowns, shared by the Events page and Search's
 * EVENTS results. `pool` is what the chips narrow (already cut by SAVED / PAST
 * EVENTS); `feed` supplies the locations, so the list doesn't change under the
 * chip. Location starts at all (no device location).
 */
export function useEventFilters(pool: readonly SpotlightEvent[], feed: readonly SpotlightEvent[]) {
  const [region, setRegion] = useState<string>(ALL_EVENTS_FILTER);
  const [date, setDate] = useState<string>(ALL_EVENTS_FILTER);

  const regionOptions = useMemo<EventFilterOption[]>(
    () => [{ value: ALL_EVENTS_FILTER, label: 'All locations' }, ...eventRegions(feed)],
    [feed],
  );
  const inRegion = useMemo(
    () => (region === ALL_EVENTS_FILTER ? pool : pool.filter((event) => eventRegion(event)?.value === region)),
    [pool, region],
  );
  // One option per show date in the current location, in pool order.
  const dateOptions = useMemo<EventFilterOption[]>(() => {
    const seen = new Map<string, EventFilterOption>();
    for (const event of inRegion) {
      if (!seen.has(event.startDate)) {
        seen.set(event.startDate, { value: event.startDate, label: formatEventDateRange(event) });
      }
    }
    return [{ value: ALL_EVENTS_FILTER, label: 'All dates' }, ...seen.values()];
  }, [inRegion]);
  // A picked date that left the pool (location, query or toggles changed) stops filtering.
  const activeDate = dateOptions.some((option) => option.value === date) ? date : ALL_EVENTS_FILTER;
  const rows = useMemo(
    () => (activeDate === ALL_EVENTS_FILTER ? inRegion : inRegion.filter((event) => event.startDate === activeDate)),
    [activeDate, inRegion],
  );

  const regionLabel =
    region === ALL_EVENTS_FILTER ? 'Location' : regionOptions.find((option) => option.value === region)?.label ?? 'Location';
  const dateLabel =
    activeDate === ALL_EVENTS_FILTER ? 'Date' : dateOptions.find((option) => option.value === activeDate)?.label ?? 'Date';

  return { region, setRegion, activeDate, setDate, regionOptions, dateOptions, rows, regionLabel, dateLabel };
}

export type EventFilters = ReturnType<typeof useEventFilters>;
