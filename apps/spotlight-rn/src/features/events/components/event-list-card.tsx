import { Pressable, StyleSheet, View } from 'react-native';
import { MapPin, NavArrowRight } from 'iconoir-react-native';

import type { SpotlightEvent } from '@spotlight/api-client';
import { Text, borderWidths, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { eventCityLabel, eventRegion, formatEventDateRange, formatEventHours } from '@/features/events/event-format';
import { eventTicketTag } from '@/features/events/live-show';

import { EventBookmarkButton } from './event-bookmark-button';
import { EventFlyer } from './event-flyer';

// Figma 6813:14257 — full-width white row, 16/12 padding, 117×123 flyer at
// 6pt corners on both variants (owner: follow Figma, though it crops 4:5 flyers).
const FLYER_HEIGHT = 123;
const FLYER_WIDTH = 117;
const FLYER_RADIUS = 6;
const PIN_SIZE = 16;
const TIMING_DIVIDER_HEIGHT = 16;
const TIMING_DIVIDER_HEIGHT_SHORT = 12;
const TAG_PADDING_H = 6;
const TAG_PADDING_V = 2;
// Figma 7073:24819 compact row and past-show rail card.
const COMPACT_FLYER_SIZE = 96;
const SUMMARY_GAP = 6;
const CHEVRON_SIZE = 20;
// iconoir draws on a 24 grid, so 1.5 renders at Figma's 1.25 at 20pt.
const CHEVRON_STROKE = 1.5;
export const POSTER_CARD_WIDTH = 313;
/** Hero and poster flyers share the 361×370 frame. */
export const SHOW_FLYER_ASPECT = 370 / 361;

/**
 * `filled`: gray-100 (TABLES). `positive`: green-100 (TIX ON SALE).
 * `outline`: white with a gray-200 stroke (ON SALE <MON D>); the stroke eats
 * into the padding so all three are the same size.
 * `inverse`: gray-900 with white text, 8/4 padding, over a flyer (Figma 7073:25091).
 */
export type EventTagTone = 'filled' | 'positive' | 'outline' | 'inverse';

type EventTagProps = { label: string; testID?: string; tone: EventTagTone };

export function EventTag({ label, testID, tone }: EventTagProps) {
  const theme = useSpotlightTheme();
  const toneStyle =
    tone === 'inverse'
      ? [styles.tagInverse, { backgroundColor: theme.colors.gray900 }]
      : tone === 'outline'
        ? [styles.tagOutline, { backgroundColor: theme.colors.gray0, borderColor: theme.colors.gray200 }]
        : { backgroundColor: tone === 'positive' ? theme.colors.green100 : theme.colors.gray100 };
  return (
    <View style={[styles.tag, toneStyle]} testID={testID}>
      <Text style={[theme.typography.stepperLabel, { color: tone === 'inverse' ? theme.colors.gray0 : theme.colors.gray900 }]}>
        {label}
      </Text>
    </View>
  );
}

/**
 * `default`: gray-700 text and divider (Home → CARD SHOWS 7073:25102, posters).
 * `muted`: gray-600 (Profile → CARD SHOWS compact rows, 7085:28503).
 */
export type EventTimingTone = 'default' | 'muted';

/**
 * `regular` (default): Regular 13 with a 16pt divider.
 * `medium`: Medium 13 with a 12pt divider (Profile → CARD SHOWS' UPCOMING rail, Figma 7373:17677).
 */
export type EventTimingWeight = 'regular' | 'medium';

/** "JAN. 30–31 | 10AM - 5PM": the compact / poster timing line. The divider takes the text colour. */
export function EventTimingLine({
  event,
  tone = 'default',
  weight = 'regular',
}: {
  event: SpotlightEvent;
  tone?: EventTimingTone;
  weight?: EventTimingWeight;
}) {
  const theme = useSpotlightTheme();
  const hours = formatEventHours(event);
  const color = tone === 'muted' ? theme.colors.gray600 : theme.colors.gray700;
  const style = [weight === 'medium' ? theme.typography.captionMedium : theme.typography.caption, { color }];
  return (
    <View style={styles.row}>
      <Text numberOfLines={1} style={style}>{formatEventDateRange(event).toUpperCase()}</Text>
      {hours ? (
        <>
          <View style={[styles.divider, weight === 'medium' ? styles.dividerShort : null, { backgroundColor: color }]} />
          <Text numberOfLines={1} style={style}>{hours.toUpperCase()}</Text>
        </>
      ) : null}
    </View>
  );
}

type EventSaveProps = {
  /** With `onToggleSave`, the card draws the bookmark. */
  saved?: boolean;
  onToggleSave?: () => void;
};

type EventListCardProps = EventSaveProps & {
  event: SpotlightEvent;
  onPress: () => void;
  /**
   * `list` (default): the Events / Search EVENTS row (Figma 6813:14257).
   * `rail`: Search's UPCOMING SHOWS card (Figma 6813:13499) — gray-50, 12
   * corners, 8 padding, no tags.
   * `homeRail`: Home → OVERVIEW's UPCOMING SHOWS card (Figma 7104:36677) — the
   * rail at 8 corners, 6 line gap, gray-600 divider; carries the bookmark.
   * Tags (list only): TABLES, then TIX ON SALE or ON SALE <MON D> (Figma 6977:9566).
   * `compact`: the SHOW page's 96pt row with a chevron (Figma 7073:25096).
   * `poster`: the 313-wide PAST SHOWS rail card (Figma 7073:25253).
   * Compact and poster carry the save bookmark when given `onToggleSave`.
   */
  variant?: 'list' | 'rail' | 'homeRail' | 'compact' | 'poster';
  /** Compact rows only: the timing line's colour (see `EventTimingTone`). */
  timingTone?: EventTimingTone;
};

/** One show in the Events list (Figma 6813:14257). Copy renders uppercase, as drawn. */
export function EventListCard(props: EventListCardProps) {
  if (props.variant === 'compact') {
    return <EventCompactCard {...props} />;
  }
  if (props.variant === 'poster') {
    return <EventPosterCard {...props} />;
  }
  return <EventRowCard {...props} />;
}

function EventRowCard({ event, onPress, variant = 'list', saved = false, onToggleSave }: EventListCardProps) {
  const theme = useSpotlightTheme();
  const isHomeRail = variant === 'homeRail';
  const isRail = variant === 'rail' || isHomeRail;
  const hours = formatEventHours(event);
  // Title Bold 14, meta Regular 12, tags Medium 11.
  const title = [theme.typography.titleXsmallBold, { color: theme.colors.gray900 }];
  const meta = [theme.typography.overline, { color: theme.colors.gray700 }];
  const ticketTag = isRail ? null : eventTicketTag(event, new Date());

  return (
    <Pressable
      accessibilityLabel={`${event.shortTitle}, ${formatEventDateRange(event)}, ${event.city}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        isRail ? styles.cardRail : null,
        isHomeRail ? styles.cardHomeRail : null,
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
      <View style={isHomeRail ? styles.summary : isRail ? styles.summaryRail : styles.summary}>
        {isHomeRail && onToggleSave ? (
          <View style={styles.titleRow}>
            <Text numberOfLines={1} style={[title, styles.titleText]}>
              {event.shortTitle.toUpperCase()}
            </Text>
            <EventBookmarkButton onPress={onToggleSave} saved={saved} testID={`event-card-${event.id}-save`} />
          </View>
        ) : (
          <Text numberOfLines={1} style={title}>
            {event.shortTitle.toUpperCase()}
          </Text>
        )}
        <View style={styles.row}>
          <Text style={meta}>{formatEventDateRange(event).toUpperCase()}</Text>
          {hours ? (
            <>
              <View style={[styles.divider, { backgroundColor: isHomeRail ? theme.colors.gray600 : theme.colors.gray300 }]} />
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
        {!isRail && (event.tableCount || ticketTag) ? (
          <View style={styles.tags}>
            {event.tableCount ? (
              <EventTag label={`${event.tableCount} TABLES`} testID={`event-card-${event.id}-tables`} tone="filled" />
            ) : null}
            {ticketTag?.kind === 'on-sale' ? (
              <EventTag label="TIX ON SALE" testID={`event-card-${event.id}-tickets`} tone="positive" />
            ) : null}
            {ticketTag?.kind === 'upcoming' ? (
              <EventTag label={ticketTag.label} testID={`event-card-${event.id}-on-sale-date`} tone="outline" />
            ) : null}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

function eyebrowStyle(theme: ReturnType<typeof useSpotlightTheme>) {
  return [theme.typography.captionTiny, { color: theme.colors.gray700 }];
}

function EventCompactCard({ event, onPress, saved = false, onToggleSave, timingTone }: EventListCardProps) {
  const theme = useSpotlightTheme();
  const eyebrow = (eventRegion(event)?.label ?? eventCityLabel(event)).toUpperCase();
  return (
    <Pressable
      accessibilityLabel={`${event.shortTitle}, ${formatEventDateRange(event)}, ${event.city}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.compact, { opacity: pressed ? 0.85 : 1 }]}
      testID={`event-card-${event.id}`}
    >
      <EventFlyer height={COMPACT_FLYER_SIZE} radius={FLYER_RADIUS} uri={event.flyerUrl} width={COMPACT_FLYER_SIZE} />
      <View style={styles.summary}>
        <Text numberOfLines={1} style={eyebrowStyle(theme)}>{eyebrow}</Text>
        <Text numberOfLines={1} style={[theme.typography.feedRowTitle, { color: theme.colors.gray900 }]}>
          {event.shortTitle.toUpperCase()}
        </Text>
        <EventTimingLine event={event} tone={timingTone} />
      </View>
      <View style={styles.trailing}>
        {onToggleSave ? (
          <EventBookmarkButton onPress={onToggleSave} saved={saved} testID={`event-card-${event.id}-save`} />
        ) : null}
        <NavArrowRight color={theme.colors.gray600} height={CHEVRON_SIZE} strokeWidth={CHEVRON_STROKE} width={CHEVRON_SIZE} />
      </View>
    </Pressable>
  );
}

function EventPosterCard({ event, onPress, saved = false, onToggleSave }: EventListCardProps) {
  const theme = useSpotlightTheme();
  return (
    <Pressable
      accessibilityLabel={`${event.shortTitle}, ${formatEventDateRange(event)}, ${event.city}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.poster, { opacity: pressed ? 0.85 : 1 }]}
      testID={`event-card-${event.id}`}
    >
      <EventFlyer
        height={Math.round(POSTER_CARD_WIDTH * SHOW_FLYER_ASPECT)}
        radius={radii.sm}
        uri={event.flyerUrl}
        width={POSTER_CARD_WIDTH}
      />
      <View style={styles.posterSummary}>
        <View style={styles.headRow}>
          <View style={styles.summary}>
            <Text numberOfLines={1} style={eyebrowStyle(theme)}>{eventCityLabel(event).toUpperCase()}</Text>
            <Text numberOfLines={1} style={[theme.typography.feedRowTitle, { color: theme.colors.gray900 }]}>
              {event.shortTitle.toUpperCase()}
            </Text>
          </View>
          {onToggleSave ? (
            <EventBookmarkButton onPress={onToggleSave} saved={saved} testID={`event-card-${event.id}-save`} />
          ) : null}
        </View>
        <EventTimingLine event={event} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  compact: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  trailing: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  poster: {
    gap: spacing.xxs,
    width: POSTER_CARD_WIDTH,
  },
  posterSummary: {
    gap: SUMMARY_GAP,
  },
  headRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  tagInverse: {
    paddingHorizontal: spacing.xxs,
    paddingVertical: spacing.xxxs,
  },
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
  cardHomeRail: {
    borderRadius: radii.sm,
  },
  titleRow: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  titleText: {
    flex: 1,
    minWidth: 0,
  },
  summaryRail: {
    flex: 1,
    gap: spacing.xxxs,
    minWidth: 0,
  },
  summary: {
    flex: 1,
    gap: SUMMARY_GAP,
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
  dividerShort: {
    height: TIMING_DIVIDER_HEIGHT_SHORT,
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
  tagOutline: {
    borderWidth: borderWidths.containerRule,
    paddingHorizontal: TAG_PADDING_H - borderWidths.containerRule,
    paddingVertical: TAG_PADDING_V - borderWidths.containerRule,
  },
});
