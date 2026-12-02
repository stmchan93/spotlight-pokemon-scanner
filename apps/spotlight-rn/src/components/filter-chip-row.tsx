import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { PillButton } from '@spotlight/design-system';

export type FilterChipItem<Key extends string> = {
  key: Key;
  label: string;
  accessibilityLabel?: string;
  /** Glyph before the label; gets the chip's selected state for its colour. */
  leading?: (selected: boolean) => ReactNode;
  trailing?: (selected: boolean) => ReactNode;
};

type FilterChipRowProps<Key extends string> = {
  items: readonly FilterChipItem<Key>[];
  activeKey: Key;
  onChange: (next: Key) => void;
  /** Leading/trailing scroll inset (the Collection page's 16 by default). */
  inset?: number;
  style?: StyleProp<ViewStyle>;
  /** Each chip is `${testID}-${key}`. */
  testID: string;
};

/** The Collection page's single-select chip rail: uppercase caption pills, black when selected. */
export function FilterChipRow<Key extends string>({
  items,
  activeKey,
  onChange,
  inset = DEFAULT_INSET,
  style,
  testID,
}: FilterChipRowProps<Key>) {
  return (
    <ScrollView
      contentContainerStyle={inset === DEFAULT_INSET ? styles.scrollContent : { paddingHorizontal: inset }}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={style}
      testID={testID}
    >
      <View style={styles.chipRow}>
        {items.map((item) => {
          const isActive = activeKey === item.key;
          return (
            <PillButton
              accessibilityLabel={item.accessibilityLabel}
              key={item.key}
              label={item.label}
              labelRole="caption"
              leading={item.leading?.(isActive)}
              onPress={() => onChange(item.key)}
              // Same chip as the Watchlist / Events / Search filters (Figma 6813:14278).
              outline="strong"
              selected={isActive}
              size="sm"
              testID={`${testID}-${item.key}`}
              tone="filter"
              trailing={item.trailing?.(isActive)}
              uppercase
            />
          );
        })}
      </View>
    </ScrollView>
  );
}

const DEFAULT_INSET = 16;

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: DEFAULT_INSET,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
  },
});
