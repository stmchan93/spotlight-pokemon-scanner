import {
  buildMockGradingCandidates,
  mockCardGradingPlanForCandidate,
  mockGradingCandidatesFixtures,
  type GradingCandidatesHeadline,
} from '@spotlight/api-client';
import {
  candidatesHeader,
  checkVerdict,
  checksLine,
  hasAnyAnswer,
  nextUnchecked,
  outOfChecks,
  splitAmount,
} from '@/features/grading/grading-candidates-format';

const money: GradingCandidatesHeadline = {
  kind: 'money', count: 5, totalUpToUsd: 6379, bestBetCount: 2, foundUsd: 0, bestBetsFound: 0, avoidedUsd: 0, leftToCheck: 5,
};

describe('candidatesHeader', () => {
  it('follows the approved copy', () => {
    expect(candidatesHeader(money)).toEqual({
      title: 'You could make up to $6,379 more by grading these cards',
      note: 'If they all get top grades.',
      strongNote: '2 are your best bets.',
    });
    expect(candidatesHeader({ ...money, bestBetCount: 0 }).strongNote).toBeNull();
    expect(candidatesHeader({ ...money, bestBetCount: 1 }).strongNote).toBe('1 is your best bet.');
    expect(candidatesHeader({ ...money, foundUsd: 68, bestBetsFound: 1, leftToCheck: 4 })).toEqual({
      title: '+$68 found so far', note: null, strongNote: '1 more best bet to find.',
    });
    expect(candidatesHeader({ ...money, leftToCheck: 4 })).toEqual({
      title: '4 cards left to check', note: null, strongNote: '2 of these are your best bets.',
    });
  });

  it('never says every card left is a best bet', () => {
    expect(candidatesHeader({ ...money, leftToCheck: 2 }).strongNote).toBeNull();
    expect(candidatesHeader({ ...money, foundUsd: 68, bestBetsFound: 1, leftToCheck: 1 })).toEqual({
      title: '+$68 found so far', note: '1 card left to check', strongNote: null,
    });
  });

  it('shows only a count for single, and a result for caught_up', () => {
    const single = { ...money, kind: 'single' as const, count: 1, leftToCheck: 1, totalUpToUsd: null, bestBetCount: null };
    expect(candidatesHeader(single)).toEqual({ title: '1 card could be worth grading', note: null, strongNote: null });
    expect(candidatesHeader({ ...money, kind: 'caught_up', leftToCheck: 0 }).title).toBe('All caught up');
    expect(candidatesHeader({ ...money, kind: 'caught_up', leftToCheck: 0, foundUsd: 144, bestBetsFound: 2 }))
      .toEqual({ title: '+$144 found so far', note: null, strongNote: null });
  });
});

describe('small helpers', () => {
  it('finds the dollar amount in a header', () => {
    expect(splitAmount('You could make up to $6,379 more')).toEqual({ before: 'You could make up to ', amount: '$6,379', after: ' more' });
    expect(splitAmount('+$68 found so far')).toEqual({ before: '', amount: '+$68', after: ' found so far' });
    expect(splitAmount('4 cards left to check').amount).toBe('');
  });

  it('counts free checks and avoided costs', () => {
    expect(checksLine({ used: 0, limit: 3 }, 0, false)).toBe('3 free checks left this month');
    expect(checksLine({ used: 2, limit: 3 }, 88, false)).toBe('1 free check left this month · $88 in grading costs avoided');
    expect(checksLine({ used: 5, limit: 3 }, null, false)).toBe('0 free checks left this month');
    expect(checksLine({ used: 5, limit: null }, null, false)).toBeNull();
    expect(outOfChecks({ used: 3, limit: 3 })).toBe(true);
    expect(outOfChecks({ used: 3, limit: null })).toBe(false);
  });

  it('picks the pinned card next, skipping the current one', () => {
    const data = buildMockGradingCandidates(mockGradingCandidatesFixtures.money.cards, new Map(), { used: 0, limit: 3 }, false);
    expect(hasAnyAnswer(data)).toBe(false);
    expect(nextUnchecked(data, { cardId: 'swsh7-215', variant: 'Holofoil' })?.name).toBe('Venusaur');
    expect(nextUnchecked(data, { cardId: 'base1-15', variant: 'unlimited holofoil' })?.name).toBe('Umbreon VMAX');
    expect(nextUnchecked(null, { cardId: 'x', variant: null })).toBeNull();
  });
});

describe('checkVerdict', () => {
  const [vaporeon, , , charmander] = mockGradingCandidatesFixtures.money.cards;
  const solid = mockCardGradingPlanForCandidate(vaporeon);
  const risky = mockCardGradingPlanForCandidate(charmander);

  it('uses the approved wording for every answer', () => {
    expect(checkVerdict(solid, { result: 'grade', netUsd: 68, avoidedUsd: null }))
      .toEqual({ headline: 'Worth grading', reason: 'It can still beat selling raw at a PSA 9.', tone: 'good' });
    expect(checkVerdict(risky, null))
      .toEqual({ headline: "Only if it's a 10", reason: 'A PSA 9 loses money. A PSA 10 makes about $264.', tone: 'caution' });
    expect(checkVerdict(risky, { result: 'only_at_top', netUsd: 264, avoidedUsd: null }).reason)
      .toBe('Only a PSA 10 pays, about $264. Check it under a bright light first.');
    expect(checkVerdict(risky, { result: 'keep_raw', netUsd: null, avoidedUsd: 88 }))
      .toEqual({ headline: 'Keep it raw', reason: 'You avoided $88 in grading costs.', tone: 'caution' });
    const thin = checkVerdict(risky, { result: 'could_be', netUsd: null, avoidedUsd: null });
    expect(thin.headline).toBe('Could be worth it');
    expect(thin.reason).not.toMatch(/\$/);
  });
});
