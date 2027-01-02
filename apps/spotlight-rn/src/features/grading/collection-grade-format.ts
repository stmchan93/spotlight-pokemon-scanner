import {
  gradingCandidateKey,
  type GradingCandidate,
  type GradingChecks,
  type GradingCollection,
  type GradingCollectionCard,
} from '@spotlight/api-client';

/*
  Copy and numbers for the "whole collection" part of "Cards to check" (owner-approved
  mockup, 2027-01-01): sell everything, grade everything, or grade only the cards worth it.
*/

type Counts = Pick<GradingCollection, 'cardCount' | 'worthCount'>;

function count(value: number): string {
  return value.toLocaleString('en-US');
}

/** `knowsWhich` = the person sees which cards they are (Pro, or no limit applies). */
export function collectionHeadline({ cardCount, worthCount }: Counts, knowsWhich: boolean): { title: string; body: string; worth: boolean } {
  if (worthCount === 0) {
    return cardCount === 1
      ? { title: 'Your card is not worth grading', body: 'You keep the most by selling it as it is.', worth: false }
      : { title: `None of your ${count(cardCount)} cards are worth grading`, body: 'You keep the most by selling them as they are.', worth: false };
  }
  const one = worthCount === 1;
  const all = worthCount >= cardCount;
  const comesBack = one ? 'If it comes back PSA 9,' : 'If they come back PSA 9,';
  if (knowsWhich) {
    return {
      title: !all ? `Grade ${count(worthCount)} of your ${count(cardCount)} cards`
        : one ? 'Grade your card' : `Grade all ${count(worthCount)} of your cards`,
      body: `${comesBack} that leaves you with the most.`,
      worth: true,
    };
  }
  return {
    title: !all ? `${count(worthCount)} of your ${count(cardCount)} cards ${one ? 'is' : 'are'} worth grading`
      : one ? 'Your card is worth grading' : `All ${count(worthCount)} of your cards are worth grading`,
    body: all
      ? `${comesBack} grading ${one ? 'it' : 'them all'} leaves you with the most.`
      : `${comesBack} grading just ${one ? 'that one' : `those ${count(worthCount)}`} leaves you with the most.`,
    worth: true,
  };
}

export type CollectionBar = {
  id: 'sell' | 'grade_all' | 'best';
  label: string;
  amountUsd: number;
  /** The one to do: bold and green. */
  best: boolean;
  /** 0 to 1 of the largest amount; 0 when there is nothing left to keep. */
  share: number;
};

/** The chart. The third bar is left out when it would repeat one of the first two. */
export function collectionBars(collection: GradingCollection): CollectionBar[] {
  const { cardCount, worthCount, sellAllUsd, gradeAllUsd, bestUsd } = collection;
  const rest = cardCount - worthCount;
  const bars: Omit<CollectionBar, 'share'>[] = [
    { id: 'sell', label: cardCount === 1 ? 'Sell it today' : `Sell all ${count(cardCount)} today`, amountUsd: sellAllUsd, best: false },
    { id: 'grade_all', label: cardCount === 1 ? 'Grade it' : `Grade all ${count(cardCount)}`, amountUsd: gradeAllUsd, best: worthCount > 0 && rest <= 0 },
  ];
  if (worthCount > 0 && rest > 0) {
    bars.push({
      id: 'best', label: `Grade ${count(worthCount)}, sell the other ${rest === 1 ? 'one' : count(rest)}`, amountUsd: bestUsd, best: true,
    });
  }
  const largest = Math.max(0, ...bars.map((bar) => bar.amountUsd));
  return bars.map((bar) => ({ ...bar, share: bar.amountUsd > 0 ? bar.amountUsd / largest : 0 }));
}

export function leftOutLine(leftOutCount: number): string | null {
  if (leftOutCount <= 0) {
    return null;
  }
  return leftOutCount === 1
    ? "1 more card doesn't have enough sales to compare."
    : `${count(leftOutCount)} more cards don't have enough sales to compare.`;
}

export function seeWhichLabel(worthCount: number): string {
  return worthCount === 1 ? 'See which one' : `See which ${count(worthCount)}`;
}

/** Under the purple button. `or` = the button is there to be an alternative to. */
export function oneAtATimeLine(checks: GradingChecks, or: boolean): string | null {
  if (checks.limit == null) {
    return null;
  }
  const left = Math.max(0, checks.limit - checks.used);
  return left === 0
    ? 'No free checks left this month.'
    : `${or ? 'Or check' : 'Check'} one card at a time. ${count(left)} free this month.`;
}

/** A row's dollars: each copy is rounded first, so the column adds up to the server's totals. */
export function cardDollars(card: GradingCollectionCard): { todayUsd: number; nineUsd: number } {
  return { todayUsd: Math.round(card.rawPriceUsd) * card.quantity, nineUsd: Math.round(card.nineUsd) * card.quantity };
}

export function planTableTitle(worthCount: number): string {
  return worthCount === 1 ? 'Grade this one' : `Grade these ${count(worthCount)}`;
}

export function planSellLabel(worthCount: number): string {
  return worthCount === 1 ? 'It sells for' : `All ${count(worthCount)} sell for`;
}

/** "11 only pay off at PSA 10", split so the count can be bold. */
export function groupLabel(group: 'ten_only' | 'not_worth', total: number): { count: string; rest: string } {
  const one = total === 1;
  return {
    count: count(total),
    rest: group === 'ten_only' ? `only ${one ? 'pays' : 'pay'} off at PSA 10` : `${one ? 'is' : 'are'} not worth grading`,
  };
}

/** The server caps long lists; null when every copy is listed. */
export function cappedListLine(cards: readonly GradingCollectionCard[], total: number): string | null {
  const copies = cards.reduce((sum, card) => sum + card.quantity, 0);
  return cards.length > 0 && copies < total ? `Showing the ${count(cards.length)} most valuable.` : null;
}

/** What opening a check needs. Keeps the answer the person already has, so it opens free. */
export function candidateForCard(card: GradingCollectionCard, candidates: readonly GradingCandidate[]): GradingCandidate {
  const key = gradingCandidateKey(card);
  const { nineUsd: _nineUsd, ...rest } = card;
  return candidates.find((item) => gradingCandidateKey(item) === key) ?? { ...rest, answer: null };
}
