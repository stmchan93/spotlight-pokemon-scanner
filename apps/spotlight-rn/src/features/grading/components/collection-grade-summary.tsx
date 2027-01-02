import { StyleSheet, View } from 'react-native';

import type { GradingChecks, GradingCollection } from '@spotlight/api-client';
import { Button, Text, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import {
  collectionBars,
  collectionHeadline,
  leftOutLine,
  oneAtATimeLine,
  seeWhichLabel,
  type CollectionBar,
} from '@/features/grading/collection-grade-format';
import { dollars } from '@/features/grading/grade-sheet-format';

function Bar({ bar }: { bar: CollectionBar }) {
  const { colors, typography } = useSpotlightTheme();
  const text = bar.best ? typography.titleXsmallBold : typography.body;
  return (
    <View
      accessibilityLabel={`${bar.label}: ${dollars(bar.amountUsd)}`}
      accessible
      style={styles.bar}
      testID={`grading-collection-bar-${bar.id}`}
    >
      <View style={styles.barText}>
        <Text style={[text, styles.grow, { color: bar.best ? colors.gray900 : colors.gray700 }]}>{bar.label}</Text>
        <Text
          style={[text, styles.number, { color: bar.best ? colors.green500 : colors.gray700 }]}
          testID={`grading-collection-bar-${bar.id}-amount`}
        >
          {dollars(bar.amountUsd)}
        </Text>
      </View>
      <View
        style={[styles.fill, { backgroundColor: bar.best ? colors.green500 : colors.gray300, width: `${bar.share * 100}%` }]}
        testID={`grading-collection-bar-${bar.id}-fill`}
      />
    </View>
  );
}

type CollectionGradeSummaryProps = {
  collection: GradingCollection;
  /** The person sees which cards they are. */
  knowsWhich: boolean;
  /** "$88 in grading costs avoided". */
  counter: string | null;
};

/** The answer for the whole collection: one sentence, and what each choice leaves you with. */
export function CollectionGradeSummary({ collection, knowsWhich, counter }: CollectionGradeSummaryProps) {
  const { colors, typography } = useSpotlightTheme();
  const headline = collectionHeadline(collection, knowsWhich);
  const leftOut = leftOutLine(collection.leftOutCount);
  return (
    <View style={styles.summary} testID="grading-collection">
      <View style={styles.header}>
        <Text
          accessibilityRole="header"
          style={[typography.titleLarge, { color: headline.worth ? colors.green500 : colors.gray900 }]}
          testID="grading-candidates-title"
        >
          {headline.title}
        </Text>
        <Text style={[typography.body, { color: colors.gray700 }]} testID="grading-candidates-note">{headline.body}</Text>
        {counter ? (
          <Text style={[typography.caption, { color: colors.gray600 }]} testID="grading-candidates-counter">{counter}</Text>
        ) : null}
      </View>
      <View style={styles.chart} testID="grading-collection-chart">
        <Text style={[typography.caption, { color: colors.gray600 }]}>What you end up with</Text>
        {collectionBars(collection).map((bar) => <Bar bar={bar} key={bar.id} />)}
        {leftOut ? (
          <Text style={[typography.caption, { color: colors.gray600 }]} testID="grading-collection-left-out">{leftOut}</Text>
        ) : null}
      </View>
    </View>
  );
}

type CollectionGradeOfferProps = {
  worthCount: number;
  checks: GradingChecks;
  /** Null = nothing to unlock: only the free checks are mentioned. */
  onSeeWhich: (() => void) | null;
};

/** Free people: the way to see which cards, or to check them one by one. */
export function CollectionGradeOffer({ worthCount, checks, onSeeWhich }: CollectionGradeOfferProps) {
  const { colors, typography } = useSpotlightTheme();
  const line = oneAtATimeLine(checks, onSeeWhich != null);
  return (
    <View style={styles.offer}>
      {onSeeWhich ? (
        <Button label={seeWhichLabel(worthCount)} onPress={onSeeWhich} shape="rounded" size="lg" testID="grading-candidates-pro" />
      ) : null}
      {line ? (
        <Text style={[typography.caption, styles.centered, { color: colors.gray600 }]} testID="grading-collection-free-checks">
          {line}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    gap: spacing.xxxs,
  },
  barText: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  centered: {
    textAlign: 'center',
  },
  chart: {
    gap: spacing.xs,
  },
  // The smallest width still shows a sliver for zero or less.
  fill: {
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    height: spacing.xxs,
    minWidth: spacing.xxxs,
  },
  grow: {
    flex: 1,
  },
  header: {
    gap: spacing.xxs,
  },
  number: {
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  offer: {
    gap: spacing.xs,
  },
  summary: {
    gap: spacing.lg,
  },
});
