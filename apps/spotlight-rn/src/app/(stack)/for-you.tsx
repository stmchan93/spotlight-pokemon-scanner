import { useCallback } from 'react';
import { useRouter } from 'expo-router';

import type { ForYouCard } from '@spotlight/api-client';

import { prefetchCardDetail } from '@/features/cards/card-detail-prefetch';
import { ForYouScreen } from '@/features/for-you/screens/for-you-screen';
import { useAppServices } from '@/providers/app-providers';

/** `/for-you` — the For You grid, pushed from Home → Overview's VIEW ALL. */
export default function ForYouRoute() {
  const router = useRouter();
  const { spotlightRepository } = useAppServices();
  const openCard = useCallback(
    (card: ForYouCard) => {
      prefetchCardDetail(spotlightRepository, card.cardId, undefined, card.imageUrl);
      router.push({ pathname: '/cards/[cardId]', params: { cardId: card.cardId } });
    },
    [router, spotlightRepository],
  );

  return <ForYouScreen onBack={() => router.back()} onOpenCard={openCard} />;
}
