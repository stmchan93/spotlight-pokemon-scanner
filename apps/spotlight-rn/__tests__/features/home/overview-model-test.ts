import type { HotCard } from '@spotlight/api-client';

import { hotCardQuality, sealedCountLabel, upcomingShows } from '@/features/home/overview-model';

import { makeEvent, pastFeatured } from '../events/event-fixtures';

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

describe('upcomingShows', () => {
  it('drops past shows and sorts soonest first', () => {
    const later = makeEvent({ id: 'later', startDate: '2099-05-01', endDate: '2099-05-02' });
    const sooner = makeEvent({ id: 'sooner', startDate: '2099-03-01', endDate: '2099-03-02' });
    expect(upcomingShows([later, pastFeatured, sooner]).map((event) => event.id)).toEqual(['sooner', 'later']);
  });
});
