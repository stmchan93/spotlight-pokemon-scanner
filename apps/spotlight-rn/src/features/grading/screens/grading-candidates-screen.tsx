import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';

import { gradingCandidateKey, type GradingCandidate } from '@spotlight/api-client';
import {
  Button,
  SectionHeader,
  StateCard,
  Text,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { AssistantThinkingIndicator } from '@/features/assistant/components/assistant-thinking-indicator';
import { CollectionGradePlan } from '@/features/grading/components/collection-grade-plan';
import { CollectionGradeOffer, CollectionGradeSummary } from '@/features/grading/components/collection-grade-summary';
import { GradingCandidateRow } from '@/features/grading/components/grading-candidate-row';
import { GradingScreenChrome } from '@/features/grading/components/grading-screen-chrome';
import { candidateForCard } from '@/features/grading/collection-grade-format';
import { candidatesHeader, checksLine, pinnedCandidate, splitAmount } from '@/features/grading/grading-candidates-format';
import { keepMoneyTogether } from '@/features/grading/grading-format';
import {
  GRADING_FIRST_PAGE,
  PENDING_REFRESH_DELAYS_MS,
  loadMoreGradingCandidates,
  removeGradingCandidate,
  useGradingCandidates,
} from '@/features/grading/use-grading-candidates';
import { useOpenGradingCheck, type GradingCheckSource } from '@/features/grading/use-open-grading-check';
import { useScreenFocused } from '@/features/grading/use-screen-focused';
import { candidatePaywallHeadline } from '@/features/monetization/candidate-paywall-headline';
import { useProGate } from '@/features/monetization/use-pro-entitlement';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';

type GradingCandidatesScreenProps = {
  /** Analytics: where the list was opened from. */
  source: string;
  onClose: () => void;
  onOpenCard: (candidate: GradingCandidate, source: GradingCheckSource) => void;
  onScan: () => void;
};

/** While the server is still computing: reload quietly, less and less often, then stop. */
function usePendingRefresh(pending: boolean, refresh: () => Promise<void>): { gaveUp: boolean; restart: () => void } {
  const [attempt, setAttempt] = useState(0);
  const focused = useScreenFocused();
  useEffect(() => {
    if (!pending) {
      setAttempt(0);
      return undefined;
    }
    if (!focused || attempt >= PENDING_REFRESH_DELAYS_MS.length) {
      return undefined;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void refresh().then(() => {
        if (!cancelled) {
          setAttempt((value) => value + 1);
        }
      });
    }, PENDING_REFRESH_DELAYS_MS[attempt]);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [attempt, focused, pending, refresh]);
  return { gaveUp: pending && attempt >= PENDING_REFRESH_DELAYS_MS.length, restart: useCallback(() => setAttempt(0), []) };
}

/** The purple row: the way into Pro, or for people who have it, into its ranking. */
function HighlightRow({ label, trailing, hint, onPress, testID }: {
  label: string;
  trailing: string;
  hint: string;
  onPress: () => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  return (
    <Pressable
      accessibilityHint={hint}
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.proRow, { backgroundColor: theme.colors.purple50, opacity: pressed ? 0.7 : 1 }]}
      testID={testID}
    >
      <Text style={[theme.typography.label, styles.flex, { color: theme.colors.brandStrong }]}>{label}</Text>
      <Text style={[theme.typography.captionMedium, { color: theme.colors.brandStrong }]}>{trailing}</Text>
    </Pressable>
  );
}

/** "Cards to check": which raw cards could be worth grading, answered one at a time. */
export function GradingCandidatesScreen({ source, onClose, onOpenCard, onScan }: GradingCandidatesScreenProps) {
  const theme = useSpotlightTheme();
  const { sessionOwnerKey, spotlightRepository } = useAppServices();
  const { state, data, refresh } = useGradingCandidates();
  const { isPro, openGate, paywallEnabled, serverPro } = useProGate();
  const { open, openingKey } = useOpenGradingCheck(onOpenCard, { takesBlockedChecks: true });
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const pending = usePendingRefresh(data?.pending === true, refresh);

  const sourceRef = useRef(source);
  useEffect(() => {
    capturePostHogEvent(AnalyticsEvent.gradingCandidatesOpened, { source: sourceRef.current });
  }, []);

  // An older server (or a guest): this screen has nothing to offer.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (state === 'unsupported') {
      onCloseRef.current();
    }
  }, [state]);

  const collection = data?.collection && data.collection.cardCount > 0 ? data.collection : null;
  // Until the server has sent the cards (just bought Pro), the free layout stays, without its button.
  const plan = isPro || !paywallEnabled ? collection?.plan ?? null : null;

  // Bought Pro: the counter and the Pro row go once the server knows. Also asked once when
  // it was bought elsewhere and the list in memory is still the free one.
  const wasProRef = useRef(serverPro);
  const askedForPlanRef = useRef(false);
  const missingPlan = collection != null && collection.plan == null;
  useEffect(() => {
    if (serverPro && (!wasProRef.current || (missingPlan && !askedForPlanRef.current))) {
      askedForPlanRef.current = true;
      void refresh();
    }
    wasProRef.current = serverPro;
  }, [missingPlan, refresh, serverPro]);

  // With a plan every card is already in one of its groups, so nothing is pinned.
  const pinned = plan ? null : pinnedCandidate(data);
  const pinnedKey = pinned ? gradingCandidateKey(pinned) : null;
  const hasMorePages = data != null && data.candidates.length < data.total;

  const rest = useMemo(
    () => (data?.candidates ?? []).filter((item) => gradingCandidateKey(item) !== pinnedKey),
    [data?.candidates, pinnedKey],
  );
  const shown = expanded ? rest : rest.slice(0, GRADING_FIRST_PAGE);
  const canShowMore = shown.length < rest.length || hasMorePages;
  const repeatedCardIds = useMemo(() => {
    const seen = new Set<string>();
    const repeated = new Set<string>();
    for (const item of data?.candidates ?? []) {
      (seen.has(item.cardId) ? repeated : seen).add(item.cardId);
    }
    return repeated;
  }, [data?.candidates]);

  const showMore = async () => {
    setNotice(null);
    if (shown.length < rest.length) {
      setExpanded(true);
      return;
    }
    if (loadingMore) {
      return;
    }
    setLoadingMore(true);
    try {
      await loadMoreGradingCandidates(spotlightRepository, sessionOwnerKey);
      setExpanded(true);
    } catch {
      setNotice("Couldn't load more cards. Try again.");
    } finally {
      setLoadingMore(false);
    }
  };

  const dismiss = async (item: GradingCandidate) => {
    setNotice(null);
    const undo = removeGradingCandidate(sessionOwnerKey, item);
    try {
      await spotlightRepository.dismissGradingCandidate({ cardId: item.cardId, variant: item.variant });
      capturePostHogEvent(AnalyticsEvent.gradingCandidateDismissed);
      // The totals and the pinned card change with it.
      void refresh();
    } catch {
      undo();
      setNotice("Couldn't hide that card. Try again.");
    }
  };

  const retry = () => {
    pending.restart();
    void refresh();
  };

  const renderRow = (item: GradingCandidate, from: GradingCheckSource) => {
    const key = gradingCandidateKey(item);
    return (
      <GradingCandidateRow
        item={item}
        key={key}
        onDismiss={() => {
          void dismiss(item);
        }}
        onOpen={() => {
          setNotice(null);
          void open(item, from);
        }}
        opening={openingKey === key}
        showVariant={repeatedCardIds.has(item.cardId)}
        testID={`grading-candidate-${key}`}
      />
    );
  };

  // A collection where nothing could be worth grading has an answer, but no cards to check.
  const hasCards = data != null && (data.candidates.length > 0 || collection != null);
  const working = state === 'loading' || (data != null && !hasCards && data.pending);
  const header = hasCards ? candidatesHeader(data.headline) : null;
  // With `collection` the free checks are counted under the purple button instead.
  const counter = hasCards ? checksLine(data.checks, data.headline.avoidedUsd, isPro || collection != null) : null;
  // No Pro UI unless the server's paywall flag is on.
  const showProRow = hasCards && data.checks.limit != null && data.headline.leftToCheck > 0 && !isPro && paywallEnabled;

  // Pro (at once after buying), or no limit applies because the paywall is off.
  // With `collection` it waits for the server, so nothing jumps right after buying.
  const showBestCards = hasCards && (plan != null || data.checks.limit == null || (isPro && !collection));
  const showList = rest.length > 0 && (!plan || (collection?.leftOutCount ?? 0) > 0);
  const title = splitAmount(header?.title ?? '');

  const seeEveryAnswer = () => {
    if (!data) {
      return;
    }
    capturePostHogEvent(AnalyticsEvent.gradingProRowTapped, { checks_used: data.checks.used });
    openGate('grading_candidates', { headline: candidatePaywallHeadline(data.headline, 'pro_row') });
  };

  return (
    <GradingScreenChrome onClose={onClose} testID="grading-candidates-screen" title="Cards to check">
      {working && !pending.gaveUp ? (
        <AssistantThinkingIndicator label="Looking through your cards…" testID="grading-candidates-loading" />
      ) : null}
      {working && pending.gaveUp ? (
        <StateCard
          actionLabel="Check again"
          actionTestID="grading-candidates-still-working-retry"
          message="We're still pricing your cards. This can take a few minutes."
          onActionPress={retry}
          testID="grading-candidates-still-working"
          title="Almost there"
        />
      ) : null}
      {state === 'error' ? (
        <StateCard
          actionLabel="Try again"
          actionTestID="grading-candidates-retry"
          message="Check your connection and try again."
          onActionPress={retry}
          testID="grading-candidates-error"
          title="Couldn't load your cards"
        />
      ) : null}
      {data != null && !hasCards && !data.pending ? (
        <View style={styles.empty} testID="grading-candidates-scan-more">
          <StateCard
            message="We check each raw card in your collection."
            title="Scan more cards to find ones worth grading"
          />
          <Button label="Scan cards" onPress={onScan} shape="rounded" size="lg" testID="grading-candidates-scan" />
        </View>
      ) : null}
      {hasCards && header ? (
        <>
          {collection ? (
            <CollectionGradeSummary collection={collection} counter={counter} knowsWhich={plan != null} />
          ) : (
            <View style={styles.header}>
              <Text
                accessibilityRole="header"
                style={[theme.typography.titleLarge, { color: theme.colors.gray900 }]}
                testID="grading-candidates-title"
              >
                {title.before}
                {title.amount ? (
                  <Text style={[theme.typography.titleLarge, { color: theme.colors.green500 }]} testID="grading-candidates-amount">
                    {keepMoneyTogether(title.amount)}
                  </Text>
                ) : null}
                {title.after}
              </Text>
              {header.note || header.strongNote ? (
                <Text style={[theme.typography.body, { color: theme.colors.gray700 }]} testID="grading-candidates-note">
                  {header.note}
                  {header.note && header.strongNote ? ' ' : null}
                  {header.strongNote ? (
                    <Text style={[theme.typography.titleXsmall, { color: theme.colors.gray900 }]}>{header.strongNote}</Text>
                  ) : null}
                </Text>
              ) : null}
              {counter ? (
                <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID="grading-candidates-counter">
                  {counter}
                </Text>
              ) : null}
            </View>
          )}
          {collection && plan ? (
            <CollectionGradePlan
              collection={collection}
              onOpenCard={(card) => {
                setNotice(null);
                void open(candidateForCard(card, data.candidates), 'list');
              }}
              openingKey={openingKey}
              plan={plan}
            />
          ) : null}
          {collection && !plan && !isPro && data.headline.leftToCheck > 0 ? (
            <CollectionGradeOffer
              checks={data.checks}
              onSeeWhich={showProRow && collection.worthCount > 0 ? seeEveryAnswer : null}
              worthCount={collection.worthCount}
            />
          ) : null}
          {showProRow && !collection ? (
            <HighlightRow
              hint="Opens Ekalight Pro"
              label="See every answer now"
              onPress={seeEveryAnswer}
              testID="grading-candidates-pro"
              trailing="Pro ›"
            />
          ) : null}
          {showBestCards ? (
            <HighlightRow
              hint={collection ? 'Opens your cards with every grading company' : 'Opens your cards in the order to send them'}
              label={collection ? 'Compare graders' : 'Best cards to grade'}
              onPress={() => router.push({ pathname: '/grading/plan', params: { source: 'collection' } } as never)}
              testID="grading-candidates-best"
              trailing="›"
            />
          ) : null}
          {notice ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[theme.typography.caption, { color: theme.colors.red500 }]}
              testID="grading-candidates-notice"
            >
              {notice}
            </Text>
          ) : null}
          {pinned ? (
            <View testID="grading-candidates-try-first">
              <SectionHeader size="compact" title="Try this one first" />
              {renderRow(pinned, 'try_first')}
            </View>
          ) : null}
          {showList ? (
            <View testID="grading-candidates-more">
              {plan || pinned ? (
                <SectionHeader size="compact" title={plan ? 'Check one card at a time' : 'More to check'} />
              ) : null}
              {shown.map((item) => renderRow(item, 'list'))}
              {canShowMore ? (
                <Button
                  disabled={loadingMore}
                  label={loadingMore ? 'Loading…' : expanded ? 'Show more' : 'Show all'}
                  onPress={() => {
                    void showMore();
                  }}
                  shape="rounded"
                  style={styles.showAll}
                  testID="grading-candidates-show-all"
                  variant="outline"
                />
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}
    </GradingScreenChrome>
  );
}

const styles = StyleSheet.create({
  empty: {
    gap: spacing.lg,
  },
  flex: {
    flex: 1,
  },
  header: {
    gap: spacing.xxs,
  },
  proRow: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.md,
    flexDirection: 'row',
    gap: spacing.xs,
    padding: spacing.sm,
  },
  showAll: {
    marginTop: spacing.md,
  },
});
