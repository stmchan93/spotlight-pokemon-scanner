import { Pressable, StyleSheet, View } from 'react-native';
import { MapPin } from 'iconoir-react-native';

import type { SpotlightEvent } from '@spotlight/api-client';
import { Text, borderWidths, fontFamilies, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { formatEventDateRange, formatEventHours } from '@/features/events/event-format';

import { EventFlyer } from './event-flyer';

// Figma 6813:14257 — full-width white row, 16/12 padding, 117×123 flyer at
// 6pt corners on both variants (owner: follow Figma, though it crops 4:5 flyers).
const FLYER_HEIGHT = 123;
const FLYER_WIDTH = 117;
const FLYER_RADIUS = 6;
const PIN_SIZE = 16;
const TIMING_DIVIDER_HEIGHT = 16;
const TAG_PADDING_H = 6;
const TAG_PADDING_V = 2;

type EventListCardProps = {
  event: SpotlightEvent;
  onPress: () => void;
  /**
   * `list` (default): the Events / Search EVENTS row (Figma 6813:14257).
   * `rail`: Search's UPCOMING SHOWS card (Figma 6813:13499) — gray-50, 12
   * corners, 8 padding, no tags.
   * No save heart on either: a show is saved from its detail page's heart.
   */
  variant?: 'list' | 'rail';
};

/** One show in the Events list (Figma 6813:14257). Copy renders uppercase, as drawn. */
export function EventListCard({ event, onPress, variant = 'list' }: EventListCardProps) {
  const theme = useSpotlightTheme();
  const isRail = variant === 'rail';
  const hours = formatEventHours(event);
  // Title Bold 14 (no library token: titleXsmall's metrics at Bold), meta Regular 12, tags Medium 11.
  const title = [theme.typography.titleXsmall, { color: theme.colors.gray900, fontFamily: fontFamilies.bodyBold }];
  const meta = [theme.typography.overline, { color: theme.colors.gray700 }];
  const tag = [theme.typography.stepperLabel, { color: theme.colors.gray900 }];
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
        width={FLYER_WIDTH}
      />
      <View style={isRail ? styles.summaryRail : styles.summary}>
        <Text numberOfLines={1} style={title}>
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
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  cardRail: {
    borderCurve: 'continuous',
    borderRadius: radii.md,
    gap: spacing.xxs,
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
});
