import { renderHook, waitFor } from '@testing-library/react-native';

import type { CardGame, TrendingSearch } from '@spotlight/api-client';

import { useTrendingSearches } from '@/features/catalog/hooks/use-trending-searches';

import { MockSpotlightRepository } from '../../mock-api-client';

const mockRepository = new MockSpotlightRepository();
jest.mock('@/providers/app-providers', () => ({
  useAppServices: () => ({ spotlightRepository: mockRepository }),
}));

type Deferred = { resolve: (value: TrendingSearch[]) => void };

describe('useTrendingSearches', () => {
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    fetchSpy = jest.spyOn(MockSpotlightRepository.prototype, 'fetchTrendingSearches');
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it("starts empty, then shows the repository's trending searches", async () => {
    const searches: TrendingSearch[] = [
      { query: 'charizard', count: 12 },
      { query: 'umbreon', count: 7 },
    ];
    fetchSpy.mockResolvedValue(searches);

    const { result } = renderHook(() => useTrendingSearches('pokemon'));
    expect(result.current).toEqual([]);

    await waitFor(() => expect(result.current).toEqual(searches));
    expect(fetchSpy).toHaveBeenCalledWith('pokemon');
  });

  it('refetches when the game changes', async () => {
    fetchSpy.mockImplementation(async (game?: CardGame | null) => [{ query: `${game ?? 'all'} hit`, count: 3 }]);

    const { result, rerender } = renderHook(
      ({ game }: { game: CardGame | null }) => useTrendingSearches(game),
      { initialProps: { game: null as CardGame | null } },
    );
    await waitFor(() => expect(result.current).toEqual([{ query: 'all hit', count: 3 }]));
    expect(fetchSpy).toHaveBeenLastCalledWith(null);

    rerender({ game: 'onepiece' });
    await waitFor(() => expect(result.current).toEqual([{ query: 'onepiece hit', count: 3 }]));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenLastCalledWith('onepiece');
  });

  it('ignores a stale response that lands after the game changed', async () => {
    const pending = new Map<string, Deferred>();
    fetchSpy.mockImplementation(
      (game?: CardGame | null) =>
        new Promise<TrendingSearch[]>((resolve) => {
          pending.set(game ?? 'all', { resolve });
        }),
    );

    const { result, rerender } = renderHook(
      ({ game }: { game: CardGame }) => useTrendingSearches(game),
      { initialProps: { game: 'pokemon' as CardGame } },
    );
    rerender({ game: 'lorcana' });

    pending.get('lorcana')!.resolve([{ query: 'elsa', count: 4 }]);
    await waitFor(() => expect(result.current).toEqual([{ query: 'elsa', count: 4 }]));

    // The earlier pokemon request finishes late; it must not overwrite lorcana.
    pending.get('pokemon')!.resolve([{ query: 'pikachu', count: 9 }]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current).toEqual([{ query: 'elsa', count: 4 }]);
  });

  it('does not update after unmount', async () => {
    let resolveFetch: (value: TrendingSearch[]) => void = () => undefined;
    fetchSpy.mockImplementation(
      () =>
        new Promise<TrendingSearch[]>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);

    const { result, unmount } = renderHook(() => useTrendingSearches('pokemon'));
    unmount();
    resolveFetch([{ query: 'pikachu', count: 9 }]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(result.current).toEqual([]);
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
