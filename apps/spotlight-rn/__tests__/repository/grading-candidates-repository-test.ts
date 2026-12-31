import {
  HttpSpotlightRepository,
  MockSpotlightRepository,
  isGradingCheckRequiredError,
  isGradingMonthlyLimitError,
  spotlightDailyLimitKind,
} from '../../../../packages/api-client/src/spotlight/repository';
import {
  parseGradingCandidatesPayload,
  parseGradingCheckAnswer,
  parseGradingCheckAnswerPayload,
} from '../../../../packages/api-client/src/spotlight/grading-candidates-wire';
import { DEFAULT_PRO_ENTITLEMENTS } from '../../../../packages/api-client/src/spotlight/entitlements-wire';

function jsonResponse(status: number, body?: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
    headers: { get: () => null },
  } as unknown as Response;
}

function mockFetch(...responses: Response[]) {
  const fetchMock = jest.fn();
  for (const response of responses) {
    fetchMock.mockResolvedValueOnce(response);
  }
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const vaporeonWire = {
  cardId: 'base2-28', variant: 'Unlimited', name: 'Vaporeon', setName: 'Jungle', number: '28/64',
  imageUrl: 'https://example.test/v.png', rawPriceUsd: 21.44, quantity: 1, answer: null,
};
const headlineWire = {
  kind: 'money', count: 5, totalUpToUsd: 6379, bestBetCount: 2, foundUsd: 0, bestBetsFound: 0, avoidedUsd: 0, leftToCheck: 5,
};
const wire = {
  headline: headlineWire,
  tryFirst: { cardId: 'base2-28', variant: 'Unlimited' },
  candidates: [vaporeonWire],
  total: 5,
  checks: { used: 0, limit: 3 },
  pending: false,
};
const monthlyLimitWire = {
  error: "You've used your 3 free grading checks this month.",
  errorType: 'daily_limit', code: 'grading_monthly_limit', paywall: true,
};

const vaporeon = { cardId: 'base2-28', variant: 'Unlimited' };
const venusaur = { cardId: 'base1-15', variant: 'Unlimited Holofoil' };
const umbreon = { cardId: 'swsh7-215', variant: 'Holofoil' };
const charmander = { cardId: 'sv3pt5-168', variant: 'Holofoil' };

describe('grading candidates wire', () => {
  it('parses the contract example unchanged', () => {
    expect(parseGradingCandidatesPayload(wire)).toEqual(wire);
  });

  it.each(['money', 'scan_more', 'caught_up'])('keeps the %s kind', (kind) => {
    expect(parseGradingCandidatesPayload({ ...wire, headline: { ...headlineWire, kind } })?.headline)
      .toEqual({ ...headlineWire, kind });
  });

  it('never carries a total or a best bet count for a single card', () => {
    expect(parseGradingCandidatesPayload({ ...wire, headline: { ...headlineWire, kind: 'single' } })?.headline)
      .toMatchObject({ kind: 'single', totalUpToUsd: null, bestBetCount: null });
  });

  it('falls back to a wording without dollars for an unknown kind or a missing total', () => {
    const kindOf = (headline: unknown, extra = {}) => parseGradingCandidatesPayload({ ...wire, ...extra, headline })?.headline;
    expect(kindOf({ ...headlineWire, kind: 'jackpot' })).toMatchObject({ kind: 'single', totalUpToUsd: null });
    expect(kindOf({ ...headlineWire, kind: 'jackpot', leftToCheck: 0 })?.kind).toBe('caught_up');
    expect(kindOf(null, { candidates: [], total: 0 })?.kind).toBe('scan_more');
    expect(kindOf({ ...headlineWire, totalUpToUsd: null })).toMatchObject({ kind: 'single', totalUpToUsd: null });
  });

  it('keeps null dollars null and defaults the missing fields', () => {
    const parsed = parseGradingCandidatesPayload({
      headline: { kind: 'caught_up', foundUsd: null },
      candidates: [{ cardId: 'a' }, { name: 'no id' }, null, { cardId: 'b', answer: { result: 'grade', netUsd: null } }],
    });
    expect(parsed).toEqual({
      headline: {
        kind: 'caught_up', count: 2, totalUpToUsd: null, bestBetCount: null, foundUsd: null, bestBetsFound: 0, avoidedUsd: null, leftToCheck: 1,
      },
      tryFirst: null,
      candidates: [
        { cardId: 'a', variant: null, name: '', setName: '', number: '', imageUrl: null, rawPriceUsd: null, quantity: 1, answer: null },
        expect.objectContaining({ cardId: 'b', answer: { result: 'grade', netUsd: null, avoidedUsd: null } }),
      ],
      total: 2,
      checks: { used: 0, limit: null },
      pending: false,
    });
  });

  it('drops anything extra on an unchecked card', () => {
    const leak = { band: 'gem', netUsd: 68, net9Usd: 68, net10Usd: 380, psa10PriceUsd: 447, costUsd: 46, reason: 'pays at a 9' };
    const parsed = parseGradingCandidatesPayload({
      ...wire, candidates: [{ ...vaporeonWire, ...leak }], tryFirst: { ...wire.tryFirst, ...leak },
    });
    expect(parsed).toEqual(wire);
    // A full-row pin is held to the same rule; an id-only one stays id-only.
    expect(parseGradingCandidatesPayload({ ...wire, tryFirst: { ...vaporeonWire, ...leak } })?.tryFirst).toEqual(vaporeonWire);
    expect(Object.keys(parsed?.tryFirst ?? {}).sort()).toEqual(['cardId', 'variant']);
    expect(parseGradingCandidatesPayload({ ...wire, tryFirst: { name: 'no id' } })?.tryFirst).toBeNull();
  });

  it('reads every answer result, and an unknown one as could_be with no dollars', () => {
    for (const result of ['grade', 'only_at_top', 'keep_raw']) {
      expect(parseGradingCheckAnswer({ result, netUsd: 68, avoidedUsd: null })).toEqual({ result, netUsd: 68, avoidedUsd: null });
    }
    for (const result of ['could_be', 'mystery']) {
      expect(parseGradingCheckAnswer({ result, netUsd: 68, avoidedUsd: 88 })).toEqual({ result: 'could_be', netUsd: null, avoidedUsd: null });
    }
    expect(parseGradingCheckAnswer({})).toBeNull();
    expect(parseGradingCheckAnswerPayload({ checks: { used: 1, limit: 3 } })).toBeNull();
  });

  it('rejects unusable and non-USD payloads', () => {
    for (const value of [null, [], 'x', {}, { ...wire, candidates: null }, { ...wire, currencyCode: 'JPY' }]) {
      expect(parseGradingCandidatesPayload(value)).toBeNull();
    }
  });
});

describe('HttpSpotlightRepository grading candidates routes', () => {
  const originalFetch = global.fetch;
  const repository = () => new HttpSpotlightRepository('http://example.test');

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('sends pagination only when asked, and reads 404 as an older server', async () => {
    const fetchMock = mockFetch(jsonResponse(200, wire), jsonResponse(200, wire), jsonResponse(404));
    const repo = repository();
    expect((await repo.getGradingCandidates())?.total).toBe(5);
    await repo.getGradingCandidates({ limit: 20, offset: 0 });
    expect(await repo.getGradingCandidates()).toBeNull();
    expect(fetchMock.mock.calls.map((call) => String(call[0])).slice(0, 2)).toEqual([
      'http://example.test/api/v1/collection/grading-candidates',
      'http://example.test/api/v1/collection/grading-candidates?limit=20&offset=0',
    ]);
  });

  it('throws on every other failure, including an empty or unusable body', async () => {
    mockFetch(jsonResponse(401), jsonResponse(500), jsonResponse(204), jsonResponse(200, { nope: true }));
    const repo = repository();
    await expect(repo.getGradingCandidates()).rejects.toMatchObject({ status: 401 });
    await expect(repo.getGradingCandidates()).rejects.toMatchObject({ status: 500 });
    await expect(repo.getGradingCandidates()).rejects.toMatchObject({ kind: 'invalid_response' });
    await expect(repo.getGradingCandidates()).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('posts the answer with explicit nulls', async () => {
    const body = { answer: { result: 'grade', netUsd: 68, avoidedUsd: null }, checks: { used: 1, limit: 3 } };
    const fetchMock = mockFetch(jsonResponse(200, body), jsonResponse(200, body));
    const repo = repository();
    expect(await repo.answerGradingCheck({ cardId: 'base1/4', variant: 'Holofoil', selfCondition: 'perfect' })).toEqual(body);
    await repo.answerGradingCheck({ cardId: 'a', variant: null, selfCondition: null });
    expect(fetchMock.mock.calls[0][0]).toBe('http://example.test/api/v1/cards/base1%2F4/grading-answer');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"variant":"Holofoil","selfCondition":"perfect"}' });
    expect(fetchMock.mock.calls[1][1].body).toBe('{"variant":null,"selfCondition":null}');
  });

  it('recognises 409 check_required however the body names it', async () => {
    mockFetch(
      jsonResponse(409, { error: 'check_required' }),
      jsonResponse(409, { error: 'Check this card first.', errorType: 'check_required' }),
      jsonResponse(409, { error: 'Check this card first.', code: 'check_required' }),
      jsonResponse(409, { error: 'other' }),
      jsonResponse(404),
    );
    const repo = repository();
    const answer = () => repo.answerGradingCheck({ ...vaporeon, selfCondition: null }).then(() => null, (error: unknown) => error);
    for (const expected of [true, true, true, false, false]) {
      const error = await answer();
      expect(error).toBeInstanceOf(Error);
      expect(isGradingCheckRequiredError(error)).toBe(expected);
    }
  });

  it('tells the monthly paywall 429 from the daily one', async () => {
    mockFetch(
      jsonResponse(429, monthlyLimitWire),
      jsonResponse(429, { error: "You've used today's 10.", errorType: 'daily_limit', code: 'daily_limit' }),
    );
    const repo = repository();
    const check = () => repo.getCardGradingPlan(vaporeon).then(() => null, (error: unknown) => error);
    const monthly = await check();
    expect(monthly).toMatchObject({ status: 429, code: 'grading_monthly_limit', paywall: true, message: monthlyLimitWire.error });
    expect(isGradingMonthlyLimitError(monthly)).toBe(true);
    // Unchanged for today's screens.
    expect(spotlightDailyLimitKind(monthly)).toBe('daily_limit');
    const daily = await check();
    expect(isGradingMonthlyLimitError(daily)).toBe(false);
    expect(spotlightDailyLimitKind(daily)).toBe('daily_limit');
  });

  it('dismisses with a 204 and throws when it fails', async () => {
    const fetchMock = mockFetch(jsonResponse(204), jsonResponse(500));
    const repo = repository();
    await expect(repo.dismissGradingCandidate(vaporeon)).resolves.toBeUndefined();
    await expect(repo.dismissGradingCandidate(vaporeon)).rejects.toMatchObject({ status: 500 });
    expect(fetchMock.mock.calls[0][0]).toBe('http://example.test/api/v1/collection/grading-candidates/dismiss');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"cardId":"base2-28","variant":"Unlimited"}' });
  });
});

describe('MockSpotlightRepository grading candidates', () => {
  function mockRepository({ gated = false } = {}) {
    const mock = new MockSpotlightRepository();
    mock.gradingAgentEnabled = true;
    if (gated) {
      mock.proEntitlements = {
        ...DEFAULT_PRO_ENTITLEMENTS,
        paywallEnabled: true,
        limits: { ...DEFAULT_PRO_ENTITLEMENTS.limits, gradingChecksPerMonth: 3 },
      };
    }
    return mock;
  }

  it('is an older server until the grading agent is on', async () => {
    const mock = new MockSpotlightRepository();
    expect(await mock.getGradingCandidates()).toBeNull();
    await expect(mock.answerGradingCheck({ ...vaporeon, selfCondition: null })).rejects.toMatchObject({ status: 404 });
    await expect(mock.dismissGradingCandidate(vaporeon)).rejects.toMatchObject({ status: 404 });
  });

  it('defaults to the five mockup cards, by raw price, without leaking', async () => {
    const result = await mockRepository().getGradingCandidates();
    expect(result?.headline).toEqual({ ...headlineWire });
    expect(result?.candidates.map((item) => [item.name, item.rawPriceUsd])).toEqual([
      ['Umbreon VMAX', 2051], ['Venusaur', 144], ['Charmander', 84], ['Pikachu', 52], ['Vaporeon', 21],
    ]);
    // The best bet with the highest PSA 9 profit.
    expect(result?.tryFirst).toEqual(result?.candidates.find((item) => item.cardId === venusaur.cardId));
    // Nothing the parser would have to drop.
    expect(parseGradingCandidatesPayload(result)).toEqual(result);
  });

  it('covers every headline kind and pending', async () => {
    const mock = mockRepository();
    for (const kind of ['money', 'single', 'scan_more', 'caught_up'] as const) {
      mock.setGradingCandidatesFixture(kind);
      const result = await mock.getGradingCandidates();
      expect(result?.headline.kind).toBe(kind);
      expect(result?.pending).toBe(false);
      expect(parseGradingCandidatesPayload(result)).toEqual(result);
    }
    mock.setGradingCandidatesFixture('single_thin');
    expect((await mock.getGradingCandidates())?.headline).toMatchObject({ kind: 'single', count: 2, totalUpToUsd: null, bestBetCount: null });
    mock.setGradingCandidatesFixture('pending');
    expect(await mock.getGradingCandidates()).toMatchObject({ pending: true, total: 0 });
  });

  it('pages', async () => {
    const page = await mockRepository().getGradingCandidates({ limit: 2, offset: 2 });
    expect(page?.candidates.map((item) => item.name)).toEqual(['Charmander', 'Pikachu']);
    expect(page?.total).toBe(5);
  });

  it('answers only after the check, and updates the list and totals', async () => {
    const mock = mockRepository();
    const early = await mock.answerGradingCheck({ ...vaporeon, selfCondition: null }).catch((error: unknown) => error);
    expect(isGradingCheckRequiredError(early)).toBe(true);

    const plan = await mock.getCardGradingPlan(vaporeon);
    expect(plan).toMatchObject({ rawPriceUsd: 21, verdict: { action: 'grade' }, outcomes: [{ grade: '10' }, { grade: '9', netUsd: 68 }] });
    expect((await mock.answerGradingCheck({ ...vaporeon, selfCondition: 'flaws' })).answer)
      .toEqual({ result: 'grade', netUsd: 68, avoidedUsd: null });

    await mock.getCardGradingPlan(charmander);
    await expect(mock.answerGradingCheck({ ...charmander, selfCondition: null })).rejects.toMatchObject({ status: 400 });
    expect((await mock.answerGradingCheck({ ...charmander, selfCondition: 'perfect' })).answer.result).toBe('only_at_top');
    // Answering again replaces it.
    expect((await mock.answerGradingCheck({ ...charmander, selfCondition: 'flaws' })).answer)
      .toEqual({ result: 'keep_raw', netUsd: null, avoidedUsd: 88 });

    await mock.getCardGradingPlan(umbreon);
    expect((await mock.answerGradingCheck({ ...umbreon, selfCondition: 'flaws' })).answer.avoidedUsd).toBe(392);

    const result = await mock.getGradingCandidates();
    expect(result?.headline).toMatchObject({ foundUsd: 68, bestBetsFound: 1, avoidedUsd: 480, leftToCheck: 2 });
    expect(result?.candidates.find((item) => item.name === 'Vaporeon')?.answer?.result).toBe('grade');
    expect(result?.checks).toEqual({ used: 0, limit: null });
  });

  it('gives a card with few sales no dollars', async () => {
    const mock = mockRepository();
    mock.setGradingCandidatesFixture('single_thin');
    await mock.getCardGradingPlan({ cardId: 'me4-43', variant: 'Holofoil' });
    expect((await mock.answerGradingCheck({ cardId: 'me4-43', variant: 'Holofoil', selfCondition: null })).answer)
      .toEqual({ result: 'could_be', netUsd: null, avoidedUsd: null });
  });

  it('stops a gated owner at 3 checks with the real 429; reopening stays free', async () => {
    const mock = mockRepository({ gated: true });
    for (const ref of [vaporeon, venusaur, umbreon]) {
      await mock.getCardGradingPlan(ref);
    }
    expect((await mock.getGradingCandidates())?.checks).toEqual({ used: 3, limit: 3 });
    const mockError = await mock.getCardGradingPlan(charmander).catch((error: unknown) => error);
    expect(isGradingMonthlyLimitError(mockError)).toBe(true);

    const originalFetch = global.fetch;
    mockFetch(jsonResponse(429, monthlyLimitWire));
    const httpError = await new HttpSpotlightRepository('http://example.test').getCardGradingPlan(charmander).catch((error: unknown) => error);
    global.fetch = originalFetch;
    const fields = ({ message, kind, status, errorType, code, paywall, failure }: Record<string, unknown>) =>
      ({ message, kind, status, errorType, code, paywall, failure });
    expect(fields(mockError as Record<string, unknown>)).toEqual(fields(httpError as Record<string, unknown>));

    await expect(mock.getCardGradingPlan(vaporeon)).resolves.not.toBeNull();
    mock.proEntitlements = { ...mock.proEntitlements!, pro: true };
    await expect(mock.getCardGradingPlan(charmander)).resolves.not.toBeNull();
  });

  it('dismisses a card from the list and the totals', async () => {
    const mock = mockRepository();
    await mock.dismissGradingCandidate(venusaur);
    const result = await mock.getGradingCandidates();
    expect(result).toMatchObject({ total: 4, tryFirst: vaporeon, headline: { count: 4, bestBetCount: 1, totalUpToUsd: 3389 } });
    expect(result?.candidates.map((item) => item.name)).not.toContain('Venusaur');
  });
});
