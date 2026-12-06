import { screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { EventListCard } from '@/features/events/components/event-list-card';
import { eventLocalDate, eventTicketTag } from '@/features/events/live-show';

import { renderWithProviders } from '../../test-utils';
import { makeEvent } from './event-fixtures';

const TZ = 'America/Los_Angeles';

function dayOffset(days: number): string {
  return eventLocalDate(TZ, new Date(Date.now() + days * 86_400_000));
}

function renderCard(overrides: Parameters<typeof makeEvent>[0], variant?: 'list' | 'rail') {
  const event = makeEvent({ id: 'show', timezone: TZ, status: 'upcoming', ...overrides });
  renderWithProviders(<EventListCard event={event} onPress={jest.fn()} variant={variant} />);
}

describe('EventListCard ticket tags', () => {
  it('shows an outlined ON SALE <MON D> tag when tickets go on sale later', () => {
    renderCard({ ticketsOnSaleAt: '2099-12-01', ticketUrl: null });
    const tag = screen.getByTestId('event-card-show-on-sale-date');
    expect(screen.getByText('ON SALE DEC 1')).toBeTruthy();
    expect(screen.queryByTestId('event-card-show-tickets')).toBeNull();
    const style = StyleSheet.flatten(tag.props.style);
    expect(style.borderWidth).toBe(1);
    expect(style.borderColor).toBe('#E8E8E8');
  });

  it('shows the green TIX ON SALE once the on-sale day arrives', () => {
    renderCard({ ticketsOnSaleAt: dayOffset(0), ticketUrl: null });
    expect(screen.getByTestId('event-card-show-tickets')).toBeTruthy();
    expect(screen.getByText('TIX ON SALE')).toBeTruthy();
    expect(screen.queryByTestId('event-card-show-on-sale-date')).toBeNull();
  });

  it('keeps TIX ON SALE for a ticket link with no on-sale date', () => {
    renderCard({ ticketsOnSaleAt: null, ticketUrl: 'https://example.com/t' });
    expect(screen.getByTestId('event-card-show-tickets')).toBeTruthy();
  });

  it('shows no ticket tag without ticket info', () => {
    renderCard({ ticketsOnSaleAt: null, ticketUrl: null });
    expect(screen.queryByTestId('event-card-show-tickets')).toBeNull();
    expect(screen.queryByTestId('event-card-show-on-sale-date')).toBeNull();
    expect(screen.getByTestId('event-card-show-tables')).toBeTruthy();
  });

  it('the rail variant shows no tags', () => {
    renderCard({ ticketsOnSaleAt: '2099-12-01' }, 'rail');
    expect(screen.queryByTestId('event-card-show-on-sale-date')).toBeNull();
    expect(screen.queryByTestId('event-card-show-tables')).toBeNull();
  });
});

describe('eventTicketTag', () => {
  const base = { status: 'upcoming' as const, ticketUrl: null, timezone: TZ };

  it('is null for past shows, even with ticket info', () => {
    expect(eventTicketTag({ ...base, status: 'past', ticketUrl: 'https://x.test', ticketsOnSaleAt: '2000-01-01' }, new Date())).toBeNull();
  });

  it('flips from upcoming to on sale at the on-sale day in the show timezone', () => {
    const event = { ...base, ticketsOnSaleAt: '2026-12-05' };
    // 2026-12-05 07:59Z is still Dec 4 in Los Angeles.
    expect(eventTicketTag(event, new Date('2026-12-05T07:59:00Z'))).toEqual({ kind: 'upcoming', label: 'ON SALE DEC 5' });
    expect(eventTicketTag(event, new Date('2026-12-05T08:00:00Z'))).toEqual({ kind: 'on-sale' });
  });
});
