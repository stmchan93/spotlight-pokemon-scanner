// Wire helpers for natural-language search (POST /api/v1/assistant/search).
// Tolerant like assistant-wire: anything malformed reads as intent "plain", so
// the app falls back to its normal search.
import { parseMarketWindow, parseSparkValues } from './market-analytics-wire';
import {
  MARKET_WINDOWS,
  type CatalogSearchTrend,
  type MarketWindow,
  type SmartSearchChangeSort,
  type SmartSearchChip,
  type SmartSearchIntent,
  type SmartSearchInterpretation,
  type SmartSearchOwned,
  type SmartSearchRequest,
  type SmartSearchSort,
} from './types';

const INTENTS: readonly SmartSearchIntent[] = ['search', 'question', 'plain'];
const OWNED: readonly SmartSearchOwned[] = ['any', 'owned', 'not_owned'];
const SORTS: readonly SmartSearchSort[] = [
  'relevance', 'price_asc', 'price_desc', 'newest', 'change_desc', 'change_asc', 'change_movers',
];
const MAX_COUNT = 100;

export type SmartSearchWire = {
  intent: SmartSearchIntent;
  interpretation: SmartSearchInterpretation | null;
  chips: SmartSearchChip[];
  /** Raw card rows, the same shape /api/v1/cards/search returns. */
  rawResults: unknown[];
  nextCursor: string | null;
  /** `relaxed.message` when the server loosened an empty filter. */
  relaxedMessage: string | null;
};

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

export function parseSmartSearchInterpretation(value: unknown): SmartSearchInterpretation | null {
  const raw = record(value);
  const filter = raw ? record(raw.filter) : null;
  if (!raw || !filter) {
    return null;
  }
  const interpretation: SmartSearchInterpretation = {
    filter,
    owned: OWNED.includes(raw.owned as SmartSearchOwned) ? (raw.owned as SmartSearchOwned) : 'any',
    sort: SORTS.includes(raw.sort as SmartSearchSort) ? (raw.sort as SmartSearchSort) : 'relevance',
  };
  // Optional keys stay absent when missing, so the interpretation round-trips unchanged.
  if (MARKET_WINDOWS.includes(raw.window as MarketWindow)) {
    interpretation.window = raw.window as MarketWindow;
  }
  const count = typeof raw.count === 'number' ? Math.floor(raw.count) : Number.NaN;
  if (Number.isFinite(count) && count >= 1) {
    interpretation.count = Math.min(count, MAX_COUNT);
  }
  return interpretation;
}

export function isChangeSort(sort: SmartSearchSort | null | undefined): sort is SmartSearchChangeSort {
  return sort === 'change_desc' || sort === 'change_asc' || sort === 'change_movers';
}

function finiteOrNull(value: unknown): number | null {
  if (value == null || value === '' || typeof value === 'boolean') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** A result row's `trend`; null when absent or unusable. */
export function parseSearchResultTrend(value: unknown): CatalogSearchTrend | null {
  const raw = record(value);
  const changePct = raw ? finiteOrNull(raw.changePct) : null;
  if (!raw || changePct == null) {
    return null;
  }
  return {
    window: parseMarketWindow(raw.window),
    changePct,
    priceThenUsd: finiteOrNull(raw.priceThenUsd),
    priceNowUsd: finiteOrNull(raw.priceNowUsd),
    spark: parseSparkValues(raw.spark),
  };
}

export function parseSmartSearchResponse(body: unknown): SmartSearchWire {
  const raw = record(body);
  const intent = raw && INTENTS.includes(raw.intent as SmartSearchIntent) ? (raw.intent as SmartSearchIntent) : 'plain';
  const interpretation = raw ? parseSmartSearchInterpretation(raw.interpretation) : null;
  // A "search" without the interpretation it ran can't page or drop chips: treat it as plain.
  if (intent === 'search' && !interpretation) {
    return { chips: [], intent: 'plain', interpretation: null, nextCursor: null, rawResults: [], relaxedMessage: null };
  }
  const chips = (Array.isArray(raw?.chips) ? raw.chips : []).flatMap((item): SmartSearchChip[] => {
    const chip = record(item);
    const id = typeof chip?.id === 'string' ? chip.id : null;
    const label = typeof chip?.label === 'string' ? chip.label : null;
    const field = typeof chip?.field === 'string' ? chip.field : null;
    return id && label && field ? [{ field, id, label }] : [];
  });
  return {
    chips,
    intent,
    interpretation,
    nextCursor: typeof raw?.nextCursor === 'string' && raw.nextCursor ? raw.nextCursor : null,
    rawResults: Array.isArray(raw?.results) ? raw.results : [],
    relaxedMessage: typeof record(raw?.relaxed)?.message === 'string' ? (record(raw?.relaxed)?.message as string) : null,
  };
}

export function buildSmartSearchBody(request: SmartSearchRequest): Record<string, unknown> {
  return {
    game: request.game,
    ...(request.limit != null ? { limit: request.limit } : {}),
    ...(request.cursor ? { cursor: request.cursor } : {}),
    ...(request.interpretation ? { interpretation: request.interpretation } : { query: request.query }),
  };
}

/** The interpretation with one chip's field dropped; the server re-runs it without the model. */
export function removeSmartSearchChip(
  interpretation: SmartSearchInterpretation,
  chip: SmartSearchChip,
): SmartSearchInterpretation {
  if (chip.field === 'owned') {
    return { ...interpretation, owned: 'any' };
  }
  if (chip.field === 'sort' || chip.field === 'count' || chip.field === 'window') {
    const next: SmartSearchInterpretation = { ...interpretation };
    // The window only means something for a change sort.
    if (chip.field === 'sort') {
      next.sort = 'relevance';
      delete next.window;
    } else {
      delete next[chip.field];
    }
    return next;
  }
  const filter = { ...interpretation.filter };
  delete filter[chip.field];
  return { ...interpretation, filter };
}
