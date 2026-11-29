import {
  GRADING_ACTIONS,
  type CardGradingPlan,
  type CardGradingPlanAlternative,
  type CardGradingPlanGrader,
  type CardGradingPlanMarket,
  type CardGradingPlanOutcome,
  type CollectionGradingPlan,
  type CollectionGradingPlanRow,
  type CollectionGradingPlanSummary,
  type GradingAction,
  type GradingPrefer,
  type GradingSubmission,
  type GradingSubmissionCreate,
  type GradingSubmissionItem,
  type GradingSubmissionItemInput,
  type GradingSubmissionPatch,
  type GradingSubmissionWarning,
} from './types';

/*
  Defensive wire mapping for the grading agent (docs/grading-agent-plan-2026-11-29.md).
  Unusable or non-USD payloads parse to null; malformed list items are dropped.
*/

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function numOrNull(value: unknown): number | null {
  if (value == null || value === '' || typeof value === 'boolean') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function str(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function intOrNull(value: unknown): number | null {
  const parsed = numOrNull(value);
  return parsed == null ? null : Math.round(parsed);
}

export function parseGradingPrefer(value: unknown): GradingPrefer | null {
  const text = str(value)?.toLowerCase();
  return text === 'psa' || text === 'best' ? text : null;
}

function isUsd(raw: Raw): boolean {
  return (str(raw.currencyCode)?.toUpperCase() ?? 'USD') === 'USD';
}

export function parseGradingAction(value: unknown): GradingAction | null {
  const text = str(value)?.toLowerCase();
  // "not_worth_it" / "sell-raw" spellings are tolerated.
  const normalized = text === 'not_worth_it' ? 'skip' : text?.replace(/-/g, '_');
  return GRADING_ACTIONS.find((action) => action === normalized) ?? null;
}

const DEFAULT_HEADLINES: Record<GradingAction, string> = {
  grade: 'Grade it',
  sell_raw: 'Sell raw',
  hold: 'Hold for now',
  skip: 'Not worth grading',
};

export function defaultGradingHeadline(action: GradingAction, grader: string | null): string {
  return action === 'grade' && grader ? `Grade it at ${grader}` : DEFAULT_HEADLINES[action];
}

function outcome(value: unknown): CardGradingPlanOutcome | null {
  const raw = asRecord(value);
  const grade = str(raw.grade);
  const priceUsd = numOrNull(raw.priceUsd);
  const netUsd = numOrNull(raw.netUsd);
  if (!grade || priceUsd == null || netUsd == null) {
    return null;
  }
  return { grade, priceUsd, netUsd };
}

function graderRow(value: unknown): CardGradingPlanGrader | null {
  const raw = asRecord(value);
  const grader = str(raw.grader);
  const tier = str(raw.tier);
  const feeUsd = numOrNull(raw.feeUsd);
  if (!grader || !tier || feeUsd == null) {
    return null;
  }
  return {
    grader,
    tier,
    tierLabel: str(raw.tierLabel) ?? tier,
    feeUsd,
    waitText: str(raw.waitText),
    netAt10Usd: numOrNull(raw.netAt10Usd),
    netAt9Usd: numOrNull(raw.netAt9Usd),
    best: raw.best === true,
    shippingUsd: numOrNull(raw.shippingUsd),
    breakEvenGrade: str(raw.breakEvenGrade),
    sales90d: intOrNull(raw.sales90d),
    waitBusinessDays: intOrNull(raw.waitBusinessDays),
  };
}

function alternative(value: unknown): CardGradingPlanAlternative | null {
  const raw = asRecord(value);
  const grader = str(raw.grader);
  const tier = str(raw.tier);
  if (!grader || !tier) {
    return null;
  }
  const extraNetUsd = numOrNull(raw.extraNetUsd);
  const fasterBusinessDays = intOrNull(raw.fasterBusinessDays);
  const more = extraNetUsd != null && extraNetUsd > 0;
  const faster = fasterBusinessDays != null && fasterBusinessDays > 0;
  const kindRaw = str(raw.kind)?.toLowerCase();
  // An unknown kind is inferred from the numbers; nothing to say → no hint.
  const kind = kindRaw === 'more' || kindRaw === 'faster' || kindRaw === 'both'
    ? kindRaw
    : more && faster ? 'both' : more ? 'more' : faster ? 'faster' : null;
  if (!kind || (!more && !faster)) {
    return null;
  }
  return {
    grader,
    tier,
    tierLabel: str(raw.tierLabel) ?? tier,
    waitText: str(raw.waitText),
    netUsd: numOrNull(raw.netUsd),
    extraNetUsd,
    fasterBusinessDays,
    kind,
    line: str(raw.line),
  };
}

function market(value: unknown): CardGradingPlanMarket | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const raw = asRecord(value);
  const sales = asRecord(raw.salesByGrade90d);
  const salesByGrade90d = Object.entries(sales)
    .map(([grade, count]) => ({ grade, count: numOrNull(count) }))
    .filter((entry): entry is { grade: string; count: number } => entry.count != null && entry.count >= 0)
    .sort((a, b) => Number(b.grade) - Number(a.grade));
  const result = {
    trend90dPct: numOrNull(raw.trend90dPct),
    salesByGrade90d,
    gapRatio10: numOrNull(raw.gapRatio10),
    grader: str(raw.grader),
  };
  return result.trend90dPct == null && salesByGrade90d.length === 0 && result.gapRatio10 == null ? null : result;
}

function stringList(value: unknown, limit: number): string[] {
  return asArray(value).map(str).filter((item): item is string => item != null).slice(0, limit);
}

export function parseCardGradingPlanPayload(value: unknown): CardGradingPlan | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const raw = asRecord(value);
  if (!isUsd(raw)) {
    return null;
  }
  const verdictRaw = asRecord(raw.verdict);
  const action = parseGradingAction(verdictRaw.action);
  const rawPriceUsd = numOrNull(raw.rawPriceUsd);
  if (!action || rawPriceUsd == null) {
    return null;
  }
  const graders = asArray(raw.graders).map(graderRow).filter((item): item is CardGradingPlanGrader => item != null);
  // Exactly one best: the server's, else the verdict's grader, else none.
  if (!graders.some((item) => item.best)) {
    const verdictGrader = str(verdictRaw.grader);
    const match = graders.find((item) => item.grader === verdictGrader);
    if (match) {
      match.best = true;
    }
  }
  const outcomes = asArray(raw.outcomes)
    .map(outcome)
    .filter((item): item is CardGradingPlanOutcome => item != null)
    .sort((a, b) => Number(b.grade) - Number(a.grade));
  const grader = str(verdictRaw.grader);
  return {
    cardId: str(raw.cardId) ?? '',
    variant: str(raw.variant),
    rawPriceUsd,
    asOf: str(raw.asOf),
    verdict: {
      action,
      grader,
      tier: str(verdictRaw.tier),
      headline: str(verdictRaw.headline) ?? defaultGradingHeadline(action, grader),
      reason: str(verdictRaw.reason) ?? '',
      breakEvenGrade: str(verdictRaw.breakEvenGrade),
      source: verdictRaw.source === 'ai' ? 'ai' : 'rules',
      facts: stringList(verdictRaw.facts, 6),
      fallbackFromPsa: verdictRaw.fallbackFromPsa === true,
    },
    outcomes,
    graders,
    market: market(raw.market),
    checklist: stringList(raw.checklist, 6),
    feesAsOf: str(raw.feesAsOf),
    pricesAsOf: str(raw.pricesAsOf),
    owned: typeof raw.owned === 'boolean' ? raw.owned : null,
    prefer: parseGradingPrefer(raw.prefer),
    alternative: alternative(raw.alternative),
  };
}

function planRow(value: unknown, groupAction: GradingAction): CollectionGradingPlanRow | null {
  const raw = asRecord(value);
  const cardId = str(raw.cardId);
  if (!cardId) {
    return null;
  }
  return {
    cardId,
    variant: str(raw.variant),
    name: str(raw.name) ?? cardId,
    setName: str(raw.setName) ?? '',
    number: str(raw.number) ?? '',
    imageUrl: str(raw.imageUrl),
    rawPriceUsd: numOrNull(raw.rawPriceUsd),
    // The group a row arrives in wins over its own field.
    action: groupAction,
    grader: str(raw.grader),
    tier: str(raw.tier),
    breakEvenGrade: str(raw.breakEvenGrade),
    netAt10Usd: numOrNull(raw.netAt10Usd),
    netAt9Usd: numOrNull(raw.netAt9Usd),
    reason: str(raw.reason) ?? '',
    alternativeLine: str(raw.alternativeLine),
  };
}

function summary(value: unknown): CollectionGradingPlanSummary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const raw = asRecord(value);
  const counts = [raw.gradeCount, raw.sellRawCount, raw.holdCount, raw.skipCount].map(intOrNull);
  // Counts are the point; a summary without them is ignored (group lengths win).
  if (counts.some((count) => count == null || count < 0)) {
    return null;
  }
  const [gradeCount, sellRawCount, holdCount, skipCount] = counts as number[];
  return {
    gradeCount,
    sellRawCount,
    holdCount,
    skipCount,
    expectedProfitUsd: numOrNull(raw.expectedProfitUsd),
    grader: str(raw.grader),
  };
}

export function parseCollectionGradingPlanPayload(value: unknown): CollectionGradingPlan | null {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const raw = asRecord(value);
  if (!isUsd(raw)) {
    return null;
  }
  const groupsRaw = asRecord(raw.groups);
  const groups = Object.fromEntries(
    GRADING_ACTIONS.map((action) => [
      action,
      asArray(groupsRaw[action] ?? (action === 'skip' ? groupsRaw.not_worth_it : undefined))
        .map((row) => planRow(row, action))
        .filter((row): row is CollectionGradingPlanRow => row != null),
    ]),
  ) as Record<GradingAction, CollectionGradingPlanRow[]>;
  const suggestedRaw = asRecord(raw.suggestedSubmission);
  const suggestedGrader = str(suggestedRaw.grader);
  const suggestedTier = str(suggestedRaw.tier);
  const suggestedIds = stringList(suggestedRaw.cardIds, 500);
  const rowCount = GRADING_ACTIONS.reduce((sum, action) => sum + groups[action].length, 0);
  return {
    asOf: str(raw.asOf),
    checkedCount: numOrNull(raw.checkedCount) ?? rowCount,
    headline: str(raw.headline) ?? '',
    groups,
    prefer: parseGradingPrefer(raw.prefer),
    summary: summary(raw.summary),
    suggestedSubmission: suggestedGrader && suggestedTier && suggestedIds.length > 0
      ? {
        grader: suggestedGrader,
        tier: suggestedTier,
        cardIds: suggestedIds,
        expectedProfitUsd: numOrNull(suggestedRaw.expectedProfitUsd),
        tierLabel: str(suggestedRaw.tierLabel),
        waitText: str(suggestedRaw.waitText),
        hopedGrade: str(suggestedRaw.hopedGrade),
      }
      : null,
  };
}

function submissionItem(value: unknown, fallbackGrader: string, fallbackTier: string): GradingSubmissionItem | null {
  const raw = asRecord(value);
  const cardId = str(raw.cardId);
  if (!cardId) {
    return null;
  }
  return {
    cardId,
    variant: str(raw.variant),
    name: str(raw.name) ?? cardId,
    setName: str(raw.setName),
    number: str(raw.number) ?? str(raw.cardNumber),
    imageUrl: str(raw.imageUrl),
    rawPriceUsd: numOrNull(raw.rawPriceUsd),
    grader: str(raw.grader) ?? fallbackGrader,
    tier: str(raw.tier) ?? fallbackTier,
    tierLabel: str(raw.tierLabel),
    feeUsd: numOrNull(raw.feeUsd),
    expectedNetUsd: numOrNull(raw.expectedNetUsd),
    hopedGrade: str(raw.hopedGrade),
  };
}

function warning(value: unknown): GradingSubmissionWarning | null {
  const raw = asRecord(value);
  const message = str(raw.message);
  return message ? { kind: str(raw.kind) ?? 'other', message } : null;
}

export function parseGradingSubmission(value: unknown): GradingSubmission | null {
  const raw = asRecord(value);
  const id = str(raw.id);
  if (!id) {
    return null;
  }
  const grader = str(raw.grader) ?? 'PSA';
  const tier = str(raw.tier) ?? '';
  const totals = asRecord(raw.totals);
  return {
    id,
    status: raw.status === 'sent' ? 'sent' : 'draft',
    grader,
    tier,
    createdAt: str(raw.createdAt),
    sentAt: str(raw.sentAt),
    items: asArray(raw.items)
      .map((item) => submissionItem(item, grader, tier))
      .filter((item): item is GradingSubmissionItem => item != null),
    totals: {
      feesUsd: numOrNull(totals.feesUsd),
      shippingUsd: numOrNull(totals.shippingUsd),
      expectedProfitUsd: numOrNull(totals.expectedProfitUsd),
      cardCount: numOrNull(totals.cardCount),
      hopedGrade: str(totals.hopedGrade),
    },
    warnings: asArray(raw.warnings).map(warning).filter((item): item is GradingSubmissionWarning => item != null),
  };
}

/** `{ submissions: [...] }` or a bare list. */
export function parseGradingSubmissionList(value: unknown): GradingSubmission[] {
  const list = Array.isArray(value) ? value : asArray(asRecord(value).submissions);
  return list.map(parseGradingSubmission).filter((item): item is GradingSubmission => item != null);
}

function itemInputBody(item: GradingSubmissionItemInput) {
  return {
    cardId: item.cardId,
    variant: item.variant ?? null,
    ...(item.grader ? { grader: item.grader } : {}),
    ...(item.tier ? { tier: item.tier } : {}),
  };
}

export function buildGradingSubmissionCreateBody(input: GradingSubmissionCreate) {
  return { grader: input.grader, tier: input.tier, items: input.items.map(itemInputBody) };
}

export function buildGradingSubmissionPatchBody(patch: GradingSubmissionPatch) {
  return {
    ...(patch.items ? { items: patch.items.map(itemInputBody) } : {}),
    ...(patch.grader ? { grader: patch.grader } : {}),
    ...(patch.tier ? { tier: patch.tier } : {}),
    ...(patch.status ? { status: patch.status } : {}),
  };
}
