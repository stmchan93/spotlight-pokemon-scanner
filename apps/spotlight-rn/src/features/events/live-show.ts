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

/** Door hours used when a show has none on file. */
export const DEFAULT_SHOW_OPEN_TIME = '10:00';
export const DEFAULT_SHOW_CLOSE_TIME = '18:00';

/** `HH:MM` (24h) for `now` in the show's own timezone; the device's clock if the zone is unusable. */
export function eventLocalTime(timezone: string, now: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      hourCycle: 'h23',
      minute: '2-digit',
      timeZone: timezone || undefined,
    }).formatToParts(now);
    const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? NaN) % 24;
    const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? NaN);
    if (Number.isFinite(hour) && Number.isFinite(minute)) {
      return `${pad(hour)}:${pad(minute)}`;
    }
  } catch {
    // Unusable zone: fall through to the device clock.
  }
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/** Doors open now: a show day, between open (inclusive) and close (exclusive) in show-local time. */
export function isShowLiveNow(
  event: Pick<SpotlightEvent, 'startDate' | 'endDate' | 'timezone' | 'openTime' | 'closeTime'>,
  now: Date,
): boolean {
  if (!isShowDay(event, now)) {
    return false;
  }
  const open = event.openTime ?? DEFAULT_SHOW_OPEN_TIME;
  const close = event.closeTime ?? DEFAULT_SHOW_CLOSE_TIME;
  // An inverted pair is bad data; fall back to the default hours.
  const [from, to] = open < close ? [open, close] : [DEFAULT_SHOW_OPEN_TIME, DEFAULT_SHOW_CLOSE_TIME];
  const time = eventLocalTime(event.timezone, now);
  return time >= from && time < to;
}

/** The show with doors open now (earliest-starting if several); never a staging stand-in. */
export function pickLiveShow(events: readonly SpotlightEvent[], now: Date): SpotlightEvent | null {
  return (
    events
      .filter((item) => isShowLiveNow(item, now))
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id))[0] ?? null
  );
}

const SALE_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/**
 * The list row's ticket tag (Figma 6977:9566): `on-sale` (green TIX ON SALE)
 * once tickets sell, `upcoming` (outlined ON SALE <MON D>) before the on-sale
 * day, null with no ticket info or after the show. A ticket link alone still
 * reads as on sale, as before the date existed.
 */
export type EventTicketTag = { kind: 'on-sale' } | { kind: 'upcoming'; label: string };

export function eventTicketTag(
  event: Pick<SpotlightEvent, 'status' | 'ticketUrl' | 'ticketsOnSaleAt' | 'timezone'>,
  now: Date,
): EventTicketTag | null {
  if (event.status === 'past') {
    return null;
  }
  const onSale = event.ticketsOnSaleAt;
  if (onSale) {
    if (eventLocalDate(event.timezone, now) >= onSale) {
      return { kind: 'on-sale' };
    }
    const [, month, day] = onSale.split('-').map(Number);
    return { kind: 'upcoming', label: `ON SALE ${SALE_MONTHS[(month ?? 1) - 1] ?? ''} ${day ?? 1}` };
  }
  return event.ticketUrl ? { kind: 'on-sale' } : null;
}
