import {
  HttpSpotlightRepository,
  MockSpotlightRepository,
  buildCatalogSearchQueryParams,
  isFilteredCatalogSearch,
  normalizeCatalogSearchDisplayPrice,
} from '../../../../packages/api-client/src/spotlight/repository';

function jsonResponse(status: number, body?: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as Response;
}

const gengar = {
  id: 'sv8pt5-193',
  name: 'Gengar',
  setName: 'Perfect Order',
  number: '193/162',
  game: 'pokemon',
  pricing: { currencyCode: 'USD', market: 240 },
};

function mockFetch(results: unknown[]) {
  global.fetch = jest.fn().mockImplementation(async (url: string) => {
    if (url.includes('/api/v1/cards/search')) {
      return jsonResponse(200, { results });
    }
    if (url.includes('/api/v1/deck/entries')) {
      return jsonResponse(200, { entries: [] });
    }
    throw new Error(`Unexpected URL: ${url}`);
  }) as typeof fetch;
}

function searchUrl() {
  const url = (global.fetch as jest.Mock).mock.calls
    .map(([value]) => String(value))
    .find((value) => value.includes('/api/v1/cards/search'))!;
  return new URL(url);
}

describe('catalog search filter params', () => {
  it('sends nothing new when no filter is set', () => {
    const params = buildCatalogSearchQueryParams('gengar', 30, 0, { game: 'all' });
    expect([...params.keys()].sort()).toEqual(['game', 'limit', 'offset', 'q']);
  });

  it('encodes games, sort, price, condition, conditions and grades', () => {
    const params = buildCatalogSearchQueryParams('gengar', 30, 30, {
      condition: 'graded',
      conditions: ['NM', 'LP'],
      game: 'all',
      games: ['pokemon', 'onepiece'],
      grades: [
        { grade: '10', grader: 'PSA' },
        { grade: '9.5', grader: 'PSA' },
        { grade: '7-', grader: 'CGC' },
      ],
      priceMax: 1255,
      priceMin: 10,
      sort: 'price_asc',
    });
    expect(params.get('games')).toBe('pokemon,onepiece');
    expect(params.get('sort')).toBe('price_asc');
    expect(params.get('priceMin')).toBe('10');
    expect(params.get('priceMax')).toBe('1255');
    expect(params.get('condition')).toBe('graded');
    expect(params.get('conditions')).toBe('NM,LP');
    expect(params.get('grades')).toBe('PSA:10,PSA:9.5,CGC:7-');
    expect(params.get('offset')).toBe('30');
  });

  it('omits relevance, condition=all and empty lists', () => {
    const params = buildCatalogSearchQueryParams('gengar', 30, 0, {
      condition: 'all',
      conditions: [],
      games: [],
      grades: [],
      priceMax: null,
      priceMin: null,
      sort: 'relevance',
    });
    for (const key of ['sort', 'condition', 'conditions', 'grades', 'games', 'priceMin', 'priceMax']) {
      expect(params.has(key)).toBe(false);
    }
  });

  it('never sends a range the server would 400: negatives dropped, an inverted range swapped', () => {
    const inverted = buildCatalogSearchQueryParams('gengar', 30, 0, { priceMax: 10, priceMin: 50 });
    expect(inverted.get('priceMin')).toBe('10');
    expect(inverted.get('priceMax')).toBe('50');
    const bad = buildCatalogSearchQueryParams('gengar', 30, 0, { priceMax: Number.NaN, priceMin: -5 });
    expect(bad.has('priceMin')).toBe(false);
    expect(bad.has('priceMax')).toBe(false);
  });

  it('sends a language for cards only', () => {
    expect(buildCatalogSearchQueryParams('pikachu', 30, 0, { language: 'english' }).get('language')).toBe('english');
    expect(buildCatalogSearchQueryParams('pikachu', 30, 0, { language: null }).has('language')).toBe(false);
    expect(buildCatalogSearchQueryParams('etb', 30, 0, { kind: 'sealed', language: 'japanese' }).has('language')).toBe(false);
  });

  it('sealed search sends price and sort only', () => {
    const params = buildCatalogSearchQueryParams('etb', 30, 0, {
      condition: 'graded',
      grades: [{ grade: '10', grader: 'PSA' }],
      kind: 'sealed',
      priceMin: 50,
      sort: 'price_desc',
    });
    expect(params.get('kind')).toBe('sealed');
    expect(params.get('sort')).toBe('price_desc');
    expect(params.get('priceMin')).toBe('50');
    expect(params.has('condition')).toBe(false);
    expect(params.has('grades')).toBe(false);
  });
});

describe('displayPrice parsing', () => {
  it('reads a graded and a raw display price', () => {
    expect(
      normalizeCatalogSearchDisplayPrice({ amountUsd: 1450.12, condition: null, grade: '10', grader: 'PSA', kind: 'graded', label: 'PSA 10' }),
    ).toEqual({ amountUsd: 1450.12, condition: null, grade: '10', grader: 'PSA', kind: 'graded', label: 'PSA 10' });
    expect(normalizeCatalogSearchDisplayPrice({ amountUsd: 10.56, condition: 'NM', kind: 'raw', label: 'NEAR MINT' })).toEqual({
      amountUsd: 10.56,
      condition: 'NM',
      grade: null,
      grader: null,
      kind: 'raw',
      label: 'NEAR MINT',
    });
  });

  it('rejects malformed values', () => {
    expect(normalizeCatalogSearchDisplayPrice(null)).toBeNull();
    expect(normalizeCatalogSearchDisplayPrice({ label: 'PSA 10' })).toBeNull();
    expect(normalizeCatalogSearchDisplayPrice({ amountUsd: 'ten', label: 'NM' })).toBeNull();
    expect(normalizeCatalogSearchDisplayPrice({ amountUsd: 5 })).toBeNull();
  });
});

describe('HttpSpotlightRepository filtered search', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('sends the filters and maps displayPrice onto the result', async () => {
    mockFetch([{ ...gengar, displayPrice: { amountUsd: 1450.12, grade: '10', grader: 'PSA', kind: 'graded', label: 'PSA 10' } }]);
    const repository = new HttpSpotlightRepository('http://example.test');
    const page = await repository.searchCatalogCardsPage('gengar', 30, 0, {
      condition: 'graded',
      game: 'pokemon',
      grades: [{ grade: '10', grader: 'PSA' }],
      sort: 'price_desc',
    });

    const url = searchUrl();
    expect(url.searchParams.get('sort')).toBe('price_desc');
    expect(url.searchParams.get('condition')).toBe('graded');
    expect(url.searchParams.get('grades')).toBe('PSA:10');
    expect(page.cards[0].displayPrice).toEqual({
      amountUsd: 1450.12,
      condition: null,
      grade: '10',
      grader: 'PSA',
      kind: 'graded',
      label: 'PSA 10',
    });
    expect(page.cards[0].marketPrice).toBe(240);
  });

  it('sends an empty-query browse when it carries a filter (VIEW ALL)', async () => {
    mockFetch([gengar]);
    const repository = new HttpSpotlightRepository('http://example.test');
    const page = await repository.searchCatalogCardsPage('', 30, 0, { game: 'all', games: ['pokemon', 'onepiece'] });

    const url = searchUrl();
    expect(url.searchParams.get('q')).toBeNull();
    expect(url.searchParams.get('games')).toBe('pokemon,onepiece');
    expect(page.cards).toHaveLength(1);
  });

  it('still skips an empty query with no filter, without a request', async () => {
    const fetchSpy = jest.fn();
    global.fetch = fetchSpy as never;
    const repository = new HttpSpotlightRepository('http://example.test');
    const page = await repository.searchCatalogCardsPage('', 30, 0, { game: 'pokemon' });

    expect(page.cards).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalledWith(expect.stringContaining('/api/v1/cards/search'), expect.anything());
  });

  it('passes priceIndexPending through while the server builds its price index', async () => {
    global.fetch = jest.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/v1/cards/search')) {
        return jsonResponse(200, { hasMore: false, priceIndexPending: true, results: [] });
      }
      return jsonResponse(200, { entries: [] });
    }) as typeof fetch;
    const repository = new HttpSpotlightRepository('http://example.test');
    const page = await repository.searchCatalogCardsPage('gengar', 30, 0, { game: 'all', sort: 'price_asc' });
    expect(page).toEqual({ cards: [], hasMore: false, priceIndexPending: true });
  });

  it('a 400 (bad price range) is an error, not an empty page', async () => {
    global.fetch = jest.fn().mockImplementation(async (url: string) => {
      if (url.includes('/api/v1/cards/search')) {
        return jsonResponse(400, { error: 'priceMin must be <= priceMax' });
      }
      return jsonResponse(200, { entries: [] });
    }) as typeof fetch;
    const repository = new HttpSpotlightRepository('http://example.test');
    await expect(repository.searchCatalogCardsPage('gengar', 30, 0, { game: 'all' })).rejects.toThrow();
  });

  it('an older backend without displayPrice leaves it undefined', async () => {
    mockFetch([gengar]);
    const repository = new HttpSpotlightRepository('http://example.test');
    const page = await repository.searchCatalogCardsPage('gengar', 30, 0, { game: 'all' });
    expect(page.cards[0]).not.toHaveProperty('displayPrice');
    expect(page.cards[0].marketPrice).toBe(240);
  });
});

describe('MockSpotlightRepository filtered search', () => {
  it('honours price sort and range on its display price', async () => {
    const repository = new MockSpotlightRepository();
    const all = await repository.searchCatalogCardsPage('treecko', 100, 0, { game: 'all' });
    expect(all.cards.length).toBeGreaterThan(1);

    const sorted = await repository.searchCatalogCardsPage('treecko', 100, 0, { game: 'all', sort: 'price_desc' });
    const amounts = sorted.cards.map((card) => card.displayPrice?.amountUsd ?? 0);
    expect(amounts).toEqual([...amounts].sort((a, b) => b - a));

    const cap = amounts[Math.floor(amounts.length / 2)];
    const capped = await repository.searchCatalogCardsPage('treecko', 100, 0, { game: 'all', priceMax: cap });
    expect(capped.cards.every((card) => (card.displayPrice?.amountUsd ?? Infinity) <= cap)).toBe(true);
  });

  it('labels graded matches with the asked-for grader and grade', async () => {
    const repository = new MockSpotlightRepository();
    const page = await repository.searchCatalogCardsPage('treecko', 5, 0, {
      condition: 'graded',
      game: 'all',
      grades: [{ grade: '9.5', grader: 'CGC' }],
    });
    expect(page.cards.length).toBeGreaterThan(0);
    expect(page.cards.every((card) => card.displayPrice?.label === 'CGC 9.5')).toBe(true);
  });
});

describe('isFilteredCatalogSearch', () => {
  it('matches the server rule for an empty-query browse', () => {
    expect(isFilteredCatalogSearch(undefined)).toBe(false);
    expect(isFilteredCatalogSearch({ game: 'pokemon' })).toBe(false);
    expect(isFilteredCatalogSearch({ sort: 'relevance' })).toBe(false);
    expect(isFilteredCatalogSearch({ games: ['pokemon'] })).toBe(true);
    expect(isFilteredCatalogSearch({ sort: 'trending' })).toBe(true);
    expect(isFilteredCatalogSearch({ priceMin: 0 })).toBe(true);
    expect(isFilteredCatalogSearch({ priceMax: -1 })).toBe(false);
    expect(isFilteredCatalogSearch({ condition: 'graded' })).toBe(true);
    expect(isFilteredCatalogSearch({ condition: 'graded', kind: 'sealed' })).toBe(false);
    expect(isFilteredCatalogSearch({ language: 'english' })).toBe(true);
    expect(isFilteredCatalogSearch({ kind: 'sealed', language: 'english' })).toBe(false);
  });
});
