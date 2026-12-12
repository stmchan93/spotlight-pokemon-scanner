import {
  isChangeSort,
  parseMarketAnalyticsPayload,
  parseMarketSetCardsPayload,
  parseMarketSetPerformancePayload,
  parseMarketSetSearchPayload,
  parseSearchResultTrend,
  parseSmartSearchInterpretation,
  parseSmartSearchResponse,
  removeSmartSearchChip,
} from '@spotlight/api-client';

import {
  HttpSpotlightRepository,
  MockSpotlightRepository,
} from '../../../../packages/api-client/src/spotlight/repository';

function jsonResponse(status: number, body?: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as Response;
}

const PAYLOAD = {
  setId: 'sv8',
  game: 'pokemon',
  name: 'Surging Sparks',
  logoUrl: null,
  window: '90d',
  windowLabel: 'past 90 days',
  asOf: '2026-11-26',
  fullSetValueUsd: 1234.56,
  fullSetChangePct: 4.2,
  typicalChangePct: 1.8,
  pricedCardCount: 180,
  cardCount: 191,
  series: [
    { date: '2026-08-28', valueUsd: 1180.1 },
    { date: '2026-09-01', valueUsd: 'oops' },
    { date: '2026-11-26', valueUsd: 1234.56 },
  ],
  risers: [
    { cardId: 'sv8-238', name: 'Pikachu ex', setName: 'Surging Sparks', number: '238', imageUrl: null, priceUsd: 410, thenPriceUsd: 300, changePct: 36.7, changeUsd: 110 },
    { name: 'no id, skipped', priceUsd: 10, changePct: 5 },
  ],
  fallers: [],
};

describe('parseMarketSetPerformancePayload', () => {
  it('maps the contract shape and drops malformed points and rows', () => {
    const parsed = parseMarketSetPerformancePayload(PAYLOAD, { setId: 'sv8', window: '30d' });
    expect(parsed).toMatchObject({
      setId: 'sv8',
      name: 'Surging Sparks',
      window: '90d',
      fullSetValueUsd: 1234.56,
      fullSetChangePct: 4.2,
      typicalChangePct: 1.8,
      pricedCardCount: 180,
      cardCount: 191,
    });
    expect(parsed?.series).toEqual([
      { date: '2026-08-28', value: 1180.1 },
      { date: '2026-11-26', value: 1234.56 },
    ]);
    expect(parsed?.risers.map((row) => row.cardId)).toEqual(['sv8-238']);
    expect(parsed?.fallers).toEqual([]);
  });

  it('tolerates missing optionals', () => {
    const parsed = parseMarketSetPerformancePayload({ setId: 'sv8' }, { setId: 'sv8', window: '7d', game: 'onepiece' });
    expect(parsed).toMatchObject({
      game: 'onepiece',
      name: 'sv8',
      window: '7d',
      windowLabel: 'recently',
      fullSetValueUsd: null,
      fullSetChangePct: null,
      typicalChangePct: null,
      series: [],
      risers: [],
      fallers: [],
    });
    expect(parseMarketSetPerformancePayload(null, { setId: 'sv8', window: '7d' })).toBeNull();
  });
});

describe('smart search rankings wire', () => {
  it('reads change sorts, window and count; ignores bad values', () => {
    expect(parseSmartSearchInterpretation({ filter: {}, sort: 'change_desc', window: '90d', count: 50 })).toEqual({
      filter: {}, owned: 'any', sort: 'change_desc', window: '90d', count: 50,
    });
    expect(parseSmartSearchInterpretation({ filter: {}, sort: 'change_asc', window: '2w', count: 500 })).toEqual({
      filter: {}, owned: 'any', sort: 'change_asc', count: 100,
    });
    // Absent optionals stay absent so the interpretation round-trips unchanged.
    expect(parseSmartSearchInterpretation({ filter: {}, sort: 'price_asc', count: 0 })).toEqual({
      filter: {}, owned: 'any', sort: 'price_asc',
    });
  });

  it('parses a row trend and rejects one without a change', () => {
    expect(parseSearchResultTrend({ window: '90d', changePct: '12.5', priceThenUsd: 40, priceNowUsd: 45 })).toEqual({
      window: '90d', changePct: 12.5, priceThenUsd: 40, priceNowUsd: 45, spark: [],
    });
    expect(parseSearchResultTrend({ window: '7d' })).toBeNull();
    expect(parseSearchResultTrend(undefined)).toBeNull();
  });

  it('removes the sort (and its window) or the count chip', () => {
    const interpretation = parseSmartSearchInterpretation({ filter: { text: 'charizard' }, sort: 'change_desc', window: '90d', count: 50 })!;
    expect(removeSmartSearchChip(interpretation, { field: 'sort', id: 'sort', label: 'Biggest gainers · 90 days' })).toEqual({
      filter: { text: 'charizard' }, owned: 'any', sort: 'relevance', count: 50,
    });
    expect(removeSmartSearchChip(interpretation, { field: 'count', id: 'count', label: 'Top 50' })).toEqual({
      filter: { text: 'charizard' }, owned: 'any', sort: 'change_desc', window: '90d',
    });
  });

  it('keeps a search response with a ranking interpretation', () => {
    const wire = parseSmartSearchResponse({
      intent: 'search',
      interpretation: { filter: {}, sort: 'change_desc', window: '30d', count: 10 },
      chips: [{ id: 'count', label: 'Top 10', field: 'count' }],
      results: [{ id: 'a' }],
    });
    expect(wire.intent).toBe('search');
    expect(wire.interpretation?.count).toBe(10);
  });
});

describe('getMarketSetPerformance', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('reads the contract route, null on 404, throws on 5xx', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(jsonResponse(200, PAYLOAD))
      .mockResolvedValueOnce(jsonResponse(404, { error: 'not_found' }))
      .mockResolvedValue(jsonResponse(500, { error: 'boom' }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const repository = new HttpSpotlightRepository('http://example.test');

    const data = await repository.getMarketSetPerformance({ setId: 'sv8', window: '90d', game: 'pokemon' });
    expect(data?.fullSetValueUsd).toBe(1234.56);
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      'http://example.test/api/v1/market/sets/sv8/performance?window=90d&game=pokemon',
    );
    await expect(repository.getMarketSetPerformance({ setId: 'nope', window: '30d' })).resolves.toBeNull();
    await expect(repository.getMarketSetPerformance({ setId: 'sv8', window: '30d' })).rejects.toThrow();
  });

  it('mock repository serves known sets and null for unknown ones', async () => {
    const repository = new MockSpotlightRepository();
    const data = await repository.getMarketSetPerformance({ setId: 'sv3pt5', window: '90d' });
    expect(data).toMatchObject({ setId: 'sv3pt5', window: '90d', windowLabel: 'past 90 days' });
    expect(data?.series.length).toBeGreaterThan(1);
    await expect(repository.getMarketSetPerformance({ setId: 'nope', window: '30d' })).resolves.toBeNull();
  });
});

describe('market v2 wire: set stats, sparks, set summaries', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('reads full-set stats and spark on top sets; absent from older servers', () => {
    const parsed = parseMarketAnalyticsPayload({
      game: 'pokemon',
      setsRising: [
        { setId: 'sv8', name: 'Surging Sparks', changePct: 3.1, fullSetValueUsd: '1234.5', fullSetChangeUsd: 50, fullSetChangePct: 4.2, spark: [1, 'x', 2, null, 3] },
        { setId: 'sv7', name: 'Stellar Crown', changePct: 1.2 },
      ],
    });
    expect(parsed.setsRising[0]).toMatchObject({
      setId: 'sv8', changePct: 3.1, fullSetValueUsd: 1234.5, fullSetChangeUsd: 50, fullSetChangePct: 4.2, spark: [1, 2, 3],
    });
    expect(parsed.setsRising[1]).toMatchObject({
      changePct: 1.2, fullSetValueUsd: null, fullSetChangeUsd: null, fullSetChangePct: null, spark: [],
    });
  });

  it('reads a search row trend spark, [] when absent', () => {
    expect(parseSearchResultTrend({ window: '30d', changePct: 5, spark: [10, '11', 12] })?.spark).toEqual([10, 11, 12]);
    expect(parseSearchResultTrend({ window: '30d', changePct: 5 })?.spark).toEqual([]);
  });

  it('parses the set search payload: stats null when unpriced, rows without a set id skipped', () => {
    expect(parseMarketSetSearchPayload({
      window: '90d',
      sets: [
        {
          setId: 'ex4', game: 'pokemon', name: 'Sandstorm', logoUrl: 'https://x/ex4.png', releaseDate: '2003-09-18',
          cardCount: 100, fullSetValueUsd: 900, fullSetChangeUsd: -20, fullSetChangePct: -2.2, typicalChangePct: -1,
          spark: [920, 900],
        },
        { setId: 'bare', name: 'Bare Set', fullSetValueUsd: null, spark: 'nope', cardCount: 'x' },
        { name: 'no id' },
      ],
    }, { game: 'pokemon', window: '30d' })).toEqual({
      window: '90d',
      sets: [
        {
          setId: 'ex4', game: 'pokemon', name: 'Sandstorm', logoUrl: 'https://x/ex4.png', releaseDate: '2003-09-18',
          cardCount: 100, fullSetValueUsd: 900, fullSetChangeUsd: -20, fullSetChangePct: -2.2, typicalChangePct: -1,
          spark: [920, 900],
        },
        {
          setId: 'bare', game: 'pokemon', name: 'Bare Set', logoUrl: null, releaseDate: null, cardCount: null,
          fullSetValueUsd: null, fullSetChangeUsd: null, fullSetChangePct: null, typicalChangePct: null, spark: [],
        },
      ],
    });
    expect(parseMarketSetSearchPayload(null, { game: 'pokemon', window: '7d' })).toEqual({ window: '7d', sets: [] });
  });

  it('reads the set search route; no sets on 404, throws on 5xx, no request under 2 chars', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(jsonResponse(200, { window: '90d', sets: [{ setId: 'ex4', name: 'Sandstorm' }] }))
      .mockResolvedValueOnce(jsonResponse(404, { error: 'not_found' }))
      .mockResolvedValue(jsonResponse(500, { error: 'boom' }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const repository = new HttpSpotlightRepository('http://example.test');

    const result = await repository.searchMarketSets({ game: 'lorcana', query: ' sandstorm ', window: '90d' });
    expect(result.sets.map((row) => row.setId)).toEqual(['ex4']);
    // A row without a game takes the asked game.
    expect(result.sets[0].game).toBe('lorcana');
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.pathname).toBe('/api/v1/market/sets/search');
    expect(url.searchParams.get('q')).toBe('sandstorm');
    expect(url.searchParams.get('game')).toBe('lorcana');
    expect(url.searchParams.get('window')).toBe('90d');
    await expect(repository.searchMarketSets({ game: 'pokemon', query: 'sand', window: '30d' }))
      .resolves.toEqual({ window: '30d', sets: [] });
    await expect(repository.searchMarketSets({ game: 'pokemon', query: 'sand', window: '30d' })).rejects.toThrow();
    await expect(repository.searchMarketSets({ game: 'pokemon', query: 's', window: '30d' }))
      .resolves.toEqual({ window: '30d', sets: [] });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('mock repository searches known sets by name and ranks plain names directly', async () => {
    const repository = new MockSpotlightRepository();
    const { sets } = await repository.searchMarketSets({ game: 'pokemon', query: '151', window: '90d' });
    expect(sets).toHaveLength(1);
    expect(sets[0]).toMatchObject({ setId: 'sv3pt5', fullSetValueUsd: 9412.18 });
    expect(sets[0].spark.length).toBeGreaterThan(1);
    await expect(repository.searchMarketSets({ game: 'pokemon', query: 'zzz nope', window: '30d' }))
      .resolves.toEqual({ window: '30d', sets: [] });

    const movers = await repository.smartSearchCatalog({
      game: 'pokemon',
      interpretation: { filter: { name: 'a' }, owned: 'any', sort: 'change_movers', window: '7d' },
    });
    const moves = movers.results.map((row) => row.trend?.changePct ?? 0);
    // Biggest gain first, biggest loss last.
    expect(moves).toEqual([...moves].sort((a, b) => b - a));
    expect(isChangeSort('change_movers')).toBe(true);
    expect(parseSmartSearchInterpretation({ filter: {}, sort: 'change_movers' })?.sort).toBe('change_movers');

    const ranked = await repository.smartSearchCatalog({
      game: 'pokemon',
      interpretation: { filter: { name: 'a' }, owned: 'any', sort: 'change_asc', window: '7d' },
    });
    expect(ranked.intent).toBe('search');
    const changes = ranked.results.map((row) => row.trend?.changePct ?? 0);
    expect(changes).toEqual([...changes].sort((a, b) => a - b));
  });
});

describe('getMarketSetCards', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('parses rows tolerantly: nulls kept, rows without an id dropped, change derived', () => {
    const parsed = parseMarketSetCardsPayload({
      setId: 'sv8',
      window: '7d',
      cards: [
        { cardId: 'sv8-1', name: 'Pikachu', number: '1', priceUsd: '0.40', thenPriceUsd: 0.5, changePct: -20, rarity: 'Common' },
        { cardId: 'sv8-2', name: 'Raichu', number: '2', priceUsd: null, changePct: 'x' },
        { name: 'no id' },
      ],
    }, { setId: 'sv8', window: '30d', game: 'pokemon' });
    expect(parsed).toMatchObject({ setId: 'sv8', game: 'pokemon', window: '7d', asOf: null });
    expect(parsed.cards).toHaveLength(2);
    expect(parsed.cards[0]).toMatchObject({ priceUsd: 0.4, thenPriceUsd: 0.5, changePct: -20, rarity: 'Common' });
    expect(parsed.cards[0].changeUsd).toBeCloseTo(-0.1);
    expect(parsed.cards[1]).toMatchObject({ priceUsd: null, thenPriceUsd: null, changePct: null, changeUsd: null, rarity: null });
    expect(parseMarketSetCardsPayload(null, { setId: 'sv8', window: '30d' }).cards).toEqual([]);
  });

  it('reads the contract route, null on 404, throws on 5xx', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(jsonResponse(200, { setId: 'sv8', cards: [{ cardId: 'sv8-1', name: 'Pikachu', priceUsd: 3 }] }))
      .mockResolvedValueOnce(jsonResponse(404, { error: 'not_found' }))
      .mockResolvedValue(jsonResponse(500, { error: 'boom' }));
    global.fetch = fetchMock as unknown as typeof fetch;
    const repository = new HttpSpotlightRepository('http://example.test');

    const data = await repository.getMarketSetCards({ setId: 'sv8', window: '90d', game: 'pokemon' });
    expect(data?.cards[0]).toMatchObject({ cardId: 'sv8-1', priceUsd: 3, changePct: null });
    expect(String(fetchMock.mock.calls[0][0])).toBe('http://example.test/api/v1/market/sets/sv8/cards?window=90d&game=pokemon');
    await expect(repository.getMarketSetCards({ setId: 'nope', window: '30d' })).resolves.toBeNull();
    await expect(repository.getMarketSetCards({ setId: 'sv8', window: '30d' })).rejects.toThrow();
  });

  it('mock repository serves known sets (with sub-$1 and unpriced rows) and null for unknown ones', async () => {
    const repository = new MockSpotlightRepository();
    const data = await repository.getMarketSetCards({ setId: 'sv3pt5', window: '90d' });
    expect(data).toMatchObject({ setId: 'sv3pt5', window: '90d' });
    expect(data?.cards.some((item) => item.priceUsd != null && item.priceUsd < 1)).toBe(true);
    expect(data?.cards.some((item) => item.changePct == null)).toBe(true);
    await expect(repository.getMarketSetCards({ setId: 'nope', window: '30d' })).resolves.toBeNull();
  });
});
