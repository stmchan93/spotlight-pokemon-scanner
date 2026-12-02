import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from './scaled-text';
import { useSpotlightTheme } from '../theme';

export type SegmentedControlItem<T extends string> = {
  label: string;
  value: T;
};

type SegmentedControlProps<T extends string> = {
  /** Segments that render dimmed and ignore presses (e.g. a window with no history yet). */
  disabledValues?: readonly T[];
  items: readonly SegmentedControlItem<T>[];
  onChange: (value: T) => void;
  size?: 'sm' | 'md' | 'lg' | 'scanner';
  testID?: string;
  /**
   * 'inverted' and 'muted' are both gray-100 tracks with a white selected
   * segment; 'muted' has the tighter radius-8 track and radius-6 segment
   * (the search filter sheet's CONDITION, Figma 6797:11920).
   */
  tone?: 'default' | 'inverted' | 'muted';
  value: T;
};

const sizeMetrics = {
  lg: {
    containerPadding: 6,
    minHeight: 50,
    paddingHorizontal: 22,
    paddingVertical: 10,
  },
  sm: {
    containerPadding: 4,
    minHeight: undefined,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  md: {
    containerPadding: 4,
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  scanner: {
    containerPadding: 2,
    minHeight: undefined,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
} as const;

export function SegmentedControl<T extends string>({
  disabledValues,
  items,
  onChange,
  size = 'md',
  testID,
  tone = 'default',
  value,
}: SegmentedControlProps<T>) {
  const theme = useSpotlightTheme();
  const metrics = sizeMetrics[size];
  const shell = tone === 'inverted' || tone === 'muted'
    ? {
        backgroundColor: theme.colors.gray100,
        borderColor: 'transparent' as const,
        borderWidth: 0,
        containerBorderRadius: tone === 'muted' ? theme.radii.sm : 12,
        gap: 0,
        segmentBorderRadius: tone === 'muted' ? 6 : 10,
        selectedBackgroundColor: theme.colors.gray0,
        selectedTextColor: theme.colors.gray900,
        textColor: theme.colors.gray900,
      }
    : {
        backgroundColor: theme.colors.surfaceMuted,
        borderColor: 'transparent' as const,
        borderWidth: 0,
        containerBorderRadius: 999,
        gap: 4,
        segmentBorderRadius: 999,
        selectedBackgroundColor: theme.colors.brand,
        selectedTextColor: theme.colors.textPrimary,
        textColor: theme.colors.textPrimary,
      };

  // Scanner segments are Caption-medium 13 (the frames draw them Medium 13);
  // muted labels are 13, SemiBold selected / Regular not (Figma 6876:4274);
  // md/lg are Body-medium 14 like every other control label.
  const labelStyleFor = (selected: boolean) =>
    tone === 'muted'
      ? (selected ? theme.typography.labelStrong : theme.typography.caption)
      : size === 'scanner'
        ? theme.typography.captionMedium
        : theme.typography.bodyMedium;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: shell.backgroundColor,
          borderColor: shell.borderColor,
          borderCurve: 'continuous',
          borderRadius: shell.containerBorderRadius,
          borderWidth: shell.borderWidth,
          gap: shell.gap,
          padding: metrics.containerPadding,
        },
      ]}
      testID={testID}
    >
      {items.map((item) => {
        const selected = item.value === value;
        const disabled = disabledValues?.includes(item.value) ?? false;
        return (
          <Pressable
            key={item.value}
            accessibilityRole="button"
            accessibilityState={{ disabled, selected }}
            disabled={disabled}
            onPress={() => onChange(item.value)}
            testID={testID ? `${testID}-${String(item.value).toLowerCase()}` : undefined}
            style={({ pressed }) => [
              styles.segment,
              {
                backgroundColor: selected ? shell.selectedBackgroundColor : 'transparent',
                borderCurve: 'continuous',
                borderRadius: shell.segmentBorderRadius,
                opacity: disabled ? 0.4 : pressed ? 0.86 : 1,
                paddingHorizontal: metrics.paddingHorizontal,
                paddingVertical: metrics.paddingVertical,
                ...(metrics.minHeight != null ? { minHeight: metrics.minHeight } : {}),
              },
            ]}
          >
            <Text
              style={[
                labelStyleFor(selected),
                {
                  color: selected ? shell.selectedTextColor : shell.textColor,
                },
              ]}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
  },
  segment: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
});
