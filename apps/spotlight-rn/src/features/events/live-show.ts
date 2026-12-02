import type { SpotlightEvent } from '@spotlight/api-client';

/*
  Pure show-date helpers, kept out of the hook module so tests that mock the
  hooks still get real dates.
*/

/** `YYYY-MM-DD` for `now` in the show's own timezone; the device's day if the zone is unusable. */
export function eventLocalDate(timezone: string, now: Date): string {
  try {
    // en-CA formats as YYYY-MM-DD.
    return new Intl.DateTimeFormat('en-CA', {
      day: '2-digit',
      month: '2-digit',
      timeZone: timezone || undefined,
      year: 'numeric',
    }).format(now);
  } catch {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }
}

/** The show's actual dates (no setup day), in the show's timezone. */
export function isShowDay(
  event: Pick<SpotlightEvent, 'startDate' | 'endDate' | 'timezone'>,
  now: Date,
): boolean {
  if (!event.startDate || !event.endDate) {
    return false;
  }
  const today = eventLocalDate(event.timezone, now);
  return today >= event.startDate && today <= event.endDate;
}

/** The show running today (earliest-starting if several); never a staging stand-in. */
export function pickLiveShow(events: readonly SpotlightEvent[], now: Date): SpotlightEvent | null {
  return (
    events
      .filter((item) => isShowDay(item, now))
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id))[0] ?? null
  );
}
