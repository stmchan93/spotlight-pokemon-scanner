import { memo } from 'react';
import { Image, Pressable, StyleSheet, View, type AccessibilityActionEvent } from 'react-native';

import type { CardFavoriteEntry } from '@spotlight/api-client';
import {
  AppText,
  PriceSparkline,
  RollingNumber,
  SelectionCheckCircle,
  SlabFrame,
  TargetProgressRing,
  TargetStatePill,
  borderWidths,
  layout,
  radii,
  spacing,
  targetStatePalette,
  textStyles,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { getCardImageUrl } from '@/lib/card-images';
import {
  formatTargetUsd,
  targetDistanceLabel,
  type ResolvedWatchTarget,
} from '@/features/wishlist/watch-target';

/*
  One Watchlist row, Robinhood-style ("C4", owner 2026-11-28):

    [thumb] name / #number / set  [ big sparkline + dashed target ]  price
                                                                     ◔ 🎯 $40
                                                                     $9 away

  No target → price, then "+ Target". Printing, condition, the since-watched
  change, momentum and the listing pill live on the card page, not here.
*/

export const HIT_MOMENT_LABEL = 'Hit target 🎯';

// ~3x the old 62×22 mini chart. Fixed, so the name and set flex around it.
const SPARK_WIDTH = 120;
const SPARK_HEIGHT = 40;
const RING_SIZE = 14;
const SLAB_THUMBNAIL_WIDTH = 50;
const SLAB_THUMBNAIL_HEIGHT = 80;

export type WatchlistRowProps = {
  entry: CardFavoriteEntry;
  target: ResolvedWatchTarget;
  /** The one-time "Hit target" moment: badge + green tint while it lasts. */
  hitMoment?: boolean;
  editMode?: boolean;
  selected?: boolean;
  /** The since-watched series; null → no chart (new watch, or trend gated off). */
  sparkPoints: number[] | null;
  onPress: () => void;
  /** origin `row_prompt` from "+ Target", `sheet` from long-press / the target block. */
  onEditTarget: (origin: 'row_prompt' | 'sheet') => void;
  testID: string;
};

function formatPrice(amount: number, currencyCode: string): string {
  return new Intl.NumberFormat('en-US', {
    currency: currencyCode,
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
    style: 'currency',
  }).format(amount);
}

function metaLine(entry: CardFavoriteEntry): string {
  return [entry.cardNumber?.trim(), entry.setName?.trim()].filter(Boolean).join(' · ');
}

function WatchlistRowInner({
  entry,
  target,
  hitMoment = false,
  editMode = false,
  selected = false,
  sparkPoints,
  onPress,
  onEditTarget,
  testID,
}: WatchlistRowProps) {
  const theme = useSpotlightTheme();

  const currencyCode = entry.currencyCode ?? 'USD';
  // A withheld (stale / untrusted) price shows "—".
  const price = !entry.priceStatus && typeof entry.marketPrice === 'number' && Number.isFinite(entry.marketPrice)
    ? entry.marketPrice
    : null;
  const priceLabel = price !== null ? formatPrice(price, currencyCode) : '—';
  const hasTarget = target.state !== 'none' && target.targetUsd !== null;
  const palette = targetStatePalette(theme.colors, target.state === 'none' ? 'far' : target.state);
  const distance = targetDistanceLabel(target, { withPercent: false });
  // The dollar amount rolls when a refresh moves it; "away" stays put.
  const rollingAway = (target.state === 'close' || target.state === 'far')
    && target.distanceUsd !== null && target.distanceUsd > 0
    ? formatTargetUsd(target.distanceUsd)
    : null;
  const targetText = target.targetUsd !== null ? formatTargetUsd(target.targetUsd) : null;
  const ringFraction = target.state === 'hit' ? 1 : target.fraction ?? 0;
  const showSpark = Array.isArray(sparkPoints) && sparkPoints.length >= 2;
  const meta = metaLine(entry);
  const grader = (entry.slabContext?.grader ?? '').trim();
  const imageUrl = getCardImageUrl(entry, 'small');

  const accent = editMode
    ? null
    : hitMoment
      ? { color: theme.colors.targetHit, tint: theme.colors.targetHitSurface }
      : target.state === 'hit'
        ? { color: theme.colors.targetHit, tint: null }
        : target.state === 'close'
          ? { color: theme.colors.targetClose, tint: null }
          : null;

  const accessibilityLabel = [
    entry.name,
    meta,
    priceLabel === '—' ? 'No price' : priceLabel,
    hasTarget && targetText ? `target ${targetText}` : 'no target',
    hasTarget ? distance : null,
    hitMoment ? 'Hit target' : null,
  ].filter(Boolean).join(', ');
  const targetActionName = hasTarget ? 'Edit target' : 'Set target';

  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === 'editTarget') {
      onEditTarget(hasTarget ? 'sheet' : 'row_prompt');
    } else if (event.nativeEvent.actionName === 'activate') {
      onPress();
    }
  };

  const thumbnail = grader ? (
    <View style={styles.slabThumbnail} testID={`${testID}-thumbnail`}>
      <SlabFrame
        cardNumber={entry.cardNumber}
        grade={entry.slabContext?.grade ?? null}
        grader={grader}
        setLine={entry.setName}
        size="sm"
        testID={`${testID}-slab-frame`}
        title={entry.name}
      >
        {imageUrl ? (
          <Image
            accessibilityIgnoresInvertColors
            resizeMode="cover"
            source={{ uri: imageUrl }}
            style={StyleSheet.absoluteFill}
            testID={`${testID}-image`}
          />
        ) : (
          <View style={[styles.placeholder, { backgroundColor: theme.colors.field }]} />
        )}
      </SlabFrame>
    </View>
  ) : (
    <View style={[styles.thumbnail, { backgroundColor: theme.colors.field }]} testID={`${testID}-thumbnail`}>
      {imageUrl ? (
        <Image
          accessibilityIgnoresInvertColors
          resizeMode="cover"
          source={{ uri: imageUrl }}
          style={StyleSheet.absoluteFill}
          testID={`${testID}-image`}
        />
      ) : (
        <View style={styles.placeholder}>
          <AppText color="textSecondary" variant="micro">CARD</AppText>
        </View>
      )}
    </View>
  );

  return (
    <Pressable
      accessibilityActions={editMode ? undefined : [{ name: 'activate' }, { name: 'editTarget', label: targetActionName }]}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={editMode ? { selected } : undefined}
      delayLongPress={350}
      onAccessibilityAction={handleAccessibilityAction}
      // Not while multi-selecting: the row is a selection target then.
      onLongPress={editMode ? undefined : () => onEditTarget('sheet')}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: accent?.tint ?? theme.colors.gray0,
          borderBottomColor: theme.colors.gray300,
          opacity: pressed ? 0.82 : 1,
        },
      ]}
      testID={testID}
    >
      {accent ? (
        <View
          pointerEvents="none"
          style={[styles.accentRule, { backgroundColor: accent.color }]}
          testID={`${testID}-accent`}
        />
      ) : null}

      {editMode ? (
        <View style={styles.selectLeading} testID={`${testID}-select`}>
          <SelectionCheckCircle selected={selected} />
        </View>
      ) : null}

      {thumbnail}

      {/* Name truncates first; the set gives way before the price ever does. */}
      <View style={styles.copy}>
        <AppText color="gray900" numberOfLines={1} variant="titleSmall">
          {entry.name}
        </AppText>
        {meta ? (
          <AppText color="gray600" numberOfLines={1} testID={`${testID}-meta`} variant="caption">
            {meta}
          </AppText>
        ) : null}
      </View>

      <View style={styles.chart}>
        {showSpark ? (
          <PriceSparkline
            height={SPARK_HEIGHT}
            points={sparkPoints ?? []}
            referenceLine={hasTarget && target.targetUsd !== null
              ? { value: target.targetUsd, dashed: true, color: theme.colors.targetLine }
              : null}
            testID={`${testID}-sparkline`}
            trendPct={entry.sinceAddedChangePercent ?? null}
            width={SPARK_WIDTH}
          />
        ) : null}
      </View>

      <View pointerEvents={editMode ? 'none' : 'box-none'} style={styles.right}>
        {price !== null ? (
          <RollingNumber
            style={[styles.price, { color: theme.colors.gray900 }]}
            testID={`${testID}-price`}
            value={priceLabel}
          />
        ) : (
          <AppText color="gray500" numberOfLines={1} style={styles.price} testID={`${testID}-price`}>
            {priceLabel}
          </AppText>
        )}

        {hasTarget ? (
          <Pressable
            hitSlop={8}
            onPress={() => onEditTarget('sheet')}
            style={styles.targetBlock}
            testID={`${testID}-distance`}
          >
            <View style={styles.targetLine}>
              <TargetProgressRing
                fraction={ringFraction}
                size={RING_SIZE}
                state={target.state === 'none' ? 'far' : target.state}
                testID={`${testID}-ring`}
              />
              <AppText color="gray600" numberOfLines={1} testID={`${testID}-target-label`} variant="caption">
                {`🎯 ${targetText}`}
              </AppText>
            </View>
            {hitMoment ? (
              <TargetStatePill label={HIT_MOMENT_LABEL} state="hit" testID={`${testID}-hit-moment`} />
            ) : rollingAway ? (
              <View accessibilityLabel={distance ?? undefined} style={styles.awayLine} testID={`${testID}-distance-label`}>
                <RollingNumber
                  style={[textStyles.caption, { color: palette.text }]}
                  testID={`${testID}-distance-amount`}
                  value={rollingAway}
                />
                <AppText style={{ color: palette.text }} variant="caption">{' away'}</AppText>
              </View>
            ) : (
              <AppText
                numberOfLines={1}
                style={{ color: palette.text }}
                testID={`${testID}-distance-label`}
                variant={target.state === 'hit' ? 'captionMedium' : 'caption'}
              >
                {distance}
              </AppText>
            )}
          </Pressable>
        ) : (
          <Pressable
            hitSlop={8}
            onPress={() => onEditTarget('row_prompt')}
            testID={`${testID}-set-target`}
          >
            <AppText color="brandStrong" numberOfLines={1} variant="captionMedium">+ Target</AppText>
          </Pressable>
        )}
      </View>
    </Pressable>
  );
}

export const WatchlistRow = memo(WatchlistRowInner);

const styles = StyleSheet.create({
  accentRule: {
    borderBottomRightRadius: radii.pill,
    borderCurve: 'continuous',
    borderTopRightRadius: radii.pill,
    bottom: spacing.xs,
    left: 0,
    position: 'absolute',
    top: spacing.xs,
    width: borderWidths.accentRule,
  },
  awayLine: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  chart: {
    flexShrink: 0,
    height: SPARK_HEIGHT,
    justifyContent: 'center',
    width: SPARK_WIDTH,
  },
  copy: {
    flexBasis: 0,
    flexGrow: 1,
    flexShrink: 1,
    gap: spacing.xxxs,
    minWidth: 0,
  },
  placeholder: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  price: {
    ...textStyles.feedRowTitle,
    textAlign: 'right',
  },
  right: {
    alignItems: 'flex-end',
    flexShrink: 0,
    gap: spacing.xxxs,
  },
  row: {
    alignItems: 'center',
    borderBottomWidth: borderWidths.containerRule,
    flexDirection: 'row',
    gap: spacing.xxs,
    paddingHorizontal: layout.pageGutter,
    paddingVertical: spacing.xs,
  },
  selectLeading: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  slabThumbnail: {
    height: SLAB_THUMBNAIL_HEIGHT,
    position: 'relative',
    width: SLAB_THUMBNAIL_WIDTH,
  },
  targetBlock: {
    alignItems: 'flex-end',
    gap: spacing.xxxs,
  },
  targetLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxxs,
  },
  thumbnail: {
    borderCurve: 'continuous',
    borderRadius: layout.inventoryArtRadiusRaw,
    height: layout.rowThumbnailHeight,
    overflow: 'hidden',
    width: layout.rowThumbnailWidth,
  },
});
