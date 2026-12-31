import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';

import type { GradingCandidates } from '@spotlight/api-client';
import { Text, borderWidths, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { EkalightAiSparkle } from '@/components/ekalight-ai-glyph';
import { useGradingPlanAvailability } from '@/features/grading/grading-plan-availability';
import { PENDING_REFRESH_DELAYS_MS, useGradingCandidates } from '@/features/grading/use-grading-candidates';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import { useAppServices } from '@/providers/app-providers';

const TODAY_LABEL = 'Grade my collection';

export type GradingNudgeOptions = {
  /** The Collection page is in front. Nothing is read while it isn't. */
  isVisible: boolean;
  /** The first read waits for the collection's own reads. */
  isCollectionLoaded: boolean;
  /** Balances are hidden: say how many cards, never dollars. */
  hideMoney: boolean;
  onOpenCandidates: () => void;
  onOpenScanner: () => void;
};

type GradingCollectionActionsProps = {
  /** Raw cards in the Collection; the button needs at least one. */
  rawCardCount: number;
  /** The old plan: only for an older server, which has no list. Its free rows give answers away. */
  onOpenPlan: () => void;
  /** Omitted = today's button only. */
  nudge?: GradingNudgeOptions;
};

function countLabel(count: number): string {
  return count === 1 ? '1 card could be worth grading' : `${count} cards could be worth grading`;
}

/** Still being worked out with nothing found yet: too early to say "scan more". */
function isUndecided(data: GradingCandidates): boolean {
  return data.pending && data.headline.kind === 'scan_more';
}

/** Button copy (docs/grading-gems-plan-2026-12-29.md §10). */
export function gradingNudgeLabel(data: GradingCandidates | null, hideMoney: boolean): string {
  if (!data || isUndecided(data)) {
    return TODAY_LABEL;
  }
  const { count, kind, totalUpToUsd } = data.headline;
  switch (kind) {
    case 'scan_more':
      return 'Scan more cards to find ones worth grading';
    case 'caught_up':
      return 'Your grading results';
    case 'money': {
      const dollars = Math.round(totalUpToUsd ?? 0);
      return !hideMoney && dollars > 0
        ? `Make up to $${dollars.toLocaleString('en-US')} more by grading`
        : countLabel(count);
    }
    default:
      return countLabel(count);
  }
}

export function gradingCountBucket(count: number): string {
  if (count <= 1) return String(Math.max(0, count));
  if (count < 5) return '2-4';
  if (count < 10) return '5-9';
  return count < 25 ? '10-24' : '25+';
}

/** False only in the background; iOS's brief 'inactive' (Control Center) still counts as in front. */
function useAppInForeground(): boolean {
  const [inForeground, setInForeground] = useState(() => AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      setInForeground(next !== 'background');
    });
    return () => subscription?.remove();
  }, []);
  return inForeground;
}

/**
 * Mounted only while the button is on screen, so nothing is read otherwise. Each
 * mount rereads a stale answer; the hook rereads when cards are added or removed.
 */
function GradingCandidatesReader({ onAnswer }: { onAnswer: (data: GradingCandidates | null, unsupported: boolean) => void }) {
  const { data, refresh, state } = useGradingCandidates();
  const answer = state === 'ready' ? data : null;
  const attemptRef = useRef(0);

  useEffect(() => {
    // 'loading' says nothing new: keep the last answer on the button.
    if (state !== 'loading') {
      onAnswer(answer, state === 'unsupported');
    }
  }, [answer, onAnswer, state]);

  // The server is still working cards out: ask again a few times, then stop.
  useEffect(() => {
    const delay = PENDING_REFRESH_DELAYS_MS[attemptRef.current];
    if (!answer?.pending || delay == null) {
      return undefined;
    }
    const timer = setTimeout(() => {
      attemptRef.current += 1;
      void refresh();
    }, delay);
    return () => clearTimeout(timer);
  }, [answer, refresh]);

  return null;
}

/**
 * Collection header row: "✦ Make up to $6,379 more by grading". Reads "Grade my
 * collection" until the answer arrives. Hidden with no raw cards, or once a plan
 * read 404s (an older server).
 */
export function GradingCollectionActions({ nudge, onOpenPlan, rawCardCount }: GradingCollectionActionsProps) {
  const theme = useSpotlightTheme();
  const { supported } = useGradingPlanAvailability();
  const { sessionOwnerKey } = useAppServices();
  const inForeground = useAppInForeground();
  // Tagged with its account, so one account's total never shows under another.
  const [answer, setAnswer] = useState<{ owner: string; data: GradingCandidates | null; unsupported: boolean } | null>(null);
  const reportedRef = useRef(false);

  const isShown = supported && rawCardCount > 0;
  const isVisible = isShown && inForeground && nudge?.isVisible === true;
  useEffect(() => {
    if (!isVisible) {
      reportedRef.current = false;
    }
  }, [isVisible]);

  const handleAnswer = useCallback((data: GradingCandidates | null, unsupported: boolean) => {
    setAnswer({ owner: sessionOwnerKey, data, unsupported });
    if (data && !isUndecided(data) && !reportedRef.current) {
      reportedRef.current = true;
      capturePostHogEvent(AnalyticsEvent.gradingNudgeShown, {
        kind: data.headline.kind,
        count_bucket: gradingCountBucket(data.headline.count),
      });
    }
  }, [sessionOwnerKey]);

  if (!isShown) {
    return null;
  }

  const current = nudge && answer?.owner === sessionOwnerKey ? answer : null;
  const data = current?.data ?? null;
  const label = gradingNudgeLabel(data, nudge?.hideMoney ?? false);
  const handlePress = () => {
    if (!nudge || current?.unsupported) {
      onOpenPlan();
    } else if (data && data.headline.kind === 'scan_more' && !isUndecided(data)) {
      nudge.onOpenScanner();
    } else {
      nudge.onOpenCandidates();
    }
  };

  return (
    <View style={[styles.row, { paddingHorizontal: theme.layout.pageGutter }]} testID="collection-grading-actions">
      {isVisible && nudge?.isCollectionLoaded ? (
        <GradingCandidatesReader key={sessionOwnerKey} onAnswer={handleAnswer} />
      ) : null}
      {/* PillButton's small 'filter' chip, drawn here because its label can wrap:
          this one stays on one line and shrinks, so new words never move the page. */}
      <Pressable
        accessibilityRole="button"
        onPress={handlePress}
        style={({ pressed }) => [
          styles.pill,
          {
            backgroundColor: theme.colors.gray0,
            borderColor: theme.colors.gray200,
            opacity: pressed ? 0.88 : 1,
          },
        ]}
        testID="collection-plan-grading"
      >
        <EkalightAiSparkle size={16} />
        <Text
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          numberOfLines={1}
          style={[theme.typography.label, styles.label, { color: theme.colors.gray900 }]}
        >
          {label}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
  },
  pill: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    borderWidth: borderWidths.containerRule,
    flexDirection: 'row',
    flexShrink: 1,
    gap: spacing.xxxs,
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: spacing.xs - borderWidths.containerRule,
    paddingVertical: spacing.xxs - borderWidths.containerRule,
  },
  label: {
    flexShrink: 1,
    textAlign: 'center',
  },
});
