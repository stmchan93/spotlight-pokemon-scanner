import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { isWatchPillMode, type WatchPillMode } from '@/features/wishlist/watch-change';
import { useAppServices } from '@/providers/app-providers';

/*
  The Watchlist price pill's mode (Price / 7D % / 1M % / To target), on device.
  Keyed by `sessionOwnerKey` so one account's choice never applies to another.
*/
const STORAGE_KEY_PREFIX = '@spotlight/watchlist/pill-mode/';

export const DEFAULT_WATCH_PILL_MODE: WatchPillMode = 'price';

export function watchPillModeStorageKey(ownerKey: string): string {
  return `${STORAGE_KEY_PREFIX}${ownerKey}`;
}

type Snapshot = { ownerKey: string | null; mode: WatchPillMode };

let snapshot: Snapshot = { ownerKey: null, mode: DEFAULT_WATCH_PILL_MODE };
const listeners = new Set<() => void>();

function emit(next: Snapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function loadWatchPillMode(ownerKey: string): Promise<void> {
  if (snapshot.ownerKey === ownerKey) {
    return;
  }
  // Never show the previous owner's mode under this one.
  const pending: Snapshot = { ownerKey, mode: DEFAULT_WATCH_PILL_MODE };
  emit(pending);
  try {
    const stored = await AsyncStorage.getItem(watchPillModeStorageKey(ownerKey));
    // A pick made while storage was read wins.
    if (snapshot === pending && isWatchPillMode(stored)) {
      emit({ ownerKey, mode: stored });
    }
  } catch {
    // Unreadable: keep the default.
  }
}

export function setWatchPillMode(ownerKey: string, mode: WatchPillMode) {
  emit({ ownerKey, mode });
  void AsyncStorage.setItem(watchPillModeStorageKey(ownerKey), mode).catch(() => undefined);
}

/** Test hook: forget the cached owner so the next mount re-reads storage. */
export function resetWatchPillModeForTests() {
  snapshot = { ownerKey: null, mode: DEFAULT_WATCH_PILL_MODE };
}

export function useWatchPillMode(): [WatchPillMode, (mode: WatchPillMode) => void] {
  const { sessionOwnerKey } = useAppServices();
  const current = useSyncExternalStore(subscribe, () => snapshot);

  useEffect(() => {
    void loadWatchPillMode(sessionOwnerKey);
  }, [sessionOwnerKey]);

  const setMode = useCallback((mode: WatchPillMode) => setWatchPillMode(sessionOwnerKey, mode), [sessionOwnerKey]);
  return [current.ownerKey === sessionOwnerKey ? current.mode : DEFAULT_WATCH_PILL_MODE, setMode];
}
