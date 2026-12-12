import { Eye, EyeClosed } from 'iconoir-react-native';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';

import type { ForYouCard, ForYouMode } from '@spotlight/api-client';
import { Toast, layout, spacing } from '@spotlight/design-system';

import { invalidateCardDetailCache } from '@/features/cards/card-detail-prefetch';
import { CardActionsSheet } from '@/features/cards/components/card-actions-sheet';
import { trackForYouDismissed, trackForYouWatched } from '@/features/for-you/for-you-analytics';
import type { ForYouSurface } from '@/features/for-you/for-you-model';
import { AnalyticsEvent, watchlistKindForCardId } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useFloatingAffordanceBottom } from '@/lib/tab-bar-insets';
import { useAppServices } from '@/providers/app-providers';

type Held = { card: ForYouCard; rank: number };

/**
 * Long-press menu for a For You tile (the shared CardActionsSheet): Watch, and
 * "Not interested" which the server excludes from every later rebuild.
 */
export function useForYouCardActions({
  surface,
  mode,
  onDismissed,
  testID,
}: {
  surface: ForYouSurface;
  mode: ForYouMode;
  onDismissed: (cardId: string) => void;
  testID: string;
}): { openMenu: (card: ForYouCard, rank: number) => void; overlay: ReactNode } {
  const { spotlightRepository, watchlistStore } = useAppServices();
  const [held, setHeld] = useState<Held | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastBottom = useFloatingAffordanceBottom(spacing.lg);

  const close = useCallback(() => setHeld(null), []);

  const watch = useCallback(() => {
    const target = held;
    setHeld(null);
    if (!target) {
      return;
    }
    const { card, rank } = target;
    void spotlightRepository
      .setCardFavorite(card.cardId, true, { variant: null })
      .then((record) => {
        const saved = record?.isFavorite ?? true;
        if (!saved) {
          throw new Error('watch not saved');
        }
        watchlistStore.applyWatchWrite(
          { ...record, isFavorite: true, watchVariant: record?.watchVariant ?? null },
          {
            cardId: card.cardId,
            name: card.name,
            cardNumber: card.number ?? '',
            setName: card.setName ?? '',
            imageUrl: card.imageUrl ?? '',
            marketPrice: card.priceNow,
            currencyCode: 'USD',
            isOwned: false,
            game: card.game,
          },
        );
        invalidateCardDetailCache(card.cardId);
        capturePostHogEvent(AnalyticsEvent.watchlistItemAdded, {
          source: 'for_you',
          kind: watchlistKindForCardId(card.cardId),
          has_printing: false,
        });
        trackForYouWatched(surface, mode, rank);
        setToast('Added to Watchlist');
      })
      .catch(() => setToast("Couldn't add that card to your Watchlist. Please try again."));
  }, [held, mode, spotlightRepository, surface, watchlistStore]);

  const dismiss = useCallback(() => {
    const target = held;
    setHeld(null);
    if (!target) {
      return;
    }
    // Optimistic: the tile goes now; a failed write only shows a toast.
    onDismissed(target.card.cardId);
    trackForYouDismissed(surface, mode, target.rank);
    void spotlightRepository
      .dismissForYouCard(target.card.cardId)
      .catch(() => setToast("Couldn't save that. Please try again."));
  }, [held, mode, onDismissed, spotlightRepository, surface]);

  const actions = useMemo(
    () => [
      { key: 'watch', label: 'Watch', Icon: Eye, onPress: watch },
      { key: 'not-interested', label: 'Not interested', Icon: EyeClosed, onPress: dismiss },
    ],
    [dismiss, watch],
  );

  const overlay = (
    <>
      <CardActionsSheet
        actions={actions}
        onClose={close}
        testID={`${testID}-actions`}
        title={held?.card.name ?? ''}
        visible={held != null}
      />
      <Toast
        message={toast ?? ''}
        onDismiss={() => setToast(null)}
        style={[styles.toast, { bottom: toastBottom, left: layout.pageGutter, right: layout.pageGutter }]}
        testID={`${testID}-toast`}
        tone="dark"
        visible={toast !== null}
      />
    </>
  );

  const openMenu = useCallback((card: ForYouCard, rank: number) => setHeld({ card, rank }), []);
  return { openMenu, overlay };
}

const styles = StyleSheet.create({
  toast: {
    position: 'absolute',
    zIndex: 5,
  },
});
