import { useCallback } from 'react';
import { useRouter } from 'expo-router';

import type { CardGame, CardGradingPlan } from '@spotlight/api-client';

import { assistantHref } from '@/features/assistant/assistant-route';
import { askWhyPrompt } from '@/features/grading/grading-format';

type CardLabels = {
  cardName: string;
  setName: string;
  cardNumber: string;
  game?: CardGame | null;
};

/**
 * The card view's Ask why? behavior, shared by the card page sheet and the
 * grading card route. `beforeNavigate` closes a Modal first.
 */
export function useGradingCardActions(
  plan: CardGradingPlan | null,
  labels: CardLabels,
  beforeNavigate?: () => void,
) {
  const router = useRouter();

  const askWhy = useCallback(() => {
    if (!plan) {
      return;
    }
    const where = [labels.setName, labels.cardNumber].filter(Boolean).join(' ');
    const prompt = askWhyPrompt(plan.verdict.action, labels.cardName, where, plan.verdict.grader);
    const page = {
      kind: 'card' as const,
      label: [labels.cardName, labels.setName].filter(Boolean).join(' · ') || null,
      params: {
        card_id: plan.cardId,
        ...(plan.verdict.grader ? { grader: plan.verdict.grader } : {}),
        ...(plan.variant ? { variant: plan.variant } : {}),
      },
    };
    beforeNavigate?.();
    router.push(assistantHref('home', [], labels.game ?? null, page, prompt, 'app_prompt'));
  }, [beforeNavigate, labels.cardName, labels.cardNumber, labels.game, labels.setName, plan, router]);

  return { askWhy };
}
