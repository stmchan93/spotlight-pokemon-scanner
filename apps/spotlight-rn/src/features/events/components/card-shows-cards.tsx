import { Pressable, StyleSheet, View } from 'react-native';

import type { SpotlightEvent } from '@spotlight/api-client';
import {
  Button,
  Text,
  borderWidths,
  radii,
  shadows,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { eventStateLabel, formatEventDateRange, formatEventHours } from '@/features/events/event-format';

import { EventBookmarkButton } from './event-bookmark-button';
import { eventVendorsLabel } from './event-feature-card';
import { EventFlyer } from './event-flyer';
import { EventTimingLine } from './event-list-card';

// Figma 7347:6601: 112×140 poster, 6 between title lines, 88-wide stats 40 apart, 32pt button.
const HERO_POSTER_WIDTH = 112;
const HERO_POSTER_HEIGHT = 140;
const HERO_TITLE_GAP = 6;
const STAT_COLUMN_WIDTH = 88;
const STAT_LABEL_GAP = 4;
const BUTTON_HEIGHT = 32;
// Figma 7347:6285: 99×124 poster, left corners only; 16pt bookmark.
const ROW_POSTER_WIDTH = 99;
const ROW_POSTER_HEIGHT = 124;
const ROW_BOOKMARK_SIZE = 16;

type CardShowProps = {
  event: SpotlightEvent;
  onPress: () => void;
  saved: boolean;
  onToggleSave: () => void;
  testID: string;
};

function showTitle(event: SpotlightEvent): string {
  return (event.shortTitle || event.title).toUpperCase();
}

function accessibilityLabel(event: SpotlightEvent): string {
  return `${event.shortTitle || event.title}, ${formatEventDateRange(event)}, ${event.city}`;
}

/**
 * Home → CARD SHOWS' UPCOMING SHOW card (Figma 7347:6601): poster beside the
 * state, title and bookmark; DATES / HOURS / VENDORS between rules; VIEW SHOW.
 * VENDORS drops out when the table count is unknown.
 */
export function CardShowHeroCard({ event, onPress, saved, onToggleSave, testID }: CardShowProps) {
  const theme = useSpotlightTheme();
  const hours = formatEventHours(event)?.replace(/ - /, '-') ?? null;
  const stats = [
    { key: 'dates', label: 'DATES', value: formatEventDateRange(event).toUpperCase() },
    { key: 'hours', label: 'HOURS', value: hours },
    { key: 'vendors', label: 'VENDORS', value: eventVendorsLabel(event) },
  ].filter((stat): stat is { key: string; label: string; value: string } => Boolean(stat.value));
  const rule = [styles.rule, { backgroundColor: theme.colors.gray200 }];

  return (
    <View style={[styles.hero, { backgroundColor: theme.colors.gray0 }]} testID={testID}>
      <Pressable
        accessibilityLabel={accessibilityLabel(event)}
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [styles.heroHead, { opacity: pressed ? 0.85 : 1 }]}
        testID={`${testID}-open`}
      >
        <EventFlyer
          height={HERO_POSTER_HEIGHT}
          radius={radii.sm}
          testID={`${testID}-flyer`}
          uri={event.flyerUrl}
          width={HERO_POSTER_WIDTH}
        />
        <View style={styles.heroText}>
          <Text numberOfLines={1} style={[theme.typography.captionTiny, { color: theme.colors.gray700 }]} testID={`${testID}-state`}>
            {eventStateLabel(event).toUpperCase()}
          </Text>
          <Text numberOfLines={2} style={theme.typography.detailTitleBold}>
            {showTitle(event)}
          </Text>
          <EventBookmarkButton onPress={onToggleSave} saved={saved} testID={`${testID}-save`} />
        </View>
      </Pressable>
      {stats.length > 0 ? (
        <>
          <View style={rule} />
          <View style={styles.statRow}>
            {stats.map((stat) => (
              <View key={stat.key} style={styles.stat} testID={`${testID}-stat-${stat.key}`}>
                <Text style={[theme.typography.captionTiny, { color: theme.colors.gray600 }]}>{stat.label}</Text>
                <Text numberOfLines={1} style={theme.typography.bodyMedium}>{stat.value}</Text>
              </View>
            ))}
          </View>
          <View style={rule} />
        </>
      ) : null}
      <Button
        label="View show"
        labelStyleVariant="overline"
        onPress={onPress}
        shape="rounded"
        size="xs"
        style={styles.button}
        testID={`${testID}-view`}
        uppercase
        variant="dark"
      />
    </View>
  );
}

/**
 * One ALL SHOWS row on Home → CARD SHOWS (Figma 7347:6285): gray-50, poster
 * flush left, state, Bold-15 title, dates | hours, 16pt bookmark.
 */
export function CardShowRow({ event, onPress, saved, onToggleSave, testID }: CardShowProps) {
  const theme = useSpotlightTheme();
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel(event)}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, { backgroundColor: theme.colors.gray50, opacity: pressed ? 0.85 : 1 }]}
      testID={testID}
    >
      <EventFlyer
        height={ROW_POSTER_HEIGHT}
        radius={radii.sm}
        style={styles.rowPoster}
        uri={event.flyerUrl}
        width={ROW_POSTER_WIDTH}
      />
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={[theme.typography.captionTiny, { color: theme.colors.gray700 }]} testID={`${testID}-state`}>
          {eventStateLabel(event).toUpperCase()}
        </Text>
        <Text numberOfLines={1} style={[theme.typography.feedRowTitle, { color: theme.colors.gray900 }]}>
          {showTitle(event)}
        </Text>
        <EventTimingLine event={event} />
        <EventBookmarkButton onPress={onToggleSave} saved={saved} size={ROW_BOOKMARK_SIZE} testID={`${testID}-save`} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hero: {
    ...shadows.haloTight,
    borderCurve: 'continuous',
    borderRadius: radii.md,
    gap: spacing.sm,
    padding: spacing.sm,
  },
  heroHead: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  heroText: {
    alignItems: 'flex-start',
    flex: 1,
    gap: HERO_TITLE_GAP,
    minWidth: 0,
  },
  rule: {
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
  row: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    flexDirection: 'row',
    gap: spacing.xs,
  },
  // Square right edge: the poster sits flush in the row's rounded left side.
  rowPoster: {
    borderBottomRightRadius: 0,
    borderCurve: 'continuous',
    borderTopRightRadius: 0,
  },
  rowText: {
    alignItems: 'flex-start',
    flex: 1,
    gap: spacing.xxxs,
    minWidth: 0,
    paddingRight: spacing.xs,
  },
});
