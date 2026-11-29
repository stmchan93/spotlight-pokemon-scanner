import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { NavArrowDown } from 'iconoir-react-native';

import {
  gameDisplayName,
  type CardGame,
  type MarketAnalytics,
  type MarketCardMove,
  type MarketCardTile,
  type MarketSetMove,
  type MarketSetStats,
  type MarketSetTile,
  type MarketWindow,
} from '@spotlight/api-client';
import {
  borderWidths,
  ListPaginationFooter,
  PriceSparkline,
  radii,
  SkeletonBlock,
  spacing,
  Text,
  textStyles,
  TrendTriangle,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';

export const WINDOW_OPTIONS: readonly { label: string; value: MarketWindow }[] = [
  { label: '7D', value: '7d' },
  { label: '1M', value: '30d' },
  { label: '3M', value: '90d' },
  // 1Y hidden (owner, 2026-11-28): stored history doesn't reach a year back yet, so
  // set pages had no "typical move". Re-add once a year of history is backfilled.
];

const ROW_THUMB_WIDTH = 46;
const ROW_THUMB_HEIGHT = 64;
// Set logos are wide wordmarks: a landscape slot the height of a card row's art.
const SET_LOGO_WIDTH = 72;
const SET_LOGO_HEIGHT = 40;
const ICON_SIZE = 18;
const TRIANGLE_SIZE = 9;
const TRIANGLE_SIZE_PROMINENT = 11;
const SKELETON_TITLE_HEIGHT = 14;
const SKELETON_TITLE_WIDTH = 160;
const SKELETON_TOGGLE_HEIGHT = 34;

function changeWords(changePct: number | null | undefined) {
  if (changePct == null) {
    return 'no change data';
  }
  return Math.abs(changePct) < 0.05 ? 'flat' : `${changePct > 0 ? 'up' : 'down'} ${Math.abs(changePct).toFixed(1)} percent`;
}

export function changeColor(theme: ReturnType<typeof useSpotlightTheme>, changePct: number | null | undefined) {
  if (changePct == null || Math.abs(changePct) < 0.05) {
    return theme.colors.gray600;
  }
  return changePct > 0 ? theme.colors.green500 : theme.colors.red500;
}

/** Window labels arrive lowercase ("past 30 days"); sentence-case them where they lead. */
export function capitalize(text: string) {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

// --- chrome ------------------------------------------------------------------

/** Game name + chevron; opens the game sheet (the Insights header pattern). */
export function GamePickerButton({ game, onPress, testID }: { game: CardGame; onPress: () => void; testID: string }) {
  const theme = useSpotlightTheme();
  return (
    <Pressable
      accessibilityHint="Choose which game's market to show"
      accessibilityLabel={`Game: ${gameDisplayName(game)}`}
      accessibilityRole="button"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.gamePicker, { opacity: pressed ? 0.6 : 1 }]}
      testID={testID}
    >
      <Text style={[theme.typography.titleSmall, { color: theme.colors.gray900 }]}>
        {gameDisplayName(game).toUpperCase()}
      </Text>
      <NavArrowDown color={theme.colors.gray900} height={ICON_SIZE} strokeWidth={2} width={ICON_SIZE} />
    </Pressable>
  );
}

/** 7D / 1M / 3M / 1Y — the Collection chart's range pills (Figma 5938:21789). */
export function WindowToggle({
  value,
  onChange,
  testID,
}: {
  value: MarketWindow;
  onChange: (value: MarketWindow) => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  return (
    <View accessibilityRole="tablist" style={styles.windowRow} testID={testID}>
      {WINDOW_OPTIONS.map((item) => {
        const selected = item.value === value;
        return (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            key={item.value}
            onPress={() => onChange(item.value)}
            style={({ pressed }) => [
              styles.windowPill,
              selected ? { backgroundColor: theme.colors.gray100 } : null,
              pressed ? { opacity: 0.88 } : null,
            ]}
            testID={`${testID}-${item.value}`}
          >
            <Text style={[styles.windowLabel, { color: selected ? theme.colors.gray900 : theme.colors.gray700 }]}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function MarketSectionTitle({
  title,
  caption,
  icon,
  testID,
}: {
  title: string;
  caption?: string | null;
  icon?: ReactNode;
  testID?: string;
}) {
  const theme = useSpotlightTheme();
  return (
    <View style={styles.sectionTitle} testID={testID}>
      <View style={styles.sectionTitleRow}>
        <Text style={[theme.typography.titleSmall, { color: theme.colors.gray900 }]}>{title.toUpperCase()}</Text>
        {icon}
      </View>
      {caption ? (
        <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>{caption}</Text>
      ) : null}
    </View>
  );
}

export function SectionBand({ testID }: { testID?: string }) {
  const theme = useSpotlightTheme();
  return <View style={{ backgroundColor: theme.colors.gray50, height: borderWidths.sectionBand }} testID={testID} />;
}

function CardArt({ card, height, width }: { card: MarketCardTile; height: number; width: number }) {
  const theme = useSpotlightTheme();
  return (
    <View
      style={[
        styles.art,
        { backgroundColor: theme.colors.gray100, height, width },
      ]}
    >
      {card.imageUrl ? (
        <ExpoImage
          accessibilityIgnoresInvertColors
          cachePolicy="memory-disk"
          contentFit="cover"
          source={{ uri: card.imageUrl }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
    </View>
  );
}

// --- card movers ---------------------------------------------------------------

export type MoverDirection = 'rising' | 'falling';

const MOVERS_PAGE = 5;

/** "38.4%" (the triangle carries the sign). */
export function formatPctMagnitude(changePct: number) {
  const magnitude = Math.abs(changePct);
  return `${magnitude.toFixed(magnitude >= 100 ? 0 : 1)}%`;
}

/** "$22" (the triangle carries the sign); cents only under a dollar so a $0.40 move isn't "$0". */
export function formatUsdMagnitudeShort(value: number) {
  const magnitude = Math.abs(value);
  return magnitude < 1 ? formatCurrency(magnitude) : formatCurrency(Math.round(magnitude)).replace(/\.00$/, '');
}

/** "$22 · 4.2%", either half dropped when unknown; null when both are. */
export function moveLabel(changeUsd: number | null | undefined, changePct: number | null | undefined) {
  const parts = [
    changeUsd != null ? formatUsdMagnitudeShort(changeUsd) : null,
    changePct != null ? formatPctMagnitude(changePct) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** "up $22, 4.2 percent" for screen readers. */
function moveWords(changeUsd: number | null | undefined, changePct: number | null | undefined) {
  const sign = changePct ?? changeUsd;
  if (sign == null) {
    return 'no change data';
  }
  if (Math.abs(sign) < 0.05) {
    return 'flat';
  }
  const amount = changeUsd != null ? ` ${formatCurrency(Math.abs(changeUsd))}` : '';
  const pct = changePct != null ? `${amount ? ',' : ''} ${Math.abs(changePct).toFixed(1)} percent` : '';
  return `${sign > 0 ? 'up' : 'down'}${amount}${pct}`;
}

/** A colored move with its triangle; `prominent` = the row's headline figure (search rankings). */
export function TrendValue({
  value,
  label,
  prominent = false,
  testID,
}: {
  value: number;
  label: string;
  prominent?: boolean;
  testID?: string;
}) {
  const theme = useSpotlightTheme();
  const color = changeColor(theme, value);
  return (
    <View style={styles.trendValue}>
      {Math.abs(value) >= 0.05 ? (
        <TrendTriangle
          color={color}
          direction={value > 0 ? 'up' : 'down'}
          size={prominent ? TRIANGLE_SIZE_PROMINENT : TRIANGLE_SIZE}
        />
      ) : null}
      <Text style={[prominent ? theme.typography.bodyStrong : theme.typography.captionMedium, { color }]} testID={testID}>
        {label}
      </Text>
    </View>
  );
}

/** A row's window sparkline; nothing under two points (older servers send none). */
export function MoveSparkline({
  points,
  changePct,
  testID,
}: {
  points: readonly number[] | null | undefined;
  changePct: number | null | undefined;
  testID?: string;
}) {
  if (!points || points.length < 2) {
    return null;
  }
  return <PriceSparkline points={[...points]} testID={testID} trendPct={changePct ?? null} />;
}

/** Right column: price (or set value) over the colored "$ · %" move. */
export function MoveFigures({
  valueUsd,
  changeUsd,
  changePct,
  testID,
}: {
  valueUsd: number | null | undefined;
  changeUsd: number | null | undefined;
  changePct: number | null | undefined;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  const label = moveLabel(changeUsd, changePct);
  const direction = changePct ?? changeUsd;
  return (
    <>
      {valueUsd != null ? (
        <Text style={[theme.typography.feedRowTitle, { color: theme.colors.gray900 }]} testID={`${testID}-value`}>
          {formatCurrency(valueUsd)}
        </Text>
      ) : null}
      {label != null && direction != null ? (
        <TrendValue label={label} testID={`${testID}-change`} value={direction} />
      ) : null}
    </>
  );
}

/** One tappable card row: art, name (+ number), a sub line, and a right column. */
export function MoverRow({
  card,
  leading,
  subline,
  chart,
  right,
  accessibilityLabel,
  divider,
  onPress,
  testID,
}: {
  card: MarketCardTile;
  /** Replaces the card art (a set's logo). */
  leading?: ReactNode;
  subline: string | null;
  /** A sparkline between the copy and the right column. */
  chart?: ReactNode;
  right: ReactNode;
  accessibilityLabel: string;
  divider: boolean;
  onPress: () => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  return (
    <View>
      {divider ? <View style={[styles.divider, { backgroundColor: theme.colors.gray200 }]} /> : null}
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [styles.moverRow, { opacity: pressed ? 0.8 : 1 }]}
        testID={testID}
      >
        {leading ?? <CardArt card={card} height={ROW_THUMB_HEIGHT} width={ROW_THUMB_WIDTH} />}
        <View style={styles.moverCopy}>
          <Text numberOfLines={1} style={[theme.typography.titleXsmall, { color: theme.colors.gray900 }]}>
            {card.name}
            {card.number ? (
              <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>{` #${card.number}`}</Text>
            ) : null}
          </Text>
          {subline ? (
            <Text numberOfLines={1} style={[theme.typography.caption, { color: theme.colors.gray600 }]}>{subline}</Text>
          ) : null}
        </View>
        {chart}
        <View style={styles.moverRight}>{right}</View>
      </Pressable>
    </View>
  );
}

/** Card rows with price + % move (`${testID}-list`, rows `${testID}-${cardId}`). */
export function CardMoveRows({
  items,
  onPressCard,
  testID,
}: {
  items: readonly MarketCardMove[];
  onPressCard: (card: MarketCardTile) => void;
  testID: string;
}) {
  const theme = useSpotlightTheme();
  return (
    <View style={styles.gutter} testID={`${testID}-list`}>
      {items.map((item, index) => (
        <MoverRow
          accessibilityLabel={`${item.name}, ${formatCurrency(item.priceUsd)}, ${changeWords(item.changePct)}. Opens the card.`}
          card={item}
          divider={index > 0}
          key={`${item.cardId}|${item.variant ?? ''}`}
          onPress={() => onPressCard(item)}
          right={(
            <>
              <Text style={[theme.typography.feedRowTitle, { color: theme.colors.gray900 }]}>
                {formatCurrency(item.priceUsd)}
              </Text>
              <TrendValue
                label={formatPctMagnitude(item.changePct)}
                testID={`${testID}-${item.cardId}-change`}
                value={item.changePct}
              />
            </>
          )}
          subline={item.setName}
          testID={`${testID}-${item.cardId}`}
        />
      ))}
    </View>
  );
}

// --- set movers ----------------------------------------------------------------

/** A set's wordmark in a landscape slot; the name's first letters without one. */
export function SetLogoTile({ logoUrl, name }: { logoUrl: string | null; name: string }) {
  const theme = useSpotlightTheme();
  return (
    <View style={[styles.setLogo, { backgroundColor: theme.colors.gray50 }]}>
      {logoUrl ? (
        <ExpoImage
          accessibilityIgnoresInvertColors
          cachePolicy="memory-disk"
          contentFit="contain"
          source={{ uri: logoUrl }}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <Text numberOfLines={1} style={[theme.typography.overline, { color: theme.colors.gray600 }]}>
          {name.slice(0, 4).toUpperCase()}
        </Text>
      )}
    </View>
  );
}

/** What a set row shows; stats are absent from older servers. */
export type SetRowData = MarketSetTile & Partial<MarketSetStats>;

/**
 * One set: logo, name, a sub line, the window's sparkline, full-set value and
 * its "$ · %" move. Without full-set stats, `fallbackChangePct` (the typical
 * card's move) fills the right column.
 */
export function SetMoveRow({
  set,
  subline,
  fallbackChangePct,
  divider,
  onPress,
  testID,
}: {
  set: SetRowData;
  subline: string | null;
  fallbackChangePct?: number | null;
  divider: boolean;
  onPress: () => void;
  testID: string;
}) {
  const hasStats = set.fullSetValueUsd != null || set.fullSetChangePct != null;
  const changeUsd = hasStats ? set.fullSetChangeUsd : null;
  const changePct = hasStats ? set.fullSetChangePct : fallbackChangePct;
  const value = set.fullSetValueUsd != null ? `, full set ${formatCurrency(set.fullSetValueUsd)}` : '';
  return (
    <MoverRow
      accessibilityLabel={`${set.name}${value}, ${moveWords(changeUsd, changePct)}. Opens the set.`}
      card={{ cardId: set.setId, game: set.game, imageUrl: null, name: set.name, number: null, setName: null }}
      chart={<MoveSparkline changePct={changePct} points={set.spark} testID={`${testID}-spark`} />}
      divider={divider}
      leading={<SetLogoTile logoUrl={set.logoUrl} name={set.name} />}
      onPress={onPress}
      right={<MoveFigures changePct={changePct} changeUsd={changeUsd} testID={testID} valueUsd={set.fullSetValueUsd} />}
      subline={subline}
      testID={testID}
    />
  );
}

/** "Typical card +3.1%": why a set ranks where it does. */
export function typicalCardLine(changePct: number | null | undefined) {
  if (changePct == null) {
    return null;
  }
  const magnitude = formatPctMagnitude(changePct);
  return `Typical card ${Math.abs(changePct) < 0.05 ? magnitude : `${changePct > 0 ? '+' : '−'}${magnitude}`}`;
}

/**
 * SETS RISING / FALLING: ranked by the typical (median) card's move, each row
 * with the full-set value, its move and sparkline. 5 rows, then "Show N more"
 * up to the 20 the backend sends. Nothing when empty.
 */
export function SetMoversSection({
  data,
  direction,
  onPressSet,
  testID,
  initiallyExpanded = false,
  windowWords,
}: {
  data: MarketAnalytics;
  direction: MoverDirection;
  onPressSet: (set: MarketSetMove) => void;
  testID: string;
  /** Search's "sets rising this month" shows the whole list at once. */
  initiallyExpanded?: boolean;
  /** "90 days": named in the caption when the window isn't the tab's own toggle. */
  windowWords?: string;
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const items = direction === 'rising' ? data.setsRising : data.setsFalling;
  if (items.length === 0) {
    return null;
  }
  const visible = expanded ? items : items.slice(0, MOVERS_PAGE);

  return (
    <>
      <SectionBand />
      <View style={styles.moverSection} testID={testID}>
        <MarketSectionTitle
          caption={windowWords ? `By the typical card's change · ${windowWords}` : "By the typical card's change"}
          title={direction === 'rising' ? 'Sets rising' : 'Sets falling'}
        />
        <View style={styles.gutter} testID={`${testID}-list`}>
          {visible.map((set, index) => (
            <SetMoveRow
              divider={index > 0}
              fallbackChangePct={set.changePct}
              key={set.setId}
              onPress={() => onPressSet(set)}
              set={set}
              subline={typicalCardLine(set.changePct)}
              testID={`${testID}-${set.setId}`}
            />
          ))}
        </View>
        <ListPaginationFooter
          canViewMore={!expanded && items.length > MOVERS_PAGE}
          onViewMore={() => setExpanded(true)}
          testID={`${testID}-more`}
          viewMoreLabel={`Show ${items.length - MOVERS_PAGE} more`}
        />
      </View>
    </>
  );
}

// --- loading -----------------------------------------------------------------

export function MarketAnalyticsSkeleton({ testID }: { testID: string }) {
  return (
    <View style={styles.skeleton} testID={testID}>
      <View style={[styles.gutter, styles.skeletonStack]}>
        <SkeletonBlock height={SKELETON_TITLE_HEIGHT} width={SKELETON_TITLE_WIDTH} />
        <SkeletonBlock height={SKELETON_TOGGLE_HEIGHT} />
      </View>
      <View style={[styles.gutter, styles.skeletonStack]}>
        {[0, 1, 2, 3, 4].map((key) => (
          <SkeletonBlock height={ROW_THUMB_HEIGHT} key={key} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  art: {
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    overflow: 'hidden',
  },
  divider: {
    height: borderWidths.ruleSnapped,
  },
  gamePicker: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxxs,
  },
  gutter: {
    paddingHorizontal: spacing.sm,
  },
  moverCopy: {
    flex: 1,
    gap: spacing.xxxs,
    minWidth: 0,
  },
  moverRight: {
    alignItems: 'flex-end',
    gap: spacing.xxxs,
  },
  moverRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
  },
  moverSection: {
    gap: spacing.xs,
    paddingVertical: spacing.lg,
  },
  setLogo: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    height: SET_LOGO_HEIGHT,
    justifyContent: 'center',
    overflow: 'hidden',
    width: SET_LOGO_WIDTH,
  },
  sectionTitle: {
    gap: spacing.xxxs,
    paddingHorizontal: spacing.sm,
  },
  sectionTitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxxs,
  },
  skeleton: {
    gap: spacing.lg,
    paddingTop: spacing.sm,
  },
  skeletonStack: {
    gap: spacing.xs,
  },
  trendValue: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxxs,
  },
  windowLabel: {
    ...textStyles.label,
    textAlign: 'center',
  },
  windowPill: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xxxs,
  },
  windowRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
});
