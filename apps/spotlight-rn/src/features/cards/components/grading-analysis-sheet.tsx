import { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';

import type {
  CardGame,
  CardGradingAnalysis,
  CardGradingPlan,
  CardGradingOutcome,
  CardGradingVerdict,
} from '@spotlight/api-client';
import {
  Button,
  SheetHeader,
  SheetSurface,
  Text,
  borderWidths,
  radii,
  layout,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { EkalightAiFlare } from '@/components/ekalight-ai-glyph';
import { AssistantThinkingIndicator } from '@/features/assistant/components/assistant-thinking-indicator';
import { assistantHref } from '@/features/assistant/assistant-route';
import { GradingPlanCardView } from '@/features/grading/components/grading-plan-card-view';
import { gradingCheckLimitMessage } from '@/features/grading/grading-format';
import { useGradingCardActions } from '@/features/grading/use-grading-card-actions';
import { PAYWALL_AFTER_SHEET_MS } from '@/features/monetization/pro-gates';
import { useProGate } from '@/features/monetization/use-pro-entitlement';
import { useReduceMotion } from '@/features/scanner/use-reduce-motion';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';

export const GRADING_VERDICT_HEADLINES: Record<CardGradingVerdict, string> = {
  worth_it: 'Worth grading',
  only_at_10: 'Only worth it at a PSA 10',
  not_worth_it: 'Not worth grading',
};

// Session cache per card + printing; null = the server had too few sales.
const analysisCache = new Map<string, CardGradingAnalysis | null>();
// "Should I grade this?" plans; null = the server has no plan route or no plan.
const planCache = new Map<string, CardGradingPlan | null>();

function cacheKey(cardId: string, variant: string | null) {
  return `${cardId}|${variant ?? ''}`;
}

export function clearGradingAnalysisCache() {
  analysisCache.clear();
  planCache.clear();
}

// Estimates: whole dollars from $10 up, cents below.
function usd(value: number) {
  const digits = Math.abs(value) >= 10 ? 0 : 2;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

function signedUsd(value: number) {
  return `${value >= 0 ? '+' : '−'}${usd(Math.abs(value))}`;
}

/**
 * The hero: the best grade's gain over selling raw, then the catch — what the
 * next grade down does — and the all-in cost. Null when there are no outcomes.
 */
export function heroFor(analysis: CardGradingAnalysis) {
  const best = analysis.outcomes.reduce<CardGradingOutcome | null>(
    (top, outcome) => (top == null || outcome.gainVsRawUsd > top.gainVsRawUsd ? outcome : top),
    null,
  );
  if (!best) {
    return null;
  }
  const caption = best.gainVsRawUsd > 0 ? `if it grades PSA ${best.grade}` : `even at a PSA ${best.grade}`;
  const next = analysis.outcomes.find((outcome) => Number(outcome.grade) === Number(best.grade) - 1);
  const nextPart = next
    ? next.gainVsRawUsd < 0
      ? `A ${next.grade} loses ${usd(Math.abs(next.gainVsRawUsd))}`
      : `A ${next.grade} still makes ${usd(next.gainVsRawUsd)}`
    : null;
  const catchLine = [nextPart, `~${usd(analysis.totalCostUsd)} to grade`].filter(Boolean).join(' · ');
  return { best, caption, catchLine };
}

/**
 * Whether the card has PSA prices to talk about: a PSA 9 or PSA 10 with a real
 * price in today's analysis. Gates the sheet's "Ask Ekalight" (the chat's PSA
 * tier question has nothing to work from otherwise). One place to widen when
 * the server adds another source (e.g. an eBay listings estimate).
 */
export function hasPsaGradingPrices(analysis: CardGradingAnalysis | null | undefined): boolean {
  return (analysis?.outcomes ?? []).some(
    (outcome) => (Number(outcome.grade) === 9 || Number(outcome.grade) === 10) && outcome.priceUsd > 0,
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function shortDate(iso: string | null): string | null {
  const match = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  if (!match) {
    return iso;
  }
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${Number(match[3])}, ${match[1]}` : iso;
}

// Same cutoff as the server's grading_analysis.BULK_RAW_MAX_USD (owner, 2026-12-18).
const BULK_RAW_MAX_USD = 5;
// "Probably": our PSA sales are incomplete, so a missing price is not proof of no market.
const BULK_NOT_WORTH_GRADING =
  'Probably not worth grading. This card sells for under $5 raw, and grading costs far more than that. '
  + 'We don’t have PSA sales for it, so check eBay sold prices before sending it in.';

type SheetState =
  | { kind: 'loading' }
  | { kind: 'error' }
  /** Today's grading checks + questions are used up (daily cap, not the paywall). */
  | { kind: 'limit'; message: string }
  | { kind: 'empty' }
  | { kind: 'result'; analysis: CardGradingAnalysis }
  | { kind: 'plan'; plan: CardGradingPlan };

type GradingAnalysisSheetProps = {
  visible: boolean;
  onClose: () => void;
  cardId: string;
  /** The selected printing label, sent as `variant`. */
  variant: string | null;
  game: CardGame | null | undefined;
  cardName: string;
  setName: string;
  cardNumber: string;
  /** The raw Near Mint USD price on the card page; decides the copy when there are no PSA sales. */
  rawPriceUsd?: number | null;
  testID?: string;
  /** The calculating beat + count-up. Off under Reduce Motion (and in tests). */
  animated?: boolean;
};

// The "calculating" beat before the reveal (owner, 2026-11-25): real work is
// usually instant (cached), so the steps run for at least this long.
const CALCULATING_STEPS = [
  'Pulling PSA 10 sales…',
  'Checking the raw price…',
  'Adding PSA fees and shipping…',
  'Running the numbers…',
];
const STEP_MS = 550;
export const GRADING_REVEAL_MS = CALCULATING_STEPS.length * STEP_MS;
const COUNT_UP_MS = 900;

function CalculatingSteps({ testID }: { testID: string }) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setStep((index) => Math.min(index + 1, CALCULATING_STEPS.length - 1)), STEP_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <View style={styles.calculating} testID={testID}>
      <EkalightAiFlare size={36} />
      <AssistantThinkingIndicator label={CALCULATING_STEPS[step]} style={styles.calculatingStep} testID={`${testID}-step`} />
    </View>
  );
}

/** Counts 0 → `target` with an ease-out; `target` straight away when not animated. */
function useCountUp(target: number, animated: boolean) {
  const [value, setValue] = useState(animated ? 0 : target);
  useEffect(() => {
    if (!animated) {
      setValue(target);
      return undefined;
    }
    const start = Date.now();
    const timer = setInterval(() => {
      const progress = Math.min((Date.now() - start) / COUNT_UP_MS, 1);
      setValue(target * (1 - (1 - progress) ** 3));
      if (progress >= 1) {
        clearInterval(timer);
      }
    }, 16);
    return () => clearInterval(timer);
  }, [animated, target]);
  return value;
}

function ReceiptRow({ label, value, strong, testID }: { label: string; value: string; strong?: boolean; testID: string }) {
  const theme = useSpotlightTheme();
  const role = strong ? theme.typography.label : theme.typography.body;
  return (
    <View style={styles.receiptRow} testID={testID}>
      <Text style={[role, styles.receiptLabel, { color: theme.colors.gray900 }]}>{label}</Text>
      <Text style={[role, { color: theme.colors.gray900 }]}>{value}</Text>
    </View>
  );
}

function HeroNumber({ value, animated, testID }: { value: number; animated: boolean; testID: string }) {
  const theme = useSpotlightTheme();
  const shown = useCountUp(Math.round(value), animated);
  return (
    <Text
      adjustsFontSizeToFit
      numberOfLines={1}
      style={[theme.typography.heroNumber, { color: value > 0 ? theme.colors.green500 : theme.colors.red500 }]}
      testID={testID}
    >
      {signedUsd(Math.abs(value) >= 10 ? Math.round(shown) : value)}
    </Text>
  );
}

/** "✦ Worth grading?": is grading this card with PSA worth it? One big number, details on tap. */
export function GradingAnalysisSheet({
  visible,
  onClose,
  cardId,
  variant,
  game,
  cardName,
  setName,
  cardNumber,
  rawPriceUsd = null,
  testID = 'grading-analysis-sheet',
  animated = true,
}: GradingAnalysisSheetProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { spotlightRepository } = useAppServices();
  const [state, setState] = useState<SheetState>({ kind: 'loading' });
  const [showDetails, setShowDetails] = useState(false);
  const reduceMotion = useReduceMotion();
  const theatrics = animated && !reduceMotion;
  // The reveal waits for the data AND the calculating beat.
  const [beatDone, setBeatDone] = useState(!theatrics);
  useEffect(() => {
    if (!visible || !theatrics) {
      setBeatDone(true);
      return undefined;
    }
    setBeatDone(false);
    const timer = setTimeout(() => setBeatDone(true), GRADING_REVEAL_MS);
    return () => clearTimeout(timer);
  }, [theatrics, visible]);
  const requestRef = useRef(0);
  const openedAtRef = useRef(0);

  const { gateActive, isPro, noteWouldHit, openGate, paywallEnabled, serverPro } = useProGate();
  const load = useCallback((force: boolean) => {
    const key = cacheKey(cardId, variant);
    // Fetched while free (PSA only): Pro gets every grader.
    if (serverPro && planCache.get(key)?.gradersLocked) {
      planCache.delete(key);
    }
    const request = ++requestRef.current;
    // The grading plan wins when the server has one; otherwise today's PSA analysis.
    if (!force && planCache.get(key)) {
      setState({ kind: 'plan', plan: planCache.get(key) as CardGradingPlan });
      return;
    }
    if (!force && planCache.has(key) && analysisCache.has(key)) {
      const cached = analysisCache.get(key) ?? null;
      setState(cached ? { kind: 'result', analysis: cached } : { kind: 'empty' });
      return;
    }
    setState({ kind: 'loading' });
    // Wrapped: a partial repository (tests, older builds) may lack the method.
    Promise.resolve()
      .then(() => spotlightRepository.getCardGradingPlan({ cardId, variant }))
      .then((plan) => {
        planCache.set(key, plan);
        return plan;
      })
      // A failing plan route degrades to the analysis (not cached: retried next open);
      // the daily cap does not (the analysis would hit it too).
      .catch((error: unknown) => {
        if (gradingCheckLimitMessage(error)) {
          throw error;
        }
        return null;
      })
      .then(async (plan) => {
        if (plan) {
          if (request === requestRef.current) {
            setState({ kind: 'plan', plan });
          }
          return;
        }
        const analysis = await spotlightRepository.getCardGradingAnalysis({ cardId, variant, grader: 'PSA' });
        analysisCache.set(key, analysis);
        if (request === requestRef.current) {
          setState(analysis ? { kind: 'result', analysis } : { kind: 'empty' });
        }
      })
      .catch((error: unknown) => {
        if (request === requestRef.current) {
          const limit = gradingCheckLimitMessage(error);
          setState(limit ? { kind: 'limit', message: limit } : { kind: 'error' });
        }
      });
  }, [cardId, serverPro, spotlightRepository, variant]);

  const openedPropsRef = useRef({ cardId, game });
  openedPropsRef.current = { cardId, game };
  useEffect(() => {
    if (visible) {
      const opened = openedPropsRef.current;
      capturePostHogEvent(AnalyticsEvent.gradingAnalysisOpened, { cardId: opened.cardId, game: opened.game ?? 'pokemon' });
    }
  }, [visible]);

  useEffect(() => {
    if (!visible) {
      requestRef.current += 1;
      setShowDetails(false);
      // A limit from last time must not reopen the paywall before this open has loaded.
      setState({ kind: 'loading' });
      return;
    }
    openedAtRef.current = Date.now();
    load(false);
  }, [load, visible]);

  const plan = state.kind === 'plan' ? state.plan : null;
  const planActions = useGradingCardActions(plan, { cardName, setName, cardNumber, game }, onClose);
  // Ekalight Pro: Compare graders. The paywall can't open over this Modal, so close first.
  const unlockCompare = useCallback(() => {
    onClose();
    openGate('compare_graders');
  }, [onClose, openGate]);
  // Out of free checks: straight to the paywall, no message in between. iOS drops a sheet's
  // close while it is still sliding in, and a page pushed while it slides out.
  const needsPro = visible && state.kind === 'limit' && gateActive;
  const unlockChecksRef = useRef<() => void>(() => undefined);
  unlockChecksRef.current = () => {
    onClose();
    setTimeout(() => openGate('grading_checks'), PAYWALL_AFTER_SHEET_MS);
  };
  useEffect(() => {
    if (!needsPro) {
      return undefined;
    }
    const wait = Math.max(0, openedAtRef.current + PAYWALL_AFTER_SHEET_MS - Date.now());
    const timer = setTimeout(() => unlockChecksRef.current(), wait);
    return () => clearTimeout(timer);
  }, [needsPro]);
  const planShown = visible && plan != null;
  useEffect(() => {
    if (planShown) {
      capturePostHogEvent(AnalyticsEvent.gradingPlanOpened, { source: 'card' });
    }
  }, [planShown]);

  const resultVerdict = state.kind === 'result' ? state.analysis.verdict : null;
  const resultSource = state.kind === 'result' ? state.analysis.summarySource : null;
  useEffect(() => {
    if (visible && resultVerdict && resultSource) {
      capturePostHogEvent(AnalyticsEvent.gradingAnalysisResult, { verdict: resultVerdict, summarySource: resultSource });
    }
  }, [resultSource, resultVerdict, visible]);

  const askEkalight = useCallback(() => {
    capturePostHogEvent(AnalyticsEvent.gradingAnalysisAskEkalight, { game: game ?? 'pokemon' });
    const where = [setName, cardNumber].filter(Boolean).join(' ');
    const prompt = `Is my ${cardName}${where ? ` (${where})` : ''} worth grading with PSA? Help me pick a tier.`;
    const page = {
      kind: 'card' as const,
      label: [cardName, setName].filter(Boolean).join(' · ') || null,
      params: { card_id: cardId, grader: 'PSA', ...(variant ? { variant } : {}) },
    };
    // Close first: a presented Modal would sit over the pushed chat.
    onClose();
    router.push(assistantHref('home', [], game ?? null, page, prompt, 'app_prompt'));
  }, [cardId, cardName, cardNumber, game, onClose, router, setName, variant]);

  if (!visible) {
    return null;
  }

  const renderBody = () => {
    if (state.kind === 'loading' || needsPro || ((state.kind === 'result' || state.kind === 'plan') && !beatDone)) {
      return <CalculatingSteps testID={`${testID}-calculating`} />;
    }
    switch (state.kind) {
      case 'error':
        return (
          <View style={styles.block} testID={`${testID}-error`}>
            <Text style={[theme.typography.body, { color: theme.colors.gray900 }]}>
              Couldn’t load the analysis. Check your connection and try again.
            </Text>
            <Button
              label="Try again"
              labelStyleVariant="label"
              onPress={() => load(true)}
              shape="rounded"
              testID={`${testID}-retry`}
              variant="outline"
            />
          </View>
        );
      case 'plan':
        return (
          <GradingPlanCardView
            compareLocked={state.plan.gradersLocked === true && !isPro && paywallEnabled}
            onAskWhy={planActions.askWhy}
            onCompareOpened={() => noteWouldHit('compare_graders')}
            onUnlockCompare={unlockCompare}
            plan={state.plan}
            testID={`${testID}-plan`}
          />
        );
      case 'limit':
        return (
          <Text style={[theme.typography.body, { color: theme.colors.gray900 }]} testID={`${testID}-limit`}>
            {state.message}
          </Text>
        );
      case 'empty':
        return (
          <Text style={[theme.typography.body, { color: theme.colors.gray900 }]} testID={`${testID}-empty`}>
            {rawPriceUsd != null && rawPriceUsd > 0 && rawPriceUsd < BULK_RAW_MAX_USD
              ? BULK_NOT_WORTH_GRADING
              : 'Not enough PSA sales to judge this card yet.'}
          </Text>
        );
      case 'result': {
        const { analysis } = state;
        const feesAsOf = shortDate(analysis.feesAsOf);
        const hero = heroFor(analysis);
        return (
          <View style={styles.block} testID={`${testID}-result`}>
            {hero ? (
              // One big number (owner, 2026-11-25): the best grade's gain over selling raw.
              <View
                accessibilityLabel={`${GRADING_VERDICT_HEADLINES[analysis.verdict]}. ${signedUsd(hero.best.gainVsRawUsd)} ${hero.caption}. ${hero.catchLine}`}
                accessible
                style={styles.hero}
              >
                <HeroNumber animated={theatrics} testID={`${testID}-hero`} value={hero.best.gainVsRawUsd} />
                <Text style={[theme.typography.body, { color: theme.colors.gray900 }]} testID={`${testID}-hero-caption`}>
                  {hero.caption}
                </Text>
                <Text style={[theme.typography.caption, styles.catchLine, { color: theme.colors.gray600 }]} testID={`${testID}-catch`}>
                  {hero.catchLine}
                </Text>
              </View>
            ) : null}
            {hero ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showDetails }}
                hitSlop={8}
                onPress={() => setShowDetails((open) => !open)}
                style={styles.detailsToggle}
                testID={`${testID}-details-toggle`}
              >
                <Text style={[theme.typography.label, { color: theme.colors.gray900 }]}>
                  {showDetails ? 'Hide' : 'How we got this ›'}
                </Text>
              </Pressable>
            ) : null}
            {hero && showDetails ? (
              // The whole math as a 4-line receipt.
              <View style={[styles.receipt, { backgroundColor: theme.colors.gray50 }]} testID={`${testID}-details`}>
                <ReceiptRow label={`PSA ${hero.best.grade} sells for`} testID={`${testID}-receipt-graded`} value={usd(hero.best.priceUsd)} />
                <ReceiptRow label="Instead of selling raw" testID={`${testID}-receipt-raw`} value={`−${usd(analysis.rawPriceUsd)}`} />
                <ReceiptRow label="Grading + shipping" testID={`${testID}-receipt-cost`} value={`−${usd(analysis.totalCostUsd)}`} />
                <View style={[styles.receiptRule, { backgroundColor: theme.colors.gray200 }]} />
                <ReceiptRow label="You make" strong testID={`${testID}-receipt-total`} value={signedUsd(hero.best.gainVsRawUsd)} />
                <Text style={[theme.typography.overline, styles.receiptNote, { color: theme.colors.gray600 }]} testID={`${testID}-fees-caption`}>
                  {`Estimates from recent sales${feesAsOf ? ` · PSA fees as of ${feesAsOf}` : ''}`}
                </Text>
              </View>
            ) : null}
          </View>
        );
      }
      default:
        return null;
    }
  };

  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible>
      <Pressable
        accessibilityLabel="Close"
        accessibilityRole="button"
        onPress={onClose}
        style={styles.backdrop}
        testID={`${testID}-backdrop`}
      />
      <SheetSurface
        padding={0}
        style={[
          styles.sheet,
          plan ? styles.sheetTall : null,
          { paddingBottom: Math.max(insets.bottom, spacing.sm) },
        ]}
        testID={testID}
      >
        <SheetHeader style={styles.header} title={plan ? '✦ Should I grade this?' : '✦ Worth grading?'} />
        <ScrollView contentContainerStyle={styles.body}>
          {renderBody()}
          {plan || !(state.kind === 'result' && hasPsaGradingPrices(state.analysis)) ? null : (
          <Button
            label="Ask Ekalight"
            labelStyleVariant="label"
            leadingAccessory={<EkalightAiFlare size={18} />}
            onPress={askEkalight}
            shape="rounded"
            testID={`${testID}-ask`}
            variant="outline"
          />
          )}
        </ScrollView>
      </SheetSurface>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Same dim as the app's other modal sheets.
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
  },
  block: {
    gap: spacing.xs,
  },
  body: {
    gap: spacing.md,
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.xs,
  },
  catchLine: {
    marginTop: spacing.xxs,
  },
  detailsToggle: {
    alignSelf: 'center',
    paddingVertical: spacing.xxs,
  },
  hero: {
    alignItems: 'center',
    paddingVertical: spacing.sm,
  },
  header: {
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.md,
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
  receiptNote: {
    marginTop: spacing.xxs,
  },
  receiptRow: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  receiptRule: {
    height: borderWidths.ruleSnapped,
  },
  sheet: {
    bottom: 0,
    left: 0,
    maxHeight: '80%',
    position: 'absolute',
    right: 0,
  },
  sheetTall: {
    maxHeight: '90%',
  },
  calculatingStep: {
    alignSelf: 'center',
  },
  calculating: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
  },
});
