import { useLocalSearchParams, useRouter } from 'expo-router';

import { GradingPlanScreen } from '@/features/grading/screens/grading-plan-screen';
import { GRADING_SUBMISSION_HREF } from '@/features/grading/use-grading-card-actions';

function first(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

/** Collection → "Plan my grading" (slides up; `source`, `count` = raw cards). */
export default function GradingPlanRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<{ source?: string; count?: string }>();
  const count = Number(first(params.count));
  return (
    <GradingPlanScreen
      onClose={() => router.back()}
      onOpenCard={(row) => {
        router.push({
          pathname: '/grading/card/[cardId]',
          params: {
            cardId: row.cardId,
            ...(row.variant ? { variant: row.variant } : {}),
            name: row.name,
            setName: row.setName,
            number: row.number,
            ...(row.imageUrl ? { imageUrl: row.imageUrl } : {}),
            from: 'plan',
          },
        } as never);
      }}
      onReviewSubmission={() => router.push(GRADING_SUBMISSION_HREF)}
      rawCardCount={Number.isFinite(count) && count > 0 ? count : null}
      source={first(params.source) === 'chat' ? 'chat' : 'collection'}
    />
  );
}
