import type { GradingCandidate, GradingCollection, GradingCollectionCard } from '@spotlight/api-client';

import {
  candidateForCard,
  cappedListLine,
  cardDollars,
  collectionBars,
  collectionHeadline,
  groupLabel,
  leftOutLine,
  oneAtATimeLine,
  planSellLabel,
  planTableTitle,
  seeWhichLabel,
} from '@/features/grading/collection-grade-format';

const base: GradingCollection = {
  cardCount: 40, leftOutCount: 0, worthCount: 4, tenOnlyCount: 11, notWorthCount: 25,
  sellAllUsd: 612, gradeAllUsd: 50, bestUsd: 849, plan: null,
};
const card: GradingCollectionCard = {
  cardId: 'a', variant: 'Holofoil', name: 'A', setName: 'Set', number: '1', imageUrl: null, rawPriceUsd: 7.6, nineUsd: 95, quantity: 3,
};

describe('collectionHeadline', () => {
  it.each([
    [4, 40, false, '4 of your 40 cards are worth grading', 'If they come back PSA 9, grading just those 4 leaves you with the most.'],
    [1, 40, false, '1 of your 40 cards is worth grading', 'If it comes back PSA 9, grading just that one leaves you with the most.'],
    [4, 40, true, 'Grade 4 of your 40 cards', 'If they come back PSA 9, that leaves you with the most.'],
    [1, 40, true, 'Grade 1 of your 40 cards', 'If it comes back PSA 9, that leaves you with the most.'],
    [3, 3, false, 'All 3 of your cards are worth grading', 'If they come back PSA 9, grading them all leaves you with the most.'],
    [3, 3, true, 'Grade all 3 of your cards', 'If they come back PSA 9, that leaves you with the most.'],
    [1, 1, false, 'Your card is worth grading', 'If it comes back PSA 9, grading it leaves you with the most.'],
    [1, 1, true, 'Grade your card', 'If it comes back PSA 9, that leaves you with the most.'],
    [0, 40, true, 'None of your 40 cards are worth grading', 'You keep the most by selling them as they are.'],
    [0, 1, false, 'Your card is not worth grading', 'You keep the most by selling it as it is.'],
  ])('%s of %s, knows which: %s', (worthCount, cardCount, knowsWhich, title, body) => {
    expect(collectionHeadline({ worthCount, cardCount }, knowsWhich)).toEqual({ title, body, worth: worthCount > 0 });
  });
});

describe('collectionBars', () => {
  const labels = (over: Partial<GradingCollection>) => collectionBars({ ...base, ...over }).map((bar) => bar.label);

  it('names the three choices, sized against the largest', () => {
    const bars = collectionBars(base);
    expect(bars.map((bar) => [bar.label, bar.best])).toEqual([
      ['Sell all 40 today', false], ['Grade all 40', false], ['Grade 4, sell the other 36', true],
    ]);
    expect(bars.map((bar) => bar.share)).toEqual([612 / 849, 50 / 849, 1]);
  });

  it('a loss has no width, and nothing divides by zero', () => {
    expect(collectionBars({ ...base, gradeAllUsd: -300 })[1]).toMatchObject({ amountUsd: -300, share: 0 });
    expect(collectionBars({ ...base, sellAllUsd: 0, gradeAllUsd: -5, bestUsd: 0 }).map((bar) => bar.share)).toEqual([0, 0, 0]);
  });

  it('drops the third bar when it says nothing new', () => {
    expect(labels({ worthCount: 0 })).toEqual(['Sell all 40 today', 'Grade all 40']);
    expect(collectionBars({ ...base, worthCount: 40 }).map((bar) => bar.best)).toEqual([false, true]);
    expect(labels({ cardCount: 1, worthCount: 1 })).toEqual(['Sell it today', 'Grade it']);
    expect(labels({ worthCount: 39 })[2]).toBe('Grade 39, sell the other one');
  });
});

it('small lines: singular, plural and nothing', () => {
  expect([0, 1, 12].map(leftOutLine)).toEqual([
    null, "1 more card doesn't have enough sales to compare.", "12 more cards don't have enough sales to compare.",
  ]);
  expect([1, 4].map(seeWhichLabel)).toEqual(['See which one', 'See which 4']);
  expect([1, 4].map(planTableTitle)).toEqual(['Grade this one', 'Grade these 4']);
  expect([1, 4].map(planSellLabel)).toEqual(['It sells for', 'All 4 sell for']);
  expect(groupLabel('ten_only', 11)).toEqual({ count: '11', rest: 'only pay off at PSA 10' });
  expect(groupLabel('ten_only', 1)).toEqual({ count: '1', rest: 'only pays off at PSA 10' });
  expect(groupLabel('not_worth', 1200)).toEqual({ count: '1,200', rest: 'are not worth grading' });
  expect(groupLabel('not_worth', 1)).toEqual({ count: '1', rest: 'is not worth grading' });
  expect(oneAtATimeLine({ used: 0, limit: 3 }, true)).toBe('Or check one card at a time. 3 free this month.');
  expect(oneAtATimeLine({ used: 1, limit: 3 }, false)).toBe('Check one card at a time. 2 free this month.');
  expect(oneAtATimeLine({ used: 5, limit: 3 }, true)).toBe('No free checks left this month.');
  expect(oneAtATimeLine({ used: 0, limit: null }, true)).toBeNull();
});

it('a row rounds each copy before adding them up', () => {
  expect(cardDollars(card)).toEqual({ todayUsd: 24, nineUsd: 285 });
});

it('says a list is cut short only when copies are missing', () => {
  expect(cappedListLine([card], 3)).toBeNull();
  expect(cappedListLine([card, { ...card, cardId: 'b' }], 9)).toBe('Showing the 2 most valuable.');
  expect(cappedListLine([], 9)).toBeNull();
});

it('opens a card with the answer it already has', () => {
  const known: GradingCandidate = {
    cardId: 'a', variant: 'holofoil', name: 'A', setName: 'Set', number: '1', imageUrl: null, rawPriceUsd: 7.6, quantity: 3,
    answer: { result: 'grade', netUsd: 20, avoidedUsd: null },
  };
  expect(candidateForCard(card, [known])).toBe(known);
  const { nineUsd: _nineUsd, ...rest } = card;
  expect(candidateForCard(card, [])).toEqual({ ...rest, answer: null });
});
