import { useCallback, useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { useAppServices } from '@/providers/app-providers';

/*
  Whether the Profile balance (and its change line) is masked, on device.
  Shown by default; the eye button hides it until tapped again, across
  launches. Keyed by `sessionOwnerKey` so one account's choice never applies to
  another on a shared phone.
*/
const STORAGE_KEY_PREFIX = '@spotlight/portfolio/summary-hidden/';
/**
 * The pre-owner-scoping key (one value for the whole device). Read only as a
 * fallback for an owner with no value of their own, so a balance someone hid
 * before this change stays hidden.
 */
export const LEGACY_PORTFOLIO_SUMMARY_HIDDEN_STORAGE_KEY = '@spotlight/portfolio/summary-hidden';

export function portfolioSummaryHiddenStorageKey(ownerKey: string): string {
  return `${STORAGE_KEY_PREFIX}${ownerKey}`;
}

type Snapshot = { ownerKey: string | null; hidden: boolean };

let snapshot: Snapshot = { ownerKey: null, hidden: false };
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

async function loadHidden(ownerKey: string): Promise<void> {
  if (snapshot.ownerKey === ownerKey) {
    return;
  }
  // Never show the previous owner's choice under this one.
  const pending: Snapshot = { ownerKey, hidden: false };
  emit(pending);
  try {
    let raw = await AsyncStorage.getItem(portfolioSummaryHiddenStorageKey(ownerKey));
    if (raw == null) {
      raw = await AsyncStorage.getItem(LEGACY_PORTFOLIO_SUMMARY_HIDDEN_STORAGE_KEY);
    }
    // A tap made while storage was read wins.
    if (snapshot === pending) {
      emit({ ownerKey, hidden: raw === '1' });
    }
  } catch {
    // Unreadable: keep the default (shown).
  }
}

function persistHidden(ownerKey: string, hidden: boolean) {
  // '0' rather than a removal, so the legacy fallback can't resurrect a hide.
  void AsyncStorage.setItem(portfolioSummaryHiddenStorageKey(ownerKey), hidden ? '1' : '0').catch(() => undefined);
}

export type UsePortfolioSummaryVisibilityResult = {
  isHidden: boolean;
  setHidden: (value: boolean) => void;
  toggle: () => void;
};

export function usePortfolioSummaryVisibility(): UsePortfolioSummaryVisibilityResult {
  const { sessionOwnerKey } = useAppServices();
  const current = useSyncExternalStore(subscribe, () => snapshot);

  useEffect(() => {
    void loadHidden(sessionOwnerKey);
  }, [sessionOwnerKey]);

  const isHidden = current.ownerKey === sessionOwnerKey ? current.hidden : false;

  const setHidden = useCallback((value: boolean) => {
    if (snapshot.ownerKey === sessionOwnerKey && snapshot.hidden === value) {
      return;
    }
    emit({ ownerKey: sessionOwnerKey, hidden: value });
    persistHidden(sessionOwnerKey, value);
  }, [sessionOwnerKey]);

  const toggle = useCallback(() => {
    const wasHidden = snapshot.ownerKey === sessionOwnerKey ? snapshot.hidden : false;
    emit({ ownerKey: sessionOwnerKey, hidden: !wasHidden });
    persistHidden(sessionOwnerKey, !wasHidden);
  }, [sessionOwnerKey]);

  return { isHidden, setHidden, toggle };
}

export function __resetPortfolioSummaryVisibilityForTests(): void {
  snapshot = { ownerKey: null, hidden: false };
}
