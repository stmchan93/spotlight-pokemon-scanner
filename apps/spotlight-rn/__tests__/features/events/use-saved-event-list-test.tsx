import { act, renderHook } from '@testing-library/react-native';

import type { SpotlightEvent } from '@spotlight/api-client';
import { useSavedEventList } from '@/features/events/hooks/use-saved-event-list';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { resetSavedEventsForTests, toggleSavedEvent } from '@/features/events/saved-events-store';

import { makeEvent, pastFeatured, upcomingFeatured } from './event-fixtures';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(() => Promise.resolve(null)),
    setItem: jest.fn(() => Promise.resolve()),
  },
}));

jest.mock('@/providers/app-providers', () => ({
  useAppServices: () => ({ sessionOwnerKey: 'owner-a' }),
}));

jest.mock('@/features/events/hooks/use-spotlight-events', () => ({
  useSpotlightEvents: jest.fn(),
}));

const later = makeEvent({ id: 'austin-2027-01', startDate: '2027-01-30', endDate: '2027-01-31' });
const FEED: SpotlightEvent[] = [upcomingFeatured, later, pastFeatured];

describe('useSavedEventList', () => {
  beforeEach(() => {
    resetSavedEventsForTests();
    jest.mocked(useSpotlightEvents).mockReturnValue({
      events: FEED,
      loading: false,
      failed: false,
      refresh: jest.fn(async () => undefined),
    });
  });

  it('returns the saved shows in feed order and follows toggles', async () => {
    const { result } = renderHook(() => useSavedEventList());
    await act(async () => {});
    expect(result.current.events).toEqual([]);

    act(() => {
      toggleSavedEvent('owner-a', pastFeatured.id);
      toggleSavedEvent('owner-a', later.id);
      toggleSavedEvent('owner-a', 'gone-from-feed');
    });
    expect(result.current.events.map((event) => event.id)).toEqual([later.id, pastFeatured.id]);

    act(() => toggleSavedEvent('owner-a', later.id));
    expect(result.current.events.map((event) => event.id)).toEqual([pastFeatured.id]);
  });
});
