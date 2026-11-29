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
  Robinhood's outlined price pill: a compact, fixed-width 1pt rounded rect
  (so pills align down the list) whose border and text share one colour —
  green when the change is ≥ 0, red below, gray when unknown. Tapping it flips
  the mode for every row (the screen owns the mode).
*/

export const WATCH_PRICE_PILL_HEIGHT = 32;
export const WATCH_PRICE_PILL_WIDTH = 84;
const BADGE_SIZE = 18;
const PILL_PADDING_X = spacing.xxxs;
const TEXT_BOX_WIDTH = WATCH_PRICE_PILL_WIDTH - PILL_PADDING_X * 2 - borderWidths.containerRule * 2;
const BASE_FONT_SIZE = textStyles.bodyStrong.fontSize;
const BASE_LINE_HEIGHT = textStyles.bodyStrong.lineHeight;
const MIN_FONT_SCALE = 0.7;

// Conservative glyph widths (em) for SemiBold tabular figures.
function glyphEm(char: string): number {
  if (char === ',' || char === '.') {
    return 0.32;
  }
  if (char === ' ') {
    return 0.3;
  }
  // Emoji (surrogate pairs are measured per half, so half each).
  if (char.charCodeAt(0) >= 0xd800 && char.charCodeAt(0) <= 0xdfff) {
    return 0.6;
  }
  return 0.64;
}

/**
 * Font size that fits `text` inside the fixed pill without truncating:
 * full size for typical prices, shrunk (down to 70%) for long ones like
 * "$16,499.99". The rolling digits can't use adjustsFontSizeToFit.
 */
export function watchPillFontSize(text: string): number {
  const ems = text.split('').reduce((sum, char) => sum + glyphEm(char), 0);
  if (ems <= 0) {
    return BASE_FONT_SIZE;
  }
  const fit = Math.floor((TEXT_BOX_WIDTH / ems) * 2) / 2;
  return Math.max(BASE_FONT_SIZE * MIN_FONT_SCALE, Math.min(BASE_FONT_SIZE, fit));
}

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
  const fontSize = watchPillFontSize(text);
  const sized = fontSize === BASE_FONT_SIZE
    ? null
    : { fontSize, lineHeight: Math.round((BASE_LINE_HEIGHT / BASE_FONT_SIZE) * fontSize) };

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
        // RollingNumber pins itself to flex-start; this hugging wrapper centres it.
        <View>
          <RollingNumber style={[styles.text, sized, { color }]} testID={textTestID} value={text} />
        </View>
      ) : (
        <AppText
          adjustsFontSizeToFit
          minimumFontScale={MIN_FONT_SCALE}
          numberOfLines={1}
          style={[styles.text, sized, { color }]}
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
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    borderWidth: borderWidths.containerRule,
    height: WATCH_PRICE_PILL_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: PILL_PADDING_X,
    width: WATCH_PRICE_PILL_WIDTH,
  },
  text: {
    ...textStyles.bodyStrong,
    textAlign: 'center',
  },
});
