import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import {
  GRADING_ACTIONS,
  spotlightDailyLimitKind,
  type CollectionGradingPlan,
  type CollectionGradingPlanJob,
  type CollectionGradingPlanLocked,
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
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { FilterChipRow, type FilterChipItem } from '@/components/filter-chip-row';
import { AssistantThinkingIndicator } from '@/features/assistant/components/assistant-thinking-indicator';
import { isCardsToCheckEnabled } from '@/features/grading/cards-to-check-flag';
import { GradingScreenChrome } from '@/features/grading/components/grading-screen-chrome';
import {
  GRADING_GROUP_TITLES,
  bestCardsToGrade,
  couldBeWorthIt,
  PLAN_CHIP_LABELS,
  planCounts,
  planGradeCount,
  keepMoneyTogether,
  planCheckedLine,
  planHeadline,
  COLLECTION_PLAN_LIMIT_COPY,
  signedUsd,
  usd,
} from '@/features/grading/grading-format';
import { useGradingPlanAvailability } from '@/features/grading/grading-plan-availability';
import {
  forgetGradingPlanJob,
  rememberGradingPlanJob,
  rememberedGradingPlanJob,
} from '@/features/grading/grading-plan-jobs';
import { DEFAULT_GRADING_PREFER, setPlanGradingPrefer } from '@/features/grading/grading-prefer-store';
import { useProGate } from '@/features/monetization/use-pro-entitlement';
import type { GradingPlanSource } from '@/features/grading/screens/grading-card-screen';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';

type GradingPlanScreenProps = {
  source: GradingPlanSource;
  /** Raw cards the Collection holds, for the progress line (capped at 1,000 server-side). */
  rawCardCount?: number | null;
  onClose: () => void;
  onOpenCard: (row: CollectionGradingPlanRow) => void;
};

type State =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'unavailable' }
  /** A background job: the partial plan grows as chunks finish. */
  /** `queuePosition` set = waiting for the server's one grading runner. */
  | { kind: 'running'; checked: number; total: number; plan: CollectionGradingPlan | null; queuePosition: number | null }
  /** Today's plan run is used up and there's no plan from earlier today to show. */
  | { kind: 'limit' }
  /** `limited`: a plan from earlier today, shown because today's run is used up. */
  | { kind: 'ready'; plan: CollectionGradingPlan; limited?: boolean };

const PLAN_CARD_CAP = 1000;
export const JOB_POLL_MS = 2000;
// Consecutive failed polls before the error card (one blip shouldn't end the wait).
const JOB_POLL_MAX_FAILURES = 3;

export function checkedLine(checked: number, total: number): string {
  return `Checked ${checked.toLocaleString('en-US')} of ${total.toLocaleString('en-US')} card${total === 1 ? '' : 's'}`;
}

/** While queued; the place in line only when someone besides the running plan is ahead. */
export function queuedLine(position: number | null): string {
  const ahead = position != null && position > 1 ? ` (${position.toLocaleString('en-US')} plans ahead of you)` : '';
  return `You're in line${ahead}. Your plan starts in a moment.`;
}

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

/** Grade, Sell raw and Not worth it get a chip (owner, 2026-12-04: a cheap-only collection showed two zeros). Hold stays off. */
const PLAN_CHIP_ACTIONS = GRADING_ACTIONS.filter((action) => action !== 'hold');

/**
 * The loading lines, in order; the last one stays. Leaving is safe: the server
 * finishes the plan and keeps it for the day, so coming back shows it at once.
 */
export function progressLines(rawCardCount: number | null | undefined): string[] {
  return [
    progressLine(rawCardCount),
    'Comparing graded prices to raw…',
    'Adding grading fees and shipping…',
    'Big collections can take a few minutes.',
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

export type RowHeadline = {
  /** The one big number: the gain for GRADE rows, the raw price for SELL RAW rows. */
  value: string;
  /** `maybe`: words instead of a number (too few sales at a 9). */
  kind: 'gain' | 'loss' | 'raw' | 'maybe';
  caption: string | null;
  /** The 10's upside, when it's a different number: "+$1,295 at a 10" / "a 10 makes +$42". */
  ten: { text: string; positive: boolean } | null;
};

/**
 * GRADE: "+$310" / "if it's a PSA 9" (the net at the break-even grade).
 * SELL RAW: "$48" / "grading loses $26" (the loss at a 9), plus the 10 only if it still pays.
 */
export function rowHeadline(row: CollectionGradingPlanRow): RowHeadline | null {
  if (couldBeWorthIt(row)) {
    return { value: 'Could be worth it', kind: 'maybe', caption: null, ten: null };
  }
  if (row.action === 'sell_raw') {
    if (row.rawPriceUsd == null) {
      return null;
    }
    const loss = row.netAt9Usd != null && row.netAt9Usd < 0 ? row.netAt9Usd : null;
    const ten = row.netAt10Usd;
    return {
      value: usd(row.rawPriceUsd),
      kind: 'raw',
      caption: loss != null ? `grading loses ${usd(-loss)}` : null,
      ten: ten != null && ten > 0 ? { text: `a 10 makes ${signedUsd(ten)}`, positive: true } : null,
    };
  }
  if (row.action === 'skip') {
    if (row.rawPriceUsd == null) {
      return null;
    }
    const ten = row.netAt10Usd;
    return {
      value: usd(row.rawPriceUsd),
      kind: 'raw',
      caption: ten != null ? `${row.grader ? `${row.grader} ` : ''}10 nets ${signedUsd(ten)}` : null,
      ten: null,
    };
  }
  const grade = row.breakEvenGrade === '9' || row.breakEvenGrade === '10'
    ? row.breakEvenGrade
    : row.netAt9Usd != null ? '9' : '10';
  const net = grade === '9' ? row.netAt9Usd : row.netAt10Usd;
  if (net == null) {
    return null;
  }
  return {
    value: signedUsd(net),
    kind: net >= 0 ? 'gain' : 'loss',
    caption: `if it's a ${row.grader ? `${row.grader} ` : ''}${grade}`,
    ten: grade !== '10' && row.netAt10Usd != null
      ? { text: `${signedUsd(row.netAt10Usd)} at a 10`, positive: row.netAt10Usd >= 0 }
      : null,
  };
}

/** Below this the total sells nothing ("about $2 profit"), so the row just counts cards. */
const UNLOCK_PROFIT_MIN_USD = 10;

/** Ekalight Pro: "9 more cards worth grading · about $1,240 profit" under the free GRADE rows. */
export function unlockRowLabel(locked: CollectionGradingPlanLocked): string {
  const cards = `${locked.count.toLocaleString('en-US')} more card${locked.count === 1 ? '' : 's'} worth grading`;
  return locked.expectedProfitUsd != null && locked.expectedProfitUsd >= UNLOCK_PROFIT_MIN_USD
    ? `${cards} · about ${usd(locked.expectedProfitUsd)} profit`
    : cards;
}

function UnlockRow({ locked, onPress }: { locked: CollectionGradingPlanLocked; onPress: () => void }) {
  const theme = useSpotlightTheme();
  return (
    <Pressable
      accessibilityHint="Opens Ekalight Pro"
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.unlock,
        { backgroundColor: theme.colors.purple50, opacity: pressed ? 0.7 : 1 },
      ]}
      testID="grading-plan-unlock"
    >
      <Text style={[theme.typography.label, styles.unlockText, { color: theme.colors.brandStrong }]}>
        {unlockRowLabel(locked)}
      </Text>
      <Text style={[theme.typography.captionMedium, { color: theme.colors.brandStrong }]}>Pro ›</Text>
    </Pressable>
  );
}

function PlanRow({ row, onPress }: { row: CollectionGradingPlanRow; onPress: () => void }) {
  const theme = useSpotlightTheme();
  const headline = rowHeadline(row);
  const headlineColor = headline?.kind === 'gain'
    ? theme.colors.green500
    : headline?.kind === 'loss' ? theme.colors.red500 : theme.colors.gray900;
  const captionColor = headline?.kind === 'raw' ? theme.colors.red500 : theme.colors.gray600;
  // SELL RAW rows already lead with the raw price.
  const rawLine = row.rawPriceUsd != null && headline?.kind !== 'raw' ? `Raw ${usd(row.rawPriceUsd)}` : null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: theme.colors.gray200, opacity: pressed ? 0.7 : 1 }]}
      testID={`grading-plan-row-${row.cardId}`}
    >
      <CardThumbnail size="lg" source={row.imageUrl ? { uri: row.imageUrl } : null} />
      <View style={styles.rowCopy}>
        <Text numberOfLines={2} style={[theme.typography.titleSmall, { color: theme.colors.gray900 }]}>{row.name}</Text>
        <Text numberOfLines={1} style={[theme.typography.caption, { color: theme.colors.gray600 }]}>
          {[row.setName, row.number ? `#${row.number.replace(/^#/, '')}` : null].filter(Boolean).join(' · ')}
        </Text>
        {rawLine ? (
          <Text
            style={[theme.typography.captionMedium, { color: theme.colors.gray700 }]}
            testID={`grading-plan-row-${row.cardId}-raw`}
          >
            {rawLine}
          </Text>
        ) : null}
      </View>
      {headline ? (
        <View style={styles.rowRight}>
          <Text
            numberOfLines={1}
            style={[headline.kind === 'maybe' ? theme.typography.captionMedium : theme.typography.titleLarge, { color: headlineColor }]}
            testID={`grading-plan-row-${row.cardId}-value`}
          >
            {headline.value}
          </Text>
          {headline.caption ? (
            <Text
              style={[theme.typography.overline, { color: captionColor }]}
              testID={`grading-plan-row-${row.cardId}-caption`}
            >
              {headline.caption}
            </Text>
          ) : null}
          {headline.ten ? (
            <Text
              style={[theme.typography.captionMedium, { color: headline.ten.positive ? theme.colors.green500 : theme.colors.red500 }]}
              testID={`grading-plan-row-${row.cardId}-ten`}
            >
              {headline.ten.text}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  );
}

export function GradingPlanScreen({ source, rawCardCount, onClose, onOpenCard }: GradingPlanScreenProps) {
  const theme = useSpotlightTheme();
  const { spotlightRepository, sessionOwnerKey } = useAppServices();
  const { markUnsupported } = useGradingPlanAvailability();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [filter, setFilter] = useState<GradingAction>('grade');
  const requestRef = useRef(0);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Every open starts on PSA; Best Value Grader is a per-visit choice.
  const [prefer, setPrefer] = useState<GradingPrefer>(DEFAULT_GRADING_PREFER);
  const { gateActive, isPro, limits: proLimits, noteWouldHit, openGate, paywallEnabled, requirePro, serverPro } = useProGate();
  useEffect(() => {
    setPlanGradingPrefer(prefer);
  }, [prefer]);

  // The server answered Best Value Grader as PSA (Pro gate): back to PSA + the paywall.
  const openGateRef = useRef(openGate);
  openGateRef.current = openGate;
  const planRef = useRef<CollectionGradingPlan | null>(null);
  /** `keepPlan`: leave the plan on screen up (same scroll and tab) until the new one replaces it. */
  const load = useCallback(({ keepPlan = false }: { keepPlan?: boolean } = {}) => {
    const kept = keepPlan ? planRef.current : null;
    const request = ++requestRef.current;
    const preferWasLocked = (locked: boolean | undefined) => {
      if (!locked || prefer !== 'best') {
        return false;
      }
      requestRef.current += 1;
      setPrefer('psa');
      openGateRef.current('best_value_grader');
      return true;
    };
    const live = () => request === requestRef.current;
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
    }
    const wait = (ms: number) => new Promise<void>((resolve) => {
      pollTimerRef.current = setTimeout(resolve, ms);
    });
    const showPlan = (plan: CollectionGradingPlan, limited = false) => {
      capturePostHogEvent(AnalyticsEvent.gradingPlanGenerated, {
        checked_count: plan.checkedCount,
        grade_count: planGradeCount(plan),
        prefer,
      });
      setState(limited ? { kind: 'ready', plan, limited } : { kind: 'ready', plan });
    };
    // Older backend without the job routes: the one-shot read; only its 404 hides the feature.
    const legacy = async () => {
      const plan = await spotlightRepository.getCollectionGradingPlan({ prefer });
      if (!live()) {
        return;
      }
      if (!plan) {
        markUnsupported();
        setState({ kind: 'unavailable' });
        return;
      }
      if (preferWasLocked(plan.preferLocked)) {
        return;
      }
      showPlan(plan);
    };
    const start = () => spotlightRepository.startCollectionGradingPlanJob({ prefer });

    const run = async () => {
      // Rejoin a job this screen started earlier; an expired one (null) starts again.
      const remembered = rememberedGradingPlanJob(sessionOwnerKey, prefer);
      let job = remembered ? await spotlightRepository.getCollectionGradingPlanJob(remembered).catch(() => null) : null;
      if (!live()) {
        return;
      }
      if (!job) {
        job = await start();
        if (!live()) {
          return;
        }
        if (!job) {
          await legacy();
          return;
        }
        if (preferWasLocked(job.preferLocked || job.plan?.preferLocked)) {
          return;
        }
      }
      let failures = 0;
      for (;;) {
        if (job.status === 'done') {
          forgetGradingPlanJob(sessionOwnerKey, prefer);
          if (job.plan) {
            showPlan(job.plan, job.dailyLimit != null);
          } else {
            setState({ kind: 'unavailable' });
          }
          return;
        }
        if (job.status === 'failed') {
          forgetGradingPlanJob(sessionOwnerKey, prefer);
          setState({ kind: 'error' });
          return;
        }
        rememberGradingPlanJob(sessionOwnerKey, prefer, job.jobId);
        setState({
          kind: 'running',
          checked: job.checked,
          total: job.total,
          plan: job.plan ?? kept,
          queuePosition: job.status === 'queued' ? (job.queuePosition ?? 1) : null,
        });
        await wait(JOB_POLL_MS);
        if (!live()) {
          return;
        }
        try {
          // null = the job is gone (server restart / expired): start again (it rejoins or restarts).
          const next: CollectionGradingPlanJob | null = (await spotlightRepository.getCollectionGradingPlanJob(job.jobId)) ?? (await start());
          if (!live()) {
            return;
          }
          if (!next) {
            await legacy();
            return;
          }
          job = next;
          failures = 0;
        } catch (error) {
          // The daily cap won't clear by retrying.
          if (spotlightDailyLimitKind(error)) {
            throw error;
          }
          failures += 1;
          if (failures >= JOB_POLL_MAX_FAILURES) {
            throw error;
          }
        }
      }
    };

    setState(kept ? { kind: 'running', checked: 0, total: 0, plan: kept, queuePosition: null } : { kind: 'loading' });
    run().catch((error: unknown) => {
      if (live()) {
        setState(spotlightDailyLimitKind(error) === 'collection_plan_daily_limit' ? { kind: 'limit' } : { kind: 'error' });
      }
    });
  }, [markUnsupported, prefer, sessionOwnerKey, spotlightRepository]);

  useEffect(() => {
    load();
  }, [load]);

  // Leaving stops polling; the server keeps running the job.
  useEffect(() => () => {
    requestRef.current += 1;
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
    }
  }, []);

  const sourceRef = useRef(source);
  useEffect(() => {
    capturePostHogEvent(AnalyticsEvent.gradingPlanOpened, { source: sourceRef.current });
  }, []);

  const plan = state.kind === 'ready' || state.kind === 'running' ? state.plan : null;
  planRef.current = plan;
  const best = useMemo(() => (plan && isPro && isCardsToCheckEnabled() ? bestCardsToGrade(plan) : null), [isPro, plan]);
  const chips = useMemo<FilterChipItem<GradingAction>[]>(() => {
    if (!plan) {
      return [];
    }
    const counts = planCounts(plan);
    return PLAN_CHIP_ACTIONS.map((action) => ({
      key: action,
      label: `${PLAN_CHIP_LABELS[action]} ${counts[action]}`,
      accessibilityLabel: `${GRADING_GROUP_TITLES[action]}, ${counts[action]} card${counts[action] === 1 ? '' : 's'}`,
    }));
  }, [plan]);
  // No GRADE rows: open on the first tab that has cards, once per finished plan.
  const autoFilterRef = useRef(false);
  useEffect(() => {
    if (!plan || state.kind !== 'ready' || autoFilterRef.current) {
      return;
    }
    autoFilterRef.current = true;
    if (plan.groups.grade.length > 0) {
      return;
    }
    const next = PLAN_CHIP_ACTIONS.find((action) => plan.groups[action].length > 0);
    if (next) {
      setFilter(next);
    }
  }, [plan, state.kind]);
  const rows = !plan ? [] : filter === 'grade' && best ? best.rows : plan.groups[filter];

  // Paywall off: a finished plan with more GRADE rows than the free tier shows
  // (once per open), and each tap on one of those rows.
  const freeGradeRows = proLimits?.gradingPlanFreeRows ?? null;
  const finishedGradeRows = state.kind === 'ready' ? state.plan.groups.grade.length : null;
  const planShownReportedRef = useRef(false);
  useEffect(() => {
    if (planShownReportedRef.current || freeGradeRows == null || finishedGradeRows == null || finishedGradeRows <= freeGradeRows) {
      return;
    }
    planShownReportedRef.current = true;
    noteWouldHit('grading_plan', { trigger: 'plan_shown', grade_rows: finishedGradeRows, hidden_rows: finishedGradeRows - freeGradeRows });
  }, [finishedGradeRows, freeGradeRows, noteWouldHit]);
  const openRow = useCallback((row: CollectionGradingPlanRow, index: number) => {
    if (filter === 'grade' && freeGradeRows != null && index >= freeGradeRows) {
      noteWouldHit('grading_plan', { trigger: 'row_opened', row_index: index });
    }
    onOpenCard(row);
  }, [filter, freeGradeRows, noteWouldHit, onOpenCard]);

  const changePrefer = useCallback((next: GradingPrefer) => {
    if (next === prefer) {
      return;
    }
    // Best Value Grader is Pro (inert while the paywall flag is off).
    if (next === 'best' && requirePro('best_value_grader')) {
      return;
    }
    capturePostHogEvent(AnalyticsEvent.gradingGraderPrefChanged, { prefer: next });
    setPrefer(next);
  }, [prefer, requirePro]);

  // Bought Pro on the paywall: rebuild without the free cut, once the server knows. The free
  // plan stays up meanwhile, so they come back to the page they left.
  const wasProRef = useRef(serverPro);
  useEffect(() => {
    if (serverPro && !wasProRef.current) {
      load({ keepPlan: true });
    }
    wasProRef.current = serverPro;
  }, [load, serverPro]);
  // No Pro UI unless the server's paywall flag is on.
  const locked = plan?.locked && !isPro && paywallEnabled ? plan.locked : null;

  return (
    <GradingScreenChrome onClose={onClose} testID="grading-plan-screen" title={gateActive || !isCardsToCheckEnabled() ? 'Plan my grading' : 'Best cards to grade'}>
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
      {state.kind === 'loading' || state.kind === 'running' ? (
        <View style={styles.progress}>
          <GradingProgress rawCardCount={state.kind === 'running' && state.total > 0 ? state.total : rawCardCount} />
          {state.kind === 'running' && state.queuePosition != null ? (
            <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID="grading-plan-queued">
              {queuedLine(state.queuePosition)}
            </Text>
          ) : state.kind === 'running' && state.total > 0 ? (
            <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID="grading-plan-checked">
              {checkedLine(state.checked, state.total)}
            </Text>
          ) : null}
        </View>
      ) : null}
      {state.kind === 'limit' ? (
        <StateCard
          message={COLLECTION_PLAN_LIMIT_COPY}
          testID="grading-plan-limit"
          title="That's all for today"
          variant="muted"
        />
      ) : null}
      {state.kind === 'error' ? (
        <StateCard
          actionLabel="Try again"
          actionTestID="grading-plan-retry"
          message="Check your connection and try again."
          onActionPress={() => load()}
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
            {state.kind === 'ready' && state.limited ? (
              <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID="grading-plan-limit-notice">
                {COLLECTION_PLAN_LIMIT_COPY}
              </Text>
            ) : null}
            {/* One run a day across modes: switching mode shows the day's plan from the other mode. */}
            {state.kind === 'ready' && state.limited && plan.prefer && plan.prefer !== prefer ? (
              <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID="grading-plan-limit-mode">
                {`Showing today's ${PREFER_ITEMS.find((item) => item.value === plan.prefer)?.label ?? 'earlier'} plan.`}
              </Text>
            ) : null}
            {best ? (
              <View>
                <Text style={[theme.typography.titleLarge, { color: theme.colors.gray900 }]} testID="grading-plan-headline">
                  {best.title}
                </Text>
                {best.total ? (
                  <Text style={[theme.typography.titleLarge, { color: theme.colors.gray900 }]} testID="grading-plan-best-total">
                    {keepMoneyTogether(best.total)}
                  </Text>
                ) : null}
                {best.note ? (
                  <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID="grading-plan-best-note">
                    {best.note}
                  </Text>
                ) : null}
              </View>
            ) : (
              <Text style={[theme.typography.titleMedium, { color: theme.colors.gray900 }]} testID="grading-plan-headline">
                {keepMoneyTogether(planHeadline(plan))}
              </Text>
            )}
            {planCheckedLine(plan) ? (
              <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID="grading-plan-checked-count">
                {planCheckedLine(plan)}
              </Text>
            ) : null}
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
              rows.map((row, index) => (
                <PlanRow key={`${row.cardId}|${row.variant ?? ''}`} onPress={() => openRow(row, index)} row={row} />
              ))
            ) : (
              <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID="grading-plan-group-empty">
                No cards in this group.
              </Text>
            )}
            {filter === 'grade' && locked ? (
              <UnlockRow locked={locked} onPress={() => openGate('grading_plan')} />
            ) : null}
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
  progress: {
    gap: spacing.xxxs,
  },
  row: {
    alignItems: 'center',
    borderBottomWidth: borderWidths.ruleSnapped,
    flexDirection: 'row',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
  rowCopy: {
    flex: 1,
    gap: spacing.xxs,
  },
  rowRight: {
    alignItems: 'flex-end',
    gap: spacing.xxxs,
  },
  unlock: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.md,
    flexDirection: 'row',
    gap: spacing.xs,
    marginTop: spacing.sm,
    padding: spacing.sm,
  },
  unlockText: {
    flex: 1,
  },
});
