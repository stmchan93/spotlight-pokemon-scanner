import {
  mockCardGradingPlanAlternative,
  mockCollectionGradingPlan,
  mockCollectionGradingPlanBestValue,
} from '../../../../../packages/api-client/src/spotlight/grading-plan-mock-data';
import {
  alternativeHint,
  askWhyPrompt,
  businessDaysAsWeeks,
  planCounts,
  planHeadline,
} from '@/features/grading/grading-format';
import { progressLine, rowNetLine } from '@/features/grading/screens/grading-plan-screen';

jest.mock('@/lib/observability/posthog', () => ({ capturePostHogEvent: jest.fn() }));

describe('Ask why?', () => {
  it('phrases the Ask why? question by verdict', () => {
    expect(askWhyPrompt('grade', 'Charizard', 'Base 4/102', 'PSA')).toBe(
      'Why grade my Charizard (Base 4/102) at PSA? What should I check before sending it?',
    );
    expect(askWhyPrompt('sell_raw', 'Treecko', '', null)).toBe('Why sell my Treecko raw instead of grading it?');
  });
});

describe('plan helpers', () => {
  it('uses the server headline, or says plainly when nothing is worth grading', () => {
    expect(planHeadline(mockCollectionGradingPlan)).toBe(mockCollectionGradingPlan.headline);
    const nothing = { ...mockCollectionGradingPlan, groups: { ...mockCollectionGradingPlan.groups, grade: [] } };
    expect(planHeadline(nothing)).toBe('Nothing worth grading right now. We checked 87 cards.');
    expect(planHeadline({ ...nothing, checkedCount: 0 })).toBe('No raw cards to check yet.');
  });

  it('shows the net at the break-even grade', () => {
    expect(rowNetLine(mockCollectionGradingPlan.groups.grade[0])).toEqual({ text: '+$120 at a 9', positive: true });
    expect(rowNetLine(mockCollectionGradingPlan.groups.sell_raw[1])).toEqual({ text: '+$42 at a 10', positive: true });
  });

  it('caps the progress count at 1000', () => {
    expect(progressLine(87)).toBe('Checking 87 cards · 5 graders…');
    expect(progressLine(400)).toBe('Checking 400 cards · 5 graders…');
    expect(progressLine(1400)).toBe('Checking 1000 cards · 5 graders…');
    expect(progressLine(null)).toBe('Checking your cards · 5 graders…');
  });
});

describe('v1.1 PSA-first helpers', () => {
  // App-built text (servers without `line`).
  const alternative = { ...mockCardGradingPlanAlternative.alternative!, line: null };

  it('writes the alternative hint by kind, business days as rough weeks', () => {
    expect(alternativeHint(alternative)).toBe('CGC: +$180 more, back ~6 weeks sooner');
    expect(alternativeHint({ ...alternative, kind: 'more' })).toBe('CGC: +$180 more');
    expect(alternativeHint({ ...alternative, kind: 'faster', fasterBusinessDays: 22 })).toBe('CGC: back ~4 weeks sooner');
    expect(alternativeHint({ ...alternative, kind: 'faster', fasterBusinessDays: null })).toBeNull();
    // The server's line wins.
    expect(alternativeHint({ ...alternative, line: 'CGC: back ~11 weeks sooner' })).toBe('CGC: back ~11 weeks sooner');
    expect(businessDaysAsWeeks(2)).toBe('~1 week');
    expect(businessDaysAsWeeks(30)).toBe('~6 weeks');
  });

  it('counts groups from the summary, else group lengths', () => {
    expect(planCounts({ ...mockCollectionGradingPlan, summary: { gradeCount: 23, sellRawCount: 4, holdCount: 2, skipCount: 120, expectedProfitUsd: 4900, grader: 'PSA' } }))
      .toEqual({ grade: 23, sell_raw: 4, hold: 2, skip: 120 });
    expect(planCounts({ ...mockCollectionGradingPlan, summary: null })).toEqual({ grade: 4, sell_raw: 2, hold: 1, skip: 2 });
  });

  it('builds the headline from the summary when the server sent none', () => {
    expect(planHeadline({ ...mockCollectionGradingPlan, headline: '' })).toBe('4 cards worth grading at PSA · about +$462');
    expect(planHeadline({ ...mockCollectionGradingPlanBestValue, headline: '' })).toBe('4 cards worth grading · about +$622');
  });

  it('mock numbers add up: headline = Σ GRADE nets at a 9 − shipping', () => {
    const nets = mockCollectionGradingPlan.groups.grade.reduce((sum, row) => sum + (row.netAt9Usd ?? 0), 0);
    expect(nets - 25).toBe(mockCollectionGradingPlan.summary?.expectedProfitUsd);
  });
});
