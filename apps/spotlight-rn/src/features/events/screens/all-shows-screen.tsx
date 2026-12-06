import { useRouter } from 'expo-router';
import { FilterList } from 'iconoir-react-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { SpotlightEvent } from '@spotlight/api-client';
import {
  Button,
  CenteredToolbar,
  CountBadge,
  GlassNavBubble,
  SkeletonBlock,
  StateCard,
  glassNavBubbleGlyphSize,
  glassNavBubbleGlyphStrokeWidth,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { ChromeBackButton } from '@/components/chrome-back-button';
import { AllShowsFilterSheet } from '@/features/events/components/all-shows-filter-sheet';
import { ShowSections } from '@/features/events/components/show-sections';
import { useEventToggles } from '@/features/events/event-toggles';
import { ALL_EVENTS_FILTER, useEventFilters } from '@/features/events/hooks/use-event-filters';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { useSavedEvents } from '@/features/events/saved-events-store';
import { formatResultsCount, splitShows } from '@/features/events/show-sections';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';

/** Compact rows per SHOW MORE page (Figma 7073:25805 draws 5). */
export const ALL_SHOWS_PAGE_SIZE = 5;
const SHOW_MORE_HEIGHT = 32;
// Same corner overhang as Search's filter badge.
const BADGE_OVERHANG = -6;
const SKELETON_HERO_HEIGHT = 370;
const SKELETON_ROW_HEIGHT = 96;

type AllShowsScreenProps = {
  onBack: () => void;
  /** Open on SAVED and/or PAST (Profile and PAST SHOWS' VIEW ALL). */
  initialSavedOnly?: boolean;
  initialPastOnly?: boolean;
  testID?: string;
};

/**
 * ALL SHOWS (Figma 7073:25635), VIEW ALL from the SHOW tabs: centred toolbar
 * with the result count and a filter sheet, the hero, compact rows paged by
 * SHOW MORE, then the PAST SHOWS rail. PAST on lists past shows instead.
 */
export function AllShowsScreen({ onBack, initialSavedOnly = false, initialPastOnly = false, testID = 'all-shows' }: AllShowsScreenProps) {
  const theme = useSpotlightTheme();
  const insets = useSafeAreaInsets();
  const bottomPadding = usePageBottomPadding();
  const router = useRouter();
  const { events, failed, refresh } = useSpotlightEvents();
  const { savedIds } = useSavedEvents();
  const toggles = useEventToggles({ savedOnly: initialSavedOnly, pastOnly: initialPastOnly });
  const { savedOnly, pastOnly, isGuest } = toggles;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pages, setPages] = useState(1);

  const pool = useMemo(
    () => (savedOnly ? events.filter((event) => savedIds.has(event.id)) : events),
    [events, savedIds, savedOnly],
  );
  const filters = useEventFilters(pool, events);
  const { hero, upcoming, past } = useMemo(() => splitShows(filters.rows), [filters.rows]);
  // PAST on: past shows as rows, no hero or rail. Guests never see past shows.
  const listed = pastOnly ? past : upcoming;
  const lead = pastOnly ? null : hero;
  const count = listed.length + (lead ? 1 : 0);
  const visibleRows = listed.slice(0, pages * ALL_SHOWS_PAGE_SIZE);
  const filterCount =
    (filters.region !== ALL_EVENTS_FILTER ? 1 : 0) +
    (filters.activeDate !== ALL_EVENTS_FILTER ? 1 : 0) +
    (savedOnly ? 1 : 0) +
    (pastOnly ? 1 : 0);

  // A filter change starts the list over.
  useEffect(() => setPages(1), [filters.rows, pastOnly]);

  const openEvent = useCallback(
    (event: SpotlightEvent) => router.push({ pathname: '/events/[eventId]', params: { eventId: event.id } } as never),
    [router],
  );

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  }, [refresh]);

  const renderBody = () => {
    if (events.length === 0) {
      if (failed) {
        return (
          <View style={styles.padded}>
            <StateCard
              actionLabel="Try again"
              message="Check your connection and try again."
              onActionPress={() => void refresh()}
              testID={`${testID}-error`}
              title="Couldn't load events"
            />
          </View>
        );
      }
      return (
        <View style={[styles.padded, styles.skeleton]} testID={`${testID}-loading`}>
          <SkeletonBlock height={SKELETON_HERO_HEIGHT} radius={radii.sm} width="100%" />
          {[0, 1, 2].map((key) => (
            <SkeletonBlock key={key} height={SKELETON_ROW_HEIGHT} radius={radii.sm} width="100%" />
          ))}
        </View>
      );
    }
    const empty =
      count === 0
        ? savedOnly
          ? { id: 'saved-empty', title: 'No saved shows', message: 'Tap the bookmark on any show to save it here.' }
          : pastOnly
            ? { id: 'past-empty', title: 'No past shows', message: 'Shows that have wrapped will show up here.' }
            : { id: 'upcoming-empty', title: 'No upcoming shows', message: 'New shows are announced here first.' }
        : null;
    return (
      <ShowSections
        footer={
          visibleRows.length < listed.length ? (
            <Button
              label="Show more"
              labelStyleVariant="overline"
              onPress={() => setPages((value) => value + 1)}
              shape="rounded"
              size="xs"
              style={styles.showMore}
              testID={`${testID}-show-more`}
              uppercase
              variant="outline"
            />
          ) : null
        }
        hero={lead}
        onOpen={openEvent}
        past={pastOnly || isGuest ? [] : past}
        rowGap={spacing.xxs}
        rows={visibleRows}
        testID={`${testID}-sections`}
        upcomingFallback={
          empty ? <StateCard message={empty.message} testID={`${testID}-${empty.id}`} title={empty.title} /> : undefined
        }
        upcomingTitle={pastOnly ? 'Past shows' : 'Upcoming'}
      />
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: theme.colors.gray0, paddingTop: insets.top }]}>
      <CenteredToolbar
        leading={<ChromeBackButton accessibilityLabel="Go back" iosGlyphs="iconoir" onPress={onBack} testID={`${testID}-back`} />}
        subtitle={events.length > 0 ? formatResultsCount(count) : undefined}
        testID={`${testID}-toolbar`}
        title="All shows"
        trailing={
          <View>
            <GlassNavBubble accessibilityLabel="Filters" onPress={() => setFiltersOpen(true)} size="medium" testID={`${testID}-filter`}>
              <FilterList
                color={theme.colors.gray900}
                height={glassNavBubbleGlyphSize}
                strokeWidth={glassNavBubbleGlyphStrokeWidth}
                width={glassNavBubbleGlyphSize}
              />
            </GlassNavBubble>
            <CountBadge count={filterCount} style={styles.filterBadge} testID={`${testID}-filter-badge`} />
          </View>
        }
      />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: bottomPadding }]}
        refreshControl={
          <RefreshControl onRefresh={handleRefresh} refreshing={refreshing} tintColor={theme.colors.gray400} />
        }
        showsVerticalScrollIndicator={false}
        testID={`${testID}-scroll`}
      >
        {renderBody()}
      </ScrollView>
      <AllShowsFilterSheet
        filters={filters}
        onClose={() => setFiltersOpen(false)}
        testID={`${testID}-filter-sheet`}
        toggles={toggles}
        visible={filtersOpen}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  // Figma: 24 from the toolbar to UPCOMING.
  content: {
    flexGrow: 1,
    paddingTop: spacing.lg,
  },
  padded: {
    paddingHorizontal: layout.pageGutter,
  },
  skeleton: {
    gap: spacing.xxs,
  },
  showMore: {
    height: SHOW_MORE_HEIGHT,
    minHeight: SHOW_MORE_HEIGHT,
    paddingVertical: 0,
  },
  filterBadge: {
    position: 'absolute',
    right: BADGE_OVERHANG,
    top: BADGE_OVERHANG,
  },
});
