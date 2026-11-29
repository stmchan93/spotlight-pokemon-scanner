import {
  mockCollectionGradingPlan,
  mockGradingSubmissionDraft,
  mockGradingSubmissionSent,
} from '../../../../../packages/api-client/src/spotlight/grading-plan-mock-data';
import type { GradingSubmission } from '../../../../../packages/api-client/src/spotlight/types';
import {
  activeSubmission,
  askWhyPrompt,
  planHeadline,
  sentBadgeFor,
  submissionCopyText,
  submissionPillLabel,
  submissionTotals,
  submissionWarnings,
  tierLabel,
} from '@/features/grading/grading-format';
import { progressLine, rowNetLine } from '@/features/grading/screens/grading-plan-screen';

jest.mock('@/lib/observability/posthog', () => ({ capturePostHogEvent: jest.fn() }));

const bare: GradingSubmission = {
  ...mockGradingSubmissionDraft,
  totals: { feesUsd: null, shippingUsd: null, expectedProfitUsd: null },
  warnings: [],
};

describe('submission totals and warnings', () => {
  it('prefers server totals', () => {
    expect(submissionTotals(mockGradingSubmissionDraft)).toEqual({
      count: 3, hopedGrade: '9', feesUsd: 169.99, shippingUsd: 25, expectedProfitUsd: 1805.01,
    });
  });

  it('sums items when the server sent no totals', () => {
    const totals = submissionTotals(bare);
    expect(totals.feesUsd).toBeCloseTo(169.99);
    expect(totals.shippingUsd).toBe(0);
    expect(totals.expectedProfitUsd).toBe(1830);
  });

  it('adds a mixed-graders warning only when the server did not', () => {
    expect(submissionWarnings(bare).map((warning) => warning.kind)).toEqual(['mixed_graders']);
    expect(submissionWarnings(mockGradingSubmissionDraft).filter((warning) => warning.kind === 'mixed_graders')).toHaveLength(1);
    expect(submissionWarnings(mockGradingSubmissionSent)).toEqual([]);
  });
});

describe('submission pill and sent badge', () => {
  it('shows the draft count, else the newest sent one, else nothing', () => {
    expect(submissionPillLabel([mockGradingSubmissionSent, mockGradingSubmissionDraft])).toBe('Submission · 3');
    expect(submissionPillLabel([mockGradingSubmissionSent])).toBe('Submission · 1');
    expect(submissionPillLabel([])).toBeNull();
    expect(activeSubmission([{ ...mockGradingSubmissionDraft, items: [] }])).toBeNull();
  });

  it('badges only cards in a sent submission', () => {
    const list = [mockGradingSubmissionDraft, mockGradingSubmissionSent];
    expect(sentBadgeFor(list, 'mcdonalds25-21', null)).toBe('At PSA · sent Nov 4');
    expect(sentBadgeFor(list, 'sv2-232', 'Holofoil')).toBeNull();
  });
});

describe('copy list and labels', () => {
  it('writes one line per card: name · set · number · grader tier', () => {
    expect(submissionCopyText(mockGradingSubmissionDraft).split('\n')).toEqual([
      'Mega Dragonite · Paldea Evolved · #232/193 · CGC Standard',
      'Hoopa V · Sword & Shield Promo · #SWSH176 · CGC Standard',
      'Celebi · XY Black Star Promos · #XY111 · PSA Standard',
    ]);
  });

  it('labels known and unknown tiers', () => {
    expect(tierLabel('SGC', 'standard_1500')).toBe('Standard');
    expect(tierLabel('PSA', 'value_bulk')).toBe('Value bulk');
  });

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
    expect(rowNetLine(mockCollectionGradingPlan.groups.sell_raw[0])).toEqual({ text: '+$42 at a 10', positive: true });
  });

  it('caps the progress count at 150', () => {
    expect(progressLine(87)).toBe('Checking 87 cards · 5 graders…');
    expect(progressLine(400)).toBe('Checking 150 cards · 5 graders…');
    expect(progressLine(null)).toBe('Checking your cards · 5 graders…');
  });
});
