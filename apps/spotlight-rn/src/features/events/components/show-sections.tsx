import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import type { SpotlightEvent } from '@spotlight/api-client';
import { SectionBand, SectionEyebrowHeader, layout, spacing } from '@spotlight/design-system';

import { PageSwipeGuard } from '@/components/page-tab-pager';
import { useEventSave } from '@/features/events/hooks/use-event-save';

import { EventFeatureCard } from './event-feature-card';
import { EventListCard, type EventTimingTone } from './event-list-card';

type SectionAction = { label: string; onPress: () => void };

type ShowSectionsProps = {
  hero: SpotlightEvent | null;
  /** Compact rows under the hero, already cut to the page's limit. */
  rows: readonly SpotlightEvent[];
  past: readonly SpotlightEvent[];
  onOpen: (event: SpotlightEvent) => void;
  /** Between compact rows: 16 on Home, 8 on Profile and All Shows (Figma). */
  rowGap: number;
  /** Compact-row timing colour: gray-700 on Home / All Shows, gray-600 on Profile (Figma). */
  rowTimingTone?: EventTimingTone;
  upcomingTitle?: string;
  upcomingAction?: SectionAction;
  pastAction?: SectionAction;
  /** Under the UPCOMING header when there is no hero (empty / error state). */
  upcomingFallback?: ReactNode;
  /** Under the rows: SHOW MORE or FIND MORE SHOWS. */
  footer?: ReactNode;
  testID: string;
};

/**
 * UPCOMING (hero + compact rows), then PAST SHOWS (poster rail): Home → SHOW,
 * Profile → SHOW and All Shows (Figma 7073:24819, 7085:28416, 7073:25635).
 * Every card carries the save bookmark.
 */
export function ShowSections({
  hero,
  rows,
  past,
  onOpen,
  rowGap,
  rowTimingTone,
  upcomingTitle = 'Upcoming',
  upcomingAction,
  pastAction,
  upcomingFallback,
  footer,
  testID,
}: ShowSectionsProps) {
  const { width } = useWindowDimensions();
  const { isSaved, toggleSave } = useEventSave();
  const heroWidth = width - layout.pageGutter * 2;
  const hasLead = Boolean(hero || upcomingFallback);

  return (
    <View testID={testID}>
      {hasLead || rows.length > 0 ? (
        <View style={[styles.gutter, styles.headed]}>
          <SectionEyebrowHeader
            actionLabel={upcomingAction?.label}
            onActionPress={upcomingAction?.onPress}
            testID={`${testID}-upcoming-header`}
            title={upcomingTitle}
          />
          {hero ? (
            <EventFeatureCard
              event={hero}
              onPress={() => onOpen(hero)}
              onToggleSave={() => toggleSave(hero.id, 'hero')}
              saved={isSaved(hero.id)}
              testID={`${testID}-hero`}
              width={heroWidth}
            />
          ) : (
            upcomingFallback
          )}
        </View>
      ) : null}
      {rows.length > 0 ? (
        <>
          {hasLead ? <SectionBand style={styles.band} /> : null}
          <View style={[styles.gutter, { gap: rowGap }, hasLead ? null : styles.rowsUnderHeader]} testID={`${testID}-rows`}>
            {rows.map((event) => (
              <EventListCard
                key={event.id}
                event={event}
                onPress={() => onOpen(event)}
                onToggleSave={() => toggleSave(event.id, 'compact')}
                saved={isSaved(event.id)}
                timingTone={rowTimingTone}
                variant="compact"
              />
            ))}
          </View>
        </>
      ) : null}
      {footer ? <View style={styles.footer}>{footer}</View> : null}
      {past.length > 0 ? (
        <>
          <SectionBand style={styles.band} />
          <View style={styles.headed}>
            <View style={styles.gutter}>
              <SectionEyebrowHeader
                actionLabel={pastAction?.label}
                onActionPress={pastAction?.onPress}
                testID={`${testID}-past-header`}
                title="Past shows"
              />
            </View>
            {/* Guarded so a sideways drag scrolls the rail, not the pagers. */}
            <PageSwipeGuard>
              <ScrollView
                contentContainerStyle={styles.rail}
                horizontal
                showsHorizontalScrollIndicator={false}
                testID={`${testID}-past-rail`}
              >
                {past.map((event) => (
                  <EventListCard
                    key={event.id}
                    event={event}
                    onPress={() => onOpen(event)}
                    onToggleSave={() => toggleSave(event.id, 'poster')}
                    saved={isSaved(event.id)}
                    variant="poster"
                  />
                ))}
              </ScrollView>
            </PageSwipeGuard>
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  gutter: {
    paddingHorizontal: layout.pageGutter,
  },
  // Header to content.
  headed: {
    gap: spacing.xxs,
  },
  band: {
    marginVertical: spacing.sm,
  },
  rowsUnderHeader: {
    marginTop: spacing.xxs,
  },
  footer: {
    marginTop: spacing.sm,
    paddingHorizontal: layout.pageGutter,
  },
  rail: {
    gap: spacing.xxs,
    paddingHorizontal: layout.pageGutter,
  },
});
