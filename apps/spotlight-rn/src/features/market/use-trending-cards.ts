import { useCallback, useEffect, useRef, useState } from 'react';

import type { TrendingCardsPayload, TrendingDirection, TrendingWindow } from '@spotlight/api-client';

import { useAppServices } from '@/providers/app-providers';

export type TrendingCardsQuery = {
  direction?: TrendingDirection;
  window?: TrendingWindow;
  /** A CardGame or 'all'. */
  game?: string;
  limit?: number;
};

export type TrendingCardsStatus = 'loading' | 'ready' | 'error';

export type UseTrendingCardsResult = {
  /** Payload for the CURRENT query; null while it loads or after it failed. */
  data: TrendingCardsPayload | null;
  status: TrendingCardsStatus;
  /** Refetch the current query; never throws. */
  refresh: () => Promise<void>;
};

function queryKey(query: TrendingCardsQuery): string {
  return JSON.stringify([query.direction ?? null, query.window ?? null, query.game ?? null, query.limit ?? null]);
}

/**
 * Reads `getTrendingCards` for `query`, latest-request-wins. Payloads are kept
 * per query for this mount, so flipping back to a tab paints instantly.
 */
export function useTrendingCards(query: TrendingCardsQuery, enabled = true): UseTrendingCardsResult {
  const { spotlightRepository } = useAppServices();
  const key = queryKey(query);
  const [payloads, setPayloads] = useState<Record<string, TrendingCardsPayload>>({});
  const [errors, setErrors] = useState<Record<string, boolean>>({});
  const tokenRef = useRef(0);
  const mountedRef = useRef(true);
  const queryRef = useRef(query);
  queryRef.current = query;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!enabled) {
      return;
    }
    const token = ++tokenRef.current;
    const requested = queryRef.current;
    try {
      const payload = await spotlightRepository.getTrendingCards(requested);
      if (token !== tokenRef.current || !mountedRef.current) {
        return;
      }
      setPayloads((current) => ({ ...current, [key]: payload }));
      setErrors((current) => ({ ...current, [key]: false }));
    } catch (error) {
      if (token !== tokenRef.current || !mountedRef.current) {
        return;
      }
      console.warn('[trending] getTrendingCards failed', error);
      setErrors((current) => ({ ...current, [key]: true }));
    }
  }, [enabled, key, spotlightRepository]);

  useEffect(() => {
    void load();
  }, [load]);

  const data = payloads[key] ?? null;
  // A failed refresh keeps the last good list on screen.
  const status: TrendingCardsStatus = data ? 'ready' : errors[key] ? 'error' : 'loading';
  return { data, status, refresh: load };
}
