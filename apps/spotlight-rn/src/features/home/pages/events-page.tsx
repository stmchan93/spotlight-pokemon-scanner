import { useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import type { SpotlightEvent } from '@spotlight/api-client';
import {
  SectionEyebrowHeader,
  SkeletonBlock,
  StateCard,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { useScrollToTopOnTabReselect } from '@/components/tab-pager/use-tab-reselect';
import { useGuestGate } from '@/features/auth/use-guest-gate';
import { CardShowHeroCard, CardShowRow } from '@/features/events/components/card-shows-cards';
import { useEventSave } from '@/features/events/hooks/use-event-save';
import { useSpotlightEvents } from '@/features/events/hooks/use-spotlight-events';
import { cardShowsOrder } from '@/features/events/show-sections';
import { usePageBottomPadding } from '@/lib/tab-bar-insets';

export { upcomingEventsSoonestFirst } from '@/features/events/show-sections';

const SKELETON_HERO_HEIGHT = 306;
const SKELETON_ROW_HEIGHT = 124;

type HomeEventsPageProps = {
  /** Prefix for every testID; the scroller is `${testID}-scroll`. */
  testID?: string;
};

/**
 * Home → CARD SHOWS (Figma 7347:6232): UPCOMING SHOW = the soonest upcoming
 * show, then ALL SHOWS = every other show as rows (upcoming soonest first, then
 * past most recent first). Guest-visible; guests get upcoming only (owner,
 * 2026-11-21) and a bookmark tap asks them to sign in.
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
  const { isSaved, toggleSave } = useEventSave();
  const { hero, rows } = useMemo(() => cardShowsOrder(events, { includePast: !isGuest }), [events, isGuest]);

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
        <View style={[styles.skeleton, styles.padded]} testID={`${testID}-loading`}>
          <SkeletonBlock height={SKELETON_HERO_HEIGHT} radius={radii.sm} width="100%" />
          {[0, 1, 2].map((key) => (
            <SkeletonBlock key={key} height={SKELETON_ROW_HEIGHT} radius={radii.sm} width="100%" />
          ))}
        </View>
      );
    }
    if (!hero && rows.length === 0) {
      return (
        <View style={styles.padded}>
          <StateCard
            message="New shows are announced here first."
            testID={`${testID}-empty`}
            title="No upcoming events"
          />
        </View>
      );
    }
    return (
      <View style={[styles.padded, styles.sections]} testID={`${testID}-sections`}>
        {hero ? (
          <View style={styles.section}>
            <SectionEyebrowHeader testID={`${testID}-sections-upcoming-header`} title="Upcoming show" />
            <CardShowHeroCard
              event={hero}
              onPress={() => openEvent(hero)}
              onToggleSave={() => toggleSave(hero.id, 'hero')}
              saved={isSaved(hero.id)}
              testID={`${testID}-sections-hero`}
            />
          </View>
        ) : null}
        {rows.length > 0 ? (
          <View style={styles.section}>
            <SectionEyebrowHeader testID={`${testID}-sections-all-header`} title="All shows" />
            <View style={styles.rows} testID={`${testID}-sections-rows`}>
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
      </View>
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
  // Figma 7347:6232: hero bottom to ALL SHOWS ≈ 20.
  sections: {
    gap: spacing.md,
  },
  // Eyebrow to its content.
  section: {
    gap: spacing.xxs,
  },
  rows: {
    gap: spacing.xxs,
  },
  skeleton: {
    gap: spacing.xxs,
  },
});
