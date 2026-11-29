import type {
  CardGradingPlan,
  CollectionGradingPlan,
  CollectionGradingPlanRow,
  GradingSubmission,
} from './types';

/* Deterministic grading-agent fixtures (dev screens + tests). USD only. */

const cdn = 'https://images.pokemontcg.io';

// A chase card that pays at a 9 or better: grade it.
export const mockCardGradingPlanGrade: CardGradingPlan = {
  cardId: 'sv2-232',
  variant: 'Holofoil',
  rawPriceUsd: 1120,
  asOf: '2026-11-29',
  verdict: {
    action: 'grade',
    grader: 'PSA',
    tier: 'standard',
    headline: 'Grade it at PSA',
    reason:
      'A PSA 9 still clears the fee and the raw value you give up, and a 10 more than triples it. PSA 10s sold 6 times in 90 days, so the price is real.',
    breakEvenGrade: '9',
    source: 'ai',
    facts: ['PSA 10 sold 6× in 90 days', 'Raw $1,120', 'PSA Standard fee $59.99'],
  },
  outcomes: [
    { grade: '10', priceUsd: 3500, netUsd: 2300 },
    { grade: '9', priceUsd: 1500, netUsd: 310 },
    { grade: '8', priceUsd: 980, netUsd: -210 },
    { grade: '7', priceUsd: 760, netUsd: -430 },
  ],
  graders: [
    { grader: 'PSA', tier: 'standard', tierLabel: 'Standard', feeUsd: 59.99, waitText: '~90–100 business days', netAt10Usd: 2300, netAt9Usd: 310, best: true },
    { grader: 'CGC', tier: 'standard', tierLabel: 'Standard', feeUsd: 55, waitText: '~10 business days', netAt10Usd: 1480, netAt9Usd: 120, best: false },
    { grader: 'TAG', tier: 'priority', tierLabel: 'Priority', feeUsd: 79.95, waitText: '~30 business days', netAt10Usd: 900, netAt9Usd: -60, best: false },
  ],
  market: { trend90dPct: 6, salesByGrade90d: [{ grade: '10', count: 6 }, { grade: '9', count: 11 }, { grade: '8', count: 4 }], gapRatio10: 3.1 },
  checklist: [
    'Back corners (whitening shows first on this print)',
    'Holo scratches across the dragon’s wing',
    'Left–right centering against the yellow border',
  ],
  feesAsOf: '2026-11-21',
  owned: true,
};

// Only a 10 pays and a 9 loses: sell raw.
export const mockCardGradingPlanSellRaw: CardGradingPlan = {
  cardId: 'sm7-1',
  variant: null,
  rawPriceUsd: 48,
  asOf: '2026-11-29',
  verdict: {
    action: 'sell_raw',
    grader: 'CGC',
    tier: 'economy',
    headline: 'Sell it raw',
    reason:
      'Only a gem 10 beats the raw price after fees; a 9 sells for less than the card plus grading. Selling raw is the safer money.',
    breakEvenGrade: '10',
    source: 'ai',
    facts: ['CGC 10 sold 3× in 90 days', 'Raw $48', 'CGC Economy fee $20'],
  },
  outcomes: [
    { grade: '10', priceUsd: 120, netUsd: 42 },
    { grade: '9', priceUsd: 52, netUsd: -26 },
    { grade: '8', priceUsd: 38, netUsd: -40 },
  ],
  graders: [
    { grader: 'CGC', tier: 'economy', tierLabel: 'Economy', feeUsd: 20, waitText: '~90 business days', netAt10Usd: 42, netAt9Usd: -26, best: true },
    { grader: 'PSA', tier: 'standard', tierLabel: 'Standard', feeUsd: 59.99, waitText: '~90–100 business days', netAt10Usd: 18, netAt9Usd: -70, best: false },
  ],
  market: { trend90dPct: -2, salesByGrade90d: [{ grade: '10', count: 3 }, { grade: '9', count: 2 }], gapRatio10: 2.5 },
  checklist: ['Print lines across the art box', 'Edge wear on the bottom border'],
  feesAsOf: '2026-11-21',
  owned: true,
};

function row(partial: Partial<CollectionGradingPlanRow> & Pick<CollectionGradingPlanRow, 'cardId' | 'name' | 'action'>): CollectionGradingPlanRow {
  return {
    variant: null,
    setName: '',
    number: '',
    imageUrl: null,
    rawPriceUsd: null,
    grader: null,
    tier: null,
    breakEvenGrade: null,
    netAt10Usd: null,
    netAt9Usd: null,
    reason: '',
    ...partial,
  };
}

export const mockCollectionGradingPlan: CollectionGradingPlan = {
  asOf: '2026-11-29',
  checkedCount: 87,
  headline: 'Grade 4 cards → about +$640 after fees · ~4 weeks at CGC',
  groups: {
    grade: [
      row({ cardId: 'sv2-232', variant: 'Holofoil', name: 'Mega Dragonite', setName: 'Paldea Evolved', number: '232/193', imageUrl: `${cdn}/sv2/232.png`, rawPriceUsd: 1120, action: 'grade', grader: 'CGC', tier: 'standard', breakEvenGrade: '9', netAt10Usd: 1480, netAt9Usd: 120, reason: 'A 9 still pays; 10s sell 3× raw.' }),
      row({ cardId: 'swshp-SWSH176', name: 'Hoopa V', setName: 'Sword & Shield Promo', number: 'SWSH176', imageUrl: `${cdn}/swshp/SWSH176.png`, rawPriceUsd: 64, action: 'grade', grader: 'CGC', tier: 'standard', breakEvenGrade: '9', netAt10Usd: 210, netAt9Usd: 35, reason: 'Steady 9 and 10 sales; the gap covers the fee.' }),
      row({ cardId: 'xyp-111', variant: 'Holofoil', name: 'Celebi', setName: 'XY Black Star Promos', number: 'XY111', imageUrl: `${cdn}/xyp/XY111.png`, rawPriceUsd: 38, action: 'grade', grader: 'CGC', tier: 'standard', breakEvenGrade: '9', netAt10Usd: 160, netAt9Usd: 22, reason: 'Graded copies are scarce; a 9 clears costs.' }),
      row({ cardId: 'sv-p-47', name: 'Charmander', setName: 'Scarlet & Violet Promo', number: '038', imageUrl: `${cdn}/svp/47.png`, rawPriceUsd: 22, action: 'grade', grader: 'CGC', tier: 'standard', breakEvenGrade: '9', netAt10Usd: 95, netAt9Usd: 8, reason: 'Thin margin at a 9, strong at a 10.' }),
    ],
    sell_raw: [
      row({ cardId: 'sm7-1', name: 'Treecko', setName: 'Celestial Storm', number: '001/096', imageUrl: `${cdn}/sm7/1.png`, rawPriceUsd: 48, action: 'sell_raw', grader: 'CGC', tier: 'economy', breakEvenGrade: '10', netAt10Usd: 42, netAt9Usd: -26, reason: 'Only a 10 pays; a 9 loses $26.' }),
    ],
    hold: [
      row({ cardId: 'mcdonalds25-21', name: 'Oshawott', setName: "McDonald's Collection 2025", number: '21/25', imageUrl: `${cdn}/mcd25/21.png`, rawPriceUsd: 14, action: 'hold', grader: 'PSA', tier: 'standard', breakEvenGrade: '10', netAt10Usd: 12, netAt9Usd: -18, reason: 'PSA 10 prices are falling ~8% a month.' }),
    ],
    skip: [
      row({ cardId: 'mcdonalds25-16', name: 'Scorbunny', setName: "McDonald's Collection 2025", number: '16/25', imageUrl: `${cdn}/mcd25/16.png`, rawPriceUsd: 1.2, action: 'skip', reason: 'Fees are more than any grade sells for.' }),
      row({ cardId: 'mcdonalds25-4', name: 'Turtwig', setName: "McDonald's Collection 2025", number: '4/25', imageUrl: `${cdn}/mcd25/4.png`, rawPriceUsd: 0.8, action: 'skip', reason: 'Fees are more than any grade sells for.' }),
    ],
  },
  suggestedSubmission: {
    grader: 'CGC',
    tier: 'standard',
    cardIds: ['sv2-232', 'swshp-SWSH176', 'xyp-111', 'sv-p-47'],
    expectedProfitUsd: 640,
  },
};

export const mockGradingSubmissionDraft: GradingSubmission = {
  id: 'sub-draft-1',
  status: 'draft',
  grader: 'CGC',
  tier: 'standard',
  createdAt: '2026-11-29T18:00:00.000Z',
  sentAt: null,
  items: [
    { cardId: 'sv2-232', variant: 'Holofoil', name: 'Mega Dragonite', setName: 'Paldea Evolved', number: '232/193', imageUrl: `${cdn}/sv2/232.png`, rawPriceUsd: 1120, grader: 'CGC', tier: 'standard', feeUsd: 55, expectedNetUsd: 1480 },
    { cardId: 'swshp-SWSH176', variant: null, name: 'Hoopa V', setName: 'Sword & Shield Promo', number: 'SWSH176', imageUrl: `${cdn}/swshp/SWSH176.png`, rawPriceUsd: 64, grader: 'CGC', tier: 'standard', feeUsd: 55, expectedNetUsd: 210 },
    { cardId: 'xyp-111', variant: 'Holofoil', name: 'Celebi', setName: 'XY Black Star Promos', number: 'XY111', imageUrl: `${cdn}/xyp/XY111.png`, rawPriceUsd: 38, grader: 'PSA', tier: 'standard', feeUsd: 59.99, expectedNetUsd: 140 },
  ],
  totals: { feesUsd: 169.99, shippingUsd: 25, expectedProfitUsd: 1805.01 },
  warnings: [
    { kind: 'mixed_graders', message: 'This list mixes CGC and PSA. Each grader needs its own package and shipping.' },
    { kind: 'missing_graded_sales', message: 'Celebi has few PSA sales; its expected profit is a rough estimate.' },
  ],
};

export const mockGradingSubmissionSent: GradingSubmission = {
  id: 'sub-sent-1',
  status: 'sent',
  grader: 'PSA',
  tier: 'standard',
  createdAt: '2026-11-02T18:00:00.000Z',
  sentAt: '2026-11-04T18:00:00.000Z',
  items: [
    { cardId: 'mcdonalds25-21', variant: null, name: 'Oshawott', setName: "McDonald's Collection 2025", number: '21/25', imageUrl: `${cdn}/mcd25/21.png`, rawPriceUsd: 14, grader: 'PSA', tier: 'standard', feeUsd: 59.99, expectedNetUsd: 12 },
  ],
  totals: { feesUsd: 59.99, shippingUsd: 25, expectedProfitUsd: 12 },
  warnings: [],
};
