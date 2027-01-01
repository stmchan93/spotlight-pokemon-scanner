import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { IconBulb, IconStarFilled } from '@tabler/icons-react-native';
import { NavArrowDown } from 'iconoir-react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';

import type {
  CardGradingPlan,
  CardGradingPlanGrader,
  CardGradingPlanOutcome,
  GradingAction,
  GradingCheckResult,
} from '@spotlight/api-client';
import {
  Button,
  Checkbox,
  PillButton,
  SectionHeader,
  Text,
  borderWidths,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { EkalightAiFlare } from '@/components/ekalight-ai-glyph';
// The app's one-pick option sheet (Events' Location / Date dropdowns), reused as is.
import { EventFilterSheet } from '@/features/events/components/event-filter-sheet';
import { isCardsToCheckEnabled } from '@/features/grading/cards-to-check-flag';
import { GradeSheetView } from '@/features/grading/components/grade-sheet-view';
import type { CheckVerdict } from '@/features/grading/grading-candidates-format';
import { alternativeHint, shortDate, signedUsd, usd } from '@/features/grading/grading-format';
import { useReduceMotion } from '@/features/scanner/use-reduce-motion';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

type GradingPlanCardViewProps = {
  plan: CardGradingPlan;
  onAskWhy: () => void;
  /** Analytics: opened from the collection plan, or a card surface. */
  analyticsSource?: 'card' | 'plan';
  /** Ekalight Pro: Compare graders is locked; opening it calls `onUnlockCompare`. */
  compareLocked?: boolean;
  onUnlockCompare?: () => void;
  /** Compare graders opened while unlocked (the caller logs Pro demand). */
  onCompareOpened?: () => void;
  /** "Cards to check" only: its own verdict wording. The card page and chat keep the server's. */
  verdictOverride?: CheckVerdict;
  /** "Cards to check" only: the saved answer, for the grade table's sentence. */
  checkResult?: GradingCheckResult | null;
  /** Leave Compare graders out altogether. */
  hideCompare?: boolean;
  /** Too few sales for an exact profit: no receipt and no bars. */
  hideProfit?: boolean;
  testID?: string;
};

function useActionTone(action: GradingAction) {
  const { colors } = useSpotlightTheme();
  switch (action) {
    case 'grade':
      return { surface: colors.green50, text: colors.green500 };
    case 'sell_raw':
      return { surface: colors.targetCloseSurface, text: colors.targetClose };
    case 'hold':
      return { surface: colors.gray100, text: colors.gray700 };
    default:
      return { surface: colors.red50, text: colors.red500 };
  }
}

const REVEAL_MS = 320;

/** The "Cards to check" verdict: slides in when it first shows, and again when the answer changes it. */
function RevealedVerdict({ verdict, testID }: { verdict: CheckVerdict; testID: string }) {
  const theme = useSpotlightTheme();
  const reduceMotion = useReduceMotion();
  const tones = {
    good: useActionTone('grade'),
    caution: useActionTone('sell_raw'),
    neutral: useActionTone('hold'),
  };
  const tone = tones[verdict.tone];
  return (
    <Animated.View
      entering={reduceMotion ? undefined : FadeInDown.duration(REVEAL_MS)}
      key={`${verdict.headline}|${verdict.reason ?? ''}`}
      style={[styles.verdict, { backgroundColor: tone.surface }]}
      testID={`${testID}-verdict`}
    >
      <Text
        accessibilityRole="header"
        style={[theme.typography.titleMedium, { color: tone.text }]}
        testID={`${testID}-headline`}
      >
        {verdict.headline}
      </Text>
      {verdict.reason ? (
        <Text style={[theme.typography.body, { color: theme.colors.gray900 }]} testID={`${testID}-reason`}>
          {verdict.reason}
        </Text>
      ) : null}
    </Animated.View>
  );
}

function Verdict({
  plan,
  showFactsToggle,
  onAlternativePress,
  testID,
}: {
  plan: CardGradingPlan;
  /** Off when the math panel already shows the working. */
  showFactsToggle: boolean;
  onAlternativePress: () => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  const tone = useActionTone(plan.verdict.action);
  const [showFacts, setShowFacts] = useState(false);
  const { verdict } = plan;
  const hint = plan.alternative ? alternativeHint(plan.alternative) : null;
  return (
    <View style={[styles.verdict, { backgroundColor: tone.surface }]} testID={`${testID}-verdict`}>
      <Text style={[theme.typography.titleMedium, { color: tone.text }]} testID={`${testID}-headline`}>
        {verdict.headline}
      </Text>
      {verdict.fallbackFromPsa && verdict.grader ? (
        <Text style={[theme.typography.caption, { color: theme.colors.gray700 }]} testID={`${testID}-fallback`}>
          {`Showing ${verdict.grader} calculation as there are no PSA prices for this card`}
        </Text>
      ) : null}
      {verdict.reason ? (
        <Text style={[theme.typography.body, { color: theme.colors.gray900 }]} testID={`${testID}-reason`}>
          {verdict.reason}
        </Text>
      ) : null}
      {hint ? (
        <Pressable
          accessibilityHint="Shows this grader's numbers in Compare graders"
          accessibilityRole="button"
          onPress={onAlternativePress}
          style={styles.hint}
          testID={`${testID}-alternative`}
        >
          <IconBulb color={theme.colors.gray700} size={16} />
          <Text style={[theme.typography.captionMedium, styles.hintText, { color: theme.colors.gray900 }]}>
            {`${hint} `}
            <Text style={[theme.typography.captionMedium, { color: theme.colors.brandStrong }]}>Compare ›</Text>
          </Text>
        </Pressable>
      ) : null}
      {showFactsToggle && verdict.facts.length > 0 ? (
        showFacts ? (
          <View style={styles.facts} testID={`${testID}-facts`}>
            {verdict.facts.map((fact) => (
              <Text key={fact} style={[theme.typography.caption, { color: theme.colors.gray700 }]}>{`· ${fact}`}</Text>
            ))}
          </View>
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setShowFacts(true)} testID={`${testID}-facts-toggle`}>
            <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>How we got this</Text>
          </Pressable>
        )
      ) : null}
    </View>
  );
}

/** The grade the math is shown at: where the verdict turns for GRADE, the 9 that loses for SELL RAW. */
export function mathOutcome(plan: CardGradingPlan): CardGradingPlanOutcome | null {
  const { outcomes, verdict } = plan;
  const at = (grade: string | null | undefined) => (grade ? outcomes.find((item) => item.grade === grade) : undefined);
  const pick = verdict.action === 'sell_raw'
    ? at('9')
    : verdict.action === 'skip' ? undefined : at(verdict.breakEvenGrade) ?? at('9');
  return pick ?? outcomes[0] ?? null;
}

export type GradingMathLine = { key: 'graded' | 'raw' | 'fee' | 'shipping'; label: string; value: string };

export type GradingMathResult = { grader: string | null; grade: string; lines: GradingMathLine[]; netUsd: number };

/** The ★ grader: the verdict's. */
export function recommendedGrader(plan: CardGradingPlan): CardGradingPlanGrader | null {
  return plan.graders.find((item) => item.best)
    ?? plan.graders.find((item) => item.grader === plan.verdict.grader)
    ?? null;
}

/**
 * Receipt lines at `grade` (default: mathOutcome's) for `grader` (default: ★).
 * The ★ grader's prices come from `outcomes`. Other graders only carry their
 * 9/10 nets, so their price is backed out of the server's own formula
 * (net + fee + shipping + raw) and left out when shipping is unknown.
 * Null when that grade has no number; a line the payload lacks is left out.
 */
export function gradingMath(plan: CardGradingPlan, grade?: string, grader?: string | null): GradingMathResult | null {
  const star = recommendedGrader(plan);
  const entry = grader && grader !== star?.grader
    ? plan.graders.find((item) => item.grader === grader) ?? null
    : star;
  const name = entry?.grader ?? plan.verdict.grader;
  let at: string;
  let netUsd: number;
  let priceUsd: number | null;
  if (!entry || entry === star) {
    const outcome = grade ? plan.outcomes.find((item) => item.grade === grade) ?? null : mathOutcome(plan);
    if (!outcome) {
      return null;
    }
    ({ grade: at, netUsd, priceUsd } = outcome);
  } else {
    at = grade ?? (mathOutcome(plan)?.grade === '10' ? '10' : '9');
    const net = at === '9' ? entry.netAt9Usd : at === '10' ? entry.netAt10Usd : null;
    if (net == null) {
      return null;
    }
    netUsd = net;
    priceUsd = entry.shippingUsd != null ? net + entry.feeUsd + entry.shippingUsd + plan.rawPriceUsd : null;
  }
  const lines: GradingMathLine[] = [];
  if (priceUsd != null) {
    lines.push({ key: 'graded', label: `${name ? `${name} ` : ''}${at} sells for`, value: usd(priceUsd) });
  }
  lines.push({ key: 'raw', label: 'Selling it raw instead', value: `−${usd(plan.rawPriceUsd)}` });
  if (entry) {
    lines.push({ key: 'fee', label: `Grading fee (${entry.tierLabel})`, value: `−${usd(entry.feeUsd)}` });
  }
  if (entry?.shippingUsd != null) {
    lines.push({ key: 'shipping', label: 'Shipping', value: `−${usd(entry.shippingUsd)}` });
  }
  return { grader: name, grade: at, lines, netUsd };
}

/**
 * The bars and the picker: 10 down while the net is >= 0, then the first loss, then stop.
 * Unpriced grades are skipped; an unprofitable 10 shows alone.
 */
export function barOutcomes(outcomes: readonly CardGradingPlanOutcome[]): CardGradingPlanOutcome[] {
  const shown: CardGradingPlanOutcome[] = [];
  for (const outcome of outcomes) {
    shown.push(outcome);
    if (outcome.netUsd < 0) {
      break;
    }
  }
  return shown;
}

/**
 * "At least a PSA 9" while the verdict is to grade; "If it's a PSA 9" for Sell raw and
 * the 10 (nothing beats it). The grade itself is the picker, so it's returned apart.
 * Grader names all start with a consonant sound ("a PSA"); bare grades need "an 8".
 */
export function mathTitleParts(plan: CardGradingPlan, grade: string, grader: string | null): { lead: string; grade: string } {
  const article = grader ? `a ${grader}` : grade === '8' ? 'an' : 'a';
  const atLeast = (plan.verdict.action === 'grade' || plan.verdict.action === 'hold') && grade !== '10';
  return { lead: `${atLeast ? 'At least' : "If it's"} ${article}`, grade };
}

export function mathTitle(plan: CardGradingPlan, grade: string, grader: string | null): string {
  const parts = mathTitleParts(plan, grade, grader);
  return `${parts.lead} ${parts.grade}`;
}

/** The grades the picker offers: the bars' grades for the star grader, only 10 and 9 for the others. */
export function mathGrades(plan: CardGradingPlan, grader: string | null): string[] {
  const star = recommendedGrader(plan);
  const entry = grader && grader !== star?.grader ? plan.graders.find((item) => item.grader === grader) : null;
  if (!entry) {
    return barOutcomes(plan.outcomes).map((item) => item.grade);
  }
  return [entry.netAt10Usd != null ? '10' : null, entry.netAt9Usd != null ? '9' : null]
    .filter((grade): grade is string => grade != null);
}

function MathTotal({ netUsd, testID }: { netUsd: number; testID: string }) {
  const theme = useSpotlightTheme();
  const positive = netUsd >= 0;
  return (
    <View style={styles.receiptRow} testID={testID}>
      <Text style={[theme.typography.label, styles.receiptLabel, { color: theme.colors.gray900 }]}>
        {positive ? 'You make' : 'You lose'}
      </Text>
      <Text style={[theme.typography.label, { color: positive ? theme.colors.green500 : theme.colors.red500 }]}>
        {signedUsd(netUsd)}
      </Text>
    </View>
  );
}

function MathLines({ lines, testID }: { lines: GradingMathLine[]; testID: string }) {
  const theme = useSpotlightTheme();
  return (
    <>
      {lines.map((line) => (
        <View key={line.key} style={styles.receiptRow} testID={`${testID}-${line.key}`}>
          <Text style={[theme.typography.body, styles.receiptLabel, { color: theme.colors.gray900 }]}>{line.label}</Text>
          <Text style={[theme.typography.body, { color: theme.colors.gray900 }]}>{line.value}</Text>
        </View>
      ))}
      <View style={[styles.receiptRule, { backgroundColor: theme.colors.gray200 }]} />
    </>
  );
}

/** One receipt; the grade in its title opens a sheet of the grades the bars show. */
function GradingMath({ plan, grader, testID }: { plan: CardGradingPlan; grader: string | null; testID: string }) {
  const theme = useSpotlightTheme();
  const [picked, setPicked] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const grades = mathGrades(plan, grader);
  const fallback = gradingMath(plan, undefined, grader)?.grade;
  // A pick the current grader can't show (a 9/10-only grader) falls back to its default.
  const grade = picked && grades.includes(picked)
    ? picked
    : fallback && grades.includes(fallback) ? fallback : grades[0];
  const math = grade ? gradingMath(plan, grade, grader) : null;
  if (!math) {
    return null;
  }
  const title = mathTitleParts(plan, math.grade, math.grader);
  const titleStyle = [theme.typography.label, { color: theme.colors.gray900 }];
  return (
    <View style={styles.section} testID={`${testID}-math`}>
      <SectionHeader size="compact" title="How we got this" />
      <View style={[styles.receipt, { backgroundColor: theme.colors.gray50 }]}>
        <View accessibilityLabel={mathTitle(plan, math.grade, math.grader)} style={styles.mathTitle} testID={`${testID}-math-title`}>
          <Text style={titleStyle}>{title.lead}</Text>
          {grades.length > 1 ? (
            <PillButton
              accessibilityLabel={`Grade ${math.grade}, choose another grade`}
              label={math.grade}
              labelRole="caption"
              onPress={() => setPickerOpen(true)}
              size="sm"
              testID={`${testID}-math-grade`}
              tone="filled"
              trailing={<NavArrowDown color={theme.colors.gray900} height={GRADE_ARROW_SIZE} strokeWidth={1.5} width={GRADE_ARROW_SIZE} />}
            />
          ) : (
            <Text style={titleStyle} testID={`${testID}-math-grade`}>{math.grade}</Text>
          )}
        </View>
        <MathLines lines={math.lines} testID={`${testID}-math`} />
        <MathTotal netUsd={math.netUsd} testID={`${testID}-math-total`} />
      </View>
      <EventFilterSheet
        onClose={() => setPickerOpen(false)}
        onSelect={(value) => {
          setPicked(value);
          setPickerOpen(false);
        }}
        options={grades.map((item) => ({ value: item, label: `${math.grader ? `${math.grader} ` : ''}${item}` }))}
        selected={math.grade}
        testID={`${testID}-math-grade-sheet`}
        title="Grade"
        visible={pickerOpen}
      />
    </View>
  );
}

const GRADE_ARROW_SIZE = 14;

function OutcomeBars({ plan, testID }: { plan: CardGradingPlan; testID: string }) {
  const theme = useSpotlightTheme();
  const best = plan.graders.find((item) => item.best)?.grader ?? plan.verdict.grader;
  const outcomes = barOutcomes(plan.outcomes);
  const max = Math.max(...outcomes.map((item) => Math.abs(item.netUsd)), 1);
  return (
    <View style={styles.section} testID={`${testID}-outcomes`}>
      <SectionHeader size="compact" title="If it comes back…" />
      {outcomes.map((outcome) => {
        const positive = outcome.netUsd >= 0;
        const color = positive ? theme.colors.green500 : theme.colors.red500;
        return (
          <View
            accessibilityLabel={`${best ?? ''} ${outcome.grade}: ${signedUsd(outcome.netUsd)} after fees`}
            accessible
            key={outcome.grade}
            style={styles.barRow}
            testID={`${testID}-outcome-${outcome.grade}`}
          >
            <Text style={[theme.typography.label, styles.barLabel, { color: theme.colors.gray900 }]}>
              {best ? `${best} ${outcome.grade}` : outcome.grade}
            </Text>
            <View style={[styles.barTrack, { backgroundColor: theme.colors.gray100 }]}>
              <View
                style={[styles.barFill, { backgroundColor: color, width: `${Math.max((Math.abs(outcome.netUsd) / max) * 100, 2)}%` }]}
              />
            </View>
            <Text style={[theme.typography.label, styles.barValue, { color }]} testID={`${testID}-outcome-${outcome.grade}-net`}>
              {signedUsd(outcome.netUsd)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/** Hoped grade for a grader's value comparison: 9 when priced, else 10 (server rule). */
function hopedNet(item: CardGradingPlanGrader): { grade: '9' | '10'; net: number } | null {
  if (item.netAt9Usd != null) {
    return { grade: '9', net: item.netAt9Usd };
  }
  return item.netAt10Usd != null ? { grade: '10', net: item.netAt10Usd } : null;
}

/**
 * The ★ line: why this grader, in the server's own terms (backend grading_plan.evaluate_card):
 * PSA mode stars PSA by default (no line shown); best mode (and PSA mode without PSA prices) stars
 * the most profit at the hoped grade, unless a grader within 10% sells more often.
 */
export function bestGraderReason(plan: CardGradingPlan): string | null {
  const star = recommendedGrader(plan);
  if (!star) {
    return null;
  }
  const valueMode = plan.prefer === 'best' || plan.verdict.fallbackFromPsa === true || star.grader !== 'PSA';
  if (!valueMode) {
    // PSA mode: no ★ explanation (owner, 2026-11-29).
    return null;
  }
  const mine = hopedNet(star);
  if (!mine) {
    return null;
  }
  const others = plan.graders
    .filter((item) => item !== star)
    .map((item) => ({ item, net: mine.grade === '9' ? item.netAt9Usd : item.netAt10Usd }));
  const beaten = others.filter((other) => other.net != null && other.net > mine.net);
  const prefix = `Best for this card${plan.verdict.fallbackFromPsa ? ' (no PSA prices)' : ''}: `;
  if (beaten.length === 0) {
    return `${prefix}${star.grader} makes the most at a ${mine.grade} after fees.`;
  }
  const sales = star.sales90d;
  if (sales != null && beaten.every((other) => other.item.sales90d != null && other.item.sales90d < sales)) {
    return `${prefix}${star.grader} is within 10% of the top profit at a ${mine.grade} and sells more often`
      + ` (${sales} graded sales in 90 days).`;
  }
  return null;
}

/** "Priority" adds information; "Standard" doesn't. */
function graderName(item: CardGradingPlanGrader): string {
  return /^standard$/i.test(item.tierLabel) ? item.grader : `${item.grader} ${item.tierLabel}`;
}

function NetCell({ value, testID }: { value: number | null; testID: string }) {
  const theme = useSpotlightTheme();
  const color = value == null ? theme.colors.gray500 : value >= 0 ? theme.colors.green500 : theme.colors.red500;
  return (
    <Text style={[theme.typography.label, styles.netCell, { color }]} testID={testID}>
      {value == null ? '—' : signedUsd(value)}
    </Text>
  );
}

function CompareGraders({
  plan,
  selected,
  onSelect,
  open,
  onToggle,
  locked = false,
  testID,
}: {
  plan: CardGradingPlan;
  selected: string | null;
  /** Missing = the rows are only read (the grade table above is PSA's). */
  onSelect?: (grader: string) => void;
  open: boolean;
  onToggle: () => void;
  locked?: boolean;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  if (locked) {
    // Pro: the row stays visible as the way in; the server sent one grader only.
    return (
      <View style={styles.section} testID={`${testID}-graders`}>
        <SectionHeader
          expanded={false}
          onPress={onToggle}
          size="compact"
          testID={`${testID}-graders-toggle`}
          title="Compare graders · Pro"
        />
        <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]} testID={`${testID}-graders-locked`}>
          {"See every grader's numbers side by side, and the Best Value Grader, with Ekalight Pro."}
        </Text>
      </View>
    );
  }
  if (plan.graders.length === 0) {
    return null;
  }
  const reason = bestGraderReason(plan);
  const headerStyle = [theme.typography.overline, styles.netCell, { color: theme.colors.gray600 }];
  return (
    <View style={styles.section} testID={`${testID}-graders`}>
      {/* Collapsed by default; the header keeps the picked grader in view. */}
      <SectionHeader
        expanded={open}
        onPress={onToggle}
        size="compact"
        testID={`${testID}-graders-toggle`}
        title="Compare graders"
      />
      {open ? (
        <>
          <View style={styles.graderRow} testID={`${testID}-graders-header`}>
            <View style={styles.graderCopy} />
            <Text style={headerStyle}>{"If it's a 9"}</Text>
            <Text style={headerStyle}>{"If it's a 10"}</Text>
          </View>
          {plan.graders.map((item) => {
            const isSelected = item.grader === selected;
            return (
              <Pressable
                accessibilityHint={onSelect ? "Shows this grader's math above" : undefined}
                accessibilityRole={onSelect ? 'button' : 'text'}
                accessibilityState={onSelect ? { selected: isSelected } : undefined}
                disabled={!onSelect}
                key={`${item.grader}-${item.tier}`}
                onPress={() => onSelect?.(item.grader)}
                style={[styles.graderRow, styles.graderRowTappable, onSelect && isSelected ? { backgroundColor: theme.colors.gray50 } : null]}
                testID={`${testID}-grader-${item.grader}`}
              >
                <View style={styles.graderCopy}>
                  <View style={styles.graderTitle}>
                    {item.best ? (
                      <IconStarFilled color={theme.colors.starFavorited} size={14} testID={`${testID}-grader-${item.grader}-best`} />
                    ) : null}
                    <Text style={[theme.typography.label, { color: theme.colors.gray900 }]}>{graderName(item)}</Text>
                  </View>
                  <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>
                    {[usd(item.feeUsd), item.waitText?.replace(/^~/, '')].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                <NetCell testID={`${testID}-grader-${item.grader}-9`} value={item.netAt9Usd} />
                <NetCell testID={`${testID}-grader-${item.grader}-10`} value={item.netAt10Usd} />
              </Pressable>
            );
          })}
          {reason ? (
            <View style={styles.graderTitle} testID={`${testID}-graders-best`}>
              <IconStarFilled color={theme.colors.starFavorited} size={14} />
              <Text style={[theme.typography.caption, styles.hintText, { color: theme.colors.gray700 }]}>
                {reason}
              </Text>
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function Market({ plan, testID }: { plan: CardGradingPlan; testID: string }) {
  const theme = useSpotlightTheme();
  const { market } = plan;
  if (!market) {
    return null;
  }
  const lines = [
    market.trend90dPct != null
      ? `Graded price ${market.trend90dPct >= 0 ? 'up' : 'down'} ${Math.abs(Math.round(market.trend90dPct))}% over 3 months`
      : null,
    market.salesByGrade90d.length > 0
      ? `Sales in 90 days: ${market.salesByGrade90d
        .map((entry) => `${market.grader ? `${market.grader} ` : ''}${entry.grade} × ${entry.count}`)
        .join(', ')}`
      : null,
    market.gapRatio10 != null ? `A 10 sells for ${market.gapRatio10.toFixed(1)}× the raw price` : null,
  ].filter((line): line is string => line != null);
  return (
    <View style={styles.section} testID={`${testID}-market`}>
      <SectionHeader size="compact" title="Market" />
      {lines.map((line) => (
        <Text key={line} style={[theme.typography.body, { color: theme.colors.gray900 }]}>
          {line}
        </Text>
      ))}
    </View>
  );
}

function Checklist({ items, testID }: { items: string[]; testID: string }) {
  const theme = useSpotlightTheme();
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set());
  if (items.length === 0) {
    return null;
  }
  return (
    <View style={styles.section} testID={`${testID}-checklist`}>
      <SectionHeader size="compact" title="Check before sending" />
      {items.map((item, index) => {
        const isChecked = checked.has(index);
        return (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: isChecked }}
            key={item}
            onPress={() => setChecked((current) => {
              const next = new Set(current);
              if (next.has(index)) {
                next.delete(index);
              } else {
                next.add(index);
              }
              return next;
            })}
            style={styles.checkRow}
            testID={`${testID}-check-${index}`}
          >
            <Checkbox checked={isChecked} testID={`${testID}-check-${index}-box`} />
            <Text style={[theme.typography.body, styles.checkText, { color: theme.colors.gray900 }]}>{item}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** "Should I grade this?": verdict, outcomes, graders, market, checklist, actions. */
export function GradingPlanCardView({
  plan,
  onAskWhy,
  analyticsSource = 'card',
  compareLocked = false,
  onUnlockCompare,
  onCompareOpened,
  verdictOverride,
  checkResult = null,
  hideCompare = false,
  hideProfit = false,
  testID = 'grading-plan-card',
}: GradingPlanCardViewProps) {
  const theme = useSpotlightTheme();
  const feesAsOf = shortDate(plan.feesAsOf);
  const hasMath = gradingMath(plan) != null;
  const star = recommendedGrader(plan)?.grader ?? null;
  const [selected, setSelected] = useState<string | null>(star);
  const [compareOpen, setCompareOpen] = useState(false);
  const openCompare = () => {
    if (compareLocked) {
      onUnlockCompare?.();
      return;
    }
    if (!compareOpen) {
      capturePostHogEvent(AnalyticsEvent.gradingCompareOpened, { source: analyticsSource });
      onCompareOpened?.();
    }
    setCompareOpen(true);
  };
  const toggleCompare = () => {
    if (compareOpen) {
      setCompareOpen(false);
    } else {
      openCompare();
    }
  };
  const onAlternativePress = () => {
    if (plan.alternative) {
      capturePostHogEvent(AnalyticsEvent.gradingAlternativeTapped, {
        grader: plan.alternative.grader,
        kind: plan.alternative.kind,
      });
      setSelected(plan.alternative.grader);
      openCompare();
    }
  };
  const footnote = (
    <Text style={[theme.typography.overline, { color: theme.colors.gray600 }]} testID={`${testID}-footnote`}>
      {`Estimates from recent sales, never a predicted grade${feesAsOf ? ` · fees as of ${feesAsOf}` : ''}`}
    </Text>
  );
  // The owner's table (2026-12-31): one sentence, every PSA grade, fees you can change.
  if (plan.sheet && isCardsToCheckEnabled()) {
    return (
      <View style={styles.root} testID={testID}>
        <GradeSheetView answer={checkResult} rawPriceUsd={plan.rawPriceUsd} sheet={plan.sheet} testID={testID} />
        {hideCompare ? null : (
          <CompareGraders
            locked={compareLocked}
            onToggle={toggleCompare}
            open={compareOpen && !compareLocked}
            plan={plan}
            selected={null}
            testID={testID}
          />
        )}
        {footnote}
      </View>
    );
  }
  return (
    <View style={styles.root} testID={testID}>
      {verdictOverride ? (
        <RevealedVerdict testID={testID} verdict={verdictOverride} />
      ) : (
        <Verdict onAlternativePress={onAlternativePress} plan={plan} showFactsToggle={!hasMath} testID={testID} />
      )}
      {hideProfit ? null : <GradingMath grader={selected} plan={plan} testID={testID} />}
      {plan.outcomes.length > 0 && !hideProfit ? <OutcomeBars plan={plan} testID={testID} /> : null}
      {hideCompare ? null : (
        <CompareGraders
          onSelect={setSelected}
          locked={compareLocked}
          onToggle={toggleCompare}
          open={compareOpen && !compareLocked}
          plan={plan}
          selected={selected}
          testID={testID}
        />
      )}
      <Market plan={plan} testID={testID} />
      <Checklist items={plan.checklist} testID={testID} />
      <Button
        label="Ask why?"
        labelStyleVariant="label"
        leadingAccessory={<EkalightAiFlare size={18} />}
        onPress={onAskWhy}
        shape="rounded"
        testID={`${testID}-ask`}
        variant="outline"
      />
      {footnote}
    </View>
  );
}

const styles = StyleSheet.create({
  barFill: {
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    height: '100%',
  },
  barLabel: {
    width: spacing.xxxl + spacing.lg,
  },
  barRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  barTrack: {
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    flex: 1,
    height: spacing.xs,
    overflow: 'hidden',
  },
  barValue: {
    minWidth: spacing.xxxl + spacing.xxl,
    textAlign: 'right',
  },
  checkRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    paddingVertical: spacing.xxxs,
  },
  checkText: {
    flex: 1,
  },
  facts: {
    gap: spacing.xxxs,
  },
  hint: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  hintText: {
    flex: 1,
  },
  graderCopy: {
    flex: 1,
    gap: spacing.xxxs,
  },
  graderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
    paddingHorizontal: spacing.xxs,
  },
  graderRowTappable: {
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    paddingVertical: spacing.xxs,
  },
  graderTitle: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxxs,
  },
  netCell: {
    textAlign: 'right',
    width: spacing.xxxl * 2,
  },
  mathTitle: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xxs,
  },
  receipt: {
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    gap: spacing.xxs,
    padding: spacing.sm,
  },
  receiptLabel: {
    flex: 1,
  },
  receiptRow: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  receiptRule: {
    height: borderWidths.ruleSnapped,
  },
  root: {
    gap: spacing.lg,
  },
  section: {
    gap: spacing.xxs,
  },
  verdict: {
    borderCurve: 'continuous',
    borderRadius: radii.lg,
    gap: spacing.xxs,
    padding: spacing.sm,
  },
});
