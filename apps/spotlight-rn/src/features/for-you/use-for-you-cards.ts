import { useCallback, useEffect, useRef, useState } from 'react';

import type { ForYouMode, ForYouPayload } from '@spotlight/api-client';

import { useAppServices } from '@/providers/app-providers';

export type ForYouStatus = 'loading' | 'ready' | 'error';

export type UseForYouCardsResult = {
  /** Payload for the CURRENT mode; null while it loads or after it failed. */
  data: ForYouPayload | null;
  status: ForYouStatus;
  /** Refetch the current mode; never throws. */
  refresh: () => Promise<void>;
  /** Drop a card from every cached mode (after "Not interested"). */
  removeCard: (cardId: string) => void;
};

/**
 * Reads `getForYouCards` per mode, latest-request-wins; payloads are kept per
 * mode for this mount so flipping chips paints instantly.
 */
export function useForYouCards(mode: ForYouMode, limit: number, enabled = true): UseForYouCardsResult {
  const { spotlightRepository } = useAppServices();
  const [payloads, setPayloads] = useState<Partial<Record<ForYouMode, ForYouPayload>>>({});
  const [errors, setErrors] = useState<Partial<Record<ForYouMode, boolean>>>({});
  const tokenRef = useRef(0);
  const mountedRef = useRef(true);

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
    try {
      const payload = await spotlightRepository.getForYouCards({ mode, limit });
      if (token !== tokenRef.current || !mountedRef.current) {
        return;
      }
      setPayloads((current) => ({ ...current, [mode]: payload }));
      setErrors((current) => ({ ...current, [mode]: false }));
    } catch (error) {
      if (token !== tokenRef.current || !mountedRef.current) {
        return;
      }
      console.warn('[for-you] getForYouCards failed', error);
      setErrors((current) => ({ ...current, [mode]: true }));
    }
  }, [enabled, limit, mode, spotlightRepository]);

  useEffect(() => {
    void load();
  }, [load]);

  const removeCard = useCallback((cardId: string) => {
    setPayloads((current) => {
      const next: Partial<Record<ForYouMode, ForYouPayload>> = {};
      (Object.keys(current) as ForYouMode[]).forEach((key) => {
        const payload = current[key];
        if (payload) {
          const items = payload.items.filter((item) => item.cardId !== cardId);
          next[key] = { ...payload, items, total: Math.max(0, payload.total - (payload.items.length - items.length)) };
        }
      });
      return next;
    });
  }, []);

  const data = payloads[mode] ?? null;
  // A failed refresh keeps the last good list on screen.
  const status: ForYouStatus = data ? 'ready' : errors[mode] ? 'error' : 'loading';
  return { data, status, refresh: load, removeCard };
}
