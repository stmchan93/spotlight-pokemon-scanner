import { useRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { Swipeable } from 'react-native-gesture-handler';
import { EyeClosed } from 'iconoir-react-native';

import type { GradingCandidate, GradingCheckResult } from '@spotlight/api-client';
import {
  CardThumbnail,
  PillButton,
  Text,
  borderWidths,
  iconButtonDefaultGlyphSize,
  layout,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { EkalightAiSparkle } from '@/components/ekalight-ai-glyph';
import { RESULT_LABELS, candidateMeta } from '@/features/grading/grading-candidates-format';
import { usd } from '@/features/grading/grading-format';

type GradingCandidateRowProps = {
  item: GradingCandidate;
  /** Another row is the same card in a different printing. */
  showVariant: boolean;
  /** Asking the server before opening. */
  opening: boolean;
  onOpen: () => void;
  onDismiss: () => void;
  testID: string;
};

function useResultColor(result: GradingCheckResult): string {
  const { colors } = useSpotlightTheme();
  switch (result) {
    case 'grade':
      return colors.green500;
    case 'only_at_top':
      return colors.targetClose;
    default:
      return colors.gray600;
  }
}

function ResultText({ result, testID }: { result: GradingCheckResult; testID: string }) {
  const theme = useSpotlightTheme();
  const color = useResultColor(result);
  return (
    <Text style={[theme.typography.label, styles.result, { color }]} testID={testID}>{RESULT_LABELS[result]}</Text>
  );
}

/**
 * One card to check: art, name, raw price, then the Grade pill or its result.
 * Swipe left for "Not interested" (long-press opens the same action; screen
 * readers get it as a row action).
 */
export function GradingCandidateRow({
  item,
  showVariant,
  opening,
  onOpen,
  onDismiss,
  testID,
}: GradingCandidateRowProps) {
  const theme = useSpotlightTheme();
  const swipeableRef = useRef<Swipeable>(null);
  const meta = candidateMeta(item, showVariant);
  const rawLine = item.rawPriceUsd != null ? `Raw ${usd(item.rawPriceUsd)}` : null;
  const name = item.name || 'This card';
  const { answer } = item;
  const canDismiss = answer == null;

  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === 'dismiss') {
      onDismiss();
    } else if (event.nativeEvent.actionName === 'activate') {
      onOpen();
    }
  };

  const row = (
    <Pressable
      accessibilityActions={[
        { name: 'activate' },
        ...(canDismiss ? [{ name: 'dismiss', label: 'Not interested' }] : []),
      ]}
      accessibilityHint={answer ? 'Shows the result' : 'Checks if it is worth grading'}
      accessibilityLabel={[name, meta, rawLine, answer ? RESULT_LABELS[answer.result] : null].filter(Boolean).join(', ')}
      accessibilityRole="button"
      accessibilityState={{ busy: opening }}
      onAccessibilityAction={onAccessibilityAction}
      onLongPress={canDismiss ? () => swipeableRef.current?.openRight() : undefined}
      onPress={onOpen}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: theme.colors.gray0,
          borderBottomColor: theme.colors.gray200,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
      testID={testID}
    >
      <CardThumbnail size="lg" source={item.imageUrl ? { uri: item.imageUrl } : null} />
      <View style={styles.copy}>
        <Text numberOfLines={2} style={[theme.typography.titleSmall, { color: theme.colors.gray900 }]}>{name}</Text>
        {meta ? (
          <Text
            numberOfLines={showVariant ? 2 : 1}
            style={[theme.typography.caption, { color: theme.colors.gray600 }]}
            testID={`${testID}-meta`}
          >
            {meta}
          </Text>
        ) : null}
        {rawLine ? (
          <Text style={[theme.typography.captionMedium, { color: theme.colors.gray700 }]} testID={`${testID}-raw`}>
            {rawLine}
          </Text>
        ) : null}
      </View>
      {answer ? (
        <ResultText result={answer.result} testID={`${testID}-result`} />
      ) : (
        <PillButton
          accessibilityLabel={`Grade ${name}`}
          label="Grade"
          leading={opening
            ? <ActivityIndicator color={theme.colors.gray600} size="small" testID={`${testID}-opening`} />
            : <EkalightAiSparkle size={16} />}
          onPress={onOpen}
          size="sm"
          testID={`${testID}-grade`}
          tone="filter"
        />
      )}
    </Pressable>
  );

  if (!canDismiss) {
    return row;
  }
  return (
    // The app's swipe-left rail (Watchlist deals): gray, since nothing is deleted.
    <Swipeable
      activeOffsetX={-15}
      friction={1.5}
      overshootRight={false}
      ref={swipeableRef}
      renderRightActions={() => (
        <Pressable
          accessibilityLabel={`Not interested in ${name}`}
          accessibilityRole="button"
          onPress={() => {
            swipeableRef.current?.close();
            onDismiss();
          }}
          style={[styles.dismiss, { backgroundColor: theme.colors.gray700 }]}
          testID={`${testID}-dismiss`}
        >
          <EyeClosed color={theme.colors.gray0} height={iconButtonDefaultGlyphSize} width={iconButtonDefaultGlyphSize} />
          <Text style={[theme.typography.captionMedium, styles.dismissText, { color: theme.colors.gray0 }]}>
            Not interested
          </Text>
        </Pressable>
      )}
      rightThreshold={40}
    >
      {row}
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  copy: {
    flex: 1,
    gap: spacing.xxs,
  },
  dismiss: {
    alignItems: 'center',
    gap: spacing.xxxs,
    justifyContent: 'center',
    width: layout.swipeActionWidth,
  },
  dismissText: {
    textAlign: 'center',
  },
  // Long results ("Could be worth it") wrap instead of squeezing the name out.
  result: {
    maxWidth: '35%',
    textAlign: 'right',
  },
  row: {
    alignItems: 'center',
    borderBottomWidth: borderWidths.ruleSnapped,
    flexDirection: 'row',
    gap: spacing.sm,
    paddingVertical: spacing.md,
  },
});
