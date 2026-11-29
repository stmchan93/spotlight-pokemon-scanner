import { useCallback, useEffect, useRef, useState } from 'react';

import type { CardGame, MarketSetPerformance, MarketWindow } from '@spotlight/api-client';

import { MARKET_ANALYTICS_STALE_AFTER_MS } from '@/features/market/use-market-analytics';
import { useAppServices } from '@/providers/app-providers';

type CacheEntry = { data: MarketSetPerformance | null; fetchedAt: number };

// Module-level like the tab payload: re-zooming a set paints at once.
const cache = new Map<string, CacheEntry>();

/** Test seam. */
export function clearMarketSetPerformanceCache() {
  cache.clear();
}

export type UseMarketSetPerformanceResult = {
  data: MarketSetPerformance | null;
  loading: boolean;
  /** The read failed (not a 404) and nothing is cached. */
  failed: boolean;
  /** The server has no such set (404). */
  notFound: boolean;
  refresh: () => Promise<void>;
};

export function useMarketSetPerformance(
  setId: string | null,
  game: CardGame | null,
  window: MarketWindow,
): UseMarketSetPerformanceResult {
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

  const load = useCallback(async (force: boolean) => {
    if (!key || !setId) {
      return;
    }
    const entry = cache.get(key);
    if (!force && entry && Date.now() - entry.fetchedAt < MARKET_ANALYTICS_STALE_AFTER_MS) {
      return;
    }
    const token = ++tokenRef.current;
    setLoadingKey(key);
    setFailedKey(null);
    try {
      const data = await spotlightRepository.getMarketSetPerformance({ setId, window, game });
      cache.set(key, { data, fetchedAt: Date.now() });
      if (mountedRef.current) {
        setVersion((version) => version + 1);
      }
    } catch (error) {
      console.warn('[market] set performance read failed', error);
      if (mountedRef.current && token === tokenRef.current) {
        setFailedKey(key);
      }
    } finally {
      if (mountedRef.current && token === tokenRef.current) {
        setLoadingKey(null);
      }
    }
  }, [game, key, setId, spotlightRepository, window]);

  useEffect(() => {
    void load(false);
  }, [load]);

  const refresh = useCallback(() => load(true), [load]);
  const entry = key ? cache.get(key) : undefined;

  return {
    data: entry?.data ?? null,
    loading: key != null && loadingKey === key,
    failed: key != null && failedKey === key && entry == null,
    notFound: entry != null && entry.data == null,
    refresh,
  };
}
