import { useEffect, useRef, useState } from 'react';

import type { CardGame, MarketSetCards, MarketWindow } from '@spotlight/api-client';

import { MARKET_ANALYTICS_STALE_AFTER_MS } from '@/features/market/use-market-analytics';
import { useAppServices } from '@/providers/app-providers';

type CacheEntry = { data: MarketSetCards | null; fetchedAt: number };

// Module-level like the set performance read: re-zooming a set paints at once.
const cache = new Map<string, CacheEntry>();

/** Test seam. */
export function clearMarketSetCardsCache() {
  cache.clear();
}

export type UseMarketSetCardsResult = {
  data: MarketSetCards | null;
  loading: boolean;
  /** The read failed (not a 404) and nothing is cached. */
  failed: boolean;
  /** 404: an unknown set, or a server without the route. */
  notFound: boolean;
};

/** Every card in a set (GET /api/v1/market/sets/{setId}/cards). */
export function useMarketSetCards(
  setId: string | null,
  game: CardGame | null,
  window: MarketWindow,
): UseMarketSetCardsResult {
  const { spotlightRepository } = useAppServices();
  const key = setId ? `${game ?? ''}|${setId}|${window}` : null;
  const [, setVersion] = useState(0);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const tokenRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!key || !setId) {
      return;
    }
    const entry = cache.get(key);
    if (entry && Date.now() - entry.fetchedAt < MARKET_ANALYTICS_STALE_AFTER_MS) {
      return;
    }
    const token = ++tokenRef.current;
    setLoadingKey(key);
    setFailedKey(null);
    spotlightRepository.getMarketSetCards({ setId, window, game })
      .then((data) => {
        cache.set(key, { data, fetchedAt: Date.now() });
        if (mountedRef.current) {
          setVersion((version) => version + 1);
        }
      })
      .catch((error: unknown) => {
        console.warn('[market] set cards read failed', error);
        if (mountedRef.current && token === tokenRef.current) {
          setFailedKey(key);
        }
      })
      .finally(() => {
        if (mountedRef.current && token === tokenRef.current) {
          setLoadingKey(null);
        }
      });
  }, [game, key, setId, spotlightRepository, window]);

  const entry = key ? cache.get(key) : undefined;
  return {
    data: entry?.data ?? null,
    loading: key != null && loadingKey === key,
    failed: key != null && failedKey === key && entry == null,
    notFound: entry != null && entry.data == null,
  };
}
