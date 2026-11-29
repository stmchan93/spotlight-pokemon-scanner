import { Pressable, StyleSheet, View } from 'react-native';
import { ArrowUpRight } from 'iconoir-react-native';

import type { WatchTargetSuggestion } from '@spotlight/api-client';
import {
  AppText,
  PillButton,
  TargetDistanceBar,
  TargetStatePill,
  spacing,
  targetStatePalette,
  useSpotlightTheme,
} from '@spotlight/design-system';

import {
  TARGET_SECTION_TITLES,
  formatTargetUsd,
  targetDistanceLabel,
  targetListingLabel,
  targetMomentumLabel,
  targetSuggestionLabel,
  type ResolvedWatchTarget,
} from '@/features/wishlist/watch-target';

export type WatchTargetFooterProps = {
  target: ResolvedWatchTarget;
  /** Off in edit mode: the row is a selection target then, so nothing here takes a tap. */
  interactive: boolean;
  onEditTarget: () => void;
  onPickSuggestion: (suggestion: WatchTargetSuggestion) => void;
  onOpenListing: () => void;
  testID: string;
};

const LISTING_ICON_SIZE = 12;

/** List row: distance + bar + momentum/listing, or the "Set a target" prompt. */
export function WatchTargetRowFooter({
  target,
  interactive,
  onEditTarget,
  onPickSuggestion,
  onOpenListing,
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
        {target.suggestions.map((suggestion) => (
          <PillButton
            accessibilityLabel={`Set target to ${targetSuggestionLabel(suggestion)}`}
            key={suggestion.kind}
            label={targetSuggestionLabel(suggestion)}
            onPress={() => onPickSuggestion(suggestion)}
            testID={`${testID}-suggestion-${suggestion.kind}`}
            tone="option"
          />
        ))}
      </View>
    );
  }

  const state = target.state;
  const palette = targetStatePalette(theme.colors, state);
  const distance = targetDistanceLabel(target);
  const momentum = targetMomentumLabel(target);
  const targetText = target.targetUsd !== null ? `Target ${formatTargetUsd(target.targetUsd)}` : null;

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
          <AppText
            numberOfLines={1}
            style={[styles.headline, { color: palette.text }]}
            testID={`${testID}-distance-label`}
            variant="labelStrong"
          >
            {distance}
          </AppText>
          {targetText ? (
            <AppText color="gray600" numberOfLines={1} testID={`${testID}-target-label`} variant="caption">
              {targetText}
            </AppText>
          ) : null}
        </View>
        {target.fraction !== null ? (
          <TargetDistanceBar fraction={target.fraction} state={state} testID={`${testID}-bar`} />
        ) : null}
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

/** Grid tile: state chip + distance; tap opens the sheet. */
export function WatchTargetTileFooter({
  target,
  interactive,
  onEditTarget,
  testID,
}: Pick<WatchTargetFooterProps, 'target' | 'interactive' | 'onEditTarget' | 'testID'>) {
  if (target.state === 'none') {
    return (
      <Pressable
        accessibilityLabel="Set a target price"
        accessibilityRole="button"
        disabled={!interactive}
        hitSlop={8}
        onPress={onEditTarget}
        style={styles.tileRow}
        testID={`${testID}-set-target`}
      >
        <AppText color="brandStrong" numberOfLines={1} variant="captionMedium">Set a target</AppText>
      </Pressable>
    );
  }
  const distance = target.state === 'hit' ? null : targetDistanceLabel(target);
  const pillLabel = target.state === 'hit' && target.hitBy === 'listing'
    ? 'Listing at target'
    : TARGET_SECTION_TITLES[target.state];
  return (
    <Pressable
      accessibilityHint="Edit target price"
      accessibilityLabel={[pillLabel, distance].filter(Boolean).join(', ')}
      accessibilityRole="button"
      disabled={!interactive}
      onPress={onEditTarget}
      style={styles.tileRow}
      testID={`${testID}-target`}
    >
      <TargetStatePill label={pillLabel} state={target.state} testID={`${testID}-state`} />
      {distance ? (
        <AppText
          color="gray600"
          numberOfLines={1}
          style={styles.tileDistance}
          testID={`${testID}-distance-label`}
          variant="caption"
        >
          {distance}
        </AppText>
      ) : null}
    </Pressable>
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
  headlineRow: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: spacing.xxs,
    justifyContent: 'space-between',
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
  tileDistance: {
    flexShrink: 1,
  },
  tileRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxxs,
    marginTop: spacing.xxxs,
  },
});
