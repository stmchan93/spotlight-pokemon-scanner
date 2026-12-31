import { HttpSpotlightRepository } from '../../../../packages/api-client/src/spotlight/repository';
import {
  parseCardGradingPlanPayload,
  parseCollectionGradingPlanJobPayload,
  parseCollectionGradingPlanPayload,
} from '../../../../packages/api-client/src/spotlight/grading-plan-wire';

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

const cardPlanWire = {
  cardId: 'sv2-232',
  variant: null,
  rawPriceUsd: 1120.0,
  asOf: '2026-11-29',
  verdict: {
    action: 'grade', grader: 'PSA', tier: 'value', headline: 'Grade it at PSA',
    reason: 'A 9 pays.', breakEvenGrade: 9, source: 'ai',
  },
  outcomes: [
    { grade: '9', priceUsd: 1500, netUsd: 310 },
    { grade: '10', priceUsd: 3500.0, netUsd: 2300.0 },
    { grade: 'bad' },
  ],
  graders: [
    { grader: 'PSA', tier: 'value', tierLabel: 'Value', feeUsd: 39.99, waitText: '~90–100 business days', netAt10Usd: 2300, netAt9Usd: 310, best: true },
    { grader: 'CGC', tier: 'standard', feeUsd: '55', netAt10Usd: null, netAt9Usd: -10 },
    { grader: 'BGS' },
  ],
  market: { trend90dPct: 6.0, salesByGrade90d: { 9: 11, 10: 6 }, gapRatio10: 4.1 },
  checklist: ['Back corners (whitening)', '', 42],
  feesAsOf: '2026-11-21',
};

describe('grading plan wire', () => {
  it('parses the card plan tolerantly', () => {
    const plan = parseCardGradingPlanPayload(cardPlanWire);
    expect(plan).not.toBeNull();
    expect(plan?.verdict).toMatchObject({ action: 'grade', grader: 'PSA', breakEvenGrade: '9', source: 'ai', facts: [] });
    // Best grade first; malformed outcomes dropped.
    expect(plan?.outcomes.map((item) => item.grade)).toEqual(['10', '9']);
    expect(plan?.graders.map((item) => item.grader)).toEqual(['PSA', 'CGC']);
    expect(plan?.graders[1]).toMatchObject({ feeUsd: 55, tierLabel: 'standard', netAt10Usd: null, best: false });
    expect(plan?.market?.salesByGrade90d).toEqual([{ grade: '10', count: 6 }, { grade: '9', count: 11 }]);
    expect(plan?.checklist).toEqual(['Back corners (whitening)', '42']);
    expect(plan?.owned).toBeNull();
  });

  it('reads v1.1 fields: prefer, fallbackFromPsa, alternative, sales90d / waitBusinessDays', () => {
    const plan = parseCardGradingPlanPayload({
      ...cardPlanWire,
      prefer: 'psa',
      verdict: { ...cardPlanWire.verdict, fallbackFromPsa: true },
      graders: [{ ...cardPlanWire.graders[0], sales90d: '14', waitBusinessDays: 100 }],
      alternative: {
        grader: 'CGC', tier: 'standard', tierLabel: 'Standard', waitText: '~50–70 business days',
        netUsd: 490, extraNetUsd: 180, fasterBusinessDays: 30, kind: 'both',
      },
    });
    expect(plan?.prefer).toBe('psa');
    expect(plan?.verdict.fallbackFromPsa).toBe(true);
    expect(plan?.graders[0]).toMatchObject({ sales90d: 14, waitBusinessDays: 100 });
    expect(plan?.alternative).toEqual({
      grader: 'CGC', tier: 'standard', tierLabel: 'Standard', waitText: '~50–70 business days',
      netUsd: 490, extraNetUsd: 180, fasterBusinessDays: 30, kind: 'both', line: null,
    });
    expect(parseCardGradingPlanPayload({
      ...cardPlanWire,
      alternative: { grader: 'CGC', tier: 'standard', fasterBusinessDays: 55, kind: 'faster', line: 'CGC: back ~11 weeks sooner' },
    })?.alternative?.line).toBe('CGC: back ~11 weeks sooner');
    // Unknown kind is inferred; nothing to say → no hint.
    expect(parseCardGradingPlanPayload({ ...cardPlanWire, alternative: { grader: 'CGC', tier: 'x', extraNetUsd: 25 } })?.alternative?.kind).toBe('more');
    expect(parseCardGradingPlanPayload({ ...cardPlanWire, alternative: { grader: 'CGC', tier: 'x', extraNetUsd: 0 } })?.alternative).toBeNull();
  });

  it('defaults the v1.1 fields on an older server', () => {
    const plan = parseCardGradingPlanPayload(cardPlanWire);
    expect(plan).toMatchObject({ prefer: null, alternative: null });
    expect(plan?.verdict.fallbackFromPsa).toBe(false);
    expect(plan?.graders[0]).toMatchObject({ sales90d: null, waitBusinessDays: null });
    const collection = parseCollectionGradingPlanPayload({ checkedCount: 1, groups: { grade: [{ cardId: 'a' }] } });
    expect(collection).toMatchObject({ prefer: null, summary: null });
    expect(collection?.groups.grade[0].alternativeLine).toBeNull();
  });

  it('reads the collection summary and row alternative lines', () => {
    const plan = parseCollectionGradingPlanPayload({
      prefer: 'best',
      headline: '23 cards worth grading at PSA · about +$4,900',
      groups: { grade: [{ cardId: 'a', alternativeLine: 'CGC: +$180 more' }] },
      summary: { gradeCount: 23, sellRawCount: 4, holdCount: 2, skipCount: 120, expectedProfitUsd: 4900, grader: 'PSA' },
    });
    expect(plan?.prefer).toBe('best');
    expect(plan?.summary).toEqual({ gradeCount: 23, sellRawCount: 4, holdCount: 2, skipCount: 120, expectedProfitUsd: 4900, grader: 'PSA' });
    expect(plan?.groups.grade[0].alternativeLine).toBe('CGC: +$180 more');
    // A summary without counts is ignored.
    expect(parseCollectionGradingPlanPayload({ groups: {}, summary: { gradeCount: 3 } })?.summary).toBeNull();
  });

  it('reads nineIsThin only as a real true', () => {
    const plan = parseCollectionGradingPlanPayload({
      groups: { grade: [{ cardId: 'a', nineIsThin: true }, { cardId: 'b' }, { cardId: 'c', nineIsThin: 'yes' }] },
    });
    expect(plan?.groups.grade.map((row) => row.nineIsThin)).toEqual([true, false, false]);
  });

  it('rejects unusable or non-USD payloads', () => {
    expect(parseCardGradingPlanPayload(null)).toBeNull();
    expect(parseCardGradingPlanPayload({ ...cardPlanWire, currencyCode: 'JPY' })).toBeNull();
    expect(parseCardGradingPlanPayload({ ...cardPlanWire, verdict: { action: 'maybe' } })).toBeNull();
    expect(parseCardGradingPlanPayload({ ...cardPlanWire, rawPriceUsd: null })).toBeNull();
  });

  it('defaults the headline and marks the verdict grader best when the server marks none', () => {
    const plan = parseCardGradingPlanPayload({
      ...cardPlanWire,
      verdict: { action: 'grade', grader: 'CGC' },
      graders: cardPlanWire.graders.map((item) => ({ ...item, best: false })),
    });
    expect(plan?.verdict.headline).toBe('Grade it at CGC');
    expect(plan?.graders.find((item) => item.best)?.grader).toBe('CGC');
  });

  it('parses the collection plan into the four groups', () => {
    const plan = parseCollectionGradingPlanPayload({
      checkedCount: 87,
      headline: 'Grade 1 card',
      groups: {
        grade: [{ cardId: 'a', name: 'A', rawPriceUsd: 10, action: 'skip' }, { name: 'no id' }],
        not_worth_it: [{ cardId: 'b', name: 'B' }],
      },
      suggestedSubmission: { grader: 'CGC', tier: 'standard', cardIds: ['a'], expectedProfitUsd: 640 },
    });
    expect(plan?.groups.grade).toHaveLength(1);
    // The group wins over the row's own action.
    expect(plan?.groups.grade[0].action).toBe('grade');
    expect(plan?.groups.skip.map((row) => row.cardId)).toEqual(['b']);
    expect(plan?.groups.hold).toEqual([]);
    expect(plan?.suggestedSubmission).toMatchObject({ grader: 'CGC', tier: 'standard', cardIds: ['a'], expectedProfitUsd: 640 });
  });
});

describe('HttpSpotlightRepository grading plan routes', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('reads the card plan and resolves null on 404 (older server)', async () => {
    const fetchMock = mockFetch(jsonResponse(200, cardPlanWire), jsonResponse(404));
    const repository = new HttpSpotlightRepository('http://example.test');
    expect((await repository.getCardGradingPlan({ cardId: 'sv2-232', variant: 'Holofoil' }))?.verdict.action).toBe('grade');
    expect(await repository.getCardGradingPlan({ cardId: 'base1/4' })).toBeNull();
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      'http://example.test/api/v1/cards/sv2-232/grading-plan?variant=Holofoil',
      'http://example.test/api/v1/cards/base1%2F4/grading-plan',
    ]);
  });

  it('throws on a server error so the screen can retry', async () => {
    mockFetch(jsonResponse(500, { detail: 'boom' }));
    const repository = new HttpSpotlightRepository('http://example.test');
    await expect(repository.getCollectionGradingPlan()).rejects.toBeTruthy();
  });

  it('sends prefer on both plan routes', async () => {
    const fetchMock = mockFetch(jsonResponse(200, cardPlanWire), jsonResponse(200, { checkedCount: 0, groups: {} }));
    const repository = new HttpSpotlightRepository('http://example.test');
    await repository.getCardGradingPlan({ cardId: 'sv2-232', variant: 'Holofoil', prefer: 'best' });
    await repository.getCollectionGradingPlan({ prefer: 'psa' });
    expect(fetchMock.mock.calls[0][0]).toBe('http://example.test/api/v1/cards/sv2-232/grading-plan?variant=Holofoil&prefer=best');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'POST', body: '{"prefer":"psa"}' });
  });

  it('POSTs the collection plan with an empty body', async () => {
    const fetchMock = mockFetch(jsonResponse(200, { checkedCount: 0, groups: {} }));
    const repository = new HttpSpotlightRepository('http://example.test');
    const plan = await repository.getCollectionGradingPlan();
    expect(plan?.checkedCount).toBe(0);
    expect(fetchMock.mock.calls[0][0]).toBe('http://example.test/api/v1/collection/grading-plan');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{}' });
  });
});

describe('collection grading plan jobs', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('parses jobs defensively', () => {
    expect(parseCollectionGradingPlanJobPayload(null)).toBeNull();
    expect(parseCollectionGradingPlanJobPayload({ jobId: 'j', status: 'paused' })).toBeNull();
    expect(parseCollectionGradingPlanJobPayload({ status: 'running' })).toBeNull();
    expect(parseCollectionGradingPlanJobPayload({ jobId: 'j', status: 'running', checked: 900, total: '120', plan: 'x' }))
      .toEqual({ jobId: 'j', status: 'running', checked: 120, total: 120, plan: null, error: null, queuePosition: null });
  });

  it('parses the queued state and its place in line defensively', () => {
    expect(parseCollectionGradingPlanJobPayload({ jobId: 'j', status: 'queued', checked: 0, total: 40, queuePosition: 2 }))
      .toEqual({ jobId: 'j', status: 'queued', checked: 0, total: 40, plan: null, error: null, queuePosition: 2 });
    // Older servers never send it; junk, zero and negative read as unknown.
    for (const queuePosition of [undefined, null, 'x', 0, -3, true]) {
      expect(parseCollectionGradingPlanJobPayload({ jobId: 'j', status: 'queued', queuePosition })?.queuePosition).toBeNull();
    }
    expect(parseCollectionGradingPlanJobPayload({ jobId: 'j', status: 'queued', queuePosition: '3' })?.queuePosition).toBe(3);
    // Only a queued job has a place in line.
    expect(parseCollectionGradingPlanJobPayload({ jobId: 'j', status: 'running', queuePosition: 4 })?.queuePosition).toBeNull();
    const done = parseCollectionGradingPlanJobPayload({
      jobId: 'j', status: 'done', checked: 2, total: 2, plan: { checkedCount: 2, groups: { grade: [{ cardId: 'a' }] } },
    });
    expect(done?.plan?.checkedCount).toBe(2);
    expect(parseCollectionGradingPlanJobPayload({ jobId: 'j', status: 'failed', error: 'Grading plan failed.' })?.error)
      .toBe('Grading plan failed.');
  });

  it('starts with prefer, polls by id, and maps 404s to null', async () => {
    const fetchMock = mockFetch(
      jsonResponse(200, { jobId: 'abc/1', status: 'running', checked: 0, total: 10, plan: null }),
      jsonResponse(200, { jobId: 'abc/1', status: 'done', checked: 10, total: 10, plan: { checkedCount: 8, groups: {} } }),
      jsonResponse(404),
      jsonResponse(404),
    );
    const repository = new HttpSpotlightRepository('http://example.test');
    expect((await repository.startCollectionGradingPlanJob({ prefer: 'best' }))?.status).toBe('running');
    expect((await repository.getCollectionGradingPlanJob('abc/1'))?.plan?.checkedCount).toBe(8);
    expect(await repository.getCollectionGradingPlanJob('gone')).toBeNull();
    expect(await repository.startCollectionGradingPlanJob()).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toBe('http://example.test/api/v1/collection/grading-plan/jobs');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"prefer":"best"}' });
    expect(fetchMock.mock.calls[1][0]).toBe('http://example.test/api/v1/collection/grading-plan/jobs/abc%2F1');
  });

  it('reads 204 as a done job with no plan, and throws on an unusable or failed response', async () => {
    mockFetch(jsonResponse(204), jsonResponse(200, { nope: true }), jsonResponse(500, { error: 'x' }));
    const repository = new HttpSpotlightRepository('http://example.test');
    expect(await repository.startCollectionGradingPlanJob()).toEqual({ jobId: '', status: 'done', checked: 0, total: 0, plan: null });
    await expect(repository.getCollectionGradingPlanJob('j')).rejects.toBeTruthy();
    await expect(repository.getCollectionGradingPlanJob('j')).rejects.toBeTruthy();
  });
});
