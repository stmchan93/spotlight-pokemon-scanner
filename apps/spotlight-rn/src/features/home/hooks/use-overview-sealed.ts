import { useEffect, useState } from 'react';

import type { CatalogSearchResult } from '@spotlight/api-client';

import { OVERVIEW_TILE_COUNT } from '@/features/home/overview-model';
import { useAppServices } from '@/providers/app-providers';

export type OverviewSealed = {
  results: CatalogSearchResult[];
  /** Sealed products across every game (the server's `total`); null when unknown. */
  total: number | null;
  isLoading: boolean;
};

/** Overview SEALED: the all-games sealed browse (newest first) plus its total, in one read. */
export function useOverviewSealed(): OverviewSealed {
  const { spotlightRepository } = useAppServices();
  const [state, setState] = useState<OverviewSealed>({ results: [], total: null, isLoading: true });

  useEffect(() => {
    let cancelled = false;
    spotlightRepository
      .searchCatalogCardsPage('', OVERVIEW_TILE_COUNT, 0, { game: 'all', kind: 'sealed' })
      .then((page) => {
        if (!cancelled) {
          setState({
            results: page.cards.filter((result) => result.productKind === 'sealed').slice(0, OVERVIEW_TILE_COUNT),
            total: page.total ?? null,
            isLoading: false,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ results: [], total: null, isLoading: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [spotlightRepository]);

  return state;
}
