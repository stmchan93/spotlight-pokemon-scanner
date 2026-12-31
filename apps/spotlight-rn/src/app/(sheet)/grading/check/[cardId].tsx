import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';

import { isCardsToCheckEnabled } from '@/features/grading/cards-to-check-flag';
import { GradingCheckScreen } from '@/features/grading/screens/grading-check-screen';
import type { GradingCheckSource } from '@/features/grading/use-open-grading-check';

const SOURCES: readonly GradingCheckSource[] = ['try_first', 'list', 'next'];

function first(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/** One card's check, pushed inside "Cards to check" (a back step, not a close). */
export default function GradingCheckRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const cardId = first(params.cardId);
  const variant = first(params.variant) || null;
  if (!isCardsToCheckEnabled()) {
    return <Redirect href="/" />;
  }
  return (
    <GradingCheckScreen
      cardId={cardId}
      cardNumber={first(params.number)}
      // The next card replaces this one: never carry state across.
      key={`${cardId}|${variant ?? ''}`}
      name={first(params.name) || 'This card'}
      onClose={() => {
        if (router.canGoBack()) {
          router.back();
        } else {
          router.replace('/grading/candidates' as never);
        }
      }}
      onOpenNext={(card, source) => {
        router.replace({
          pathname: '/grading/check/[cardId]',
          params: {
            cardId: card.cardId,
            ...(card.variant ? { variant: card.variant } : {}),
            name: card.name,
            setName: card.setName,
            number: card.number,
            source,
          },
        } as never);
      }}
      setName={first(params.setName)}
      source={SOURCES.find((item) => item === first(params.source)) ?? 'link'}
      variant={variant}
    />
  );
}
