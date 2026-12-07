import { Pressable, ScrollView, StyleSheet } from 'react-native';

import type { ForYouMode } from '@spotlight/api-client';
import { Text, layout, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { PageSwipeGuard } from '@/components/page-tab-pager';
import { FOR_YOU_MODE_CHIPS } from '@/features/for-you/for-you-model';

type ForYouModeChipsProps = {
  value: ForYouMode;
  onChange: (mode: ForYouMode) => void;
  testID: string;
};

/**
 * DIPPING · RISING · ALL — re-sort only. Styled like Home's chart range pills
 * (Figma 7104:36581): Medium 14, gray-100 selected at radius 8, bare otherwise.
 * Full-bleed: the row scrolls to the screen edge, inset by the page gutter.
 */
export function ForYouModeChips({ value, onChange, testID }: ForYouModeChipsProps) {
  const theme = useSpotlightTheme();
  return (
    <PageSwipeGuard testID={testID}>
      <ScrollView
        contentContainerStyle={styles.row}
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
      >
        {FOR_YOU_MODE_CHIPS.map((chip) => {
          const selected = value === chip.value;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected }}
              key={chip.value}
              onPress={() => onChange(chip.value)}
              style={({ pressed }) => [
                styles.pill,
                selected ? { backgroundColor: theme.colors.gray100, borderRadius: radii.sm } : null,
                pressed ? styles.pressed : null,
              ]}
              testID={`${testID}-${chip.value}`}
            >
              <Text style={[theme.typography.label, { color: selected ? theme.colors.gray900 : theme.colors.gray700 }]}>
                {chip.label.toUpperCase()}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </PageSwipeGuard>
  );
}

const styles = StyleSheet.create({
  row: {
    gap: spacing.xxs,
    paddingHorizontal: layout.pageGutter,
  },
  // Same box selected or not, so switching never shifts the row.
  pill: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xxxs,
  },
  pressed: {
    opacity: 0.88,
  },
});
