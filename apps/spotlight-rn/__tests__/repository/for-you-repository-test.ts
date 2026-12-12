import {
  HttpSpotlightRepository,
  MockSpotlightRepository,
} from '../../../../packages/api-client/src/spotlight/repository';
import { normalizeForYouParams, parseForYouPayload } from '../../../../packages/api-client/src/spotlight/for-you-wire';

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

describe('parseForYouPayload', () => {
  it('keeps USD rows with a price, drops yen and junk, keeps null moves', () => {
    const payload = parseForYouPayload({
      enabled: true,
      mode: 'dipping',
      reason: null,
      total: 3,
      nextCursor: '20',
      items: [
        { rank: 1, cardId: 'a', priceNow: '42', changePercent30d: -18.2, currencyCode: 'USD', game: 'pokemon' },
        { rank: 2, cardId: 'jp', priceNow: 4000, currencyCode: 'JPY' },
        { rank: 3, cardId: 'b', priceNow: null },
        'junk',
      ],
    });
    expect(payload.mode).toBe('dipping');
    expect(payload.nextCursor).toBe('20');
    expect(payload.items).toEqual([
      {
        rank: 1, cardId: 'a', game: 'pokemon', name: '', number: null, setName: null, imageUrl: null,
        priceNow: 42, currencyCode: 'USD', changePercent30d: -18.2, changePercent7d: null, averagePrice30d: null,
      },
    ]);
  });

  it('reads empty reasons and tolerates a malformed envelope', () => {
    expect(parseForYouPayload({ reason: 'guest', items: [] }).reason).toBe('guest');
    expect(parseForYouPayload(null, 'rising')).toEqual({
      enabled: true, mode: 'rising', reason: null, computedAt: null, total: 0, items: [], nextCursor: null,
    });
    expect(normalizeForYouParams({ mode: 'buy' as never, limit: 500 })).toEqual({ mode: 'all', limit: 60, cursor: null });
  });
});

describe('HttpSpotlightRepository For You', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('builds the query, and a 404 (flag off) resolves disabled', async () => {
    const fetchMock = mockFetch(
      jsonResponse(200, { enabled: true, mode: 'rising', items: [{ cardId: 'a', priceNow: 5, rank: 1 }] }),
      jsonResponse(404, { error: 'disabled' }),
    );
    const repository = new HttpSpotlightRepository('http://example.test');
    const first = await repository.getForYouCards({ mode: 'rising', limit: 4, cursor: '8' });
    const off = await repository.getForYouCards();
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      'http://example.test/api/v1/me/for-you?mode=rising&limit=4&cursor=8',
      'http://example.test/api/v1/me/for-you?mode=all&limit=20',
    ]);
    expect(first.items.map((item) => item.cardId)).toEqual(['a']);
    expect(off).toMatchObject({ enabled: false, reason: 'disabled', items: [] });
  });

  it('throws on other failures; dismiss POSTs the card id', async () => {
    const fetchMock = mockFetch(jsonResponse(500, { error: 'boom' }), jsonResponse(200, { dismissed: true }));
    const repository = new HttpSpotlightRepository('http://example.test');
    await expect(repository.getForYouCards()).rejects.toThrow('for you read failed');
    await repository.dismissForYouCard('sv1-1');
    const [url, init] = fetchMock.mock.calls[fetchMock.mock.calls.length - 1];
    expect(String(url)).toBe('http://example.test/api/v1/me/for-you/dismiss');
    expect((init as RequestInit).method).toBe('POST');
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ cardId: 'sv1-1' });
  });
});

describe('MockSpotlightRepository For You', () => {
  it('re-sorts the fixture per mode and honours dismissals', async () => {
    const repository = new MockSpotlightRepository();
    const all = await repository.getForYouCards({ limit: 60 });
    expect(all.items[0].cardId).toBe('sv8pt5-75');
    const dipping = await repository.getForYouCards({ mode: 'dipping', limit: 60 });
    expect(dipping.items.every((item) => (item.changePercent30d ?? 0) <= -3)).toBe(true);
    const rising = await repository.getForYouCards({ mode: 'rising', limit: 60 });
    expect(rising.items.every((item) => (item.changePercent30d ?? 0) >= 3)).toBe(true);
    await repository.dismissForYouCard('sv8pt5-75');
    expect((await repository.getForYouCards({ limit: 60 })).items.map((item) => item.cardId)).not.toContain('sv8pt5-75');
  });
});
