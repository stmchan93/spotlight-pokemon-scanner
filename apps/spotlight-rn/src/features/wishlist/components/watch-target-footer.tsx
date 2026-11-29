import { Pressable, StyleSheet, View } from 'react-native';
import { ArrowUpRight } from 'iconoir-react-native';

import {
  AppText,
  PillButton,
  RollingNumber,
  TargetStatePill,
  spacing,
  targetStatePalette,
  textStyles,
  useSpotlightTheme,
} from '@spotlight/design-system';

import {
  formatTargetUsd,
  targetDistanceLabel,
  targetListingLabel,
  targetMomentumLabel,
  type ResolvedWatchTarget,
} from '@/features/wishlist/watch-target';

export type WatchTargetFooterProps = {
  target: ResolvedWatchTarget;
  /** Off in edit mode: the row is a selection target then, so nothing here takes a tap. */
  interactive: boolean;
  onEditTarget: () => void;
  onOpenListing: () => void;
  /** The one-time "Hit target 🎯" moment: a badge beside the headline. */
  hitMoment?: boolean;
  testID: string;
};

export const HIT_MOMENT_LABEL = 'Hit target 🎯';

const LISTING_ICON_SIZE = 12;

/**
 * List row: distance headline + momentum/listing, or just the "Set a target"
 * button (no suggestion pills). The target itself is drawn on the row's
 * sparkline, so there is no distance bar here.
 */
export function WatchTargetRowFooter({
  target,
  interactive,
  onEditTarget,
  onOpenListing,
  hitMoment = false,
  testID,
}: WatchTargetFooterProps) {
  const theme = useSpotlightTheme();

  if (target.state === 'none') {
    return (
      <View pointerEvents={interactive ? 'auto' : 'none'} style={styles.prompt} testID={`${testID}-prompt`}>
        <Pressable
          accessibilityLabel="Set a target price"
          accessibilityRole="button"
          hitSlop={8}
          onPress={onEditTarget}
          testID={`${testID}-set-target`}
        >
          <AppText color="brandStrong" variant="captionMedium">Set a target</AppText>
        </Pressable>
      </View>
    );
  }

  const state = target.state;
  const palette = targetStatePalette(theme.colors, state);
  // List rows read "$9 away" without the percent (owner, 2026-11-28).
  const distance = targetDistanceLabel(target, { withPercent: false });
  const momentum = targetMomentumLabel(target);
  const targetText = target.targetUsd !== null ? `Target ${formatTargetUsd(target.targetUsd)}` : null;
  // The dollar amount rolls when a refresh moves it; the words stay put.
  const rollingAmount = (state === 'close' || state === 'far') && target.distanceUsd !== null && target.distanceUsd > 0
    ? formatTargetUsd(target.distanceUsd)
    : null;

  return (
    <View pointerEvents={interactive ? 'auto' : 'none'} style={styles.block} testID={`${testID}-target`}>
      <Pressable
        accessibilityHint="Edit target price"
        accessibilityLabel={[distance, targetText].filter(Boolean).join(', ')}
        accessibilityRole="button"
        onPress={onEditTarget}
        style={styles.distanceBlock}
        testID={`${testID}-distance`}
      >
        <View style={styles.headlineRow}>
          <View style={styles.headlineLead}>
            {rollingAmount ? (
              <View
                accessibilityLabel={distance ?? undefined}
                style={styles.rollingHeadline}
                testID={`${testID}-distance-label`}
              >
                <RollingNumber
                  style={[textStyles.labelStrong, { color: palette.text }]}
                  testID={`${testID}-distance-amount`}
                  value={rollingAmount}
                />
                <AppText style={{ color: palette.text }} variant="labelStrong">{' away'}</AppText>
              </View>
            ) : (
              <AppText
                numberOfLines={1}
                style={[styles.headline, { color: palette.text }]}
                testID={`${testID}-distance-label`}
                variant="labelStrong"
              >
                {distance}
              </AppText>
            )}
            {hitMoment ? (
              <TargetStatePill label={HIT_MOMENT_LABEL} state="hit" testID={`${testID}-hit-moment`} />
            ) : null}
          </View>
          {targetText ? (
            <AppText color="gray600" numberOfLines={1} testID={`${testID}-target-label`} variant="caption">
              {targetText}
            </AppText>
          ) : null}
        </View>
      </Pressable>
      {momentum || target.listing ? (
        <View style={styles.extrasRow}>
          <AppText
            color="gray600"
            numberOfLines={1}
            style={styles.momentum}
            testID={momentum ? `${testID}-momentum` : undefined}
            variant="caption"
          >
            {momentum ?? ''}
          </AppText>
          {target.listing ? (
            <PillButton
              accessibilityLabel={`Open ${targetListingLabel(target.listing)}`}
              label={targetListingLabel(target.listing)}
              onPress={onOpenListing}
              testID={`${testID}-listing`}
              tone="option"
              trailing={(
                <ArrowUpRight
                  color={theme.colors.gray900}
                  height={LISTING_ICON_SIZE}
                  strokeWidth={2}
                  width={LISTING_ICON_SIZE}
                />
              )}
            />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    gap: spacing.xxs,
  },
  distanceBlock: {
    gap: spacing.xxs,
  },
  extrasRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
    justifyContent: 'space-between',
  },
  headline: {
    flexShrink: 1,
  },
  headlineLead: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: spacing.xxs,
  },
  headlineRow: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: spacing.xxs,
    justifyContent: 'space-between',
  },
  rollingHeadline: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  momentum: {
    flexShrink: 1,
  },
  prompt: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xxs,
  },
});
