import { useEffect, useRef } from 'react';

import { DEFAULT_CARD_GAME, type CardGame } from '@spotlight/api-client';

import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

/**
 * `card_detail_viewed {card_id, game}` once per card per mount, as soon as
 * the card (or its preview) is known — the input for most-viewed rankings.
 */
export function useTrackCardDetailViewed(cardId: string, game: CardGame | undefined, known: boolean) {
  const trackedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!known || !cardId || trackedRef.current === cardId) {
      return;
    }
    trackedRef.current = cardId;
    capturePostHogEvent(AnalyticsEvent.cardDetailViewed, { card_id: cardId, game: game ?? DEFAULT_CARD_GAME });
  }, [cardId, game, known]);
}
