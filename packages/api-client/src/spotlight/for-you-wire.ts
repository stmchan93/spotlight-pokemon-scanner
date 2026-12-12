import { CARD_GAMES, DEFAULT_CARD_GAME, type CardGame } from './types';

/*
  Wire mapping + offline fixture for GET /api/v1/me/for-you (backend/for_you.py).
  Tolerant: a row without a cardId or a finite USD price is dropped; non-USD
  rows are dropped (never show yen). No AI text: rank + price movement only.
*/

export type ForYouMode = 'all' | 'dipping' | 'rising';

/** Why the list is empty: the client falls back to TRENDING CARDS. */
export type ForYouEmptyReason = 'guest' | 'empty_collection' | 'no_suggestions' | 'disabled';

export type ForYouCard = {
  rank: number;
  cardId: string;
  game: CardGame;
  name: string;
  number: string | null;
  setName: string | null;
  imageUrl: string | null;
  /** USD. */
  priceNow: number;
  currencyCode: 'USD';
  /** Price vs its 30-day average, signed percent; null = not enough history. */
  changePercent30d: number | null;
  changePercent7d: number | null;
  averagePrice30d: number | null;
};

export type ForYouParams = {
  mode?: ForYouMode;
  limit?: number;
  cursor?: string | null;
};

export type ForYouPayload = {
  /** False when the server flag is off (404): treat as "no suggestions". */
  enabled: boolean;
  mode: ForYouMode;
  reason: ForYouEmptyReason | null;
  computedAt: string | null;
  total: number;
  items: ForYouCard[];
  nextCursor: string | null;
};

export const FOR_YOU_MODES: readonly ForYouMode[] = ['dipping', 'rising', 'all'];
export const FOR_YOU_MAX_LIMIT = 60;

type Raw = Record<string, unknown>;

function str(value: unknown): string | null {
  return value != null && value !== '' ? String(value) : null;
}

function finite(value: unknown): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function normalizeForYouParams(params: ForYouParams = {}): { mode: ForYouMode; limit: number; cursor: string | null } {
  const limit = Math.trunc(finite(params.limit) ?? 20);
  return {
    mode: params.mode && (FOR_YOU_MODES as readonly string[]).includes(params.mode) ? params.mode : 'all',
    limit: Math.min(FOR_YOU_MAX_LIMIT, Math.max(1, limit)),
    cursor: params.cursor ?? null,
  };
}

function parseForYouCard(raw: unknown, index: number): ForYouCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Raw;
  const cardId = str(item.cardId);
  const priceNow = finite(item.priceNow);
  if (!cardId || priceNow == null) return null;
  if ((str(item.currencyCode) ?? 'USD').toUpperCase() !== 'USD') return null;
  const game = str(item.game);
  return {
    rank: finite(item.rank) ?? index + 1,
    cardId,
    game: game && (CARD_GAMES as readonly string[]).includes(game) ? (game as CardGame) : DEFAULT_CARD_GAME,
    name: str(item.name) ?? '',
    number: str(item.number),
    setName: str(item.setName),
    imageUrl: str(item.imageUrl),
    priceNow,
    currencyCode: 'USD',
    changePercent30d: finite(item.changePercent30d),
    changePercent7d: finite(item.changePercent7d),
    averagePrice30d: finite(item.averagePrice30d),
  };
}

const REASONS: readonly ForYouEmptyReason[] = ['guest', 'empty_collection', 'no_suggestions', 'disabled'];

export function parseForYouPayload(raw: unknown, fallbackMode: ForYouMode = 'all'): ForYouPayload {
  const body = raw && typeof raw === 'object' ? (raw as Raw) : {};
  const mode = str(body.mode) as ForYouMode | null;
  const reason = str(body.reason) as ForYouEmptyReason | null;
  const items = (Array.isArray(body.items) ? body.items : [])
    .map(parseForYouCard)
    .filter((item): item is ForYouCard => item != null);
  return {
    enabled: body.enabled !== false,
    mode: mode && (FOR_YOU_MODES as readonly string[]).includes(mode) ? mode : fallbackMode,
    reason: reason && REASONS.includes(reason) ? reason : null,
    computedAt: str(body.computedAt),
    total: finite(body.total) ?? items.length,
    items,
    nextCursor: str(body.nextCursor),
  };
}

export function disabledForYouPayload(mode: ForYouMode = 'all'): ForYouPayload {
  return { enabled: false, mode, reason: 'disabled', computedAt: null, total: 0, items: [], nextCursor: null };
}

const IMG = 'https://images.pokemontcg.io';

function fixture(
  cardId: string,
  name: string,
  number: string,
  setName: string,
  priceNow: number,
  changePercent30d: number | null,
): Omit<ForYouCard, 'rank'> {
  const [setId, num] = cardId.split('-');
  return {
    cardId,
    game: 'pokemon',
    name,
    number,
    setName,
    imageUrl: `${IMG}/${setId}/${num}.png`,
    priceNow,
    currencyCode: 'USD',
    changePercent30d,
    changePercent7d: changePercent30d == null ? null : Math.round(changePercent30d * 4) / 10,
    averagePrice30d: changePercent30d == null ? null : Math.round((priceNow / (1 + changePercent30d / 100)) * 100) / 100,
  };
}

// Offline fixture, best fit first. Moves are vs the 30-day average.
export const mockForYouCards: Omit<ForYouCard, 'rank'>[] = [
  fixture('sv8pt5-75', 'Eevee ex', '75/131', 'Prismatic Evolutions', 42.0, -18.2),
  fixture('swsh7-205', 'Leafeon V', '205/203', 'Evolving Skies', 12.4, -9.1),
  fixture('sv3pt5-25', 'Pikachu', '25/165', '151', 8.1, 6.3),
  fixture('swsh12pt5-GG44', 'Lugia V', 'GG44/GG70', 'Crown Zenith', 96.0, 12.0),
  fixture('sv4pt5-232', 'Mew ex', '232/091', 'Paldean Fates', 41.6, null),
  fixture('sv7-175', 'Terapagos ex', '175/142', 'Stellar Crown', 71.2, -4.4),
];

function mockModeScore(card: Omit<ForYouCard, 'rank'>, index: number, mode: ForYouMode): number | null {
  const fit = 1 - index * 0.1;
  const move = card.changePercent30d;
  if (mode === 'all') return fit;
  if (move == null) return null;
  if (mode === 'dipping') return move <= -3 ? fit * Math.min(1, -move / 30) : null;
  return move >= 3 ? fit * Math.min(1, move / 30) : null;
}

export function mockForYouPayload(params: ForYouParams = {}, dismissed: ReadonlySet<string> = new Set()): ForYouPayload {
  const query = normalizeForYouParams(params);
  const ranked = mockForYouCards
    .map((card, index) => ({ card, score: mockModeScore(card, index, query.mode) }))
    .filter((entry): entry is { card: Omit<ForYouCard, 'rank'>; score: number } => entry.score != null && !dismissed.has(entry.card.cardId))
    .sort((a, b) => b.score - a.score);
  const offset = Math.max(0, Number(query.cursor ?? 0) || 0);
  const page = ranked.slice(offset, offset + query.limit).map((entry, index) => ({ ...entry.card, rank: offset + index + 1 }));
  const next = offset + query.limit;
  return {
    enabled: true,
    mode: query.mode,
    reason: ranked.length > 0 ? null : 'no_suggestions',
    computedAt: new Date(0).toISOString(),
    total: ranked.length,
    items: page,
    nextCursor: next < ranked.length ? String(next) : null,
  };
}
