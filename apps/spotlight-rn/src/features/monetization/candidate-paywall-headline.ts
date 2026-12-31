import type { GradingCandidatesHeadline } from '@spotlight/api-client';

import { PAYWALL_HEADLINES } from '@/features/monetization/use-pro-entitlement';

/** The Pro row on the list of cards to check, or a check past the free ones. */
export type CandidatePaywallMoment = 'pro_row' | 'fourth_check';

function isCount(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * The paywall title for the grading list, from the person's own numbers. Falls back to
 * the source's default when a count is missing: the server leaves `bestBetCount` out
 * exactly when saying it would give a card's answer away.
 */
export function candidatePaywallHeadline(headline: GradingCandidatesHeadline, moment: CandidatePaywallMoment): string {
  const { bestBetCount, bestBetsFound, count } = headline;
  if (moment === 'pro_row') {
    if (!isCount(bestBetCount) || !isCount(count) || bestBetCount === 0 || count < 2 || bestBetCount > count) {
      return PAYWALL_HEADLINES.grading_candidates;
    }
    return bestBetCount === 1
      ? `1 of your ${count} cards is your best bet`
      : `${bestBetCount} of your ${count} cards are your best bets`;
  }
  // No best bets at all: "your best cards to grade" would promise an empty list.
  if (!isCount(bestBetCount) || !isCount(bestBetsFound) || bestBetCount === 0) {
    return PAYWALL_HEADLINES.grading_candidate_check;
  }
  const left = bestBetCount - bestBetsFound;
  return left > 0
    ? `You have ${left} more best ${left === 1 ? 'bet' : 'bets'} to find`
    : 'See your best cards to grade, in order';
}
