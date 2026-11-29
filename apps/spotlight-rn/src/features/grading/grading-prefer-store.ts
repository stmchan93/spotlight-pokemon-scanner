import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import type { GradingPrefer } from '@spotlight/api-client';

import { useAppServices } from '@/providers/app-providers';

/*
  The plan's "PSA only · Best value" switch, on device. Keyed by
  `sessionOwnerKey` so one account's choice never applies to another.
*/
const STORAGE_KEY_PREFIX = '@spotlight/grading/prefer/';

export const DEFAULT_GRADING_PREFER: GradingPrefer = 'psa';

export function gradingPreferStorageKey(ownerKey: string): string {
  return `${STORAGE_KEY_PREFIX}${ownerKey}`;
}

function isGradingPrefer(value: unknown): value is GradingPrefer {
  return value === 'psa' || value === 'best';
}

type Snapshot = { ownerKey: string | null; prefer: GradingPrefer; loaded: boolean };

let snapshot: Snapshot = { ownerKey: null, prefer: DEFAULT_GRADING_PREFER, loaded: false };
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

export async function loadGradingPrefer(ownerKey: string): Promise<void> {
  if (snapshot.ownerKey === ownerKey) {
    return;
  }
  const pending: Snapshot = { ownerKey, prefer: DEFAULT_GRADING_PREFER, loaded: false };
  emit(pending);
  let stored: string | null = null;
  try {
    stored = await AsyncStorage.getItem(gradingPreferStorageKey(ownerKey));
  } catch {
    // Unreadable: keep the default.
  }
  // A pick made while storage was read wins.
  if (snapshot === pending) {
    emit({ ownerKey, prefer: isGradingPrefer(stored) ? stored : DEFAULT_GRADING_PREFER, loaded: true });
  }
}

export function setGradingPrefer(ownerKey: string, prefer: GradingPrefer) {
  emit({ ownerKey, prefer, loaded: true });
  void AsyncStorage.setItem(gradingPreferStorageKey(ownerKey), prefer).catch(() => undefined);
}

/** Test hook: forget the cached owner so the next mount re-reads storage. */
export function resetGradingPreferForTests() {
  snapshot = { ownerKey: null, prefer: DEFAULT_GRADING_PREFER, loaded: false };
}

/** [prefer, setPrefer, loaded]: wait for `loaded` before fetching so a stored "best" doesn't cost a PSA fetch first. */
export function useGradingPrefer(): [GradingPrefer, (prefer: GradingPrefer) => void, boolean] {
  const { sessionOwnerKey } = useAppServices();
  const current = useSyncExternalStore(subscribe, () => snapshot);

  useEffect(() => {
    void loadGradingPrefer(sessionOwnerKey);
  }, [sessionOwnerKey]);

  const setPrefer = useCallback((prefer: GradingPrefer) => setGradingPrefer(sessionOwnerKey, prefer), [sessionOwnerKey]);
  const mine = current.ownerKey === sessionOwnerKey;
  return [mine ? current.prefer : DEFAULT_GRADING_PREFER, setPrefer, mine && current.loaded];
}
