import { useCallback, useEffect, useState } from 'react';
import { useRouter, type Href } from 'expo-router';

import type { CardGame, CardGradingPlan } from '@spotlight/api-client';

import { assistantHref } from '@/features/assistant/assistant-route';
import type { AddToSubmissionState } from '@/features/grading/components/grading-plan-card-view';
import { askWhyPrompt, draftContains } from '@/features/grading/grading-format';
import { useGradingSubmissions } from '@/features/grading/grading-submission-store';
import { useAuth } from '@/providers/auth-provider';

export const GRADING_SUBMISSION_HREF = '/grading/submission' as Href;

type CardLabels = {
  cardName: string;
  setName: string;
  cardNumber: string;
  game?: CardGame | null;
};

/**
 * The card view's Add to submission / Ask why? behavior, shared by the card
 * page sheet and the grading card route. `beforeNavigate` closes a Modal first.
 */
export function useGradingCardActions(
  plan: CardGradingPlan | null,
  labels: CardLabels,
  beforeNavigate?: () => void,
  /** Off while a host sheet is closed: no submissions read on every card page. */
  active = true,
) {
  const router = useRouter();
  const auth = useAuth();
  const signedIn = Boolean(auth.currentUser) && !auth.isGuest;
  const submissions = useGradingSubmissions({ autoLoad: signedIn && active });
  const [addState, setAddState] = useState<AddToSubmissionState>('idle');
  const [toastVisible, setToastVisible] = useState(false);

  const alreadyAdded = plan ? draftContains(submissions.submissions, plan.cardId, plan.variant) : false;
  useEffect(() => {
    setAddState((current) => (alreadyAdded && current === 'idle' ? 'added' : current));
  }, [alreadyAdded]);

  const add = useCallback(async () => {
    if (!plan) {
      return;
    }
    const best = plan.graders.find((item) => item.best);
    const grader = plan.verdict.grader ?? best?.grader ?? 'PSA';
    const tier = plan.verdict.tier ?? best?.tier ?? 'standard';
    setAddState('busy');
    try {
      await submissions.addCards(grader, tier, [{ cardId: plan.cardId, variant: plan.variant }]);
      setAddState('added');
      setToastVisible(true);
    } catch {
      setAddState('error');
    }
  }, [plan, submissions]);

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
    router.push(assistantHref('home', [], labels.game ?? null, page, prompt));
  }, [beforeNavigate, labels.cardName, labels.cardNumber, labels.game, labels.setName, plan, router]);

  const viewSubmission = useCallback(() => {
    setToastVisible(false);
    beforeNavigate?.();
    router.push(GRADING_SUBMISSION_HREF);
  }, [beforeNavigate, router]);

  return {
    canSubmit: signedIn && submissions.supported !== false,
    addState,
    add,
    askWhy,
    toastVisible,
    dismissToast: useCallback(() => setToastVisible(false), []),
    viewSubmission,
  };
}
