import { useCallback } from 'react';
import { useRouter } from 'expo-router';

import type { TrendingCard } from '@spotlight/api-client';

import { prefetchCardDetail } from '@/features/cards/card-detail-prefetch';
import { TrendingScreen } from '@/features/market/screens/trending-screen';
import { useAppServices } from '@/providers/app-providers';

/** `/trending` — Trending cards, pushed from Home → Overview's VIEW ALL. */
export default function TrendingRoute() {
  const router = useRouter();
  const { spotlightRepository } = useAppServices();
  const openCard = useCallback(
    (card: TrendingCard) => {
      prefetchCardDetail(spotlightRepository, card.cardId, undefined, card.imageUrl);
      router.push({ pathname: '/cards/[cardId]', params: { cardId: card.cardId } });
    },
    [router, spotlightRepository],
  );

  return <TrendingScreen onBack={() => router.back()} onOpenCard={openCard} />;
}
