import { Pressable, StyleSheet, View } from 'react-native';
import { Eye, EyeClosed, NavArrowDown } from 'iconoir-react-native';
import Svg, { Path } from 'react-native-svg';

import type { PortfolioRangeSummary, PortfolioSummary } from '@spotlight/api-client';
import {
  IconButton,
  RollingNumberText,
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
  onToggleHidden: () => void;
  testIDPrefix?: string;
};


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
  onToggleHidden,
  testIDPrefix = 'portfolio',
}: PortfolioBalanceHeaderProps) {
  const theme = useSpotlightTheme();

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

  return (
    <View
      style={[styles.block, { paddingHorizontal: theme.layout.pageGutter }]}
      testID={`${testIDPrefix}-balance-header`}
    >
      <View style={styles.topGroup}>
        {onPressLabel ? (
          <Pressable
            accessibilityLabel={`${label}, choose collection`}
            accessibilityRole="button"
            hitSlop={spacing.xxs}
            onPress={onPressLabel}
            style={({ pressed }) => [styles.labelRow, { opacity: pressed ? 0.6 : 1 }]}
            testID={`${testIDPrefix}-balance-label-picker`}
          >
            <Text numberOfLines={1} style={styles.portfolioLabel} testID={`${testIDPrefix}-balance-label`}>
              {label.toUpperCase()}
            </Text>
            <NavArrowDown color={colors.gray600} height={LABEL_CHEVRON} width={LABEL_CHEVRON} />
          </Pressable>
        ) : (
          <Text numberOfLines={1} style={styles.portfolioLabel} testID={`${testIDPrefix}-balance-label`}>
            {label.toUpperCase()}
          </Text>
        )}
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

const styles = StyleSheet.create({
  // Figma 6502:7705: the change line sits 4 under the value row.
  block: {
    gap: 4,
  },
  // Figma 7104:36196: eyebrow / value / delta in one column, gap 4.
  topGroup: {
    gap: 4,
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
