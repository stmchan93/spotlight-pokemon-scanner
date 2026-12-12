import { Pressable, StyleSheet, View } from 'react-native';

import type { SpotlightEvent } from '@spotlight/api-client';
import { Button, Text, borderWidths, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { eventCityLabel, eventRegion, formatEventDateRange, formatEventHours } from '@/features/events/event-format';
import { eventTicketTag } from '@/features/events/live-show';

import { EventBookmarkButton } from './event-bookmark-button';
import { EventFlyer } from './event-flyer';
import { EventTag, SHOW_FLYER_ASPECT } from './event-list-card';

// Figma 7073:25058: 88-wide stat columns 40 apart, 6 between rules and stats, 32pt button.
const STAT_COLUMN_WIDTH = 88;
const STATS_GAP = 6;
const TITLE_GAP = 6;
const STAT_LABEL_GAP = 4;
const BUTTON_HEIGHT = 32;

type EventFeatureCardProps = {
  event: SpotlightEvent;
  /** Flyer width; the flyer keeps the 361×370 frame. */
  width: number;
  onPress: () => void;
  saved: boolean;
  onToggleSave: () => void;
  testID?: string;
};

/** "275+" from the table count; null when unknown. */
export function eventVendorsLabel(event: Pick<SpotlightEvent, 'tableCount'>): string | null {
  return event.tableCount ? `${event.tableCount}+` : null;
}

/**
 * The featured show (Figma 7073:25058): flyer with the ticket tag, region,
 * Bold-19 title + bookmark, DATES / HOURS / VENDORS between rules, VIEW SHOW.
 */
export function EventFeatureCard({ event, width, onPress, saved, onToggleSave, testID }: EventFeatureCardProps) {
  const theme = useSpotlightTheme();
  const id = testID ?? `event-feature-${event.id}`;
  const ticketTag = eventTicketTag(event, new Date());
  const hours = formatEventHours(event)?.replace(/ - /, '-') ?? null;
  const stats = [
    { key: 'dates', label: 'DATES', value: formatEventDateRange(event).toUpperCase() },
    { key: 'hours', label: 'HOURS', value: hours },
    { key: 'vendors', label: 'VENDORS', value: eventVendorsLabel(event) },
  ].filter((stat): stat is { key: string; label: string; value: string } => Boolean(stat.value));
  const rule = [styles.rule, { backgroundColor: theme.colors.gray200 }];

  return (
    <View style={styles.card} testID={id}>
      <Pressable
        accessibilityLabel={`${event.shortTitle}, ${formatEventDateRange(event)}, ${event.city}`}
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
        testID={`${id}-open`}
      >
        <EventFlyer
          height={Math.round(width * SHOW_FLYER_ASPECT)}
          radius={radii.sm}
          testID={`${id}-flyer`}
          uri={event.flyerUrl}
          width={width}
        />
        {ticketTag ? (
          <View pointerEvents="none" style={styles.tag}>
            <EventTag
              label={ticketTag.kind === 'on-sale' ? 'TIX ON SALE' : ticketTag.label}
              testID={`${id}-ticket-tag`}
              tone="inverse"
            />
          </View>
        ) : null}
      </Pressable>
      <View style={styles.summary}>
        <View style={styles.headRow}>
          <View style={styles.titleBlock}>
            <Text numberOfLines={1} style={[theme.typography.captionTiny, { color: theme.colors.gray700 }]}>
              {(eventRegion(event)?.label ?? eventCityLabel(event)).toUpperCase()}
            </Text>
            <Text numberOfLines={2} style={theme.typography.detailTitleBold}>
              {event.shortTitle.toUpperCase()}
            </Text>
          </View>
          <EventBookmarkButton onPress={onToggleSave} saved={saved} testID={`${id}-save`} />
        </View>
        {stats.length > 0 ? (
          <View style={styles.stats}>
            <View style={rule} />
            <View style={styles.statRow}>
              {stats.map((stat) => (
                <View key={stat.key} style={styles.stat} testID={`${id}-stat-${stat.key}`}>
                  <Text style={[theme.typography.captionTiny, { color: theme.colors.gray600 }]}>{stat.label}</Text>
                  <Text numberOfLines={1} style={theme.typography.bodyMedium}>{stat.value}</Text>
                </View>
              ))}
            </View>
            <View style={rule} />
          </View>
        ) : null}
      </View>
      <Button
        label="View show"
        labelStyleVariant="overline"
        onPress={onPress}
        shape="rounded"
        size="xs"
        style={styles.button}
        testID={`${id}-view`}
        uppercase
        variant="dark"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.xs,
  },
  tag: {
    left: spacing.xxs,
    position: 'absolute',
    top: spacing.xxs,
  },
  summary: {
    gap: spacing.xxs,
  },
  headRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  titleBlock: {
    flex: 1,
    gap: TITLE_GAP,
    minWidth: 0,
  },
  stats: {
    gap: STATS_GAP,
  },
  rule: {
    // 1pt gray-200 (Figma 7073:25067).
    height: borderWidths.containerRule,
  },
  statRow: {
    flexDirection: 'row',
    gap: spacing.xxxl,
  },
  stat: {
    gap: STAT_LABEL_GAP,
    width: STAT_COLUMN_WIDTH,
  },
  button: {
    height: BUTTON_HEIGHT,
    minHeight: BUTTON_HEIGHT,
    paddingVertical: 0,
  },
});
