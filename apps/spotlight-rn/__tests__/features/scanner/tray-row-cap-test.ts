import {
  LOW_MEMORY_ANDROID_TRAY_ROW_CAP,
  resolveRestoredTrayRowCap,
  splitRestoredTrayAtCap,
} from '@/features/scanner/tray-row-cap';
import type { RecentCapture } from '@/features/scanner/screens/scanner-screen-types';

const GiB = 1024 * 1024 * 1024;

describe('restored tray row cap', () => {
  it('caps only low-memory Android devices', () => {
    expect(resolveRestoredTrayRowCap('android', 3 * GiB)).toBe(LOW_MEMORY_ANDROID_TRAY_ROW_CAP);
    expect(resolveRestoredTrayRowCap('android', 3.8 * GiB)).toBe(LOW_MEMORY_ANDROID_TRAY_ROW_CAP);
    expect(resolveRestoredTrayRowCap('android', 8 * GiB)).toBeNull();
    expect(resolveRestoredTrayRowCap('android', null)).toBeNull();
    expect(resolveRestoredTrayRowCap('android', Number.NaN)).toBeNull();
    expect(resolveRestoredTrayRowCap('ios', 2 * GiB)).toBeNull();
  });

  it('keeps the newest rows (the head of the list)', () => {
    const items = ['a', 'b', 'c', 'd'].map((id) => ({ id }) as RecentCapture);
    expect(splitRestoredTrayAtCap(items, 2)).toEqual({ kept: [items[0], items[1]], dropped: [items[2], items[3]] });
    expect(splitRestoredTrayAtCap(items, null)).toEqual({ kept: items, dropped: [] });
    expect(splitRestoredTrayAtCap(items, 10)).toEqual({ kept: items, dropped: [] });
  });
});
