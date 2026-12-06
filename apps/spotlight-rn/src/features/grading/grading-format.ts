import {
  spotlightDailyLimitKind,
  type CardGradingPlanAlternative,
  type CollectionGradingPlan,
  type GradingAction,
} from '@spotlight/api-client';

/* Pure helpers for the grading agent screens. USD only. */

// Estimates: whole dollars from $10 up, cents below.
export function usd(value: number): string {
  const digits = Math.abs(value) >= 10 ? 0 : 2;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function signedUsd(value: number): string {
  return `${value >= 0 ? '+' : '−'}${usd(Math.abs(value))}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-11-04…" → "Nov 4". Unparseable → null. */
export function shortDate(iso: string | null | undefined): string | null {
  const match = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined;
  return match && month ? `${month} ${Number(match[3])}` : null;
}

export const GRADING_GROUP_TITLES: Record<GradingAction, string> = {
  grade: 'Grade',
  sell_raw: 'Sell raw instead',
  hold: 'Hold',
  skip: 'Not worth it',
};

/** Starter question for "Ask why?". */
export function askWhyPrompt(action: GradingAction, cardName: string, where: string, grader: string | null): string {
  const card = `my ${cardName}${where ? ` (${where})` : ''}`;
  switch (action) {
    case 'grade':
      return `Why grade ${card}${grader ? ` at ${grader}` : ''}? What should I check before sending it?`;
    case 'sell_raw':
      return `Why sell ${card} raw instead of grading it?`;
    case 'hold':
      return `Why hold ${card} instead of grading it now?`;
    default:
      return `Why isn't ${card} worth grading?`;
  }
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** Business days → "~6 weeks" (5 per week, at least 1). */
export function businessDaysAsWeeks(days: number): string {
  const weeks = Math.max(1, Math.round(days / 5));
  return `~${plural(weeks, 'week')}`;
}

/**
 * "CGC makes $180 more and comes back about 6 weeks sooner." Built from the
 * numbers, not the server's terse `line`; null when there's nothing to say.
 */
export function alternativeHint(alternative: CardGradingPlanAlternative): string | null {
  const more = alternative.kind !== 'faster' && alternative.extraNetUsd != null && alternative.extraNetUsd > 0
    ? `makes ${usd(alternative.extraNetUsd)} more`
    : null;
  const weeks = alternative.fasterBusinessDays != null && alternative.fasterBusinessDays > 0
    ? businessDaysAsWeeks(alternative.fasterBusinessDays).replace('~', 'about ')
    : null;
  const sooner = alternative.kind !== 'more' && weeks
    ? `comes back ${weeks} sooner${more ? '' : ' for the same money or more'}`
    : null;
  const parts = [more, sooner].filter((part): part is string => part != null);
  return parts.length > 0 ? `${alternative.grader} ${parts.join(' and ')}.` : null;
}

export type PlanCounts = Record<GradingAction, number>;

/** Server summary counts; group lengths on older servers. */
export function planCounts(plan: CollectionGradingPlan): PlanCounts {
  const { summary, groups } = plan;
  return {
    grade: summary?.gradeCount ?? groups.grade.length,
    sell_raw: summary?.sellRawCount ?? groups.sell_raw.length,
    hold: summary?.holdCount ?? groups.hold.length,
    skip: summary?.skipCount ?? groups.skip.length,
  };
}

export const PLAN_CHIP_LABELS: Record<GradingAction, string> = {
  grade: 'Grade',
  sell_raw: 'Sell raw',
  hold: 'Hold',
  skip: 'Not worth it',
};

export function planGradeCount(plan: CollectionGradingPlan): number {
  return planCounts(plan).grade;
}

/** Honest headline about the whole GRADE group: the server's, else a plain fallback. */
/** Keeps a sign glued to its amount ("+$458") so the headline never wraps between them. */
export function keepMoneyTogether(text: string): string {
  return text.replace(/([+\u2212-])\$/g, '$1\u2060$');
}

export function planHeadline(plan: CollectionGradingPlan): string {
  const count = planGradeCount(plan);
  // No GRADE rows means nothing to act on, whatever the summary says.
  if (count === 0 || plan.groups.grade.length === 0) {
    if (plan.checkedCount > 0) {
      return 'Nothing worth grading right now';
    }
    return (plan.noGradingDataCount ?? 0) > 0 ? 'No graded prices for your cards yet' : 'No raw cards to check yet';
  }
  if (plan.headline) {
    return plan.headline;
  }
  if (plan.summary) {
    const { grader, expectedProfitUsd } = plan.summary;
    return `${plural(count, 'card')} worth grading${grader ? ` at ${grader}` : ''}`
      + `${expectedProfitUsd != null ? ` · about ${signedUsd(expectedProfitUsd)}` : ''}`;
  }
  // Older servers: the suggested package's profit.
  const profit = plan.suggestedSubmission?.expectedProfitUsd;
  return `Grade ${plural(count, 'card')}${profit != null ? ` → about ${signedUsd(profit)} after fees` : ''}`;
}

/** "2 cards checked · 1 without graded prices yet" (null when nothing was checked). */
export function planCheckedLine(plan: CollectionGradingPlan): string | null {
  const noData = plan.noGradingDataCount ?? 0;
  const total = plan.checkedCount + noData;
  if (total === 0) {
    return null;
  }
  const checked = `${plural(total, 'card')} checked`;
  if (noData === 0) {
    return checked;
  }
  if (noData === total) {
    return `${checked} · none have graded prices yet`;
  }
  return `${checked} · ${noData} without graded prices yet`;
}

// Daily caps while everything is free (owner, 2026-12-01). No paywall here. Caps reset at
// the user's own midnight (the app sends its timezone), so "tomorrow" is exact. The
// collection plan is one run a day across both grading modes.
export const GRADING_CHECKS_LIMIT_COPY = "You've used today's 10 grading checks and questions. Try again tomorrow.";
export const COLLECTION_PLAN_LIMIT_COPY = 'You can plan your collection once a day. Try again tomorrow.';

/** The copy for a daily-cap 429 on a card grading check; null for any other error. */
export function gradingCheckLimitMessage(error: unknown): string | null {
  if (spotlightDailyLimitKind(error) !== 'daily_limit') {
    return null;
  }
  // The server's copy carries the real limit ("today's 10 …").
  const message = error instanceof Error ? error.message.trim() : '';
  return message.startsWith("You've used today's") ? message : GRADING_CHECKS_LIMIT_COPY;
}
