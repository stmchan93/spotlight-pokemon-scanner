import type {
  CardGradingPlanAlternative,
  CollectionGradingPlan,
  GradingAction,
  GradingSubmission,
  GradingSubmissionWarning,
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

/*
  Picker options (ids + names) mirroring backend/data/grading_fees.json
  (as_of 2026-11-21, open single-card tiers). Fees always come from the server.
*/
export const GRADER_TIER_OPTIONS: readonly { grader: string; tiers: readonly { id: string; label: string }[] }[] = [
  {
    grader: 'PSA',
    tiers: [
      { id: 'standard', label: 'Standard' },
      { id: 'priority', label: 'Priority' },
      { id: 'express', label: 'Express' },
      { id: 'super_express', label: 'Super Express' },
    ],
  },
  {
    grader: 'CGC',
    tiers: [
      { id: 'economy', label: 'Economy' },
      { id: 'standard', label: 'Standard' },
      { id: 'express', label: 'Express' },
    ],
  },
  { grader: 'BGS', tiers: [{ id: 'express', label: 'Express' }] },
  {
    grader: 'SGC',
    tiers: [
      { id: 'standard_1500', label: 'Standard' },
      { id: 'standard_3500', label: 'Standard (to $3,500)' },
    ],
  },
  {
    grader: 'TAG',
    tiers: [
      { id: 'standard', label: 'Standard' },
      { id: 'priority', label: 'Priority' },
      { id: 'express', label: 'Express' },
    ],
  },
];

export function tiersFor(grader: string) {
  return GRADER_TIER_OPTIONS.find((option) => option.grader === grader)?.tiers ?? [];
}

/** "standard_1500" → "Standard"; unknown ids are title-cased. */
export function tierLabel(grader: string, tier: string): string {
  const known = tiersFor(grader).find((option) => option.id === tier);
  if (known) {
    return known.label;
  }
  const words = tier.replace(/_/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : tier;
}

/** The server's label when it sent one. */
export function itemTierLabel(item: { grader: string; tier: string; tierLabel?: string | null }): string {
  return item.tierLabel ?? tierLabel(item.grader, item.tier);
}

export type SubmissionTotals = {
  count: number;
  /** Expected profit assumes every card gets this grade (server: 9). */
  hopedGrade: string;
  feesUsd: number;
  shippingUsd: number;
  expectedProfitUsd: number | null;
};

/** Server totals when sent; item sums otherwise. */
export function submissionTotals(submission: GradingSubmission): SubmissionTotals {
  const { totals, items } = submission;
  const nets = items.map((item) => item.expectedNetUsd).filter((value): value is number => value != null);
  return {
    count: totals.cardCount ?? items.length,
    hopedGrade: totals.hopedGrade ?? items.find((item) => item.hopedGrade)?.hopedGrade ?? '9',
    feesUsd: totals.feesUsd ?? items.reduce((sum, item) => sum + (item.feeUsd ?? 0), 0),
    shippingUsd: totals.shippingUsd ?? 0,
    expectedProfitUsd: totals.expectedProfitUsd ?? (nets.length > 0 ? nets.reduce((sum, value) => sum + value, 0) : null),
  };
}

/** Server warnings, plus "mixed graders" when an older server sent none. */
export function submissionWarnings(submission: GradingSubmission): GradingSubmissionWarning[] {
  const warnings = [...submission.warnings];
  const graders = [...new Set(submission.items.map((item) => item.grader))];
  if (graders.length > 1 && !warnings.some((warning) => warning.kind === 'mixed_graders')) {
    warnings.unshift({
      kind: 'mixed_graders',
      message: `This list mixes ${graders.join(' and ')}. Each grader needs its own package and shipping.`,
    });
  }
  return warnings;
}

/** Clipboard text: one card per line, "name · set · number · grader tier". */
export function submissionCopyText(submission: GradingSubmission): string {
  return submission.items
    .map((item) => [item.name, item.setName, item.number ? `#${item.number.replace(/^#/, '')}` : null, `${item.grader} ${itemTierLabel(item)}`]
      .filter(Boolean)
      .join(' · '))
    .join('\n');
}

/** The pill's submission: the draft, else the newest sent one. */
export function activeSubmission(submissions: readonly GradingSubmission[]): GradingSubmission | null {
  const draft = submissions.find((submission) => submission.status === 'draft' && submission.items.length > 0);
  if (draft) {
    return draft;
  }
  const sent = submissions
    .filter((submission) => submission.status === 'sent' && submission.items.length > 0)
    .sort((a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? ''));
  return sent[0] ?? null;
}

export function submissionPillLabel(submissions: readonly GradingSubmission[]): string | null {
  const active = activeSubmission(submissions);
  return active ? `Submission · ${active.items.length}` : null;
}

/** "At PSA · sent Nov 4" for a card in a sent submission; else null. */
export function sentBadgeFor(
  submissions: readonly GradingSubmission[],
  cardId: string,
  variant?: string | null,
): string | null {
  for (const submission of submissions) {
    if (submission.status !== 'sent') {
      continue;
    }
    const item = submission.items.find((entry) => entry.cardId === cardId
      && (variant == null || entry.variant == null || entry.variant === variant));
    if (item) {
      const date = shortDate(submission.sentAt);
      return `At ${item.grader}${date ? ` · sent ${date}` : ''}`;
    }
  }
  return null;
}

export function draftContains(submissions: readonly GradingSubmission[], cardId: string, variant: string | null): boolean {
  const draft = submissions.find((submission) => submission.status === 'draft');
  return Boolean(draft?.items.some((item) => item.cardId === cardId && (item.variant ?? null) === variant));
}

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

/** "CGC: +$180 more, back ~6 weeks sooner". Null when there's nothing to say. */
export function alternativeHint(alternative: CardGradingPlanAlternative): string | null {
  if (alternative.line) {
    return alternative.line;
  }
  const parts: string[] = [];
  if (alternative.kind !== 'faster' && alternative.extraNetUsd != null && alternative.extraNetUsd > 0) {
    parts.push(`${signedUsd(alternative.extraNetUsd)} more`);
  }
  if (alternative.kind !== 'more' && alternative.fasterBusinessDays != null && alternative.fasterBusinessDays > 0) {
    parts.push(`back ${businessDaysAsWeeks(alternative.fasterBusinessDays)} sooner`);
  }
  return parts.length > 0 ? `${alternative.grader}: ${parts.join(', ')}` : null;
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
  skip: 'Skip',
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
    return plan.checkedCount > 0
      ? `Nothing worth grading right now. We checked ${plural(plan.checkedCount, 'card')}.`
      : 'No raw cards to check yet.';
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

/** "11 cards at PSA Value → +$3,515" for the suggested package. */
export function startWithLine(plan: CollectionGradingPlan): string | null {
  const suggested = plan.suggestedSubmission;
  if (!suggested) {
    return null;
  }
  const label = suggested.tierLabel ?? tierLabel(suggested.grader, suggested.tier);
  const profit = suggested.expectedProfitUsd;
  return `${plural(suggested.cardIds.length, 'card')} at ${suggested.grader} ${label}${profit != null ? ` → ${signedUsd(profit)}` : ''}`;
}
