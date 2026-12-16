import type { HotCard, InventoryCardEntry } from '@spotlight/api-client';

import {
  hotCardQuality,
  ownedQuantityByCard,
  sealedCountLabel,
  todaysMoverPriceChange,
  todaysMovers,
} from '@/features/home/overview-model';

function hot(overrides: Partial<HotCard> = {}): HotCard {
  return {
    cardId: 'c1', game: 'pokemon', name: 'Gengar', number: '193', setName: 'Perfect Order', imageUrl: null,
    distinctUsers: 3, baselineRatio: 2, priceNow: 10, changePercent7d: null, currencyCode: 'USD',
    ...overrides,
  };
}

describe('hotCardQuality', () => {
  it('names the raw condition the price is for', () => {
    expect(hotCardQuality(hot({ priceKind: 'raw', condition: 'NM' }))).toEqual({
      kind: 'raw', conditionLabel: 'Near Mint', graderLabel: null, gradeLabel: null,
    });
    expect(hotCardQuality(hot({ priceKind: 'raw', condition: 'LP' })).conditionLabel).toBe('Lightly Played');
  });

  it('a slab price shows its grade', () => {
    expect(hotCardQuality(hot({ priceKind: 'slab', grader: 'PSA', grade: '10' }))).toEqual({
      kind: 'slab', conditionLabel: null, graderLabel: 'PSA', gradeLabel: '10',
    });
  });

  it('an older backend (no fields) prices the raw NM lane; no price, no line', () => {
    expect(hotCardQuality(hot()).conditionLabel).toBe('Near Mint');
    expect(hotCardQuality(hot({ priceNow: null })).conditionLabel).toBeNull();
  });
});

describe('sealedCountLabel', () => {
  it('compacts the total and hides an unknown one', () => {
    expect(sealedCountLabel(1234)).toBe('1.2K');
    expect(sealedCountLabel(100)).toBe('100');
    expect(sealedCountLabel(0)).toBe('0');
    expect(sealedCountLabel(null)).toBeNull();
    expect(sealedCountLabel(undefined)).toBeNull();
  });
});

describe('todaysMovers', () => {
  const entry = (id: string, dayChangeAmount: number | null, quantity = 1, overrides: Partial<InventoryCardEntry> = {}) => ({
    id, cardId: id, quantity, dayChangeAmount, dayChangePercent: 10, hasMarketPrice: true, currencyCode: 'USD', marketPrice: 100,
    ...overrides,
  }) as InventoryCardEntry;

  it('ranks holdings by dollar impact (change × copies), gains and drops alike', () => {
    const movers = todaysMovers([entry('small', 5), entry('triple', 40, 3), entry('drop', -90), entry('big', 100)]);
    expect(movers.map((m) => [m.entry.id, m.contribution])).toEqual([
      ['triple', 120], ['big', 100], ['drop', -90], ['small', 5],
    ]);
  });

  it('skips no snapshot, sub-cent moves, withheld prices, non-USD and zero copies', () => {
    expect(todaysMovers([
      entry('none', null),
      entry('tiny', 0.004),
      entry('withheld', 50, 1, { hasMarketPrice: false }),
      entry('yen', 50, 1, { currencyCode: 'JPY' }),
      entry('gone', 50, 0),
    ])).toEqual([]);
    expect(todaysMovers(null)).toEqual([]);
  });

  it('caps at the limit', () => {
    expect(todaysMovers(Array.from({ length: 9 }, (_, i) => entry(`c${i}`, i + 1)), 6)).toHaveLength(6);
  });

  it('labels the impact with the per-copy percent and TODAY', () => {
    const [up] = todaysMovers([entry('a', 70.8, 3, { dayChangePercent: 8.1 })]);
    expect(todaysMoverPriceChange(up)).toEqual({ amountLabel: '$212.40', direction: 'up', percentLabel: '8.1%', sinceLabel: 'today' });
    const [down] = todaysMovers([entry('b', -12, 1, { dayChangePercent: null })]);
    expect(todaysMoverPriceChange(down)).toMatchObject({ amountLabel: '$12.00', direction: 'down', percentLabel: null });
  });
});

describe('ownedQuantityByCard', () => {
  const entry = (cardId: string, quantity: number) => ({ cardId, quantity }) as InventoryCardEntry;

  it('sums copies per card and drops zero or bad quantities', () => {
    const owned = ownedQuantityByCard([entry('a', 2), entry('a', 1), entry('b', 0), entry('c', Number.NaN)]);
    expect(owned.get('a')).toBe(3);
    expect(owned.has('b')).toBe(false);
    expect(owned.has('c')).toBe(false);
  });

  it('no cache: nothing owned', () => {
    expect(ownedQuantityByCard(null).size).toBe(0);
  });
});
