import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { historyRanges, isServerBusyError } from '@spotlight/api-client';
import type {
  ChartMode,
  InventoryCardEntry,
  PortfolioDashboard,
  PortfolioChartPoint,
  PortfolioHistoryRange,
  RecentSaleRecord,
} from '@spotlight/api-client';

import { useTabsPage } from '@/contexts/tabs-page-context';
import { reflectInventoryCacheIntoDashboard } from '@/features/portfolio/optimistic-inventory';
import { persistDashboard, readPersistedDashboard } from '@/features/portfolio/persisted-dashboard';
import { prefetchCardImages } from '@/lib/card-images';
import { settleWithin } from '@/lib/load-deadline';
import { useForegroundRefetch } from '@/lib/use-foreground-refetch';
import {
  formatEditableSellPrice,
  parseSellPrice,
  sanitizeSellPriceText,
} from '@/lib/price-input';
import { useAppServices } from '@/providers/app-providers';

const maxRecentSales = 9;

const DEFAULT_PORTFOLIO_RANGE: PortfolioHistoryRange = '1M';
// The chart's pills other than the open default, in the order people tap them.
const BACKGROUND_PREFETCH_RANGES: readonly PortfolioHistoryRange[] = ['1W', '3M', '1Y', 'ALL'];

/**
 * Which ranges a payload actually answered.
 *
 * `GET /portfolio/dashboard` returns every range's history + summary + ledger
 * in its `ranges` map, so after the dashboard lands a range tap is a state
 * change — no request. Only a range the payload did NOT carry with points
 * (an older backend that computed just the open range, or a section that
 * failed) is fetched per-range on tap, and the background prefetch runs only
 * when at least one such range is missing. A range that came back empty stays
 * unloaded so the next tap still retries it.
 *
 * Module-scoped on purpose: it closes over nothing from the component, so it
 * needs no identity in any hook dependency list.
 */
const rangesWithData = (source: PortfolioDashboard): Set<PortfolioHistoryRange> => {
  const loaded = new Set<PortfolioHistoryRange>();
  for (const range of historyRanges) {
    if ((source.ranges[range]?.portfolio.length ?? 0) > 0) {
      loaded.add(range);
    }
  }
  return loaded;
};

/**
 * How old the dashboard on screen has to be before merely returning to the
 * Collection tab is worth re-reading it.
 *
 * Two minutes because that is the shape of the cost: the dashboard read is the
 * slow one (seconds, and slower still on a cold backend cache), and prices move
 * on a daily sync — so a snapshot a minute old is not meaningfully wrong, while
 * paying seconds for it every time the user glances at another tab is. Anything
 * that genuinely changes the data bumps `dataVersion` and refetches regardless
 * of this, and pull-to-refresh always bypasses it.
 */
export const portfolioRefetchStaleMs = 2 * 60 * 1000;

/** Shown when a Collection read passes the user-load deadline. */
export const PORTFOLIO_LOAD_TIMEOUT_MESSAGE = 'Your collection is taking too long to load. Check your connection and try again.';

const emptyPortfolioDashboard: PortfolioDashboard = {
  summary: {
    currentValue: 0,
    changeAmount: 0,
    changePercent: 0,
    asOfLabel: 'Today',
  },
  inventoryCount: 0,
  inventoryItems: [],
  recentSales: [],
  ranges: {
    '1W': { portfolio: [], sales: [] },
    '1M': { portfolio: [], sales: [] },
    '3M': { portfolio: [], sales: [] },
    YTD: { portfolio: [], sales: [] },
    '1Y': { portfolio: [], sales: [] },
    ALL: { portfolio: [], sales: [] },
  },
};

function calculateInventoryValue(entries: InventoryCardEntry[]) {
  return Number(entries.reduce((sum, entry) => {
    if (!entry.hasMarketPrice) {
      return sum;
    }

    return sum + Math.max(0, entry.marketPrice) * Math.max(0, entry.quantity);
  }, 0).toFixed(2));
}

function buildInventoryFallbackDashboard(entries: InventoryCardEntry[]): PortfolioDashboard {
  const currentValue = calculateInventoryValue(entries);

  return {
    ...emptyPortfolioDashboard,
    summary: {
      currentValue,
      changeAmount: 0,
      changePercent: 0,
      asOfLabel: 'Current snapshot',
    },
    inventoryCount: entries.length,
    inventoryItems: entries,
  };
}

function mergeDashboardInventory(
  dashboard: PortfolioDashboard,
  inventoryItems: InventoryCardEntry[],
): PortfolioDashboard {
  return {
    ...dashboard,
    inventoryCount: inventoryItems.length,
    inventoryItems,
  };
}

function dashboardHasHydratedSeries(dashboard: PortfolioDashboard) {
  return Object.values(dashboard.ranges).some((range) => {
    return range.portfolio.length > 0 || range.sales.length > 0;
  });
}

function normalizeChartPointDate(isoDate: string) {
  return isoDate.includes('T') ? isoDate : `${isoDate}T12:00:00.000Z`;
}

function updateSalesSeriesForSalePrice(
  points: PortfolioChartPoint[],
  sale: RecentSaleRecord,
  priceDelta: number,
) {
  if (points.length === 0 || priceDelta === 0) {
    return points;
  }

  const saleTimestamp = Date.parse(sale.soldAtISO);
  let closestIndex = 0;
  let closestDistance = Number.POSITIVE_INFINITY;

  points.forEach((point, index) => {
    const pointTimestamp = Date.parse(normalizeChartPointDate(point.isoDate));
    const distance = Math.abs(pointTimestamp - saleTimestamp);

    if (distance < closestDistance) {
      closestDistance = distance;
      closestIndex = index;
    }
  });

  return points.map((point, index) => {
    if (index !== closestIndex) {
      return point;
    }

    return {
      ...point,
      value: Math.max(0, Number((point.value + priceDelta).toFixed(2))),
    };
  });
}

function applySalePriceEdit(
  dashboard: PortfolioDashboard,
  saleId: string,
  nextSoldPrice: number,
) {
  const existingSale = dashboard.recentSales.find((sale) => sale.id === saleId);
  if (!existingSale || existingSale.kind !== 'sold') {
    return dashboard;
  }

  const priceDelta = Number((nextSoldPrice - existingSale.soldPrice).toFixed(2));
  if (priceDelta === 0) {
    return dashboard;
  }

  const recentSales = dashboard.recentSales.map((sale) => {
    if (sale.id !== saleId) {
      return sale;
    }

    return {
      ...sale,
      soldPrice: nextSoldPrice,
    };
  });

  return {
    ...dashboard,
    recentSales,
    ranges: {
      '1W': {
        ...dashboard.ranges['1W'],
        sales: updateSalesSeriesForSalePrice(dashboard.ranges['1W'].sales, existingSale, priceDelta),
      },
      '1M': {
        ...dashboard.ranges['1M'],
        sales: updateSalesSeriesForSalePrice(dashboard.ranges['1M'].sales, existingSale, priceDelta),
      },
      '3M': {
        ...dashboard.ranges['3M'],
        sales: updateSalesSeriesForSalePrice(dashboard.ranges['3M'].sales, existingSale, priceDelta),
      },
      YTD: {
        ...dashboard.ranges.YTD,
        sales: updateSalesSeriesForSalePrice(dashboard.ranges.YTD.sales, existingSale, priceDelta),
      },
      '1Y': {
        ...dashboard.ranges['1Y'],
        sales: updateSalesSeriesForSalePrice(dashboard.ranges['1Y'].sales, existingSale, priceDelta),
      },
      ALL: {
        ...dashboard.ranges.ALL,
        sales: updateSalesSeriesForSalePrice(dashboard.ranges.ALL.sales, existingSale, priceDelta),
      },
    },
  };
}

type PortfolioScreenModelOptions = {
  /**
   * Hold the FIRST load until the caller knows which collection it is asking
   * about. Every read here is scoped to `activeCollectionID`, and a scope change
   * blanks the model and refetches (see the reset effect below) — so loading
   * under the aggregate placeholder and then resolving to a real collection pays
   * for the expensive dashboard twice on every cold start, and throws the first
   * answer away.
   *
   * Defaults to true for callers with no scope of their own to resolve
   * (`sales-history-screen`).
   */
  isCollectionScopeResolved?: boolean;
  /** Re-read on return to the foreground after a failure or a stale read (Collection tab only). */
  refetchOnForeground?: boolean;
};

export function usePortfolioScreenModel({
  isCollectionScopeResolved = true,
  refetchOnForeground = false,
}: PortfolioScreenModelOptions = {}) {
  const {
    spotlightRepository,
    dataVersion,
    sessionOwnerKey,
    inventoryEntriesCache,
    setInventoryEntriesCache,
    portfolioDashboardCache,
    setPortfolioDashboardCache,
    activeCollectionID,
  } = useAppServices();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [dashboard, setDashboard] = useState<PortfolioDashboard>(
    () => portfolioDashboardCache
      ?? (inventoryEntriesCache ? buildInventoryFallbackDashboard(inventoryEntriesCache) : emptyPortfolioDashboard),
  );
  const [hasLoadedInventory, setHasLoadedInventory] = useState(inventoryEntriesCache !== null);
  const [hasLoadedDashboard, setHasLoadedDashboard] = useState(portfolioDashboardCache !== null);
  const [isLoadingInventory, setIsLoadingInventory] = useState(inventoryEntriesCache === null);
  const [isLoadingDashboard, setIsLoadingDashboard] = useState(portfolioDashboardCache === null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isDashboardStale, setIsDashboardStale] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  // True once we have any dashboard worth showing (live, in-memory, or persisted)
  // — used to suppress the blocking error when we can keep showing the last chart.
  const hasUsableDashboardRef = useRef<boolean>(portfolioDashboardCache !== null);
  // Mirror the dashboard we're CURRENTLY showing into a ref so the async loaders
  // can compare against it without being re-created on every dashboard change.
  const dashboardRef = useRef(dashboard);
  dashboardRef.current = dashboard;
  const [selectedRange, setSelectedRange] = useState<PortfolioHistoryRange>(DEFAULT_PORTFOLIO_RANGE);
  // Open-range loading: the dashboard now computes only the open range; other
  // ranges are fetched on demand when the user switches to them. `loadingRange`
  // drives the chart skeleton during that fetch; `loadedRangesRef` tracks which
  // ranges are already populated so re-selecting them is instant.
  const [loadingRange, setLoadingRange] = useState<PortfolioHistoryRange | null>(null);
  const selectedRangeRef = useRef<PortfolioHistoryRange>(selectedRange);
  useEffect(() => {
    selectedRangeRef.current = selectedRange;
  }, [selectedRange]);
  // Same reason as the range ref: `loadDashboard` must not be re-created when the
  // collection changes, or the auto-refresh effect re-fires on every switch.
  // Assigned during RENDER, not in an effect: the loaders below also use it to
  // decide whether a response that just landed still belongs to the collection
  // on screen, and a promise can settle before React flushes passive effects. An
  // effect-assigned ref would still read the collection the user just left at
  // that moment, and the guard would wave the stale response through.
  const activeCollectionIDRef = useRef(activeCollectionID);
  activeCollectionIDRef.current = activeCollectionID;
  // Which collection the dashboard currently ON SCREEN belongs to. Distinct from
  // `activeCollectionIDRef` (what the next load will ask for) — the gap between
  // the two is exactly the "switched, refetch in flight" window.
  const displayedCollectionIDRef = useRef(activeCollectionID);
  // The same pair, for the INVENTORY read. Kept separate from the dashboard's
  // because the two land independently, and the suspicious-empty guard has to
  // ask "did THIS collection have cards a moment ago?" rather than "did any".
  const displayedInventoryCollectionIDRef = useRef(activeCollectionID);
  const inventoryEntriesCacheRef = useRef(inventoryEntriesCache);
  inventoryEntriesCacheRef.current = inventoryEntriesCache;
  const loadedRangesRef = useRef<Set<PortfolioHistoryRange>>(new Set<PortfolioHistoryRange>([DEFAULT_PORTFOLIO_RANGE]));
  // The shared caches are keyed by owner AND collection, so after a switch this
  // is already the NEW collection's cache (null the first time it is opened).
  // Read through a ref so the reset effect below doesn't re-run every time a
  // load writes to the cache.
  const portfolioDashboardCacheRef = useRef(portfolioDashboardCache);
  portfolioDashboardCacheRef.current = portfolioDashboardCache;
  const previousCollectionIDRef = useRef(activeCollectionID);
  const [chartMode, setChartMode] = useState<ChartMode>('portfolio');
  const [inventoryExpanded, setInventoryExpanded] = useState(true);
  const [recentSalesExpanded, setRecentSalesExpanded] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [editingSaleId, setEditingSaleId] = useState<string | null>(null);
  const [editingSalePriceText, setEditingSalePriceText] = useState('');
  // Unscoped (cross-collection) entries, fetched lazily when the Collection
  // search needs them. Null = not fetched; the cache is dropped whenever the
  // scoped inventory refetches so the two lists can't drift apart, and the
  // generation counter discards a fetch that was in flight at that moment.
  const [allInventoryEntries, setAllInventoryEntries] = useState<InventoryCardEntry[] | null>(null);
  const allInventoryRequestedRef = useRef(false);
  const allInventoryGenerationRef = useRef(0);

  // In-flight range reads (see `fetchRange`); declared ahead of the reset
  // effect below, which aborts them on a collection switch.
  const rangeRequestsRef = useRef(new Map<PortfolioHistoryRange, {
    promise: Promise<void>;
    controller: AbortController;
  }>());
  const stagedRangesRef = useRef(new Map<PortfolioHistoryRange, PortfolioDashboard['ranges'][PortfolioHistoryRange]>());
  // Bumped to stop a running background prefetch loop.
  const prefetchGenerationRef = useRef(0);
  // The selected range's last read was shed by the backend (503) — "busy".
  const [busyRange, setBusyRange] = useState<PortfolioHistoryRange | null>(null);
  const abortRangeRequests = useCallback((keep?: PortfolioHistoryRange) => {
    prefetchGenerationRef.current += 1;
    for (const [range, entry] of rangeRequestsRef.current) {
      if (range !== keep) {
        entry.controller.abort();
        rangeRequestsRef.current.delete(range);
      }
    }
  }, []);
  useEffect(() => () => abortRangeRequests(), [abortRangeRequests]);

  // A dashboard belongs to the collection it was read for. `dashboard` is local
  // state that nothing re-scopes, so switching collections used to leave the
  // PREVIOUS collection's balance, chart and cards on screen under the new
  // collection's name for the whole 5-10s the refetch takes — and, when the new
  // collection was empty, the 'empty' result was rejected as suspicious and the
  // old value stayed for good. Drop it the moment the scope changes: show this
  // collection's cache if we have one, otherwise nothing (with the loading
  // states set, so the chart shows its skeleton rather than a bogus flat line).
  useEffect(() => {
    if (previousCollectionIDRef.current === activeCollectionID) {
      return;
    }
    previousCollectionIDRef.current = activeCollectionID;

    const cached = portfolioDashboardCacheRef.current;
    const next = cached ?? emptyPortfolioDashboard;
    setDashboard(next);
    // The loaders read this ref, and they can land before React re-renders.
    dashboardRef.current = next;
    displayedCollectionIDRef.current = activeCollectionID;
    hasUsableDashboardRef.current = cached !== null;
    loadedRangesRef.current = cached
      ? rangesWithData(cached)
      : new Set<PortfolioHistoryRange>([selectedRangeRef.current]);
    stagedRangesRef.current.clear();
    abortRangeRequests();
    setLoadingRange(null);
    setBusyRange(null);
    setHasLoadedDashboard(cached !== null);
    setHasLoadedInventory(cached !== null);
    setIsLoadingDashboard(cached === null);
    setIsLoadingInventory(cached === null);
    setIsDashboardStale(false);
    setLastUpdatedAt(null);
    setLoadError(null);
    // A search typed against one collection must not silently filter the next.
    setSearchQuery('');
  }, [abortRangeRequests, activeCollectionID]);

  const loadInventory = useCallback(async () => {
    const requestedCollectionID = activeCollectionIDRef.current;
    setIsLoadingInventory(true);
    // The cross-collection cache is only as fresh as the scoped read beside it.
    allInventoryGenerationRef.current += 1;
    allInventoryRequestedRef.current = false;
    setAllInventoryEntries(null);
    const request = spotlightRepository.loadInventoryEntries({
      collectionID: requestedCollectionID,
    });
    // At the deadline the spinner ends in the error state; a late answer still lands.
    const firstOutcome = await settleWithin(request);
    let timedOut = false;
    if (firstOutcome.timedOut) {
      timedOut = true;
      if (requestedCollectionID === activeCollectionIDRef.current) {
        setLoadError((current) => current ?? PORTFOLIO_LOAD_TIMEOUT_MESSAGE);
        setIsLoadingInventory(false);
      }
    }
    const loadResult = firstOutcome.timedOut ? await request : firstOutcome.value;

    // A response belongs to the collection it was REQUESTED for. Switching
    // collections re-fires the load effect but cannot cancel the read already in
    // flight, so the read for the collection you just left routinely lands after
    // the switch — and this writes straight into `dashboard`, which is now the
    // new collection's. That put the previous collection's cards (and, with no
    // hydrated series yet, its value) back on screen under the new collection's
    // name. Drop it: the load for the collection actually on screen is already in
    // flight and owns the loading state, so we deliberately leave that alone.
    if (requestedCollectionID !== activeCollectionIDRef.current) {
      return;
    }

    /*
      ─────────────────────────────────────────────────────────────────────────
      A SUDDEN EMPTY IS NOT BELIEVED. Reported as "my collection was EMPTY —
      everything was gone", then it came back on its own.
      ─────────────────────────────────────────────────────────────────────────
      `loadDashboard` below has had this guard for a while; this path never got
      it, and this is the one that does the damage. An empty inventory is not
      just an empty grid: it is written to `inventoryEntriesCache`, and
      `reflectInventoryCacheIntoDashboard` treats that cache as AUTHORITATIVE
      for membership — so every dashboard row is dropped and the headline
      balance falls to ~$0. One transient empty read blanks the whole screen.

      And several things upstream can produce a 200-with-zero-rows that is not
      the truth: the backend skips holdings whose card id the local catalog
      cannot resolve (mid catalog sync), it caches the computed payload under a
      version token that does not fingerprint catalog health, a stale persisted
      collection id scopes the read to a collection that no longer exists, and
      an empty 200 body is classified as success. None of those are errors, so
      none of them arrive as `state: 'error'`.

      Same reasoning and the same shape as the dashboard guard: an empty is only
      suspicious when we already had something FOR THIS COLLECTION. Switching to
      a genuinely new collection must still be allowed to be empty, or the
      previous collection's cards linger under the new one's name.
    */
    const hadEntriesForThisCollection =
      (inventoryEntriesCacheRef.current?.length ?? 0) > 0 &&
      requestedCollectionID === displayedInventoryCollectionIDRef.current;
    const isSuspiciousEmpty =
      loadResult.state === 'empty' && loadResult.data?.length === 0 && hadEntriesForThisCollection;

    if (loadResult.data && loadResult.state !== 'error' && !isSuspiciousEmpty) {
      const inventoryItems = loadResult.data;

      setInventoryEntriesCache(inventoryItems);
      displayedInventoryCollectionIDRef.current = requestedCollectionID;
      setHasLoadedInventory(true);
      if (timedOut) {
        setLoadError((current) => (current === PORTFOLIO_LOAD_TIMEOUT_MESSAGE ? null : current));
      }
      setDashboard((currentDashboard) => {
        if (dashboardHasHydratedSeries(currentDashboard)) {
          return mergeDashboardInventory(currentDashboard, inventoryItems);
        }

        return buildInventoryFallbackDashboard(inventoryItems);
      });
    } else if (isSuspiciousEmpty) {
      // Keep what is on screen and let the next read revalidate. Deliberately
      // does NOT set `loadError`: nothing failed as far as the user is
      // concerned, and an error card over a correct collection is its own lie.
    } else {
      setLoadError(loadResult.errorMessage);
    }

    setIsLoadingInventory(false);
  }, [setInventoryEntriesCache, spotlightRepository]);

  // Backs the "In other collections" search section: one unscoped read per
  // invalidation, latched so repeated triggers while it is in flight no-op. A
  // failed read unlatches, so the next search trigger may retry.
  const ensureAllInventoryLoaded = useCallback(async () => {
    if (allInventoryRequestedRef.current) {
      return;
    }
    allInventoryRequestedRef.current = true;
    const generation = allInventoryGenerationRef.current;
    const loadResult = await spotlightRepository.loadInventoryEntries();
    if (generation !== allInventoryGenerationRef.current) {
      return;
    }
    if (loadResult.data && loadResult.state !== 'error') {
      setAllInventoryEntries(loadResult.data);
    } else {
      allInventoryRequestedRef.current = false;
    }
  }, [spotlightRepository]);

  /*
    Hydrate the last persisted dashboard when there is no in-memory cache, so the
    real balance and chart are on screen immediately instead of a dash and a
    skeleton while the slow live read runs.

    KEYED ON THE COLLECTION, NOT ON MOUNT — and that is the whole fix.

    `readPersistedDashboard` refuses a snapshot saved for a different collection
    (correctly: it is still valid for ITS collection, just not this one). But
    `activeCollectionID` does not start out correct. It starts as the
    `ALL_COLLECTIONS_ID` placeholder and is restored from disk a beat later, so a
    mount-only effect asked storage for the PLACEHOLDER's snapshot, got the
    deliberate null, and never ran again. The restore then changed the cache
    scope, the reset effect above saw no cache for the new scope and set
    `hasLoadedDashboard` back to false — and the headline printed "—" until the
    live dashboard landed seconds later, with the correct snapshot sitting unread
    on disk the entire time.

    Re-running per collection also covers the switch case for free: opening a
    collection you have visited before paints its saved numbers at once.

    Every guard below still holds. `hasUsableDashboardRef` means a live or cached
    dashboard already won, and the ref (not state) is what makes that true even
    when the live read resolves before this disk read does — persisted data must
    never overwrite fresher data, whichever order they land in.
  */
  useEffect(() => {
    if (portfolioDashboardCache !== null || hasUsableDashboardRef.current) {
      return;
    }
    let cancelled = false;
    void (async () => {
      const persisted = await readPersistedDashboard(sessionOwnerKey, activeCollectionID);
      // Scoped for the same reason as the loaders: this snapshot is only valid
      // for the collection it was read for, and the user can switch while the
      // disk read is in flight.
      if (
        cancelled
        || activeCollectionIDRef.current !== activeCollectionID
        || hasUsableDashboardRef.current
        || !persisted
      ) {
        return;
      }
      setDashboard(persisted.dashboard);
      setPortfolioDashboardCache(persisted.dashboard);
      setInventoryEntriesCache(persisted.dashboard.inventoryItems);
      setHasLoadedDashboard(true);
      setIsLoadingDashboard(false);
      setLastUpdatedAt(persisted.savedAt || null);
      displayedCollectionIDRef.current = activeCollectionID;
      hasUsableDashboardRef.current = true;
    })();
    return () => {
      cancelled = true;
    };
    // `portfolioDashboardCache` is read, not depended on: it flips to non-null as
    // soon as this effect succeeds, and re-running on that would be a no-op that
    // only re-reads disk. The collection scope is the real trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCollectionID, sessionOwnerKey]);

  // Only the NEWEST dashboard read may land. This read takes 5-40s on a busy
  // backend, so one started before a delete routinely resolves after the
  // delete's own refetch was issued — and applied verbatim it put the deleted
  // holding back into the chart (and the cache) with nothing left to correct it
  // if the newer read then timed out.
  const dashboardRequestSeqRef = useRef(0);

  // Fetch one range. Shared by a tap and the background prefetch, so a tap on a
  // range already in flight waits on that same request. A fetched range is
  // STAGED, not merged: merging replaces the dashboard and re-renders the whole
  // screen, and four background merges made the pills lag. It joins the
  // dashboard when it is selected (or lands while selected).
  //
  // Each read carries its own AbortController: switching range aborts the
  // others, switching collection or unmounting aborts all of them, so a busy
  // backend isn't still serving reads nobody will look at.
  const applyStagedRange = useCallback((range: PortfolioHistoryRange) => {
    const bucket = stagedRangesRef.current.get(range);
    if (!bucket) {
      return false;
    }
    stagedRangesRef.current.delete(range);
    loadedRangesRef.current.add(range);
    setDashboard((prev) => ({ ...prev, ranges: { ...prev.ranges, [range]: bucket } }));
    return true;
  }, []);
  const fetchRange = useCallback((range: PortfolioHistoryRange) => {
    const inFlight = rangeRequestsRef.current.get(range);
    if (inFlight) {
      return inFlight.promise;
    }
    const requestedCollectionID = activeCollectionIDRef.current;
    const controller = new AbortController();
    const promise = (async () => {
      try {
        const bucket = await spotlightRepository.getPortfolioRange(range, {
          collectionID: requestedCollectionID,
          signal: controller.signal,
        });
        // A range for the collection the user has since left must not land in
        // the new one's chart.
        if (controller.signal.aborted || activeCollectionIDRef.current !== requestedCollectionID) {
          return;
        }
        setBusyRange((current) => (current === range ? null : current));
        const hasData = bucket.portfolio.length > 0 || bucket.sales.length > 0;
        // Only cache a range once it actually returns data. A cold 3M/1Y read can
        // time out and come back empty; caching that empty bucket made re-tapping
        // the month a no-op ("can't toggle"). Leaving an empty result uncached lets
        // the next tap retry (the cold call also warms the backend cache).
        if (hasData) {
          stagedRangesRef.current.set(range, bucket);
          if (selectedRangeRef.current === range) {
            applyStagedRange(range);
          }
        }
      } catch (error) {
        // Leave the range empty — the chart shows its empty state, never crashes.
        // A shed read (503 after its one retry) says so instead of spinning.
        if (!controller.signal.aborted && isServerBusyError(error)) {
          setBusyRange(range);
        }
      } finally {
        if (rangeRequestsRef.current.get(range)?.controller === controller) {
          rangeRequestsRef.current.delete(range);
        }
      }
    })();
    rangeRequestsRef.current.set(range, { promise, controller });
    return promise;
  }, [applyStagedRange, spotlightRepository]);

  // After the open range lands, load any range the dashboard didn't carry, one
  // at a time. Sequential, not parallel: these are the same reads a tap makes,
  // and a burst of them is what overloaded the backend on 9/11. A range or
  // collection switch bumps the generation and stops the loop.
  const prefetchOtherRanges = useCallback(async () => {
    const generation = prefetchGenerationRef.current;
    for (const range of BACKGROUND_PREFETCH_RANGES) {
      if (prefetchGenerationRef.current !== generation) {
        return;
      }
      if (!loadedRangesRef.current.has(range) && !stagedRangesRef.current.has(range)) {
        await fetchRange(range);
      }
    }
  }, [fetchRange]);

  const loadDashboard = useCallback(async () => {
    const requestedCollectionID = activeCollectionIDRef.current;
    dashboardRequestSeqRef.current += 1;
    const requestSeq = dashboardRequestSeqRef.current;
    setIsLoadingDashboard(true);
    // Compute only the open range; the rest are fetched on demand. Read it from a
    // ref so this callback isn't re-created on every range switch (which would
    // re-trigger the auto-refresh effect).
    const openRange = selectedRangeRef.current;
    const request = spotlightRepository.loadPortfolioDashboard({
      range: openRange,
      collectionID: requestedCollectionID,
    });
    // Its retry + fan-out fallback chain can outlast any spinner worth showing:
    // at the deadline, fail like an error (stale / error card) but keep waiting
    // so a late answer still replaces it.
    const firstOutcome = await settleWithin(request);
    if (
      firstOutcome.timedOut
      && requestedCollectionID === activeCollectionIDRef.current
      && requestSeq === dashboardRequestSeqRef.current
    ) {
      setIsDashboardStale(true);
      setLoadError(hasUsableDashboardRef.current ? null : PORTFOLIO_LOAD_TIMEOUT_MESSAGE);
      setIsLoadingDashboard(false);
    }
    const loadResult = firstOutcome.timedOut ? await request : firstOutcome.value;

    // Same scope guard as `loadInventory`, and this is the one the user actually
    // saw: this read takes 5-10s, so switching collections mid-flight is normal,
    // and the answer for the collection you LEFT would then be applied verbatim
    // as the new collection's summary/chart — cached and persisted under the new
    // collection's id, and (when the new collection was empty) locked in for
    // good, because the suspicious-empty guard below then rejected the new
    // collection's own legitimate empty result in favour of it.
    if (requestedCollectionID !== activeCollectionIDRef.current) {
      return;
    }
    // Superseded: the newer read owns the loading state and the result.
    if (requestSeq !== dashboardRequestSeqRef.current) {
      return;
    }

    // The backend returns state 'empty' only when it sees NO inventory AND NO
    // sales. For someone who already has a portfolio that's never legitimate — a
    // real "sold everything" still has sale records, so it comes back 'success'.
    // An 'empty' here means a transient read landed while the backend was busy
    // (e.g. right after rapid scans, which serialize backend work). Accepting it
    // would zero AND cache the value until an app restart, so treat it as a
    // failed refresh: keep the real value and let it revalidate.
    //
    // That reasoning only holds WITHIN one collection. Switching to a
    // just-created collection legitimately returns empty, and treating it as
    // suspicious kept the previous collection's balance on screen under the new
    // collection's name. So the guard applies only when this load is for the same
    // collection the displayed dashboard came from.
    const current = dashboardRef.current;
    // The collection this result is FOR, not whatever is active by the time it
    // landed — re-reading the ref here relabelled a late response as the current
    // collection's, which is what let it be cached and persisted under the wrong
    // collection.
    const loadedCollectionID = requestedCollectionID;
    const isSameCollectionAsDisplayed = displayedCollectionIDRef.current === loadedCollectionID;
    const currentlyHasValue = current.inventoryCount > 0 || current.summary.currentValue > 0;
    const isSuspiciousEmpty =
      loadResult.state === 'empty' && currentlyHasValue && isSameCollectionAsDisplayed;

    if (loadResult.data && loadResult.state !== 'error' && !isSuspiciousEmpty) {
      const savedAt = new Date().toISOString();
      const nextDashboard = loadResult.data;
      // Inventory display is owned by the FAST path: loadInventory reads the
      // local DB (~1s) and the reflect effect applies optimistic add/edit/delete.
      // This consolidated dashboard load is SLOW (5-10s of network/compute), and
      // a full replace here clobbers that fast inventory back to whatever this
      // call happened to read — the "edit the grade on the PDP, Collection takes
      // 5-10s to update" bug. Keep the summary/chart/sales this call computes,
      // but keep the already-fresh inventory rows the fast path put on screen.
      // (loadDashboard always runs paired with loadInventory, so `current`
      // carries the fresh local-DB inventory by the time this lands.)
      setDashboard((current) => {
        const keepInventory =
          current.inventoryItems.length > 0 || dashboardHasHydratedSeries(current);
        return keepInventory
          ? {
              ...nextDashboard,
              inventoryCount: current.inventoryItems.length,
              inventoryItems: current.inventoryItems,
            }
          : nextDashboard;
      });
      // Replace, never merge: a data change must not leave an older range's
      // numbers behind. What the fresh payload answered is what is loaded.
      loadedRangesRef.current = rangesWithData(nextDashboard);
      loadedRangesRef.current.add(openRange);
      stagedRangesRef.current.clear();
      setPortfolioDashboardCache(nextDashboard);
      setInventoryEntriesCache(nextDashboard.inventoryItems);
      setHasLoadedDashboard(true);
      setHasLoadedInventory(true);
      setIsDashboardStale(false);
      setLastUpdatedAt(savedAt);
      hasUsableDashboardRef.current = true;
      displayedCollectionIDRef.current = loadedCollectionID;
      persistDashboard(loadResult.data, savedAt, sessionOwnerKey, loadedCollectionID);
      setLoadError(null);
      // Skipped entirely when the payload carried every range.
      if (BACKGROUND_PREFETCH_RANGES.some((range) => !loadedRangesRef.current.has(range))) {
        void prefetchOtherRanges();
      }
    } else if (loadResult.state === 'error' || isSuspiciousEmpty) {
      // Stale-while-revalidate: if we already have a chart to show, keep it and
      // flag "couldn't refresh" instead of surfacing a blocking error (or, for a
      // suspicious empty, instead of zeroing the value).
      setIsDashboardStale(true);
      setLoadError(hasUsableDashboardRef.current ? null : loadResult.errorMessage);
    } else {
      setLoadError(null);
    }
    setIsLoadingDashboard(false);
  }, [prefetchOtherRanges, sessionOwnerKey, setInventoryEntriesCache, setPortfolioDashboardCache, spotlightRepository]);

  // Switch the chart range. If the range hasn't been loaded yet, fetch it (or
  // join the prefetch already fetching it); the chart shows its skeleton via
  // `loadingRange` until it arrives.
  const selectRange = useCallback((range: PortfolioHistoryRange) => {
    setSelectedRange(range);
    // The ref normally follows state in an effect; a fetch landing before that
    // runs must already see this range as selected.
    selectedRangeRef.current = range;
    setBusyRange(null);
    if (loadedRangesRef.current.has(range) || applyStagedRange(range)) {
      return;
    }
    // Whatever else was loading is for a range the user just left.
    abortRangeRequests(range);
    setLoadingRange(range);
    void fetchRange(range).finally(() => {
      setLoadingRange((current) => (current === range ? null : current));
    });
  }, [abortRangeRequests, applyStagedRange, fetchRange]);

  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([loadInventory(), loadDashboard()]);
    } finally {
      setIsRefreshing(false);
    }
  }, [loadDashboard, loadInventory]);

  // Why: the dashboard refresh fans out 13 parallel requests (inventory +
  // 6 history ranges + 6 ledger ranges). Firing those while the user is on
  // the scanner tab puts a thundering herd on the backend's shared SQLite
  // path right when a scan_match call needs the same connection — that's
  // the contention storm that turned a slab Chansey scan into 118s on
  // staging. Gate the auto-refresh on the portfolio tab being foreground.
  // Pending dataVersion changes are picked up the next time the user
  // switches back to the portfolio tab.
  const { activePage } = useTabsPage();
  const isPortfolioActive = activePage === 'portfolio';

  // ...but the gate is on the AUTO-REFRESH, not on ever loading at all, and for
  // one collection-load's worth of requests that distinction is the difference
  // between a full grid and an empty one.
  //
  // It used not to matter: Collection WAS the landing tab, so it was focused at
  // launch and its first load always ran. Home took that slot, so Collection is
  // now a tab you arrive at later, and `isPortfolioActive` is false until
  // `useIsFocused()` reports the switch — a JS signal driven by a native
  // UITabBarController. Miss that one edge and nothing re-triggers the effect
  // (the loaders are stable and `activeCollectionID`/`dataVersion` have not
  // changed), so the collection stays empty until a pull-to-refresh or a
  // collection switch — exactly "no cards the first time I open it".
  //
  // So the first load is unconditional and only REFRESHES are gated. That keeps
  // the thundering herd off the scanner's SQLite connection, which is what the
  // gate was for: the storm is repeated 13-request dashboard fans while a scan
  // is in flight, not one load of the screen the user just opened.
  const hasRunInitialLoad = useRef(false);
  // What the last load was FOR, so a plain refocus can tell "something changed"
  // from "I am looking at this tab again". Not state: nothing renders from them.
  const lastLoadedCollectionIDRef = useRef<string | null>(null);
  const lastLoadedDataVersionRef = useRef<number | null>(null);
  const lastLoadedAtRef = useRef(0);

  // `activeCollectionID` is a dependency so switching collections refetches. The
  // loaders read it from a ref, so the callbacks stay stable and this effect is
  // the ONLY thing the switch re-triggers.
  useEffect(() => {
    // Ahead of the gate there is nothing to load FOR yet — see
    // `isCollectionScopeResolved`. Deliberately before `hasRunInitialLoad` is
    // set, so the first real load still counts as the first one.
    if (!isCollectionScopeResolved) return;
    if (!isPortfolioActive && hasRunInitialLoad.current) return;

    /*
      A PLAIN RETURN TO THE TAB IS NOT A REASON TO REFETCH.

      `isPortfolioActive` is in this effect's dependencies so that changes made
      elsewhere land when the user comes back. But focus flips false whenever
      Collection loses it — Wishlist and Social, not just the Scanner — so every
      trip away and back re-ran the inventory read AND the dashboard, which is
      the expensive one. Nothing had changed; the screen just went quiet for
      seconds, repeatedly, on a tab the user bounces off constantly.

      So refetch when there is an actual reason: the first load, a different
      collection, a `dataVersion` bump (a scan, an add, an edit — the signal that
      says the data really did change), or data old enough to be worth the wait.
      Anything else keeps what is already on screen, which is what the user came
      back to look at.
    */
    const isFirstLoad = !hasRunInitialLoad.current;
    const scopeChanged = lastLoadedCollectionIDRef.current !== activeCollectionID;
    const dataChanged = lastLoadedDataVersionRef.current !== dataVersion;
    const isStale = Date.now() - lastLoadedAtRef.current >= portfolioRefetchStaleMs;
    if (!isFirstLoad && !scopeChanged && !dataChanged && !isStale) {
      return;
    }

    hasRunInitialLoad.current = true;
    lastLoadedCollectionIDRef.current = activeCollectionID;
    lastLoadedDataVersionRef.current = dataVersion;
    lastLoadedAtRef.current = Date.now();
    void loadInventory();
    void loadDashboard();
  }, [
    activeCollectionID,
    dataVersion,
    isCollectionScopeResolved,
    isPortfolioActive,
    loadDashboard,
    loadInventory,
  ]);

  // Quiet re-read (no pull spinner) when the app returns to the foreground.
  const reloadQuietly = useCallback(() => {
    lastLoadedCollectionIDRef.current = activeCollectionIDRef.current;
    lastLoadedAtRef.current = Date.now();
    void loadInventory();
    void loadDashboard();
  }, [loadDashboard, loadInventory]);
  useForegroundRefetch({
    enabled: refetchOnForeground && isPortfolioActive && isCollectionScopeResolved,
    failed: loadError !== null || isDashboardStale,
    isLoading: isLoadingInventory || isLoadingDashboard,
    lastLoadedAt: lastUpdatedAt ? Date.parse(lastUpdatedAt) : null,
    onRefetch: reloadQuietly,
    staleAfterMs: portfolioRefetchStaleMs,
  });

  // Live-reflect external optimistic adds. When a card is added from the card
  // detail or scanner, `prependOptimisticInventoryEntry` prepends it into the
  // shared inventory cache immediately — but this model owns `dashboard` as
  // local state that doesn't auto-track the cache after mount. Merge any cache
  // entries the on-screen dashboard hasn't seen yet so the new card appears at
  // the top of the grid/list instantly, without waiting on the slow dashboard
  // refetch. Idempotent: `reflectInventoryCacheIntoDashboard` returns the same
  // dashboard reference when the cache introduces no new ids, so this never
  // fights the model's own loads (which set the cache and dashboard together)
  // and the eventual refetch — carrying the same id — replaces the optimistic
  // row seamlessly rather than duplicating it.
  useEffect(() => {
    if (inventoryEntriesCache === null) {
      return;
    }
    setDashboard((current) => reflectInventoryCacheIntoDashboard(current, inventoryEntriesCache));
  }, [inventoryEntriesCache]);

  useEffect(() => {
    if (dashboard.inventoryItems.length === 0 && dashboard.recentSales.length === 0) {
      return;
    }

    void prefetchCardImages(dashboard.inventoryItems.slice(0, 12), 'small');
    void prefetchCardImages(dashboard.recentSales.slice(0, maxRecentSales), 'small');
  }, [dashboard.inventoryItems, dashboard.recentSales]);

  const hasInventoryEntries = dashboard.inventoryItems.length > 0;
  const isLoading = isLoadingInventory || isLoadingDashboard;

  const recentSales = useMemo(() => {
    return dashboard.recentSales.slice(0, maxRecentSales);
  }, [dashboard]);

  const editingSale = useMemo(() => {
    if (!editingSaleId) {
      return null;
    }

    return dashboard.recentSales.find((sale) => sale.id === editingSaleId && sale.kind === 'sold') ?? null;
  }, [dashboard, editingSaleId]);

  const parsedEditingSalePrice = useMemo(() => {
    return parseSellPrice(editingSalePriceText);
  }, [editingSalePriceText]);

  const closeSaleEditor = useCallback(() => {
    setEditingSaleId(null);
    setEditingSalePriceText('');
  }, []);

  const openSaleEditor = useCallback((sale: RecentSaleRecord) => {
    if (sale.kind !== 'sold') {
      return;
    }

    setEditingSaleId(sale.id);
    setEditingSalePriceText(formatEditableSellPrice(sale.soldPrice));
  }, []);

  const updateEditingSalePriceText = useCallback((value: string) => {
    setEditingSalePriceText(sanitizeSellPriceText(value));
  }, []);

  const confirmSalePriceEdit = useCallback(() => {
    if (!editingSaleId || parsedEditingSalePrice == null) {
      return;
    }

    const nextDashboard = applySalePriceEdit(dashboard, editingSaleId, parsedEditingSalePrice);
    setDashboard(nextDashboard);
    setPortfolioDashboardCache(nextDashboard);
    closeSaleEditor();
  }, [closeSaleEditor, dashboard, editingSaleId, parsedEditingSalePrice, setPortfolioDashboardCache]);

  useEffect(() => {
    if (editingSaleId && !editingSale) {
      closeSaleEditor();
    }
  }, [closeSaleEditor, editingSale, editingSaleId]);

  return {
    chartMode,
    dashboard,
    editingSale,
    editingSalePriceText,
    hasLoadedDashboard,
    hasLoadedInventory,
    isLoading,
    isLoadingDashboard,
    isLoadingInventory,
    loadError,
    isDashboardStale,
    lastUpdatedAt,
    canConfirmSalePriceEdit: editingSale !== null && parsedEditingSalePrice != null,
    allInventoryEntries,
    ensureAllInventoryLoaded,
    hasInventoryEntries,
    inventoryExpanded,
    recentSales,
    recentSalesExpanded,
    searchQuery,
    selectedRange,
    // The balance header takes its value AND change from ONE source: the
    // selected range's own summary once that range has points, otherwise
    // `dashboard.summary` for both. Null while the range is still loading (or
    // on a payload predating per-range summaries).
    selectedRangeSummary: (dashboard.ranges[selectedRange]?.portfolio.length ?? 0) > 0
      ? dashboard.ranges[selectedRange]?.summary ?? null
      : null,
    // The chart shows its skeleton while the currently-selected range is being
    // fetched on demand.
    isLoadingSelectedRange: loadingRange === selectedRange,
    // The selected range's read was shed (503) even after its one retry.
    isSelectedRangeBusy: busyRange === selectedRange,
    isRefreshing,
    closeSaleEditor,
    confirmSalePriceEdit,
    openSaleEditor,
    refresh,
    setChartMode,
    setInventoryExpanded,
    setRecentSalesExpanded,
    setSearchQuery,
    // Range switching goes through the on-demand fetcher (kept the exported name
    // so callers don't change).
    setSelectedRange: selectRange,
    updateEditingSalePriceText,
  };
}
