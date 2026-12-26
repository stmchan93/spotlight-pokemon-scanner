import type { InventoryCardEntry } from '@spotlight/api-client';

import { applyCollectionFilter } from '@/features/portfolio/screens/portfolio-screen';

function entry(over: Partial<InventoryCardEntry>): InventoryCardEntry {
  return {
    id: 'x',
    cardId: 'c',
    name: 'Card',
    cardNumber: '1',
    setName: 'Set',
    imageUrl: '',
    marketPrice: 0,
    hasMarketPrice: false,
    currencyCode: 'USD',
    quantity: 1,
    addedAt: '2026-01-01T00:00:00.000Z',
    kind: 'raw',
    ...over,
  } as InventoryCardEntry;
}

describe('applyCollectionFilter', () => {
  it('All sorts by most-recently-added first', () => {
    const items = [
      entry({ id: 'old', addedAt: '2026-01-01T00:00:00.000Z' }),
      entry({ id: 'new', addedAt: '2026-03-01T00:00:00.000Z' }),
      entry({ id: 'mid', addedAt: '2026-02-01T00:00:00.000Z' }),
    ];
    expect(applyCollectionFilter(items, 'all').map((e) => e.id)).toEqual(['new', 'mid', 'old']);
  });

  it('All does not mutate the source array', () => {
    const items = [
      entry({ id: '1', addedAt: '2026-01-01T00:00:00.000Z' }),
      entry({ id: '2', addedAt: '2026-02-01T00:00:00.000Z' }),
    ];
    const before = items.map((e) => e.id);
    applyCollectionFilter(items, 'all');
    expect(items.map((e) => e.id)).toEqual(before);
  });

  it('a rarity chip keeps only entries whose served bucket matches', () => {
    const items = [
      entry({ id: 'sirCard', rarityBucket: 'sir' }),
      entry({ id: 'illusCard', rarityBucket: 'illustration' }),
      entry({ id: 'plainCard', rarityBucket: 'standard' }),
    ];
    expect(applyCollectionFilter(items, 'sir').map((e) => e.id)).toEqual(['sirCard']);
    expect(applyCollectionFilter(items, 'illustration').map((e) => e.id)).toEqual(['illusCard']);
  });

  it('entries missing rarityBucket (old cached payloads) never match a rarity chip', () => {
    const items = [
      entry({ id: 'noBucket' }),
      entry({ id: 'shinyCard', rarityBucket: 'shiny' }),
    ];
    expect(applyCollectionFilter(items, 'shiny').map((e) => e.id)).toEqual(['shinyCard']);
    expect(applyCollectionFilter(items, 'ultra')).toEqual([]);
  });

  it('Date sorts newest first, and oldest first once flipped', () => {
    const items = [
      entry({ id: 'old', addedAt: '2026-01-01T00:00:00.000Z' }),
      entry({ id: 'new', addedAt: '2026-03-01T00:00:00.000Z' }),
      entry({ id: 'mid', addedAt: '2026-02-01T00:00:00.000Z' }),
    ];
    expect(applyCollectionFilter(items, 'date').map((e) => e.id)).toEqual(['new', 'mid', 'old']);
    expect(applyCollectionFilter(items, 'date', 'asc').map((e) => e.id)).toEqual(['old', 'mid', 'new']);
  });

  it('Price sorts high to low, low to high once flipped, unpriced last either way', () => {
    const items = [
      entry({ id: 'none' }),
      entry({ id: 'cheap', hasMarketPrice: true, marketPrice: 2 }),
      entry({ id: 'dear', hasMarketPrice: true, marketPrice: 90 }),
    ];
    expect(applyCollectionFilter(items, 'price').map((e) => e.id)).toEqual(['dear', 'cheap', 'none']);
    expect(applyCollectionFilter(items, 'price', 'asc').map((e) => e.id)).toEqual(['cheap', 'dear', 'none']);
  });
});
