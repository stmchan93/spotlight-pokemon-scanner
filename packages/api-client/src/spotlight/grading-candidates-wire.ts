import type {
  GradingCandidate,
  GradingCandidateRef,
  GradingCandidates,
  GradingCandidatesHeadline,
  GradingCandidatesHeadlineKind,
  GradingCheckAnswer,
  GradingCheckAnswerResponse,
  GradingCheckResult,
  GradingChecks,
  GradingCollection,
  GradingCollectionCard,
  GradingCollectionPlan,
  GradingTryFirst,
} from './types';

/*
  Defensive wire mapping for "Cards to check" (docs/grading-gems-plan-2026-12-29.md §10).
  Objects are built field by field, so anything extra the server sends about an
  unchecked card (band, net, graded price, cost, reason) never reaches the app.
*/

type Raw = Record<string, unknown>;

function recordOrNull(value: unknown): Raw | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null;
}

function numOrNull(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function countOrNull(value: unknown): number | null {
  const parsed = numOrNull(value);
  return parsed == null ? null : Math.max(0, Math.round(parsed));
}

function str(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Card + printing, the unit a check is counted by; matches the server's card_key. */
export function gradingCandidateKey(ref: { cardId: string; variant?: string | null }): string {
  return `${ref.cardId.trim()}|${(ref.variant ?? '').trim().toLowerCase()}`;
}

const RESULTS: readonly GradingCheckResult[] = ['grade', 'only_at_top', 'keep_raw', 'could_be'];

/** Null = not checked. A result this app doesn't know reads as "could be", with no dollars. */
export function parseGradingCheckAnswer(value: unknown): GradingCheckAnswer | null {
  const raw = recordOrNull(value);
  const text = str(raw?.result);
  if (!raw || !text) {
    return null;
  }
  const result = RESULTS.find((item) => item === text) ?? 'could_be';
  if (result === 'could_be') {
    return { result, netUsd: null, avoidedUsd: null };
  }
  return { result, netUsd: numOrNull(raw.netUsd), avoidedUsd: numOrNull(raw.avoidedUsd) };
}

export function parseGradingChecks(value: unknown): GradingChecks {
  const raw = recordOrNull(value);
  return { used: countOrNull(raw?.used) ?? 0, limit: countOrNull(raw?.limit) };
}

function candidateRef(value: unknown): GradingCandidateRef | null {
  const raw = recordOrNull(value);
  const cardId = str(raw?.cardId);
  return raw && cardId ? { cardId, variant: str(raw.variant) } : null;
}

function candidate(value: unknown): GradingCandidate | null {
  const raw = recordOrNull(value);
  const ref = candidateRef(value);
  if (!raw || !ref) {
    return null;
  }
  return {
    ...ref,
    name: str(raw.name) ?? '',
    setName: str(raw.setName) ?? '',
    number: str(raw.number) ?? '',
    imageUrl: str(raw.imageUrl),
    rawPriceUsd: numOrNull(raw.rawPriceUsd),
    quantity: Math.max(1, countOrNull(raw.quantity) ?? 1),
    answer: parseGradingCheckAnswer(raw.answer),
  };
}

/** Same fields as a list row, but only the ones sent: an id-only pin stays id-only. */
function tryFirst(value: unknown): GradingTryFirst | null {
  const raw = recordOrNull(value);
  const row = candidate(value);
  if (!raw || !row) {
    return null;
  }
  const sent = Object.fromEntries(Object.entries(row).filter(([key]) => raw[key] !== undefined));
  return { ...sent, cardId: row.cardId, variant: row.variant };
}

const KINDS: readonly GradingCandidatesHeadlineKind[] = ['money', 'single', 'scan_more', 'caught_up'];

function headline(value: unknown, total: number, candidates: GradingCandidate[]): GradingCandidatesHeadline {
  const raw = recordOrNull(value) ?? {};
  const count = countOrNull(raw.count) ?? total;
  const leftToCheck = countOrNull(raw.leftToCheck)
    ?? Math.max(0, count - candidates.filter((item) => item.answer != null).length);
  const totalUpToUsd = numOrNull(raw.totalUpToUsd);
  let kind = KINDS.find((item) => item === raw.kind)
    // Unknown kind: only the wordings that carry no dollar total.
    ?? (count === 0 ? 'scan_more' : leftToCheck === 0 ? 'caught_up' : 'single');
  if (kind === 'money' && (totalUpToUsd == null || totalUpToUsd <= 0)) {
    kind = 'single';
  }
  // `single` never shows a total: it would give that one card away.
  const single = kind === 'single';
  return {
    kind,
    count,
    totalUpToUsd: single ? null : totalUpToUsd,
    bestBetCount: single ? null : countOrNull(raw.bestBetCount),
    foundUsd: numOrNull(raw.foundUsd),
    bestBetsFound: countOrNull(raw.bestBetsFound) ?? 0,
    avoidedUsd: numOrNull(raw.avoidedUsd),
    leftToCheck,
  };
}

/** Every named field as a whole number, or null when one is missing. */
function wholeNumbers<K extends string>(raw: Raw, keys: readonly K[]): Record<K, number> | null {
  const entries = keys.map((key) => [key, numOrNull(raw[key])] as const);
  return entries.some(([, value]) => value == null)
    ? null
    : Object.fromEntries(entries.map(([key, value]) => [key, Math.round(value as number)])) as Record<K, number>;
}

function collectionCard(value: unknown): GradingCollectionCard | null {
  const row = candidate(value);
  const nineUsd = numOrNull(recordOrNull(value)?.nineUsd);
  if (!row || row.rawPriceUsd == null || nineUsd == null) {
    return null;
  }
  const { answer: _answer, rawPriceUsd, ...card } = row;
  return { ...card, rawPriceUsd, nineUsd: Math.round(nineUsd) };
}

/** Null when any card is unreadable: its dollars would be missing from a table that must add up. */
function collectionCards(value: unknown): GradingCollectionCard[] | null {
  const cards = Array.isArray(value) ? value.map(collectionCard) : [null];
  return cards.every((item): item is GradingCollectionCard => item != null) ? cards : null;
}

function collectionPlan(value: unknown): GradingCollectionPlan | null {
  const raw = recordOrNull(value);
  const totals = raw && wholeNumbers(raw, ['todayUsd', 'sellForUsd', 'feesUsd', 'shippingUsd', 'keepUsd']);
  const worth = collectionCards(raw?.worth);
  const tenOnly = collectionCards(raw?.tenOnly);
  const notWorth = collectionCards(raw?.notWorth);
  return totals && worth && tenOnly && notWorth ? { worth, tenOnly, notWorth, ...totals } : null;
}

/** All or nothing: with any part missing the screen shows its older layout instead. */
function collection(value: unknown): GradingCollection | null {
  const raw = recordOrNull(value);
  const numbers = raw && wholeNumbers(raw, [
    'cardCount', 'leftOutCount', 'worthCount', 'tenOnlyCount', 'notWorthCount', 'sellAllUsd', 'gradeAllUsd', 'bestUsd',
  ]);
  if (!raw || !numbers) {
    return null;
  }
  const plan = raw.plan == null ? null : collectionPlan(raw.plan);
  return raw.plan != null && !plan ? null : { ...numbers, plan };
}

/** Null when the payload is unusable (no candidate list) or not in USD. */
export function parseGradingCandidatesPayload(value: unknown): GradingCandidates | null {
  const raw = recordOrNull(value);
  if (!raw || !Array.isArray(raw.candidates) || (str(raw.currencyCode)?.toUpperCase() ?? 'USD') !== 'USD') {
    return null;
  }
  const candidates = raw.candidates.map(candidate).filter((item): item is GradingCandidate => item != null);
  const total = countOrNull(raw.total) ?? candidates.length;
  return {
    headline: headline(raw.headline, total, candidates),
    tryFirst: tryFirst(raw.tryFirst),
    candidates,
    total,
    checks: parseGradingChecks(raw.checks),
    pending: raw.pending === true,
    collection: collection(raw.collection),
  };
}

/** Null when there is no answer in the payload. */
export function parseGradingCheckAnswerPayload(value: unknown): GradingCheckAnswerResponse | null {
  const raw = recordOrNull(value);
  const answer = parseGradingCheckAnswer(raw?.answer);
  return raw && answer ? { answer, checks: parseGradingChecks(raw.checks) } : null;
}
