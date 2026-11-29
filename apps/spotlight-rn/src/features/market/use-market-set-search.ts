import { useEffect, useRef, useState } from 'react';

import type { CardGame, MarketSetSearchHit, MarketWindow } from '@spotlight/api-client';

import { DEBOUNCE_MS } from '@/features/catalog/hooks/use-catalog-card-search';
import { MARKET_ANALYTICS_STALE_AFTER_MS } from '@/features/market/use-market-analytics';
import { useAppServices } from '@/providers/app-providers';

const MIN_QUERY_LENGTH = 2;

type CacheEntry = { sets: MarketSetSearchHit[]; fetchedAt: number };

// Module-level: retyping a query (or toggling back a window) paints at once.
const cache = new Map<string, CacheEntry>();

/** Test seam. */
export function clearMarketSetSearchCache() {
  cache.clear();
}

/** Biggest full-set gain first; sets without stats last, in server order. */
function byFullSetChange(sets: readonly MarketSetSearchHit[]): MarketSetSearchHit[] {
  return sets
    .map((set, index) => ({ index, set }))
    .sort((a, b) => {
      const left = a.set.fullSetChangePct;
      const right = b.set.fullSetChangePct;
      if (left == null || right == null) {
        return left == null && right == null ? a.index - b.index : left == null ? 1 : -1;
      }
      return right - left || a.index - b.index;
    })
    .map(({ set }) => set);
}

/**
 * Sets named like `text` (server-side, so sets missing from expansions still
 * match) after the typing pause; the newest request wins. A failed read shows
 * no sets.
 */
export function useMarketSetSearch(text: string, game: CardGame, window: MarketWindow, enabled: boolean) {
  const { spotlightRepository } = useAppServices();
  const trimmed = text.trim();
  const active = enabled && trimmed.length >= MIN_QUERY_LENGTH;
  const key = `${game}|${window}|${trimmed.toLowerCase()}`;
  const [landed, setLanded] = useState<{ key: string; sets: MarketSetSearchHit[] } | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const requestRef = useRef(0);

  useEffect(() => {
    if (!active) {
      requestRef.current += 1;
      setLoadingKey(null);
      return undefined;
    }
    const cached = cache.get(key);
    if (cached && Date.now() - cached.fetchedAt < MARKET_ANALYTICS_STALE_AFTER_MS) {
      requestRef.current += 1;
      setLanded({ key, sets: cached.sets });
      setLoadingKey(null);
      return undefined;
    }
    const requestId = ++requestRef.current;
    setLoadingKey(key);
    const timer = setTimeout(() => {
      spotlightRepository.searchMarketSets({ game, query: trimmed, window })
        .then((result) => {
          const sets = byFullSetChange(result.sets);
          cache.set(key, { fetchedAt: Date.now(), sets });
          return sets;
        })
        .catch((error: unknown) => {
          console.warn('[market] set search failed', error);
          return [] as MarketSetSearchHit[];
        })
        .then((sets) => {
          if (requestId === requestRef.current) {
            setLanded({ key, sets });
            setLoadingKey(null);
          }
        });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
    // `key` stands in for game / window / text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, key, spotlightRepository]);

  // Only the current query's sets; an older answer never shows under new text.
  const sets = active && landed?.key === key ? landed.sets : [];
  return { loading: active && loadingKey === key, sets };
}
