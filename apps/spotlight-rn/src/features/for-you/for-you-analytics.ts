import type { ForYouMode } from '@spotlight/api-client';

import type { ForYouSurface } from '@/features/for-you/for-you-model';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

// Non-identifying props only: no card ids, names or prices.

export function trackForYouViewed(surface: ForYouSurface, mode: ForYouMode, count: number) {
  capturePostHogEvent(AnalyticsEvent.forYouViewed, { surface, mode, count });
}

export function trackForYouCardOpened(surface: ForYouSurface, mode: ForYouMode, rank: number) {
  capturePostHogEvent(AnalyticsEvent.forYouCardOpened, { surface, mode, rank });
}

export function trackForYouWatched(surface: ForYouSurface, mode: ForYouMode, rank: number) {
  capturePostHogEvent(AnalyticsEvent.forYouWatched, { surface, mode, rank });
}

export function trackForYouDismissed(surface: ForYouSurface, mode: ForYouMode, rank: number) {
  capturePostHogEvent(AnalyticsEvent.forYouDismissed, { surface, mode, rank });
}

export function trackForYouModeChanged(surface: ForYouSurface, mode: ForYouMode) {
  capturePostHogEvent(AnalyticsEvent.forYouModeChanged, { surface, mode });
}

export function trackForYouViewAllTapped() {
  capturePostHogEvent(AnalyticsEvent.forYouViewAllTapped);
}
