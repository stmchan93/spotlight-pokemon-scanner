import { useCallback, useEffect, useRef, useState } from 'react';

import {
  removeSmartSearchChip,
  type CatalogSearchResult,
  type MarketWindow,
  type SmartSearchChangeSort,
  type SmartSearchChip,
  type SmartSearchIntent,
  type SmartSearchInterpretation,
  type SmartSearchRequest,
  type SmartSearchResult,
  type SmartSearchSort,
} from '@spotlight/api-client';

import { DEBOUNCE_MS, type CatalogSearchScope } from '@/features/catalog/hooks/use-catalog-card-search';
import { classifySearchQuery, type SearchQueryKind } from '@/features/catalog/smart-search-query';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';

/**
 * Search-sheet choices layered on a smart search: the sort and price range
 * re-run the SAME interpretation instead of dropping to a name search
 * (owner 2026-12-07: "cute eevee under 20" sorted high→low showed $2,000 cards).
 */
export type SmartSearchRefine = {
  sort?: SmartSearchSort | null;
  priceMin?: number | null;
  priceMax?: number | null;
};

export function refineSmartInterpretation(
  base: SmartSearchInterpretation,
  refine: SmartSearchRefine | null | undefined,
): SmartSearchInterpretation {
  if (!refine) {
    return base;
  }
  const filter: Record<string, unknown> = { ...base.filter };
  if (refine.priceMin != null) {
    filter.price_min_usd = refine.priceMin;
  }
  if (refine.priceMax != null) {
    filter.price_max_usd = refine.priceMax;
  }
  const sort = refine.sort && refine.sort !== 'relevance' ? refine.sort : base.sort;
  return { ...base, filter, sort };
}

/** "Top 50": never show more rows than the interpretation asked for. */
function capToCount(results: CatalogSearchResult[], interpretation: SmartSearchInterpretation | null) {
  const count = interpretation?.count;
  return count != null && results.length > count ? results.slice(0, count) : results;
}

/** A sentence takes longer to type than a name; wait for the pause (or the keyboard's Search). */
export const SMART_SEARCH_DEBOUNCE_MS = 700;
const PAGE_SIZE = 30;

type SmartState = {
  /** `error`: the request failed or timed out (the server's own `fallback` intent is not an error). */
  status: 'idle' | 'loading' | 'search' | 'fallback' | 'error';
  /** The natural query (`scope::text`) this state belongs to; '' for anything else. */
  key: string;
  interpretation: SmartSearchInterpretation | null;
  chips: SmartSearchChip[];
  results: CatalogSearchResult[];
  nextCursor: string | null;
  /** The server judged a natural-looking query to be a question. */
  isQuestion: boolean;
  /** The server loosened an empty filter and says how ("No Pikachu over $10,000, showing the closest matches."). */
  relaxedMessage: string | null;
};

const IDLE: SmartState = {
  chips: [],
  key: '',
  interpretation: null,
  isQuestion: false,
  nextCursor: null,
  relaxedMessage: null,
  results: [],
  status: 'idle',
};

export type SmartCatalogSearch = {
  kind: SearchQueryKind;
  /** Smart results (and chips) replace the normal search's. */
  isActive: boolean;
  /**
   * A natural query is waiting on its interpretation: the normal results stay
   * hidden. True from the first render after the query changes.
   */
  isLoading: boolean;
  /** The smart request failed or timed out (not the server's `fallback`). */
  isError: boolean;
  /** Show the "Ask Ekalight" row. */
  isQuestion: boolean;
  chips: SmartSearchChip[];
  /** What the server ran (sort, window, count) while `isActive`; null otherwise. */
  interpretation: SmartSearchInterpretation | null;
  /** Capped at the interpretation's `count` ("top 50"). */
  results: CatalogSearchResult[];
  /** Shown above the results when the server loosened an empty filter; null otherwise. */
  relaxedMessage: string | null;
  hasMore: boolean;
  isLoadingMore: boolean;
  loadMore: () => void;
  /** Re-runs the search without the chip's field: no model call. */
  removeChip: (chip: SmartSearchChip) => void;
  /** Keyboard Search: skip the debounce. */
  submit: () => void;
  /** Re-run the current natural query after a failure. */
  retry: () => void;
};

/**
 * Natural-language search beside the normal catalog search. Only `natural`
 * queries call the model; plain ones stay on the normal 275ms path, unless the
 * caller passes `direct` (a % change ranking sent without the model). A
 * failure sets `isError` (and leaves `isActive` false): callers that ignore it
 * show their normal results; Search shows an error with Try again instead.
 */
export type SmartSearchSettled = {
  intent: SmartSearchIntent | 'error';
  interpretation: SmartSearchInterpretation | null;
  resultCount: number;
  /** `direct`: a plain name ranked by % change with no model call (Market tab). */
  trigger: 'query' | 'chip' | 'direct';
};

/** Rank a plain name by % change without the model (`filter.name` = the text). */
export type SmartSearchDirectRanking = {
  sort: SmartSearchChangeSort;
  window: MarketWindow;
  /** The name to rank; defaults to the query (the Market tab cuts a named window out). */
  name?: string;
};

/**
 * First pages of recent query searches (`scope::text`), so the same search
 * asked again (a remount, the screen re-running its query) shows at once with
 * no loader and no second request (owner, 2026-12-07: "it searched again").
 */
const SMART_RESULT_TTL_MS = 5 * 60 * 1000;
const SMART_RESULT_CACHE_MAX = 30;
const smartResultCache = new Map<string, { at: number; result: SmartSearchResult }>();

function cachedSmartResult(key: string): SmartSearchResult | null {
  const hit = smartResultCache.get(key);
  if (!hit || Date.now() - hit.at > SMART_RESULT_TTL_MS) {
    smartResultCache.delete(key);
    return null;
  }
  return hit.result;
}

function rememberSmartResult(key: string, result: SmartSearchResult) {
  smartResultCache.delete(key);
  smartResultCache.set(key, { at: Date.now(), result });
  while (smartResultCache.size > SMART_RESULT_CACHE_MAX) {
    smartResultCache.delete(smartResultCache.keys().next().value as string);
  }
}

/** Tests only. */
export function resetSmartResultCacheForTests() {
  smartResultCache.clear();
}

function stateFromResult(result: SmartSearchResult, key: string): SmartState {
  const isSearch = result.intent === 'search' && result.interpretation != null;
  return isSearch
    ? {
      chips: result.chips,
      interpretation: result.interpretation,
      isQuestion: false,
      key,
      nextCursor: result.nextCursor,
      relaxedMessage: result.relaxedMessage ?? null,
      results: result.results,
      status: 'search',
    }
    : { ...IDLE, isQuestion: result.intent === 'question', key, status: 'fallback' };
}

export function useSmartCatalogSearch({
  enabled,
  query,
  scope,
  rankings = false,
  submitted: submittedQuery = false,
  direct = null,
  refine = null,
  onSettled,
}: {
  enabled: boolean;
  query: string;
  scope: CatalogSearchScope;
  /** Also route "top 50 charizard gainers"-style rankings to the server (Market tab). */
  rankings?: boolean;
  /** `query` changes only on submit: the server decides every multi-word query. */
  submitted?: boolean;
  /** Plain queries: send this interpretation directly (no model) instead of staying idle. */
  direct?: SmartSearchDirectRanking | null;
  /** Search-sheet sort / price range applied on top of the server's interpretation. */
  refine?: SmartSearchRefine | null;
  /** Fires once per landed first page (query or chip), not on later pages. */
  onSettled?: (settled: SmartSearchSettled) => void;
}): SmartCatalogSearch {
  const { spotlightRepository } = useAppServices();
  const onSettledRef = useRef(onSettled);
  useEffect(() => {
    onSettledRef.current = onSettled;
  });
  const trimmed = query.trim();
  const kind: SearchQueryKind = enabled ? classifySearchQuery(trimmed, { rankings, submitted: submittedQuery }) : 'plain';
  const [state, setState] = useState<SmartState>(IDLE);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [submitted, setSubmitted] = useState<string | null>(null);
  // Only the newest request may land.
  const requestRef = useRef(0);
  const inFlightRef = useRef<string | null>(null);
  // The server's own reading of the query (chips applied), before any sheet refine.
  const baseRef = useRef<SmartSearchInterpretation | null>(null);
  const refinedKeyRef = useRef('');

  const run = useCallback(
    async (requestId: number, request: SmartSearchRequest, trigger: SmartSearchSettled['trigger'], key: string) => {
      const startedAt = Date.now();
      try {
        const result = await spotlightRepository.smartSearchCatalog(request);
        if (requestId !== requestRef.current) {
          return;
        }
        const isSearch = result.intent === 'search' && result.interpretation != null;
        // Direct rankings aren't smart searches (no model); the caller counts them.
        if (trigger !== 'direct') {
          capturePostHogEvent(AnalyticsEvent.smartSearchPerformed, {
            chip_count: isSearch ? result.chips.length : 0,
            fell_back: !isSearch,
            intent: result.intent,
            latency_ms: Date.now() - startedAt,
            result_count: isSearch ? result.results.length : 0,
            trigger,
          });
        }
        onSettledRef.current?.({
          intent: result.intent,
          interpretation: isSearch ? result.interpretation : null,
          resultCount: isSearch ? capToCount(result.results, result.interpretation).length : 0,
          trigger,
        });
        if (trigger === 'query' && key) {
          rememberSmartResult(key, result);
        }
        if (trigger === 'query') {
          baseRef.current = isSearch ? result.interpretation : null;
          refinedKeyRef.current = '';
        }
        setState(stateFromResult(result, key));
      } catch {
        if (requestId !== requestRef.current) {
          return;
        }
        if (trigger !== 'direct') {
          capturePostHogEvent(AnalyticsEvent.smartSearchPerformed, {
            chip_count: 0,
            fell_back: true,
            intent: 'error',
            latency_ms: Date.now() - startedAt,
            result_count: 0,
            trigger,
          });
        }
        onSettledRef.current?.({ intent: 'error', interpretation: null, resultCount: 0, trigger });
        setState({ ...IDLE, key, status: 'error' });
      } finally {
        if (requestId === requestRef.current) {
          inFlightRef.current = null;
        }
      }
    },
    [spotlightRepository],
  );

  const directSort = kind === 'plain' && trimmed.length >= 2 ? direct?.sort ?? null : null;
  const directWindow = direct?.window ?? null;
  const directName = direct?.name?.trim() || trimmed;
  const naturalKey = kind === 'natural' ? `${scope}::${trimmed}` : '';
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const requestId = ++requestRef.current;
    setIsLoadingMore(false);
    if (kind !== 'natural' && directSort && directWindow) {
      // Same pause as the plain catalog search, so a fast typist sends one request.
      setState({ ...IDLE, status: 'loading' });
      const interpretation: SmartSearchInterpretation = {
        filter: { name: directName },
        owned: 'any',
        sort: directSort,
        window: directWindow,
      };
      const timer = setTimeout(() => {
        void run(requestId, { game: scope, interpretation, limit: PAGE_SIZE }, 'direct', '');
      }, DEBOUNCE_MS);
      return () => clearTimeout(timer);
    }
    if (kind !== 'natural') {
      inFlightRef.current = null;
      setState(IDLE);
      return undefined;
    }
    const cached = revision === 0 ? cachedSmartResult(naturalKey) : null;
    if (cached) {
      inFlightRef.current = null;
      const isSearch = cached.intent === 'search' && cached.interpretation != null;
      onSettledRef.current?.({
        intent: cached.intent,
        interpretation: isSearch ? cached.interpretation : null,
        resultCount: isSearch ? capToCount(cached.results, cached.interpretation).length : 0,
        trigger: 'query',
      });
      baseRef.current = isSearch ? cached.interpretation : null;
      refinedKeyRef.current = '';
      setState(stateFromResult(cached, naturalKey));
      return undefined;
    }
    setState({ ...IDLE, key: naturalKey, status: 'loading' });
    // Submitted (or retried) queries skip the typing pause.
    const timer = setTimeout(() => {
      inFlightRef.current = trimmed;
      void run(requestId, { game: scope, limit: PAGE_SIZE, query: trimmed }, 'query', naturalKey);
    }, submitted === trimmed ? 0 : SMART_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [directName, directSort, directWindow, kind, naturalKey, revision, run, scope, submitted, trimmed]);

  const retry = useCallback(() => {
    if (kind !== 'natural') {
      return;
    }
    setSubmitted(trimmed);
    setRevision((value) => value + 1);
  }, [kind, trimmed]);

  const submit = useCallback(() => {
    if (kind === 'natural' && state.status === 'loading' && inFlightRef.current !== trimmed) {
      setSubmitted(trimmed);
    }
  }, [kind, state.status, trimmed]);

  const removeChip = useCallback(
    (chip: SmartSearchChip) => {
      if (state.status !== 'search' || !state.interpretation) {
        return;
      }
      const interpretation = removeSmartSearchChip(state.interpretation, chip);
      if (baseRef.current) {
        baseRef.current = removeSmartSearchChip(baseRef.current, chip);
      }
      const requestId = ++requestRef.current;
      setIsLoadingMore(false);
      setState((previous) => ({
        ...previous,
        chips: previous.chips.filter((item) => item.id !== chip.id),
        interpretation,
        nextCursor: null,
        relaxedMessage: null,
      }));
      void run(requestId, { game: scope, interpretation, limit: PAGE_SIZE }, 'chip', state.key);
    },
    [run, scope, state.interpretation, state.key, state.status],
  );

  // A sheet sort / price change re-asks the server with the same reading plus the refine.
  const refineKey = refine ? JSON.stringify([refine.sort ?? null, refine.priceMin ?? null, refine.priceMax ?? null]) : '';
  const searchKey = state.status === 'search' ? state.key : '';
  useEffect(() => {
    const base = baseRef.current;
    if (!searchKey || !base || refinedKeyRef.current === refineKey) {
      return;
    }
    const firstLanding = refinedKeyRef.current === '' && !refineKey;
    refinedKeyRef.current = refineKey;
    if (firstLanding) {
      return;
    }
    const interpretation = refineSmartInterpretation(base, refine);
    const requestId = ++requestRef.current;
    setIsLoadingMore(false);
    setState((previous) => ({ ...previous, interpretation, nextCursor: null, relaxedMessage: null, status: 'loading' }));
    void run(requestId, { game: scope, interpretation, limit: PAGE_SIZE }, 'chip', searchKey);
    // refine is read through refineKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refineKey, run, scope, searchKey]);

  const capped = capToCount(state.results, state.interpretation);
  const reachedCount = state.interpretation?.count != null && capped.length >= state.interpretation.count;

  const loadMore = useCallback(() => {
    const { interpretation, nextCursor, status } = state;
    if (status !== 'search' || !interpretation || !nextCursor || isLoadingMore || reachedCount) {
      return;
    }
    const requestId = requestRef.current;
    setIsLoadingMore(true);
    void spotlightRepository
      .smartSearchCatalog({ cursor: nextCursor, game: scope, interpretation, limit: PAGE_SIZE })
      .then((page) => {
        if (requestId !== requestRef.current) {
          return;
        }
        setState((previous) => {
          const seen = new Set(previous.results.map((item) => item.id));
          return {
            ...previous,
            nextCursor: page.nextCursor,
            results: [...previous.results, ...page.results.filter((card) => !seen.has(card.id))],
          };
        });
        setIsLoadingMore(false);
      })
      .catch(() => {
        if (requestId !== requestRef.current) {
          return;
        }
        // Stop paging; the loaded results stay.
        setState((previous) => ({ ...previous, nextCursor: null }));
        setIsLoadingMore(false);
      });
  }, [isLoadingMore, reachedCount, scope, spotlightRepository, state]);

  // A natural query's state from an older query (before the effect resets it)
  // reads as loading, never as that query's results or error.
  const current = kind !== 'natural' || state.key === naturalKey;
  const status = current ? state.status : 'loading';
  return {
    chips: status === 'search' ? state.chips : [],
    hasMore: status === 'search' && state.nextCursor != null && !reachedCount,
    interpretation: status === 'search' ? state.interpretation : null,
    isActive: status === 'search',
    isError: status === 'error',
    isLoading: status === 'loading',
    isLoadingMore,
    isQuestion: kind === 'question' || (current && state.isQuestion),
    kind,
    loadMore,
    relaxedMessage: status === 'search' ? state.relaxedMessage : null,
    removeChip,
    results: status === 'search' ? capped : [],
    retry,
    submit,
  };
}
