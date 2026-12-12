import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { CARD_GAMES, type CardGame, type CatalogSearchOptions, type CatalogSearchResult, type RarityFilterBucket } from '@spotlight/api-client';

import { withLoadDeadline } from '@/lib/load-deadline';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useForegroundRefetch } from '@/lib/use-foreground-refetch';
import { useAppServices } from '@/providers/app-providers';

/**
 * Typed card search, shared by every catalog surface that offers a search box.
 *
 * It lives here because the search follows you DOWN the browse flow: the games
 * grid, one game's set list, and eventually a set all carry the same field, and
 * three copies of debounce-plus-paging would drift apart within a week. The
 * only thing that differs between them is `scope` — which catalog the query
 * asks — and that is exactly one argument.
 */

// Results load a page at a time as the user scrolls, so an artist search
// surfaces ALL of a prolific illustrator's cards, not just the first page.
const PAGE_SIZE = 30;
/** Long enough that typing "charizard" costs one request, not nine. */
export const DEBOUNCE_MS = 275;
/** One letter matches most of the catalog; two is where a query means something. */
export const MIN_QUERY_LENGTH = 2;

export type CatalogSearchScope = CardGame | 'all';

export type CatalogCardSearch = {
  query: string;
  setQuery: (value: string) => void;
  /** True when the box (or a rarity/Sealed chip) holds enough to be a real search. */
  hasActiveQuery: boolean;
  results: CatalogSearchResult[];
  /** First page in flight. */
  isLoading: boolean;
  /** A later page in flight; the loaded results stay on screen. */
  isLoadingMore: boolean;
  /** A search has settled — the difference between "no results yet" and "none". */
  hasSearched: boolean;
  /**
   * The current query (text, chip, scope or filters) has not landed yet, so
   * `results` still belong to the previous one (or are empty). True from the
   * first render after the query changes, not just once the debounce fires.
   */
  isStale: boolean;
  errorMessage: string;
  hasMore: boolean;
  /** The server is still building its price index: filtered results come later, not "none". */
  priceIndexPending: boolean;
  loadMore: () => void;
  /** Re-run the current query after a failure. */
  retry: () => void;
};

export type UseCatalogCardSearchOptions = {
  /**
   * Which catalog to ask. `'all'` interleaves every game and is what a typed
   * query on the top-level search sends: someone typing a card's name is naming
   * the card, not the lane their camera is in. Naming one game scopes the
   * query, which is what a search shown INSIDE that game should do.
   */
  scope: CatalogSearchScope;
  /** Single-select rarity chip, when the surface offers one. */
  rarityBucket?: RarityFilterBucket | null;
  /** Search sealed product instead of cards; ignores `rarityBucket`. */
  sealed?: boolean;
  initialQuery?: string;
  /** Search's filter sheet: sort, games, price range, condition / grades, language. */
  filters?: SearchFilterOptions;
  /**
   * An empty query is a browse (Search's VIEW ALL): the scope goes out as
   * `games`, and the server pages the whole catalog for it. Off by default, so
   * a surface whose box is empty never searches just because it has a scope.
   */
  allowEmptyQuery?: boolean;
  /**
   * `catalog_search_performed`: false for a lookup the user never asked for (a
   * typeahead); a function adds context read when the page lands. On by default.
   */
  analytics?: false | (() => Record<string, string | number | boolean>);
  /** Characters a typed query needs before it searches; Search's typeahead uses 1. */
  minQueryLength?: number;
};

/** The filter-sheet options the hook passes through to the repository untouched. */
export type SearchFilterOptions = Pick<
  CatalogSearchOptions,
  'games' | 'sort' | 'priceMin' | 'priceMax' | 'condition' | 'conditions' | 'grades' | 'language'
>;
const NO_FILTERS: SearchFilterOptions = {};

export function useCatalogCardSearch({
  scope,
  rarityBucket: requestedRarityBucket = null,
  sealed = false,
  initialQuery = '',
  filters = NO_FILTERS,
  allowEmptyQuery = false,
  analytics,
  minQueryLength = MIN_QUERY_LENGTH,
}: UseCatalogCardSearchOptions): CatalogCardSearch {
  const analyticsRef = useRef(analytics);
  analyticsRef.current = analytics;
  // Sealed product has no rarity, so the two never combine.
  const rarityBucket = sealed ? null : requestedRarityBucket;
  const { spotlightRepository } = useAppServices();

  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<CatalogSearchResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [priceIndexPending, setPriceIndexPending] = useState(false);
  const [revision, setRevision] = useState(0);
  // The search key the shown results (or error) belong to.
  const [settledKey, setSettledKey] = useState('');
  // The query the loaded results belong to — guards against a late page from a
  // previous query being appended after the query changed.
  const activeQueryRef = useRef('');

  useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  const trimmed = query.trim();
  // An empty-query browse sends its scope as `games`: that alone puts the
  // request on the server's filtered path, where an empty query browses
  // (relevance = price high→low) instead of returning [].
  const browsing = allowEmptyQuery && !sealed && trimmed.length === 0;
  const effectiveFilters: SearchFilterOptions =
    browsing && !(filters.games && filters.games.length > 0)
      ? { ...filters, games: scope === 'all' ? CARD_GAMES : [scope] }
      : filters;
  const filtersKey = JSON.stringify(effectiveFilters);
  // A rarity or Sealed chip alone is a valid search (browse, no text); so is
  // the scope alone when the surface allows an empty-query browse.
  const hasActiveQuery =
    trimmed.length >= Math.max(1, minQueryLength)
    || rarityBucket != null
    || sealed
    || browsing;
  // Text and chip form ONE logical search; the key is what a late page is
  // checked against.
  const searchKey = `${scope}::${trimmed}::${sealed ? 'sealed' : rarityBucket ?? ''}::${filtersKey}`;
  // Callers rebuild the filter object each render; the key keeps it stable.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by its JSON.
  const stableFilters = useMemo(() => effectiveFilters, [filtersKey]);

  useEffect(() => {
    if (!hasActiveQuery) {
      setResults([]);
      setHasSearched(false);
      setIsLoading(false);
      setIsLoadingMore(false);
      setErrorMessage('');
      setHasMore(false);
      setPriceIndexPending(false);
      setSettledKey('');
      activeQueryRef.current = '';
      return;
    }

    setHasSearched(false);
    setErrorMessage('');

    let isCancelled = false;
    const timeout = setTimeout(() => {
      setIsLoading(true);
      // Bounded: a hung first page ends in the error state + Retry, not a spinner.
      void withLoadDeadline(spotlightRepository
        .searchCatalogCardsPage(trimmed, PAGE_SIZE, 0, {
          game: scope,
          ...stableFilters,
          ...(rarityBucket ? { rarityBucket } : {}),
          ...(sealed ? { kind: 'sealed' as const } : {}),
        }))
        .then((page) => {
          if (isCancelled) {
            return;
          }
          activeQueryRef.current = searchKey;
          /*
            Fired on the SETTLED query only. The query text deliberately does
            not travel: `cardname` is already on the observability redact list,
            so shipping the same string under a friendlier key would just route
            around that decision. What this answers is "how often does search
            come back empty", and `scope` says which surface asked.
          */
          const tracking = analyticsRef.current;
          if (tracking !== false) {
            capturePostHogEvent('catalog_search_performed', {
              ...(tracking ? tracking() : {}),
              has_rarity_filter: rarityBucket != null,
              has_search_filters: Object.keys(stableFilters).length > 0,
              is_sealed: sealed,
              query_length: trimmed.length,
              result_count: page.cards.length,
              scope,
            });
          }
          setResults(page.cards);
          setHasMore(page.hasMore);
          setPriceIndexPending(page.priceIndexPending === true);
          setIsLoadingMore(false);
          setHasSearched(true);
          setSettledKey(searchKey);
          setIsLoading(false);
        })
        .catch(() => {
          if (isCancelled) {
            return;
          }
          setResults([]);
          setHasMore(false);
          setPriceIndexPending(false);
          setIsLoadingMore(false);
          setHasSearched(true);
          setSettledKey(searchKey);
          setIsLoading(false);
          setErrorMessage('Search unavailable right now. Try again in a moment.');
        });
    }, DEBOUNCE_MS);

    return () => {
      isCancelled = true;
      clearTimeout(timeout);
    };
    // `searchKey` already folds in scope, text and chip.
  }, [hasActiveQuery, revision, searchKey, rarityBucket, scope, sealed, spotlightRepository, stableFilters, trimmed]);

  const loadMore = useCallback(() => {
    if (!hasActiveQuery || isLoading || isLoadingMore || !hasMore) {
      return;
    }
    setIsLoadingMore(true);
    const offset = results.length;
    void spotlightRepository
      .searchCatalogCardsPage(trimmed, PAGE_SIZE, offset, {
        game: scope,
        ...stableFilters,
        ...(rarityBucket ? { rarityBucket } : {}),
        ...(sealed ? { kind: 'sealed' as const } : {}),
      })
      .then((page) => {
        // Drop the page if the query, chip or scope changed while it flew.
        if (activeQueryRef.current !== searchKey) {
          return;
        }
        setResults((previous) => {
          const seen = new Set(previous.map((item) => item.id));
          return [...previous, ...page.cards.filter((card) => !seen.has(card.id))];
        });
        setHasMore(page.hasMore);
        setIsLoadingMore(false);
      })
      .catch(() => {
        if (activeQueryRef.current !== searchKey) {
          return;
        }
        // Stop paginating on error; the loaded results stay visible.
        setHasMore(false);
        setIsLoadingMore(false);
      });
  }, [
    hasActiveQuery,
    hasMore,
    isLoading,
    isLoadingMore,
    rarityBucket,
    results.length,
    scope,
    sealed,
    searchKey,
    spotlightRepository,
    stableFilters,
    trimmed,
  ]);

  const retry = useCallback(() => setRevision((value) => value + 1), []);

  // Results are a snapshot of a query, so only a FAILED search re-runs on return.
  useForegroundRefetch({
    enabled: hasActiveQuery,
    failed: Boolean(errorMessage),
    isLoading,
    lastLoadedAt: null,
    onRefetch: retry,
  });

  return {
    errorMessage,
    hasActiveQuery,
    hasMore,
    hasSearched,
    isLoading,
    isLoadingMore,
    isStale: hasActiveQuery && settledKey !== searchKey,
    loadMore,
    priceIndexPending,
    query,
    results,
    retry,
    setQuery,
  };
}
