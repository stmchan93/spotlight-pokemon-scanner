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
  // No saves, no read: the empty state needs nothing from the server.
  const { events, failed, loading, refresh } = useSpotlightEvents(hasSaved);
  const [refreshing, setRefreshing] = useState(false);

  const saved = useMemo(() => events.filter((event) => savedIds.has(event.id)), [events, savedIds]);
  const { hero, upcoming, past } = useMemo(() => splitShows(saved), [saved]);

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
      // Nothing saved: no pager minHeight and no bounce, so the lone FIND MORE
      // SHOWS row has nothing to scroll down into (owner 2026-12-07). Height
      // alone, never scrollEnabled — toggling that on iOS snaps the inset offset
      // to 0 and slides the row under the tabs (b70824f6).
      alwaysBounceVertical={hasSaved}
      contentContainerStyle={[
        page.contentContainerStyle,
        hasSaved ? null : styles.noMinHeight,
        { paddingBottom: bottomPadding },
      ]}
      onScroll={page.onScroll}
      ref={scrollRef as unknown as RefObject<ScrollView>}
      refreshControl={
        hasSaved ? (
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
      <View style={styles.body}>{renderBody()}</View>
    </AnimatedScrollView>
  );
}

const styles = StyleSheet.create({
  // Figma: 24 from the tab rule to UPCOMING.
  body: {
    paddingTop: spacing.lg,
  },
  noMinHeight: {
    minHeight: 0,
  },
  padded: {
    paddingHorizontal: layout.pageGutter,
  },
});
