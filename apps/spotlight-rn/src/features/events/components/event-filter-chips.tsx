import { NavArrowDown } from 'iconoir-react-native';
import { useState } from 'react';
import { ScrollView, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { PillButton, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { EventFilterSheet } from '@/features/events/components/event-filter-sheet';
import { ALL_EVENTS_FILTER, type EventFilters } from '@/features/events/hooks/use-event-filters';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';

const ARROW_SIZE = 14;

type EventFilterChipsProps = {
  filters: EventFilters;
  /** From `useEventToggles`; guests get LOCATION and DATE only. */
  toggles: {
    isGuest: boolean;
    savedOnly: boolean;
    pastOnly: boolean;
    toggleSaved: () => void;
    togglePast: () => void;
  };
  /** The row is `${testID}-filters`, each chip `${testID}-filter-<name>`, the sheets `${testID}-<name>-sheet`. */
  testID: string;
  contentContainerStyle?: StyleProp<ViewStyle>;
};

/**
 * LOCATION ▾ · DATE ▾ · SAVED · PAST EVENTS (Figma 6813:14257), one scrolling
 * row with its two pick sheets. White chips on a gray-200 stroke, black when on.
 */
export function EventFilterChips({ filters, toggles, testID, contentContainerStyle }: EventFilterChipsProps) {
  const theme = useSpotlightTheme();
  const [openSheet, setOpenSheet] = useState<'location' | 'date' | null>(null);
  const regionOn = filters.region !== ALL_EVENTS_FILTER;
  const dateOn = filters.activeDate !== ALL_EVENTS_FILTER;

  const arrow = (active: boolean) => (
    <NavArrowDown
      color={active ? theme.colors.gray0 : theme.colors.gray900}
      height={ARROW_SIZE}
      strokeWidth={1.5}
      width={ARROW_SIZE}
    />
  );

  return (
    <>
      <ScrollView
        contentContainerStyle={[styles.row, contentContainerStyle]}
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        testID={`${testID}-filters`}
      >
        <PillButton
          accessibilityLabel={`Location, ${filters.regionLabel}`}
          label={filters.regionLabel}
          labelRole="caption"
          onPress={() => {
            capturePostHogEvent(AnalyticsEvent.eventsFilterTapped, { filter: 'location' });
            setOpenSheet('location');
          }}
          selected={regionOn}
          size="sm"
          testID={`${testID}-filter-location`}
          tone="filter"
          trailing={arrow(regionOn)}
          uppercase
        />
        <PillButton
          accessibilityLabel={`Date, ${filters.dateLabel}`}
          label={filters.dateLabel}
          labelRole="caption"
          onPress={() => {
            capturePostHogEvent(AnalyticsEvent.eventsFilterTapped, { filter: 'date' });
            setOpenSheet('date');
          }}
          selected={dateOn}
          size="sm"
          testID={`${testID}-filter-date`}
          tone="filter"
          trailing={arrow(dateOn)}
          uppercase
        />
        {toggles.isGuest ? null : (
          <>
            <PillButton
              label="SAVED"
              labelRole="caption"
              onPress={() => {
                capturePostHogEvent(AnalyticsEvent.eventsFilterTapped, { filter: 'saved', on: !toggles.savedOnly });
                toggles.toggleSaved();
              }}
              selected={toggles.savedOnly}
              size="sm"
              testID={`${testID}-filter-saved`}
              tone="filter"
            />
            <PillButton
              label="PAST EVENTS"
              labelRole="caption"
              onPress={() => {
                capturePostHogEvent(AnalyticsEvent.eventsFilterTapped, { filter: 'past', on: !toggles.pastOnly });
                toggles.togglePast();
              }}
              selected={toggles.pastOnly}
              size="sm"
              testID={`${testID}-filter-past`}
              tone="filter"
            />
          </>
        )}
      </ScrollView>
      <EventFilterSheet
        onClose={() => setOpenSheet(null)}
        onSelect={(value) => {
          filters.setRegion(value);
          setOpenSheet(null);
        }}
        options={filters.regionOptions}
        selected={filters.region}
        testID={`${testID}-location-sheet`}
        title="Location"
        visible={openSheet === 'location'}
      />
      <EventFilterSheet
        onClose={() => setOpenSheet(null)}
        onSelect={(value) => {
          filters.setDate(value);
          setOpenSheet(null);
        }}
        options={filters.dateOptions}
        selected={filters.activeDate}
        testID={`${testID}-date-sheet`}
        title="Date"
        visible={openSheet === 'date'}
      />
    </>
  );
}

const styles = StyleSheet.create({
  // 12 above and below the chip row on every Events surface; callers add only horizontal padding.
  row: {
    gap: spacing.xxs,
    paddingVertical: spacing.xs,
  },
});
