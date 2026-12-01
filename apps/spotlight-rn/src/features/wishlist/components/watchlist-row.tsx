import { memo, useState } from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';

import type { CardFavoriteEntry } from '@spotlight/api-client';
import {
  AppText,
  PriceSparkline,
  SLAB_FRAME_ASPECT,
  SelectionCheckCircle,
  SlabFrame,
  borderWidths,
  layout,
  radii,
  spacing,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { getCardImageUrl } from '@/lib/card-images';
import { AnalyticsEvent } from '@/lib/observability/analytics-events';
import { capturePostHogEvent } from '@/lib/observability/posthog';
import {
  WATCH_PRICE_PILL_HEIGHT,
  WATCH_PRICE_PILL_WIDTH,
  WatchPricePill,
} from '@/features/wishlist/components/watch-price-pill';
import {
  formatChangePct,
  watchPillContent,
  watchShownPrice,
  watchWindowChangePct,
  type WatchPillMode,
} from '@/features/wishlist/watch-change';
import {
  formatTargetUsd,
  targetDistanceLabel,
  type ResolvedWatchTarget,
} from '@/features/wishlist/watch-target';

/*
  One Watchlist row, Robinhood-style ("G2", owner 2026-11-28): the card column
  takes most of the width, the chart the rest, and the pill a fixed width so
  pills align down the list.

    [thumb] name           ╱╲  ╱‾╲       ┌────────┐
            #111 · set    ╱‾  ╲╱  ╲_    │ $37.54 │
                         - - - - -[$40]  └────────┘

  The target is the purple dashed line ending in a "$40" tag on the chart
  (owner picked this over a caption under the pill, 2026-11-29). No emoji.
*/

export const HIT_MOMENT_LABEL = 'Hit target';

/** Gap between the columns (the header uses it too, so labels align). */
export const WATCHLIST_COLUMN_GAP = spacing.xxs;
/** Card : chart share of what the fixed pill column leaves (≈ 0.45 : 0.35). */
export const WATCHLIST_CARD_FLEX = 45;
export const WATCHLIST_CHART_FLEX = 35;
export const WATCHLIST_PILL_COLUMN_WIDTH = WATCH_PRICE_PILL_WIDTH;

const SPARK_HEIGHT = 44;
const THUMB_WIDTH = 44;
const THUMB_HEIGHT = 61;
// Same height as a raw thumb; the case is narrower.
const SLAB_THUMB_WIDTH = Math.round(THUMB_HEIGHT * SLAB_FRAME_ASPECT);
const SELECT_SIZE = 24;

export type WatchlistRowProps = {
  entry: CardFavoriteEntry;
  target: ResolvedWatchTarget;
  /** The one-time "Hit target" moment: badge + green tint while it lasts. */
  hitMoment?: boolean;
  editMode?: boolean;
  selected?: boolean;
  /** The 1M series; null → no chart. */
  sparkPoints: number[] | null;
  /** What the price pill shows; tapping it calls `onCyclePillMode`. */
  pillMode?: WatchPillMode;
  onCyclePillMode?: () => void;
  onPress: () => void;
  /** origin `row_prompt` for a first target, `sheet` to edit one. Also the "$40" tag's tap. */
  onEditTarget: (origin: 'row_prompt' | 'sheet') => void;
  /** Long-press (not in edit mode): the row's actions menu. */
  onOpenMenu?: () => void;
  /** VoiceOver's "Remove" action — the menu's Remove without the long-press. */
  onRemove?: () => void;
  /** Ekalight Pro: this target's alert is paused (past the free alert cards). */
  alertsLocked?: boolean;
  onUnlockAlerts?: () => void;
  testID: string;
};

export const ALERT_LOCKED_LABEL = 'Alert paused · Pro';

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
  pillMode = 'price',
  onCyclePillMode,
  onPress,
  onEditTarget,
  onOpenMenu,
  onRemove,
  alertsLocked = false,
  onUnlockAlerts,
  testID,
}: WatchlistRowProps) {
  const theme = useSpotlightTheme();
  const window = useWindowDimensions();

  // Until the chart column lays out, estimate its share of the row.
  const leading = editMode ? SELECT_SIZE + WATCHLIST_COLUMN_GAP : 0;
  const flexible = window.width - layout.pageGutter * 2 - leading - WATCHLIST_COLUMN_GAP * 2 - WATCHLIST_PILL_COLUMN_WIDTH;
  const estimatedColumn = Math.max(
    0,
    (flexible * WATCHLIST_CHART_FLEX) / (WATCHLIST_CARD_FLEX + WATCHLIST_CHART_FLEX),
  );
  const [measuredChartWidth, setMeasuredChartWidth] = useState<number | null>(null);
  const chartWidth = Math.floor(measuredChartWidth ?? estimatedColumn);
  const handleChartLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    setMeasuredChartWidth((previous) => (previous === next ? previous : next));
  };

  const hasTarget = target.state !== 'none' && target.targetUsd !== null;
  const showAlertLock = alertsLocked && hasTarget && !editMode && onUnlockAlerts != null;
  const isHit = target.state === 'hit';
  const pill = watchPillContent(pillMode, entry, target);
  const windowPct = watchWindowChangePct(entry);
  const targetText = target.targetUsd !== null ? formatTargetUsd(target.targetUsd) : null;
  const distance = targetDistanceLabel(target, { withPercent: false });
  const showSpark = Array.isArray(sparkPoints) && sparkPoints.length >= 2 && chartWidth > 0;
  const meta = metaLine(entry);
  const grader = (entry.slabContext?.grader ?? '').trim();
  const imageUrl = getCardImageUrl(entry, 'small');
  // The price is always spoken; another pill mode is spoken after it.
  const priceSpoken = pillMode === 'price' ? pill.accessibilityLabel : watchPillContent('price', entry, target).accessibilityLabel;

  const accent = editMode
    ? null
    : hitMoment
      ? { color: theme.colors.targetHit, tint: theme.colors.targetHitSurface }
      : isHit
        ? { color: theme.colors.targetHit, tint: null }
        : target.state === 'close'
          ? { color: theme.colors.targetClose, tint: null }
          : null;

  const accessibilityLabel = [
    entry.name,
    meta,
    priceSpoken,
    pillMode !== 'price' ? pill.accessibilityLabel : null,
    windowPct !== null ? `1M ${formatChangePct(windowPct)}` : null,
    hasTarget && targetText ? `target ${targetText}` : 'no target',
    hasTarget ? distance : null,
    hitMoment ? 'Hit target' : null,
    showAlertLock ? 'alert paused, Pro' : null,
  ].filter(Boolean).join(', ');
  const targetActionName = hasTarget ? 'Edit target' : 'Set target';

  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === 'editTarget') {
      onEditTarget(hasTarget ? 'sheet' : 'row_prompt');
    } else if (event.nativeEvent.actionName === 'remove') {
      onRemove?.();
    } else if (event.nativeEvent.actionName === 'activate') {
      onPress();
    }
  };

  const image = imageUrl ? (
    <Image
      accessibilityIgnoresInvertColors
      resizeMode="cover"
      source={{ uri: imageUrl }}
      style={StyleSheet.absoluteFill}
      testID={`${testID}-image`}
    />
  ) : null;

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
        {image ?? <View style={[styles.placeholder, { backgroundColor: theme.colors.field }]} />}
      </SlabFrame>
    </View>
  ) : (
    <View style={[styles.thumbnail, { backgroundColor: theme.colors.field }]} testID={`${testID}-thumbnail`}>
      {image ?? (
        <View style={styles.placeholder}>
          <AppText color="textSecondary" variant="captionTiny">CARD</AppText>
        </View>
      )}
    </View>
  );

  return (
    <Pressable
      accessibilityActions={editMode ? undefined : [
        { name: 'activate' },
        { name: 'editTarget', label: targetActionName },
        ...(onRemove ? [{ name: 'remove', label: 'Remove' }] : []),
      ]}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={editMode ? { selected } : undefined}
      delayLongPress={350}
      onAccessibilityAction={handleAccessibilityAction}
      // Not while multi-selecting: the row is a selection target then.
      onLongPress={editMode ? undefined : onOpenMenu}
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
          <SelectionCheckCircle selected={selected} size={SELECT_SIZE} />
        </View>
      ) : null}

      {/* Column 1: thumb + name / number · set. */}
      <View style={[styles.column, styles.cardColumn]} testID={`${testID}-col-card`}>
        {thumbnail}
        <View style={styles.copy}>
          <AppText color="gray900" numberOfLines={1} testID={`${testID}-name`} variant="bodyStrong">
            {entry.name}
          </AppText>
          {meta ? (
            <AppText color="gray600" numberOfLines={1} testID={`${testID}-meta`} variant="caption">
              {meta}
            </AppText>
          ) : null}
          {showAlertLock ? (
            <Pressable
              accessibilityHint="Opens Ekalight Pro"
              accessibilityRole="button"
              hitSlop={spacing.xxs}
              onPress={onUnlockAlerts}
              testID={`${testID}-alert-locked`}
            >
              <AppText color="brandStrong" numberOfLines={1} variant="overlineMedium">
                {ALERT_LOCKED_LABEL}
              </AppText>
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* Column 2: the 1M chart, with the target dashed across it. */}
      <View onLayout={handleChartLayout} style={[styles.column, styles.chartColumn]} testID={`${testID}-col-chart`}>
        {showSpark ? (
          <PriceSparkline
            height={SPARK_HEIGHT}
            points={sparkPoints ?? []}
            referenceLine={hasTarget && target.targetUsd !== null
              ? {
                value: target.targetUsd,
                dashed: true,
                color: theme.colors.targetLine,
                label: targetText,
                // Tap the "$40" tag to edit it; the rest of the row opens the card.
                onPressLabel: editMode ? null : () => {
                  capturePostHogEvent(AnalyticsEvent.watchlistTargetTagTapped);
                  onEditTarget('sheet');
                },
              }
              : null}
            testID={`${testID}-sparkline`}
            trendPct={windowPct}
            width={chartWidth}
          />
        ) : null}
      </View>

      {/* Column 3: the fixed-width outlined pill (tap flips every row's mode). */}
      <View
        pointerEvents={editMode ? 'none' : 'box-none'}
        style={styles.pillColumn}
        testID={`${testID}-col-pill`}
      >
        <WatchPricePill
          accessibilityLabel={pill.accessibilityLabel}
          disabled={editMode}
          hitBadge={isHit}
          onPress={onCyclePillMode}
          rolling={pillMode === 'price' && watchShownPrice(entry) !== null}
          testID={`${testID}-pill`}
          text={pill.text}
          textTestID={pillMode === 'price' ? `${testID}-price` : `${testID}-pill-text`}
          tone={pill.tone}
        />
        {/* Out of flow, so pills stay aligned. Only the one-time hit moment
            shows here; the target itself is the "$40" tag on the chart. */}
        {hitMoment ? (
          <View pointerEvents="none" style={styles.pillCaption}>
            <AppText
              color="targetHit"
              numberOfLines={1}
              testID={`${testID}-hit-moment`}
              variant="overlineMedium"
            >
              {HIT_MOMENT_LABEL}
            </AppText>
          </View>
        ) : null}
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
    bottom: spacing.xxxs,
    left: 0,
    position: 'absolute',
    top: spacing.xxxs,
    width: borderWidths.accentRule,
  },
  cardColumn: {
    alignItems: 'center',
    flexDirection: 'row',
    flexGrow: WATCHLIST_CARD_FLEX,
    gap: spacing.xxs,
  },
  chartColumn: {
    flexGrow: WATCHLIST_CHART_FLEX,
    height: SPARK_HEIGHT,
    justifyContent: 'center',
  },
  // Zero basis: card and chart split what the pill leaves by their grow only.
  column: {
    flexBasis: 0,
    flexShrink: 1,
    minWidth: 0,
  },
  copy: {
    flex: 1,
    gap: spacing.xxxs / 2,
    minWidth: 0,
  },
  pillColumn: {
    alignItems: 'flex-end',
    flexGrow: 0,
    flexShrink: 0,
    justifyContent: 'center',
    width: WATCHLIST_PILL_COLUMN_WIDTH,
  },
  // The column hugs the pill, so this sits just under it, right-aligned.
  pillCaption: {
    alignItems: 'flex-end',
    position: 'absolute',
    right: 0,
    top: WATCH_PRICE_PILL_HEIGHT + spacing.xxxs / 2,
  },
  placeholder: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  row: {
    alignItems: 'center',
    borderBottomWidth: borderWidths.containerRule,
    flexDirection: 'row',
    gap: WATCHLIST_COLUMN_GAP,
    paddingHorizontal: layout.pageGutter,
    paddingVertical: spacing.sm,
  },
  selectLeading: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  slabThumbnail: {
    height: THUMB_HEIGHT,
    position: 'relative',
    width: SLAB_THUMB_WIDTH,
  },
  thumbnail: {
    borderCurve: 'continuous',
    borderRadius: layout.inventoryArtRadiusRaw,
    height: THUMB_HEIGHT,
    overflow: 'hidden',
    width: THUMB_WIDTH,
  },
});
