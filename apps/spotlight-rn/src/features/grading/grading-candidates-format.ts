import {
  gradingCandidateKey,
  type CardGradingPlan,
  type GradingCandidate,
  type GradingCandidateRef,
  type GradingCandidates,
  type GradingCandidatesHeadline,
  type GradingCheckAnswer,
  type GradingCheckResult,
  type GradingChecks,
} from '@spotlight/api-client';

import { signedUsd, usd } from '@/features/grading/grading-format';

/*
  Copy for "Cards to check" (docs/grading-gems-plan-2026-12-29.md §10, owner
  approved). Never "gem" or "band"; no PSA grade outside a card's own result.
*/

function wholeUsd(value: number): string {
  return `$${Math.round(value).toLocaleString('en-US')}`;
}

function plural(count: number, word: string): string {
  return `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`;
}

/** Splits a header around its dollar amount, which is drawn in green. */
export function splitAmount(title: string): { before: string; amount: string; after: string } {
  const match = /\+?\$[\d,.]*\d/.exec(title);
  return match
    ? { before: title.slice(0, match.index), amount: match[0], after: title.slice(match.index + match[0].length) }
    : { before: title, amount: '', after: '' };
}

/** The pinned card. The server sends its whole row; an id alone is only usable when its row is loaded. */
export function pinnedCandidate(data: GradingCandidates | null): GradingCandidate | null {
  const ref = data?.tryFirst;
  if (!data || !ref) {
    return null;
  }
  const key = gradingCandidateKey(ref);
  const row = data.candidates.find((item) => gradingCandidateKey(item) === key)
    ?? ('name' in ref && 'answer' in ref ? (ref as GradingCandidate) : null);
  return row?.answer == null ? row : null;
}

/** The answer came from "How does yours look?", so it can be changed. */
export function canChangeAnswer(answer: GradingCheckAnswer | null): boolean {
  return answer?.result === 'only_at_top' || (answer?.result === 'keep_raw' && answer.avoidedUsd != null);
}

export type CandidatesHeader = { title: string; note: string | null; strongNote: string | null };

/**
 * The list's header. `strongNote` is the emphasised best-bet sentence; it is left
 * out when every card still to check is a best bet, since that would answer them all.
 */
export function candidatesHeader(headline: GradingCandidatesHeadline): CandidatesHeader {
  const { kind, count, leftToCheck, totalUpToUsd, bestBetCount, bestBetsFound, foundUsd } = headline;
  const bestBetsLeft = bestBetCount == null ? 0 : Math.max(0, bestBetCount - bestBetsFound);
  const tellBestBets = kind === 'money' && bestBetsLeft > 0 && bestBetsLeft < leftToCheck;
  if (foundUsd != null && foundUsd > 0) {
    return {
      title: `${signedUsd(Math.round(foundUsd))} found so far`,
      note: kind === 'caught_up' || tellBestBets ? null : `${plural(leftToCheck, 'card')} left to check`,
      strongNote: tellBestBets ? `${bestBetsLeft} more best ${bestBetsLeft === 1 ? 'bet' : 'bets'} to find.` : null,
    };
  }
  if (kind === 'caught_up') {
    return { title: 'All caught up', note: "You've checked every card.", strongNote: null };
  }
  if (leftToCheck < count) {
    return {
      title: `${plural(leftToCheck, 'card')} left to check`,
      note: null,
      strongNote: tellBestBets
        ? `${bestBetsLeft} of these ${bestBetsLeft === 1 ? 'is your best bet' : 'are your best bets'}.`
        : null,
    };
  }
  if (kind === 'money' && totalUpToUsd != null) {
    return {
      title: `You could make up to ${wholeUsd(totalUpToUsd)} more by grading these cards`,
      note: 'If they all get top grades.',
      strongNote: tellBestBets
        ? `${bestBetsLeft} ${bestBetsLeft === 1 ? 'is your best bet' : 'are your best bets'}.`
        : null,
    };
  }
  return { title: `${plural(count, 'card')} could be worth grading`, note: null, strongNote: null };
}

/** "3 free checks left this month · $88 in grading costs avoided"; null when neither applies. */
export function checksLine(checks: GradingChecks, avoidedUsd: number | null, isPro: boolean): string | null {
  const parts = [
    checks.limit != null && !isPro ? `${plural(Math.max(0, checks.limit - checks.used), 'free check')} left this month` : null,
    avoidedUsd != null && avoidedUsd > 0 ? `${wholeUsd(avoidedUsd)} in grading costs avoided` : null,
  ].filter((part): part is string => part != null);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export const RESULT_LABELS: Record<GradingCheckResult, string> = {
  grade: 'Worth grading',
  only_at_top: "Only if it's a 10",
  keep_raw: 'Keep it raw',
  could_be: 'Could be worth it',
};

export function outOfChecks(checks: GradingChecks | null | undefined): boolean {
  return checks?.limit != null && checks.used >= checks.limit;
}

/** At least one card answered: Compare graders may show its Pro row from here on. */
export function hasAnyAnswer(data: GradingCandidates | null): boolean {
  return data != null
    && (data.headline.leftToCheck < data.headline.count || data.candidates.some((item) => item.answer != null));
}

/** The card to check after this one: the pinned one, else the next unchecked in list order. */
export function nextUnchecked(data: GradingCandidates | null, current: GradingCandidateRef): GradingCandidate | null {
  if (!data) {
    return null;
  }
  const currentKey = gradingCandidateKey(current);
  const pinned = pinnedCandidate(data);
  return pinned && gradingCandidateKey(pinned) !== currentKey
    ? pinned
    : data.candidates.find((item) => item.answer == null && gradingCandidateKey(item) !== currentKey) ?? null;
}

/** "Jungle · #28/64"; the printing too when another row is the same card. */
export function candidateMeta(item: GradingCandidate, showVariant: boolean): string {
  return [
    item.setName,
    item.number ? `#${item.number.replace(/^#/, '')}` : null,
    showVariant ? item.variant : null,
  ].filter(Boolean).join(' · ');
}

export type CheckVerdict = {
  headline: string;
  reason: string | null;
  tone: 'good' | 'caution' | 'neutral';
};

function netAt(plan: CardGradingPlan, grade: string): number | null {
  return plan.outcomes.find((item) => item.grade === grade)?.netUsd ?? null;
}

/** This flow's verdict wording. `answer` null = the card needs a top grade and the question is still open. */
export function checkVerdict(plan: CardGradingPlan, answer: GradingCheckAnswer | null): CheckVerdict {
  const nine = netAt(plan, '9');
  const ten = netAt(plan, '10') ?? (answer?.result === 'only_at_top' ? answer.netUsd : null);
  const tenPays = ten != null && ten > 0;
  switch (answer?.result) {
    case 'grade':
      return {
        headline: RESULT_LABELS.grade,
        reason: nine == null || nine > 0 ? 'It can still beat selling raw at a PSA 9.' : plan.verdict.reason,
        tone: 'good',
      };
    case 'keep_raw':
      return {
        headline: RESULT_LABELS.keep_raw,
        reason: answer.avoidedUsd != null && answer.avoidedUsd > 0
          ? `You avoided ${usd(answer.avoidedUsd)} in grading costs.`
          : 'Grading it would likely cost more than it adds.',
        tone: 'caution',
      };
    case 'could_be':
      return { headline: RESULT_LABELS.could_be, reason: 'Too few graded sales to be sure.', tone: 'neutral' };
    case 'only_at_top':
      return {
        headline: RESULT_LABELS.only_at_top,
        reason: `Only a PSA 10 pays${tenPays ? `, about ${usd(ten)}` : ''}. Check it under a bright light first.`,
        tone: 'caution',
      };
    default:
      return {
        headline: RESULT_LABELS.only_at_top,
        reason: [
          nine != null && nine < 0 ? 'A PSA 9 loses money.' : null,
          tenPays ? `A PSA 10 makes about ${usd(ten)}.` : 'Only a PSA 10 pays.',
        ].filter(Boolean).join(' '),
        tone: 'caution',
      };
  }
}
