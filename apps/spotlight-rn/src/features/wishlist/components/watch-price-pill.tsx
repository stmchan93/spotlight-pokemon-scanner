import { Pressable, StyleSheet, View } from 'react-native';

import {
  AppText,
  RollingNumber,
  borderWidths,
  radii,
  spacing,
  textStyles,
  useSpotlightTheme,
} from '@spotlight/design-system';

import type { WatchPillTone } from '@/features/wishlist/watch-change';

/*
  Robinhood's outlined price pill: a 1pt rounded rect whose border and text
  share one colour — green when the change is ≥ 0, red below, gray when
  unknown. Tapping it flips the mode for every row (the screen owns the mode).
*/

export const WATCH_PRICE_PILL_HEIGHT = 32;
const BADGE_SIZE = 18;

export type WatchPricePillProps = {
  text: string;
  tone: WatchPillTone;
  /** Roll the digits (price mode), instead of plain text. */
  rolling?: boolean;
  /** 🎯 on the top-right corner: this watch is at its target. */
  hitBadge?: boolean;
  disabled?: boolean;
  onPress?: () => void;
  accessibilityLabel: string;
  testID: string;
  /** testID of the text node (the row's `-price`). */
  textTestID?: string;
};

export function WatchPricePill({
  text,
  tone,
  rolling = false,
  hitBadge = false,
  disabled = false,
  onPress,
  accessibilityLabel,
  testID,
  textTestID,
}: WatchPricePillProps) {
  const theme = useSpotlightTheme();
  const color = tone === 'up'
    ? theme.colors.green500
    : tone === 'down'
      ? theme.colors.red500
      : theme.colors.gray500;

  return (
    <Pressable
      accessibilityHint="Switches what every price pill shows"
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pill,
        { borderColor: color, opacity: pressed ? 0.7 : 1 },
      ]}
      testID={testID}
    >
      {rolling ? (
        <RollingNumber style={[styles.text, { color }]} testID={textTestID} value={text} />
      ) : (
        <AppText
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          numberOfLines={1}
          style={[styles.text, { color }]}
          testID={textTestID}
        >
          {text}
        </AppText>
      )}
      {hitBadge ? (
        <View
          pointerEvents="none"
          style={[styles.badge, { backgroundColor: theme.colors.gray0, borderColor: theme.colors.targetHit }]}
          testID={`${testID}-hit-badge`}
        >
          <AppText style={styles.badgeGlyph} variant="captionTiny">🎯</AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    borderWidth: borderWidths.containerRule,
    height: BADGE_SIZE,
    justifyContent: 'center',
    position: 'absolute',
    right: -BADGE_SIZE / 3,
    top: -BADGE_SIZE / 2,
    width: BADGE_SIZE,
  },
  badgeGlyph: {
    textAlign: 'center',
  },
  pill: {
    alignItems: 'center',
    alignSelf: 'stretch',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    borderWidth: borderWidths.containerRule,
    height: WATCH_PRICE_PILL_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: spacing.xxs,
  },
  text: {
    ...textStyles.feedRowTitle,
    textAlign: 'center',
  },
});
