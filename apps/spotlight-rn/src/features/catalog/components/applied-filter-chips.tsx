import { Xmark } from 'iconoir-react-native';
import { Pressable, ScrollView, StyleSheet } from 'react-native';

import { Text, borderWidths, layout, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import type { AppliedFilterChip } from '@/features/catalog/search-filters';

const X_SIZE = 16;
/** Search's outlined pill (applied filters, recent and trending searches): 10 / 6 from the edge, stroke inside. */
export const SEARCH_CHIP_PADDING = { horizontal: 10, vertical: 6 } as const;

type AppliedFilterChipsProps = {
  chips: readonly AppliedFilterChip[];
  onRemove: (chipId: string) => void;
  testID: string;
};

/**
 * The filters on a search, under the field (Figma 6813:15734): one white
 * outlined pill per filter, each with an × that removes just that filter.
 */
export function AppliedFilterChips({ chips, onRemove, testID }: AppliedFilterChipsProps) {
  const theme = useSpotlightTheme();
  if (chips.length === 0) {
    return null;
  }
  return (
    <ScrollView
      contentContainerStyle={styles.row}
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={styles.scroller}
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
          <Text style={[theme.typography.overline, { color: theme.colors.gray900 }]}>{chip.label}</Text>
          <Xmark color={theme.colors.gray500} height={X_SIZE} strokeWidth={1.5} width={X_SIZE} />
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
    paddingHorizontal: SEARCH_CHIP_PADDING.horizontal - borderWidths.containerRule,
    paddingVertical: SEARCH_CHIP_PADDING.vertical - borderWidths.containerRule,
  },
  row: {
    gap: spacing.xxs,
    paddingHorizontal: layout.pageGutter,
  },
  scroller: {
    flexGrow: 0,
  },
});
