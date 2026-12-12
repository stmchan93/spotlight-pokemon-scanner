import { act, fireEvent, screen, within } from '@testing-library/react-native';

import type { SpotlightEventsFeed } from '@spotlight/api-client';
import { AllShowsScreen } from '@/features/events/screens/all-shows-screen';
import { resetSavedEventsForTests, toggleSavedEvent } from '@/features/events/saved-events-store';
import { allShowsHref, formatResultsCount } from '@/features/events/show-sections';
import { resolveScreenName } from '@/lib/observability/posthog-screen-tracker';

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

let mockIsGuest = false;
jest.mock('@/providers/auth-provider', () => ({
  ...jest.requireActual('@/providers/auth-provider'),
  useAuth: () => ({
    accessToken: mockIsGuest ? null : 'user-token',
    currentUser: mockIsGuest ? null : { id: 'user-1' },
    ensureGuestSession: jest.fn(),
    isGuest: mockIsGuest,
  }),
}));

// Hawaii (featured) is the hero; eight more upcoming shows across TX and CA.
const more = Array.from({ length: 8 }, (_, index) =>
  makeEvent({
    id: `show${String.fromCharCode(97 + index)}-2027-0${index + 1}`,
    featured: false,
    city: index % 2 === 0 ? 'Austin, TX' : 'Pomona, CA',
    startDate: `2027-0${index + 1}-10`,
    endDate: `2027-0${index + 1}-10`,
  }),
);
const FEED: SpotlightEventsFeed = { items: [upcomingFeatured, pastFeatured, ...more] };

function renderScreen(props: Partial<Parameters<typeof AllShowsScreen>[0]> = {}) {
  const onBack = jest.fn();
  renderWithProviders(<AllShowsScreen onBack={onBack} {...props} />, {
    spotlightRepository: createTestSpotlightRepository({ fetchSpotlightEvents: async () => FEED }),
  });
  return { onBack };
}

function rowIds() {
  const rows = screen.queryByTestId('all-shows-sections-rows');
  return rows ? within(rows).queryAllByTestId(/^event-card-[a-z]+-\d{4}-\d{2}$/).map((node) => node.props.testID) : [];
}

describe('AllShowsScreen', () => {
  beforeEach(() => {
    mockIsGuest = false;
    mockPush.mockClear();
    resetSavedEventsForTests();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('centred toolbar: ALL SHOWS over the upcoming count; back goes back', async () => {
    const { onBack } = renderScreen();
    expect(await screen.findByTestId('all-shows-sections-hero')).toBeTruthy();
    expect(screen.getByTestId('all-shows-toolbar-title').props.children).toBe('ALL SHOWS');
    expect(screen.getByTestId('all-shows-toolbar-subtitle').props.children).toBe('9 RESULTS');
    fireEvent.press(screen.getByTestId('all-shows-back'));
    expect(onBack).toHaveBeenCalled();
  });

  it('pages the rows 5 at a time with SHOW MORE, then shows the PAST SHOWS rail', async () => {
    renderScreen();
    await screen.findByTestId('all-shows-sections-hero');
    expect(rowIds()).toHaveLength(5);
    fireEvent.press(screen.getByTestId('all-shows-show-more'));
    expect(rowIds()).toHaveLength(8);
    expect(screen.queryByTestId('all-shows-show-more')).toBeNull();
    expect(within(screen.getByTestId('all-shows-sections-past-rail')).getByTestId('event-card-ontario-2026-08')).toBeTruthy();
  });

  it('the filter sheet narrows by location and the count follows', async () => {
    renderScreen();
    await screen.findByTestId('all-shows-sections-hero');
    fireEvent.press(screen.getByTestId('all-shows-filter'));
    fireEvent.press(screen.getByTestId('all-shows-filter-sheet-location-TX'));
    expect(screen.getByTestId('all-shows-toolbar-subtitle').props.children).toBe('4 RESULTS');
    expect(screen.getByTestId('all-shows-filter-badge')).toBeTruthy();
  });

  it('?past=1 lists past shows as rows under PAST SHOWS, no hero', async () => {
    renderScreen({ initialPastOnly: true });
    expect(await screen.findByText('PAST SHOWS')).toBeTruthy();
    expect(screen.queryByTestId('all-shows-sections-hero')).toBeNull();
    expect(rowIds()).toEqual(['event-card-ontario-2026-08']);
    expect(screen.getByTestId('all-shows-toolbar-subtitle').props.children).toBe('1 RESULT');
  });

  it('?saved=1 shows only bookmarked shows', async () => {
    renderScreen({ initialSavedOnly: true });
    expect(await screen.findByTestId('all-shows-saved-empty')).toBeTruthy();
    act(() => toggleSavedEvent('anonymous', 'showb-2027-02'));
    expect(screen.getByTestId('all-shows-sections-hero')).toBeTruthy();
    expect(screen.getByTestId('all-shows-toolbar-subtitle').props.children).toBe('1 RESULT');
  });

  it('guests see no SAVED / PAST toggles or past rail', async () => {
    mockIsGuest = true;
    renderScreen({ initialPastOnly: true });
    expect(await screen.findByTestId('all-shows-sections-hero')).toBeTruthy();
    expect(screen.queryByTestId('all-shows-sections-past-rail')).toBeNull();
    fireEvent.press(screen.getByTestId('all-shows-filter'));
    expect(screen.queryByTestId('all-shows-filter-sheet-saved')).toBeNull();
    expect(screen.queryByTestId('all-shows-filter-sheet-past')).toBeNull();
  });
});

describe('All Shows helpers', () => {
  it('builds the /shows href', () => {
    expect(allShowsHref()).toBe('/shows');
    expect(allShowsHref({ past: true })).toBe('/shows?past=1');
    expect(allShowsHref({ saved: true, past: true })).toBe('/shows?saved=1&past=1');
  });

  it('formats the result count', () => {
    expect(formatResultsCount(1)).toBe('1 RESULT');
    expect(formatResultsCount(1200)).toBe('1,200 RESULTS');
  });

  it('reports /shows as all_shows', () => {
    expect(resolveScreenName('/shows')).toBe('all_shows');
  });
});
