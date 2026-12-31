import { useLocalSearchParams, useRouter } from 'expo-router';

import { GradingCandidatesScreen } from '@/features/grading/screens/grading-candidates-screen';

function first(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/** `/grading/candidates?source=…` — "Cards to check" (slides up, closes with ✕). */
export default function GradingCandidatesRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<{ source?: string }>();
  return (
    <GradingCandidatesScreen
      onClose={() => {
        if (router.canGoBack()) {
          router.back();
        } else {
          router.replace('/');
        }
      }}
      onOpenCard={(card, source) => {
        router.push({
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
      // The scanner is a tab: close the sheet on the way, don't stack a second one.
      onScan={() => router.dismissTo('/scan' as never)}
      source={first(params.source) || 'collection'}
    />
  );
}
