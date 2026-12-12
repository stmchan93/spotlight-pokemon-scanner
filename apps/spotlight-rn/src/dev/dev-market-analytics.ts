import {
  CARD_GAMES,
  gameDisplayName,
  type CardGame,
  type CardPricePosition,
  type CardPricePositionQuery,
  type MarketAnalytics,
  type MarketCardMove,
  type MarketCardTile,
  type MarketHeatmapSet,
  type MarketHeatmapSetCard,
  type MarketHeatmapTile,
  type MarketIndex,
  type MarketPoint,
  type MarketSetCard,
  type MarketSetCards,
  type MarketSetPerformance,
  type MarketSetStats,
  type MarketSetSearchHit,
  type MarketSetSearchResult,
  type MarketWindow,
  type MarketYourMovers,
} from '@spotlight/api-client';

/**
 * Dense, deterministic Market Analytics fixtures for the dev screen host and UI
 * tests: ~26 Pokémon sets (enough to exercise the treemap's labelled and
 * unlabelled tiles), per-set card zooms, thin games (Riftbound one set, Gundam
 * none), and nulls where the backend may send them. The stock mock repository
 * keeps the backend's small fixture (`mockMarketAnalytics`).
 */

const cdn = 'https://images.pokemontcg.io';
const AS_OF = '2026-11-22';

const WINDOW_DAYS: Record<MarketWindow, number> = { '7d': 7, '30d': 30, '90d': 90, '1y': 365 };
// The backend's honest window names (docs/market-analytics-2026-11-23.md).
const WINDOW_LABELS: Record<MarketWindow, string> = {
  '7d': 'past week',
  '30d': 'past 30 days',
  '90d': 'past 90 days',
  '1y': 'past year',
};
const WINDOW_SCALE: Record<MarketWindow, number> = { '7d': 0.35, '30d': 1, '90d': 1.8, '1y': 3.2 };

/** djb2 → [0, 1). */
function unit(seed: string): number {
  let hash = 5381;
  for (let index = 0; index < seed.length; index += 1) {
    hash = ((hash << 5) + hash + seed.charCodeAt(index)) >>> 0;
  }
  return (hash % 10_000) / 10_000;
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function isoDaysBefore(end: string, days: number): string {
  const date = new Date(`${end}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function series(seed: string, start: number, end: number, days: number): MarketPoint[] {
  const step = days > 45 ? 3 : 1;
  const count = Math.floor(days / step) + 1;
  return Array.from({ length: count }, (_, index) => {
    const t = index / (count - 1);
    const wobble = index === 0 || index === count - 1 ? 0 : (unit(`${seed}:${index}`) - 0.5) * 0.008;
    return {
      date: isoDaysBefore(AS_OF, (count - 1 - index) * step),
      value: round((start + (end - start) * t) * (1 + wobble)),
    };
  });
}

// Market Index year paths (base-100 levels a year ago -> today); Gundam has none.
const INDEX_YEAR: Partial<Record<CardGame, readonly [number, number]>> = {
  pokemon: [108.1, 218.6],
  onepiece: [100, 142.3],
  lorcana: [100, 91.4],
  riftbound: [100, 88.2],
};
const INDEX_POINTS = 60;

function indexFor(game: CardGame, window: MarketWindow): MarketIndex | null {
  const year = INDEX_YEAR[game];
  if (!year) {
    return null;
  }
  const [from, to] = year;
  const daily = Array.from({ length: 366 }, (_, index) => {
    const t = index / 365;
    const wobble = index === 0 || index === 365 ? 0 : Math.sin(index / 9) * 0.035 + (unit(`${game}:idx:${index}`) - 0.5) * 0.012;
    return { date: isoDaysBefore(AS_OF, 365 - index), value: round(from * (to / from) ** t * (1 + wobble)) };
  });
  const slice = daily.slice(daily.length - 1 - WINDOW_DAYS[window]);
  const step = Math.max(1, Math.ceil(slice.length / INDEX_POINTS));
  const points = slice.filter((_, index) => index % step === 0 || index === slice.length - 1);
  const values = slice.map((point) => point.value);
  const first = slice[0].value;
  const last = slice[slice.length - 1].value;
  return {
    name: `${gameDisplayName(game)} Market Index`,
    points,
    value: last,
    changePct: round(((last - first) / first) * 100),
    rangeLow: Math.min(...values),
    rangeHigh: Math.max(...values),
    basketSize: 100,
    rebalancedOn: '2026-11-01',
  };
}

type SetSeed = { setId: string; name: string; totalValueUsd: number; changePct: number; cardCount: number };

function seeds(rows: readonly (readonly [string, string, number, number, number])[]): SetSeed[] {
  return rows.map(([setId, name, totalValueUsd, changePct, cardCount]) => ({ setId, name, totalValueUsd, changePct, cardCount }));
}

const SETS_BY_GAME: Partial<Record<CardGame, SetSeed[]>> = {
  pokemon: seeds([
    ['sv3pt5', '151', 4_820_000, 6.4, 207],
    ['sv8pt5', 'Prismatic Evolutions', 4_150_000, -8.2, 180],
    ['swsh7', 'Evolving Skies', 3_960_000, 3.1, 237],
    ['base1', 'Base Set', 3_400_000, 1.2, 102],
    ['sv4pt5', 'Paldean Fates', 1_980_000, -2.4, 245],
    ['swsh12pt5', 'Crown Zenith', 1_720_000, 4.8, 230],
    ['sv6', 'Twilight Masquerade', 1_310_000, -5.6, 226],
    ['sv8', 'Surging Sparks', 1_480_000, 11.9, 252],
    ['neo1', 'Neo Genesis', 1_120_000, 0.3, 111],
    ['swsh11', 'Lost Origin', 980_000, 2.2, 247],
    ['sv7', 'Stellar Crown', 760_000, -12.7, 175],
    ['sv5', 'Temporal Forces', 690_000, -3.3, 218],
    ['base2', 'Jungle', 640_000, 0.8, 64],
    ['sv9', 'Journey Together', 610_000, 17.4, 190],
    ['swsh9', 'Brilliant Stars', 540_000, 1.9, 216],
    ['sv2', 'Paldea Evolved', 480_000, -0.4, 279],
    ['base3', 'Fossil', 430_000, -1.1, 62],
    ['sv10', 'Destined Rivals', 820_000, 22.6, 244],
    ['ecard1', 'Expedition', 390_000, 4.1, 165],
    ['sv1', 'Scarlet & Violet', 310_000, -6.9, 258],
    ['swsh10', 'Astral Radiance', 280_000, 0.1, 246],
    ['sm12', 'Cosmic Eclipse', 520_000, 7.6, 271],
    ['sv6pt5', 'Shrouded Fable', 210_000, -9.8, 99],
    ['gym1', 'Gym Heroes', 190_000, 2.7, 132],
    ['sm7', 'Celestial Storm', 150_000, -0.2, 183],
    ['xy12', 'Evolutions', 360_000, 3.6, 113],
  ]),
  onepiece: seeds([
    ['op01', 'Romance Dawn', 1_240_000, 4.2, 154],
    ['op05', 'Awakening of the New Era', 980_000, -3.1, 154],
    ['op09', 'Emperors in the New World', 860_000, 9.8, 156],
    ['eb01', 'Memorial Collection', 420_000, -1.6, 80],
    ['op02', 'Paramount War', 390_000, 0.4, 154],
    ['op07', '500 Years in the Future', 340_000, -7.4, 152],
    ['op06', 'Wings of the Captain', 300_000, 2.8, 150],
    ['st13', 'The Three Brothers', 120_000, 13.3, 19],
  ]),
  lorcana: seeds([
    ['1', 'The First Chapter', 520_000, -2.2, 216],
    ['5', 'Shimmering Skies', 310_000, 5.1, 222],
    ['4', "Ursula's Return", 260_000, -4.6, 222],
    ['7', 'Archazia’s Island', 240_000, 8.9, 222],
  ]),
  riftbound: seeds([['ogn', 'Origins', 84_000, -1.8, 298]]),
};

function scaledChange(seed: SetSeed, window: MarketWindow): number {
  return round(seed.changePct * WINDOW_SCALE[window] + (unit(`${seed.setId}:${window}`) - 0.5) * 0.6, 1);
}

function card(game: CardGame, setId: string, number: string, name: string, setName: string): MarketCardTile {
  return { cardId: `${setId}-${number}`, name, setName, number, imageUrl: `${cdn}/${setId}/${number}.png`, game, variant: null };
}

export function buildDevMarketAnalytics(
  game: CardGame,
  window: MarketWindow,
  options: { includeYou?: boolean } = {},
): MarketAnalytics {
  const days = WINDOW_DAYS[window];
  const scale = WINDOW_SCALE[window];
  const sets = SETS_BY_GAME[game] ?? [];
  const heatmap: MarketHeatmapTile[] = sets.map((seed) => ({
    setId: seed.setId,
    name: seed.name,
    logoUrl: `${cdn}/${seed.setId}/logo.png`,
    game,
    totalValueUsd: seed.totalValueUsd,
    // One set with no comparable history: the backend sends null.
    changePct: seed.setId === 'gym1' ? null : scaledChange(seed, window),
    cardCount: seed.cardCount,
  }));

  const totalValue = sets.reduce((sum, seed) => sum + seed.totalValueUsd, 0);
  const weighted = totalValue > 0
    ? heatmap.reduce((sum, tile) => sum + (tile.changePct ?? 0) * tile.totalValueUsd, 0) / totalValue
    : 0;
  const changePct = sets.length ? round(weighted, 1) : null;
  const cardTotal = sets.reduce((sum, seed) => sum + seed.cardCount, 0);
  const upShare = sets.length ? Math.min(0.8, Math.max(0.2, 0.5 + (changePct ?? 0) / 20)) : 0;
  const up = Math.round(cardTotal * upShare);
  const down = Math.round(cardTotal * (1 - upShare) * 0.8);
  const flat = Math.max(0, cardTotal - up - down);

  const movers = heatmap.filter((tile) => tile.changePct != null) as (MarketHeatmapTile & { changePct: number })[];
  const byChange = [...movers].sort((a, b) => b.changePct - a.changePct);
  const toMove = (tile: MarketHeatmapTile & { changePct: number }) => ({
    setId: tile.setId,
    name: tile.name,
    logoUrl: tile.logoUrl,
    game,
    changePct: tile.changePct,
    ...devSetStats(game, tile.setId, window),
  });

  const pokemon = game === 'pokemon';
  const p = (setId: string, number: string, name: string, setName: string) => card(game, setId, number, name, setName);

  const bargains = pokemon
    ? [
        { tile: p('sv8pt5', '156', 'Sylveon ex', 'Prismatic Evolutions'), price: 318, low: 296, high: 512 },
        { tile: p('swsh7', '215', 'Umbreon VMAX', 'Evolving Skies'), price: 1_240, low: 1_180, high: 1_690 },
        { tile: p('sv7', '170', 'Terapagos ex', 'Stellar Crown'), price: 64.5, low: 61, high: 118 },
        { tile: p('sv6', '214', 'Greninja ex', 'Twilight Masquerade'), price: 189.99, low: 172, high: 260 },
        { tile: p('sv8pt5', '155', 'Espeon ex', 'Prismatic Evolutions'), price: 142, low: 128, high: 214 },
        { tile: p('swsh11', '186', 'Giratina V', 'Lost Origin'), price: 412, low: 380, high: 530 },
      ].map(({ tile, price, low, high }, index) => ({
        ...tile,
        priceUsd: price,
        changePct: index === 4 ? null : round(-((high - price) / high) * 40 * scale, 1),
        position: { lowUsd: low, highUsd: high, percentile: Math.round(((price - low) / (high - low)) * 100) },
      }))
    : [];

  const breakingOut = pokemon
    ? [
        { tile: p('sv10', '230', "Ethan's Ho-Oh ex", 'Destined Rivals'), price: 214, prev: 188, pct: 18.2 },
        { tile: p('sv8', '238', 'Pikachu ex', 'Surging Sparks'), price: 486, prev: 452, pct: 9.4 },
        { tile: p('sv9', '173', "Lillie's Clefairy ex", 'Journey Together'), price: 129.5, prev: 104, pct: 27.6 },
        { tile: p('sv3pt5', '199', 'Charizard ex', '151'), price: 612, prev: 590, pct: 6.1 },
        { tile: p('sv4', '249', 'Iron Valiant ex', 'Paradox Rift'), price: 41.25, prev: null, pct: 14.9 },
      ].map(({ tile, price, prev, pct }) => {
        const changed = round(pct * scale, 1);
        return {
          ...tile,
          priceUsd: price,
          changePct: changed,
          previousHighUsd: prev,
          sparkline: series(tile.cardId, price / (1 + changed / 100), price, Math.min(days, 30)),
        };
      })
    : game === 'onepiece'
      ? [{
          ...card(game, 'op09', '118', 'Monkey.D.Luffy', 'Emperors in the New World'),
          imageUrl: null,
          variant: 'Manga',
          priceUsd: 1_820,
          changePct: round(12.4 * scale, 1),
          previousHighUsd: 1_640,
          sparkline: series('op09-118', 1_620, 1_820, Math.min(days, 30)),
        }]
      : [];

  const grading = pokemon
    ? [
        { tile: p('sv3pt5', '199', 'Charizard ex', '151'), raw: 612, psa10: 1_480, owned: true },
        { tile: p('swsh7', '215', 'Umbreon VMAX', 'Evolving Skies'), raw: 1_240, psa10: 3_150, owned: false },
        { tile: p('sv3pt5', '205', 'Mew ex', '151'), raw: 38, psa10: 205, owned: true },
        { tile: p('swsh7', '218', 'Rayquaza VMAX', 'Evolving Skies'), raw: 520, psa10: 1_190, owned: false },
        { tile: p('swsh12', '186', 'Lugia V', 'Silver Tempest'), raw: 180, psa10: 455, owned: false },
      ].map(({ tile, raw, psa10, owned }) => ({
        ...tile, rawUsd: raw, psa10Usd: psa10, feeUsd: 30, netGainUsd: Math.round(psa10 - raw - 30), owned,
      }))
    : [];

  // Card movers: 20 each way for Pokémon, a short list for One Piece, none elsewhere.
  const moverPool: MarketCardTile[] = pokemon
    ? Array.from({ length: 40 }, (_, index) => {
        const seed = sets[index % sets.length];
        return p(seed.setId, String(150 + index), CARD_NAMES[index % CARD_NAMES.length], seed.name);
      })
    : game === 'onepiece'
      ? sets.slice(0, 6).map((seed, index) => card(game, seed.setId, String(100 + index), CARD_NAMES[index], seed.name))
      : [];
  const toCardMove = (tile: MarketCardTile, index: number, sign: 1 | -1): MarketCardMove => {
    const priceUsd = round(12 + unit(`${tile.cardId}:price`) * 900);
    const changePct = round(sign * (42 - index * 1.9) * Math.min(scale, 1.6), 2);
    const thenPriceUsd = round(priceUsd / (1 + changePct / 100));
    return { ...tile, priceUsd, thenPriceUsd, changePct, changeUsd: round(priceUsd - thenPriceUsd) };
  };
  const half = Math.ceil(moverPool.length / 2);
  const cardsRising = moverPool.slice(0, Math.min(half, 20)).map((tile, index) => toCardMove(tile, index, 1));
  const cardsFalling = moverPool.slice(half, half + 20).map((tile, index) => toCardMove(tile, index, -1));

  const yourMovers: MarketYourMovers | null = options.includeYou !== false && pokemon
    ? {
        gainers: [
          { ...p('sv3pt5', '199', 'Charizard ex', '151'), quantity: 2, priceUsd: 612, changeUsd: round(44 * scale), changePct: round(3.7 * scale) },
          { ...p('sv8', '238', 'Pikachu ex', 'Surging Sparks'), quantity: 1, priceUsd: 486, changeUsd: round(22 * scale), changePct: round(4.7 * scale) },
          { ...p('sv3pt5', '205', 'Mew ex', '151'), quantity: 3, priceUsd: 38, changeUsd: round(6 * scale), changePct: round(5.6 * scale) },
        ],
        losers: [
          { ...p('sv8pt5', '156', 'Sylveon ex', 'Prismatic Evolutions'), quantity: 1, priceUsd: 318, changeUsd: round(-8 * scale), changePct: round(-2.5 * scale) },
          { ...p('sv7', '170', 'Terapagos ex', 'Stellar Crown'), quantity: 2, priceUsd: 64.5, changeUsd: round(-5.5 * scale), changePct: round(-4.1 * scale) },
        ],
      }
    : null;

  const indexValueUsd = sets.length ? Math.round(totalValue) : null;
  const yourChange = changePct != null ? round(changePct + (pokemon ? 1.9 : -2.3) * scale, 1) : null;

  return {
    game,
    window,
    windowLabel: WINDOW_LABELS[window],
    asOf: AS_OF,
    pulse: {
      changePct,
      indexValueUsd,
      breadth: { up, down, flat, upPct: cardTotal ? round((up / cardTotal) * 100, 1) : null },
      sparkline: indexValueUsd != null && changePct != null
        ? series(`${game}:index`, indexValueUsd / (1 + changePct / 100), indexValueUsd, days)
        : [],
      index: indexFor(game, window),
    },
    you: options.includeYou !== false && sets.length > 0
      ? {
          changePct: yourChange,
          valueUsd: pokemon ? 14_382.5 : 1_210,
          marketChangePct: changePct,
          beatsMarket: yourChange != null && changePct != null ? yourChange > changePct : null,
        }
      : null,
    heatmap,
    bargains,
    breakingOut,
    setsRising: byChange.filter((tile) => tile.changePct > 0).slice(0, 20).map(toMove),
    setsFalling: [...byChange].reverse().filter((tile) => tile.changePct < 0).slice(0, 20).map(toMove),
    cardsRising,
    cardsFalling,
    yourMovers,
    grading,
  };
}

const CARD_NAMES = [
  'Charizard ex', 'Pikachu', 'Mewtwo', 'Gengar', 'Umbreon', 'Eevee', 'Snorlax', 'Lugia', 'Rayquaza', 'Gardevoir ex',
  'Dragonite', 'Gyarados', 'Alakazam', 'Blastoise', 'Venusaur', 'Mew', 'Lucario', 'Greninja', 'Sylveon', 'Espeon',
  'Arcanine', 'Lapras', 'Jigglypuff', 'Psyduck', 'Bulbasaur', 'Squirtle', 'Charmander', 'Machamp', 'Zapdos', 'Moltres',
  'Articuno', 'Ditto', 'Magikarp', 'Togepi', 'Tyranitar', 'Scizor',
];

export function buildDevMarketHeatmapSet(game: CardGame, setId: string, window: MarketWindow): MarketHeatmapSet | null {
  const seed = (SETS_BY_GAME[game] ?? []).find((candidate) => candidate.setId === setId);
  if (!seed) {
    return null;
  }
  const setChange = scaledChange(seed, window);
  const count = Math.min(36, Math.max(8, Math.round(seed.cardCount / 7)));
  const cards: MarketHeatmapSetCard[] = Array.from({ length: count }, (_, index) => {
    const number = String(Math.round(seed.cardCount * (1 - index / count)));
    const r = unit(`${setId}:${index}`);
    return {
      ...card(game, setId, number, CARD_NAMES[(index + seed.name.length) % CARD_NAMES.length], seed.name),
      // A long tail: a few chase cards hold most of the value.
      priceUsd: round(Math.max(1.5, 900 * Math.pow(0.82, index) * (0.7 + r * 0.6))),
      changePct: index === 5
        ? null
        : round(setChange + (unit(`${setId}:${index}:${window}`) - 0.5) * 24 * WINDOW_SCALE[window], 1),
    };
  });
  return { setId, name: seed.name, window, windowLabel: WINDOW_LABELS[window], cards };
}

/** A stable 90-day range per printing/condition/grade. */
export function buildDevCardPricePosition(query: CardPricePositionQuery): CardPricePosition | null {
  if (!query.cardId) {
    return null;
  }
  const key = [query.cardId, query.variant, query.condition, query.grader, query.grade].join('|');
  const graded = Boolean(query.grader && query.grader !== 'Raw');
  const base = (graded ? 420 : 48) * (0.5 + unit(key));
  const lowUsd = round(base * 0.78);
  const highUsd = round(base * 1.34);
  const percentile = Math.round(unit(`${key}:p`) * 100);
  return {
    currentUsd: round(lowUsd + ((highUsd - lowUsd) * percentile) / 100),
    lowUsd,
    highUsd,
    percentile,
    windowLabel: 'past 90 days',
  };
}

/** A set's performance for the Market tab's zoomed set (null for an unknown set, like the 404). */
export function buildDevMarketSetPerformance(
  game: CardGame,
  setId: string,
  window: MarketWindow,
): MarketSetPerformance | null {
  const seed = (SETS_BY_GAME[game] ?? []).find((candidate) => candidate.setId === setId);
  const zoom = buildDevMarketHeatmapSet(game, setId, window);
  if (!seed || !zoom) {
    return null;
  }
  const fullSetChangePct = scaledChange(seed, window);
  const fullSetValueUsd = round(zoom.cards.reduce((sum, item) => sum + item.priceUsd, 0) * 6.5);
  const moves = zoom.cards
    .filter((item): item is typeof item & { changePct: number } => item.changePct != null && item.priceUsd >= 5)
    .map((item): MarketCardMove => {
      const thenPriceUsd = round(item.priceUsd / (1 + item.changePct / 100));
      return { ...item, thenPriceUsd, changePct: item.changePct, changeUsd: round(item.priceUsd - thenPriceUsd) };
    });
  const sorted = [...moves].sort((a, b) => b.changePct - a.changePct);
  const changes = sorted.map((item) => item.changePct);
  return {
    setId,
    game,
    name: seed.name,
    logoUrl: `${cdn}/${setId}/logo.png`,
    window,
    windowLabel: WINDOW_LABELS[window],
    asOf: AS_OF,
    fullSetValueUsd,
    fullSetChangePct,
    typicalChangePct: changes.length ? changes[Math.floor(changes.length / 2)] : null,
    pricedCardCount: Math.round(seed.cardCount * 0.94),
    cardCount: seed.cardCount,
    series: series(`${setId}:perf:${window}`, fullSetValueUsd / (1 + fullSetChangePct / 100), fullSetValueUsd, WINDOW_DAYS[window]),
    risers: sorted.filter((item) => item.changePct > 0).slice(0, 10),
    fallers: [...sorted].reverse().filter((item) => item.changePct < 0).slice(0, 10),
  };
}

const SET_CARD_RARITIES = ['Common', 'Uncommon', 'Rare', 'Double Rare', 'Illustration Rare', 'Special Illustration Rare'];

/**
 * Every card in a set for the set page's full list (null for an unknown set,
 * like the 404): a bulk tail under $1, a few chase cards, ~1 in 12 with no
 * window change and ~1 in 30 unpriced.
 */
export function buildDevMarketSetCards(game: CardGame, setId: string, window: MarketWindow): MarketSetCards | null {
  const seed = (SETS_BY_GAME[game] ?? []).find((candidate) => candidate.setId === setId);
  if (!seed) {
    return null;
  }
  const setChange = scaledChange(seed, window);
  const cards = Array.from({ length: seed.cardCount }, (_, index): MarketSetCard => {
    const number = String(index + 1);
    // Later numbers are the rarer printings, as in most sets.
    const tier = Math.min(SET_CARD_RARITIES.length - 1, Math.floor(Math.pow(index / seed.cardCount, 2.2) * SET_CARD_RARITIES.length));
    const r = unit(`${setId}:card:${number}`);
    const unpriced = unit(`${setId}:card:${number}:priced`) < 0.033;
    const noChange = unpriced || unit(`${setId}:card:${number}:${window}:null`) < 0.08;
    const priceUsd = unpriced ? null : round(tier === 0 ? 0.05 + r * 0.9 : 0.8 * Math.pow(3.1, tier) * (0.6 + r * 0.9));
    const changePct = noChange
      ? null
      : round(setChange + (unit(`${setId}:card:${number}:${window}`) - 0.5) * (tier === 0 ? 60 : 30) * WINDOW_SCALE[window], 1);
    const thenPriceUsd = priceUsd != null && changePct != null ? round(priceUsd / (1 + changePct / 100)) : null;
    return {
      ...card(game, setId, number, CARD_NAMES[(index * 7 + seed.name.length) % CARD_NAMES.length], seed.name),
      rarity: SET_CARD_RARITIES[tier],
      priceUsd,
      thenPriceUsd,
      changePct,
      changeUsd: priceUsd != null && thenPriceUsd != null ? round(priceUsd - thenPriceUsd) : null,
    };
  });
  return { setId, game, window, asOf: AS_OF, cards };
}

const SPARK_POINTS = 30;

/** The set's full-set value, move and a ≤ 30-point spark, from its performance fixture. */
function devSetStats(game: CardGame, setId: string, window: MarketWindow): MarketSetStats {
  const perf = buildDevMarketSetPerformance(game, setId, window);
  if (!perf || perf.fullSetValueUsd == null) {
    return { fullSetValueUsd: null, fullSetChangeUsd: null, fullSetChangePct: null, spark: [] };
  }
  const values = perf.series.map((point) => point.value);
  const stride = Math.max(1, Math.ceil(values.length / SPARK_POINTS));
  const spark = values.filter((_, index) => index % stride === 0 || index === values.length - 1);
  const start = values[0] ?? perf.fullSetValueUsd;
  return {
    fullSetValueUsd: perf.fullSetValueUsd,
    fullSetChangeUsd: perf.fullSetChangePct == null ? null : round(perf.fullSetValueUsd - start),
    fullSetChangePct: perf.fullSetChangePct,
    spark,
  };
}

/** GET /api/v1/market/sets/search for the dev host: every word in the name, the asked game first. */
export function buildDevMarketSetSearch(query: string, window: MarketWindow, game: CardGame): MarketSetSearchResult {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (query.trim().length < 2) {
    return { window, sets: [] };
  }
  const games = [game, ...CARD_GAMES.filter((each) => each !== game)];
  const sets = games.flatMap((each) => (SETS_BY_GAME[each] ?? [])
    .filter((seed) => words.every((word) => seed.name.toLowerCase().includes(word)))
    .map((seed): MarketSetSearchHit => {
      const perf = buildDevMarketSetPerformance(each, seed.setId, window);
      return {
        setId: seed.setId,
        game: each,
        name: seed.name,
        logoUrl: perf?.logoUrl ?? `${cdn}/${seed.setId}/logo.png`,
        releaseDate: null,
        cardCount: seed.cardCount,
        typicalChangePct: perf?.typicalChangePct ?? null,
        ...devSetStats(each, seed.setId, window),
      };
    }));
  return { window, sets: sets.slice(0, 20) };
}
