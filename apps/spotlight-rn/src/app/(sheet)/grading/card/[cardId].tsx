import { useLocalSearchParams, useRouter } from 'expo-router';

import { CARD_GAMES } from '@spotlight/api-client';

import { GradingCardScreen } from '@/features/grading/screens/grading-card-screen';

function first(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/** "Should I grade this?" for one card (from the plan, chat or a link). */
export default function GradingCardRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const cardId = first(params.cardId);
  const from = first(params.from);
  const rawGame = first(params.game);
  return (
    <GradingCardScreen
      cardId={cardId}
      cardNumber={first(params.number)}
      game={CARD_GAMES.find((game) => game === rawGame) ?? null}
      // Pushed from the plan inside this sheet: a back step, not a close.
      glyph={from === 'plan' ? 'back' : 'close'}
      imageUrl={first(params.imageUrl) || null}
      name={first(params.name) || 'This card'}
      onClose={() => router.back()}
      onOpenCardPage={() => router.push({ pathname: '/cards/[cardId]', params: { cardId } })}
      setName={first(params.setName)}
      source={from === 'plan' ? 'collection' : first(params.source) === 'chat' ? 'chat' : 'card'}
      variant={first(params.variant) || null}
    />
  );
}
