import { useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import type { SpotlightEvent } from '@spotlight/api-client';
import {
  SkeletonBlock,
  StateCard,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { useScrollToTopOnTabReselect } from '@/components/tab-pager/use-tab-reselect';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import { ShowSections } from '@/features/events/components/show-sections';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { allShowsHref, splitShows } from '@/features/events/show-sections';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';

export { upcomingEventsSoonestFirst } from '@/features/events/show-sections';

/** Compact rows under the hero before VIEW ALL (Figma 7073:24819 draws 3). */
export const HOME_SHOW_ROW_LIMIT = 3;
const SKELETON_HERO_HEIGHT = 370;
const SKELETON_ROW_HEIGHT = 96;

type HomeEventsPageProps = {
  /** Prefix for every testID; the scroller is `${testID}-scroll`. */
  testID?: string;
};

/**
 * Home → SHOW (Figma 7073:24819): featured hero, the next shows as compact
 * rows, then the PAST SHOWS rail. Guest-visible; guests get upcoming only
 * (owner, 2026-11-21) and a bookmark tap asks them to sign in.
 */
export function HomeEventsPage({ testID = 'home-events' }: HomeEventsPageProps) {
  const theme = useSpotlightTheme();
  const bottomPadding = usePageBottomPadding();
  const router = useRouter();
  const { isGuest } = useGuestGate();
  const scrollRef = useRef<ScrollView>(null);
  useScrollToTopOnTabReselect(scrollRef);
  const { events, failed, refresh } = useSpotlightEvents();
  const [refreshing, setRefreshing] = useState(false);
  const { hero, upcoming, past } = useMemo(() => splitShows(events), [events]);

  const openEvent = useCallback(
    (event: SpotlightEvent) => router.push({ pathname: '/events/[eventId]', params: { eventId: event.id } } as never),
    [router],
  );
  const openAll = useCallback((pastOnly: boolean) => router.push(allShowsHref({ past: pastOnly }) as never), [router]);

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
        <View style={[styles.skeleton, styles.padded]} testID={`${testID}-loading`}>
          <SkeletonBlock height={SKELETON_HERO_HEIGHT} radius={radii.sm} width="100%" />
          {[0, 1, 2].map((key) => (
            <SkeletonBlock key={key} height={SKELETON_ROW_HEIGHT} radius={radii.sm} width="100%" />
          ))}
        </View>
      );
    }
    return (
      <ShowSections
        hero={hero}
        onOpen={openEvent}
        past={isGuest ? [] : past}
        pastAction={{ label: 'View all', onPress: () => openAll(true) }}
        rowGap={spacing.sm}
        rows={upcoming.slice(0, HOME_SHOW_ROW_LIMIT)}
        testID={`${testID}-sections`}
        upcomingAction={{ label: 'View all', onPress: () => openAll(false) }}
        upcomingFallback={
          <StateCard
            message="New shows are announced here first."
            testID={`${testID}-empty`}
            title="No upcoming events"
          />
        }
      />
    );
  };

  return (
    <ScrollView
      ref={scrollRef}
      // The Home header sits above this page and owns the safe area.
      contentInsetAdjustmentBehavior="never"
      contentContainerStyle={[styles.content, { paddingBottom: bottomPadding }]}
      refreshControl={
        <RefreshControl
          onRefresh={handleRefresh}
          refreshing={refreshing}
          testID={`${testID}-refresh`}
          tintColor={theme.colors.gray400}
        />
      }
      showsVerticalScrollIndicator={false}
      style={{ backgroundColor: theme.colors.gray0 }}
      testID={`${testID}-scroll`}
    >
      {renderBody()}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // Figma: 24 from the tab rule to UPCOMING.
  content: {
    flexGrow: 1,
    paddingTop: spacing.lg,
  },
  padded: {
    paddingHorizontal: layout.pageGutter,
  },
  skeleton: {
    gap: spacing.sm,
  },
});
