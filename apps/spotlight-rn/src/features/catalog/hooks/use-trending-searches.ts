import { useEffect, useState } from 'react';

import type { CardGame, TrendingSearch } from '@spotlight/api-client';

import { useAppServices } from '@/providers/app-providers';

/**
 * Search's TRENDING SEARCHES: what people searched most over the last week
 * (`GET /api/v1/search/trending`). Empty while loading, when the route is off,
 * or when nothing has been searched often enough yet; the section hides then.
 */
export function useTrendingSearches(game: CardGame | null): TrendingSearch[] {
  const { spotlightRepository } = useAppServices();
  const [items, setItems] = useState<TrendingSearch[]>([]);

  useEffect(() => {
    let cancelled = false;
    void spotlightRepository.fetchTrendingSearches(game).then((next) => {
      if (!cancelled) {
        setItems(next);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [game, spotlightRepository]);

  return items;
}
