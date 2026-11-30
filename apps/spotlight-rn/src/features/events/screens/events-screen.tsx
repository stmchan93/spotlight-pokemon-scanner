import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState, type RefObject } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { SpotlightEvent } from '@spotlight/api-client';
import {
  SkeletonBlock,
  StateCard,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { EventFilterChips } from '@/features/events/components/event-filter-chips';
import { EventListCard } from '@/features/events/components/event-list-card';
import { matchesEventToggles, useEventToggles } from '@/features/events/event-toggles';
import { useEventFilters } from '@/features/events/hooks/use-event-filters';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { useSavedEvents } from '@/features/events/saved-events-store';
import { tabBarBottomFadeHeight } from '@/lib/tab-bar-insets';
import {
  AnimatedScrollView,
  PageSwipeGuard,
  type CollapsiblePageProps,
  type CollapsibleScrollTarget,
} from '@/components/page-tab-pager';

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
  const { savedIds } = useSavedEvents();
  const toggles = useEventToggles();
  const { savedOnly, pastOnly } = toggles;
  const [refreshing, setRefreshing] = useState(false);

  // Upcoming or past, then saved: the pool the dropdowns pick from.
  const pool = useMemo(
    () => events.filter((event) => matchesEventToggles(event, { savedOnly, pastOnly }, savedIds, 'upcoming')),
    [events, pastOnly, savedIds, savedOnly],
  );
  const filters = useEventFilters(pool, events);
  const { rows } = filters;

  const openEvent = useCallback(
    (event: SpotlightEvent) => router.push({ pathname: '/events/[eventId]', params: { eventId: event.id } } as never),
    [router],
  );

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  }, [refresh]);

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
        ? { id: 'saved-empty', title: 'No saved events', message: 'Open a show and tap its heart to keep it here.' }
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
          <EventListCard key={event.id} event={event} onPress={() => openEvent(event)} />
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
        <EventFilterChips
          contentContainerStyle={[styles.chips, { paddingHorizontal: layout.pageGutter }]}
          filters={filters}
          testID={testID}
          toggles={toggles}
        />
      </PageSwipeGuard>
      <View style={[styles.listArea, { backgroundColor: theme.colors.gray50 }]}>{renderList()}</View>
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
