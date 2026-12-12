import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CARD_GAMES, gameDisplayName, type TrendingDirection, type TrendingWindow } from '@spotlight/api-client';
import {
  Button,
  PillButton,
  SectionEyebrowHeader,
  SheetHeader,
  SheetSurface,
  Text,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import type { GameFilter } from '@/features/market/components/game-filter-chips';
import { TRENDING_DIRECTION_TABS, TRENDING_WINDOW_CHIPS } from '@/features/market/trending-model';

const LIST_MAX_HEIGHT = 420;
const GAME_OPTIONS: GameFilter[] = [null, ...CARD_GAMES];

type TrendingFilterSheetProps = {
  visible: boolean;
  onClose: () => void;
  direction: TrendingDirection;
  onDirectionChange: (value: TrendingDirection) => void;
  window: TrendingWindow;
  onWindowChange: (value: TrendingWindow) => void;
  game: GameFilter;
  onGameChange: (value: GameFilter) => void;
  /** "Updated today"; hidden when null. */
  updatedCaption?: string | null;
  testID: string;
};

/**
 * Trending's filter-list sheet (Figma 7037:20029 moves these off the page):
 * RISING / FALLING, the window and the game. Applied on tap.
 */
export function TrendingFilterSheet({
  visible,
  onClose,
  direction,
  onDirectionChange,
  window,
  onWindowChange,
  game,
  onGameChange,
  updatedCaption,
  testID,
}: TrendingFilterSheetProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();

  const chip = (key: string, label: string, selected: boolean, onPress: () => void) => (
    <PillButton
      key={key}
      label={label}
      labelRole="caption"
      onPress={onPress}
      selected={selected}
      size="sm"
      testID={`${testID}-${key}`}
      tone="filter"
      uppercase
    />
  );

  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible={visible}>
      <View style={styles.overlay}>
        <Pressable
          accessibilityLabel="Close filters"
          accessibilityRole="button"
          onPress={onClose}
          style={[styles.backdrop, { backgroundColor: theme.colors.sheetScrim }]}
          testID={`${testID}-backdrop`}
        />
        <SheetSurface style={{ paddingBottom: Math.max(insets.bottom, spacing.md) }} testID={testID}>
          <SheetHeader title="Filters" />
          <ScrollView contentContainerStyle={styles.sections} style={styles.list}>
            <View style={styles.section}>
              <SectionEyebrowHeader title="Trend" />
              <View style={styles.chips}>
                {TRENDING_DIRECTION_TABS.map((tab) =>
                  chip(`direction-${tab.value}`, tab.label, direction === tab.value, () => onDirectionChange(tab.value)))}
              </View>
            </View>
            <View style={styles.section}>
              <SectionEyebrowHeader title="Range" />
              <View style={styles.chips}>
                {TRENDING_WINDOW_CHIPS.map((option) =>
                  chip(`range-${option.value}`, option.label, window === option.value, () => onWindowChange(option.value)))}
              </View>
            </View>
            <View style={styles.section}>
              <SectionEyebrowHeader title="Game" />
              <View style={styles.chips}>
                {GAME_OPTIONS.map((option) =>
                  chip(`game-${option ?? 'all'}`, option ? gameDisplayName(option) : 'All', game === option, () => onGameChange(option)))}
              </View>
            </View>
            {updatedCaption ? (
              <Text style={[theme.typography.overline, { color: theme.colors.gray600 }]} testID={`${testID}-updated`}>
                {updatedCaption}
              </Text>
            ) : null}
          </ScrollView>
          <Button label="Done" onPress={onClose} size="lg" testID={`${testID}-done`} variant="dark" />
        </SheetSurface>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xxs,
  },
  list: {
    marginBottom: spacing.md,
    maxHeight: LIST_MAX_HEIGHT,
  },
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  section: {
    gap: spacing.xxs,
  },
  sections: {
    gap: spacing.md,
  },
});
