import { Pressable, StyleSheet, View } from 'react-native';
import { Heart, HeartSolid, MapPin } from 'iconoir-react-native';

import type { SpotlightEvent } from '@spotlight/api-client';
import { Text, borderWidths, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { formatEventDateRange, formatEventHours } from '@/features/events/event-format';

import { EventFlyer } from './event-flyer';

// Figma 6771:15146 — full-width white row, 16 padding, 117×123 flyer at 6pt corners.
const FLYER_HEIGHT = 123;
// The flyers are 4:5 portrait; a squarer box cropped their top and bottom.
const FLYER_WIDTH = Math.round((FLYER_HEIGHT * 4) / 5);
// Search's UPCOMING SHOWS card (Figma 6813:13499) draws the flyer 117 wide.
const RAIL_FLYER_WIDTH = 117;
const FLYER_RADIUS = 6;
const HEART_SIZE = 20;
const PIN_SIZE = 16;
const TIMING_DIVIDER_HEIGHT = 16;
const TAG_PADDING_H = 6;
const TAG_PADDING_V = 2;

type EventListCardProps = {
  event: SpotlightEvent;
  saved: boolean;
  onPress: () => void;
  /** Absent = no save heart (guests). */
  onToggleSaved?: () => void;
  /**
   * `list` (default): the Events page row (Figma 6771:15146). `rail`: Search's
   * UPCOMING SHOWS card (Figma 6813:13499) — gray-50, 12 corners, 8 padding,
   * no tags or save heart.
   */
  variant?: 'list' | 'rail';
};

/** One show in the Events list (Figma 6771:15146). Copy renders uppercase, as drawn. */
export function EventListCard({ event, saved, onPress, onToggleSaved, variant = 'list' }: EventListCardProps) {
  const theme = useSpotlightTheme();
  const isRail = variant === 'rail';
  const hours = formatEventHours(event);
  const meta = [theme.typography.caption, { color: theme.colors.gray700 }];
  const tag = [theme.typography.overline, { color: theme.colors.gray900 }];
  // No sale-date field exists, so only a live ticket link earns the tag.
  const ticketsOnSale = event.status !== 'past' && Boolean(event.ticketUrl);

  return (
    <Pressable
      accessibilityLabel={`${event.shortTitle}, ${formatEventDateRange(event)}, ${event.city}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        isRail ? styles.cardRail : null,
        { backgroundColor: isRail ? theme.colors.gray50 : theme.colors.gray0, opacity: pressed ? 0.85 : 1 },
      ]}
      testID={`event-card-${event.id}`}
    >
      <EventFlyer
        height={FLYER_HEIGHT}
        radius={FLYER_RADIUS}
        uri={event.flyerUrl}
        width={isRail ? RAIL_FLYER_WIDTH : FLYER_WIDTH}
      />
      <View style={isRail ? styles.summaryRail : styles.summary}>
        <Text numberOfLines={1} style={[theme.typography.feedRowTitle, { color: theme.colors.gray900 }]}>
          {event.shortTitle.toUpperCase()}
        </Text>
        <View style={styles.row}>
          <Text style={meta}>{formatEventDateRange(event).toUpperCase()}</Text>
          {hours ? (
            <>
              <View style={[styles.divider, { backgroundColor: theme.colors.gray300 }]} />
              <Text style={meta}>{hours.toUpperCase()}</Text>
            </>
          ) : null}
        </View>
        <View style={styles.location}>
          <MapPin color={theme.colors.gray700} height={PIN_SIZE} strokeWidth={1.5} width={PIN_SIZE} />
          <Text numberOfLines={1} style={meta}>
            {event.city.toUpperCase()}
          </Text>
        </View>
        {!isRail && (event.tableCount || ticketsOnSale) ? (
          <View style={styles.tags}>
            {event.tableCount ? (
              <View style={[styles.tag, { backgroundColor: theme.colors.gray100 }]} testID={`event-card-${event.id}-tables`}>
                <Text style={tag}>{`${event.tableCount} TABLES`}</Text>
              </View>
            ) : null}
            {ticketsOnSale ? (
              <View style={[styles.tag, { backgroundColor: theme.colors.green100 }]} testID={`event-card-${event.id}-tickets`}>
                <Text style={tag}>TIX ON SALE</Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
      {onToggleSaved && !isRail ? (
        <Pressable
          accessibilityLabel={saved ? `Remove ${event.shortTitle} from saved events` : `Save ${event.shortTitle}`}
          accessibilityRole="button"
          accessibilityState={{ selected: saved }}
          hitSlop={spacing.xs}
          onPress={onToggleSaved}
          style={styles.heart}
          testID={`event-card-${event.id}-save`}
        >
          {saved ? (
            <HeartSolid color={theme.colors.red500} height={HEART_SIZE} width={HEART_SIZE} />
          ) : (
            <Heart color={theme.colors.gray900} height={HEART_SIZE} strokeWidth={1.5} width={HEART_SIZE} />
          )}
        </Pressable>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
    padding: spacing.md,
  },
  cardRail: {
    borderCurve: 'continuous',
    borderRadius: radii.md,
    padding: spacing.xxs,
  },
  summaryRail: {
    flex: 1,
    gap: spacing.xxxs,
    minWidth: 0,
  },
  summary: {
    flex: 1,
    gap: 6,
    minWidth: 0,
    // Keep the title clear of the heart.
    paddingRight: HEART_SIZE + spacing.xxxs,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  divider: {
    height: TIMING_DIVIDER_HEIGHT,
    width: borderWidths.containerRule,
  },
  location: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 2,
  },
  tags: {
    flexDirection: 'row',
    gap: 6,
  },
  tag: {
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    paddingHorizontal: TAG_PADDING_H,
    paddingVertical: TAG_PADDING_V,
  },
  heart: {
    position: 'absolute',
    right: spacing.md,
    top: spacing.md,
  },
});
