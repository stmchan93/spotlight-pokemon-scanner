import { StyleSheet, View } from 'react-native';

import { PillButton, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { EkalightAiSparkle } from '@/components/ekalight-ai-glyph';
import { submissionPillLabel } from '@/features/grading/grading-format';
import type { useGradingSubmissions } from '@/features/grading/grading-submission-store';

type GradingCollectionActionsProps = {
  submissions: ReturnType<typeof useGradingSubmissions>;
  /** Raw cards in the Collection; the Plan button needs at least one. */
  rawCardCount: number;
  onOpenPlan: () => void;
  onOpenSubmission: () => void;
};

/**
 * Collection header row: "✦ Plan my grading" and, while a submission exists,
 * "Submission · N". Nothing until the server confirms the feature (an older
 * server 404s → hidden).
 */
export function GradingCollectionActions({
  submissions,
  rawCardCount,
  onOpenPlan,
  onOpenSubmission,
}: GradingCollectionActionsProps) {
  const theme = useSpotlightTheme();
  if (submissions.supported !== true) {
    return null;
  }
  const pill = submissionPillLabel(submissions.submissions);
  if (rawCardCount <= 0 && !pill) {
    return null;
  }
  return (
    <View style={[styles.row, { paddingHorizontal: theme.layout.pageGutter }]} testID="collection-grading-actions">
      {rawCardCount > 0 ? (
        <PillButton
          label="Plan my grading"
          leading={<EkalightAiSparkle size={16} />}
          onPress={onOpenPlan}
          size="sm"
          testID="collection-plan-grading"
          tone="filter"
        />
      ) : null}
      {pill ? (
        <PillButton
          label={pill}
          onPress={onOpenSubmission}
          size="sm"
          testID="collection-submission-pill"
          tone="filled"
        />
      ) : null}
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
