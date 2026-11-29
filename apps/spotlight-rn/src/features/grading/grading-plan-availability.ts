import { useCallback, useSyncExternalStore } from 'react';

import { useAppServices } from '@/providers/app-providers';

/*
  Whether the server has the collection grading plan. Assumed yes until a plan
  read 404s; then "Plan my grading" hides for that owner (scoped by
  `sessionOwnerKey` so one account's answer never applies to another).
*/
let unsupportedOwnerKey: string | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setUnsupportedOwner(ownerKey: string | null) {
  unsupportedOwnerKey = ownerKey;
  listeners.forEach((listener) => listener());
}

/** Test seam. */
export function resetGradingPlanAvailability() {
  setUnsupportedOwner(null);
}

export function useGradingPlanAvailability() {
  const { sessionOwnerKey } = useAppServices();
  const unsupportedOwner = useSyncExternalStore(subscribe, () => unsupportedOwnerKey);
  return {
    supported: unsupportedOwner !== sessionOwnerKey,
    markUnsupported: useCallback(() => setUnsupportedOwner(sessionOwnerKey), [sessionOwnerKey]),
  };
}
