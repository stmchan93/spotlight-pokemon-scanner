import type { TrendingDirection, TrendingWindow } from '@spotlight/api-client';

import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

export function trackTrendingViewAllTapped() {
  capturePostHogEvent(AnalyticsEvent.trendingViewAllTapped);
}

export function trackTrendingTabChanged(direction: TrendingDirection) {
  capturePostHogEvent(AnalyticsEvent.trendingTabChanged, { direction });
}

export function trackTrendingRangeChanged(window: TrendingWindow) {
  capturePostHogEvent(AnalyticsEvent.trendingRangeChanged, { window });
}

/** `null` game = the ALL chip. */
export function trackTrendingGameChanged(game: string | null) {
  capturePostHogEvent(AnalyticsEvent.trendingGameChanged, { game: game ?? 'all' });
}

export function trackTrendingCardOpened(props: {
  cardId: string;
  rank: number;
  direction: TrendingDirection;
  window: TrendingWindow;
}) {
  capturePostHogEvent(AnalyticsEvent.trendingCardOpened, {
    card_id: props.cardId,
    rank: props.rank,
    direction: props.direction,
    window: props.window,
  });
}
