import { Pressable, StyleSheet, View } from 'react-native';

import { Text, spacing, useSpotlightTheme } from '@spotlight/design-system';

type SearchSectionHeaderProps = {
  title: string;
  /** "(44K RESULTS)"; null shows the title alone. */
  countLabel?: string | null;
  onViewAll?: () => void;
  /**
   * `rail` (default): Label title, Overline VIEW ALL (Figma 6597:5701).
   * `section`: Search's landing sections (Figma 6813:16206) — SemiBold 15
   * title, gray Caption-medium VIEW ALL.
   */
  variant?: 'rail' | 'section';
  testID: string;
};

/**
 * A Search landing section heading (Figma 6597:5701): "SINGLES" in Label, its
 * "(44K RESULTS)" count in gray Caption, and VIEW ALL at the right in Overline.
 * Smaller than `SectionHeader`'s Title sizes, which is why it is its own row.
 */
export function SearchSectionHeader({ title, countLabel = null, onViewAll, variant = 'rail', testID }: SearchSectionHeaderProps) {
  const theme = useSpotlightTheme();
  const isSection = variant === 'section';
  const titleStyle = isSection ? theme.typography.bodyStrong : theme.typography.label;
  const viewAllStyle = isSection
    ? [theme.typography.captionMedium, { color: theme.colors.gray500 }]
    : [theme.typography.overline, { color: theme.colors.gray900 }];
  return (
    <View style={styles.row} testID={testID}>
      <View style={styles.title}>
        <Text style={[titleStyle, { color: theme.colors.gray900 }]}>{title}</Text>
        {countLabel ? (
          <Text
            numberOfLines={1}
            style={[theme.typography.caption, { color: theme.colors.gray500 }]}
            testID={`${testID}-count`}
          >
            {countLabel}
          </Text>
        ) : null}
      </View>
      {onViewAll ? (
        <Pressable
          accessibilityLabel={`View all ${title.toLowerCase()}`}
          accessibilityRole="button"
          hitSlop={spacing.xxs}
          onPress={onViewAll}
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
          testID={`${testID}-view-all`}
        >
          <Text style={viewAllStyle}>VIEW ALL</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: spacing.xxs,
    justifyContent: 'space-between',
  },
  title: {
    alignItems: 'center',
    flexDirection: 'row',
    flexShrink: 1,
    gap: spacing.xxxs,
  },
});
