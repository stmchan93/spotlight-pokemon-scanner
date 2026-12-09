import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { BoxIso } from 'iconoir-react-native';

import { useSpotlightTheme } from '../theme';
import { borderWidths, layout, spacing, textStyles } from '../tokens';
import { AppText } from './app-text';
import { PriceSparkline } from './price-sparkline';
import { SelectionCheckCircle } from './selection-check-circle';
import { SlabFrame } from './slab-frame';
import { TrendTriangle } from './trend-triangle';

export type CardListRowProps = {
  imageUrl: string | null;
  name: string;
  cardNumber?: string | null;
  setName?: string | null;
  gradeLabel?: string | null;
  /**
   * Slab identity for the THUMBNAIL's slab-case frame (Figma 2609:6812 — the
   * card art sits inside its grading slab with the grader's label band on
   * top). Keyed by THIS entry's grader. The grade TEXT line stays `gradeLabel`
   * ("PSA 10", plain gray) — the frame only affects the image.
   */
  grader?: string | null;
  grade?: string | null;
  /**
   * Secondary meta line rendered directly UNDER the `cardNumber · setName`
   * line, in the same quiet gray600 label role (mirrors `InventoryCardTile`'s
   * `footnote`).
   *
   * Its own slot so callers stop appending to a line that already means
   * something else — a watchlist target used to ride the condition line as
   * "Near Mint · Target $40.00", which read as one fact about the copy rather
   * than two unrelated ones. Blank/whitespace/null renders nothing and the row
   * lays out exactly as it did before.
   */
  footnote?: string | null;
  marketPrice: number | null;
  currencyCode?: string;
  /**
   * Signed percent rendered directly under the price, Robinhood-style
   * (`+2.26%` green / `-2.26%` red). Callers pass the since-added change
   * percent. Exactly 0 renders as gray `0.00%` ("tracked but flat" — e.g. a
   * card added since the last price sync); null/non-finite hides the line.
   * Penny guard: when `marketPrice` is < $1 the line is suppressed entirely —
   * a −50% on a $0.04 card is technically true but misleads (pennies aren't
   * investment content).
   */
  trendChangePercent?: number | null;
  /**
   * Market-price series (oldest → newest) for a 62×22 sparkline between the
   * name/set copy and the price column: [thumb][name/set][sparkline][price].
   * Absent/empty → no sparkline, layout identical to before.
   */
  sparkPoints?: number[];
  /**
   * Percent change across `sparkPoints`; tints the sparkline green (>= 0) or
   * red (< 0). The sparkline tint is independent of the percent line under the
   * price — that carries the since-added truth, the sparkline its own 30d
   * direction.
   */
  sparkTrendPct?: number | null;
  /**
   * A signed money change (in `currencyCode`) shown on the trend line instead
   * of `trendChangePercent` — `"+$1.90"`. Same colors, zero and penny rules.
   */
  trendChangeAmount?: number | null;
  /** Reference price drawn as a dashed line across the sparkline. */
  sparkBaseline?: number | null;
  /** Target price drawn as a solid line across the sparkline (watchlist). */
  sparkTarget?: number | null;
  /** Words after the percent, e.g. "since added" → "+18.00% since added". */
  trendSuffix?: string | null;
  quantity: number;
  /**
   * When false, the "Qty: N" line (bottom of the left copy stack, under the
   * variant/condition line) is hidden — e.g. wishlist rows, which have no
   * quantity concept. Defaults to true (collection rows show it).
   */
  showQuantity?: boolean;
  /**
   * When false, the card thumbnail is omitted and the text stack sits flush
   * left (wishlist list row, Figma 992:10052). Defaults to true.
   */
  showThumbnail?: boolean;
  /**
   * When true, the row draws a top hairline in addition to its bottom hairline.
   * Pass this only for the first row in a list so rows share single 1px
   * dividers (each row's bottom border) with a top border framing the list,
   * instead of stacking two borders between adjacent rows.
   */
  firstInSection?: boolean;
  /**
   * Selection state for the leading check-circle (only rendered when
   * `selectable` is true).
   */
  selected?: boolean;
  /**
   * When true, a selection check-circle renders as a leading element on the far
   * left of the row (before the thumbnail) reflecting `selected`. Used for
   * multi-select edit mode.
   */
  selectable?: boolean;
  onPress?: () => void;
  /** Long-press handler (e.g. opens the card actions menu). */
  onLongPress?: () => void;
  /** Long-press delay in ms; defaults to the Pressable default (~500). */
  delayLongPress?: number;
  /**
   * Copy roles. `collection` is the Figma Wishlist / Collection list row
   * (5656:9924): number · set, footnote and quantity in Caption 13, the
   * condition or grade line in capitals ("NEAR MINT", "PSA 10"). Default keeps
   * Label 14 everywhere.
   */
  textPreset?: 'default' | 'collection';
  /**
   * Layout. `collectionList` is the Profile collection list row (Figma
   * 7251:8096): a 58×80 image slot holding the 50:80 card 4pt in; the quality
   * line ("PSA 10 ·") carries the box icon + quantity; the right column is
   * price, then a 7pt triangle + the unsigned money change and the uppercase
   * `trendSuffix` caption under it (green-500 / red-500). Sparkline props are
   * ignored, and `gradeLabel` renders as passed (the caller capitalizes the
   * condition). Default keeps the shared row every other caller uses.
   */
  variant?: 'default' | 'collectionList';
  testID?: string;
};

const THUMBNAIL_WIDTH = layout.rowThumbnailWidth;
const THUMBNAIL_HEIGHT = layout.rowThumbnailHeight;
const THUMBNAIL_RADIUS = layout.inventoryArtRadiusRaw;
// Slab rows show the whole slab (case + label) in a 50×80 slot (Figma
// 2566:6390) — same 80pt row height as raw thumbs, narrower for the slab's
// taller aspect. (84×136 is the card-detail-size slot, Figma 2609:6977.)
const SLAB_THUMBNAIL_WIDTH = 50;
const SLAB_THUMBNAIL_HEIGHT = 80;
const LIST_RIGHT_MIN_WIDTH = 72;
// `collectionList` card image: 50:80 inside the 58×80 slot (Figma 7251:8099).
const LIST_CARD_IMAGE_WIDTH = 50;
// 7pt trend triangle beside the since-added change (Figma 7251:8366).
const LIST_TREND_TRIANGLE_SIZE = 8;

// Always two decimals ("$1,100.00") — the Figma frames' bare "$1,100" examples
// are mock content, not a formatting spec (confirmed with the designer
// 2026-08-18 after briefly shipping a ".00"-trimming version).
function formatCurrency(amount: number, currencyCode: string) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currencyCode,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function buildMetaLine(cardNumber: string | null | undefined, setName: string | null | undefined) {
  const number = (cardNumber ?? '').trim();
  const set = (setName ?? '').trim();
  if (number && set) {
    return `${number} · ${set}`;
  }
  return number || set || '';
}

export function CardListRow({
  imageUrl,
  name,
  cardNumber,
  setName,
  gradeLabel,
  grader,
  grade,
  footnote,
  marketPrice,
  currencyCode = 'USD',
  trendChangePercent,
  sparkPoints,
  sparkTrendPct,
  sparkBaseline,
  sparkTarget,
  trendChangeAmount,
  trendSuffix,
  quantity,
  showQuantity = true,
  showThumbnail = true,
  firstInSection = false,
  selected = false,
  selectable = false,
  onPress,
  onLongPress,
  delayLongPress,
  textPreset = 'default',
  variant = 'default',
  testID,
}: CardListRowProps) {
  const theme = useSpotlightTheme();
  const listVariant = variant === 'collectionList';
  const collectionCopy = textPreset === 'collection';
  const metaVariant = collectionCopy ? 'caption' : 'label';

  // Figma rows (Wishlist 4173:82045, Collection 4134:50940) rule in gray-300.
  // Width is containerRule (1pt), not the 0.5pt `rule`: at 0.5 the gray-300
  // divider read too faint on device (a30c4f02, 2026-09-03).
  const borderStyle = {
    borderBottomColor: theme.colors.gray300,
    ...(firstInSection
      ? { borderTopColor: theme.colors.gray300, borderTopWidth: borderWidths.containerRule }
      : null),
  };

  const metaLine = buildMetaLine(cardNumber, setName);
  const gradeText = (gradeLabel ?? '').trim();
  const footnoteText = (footnote ?? '').trim();
  // Slab-case frame on the thumbnail — keyed by THIS entry's grader.
  const graderText = (grader ?? '').trim();
  const showSlabFrame = showThumbnail && graderText.length > 0;
  const hasPrice = marketPrice !== null && Number.isFinite(marketPrice);
  // Signed percent under the price (Robinhood-style): "+2.26%" green /
  // "-2.26%" red, two decimals; the sign carries the direction (no arrow).
  // Exactly 0 renders as a quiet gray "0.00%" — "tracked but flat" (e.g. a
  // card added since the last price sync) must read differently from "no
  // data" (null → hidden entirely).
  const trendAmount = typeof trendChangeAmount === 'number' && Number.isFinite(trendChangeAmount)
    ? trendChangeAmount
    : null;
  const trendPercent = trendAmount ?? (
    typeof trendChangePercent === 'number' && Number.isFinite(trendChangePercent)
      ? trendChangePercent
      : null
  );
  // Penny guard: sub-$1 cards render no percent at all — a −50% on $0.04 is
  // technically true but misleads (pennies aren't investment content).
  const isPennyPrice = marketPrice !== null && marketPrice < 1;
  const showTrend = trendPercent !== null && !isPennyPrice;
  const trendColor =
    trendPercent !== null && trendPercent !== 0
      ? trendPercent < 0
        ? theme.colors.red400
        : theme.colors.green400
      : theme.colors.gray600;
  const trendLabel = trendAmount !== null
    ? `${trendAmount > 0 ? '+' : trendAmount < 0 ? '−' : ''}${formatCurrency(Math.abs(trendAmount), currencyCode)}`
    : trendPercent !== null
      ? `${trendPercent > 0 ? '+' : ''}${trendPercent.toFixed(2)}%`
      : '';
  const showSparkline = !listVariant && Array.isArray(sparkPoints) && sparkPoints.length > 0;
  // collectionList trend: green-500 / red-500 and no sign (the triangle says
  // the direction); flat stays gray with no triangle.
  const listTrendColor =
    trendPercent !== null && trendPercent !== 0
      ? trendPercent < 0
        ? theme.colors.red500
        : theme.colors.green500
      : theme.colors.gray600;
  const listTrendLabel = trendAmount !== null
    ? formatCurrency(Math.abs(trendAmount), currencyCode)
    : trendPercent !== null
      ? `${Math.abs(trendPercent).toFixed(2)}%`
      : '';
  const listTrendSuffix = (trendSuffix ?? '').trim().toUpperCase();

  const priceLabel = hasPrice ? formatCurrency(marketPrice as number, currencyCode) : '—';

  const Container = onPress ? Pressable : View;
  const containerProps = onPress
    ? {
        accessibilityRole: 'button' as const,
        onPress,
        onLongPress,
        delayLongPress,
        style: ({ pressed }: { pressed: boolean }) => [
          styles.row,
          {
            backgroundColor: theme.colors.gray0,
            ...borderStyle,
            opacity: pressed ? 0.82 : 1,
          },
        ],
        testID,
      }
    : {
        style: [
          styles.row,
          {
            backgroundColor: theme.colors.gray0,
            ...borderStyle,
          },
        ],
        testID,
      };

  const thumbnail = showSlabFrame ? (
    <View style={styles.slabThumbnail} testID={testID ? `${testID}-thumbnail` : undefined}>
      <SlabFrame
        cardNumber={cardNumber}
        grade={grade}
        grader={graderText}
        setLine={setName}
        size="sm"
        testID={testID ? `${testID}-slab-frame` : undefined}
        title={name}
      >
        {imageUrl ? (
          <Image
            accessibilityIgnoresInvertColors
            resizeMode="cover"
            source={{ uri: imageUrl }}
            style={StyleSheet.absoluteFill}
            testID={testID ? `${testID}-image` : undefined}
          />
        ) : (
          <View
            style={[styles.thumbnailPlaceholder, { backgroundColor: theme.colors.field }]}
            testID={testID ? `${testID}-thumbnail-placeholder` : undefined}
          >
            <AppText color="textSecondary" variant="micro">
              CARD
            </AppText>
          </View>
        )}
      </SlabFrame>
    </View>
  ) : showThumbnail ? (
    <View
      style={[
        styles.thumbnail,
        listVariant ? styles.listCardImage : null,
        {
          backgroundColor: theme.colors.field,
          borderCurve: 'continuous',
          borderRadius: THUMBNAIL_RADIUS,
        },
      ]}
      testID={testID ? `${testID}-thumbnail` : undefined}
    >
      {imageUrl ? (
        <Image
          accessibilityIgnoresInvertColors
          resizeMode="cover"
          source={{ uri: imageUrl }}
          style={[StyleSheet.absoluteFill, { borderRadius: THUMBNAIL_RADIUS }]}
          testID={testID ? `${testID}-image` : undefined}
        />
      ) : (
        <View
          style={styles.thumbnailPlaceholder}
          testID={testID ? `${testID}-thumbnail-placeholder` : undefined}
        >
          <AppText color="textSecondary" variant="micro">
            CARD
          </AppText>
        </View>
      )}
    </View>
  ) : null;

  const defaultMiddle = (
    <>
      {/*
        Two groups, SPACE_BETWEEN — name/set anchored to the row top, the
        grade/qty line to the bottom of the 80pt thumb, matching Figma's Card
        Details (Wishlist 4173:82045, Collection 4134:50940).
      */}
      <View style={styles.middle}>
        <View style={styles.copyGroup}>
          <AppText color="gray900" numberOfLines={1} variant="titleSmall">
            {name}
          </AppText>
          {metaLine ? (
            <AppText color="gray600" numberOfLines={1} variant={metaVariant}>
              {metaLine}
            </AppText>
          ) : null}
          {/*
            Secondary meta, under number · set. Same gray600 label role as the
            line above it so it reads as more of the same quiet metadata, not a
            second heading.
          */}
          {footnoteText ? (
            <AppText
              color="gray600"
              numberOfLines={1}
              testID={testID ? `${testID}-footnote` : undefined}
              variant={metaVariant}
            >
              {footnoteText}
            </AppText>
          ) : null}
        </View>
        {gradeText || showQuantity ? (
          <View style={styles.copyGroup}>
            {gradeText ? (
              <AppText
                color="gray600"
                numberOfLines={1}
                variant={metaVariant}
              >
                {/* Condition/grade labels are always caps ("NEAR MINT", "PSA 10").
                    On the string, not `textTransform`: a one-line Text is
                    measured from the source on iOS and ellipsizes the caps. */}
                {gradeText.toUpperCase()}
              </AppText>
            ) : null}
          </View>
        ) : null}
      </View>
    </>
  );

  const defaultRight = (
    <View style={styles.right}>
      <AppText
        color={hasPrice ? 'gray900' : 'gray500'}
        numberOfLines={1}
        style={styles.priceText}
        testID={testID ? `${testID}-price` : undefined}
        variant="feedRowTitle"
      >
        {priceLabel}
      </AppText>

      {/* Right-aligned under the price, between it and the trend line. */}
      {showSparkline ? (
        <PriceSparkline
          baseline={sparkBaseline}
          points={sparkPoints ?? []}
          target={sparkTarget}
          testID={testID ? `${testID}-sparkline` : undefined}
          trendPct={sparkTrendPct}
        />
      ) : null}

      {showTrend ? (
        // A suffixed label ("since added") hangs left out of a zero-width,
        // line-high holder: it keeps its slot in the column without widening
        // it, so it never squeezes the name/set copy or covers the quantity.
        <View style={trendSuffix ? styles.trendLineHolder : null}>
          <AppText
            numberOfLines={1}
            style={[styles.trendLabel, trendSuffix ? styles.trendLabelHanging : null, { color: trendColor }]}
            testID={testID ? `${testID}-trend` : undefined}
            variant="label"
          >
            {trendLabel}
            {trendSuffix ? (
              // Uppercase Medium 12 suffix, in the percent's color.
              <Text style={styles.trendSuffix}>{` ${trendSuffix}`}</Text>
            ) : null}
          </AppText>
        </View>
      ) : null}

      {/* Owned count + box icon at the column's bottom-right (Figma
          5938:18563/18564), the same group the collection tile draws. */}
      {showQuantity ? (
        <View style={styles.quantityGroup} testID={testID ? `${testID}-quantity` : undefined}>
          <AppText color="gray700" variant="label">
            {String(quantity)}
          </AppText>
          <BoxIso color={theme.colors.gray700} height={16} width={16} />
        </View>
      ) : null}
    </View>
  );

  // Figma 7251:8096 Card Details: name, number · set, then the quality line
  // with the box icon + quantity after it ("PSA 10 · [box]1"), gap 4.
  const listMiddle = (
    <View style={styles.listDetails}>
      <AppText color="gray900" numberOfLines={1} variant="titleSmall">
        {name}
      </AppText>
      {metaLine ? (
        <AppText color="gray600" numberOfLines={1} variant="caption">
          {metaLine}
        </AppText>
      ) : null}
      {footnoteText ? (
        <AppText
          color="gray600"
          numberOfLines={1}
          testID={testID ? `${testID}-footnote` : undefined}
          variant="caption"
        >
          {footnoteText}
        </AppText>
      ) : null}
      {gradeText || showQuantity ? (
        <View style={styles.listQualityRow}>
          {gradeText ? (
            <AppText
              color="gray700"
              numberOfLines={1}
              style={styles.listQualityText}
              testID={testID ? `${testID}-quality` : undefined}
              variant="caption"
            >
              {showQuantity ? `${gradeText} ·` : gradeText}
            </AppText>
          ) : null}
          {showQuantity ? (
            <View style={styles.quantityGroup} testID={testID ? `${testID}-quantity` : undefined}>
              <BoxIso
                color={theme.colors.gray700}
                height={16}
                testID={testID ? `${testID}-quantity-icon` : undefined}
                width={16}
              />
              <AppText color="gray700" variant="label">
                {String(quantity)}
              </AppText>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  // Price, then the since-added change (7pt triangle + unsigned amount) and
  // its uppercase caption, all right-aligned (Figma 7251:8376).
  const listRight = (
    <View style={styles.listRight}>
      <AppText
        color={hasPrice ? 'gray900' : 'gray500'}
        numberOfLines={1}
        style={styles.priceText}
        testID={testID ? `${testID}-price` : undefined}
        variant="feedRowTitle"
      >
        {priceLabel}
      </AppText>
      {showTrend ? (
        <View style={styles.listTrend} testID={testID ? `${testID}-trend` : undefined}>
          <View style={styles.listTrendLine}>
            {trendPercent !== null && trendPercent !== 0 ? (
              <TrendTriangle
                color={listTrendColor}
                direction={trendPercent > 0 ? 'up' : 'down'}
                size={LIST_TREND_TRIANGLE_SIZE}
                testID={testID ? `${testID}-trend-arrow-${trendPercent > 0 ? 'up' : 'down'}` : undefined}
              />
            ) : null}
            <AppText numberOfLines={1} style={{ color: listTrendColor }} variant="label">
              {listTrendLabel}
            </AppText>
          </View>
          {listTrendSuffix ? (
            <AppText
              numberOfLines={1}
              style={[styles.listTrendSuffix, { color: listTrendColor }]}
              testID={testID ? `${testID}-trend-suffix` : undefined}
              variant="overlineMedium"
            >
              {listTrendSuffix}
            </AppText>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  const body = (
    <>
      {selectable ? (
        <View
          style={styles.selectLeading}
          testID={testID ? `${testID}-select` : undefined}
        >
          <SelectionCheckCircle selected={!!selected} />
        </View>
      ) : null}

      {listVariant && thumbnail ? (
        <View style={styles.listImageSlot}>{thumbnail}</View>
      ) : thumbnail}

      {listVariant ? listMiddle : defaultMiddle}

      {listVariant ? listRight : defaultRight}
    </>
  );

  return <Container {...containerProps}>{body}</Container>;
}

const styles = StyleSheet.create({
  copyGroup: {
    gap: 4,
  },
  // collectionList: name / number · set / quality, gap 4, centered on the image.
  listDetails: {
    flex: 1,
    gap: spacing.xxxs,
    justifyContent: 'center',
    minWidth: 0,
  },
  listCardImage: {
    width: LIST_CARD_IMAGE_WIDTH,
  },
  // 58×80 slot; the 50:80 card (or slab) sits 4pt in from the left.
  listImageSlot: {
    height: layout.rowThumbnailHeight,
    paddingLeft: spacing.xxxs,
    width: layout.rowThumbnailWidth,
  },
  listQualityRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxxs,
  },
  listQualityText: {
    flexShrink: 1,
  },
  // A fixed floor (≈ "SINCE ADDED" at Medium 12) keeps the copy column the same
  // width on every row, so long set names cut at one place (owner 2026-12-08:
  // "Scarlet & Violet Black Star Promos" fits; longer gets "…").
  listRight: {
    alignItems: 'flex-end',
    gap: spacing.xxxs,
    marginLeft: spacing.xxs,
    minWidth: LIST_RIGHT_MIN_WIDTH,
  },
  listTrend: {
    alignItems: 'flex-end',
  },
  listTrendLine: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 2,
  },
  listTrendSuffix: {
    textAlign: 'right',
  },
  // Stretch so the copy stack starts at the row top like Figma's Card Details
  // (SPACE_BETWEEN over the 80pt thumb) instead of centering.
  middle: {
    alignSelf: 'stretch',
    flex: 1,
    justifyContent: 'space-between',
    minWidth: 0,
  },
  // Price: Bold gray900 (`feedRowTitle`, the Bold-15 list-price role). The
  // current Figma frames (4173:82045, 4134:50940) spec Regular-400 here, but
  // the user overruled that on 2026-08-18 — bold is the intended weight
  // (matches the older Figma 992:10059). Update the frames, not this, if the
  // design ever changes.
  priceText: {
    ...textStyles.feedRowTitle,
    textAlign: 'right',
  },
  quantityGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 2,
  },
  // Price column matches the Figma rows (Wishlist 4173:82045, Collection
  // 4134:50940): stretch the row and SPACE_BETWEEN so the price top-aligns
  // with the title and the trend line sits at the bottom, not centered.
  right: {
    alignItems: 'flex-end',
    alignSelf: 'stretch',
    justifyContent: 'space-between',
    marginLeft: 8,
  },
  selectLeading: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    alignItems: 'center',
    borderBottomWidth: borderWidths.containerRule,
    flexDirection: 'row',
    // Thumb ↔ copy gap is 8 in Figma (Card Content itemSpacing, 4173:82045).
    gap: 8,
    minHeight: 72,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  slabThumbnail: {
    height: SLAB_THUMBNAIL_HEIGHT,
    position: 'relative',
    width: SLAB_THUMBNAIL_WIDTH,
  },
  thumbnail: {
    height: THUMBNAIL_HEIGHT,
    overflow: 'hidden',
    position: 'relative',
    width: THUMBNAIL_WIDTH,
  },
  thumbnailPlaceholder: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  // Signed since-added percent under the price: SemiBold 14 (`titleXsmall`),
  // green400/red400 inline (Robinhood-style stacked value + return).
  // Fixed width so the absolute label measures past the price column; the
  // text is right-aligned, so only its own glyphs cover the row.
  trendLabelHanging: {
    bottom: 0,
    position: 'absolute',
    right: 0,
    width: 220,
  },
  trendLabel: {
    ...textStyles.titleXsmall,
    textAlign: 'right',
  },
  trendLineHolder: {
    alignSelf: 'flex-end',
    height: textStyles.titleXsmall.lineHeight,
    width: 0,
  },
  // Font + size only, so it sits on the percent's line height in its color.
  trendSuffix: {
    fontFamily: textStyles.overlineMedium.fontFamily,
    fontSize: textStyles.overlineMedium.fontSize,
    textTransform: 'uppercase',
  },
});
