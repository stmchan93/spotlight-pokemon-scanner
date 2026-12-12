import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState, type RefObject } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import type { SpotlightEvent } from '@spotlight/api-client';
import { InlineLoader, SectionEyebrowHeader, StateCard, layout, spacing, useSpotlightTheme } from '@spotlight/design-system';

import {
  AnimatedScrollView,
  PageSwipeGuard,
  type CollapsiblePageProps,
  type CollapsibleScrollTarget,
} from '@/components/page-tab-pager';
import { CardShowHeroCard, CardShowRow } from '@/features/events/components/card-shows-cards';
import { FindMoreShowsRow } from '@/features/events/components/find-more-shows-row';
import { useEventSave } from '@/features/events/hooks/use-event-save';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { useSavedEvents } from '@/features/events/saved-events-store';
import { allShowsHref, cardShowsOrder, upcomingEventsSoonestFirst } from '@/features/events/show-sections';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';

type SavedEventsPageProps = {
  page: CollapsiblePageProps;
  scrollRef?: RefObject<CollapsibleScrollTarget | null>;
  testID?: string;
};

/**
 * Profile → CARD SHOWS (Figma 7373:17283), built from Home → CARD SHOWS' cards:
 * UPCOMING SHOW = your soonest saved upcoming show, SAVED SHOWS = the rest of
 * your saved shows (upcoming soonest first, then past), UPCOMING = a rail of
 * upcoming shows you haven't saved, VIEW ALL → All Shows. Nothing saved: just
 * the UPCOMING rail.
 */
export function SavedEventsPage({ page, scrollRef, testID = 'portfolio-events' }: SavedEventsPageProps) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const bottomPadding = usePageBottomPadding({ automaticInset: true });
  const { savedIds } = useSavedEvents();
  const { isSaved, toggleSave } = useEventSave();
  const hasSaved = savedIds.size > 0;
  const { events, failed, loading, refresh } = useSpotlightEvents(true);
  const [refreshing, setRefreshing] = useState(false);

  const { hero, rows } = useMemo(
    () => cardShowsOrder(events.filter((event) => savedIds.has(event.id))),
    [events, savedIds],
  );
  const upcoming = useMemo(
    () => upcomingEventsSoonestFirst(events.filter((event) => !savedIds.has(event.id))),
    [events, savedIds],
  );

  const openEvent = useCallback(
    (event: SpotlightEvent) => router.push({ pathname: '/events/[eventId]', params: { eventId: event.id } } as never),
    [router],
  );
  const viewAll = useCallback(() => router.push(allShowsHref() as never), [router]);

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
      if (loading) {
        return <InlineLoader label="Loading shows" testID={`${testID}-loading`} />;
      }
    }
    const hasSavedSections = Boolean(hero) || rows.length > 0;
    return (
      <View style={styles.sections} testID={`${testID}-sections`}>
        {hero ? (
          <View style={[styles.section, styles.padded]}>
            <SectionEyebrowHeader testID={`${testID}-upcoming-show-header`} title="Upcoming show" />
            <CardShowHeroCard
              event={hero}
              onPress={() => openEvent(hero)}
              onToggleSave={() => toggleSave(hero.id, 'hero')}
              saved={isSaved(hero.id)}
              testID={`${testID}-hero`}
            />
          </View>
        ) : null}
        {rows.length > 0 ? (
          <View style={[styles.section, styles.padded]}>
            <SectionEyebrowHeader testID={`${testID}-saved-header`} title="Saved shows" />
            <View style={styles.rows} testID={`${testID}-saved-rows`}>
              {rows.map((event) => (
                <CardShowRow
                  key={event.id}
                  event={event}
                  onPress={() => openEvent(event)}
                  onToggleSave={() => toggleSave(event.id, 'compact')}
                  saved={isSaved(event.id)}
                  testID={`event-card-${event.id}`}
                />
              ))}
            </View>
          </View>
        ) : null}
        {upcoming.length > 0 ? (
          <View style={styles.section} testID={`${testID}-upcoming`}>
            <View style={styles.padded}>
              <SectionEyebrowHeader
                actionLabel="View all"
                onActionPress={viewAll}
                testID={`${testID}-upcoming-header`}
                title="Upcoming"
              />
            </View>
            {/* Guarded so a sideways drag scrolls the rail, not the profile pager. */}
            <PageSwipeGuard>
              <ScrollView
                contentContainerStyle={styles.rail}
                horizontal
                showsHorizontalScrollIndicator={false}
                testID={`${testID}-upcoming-rail`}
              >
                {upcoming.map((event) => (
                  <CardShowRow
                    key={event.id}
                    event={event}
                    onPress={() => openEvent(event)}
                    onToggleSave={() => toggleSave(event.id, 'rail')}
                    saved={isSaved(event.id)}
                    testID={`event-card-${event.id}`}
                    variant="rail"
                  />
                ))}
              </ScrollView>
            </PageSwipeGuard>
          </View>
        ) : !hasSavedSections ? (
          // Nothing saved and nothing upcoming: the old FIND MORE SHOWS row, no empty card.
          <View style={styles.padded} testID={`${testID}-empty`}>
            <FindMoreShowsRow onPress={viewAll} testID={`${testID}-find-more`} />
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <AnimatedScrollView
      // `automatic`, like every page in the profile pager (its top math assumes UIKit's inset).
      contentInsetAdjustmentBehavior="automatic"
      // Keeps the pager's minHeight: dropping it (1d17a77e) or locking the
      // scroll (b70824f6) slid the page's content under the tabs.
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
      <View style={styles.body}>{renderBody()}</View>
    </AnimatedScrollView>
  );
}

const styles = StyleSheet.create({
  // Figma 7373:17283: 24 from the tab rule to UPCOMING SHOW.
  body: {
    paddingTop: spacing.lg,
  },
  padded: {
    paddingHorizontal: layout.pageGutter,
  },
  // 32 between UPCOMING SHOW, SAVED SHOWS and UPCOMING.
  sections: {
    gap: spacing.xxl,
  },
  // Eyebrow to its content.
  section: {
    gap: spacing.xxs,
  },
  rows: {
    gap: spacing.xxs,
  },
  rail: {
    gap: spacing.xxs,
    paddingHorizontal: layout.pageGutter,
  },
});
