import {
  HttpSpotlightRepository,
  MockSpotlightRepository,
} from '../../../../packages/api-client/src/spotlight/repository';
import {
  mockTrendingFalling,
  mockTrendingRising,
  parseTrendingCardsPayload,
} from '../../../../packages/api-client/src/spotlight/trending-cards-wire';

function jsonResponse(status: number, body?: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  } as Response;
}

function mockFetch(...responses: Response[]) {
  const fetchMock = jest.fn();
  for (const response of responses) {
    fetchMock.mockResolvedValueOnce(response);
  }
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe('parseTrendingCardsPayload', () => {
  it('tolerates missing optional fields and drops unusable / non-USD rows', () => {
    const payload = parseTrendingCardsPayload({
      computedAt: '2026-12-03T10:00:00Z',
      window: '30d',
      direction: 'falling',
      game: 'all',
      items: [
        { cardId: 'sv7-175', priceNow: '71.2', pricePrev: 96, changePercent: -25.8 },
        { cardId: 'jp-1', priceNow: 9000, pricePrev: 12000, changePercent: -25, currencyCode: 'JPY' },
        { cardId: 'broken', priceNow: null, pricePrev: 10, changePercent: 1 },
        { priceNow: 30, pricePrev: 20, changePercent: 50 },
        'junk',
      ],
    });
    expect(payload.window).toBe('30d');
    expect(payload.direction).toBe('falling');
    expect(payload.game).toBe('all');
    expect(payload.items).toEqual([
      {
        cardId: 'sv7-175',
        game: 'pokemon',
        name: '',
        number: null,
        setName: null,
        imageUrl: null,
        priceNow: 71.2,
        pricePrev: 96,
        changePercent: -25.8,
        currencyCode: 'USD',
        setReleaseDate: null,
      },
    ]);
  });

  it('falls back to the request params for a malformed envelope', () => {
    const payload = parseTrendingCardsPayload(null, { direction: 'falling', window: '1d', game: 'onepiece' });
    expect(payload).toEqual({ computedAt: '', window: '1d', direction: 'falling', game: 'onepiece', items: [] });
  });
});

describe('HttpSpotlightRepository.getTrendingCards', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('builds the contract query with defaults and a capped limit', async () => {
    const body = { computedAt: 'x', window: '7d', direction: 'rising', game: 'pokemon', items: mockTrendingRising };
    const fetchMock = mockFetch(jsonResponse(200, body), jsonResponse(200, body));
    const repository = new HttpSpotlightRepository('http://example.test');

    const first = await repository.getTrendingCards();
    await repository.getTrendingCards({ direction: 'falling', window: '30d', game: 'all', limit: 500 });

    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      'http://example.test/api/v1/market/trending?direction=rising&window=7d&game=pokemon&limit=50',
      'http://example.test/api/v1/market/trending?direction=falling&window=30d&game=all&limit=50',
    ]);
    expect(first.items.map((item) => item.cardId)).toEqual(mockTrendingRising.map((item) => item.cardId));
  });

  it('throws on HTTP failure', async () => {
    mockFetch(jsonResponse(400, { error: 'window must be one of 1d, 7d, 30d' }));
    const repository = new HttpSpotlightRepository('http://example.test');
    await expect(repository.getTrendingCards()).rejects.toThrow('trending cards read failed');
  });
});

describe('MockSpotlightRepository.getTrendingCards', () => {
  it('serves sorted, USD, >= $20 fixtures per direction', async () => {
    const repository = new MockSpotlightRepository();
    const rising = await repository.getTrendingCards({ limit: 3 });
    expect(rising.items).toHaveLength(3);
    const falling = await repository.getTrendingCards({ direction: 'falling', game: 'all' });
    expect(falling.items).toEqual(mockTrendingFalling);

    for (const items of [mockTrendingRising, mockTrendingFalling]) {
      for (const item of items) {
        expect(item.currencyCode).toBe('USD');
        expect(item.priceNow).toBeGreaterThanOrEqual(20);
      }
    }
    const risingPct = mockTrendingRising.map((item) => item.changePercent);
    expect(risingPct).toEqual([...risingPct].sort((a, b) => b - a));
    expect(risingPct.every((pct) => pct > 0)).toBe(true);
    const fallingPct = mockTrendingFalling.map((item) => item.changePercent);
    expect(fallingPct).toEqual([...fallingPct].sort((a, b) => a - b));
    expect(fallingPct.every((pct) => pct < 0)).toBe(true);

    expect((await repository.getTrendingCards({ game: 'onepiece' })).items).toEqual([]);
  });
});
