import { useRef } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent } from 'react-native';
import { Eye, EyeClosed, NavArrowDown, Plus } from 'iconoir-react-native';
import Svg, { Path } from 'react-native-svg';

import type { PortfolioRangeSummary, PortfolioSummary } from '@spotlight/api-client';
import {
  IconButton,
  RollingNumberText,
  type PopoverAnchorRect,
  Text,
  colors,
  spacing,
  textStyles,
  useSpotlightTheme,
} from '@spotlight/design-system';

import {
  HIDDEN_VALUE_MASK as hiddenValueMask,
  UNKNOWN_VALUE_MASK as unknownValueMask,
  formatCurrency,
} from './portfolio-formatting';
import type { PortfolioChartActivePoint } from './portfolio-chart-card';

type PortfolioBalanceHeaderProps = {
  summary: PortfolioSummary;
  /**
   * The value AND change for the range the chart is currently showing.
   *
   * `summary` carries the open range only, so reading it here left the same
   * number under the balance no matter which pill was selected. Null while the
   * selected range is loading (or on a payload predating per-range summaries)
   * — then `summary` supplies both the value and the change.
   */
  rangeSummary?: PortfolioRangeSummary | null;
  /**
   * "Since Apr 2026" when the selected range is clamped shorter than its
   * label promises. Shares the scrub-date slot, so it costs no layout.
   */
  rangeCaption?: string | null;
  activeChartPoint: PortfolioChartActivePoint | null;
  isSummaryHidden: boolean;
  /**
   * Whether `summary` is this collection's real total yet.
   *
   * ZERO IS A CLAIM, NOT A PLACEHOLDER. Switching collections drops the
   * dashboard to an empty one on purpose (the previous collection's balance
   * under the new collection's name is worse than nothing), and an empty
   * dashboard's `currentValue` is 0 — which rendered as "$0.00" for the whole
   * 5-10s refetch and read as a portfolio that had just vanished. An empty
   * collection really is $0, so "not loaded" has to be its own state rather
   * than something inferred from the number.
   */
  isValueKnown?: boolean;
  /** Eyebrow over the balance — the active collection's name (Figma 5938:16783). */
  label?: string;
  /** Makes the eyebrow a picker: label + 16pt ⌄ (Figma 7104:36581 / 7104:36196). */
  onPressLabel?: () => void;
  /** Off while there is only one collection: the ⌄ promises a choice. The label still opens the sheet. */
  showLabelChevron?: boolean;
  /** Adds a bold + after the label that starts a new collection (people didn't find it behind the ⌄). */
  onPressAddCollection?: () => void;
  onToggleHidden: () => void;
  testIDPrefix?: string;
  /**
   * 'compact' = Home → OVERVIEW's card (Figma 7251:4448): eyebrow / value with
   * the range caption inline ("$17,400.47 (7 days)") / change, gap 2, no eye
   * button — tapping the value toggles hidden instead. Default is Profile's.
   */
  variant?: 'default' | 'compact';
  /** Compact only: makes the inline range caption a picker; gets the caption's window rect. */
  onPressRangeCaption?: (anchor: PopoverAnchorRect) => void;
};

type MeasurableNode = {
  measureInWindow?: (callback: (x: number, y: number, width: number, height: number) => void) => void;
} | null;


type ChangeDirection = 'up' | 'down' | 'flat';

function directionFromValue(value: number): ChangeDirection {
  if (value > 0) return 'up';
  if (value < 0) return 'down';
  return 'flat';
}

function formatUnsignedPercent(value: number) {
  return `${Math.abs(value).toFixed(2)}%`;
}

export function PortfolioBalanceHeader({
  summary,
  rangeSummary = null,
  rangeCaption = null,
  activeChartPoint,
  isSummaryHidden,
  isValueKnown = true,
  label = 'Portfolio',
  onPressLabel,
  showLabelChevron = true,
  onPressAddCollection,
  onToggleHidden,
  testIDPrefix = 'portfolio',
  variant = 'default',
  onPressRangeCaption,
}: PortfolioBalanceHeaderProps) {
  const theme = useSpotlightTheme();
  const captionRef = useRef<View | null>(null);

  // Value and change come from ONE source so they move together: a scrubbed
  // point, else the selected range's summary, else the open-range summary.
  // Reading the value from `summary` and the change from `rangeSummary` let
  // them land seconds apart on a range switch.
  const restingChange = rangeSummary ?? summary;
  // Scrubbing the chart always shows the scrubbed point — you cannot scrub a
  // chart that has not loaded.
  const rawValueLabel = activeChartPoint?.valueLabel
    ?? (isValueKnown ? formatCurrency(restingChange.currentValue) : unknownValueMask);
  const valueLabel = isSummaryHidden ? hiddenValueMask : rawValueLabel;

  // Per Figma the resting delta row omits the date; the label only appears
  // while scrubbing the chart. At rest the slot carries the range caption, so
  // a clamped window can say how far back it really goes.
  const scrubDateLabel = activeChartPoint?.dateLabel ?? rangeCaption;

  const changeAmount = activeChartPoint ? activeChartPoint.changeAmount : restingChange.changeAmount;
  const changePercent = activeChartPoint ? activeChartPoint.changePercent : restingChange.changePercent;
  const direction = directionFromValue(changeAmount);

  const showChange = isValueKnown || activeChartPoint != null;
  const amountLabel = isSummaryHidden
    ? hiddenValueMask
    : showChange
      ? formatCurrency(Math.abs(changeAmount))
      : unknownValueMask;
  // Null percent = the baseline was too near zero for a ratio to mean
  // anything. Drop the group entirely; the dollar change still stands.
  const percentLabel = changePercent == null
    ? null
    : isSummaryHidden
      ? hiddenValueMask
      : showChange
        ? formatUnsignedPercent(changePercent)
        : unknownValueMask;

  const changeColor =
    direction === 'down'
      ? theme.colors.red400
      : theme.colors.green400;

  const labelNode = onPressLabel ? (
    <Pressable
      accessibilityLabel={`${label}, choose collection`}
      accessibilityRole="button"
      hitSlop={spacing.xxs}
      onPress={onPressLabel}
      style={({ pressed }) => [
        styles.labelRow,
        onPressAddCollection ? styles.labelRowBesideAdd : null,
        { opacity: pressed ? 0.6 : 1 },
      ]}
      testID={`${testIDPrefix}-balance-label-picker`}
    >
      <Text numberOfLines={1} style={styles.portfolioLabel} testID={`${testIDPrefix}-balance-label`}>
        {label.toUpperCase()}
      </Text>
      {showLabelChevron ? (
        <NavArrowDown
          color={colors.gray600}
          height={LABEL_CHEVRON}
          testID={`${testIDPrefix}-balance-label-chevron`}
          width={LABEL_CHEVRON}
        />
      ) : null}
    </Pressable>
  ) : (
    <Text numberOfLines={1} style={styles.portfolioLabel} testID={`${testIDPrefix}-balance-label`}>
      {label.toUpperCase()}
    </Text>
  );

  const changeIndicator = (
    <>
      <View style={styles.changeIndicator} testID={`${testIDPrefix}-summary-delta`}>
        <ChangeDirectionIcon direction={direction} color={changeColor} />
        <Text style={[styles.changeText, { color: changeColor }]}>
          {amountLabel}
        </Text>
      </View>
      {percentLabel ? (
        <View style={styles.percentGroup} testID={`${testIDPrefix}-summary-delta-percent`}>
          <Text style={[styles.changeText, { color: changeColor }]}>({percentLabel})</Text>
        </View>
      ) : null}
    </>
  );

  if (variant === 'compact') {
    // Scrubbing swaps the range for the scrubbed date; only the range is a picker.
    const isCaptionPicker = onPressRangeCaption != null && activeChartPoint == null;
    const openRangePicker = (event: GestureResponderEvent) => {
      if (!onPressRangeCaption) {
        return;
      }
      // Never depend on measureInWindow calling back (detached node, test
      // renderer): fall back to the tap point, which lies inside the caption.
      const { pageX = 0, pageY = 0 } = event?.nativeEvent ?? {};
      let opened = false;
      const openOnce = (anchor: PopoverAnchorRect) => {
        if (!opened) {
          opened = true;
          onPressRangeCaption(anchor);
        }
      };
      const node = captionRef.current as MeasurableNode;
      if (node && typeof node.measureInWindow === 'function') {
        node.measureInWindow((x, y, width, height) => openOnce({ height, width, x, y }));
      }
      setTimeout(() => openOnce({ height: 0, width: 0, x: pageX, y: pageY }), CAPTION_MEASURE_FALLBACK_MS);
    };
    const captionText = scrubDateLabel ? (
      <Text
        style={[textStyles.captionMedium, { color: theme.colors.gray600 }]}
        testID={`${testIDPrefix}-summary-delta-date`}
      >
        ({scrubDateLabel})
      </Text>
    ) : null;

    return (
      <View
        style={[styles.compactBlock, { paddingHorizontal: theme.layout.pageGutter }]}
        testID={`${testIDPrefix}-balance-header`}
      >
        {labelNode}
        <View style={styles.compactValueRow}>
          <Pressable
            accessibilityLabel={isSummaryHidden ? 'Show portfolio value' : 'Hide portfolio value'}
            accessibilityRole="button"
            onPress={onToggleHidden}
            style={styles.compactValue}
            testID={`${testIDPrefix}-summary-visibility-toggle`}
          >
            <RollingNumberText
              style={[styles.value, { color: theme.colors.gray900 }]}
              testID={`${testIDPrefix}-summary-value`}
              value={valueLabel}
            />
          </Pressable>
          {captionText && isCaptionPicker ? (
            <Pressable
              accessibilityLabel={`Range: ${scrubDateLabel}, change range`}
              accessibilityRole="button"
              hitSlop={spacing.xxs}
              onPress={openRangePicker}
              ref={captionRef}
              style={({ pressed }) => [styles.compactCaption, { opacity: pressed ? 0.6 : 1 }]}
              testID={`${testIDPrefix}-range-caption`}
            >
              {captionText}
            </Pressable>
          ) : captionText ? (
            <View style={styles.compactCaption}>{captionText}</View>
          ) : null}
        </View>
        <View style={styles.changeRow}>{changeIndicator}</View>
      </View>
    );
  }

  return (
    <View
      style={[styles.block, { paddingHorizontal: theme.layout.pageGutter }]}
      testID={`${testIDPrefix}-balance-header`}
    >
      <View style={styles.topGroup}>
        {onPressAddCollection ? (
          <View style={styles.labelWithAdd}>
            {labelNode}
            <IconButton
              accessibilityLabel="New collection"
              onPress={onPressAddCollection}
              shape="circle"
              size={ADD_BUTTON}
              style={{ backgroundColor: theme.colors.gray900 }}
              testID={`${testIDPrefix}-add-collection`}
              variant="filled"
            >
              <Plus color={theme.colors.canvas} height={ADD_GLYPH} strokeWidth={2.5} width={ADD_GLYPH} />
            </IconButton>
          </View>
        ) : labelNode}
        <View style={styles.valueRow}>
          <RollingNumberText
            style={[styles.value, { color: theme.colors.gray900 }]}
            testID={`${testIDPrefix}-summary-value`}
            value={valueLabel}
          />
          <IconButton
            accessibilityLabel={isSummaryHidden ? 'Show portfolio value' : 'Hide portfolio value'}
            onPress={onToggleHidden}
            shape="circle"
            size={32}
            testID={`${testIDPrefix}-summary-visibility-toggle`}
            variant="filled"
          >
            {isSummaryHidden ? (
              <EyeClosed color={theme.colors.gray900} height={18} width={18} />
            ) : (
              <Eye color={theme.colors.gray900} height={18} width={18} />
            )}
          </IconButton>
        </View>
      </View>

      <View style={styles.changeRow}>
        {changeIndicator}
        {scrubDateLabel ? (
          <Text
            style={[styles.dateText, { color: theme.colors.gray600 }]}
            testID={`${testIDPrefix}-summary-delta-date`}
          >
            {scrubDateLabel}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function ChangeDirectionIcon({
  direction,
  color,
}: {
  direction: ChangeDirection;
  color: string;
}) {
  // Filled triangle per Figma 2489:6757 (7px) — points up for 'up'/'flat'
  // (no zero-state icon spec) and is flipped 180° for 'down'. Path taken
  // verbatim from the Figma export so the shape matches exactly.
  return (
    <Svg
      height={7}
      style={direction === 'down' ? styles.changeIconDown : undefined}
      viewBox="0 0 7 7"
      width={7}
    >
      <Path
        d="M0.729395 5.83333L3.50023 0.875L6.27106 5.83333H0.729395Z"
        fill={color}
        stroke={color}
        strokeLinejoin="round"
        strokeWidth={0.291667}
      />
    </Svg>
  );
}

const LABEL_CHEVRON = 16;
const ADD_BUTTON = 24;
const ADD_GLYPH = 16;
// How long the range caption waits for its window rect before opening at the tap point.
const CAPTION_MEASURE_FALLBACK_MS = 50;

const styles = StyleSheet.create({
  // Figma 6502:7705: the change line sits 4 under the value row.
  block: {
    gap: 4,
  },
  // Figma 7104:36196: eyebrow / value / delta in one column, gap 4.
  topGroup: {
    gap: 4,
  },
  // Figma 7251:4450: eyebrow / value + caption / change, gap 2.
  compactBlock: {
    gap: 2,
  },
  // Caption sits on the value's baseline (a slot-machine View can't baseline-align).
  compactValueRow: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    // Figma's "$17,400.47 " trailing space at Bold 29.
    gap: spacing.xxs,
  },
  compactValue: {
    flexShrink: 1,
  },
  // Display (29/38) vs Caption-medium (13/17): their baselines sit ~4 apart from the line boxes' bottoms.
  compactCaption: {
    marginBottom: spacing.xxxs,
  },
  // Figma 7104:36581 / 7104:36196: Medium 12 gray-600.
  portfolioLabel: {
    ...textStyles.overlineMedium,
    color: colors.gray600,
    flexShrink: 1,
  },
  labelRow: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    flexShrink: 1,
  },
  labelRowBesideAdd: {
    alignSelf: 'center',
  },
  labelWithAdd: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  valueRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  // Figma "Display" (Bold 29).
  value: {
    ...textStyles.display,
    flexShrink: 1,
  },
  changeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  changeIndicator: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 2,
  },
  changeIconDown: {
    transform: [{ rotate: '180deg' }],
  },
  percentGroup: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  // Figma draws the delta raw SemiBold 14 (no library style yet).
  changeText: {
    ...textStyles.titleXsmall,
  },
  // The scrub date stays visually secondary (the Figma frame doesn't include
  // it — kept for scrub UX on the same role as the balance label).
  dateText: {
    ...textStyles.overline,
  },
});
