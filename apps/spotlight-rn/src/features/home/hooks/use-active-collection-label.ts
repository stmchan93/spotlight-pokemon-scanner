import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';

import { ALL_COLLECTIONS_ID, type CollectionsSnapshot } from '@spotlight/api-client';

import { useAppServices } from '@/providers/app-providers';

// Same cap as PortfolioScreen: first paint never waits on the collections read for long.
const COLLECTION_SCOPE_WAIT_MS = 2000;

export type ActiveCollectionLabel = {
  /** The selected collection's name ("Main Collection"), as the Collection tab shows it. */
  name: string;
  /** Safe to start the holdings reads (see PortfolioScreen's `isCollectionScopeResolved`). */
  isScopeResolved: boolean;
  /** The collections read, for the picker sheet. */
  snapshot: CollectionsSnapshot | null;
  setSnapshot: Dispatch<SetStateAction<CollectionsSnapshot | null>>;
  isReloading: boolean;
  /** Re-reads the collections (after a picker edit). */
  reload: () => Promise<void>;
};

/** Name of the collection Profile → Collection has selected, read once. */
export function useActiveCollectionLabel(): ActiveCollectionLabel {
  const { spotlightRepository, activeCollectionID, isActiveCollectionRestored, setActiveCollectionID } = useAppServices();
  const [snapshot, setSnapshot] = useState<CollectionsSnapshot | null>(null);
  const [hasRead, setHasRead] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [isReloading, setIsReloading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    spotlightRepository
      .listCollections()
      .then((next) => {
        if (!cancelled) {
          setSnapshot(next);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setHasRead(true);
        }
      });
    const timer = setTimeout(() => setTimedOut(true), COLLECTION_SCOPE_WAIT_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [spotlightRepository]);

  // Overview can mount before Profile, so it resolves the aggregate placeholder to a
  // real collection the same way PortfolioScreen does (server default, else the first);
  // otherwise a cold start shows "All Collections" until Profile is visited.
  useEffect(() => {
    const collections = snapshot?.collections;
    if (!collections || collections.length === 0 || !isActiveCollectionRestored) {
      return;
    }
    if (activeCollectionID !== ALL_COLLECTIONS_ID && collections.some((c) => c.id === activeCollectionID)) {
      return;
    }
    const fallback = collections.find((c) => c.id === snapshot?.defaultCollectionID) ?? collections[0];
    setActiveCollectionID(fallback.id);
  }, [activeCollectionID, isActiveCollectionRestored, setActiveCollectionID, snapshot]);

  const name = useMemo(() => {
    const collections = snapshot?.collections ?? [];
    if (activeCollectionID === ALL_COLLECTIONS_ID) {
      return collections.length === 1 ? collections[0].name : 'All Collections';
    }
    return collections.find((collection) => collection.id === activeCollectionID)?.name ?? 'Main Collection';
  }, [activeCollectionID, snapshot]);

  // Profile → Collection reconciles the aggregate placeholder to a real collection;
  // if it hasn't by the cap, load the aggregate rather than stay blank.
  const isScopeResolved = activeCollectionID !== ALL_COLLECTIONS_ID
    || timedOut
    || (isActiveCollectionRestored && hasRead && (snapshot?.collections.length ?? 0) === 0);

  const reload = useCallback(async () => {
    setIsReloading(true);
    try {
      setSnapshot(await spotlightRepository.listCollections());
    } catch {
      // Keep what we have; the next open retries.
    } finally {
      setIsReloading(false);
    }
  }, [spotlightRepository]);

  return { name, isScopeResolved, snapshot, setSnapshot, isReloading, reload };
}
