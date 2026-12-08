import type { RecentCapture } from './screens/scanner-screen-types';

/*
  Restored-tray cap for low-memory Android phones.

  The tray has no row cap and its list is already virtualized (FlashList), but
  every restored row still costs JS heap (the row with all its candidates), a
  pricing-matrix read, and native image work as it scrolls by. Android replays
  showed restarts with a ~167-row tray on a budget phone. So on Android devices
  with <= ~4 GB RAM, a COLD tray restore keeps the newest rows only; scans made
  during the session are never trimmed. iOS and bigger Android phones keep
  everything (no evidence they need it, and dropping scans is a real cost).
*/

export const LOW_MEMORY_ANDROID_TRAY_ROW_CAP = 60;
// "4 GB" phones report ~3.6–3.9 GiB; leave headroom so they're included.
export const LOW_MEMORY_ANDROID_TOTAL_BYTES = 4.5 * 1024 * 1024 * 1024;

/**
 * OFF (owner, 2026-12-07): capping deletes the user's unreviewed scans. Ship the
 * tray-size logging first (tray_row_count, app_previous_run_unclean) and turn this
 * on only if the data ties restarts to big trays.
 */
export const TRAY_ROW_CAP_ENABLED = false;

export function resolveRestoredTrayRowCap(
  platform: string,
  totalMemoryBytes: number | null | undefined,
): number | null {
  if (platform !== 'android') {
    return null;
  }
  // Unknown RAM: don't guess, keep everything.
  if (typeof totalMemoryBytes !== 'number' || !Number.isFinite(totalMemoryBytes) || totalMemoryBytes <= 0) {
    return null;
  }
  return totalMemoryBytes <= LOW_MEMORY_ANDROID_TOTAL_BYTES ? LOW_MEMORY_ANDROID_TRAY_ROW_CAP : null;
}

/** `items` are newest first (as the tray DB returns them). */
export function splitRestoredTrayAtCap(
  items: readonly RecentCapture[],
  cap: number | null,
): { kept: RecentCapture[]; dropped: RecentCapture[] } {
  if (cap == null || items.length <= cap) {
    return { kept: [...items], dropped: [] };
  }
  return { kept: items.slice(0, cap), dropped: items.slice(cap) };
}
