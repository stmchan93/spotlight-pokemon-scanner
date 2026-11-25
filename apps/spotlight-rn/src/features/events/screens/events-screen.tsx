import { useRouter } from 'expo-router';
import { NavArrowDown } from 'iconoir-react-native';
import { useCallback, useMemo, useState, type RefObject } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { SpotlightEvent } from '@spotlight/api-client';
import {
  PillButton,
  SkeletonBlock,
  StateCard,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { useGuestGate } from '@/features/auth/use-guest-gate';
import { EventFilterSheet, type EventFilterOption } from '@/features/events/components/event-filter-sheet';
import { EventListCard } from '@/features/events/components/event-list-card';
import { eventRegion, eventRegions, formatEventDateRange } from '@/features/events/event-format';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { useSavedEvents } from '@/features/events/saved-events-store';
import { tabBarBottomFadeHeight } from '@/lib/tab-bar-insets';
import {
  AnimatedScrollView,
  PageSwipeGuard,
  type CollapsiblePageProps,
  type CollapsibleScrollTarget,
} from '@/components/page-tab-pager';

const ALL = 'all';
const ARROW_SIZE = 14;

type OpenSheet = 'location' | 'date' | null;

type EventsPageProps = {
  page: CollapsiblePageProps;
  scrollRef?: RefObject<CollapsibleScrollTarget | null>;
  /** Prefix for every testID; the scroller is `${testID}-scroll`. */
  testID?: string;
};

/**
 * EVENTS (Figma 6771:13741): one chip row — LOCATION and DATE dropdowns, then
 * SAVED and PAST EVENTS toggles — over the show list. Guests get upcoming only
 * (owner, 2026-11-21), so no SAVED or PAST EVENTS.
 */
export function EventsPage({ page, scrollRef, testID = 'events' }: EventsPageProps) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const { events, failed, refresh } = useSpotlightEvents();
  const { isSaved, savedIds, toggle } = useSavedEvents();
  const { isGuest } = useGuestGate();
  const [region, setRegion] = useState<string>(ALL);
  const [date, setDate] = useState<string>(ALL);
  const [savedOnlyChoice, setSavedOnly] = useState(false);
  const savedOnly = !isGuest && savedOnlyChoice;
  const [pastOnlyChoice, setPastOnly] = useState(false);
  const pastOnly = !isGuest && pastOnlyChoice;
  const [openSheet, setOpenSheet] = useState<OpenSheet>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Upcoming or past, then saved: the pool the dropdowns pick from.
  const pool = useMemo(
    () =>
      events.filter(
        (event) => (pastOnly ? event.status === 'past' : event.status !== 'past') && (!savedOnly || savedIds.has(event.id)),
      ),
    [events, pastOnly, savedIds, savedOnly],
  );
  // Locations come from the whole feed, so the list doesn't change under the chip.
  const regionOptions = useMemo<EventFilterOption[]>(
    () => [{ value: ALL, label: 'All locations' }, ...eventRegions(events)],
    [events],
  );
  const inRegion = useMemo(
    () => (region === ALL ? pool : pool.filter((event) => eventRegion(event)?.value === region)),
    [pool, region],
  );
  // One option per show date in the current location, in feed order.
  const dateOptions = useMemo<EventFilterOption[]>(() => {
    const seen = new Map<string, EventFilterOption>();
    for (const event of inRegion) {
      if (!seen.has(event.startDate)) {
        seen.set(event.startDate, { value: event.startDate, label: formatEventDateRange(event) });
      }
    }
    return [{ value: ALL, label: 'All dates' }, ...seen.values()];
  }, [inRegion]);
  // A picked date that left the pool (location or past changed) stops filtering.
  const activeDate = dateOptions.some((option) => option.value === date) ? date : ALL;
  const rows = useMemo(
    () => (activeDate === ALL ? inRegion : inRegion.filter((event) => event.startDate === activeDate)),
    [activeDate, inRegion],
  );

  const regionLabel = region === ALL ? 'Location' : regionOptions.find((option) => option.value === region)?.label ?? 'Location';
  const dateLabel = activeDate === ALL ? 'Date' : dateOptions.find((option) => option.value === activeDate)?.label ?? 'Date';

  const openEvent = useCallback(
    (event: SpotlightEvent) => router.push({ pathname: '/events/[eventId]', params: { eventId: event.id } } as never),
    [router],
  );

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  }, [refresh]);

  const arrow = (active: boolean) => (
    <NavArrowDown
      color={active ? theme.colors.gray0 : theme.colors.gray900}
      height={ARROW_SIZE}
      strokeWidth={1.5}
      width={ARROW_SIZE}
    />
  );

  const renderList = () => {
    if (events.length === 0) {
      if (failed) {
        return (
          <StateCard
            actionLabel="Try again"
            message="Check your connection and try again."
            onActionPress={() => void refresh()}
            testID={`${testID}-error`}
            title="Couldn't load events"
          />
        );
      }
      return (
        <View style={[styles.list, styles.padded]} testID={`${testID}-loading`}>
          {[0, 1, 2].map((key) => (
            <SkeletonBlock key={key} height={143} radius={radii.sm} width="100%" />
          ))}
        </View>
      );
    }
    if (rows.length === 0) {
      const empty = savedOnly
        ? { id: 'saved-empty', title: 'No saved events', message: 'Tap the heart on a show to keep it here.' }
        : pastOnly
          ? { id: 'past-empty', title: 'No past events', message: 'Shows that have wrapped will show up here.' }
          : { id: 'upcoming-empty', title: 'No upcoming events', message: 'New shows are announced here first.' };
      return (
        <View style={styles.padded}>
          <StateCard message={empty.message} testID={`${testID}-${empty.id}`} title={empty.title} />
        </View>
      );
    }
    return (
      <View style={styles.list}>
        {rows.map((event) => (
          <EventListCard
            key={event.id}
            event={event}
            onPress={() => openEvent(event)}
            onToggleSaved={isGuest ? undefined : () => toggle(event.id)}
            saved={isSaved(event.id)}
          />
        ))}
      </View>
    );
  };

  return (
    <AnimatedScrollView
      // `automatic`, like the other hub pages: the pager's top math assumes UIKit's inset.
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[
        page.contentContainerStyle,
        { backgroundColor: theme.colors.gray0, paddingBottom: tabBarBottomFadeHeight },
      ]}
      keyboardShouldPersistTaps="handled"
      onScroll={page.onScroll}
      ref={scrollRef as unknown as RefObject<ScrollView>}
      refreshControl={
        <RefreshControl
          onRefresh={handleRefresh}
          progressViewOffset={page.progressViewOffset}
          refreshing={refreshing}
          testID={`${testID}-refresh`}
          tintColor={theme.colors.gray400}
        />
      }
      scrollEventThrottle={page.scrollEventThrottle}
      scrollToOverflowEnabled={page.scrollToOverflowEnabled}
      showsVerticalScrollIndicator={false}
      testID={`${testID}-scroll`}
    >
      {/* Guarded so dragging the chips scrolls the row, not the pagers. */}
      <PageSwipeGuard>
        <ScrollView
          contentContainerStyle={[styles.chips, { paddingHorizontal: layout.pageGutter }]}
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          testID={`${testID}-filters`}
        >
          <PillButton
            accessibilityLabel={`Location, ${regionLabel}`}
            label={regionLabel.toUpperCase()}
            labelRole="caption"
            onPress={() => setOpenSheet('location')}
            selected={region !== ALL}
            testID={`${testID}-filter-location`}
            tone="filled"
            trailing={arrow(region !== ALL)}
          />
          <PillButton
            accessibilityLabel={`Date, ${dateLabel}`}
            label={dateLabel.toUpperCase()}
            labelRole="caption"
            onPress={() => setOpenSheet('date')}
            selected={activeDate !== ALL}
            testID={`${testID}-filter-date`}
            tone="filled"
            trailing={arrow(activeDate !== ALL)}
          />
          {isGuest ? null : (
            <>
              <PillButton
                label="SAVED"
                labelRole="caption"
                onPress={() => setSavedOnly((value) => !value)}
                selected={savedOnly}
                testID={`${testID}-filter-saved`}
                tone="filled"
              />
              <PillButton
                label="PAST EVENTS"
                labelRole="caption"
                onPress={() => setPastOnly((value) => !value)}
                selected={pastOnly}
                testID={`${testID}-filter-past`}
                tone="filled"
              />
            </>
          )}
        </ScrollView>
      </PageSwipeGuard>
      <View style={[styles.listArea, { backgroundColor: theme.colors.gray50 }]}>{renderList()}</View>
      <EventFilterSheet
        onClose={() => setOpenSheet(null)}
        onSelect={(value) => {
          setRegion(value);
          setOpenSheet(null);
        }}
        options={regionOptions}
        selected={region}
        testID={`${testID}-location-sheet`}
        title="Location"
        visible={openSheet === 'location'}
      />
      <EventFilterSheet
        onClose={() => setOpenSheet(null)}
        onSelect={(value) => {
          setDate(value);
          setOpenSheet(null);
        }}
        options={dateOptions}
        selected={activeDate}
        testID={`${testID}-date-sheet`}
        title="Date"
        visible={openSheet === 'date'}
      />
    </AnimatedScrollView>
  );
}

const STANDALONE_SCROLL_THROTTLE = 16;

/**
 * The Events page on its own, for the dev screen host and the legacy `/events`
 * tab route until it redirects to `/social?tab=events`.
 */
export function EventsScreen() {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const page = useMemo<CollapsiblePageProps>(
    () => ({
      contentContainerStyle: { minHeight: 0, paddingTop: 0 },
      onScroll: () => undefined,
      progressViewOffset: 0,
      scrollEventThrottle: STANDALONE_SCROLL_THROTTLE,
      scrollToOverflowEnabled: false,
    }),
    [],
  );
  return (
    // iOS: the scroller's `automatic` inset already clears the status bar.
    <View style={[styles.root, { backgroundColor: theme.colors.gray0, paddingTop: Platform.OS === 'ios' ? 0 : insets.top }]}>
      <EventsPage page={page} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  chips: {
    gap: spacing.xxs,
    paddingVertical: spacing.md,
  },
  listArea: {
    flexGrow: 1,
    paddingVertical: spacing.xxxs,
  },
  padded: {
    paddingHorizontal: layout.pageGutter,
  },
  list: {
    gap: spacing.xxxs,
  },
});
