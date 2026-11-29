import type { MarketWindow } from '@spotlight/api-client';

import type { MoverDirection } from '@/features/market/components/market-analytics-sections';

export type ParsedMarketQuery = {
  /** What's left to match a set name against ("evolving skies"), lowercased. */
  setText: string;
  /** The text minus a named window ("charizard 90 days" → "charizard"): what a plain name ranks by. */
  nameText: string;
  /** A window named in the text ("90 days", "this month"), else null. */
  window: MarketWindow | null;
  /** "sets rising this month" / "worst sets" with no set named: rank the game's sets. */
  setRanking: MoverDirection | null;
};

// Longest phrases first so "past 3 months" isn't read as "3 months" + a stray word.
const WINDOW_PHRASES: readonly [string, MarketWindow][] = (
  [
    ['7 days', '7d'], ['7d', '7d'], ['1 week', '7d'], ['a week', '7d'], ['this week', '7d'], ['past week', '7d'],
    ['last week', '7d'], ['weekly', '7d'], ['week', '7d'],
    ['30 days', '30d'], ['30d', '30d'], ['1 month', '30d'], ['a month', '30d'], ['this month', '30d'],
    ['past month', '30d'], ['last month', '30d'], ['monthly', '30d'], ['month', '30d'],
    ['90 days', '90d'], ['90d', '90d'], ['3 months', '90d'], ['three months', '90d'], ['quarter', '90d'],
    ['1 year', '1y'], ['1y', '1y'], ['a year', '1y'], ['12 months', '1y'], ['this year', '1y'], ['past year', '1y'],
    ['last year', '1y'], ['yearly', '1y'], ['ytd', '1y'], ['year', '1y'],
  ] as [string, MarketWindow][]
).sort((a, b) => b[0].length - a[0].length);

const RISING_WORDS = new Set([
  'rising', 'rise', 'up', 'gainers', 'gainer', 'gaining', 'best', 'hot', 'hottest', 'top', 'winners', 'climbing',
  'growing', 'increasing', 'trending',
]);
const FALLING_WORDS = new Set([
  'falling', 'fall', 'down', 'losers', 'loser', 'losing', 'dropping', 'drop', 'worst', 'crashing', 'tanking',
  'cooling', 'decreasing', 'declining',
]);
// Words that say "show me how it did", never part of a set's name.
const FILLER_WORDS = new Set([
  'how', 'hows', 'is', 'are', 'was', 'were', 'the', 'a', 'an', 'in', 'on', 'of', 'for', 'over', 'last', 'past',
  'this', 'doing', 'did', 'does', 'do', 'performance', 'performing', 'perform', 'price', 'prices', 'value',
  'values', 'chart', 'trend', 'trends', 'set', 'sets', 'show', 'me', 'what', 'whats', 'which', 'been', 'has',
  'have', 'going', 'since', 'market', 'movers', 'moving', 'by', 'most', 'biggest', 'and', 'my', 'about', 'lately',
  'recently', 'now', 'today',
]);

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export function parseMarketQuery(text: string): ParsedMarketQuery {
  const original = ` ${words(text).join(' ')} `;
  let rest = original;
  let window: MarketWindow | null = null;
  for (const [phrase, value] of WINDOW_PHRASES) {
    const needle = ` ${phrase} `;
    if (rest.includes(needle)) {
      window ??= value;
      rest = rest.split(needle).join(' ');
    }
  }
  const tokens = words(rest);
  const mentionsSets = tokens.includes('sets') || tokens.includes('set');
  const rising = tokens.some((token) => RISING_WORDS.has(token));
  const falling = tokens.some((token) => FALLING_WORDS.has(token));
  const named = tokens.filter(
    (token) => !FILLER_WORDS.has(token) && !RISING_WORDS.has(token) && !FALLING_WORDS.has(token),
  );
  const setRanking: MoverDirection | null = mentionsSets && named.length === 0 && (rising || falling)
    ? (falling && !rising ? 'falling' : 'rising')
    : null;
  // Untouched (punctuation and case kept) unless a window phrase was cut.
  const nameText = rest === original ? text.trim() : words(rest).join(' ');
  return { nameText, setText: named.join(' '), window, setRanking };
}
