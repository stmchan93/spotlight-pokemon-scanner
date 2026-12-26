import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { useRouter } from 'expo-router';

import type { CardGame, CardGradingPlan, GradingPrefer } from '@spotlight/api-client';
import { CardThumbnail, StateCard, Text, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { AssistantThinkingIndicator } from '@/features/assistant/components/assistant-thinking-indicator';
import { GradingPlanCardView } from '@/features/grading/components/grading-plan-card-view';
import { GradingScreenChrome } from '@/features/grading/components/grading-screen-chrome';
import { gradingCheckLimitMessage, usd } from '@/features/grading/grading-format';
import { planGradingPrefer } from '@/features/grading/grading-prefer-store';
import { useGradingCardActions } from '@/features/grading/use-grading-card-actions';
import { useProGate } from '@/features/monetization/use-pro-entitlement';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';

export type GradingPlanSource = 'card' | 'collection' | 'chat';

type GradingCardScreenProps = {
  cardId: string;
  variant: string | null;
  name: string;
  setName: string;
  cardNumber: string;
  imageUrl: string | null;
  game?: CardGame | null;
  source: GradingPlanSource;
  glyph?: 'close' | 'back';
  onClose: () => void;
  /** Older server / no plan: offer the card page instead. */
  onOpenCardPage?: () => void;
};

type State =
  | { kind: 'loading' }
  | { kind: 'error' }
  /** Today's grading checks + questions are used up (daily cap, not the paywall). */
  | { kind: 'limit'; message: string }
  | { kind: 'unavailable' }
  | { kind: 'ready'; plan: CardGradingPlan };

export function CardSummaryRow({
  name,
  setName,
  cardNumber,
  imageUrl,
  rawPriceUsd,
  onPress,
  testID,
}: {
  name: string;
  setName: string;
  cardNumber: string;
  imageUrl: string | null;
  rawPriceUsd: number | null;
  onPress?: () => void;
  testID?: string;
}) {
  const theme = useSpotlightTheme();
  return (
    <Pressable
      accessibilityHint="Opens the card page"
      accessibilityRole="button"
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.summary, { opacity: pressed ? 0.7 : 1 }]}
      testID={testID}
    >
      <CardThumbnail size="sm" source={imageUrl ? { uri: imageUrl } : null} />
      <View style={styles.summaryCopy}>
        <Text numberOfLines={1} style={[theme.typography.label, { color: theme.colors.gray900 }]}>{name}</Text>
        <Text numberOfLines={1} style={[theme.typography.caption, { color: theme.colors.gray600 }]}>
          {[setName, cardNumber ? `#${cardNumber.replace(/^#/, '')}` : null].filter(Boolean).join(' · ')}
        </Text>
      </View>
      {rawPriceUsd != null ? (
        <Text style={[theme.typography.label, { color: theme.colors.gray900 }]}>{`${usd(rawPriceUsd)} raw`}</Text>
      ) : null}
    </Pressable>
  );
}

/** "Should I grade this?" as its own screen (from the plan, chat or a deep link). */
export function GradingCardScreen({
  cardId,
  variant,
  name,
  setName,
  cardNumber,
  imageUrl,
  game,
  source,
  glyph = 'close',
  onClose,
  onOpenCardPage,
}: GradingCardScreenProps) {
  const theme = useSpotlightTheme();
  const { spotlightRepository } = useAppServices();
  const router = useRouter();
  const openCardPage = useCallback(() => {
    router.push({ pathname: '/cards/[cardId]', params: variant ? { cardId, variant } : { cardId } });
  }, [cardId, router, variant]);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const requestRef = useRef(0);
  // PSA first. From the plan, the card matches the plan's switch as it stood when tapped.
  const fromPlan = source === 'collection';
  const [prefer] = useState<GradingPrefer | undefined>(() => (fromPlan && planGradingPrefer() === 'best' ? 'best' : undefined));

  const load = useCallback(() => {
    const request = ++requestRef.current;
    setState({ kind: 'loading' });
    spotlightRepository
      .getCardGradingPlan(prefer ? { cardId, variant, prefer } : { cardId, variant })
      .then((plan) => {
        if (request === requestRef.current) {
          setState(plan ? { kind: 'ready', plan } : { kind: 'unavailable' });
        }
      })
      .catch((error: unknown) => {
        if (request === requestRef.current) {
          const limit = gradingCheckLimitMessage(error);
          setState(limit ? { kind: 'limit', message: limit } : { kind: 'error' });
        }
      });
  }, [cardId, prefer, spotlightRepository, variant]);

  useEffect(() => {
    load();
  }, [load]);

  const sourceRef = useRef(source);
  useEffect(() => {
    capturePostHogEvent(AnalyticsEvent.gradingPlanOpened, { source: sourceRef.current });
  }, []);

  // Ekalight Pro: Compare graders. Bought on the paywall → reload once the server knows.
  const { gateActive, isPro, noteWouldHit, openGate, paywallEnabled, serverPro } = useProGate();
  const wasProRef = useRef(serverPro);
  useEffect(() => {
    if (serverPro && !wasProRef.current) {
      load();
    }
    wasProRef.current = serverPro;
  }, [load, serverPro]);

  // Out of free checks: straight to the paywall, no card in between. Closing it without
  // buying closes this screen too (there is nothing to show); buying reloads the check.
  const needsPro = state.kind === 'limit' && gateActive;
  // Just bought: the server is still catching up, and the reload above follows.
  const unlocking = state.kind === 'limit' && isPro && !serverPro;
  const needsProRef = useRef(needsPro);
  needsProRef.current = needsPro;
  const paywallShownRef = useRef(false);
  useEffect(() => {
    if (!needsPro) {
      paywallShownRef.current = false;
    } else if (!paywallShownRef.current) {
      paywallShownRef.current = true;
      openGate('grading_checks');
    }
  }, [needsPro, openGate]);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const navigation = useContext(NavigationContext);
  useEffect(() => navigation?.addListener('focus', () => {
    if (needsProRef.current && paywallShownRef.current) {
      onCloseRef.current();
    }
  }), [navigation]);

  const plan = state.kind === 'ready' ? state.plan : null;
  const actions = useGradingCardActions(plan, { cardName: name, setName, cardNumber, game });

  return (
    <GradingScreenChrome
      glyph={glyph}
      onClose={onClose}
      testID="grading-card-screen"
      title="Should I grade this?"
    >
      <CardSummaryRow
        cardNumber={cardNumber}
        imageUrl={imageUrl}
        name={name}
        onPress={openCardPage}
        rawPriceUsd={plan?.rawPriceUsd ?? null}
        setName={setName}
        testID="grading-card-summary"
      />
      {state.kind === 'loading' || unlocking ? (
        <AssistantThinkingIndicator label="Checking sales, fees and graders…" testID="grading-card-loading" />
      ) : null}
      {state.kind === 'error' ? (
        <StateCard
          actionLabel="Try again"
          actionTestID="grading-card-retry"
          message="Check your connection and try again."
          onActionPress={load}
          testID="grading-card-error"
          title="Couldn’t load the plan"
        />
      ) : null}
      {state.kind === 'limit' && !needsPro && !unlocking ? (
        <StateCard
          message={state.message}
          testID="grading-card-limit"
          title="That's all for today"
          variant="muted"
        />
      ) : null}
      {state.kind === 'unavailable' ? (
        <View style={styles.unavailable} testID="grading-card-unavailable">
          <Text style={[theme.typography.body, { color: theme.colors.gray900 }]}>
            Not enough graded sales to judge this card yet.
          </Text>
          {onOpenCardPage ? (
            <Text
              accessibilityRole="link"
              onPress={onOpenCardPage}
              style={[theme.typography.label, { color: theme.colors.brandStrong }]}
              testID="grading-card-open-page"
            >
              Open the card page
            </Text>
          ) : null}
        </View>
      ) : null}
      {plan ? (
        <GradingPlanCardView
          analyticsSource={fromPlan ? 'plan' : 'card'}
          compareLocked={plan.gradersLocked === true && !isPro && paywallEnabled}
          onAskWhy={actions.askWhy}
          onCompareOpened={() => noteWouldHit('compare_graders')}
          onUnlockCompare={() => openGate('compare_graders')}
          plan={plan}
        />
      ) : null}
    </GradingScreenChrome>
  );
}

const styles = StyleSheet.create({
  summary: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  summaryCopy: {
    flex: 1,
    gap: spacing.xxxs,
  },
  unavailable: {
    gap: spacing.xxs,
  },
});
