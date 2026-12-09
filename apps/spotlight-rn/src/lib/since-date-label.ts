const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const;

/**
 * "MAR 26’" — month + two-digit year, as the Figma trend lines write a date
 * (7257:4530, 7259:6242). A bare `YYYY-MM-DD` is read as that calendar day (no
 * UTC shift); a full timestamp uses the device's local date. Null when the
 * value isn't a date.
 */
export function formatMonthYearShort(value: string | Date | null | undefined): string | null {
  if (value == null) {
    return null;
  }
  let year: number;
  let month: number;
  const dateOnly = typeof value === 'string' ? value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (dateOnly) {
    year = Number(dateOnly[1]);
    month = Number(dateOnly[2]) - 1;
  } else {
    const date = typeof value === 'string' ? new Date(value.trim()) : value;
    if (!value || Number.isNaN(date.getTime())) {
      return null;
    }
    year = date.getFullYear();
    month = date.getMonth();
  }
  if (month < 0 || month > 11 || !Number.isFinite(year)) {
    return null;
  }
  return `${MONTHS[month]} ${String(year % 100).padStart(2, '0')}’`;
}

/** "since MAR 26’" from the first parseable date; `fallback` when none parses. */
export function sinceDateLabel(
  dates: readonly (string | Date | null | undefined)[],
  fallback: string,
): string {
  for (const date of dates) {
    const label = formatMonthYearShort(date);
    if (label) {
      return `since ${label}`;
    }
  }
  return fallback;
}
