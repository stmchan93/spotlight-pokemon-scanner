import {
  mockCardGradingPlanAlternative,
  mockCardGradingPlanAlternativeBest,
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
  planCheckedLine,
  planHeadline,
} from '@/features/grading/grading-format';
import { barOutcomes, bestGraderReason, gradingMath, mathGrades, mathTitle } from '@/features/grading/components/grading-plan-card-view';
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
    expect(planHeadline(nothing)).toBe('Nothing worth grading right now');
    expect(planHeadline({ ...nothing, checkedCount: 0 })).toBe('No raw cards to check yet');
    expect(planHeadline({ ...nothing, checkedCount: 0, noGradingDataCount: 2 })).toBe('No graded prices for your cards yet');
  });

  it('counts every raw card, including ones with no graded prices', () => {
    expect(planCheckedLine({ ...mockCollectionGradingPlan, checkedCount: 1, noGradingDataCount: 1 }))
      .toBe('2 cards checked · 1 without graded prices yet');
    expect(planCheckedLine({ ...mockCollectionGradingPlan, checkedCount: 1, noGradingDataCount: 0 })).toBe('1 card checked');
    expect(planCheckedLine({ ...mockCollectionGradingPlan, checkedCount: 0, noGradingDataCount: 2 }))
      .toBe('2 cards checked · none have graded prices yet');
    expect(planCheckedLine({ ...mockCollectionGradingPlan, checkedCount: 0, noGradingDataCount: 0 })).toBeNull();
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
  const alternative = mockCardGradingPlanAlternative.alternative!;

  it('writes the alternative hint as a plain sentence, business days as rough weeks', () => {
    expect(alternativeHint(alternative)).toBe('CGC makes $180 more and comes back about 6 weeks sooner.');
    expect(alternativeHint({ ...alternative, kind: 'more' })).toBe('CGC makes $180 more.');
    expect(alternativeHint({ ...alternative, kind: 'faster', fasterBusinessDays: 22 }))
      .toBe('CGC comes back about 4 weeks sooner for the same money or more.');
    expect(alternativeHint({ ...alternative, kind: 'faster', fasterBusinessDays: null })).toBeNull();
    // Built from the numbers, not the server's terse line.
    expect(alternativeHint({ ...alternative, line: 'CGC: back ~11 weeks sooner' })).toBe('CGC makes $180 more and comes back about 6 weeks sooner.');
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

  it('titles the receipt "At least" while grading, "If it\'s" for Sell raw and the 10', () => {
    expect(mathTitle(mockCardGradingPlanGrade, '9', 'PSA')).toBe('At least a PSA 9');
    expect(mathTitle(mockCardGradingPlanGrade, '8', 'PSA')).toBe('At least a PSA 8');
    expect(mathTitle(mockCardGradingPlanGrade, '10', 'PSA')).toBe("If it's a PSA 10");
    expect(mathTitle(mockCardGradingPlanSellRaw, '9', 'CGC')).toBe("If it's a CGC 9");
    // No grader name: the bare grade takes "an 8".
    expect(mathTitle(mockCardGradingPlanGrade, '8', null)).toBe('At least an 8');
  });

  it('bars run from 10 down to the first loss, skipping unpriced grades', () => {
    const at = (pairs: [string, number][]) => pairs.map(([grade, netUsd]) => ({ grade, priceUsd: 1, netUsd }));
    const grades = (pairs: [string, number][]) => barOutcomes(at(pairs)).map((item) => item.grade);
    expect(grades([['10', 50], ['9', 10], ['8', -5], ['7', -20], ['6', 3]])).toEqual(['10', '9', '8']);
    // Even the 10 loses: the 10 alone.
    expect(grades([['10', -5], ['9', -20]])).toEqual(['10']);
    // A gap (no 9 price) isn't a stop.
    expect(grades([['10', 50], ['8', 10], ['7', -1], ['6', -9]])).toEqual(['10', '8', '7']);
    // Nothing loses: every priced grade.
    expect(grades([['10', 50], ['9', 10]])).toEqual(['10', '9']);
  });

  it('offers the bars\' grades for the star grader, only 10 and 9 for the others', () => {
    expect(mathGrades(mockCardGradingPlanGrade, 'PSA')).toEqual(['10', '9', '8']);
    expect(mathGrades(mockCardGradingPlanGrade, 'CGC')).toEqual(['10', '9']);
    const noTen = {
      ...mockCardGradingPlanGrade,
      graders: mockCardGradingPlanGrade.graders.map((item) => ({ ...item, netAt10Usd: item.grader === 'TAG' ? null : item.netAt10Usd })),
    };
    expect(mathGrades(noTen, 'TAG')).toEqual(['9']);
    // Low grades come from the star grader's own outcomes.
    expect(gradingMath(mockCardGradingPlanGrade, '6')).toMatchObject({ grade: '6', netUsd: -570 });
    expect(gradingMath(mockCardGradingPlanGrade, '6', 'CGC')).toBeNull();
  });
});

describe('compare graders', () => {
  it('backs another grader\'s price out of its net when shipping is known, else leaves it out', () => {
    const cgc = gradingMath(mockCardGradingPlanAlternative, undefined, 'CGC');
    expect(cgc).toMatchObject({ grader: 'CGC', grade: '9', netUsd: 490 });
    const shipping = mockCardGradingPlanAlternative.graders.find((item) => item.grader === 'CGC')?.shippingUsd ?? 0;
    expect(cgc?.lines[0]).toEqual({ key: 'graded', label: 'CGC 9 sells for', value: `$${(490 + 55 + shipping + 420).toLocaleString('en-US')}` });
    expect(gradingMath(mockCardGradingPlanAlternative, '10', 'CGC')?.netUsd).toBe(1240);

    const noShipping = {
      ...mockCardGradingPlanAlternative,
      graders: mockCardGradingPlanAlternative.graders.map((item) => ({ ...item, shippingUsd: null })),
    };
    expect(gradingMath(noShipping, undefined, 'CGC')?.lines.map((line) => line.key)).toEqual(['raw', 'fee']);
  });

  it('explains the star per mode, from the server rule', () => {
    expect(bestGraderReason(mockCardGradingPlanAlternative)).toBeNull();
    expect(bestGraderReason(mockCardGradingPlanAlternativeBest)).toBe('Best for this card: CGC makes the most at a 9 after fees.');
    expect(bestGraderReason(mockCardGradingPlanSellRaw)).toBe('Best for this card (no PSA prices): CGC makes the most at a 9 after fees.');
    // Best mode, the starred grader nets a bit less but sells more: the liquidity tie-break.
    const tieBreak = {
      ...mockCardGradingPlanAlternativeBest,
      graders: mockCardGradingPlanAlternativeBest.graders.map((item) => (item.grader === 'CGC'
        ? { ...item, best: false, sales90d: 6 }
        : { ...item, best: true, netAt9Usd: 450, sales90d: 14 })),
    };
    expect(bestGraderReason(tieBreak))
      .toBe('Best for this card: PSA is within 10% of the top profit at a 9 and sells more often (14 graded sales in 90 days).');
  });
});
