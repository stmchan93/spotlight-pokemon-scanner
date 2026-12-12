import type { ForYouCard, ForYouMode } from '@spotlight/api-client';

/** Rows on the VIEW ALL screen (the server keeps at most 60 per user). */
export const FOR_YOU_LIST_LIMIT = 60;
export const DEFAULT_FOR_YOU_MODE: ForYouMode = 'all';
export const FOR_YOU_DISCLAIMER = 'Prices from recent sales. Not financial advice.';

export type ForYouSurface = 'home' | 'all';

// Labels only: "below its usual price" / "rising", never "buy".
export const FOR_YOU_MODE_CHIPS: readonly { label: string; value: ForYouMode }[] = [
  { label: 'Dipping', value: 'dipping' },
  { label: 'Rising', value: 'rising' },
  { label: 'All', value: 'all' },
];

export function forYouEmptyCopy(mode: ForYouMode): string {
  if (mode === 'dipping') {
    return 'Nothing below its usual price right now.';
  }
  if (mode === 'rising') {
    return 'Nothing rising this month right now.';
  }
  return 'No suggestions yet. Add cards to your collection to see more.';
}

/** USD only, finite price: anything else never renders. */
export function displayableForYouCards(items: readonly ForYouCard[] | null | undefined): ForYouCard[] {
  return (items ?? []).filter((item) => item.currencyCode === 'USD' && Number.isFinite(item.priceNow));
}
