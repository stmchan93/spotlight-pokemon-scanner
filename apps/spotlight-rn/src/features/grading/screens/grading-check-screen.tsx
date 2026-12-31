import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  gradingCandidateKey,
  isGradingMonthlyLimitError,
  isSpotlightRepositoryRequestError,
  type CardGradingPlan,
  type GradingCandidate,
  type GradingCandidates,
  type GradingCheckAnswer,
  type GradingCheckSelfCondition,
} from '@spotlight/api-client';
import { Button, StateCard, Text, borderWidths, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { AssistantThinkingIndicator } from '@/features/assistant/components/assistant-thinking-indicator';
import { GradingPlanCardView } from '@/features/grading/components/grading-plan-card-view';
import { GradingScreenChrome } from '@/features/grading/components/grading-screen-chrome';
import { RESULT_LABELS, canChangeAnswer, checkVerdict, hasAnyAnswer, nextUnchecked } from '@/features/grading/grading-candidates-format';
import { readCheckPlan, saveCheckAnswer } from '@/features/grading/grading-check-session';
import { gradingCheckLimitMessage } from '@/features/grading/grading-format';
import {
  currentGradingCandidates,
  loadMoreGradingCandidates,
  useGradingCandidates,
} from '@/features/grading/use-grading-candidates';
import { useGradingCardActions } from '@/features/grading/use-grading-card-actions';
import {
  fourthCheckPaywall,
  handBackBlockedCheck,
  useOpenGradingCheck,
  type GradingCheckSource,
} from '@/features/grading/use-open-grading-check';
import { useProGate } from '@/features/monetization/use-pro-entitlement';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';

type GradingCheckScreenProps = {
  cardId: string;
  variant: string | null;
  name: string;
  setName: string;
  cardNumber: string;
  source: GradingCheckSource | 'link';
  onClose: () => void;
  /** Replaces this screen, so back always returns to the list. */
  onOpenNext: (candidate: GradingCandidate, source: GradingCheckSource) => void;
};

type Phase =
  | { kind: 'loading' }
  /** The plan couldn't be read, or the answer couldn't be saved. Trying again never costs a second check. */
  | { kind: 'error'; answer: GradingCheckAnswer | null }
  /** The free month is used up: the paywall. */
  | { kind: 'monthly'; message: string | null }
  /** Today's cap: a message, never the paywall. */
  | { kind: 'daily'; message: string }
  | { kind: 'unavailable' }
  | { kind: 'question'; plan: CardGradingPlan; saving: GradingCheckSelfCondition | null; failed: boolean; previous: GradingCheckAnswer | null }
  | { kind: 'result'; plan: CardGradingPlan; answer: GradingCheckAnswer };

/** The server's "this card needs How does yours look?" */
function needsCondition(error: unknown): boolean {
  return isSpotlightRepositoryRequestError(error) && error.status === 400;
}

function answerIn(data: GradingCandidates | null, key: string): GradingCheckAnswer | null {
  return data?.candidates.find((item) => gradingCandidateKey(item) === key)?.answer ?? null;
}

/** One card's answer, inside "Cards to check". */
export function GradingCheckScreen({
  cardId,
  variant,
  name,
  setName,
  cardNumber,
  source,
  onClose,
  onOpenNext,
}: GradingCheckScreenProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const { sessionOwnerKey, spotlightRepository } = useAppServices();
  const { data, refresh } = useGradingCandidates();
  const { gateActive, isPro, openGate, paywallEnabled, refresh: refreshPro, serverPro } = useProGate();
  const { open, openingKey } = useOpenGradingCheck(onOpenNext);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [findingNext, setFindingNext] = useState(false);

  const key = gradingCandidateKey({ cardId, variant });
  const savedAnswer = answerIn(data, key);
  const savedAnswerRef = useRef(savedAnswer);
  savedAnswerRef.current = savedAnswer;
  const requestRef = useRef(0);
  const savingRef = useRef(false);

  /** Runs to the end even after leaving, so a counted check always gets its answer. */
  const save = useCallback(async (
    plan: CardGradingPlan,
    selfCondition: GradingCheckSelfCondition | null,
    previous: GradingCheckAnswer | null = null,
  ) => {
    if (savingRef.current) {
      return;
    }
    savingRef.current = true;
    const request = requestRef.current;
    const live = () => request === requestRef.current;
    if (selfCondition) {
      setPhase({ kind: 'question', plan, saving: selfCondition, failed: false, previous });
    }
    try {
      const answer = await saveCheckAnswer(spotlightRepository, sessionOwnerKey, { cardId, variant }, selfCondition);
      capturePostHogEvent(AnalyticsEvent.gradingCheckResult, { result: answer.result, self_condition: selfCondition });
      if (live()) {
        setPhase({ kind: 'result', plan, answer });
        AccessibilityInfo.announceForAccessibility(checkVerdict(plan, answer).headline);
      }
    } catch (error) {
      if (live()) {
        setPhase(selfCondition || needsCondition(error)
          ? { kind: 'question', plan, saving: null, failed: selfCondition != null, previous }
          : { kind: 'error', answer: null });
      }
    } finally {
      savingRef.current = false;
      // The counter and totals.
      void refresh();
    }
  }, [cardId, refresh, sessionOwnerKey, spotlightRepository, variant]);

  const run = useCallback(async () => {
    const request = ++requestRef.current;
    const live = () => request === requestRef.current;
    setPhase({ kind: 'loading' });
    let plan: CardGradingPlan | null;
    try {
      plan = await readCheckPlan(spotlightRepository, sessionOwnerKey, { cardId, variant });
    } catch (error) {
      const message = gradingCheckLimitMessage(error);
      if (message && !currentGradingCandidates(sessionOwnerKey)) {
        // Opened from a link: find out whether this card already has its answer.
        await refresh();
      }
      const known = answerIn(currentGradingCandidates(sessionOwnerKey), key);
      if (live()) {
        // An answered card is free for good: never the paywall or a limit message.
        setPhase(known ? { kind: 'error', answer: known } : isGradingMonthlyLimitError(error)
          ? { kind: 'monthly', message }
          : message ? { kind: 'daily', message } : { kind: 'error', answer: null });
      }
      return;
    }
    // Left the screen, and another account may have signed in since: don't answer for it.
    if (!live() && !currentGradingCandidates(sessionOwnerKey)) {
      return;
    }
    const answer = savedAnswerRef.current;
    if (plan && !answer) {
      await save(plan, null);
      return;
    }
    if (live()) {
      setPhase(plan && answer ? { kind: 'result', plan, answer } : { kind: 'unavailable' });
    }
    void refresh();
  }, [cardId, key, refresh, save, sessionOwnerKey, spotlightRepository, variant]);

  useEffect(() => {
    void run();
    return () => {
      requestRef.current += 1;
    };
  }, [run]);

  const sourceRef = useRef(source);
  useEffect(() => {
    if (!savedAnswerRef.current) {
      capturePostHogEvent(AnalyticsEvent.gradingCheckStarted, { source: sourceRef.current });
    }
  }, []);

  // Free checks ran out somewhere else: close, and the list underneath opens the paywall.
  // Where closing isn't possible the message below stays, so this is never a blank page.
  const needsPro = phase.kind === 'monthly' && gateActive;
  const handedBackRef = useRef(false);
  const handBackRef = useRef<() => void>(() => undefined);
  handBackRef.current = () => {
    handBackBlockedCheck({
      owner: sessionOwnerKey,
      candidate: { cardId, variant, name, setName, number: cardNumber, imageUrl: null, rawPriceUsd: null, quantity: 1, answer: null },
      source: source === 'link' ? 'list' : source,
    });
    onClose();
  };
  useEffect(() => {
    if (needsPro && !handedBackRef.current) {
      handedBackRef.current = true;
      handBackRef.current();
    }
  }, [needsPro]);

  // Pro, but the server still said no: have it catch up, then try once more.
  const proRetryRef = useRef(false);
  useEffect(() => {
    if (phase.kind !== 'monthly' || !isPro || proRetryRef.current) {
      return;
    }
    proRetryRef.current = true;
    handBackBlockedCheck(null);
    setPhase({ kind: 'loading' });
    void refreshPro({ recheck: true }).then(run);
  }, [isPro, phase.kind, refreshPro, run]);

  // Bought Pro from Compare graders: the same card again, now with every grader.
  const wasProRef = useRef(serverPro);
  const lockedPlan = (phase.kind === 'question' || phase.kind === 'result') && phase.plan.gradersLocked === true;
  useEffect(() => {
    const bought = serverPro && !wasProRef.current;
    wasProRef.current = serverPro;
    if (!bought || !lockedPlan) {
      return;
    }
    const request = requestRef.current;
    readCheckPlan(spotlightRepository, sessionOwnerKey, { cardId, variant }, { force: true })
      .then((plan) => {
        if (plan && request === requestRef.current) {
          setPhase((current) => (current.kind === 'question' || current.kind === 'result' ? { ...current, plan } : current));
        }
      })
      .catch(() => undefined);
  }, [cardId, lockedPlan, serverPro, sessionOwnerKey, spotlightRepository, variant]);

  const plan = phase.kind === 'question' || phase.kind === 'result' ? phase.plan : null;
  const answer = phase.kind === 'result' ? phase.answer : null;
  const { askWhy } = useGradingCardActions(plan, { cardName: name, setName, cardNumber });
  const compareLocked = plan?.gradersLocked === true && !isPro && paywallEnabled;

  const next = nextUnchecked(data, { cardId, variant });
  // More may be waiting on a page not loaded yet.
  const maybeMore = data != null && data.candidates.length < data.total && data.headline.leftToCheck > 0;
  const checkNext = async () => {
    if (findingNext) {
      return;
    }
    let target = next;
    setFindingNext(true);
    try {
      let current = data;
      while (!target && current && current.candidates.length < current.total) {
        await loadMoreGradingCandidates(spotlightRepository, sessionOwnerKey);
        const loaded = currentGradingCandidates(sessionOwnerKey);
        if (!loaded || loaded.candidates.length === current.candidates.length) {
          break;
        }
        current = loaded;
        target = nextUnchecked(current, { cardId, variant });
      }
    } catch {
      // The list shows what's left and can retry.
    } finally {
      setFindingNext(false);
    }
    if (target) {
      await open(target, 'next');
    } else {
      onClose();
    }
  };

  const showNext = phase.kind === 'result' || phase.kind === 'unavailable';
  const busy = findingNext || openingKey != null;

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.gray0 }]}>
      <GradingScreenChrome glyph="back" onClose={onClose} testID="grading-check-screen" title={name}>
        {phase.kind === 'loading' ? (
          <AssistantThinkingIndicator label="Checking sales and fees…" testID="grading-check-loading" />
        ) : null}
        {phase.kind === 'error' ? (
          <StateCard
            actionLabel="Try again"
            actionTestID="grading-check-retry"
            message={phase.answer
              ? "Couldn't load this card's numbers. Trying again won't use a check."
              : "Check your connection. Trying again won't use another check."}
            onActionPress={() => {
              void run();
            }}
            testID="grading-check-error"
            title={phase.answer ? RESULT_LABELS[phase.answer.result] : "Couldn't finish this check"}
          />
        ) : null}
        {phase.kind === 'daily' ? (
          <StateCard message={phase.message} testID="grading-check-limit" title="That's all for today" />
        ) : null}
        {/* Normally behind the paywall or already closing; the way out if neither happened. */}
        {phase.kind === 'monthly' ? (
          <StateCard
            actionLabel={needsPro ? 'See Ekalight Pro' : 'Try again'}
            actionTestID="grading-check-monthly-action"
            message={isPro ? 'Pro is still switching on. Try again in a moment.' : phase.message ?? ''}
            onActionPress={() => {
              handBackBlockedCheck(null);
              if (needsPro) {
                openGate('grading_candidate_check', fourthCheckPaywall(sessionOwnerKey));
              } else {
                void run();
              }
            }}
            onSecondaryActionPress={() => {
              handBackBlockedCheck(null);
              onClose();
            }}
            secondaryActionLabel="Back to your cards"
            secondaryActionTestID="grading-check-monthly-back"
            testID="grading-check-monthly"
            title={isPro ? 'Almost there' : 'No free checks left this month'}
          />
        ) : null}
        {phase.kind === 'unavailable' ? (
          <StateCard
            message="Not enough graded sales to judge this card yet."
            testID="grading-check-unavailable"
            title="No answer yet"
          />
        ) : null}
        {plan ? (
          <GradingPlanCardView
            analyticsSource="plan"
            compareLocked={compareLocked}
            hideCompare={compareLocked && answer == null && !hasAnyAnswer(data)}
            hideProfit={answer?.result === 'could_be'}
            onAskWhy={askWhy}
            onUnlockCompare={() => openGate('compare_graders')}
            plan={plan}
            verdictOverride={checkVerdict(plan, answer)}
          />
        ) : null}
      </GradingScreenChrome>
      {phase.kind === 'question' || showNext ? (
        <View
          style={[
            styles.footer,
            {
              backgroundColor: theme.colors.gray0,
              borderTopColor: theme.colors.gray200,
              paddingBottom: Math.max(insets.bottom, spacing.sm),
              paddingHorizontal: theme.layout.pageGutter,
            },
          ]}
          testID="grading-check-footer"
        >
          {phase.kind === 'question' ? (
            <>
              <Text accessibilityRole="header" style={[theme.typography.titleSmall, { color: theme.colors.gray900 }]}>
                How does yours look?
              </Text>
              {phase.failed ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={[theme.typography.caption, { color: theme.colors.red500 }]}
                  testID="grading-check-save-error"
                >
                  {"Couldn't save that. Tap again, it won't use another check."}
                </Text>
              ) : null}
              <Button
                disabled={phase.saving != null}
                label={phase.saving === 'perfect' ? 'Saving…' : 'Looks perfect'}
                onPress={() => {
                  void save(phase.plan, 'perfect', phase.previous);
                }}
                shape="rounded"
                size="lg"
                testID="grading-check-perfect"
                variant="outline"
              />
              <Button
                disabled={phase.saving != null}
                label={phase.saving === 'flaws' ? 'Saving…' : 'It has flaws'}
                onPress={() => {
                  void save(phase.plan, 'flaws', phase.previous);
                }}
                shape="rounded"
                size="lg"
                testID="grading-check-flaws"
                variant="outline"
              />
              {phase.previous ? (
                <Button
                  disabled={phase.saving != null}
                  label="Keep my answer"
                  onPress={() => {
                    if (phase.previous) {
                      setPhase({ kind: 'result', plan: phase.plan, answer: phase.previous });
                    }
                  }}
                  testID="grading-check-keep-answer"
                  variant="ghost"
                />
              ) : null}
            </>
          ) : (
            <>
              <Button
                disabled={busy}
                label={busy ? 'Loading…' : next || maybeMore ? 'Check next card' : 'Back to your cards'}
                onPress={() => {
                  void checkNext();
                }}
                shape="rounded"
                size="lg"
                testID="grading-check-next"
              />
              {phase.kind === 'result' && canChangeAnswer(phase.answer) ? (
                <Button
                  disabled={busy}
                  label="Change answer"
                  onPress={() => setPhase({ kind: 'question', plan: phase.plan, saving: null, failed: false, previous: phase.answer })}
                  testID="grading-check-change"
                  variant="ghost"
                />
              ) : null}
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  footer: {
    borderTopWidth: borderWidths.ruleSnapped,
    gap: spacing.xs,
    paddingTop: spacing.xs,
  },
  root: {
    flex: 1,
  },
});
