import { cardShowsOrder } from '@/features/events/show-sections';

import { makeEvent } from './event-fixtures';

const soon = makeEvent({ id: 'soon', featured: false, status: 'upcoming', startDate: '2027-01-10', endDate: '2027-01-10' });
const later = makeEvent({ id: 'later', featured: true, status: 'upcoming', startDate: '2027-03-01', endDate: '2027-03-02' });
const middle = makeEvent({ id: 'middle', featured: false, status: 'live', startDate: '2027-02-01', endDate: '2027-02-01' });
const recentPast = makeEvent({ id: 'recent-past', status: 'past', startDate: '2026-11-01', endDate: '2026-11-01' });
const oldPast = makeEvent({ id: 'old-past', status: 'past', startDate: '2026-02-01', endDate: '2026-02-01' });

const ids = (events: readonly { id: string }[]) => events.map((event) => event.id);

describe('cardShowsOrder', () => {
  it('heroes the soonest upcoming show (not the featured one), then upcoming soonest first, then past newest first', () => {
    const { hero, rows } = cardShowsOrder([oldPast, later, recentPast, soon, middle]);
    expect(hero?.id).toBe('soon');
    expect(ids(rows)).toEqual(['middle', 'later', 'recent-past', 'old-past']);
  });

  it('leaves past shows out when asked (guests)', () => {
    const { hero, rows } = cardShowsOrder([oldPast, later, recentPast, soon], { includePast: false });
    expect(hero?.id).toBe('soon');
    expect(ids(rows)).toEqual(['later']);
  });

  it('has no hero when nothing is upcoming; every past show is a row', () => {
    const { hero, rows } = cardShowsOrder([oldPast, recentPast]);
    expect(hero).toBeNull();
    expect(ids(rows)).toEqual(['recent-past', 'old-past']);
    expect(cardShowsOrder([oldPast], { includePast: false })).toEqual({ hero: null, rows: [] });
  });

  it('breaks start-date ties by id so the order is stable', () => {
    const a = makeEvent({ id: 'a', status: 'upcoming', startDate: '2027-01-10', endDate: '2027-01-10' });
    const b = makeEvent({ id: 'b', status: 'upcoming', startDate: '2027-01-10', endDate: '2027-01-10' });
    const { hero, rows } = cardShowsOrder([b, a]);
    expect(hero?.id).toBe('a');
    expect(ids(rows)).toEqual(['b']);
  });

  it('is empty for no events', () => {
    expect(cardShowsOrder([])).toEqual({ hero: null, rows: [] });
  });
});
