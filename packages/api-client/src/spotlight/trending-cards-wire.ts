import {
  CARD_GAMES,
  DEFAULT_CARD_GAME,
  type CardGame,
  type TrendingCard,
  type TrendingCardsParams,
  type TrendingCardsPayload,
  type TrendingDirection,
  type TrendingWindow,
} from './types';

/*
  Wire mapping + offline fixture for GET /api/v1/market/trending. Lists
  default to [], numbers are coerced, strings default to null. A row without
  a cardId or finite prices is skipped, never thrown; non-USD rows are dropped
  (never show yen).
*/

type Raw = Record<string, unknown>;

const TRENDING_WINDOWS: readonly TrendingWindow[] = ['1d', '7d', '30d'];
const TRENDING_DIRECTIONS: readonly TrendingDirection[] = ['rising', 'falling'];
export const TRENDING_CARDS_MAX_LIMIT = 50;

function str(value: unknown): string | null {
  return value != null && value !== '' ? String(value) : null;
}

function finite(value: unknown): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function normalizeTrendingCardsParams(params: TrendingCardsParams = {}): Required<TrendingCardsParams> {
  const limit = Math.trunc(finite(params.limit) ?? TRENDING_CARDS_MAX_LIMIT);
  return {
    direction: params.direction ?? 'rising',
    window: params.window ?? '7d',
    game: params.game ?? 'pokemon',
    limit: Math.min(TRENDING_CARDS_MAX_LIMIT, Math.max(1, limit)),
  };
}

function parseTrendingCard(raw: unknown): TrendingCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Raw;
  const cardId = str(item.cardId);
  const priceNow = finite(item.priceNow);
  const pricePrev = finite(item.pricePrev);
  const changePercent = finite(item.changePercent);
  if (!cardId || priceNow == null || pricePrev == null || changePercent == null) return null;
  const currency = (str(item.currencyCode) ?? 'USD').toUpperCase();
  if (currency !== 'USD') return null;
  const game = str(item.game);
  return {
    cardId,
    game: game && (CARD_GAMES as readonly string[]).includes(game) ? (game as CardGame) : DEFAULT_CARD_GAME,
    name: str(item.name) ?? '',
    number: str(item.number),
    setName: str(item.setName),
    imageUrl: str(item.imageUrl),
    priceNow,
    pricePrev,
    changePercent,
    currencyCode: 'USD',
    setReleaseDate: str(item.setReleaseDate),
  };
}

export function parseTrendingCardsPayload(
  raw: unknown,
  fallback: TrendingCardsParams = {},
): TrendingCardsPayload {
  const defaults = normalizeTrendingCardsParams(fallback);
  const body = raw && typeof raw === 'object' ? (raw as Raw) : {};
  const window = str(body.window) as TrendingWindow | null;
  const direction = str(body.direction) as TrendingDirection | null;
  const items = (Array.isArray(body.items) ? body.items : [])
    .map(parseTrendingCard)
    .filter((item): item is TrendingCard => item != null);
  return {
    computedAt: str(body.computedAt) ?? '',
    window: window && TRENDING_WINDOWS.includes(window) ? window : defaults.window,
    direction: direction && TRENDING_DIRECTIONS.includes(direction) ? direction : defaults.direction,
    game: str(body.game) ?? defaults.game,
    items,
  };
}

const IMG = 'https://images.pokemontcg.io';

function fixture(
  cardId: string,
  name: string,
  number: string,
  setName: string,
  setReleaseDate: string,
  pricePrev: number,
  priceNow: number,
): TrendingCard {
  const [setId, num] = cardId.split('-');
  return {
    cardId,
    game: 'pokemon',
    name,
    number,
    setName,
    imageUrl: `${IMG}/${setId}/${num}.png`,
    priceNow,
    pricePrev,
    changePercent: Math.round(((priceNow - pricePrev) / pricePrev) * 1000) / 10,
    currencyCode: 'USD',
    setReleaseDate,
  };
}

// Offline fixture for the mock repository: rising largest-gain first,
// falling largest-drop first, all >= $20, USD only.
export const mockTrendingRising: TrendingCard[] = [
  fixture('sv8pt5-161', 'Umbreon ex', '161/131', 'Prismatic Evolutions', '2025-01-17', 980.0, 1189.5),
  fixture('swsh7-215', 'Umbreon VMAX', '215/203', 'Evolving Skies', '2021-08-27', 1420.0, 1680.25),
  fixture('sv3pt5-199', 'Charizard ex', '199/165', '151', '2023-09-22', 214.0, 248.9),
  fixture('base1-4', 'Charizard', '4/102', 'Base', '1999-01-09', 410.0, 452.1),
  fixture('sv4pt5-232', 'Mew ex', '232/091', 'Paldean Fates', '2024-01-26', 38.0, 41.6),
];

export const mockTrendingFalling: TrendingCard[] = [
  fixture('sv7-175', 'Terapagos ex', '175/142', 'Stellar Crown', '2024-09-13', 96.0, 71.2),
  fixture('sv6-211', 'Greninja ex', '211/167', 'Twilight Masquerade', '2024-05-24', 168.0, 139.5),
  fixture('sv5-162', 'Iron Valiant ex', '162/162', 'Temporal Forces', '2024-03-22', 31.0, 26.75),
  fixture('swsh12pt5-GG70', 'Giratina VSTAR', 'GG70/GG70', 'Crown Zenith', '2023-01-20', 102.0, 94.3),
];

export function mockTrendingCardsPayload(params: TrendingCardsParams = {}): TrendingCardsPayload {
  const query = normalizeTrendingCardsParams(params);
  const source = query.direction === 'falling' ? mockTrendingFalling : mockTrendingRising;
  const items = query.game === 'all' || query.game === 'pokemon' ? source.slice(0, query.limit) : [];
  return {
    computedAt: new Date(0).toISOString(),
    window: query.window,
    direction: query.direction,
    game: query.game,
    items,
  };
}
