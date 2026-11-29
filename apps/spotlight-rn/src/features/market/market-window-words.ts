import type { MarketWindow } from '@spotlight/api-client';

/** "90 days" — a window as a duration, for "+12% in 90 days" and ranking captions. */
export const MARKET_WINDOW_WORDS: Record<MarketWindow, string> = {
  '7d': '7 days',
  '30d': '30 days',
  '90d': '90 days',
  '1y': '1 year',
};
