import { StyleSheet, View } from 'react-native';

import { PillButton, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { EkalightAiSparkle } from '@/components/ekalight-ai-glyph';
import { useGradingPlanAvailability } from '@/features/grading/grading-plan-availability';

type GradingCollectionActionsProps = {
  /** Raw cards in the Collection; the Plan button needs at least one. */
  rawCardCount: number;
  onOpenPlan: () => void;
};

/**
 * Collection header row: "✦ What cards should I grade?" (owner, 2026-11-29; was "Plan my grading"). Hidden with no raw cards, or
 * once a plan read 404s (an older server).
 */
export function GradingCollectionActions({ rawCardCount, onOpenPlan }: GradingCollectionActionsProps) {
  const theme = useSpotlightTheme();
  const { supported } = useGradingPlanAvailability();
  if (!supported || rawCardCount <= 0) {
    return null;
  }
  return (
    <View style={[styles.row, { paddingHorizontal: theme.layout.pageGutter }]} testID="collection-grading-actions">
      <PillButton
        label="What cards should I grade?"
        leading={<EkalightAiSparkle size={16} />}
        onPress={onOpenPlan}
        size="sm"
        testID="collection-plan-grading"
        tone="filter"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xxs,
  },
});
