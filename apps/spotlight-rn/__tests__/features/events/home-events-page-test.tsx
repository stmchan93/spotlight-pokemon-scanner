import { fireEvent, screen, within } from '@testing-library/react-native';

import type { SpotlightEventsFeed } from '@spotlight/api-client';
import { resetSavedEventsForTests } from '@/features/events/saved-events-store';
import { HomeEventsPage } from '@/features/home/pages/events-page';
import { capturePostHogEvent } from '@/lib/observability/posthog';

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

jest.mock('@/lib/observability/posthog', () => ({
  ...jest.requireActual('@/lib/observability/posthog'),
  capturePostHogEvent: jest.fn(),
}));

// Home → SHOW is a guest surface; most cases run signed out.
let mockIsGuest = true;
jest.mock('@/providers/auth-provider', () => ({
  ...jest.requireActual('@/providers/auth-provider'),
  useAuth: () => ({
    accessToken: mockIsGuest ? null : 'user-token',
    currentUser: mockIsGuest ? null : { id: 'user-1' },
    ensureGuestSession: jest.fn(),
    isGuest: mockIsGuest,
  }),
}));

// Pomona (10/01) is the soonest upcoming show, so it is the hero over the featured Hawaii (10/24).
const pomona = makeEvent({ id: 'pomona-2026-10', featured: false, shortTitle: 'Spotlight Pomona', city: 'Pomona, CA', startDate: '2026-10-01', endDate: '2026-10-01', tableCount: null });
const austin = makeEvent({ id: 'austin-2027-01', featured: false, city: 'Austin, TX', startDate: '2027-01-30', endDate: '2027-01-31' });
const dallas = makeEvent({ id: 'dallas-2027-02', featured: false, city: 'Dallas, TX', startDate: '2027-02-10', endDate: '2027-02-10' });
const reno = makeEvent({ id: 'renos-2027-03', featured: false, city: 'Reno, NV', startDate: '2027-03-10', endDate: '2027-03-10' });
const olderPast = makeEvent({ id: 'seattle-2026-05', status: 'past', featured: false, city: 'Seattle, WA', startDate: '2026-05-01', endDate: '2026-05-01' });
const FEED: SpotlightEventsFeed = { items: [reno, upcomingFeatured, olderPast, pastFeatured, dallas, pomona, austin] };

function renderPage(fetchSpotlightEvents: () => Promise<SpotlightEventsFeed | null> = async () => FEED) {
  return renderWithProviders(<HomeEventsPage />, {
    spotlightRepository: createTestSpotlightRepository({ fetchSpotlightEvents }),
  });
}

function ids(container: ReturnType<typeof screen.getByTestId>) {
  return within(container).queryAllByTestId(/^event-card-[a-z]+-\d{4}-\d{2}$/).map((node) => node.props.testID);
}

describe('HomeEventsPage (CARD SHOWS)', () => {
  beforeEach(() => {
    mockIsGuest = true;
    mockPush.mockClear();
    jest.mocked(capturePostHogEvent).mockClear();
    resetSavedEventsForTests();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('UPCOMING SHOW is the soonest show (not the featured one); ALL SHOWS lists every other upcoming show', async () => {
    renderPage();
    const hero = await screen.findByTestId('home-events-sections-hero');
    expect(screen.getByText('UPCOMING SHOW')).toBeTruthy();
    expect(screen.getByText('ALL SHOWS')).toBeTruthy();
    expect(within(hero).getByLabelText(/^Spotlight Pomona, Oct\. 1/)).toBeTruthy();
    expect(within(hero).getByText('CALIFORNIA')).toBeTruthy();
    expect(within(hero).getByText('SPOTLIGHT POMONA')).toBeTruthy();
    // No table count: the VENDORS column is hidden.
    expect(screen.getByTestId('home-events-sections-hero-stat-dates')).toBeTruthy();
    expect(screen.queryByTestId('home-events-sections-hero-stat-vendors')).toBeNull();
    // Guests: upcoming only, no View all.
    expect(ids(screen.getByTestId('home-events-sections-rows'))).toEqual([
      'event-card-hawaii-2026-10',
      'event-card-austin-2027-01',
      'event-card-dallas-2027-02',
      'event-card-renos-2027-03',
    ]);
    expect(within(screen.getByTestId('event-card-austin-2027-01')).getByText('TEXAS')).toBeTruthy();
    expect(screen.queryByText('VIEW ALL')).toBeNull();
    expect(screen.queryByText('PAST SHOWS')).toBeNull();
  });

  it('signed in, past shows follow the upcoming rows, most recent first', async () => {
    mockIsGuest = false;
    renderPage();
    await screen.findByTestId('home-events-sections-hero');
    expect(ids(screen.getByTestId('home-events-sections-rows'))).toEqual([
      'event-card-hawaii-2026-10',
      'event-card-austin-2027-01',
      'event-card-dallas-2027-02',
      'event-card-renos-2027-03',
      'event-card-ontario-2026-08',
      'event-card-seattle-2026-05',
    ]);
    expect(within(screen.getByTestId('event-card-seattle-2026-05')).getByText('WASHINGTON')).toBeTruthy();
  });

  it('shows the VENDORS count as "275+"', async () => {
    renderPage(async () => ({ items: [upcomingFeatured] }));
    const vendors = await screen.findByTestId('home-events-sections-hero-stat-vendors');
    expect(within(vendors).getByText('VENDORS')).toBeTruthy();
    expect(within(vendors).getByText(`${upcomingFeatured.tableCount}+`)).toBeTruthy();
    expect(screen.queryByText('ALL SHOWS')).toBeNull();
  });

  it('signed in with no upcoming shows, skips the hero and lists past shows', async () => {
    mockIsGuest = false;
    renderPage(async () => ({ items: [olderPast, pastFeatured] }));
    const rows = await screen.findByTestId('home-events-sections-rows');
    expect(ids(rows)).toEqual(['event-card-ontario-2026-08', 'event-card-seattle-2026-05']);
    expect(screen.queryByTestId('home-events-sections-hero')).toBeNull();
    expect(screen.queryByText('UPCOMING SHOW')).toBeNull();
  });

  it('opens a show from VIEW SHOW and from a row', async () => {
    renderPage();
    fireEvent.press(await screen.findByTestId('home-events-sections-hero-view'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'pomona-2026-10' } });
    fireEvent.press(screen.getByTestId('event-card-austin-2027-01'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'austin-2027-01' } });
  });

  it('a guest tapping a bookmark is sent to sign in', async () => {
    renderPage();
    fireEvent.press(await screen.findByTestId('home-events-sections-hero-save'));
    expect(mockPush).toHaveBeenLastCalledWith('/login');
    expect(capturePostHogEvent).not.toHaveBeenCalled();
  });

  it('signed in, the bookmark saves from the hero and from a row', async () => {
    mockIsGuest = false;
    renderPage();
    const heroSave = await screen.findByTestId('home-events-sections-hero-save');
    expect(heroSave.props.accessibilityLabel).toBe('Save show');
    fireEvent.press(heroSave);
    expect(screen.getByTestId('home-events-sections-hero-save').props.accessibilityLabel).toBe('Remove from saved shows');
    expect(capturePostHogEvent).toHaveBeenCalledWith('event_save_toggled', {
      event_id: 'pomona-2026-10',
      saved: true,
      source: 'hero',
    });

    fireEvent.press(screen.getByTestId('event-card-austin-2027-01-save'));
    expect(screen.getByTestId('event-card-austin-2027-01-save').props.accessibilityState).toMatchObject({ selected: true });
    expect(capturePostHogEvent).toHaveBeenLastCalledWith('event_save_toggled', {
      event_id: 'austin-2027-01',
      saved: true,
      source: 'compact',
    });
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('a guest sees the empty state when only past shows remain', async () => {
    renderPage(async () => ({ items: [pastFeatured] }));
    expect(await screen.findByTestId('home-events-empty')).toBeTruthy();
  });

  it('shows the error state when the feed fails', async () => {
    renderPage(async () => {
      throw new Error('offline');
    });
    expect(await screen.findByTestId('home-events-error')).toBeTruthy();
  });
});
