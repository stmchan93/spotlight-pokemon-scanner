import { fireEvent, screen } from '@testing-library/react-native';

import { MockSpotlightRepository, type ForYouCard, type ForYouPayload } from '@spotlight/api-client';

import { ForYouScreen } from '@/features/for-you/screens/for-you-screen';
import { FOR_YOU_DISCLAIMER } from '@/features/for-you/for-you-model';

import { renderWithProviders } from '../../test-utils';

const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  ...jest.requireActual('@/lib/observability/posthog'),
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));

const WAIT = { timeout: 3000 };

function card(id: string, rank: number, move: number | null): ForYouCard {
  return {
    rank, cardId: id, game: 'pokemon', name: `Pick ${id}`, number: '1', setName: 'Base Set', imageUrl: null,
    priceNow: 12, currencyCode: 'USD', changePercent30d: move, changePercent7d: null, averagePrice30d: null,
  };
}

function payload(items: ForYouCard[], mode: ForYouPayload['mode'] = 'all'): ForYouPayload {
  return { enabled: true, mode, reason: items.length ? null : 'no_suggestions', computedAt: null, total: items.length, items, nextCursor: null };
}

afterEach(() => {
  jest.clearAllMocks();
});

describe('ForYouScreen', () => {
  it('grid of suggestions, chips re-sort, tap opens the card, disclaimer footer', async () => {
    const getForYouCards = jest.fn(async (params?: { mode?: string }) => (params?.mode === 'rising'
      ? payload([], 'rising')
      : payload([card('a', 1, -12), card('b', 2, null), card('c', 3, 4)])));
    const spotlightRepository = Object.assign(new MockSpotlightRepository(), { getForYouCards });
    const onOpenCard = jest.fn();
    renderWithProviders(<ForYouScreen onBack={jest.fn()} onOpenCard={onOpenCard} />, { spotlightRepository });

    expect(await screen.findByTestId('for-you-tile-a', {}, WAIT)).toBeTruthy();
    expect(getForYouCards).toHaveBeenCalledWith({ mode: 'all', limit: 60 });
    expect(screen.getByText(FOR_YOU_DISCLAIMER)).toBeTruthy();
    expect(screen.getByTestId('for-you-tile-a-trend-arrow-down')).toBeTruthy();
    expect(mockCapture).toHaveBeenCalledWith('for_you_viewed', { surface: 'all', mode: 'all', count: 3 });

    fireEvent.press(screen.getByTestId('for-you-tile-c'));
    expect(onOpenCard).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'c' }));
    expect(mockCapture).toHaveBeenCalledWith('for_you_card_opened', { surface: 'all', mode: 'all', rank: 3 });

    fireEvent.press(screen.getByTestId('for-you-chips-rising'));
    expect(await screen.findByTestId('for-you-empty', {}, WAIT)).toBeTruthy();
    expect(getForYouCards).toHaveBeenLastCalledWith({ mode: 'rising', limit: 60 });
    expect(mockCapture).toHaveBeenCalledWith('for_you_mode_changed', { surface: 'all', mode: 'rising' });
  });

  it('error state offers a retry', async () => {
    const getForYouCards = jest.fn(async () => {
      throw new Error('down');
    });
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const spotlightRepository = Object.assign(new MockSpotlightRepository(), { getForYouCards });
    renderWithProviders(<ForYouScreen onBack={jest.fn()} onOpenCard={jest.fn()} />, { spotlightRepository });
    expect(await screen.findByTestId('for-you-error', {}, WAIT)).toBeTruthy();
  });
});
