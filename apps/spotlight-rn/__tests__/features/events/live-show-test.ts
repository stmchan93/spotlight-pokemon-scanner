import AsyncStorage from '@react-native-async-storage/async-storage';

import { isShowDay, isShowLiveNow, pickLiveShow } from '@/features/events/live-show';
import {
  dismissLiveShowDay,
  getLiveShowPillState,
  isLiveShowDismissed,
  liveShowDayKey,
  loadLiveShowPillState,
  markLiveShowDayShown,
  resetLiveShowPillForTests,
  undismissLiveShowDay,
} from '@/features/events/live-show-pill-store';
import { liveShowPillOffset } from '@/features/events/hooks/use-live-show-pill';

import { makeEvent } from './event-fixtures';

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
      setItem: jest.fn((key: string, value: string) => {
        store.set(key, value);
        return Promise.resolve();
      }),
      clear: () => {
        store.clear();
        return Promise.resolve();
      },
    },
  };
});

// Hawaii, Oct 24-25 (Pacific/Honolulu = UTC-10, no DST).
const show = makeEvent({ id: 'hawaii', startDate: '2026-10-24', endDate: '2026-10-25', timezone: 'Pacific/Honolulu' });

describe('isShowDay', () => {
  it('is false on the setup day before the show', () => {
    // 23:59 Oct 23 in Honolulu.
    expect(isShowDay(show, new Date('2026-10-24T09:59:00Z'))).toBe(false);
  });

  it('is true from the first minute of the start date', () => {
    // 00:00 Oct 24 in Honolulu (already Oct 24 10:00 UTC).
    expect(isShowDay(show, new Date('2026-10-24T10:00:00Z'))).toBe(true);
  });

  it('is true through the end date in the show timezone, even when UTC has rolled over', () => {
    // 23:30 Oct 25 in Honolulu = 09:30 Oct 26 UTC.
    expect(isShowDay(show, new Date('2026-10-26T09:30:00Z'))).toBe(true);
  });

  it('is false the day after the show', () => {
    // 00:00 Oct 26 in Honolulu.
    expect(isShowDay(show, new Date('2026-10-26T10:00:00Z'))).toBe(false);
  });

  it('falls back to the device day for an unusable timezone', () => {
    const broken = makeEvent({ startDate: '2026-10-24', endDate: '2026-10-24', timezone: 'Not/AZone' });
    expect(isShowDay(broken, new Date(2026, 9, 24, 12))).toBe(true);
    expect(isShowDay(broken, new Date(2026, 9, 25, 12))).toBe(false);
  });

  it('is false without dates', () => {
    expect(isShowDay({ startDate: '', endDate: '', timezone: 'UTC' }, new Date())).toBe(false);
  });
});

describe('isShowLiveNow', () => {
  // Honolulu is UTC-10: local HH:MM on Oct 24 = UTC (HH+10):MM.
  const at = (time: string) => new Date(`2026-10-24T${time}:00-10:00`);
  const hours = makeEvent({ ...show, openTime: '10:00', closeTime: '17:00' });

  it('is false before doors open', () => {
    expect(isShowLiveNow(hours, at('09:59'))).toBe(false);
  });

  it('is true from the minute doors open until the minute before close', () => {
    expect(isShowLiveNow(hours, at('10:00'))).toBe(true);
    expect(isShowLiveNow(hours, at('16:59'))).toBe(true);
  });

  it('is false from close onwards', () => {
    expect(isShowLiveNow(hours, at('17:00'))).toBe(false);
    expect(isShowLiveNow(hours, at('22:00'))).toBe(false);
  });

  it('defaults to 10:00-18:00 when the hours are missing', () => {
    const noHours = makeEvent({ ...show, openTime: null, closeTime: null });
    expect(isShowLiveNow(noHours, at('09:59'))).toBe(false);
    expect(isShowLiveNow(noHours, at('10:00'))).toBe(true);
    expect(isShowLiveNow(noHours, at('17:59'))).toBe(true);
    expect(isShowLiveNow(noHours, at('18:00'))).toBe(false);
  });

  it('falls back to the default hours for an inverted pair', () => {
    const inverted = makeEvent({ ...show, openTime: '17:00', closeTime: '10:00' });
    expect(isShowLiveNow(inverted, at('12:00'))).toBe(true);
    expect(isShowLiveNow(inverted, at('18:30'))).toBe(false);
  });

  it('is false in open hours on a non-show day', () => {
    expect(isShowLiveNow(hours, new Date('2026-10-23T12:00:00-10:00'))).toBe(false);
  });
});

describe('pickLiveShow', () => {
  const now = new Date('2026-10-24T20:00:00Z');

  it('skips a show-day show outside its door hours', () => {
    const closed = makeEvent({ ...show, openTime: '13:00', closeTime: '17:00' });
    // 10:00 in Honolulu.
    expect(pickLiveShow([closed], now)).toBeNull();
  });

  it('returns null when nothing runs today (no staging stand-in)', () => {
    const later = makeEvent({ id: 'later', startDate: '2026-11-01', endDate: '2026-11-02', floorMapUrl: 'https://x/map' });
    expect(pickLiveShow([later], now)).toBeNull();
  });

  it('picks the earliest-starting show when several run today', () => {
    const allDay = { openTime: '00:00', closeTime: '24:00' };
    const multiDay = makeEvent({ id: 'multi', startDate: '2026-10-23', endDate: '2026-10-25', timezone: 'UTC', ...allDay });
    const oneDay = makeEvent({ id: 'one', startDate: '2026-10-24', endDate: '2026-10-24', timezone: 'UTC', ...allDay });
    expect(pickLiveShow([oneDay, show, multiDay], now)?.id).toBe('multi');
  });
});

describe('live show pill store', () => {
  beforeEach(async () => {
    resetLiveShowPillForTests();
    await (AsyncStorage as unknown as { clear: () => Promise<void> }).clear();
  });

  it('hides a show for that day only', async () => {
    await loadLiveShowPillState();
    const today = liveShowDayKey('hawaii', '2026-10-24');
    const tomorrow = liveShowDayKey('hawaii', '2026-10-25');
    dismissLiveShowDay(today);
    expect(isLiveShowDismissed(getLiveShowPillState(), today)).toBe(true);
    expect(isLiveShowDismissed(getLiveShowPillState(), tomorrow)).toBe(false);
  });

  it('persists a dismissal across app runs', async () => {
    await loadLiveShowPillState();
    dismissLiveShowDay(liveShowDayKey('hawaii', '2026-10-24'));
    resetLiveShowPillForTests();
    expect(getLiveShowPillState().loaded).toBe(false);
    await loadLiveShowPillState();
    expect(getLiveShowPillState().loaded).toBe(true);
    expect(isLiveShowDismissed(getLiveShowPillState(), 'hawaii@2026-10-24')).toBe(true);
  });

  it('un-dismisses a show-day when the chip is tapped', async () => {
    await loadLiveShowPillState();
    dismissLiveShowDay('hawaii@2026-10-24');
    undismissLiveShowDay('hawaii@2026-10-24');
    expect(isLiveShowDismissed(getLiveShowPillState(), 'hawaii@2026-10-24')).toBe(false);
    resetLiveShowPillForTests();
    await loadLiveShowPillState();
    expect(isLiveShowDismissed(getLiveShowPillState(), 'hawaii@2026-10-24')).toBe(false);
  });

  it('counts a show-day as shown once', async () => {
    await loadLiveShowPillState();
    expect(markLiveShowDayShown('hawaii@2026-10-24')).toBe(true);
    expect(markLiveShowDayShown('hawaii@2026-10-24')).toBe(false);
    expect(markLiveShowDayShown('hawaii@2026-10-25')).toBe(true);
  });

  it('keeps a dismissal made while storage was still loading', async () => {
    const pending = loadLiveShowPillState();
    dismissLiveShowDay('hawaii@2026-10-24');
    await pending;
    expect(isLiveShowDismissed(getLiveShowPillState(), 'hawaii@2026-10-24')).toBe(true);
  });

  it('reserves height + 8 only while visible', () => {
    expect(liveShowPillOffset({ visible: true, height: 44 })).toBe(52);
    expect(liveShowPillOffset({ visible: false, height: 44 })).toBe(0);
  });
});
