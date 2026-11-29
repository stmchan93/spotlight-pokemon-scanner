import type {
  CardGradingPlan,
  CollectionGradingPlan,
  CollectionGradingPlanRow,
  GradingSubmission,
} from './types';

/* Deterministic grading-agent fixtures (dev screens + tests). USD only. */

const cdn = 'https://images.pokemontcg.io';

// A chase card that pays at a 9 or better at PSA: grade it. No better grader.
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
      'A PSA 9 or better beats selling it raw.',
    breakEvenGrade: '9',
    source: 'ai',
    facts: ['PSA 10 sold 6× in 90 days', 'Raw $1,120', 'PSA Standard fee $59.99'],
    fallbackFromPsa: false,
  },
  outcomes: [
    { grade: '10', priceUsd: 3500, netUsd: 2300 },
    { grade: '9', priceUsd: 1500, netUsd: 310 },
    { grade: '8', priceUsd: 980, netUsd: -210 },
    { grade: '7', priceUsd: 760, netUsd: -430 },
  ],
  graders: [
    { grader: 'PSA', tier: 'standard', tierLabel: 'Standard', feeUsd: 59.99, waitText: '~90–100 business days', netAt10Usd: 2300, netAt9Usd: 310, best: true, sales90d: 17, waitBusinessDays: 100 },
    { grader: 'CGC', tier: 'standard', tierLabel: 'Standard', feeUsd: 55, waitText: '~10 business days', netAt10Usd: 1480, netAt9Usd: 120, best: false, sales90d: 5, waitBusinessDays: 10 },
    { grader: 'TAG', tier: 'priority', tierLabel: 'Priority', feeUsd: 79.95, waitText: '~30 business days', netAt10Usd: 900, netAt9Usd: -60, best: false, sales90d: 1, waitBusinessDays: 30 },
  ],
  market: { trend90dPct: 6, salesByGrade90d: [{ grade: '10', count: 6 }, { grade: '9', count: 11 }, { grade: '8', count: 4 }], gapRatio10: 3.1, grader: 'PSA' },
  checklist: [
    'Back corners (whitening shows first on this print)',
    'Holo scratches across the dragon’s wing',
    'Left–right centering against the yellow border',
  ],
  feesAsOf: '2026-11-21',
  owned: true,
  prefer: 'psa',
  alternative: null,
};

// No PSA prices: the server falls back to CGC and says so. Only a 10 pays: sell raw.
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
      'Only a perfect 10 pays. Selling raw is the safer call.',
    breakEvenGrade: '10',
    source: 'ai',
    facts: ['No PSA prices for this card yet, so this uses CGC', 'CGC 10 sold 3× in 90 days', 'Raw $48', 'CGC Economy fee $20'],
    fallbackFromPsa: true,
  },
  outcomes: [
    { grade: '10', priceUsd: 120, netUsd: 42 },
    { grade: '9', priceUsd: 52, netUsd: -26 },
    { grade: '8', priceUsd: 38, netUsd: -40 },
  ],
  graders: [
    { grader: 'CGC', tier: 'economy', tierLabel: 'Economy', feeUsd: 20, waitText: '~90 business days', netAt10Usd: 42, netAt9Usd: -26, best: true, sales90d: 5, waitBusinessDays: 90 },
  ],
  market: { trend90dPct: -2, salesByGrade90d: [{ grade: '10', count: 3 }, { grade: '9', count: 2 }], gapRatio10: 2.5, grader: 'CGC' },
  checklist: ['Print lines across the art box', 'Edge wear on the bottom border'],
  feesAsOf: '2026-11-21',
  owned: true,
  prefer: 'psa',
  alternative: null,
};

/*
  PSA verdict where CGC clearly beats it: +$180 at a 9 (≥25% and ≥$20) and
  30 business days sooner, so the server sends `alternative` (the hint line).
*/
export const mockCardGradingPlanAlternative: CardGradingPlan = {
  cardId: 'swsh7-215',
  variant: 'Holofoil',
  rawPriceUsd: 420,
  asOf: '2026-11-29',
  verdict: {
    action: 'grade',
    grader: 'PSA',
    tier: 'standard',
    headline: 'Grade it at PSA',
    reason: 'A PSA 9 clears the fee and the raw value you give up.',
    breakEvenGrade: '9',
    source: 'ai',
    facts: ['PSA 9 sold 9× in 90 days', 'Raw $420', 'PSA Standard fee $59.99'],
    fallbackFromPsa: false,
  },
  outcomes: [
    { grade: '10', priceUsd: 1800, netUsd: 1295 },
    { grade: '9', priceUsd: 815, netUsd: 310 },
    { grade: '8', priceUsd: 480, netUsd: -25 },
    { grade: '7', priceUsd: 400, netUsd: -105 },
  ],
  graders: [
    { grader: 'PSA', tier: 'standard', tierLabel: 'Standard', feeUsd: 59.99, waitText: '~90–100 business days', netAt10Usd: 1295, netAt9Usd: 310, best: true, sales90d: 14, waitBusinessDays: 100 },
    { grader: 'CGC', tier: 'standard', tierLabel: 'Standard', feeUsd: 55, waitText: '~50–70 business days', netAt10Usd: 1240, netAt9Usd: 490, best: false, sales90d: 6, waitBusinessDays: 70 },
  ],
  market: { trend90dPct: 3, salesByGrade90d: [{ grade: '10', count: 4 }, { grade: '9', count: 9 }], gapRatio10: 4.3, grader: 'PSA' },
  checklist: ['Surface scratches across the moon', 'Top-edge silvering', 'Centering against the left border'],
  feesAsOf: '2026-11-21',
  owned: true,
  prefer: 'psa',
  alternative: {
    grader: 'CGC',
    tier: 'standard',
    tierLabel: 'Standard',
    waitText: '~50–70 business days',
    netUsd: 490,
    extraNetUsd: 180,
    fasterBusinessDays: 30,
    kind: 'both',
    line: 'CGC: +$180 more, back ~6 weeks sooner',
  },
};

// The same card in best-value mode: CGC wins, no hint.
export const mockCardGradingPlanAlternativeBest: CardGradingPlan = {
  ...mockCardGradingPlanAlternative,
  verdict: {
    ...mockCardGradingPlanAlternative.verdict,
    grader: 'CGC',
    headline: 'Grade it at CGC',
    reason: 'A CGC 9 nets more than PSA here, and it comes back sooner.',
    facts: ['CGC 9 nets $180 more than PSA', 'CGC 9 sold 4× in 90 days', 'Raw $420', 'CGC Standard fee $55'],
  },
  outcomes: [
    { grade: '10', priceUsd: 1735, netUsd: 1240 },
    { grade: '9', priceUsd: 985, netUsd: 490 },
    { grade: '8', priceUsd: 470, netUsd: -25 },
  ],
  graders: mockCardGradingPlanAlternative.graders.map((item) => ({ ...item, best: item.grader === 'CGC' })),
  market: { trend90dPct: 1, salesByGrade90d: [{ grade: '10', count: 2 }, { grade: '9', count: 4 }], gapRatio10: 4.1, grader: 'CGC' },
  prefer: 'best',
  alternative: null,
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
    alternativeLine: null,
    ...partial,
  };
}

const UMBREON_ALTERNATIVE_LINE = 'CGC: +$180 more, back ~6 weeks sooner';

/*
  PSA mode. Row nets are at the hoped grade (9) before shipping. Headline +
  summary = all 5 GRADE rows: 120 + 310 + 35 + 22 − 4 − $25 PSA shipping = $458.
  Start with = the PSA Standard package (Dragonite needs Super Express, Charmander
  is only roughly even): 310 + 35 + 22 − 25 = $342.
*/
export const mockCollectionGradingPlan: CollectionGradingPlan = {
  asOf: '2026-11-29',
  checkedCount: 87,
  headline: '5 cards worth grading at PSA · about +$458',
  prefer: 'psa',
  groups: {
    grade: [
      row({ cardId: 'sv2-232', variant: 'Holofoil', name: 'Mega Dragonite', setName: 'Paldea Evolved', number: '232/193', imageUrl: `${cdn}/sv2/232.png`, rawPriceUsd: 1120, action: 'grade', grader: 'PSA', tier: 'super_express', breakEvenGrade: '9', netAt10Usd: 2010, netAt9Usd: 120, reason: 'A 9 still pays; 10s sell 3× raw.' }),
      row({ cardId: 'swsh7-215', variant: 'Holofoil', name: 'Umbreon VMAX', setName: 'Evolving Skies', number: '215/203', imageUrl: `${cdn}/swsh7/215.png`, rawPriceUsd: 420, action: 'grade', grader: 'PSA', tier: 'standard', breakEvenGrade: '9', netAt10Usd: 1295, netAt9Usd: 310, reason: 'PSA 9s sell steadily above raw.', alternativeLine: UMBREON_ALTERNATIVE_LINE }),
      row({ cardId: 'swshp-SWSH176', name: 'Hoopa V', setName: 'Sword & Shield Promo', number: 'SWSH176', imageUrl: `${cdn}/swshp/SWSH176.png`, rawPriceUsd: 64, action: 'grade', grader: 'PSA', tier: 'standard', breakEvenGrade: '9', netAt10Usd: 210, netAt9Usd: 35, reason: 'Steady 9 and 10 sales; the gap covers the fee.' }),
      row({ cardId: 'xyp-111', variant: 'Holofoil', name: 'Celebi', setName: 'XY Black Star Promos', number: 'XY111', imageUrl: `${cdn}/xyp/XY111.png`, rawPriceUsd: 38, action: 'grade', grader: 'PSA', tier: 'standard', breakEvenGrade: '9', netAt10Usd: 160, netAt9Usd: 22, reason: 'Graded copies are scarce; a 9 clears costs.' }),
      row({ cardId: 'sv-p-47', name: 'Charmander', setName: 'Scarlet & Violet Promo', number: '038', imageUrl: `${cdn}/svp/47.png`, rawPriceUsd: 22, action: 'grade', grader: 'PSA', tier: 'standard', breakEvenGrade: '9', netAt10Usd: 95, netAt9Usd: -4, reason: 'About even at a 9, strong at a 10.' }),
    ],
    sell_raw: [
      row({ cardId: 'sm7-1', name: 'Treecko', setName: 'Celestial Storm', number: '001/096', imageUrl: `${cdn}/sm7/1.png`, rawPriceUsd: 48, action: 'sell_raw', grader: 'CGC', tier: 'economy', breakEvenGrade: '10', netAt10Usd: 42, netAt9Usd: -26, reason: 'No PSA sales; at CGC only a 10 pays.' }),
    ],
    hold: [
      row({ cardId: 'mcdonalds25-21', name: 'Oshawott', setName: "McDonald's Collection 2025", number: '21/25', imageUrl: `${cdn}/mcd25/21.png`, rawPriceUsd: 14, action: 'hold', grader: 'PSA', tier: 'standard', breakEvenGrade: '10', netAt10Usd: 12, netAt9Usd: -18, reason: 'PSA 10 prices are falling ~8% a month.' }),
    ],
    skip: [
      row({ cardId: 'mcdonalds25-16', name: 'Scorbunny', setName: "McDonald's Collection 2025", number: '16/25', imageUrl: `${cdn}/mcd25/16.png`, rawPriceUsd: 1.2, action: 'skip', reason: 'Fees are more than any grade sells for.' }),
      row({ cardId: 'mcdonalds25-4', name: 'Turtwig', setName: "McDonald's Collection 2025", number: '4/25', imageUrl: `${cdn}/mcd25/4.png`, rawPriceUsd: 0.8, action: 'skip', reason: 'Fees are more than any grade sells for.' }),
    ],
  },
  summary: { gradeCount: 5, sellRawCount: 1, holdCount: 1, skipCount: 2, expectedProfitUsd: 458, grader: 'PSA' },
  suggestedSubmission: {
    grader: 'PSA',
    tier: 'standard',
    cardIds: ['swsh7-215', 'swshp-SWSH176', 'xyp-111'],
    expectedProfitUsd: 342,
    tierLabel: 'Standard',
    waitText: '~90–100 business days',
    hopedGrade: '9',
  },
};

/*
  Best-value mode: Umbreon moves to CGC (+$180). 120 + 490 + 35 + 22 − 4 −
  ($25 PSA + $20 CGC shipping) = $618. Start with the best single package:
  Umbreon at CGC Standard, 490 − 20 = $470.
*/
export const mockCollectionGradingPlanBestValue: CollectionGradingPlan = {
  ...mockCollectionGradingPlan,
  headline: '5 cards worth grading · about +$618',
  prefer: 'best',
  groups: {
    ...mockCollectionGradingPlan.groups,
    grade: mockCollectionGradingPlan.groups.grade.map((item) => (item.cardId === 'swsh7-215'
      ? { ...item, grader: 'CGC', tier: 'standard', netAt10Usd: 1240, netAt9Usd: 490, reason: 'A CGC 9 nets the most and comes back sooner.', alternativeLine: null }
      : { ...item, alternativeLine: null })),
  },
  summary: { gradeCount: 5, sellRawCount: 1, holdCount: 1, skipCount: 2, expectedProfitUsd: 618, grader: null },
  suggestedSubmission: {
    grader: 'CGC',
    tier: 'standard',
    cardIds: ['swsh7-215'],
    expectedProfitUsd: 470,
    tierLabel: 'Standard',
    waitText: '~50–70 business days',
    hopedGrade: '9',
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
    { cardId: 'sv2-232', variant: 'Holofoil', name: 'Mega Dragonite', setName: 'Paldea Evolved', number: '232/193', imageUrl: `${cdn}/sv2/232.png`, rawPriceUsd: 1120, grader: 'CGC', tier: 'standard', feeUsd: 55, expectedNetUsd: 120 },
    { cardId: 'swshp-SWSH176', variant: null, name: 'Hoopa V', setName: 'Sword & Shield Promo', number: 'SWSH176', imageUrl: `${cdn}/swshp/SWSH176.png`, rawPriceUsd: 64, grader: 'CGC', tier: 'standard', feeUsd: 55, expectedNetUsd: 35 },
    { cardId: 'xyp-111', variant: 'Holofoil', name: 'Celebi', setName: 'XY Black Star Promos', number: 'XY111', imageUrl: `${cdn}/xyp/XY111.png`, rawPriceUsd: 38, grader: 'PSA', tier: 'standard', feeUsd: 59.99, expectedNetUsd: 22 },
  ],
  totals: { feesUsd: 169.99, shippingUsd: 25, expectedProfitUsd: 152 },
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
