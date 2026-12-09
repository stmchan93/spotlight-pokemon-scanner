import { formatMonthYearShort, sinceDateLabel } from '@/lib/since-date-label';

describe('formatMonthYearShort', () => {
  it('writes a date-only value as month abbrev + two-digit year + ’', () => {
    expect(formatMonthYearShort('2026-03-12')).toBe('MAR 26’');
    expect(formatMonthYearShort('2005-12-01')).toBe('DEC 05’');
  });

  it('reads a date-only value as that calendar day (no UTC shift on the 1st)', () => {
    expect(formatMonthYearShort('2026-01-01')).toBe('JAN 26’');
  });

  it('formats timestamps and Date objects in local time', () => {
    expect(formatMonthYearShort(new Date(2026, 1, 15))).toBe('FEB 26’');
    expect(formatMonthYearShort(new Date(2026, 6, 4, 12).toISOString())).toBe('JUL 26’');
  });

  it('returns null for missing or unparseable values', () => {
    expect(formatMonthYearShort(null)).toBeNull();
    expect(formatMonthYearShort(undefined)).toBeNull();
    expect(formatMonthYearShort('')).toBeNull();
    expect(formatMonthYearShort('not a date')).toBeNull();
    expect(formatMonthYearShort('2026-13-01')).toBeNull();
  });
});

describe('sinceDateLabel', () => {
  it('uses the first parseable date', () => {
    expect(sinceDateLabel([null, '', '2026-03-12', '2025-01-01'], 'since added')).toBe('since MAR 26’');
  });

  it('falls back when no date parses', () => {
    expect(sinceDateLabel([null, undefined, 'bad'], 'since added')).toBe('since added');
  });
});
