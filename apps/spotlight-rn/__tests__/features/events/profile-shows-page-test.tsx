import { StyleSheet } from 'react-native';
import { act, fireEvent, screen, within } from '@testing-library/react-native';

import type { SpotlightEventsFeed } from '@spotlight/api-client';
import type { CollapsiblePageProps } from '@/components/page-tab-pager';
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

const austin = makeEvent({ id: 'austin-2027-01', featured: false, city: 'Austin, TX', startDate: '2027-01-30', endDate: '2027-01-31' });
const unsaved = makeEvent({ id: 'dallas-2027-02', featured: false, startDate: '2027-02-10', endDate: '2027-02-10' });
const FEED: SpotlightEventsFeed = { items: [upcomingFeatured, pastFeatured, austin, unsaved] };

function renderPage() {
  return renderWithProviders(<SavedEventsPage page={PAGE} />, {
    spotlightRepository: createTestSpotlightRepository({ fetchSpotlightEvents: async () => FEED }),
  });
}

describe('Profile → SHOW (SavedEventsPage)', () => {
  beforeEach(() => {
    mockPush.mockClear();
    resetSavedEventsForTests();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('with nothing saved: only FIND MORE SHOWS, no empty card', async () => {
    renderPage();
    await screen.findByTestId('portfolio-events-empty');
    expect(screen.queryByText('No saved shows')).toBeNull();
    expect(screen.queryByText('Tap the bookmark on any show to save it here.')).toBeNull();
    fireEvent.press(screen.getByTestId('portfolio-events-find-more'));
    expect(mockPush).toHaveBeenLastCalledWith('/shows');
  });

  it('nothing saved: FIND MORE SHOWS, then upcoming shows to save; the pager height stays', async () => {
    renderPage();
    await screen.findByTestId('portfolio-events-empty');
    const more = await screen.findByTestId('portfolio-events-more');
    expect(within(more).getByTestId('event-card-austin-2027-01')).toBeTruthy();
    const page = screen.getByTestId('portfolio-events-page');
    // Dropping the pager minHeight slid FIND MORE SHOWS under the tabs (owner, 2026-12-08).
    expect(StyleSheet.flatten(page.props.contentContainerStyle).minHeight).toBe(PAGE.contentContainerStyle.minHeight);
    expect(page.props.scrollEnabled).not.toBe(false);
  });

  it('lays out the saved shows: hero, rows, FIND MORE, PAST SHOWS rail', async () => {
    renderPage();
    await screen.findByTestId('portfolio-events-empty');
    act(() => {
      toggleSavedEvent('anonymous', upcomingFeatured.id);
      toggleSavedEvent('anonymous', austin.id);
      toggleSavedEvent('anonymous', pastFeatured.id);
    });
    const hero = await screen.findByTestId('portfolio-events-sections-hero');
    expect(within(hero).getByTestId('portfolio-events-sections-hero-save').props.accessibilityLabel).toBe(
      'Remove from saved shows',
    );
    expect(within(screen.getByTestId('portfolio-events-sections-rows')).getByTestId('event-card-austin-2027-01')).toBeTruthy();
    // Unsaved shows only appear under "More upcoming shows", never among the saved ones.
    expect(within(screen.getByTestId('portfolio-events-sections')).queryByTestId('event-card-dallas-2027-02')).toBeNull();
    expect(within(screen.getByTestId('portfolio-events-more')).getByTestId('event-card-dallas-2027-02')).toBeTruthy();
    expect(screen.getByTestId('portfolio-events-find-more')).toBeTruthy();
    expect(
      within(screen.getByTestId('portfolio-events-sections-past-rail')).getByTestId('event-card-ontario-2026-08'),
    ).toBeTruthy();

    fireEvent.press(screen.getByTestId('portfolio-events-sections-upcoming-header-action'));
    expect(mockPush).toHaveBeenLastCalledWith('/shows?saved=1');
    fireEvent.press(screen.getByTestId('portfolio-events-sections-past-header-action'));
    expect(mockPush).toHaveBeenLastCalledWith('/shows?saved=1&past=1');
  });

  it('un-bookmarking a row drops it from the page', async () => {
    renderPage();
    await screen.findByTestId('portfolio-events-empty');
    act(() => {
      toggleSavedEvent('anonymous', upcomingFeatured.id);
      toggleSavedEvent('anonymous', austin.id);
    });
    fireEvent.press(await screen.findByTestId('event-card-austin-2027-01-save'));
    // Gone from the saved shows (it moves down to "More upcoming shows").
    expect(within(screen.getByTestId('portfolio-events-sections')).queryByTestId('event-card-austin-2027-01')).toBeNull();
  });
});
