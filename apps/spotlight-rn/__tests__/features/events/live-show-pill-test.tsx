import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

import type { SpotlightEvent } from '@spotlight/api-client';

import { LiveShowChip, LiveShowPill } from '@/features/events/components/live-show-pill';
import { useLiveShowPill } from '@/features/events/hooks/use-live-show-pill';
import { eventLocalDate, eventLocalTime } from '@/features/events/live-show';
import { resetLiveShowPillForTests } from '@/features/events/live-show-pill-store';
import * as posthog from '@/lib/observability/posthog';

import { createTestSpotlightRepository, renderWithProviders } from '../../test-utils';
import { LIVE_EVENT_TZ, makeLiveEvent } from './event-fixtures';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
}));

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
      setItem: jest.fn((key: string, value: string) => {
        store.set(key, value);
        return Promise.resolve();
      }),
      clear: () => {
        store.clear();
        return Promise.resolve();
      },
    },
  };
});

const TZ = LIVE_EVENT_TZ;

function Host() {
  const pill = useLiveShowPill();
  return (
    <>
      <LiveShowPill pill={pill} />
      <LiveShowChip pill={pill} />
    </>
  );
}

function renderHost(events: SpotlightEvent[]) {
  return renderWithProviders(<Host />, {
    spotlightRepository: createTestSpotlightRepository({
      fetchSpotlightEvents: async () => ({ items: events }),
    }),
  });
}

describe('LiveShowPill', () => {
  let capture: jest.SpyInstance;

  beforeEach(async () => {
    resetLiveShowPillForTests();
    mockPush.mockClear();
    capture = jest.spyOn(posthog, 'capturePostHogEvent').mockImplementation(() => undefined);
    const storage = jest.requireMock('@react-native-async-storage/async-storage').default as { clear: () => Promise<void> };
    await storage.clear();
  });

  afterEach(() => {
    capture.mockRestore();
  });

  it('shows the show running today, with LIVE and the short title', async () => {
    renderHost([makeLiveEvent()]);
    expect(await screen.findByTestId('live-show-pill')).toBeTruthy();
    expect(screen.getByText('LIVE')).toBeTruthy();
    expect(screen.getByTestId('live-show-pill-title').props.children).toBe('Spotlight Ontario · Map & feed');
    expect(capture).toHaveBeenCalledWith('live_show_pill_shown', { event_id: 'live-show' });
  });

  it('is absent when no show runs today', async () => {
    const today = eventLocalDate(TZ, new Date());
    const [year, month, day] = today.split('-').map(Number);
    const tomorrow = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
    renderHost([makeLiveEvent({ startDate: tomorrow, endDate: tomorrow })]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId('live-show-pill')).toBeNull();
    expect(capture).not.toHaveBeenCalledWith('live_show_pill_shown', expect.anything());
  });

  it('opens the show page on tap', async () => {
    renderHost([makeLiveEvent()]);
    fireEvent.press(await screen.findByTestId('live-show-pill-open'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'live-show' } });
    expect(capture).toHaveBeenCalledWith('live_show_pill_tapped', { event_id: 'live-show' });
  });

  it('is absent, chip included, on a show day outside door hours', async () => {
    const closedHours = eventLocalTime(TZ, new Date()) < '12:00'
      ? { openTime: '12:00', closeTime: '23:59' }
      : { openTime: '00:00', closeTime: '11:59' };
    renderHost([makeLiveEvent(closedHours)]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId('live-show-pill')).toBeNull();
    expect(screen.queryByTestId('live-show-chip')).toBeNull();
  });

  it('collapses to the red LIVE chip on ✕, and stays collapsed on remount', async () => {
    const view = renderHost([makeLiveEvent()]);
    expect(screen.queryByTestId('live-show-chip')).toBeNull();
    fireEvent.press(await screen.findByTestId('live-show-pill-dismiss'));
    expect(screen.queryByTestId('live-show-pill')).toBeNull();
    const chip = screen.getByTestId('live-show-chip');
    expect(chip.props.accessibilityLabel).toBe('Spotlight Ontario is live. Open show');
    expect(capture).toHaveBeenCalledWith('live_show_pill_dismissed', { event_id: 'live-show' });
    view.unmount();

    renderHost([makeLiveEvent()]);
    expect(await screen.findByTestId('live-show-chip')).toBeTruthy();
    expect(screen.queryByTestId('live-show-pill')).toBeNull();
  });

  it('opens the show from the chip and brings the full pill back', async () => {
    renderHost([makeLiveEvent()]);
    fireEvent.press(await screen.findByTestId('live-show-pill-dismiss'));
    fireEvent.press(screen.getByTestId('live-show-chip'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/events/[eventId]', params: { eventId: 'live-show' } });
    expect(capture).toHaveBeenCalledWith('live_show_chip_tapped', { event_id: 'live-show' });
    expect(screen.getByTestId('live-show-pill')).toBeTruthy();
    expect(screen.queryByTestId('live-show-chip')).toBeNull();
  });

  it('counts shown once per show-day across several mounted tabs', async () => {
    renderWithProviders(
      <>
        <Host />
        <Host />
      </>,
      {
        spotlightRepository: createTestSpotlightRepository({
          fetchSpotlightEvents: async () => ({ items: [makeLiveEvent()] }),
        }),
      },
    );
    await waitFor(() => expect(screen.getAllByTestId('live-show-pill')).toHaveLength(2));
    expect(capture.mock.calls.filter(([name]) => name === 'live_show_pill_shown')).toHaveLength(1);
  });
});
