import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  GRADING_ACTIONS,
  type CollectionGradingPlan,
  type CollectionGradingPlanRow,
  type GradingAction,
  type GradingPrefer,
} from '@spotlight/api-client';
import {
  CardThumbnail,
  SegmentedControl,
  StateCard,
  Text,
  borderWidths,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { FilterChipRow, type FilterChipItem } from '@/components/filter-chip-row';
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
  usd,
} from '@/features/grading/grading-format';
import { useGradingPlanAvailability } from '@/features/grading/grading-plan-availability';
import { useGradingPrefer } from '@/features/grading/grading-prefer-store';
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
};

type State =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'unavailable' }
  | { kind: 'ready'; plan: CollectionGradingPlan };

const PLAN_CARD_CAP = 150;

const PREFER_ITEMS: readonly { label: string; value: GradingPrefer }[] = [
  { label: 'PSA only', value: 'psa' },
  { label: 'Best Value Grader', value: 'best' },
];
const GRADER_COUNT = 5;

export function progressLine(rawCardCount: number | null | undefined): string {
  const count = rawCardCount != null && rawCardCount > 0 ? Math.min(rawCardCount, PLAN_CARD_CAP) : null;
  return count != null
    ? `Checking ${count} card${count === 1 ? '' : 's'} · ${GRADER_COUNT} graders…`
    : `Checking your cards · ${GRADER_COUNT} graders…`;
}

/**
 * The loading lines, in order; the last one stays. Leaving is safe: the server
 * finishes the plan and keeps it for the day, so coming back shows it at once.
 */
export function progressLines(rawCardCount: number | null | undefined): string[] {
  return [
    progressLine(rawCardCount),
    'Comparing graded prices to raw…',
    'Adding grading fees and shipping…',
    'Big collections can take up to a minute.',
    "You can leave this page. Your plan will be ready when you're back.",
  ];
}

const PROGRESS_STEP_MS = 3500;

function GradingProgress({ rawCardCount }: { rawCardCount: number | null | undefined }) {
  const lines = progressLines(rawCardCount);
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setStep((index) => Math.min(index + 1, lines.length - 1)), PROGRESS_STEP_MS);
    return () => clearInterval(timer);
  }, [lines.length]);
  return <AssistantThinkingIndicator label={lines[step]} testID="grading-plan-progress" />;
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
      <CardThumbnail size="md" source={row.imageUrl ? { uri: row.imageUrl } : null} />
      <View style={styles.rowCopy}>
        <Text numberOfLines={1} style={[theme.typography.titleXsmall, { color: theme.colors.gray900 }]}>{row.name}</Text>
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

export function GradingPlanScreen({ source, rawCardCount, onClose, onOpenCard }: GradingPlanScreenProps) {
  const theme = useSpotlightTheme();
  const { spotlightRepository } = useAppServices();
  const { markUnsupported } = useGradingPlanAvailability();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [filter, setFilter] = useState<GradingAction>('grade');
  const requestRef = useRef(0);
  const [prefer, setPrefer, preferLoaded] = useGradingPrefer();

  const load = useCallback(() => {
    // Wait for the stored switch so a saved "Best value" doesn't cost a PSA run first.
    if (!preferLoaded) {
      return;
    }
    const request = ++requestRef.current;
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
  const chips = useMemo<FilterChipItem<GradingAction>[]>(() => {
    if (!plan) {
      return [];
    }
    const counts = planCounts(plan);
    return GRADING_ACTIONS.map((action) => ({
      key: action,
      label: `${PLAN_CHIP_LABELS[action]} ${counts[action]}`,
      accessibilityLabel: `${GRADING_GROUP_TITLES[action]}, ${counts[action]} card${counts[action] === 1 ? '' : 's'}`,
    }));
  }, [plan]);
  const rows = plan ? plan.groups[filter] : [];

  const changePrefer = useCallback((next: GradingPrefer) => {
    if (next === prefer) {
      return;
    }
    capturePostHogEvent(AnalyticsEvent.gradingGraderPrefChanged, { prefer: next });
    setPrefer(next);
  }, [prefer, setPrefer]);

  return (
    <GradingScreenChrome onClose={onClose} testID="grading-plan-screen" title="Plan my grading">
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
        <GradingProgress rawCardCount={rawCardCount} />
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
            {/* Bleeds to the screen edges so the rail scrolls like the Collection's. */}
            <FilterChipRow
              activeKey={filter}
              inset={theme.layout.pageGutter}
              items={chips}
              onChange={setFilter}
              style={{ marginHorizontal: -theme.layout.pageGutter }}
              testID="grading-plan-chip"
            />
          </View>
          <View style={styles.group} testID={`grading-plan-group-${filter}`}>
            {rows.length > 0 ? (
              rows.map((row) => <PlanRow key={`${row.cardId}|${row.variant ?? ''}`} onPress={() => onOpenCard(row)} row={row} />)
            ) : (
              <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID="grading-plan-group-empty">
                No cards in this group.
              </Text>
            )}
          </View>
        </>
      ) : null}
    </GradingScreenChrome>
  );
}

const styles = StyleSheet.create({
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
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  rowCopy: {
    flex: 1,
    gap: spacing.xxxs,
  },
  rowRight: {
    alignItems: 'flex-end',
    gap: spacing.xxxs,
  },
});
