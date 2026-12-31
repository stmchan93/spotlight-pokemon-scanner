import {
  MockSpotlightRepository,
  buildWatchKey,
  type CardConditionHistory,
  type CardDetailRecord,
  type CardFavoriteEntry,
  type CardGame,
  type CardPriceTrendList,
  type CardPriceTrendMode,
  type CardPriceTrendRow,
  type CardRecentSalesQuery,
  type CardRecentSalesRecord,
  type CatalogSearchResult,
  type ExpansionRecord,
  type InventoryCardEntry,
  type PortfolioPerformance,
  type PortfolioPerformanceRow,
  type RarityBucket,
  type RawPricingMatrix,
  type SetProgress,
  type SimilarCards,
  type SpotlightRepository,
  type TopMovers,
  type CardPricePositionQuery,
  type MarketAnalyticsQuery,
  type MockGradingCandidatesFixtureName,
  type MarketHeatmapSetQuery,
  type MarketSetCardsQuery,
  type MarketSetPerformanceQuery,
  type MarketSetSearchQuery,
} from '@spotlight/api-client';

import {
  buildDevCardPricePosition,
  buildDevMarketAnalytics,
  buildDevMarketHeatmapSet,
  buildDevMarketSetCards,
  buildDevMarketSetPerformance,
  buildDevMarketSetSearch,
} from './dev-market-analytics';

import { devImageUriForUrl } from '@/dev/dev-fixtures';
import { devCollectorsWithoutHoldings } from '@/dev/dev-social-data';

/**
 * The repository behind dev screen routes: the stock in-memory mock (fixed
 * clock, seeded catalog/inventory) with two adjustments for reproducible
 * screenshots:
 *   - wishlist favorites are pre-seeded (the mock starts empty, which would
 *     screenshot the empty state)
 *   - every image URL in every result is rewritten to a bundled local asset,
 *     removing the images.pokemontcg.io network dependency
 */

// Fixed timestamps, not new Date(): setCardFavorite's wall-clock stamps can
// tie at millisecond resolution, which flips the wishlist's newest-first sort
// between reloads and breaks pixel reproducibility. Only cards present in
// mock-data's `mockCardDetails` resolve into favorite rows — others are
// silently dropped by the mock's getCardFavorites.
// Keyed by printing too: xyp-111 is watched twice (Holofoil + Reverse Holofoil)
// so the two-rows-for-one-card shape is on screen; null = main printing.
const seededFavorites: readonly [cardId: string, variant: string | null, favoritedAt: string][] = [
  ['mcdonalds25-21', null, '2026-04-21T18:12:00.000Z'],
  ['xyp-111', 'Holofoil', '2026-04-21T18:11:00.000Z'],
  ['xyp-111', 'Reverse Holofoil', '2026-04-21T18:10:30.000Z'],
  ['sm7-1', null, '2026-04-21T18:10:00.000Z'],
];

// Per-card favorite overrides so dev screenshots exercise every content SHAPE
// the Figma rows show — a graded (slab-framed, "PSA 10") row and a whole-dollar
// price (formatter drops the ".00") — not just the raw/cents happy path. That
// gap is exactly how the missing grade line and "$1,100.00" both slipped past
// the first sync.
// Keyed by watchKey first, then card id.
const devFavoriteOverrides: Record<string, Partial<CardFavoriteEntry>> = {
  'mcdonalds25-21': {
    conditionLabel: null,
    kind: 'graded',
    marketPrice: 1100,
    slabContext: { grade: '10', grader: 'PSA' },
    sinceAddedBaselinePrice: 1240.5,
    sinceAddedChangeAmount: -140.5,
    sinceAddedChangePercent: -11.33,
    sinceWatchedPoints: [1240.5, 1225, 1210, 1180.25, 1165, 1150, 1120, 1100],
    // 1M chart: sliding toward the $1,050 target.
    sparkPoints: [1210, 1205, 1198, 1201, 1185, 1172, 1180, 1166, 1150, 1158, 1141, 1132, 1125, 1130, 1118, 1110, 1112, 1104, 1098, 1100],
    sparkTrendPct: -9.09,
    change7dPct: -1.52,
    change30dPct: -9.09,
    // Close: within 10% of the target, moving toward it.
    targetPriceCents: 105000,
    target: {
      state: 'close',
      hitBy: null,
      direction: 'down',
      distanceUsd: 50,
      distancePct: 4.5,
      startPriceUsd: 1240.5,
      momentum30dUsd: -60,
      suggestions: [],
      cheapestListing: null,
    },
  },
  // Since-watched shapes: a climb above the watched price, and a near-flat
  // wobble around it.
  'sm7-1': {
    marketPrice: 12.4,
    sinceAddedBaselinePrice: 10.5,
    sinceAddedChangeAmount: 1.9,
    sinceAddedChangePercent: 18.1,
    sinceWatchedPoints: [10.5, 10.2, 9.9, 10.4, 11.1, 11.6, 12.0, 12.4],
    // 1M chart: climbing away from the $9 target.
    sparkPoints: [10.1, 10.0, 10.3, 10.2, 10.6, 10.5, 10.9, 11.2, 11.0, 11.4, 11.6, 11.5, 11.9, 12.1, 11.8, 12.0, 12.3, 12.2, 12.5, 12.4],
    sparkTrendPct: 22.77,
    change7dPct: 3.33,
    change30dPct: 22.77,
    // Far: moving away, with a live listing to tap.
    targetPriceCents: 900,
    target: {
      state: 'far',
      hitBy: null,
      direction: 'down',
      distanceUsd: 3.4,
      distancePct: 27.4,
      startPriceUsd: 10.5,
      momentum30dUsd: 1.9,
      suggestions: [],
      cheapestListing: {
        priceUsd: 11.25,
        url: 'https://www.ebay.com/itm/000000000000',
        source: 'ebay',
        seenAt: '2026-04-21T18:00:00.000Z',
      },
    },
  },
  'xyp-111|Holofoil': {
    marketPrice: 37.54,
    sinceAddedBaselinePrice: 37.2,
    sinceAddedChangeAmount: 0.34,
    sinceAddedChangePercent: 0.91,
    sinceWatchedPoints: [37.2, 36.8, 37.9, 36.9, 37.3, 37.1, 37.54],
    // 1M chart: dipped under the $40 target and stayed.
    sparkPoints: [42.1, 41.8, 41.9, 41.2, 40.6, 40.9, 40.1, 39.6, 39.2, 38.8, 39.1, 38.4, 38.0, 37.7, 38.1, 37.6, 37.2, 37.4, 37.3, 37.54],
    sparkTrendPct: -10.83,
    change7dPct: 0.92,
    change30dPct: -10.83,
    // Hit by the market price.
    targetPriceCents: 4000,
    target: {
      state: 'hit',
      hitBy: 'market',
      // Set while it was above $40: a down target the price fell through.
      direction: 'down',
      distanceUsd: -2.46,
      distancePct: -6.6,
      startPriceUsd: 37.2,
      momentum30dUsd: 0.34,
      suggestions: [],
      cheapestListing: null,
    },
  },
  // No target: the "Set a target" prompt with one-tap suggestions.
  'xyp-111|Reverse Holofoil': {
    marketPrice: 4.2,
    // 1M chart, no target: no dashed line, no third line.
    sparkPoints: [3.9, 3.95, 3.92, 4.0, 4.05, 3.98, 4.1, 4.08, 4.12, 4.05, 4.15, 4.1, 4.18, 4.22, 4.16, 4.2, 4.25, 4.19, 4.22, 4.2],
    sparkTrendPct: 7.69,
    change7dPct: -1.18,
    change30dPct: 7.69,
    targetPriceCents: null,
    target: {
      state: 'none',
      hitBy: null,
      distanceUsd: null,
      distancePct: null,
      startPriceUsd: null,
      momentum30dUsd: null,
      suggestions: [
        { kind: 'low_30d', priceUsd: 3.6 },
        { kind: 'under_market_10', priceUsd: 3.78 },
      ],
      cheapestListing: null,
    },
  },
};

// Collection since-added shapes, applied by position: a climb, a slide, and a
// near-flat wobble around the added-at price.
const devSinceAddedShapes: Record<string, unknown>[] = [
  { sinceAddedBaselinePrice: 0.8, sinceAddedChangePercent: 42.5, sinceAddedPoints: [0.8, 0.82, 0.79, 0.9, 1.02, 1.1, 1.14] },
  { sinceAddedBaselinePrice: 1240.5, sinceAddedChangePercent: -11.33, sinceAddedPoints: [1240.5, 1225, 1210, 1180.25, 1150, 1120, 1100] },
  { sinceAddedBaselinePrice: 37.2, sinceAddedChangePercent: 0.91, sinceAddedPoints: [37.2, 36.8, 37.9, 36.9, 37.3, 37.54] },
];

function withDevSinceAdded(value: unknown): unknown {
  const shape = (entries: unknown[]) =>
    entries.map((entry, index) => {
      const override = devSinceAddedShapes[index % devSinceAddedShapes.length];
      if (!entry || typeof entry !== 'object') {
        return entry;
      }
      // Every fifth row has no market price (a Lorcana-style unpriced card):
      // the list row draws "—" and keeps the quantity at the bottom right.
      if (index % 5 === 4) {
        return {
          ...entry,
          hasMarketPrice: false,
          marketPrice: null,
          sinceAddedBaselinePrice: null,
          sinceAddedChangeAmount: null,
          sinceAddedChangePercent: null,
          sinceAddedPoints: undefined,
        };
      }
      const price = (entry as { marketPrice?: number | null }).marketPrice;
      // Scale the shape onto the entry's own price so the numbers read true.
      const points = override.sinceAddedPoints as number[];
      const scale = typeof price === 'number' && price > 0 ? price / points[points.length - 1] : 1;
      const baseline = Number(((override.sinceAddedBaselinePrice as number) * scale).toFixed(2));
      return {
        ...entry,
        ...override,
        sinceAddedBaselinePrice: baseline,
        sinceAddedChangeAmount: typeof price === 'number' ? Number((price - baseline).toFixed(2)) : null,
        sinceAddedPoints: points.map((point) => Number((point * scale).toFixed(2))),
      };
    });
  if (!value || typeof value !== 'object') {
    return value;
  }
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.data)) {
    return { ...record, data: shape(record.data) };
  }
  if (record.data && typeof record.data === 'object' && Array.isArray((record.data as Record<string, unknown>).inventoryItems)) {
    const data = record.data as Record<string, unknown>;
    return { ...record, data: { ...data, inventoryItems: shape(data.inventoryItems as unknown[]) } };
  }
  return value;
}

// PDP detail overrides: the browse-state PDP renders a release/illustrator
// line and a like count that the base mock never populates — cover those
// content shapes so screenshots exercise them (same lesson as the favorites
// overrides above).
const devCardDetailOverrides: Record<string, Record<string, unknown>> = {
  'sm7-1': {
    artist: 'Ken Sugimori',
    likeCount: 10100,
    releaseDate: '2018-09-07',
  },
};

// Sealed product PDP (`card-detail-sealed`). The mock catalog has no sealed
// rows, so this id is served whole. The image stays on TCGplayer's CDN on
// purpose: the bundled placeholders are card-shaped, and the point of this
// route is the square product framing.
export const DEV_SEALED_CARD_ID = 'tcgp-sealed-593355';

const devSealedPricePoints = [54.1, 55.8, 57.2, 56.4, 58.9, 61.3, 60.2, 62.75];

const devSealedDetail: CardDetailRecord = {
  cardId: DEV_SEALED_CARD_ID,
  game: 'pokemon',
  productKind: 'sealed',
  sealedProductType: 'Elite Trainer Box',
  name: 'Prismatic Evolutions Elite Trainer Box',
  cardNumber: '',
  setName: 'SV: Prismatic Evolutions',
  imageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/593355_200w.jpg',
  largeImageUrl: 'https://tcgplayer-cdn.tcgplayer.com/product/593355_in_1000x1000.jpg',
  marketPrice: 62.75,
  currencyCode: 'USD',
  marketplaceLabel: 'TCGplayer',
  marketHistory: {
    currencyCode: 'USD',
    currentPrice: 62.75,
    points: devSealedPricePoints.map((value, index) => ({
      isoDate: `2026-04-${String(14 + index).padStart(2, '0')}`,
      shortLabel: `Apr ${14 + index}`,
      value,
    })),
    availableVariants: [{ id: 'sealed', label: 'Sealed' }],
    availableConditions: [],
    insights: [],
  },
  ownedEntries: [],
  variantOptions: [{ id: 'sealed', label: 'Sealed' }],
  isFavorite: false,
  likeCount: 0,
  language: 'english',
  counterpartCardId: null,
  counterpartLanguage: null,
  releaseDate: '2025-01-17',
  tcgPlayerVariants: [
    { name: 'Sealed', marketplaces: [{ name: 'tcgplayer', product_id: 593355 }] },
  ],
};

const devSealedPriceTrends: CardPriceTrendList = {
  mode: 'raw',
  provider: 'tcgplayer',
  rows: [{
    label: 'Near Mint',
    key: 'NM',
    currentPrice: 62.75,
    currencyCode: 'USD',
    points: devSealedPricePoints,
    trendPct: 16,
  }],
};

// Graded PDP (`price-trend-graded`): the Price Trend block in the PSA lane — the
// full PSA 10 → PSA 1 ladder under the eBay mark — for App Store screenshots.
// Served whole like the sealed PDP (the mock catalog has no graded pricing);
// `gradedReference` is what flips the page's default lane from Raw to PSA. The
// raw rows stay populated so the Raw chip still reads true.
export const DEV_GRADED_CARD_ID = 'base1-4';

const devGradedLadder: readonly [grade: string, price: number][] = [
  ['10', 4357.28],
  ['9', 2294.52],
  ['8.5', 1665.46],
  ['8', 1992.71],
  ['7', 1756.81],
  ['6', 1569.21],
  ['5', 1354.2],
  ['4', 1286.41],
  ['3', 1132.71],
  ['2', 1358.21],
  ['1.5', 1300],
  ['1', 1825],
];

const devGradedRawLadder: readonly [code: string, label: string, price: number][] = [
  ['near_mint', 'Near Mint', 246.73],
  ['lightly_played', 'Lightly Played', 185.42],
  ['moderately_played', 'Moderately Played', 142.1],
  ['heavily_played', 'Heavily Played', 98.5],
  ['damaged', 'Damaged', 61.2],
];

// A gently rising stair-step the way real graded comps read: flat runs broken
// by small jumps, the odd dip, landing exactly on `end`. Seeded from the row
// key so every reload draws the same lines.
function stairStepSeries(end: number, seed: string, length = 60): number[] {
  let state = 2166136261;
  for (const char of seed) {
    state = Math.imul(state ^ char.charCodeAt(0), 16777619) >>> 0;
  }
  const rand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const walk = [0];
  for (let index = 1; index < length; index += 1) {
    const roll = rand();
    const step = roll < 0.2 ? 0.06 + rand() * 0.18 : roll < 0.3 ? -(rand() * 0.05) : 0;
    walk.push(walk[index - 1] + step);
  }
  const start = end * (0.72 + rand() * 0.1);
  const total = Math.max(walk[length - 1], 0.25);
  const points = walk.map((value) => Number((start + (end - start) * (value / total)).toFixed(2)));
  points[length - 1] = end;
  return points;
}

function devTrendRow(label: string, key: string, currentPrice: number): CardPriceTrendRow {
  const points = stairStepSeries(currentPrice, key);
  return {
    label,
    key,
    currentPrice,
    currencyCode: 'USD',
    points,
    trendPct: Math.round((currentPrice / points[0] - 1) * 100),
  };
}

function devGradedPriceTrends(mode: CardPriceTrendMode): CardPriceTrendList {
  if (mode === 'graded') {
    // Graded keys carry the pipe shape the PDP parses: "<grader>|<grade>|<variantKey>".
    return {
      mode,
      provider: 'ebay',
      rows: devGradedLadder.map(([grade, price]) => devTrendRow(`PSA ${grade}`, `PSA|${grade}|holofoil`, price)),
    };
  }
  return {
    mode,
    provider: 'tcgplayer',
    rows: devGradedRawLadder.map(([code, label, price]) => devTrendRow(label, `holofoil|${code}`, price)),
  };
}

const devGradedRawPoints = stairStepSeries(devGradedRawLadder[0][2], 'base1-4-raw', 8);

const devGradedDetail: CardDetailRecord = {
  cardId: DEV_GRADED_CARD_ID,
  game: 'pokemon',
  name: 'Darkrai & Cresselia LEGEND',
  cardNumber: '#99/102',
  setName: 'HS—Triumphant',
  imageUrl: 'https://images.scrydex.com/pokemon/base1-4/small',
  largeImageUrl: 'https://images.scrydex.com/pokemon/base1-4/large',
  marketPrice: devGradedRawLadder[0][2],
  currencyCode: 'USD',
  marketplaceLabel: 'TCGplayer',
  marketHistory: {
    currencyCode: 'USD',
    currentPrice: devGradedRawLadder[0][2],
    points: devGradedRawPoints.map((value, index) => ({
      isoDate: `2026-04-${String(14 + index).padStart(2, '0')}`,
      shortLabel: `Apr ${14 + index}`,
      value,
    })),
    availableVariants: [{ id: 'holofoil', label: 'Holofoil' }],
    availableConditions: devGradedRawLadder.map(([id, label, currentPrice]) => ({ id, label, currentPrice })),
    selectedVariant: 'holofoil',
    selectedCondition: 'near_mint',
    insights: [],
  },
  ownedEntries: [],
  variantOptions: [{ id: 'holofoil', label: 'Holofoil' }],
  isFavorite: false,
  likeCount: 2840,
  language: 'english',
  counterpartCardId: null,
  counterpartLanguage: null,
  artist: 'Shinji Higuchi + Noriko Takaya',
  releaseDate: '2010-11-03',
  gradedReference: {
    grader: 'PSA',
    grade: '10',
    market: devGradedLadder[0][1],
    currencyCode: 'USD',
    label: 'PSA 10',
  },
};

// PDP price chart: the mock's market history is a handful of April points,
// which leaves every range empty. Serve a year of daily cells ending today
// (stair-stepped to each condition's current price) and graded comps: PSA 10
// has a run of sales, PSA 9 only two (the grey "not enough" state).
const DEV_DAY_MS = 86_400_000;

function devIsoDaysAgo(days: number): string {
  const date = new Date(Date.now() - days * DEV_DAY_MS);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function devConditionHistory(
  cardId: string,
  variantKey: string,
  conditions: readonly (readonly [code: string, price: number])[],
): CardConditionHistory {
  return {
    cardId,
    lane: 'raw',
    currencyCode: 'USD',
    series: conditions.map(([code, price]) => {
      const values = stairStepSeries(price, `${cardId}-${code}-history`, 365);
      return {
        key: `${variantKey}|${code}`,
        label: code,
        variantKey,
        condition: code,
        grader: null,
        grade: null,
        points: values.map((market, index) => ({
          date: devIsoDaysAgo(values.length - 1 - index),
          market,
          low: null,
          mid: null,
          high: null,
        })),
      };
    }),
  };
}

function devGradedSales(query: CardRecentSalesQuery): CardRecentSalesRecord | null {
  const grade = query.slabContext?.grade;
  const price = devGradedLadder.find(([candidate]) => candidate === grade)?.[1];
  if (price == null) {
    return null;
  }
  const count = grade === '10' ? 16 : 2;
  const values = stairStepSeries(price, `base1-4-sales-${grade}`, count);
  const sales = values.map((amount, index) => ({
    id: `dev-sale-${grade}-${index}`,
    title: `Charizard Base Set PSA ${grade}`,
    soldAt: devIsoDaysAgo(Math.round(((count - 1 - index) * 80) / count) + 1),
    priceAmount: amount,
    currencyCode: 'USD',
  })).reverse();
  return { source: 'ebay', status: 'available', canRefresh: false, saleCount: sales.length, sales };
}

// Insights overrides: the mock's derived rows are all raw/NM with empty
// sparklines — these cover the graded, variant, long-name, up/down shapes.
// entry-5 stays untouched as the null-history "—" row.
const devPerformanceRowOverrides: Record<string, Partial<PortfolioPerformanceRow>> = {
  'entry-1': {
    sparkline: [0.3, 0.33, 0.31, 0.36, 0.38],
    monthGainDollar: 0.06,
    monthGainPercent: 19,
    ytdGainPercent: 26.7,
  },
  'entry-2': {
    kind: 'graded',
    grade: 'PSA 10',
    condition: null,
    sparkline: [0.5, 0.52, 0.5, 0.56],
    monthGainDollar: 0.12,
    monthGainPercent: 12,
    ytdGainPercent: 12,
  },
  'entry-3': {
    sparkline: [45.2, 41.8, 39.9, 37.54],
    monthGainDollar: -7.66,
    monthGainPercent: -17,
    ytdGainPercent: -17,
  },
  'entry-4': {
    variantName: 'Reverse Holofoil',
    sparkline: [40.1, 42.4, 44.0, 46.57],
    monthGainDollar: 6.47,
    monthGainPercent: 16,
    ytdGainPercent: 16,
  },
  'entry-6': {
    name: 'Origin Forme Palkia VSTAR',
    sparkline: [12.4, 13.1, 14.2, 15.09],
    monthGainDollar: 2.69,
    monthGainPercent: 21,
    ytdGainPercent: 21,
  },
};

// The mock inventory is all Pokémon; these One Piece rows are appended to the
// Insights payload so the game switcher has a second game to offer. Ids carry
// the backend's `<game>~` namespace, which is how the row's game is read.
const devExtraPerformanceRows: PortfolioPerformanceRow[] = [
  {
    entryId: 'entry-op-1',
    cardId: 'onepiece~OP05-119',
    game: 'onepiece',
    name: 'Monkey.D.Luffy',
    cardNumber: 'OP05-119',
    setName: 'Awakening of the New Era',
    imageUrl: 'https://images.pokemontcg.io/sm7/1.png',
    smallImageUrl: 'https://images.pokemontcg.io/sm7/1.png',
    quantity: 1,
    kind: 'raw',
    grade: null,
    variantName: null,
    condition: 'Near Mint',
    currentPrice: 486,
    currentValue: 486,
    costBasisTotal: 312.75,
    jan1Price: 312.75,
    yearStartValue: 312.75,
    ytdGainDollar: 173.25,
    ytdGainPercent: 55.4,
    todayGainDollar: 4.2,
    todayGainPercent: 0.9,
    monthGainDollar: 30.8,
    monthGainPercent: 6.8,
    isFavorite: false,
    sparkline: [312.75, 330, 358.5, 401, 455.2, 486],
  },
  {
    entryId: 'entry-op-2',
    cardId: 'onepiece~OP01-120',
    game: 'onepiece',
    name: 'Shanks',
    cardNumber: 'OP01-120',
    setName: 'Romance Dawn',
    imageUrl: 'https://images.pokemontcg.io/xyp/XY111.png',
    smallImageUrl: 'https://images.pokemontcg.io/xyp/XY111.png',
    quantity: 2,
    kind: 'raw',
    grade: null,
    variantName: null,
    condition: 'Near Mint',
    currentPrice: 129.99,
    currentValue: 259.98,
    costBasisTotal: null,
    jan1Price: 98.4,
    yearStartValue: 196.8,
    ytdGainDollar: 63.18,
    ytdGainPercent: 32.1,
    todayGainDollar: -1.1,
    todayGainPercent: -0.4,
    monthGainDollar: 10.98,
    monthGainPercent: 4.4,
    isFavorite: true,
    sparkline: [98.4, 101.2, 110.9, 118, 124.5, 129.99],
  },
];

// Top Trends (Figma 4969:4101): two games x three movers, covering the label
// shapes the tiles must handle — a three-digit move (no decimal), a modest
// one (one decimal), a decline, a JP printing (" · JP" marker), a set with no
// code, and a whole-dollar price. Card ids reuse the mock catalog so a tap
// lands on a PDP that resolves.
const devTopMovers: TopMovers = {
  windowDays: 30,
  computedAt: '2026-04-21T18:00:00.000Z',
  asOfDate: '2026-04-21',
  games: [
    {
      game: 'pokemon',
      items: [
        {
          cardId: 'sm7-1',
          game: 'pokemon',
          name: 'Celebi',
          number: '1',
          setCode: 'SM7',
          setName: 'Celestial Storm',
          language: 'English',
          imageUrl: 'https://images.pokemontcg.io/sm7/1.png',
          priceNow: 12.4,
          priceThen: 3.9,
          changePercent: 217.9,
          currencyCode: 'USD',
          sparkPoints: [3.9, 4.2, 4.1, 6.8, 9.3, 11.0, 12.4],
        },
        {
          cardId: 'xyp-111',
          game: 'pokemon',
          name: 'Celebi',
          number: 'XY111',
          setCode: 'XYP',
          setName: 'XY Black Star Promos',
          language: 'English',
          imageUrl: 'https://images.pokemontcg.io/xyp/XY111.png',
          priceNow: 37.54,
          priceThen: 33.36,
          changePercent: 12.5,
          currencyCode: 'USD',
          sparkPoints: [33.36, 34.1, 33.9, 35.2, 36.4, 37.54],
        },
        {
          cardId: 'mcdonalds25-21',
          game: 'pokemon',
          name: 'Oshawott',
          number: '21',
          setCode: null,
          setName: "McDonald's Collection 2021",
          language: 'Japanese',
          imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
          priceNow: 1100,
          priceThen: 1240.5,
          changePercent: -11.3,
          currencyCode: 'USD',
          sparkPoints: [1240.5, 1210, 1180.25, 1150, 1120, 1100],
        },
      ],
    },
    {
      game: 'onepiece',
      items: [
        {
          cardId: 'sm7-1',
          game: 'onepiece',
          name: 'Monkey.D.Luffy',
          number: 'OP05-119',
          setCode: 'OP05',
          setName: 'Awakening of the New Era',
          language: 'English',
          imageUrl: 'https://images.pokemontcg.io/sm7/1.png',
          priceNow: 486,
          priceThen: 312.75,
          changePercent: 55.4,
          currencyCode: 'USD',
          sparkPoints: [312.75, 330, 358.5, 401, 455.2, 486],
        },
        {
          cardId: 'xyp-111',
          game: 'onepiece',
          name: 'Shanks',
          number: 'OP01-120',
          setCode: 'OP01',
          setName: 'Romance Dawn',
          language: 'English',
          imageUrl: 'https://images.pokemontcg.io/xyp/XY111.png',
          priceNow: 129.99,
          priceThen: 98.4,
          changePercent: 32.1,
          currencyCode: 'USD',
          sparkPoints: [98.4, 101.2, 110.9, 118, 124.5, 129.99],
        },
        {
          cardId: 'mcdonalds25-21',
          game: 'onepiece',
          name: 'Nami',
          number: 'OP03-040',
          setCode: 'OP03',
          setName: 'Pillars of Strength',
          language: 'English',
          imageUrl: 'https://images.pokemontcg.io/mcdonalds25/21.png',
          priceNow: 42.1,
          priceThen: 51.3,
          changePercent: -17.9,
          currencyCode: 'USD',
          sparkPoints: [51.3, 49.8, 47.2, 45.9, 43.5, 42.1],
        },
      ],
    },
  ],
};

// Catalog browse (`expansion-browser`, `catalog-search`, `expansion-detail`):
// the mock's listExpansions is empty and listCardsInExpansion needs a query, so
// both are served whole. Three games with sets → three mosaic tiles; set logos
// and card art go through the image rewrite like everything else.
export const DEV_EXPANSION_ID = 'sm7';
export const DEV_EXPANSION_NAME = 'Celestial Storm';
const DEV_SINGLES_RAIL_SET_ID = 'sv8pt5';

function expansion(
  id: string,
  name: string,
  series: string | null,
  code: string | null,
  releaseDate: string,
  language: string | null = 'English',
  cardCount?: number,
  setValue: number | null = null,
): ExpansionRecord {
  return {
    id,
    name,
    series,
    code,
    language,
    releaseDate,
    imageUrl: `https://images.pokemontcg.io/${id}/logo.png`,
    ...(cardCount !== undefined ? { cardCount, setValue } : {}),
  };
}

// Celestial Storm: its first ten cards plus four rares, real names/numbers;
// prices are placeholders (two unpriced, to show the hidden price line). Owned copies below exercise the set page's faded
// tiles, partial progress, and the "which copy?" sheet (Grovyle: raw + PSA 10).
const devExpansionCardRows: readonly (readonly [string, string, number | null, RarityBucket, number])[] = [
  ['1', 'Treecko', 0.31, 'standard', 1],
  ['2', 'Treecko', 0.28, 'standard', 0],
  ['3', 'Grovyle', 0.35, 'standard', 2],
  ['4', 'Sceptile', 1.12, 'standard', 1],
  ['5', 'Shroomish', 0.19, 'standard', 0],
  ['6', 'Breloom', 0.42, 'standard', 0],
  ['7', 'Seedot', 0.17, 'standard', 0],
  ['8', 'Nuzleaf', null, 'standard', 0],
  ['9', 'Shiftry', 0.88, 'standard', 0],
  ['10', 'Nincada', 0.15, 'standard', 0],
  ['109', 'Rayquaza GX', 6.4, 'ultra', 1],
  ['160', 'Rayquaza GX', 24.9, 'ultra', 0],
  ['175', 'Rayquaza GX', 61.5, 'secret', 0],
  ['177', 'Sceptile GX', null, 'secret', 0],
];

const devExpansionCards: CatalogSearchResult[] = devExpansionCardRows.map(
  ([number, name, marketPrice, rarityBucket, ownedQuantity]) => ({
    id: `sm7-${number}`,
    cardId: `sm7-${number}`,
    name,
    cardNumber: `#${number.padStart(3, '0')}/168`,
    setName: DEV_EXPANSION_NAME,
    imageUrl: `https://images.pokemontcg.io/sm7/${number}.png`,
    marketPrice,
    currencyCode: 'USD',
    game: 'pokemon' as const,
    rarityBucket,
    ownedQuantity,
  }),
);

const devExpansionsByGame: Partial<Record<CardGame, ExpansionRecord[]>> = {
  pokemon: [
    expansion('sv8pt5', 'Prismatic Evolutions', 'Scarlet & Violet', 'PRE', '2025-01-17', 'English', 180, 4210.55),
    expansion('sv8', 'Surging Sparks', 'Scarlet & Violet', 'SSP', '2024-11-08', 'English', 252, 2894.1),
    expansion('sv3pt5', '151', 'Scarlet & Violet', 'MEW', '2023-09-22', 'English', 207, 3120.4),
    expansion(DEV_EXPANSION_ID, DEV_EXPANSION_NAME, 'Sun & Moon', 'CES', '2018-08-03', 'English', devExpansionCards.length, 1012.78),
    expansion('swsh12pt5', 'Crown Zenith', 'Sword & Shield', 'CRZ', '2023-01-20', 'English', 230, null),
    expansion('base1', 'Base', 'Base', 'BS', '1999-01-09', 'English', 102, 14820),
    expansion('m2_ja', 'インフェルノX', 'Mega Evolution', 'M2', '2025-09-26', 'Japanese', 116, 640.2),
    expansion('sv2a_ja', 'ポケモンカード151', 'Scarlet & Violet', 'SV2a', '2023-06-16', 'Japanese', 210, 1890),
  ],
  onepiece: [
    expansion('op05', 'Awakening of the New Era', null, 'OP05', '2023-12-08', null, 154, 1420.3),
    expansion('op01', 'Romance Dawn', null, 'OP01', '2022-12-02', null, 154, 2210),
    expansion('op03', 'Pillars of Strength', null, 'OP03', '2023-06-30', null, 154, 980.75),
  ],
  lorcana: [
    expansion('tfc', 'The First Chapter', null, 'TFC', '2023-08-18', null, 216, 1650),
    expansion('rof', 'Rise of the Floodborn', null, 'ROF', '2023-11-17', null, 216, 1105.4),
  ],
};

// Sets list progress: 100% (151), partial (Prismatic, Celestial Storm, Base,
// Romance Dawn), and 0% for everything absent — the response lists only sets
// with ownedCount > 0, exactly like the backend.
const devSetProgress: Partial<Record<CardGame, SetProgress['sets']>> = {
  pokemon: [
    { expansionId: 'sv8pt5', ownedCount: 84 },
    { expansionId: 'sv3pt5', ownedCount: 207 },
    {
      expansionId: DEV_EXPANSION_ID,
      ownedCount: devExpansionCards.filter((card) => (card.ownedQuantity ?? 0) > 0).length,
    },
    { expansionId: 'base1', ownedCount: 12 },
  ],
  onepiece: [{ expansionId: 'op01', ownedCount: 31 }],
};

function devSetEntry(
  card: CatalogSearchResult,
  id: string,
  quantity: number,
  graded: { grader: string; grade: string } | null = null,
): InventoryCardEntry {
  return {
    id,
    cardId: card.cardId,
    name: card.name,
    cardNumber: card.cardNumber,
    setName: card.setName,
    imageUrl: card.imageUrl,
    marketPrice: card.marketPrice ?? 0,
    hasMarketPrice: card.marketPrice != null,
    currencyCode: 'USD',
    quantity,
    addedAt: '2026-11-01T12:00:00.000Z',
    kind: graded ? 'graded' : 'raw',
    variantName: graded ? null : 'Normal',
    conditionCode: graded ? null : 'near_mint',
    conditionLabel: graded ? null : 'Near Mint',
    conditionShortLabel: graded ? null : 'NM',
    slabContext: graded
      ? { grader: graded.grader, grade: graded.grade, certNumber: null, variantName: `${graded.grader} ${graded.grade}` }
      : null,
    game: 'pokemon',
  };
}

// The inventory behind the owned Celestial Storm tiles. Grovyle is held in two
// forms, so its − opens the "which copy?" sheet; the others decrement directly.
let devSetEntries: InventoryCardEntry[] = devExpansionCards.flatMap((card) => {
  const quantity = card.ownedQuantity ?? 0;
  if (quantity === 0) {
    return [];
  }
  if (card.cardId === 'sm7-3') {
    return [
      devSetEntry(card, 'dev-set-sm7-3-raw', 1),
      devSetEntry(card, 'dev-set-sm7-3-psa10', 1, { grader: 'PSA', grade: '10' }),
    ];
  }
  return [devSetEntry(card, `dev-set-${card.cardId}`, quantity)];
});

const imageUrlKeyPattern = /image.*url|url.*image|avatarurl/i;

function rewriteImageUrls<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => rewriteImageUrls(item)) as T;
  }
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const next: Record<string, unknown> = {};
    for (const key of Object.keys(source)) {
      const child = source[key];
      if (typeof child === 'string' && imageUrlKeyPattern.test(key) && /^https?:\/\//i.test(child)) {
        next[key] = devImageUriForUrl(child);
      } else {
        next[key] = rewriteImageUrls(child);
      }
    }
    return next as T;
  }
  return value;
}

// PDP "Similar cards" rail (Figma 6322:9011): enough tiles to overflow the screen.
function devSimilarCards(cardId: string): SimilarCards {
  const tile = (id: string, name: string, setName: string, number: string, imageUrl: string, priceNow: number) => ({
    cardId: id,
    name,
    setName,
    number,
    language: 'English',
    imageUrl,
    priceNow,
    currencyCode: 'USD',
  });
  return {
    cardId,
    baseName: null,
    goesWith: null,
    sameName: [
      tile('sm7-1', 'Treecko', 'Celestial Storm', '1/168', 'https://images.pokemontcg.io/sm7/1.png', 700.5),
      tile('xyp-111', 'Mewtwo', 'XY Promos', 'XY111', 'https://images.pokemontcg.io/xyp/XY111.png', 42),
      tile('mcdonalds25-21', 'Pikachu', "McDonald's 2021", '21/25', 'https://images.pokemontcg.io/mcdonalds25/21.png', 12.75),
      tile('sm7-1b', 'Treecko', 'Celestial Storm', '1/168', 'https://images.pokemontcg.io/sm7/1.png', 700.5),
    ],
    sameLookCheaper: [],
  };
}

// Search results routes (`search-results`, `search-results-sealed`): every
// content shape the grid draws — a graded price ("PSA 10"), raw NEAR MINT, an
// owned count of 1 and of 199, and an unowned tile (no count).
export const DEV_SEARCH_QUERY = 'Gengar';
const devSearchCards: CatalogSearchResult[] = [
  ['gengar-psa', 'Gengar', '193/162', 'Perfect Order', 'sm7/1', 1450.12, 'PSA 10', 1],
  ['ludicolo', 'Ludicolo', '230', 'Promo', 'xyp/XY111', 10.56, 'NEAR MINT', 1],
  ['dragonite', 'Light Dragonite', '193/162', 'Perfect Order', 'mcdonalds25/21', 102.34, 'NEAR MINT', 199],
  ['ludicolo-2', 'Ludicolo', '230', 'Promo', 'sm7/2', 10.56, 'NEAR MINT', 1],
  ['psyduck', 'Misty’s Psyduck', '193/162', 'Perfect Order', 'sm7/3', 69.56, 'NEAR MINT', 199],
  ['palkia', 'Origin Forme Palkia', '230', 'Promo', 'sm7/4', 109.96, 'NEAR MINT', 0],
  ['gengar-nm', 'Gengar', '271/264', 'Perfect Order', 'sm7/5', 1100, 'NEAR MINT', 1],
  ['mickey', 'Mickey Mouse', '230', 'Promo', 'sm7/6', 16499.99, 'NEAR MINT', 1],
].map(([id, name, cardNumber, setName, image, price, label, owned]) => ({
  id: `dev-search-${id}`,
  cardId: `dev-search-${id}`,
  name: name as string,
  cardNumber: cardNumber as string,
  setName: setName as string,
  imageUrl: `https://images.pokemontcg.io/${image}.png`,
  marketPrice: price as number,
  currencyCode: 'USD',
  ownedQuantity: owned as number,
  game: 'pokemon',
  displayPrice: {
    amountUsd: price as number,
    label: label as string,
    kind: label === 'PSA 10' ? 'graded' : 'raw',
    condition: label === 'PSA 10' ? null : 'NM',
    grader: label === 'PSA 10' ? 'PSA' : null,
    grade: label === 'PSA 10' ? '10' : null,
  },
}));
const devSearchSealed: CatalogSearchResult[] = [
  ['593355', 'Delta Reign Booster Box', 450.12, 1],
  ['565606', 'Surging Sparks Booster Box', 214.5, 1],
  ['593356', 'Prismatic Evolutions Elite Trainer Box', 89.99, 0],
  ['565607', 'Delta Reign Booster Bundle', 52.4, 2],
  ['593357', 'Perfect Order Booster Box', 162, 1],
  ['565608', 'Journey Together Booster Box', 175.25, 1],
].map(([product, name, price, owned]) => ({
  id: `dev-search-sealed-${product}`,
  cardId: `dev-search-sealed-${product}`,
  productKind: 'sealed',
  sealedProductType: 'Booster Box',
  name: name as string,
  cardNumber: '',
  setName: 'Scarlet & Violet',
  imageUrl: `https://tcgplayer-cdn.tcgplayer.com/product/${product}_in_1000x1000.jpg`,
  marketPrice: price as number,
  currencyCode: 'USD',
  ownedQuantity: owned as number,
  game: 'pokemon',
  displayPrice: { amountUsd: price as number, label: 'MARKET PRICE', kind: 'raw', condition: null, grader: null, grade: null },
}));

// Search landing / FOCUSED / TYPING: the trending chips (the mock serves none).
const devTrendingSearches = ['Perfect Order', 'Psyduck Promo', 'Origin Forme Palkia', 'Sealed Cases', 'Charizard 151']
  .map((query, index) => ({ query, count: 50 - index }));

function withLocalImages(
  repository: SpotlightRepository,
  rawPricingMatrices: Readonly<Record<string, RawPricingMatrix>> = {},
): SpotlightRepository {
  return new Proxy(repository, {
    get(target, property, receiver) {
      if (property === 'fetchTrendingSearches') {
        return async () => devTrendingSearches;
      }
      // The mock's shows are past; move them a few years out so UPCOMING SHOWS draws.
      if (property === 'fetchSpotlightEvents') {
        return async () => {
          const feed = await target.fetchSpotlightEvents();
          const ahead = (date: string) => date.replace(/^\d{4}/, '2030');
          return feed && {
            ...feed,
            items: feed.items.map((event) => ({
              ...event,
              startDate: ahead(event.startDate),
              endDate: ahead(event.endDate),
            })),
          };
        };
      }
      if (property === 'searchCatalogCardsPage') {
        const original = Reflect.get(target, property, receiver) as SpotlightRepository['searchCatalogCardsPage'];
        return async (...args: Parameters<SpotlightRepository['searchCatalogCardsPage']>) => {
          const [query, limit = 20, offset = 0, options] = args;
          const needle = query.trim().toLowerCase();
          // The full query, or a prefix of it (TYPING's live suggestions for "Gen").
          if (needle.length < 2 || !DEV_SEARCH_QUERY.toLowerCase().startsWith(needle)) {
            return original.apply(target, args);
          }
          const pool = options?.kind === 'sealed'
            ? devSearchSealed
            : needle === DEV_SEARCH_QUERY.toLowerCase()
              ? devSearchCards
              : devSearchCards.filter((card) => card.name.toLowerCase().startsWith(needle));
          return { cards: rewriteImageUrls(pool.slice(offset, offset + limit)), hasMore: false };
        };
      }
      if (property === 'getProfilesTopHoldings') {
        const original = Reflect.get(target, property, receiver) as SpotlightRepository['getProfilesTopHoldings'];
        return async (...args: Parameters<SpotlightRepository['getProfilesTopHoldings']>) => {
          const answers = await original.apply(target, args);
          return rewriteImageUrls(answers.map((answer) => (
            devCollectorsWithoutHoldings.has(answer.userId) ? { ...answer, entries: [] } : answer
          )));
        };
      }
      // Served wholesale rather than derived from the mock's catalog: the mock
      // has no price history to compute movers from, and the rail needs fixed
      // numbers anyway (see devTopMovers).
      if (property === 'getTopMovers') {
        return async () => rewriteImageUrls(devTopMovers);
      }
      // The dense dev fixture (26 sets, per-set zooms, thin games) rather than
      // the stock mock's small one, so the treemap screenshots are realistic.
      if (property === 'getMarketAnalytics') {
        return async (query: MarketAnalyticsQuery) => rewriteImageUrls(buildDevMarketAnalytics(query.game, query.window));
      }
      if (property === 'getMarketHeatmapSet') {
        return async (query: MarketHeatmapSetQuery) =>
          rewriteImageUrls(buildDevMarketHeatmapSet(query.game, query.setId, query.window));
      }
      if (property === 'getMarketSetPerformance') {
        return async (query: MarketSetPerformanceQuery) =>
          rewriteImageUrls(buildDevMarketSetPerformance(query.game ?? 'pokemon', query.setId, query.window));
      }
      if (property === 'getMarketSetCards') {
        return async (query: MarketSetCardsQuery) =>
          rewriteImageUrls(buildDevMarketSetCards(query.game ?? 'pokemon', query.setId, query.window));
      }
      if (property === 'searchMarketSets') {
        return async (query: MarketSetSearchQuery) =>
          rewriteImageUrls(buildDevMarketSetSearch(query.query, query.window, query.game));
      }
      if (property === 'getCardPricePosition') {
        return async (query: CardPricePositionQuery) => buildDevCardPricePosition(query);
      }
      if (property === 'fetchSimilarCards') {
        return async (cardId: string) => rewriteImageUrls(devSimilarCards(cardId));
      }
      if (property === 'listExpansions') {
        return async (game?: CardGame) => rewriteImageUrls(devExpansionsByGame[game ?? 'pokemon'] ?? []);
      }
      if (property === 'getSetProgress') {
        return async (game: CardGame): Promise<SetProgress> => ({ game, sets: devSetProgress[game] ?? [] });
      }
      // − on a dev set copy edits the dev inventory (the stock mock doesn't hold it).
      if (property === 'deletePortfolioEntry' || property === 'setPortfolioEntryQuantity') {
        const original = Reflect.get(target, property, receiver) as (payload: { deckEntryID: string; quantity?: number }) => Promise<unknown>;
        return async (payload: { deckEntryID: string; quantity?: number }) => {
          const devEntry = devSetEntries.find((entry) => entry.id === payload.deckEntryID);
          if (!devEntry) {
            return original.call(target, payload);
          }
          const quantity = property === 'deletePortfolioEntry' ? 0 : payload.quantity ?? 0;
          devSetEntries = quantity > 0
            ? devSetEntries.map((entry) => (entry.id === devEntry.id ? { ...entry, quantity } : entry))
            : devSetEntries.filter((entry) => entry.id !== devEntry.id);
          return { deckEntryID: devEntry.id, cardID: devEntry.cardId, quantity, deleted: quantity === 0 };
        };
      }
      if (property === 'getInventoryEntries') {
        return async (...args: unknown[]) => {
          const base = await (Reflect.get(target, property, receiver) as (...a: unknown[]) => Promise<InventoryCardEntry[]>)
            .apply(target, args);
          return rewriteImageUrls([...devSetEntries, ...base]);
        };
      }
      if (property === 'listCardsInExpansion') {
        return async (expansionId: string, query?: string, limit = 1000) => {
          // The Search landing's SINGLES rail reads the newest set (Prismatic
          // Evolutions here); it borrows Celestial Storm's cards so the rail draws.
          if (expansionId !== DEV_EXPANSION_ID && expansionId !== DEV_SINGLES_RAIL_SET_ID) {
            return [];
          }
          const needle = query?.trim().toLowerCase() ?? '';
          const matched = needle
            ? devExpansionCards.filter((card) => `${card.name} ${card.cardNumber}`.toLowerCase().includes(needle))
            : devExpansionCards;
          return rewriteImageUrls(matched.slice(0, limit));
        };
      }
      const original = Reflect.get(target, property, receiver);
      if (typeof original !== 'function') {
        return original;
      }
      const applyOverrides = (resolved: unknown) => {
        const rewritten = rewriteImageUrls(resolved);
        if (property === 'getCardFavorites' && Array.isArray(rewritten)) {
          return rewritten.map((entry) => {
            const favorite = entry as CardFavoriteEntry;
            const override = devFavoriteOverrides[favorite.watchKey] ?? devFavoriteOverrides[favorite.cardId];
            return override ? { ...(entry as CardFavoriteEntry), ...override } : entry;
          });
        }
        if (
          property === 'getCardDetail' &&
          rewritten &&
          typeof rewritten === 'object' &&
          'cardId' in rewritten
        ) {
          const override = devCardDetailOverrides[String((rewritten as { cardId: unknown }).cardId)];
          return override ? { ...rewritten, ...override } : rewritten;
        }
        if (property === 'loadInventoryEntries' || property === 'loadPortfolioDashboard') {
          return withDevSinceAdded(rewritten);
        }
        if (
          property === 'getPortfolioPerformance' &&
          rewritten &&
          typeof rewritten === 'object' &&
          'rows' in rewritten
        ) {
          const performance = rewritten as PortfolioPerformance;
          const rows = [
            ...performance.rows.map((perfRow) => {
              const override = devPerformanceRowOverrides[perfRow.entryId];
              return override ? { ...perfRow, ...override } : perfRow;
            }),
            ...rewriteImageUrls(devExtraPerformanceRows),
          ];
          return { ...performance, itemCount: rows.length, rows };
        }
        return rewritten;
      };
      return (...args: unknown[]) => {
        // The sealed PDP is served before the image rewrite (see devSealedDetail).
        const sealedQuery = (args[0] as { cardId?: string } | undefined)?.cardId === DEV_SEALED_CARD_ID;
        if (sealedQuery && property === 'getCardDetail') {
          return Promise.resolve(devSealedDetail);
        }
        if (sealedQuery && property === 'getCardPriceTrends') {
          return Promise.resolve(devSealedPriceTrends);
        }
        // The graded PDP is served whole too, but through the image rewrite:
        // its art is card-shaped, so the bundled placeholder fits.
        const gradedQuery = (args[0] as { cardId?: string } | undefined)?.cardId === DEV_GRADED_CARD_ID;
        if (gradedQuery && property === 'getCardDetail') {
          return Promise.resolve(rewriteImageUrls(devGradedDetail));
        }
        if (gradedQuery && property === 'getCardConditionHistory') {
          return Promise.resolve((args[0] as { lane?: string }).lane === 'graded'
            ? { cardId: DEV_GRADED_CARD_ID, lane: 'graded', currencyCode: 'USD', series: [] }
            : devConditionHistory(DEV_GRADED_CARD_ID, 'holofoil', devGradedRawLadder.map(([code, , price]) => [code, price] as const)));
        }
        if (gradedQuery && property === 'getCardRecentSales') {
          return Promise.resolve(devGradedSales(args[0] as CardRecentSalesQuery));
        }
        if (gradedQuery && property === 'getCardPriceTrends') {
          const mode = (args[0] as { mode?: CardPriceTrendMode }).mode === 'graded' ? 'graded' : 'raw';
          return Promise.resolve(devGradedPriceTrends(mode));
        }
        // Scanner dev screens: fixture cards are not in the mock catalog, so
        // their printings are served whole (dev-scanner-screen.tsx).
        if (property === 'getRawPricingMatrix') {
          const matrix = rawPricingMatrices[String(args[0])];
          if (matrix) {
            return Promise.resolve(matrix);
          }
        }
        // …and a graded ladder for the tray's grader dropdown, scaled off NM.
        if (property === 'getCardPriceTrends') {
          const query = args[0] as { cardId?: string; grader?: string | null; mode?: string };
          const matrix = query.cardId ? rawPricingMatrices[query.cardId] : undefined;
          const nm = matrix?.variants[0]?.conditions.find((condition) => condition.code === 'NM')?.market;
          if (query.mode === 'graded' && query.grader && nm != null) {
            const grader = query.grader.toUpperCase();
            const rows = [[10, 6], [9.5, 3.5], [9, 2.2], [8.5, 1.7], [8, 1.4], [7, 1.15]].map(([grade, multiple]) => ({
              label: `${grader} ${grade}`,
              key: `${grader} ${grade}`,
              currentPrice: Math.round(nm * multiple * 100) / 100,
              currencyCode: 'USD',
              points: [],
              trendPct: null,
            }));
            return Promise.resolve({ mode: 'graded', provider: 'ebay', rows });
          }
        }
        // Catalog cards: a year of cells ending today at each condition's price.
        if (property === 'getCardConditionHistory' && (args[0] as { lane?: string }).lane !== 'graded') {
          const cardId = String((args[0] as { cardId: unknown }).cardId);
          return target.getCardDetail({ cardId }).then((detail) => {
            const conditions = (detail?.marketHistory?.availableConditions ?? [])
              .filter((option) => option.currentPrice != null)
              .map((option) => [option.id, option.currentPrice as number] as const);
            return conditions.length > 0 ? devConditionHistory(cardId, 'normal', conditions) : null;
          });
        }
        const result = original.apply(target, args);
        if (result instanceof Promise) {
          return result.then(applyOverrides);
        }
        return applyOverrides(result);
      };
    },
  });
}

/** The mock's fixtures, plus `over_limit`: money with this month's free checks used up. */
export type DevGradingCandidates = MockGradingCandidatesFixtureName | 'over_limit';

export async function createDevRepository(
  {
    rawPricingMatrices,
    seedFavorites = true,
    grading = false,
    proGate = false,
    gradingCandidates,
  }: {
    /** Printings served by card id ahead of the mock (scanner dev screens). */
    rawPricingMatrices?: Readonly<Record<string, RawPricingMatrix>>;
    seedFavorites?: boolean;
    /** Grading agent on (grading-* screens only). */
    grading?: boolean;
    /** Ekalight Pro paywall flag ON for a free user (the *-pro-locked screens). */
    proGate?: boolean;
    /** "Cards to check" fixture (grading-candidates-* screens). */
    gradingCandidates?: DevGradingCandidates;
  } = {},
): Promise<SpotlightRepository> {
  const mock = new MockSpotlightRepository();
  // Private-field poke: the mock has no API for seeding favorites at a fixed
  // time, and dev screenshots need one (see seededFavorites).
  const favoriteTimestamps = (
    mock as unknown as { favoriteCardTimestamps: Map<string, string> }
  ).favoriteCardTimestamps;
  for (const [cardId, variant, favoritedAt] of seedFavorites ? seededFavorites : []) {
    favoriteTimestamps.set(buildWatchKey(cardId, variant), favoritedAt);
  }
  if (grading) {
    mock.gradingAgentEnabled = true;
  }
  if (gradingCandidates) {
    mock.setGradingCandidatesFixture(gradingCandidates === 'over_limit' ? 'money' : gradingCandidates);
    if (gradingCandidates === 'over_limit') {
      // Private-field poke, as for favorites above: this month's free checks are gone.
      (mock as unknown as { gradingChecksUsed: number }).gradingChecksUsed = 3;
    }
  }
  if (proGate) {
    mock.proEntitlements = {
      pro: false,
      source: null,
      expiresAt: null,
      paywallEnabled: true,
      limits: { chatPerDay: 3, priceAlertCards: 3, gradingPlanFreeRows: 3 },
      usage: { chatToday: 0, priceAlertCards: 0 },
    };
  }
  return withLocalImages(mock, rawPricingMatrices);
}
