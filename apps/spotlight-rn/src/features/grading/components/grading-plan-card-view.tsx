import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { IconBulb, IconStarFilled } from '@tabler/icons-react-native';

import type { CardGradingPlan, CardGradingPlanOutcome, GradingAction } from '@spotlight/api-client';
import {
  Button,
  Checkbox,
  SectionHeader,
  Text,
  borderWidths,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { EkalightAiFlare } from '@/components/ekalight-ai-glyph';
import { alternativeHint, shortDate, signedUsd, usd } from '@/features/grading/grading-format';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

type GradingPlanCardViewProps = {
  plan: CardGradingPlan;
  onAskWhy: () => void;
  /** Analytics: opened from the collection plan, or a card surface. */
  analyticsSource?: 'card' | 'plan';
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
  const best = plan.graders.find((item) => item.best) ?? plan.graders.find((item) => item.grader === verdict.grader);
  // Readable in a glance: headline, one short line, then the three numbers that decide it.
  const stats = [
    verdict.breakEvenGrade ? `Needs ${verdict.breakEvenGrade}${verdict.breakEvenGrade === '10' ? '' : '+'}` : null,
    best && best.netAt9Usd != null && verdict.action !== 'sell_raw'
      ? `${signedUsd(best.netAt9Usd)} at a 9`
      : best && best.netAt10Usd != null ? `${signedUsd(best.netAt10Usd)} at a 10` : null,
    best?.waitText ?? null,
  ].filter((item): item is string => Boolean(item));
  const hint = plan.alternative ? alternativeHint(plan.alternative) : null;
  return (
    <View style={[styles.verdict, { backgroundColor: tone.surface }]} testID={`${testID}-verdict`}>
      <Text style={[theme.typography.titleMedium, { color: tone.text }]} testID={`${testID}-headline`}>
        {verdict.headline}
      </Text>
      {verdict.fallbackFromPsa && verdict.grader ? (
        <Text style={[theme.typography.caption, { color: theme.colors.gray700 }]} testID={`${testID}-fallback`}>
          {`No PSA prices for this card — showing ${verdict.grader}`}
        </Text>
      ) : null}
      {verdict.reason ? (
        <Text style={[theme.typography.body, { color: theme.colors.gray900 }]} testID={`${testID}-reason`}>
          {verdict.reason}
        </Text>
      ) : null}
      {stats.length > 0 ? (
        <View style={styles.stats} testID={`${testID}-stats`}>
          {stats.map((stat) => (
            <View key={stat} style={[styles.stat, { backgroundColor: theme.colors.gray0 }]}>
              <Text style={[theme.typography.captionMedium, { color: theme.colors.gray900 }]}>{stat}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {hint ? (
        <Pressable
          accessibilityHint="Opens Compare graders"
          accessibilityRole="button"
          onPress={onAlternativePress}
          style={styles.hint}
          testID={`${testID}-alternative`}
        >
          <IconBulb color={theme.colors.gray700} size={16} />
          <Text style={[theme.typography.captionMedium, styles.hintText, { color: theme.colors.gray900 }]}>{hint}</Text>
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

/**
 * Receipt lines for the verdict's grader at `grade` (default: mathOutcome's).
 * Null when that grade has no price; a line the payload lacks is left out.
 */
export function gradingMath(plan: CardGradingPlan, grade?: string): GradingMathResult | null {
  const outcome = grade ? plan.outcomes.find((item) => item.grade === grade) ?? null : mathOutcome(plan);
  if (!outcome) {
    return null;
  }
  const entry = plan.graders.find((item) => item.best)
    ?? plan.graders.find((item) => item.grader === plan.verdict.grader);
  const grader = entry?.grader ?? plan.verdict.grader;
  const lines: GradingMathLine[] = [
    { key: 'graded', label: `${grader ? `${grader} ` : ''}${outcome.grade} sells for`, value: usd(outcome.priceUsd) },
    { key: 'raw', label: 'Selling it raw instead', value: `−${usd(plan.rawPriceUsd)}` },
  ];
  if (entry) {
    lines.push({ key: 'fee', label: `Grading fee (${entry.tierLabel})`, value: `−${usd(entry.feeUsd)}` });
  }
  if (entry?.shippingUsd != null) {
    lines.push({ key: 'shipping', label: 'Shipping', value: `−${usd(entry.shippingUsd)}` });
  }
  return { grader, grade: outcome.grade, lines, netUsd: outcome.netUsd };
}

/** "At least a 9" when the verdict is to grade; otherwise just the grade it shows. */
export function mathTitle(plan: CardGradingPlan, grade: string): string {
  const article = grade === '8' ? 'an' : 'a';
  const atLeast = (plan.verdict.action === 'grade' || plan.verdict.action === 'hold') && grade !== '10';
  return atLeast ? `At least ${article} ${grade}` : `If it's ${article} ${grade}`;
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

/** Stacked receipts: the verdict's grade in full, then the 10 collapsed to its total. */
function GradingMath({ plan, testID }: { plan: CardGradingPlan; testID: string }) {
  const theme = useSpotlightTheme();
  const [tenOpen, setTenOpen] = useState(false);
  const math = gradingMath(plan);
  if (!math) {
    return null;
  }
  const ten = math.grade === '10' ? null : gradingMath(plan, '10');
  const titleStyle = [theme.typography.captionMedium, { color: theme.colors.gray700 }];
  return (
    <View style={styles.section} testID={`${testID}-math`}>
      <SectionHeader size="compact" title="How we got this" />
      <View style={[styles.receipt, { backgroundColor: theme.colors.gray50 }]}>
        <Text style={titleStyle} testID={`${testID}-math-title`}>{mathTitle(plan, math.grade)}</Text>
        <MathLines lines={math.lines} testID={`${testID}-math`} />
        <MathTotal netUsd={math.netUsd} testID={`${testID}-math-total`} />
      </View>
      {math.grade === '10' ? null : (
        <View style={[styles.receipt, { backgroundColor: theme.colors.gray50 }]} testID={`${testID}-math10`}>
          <Text style={titleStyle}>{"If it's a 10"}</Text>
          {ten ? (
            <>
              {tenOpen ? <MathLines lines={ten.lines} testID={`${testID}-math10`} /> : null}
              <MathTotal netUsd={ten.netUsd} testID={`${testID}-math10-total`} />
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: tenOpen }}
                onPress={() => setTenOpen((open) => !open)}
                testID={`${testID}-math10-toggle`}
              >
                <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>
                  {tenOpen ? 'Hide math' : 'Show math'}
                </Text>
              </Pressable>
            </>
          ) : (
            <Text style={[theme.typography.body, { color: theme.colors.gray600 }]} testID={`${testID}-math10-none`}>
              {`No ${math.grader ? `${math.grader} ` : ''}10 sales yet`}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

function OutcomeBars({ plan, testID }: { plan: CardGradingPlan; testID: string }) {
  const theme = useSpotlightTheme();
  const best = plan.graders.find((item) => item.best)?.grader ?? plan.verdict.grader;
  const max = Math.max(...plan.outcomes.map((item) => Math.abs(item.netUsd)), 1);
  return (
    <View style={styles.section} testID={`${testID}-outcomes`}>
      <SectionHeader size="compact" title="If it comes back…" />
      {plan.outcomes.map((outcome) => {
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
      <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>
        After the fee, shipping and the {usd(plan.rawPriceUsd)} raw value you give up.
      </Text>
    </View>
  );
}

function NetText({ value, label }: { value: number | null; label: string }) {
  const theme = useSpotlightTheme();
  if (value == null) {
    return <Text style={[theme.typography.caption, { color: theme.colors.gray500 }]}>{`${label} —`}</Text>;
  }
  return (
    <Text style={[theme.typography.caption, { color: value >= 0 ? theme.colors.green500 : theme.colors.red500 }]}>
      {`${label} ${signedUsd(value)}`}
    </Text>
  );
}

function CompareGraders({
  plan,
  open,
  onToggle,
  testID,
}: {
  plan: CardGradingPlan;
  open: boolean;
  onToggle: () => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  if (plan.graders.length === 0) {
    return null;
  }
  // Collapsed by default: the verdict already names the grader.
  return (
    <View style={styles.section} testID={`${testID}-graders`}>
      <SectionHeader
        expanded={open}
        onPress={onToggle}
        size="compact"
        testID={`${testID}-graders-toggle`}
        title="Compare graders"
      />
      {open ? plan.graders.map((item, index) => (
        <View
          key={`${item.grader}-${item.tier}`}
          style={[
            styles.graderRow,
            index > 0 ? { borderTopColor: theme.colors.gray200, borderTopWidth: borderWidths.ruleSnapped } : null,
          ]}
          testID={`${testID}-grader-${item.grader}`}
        >
          <View style={styles.graderCopy}>
            <View style={styles.graderTitle}>
              {item.best ? (
                <IconStarFilled color={theme.colors.starFavorited} size={14} testID={`${testID}-grader-${item.grader}-best`} />
              ) : null}
              <Text style={[theme.typography.label, { color: theme.colors.gray900 }]}>{`${item.grader} · ${item.tierLabel}`}</Text>
            </View>
            <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>
              {[usd(item.feeUsd), item.waitText].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <View style={styles.graderNets}>
            <NetText label="10:" value={item.netAt10Usd} />
            <NetText label="9:" value={item.netAt9Usd} />
          </View>
        </View>
      )) : null}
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
  testID = 'grading-plan-card',
}: GradingPlanCardViewProps) {
  const theme = useSpotlightTheme();
  const feesAsOf = shortDate(plan.feesAsOf);
  const hasMath = gradingMath(plan) != null;
  const [compareOpen, setCompareOpen] = useState(false);
  const openCompare = () => {
    if (!compareOpen) {
      capturePostHogEvent(AnalyticsEvent.gradingCompareOpened, { source: analyticsSource });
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
    }
    openCompare();
  };
  return (
    <View style={styles.root} testID={testID}>
      <Verdict onAlternativePress={onAlternativePress} plan={plan} showFactsToggle={!hasMath} testID={testID} />
      <GradingMath plan={plan} testID={testID} />
      {plan.outcomes.length > 0 ? <OutcomeBars plan={plan} testID={testID} /> : null}
      <CompareGraders onToggle={toggleCompare} open={compareOpen} plan={plan} testID={testID} />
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
      <Text style={[theme.typography.overline, { color: theme.colors.gray600 }]} testID={`${testID}-footnote`}>
        {`Estimates from recent sales, never a predicted grade${feesAsOf ? ` · fees as of ${feesAsOf}` : ''}`}
      </Text>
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
  stat: {
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xxxs,
  },
  stats: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xxs,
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
  graderNets: {
    alignItems: 'flex-end',
    gap: spacing.xxxs,
  },
  graderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    paddingVertical: spacing.xxs,
  },
  graderTitle: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxxs,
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
