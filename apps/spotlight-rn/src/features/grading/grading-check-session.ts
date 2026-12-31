import {
  gradingCandidateKey,
  isGradingCheckRequiredError,
  type CardGradingPlan,
  type GradingCandidateRef,
  type GradingCheckAnswer,
  type GradingCheckSelfCondition,
  type SpotlightRepository,
} from '@spotlight/api-client';

import { applyGradingAnswer } from '@/features/grading/use-grading-candidates';

/*
  One card check's requests, outside the screen: a second tap or a reopened
  screen joins the request already running, and leaving mid-request still saves
  the answer. Reading the plan is what uses a free check (the server counts a card
  once); posting an answer never does. One account at a time (`sessionOwnerKey`).
*/

/** Long enough to retry or come back; short enough for prices to stay current. */
const PLAN_TTL_MS = 10 * 60_000;

let ownerKey: string | null = null;
const plans = new Map<string, { plan: CardGradingPlan; at: number }>();
const planRequests = new Map<string, Promise<CardGradingPlan | null>>();
const answerRequests = new Map<string, Promise<GradingCheckAnswer>>();

function claimOwner(owner: string) {
  if (ownerKey !== owner) {
    ownerKey = owner;
    plans.clear();
    planRequests.clear();
    answerRequests.clear();
  }
}

/** The plan this session already has for the card, so opening it again is instant (and known to be free). */
export function servedCheckPlan(owner: string, ref: GradingCandidateRef): CardGradingPlan | null {
  const saved = ownerKey === owner ? plans.get(gradingCandidateKey(ref)) : undefined;
  return saved && Date.now() - saved.at < PLAN_TTL_MS ? saved.plan : null;
}

/** Counts the check the first time. Null = no graded sales to judge it by. Throws the 429s. */
export function readCheckPlan(
  repository: SpotlightRepository,
  owner: string,
  ref: GradingCandidateRef,
  options: { force?: boolean } = {},
): Promise<CardGradingPlan | null> {
  claimOwner(owner);
  const key = gradingCandidateKey(ref);
  const saved = options.force ? null : servedCheckPlan(owner, ref);
  if (saved) {
    return Promise.resolve(saved);
  }
  const running = planRequests.get(key);
  if (running) {
    return running;
  }
  const request = repository.getCardGradingPlan({ cardId: ref.cardId, variant: ref.variant })
    .then((plan) => {
      if (plan && ownerKey === owner) {
        plans.set(key, { plan, at: Date.now() });
      }
      return plan;
    })
    .finally(() => {
      if (planRequests.get(key) === request) {
        planRequests.delete(key);
      }
    });
  planRequests.set(key, request);
  return request;
}

/** Saves the answer and shows it on the list at once. Safe to repeat: it replaces the old answer. */
export function saveCheckAnswer(
  repository: SpotlightRepository,
  owner: string,
  ref: GradingCandidateRef,
  selfCondition: GradingCheckSelfCondition | null,
): Promise<GradingCheckAnswer> {
  claimOwner(owner);
  const key = `${gradingCandidateKey(ref)}|${selfCondition ?? ''}`;
  const running = answerRequests.get(key);
  if (running) {
    return running;
  }
  const post = () => repository.answerGradingCheck({ cardId: ref.cardId, variant: ref.variant, selfCondition });
  const request = post()
    .catch(async (error: unknown) => {
      if (!isGradingCheckRequiredError(error)) {
        throw error;
      }
      // The server has no record of this check (a new month): read it again, then answer.
      await readCheckPlan(repository, owner, ref, { force: true });
      return post();
    })
    .then(({ answer, checks }) => {
      applyGradingAnswer(owner, ref, answer, checks);
      return answer;
    })
    .finally(() => {
      if (answerRequests.get(key) === request) {
        answerRequests.delete(key);
      }
    });
  answerRequests.set(key, request);
  return request;
}

/** Test seam. */
export function resetGradingCheckSession() {
  ownerKey = null;
  plans.clear();
  planRequests.clear();
  answerRequests.clear();
}
