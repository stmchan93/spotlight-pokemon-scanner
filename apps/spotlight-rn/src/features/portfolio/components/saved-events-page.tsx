import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState, type RefObject } from 'react';
import { RefreshControl, type ScrollView, StyleSheet, View } from 'react-native';

import type { SpotlightEvent } from '@spotlight/api-client';
import { InlineLoader, StateCard, layout, spacing, useSpotlightTheme } from '@spotlight/design-system';

import {
  AnimatedScrollView,
  type CollapsiblePageProps,
  type CollapsibleScrollTarget,
} from '@/components/page-tab-pager';
import { FindMoreShowsRow } from '@/features/events/components/find-more-shows-row';
import { ShowSections } from '@/features/events/components/show-sections';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { useSavedEvents } from '@/features/events/saved-events-store';
import { allShowsHref, splitShows } from '@/features/events/show-sections';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';

/** Compact rows under the hero before VIEW ALL (Figma 7085:28497 draws 3). */
export const PROFILE_SHOW_ROW_LIMIT = 3;
/** Unsaved upcoming shows listed under the saved ones. */
const MORE_SHOWS_LIMIT = 4;

type SavedEventsPageProps = {
  page: CollapsiblePageProps;
  scrollRef?: RefObject<CollapsibleScrollTarget | null>;
  testID?: string;
};

/**
 * Profile → SHOW (Figma 7085:28416): the shows you bookmarked, as the SHOW
 * sections (hero + compact rows, FIND MORE SHOWS, PAST SHOWS rail).
 */
export function SavedEventsPage({ page, scrollRef, testID = 'portfolio-events' }: SavedEventsPageProps) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const bottomPadding = usePageBottomPadding({ automaticInset: true });
  const { savedIds } = useSavedEvents();
  const hasSaved = savedIds.size > 0;
  // Always read: under your saved shows (or FIND MORE SHOWS) the page lists
  // upcoming shows you haven't saved, so the pager's screen-tall page has
  // something in it instead of empty space (owner, 2026-12-08).
  const { events, failed, loading, refresh } = useSpotlightEvents(true);
  const [refreshing, setRefreshing] = useState(false);

  const saved = useMemo(() => events.filter((event) => savedIds.has(event.id)), [events, savedIds]);
  const { hero, upcoming, past } = useMemo(() => splitShows(saved), [saved]);
  const suggestions = useMemo(() => {
    const unsaved = splitShows(events.filter((event) => !savedIds.has(event.id)));
    return [unsaved.hero, ...unsaved.upcoming]
      .filter((event): event is SpotlightEvent => event != null)
      .slice(0, MORE_SHOWS_LIMIT);
  }, [events, savedIds]);

  const openEvent = useCallback(
    (event: SpotlightEvent) => router.push({ pathname: '/events/[eventId]', params: { eventId: event.id } } as never),
    [router],
  );
  const findMore = useCallback(() => router.push(allShowsHref() as never), [router]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  }, [refresh]);

  const findMoreRow = <FindMoreShowsRow onPress={findMore} testID={`${testID}-find-more`} />;

  const renderBody = () => {
    if (saved.length > 0) {
      return (
        <ShowSections
          footer={findMoreRow}
          hero={hero}
          onOpen={openEvent}
          past={past}
          pastAction={{ label: 'View all', onPress: () => router.push(allShowsHref({ saved: true, past: true }) as never) }}
          rowGap={spacing.xxs}
          rowTimingTone="muted"
          rows={upcoming.slice(0, PROFILE_SHOW_ROW_LIMIT)}
          testID={`${testID}-sections`}
          upcomingAction={{ label: 'View all', onPress: () => router.push(allShowsHref({ saved: true }) as never) }}
        />
      );
    }
    if (hasSaved && events.length === 0 && !failed && loading) {
      return <InlineLoader label="Loading your shows" testID={`${testID}-loading`} />;
    }
    if (hasSaved && failed) {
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
      // Nothing saved: just FIND MORE SHOWS (owner 2026-12-06), no empty card.
      <View style={styles.padded} testID={`${testID}-empty`}>
        {findMoreRow}
      </View>
    );
  };

  return (
    <AnimatedScrollView
      // `automatic`, like every page in the profile pager (its top math assumes UIKit's inset).
      contentInsetAdjustmentBehavior="automatic"
      // Keeps the pager's minHeight: dropping it (1d17a77e) or locking the
      // scroll (b70824f6) slid FIND MORE SHOWS under the tabs.
      contentContainerStyle={[page.contentContainerStyle, { paddingBottom: bottomPadding }]}
      onScroll={page.onScroll}
      ref={scrollRef as unknown as RefObject<ScrollView>}
      refreshControl={
        events.length > 0 || hasSaved ? (
          <RefreshControl
            onRefresh={handleRefresh}
            progressViewOffset={page.progressViewOffset}
            refreshing={refreshing}
            tintColor={theme.colors.gray400}
          />
        ) : undefined
      }
      scrollEventThrottle={page.scrollEventThrottle}
      scrollToOverflowEnabled={page.scrollToOverflowEnabled}
      showsVerticalScrollIndicator={false}
      testID={`${testID}-page`}
    >
      <View style={styles.body}>
        {renderBody()}
        {suggestions.length > 0 ? (
          <View style={styles.more}>
            <ShowSections
              hero={null}
              onOpen={openEvent}
              past={[]}
              rowGap={spacing.xxs}
              rowTimingTone="muted"
              rows={suggestions}
              testID={`${testID}-more`}
              upcomingAction={{ label: 'View all', onPress: findMore }}
              upcomingTitle="More upcoming shows"
            />
          </View>
        ) : null}
      </View>
    </AnimatedScrollView>
  );
}

const styles = StyleSheet.create({
  // Figma: 24 from the tab rule to UPCOMING.
  body: {
    paddingTop: spacing.lg,
  },
  more: {
    paddingTop: spacing.lg,
  },
  padded: {
    paddingHorizontal: layout.pageGutter,
  },
});
