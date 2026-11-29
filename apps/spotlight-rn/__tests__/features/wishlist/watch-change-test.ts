import type { CardFavoriteEntry } from '@spotlight/api-client';

import {
  WATCH_PILL_MODES,
  formatChangePct,
  isWatchPillMode,
  nextWatchPillMode,
  toneForChange,
  watchChartPoints,
  watchPillContent,
  watchTargetLine,
  watchWindowChangePct,
} from '@/features/wishlist/watch-change';
import { resolveWatchTarget } from '@/features/wishlist/watch-target';

function entry(overrides: Partial<CardFavoriteEntry> = {}): CardFavoriteEntry {
  return {
    cardId: 'c',
    watchVariant: null,
    watchKey: 'c|',
    name: 'Celebi',
    cardNumber: 'XY111',
    setName: 'XY Promos',
    imageUrl: '',
    marketPrice: 49,
    currencyCode: 'USD',
    favoritedAt: null,
    isOwned: false,
    ...overrides,
  };
}

describe('watch-change', () => {
  it('cycles the pill modes in order and wraps', () => {
    expect(WATCH_PILL_MODES.map(nextWatchPillMode)).toEqual(['change7d', 'change30d', 'toTarget', 'price']);
    expect(isWatchPillMode('change7d')).toBe(true);
    expect(isWatchPillMode('1d')).toBe(false);
    expect(isWatchPillMode(null)).toBe(false);
  });

  it('formats a change with a true minus and two decimals', () => {
    expect(formatChangePct(2.314)).toBe('+2.31%');
    expect(formatChangePct(-1.2)).toBe('−1.20%');
    expect(formatChangePct(0)).toBe('+0.00%');
    expect(formatChangePct(-0.001)).toBe('+0.00%');
  });

  it('tones ≥ 0 up, < 0 down, unknown neutral', () => {
    expect(toneForChange(0)).toBe('up');
    expect(toneForChange(-0.5)).toBe('down');
    expect(toneForChange(null)).toBe('neutral');
  });

  it('reads the window change from the server, then sparkTrendPct, then the chart', () => {
    expect(watchWindowChangePct(entry({ change30dPct: 4, sparkTrendPct: 9, sparkPoints: [1, 2] }))).toBe(4);
    expect(watchWindowChangePct(entry({ sparkTrendPct: 9, sparkPoints: [1, 2] }))).toBe(9);
    expect(watchWindowChangePct(entry({ sparkPoints: [40, 50] }))).toBe(25);
    expect(watchWindowChangePct(entry({ sparkPoints: [40] }))).toBeNull();
    expect(watchChartPoints(entry({ sparkPoints: [40] }))).toBeNull();
  });

  it('builds each pill mode', () => {
    const watched = entry({ targetPriceCents: 4000, change7dPct: -2, change30dPct: 5 });
    const target = resolveWatchTarget(watched);
    expect(watchPillContent('price', watched, target)).toEqual({ text: '$49.00', tone: 'up', accessibilityLabel: '$49.00' });
    expect(watchPillContent('change7d', watched, target)).toMatchObject({ text: '−2.00%', tone: 'down' });
    expect(watchPillContent('change30d', watched, target)).toMatchObject({ text: '+5.00%', tone: 'up' });
    expect(watchPillContent('toTarget', watched, target)).toMatchObject({ text: '−$9 🎯', accessibilityLabel: '$9 to target' });

    const hit = entry({ marketPrice: 38, targetPriceCents: 4000 });
    expect(watchPillContent('toTarget', hit, resolveWatchTarget(hit))).toMatchObject({ text: '🎯 Hit', tone: 'up' });
    const plain = entry();
    expect(watchPillContent('toTarget', plain, resolveWatchTarget(plain))).toMatchObject({ text: '—', tone: 'neutral' });
    expect(watchPillContent('change7d', plain, resolveWatchTarget(plain))).toMatchObject({ text: '—', tone: 'neutral' });
    const withheld = entry({ priceStatus: 'stale' });
    expect(watchPillContent('price', withheld, resolveWatchTarget(withheld))).toMatchObject({ text: '—', tone: 'neutral' });
  });

  it('writes the target line only for a watch with a target', () => {
    expect(watchTargetLine(resolveWatchTarget(entry({ targetPriceCents: 4000 })))).toBe('🎯 $40 · $9 away');
    expect(watchTargetLine(resolveWatchTarget(entry({ marketPrice: 39, targetPriceCents: 4000 })))).toBe('🎯 At target');
    expect(watchTargetLine(resolveWatchTarget(entry({ marketPrice: null, targetPriceCents: 4000 })))).toBe('🎯 $40 · No price yet');
    expect(watchTargetLine(resolveWatchTarget(entry()))).toBeNull();
  });
});
