import { Xmark } from 'iconoir-react-native';
import { Pressable, ScrollView, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { Text } from './scaled-text';
import { useSpotlightTheme } from '../theme';
import { borderWidths, radii, spacing } from '../tokens';

export type AppliedFilterChipItem = {
  id: string;
  label: string;
  /** e.g. "Remove sort Price: Low to High". */
  accessibilityLabel: string;
};

type AppliedFilterChipsProps = {
  chips: readonly AppliedFilterChipItem[];
  onRemove: (chipId: string) => void;
  /** Leading/trailing inset of the scroll content (the page gutter when the row bleeds edge to edge). */
  inset?: number;
  style?: StyleProp<ViewStyle>;
  testID: string;
};

/** Figma 6813:15735 xmark: 16pt, 1.5 stroke, gray400. */
const X_SIZE = 16;
const X_STROKE = 1.5;
/** Figma: 10 / 6 padding from the chip's outer edge; the 1pt stroke sits inside. */
const CHIP_PADDING_H = 10;
const CHIP_PADDING_V = 6;

/**
 * One removable pill per applied filter (Figma 6813:15734 / 15735 / 15738 /
 * 6935:1887): white, gray200 1pt border, pill radius, Overline gray900 label
 * and a gray400 × 8 to its right. Tapping a chip removes just that filter.
 * The row scrolls sideways with chips 8 apart; it renders nothing when empty.
 */
export function AppliedFilterChips({ chips, inset = 0, onRemove, style, testID }: AppliedFilterChipsProps) {
  const theme = useSpotlightTheme();
  if (chips.length === 0) {
    return null;
  }
  return (
    <ScrollView
      contentContainerStyle={[styles.row, { paddingHorizontal: inset }]}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={[styles.scroller, style]}
      testID={testID}
    >
      {chips.map((chip) => (
        <Pressable
          accessibilityLabel={chip.accessibilityLabel}
          accessibilityRole="button"
          key={chip.id}
          onPress={() => onRemove(chip.id)}
          style={({ pressed }) => [
            styles.chip,
            { backgroundColor: theme.colors.gray0, borderColor: theme.colors.gray200, opacity: pressed ? 0.7 : 1 },
          ]}
          testID={`${testID}-${chip.id}`}
        >
          <Text numberOfLines={1} style={[theme.typography.overline, { color: theme.colors.gray900 }]}>
            {chip.label}
          </Text>
          <Xmark color={theme.colors.gray400} height={X_SIZE} strokeWidth={X_STROKE} width={X_SIZE} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  chip: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    borderWidth: borderWidths.containerRule,
    flexDirection: 'row',
    gap: spacing.xxs,
    paddingHorizontal: CHIP_PADDING_H - borderWidths.containerRule,
    paddingVertical: CHIP_PADDING_V - borderWidths.containerRule,
  },
  row: {
    gap: spacing.xxs,
  },
  scroller: {
    flexGrow: 0,
  },
});
