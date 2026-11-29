import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import {
  GRADING_ACTIONS,
  type CollectionGradingPlan,
  type CollectionGradingPlanRow,
  type GradingAction,
  type GradingPrefer,
} from '@spotlight/api-client';
import {
  Button,
  CardThumbnail,
  PillButton,
  SectionHeader,
  SegmentedControl,
  StateCard,
  SurfaceCard,
  Text,
  borderWidths,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { AssistantThinkingIndicator } from '@/features/assistant/components/assistant-thinking-indicator';
import { GradingScreenChrome } from '@/features/grading/components/grading-screen-chrome';
import {
  GRADING_GROUP_TITLES,
  PLAN_CHIP_LABELS,
  planCounts,
  planGradeCount,
  keepMoneyTogether,
  planHeadline,
  signedUsd,
  startWithLine,
  usd,
} from '@/features/grading/grading-format';
import { useGradingPrefer } from '@/features/grading/grading-prefer-store';
import { useGradingSubmissions } from '@/features/grading/grading-submission-store';
import type { GradingPlanSource } from '@/features/grading/screens/grading-card-screen';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';

type GradingPlanScreenProps = {
  source: GradingPlanSource;
  /** Raw cards the Collection holds, for the progress line (capped at 150 server-side). */
  rawCardCount?: number | null;
  onClose: () => void;
  onOpenCard: (row: CollectionGradingPlanRow) => void;
  onReviewSubmission: () => void;
};

type State =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'unavailable' }
  | { kind: 'ready'; plan: CollectionGradingPlan };

const PLAN_CARD_CAP = 150;

const PREFER_ITEMS: readonly { label: string; value: GradingPrefer }[] = [
  { label: 'PSA only', value: 'psa' },
  { label: 'Best value', value: 'best' },
];
const GRADER_COUNT = 5;

export function progressLine(rawCardCount: number | null | undefined): string {
  const count = rawCardCount != null && rawCardCount > 0 ? Math.min(rawCardCount, PLAN_CARD_CAP) : null;
  return count != null
    ? `Checking ${count} card${count === 1 ? '' : 's'} · ${GRADER_COUNT} graders…`
    : `Checking your cards · ${GRADER_COUNT} graders…`;
}

/** "+$310 at a 9" — the net at the row's break-even grade. */
export function rowNetLine(row: CollectionGradingPlanRow): { text: string; positive: boolean } | null {
  const grade = row.breakEvenGrade;
  const net = grade === '9' ? row.netAt9Usd : grade === '10' ? row.netAt10Usd : row.netAt9Usd ?? row.netAt10Usd;
  if (net == null) {
    return null;
  }
  const at = grade === '9' || grade === '10' ? grade : row.netAt9Usd != null ? '9' : '10';
  return { text: `${signedUsd(net)} at a ${at}`, positive: net >= 0 };
}

function PlanRow({ row, onPress }: { row: CollectionGradingPlanRow; onPress: () => void }) {
  const theme = useSpotlightTheme();
  const net = row.action === 'skip' ? null : rowNetLine(row);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: theme.colors.gray200, opacity: pressed ? 0.7 : 1 }]}
      testID={`grading-plan-row-${row.cardId}`}
    >
      <CardThumbnail size="sm" source={row.imageUrl ? { uri: row.imageUrl } : null} />
      <View style={styles.rowCopy}>
        <Text numberOfLines={1} style={[theme.typography.label, { color: theme.colors.gray900 }]}>{row.name}</Text>
        <Text numberOfLines={1} style={[theme.typography.caption, { color: theme.colors.gray600 }]}>
          {[row.setName, row.number ? `#${row.number.replace(/^#/, '')}` : null, row.grader].filter(Boolean).join(' · ')}
        </Text>
        {row.reason ? (
          <Text numberOfLines={2} style={[theme.typography.caption, { color: theme.colors.gray700 }]}>{row.reason}</Text>
        ) : null}
        {row.alternativeLine ? (
          <Text
            numberOfLines={1}
            style={[theme.typography.overline, { color: theme.colors.gray600 }]}
            testID={`grading-plan-row-${row.cardId}-alternative`}
          >
            {row.alternativeLine}
          </Text>
        ) : null}
      </View>
      <View style={styles.rowRight}>
        {row.rawPriceUsd != null ? (
          <Text style={[theme.typography.label, { color: theme.colors.gray900 }]}>{usd(row.rawPriceUsd)}</Text>
        ) : null}
        {net ? (
          <Text style={[theme.typography.caption, { color: net.positive ? theme.colors.green500 : theme.colors.red500 }]}>
            {net.text}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

export function GradingPlanScreen({ source, rawCardCount, onClose, onOpenCard, onReviewSubmission }: GradingPlanScreenProps) {
  const theme = useSpotlightTheme();
  const { spotlightRepository } = useAppServices();
  const submissions = useGradingSubmissions({ autoLoad: true });
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [skipOpen, setSkipOpen] = useState(false);
  const [reviewState, setReviewState] = useState<'idle' | 'busy' | 'error'>('idle');
  const requestRef = useRef(0);
  const { markUnsupported } = submissions;
  const [prefer, setPrefer, preferLoaded] = useGradingPrefer();
  const scrollRef = useRef<ScrollView>(null);
  const groupOffsets = useRef<Partial<Record<GradingAction, number>>>({});

  const load = useCallback(() => {
    // Wait for the stored switch so a saved "Best value" doesn't cost a PSA run first.
    if (!preferLoaded) {
      return;
    }
    const request = ++requestRef.current;
    groupOffsets.current = {};
    setState({ kind: 'loading' });
    spotlightRepository
      .getCollectionGradingPlan({ prefer })
      .then((plan) => {
        if (request !== requestRef.current) {
          return;
        }
        if (!plan) {
          markUnsupported();
          setState({ kind: 'unavailable' });
          return;
        }
        capturePostHogEvent(AnalyticsEvent.gradingPlanGenerated, {
          checked_count: plan.checkedCount,
          grade_count: planGradeCount(plan),
          prefer,
        });
        setState({ kind: 'ready', plan });
      })
      .catch(() => {
        if (request === requestRef.current) {
          setState({ kind: 'error' });
        }
      });
  }, [markUnsupported, prefer, preferLoaded, spotlightRepository]);

  useEffect(() => {
    load();
  }, [load]);

  const sourceRef = useRef(source);
  useEffect(() => {
    capturePostHogEvent(AnalyticsEvent.gradingPlanOpened, { source: sourceRef.current });
  }, []);

  const plan = state.kind === 'ready' ? state.plan : null;
  const gradeRows = useMemo(() => plan?.groups.grade ?? [], [plan]);
  const counts = useMemo(() => (plan ? planCounts(plan) : null), [plan]);
  const startWith = plan && gradeRows.length > 0 ? startWithLine(plan) : null;

  const changePrefer = useCallback((next: GradingPrefer) => {
    if (next === prefer) {
      return;
    }
    capturePostHogEvent(AnalyticsEvent.gradingGraderPrefChanged, { prefer: next });
    setReviewState('idle');
    setPrefer(next);
  }, [prefer, setPrefer]);

  const scrollToGroup = useCallback((action: GradingAction) => {
    // Counts can include rows the server didn't list; nothing to scroll to then.
    if (!plan || plan.groups[action].length === 0) {
      return;
    }
    if (action === 'skip') {
      setSkipOpen(true);
    }
    const y = groupOffsets.current[action];
    if (y != null) {
      scrollRef.current?.scrollTo({ y: Math.max(0, y - spacing.sm), animated: true });
    }
  }, [plan]);

  const review = useCallback(async () => {
    const suggested = plan?.suggestedSubmission;
    if (!suggested) {
      return;
    }
    const ids = new Set(suggested.cardIds);
    const cards = gradeRows.filter((row) => ids.has(row.cardId)).map((row) => ({ cardId: row.cardId, variant: row.variant }));
    if (cards.length === 0) {
      return;
    }
    setReviewState('busy');
    try {
      await submissions.addCards(suggested.grader, suggested.tier, cards);
      setReviewState('idle');
      onReviewSubmission();
    } catch {
      setReviewState('error');
    }
  }, [gradeRows, onReviewSubmission, plan, submissions]);

  return (
    <GradingScreenChrome onClose={onClose} scrollRef={scrollRef} testID="grading-plan-screen" title="Plan my grading">
      {state.kind !== 'unavailable' ? (
        <SegmentedControl
          items={PREFER_ITEMS}
          onChange={changePrefer}
          size="sm"
          testID="grading-plan-prefer"
          tone="muted"
          value={prefer}
        />
      ) : null}
      {state.kind === 'loading' ? (
        <AssistantThinkingIndicator label={progressLine(rawCardCount)} testID="grading-plan-progress" />
      ) : null}
      {state.kind === 'error' ? (
        <StateCard
          actionLabel="Try again"
          actionTestID="grading-plan-retry"
          message="Check your connection and try again."
          onActionPress={load}
          testID="grading-plan-error"
          title="Couldn’t build your plan"
        />
      ) : null}
      {state.kind === 'unavailable' ? (
        <StateCard
          message="Grading plans aren’t available yet. Check back after the next update."
          testID="grading-plan-unavailable"
          title="Not available yet"
        />
      ) : null}
      {plan ? (
        <>
          <View style={styles.headline} testID="grading-plan-ready">
            <Text style={[theme.typography.titleMedium, { color: theme.colors.gray900 }]} testID="grading-plan-headline">
              {keepMoneyTogether(planHeadline(plan))}
            </Text>
            {counts && planGradeCount(plan) > 0 ? (
              <View style={styles.chips} testID="grading-plan-chips">
                {GRADING_ACTIONS.map((action) => (
                  <PillButton
                    accessibilityLabel={`${PLAN_CHIP_LABELS[action]} ${counts[action]}, show the group`}
                    key={action}
                    label={`${PLAN_CHIP_LABELS[action]} ${counts[action]}`}
                    labelRole="caption"
                    onPress={() => scrollToGroup(action)}
                    size="sm"
                    testID={`grading-plan-chip-${action}`}
                    tone="filled"
                  />
                ))}
              </View>
            ) : null}
          </View>
          {startWith ? (
            <SurfaceCard style={styles.startWith} testID="grading-plan-start-with" variant="muted">
              <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>Start with</Text>
              <Text style={[theme.typography.label, { color: theme.colors.gray900 }]} testID="grading-plan-start-with-line">
                {startWith}
              </Text>
              <Button
                disabled={reviewState === 'busy'}
                label={reviewState === 'busy' ? 'Adding…' : 'Review submission →'}
                labelStyleVariant="label"
                onPress={() => { void review(); }}
                shape="rounded"
                testID="grading-plan-review"
              />
              {reviewState === 'error' ? (
                <Text style={[theme.typography.caption, { color: theme.colors.dangerStrong }]} testID="grading-plan-review-error">
                  Couldn’t start the submission. Try again.
                </Text>
              ) : null}
            </SurfaceCard>
          ) : null}
          {GRADING_ACTIONS.map((action: GradingAction) => {
            const rows = plan.groups[action];
            if (rows.length === 0) {
              return null;
            }
            const collapsible = action === 'skip';
            const open = !collapsible || skipOpen;
            return (
              <View
                key={action}
                onLayout={(event) => { groupOffsets.current[action] = event.nativeEvent.layout.y; }}
                style={styles.group}
                testID={`grading-plan-group-${action}`}
              >
                <SectionHeader
                  countText={String(rows.length)}
                  expanded={collapsible ? skipOpen : undefined}
                  onPress={collapsible ? () => setSkipOpen((value) => !value) : undefined}
                  size="compact"
                  testID={`grading-plan-group-${action}-header`}
                  title={GRADING_GROUP_TITLES[action]}
                  uppercase
                />
                {open ? rows.map((row) => <PlanRow key={`${row.cardId}|${row.variant ?? ''}`} onPress={() => onOpenCard(row)} row={row} />) : null}
              </View>
            );
          })}
        </>
      ) : null}
    </GradingScreenChrome>
  );
}

const styles = StyleSheet.create({
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xxs,
  },
  group: {
    gap: spacing.xxxs,
  },
  headline: {
    gap: spacing.sm,
  },
  row: {
    alignItems: 'center',
    borderBottomWidth: borderWidths.ruleSnapped,
    flexDirection: 'row',
    gap: spacing.xs,
    paddingVertical: spacing.xxs,
  },
  rowCopy: {
    flex: 1,
    gap: spacing.xxxs,
  },
  rowRight: {
    alignItems: 'flex-end',
    gap: spacing.xxxs,
  },
  startWith: {
    gap: spacing.xxs,
  },
});
