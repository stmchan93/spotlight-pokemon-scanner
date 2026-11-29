import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { CardGame, CardGradingPlan } from '@spotlight/api-client';
import { CardThumbnail, StateCard, Text, Toast, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { AssistantThinkingIndicator } from '@/features/assistant/components/assistant-thinking-indicator';
import { GradingPlanCardView } from '@/features/grading/components/grading-plan-card-view';
import { GradingScreenChrome } from '@/features/grading/components/grading-screen-chrome';
import { usd } from '@/features/grading/grading-format';
import { useGradingPrefer } from '@/features/grading/grading-prefer-store';
import { useGradingCardActions } from '@/features/grading/use-grading-card-actions';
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
  | { kind: 'unavailable' }
  | { kind: 'ready'; plan: CardGradingPlan };

export function CardSummaryRow({
  name,
  setName,
  cardNumber,
  imageUrl,
  rawPriceUsd,
  testID,
}: {
  name: string;
  setName: string;
  cardNumber: string;
  imageUrl: string | null;
  rawPriceUsd: number | null;
  testID?: string;
}) {
  const theme = useSpotlightTheme();
  return (
    <View style={styles.summary} testID={testID}>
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
    </View>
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
  const [state, setState] = useState<State>({ kind: 'loading' });
  const requestRef = useRef(0);
  // From the plan, the card follows the plan's switch; elsewhere the server default (PSA).
  const fromPlan = source === 'collection';
  const [storedPrefer, , preferLoaded] = useGradingPrefer();
  const prefer = fromPlan && storedPrefer === 'best' ? 'best' : undefined;
  const ready = !fromPlan || preferLoaded;

  const load = useCallback(() => {
    if (!ready) {
      return;
    }
    const request = ++requestRef.current;
    setState({ kind: 'loading' });
    spotlightRepository
      .getCardGradingPlan(prefer ? { cardId, variant, prefer } : { cardId, variant })
      .then((plan) => {
        if (request === requestRef.current) {
          setState(plan ? { kind: 'ready', plan } : { kind: 'unavailable' });
        }
      })
      .catch(() => {
        if (request === requestRef.current) {
          setState({ kind: 'error' });
        }
      });
  }, [cardId, prefer, ready, spotlightRepository, variant]);

  useEffect(() => {
    load();
  }, [load]);

  const sourceRef = useRef(source);
  useEffect(() => {
    capturePostHogEvent(AnalyticsEvent.gradingPlanOpened, { source: sourceRef.current });
  }, []);

  const plan = state.kind === 'ready' ? state.plan : null;
  const actions = useGradingCardActions(plan, { cardName: name, setName, cardNumber, game });

  return (
    <GradingScreenChrome
      glyph={glyph}
      onClose={onClose}
      overlay={(
        <Toast
          message="Added · View submission"
          onDismiss={actions.dismissToast}
          onPress={actions.viewSubmission}
          actionAccessibilityLabel="View submission"
          style={styles.toast}
          testID="grading-card-toast"
          visible={actions.toastVisible}
        />
      )}
      testID="grading-card-screen"
      title="Should I grade this?"
    >
      <CardSummaryRow
        cardNumber={cardNumber}
        imageUrl={imageUrl}
        name={name}
        rawPriceUsd={plan?.rawPriceUsd ?? null}
        setName={setName}
        testID="grading-card-summary"
      />
      {state.kind === 'loading' ? (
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
          addState={actions.addState}
          canSubmit={actions.canSubmit}
          onAddToSubmission={() => { void actions.add(); }}
          analyticsSource={fromPlan ? 'plan' : 'card'}
          onAskWhy={actions.askWhy}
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
  toast: {
    bottom: spacing.xxxl,
    left: spacing.sm,
    position: 'absolute',
    right: spacing.sm,
  },
  unavailable: {
    gap: spacing.xxs,
  },
});
