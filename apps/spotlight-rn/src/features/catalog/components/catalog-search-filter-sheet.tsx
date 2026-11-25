import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { gameDisplayName, type CardGame } from '@spotlight/api-client';
import { PillButton, SectionHeader, Text, layout, spacing, useSpotlightTheme } from '@spotlight/design-system';

import {
  CATALOG_SEARCH_FILTER_OPTIONS,
  SEALED_FILTER,
  type CatalogSearchFilter,
} from '@/features/catalog/catalog-search-filter';
import { CatalogSearchFilterChips } from '@/features/catalog/components/catalog-search-filter-chips';
import type { CatalogSearchScope } from '@/features/catalog/hooks/use-catalog-card-search';
import { InsightsBottomSheet } from '@/features/insights/components/insights-bottom-sheet';

// SEALED is its own results tab, so the sheet filters cards by rarity only.
const RARITY_OPTIONS = CATALOG_SEARCH_FILTER_OPTIONS.filter((option) => option.value !== SEALED_FILTER);

export type SearchFilters = { game: CatalogSearchScope; rarity: CatalogSearchFilter | null };

type CatalogSearchFilterSheetProps = {
  visible: boolean;
  /** The committed filters: the draft resets to them each time the sheet opens. */
  active: SearchFilters;
  games: readonly CardGame[];
  onApply: (filters: SearchFilters) => void;
  onClose: () => void;
  testID?: string;
};

/**
 * Search's filter button (Figma 6775:18826) opens this: GAME (ALL or one
 * game; it replaced the game chip row) and RARITY. A draft until APPLY;
 * CANCEL and the backdrop discard it. Same CANCEL / title / APPLY header as
 * the Insights "Filter By" sheet.
 */
export function CatalogSearchFilterSheet({
  visible,
  active,
  games,
  onApply,
  onClose,
  testID = 'search-filter-sheet',
}: CatalogSearchFilterSheetProps) {
  const theme = useSpotlightTheme();
  const [draft, setDraft] = useState<SearchFilters>(active);

  useEffect(() => {
    if (visible) {
      setDraft(active);
    }
  }, [active, visible]);

  const toggle = (filter: CatalogSearchFilter) =>
    setDraft((current) => ({ ...current, rarity: current.rarity === filter ? null : filter }));
  const gameOptions: readonly CatalogSearchScope[] = ['all', ...games];

  return (
    <InsightsBottomSheet
      header={
        <View style={styles.headerRow}>
          <Pressable
            accessibilityLabel="Cancel"
            accessibilityRole="button"
            hitSlop={8}
            onPress={onClose}
            style={styles.headerActionLeading}
            testID={`${testID}-cancel`}
          >
            <Text style={[theme.typography.labelStrong, { color: theme.colors.gray600 }]}>CANCEL</Text>
          </Pressable>
          <Text style={[theme.typography.titleSmall, styles.title, { color: theme.colors.gray900 }]}>
            Filters
          </Text>
          <Pressable
            accessibilityLabel="Apply"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => onApply(draft)}
            style={styles.headerActionTrailing}
            testID={`${testID}-apply`}
          >
            <Text style={[theme.typography.labelStrong, { color: theme.colors.purple500 }]}>APPLY</Text>
          </Pressable>
        </View>
      }
      onClose={onClose}
      testID={testID}
      visible={visible}
    >
      <View style={styles.body}>
        <View style={styles.group}>
          <SectionHeader size="compact" title="GAME" uppercase />
          <View style={styles.chips}>
            {gameOptions.map((option) => (
              <PillButton
                key={option}
                label={option === 'all' ? 'All' : gameDisplayName(option)}
                labelRole="caption"
                onPress={() => setDraft((current) => ({ ...current, game: option }))}
                selected={draft.game === option}
                testID={`${testID}-game-${option}`}
                tone="filled"
                uppercase
              />
            ))}
          </View>
        </View>
        <View style={styles.group}>
          <SectionHeader size="compact" title="RARITY" uppercase />
          <View style={styles.chips}>
            <CatalogSearchFilterChips
              activeFilter={draft.rarity}
              onToggle={toggle}
              options={RARITY_OPTIONS}
              testIDPrefix={testID}
            />
          </View>
        </View>
      </View>
    </InsightsBottomSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: spacing.lg,
    paddingBottom: spacing.sm,
    paddingHorizontal: layout.pageGutter,
    paddingTop: spacing.lg,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xxs,
  },
  group: {
    gap: spacing.xs,
  },
  headerActionLeading: {
    alignItems: 'flex-start',
    minWidth: 56,
  },
  headerActionTrailing: {
    alignItems: 'flex-end',
    minWidth: 56,
  },
  headerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingHorizontal: layout.pageGutter,
  },
  title: {
    flex: 1,
    textAlign: 'center',
  },
});
