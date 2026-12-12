import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  Button,
  PillButton,
  SectionEyebrowHeader,
  SheetHeader,
  SheetSurface,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import type { EventFilterOption } from '@/features/events/components/event-filter-sheet';
import type { EventFilters } from '@/features/events/hooks/use-event-filters';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

const LIST_MAX_HEIGHT = 420;

type AllShowsFilterSheetProps = {
  visible: boolean;
  onClose: () => void;
  filters: EventFilters;
  /** From `useEventToggles`; guests get LOCATION and DATE only. */
  toggles: {
    isGuest: boolean;
    savedOnly: boolean;
    pastOnly: boolean;
    toggleSaved: () => void;
    togglePast: () => void;
  };
  testID: string;
};

/**
 * All Shows' filter-list sheet: LOCATION and DATE picks plus SAVED / PAST
 * SHOWS toggles (the old chip row's filters, moved off the page). Applied on tap.
 */
export function AllShowsFilterSheet({ visible, onClose, filters, toggles, testID }: AllShowsFilterSheetProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();

  const optionChips = (
    name: 'location' | 'date',
    options: readonly EventFilterOption[],
    selected: string,
    onSelect: (value: string) => void,
  ) => (
    <View style={styles.chips}>
      {options.map((option) => (
        <PillButton
          key={option.value}
          label={option.label}
          labelRole="caption"
          onPress={() => {
            capturePostHogEvent(AnalyticsEvent.eventsFilterTapped, { filter: name });
            onSelect(option.value);
          }}
          selected={option.value === selected}
          size="sm"
          testID={`${testID}-${name}-${option.value}`}
          tone="filter"
          uppercase
        />
      ))}
    </View>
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
              <SectionEyebrowHeader title="Location" />
              {optionChips('location', filters.regionOptions, filters.region, filters.setRegion)}
            </View>
            <View style={styles.section}>
              <SectionEyebrowHeader title="Date" />
              {optionChips('date', filters.dateOptions, filters.activeDate, filters.setDate)}
            </View>
            {toggles.isGuest ? null : (
              <View style={styles.section}>
                <SectionEyebrowHeader title="Shows" />
                <View style={styles.chips}>
                  <PillButton
                    label="SAVED"
                    labelRole="caption"
                    onPress={() => {
                      capturePostHogEvent(AnalyticsEvent.eventsFilterTapped, { filter: 'saved', on: !toggles.savedOnly });
                      toggles.toggleSaved();
                    }}
                    selected={toggles.savedOnly}
                    size="sm"
                    testID={`${testID}-saved`}
                    tone="filter"
                  />
                  <PillButton
                    label="PAST SHOWS"
                    labelRole="caption"
                    onPress={() => {
                      capturePostHogEvent(AnalyticsEvent.eventsFilterTapped, { filter: 'past', on: !toggles.pastOnly });
                      toggles.togglePast();
                    }}
                    selected={toggles.pastOnly}
                    size="sm"
                    testID={`${testID}-past`}
                    tone="filter"
                  />
                </View>
              </View>
            )}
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
