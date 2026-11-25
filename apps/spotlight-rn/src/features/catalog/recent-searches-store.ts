import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { useAppServices } from '@/providers/app-providers';

/*
  Search's RECENT SEARCHES, on device. The storage key carries the session
  owner so one account's history never paints for another (`sessionOwnerKey`).
  Newest first, case-insensitive de-dupe, capped.
*/
const STORAGE_KEY_PREFIX = '@spotlight/search/recent/';
export const RECENT_SEARCHES_LIMIT = 10;

type Snapshot = { ownerKey: string | null; items: readonly string[] };

const EMPTY: readonly string[] = [];
let snapshot: Snapshot = { ownerKey: null, items: EMPTY };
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

function persist(ownerKey: string, items: readonly string[]) {
  void AsyncStorage.setItem(`${STORAGE_KEY_PREFIX}${ownerKey}`, JSON.stringify(items)).catch(() => undefined);
}

/** `query` first, any earlier spelling of it removed, capped at the limit. */
export function withRecentSearch(items: readonly string[], query: string): string[] {
  const text = query.trim().replace(/\s+/g, ' ');
  if (text.length < 2) {
    return [...items];
  }
  const key = text.toLowerCase();
  return [text, ...items.filter((item) => item.toLowerCase() !== key)].slice(0, RECENT_SEARCHES_LIMIT);
}

export async function loadRecentSearches(ownerKey: string): Promise<void> {
  if (snapshot.ownerKey === ownerKey) {
    return;
  }
  // Drop the previous owner's history immediately; never show it under this one.
  const pending: Snapshot = { ownerKey, items: EMPTY };
  emit(pending);
  try {
    const raw = await AsyncStorage.getItem(`${STORAGE_KEY_PREFIX}${ownerKey}`);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (snapshot.ownerKey !== ownerKey) {
      return;
    }
    const stored = Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string').slice(0, RECENT_SEARCHES_LIMIT)
      : [];
    if (snapshot === pending) {
      emit({ ownerKey, items: stored });
      return;
    }
    // A search landed while storage was read: keep it first, then the stored history.
    const items = [...snapshot.items].reverse().reduce<string[]>((acc, item) => withRecentSearch(acc, item), stored);
    emit({ ownerKey, items });
    persist(ownerKey, items);
  } catch {
    // Corrupt or unreadable: start empty.
  }
}

export function addRecentSearch(ownerKey: string, query: string) {
  const base = snapshot.ownerKey === ownerKey ? snapshot.items : EMPTY;
  const items = withRecentSearch(base, query);
  emit({ ownerKey, items });
  persist(ownerKey, items);
}

export function clearRecentSearches(ownerKey: string) {
  emit({ ownerKey, items: EMPTY });
  persist(ownerKey, EMPTY);
}

export function useRecentSearches() {
  const { sessionOwnerKey } = useAppServices();
  const current = useSyncExternalStore(subscribe, () => snapshot);

  useEffect(() => {
    void loadRecentSearches(sessionOwnerKey);
  }, [sessionOwnerKey]);

  return {
    items: current.ownerKey === sessionOwnerKey ? current.items : EMPTY,
    add: useCallback((query: string) => addRecentSearch(sessionOwnerKey, query), [sessionOwnerKey]),
    clear: useCallback(() => clearRecentSearches(sessionOwnerKey), [sessionOwnerKey]),
  };
}
