import type { MarketSetCard } from '@spotlight/api-client';

export type SetCardSort = 'gainers' | 'losers' | 'price' | 'number';

export const SET_CARD_SORTS: readonly { key: SetCardSort; label: string }[] = [
  { key: 'gainers', label: 'Gainers' },
  { key: 'losers', label: 'Losers' },
  { key: 'price', label: 'Price' },
  { key: 'number', label: 'Number' },
];

/** Under this a % move is noise (a $0.20 card "up 50%"): such cards rank below $1+ movers. */
export const SET_CARD_MOVER_MIN_USD = 1;

/** Lowercase, accents folded ("Flabébé" → "flabebe"). */
export function foldSearchText(value: string) {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** Cards whose name or number contains the query ("#25" matches number 25). */
export function filterSetCards(cards: readonly MarketSetCard[], query: string): readonly MarketSetCard[] {
  const folded = foldSearchText(query);
  if (!folded) {
    return cards;
  }
  const numberQuery = folded.replace(/^#/, '');
  return cards.filter((card) =>
    foldSearchText(card.name).includes(folded)
    || (numberQuery !== '' && card.number != null && foldSearchText(card.number).includes(numberQuery)));
}

const NUMBER_COLLATOR = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' });

/** Natural collector-number order: 2 < 10 < 100 < "4a"… ; non-numeric ("TG01") after; none last. */
export function compareCardNumbers(a: string | null, b: string | null) {
  if (a == null || b == null) {
    return a == null ? (b == null ? 0 : 1) : -1;
  }
  const leadA = /^\d+/.exec(a);
  const leadB = /^\d+/.exec(b);
  if (leadA && leadB) {
    const diff = Number(leadA[0]) - Number(leadB[0]);
    return diff !== 0 ? diff : NUMBER_COLLATOR.compare(a, b);
  }
  if (leadA || leadB) {
    return leadA ? -1 : 1;
  }
  return NUMBER_COLLATOR.compare(a, b);
}

/** 0: a $1+ mover; 1: a sub-$1 (or unpriced) mover; 2: no window change. */
function moverBand(card: MarketSetCard) {
  if (card.changePct == null) {
    return 2;
  }
  return card.priceUsd != null && card.priceUsd >= SET_CARD_MOVER_MIN_USD ? 0 : 1;
}

function compareForSort(sort: SetCardSort, a: MarketSetCard, b: MarketSetCard) {
  switch (sort) {
    case 'gainers':
    case 'losers': {
      const band = moverBand(a) - moverBand(b);
      if (band !== 0 || a.changePct == null || b.changePct == null) {
        return band;
      }
      return sort === 'gainers' ? b.changePct - a.changePct : a.changePct - b.changePct;
    }
    case 'price':
      if (a.priceUsd == null || b.priceUsd == null) {
        return a.priceUsd == null ? (b.priceUsd == null ? 0 : 1) : -1;
      }
      return b.priceUsd - a.priceUsd;
    case 'number':
      return 0;
  }
}

/**
 * The set page's order. Gainers/Losers: % change, but sub-$1 cards rank below
 * every $1+ card and cards without a change go last. Price: high → low, unpriced
 * last. Number: natural. Ties fall back to the collector number.
 */
export function sortSetCards(cards: readonly MarketSetCard[], sort: SetCardSort): MarketSetCard[] {
  return [...cards].sort((a, b) =>
    compareForSort(sort, a, b)
    || compareCardNumbers(a.number, b.number)
    || a.cardId.localeCompare(b.cardId));
}
