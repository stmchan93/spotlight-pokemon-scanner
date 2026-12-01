import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import type { SpotlightEventsFeed } from '@spotlight/api-client';
import { resetSavedEventsForTests, toggleSavedEvent } from '@/features/events/saved-events-store';
import {
  EventsScreen,
} from '@/features/events/screens/events-screen';
import { openLinkOut } from '@/features/meta-feed/screens/components/open-link-out';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';
import { makeEvent, pastFeatured, upcomingFeatured } from './event-fixtures';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
  // Runs the effect once, like a page that is focused and stays focused.
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(effect, [effect]);
  },
}));

jest.mock('@/features/meta-feed/screens/components/open-link-out', () => ({
  openLinkOut: jest.fn(async () => undefined),
}));

jest.mock('@/providers/auth-provider', () => ({
  ...jest.requireActual('@/providers/auth-provider'),
  useAuth: () => ({ accessToken: null }),
}));

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn((key: string) => Promise.resolve(store.has(key) ? store.get(key)! : null)),
      setItem: jest.fn((key: string, value: string) => {
        store.set(key, value);
        return Promise.resolve();
      }),
      removeItem: jest.fn((key: string) => {
        store.delete(key);
        return Promise.resolve();
      }),
      clear: jest.fn(() => {
        store.clear();
        return Promise.resolve();
      }),
      getAllKeys: jest.fn(() => Promise.resolve([...store.keys()])),
      multiGet: jest.fn((keys: string[]) => Promise.resolve(keys.map((key) => [key, store.get(key) ?? null]))),
      multiSet: jest.fn((pairs: [string, string][]) => {
        pairs.forEach(([key, value]) => store.set(key, value));
        return Promise.resolve();
      }),
      multiRemove: jest.fn((keys: string[]) => {
        keys.forEach((key) => store.delete(key));
        return Promise.resolve();
      }),
    },
  };
});

const laterTicketed = makeEvent({
  id: 'pomona-2026-12',
  shortTitle: 'Spotlight Pomona',
  title: 'Spotlight at the Pomona Fairplex',
  city: 'Pomona, CA',
  startDate: '2026-12-05',
  endDate: '2026-12-06',
  featured: false,
  ticketUrl: 'https://example.com/tickets/pomona',
});
const upcomingNoTickets = makeEvent({
  id: 'irvine-2027-01',
  shortTitle: 'Spotlight Irvine',
  city: 'Irvine, CA',
  startDate: '2027-01-09',
  endDate: '2027-01-09',
  featured: true,
  ticketUrl: null,
});
const pastTicketed = { ...pastFeatured, ticketUrl: 'https://example.com/tickets/ontario' };

const FEED: SpotlightEventsFeed = {
  items: [upcomingFeatured, laterTicketed, upcomingNoTickets, pastTicketed],
};

function renderEvents(fetchSpotlightEvents: () => Promise<SpotlightEventsFeed | null> = async () => FEED) {
  return renderWithProviders(
    <EventsScreen />,
    { spotlightRepository: createTestSpotlightRepository({ fetchSpotlightEvents }) },
  );
}

function cardIds() {
  return screen.queryAllByTestId(/^event-card-[^-]+-\d{4}-\d{2}$/).map((node) => node.props.testID);
}

describe('EventsScreen', () => {
  beforeEach(async () => {
    resetSavedEventsForTests();
    await AsyncStorage.clear();
    mockPush.mockClear();
    jest.mocked(openLinkOut).mockClear();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('has no featured carousel; upcoming shows are listed once', async () => {
    renderEvents();
    expect(await screen.findByTestId('event-card-hawaii-2026-10')).toBeTruthy();
    expect(screen.queryByTestId('events-featured')).toBeNull();
  });

  it('lists only upcoming shows; the PAST EVENTS chip swaps in the rest', async () => {
    renderEvents();
    await screen.findByTestId('event-card-hawaii-2026-10');
    expect(cardIds()).toEqual([
      'event-card-hawaii-2026-10',
      'event-card-pomona-2026-12',
      'event-card-irvine-2027-01',
    ]);
    expect(screen.queryByTestId('events-title')).toBeNull();

    fireEvent.press(screen.getByTestId('events-filter-past'));
    expect(cardIds()).toEqual(['event-card-ontario-2026-08']);
    fireEvent.press(screen.getByTestId('events-filter-past'));
    expect(cardIds()).toHaveLength(3);
  });

  it('shows the chips in Figma order: LOCATION, DATE, SAVED, PAST EVENTS', async () => {
    renderEvents();
    await screen.findByTestId('event-card-hawaii-2026-10');
    const chips = within(screen.getByTestId('events-filters'))
      .getAllByTestId(/^events-filter-[a-z]+$/)
      .map((node) => node.props.testID);
    expect(chips).toEqual(['events-filter-location', 'events-filter-date', 'events-filter-saved', 'events-filter-past']);
    // 12 above and below the chip row.
    const rowStyle = StyleSheet.flatten(screen.getByTestId('events-filters').props.contentContainerStyle);
    expect(rowStyle.paddingVertical).toBe(12);
    expect(rowStyle.paddingTop).toBeUndefined();
    expect(rowStyle.paddingBottom).toBeUndefined();
    expect(screen.queryByTestId('events-tabs')).toBeNull();
    expect(screen.queryByTestId('events-tickets-empty')).toBeNull();
  });

  it('PAST EVENTS shows an empty state when nothing is past', async () => {
    renderEvents(async () => ({ items: [upcomingFeatured] }));
    await screen.findByTestId('event-card-hawaii-2026-10');
    fireEvent.press(screen.getByTestId('events-filter-past'));
    expect(screen.getByTestId('events-past-empty')).toBeTruthy();
  });

  it('LOCATION picks a state from the feed and the chip names it', async () => {
    renderEvents();
    await screen.findByTestId('event-card-hawaii-2026-10');
    fireEvent.press(screen.getByTestId('events-filter-location'));
    expect(screen.getByTestId('events-location-sheet-option-all')).toBeTruthy();
    expect(screen.getByTestId('events-location-sheet-option-HI')).toBeTruthy();
    expect(screen.queryByTestId('events-location-sheet-option-TX')).toBeNull();

    fireEvent.press(screen.getByTestId('events-location-sheet-option-CA'));
    expect(cardIds()).toEqual(['event-card-pomona-2026-12', 'event-card-irvine-2027-01']);
    expect(screen.getByLabelText('Location, California')).toBeTruthy();

    // The location sticks when PAST EVENTS is on.
    fireEvent.press(screen.getByTestId('events-filter-past'));
    expect(cardIds()).toEqual(['event-card-ontario-2026-08']);

    fireEvent.press(screen.getByTestId('events-filter-location'));
    fireEvent.press(screen.getByTestId('events-location-sheet-option-all'));
    fireEvent.press(screen.getByTestId('events-filter-past'));
    expect(cardIds()).toHaveLength(3);
  });

  it('DATE lists the show dates in the current location and filters to one', async () => {
    renderEvents();
    await screen.findByTestId('event-card-hawaii-2026-10');
    fireEvent.press(screen.getByTestId('events-filter-location'));
    fireEvent.press(screen.getByTestId('events-location-sheet-option-CA'));

    fireEvent.press(screen.getByTestId('events-filter-date'));
    expect(screen.getByTestId('events-date-sheet-option-2026-12-05')).toBeTruthy();
    expect(screen.getByTestId('events-date-sheet-option-2027-01-09')).toBeTruthy();
    // Hawaii's date isn't offered while California is picked.
    expect(screen.queryByTestId(`events-date-sheet-option-${upcomingFeatured.startDate}`)).toBeNull();

    fireEvent.press(screen.getByTestId('events-date-sheet-option-2027-01-09'));
    expect(cardIds()).toEqual(['event-card-irvine-2027-01']);
    expect(screen.getByLabelText('Date, Jan. 9')).toBeTruthy();
  });

  it('pushes the detail route when a card is pressed', async () => {
    renderEvents();
    fireEvent.press(await screen.findByTestId('event-card-pomona-2026-12'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'pomona-2026-12' } });
  });

  it('SAVED starts empty and fills when a show is saved (from its detail page)', async () => {
    renderEvents();
    await screen.findByTestId('event-card-hawaii-2026-10');
    // Figma 6813:14257 draws no heart on the row; the detail page's heart saves.
    expect(screen.queryByTestId('event-card-pomona-2026-12-save')).toBeNull();

    fireEvent.press(screen.getByTestId('events-filter-saved'));
    expect(screen.getByTestId('events-saved-empty')).toBeTruthy();
    expect(cardIds()).toEqual([]);

    act(() => toggleSavedEvent('anonymous', 'pomona-2026-12'));
    expect(screen.queryByTestId('events-saved-empty')).toBeNull();
    expect(cardIds()).toEqual(['event-card-pomona-2026-12']);
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      '@spotlight/events/saved/anonymous',
      JSON.stringify(['pomona-2026-12']),
    );
  });

  it('chips are the shared white gray-200 filter chips; SAVED has no arrow', async () => {
    renderEvents();
    await screen.findByTestId('event-card-hawaii-2026-10');
    const off = StyleSheet.flatten(screen.getByTestId('events-filter-saved').props.style);
    expect(off).toMatchObject({ backgroundColor: '#FFFFFF', borderColor: '#E8E8E8', borderRadius: 8 });
    fireEvent.press(screen.getByTestId('events-filter-saved'));
    const on = StyleSheet.flatten(screen.getByTestId('events-filter-saved').props.style);
    expect(on).toMatchObject({ backgroundColor: '#1A1A1A' });
    expect(screen.getByText('SAVED')).toBeTruthy();
  });

  it('rows follow Figma 6813:14257: 16/12 padding, 12 to a 117x123 flyer, Bold 14 title, Regular 12 meta, Medium 11 tags', async () => {
    renderEvents();
    const card = await screen.findByTestId('event-card-hawaii-2026-10');
    expect(StyleSheet.flatten(card.props.style)).toMatchObject({ gap: 12, paddingHorizontal: 16, paddingVertical: 12 });
    const title = StyleSheet.flatten(within(card).getByText(upcomingFeatured.shortTitle.toUpperCase()).props.style);
    expect(title).toMatchObject({ fontFamily: 'SpotlightBodyBold', fontSize: 14, color: '#1A1A1A' });
    const city = StyleSheet.flatten(within(card).getByText(upcomingFeatured.city.toUpperCase()).props.style);
    expect(city).toMatchObject({ fontFamily: 'SpotlightBodyRegular', fontSize: 12, color: '#4A4A4A' });
    const tag = StyleSheet.flatten(within(card).getByText('TIX ON SALE').props.style);
    expect(tag).toMatchObject({ fontFamily: 'SpotlightBodyMedium', fontSize: 11, color: '#1A1A1A' });
  });

  it('shows the error card when the read fails', async () => {
    renderEvents(async () => {
      throw new Error('offline');
    });
    expect(await screen.findByTestId('events-error')).toBeTruthy();
    expect(screen.getByText("Couldn't load events")).toBeTruthy();
  });

  it('shows the error card when the route is absent (null feed)', async () => {
    renderEvents(async () => null);
    expect(await screen.findByTestId('events-error')).toBeTruthy();
  });

  it('retries from the error card', async () => {
    const fetchSpotlightEvents = jest.fn<Promise<SpotlightEventsFeed | null>, []>(async () => null);
    renderEvents(fetchSpotlightEvents);
    await screen.findByTestId('events-error');

    fetchSpotlightEvents.mockResolvedValueOnce(FEED);
    fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByTestId('event-card-hawaii-2026-10')).toBeTruthy();
  });

  it('has no menu, search or share (owner, 2026-11-23)', async () => {
    renderEvents();
    await screen.findByTestId('event-card-hawaii-2026-10');
    expect(screen.queryByTestId('events-menu')).toBeNull();
    expect(screen.queryByTestId('events-search')).toBeNull();
    expect(screen.queryByTestId('events-share')).toBeNull();
  });
});

