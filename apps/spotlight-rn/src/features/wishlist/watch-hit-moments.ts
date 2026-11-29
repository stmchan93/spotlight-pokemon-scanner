import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';

import type { ResolvedWatchTarget } from '@/features/wishlist/watch-target';
import { useAppServices } from '@/providers/app-providers';

/*
  The one-time "Hit target 🎯" moment on a Watchlist row.

  On device we keep, per session owner, the watch keys the user has already SEEN
  at target. A watch at target that is not in that set gets the moment (and one
  success haptic per batch), then joins the set. A watch that leaves "hit" drops
  out of it, so hitting the target again later is a new moment.

  Persisted account data, so the key carries `sessionOwnerKey`: one account's
  seen set never suppresses (or triggers) another's.
*/

const STORAGE_KEY_PREFIX = '@spotlight/watchlist/seen-hits/';

/** How long the badge + tint stay on the row. */
export const HIT_MOMENT_MS = 5000;

export function seenHitsStorageKey(ownerKey: string): string {
  return `${STORAGE_KEY_PREFIX}${ownerKey}`;
}

export async function readSeenHits(ownerKey: string): Promise<Set<string>> {
  try {
    const raw = await AsyncStorage.getItem(seenHitsStorageKey(ownerKey));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string') : []);
  } catch {
    return new Set();
  }
}

export function writeSeenHits(ownerKey: string, keys: Iterable<string>): void {
  void AsyncStorage.setItem(seenHitsStorageKey(ownerKey), JSON.stringify([...keys])).catch(() => undefined);
}

/** `fresh` = at target now but not seen before; `nextSeen` = exactly what is at target now. */
export function resolveHitMoments(
  seen: ReadonlySet<string>,
  hitKeys: readonly string[],
): { fresh: string[]; nextSeen: Set<string> } {
  return {
    fresh: hitKeys.filter((key) => !seen.has(key)),
    nextSeen: new Set(hitKeys),
  };
}

function sameKeys(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return left.size === right.size && [...left].every((key) => right.has(key));
}

const EMPTY: ReadonlySet<string> = new Set();

/**
 * Watch keys showing the hit moment right now. `enabled` should mean "the list
 * is loaded and on screen" — a moment fired on a hidden tab would be marked
 * seen without being seen.
 */
export function useWatchHitMoments(
  targetsByKey: ReadonlyMap<string, ResolvedWatchTarget>,
  enabled: boolean,
): ReadonlySet<string> {
  const { sessionOwnerKey } = useAppServices();
  const seenRef = useRef<{ ownerKey: string; keys: Set<string> } | null>(null);
  const [moments, setMoments] = useState<ReadonlySet<string>>(EMPTY);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    let cancelled = false;
    const hitKeys = [...targetsByKey].filter(([, target]) => target.state === 'hit').map(([key]) => key);
    void (async () => {
      const cached = seenRef.current?.ownerKey === sessionOwnerKey ? seenRef.current.keys : null;
      const seen = cached ?? await readSeenHits(sessionOwnerKey);
      if (cancelled) {
        return;
      }
      const { fresh, nextSeen } = resolveHitMoments(seen, hitKeys);
      seenRef.current = { ownerKey: sessionOwnerKey, keys: nextSeen };
      if (!sameKeys(seen, nextSeen)) {
        writeSeenHits(sessionOwnerKey, nextSeen);
      }
      if (fresh.length > 0) {
        setMoments((current) => new Set([...current, ...fresh]));
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, sessionOwnerKey, targetsByKey]);

  // Another account signed in: its moments are not this one's.
  useEffect(() => {
    setMoments(EMPTY);
  }, [sessionOwnerKey]);

  useEffect(() => {
    if (moments.size === 0) {
      return undefined;
    }
    const timer = setTimeout(() => setMoments(EMPTY), HIT_MOMENT_MS);
    return () => clearTimeout(timer);
  }, [moments]);

  return moments;
}
