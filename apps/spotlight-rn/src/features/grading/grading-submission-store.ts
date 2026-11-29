import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';

import type {
  GradingSubmission,
  GradingSubmissionItemInput,
  SpotlightRepository,
} from '@spotlight/api-client';

import { sentBadgeFor } from '@/features/grading/grading-format';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';

/*
  The owner's grading submissions, in memory (the server is the record).
  Scoped by `sessionOwnerKey` so one account's list never shows under another.
  `supported` is null until the first read, false when the server 404s.
*/
type Snapshot = {
  ownerKey: string | null;
  supported: boolean | null;
  submissions: readonly GradingSubmission[];
};

const EMPTY: readonly GradingSubmission[] = [];
let snapshot: Snapshot = { ownerKey: null, supported: null, submissions: EMPTY };
const listeners = new Set<() => void>();

function emit(next: Snapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function forOwner(ownerKey: string): Snapshot {
  return snapshot.ownerKey === ownerKey ? snapshot : { ownerKey, supported: null, submissions: EMPTY };
}

function upsert(ownerKey: string, submission: GradingSubmission) {
  const current = forOwner(ownerKey);
  const exists = current.submissions.some((item) => item.id === submission.id);
  emit({
    ownerKey,
    supported: true,
    submissions: exists
      ? current.submissions.map((item) => (item.id === submission.id ? submission : item))
      : [submission, ...current.submissions],
  });
}

/** Test seam. */
export function resetGradingSubmissionStore() {
  emit({ ownerKey: null, supported: null, submissions: EMPTY });
}

export async function refreshGradingSubmissions(repository: SpotlightRepository, ownerKey: string): Promise<void> {
  try {
    // Wrapped: partial test/legacy repositories may lack the method.
    const list = await Promise.resolve().then(() => repository.listGradingSubmissions());
    emit({ ownerKey, supported: list != null, submissions: list ?? EMPTY });
  } catch {
    // Transient: keep what we had.
    if (snapshot.ownerKey !== ownerKey) {
      emit(forOwner(ownerKey));
    }
  }
}

/** Marks the feature absent for this owner (a plan read 404'd). */
export function markGradingUnsupported(ownerKey: string) {
  emit({ ownerKey, supported: false, submissions: EMPTY });
}

function inputsOf(submission: GradingSubmission): GradingSubmissionItemInput[] {
  return submission.items.map((item) => ({
    cardId: item.cardId,
    variant: item.variant,
    grader: item.grader,
    tier: item.tier,
  }));
}

function sameCard(a: { cardId: string; variant: string | null }, b: { cardId: string; variant: string | null }) {
  return a.cardId === b.cardId && (a.variant ?? null) === (b.variant ?? null);
}

export function useGradingSubmissions({ autoLoad = false }: { autoLoad?: boolean } = {}) {
  const { spotlightRepository, sessionOwnerKey } = useAppServices();
  const current = useSyncExternalStore(subscribe, () => snapshot);
  const scoped = current.ownerKey === sessionOwnerKey ? current : null;

  const refresh = useCallback(
    () => refreshGradingSubmissions(spotlightRepository, sessionOwnerKey),
    [sessionOwnerKey, spotlightRepository],
  );

  useEffect(() => {
    if (autoLoad) {
      void refresh();
    }
  }, [autoLoad, refresh]);

  const draft = useMemo(
    () => scoped?.submissions.find((submission) => submission.status === 'draft') ?? null,
    [scoped],
  );

  /** Adds cards to the draft (creating it with this grader/tier when none). */
  const addCards = useCallback(async (grader: string, tier: string, cards: { cardId: string; variant: string | null }[]) => {
    const existing = forOwner(sessionOwnerKey).submissions.find((submission) => submission.status === 'draft');
    if (!existing) {
      const created = await spotlightRepository.createGradingSubmission({
        grader,
        tier,
        items: cards.map((card) => ({ cardId: card.cardId, variant: card.variant })),
      });
      upsert(sessionOwnerKey, created);
      capturePostHogEvent(AnalyticsEvent.gradingSubmissionUpdated, { action: 'create', count: cards.length });
      return created;
    }
    const fresh = cards.filter((card) => !existing.items.some((item) => sameCard(item, card)));
    if (fresh.length === 0) {
      return existing;
    }
    // A different grader/tier than the draft's rides along as a per-item override.
    const override = grader !== existing.grader || tier !== existing.tier ? { grader, tier } : {};
    const updated = await spotlightRepository.updateGradingSubmission(existing.id, {
      items: [...inputsOf(existing), ...fresh.map((card) => ({ cardId: card.cardId, variant: card.variant, ...override }))],
    });
    upsert(sessionOwnerKey, updated);
    capturePostHogEvent(AnalyticsEvent.gradingSubmissionUpdated, { action: 'add', count: fresh.length });
    return updated;
  }, [sessionOwnerKey, spotlightRepository]);

  const changeItem = useCallback(async (
    submission: GradingSubmission,
    card: { cardId: string; variant: string | null },
    change: { grader?: string; tier?: string } | 'remove',
  ) => {
    const items = change === 'remove'
      ? inputsOf(submission).filter((item) => !sameCard(item, card))
      : inputsOf(submission).map((item) => (sameCard(item, card) ? { ...item, ...change } : item));
    if (items.length === 0) {
      await spotlightRepository.deleteGradingSubmission(submission.id);
      const owned = forOwner(sessionOwnerKey);
      emit({ ...owned, submissions: owned.submissions.filter((item) => item.id !== submission.id) });
      capturePostHogEvent(AnalyticsEvent.gradingSubmissionUpdated, { action: 'delete' });
      return null;
    }
    const updated = await spotlightRepository.updateGradingSubmission(submission.id, { items });
    upsert(sessionOwnerKey, updated);
    const action = change === 'remove' ? 'remove' : change.grader ? 'change_grader' : 'change_tier';
    capturePostHogEvent(AnalyticsEvent.gradingSubmissionUpdated, { action });
    return updated;
  }, [sessionOwnerKey, spotlightRepository]);

  const markSent = useCallback(async (submission: GradingSubmission) => {
    const updated = await spotlightRepository.updateGradingSubmission(submission.id, { status: 'sent' });
    upsert(sessionOwnerKey, updated);
    capturePostHogEvent(AnalyticsEvent.gradingSubmissionSent, { count: updated.items.length, grader: updated.grader });
    return updated;
  }, [sessionOwnerKey, spotlightRepository]);

  return {
    supported: scoped?.supported ?? null,
    submissions: scoped?.submissions ?? EMPTY,
    draft,
    refresh,
    addCards,
    changeItem,
    markSent,
    markUnsupported: useCallback(() => markGradingUnsupported(sessionOwnerKey), [sessionOwnerKey]),
  };
}

/** "At PSA · sent Nov 4" for a raw collection card in a sent submission. */
export function useSentGradingBadge(cardId: string, variant: string | null | undefined, enabled = true): string | null {
  const { sessionOwnerKey } = useAppServices();
  const current = useSyncExternalStore(subscribe, () => snapshot);
  if (!enabled || current.ownerKey !== sessionOwnerKey || current.submissions.length === 0) {
    return null;
  }
  return sentBadgeFor(current.submissions, cardId, variant ?? null);
}
