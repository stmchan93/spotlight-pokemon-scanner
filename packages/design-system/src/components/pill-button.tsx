import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Text } from './scaled-text';
import { useSpotlightTheme } from '../theme';
import { borderWidths, radii, spacing } from '../tokens';

export type PillButtonTone = 'default' | 'filter' | 'filled' | 'secondary' | 'soft' | 'option' | 'brand';

type PillButtonProps = {
  label: string;
  /** Spoken instead of `label` when the chip's action differs from its text (e.g. "Remove Under $50"). */
  accessibilityLabel?: string;
  /**
   * Optional icon rendered before the label (Figma Insights chips: the Likes
   * heart, the Price sort arrows). The caller owns the icon color so it can
   * follow the selected state.
   */
  leading?: ReactNode;
  minWidth?: number;
  /** Optional icon after the label (Figma 6502:7752: the PRICE / DATE sort arrows). Caller owns its color. */
  trailing?: ReactNode;
  onPress?: () => void;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  /**
   * Visual tone. 'default' is the brand-yellow pill used in chart range pills,
   * filter modal etc. 'filter' is the chip used in the Collection / Sales chip
   * rows: a white pill with a gray-200 stroke when inactive and a solid black
   * (gray900) pill with a white label when selected (Figma 6775:16516).
   * 'filled' is the borderless 'filter' chip (Figma 5722:21551): gray-100 fill
   * when inactive, the same black pill when selected. Insights / Wishlist chip
   * rows.
   * 'secondary' is the News / Market Watch game chip (Figma 6322:7623): gray-50
   * when inactive, the same black pill when selected.
   * 'soft' is the borderless gray-50 chip used inside empty states (Figma
   * "Scan to add", 3370:4175) — a low-emphasis suggestion, not a toggle, so it
   * ignores `selected`.
   * 'option' is the compact printing/variant chip from the scanner's change-card
   * list (Figma 5085:10859/10861): gray-50 when unselected, purple-500 with a
   * white label when selected. Sized for a dense horizontal rail, not a
   * standalone control.
   * 'brand' is the small purple-500 tag chip with a white 11/600 `chipLabel`
   * (a show post's SELLING / BUYING type). Always filled, so it ignores
   * `selected`; pressable only when `onPress` is set.
   */
  tone?: PillButtonTone;
  /**
   * Label role for the 'filter' / 'filled' chips. 'label' (default) is Label 14;
   * 'caption' is Caption 13 Regular — the Figma "Secondary" filter chip
   * (5938:16830) on Collection / Wishlist / Insights. 'overline' is Regular
   * 12, the Search filter sheet's chips (Figma 6808:13145).
   */
  labelRole?: 'label' | 'caption' | 'overline';
  /**
   * Renders the label in capitals (Figma filter chips read ALL / LIKES / A-Z).
   * Applied to the string, not via `textTransform`: iOS measures the line box
   * from the untransformed text, so capitals clip inside a content-sized pill.
   */
  uppercase?: boolean;
  /**
   * 'filter' / 'filled' / 'secondary' chips only. 'md' (default) pads 16 a
   * side; 'sm' pads 12, the filter sheet's option chips (Figma 6808:13342).
   * 'xs' = 'sm' with 7 vertical padding and no 32 min height (~29pt; Search
   * filter sheet, Figma 6808:13145).
   */
  size?: 'md' | 'sm' | 'xs';
  /**
   * 'filter' chips only: the inactive stroke. 'subtle' (default) is gray-200;
   * 'strong' is gray-900, a black outline on white (the Watchlist chip row).
   */
  outline?: 'subtle' | 'strong';
};

export function PillButton({
  accessibilityLabel,
  label,
  labelRole = 'label',
  leading,
  minWidth,
  onPress,
  outline = 'subtle',
  selected = false,
  size = 'md',
  style,
  testID,
  tone = 'default',
  trailing,
  uppercase = false,
}: PillButtonProps) {
  const theme = useSpotlightTheme();

  const isFilterChip = tone === 'filter' || tone === 'filled' || tone === 'secondary';

  // Figma's chip (5938:13960) has no stroke; the bordered shell made 'filled'
  // chips 2pt larger than designed.
  const containerStyle = tone === 'secondary' || tone === 'filled'
    ? [styles.filterContainer, styles.borderless]
    : isFilterChip
    ? styles.filterContainer
    : tone === 'soft'
      ? styles.softContainer
      : tone === 'option'
        ? styles.optionContainer
        : tone === 'brand'
          ? styles.brandContainer
          : styles.container;
  const sizeStyle = isFilterChip && size !== 'md'
    ? [
        tone === 'filter' ? styles.filterSmall : styles.borderlessSmall,
        size === 'xs' ? (tone === 'filter' ? styles.filterXs : styles.borderlessXs) : null,
      ]
    : null;

  // Figma: chips are Label 14, the compact option chip Caption-medium 13,
  // everything else Body-medium 14.
  const labelStyle = isFilterChip
    ? (labelRole === 'caption'
        ? theme.typography.caption
        : labelRole === 'overline'
          ? theme.typography.overline
          : theme.typography.label)
    : tone === 'option'
      ? theme.typography.captionMedium
      : tone === 'brand'
        ? theme.typography.chipLabel
        : theme.typography.bodyMedium;

  const backgroundColor = tone === 'filter'
    ? (selected ? theme.colors.gray900 : theme.colors.gray0)
    : tone === 'filled'
      ? (selected ? theme.colors.gray900 : theme.colors.gray100)
    : tone === 'secondary'
      ? (selected ? theme.colors.gray900 : theme.colors.gray50)
    : tone === 'soft'
      ? theme.colors.gray50
      : tone === 'option'
        ? (selected ? theme.colors.purple500 : theme.colors.gray50)
        : tone === 'brand'
          ? theme.colors.purple500
          : (selected ? theme.colors.brand : theme.colors.field);

  const borderColor = tone === 'filter'
    ? (selected || outline === 'strong' ? theme.colors.gray900 : theme.colors.gray200)
    : tone === 'filled'
      ? (selected ? theme.colors.gray900 : theme.colors.gray100)
    : tone === 'secondary'
      ? (selected ? theme.colors.gray900 : theme.colors.gray50)
    : tone === 'soft'
      ? 'transparent'
      : tone === 'option'
        ? (selected ? theme.colors.purple500 : theme.colors.gray50)
        : tone === 'brand'
          ? theme.colors.purple500
          : (selected ? theme.colors.brand : theme.colors.outlineSubtle);

  const labelColor = isFilterChip
    ? (selected ? theme.colors.gray0 : theme.colors.gray900)
    : tone === 'soft'
      ? theme.colors.gray900
      : tone === 'option'
        ? (selected ? theme.colors.gray0 : theme.colors.gray900)
        : tone === 'brand'
          ? theme.colors.gray0
          : theme.colors.textPrimary;

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      disabled={tone === 'brand' && !onPress ? true : undefined}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [
        containerStyle,
        sizeStyle,
        {
          minWidth,
          backgroundColor,
          borderColor,
          opacity: pressed ? 0.88 : 1,
        },
        style,
      ]}
    >
      {leading ? <View style={styles.leading}>{leading}</View> : null}
      <Text
        style={[
          labelStyle,
          styles.label,
          {
            color: labelColor,
          },
        ]}
      >
        {uppercase ? label.toUpperCase() : label}
      </Text>
      {trailing ? <View style={styles.leading}>{trailing}</View> : null}
    </Pressable>
  );
}

// Off the spacing scale: Figma's xs chip pads 7 (12/16 Regular label → ~30pt).
const CHIP_XS_PADDING_VERTICAL = 7;

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  // The stroke sits inside the 8pt padding (Figma "Secondary" 6775:16521:
  // 1pt gray-200 stroke, 8/16 padding), so stroked and borderless chips match.
  filterContainer: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    borderWidth: borderWidths.containerRule,
    flexDirection: 'row',
    gap: spacing.xxxs,
    justifyContent: 'center',
    minHeight: 32,
    paddingHorizontal: spacing.sm - borderWidths.containerRule,
    paddingVertical: spacing.xxs - borderWidths.containerRule,
  },
  borderless: {
    borderWidth: 0,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
  },
  borderlessSmall: {
    paddingHorizontal: spacing.xs,
  },
  filterSmall: {
    paddingHorizontal: spacing.xs - borderWidths.containerRule,
  },
  // Figma 6808:13145: 12/7 padding, height from the label alone.
  borderlessXs: {
    minHeight: 0,
    paddingVertical: CHIP_XS_PADDING_VERTICAL,
  },
  filterXs: {
    minHeight: 0,
    paddingVertical: CHIP_XS_PADDING_VERTICAL - borderWidths.containerRule,
  },
  label: {
    textAlign: 'center',
  },
  // Figma empty-state "Scan to add" chip (3370:4175): gray-50 fill, radius 8,
  // 12/6 padding, 8 gap, no stroke. Borderless, so the width is set by the
  // content rather than by a stroked shell.
  softContainer: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    borderWidth: 0,
    flexDirection: 'row',
    gap: spacing.xxs,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
    paddingVertical: 6,
  },
  leading: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Figma scanner "Option Item" (5085:10859): radius 8, 8/4 padding,
  // Caption-medium label — a compact chip that sits in a scrolling rail under
  // a card row.
  optionContainer: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing.xxxs,
    justifyContent: 'center',
    paddingHorizontal: spacing.xxs,
    paddingVertical: spacing.xxxs,
  },
  // Small purple tag chip: 6/2 padding, capsule radius, sized to its label.
  brandContainer: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    borderWidth: 0,
    flexDirection: 'row',
    gap: spacing.xxxs,
    justifyContent: 'center',
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
});
