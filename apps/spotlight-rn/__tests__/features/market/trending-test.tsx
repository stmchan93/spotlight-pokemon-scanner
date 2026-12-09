import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { MockSpotlightRepository, type TrendingCard } from '@spotlight/api-client';
import { colors } from '@spotlight/design-system';

import { useTrackCardDetailViewed } from '@/features/cards/card-detail-analytics';
import { TrendChangeBadge } from '@/features/market/components/trend-change-badge';
import { TrendingScreen } from '@/features/market/screens/trending-screen';
import {
  displayableTrendingCards,
  formatTrendBadge,
  formatTrendingPercent,
  trendingPriceChange,
  trendingSinceLabel,
  trendingSubtitle,
  trendingUpdatedCaption,
} from '@/features/market/trending-model';
import { resolveScreenName } from '@/lib/observability/posthog-screen-tracker';

import { renderWithProviders } from '../../test-utils';

const mockCapture = jest.fn();
jest.mock('@/lib/observability/posthog', () => ({
  ...jest.requireActual('@/lib/observability/posthog'),
  capturePostHogEvent: (...args: unknown[]) => mockCapture(...args),
}));

const WAIT = { timeout: 3000 };

function trendingCard(id: string, overrides: Partial<TrendingCard> = {}): TrendingCard {
  return {
    cardId: id, game: 'pokemon', name: `Card ${id}`, number: '4/102', setName: 'Base Set', imageUrl: null,
    priceNow: 120, pricePrev: 100, changePercent: 18.4, currencyCode: 'USD', setReleaseDate: null,
    ...overrides,
  };
}

function payload(items: TrendingCard[], computedAt = new Date().toISOString()) {
  return { computedAt, window: '7d', direction: 'rising', game: 'pokemon', items } as never;
}

function renderScreen(getTrendingCards: jest.Mock, onOpenCard = jest.fn()) {
  const spotlightRepository = Object.assign(new MockSpotlightRepository(), { getTrendingCards });
  renderWithProviders(<TrendingScreen onBack={jest.fn()} onOpenCard={onOpenCard} />, { spotlightRepository });
  return { onOpenCard };
}

afterEach(() => {
  jest.clearAllMocks();
});

describe('trending model', () => {
  it('badge: whole percent, arrow by sign, 0 is neutral, no data hides', () => {
    expect(formatTrendBadge(18.4)).toEqual({ label: '▲ 18%', tone: 1 });
    expect(formatTrendBadge(18.5)).toEqual({ label: '▲ 19%', tone: 1 });
    expect(formatTrendBadge(-12.2)).toEqual({ label: '▼ 12%', tone: -1 });
    expect(formatTrendBadge(0.3)).toEqual({ label: '0%', tone: 0 });
    expect(formatTrendBadge(-0.4)).toEqual({ label: '0%', tone: 0 });
    expect(formatTrendBadge(null)).toBeNull();
    expect(formatTrendBadge(Number.NaN)).toBeNull();
  });

  it('price change: cents, whole percent (one decimal under 10%), hidden without a usable prev price', () => {
    expect(trendingPriceChange({ priceNow: 171.73, pricePrev: 153.33, changePercent: 12 })).toEqual({
      amountLabel: '$18.40', direction: 'up', percentLabel: '12%', sinceLabel: null,
    });
    expect(trendingPriceChange({ priceNow: 1234.5, pricePrev: 1300, changePercent: -5.04 })).toEqual({
      amountLabel: '$65.50', direction: 'down', percentLabel: '5.0%', sinceLabel: null,
    });
    expect(trendingPriceChange({ priceNow: 5, pricePrev: 4, changePercent: 25 }, 'since DEC 26’')?.sinceLabel)
      .toBe('since DEC 26’');
    expect(trendingPriceChange({ priceNow: 100, pricePrev: 100, changePercent: 0 })?.direction).toBe('flat');
    expect(trendingPriceChange({ priceNow: 5, pricePrev: 0, changePercent: 18 })).toBeNull();
    expect(trendingPriceChange({ priceNow: 5, pricePrev: -1, changePercent: 18 })).toBeNull();
    expect(trendingPriceChange({ priceNow: Number.NaN, pricePrev: 4, changePercent: 18 })).toBeNull();
    expect(trendingPriceChange({ priceNow: 5, pricePrev: 4, changePercent: Number.POSITIVE_INFINITY })).toBeNull();
    expect(formatTrendingPercent(18.4)).toBe('18%');
    expect(formatTrendingPercent(8.44)).toBe('8.4%');
    expect(formatTrendingPercent(-9.96)).toBe('10%');
    expect(formatTrendingPercent(123.6)).toBe('124%');
  });

  it('since label: the window start (computedAt minus the window) as "since MON YY’"', () => {
    expect(trendingSinceLabel('2026-12-08T12:00:00.000Z', '7d')).toBe('since DEC 26’');
    expect(trendingSinceLabel('2026-03-03T12:00:00.000Z', '7d')).toBe('since FEB 26’');
    expect(trendingSinceLabel('2026-01-15T12:00:00.000Z', '30d')).toBe('since DEC 25’');
    expect(trendingSinceLabel('', '7d')).toBeNull();
    expect(trendingSinceLabel('garbage', '7d')).toBeNull();
    expect(trendingSinceLabel(null, '7d')).toBeNull();
  });

  it('badge tints on the delta ramp', () => {
    render(
      <>
        <TrendChangeBadge changePercent={18} testID="up" />
        <TrendChangeBadge changePercent={-12} testID="down" />
        <TrendChangeBadge changePercent={null} testID="none" />
      </>,
    );
    expect(StyleSheet.flatten(screen.getByTestId('up').props.style).backgroundColor).toBe(colors.deltaUpSurface);
    expect(StyleSheet.flatten(screen.getByTestId('down').props.style).backgroundColor).toBe(colors.deltaDownSurface);
    expect(screen.getByText('▲ 18%')).toBeTruthy();
    expect(screen.getByText('▼ 12%')).toBeTruthy();
    expect(screen.queryByTestId('none')).toBeNull();
  });

  it('USD only, caption and subtitle', () => {
    expect(displayableTrendingCards([trendingCard('a'), trendingCard('b', { currencyCode: 'JPY' as never })]).map((c) => c.cardId)).toEqual(['a']);
    const now = new Date(2026, 11, 3, 15);
    expect(trendingUpdatedCaption(new Date(2026, 11, 3, 2).toISOString(), now)).toBe('Updated today');
    expect(trendingUpdatedCaption(new Date(2026, 11, 2, 2).toISOString(), now)).toBe('Updated yesterday');
    expect(trendingUpdatedCaption(new Date(2026, 10, 28, 2).toISOString(), now)).toBe('Updated Nov 28');
    expect(trendingUpdatedCaption('nope', now)).toBeNull();
    expect(trendingSubtitle({ number: '4/102', setName: 'Base Set' })).toBe('4/102 · Base Set');
    expect(trendingSubtitle({ number: '', setName: 'Base Set' })).toBe('Base Set');
  });

  it('/trending reports as the trending screen', () => {
    expect(resolveScreenName('/trending')).toBe('trending');
  });
});

describe('TrendingScreen', () => {
  it('defaults to rising · 7d · Pokémon: centred toolbar, 2-up tiles with price and badge', async () => {
    const getTrendingCards = jest.fn(async () => payload([
      trendingCard('a'),
      trendingCard('b', { changePercent: 9.6 }),
      trendingCard('c', { changePercent: 4 }),
    ]));
    const { onOpenCard } = renderScreen(getTrendingCards);

    expect(await screen.findByTestId('trending-tile-a', {}, WAIT)).toBeTruthy();
    expect(getTrendingCards).toHaveBeenCalledWith({ direction: 'rising', window: '7d', game: 'pokemon', limit: 50 });
    expect(screen.getByTestId('trending-header-title')).toHaveTextContent('TRENDING CARDS');
    // Count = the cards returned (the endpoint has no total).
    expect(screen.getByTestId('trending-header-subtitle')).toHaveTextContent('3 RESULTS');
    // The window's move under the price (back on owner 2026-12-08), not the old badge.
    expect(screen.queryByText('▲ 18%')).toBeNull();
    expect(screen.getByTestId('trending-tile-a-price-change-label')).toHaveTextContent('$20.00 (18%)');
    expect(screen.getByTestId('trending-tile-a-price-change-arrow-up')).toBeTruthy();
    expect(screen.getByTestId('trending-tile-b-price-change-label')).toHaveTextContent('$20.00 (9.6%)');
    expect(screen.getByTestId('trending-tile-c')).toHaveTextContent(/\$120/);
    // No ranks, tabs or chips on the page; defaults show no filter badge.
    expect(screen.queryByTestId('trending-tabs')).toBeNull();
    expect(screen.queryByTestId('trending-filter-badge')).toBeNull();

    fireEvent.press(screen.getByTestId('trending-tile-b'));
    expect(onOpenCard).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'b' }));
    expect(mockCapture).toHaveBeenCalledWith('trending_card_opened', {
      card_id: 'b', rank: 2, direction: 'rising', window: '7d',
    });
  });

  it('filter sheet: trend, range and game refetch with the right params and track', async () => {
    const getTrendingCards = jest.fn(async () => payload([trendingCard('a')]));
    renderScreen(getTrendingCards);
    await screen.findByTestId('trending-tile-a', {}, WAIT);

    fireEvent.press(screen.getByTestId('trending-filter'));
    expect(screen.getByTestId('trending-filter-sheet-updated')).toHaveTextContent('Updated today');

    fireEvent.press(screen.getByTestId('trending-filter-sheet-direction-falling'));
    await waitFor(() => expect(getTrendingCards).toHaveBeenLastCalledWith({ direction: 'falling', window: '7d', game: 'pokemon', limit: 50 }));
    expect(mockCapture).toHaveBeenCalledWith('trending_tab_changed', { direction: 'falling' });

    fireEvent.press(screen.getByTestId('trending-filter-sheet-range-30d'));
    await waitFor(() => expect(getTrendingCards).toHaveBeenLastCalledWith({ direction: 'falling', window: '30d', game: 'pokemon', limit: 50 }));
    expect(mockCapture).toHaveBeenCalledWith('trending_range_changed', { window: '30d' });

    fireEvent.press(screen.getByTestId('trending-filter-sheet-game-onepiece'));
    await waitFor(() => expect(getTrendingCards).toHaveBeenLastCalledWith({ direction: 'falling', window: '30d', game: 'onepiece', limit: 50 }));
    expect(mockCapture).toHaveBeenCalledWith('trending_game_changed', { game: 'onepiece' });

    fireEvent.press(screen.getByTestId('trending-filter-sheet-game-all'));
    await waitFor(() => expect(getTrendingCards).toHaveBeenLastCalledWith({ direction: 'falling', window: '30d', game: 'all', limit: 50 }));
    expect(mockCapture).toHaveBeenCalledWith('trending_game_changed', { game: 'all' });

    // Three non-default filters.
    expect(screen.getByTestId('trending-filter-badge')).toHaveTextContent('3');
  });

  it('falling cards show a red down move; no usable prev price hides it', async () => {
    renderScreen(jest.fn(async () => payload([
      trendingCard('a', { priceNow: 80, pricePrev: 100, changePercent: -20 }),
      trendingCard('b', { pricePrev: 0 }),
    ])));

    expect(await screen.findByTestId('trending-tile-a-price-change-label', {}, WAIT)).toHaveTextContent('$20.00 (20%)');
    expect(screen.getByTestId('trending-tile-a-price-change-arrow-down')).toBeTruthy();
    expect(screen.getByTestId('trending-tile-a-price-change-label')).toHaveStyle({ color: colors.red500 });
    expect(screen.queryByTestId('trending-tile-b-price-change')).toBeNull();
  });

  it('empty list: a no-big-moves state', async () => {
    renderScreen(jest.fn(async () => payload([])));
    expect(await screen.findByTestId('trending-empty', {}, WAIT)).toHaveTextContent(/No big moves this week/);
    expect(screen.getByTestId('trending-header-subtitle')).toHaveTextContent('0 RESULTS');
  });

  it('error: a retry state that refetches', async () => {
    const getTrendingCards = jest.fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(payload([trendingCard('a')]));
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    renderScreen(getTrendingCards);

    expect(screen.queryByTestId('trending-header-subtitle')).toBeNull();
    fireEvent.press(await screen.findByTestId('trending-retry', {}, WAIT));
    expect(await screen.findByTestId('trending-tile-a', {}, WAIT)).toBeTruthy();
    expect(getTrendingCards).toHaveBeenCalledTimes(2);
  });
});

describe('card detail analytics', () => {
  it('card_detail_viewed carries card_id + game once the card is known, once per card', () => {
    const { rerender } = renderHook(
      ({ cardId, known }: { cardId: string; known: boolean }) => useTrackCardDetailViewed(cardId, 'onepiece', known),
      { initialProps: { cardId: 'op01-001', known: false } },
    );
    expect(mockCapture).not.toHaveBeenCalled();
    act(() => rerender({ cardId: 'op01-001', known: true }));
    act(() => rerender({ cardId: 'op01-001', known: true }));
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(mockCapture).toHaveBeenCalledWith('card_detail_viewed', { card_id: 'op01-001', game: 'onepiece' });
  });
});
