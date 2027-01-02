import { gradingCandidateKey } from './grading-candidates-wire';
import type {
  CardGradingPlan,
  GradingCandidate,
  GradingCandidates,
  GradingCandidatesHeadline,
  GradingCandidatesQuery,
  GradingCheckAnswer,
  GradingCheckSelfCondition,
  GradingChecks,
  GradingCollection,
  GradingCollectionCard,
  GradingSheet,
} from './types';

/*
  Deterministic "Cards to check" fixtures (dev screens + tests). USD only. A seed
  holds what only the server knows (band, nets, cost); buildMockGradingCandidates
  strips it, like the real route.
*/

export type MockGradingCandidateSeed = Omit<GradingCandidate, 'answer' | 'rawPriceUsd'> & {
  rawPriceUsd: number;
  band: 'gem' | 'needs_ten' | 'thin';
  net9Usd: number;
  net10Usd: number;
  costUsd: number;
};

export type MockGradingCandidatesFixture = {
  cards: readonly MockGradingCandidateSeed[];
  /** Cards already checked when the fixture loads, by gradingCandidateKey. */
  answered?: Readonly<Record<string, GradingCheckSelfCondition | null>>;
  /** Free checks already used this month. */
  checksUsed?: number;
  pending?: boolean;
  /** The "whole collection" answer, as a Pro sees it; a gated owner gets it without `plan`. */
  collection?: GradingCollection;
};

const image = (cardId: string) => `https://images.scrydex.com/pokemon/${cardId}/large`;

const vaporeon: MockGradingCandidateSeed = {
  cardId: 'base2-28', variant: 'Unlimited', name: 'Vaporeon', setName: 'Jungle', number: '28/64',
  imageUrl: image('base2-28'), rawPriceUsd: 21, quantity: 1,
  band: 'gem', net9Usd: 68, net10Usd: 380, costUsd: 46,
};
const umbreon: MockGradingCandidateSeed = {
  cardId: 'swsh7-215', variant: 'Holofoil', name: 'Umbreon VMAX', setName: 'Evolving Skies', number: '215/203',
  imageUrl: image('swsh7-215'), rawPriceUsd: 2051, quantity: 1,
  band: 'needs_ten', net9Usd: -900, net10Usd: 2600, costUsd: 392,
};
const venusaur: MockGradingCandidateSeed = {
  cardId: 'base1-15', variant: 'Unlimited Holofoil', name: 'Venusaur', setName: 'Base', number: '15/102',
  imageUrl: image('base1-15'), rawPriceUsd: 144, quantity: 1,
  band: 'gem', net9Usd: 76, net10Usd: 2990, costUsd: 359,
};
const charmander: MockGradingCandidateSeed = {
  cardId: 'sv3pt5-168', variant: 'Holofoil', name: 'Charmander', setName: '151', number: '168/165',
  imageUrl: image('sv3pt5-168'), rawPriceUsd: 84, quantity: 1,
  band: 'needs_ten', net9Usd: -60, net10Usd: 264, costUsd: 88,
};
const pikachu: MockGradingCandidateSeed = {
  cardId: 'sv3pt5-173', variant: 'Holofoil', name: 'Pikachu', setName: '151', number: '173/165',
  imageUrl: image('sv3pt5-173'), rawPriceUsd: 52, quantity: 1,
  band: 'needs_ten', net9Usd: -75, net10Usd: 145, costUsd: 88,
};
const sudowoodo: MockGradingCandidateSeed = {
  cardId: 'me4-43', variant: 'Holofoil', name: 'Sudowoodo', setName: 'Chaos Rising', number: '43/86',
  imageUrl: image('me4-43'), rawPriceUsd: 8, quantity: 1,
  band: 'thin', net9Usd: 20, net10Usd: 90, costUsd: 46,
};

const kecleon: MockGradingCandidateSeed = {
  cardId: 'me6-117', variant: 'Holofoil', name: 'Kecleon', setName: 'Delta Reign', number: '117/103',
  imageUrl: image('me6-117'), rawPriceUsd: 19, quantity: 1,
  band: 'gem', net9Usd: 33, net10Usd: 240, costUsd: 46,
};
const sprigatito: MockGradingCandidateSeed = {
  cardId: 'me6-105', variant: 'Holofoil', name: 'Sprigatito', setName: 'Delta Reign', number: '105/103',
  imageUrl: image('me6-105'), rawPriceUsd: 8, quantity: 1,
  band: 'gem', net9Usd: 41, net10Usd: 210, costUsd: 46,
};

function owned(seed: MockGradingCandidateSeed, nineUsd: number): GradingCollectionCard {
  const { cardId, variant, name, setName, number, imageUrl, rawPriceUsd, quantity } = seed;
  return { cardId, variant, name, setName, number, imageUrl, rawPriceUsd, nineUsd, quantity };
}

/** A card from the English "151" set: number, name, raw, PSA 9, copies. */
function from151(number: number, name: string, rawPriceUsd: number, nineUsd: number, quantity = 1): GradingCollectionCard {
  const cardId = `sv3pt5-${number}`;
  return {
    cardId, variant: 'Holofoil', name, setName: '151', number: `${number}/165`, imageUrl: image(cardId), rawPriceUsd, nineUsd, quantity,
  };
}

/** The approved mockup's numbers. 40 cards, $40 a card in PSA fees; every total adds up from the rows. */
const mockGradingCollection: GradingCollection = {
  cardCount: 40,
  leftOutCount: 3,
  worthCount: 4,
  tenOnlyCount: 11,
  notWorthCount: 25,
  sellAllUsd: 612,
  gradeAllUsd: 50,
  bestUsd: 849,
  plan: {
    worth: [owned(venusaur, 290), owned(vaporeon, 134), owned(kecleon, 98), owned(sprigatito, 95)],
    tenOnly: [
      owned(charmander, 112), owned(pikachu, 65),
      from151(170, 'Squirtle', 48, 61), from151(166, 'Bulbasaur', 45, 58), from151(175, 'Psyduck', 28, 44),
      from151(172, 'Caterpie', 20, 38), from151(151, 'Mew ex', 14, 37), from151(6, 'Charizard ex', 13, 36),
      from151(94, 'Gengar', 6, 32), from151(25, 'Pikachu', 5, 31, 2),
    ],
    notWorth: [
      from151(9, 'Blastoise ex', 9, 27, 2), from151(3, 'Venusaur ex', 8, 25, 2), from151(150, 'Mewtwo', 8, 24),
      from151(149, 'Dragonite', 7, 25, 2), from151(38, 'Ninetales ex', 5, 23, 2), from151(143, 'Snorlax', 4, 23, 2),
      from151(133, 'Eevee', 3, 22, 2), from151(131, 'Lapras', 3, 21, 2), from151(4, 'Charmander', 2, 19, 2),
      from151(26, 'Raichu', 2, 19, 2), from151(7, 'Squirtle', 1, 18, 2), from151(1, 'Bulbasaur', 1, 17, 2),
      from151(54, 'Psyduck', 1, 16, 2),
    ],
    todayUsd: 192,
    sellForUsd: 617,
    feesUsd: 160,
    shippingUsd: 28,
    keepUsd: 429,
  },
};

const five = [vaporeon, umbreon, venusaur, charmander, pikachu] as const;

export const mockGradingCandidatesFixtures = {
  money: { cards: five },
  single: { cards: [vaporeon] },
  /** Two cards, one with too few sales for a dollar value: still `single`. */
  single_thin: { cards: [vaporeon, sudowoodo] },
  scan_more: { cards: [] },
  caught_up: {
    cards: five,
    answered: {
      [gradingCandidateKey(vaporeon)]: null,
      [gradingCandidateKey(venusaur)]: null,
      [gradingCandidateKey(umbreon)]: 'perfect',
      [gradingCandidateKey(charmander)]: 'flaws',
      [gradingCandidateKey(pikachu)]: 'flaws',
    },
    checksUsed: 3,
  },
  /** First load: nothing worked out yet. Any other fixture can also set `pending`. */
  pending: { cards: [], pending: true },
  /** The "whole collection" answer. The three Sudowoodo have too few sales to be in it. */
  collection: {
    cards: [
      { ...venusaur, net9Usd: 78, costUsd: 68 }, { ...vaporeon, net9Usd: 67 }, kecleon, sprigatito,
      charmander, pikachu, { ...sudowoodo, quantity: 3 },
    ],
    collection: mockGradingCollection,
  },
} satisfies Record<string, MockGradingCandidatesFixture>;

export type MockGradingCandidatesFixtureName = keyof typeof mockGradingCandidatesFixtures;

/** The server's answer for one card; null = it needs `selfCondition` (a 400). */
export function mockGradingAnswer(
  seed: MockGradingCandidateSeed | undefined,
  selfCondition: GradingCheckSelfCondition | null,
): GradingCheckAnswer | null {
  if (!seed) {
    return { result: 'keep_raw', netUsd: null, avoidedUsd: null };
  }
  if (seed.band === 'thin') {
    return { result: 'could_be', netUsd: null, avoidedUsd: null };
  }
  if (seed.band === 'gem') {
    return { result: 'grade', netUsd: seed.net9Usd, avoidedUsd: null };
  }
  if (!selfCondition) {
    return null;
  }
  return selfCondition === 'perfect'
    ? { result: 'only_at_top', netUsd: seed.net10Usd, avoidedUsd: null }
    : { result: 'keep_raw', netUsd: null, avoidedUsd: seed.costUsd };
}

function byRawPrice(a: MockGradingCandidateSeed, b: MockGradingCandidateSeed): number {
  return b.rawPriceUsd - a.rawPriceUsd
    || a.cardId.localeCompare(b.cardId)
    || (a.variant ?? '').localeCompare(b.variant ?? '');
}

/** What GET /collection/grading-candidates returns for these cards and answers. */
export function buildMockGradingCandidates(
  seeds: readonly MockGradingCandidateSeed[],
  answers: ReadonlyMap<string, GradingCheckAnswer>,
  checks: GradingChecks,
  pending: boolean,
  query: GradingCandidatesQuery = {},
  collection: GradingCollection | null = null,
): GradingCandidates {
  const cards = [...seeds].sort(byRawPrice);
  const answerOf = (seed: MockGradingCandidateSeed) => answers.get(gradingCandidateKey(seed)) ?? null;
  const unchecked = cards.filter((seed) => !answerOf(seed));
  const priced = cards.filter((seed) => seed.band !== 'thin');
  const gems = cards.filter((seed) => seed.band === 'gem');
  const found = gems.filter(answerOf);
  const showTotals = priced.length >= 2;
  const kind: GradingCandidatesHeadline['kind'] = cards.length === 0
    ? 'scan_more'
    : unchecked.length === 0 ? 'caught_up' : showTotals ? 'money' : 'single';
  const openGems = unchecked.filter((seed) => seed.band === 'gem').sort((a, b) => b.net9Usd - a.net9Usd);
  const first = openGems[0] ?? [...unchecked].sort((a, b) => b.net10Usd - a.net10Usd)[0];
  const row = (seed: MockGradingCandidateSeed): GradingCandidate => {
    const answer = answerOf(seed);
    return {
      cardId: seed.cardId,
      variant: seed.variant,
      name: seed.name,
      setName: seed.setName,
      number: seed.number,
      imageUrl: seed.imageUrl,
      rawPriceUsd: seed.rawPriceUsd,
      quantity: seed.quantity,
      answer: answer ? { ...answer } : null,
    };
  };
  const offset = query.offset ?? 0;
  return {
    headline: {
      kind,
      count: cards.length,
      totalUpToUsd: showTotals
        ? Math.round(priced.reduce((sum, seed) => sum + Math.max(0, seed.net10Usd), 0))
        : null,
      bestBetCount: showTotals ? gems.length : null,
      foundUsd: kind === 'single' ? null : found.reduce((sum, seed) => sum + seed.net9Usd, 0),
      bestBetsFound: found.length,
      avoidedUsd: cards.reduce((sum, seed) => sum + (answerOf(seed)?.avoidedUsd ?? 0), 0),
      leftToCheck: unchecked.length,
    },
    tryFirst: first ? row(first) : null,
    candidates: cards.slice(offset, offset + (query.limit ?? 10)).map(row),
    total: cards.length,
    checks: { ...checks },
    pending,
    // First page only, like the server; which cards they are is for people without a limit.
    collection: collection && offset === 0 ? { ...collection, plan: checks.limit == null ? collection.plan : null } : null,
  };
}

/** A card plan whose numbers match the seed, so the mock's result screen agrees with its answer. */
export function mockCardGradingPlanForCandidate(seed: MockGradingCandidateSeed): CardGradingPlan {
  const { rawPriceUsd, costUsd, net9Usd, net10Usd } = seed;
  const grade = seed.band === 'gem';
  const shippingUsd = 10;
  return {
    cardId: seed.cardId,
    variant: seed.variant,
    rawPriceUsd,
    asOf: '2026-12-30',
    verdict: {
      action: grade ? 'grade' : 'sell_raw',
      grader: 'PSA',
      tier: 'value',
      headline: grade ? 'Grade it at PSA' : 'Sell it raw',
      reason: grade
        ? 'A PSA 9 or better beats selling it raw.'
        : seed.band === 'thin' ? 'Too few graded sales to be sure.' : 'Only a perfect 10 pays.',
      breakEvenGrade: grade ? '9' : '10',
      source: 'rules',
      facts: [],
      fallbackFromPsa: false,
    },
    outcomes: [
      { grade: '10', priceUsd: rawPriceUsd + costUsd + net10Usd, netUsd: net10Usd },
      { grade: '9', priceUsd: rawPriceUsd + costUsd + net9Usd, netUsd: net9Usd },
    ],
    graders: [{
      grader: 'PSA', tier: 'value', tierLabel: 'Value', feeUsd: costUsd - shippingUsd, shippingUsd,
      waitText: null, netAt10Usd: net10Usd, netAt9Usd: net9Usd, best: true,
    }],
    market: null,
    checklist: [],
    feesAsOf: null,
    owned: true,
    prefer: 'psa',
    alternative: null,
    sheet: mockGradingSheet(seed),
  };
}

/** PSA's real services and postage; lower grades slide down from the raw price. */
function mockGradingSheet(seed: MockGradingCandidateSeed): GradingSheet {
  const { rawPriceUsd, costUsd, net9Usd, net10Usd } = seed;
  const thin = seed.band === 'thin';
  const price: Record<string, number> = {
    10: rawPriceUsd + costUsd + net10Usd, 9: rawPriceUsd + costUsd + net9Usd,
    8: rawPriceUsd * 1.3, 7: rawPriceUsd * 1.1, 6: rawPriceUsd, 5: rawPriceUsd * 0.9, 3: rawPriceUsd * 0.8, 1: rawPriceUsd * 1.5,
  };
  return {
    grader: 'PSA',
    unsure: thin,
    grades: ['10', '9', '8', '7', '6', '5', '4', '3', '2', '1'].map((grade) => ({
      grade, priceUsd: price[grade] ?? null, fewSales: price[grade] != null && (thin || Number(grade) <= 3),
    })),
    services: [
      { id: 'value', name: 'Value', feeUsd: 39.99, valueCapUsd: 500, waitText: '~90–100 business days' },
      { id: 'standard', name: 'Standard', feeUsd: 59.99, valueCapUsd: 1000, waitText: '~70–80 business days' },
      { id: 'priority', name: 'Priority', feeUsd: 79.99, valueCapUsd: 1500, waitText: '~50–60 business days' },
      { id: 'express', name: 'Express', feeUsd: 199, valueCapUsd: 2500, waitText: '~20–30 business days' },
      { id: 'super_express', name: 'Super Express', feeUsd: 349, valueCapUsd: 5000, waitText: '~10–15 business days' },
    ],
    shipping: {
      inboundUsd: 8,
      returnFees: [
        { valueCapUsd: 2000, upTo4Usd: 19.99, upTo9Usd: 24.99, upTo19Usd: 29.99, extraCardUsd: 0.39 },
        { valueCapUsd: 12500, upTo4Usd: 34.99, upTo9Usd: 39.99, upTo19Usd: 44.99, extraCardUsd: 0.39 },
      ],
    },
  };
}
