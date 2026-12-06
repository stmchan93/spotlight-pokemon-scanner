import { ScrollView, StyleSheet } from 'react-native';

import type { ForYouMode } from '@spotlight/api-client';
import { PillButton, spacing } from '@spotlight/design-system';

import { PageSwipeGuard } from '@/components/page-tab-pager';
import { FOR_YOU_MODE_CHIPS } from '@/features/for-you/for-you-model';

type ForYouModeChipsProps = {
  value: ForYouMode;
  onChange: (mode: ForYouMode) => void;
  testID: string;
};

/** DIPPING · RISING · ALL — same chips as the News game filter; re-sort only. */
export function ForYouModeChips({ value, onChange, testID }: ForYouModeChipsProps) {
  return (
    <PageSwipeGuard testID={testID}>
      <ScrollView
        contentContainerStyle={styles.row}
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
      >
        {FOR_YOU_MODE_CHIPS.map((chip) => (
          <PillButton
            key={chip.value}
            label={chip.label}
            labelRole="caption"
            onPress={() => onChange(chip.value)}
            selected={value === chip.value}
            testID={`${testID}-${chip.value}`}
            tone="filled"
            uppercase
          />
        ))}
      </ScrollView>
    </PageSwipeGuard>
  );
}

const styles = StyleSheet.create({
  row: {
    gap: spacing.xxs,
  },
});
