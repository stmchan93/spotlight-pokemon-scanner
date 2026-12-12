import { StyleSheet } from 'react-native';
import { act, fireEvent, screen, within } from '@testing-library/react-native';

import type { SpotlightEventsFeed } from '@spotlight/api-client';
import type { CollapsiblePageProps } from '@/components/page-tab-pager';
import { CARD_SHOW_RAIL_CARD_WIDTH } from '@/features/events/components/card-shows-cards';
import { resetSavedEventsForTests, toggleSavedEvent } from '@/features/events/saved-events-store';
import { SavedEventsPage } from '@/features/portfolio/components/saved-events-page';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';
import { makeEvent, pastFeatured, upcomingFeatured } from './event-fixtures';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    const { useEffect } = jest.requireActual<typeof import('react')>('react');
    useEffect(effect, [effect]);
  },
}));

jest.mock('@/providers/auth-provider', () => ({
  ...jest.requireActual('@/providers/auth-provider'),
  useAuth: () => ({ accessToken: 'user-token', currentUser: { id: 'user-1' }, ensureGuestSession: jest.fn(), isGuest: false }),
}));

const PAGE: CollapsiblePageProps = {
  contentContainerStyle: { minHeight: 0, paddingTop: 0 },
  onScroll: () => undefined,
  progressViewOffset: 0,
  scrollEventThrottle: 16,
  scrollToOverflowEnabled: false,
};

// Soonest first: Hawaii (10/24) < seattle (12/12) < austin (1/30) < dallas (2/10) < reno (3/10).
const seattle = makeEvent({ id: 'seattle-2026-12', featured: false, shortTitle: 'Spotlight Seattle', city: 'Seattle, WA', startDate: '2026-12-12', endDate: '2026-12-13', tableCount: 275 });
const austin = makeEvent({ id: 'austin-2027-01', featured: false, city: 'Austin, TX', startDate: '2027-01-30', endDate: '2027-01-31' });
const dallas = makeEvent({ id: 'dallas-2027-02', featured: false, city: 'Dallas, TX', startDate: '2027-02-10', endDate: '2027-02-10' });
const reno = makeEvent({ id: 'renos-2027-03', featured: false, city: 'Reno, NV', startDate: '2027-03-10', endDate: '2027-03-10' });
const FEED: SpotlightEventsFeed = { items: [reno, upcomingFeatured, pastFeatured, dallas, seattle, austin] };

function renderPage(fetchSpotlightEvents: () => Promise<SpotlightEventsFeed | null> = async () => FEED) {
  return renderWithProviders(<SavedEventsPage page={PAGE} />, {
    spotlightRepository: createTestSpotlightRepository({ fetchSpotlightEvents }),
  });
}

function save(...ids: string[]) {
  act(() => {
    ids.forEach((id) => toggleSavedEvent('anonymous', id));
  });
}

function ids(container: ReturnType<typeof screen.getByTestId>) {
  return within(container).queryAllByTestId(/^event-card-[a-z]+-\d{4}-\d{2}$/).map((node) => node.props.testID);
}

describe('Profile → CARD SHOWS (SavedEventsPage, Figma 7373:17283)', () => {
  beforeEach(() => {
    mockPush.mockClear();
    resetSavedEventsForTests();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('nothing saved: only the UPCOMING rail (no UPCOMING SHOW / SAVED SHOWS, no empty card)', async () => {
    renderPage();
    const rail = await screen.findByTestId('portfolio-events-upcoming-rail');
    expect(screen.queryByText('UPCOMING SHOW')).toBeNull();
    expect(screen.queryByText('SAVED SHOWS')).toBeNull();
    expect(screen.queryByTestId('portfolio-events-hero')).toBeNull();
    expect(screen.queryByTestId('portfolio-events-empty')).toBeNull();
    expect(screen.getByText('UPCOMING')).toBeTruthy();
    // Upcoming only (Ontario is past), soonest first; every bookmark is the outline (unsaved) one.
    expect(ids(rail)).toEqual([
      'event-card-hawaii-2026-10',
      'event-card-seattle-2026-12',
      'event-card-austin-2027-01',
      'event-card-dallas-2027-02',
      'event-card-renos-2027-03',
    ]);
    expect(ids(rail)).not.toContain('event-card-ontario-2026-08');
    expect(within(rail).getByTestId('event-card-seattle-2026-12-save').props.accessibilityLabel).toBe('Save show');
    // The rail card is the 344-wide variant.
    expect(StyleSheet.flatten(within(rail).getByTestId('event-card-seattle-2026-12').props.style).width).toBe(
      CARD_SHOW_RAIL_CARD_WIDTH,
    );
    // The pager's minHeight survives.
    const page = screen.getByTestId('portfolio-events-page');
    expect(StyleSheet.flatten(page.props.contentContainerStyle).minHeight).toBe(PAGE.contentContainerStyle.minHeight);
  });

  it('nothing saved and nothing upcoming: the FIND MORE SHOWS row', async () => {
    renderPage(async () => ({ items: [pastFeatured] }));
    await screen.findByTestId('portfolio-events-empty');
    expect(screen.queryByTestId('portfolio-events-upcoming-rail')).toBeNull();
    fireEvent.press(screen.getByTestId('portfolio-events-find-more'));
    expect(mockPush).toHaveBeenLastCalledWith('/shows');
  });

  it('lays out UPCOMING SHOW (soonest saved), SAVED SHOWS (the rest), UPCOMING (unsaved)', async () => {
    renderPage();
    await screen.findByTestId('portfolio-events-upcoming-rail');
    save(austin.id, seattle.id, pastFeatured.id);

    const hero = await screen.findByTestId('portfolio-events-hero');
    expect(screen.getByText('UPCOMING SHOW')).toBeTruthy();
    expect(within(hero).getByText('WASHINGTON')).toBeTruthy();
    expect(within(hero).getByText('SPOTLIGHT SEATTLE')).toBeTruthy();
    expect(within(hero).getByTestId('portfolio-events-hero-stat-dates')).toBeTruthy();
    expect(within(hero).getByTestId('portfolio-events-hero-stat-hours')).toBeTruthy();
    expect(within(hero).getByText('TABLES')).toBeTruthy();
    expect(within(hero).getByTestId('portfolio-events-hero-save').props.accessibilityLabel).toBe('Remove from saved shows');

    // SAVED SHOWS: other saved upcoming first, then saved past.
    expect(screen.getByText('SAVED SHOWS')).toBeTruthy();
    expect(ids(screen.getByTestId('portfolio-events-saved-rows'))).toEqual([
      'event-card-austin-2027-01',
      'event-card-ontario-2026-08',
    ]);
    expect(screen.getByTestId('event-card-austin-2027-01-save').props.accessibilityLabel).toBe('Remove from saved shows');

    // UPCOMING rail: only the upcoming shows you haven't saved.
    expect(ids(screen.getByTestId('portfolio-events-upcoming-rail'))).toEqual([
      'event-card-hawaii-2026-10',
      'event-card-dallas-2027-02',
      'event-card-renos-2027-03',
    ]);
  });

  it('VIEW SHOW, row taps and rail taps open the show; VIEW ALL opens All Shows', async () => {
    renderPage();
    await screen.findByTestId('portfolio-events-upcoming-rail');
    save(seattle.id, austin.id);

    fireEvent.press(await screen.findByTestId('portfolio-events-hero-view'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: seattle.id } });
    fireEvent.press(screen.getByTestId('portfolio-events-hero-open'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: seattle.id } });
    fireEvent.press(screen.getByTestId('event-card-austin-2027-01'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: austin.id } });
    fireEvent.press(screen.getByTestId('event-card-dallas-2027-02'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: dallas.id } });
    fireEvent.press(screen.getByTestId('portfolio-events-upcoming-header-action'));
    expect(mockPush).toHaveBeenLastCalledWith('/shows');
  });

  it('bookmark taps save from the rail and unsave from SAVED SHOWS / the hero', async () => {
    renderPage();
    const rail = await screen.findByTestId('portfolio-events-upcoming-rail');

    // Save from the rail: it becomes UPCOMING SHOW (the only saved show).
    fireEvent.press(within(rail).getByTestId('event-card-dallas-2027-02-save'));
    const hero = await screen.findByTestId('portfolio-events-hero');
    expect(within(hero).getByText('TEXAS')).toBeTruthy();
    expect(ids(screen.getByTestId('portfolio-events-upcoming-rail'))).not.toContain('event-card-dallas-2027-02');

    // A second, later show lands in SAVED SHOWS; un-bookmarking it moves it back to the rail.
    fireEvent.press(within(screen.getByTestId('portfolio-events-upcoming-rail')).getByTestId('event-card-renos-2027-03-save'));
    expect(ids(screen.getByTestId('portfolio-events-saved-rows'))).toEqual(['event-card-renos-2027-03']);
    fireEvent.press(within(screen.getByTestId('portfolio-events-saved-rows')).getByTestId('event-card-renos-2027-03-save'));
    expect(screen.queryByTestId('portfolio-events-saved-rows')).toBeNull();
    expect(ids(screen.getByTestId('portfolio-events-upcoming-rail'))).toContain('event-card-renos-2027-03');

    // Unsave the hero: back to the rail-only page.
    fireEvent.press(screen.getByTestId('portfolio-events-hero-save'));
    expect(screen.queryByTestId('portfolio-events-hero')).toBeNull();
    expect(screen.queryByText('UPCOMING SHOW')).toBeNull();
  });

  it('shows a retry card when the feed fails and nothing is cached', async () => {
    renderPage(async () => {
      throw new Error('offline');
    });
    expect(await screen.findByTestId('portfolio-events-error')).toBeTruthy();
  });
});
