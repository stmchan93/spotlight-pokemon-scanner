import {
  mockCardGradingPlanAlternative,
  mockCardGradingPlanGrade,
  mockCardGradingPlanSellRaw,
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
import { gradingMath, mathTitle } from '@/features/grading/components/grading-plan-card-view';
import { progressLine, rowHeadline } from '@/features/grading/screens/grading-plan-screen';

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

  it('leads a GRADE row with the gain at the break-even grade', () => {
    expect(rowHeadline(mockCollectionGradingPlan.groups.grade[0])).toEqual({
      value: '+$120',
      kind: 'gain',
      caption: "if it's a PSA 9",
      ten: { text: '+$2,010 at a 10', positive: true },
    });
    // The main number is already the 10: no second line.
    expect(rowHeadline({ ...mockCollectionGradingPlan.groups.grade[0], grader: null, breakEvenGrade: '10' }))
      .toEqual({ value: '+$2,010', kind: 'gain', caption: "if it's a 10", ten: null });
    // No 10 price: no second line.
    expect(rowHeadline({ ...mockCollectionGradingPlan.groups.grade[0], netAt10Usd: null })?.ten).toBeNull();
  });

  it('leads a SELL RAW row with the raw price and what grading loses at a 9', () => {
    expect(rowHeadline(mockCollectionGradingPlan.groups.sell_raw[1])).toEqual({
      value: '$48',
      kind: 'raw',
      caption: 'grading loses $26',
      ten: { text: 'a 10 makes +$42', positive: true },
    });
    expect(rowHeadline(mockCollectionGradingPlan.groups.sell_raw[0])?.caption).toBe('grading loses $4.00');
    // A 10 that still loses isn't a gamble worth showing.
    expect(rowHeadline({ ...mockCollectionGradingPlan.groups.sell_raw[1], netAt10Usd: -5 })?.ten).toBeNull();
    expect(rowHeadline({ ...mockCollectionGradingPlan.groups.sell_raw[0], rawPriceUsd: null })).toBeNull();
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

describe('grading math', () => {
  it('shows the working at the break-even grade for the verdict grader', () => {
    const withShipping = {
      ...mockCardGradingPlanGrade,
      graders: mockCardGradingPlanGrade.graders.map((item) => ({ ...item, shippingUsd: item.best ? 10.01 : null })),
    };
    expect(gradingMath(withShipping)).toEqual({
      grader: 'PSA',
      grade: '9',
      netUsd: 310,
      lines: [
        { key: 'graded', label: 'PSA 9 sells for', value: '$1,500' },
        { key: 'raw', label: 'Selling it raw instead', value: '−$1,120' },
        { key: 'fee', label: 'Grading fee (Standard)', value: '−$60' },
        { key: 'shipping', label: 'Shipping', value: '−$10' },
      ],
    });
  });

  it('leaves out shipping when the payload lacks it, and shows the losing 9 for SELL RAW', () => {
    // An older server sends no shipping split: that line is left out, not guessed.
    const noShipping = {
      ...mockCardGradingPlanSellRaw,
      graders: mockCardGradingPlanSellRaw.graders.map(({ shippingUsd: _shipping, ...grader }) => grader),
    };
    const math = gradingMath(noShipping);
    expect(math?.grade).toBe('9');
    expect(math?.netUsd).toBe(-26);
    expect(math?.lines.map((line) => line.key)).toEqual(['graded', 'raw', 'fee']);
    expect(gradingMath(mockCardGradingPlanSellRaw)?.lines.map((line) => line.key)).toEqual(['graded', 'raw', 'fee', 'shipping']);
    expect(math?.lines[0].label).toBe('CGC 9 sells for');
  });

  it('has nothing to show without outcomes', () => {
    expect(gradingMath({ ...mockCardGradingPlanGrade, outcomes: [] })).toBeNull();
  });

  it('works out the 10 from its own outcome, and is null without a 10 price', () => {
    const ten = gradingMath(mockCardGradingPlanGrade, '10');
    expect(ten?.netUsd).toBe(2300);
    expect(ten?.lines[0]).toEqual({ key: 'graded', label: 'PSA 10 sells for', value: '$3,500' });
    const noTen = { ...mockCardGradingPlanGrade, outcomes: mockCardGradingPlanGrade.outcomes.filter((item) => item.grade !== '10') };
    expect(gradingMath(noTen, '10')).toBeNull();
  });

  it('titles the receipt "At least a 9" only when the verdict is to grade', () => {
    expect(mathTitle(mockCardGradingPlanGrade, '9')).toBe('At least a 9');
    expect(mathTitle(mockCardGradingPlanGrade, '8')).toBe('At least an 8');
    expect(mathTitle(mockCardGradingPlanSellRaw, '9')).toBe("If it's a 9");
  });
});
