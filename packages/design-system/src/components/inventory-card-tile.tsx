import { ArrowUpRightSquare, BoxIso, Star, StarSolid } from 'iconoir-react-native';
import { useState, type ReactNode } from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ImageLoadEventData,
  type NativeSyntheticEvent,
} from 'react-native';

// Standard portrait trading-card ratio (Scrydex renders ~245×342) — the art
// wrapper's default shape until the real image reports its dimensions.
const DEFAULT_CARD_ASPECT = 245 / 342;
// `artAspect="card"` frame ratio — the portrait trading-card shape.
const CARD_FRAME_ASPECT = 0.716;

import { useSpotlightTheme } from '../theme';
import { cardGrid, spacing, textStyles } from '../tokens';
import { AppText } from './app-text';
import { SelectionCheckCircle } from './selection-check-circle';
import { TrendTriangle } from './trend-triangle';
import { SLAB_FRAME_ASPECT, SlabFrame } from './slab-frame';

export type InventoryCardTileKind = 'raw' | 'slab';

export type InventoryCardTilePriceChange = {
  direction: 'up' | 'down' | 'flat';
  /** Unsigned money change, e.g. "$18.40". */
  amountLabel: string;
  /** Unsigned percent, e.g. "12%"; rendered in parentheses after the amount. */
  percentLabel?: string | null;
  /**
   * Caption after the change, uppercased in SemiBold 9 and the change's color:
   * "since MAR 26’" → "$3.99 (68%) SINCE MAR 26’" (Figma 7257:4530).
   */
  sinceLabel?: string | null;
};

// 6pt triangle beside the price change (Figma 7259:5252).
const PRICE_CHANGE_TRIANGLE_SIZE = 6;

export type InventoryCardTileProps = {
  imageUrl: string | null;
  name: string;
  setName: string;
  cardNumber: string | null;
  kind: InventoryCardTileKind;
  /**
   * Art frame shape. 'square' (default) keeps the 1:1 frame with the art
   * letterboxed at its own aspect; 'card' renders the frame at the portrait
   * trading-card ratio with the art filling it — a shorter tile for dense
   * results grids (catalog search). 'grid' is a full-width slot of fixed
   * `cardGrid.artHeight` with the art letterboxed like 'square' (Collection
   * card view, Figma 6775:16551).
   */
  artAspect?: 'square' | 'card' | 'grid';
  /** Print variant (e.g. "Holofoil"); renders above the condition/grade line. */
  variantName?: string | null;
  conditionLabel?: string | null;
  graderLabel?: string | null;
  gradeLabel?: string | null;
  /**
   * When true (default) the condition/grade text line renders under the card.
   * Set false to hide just that text while keeping the slab-case thumbnail
   * frame intact (Wishlist, where copy-specific condition isn't shown).
   */
  showQualityLine?: boolean;
  quantity?: number;
  priceLabel: string | null;
  /**
   * One extra caption line UNDER the price, for a fact about the card that is
   * not part of its identity — the catalog search puts the game here when
   * results span more than one.
   *
   * Under the price, not under the art: the caption reads name → set → price,
   * and anything appended outside the tile lands past its padding and reads as
   * belonging to the row rather than to the card.
   */
  footnote?: string | null;
  /** Content under the footnote, full tile width (watchlist target chip). */
  footer?: ReactNode;
  /**
   * Numeric market price backing `priceLabel`. Used ONLY for the penny guard:
   * when present and < $1 the trend line is suppressed entirely (a −50% on a
   * $0.04 card is technically true but misleads — pennies aren't investment
   * content). The tile still renders `priceLabel` as given.
   */
  marketPrice?: number | null;
  /**
   * Signed percent rendered directly under the price in the price row's left
   * stack: a small outlined triangle (the same glyph as the balance header and
   * PDP; 180°-flipped for down) + `+10.46%` in green400 /
   * red400 (14 SemiBold). Exactly 0 renders as gray600 `0.00%` with NO arrow
   * ("tracked but flat" reads differently from "no data"); null/non-finite
   * hides the line; a sub-$1 `marketPrice` suppresses it (penny guard).
   * Callers pass the window-scoped percent (since-added or 30d).
   */
  trendChangePercent?: number | null;
  /**
   * A signed money change shown on the trend line instead of
   * `trendChangePercent` (`"▲ +$1.90"`); formatted by `formatTrendAmount`.
   */
  trendChangeAmount?: number | null;
  /** Formats the absolute trend amount (e.g. `1.9` -> `$1.90`). */
  formatTrendAmount?: (value: number) => string;
  /** Words after the percent, e.g. "since added" → "▲ +18.00% since added". */
  trendSuffix?: string | null;
  /**
   * Day-over-day DOLLAR move, rendered as a tinted pill beside the price
   * (Figma 1263:3132 / 1263:3381): an arrow plus the absolute amount, on the
   * `deltaUp*` / `deltaDown*` ramp.
   *
   * A pill of DOLLARS, deliberately, not another percent. It answers "what did
   * this card do today" in the unit the answer matters in, and it is the one
   * piece of trend UI on this screen that people actually named as the reason
   * they liked the app (owner's friend, 2026-09-11). The percent line above is
   * window-scoped (since-added / 30d) and independent of this.
   *
   * Null or non-finite hides it; exactly 0 hides it too (a card that did
   * nothing today does not need a badge saying so); the same sub-$1 penny guard
   * as `trendChangePercent` applies.
   */
  dayChangeAmount?: number | null;
  /** Formats the absolute day move (e.g. `2.84` -> `$2.84`). */
  formatDayChange?: (value: number) => string;
  /**
   * A window price change on its own line 2pt under the price (Figma
   * 7257:4530): 6pt triangle + `$18.40 (12%)` in Medium 12, then the optional
   * `sinceLabel` in SemiBold 9 caps — green500 up / red500 down (gray, no
   * triangle, when flat). The caller formats the labels; null hides the line.
   * Its own full-width line so it never competes with the owned quantity.
   */
  priceChange?: InventoryCardTilePriceChange | null;
  isFavorite: boolean;
  /**
   * When true (default) the favorite star badge renders in the tile's
   * top-right corner. Set false to hide it entirely (Collection card view).
   */
  showFavorite?: boolean;
  /**
   * When true (default) the quantity renders at the right edge of the price
   * row (count + box icon, Figma 2489:6459). Set false for surfaces with no
   * owned-quantity concept (Wishlist card view), where `quantity` may then be
   * omitted.
   */
  showQuantity?: boolean;
  /** `leading`: box icon before the count, as Search's grids draw it (Figma 6813:13630). */
  quantityIcon?: 'trailing' | 'leading';
  /**
   * Where the owned count renders. `priceRow` (default): count + box icon at
   * the price row's right edge. `qualityLine`: written out at the end of the
   * condition/grade line — "PSA 10 · QTY 1" (Figma 7257:4537); with no quality
   * text the line reads "QTY 1". Either way `showQuantity` gates it.
   */
  quantityPlacement?: 'priceRow' | 'qualityLine';
  selected?: boolean;
  /**
   * When true, a selection check-circle renders in the tile's top-right corner
   * (the favorite-star slot) reflecting `selected`. Used for multi-select edit
   * mode; takes the badge slot from the favorite star while active.
   */
  selectable?: boolean;
  /**
   * When true (default) the tile is a self-contained card: gray50 fill, a
   * gray100 hairline border, and rounded shell corners. When false the tile is
   * "plain" — no fill, no shell border, no shell rounding — for ruled-grid
   * layouts where the surrounding container draws the gray400 0.5pt rules
   * (Collection card view, Figma node 2489:6459). The card art keeps its
   * rounded corners in either mode.
   */
  bordered?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  /** Long-press delay in ms. Defaults to 220 (a quick press-and-hold). */
  delayLongPress?: number;
  /**
   * When true, renders a "Live on eBay" footer below the price row with a
   * small live-dot, the label, and an arrow-up-right icon. Tile grows by ~38px
   * to make room.
   */
  liveOnEbay?: boolean;
  /**
   * Optional tap handler for the Live on eBay footer (e.g., opens the listing
   * URL in an external browser).
   */
  onOpenListing?: () => void;
  /**
   * Copy roles. `collection` is the Figma Collection card (5938:17307): name
   * Title-small 17, set / variant lines Caption 13, and the condition or grade
   * line in capitals ("NEAR MINT", "PSA 10"). `home` is Home → OVERVIEW's
   * TRENDING CARDS tile (Figma 7251:4329): collection spacing, name Bold 15,
   * number · set Regular 13, condition/grade Regular 12, price Bold 14.
   * Default keeps headline 16 / Label 14 for the catalog results grid.
   */
  textPreset?: 'default' | 'collection' | 'home';
  testID?: string;
};

function formatCardNumber(value: string | null): string | null {
  if (value == null) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  // Bare collector number, no "#" prefix (matches the PDP identity + Figma).
  return trimmed.replace(/^#/, '');
}

function buildSetLine(setName: string, cardNumber: string | null) {
  const trimmedSet = setName.trim();
  const formattedNumber = formatCardNumber(cardNumber);
  if (trimmedSet && formattedNumber) {
    return `${formattedNumber} · ${trimmedSet}`;
  }
  if (trimmedSet) {
    return trimmedSet;
  }
  if (formattedNumber) {
    return formattedNumber;
  }
  return '';
}

function buildQualityLine(
  kind: InventoryCardTileKind,
  conditionLabel: string | null | undefined,
  graderLabel: string | null | undefined,
  gradeLabel: string | null | undefined,
) {
  if (kind === 'slab') {
    const grader = (graderLabel ?? '').trim();
    const grade = (gradeLabel ?? '').trim();
    return [grader, grade].filter(Boolean).join(' ');
  }
  return (conditionLabel ?? '').trim();
}

export function InventoryCardTile({
  imageUrl,
  name,
  setName,
  cardNumber,
  kind,
  artAspect = 'square',
  variantName,
  conditionLabel,
  graderLabel,
  gradeLabel,
  showQualityLine = true,
  quantity = 1,
  priceLabel,
  footnote = null,
  footer,
  marketPrice,
  trendChangePercent,
  trendChangeAmount,
  formatTrendAmount,
  trendSuffix,
  dayChangeAmount,
  formatDayChange,
  priceChange = null,
  isFavorite,
  showFavorite = true,
  showQuantity = true,
  quantityIcon = 'trailing',
  quantityPlacement = 'priceRow',
  selected = false,
  selectable = false,
  bordered = true,
  onPress,
  onLongPress,
  delayLongPress = 220,
  liveOnEbay = false,
  onOpenListing,
  textPreset = 'default',
  testID,
}: InventoryCardTileProps) {
  const theme = useSpotlightTheme();
  const homeCopy = textPreset === 'home';
  const collectionCopy = textPreset === 'collection' || homeCopy;
  const nameVariant = homeCopy ? 'feedRowTitle' : collectionCopy ? 'titleSmall' : 'headline';
  const metaVariant = collectionCopy ? 'caption' : 'label';
  const qualityVariant = homeCopy ? 'overline' : metaVariant;
  const priceVariant = homeCopy ? 'titleXsmallBold' : 'feedRowTitle';

  // Art radius is per-kind (Figma 2609:7016 / 2609:6977): raw scans get a
  // subtle rounding, slab photos stay square (the PSA case in the photo has
  // its own shape — rounding would clip it). Independent of the `bordered`
  // shell mode.
  const artRadius =
    kind === 'slab'
      ? theme.layout.inventoryArtRadiusSlab
      : theme.layout.inventoryArtRadiusRaw;

  // The art is letterboxed inside a SQUARE frame, so the frame's top-left is
  // whitespace, not the card's corner. Instead of measuring offsets, the image
  // + quantity chip live inside a CARD-SHAPED wrapper (the image's real aspect,
  // defaulting to the standard portrait card ratio) centered in the frame — the
  // chip docks to the wrapper's corner, which IS the card's corner.
  const [imageAspect, setImageAspect] = useState<number | null>(null);
  const handleImageLoad = (event: NativeSyntheticEvent<ImageLoadEventData>) => {
    const source = event.nativeEvent?.source;
    if (source?.width && source?.height) {
      setImageAspect(source.width / source.height);
    }
  };

  const setLine = buildSetLine(setName, cardNumber);
  const quantityInQualityLine = showQuantity && quantityPlacement === 'qualityLine';
  const qualityText = showQualityLine
    ? buildQualityLine(kind, conditionLabel, graderLabel, gradeLabel).toUpperCase()
    : '';
  // Caps on the string, not `textTransform`: a one-line Text is measured from
  // the source on iOS and ellipsizes the caps.
  const qualityLine = [qualityText, quantityInQualityLine ? `QTY ${quantity}` : '']
    .filter(Boolean)
    .join(' · ');
  // Trend under the price: arrow + signed percent (green/red), gray 0.00% with
  // no arrow at exactly 0, hidden when null/non-finite. Penny guard: sub-$1
  // cards render no percent at all — a −50% on $0.04 misleads.
  const trendAmount =
    typeof trendChangeAmount === 'number' && Number.isFinite(trendChangeAmount)
      ? trendChangeAmount
      : null;
  const trendPercent = trendAmount ?? (
    typeof trendChangePercent === 'number' && Number.isFinite(trendChangePercent)
      ? trendChangePercent
      : null
  );
  const isPennyPrice = marketPrice != null && marketPrice < 1;
  const showTrend = trendPercent !== null && !isPennyPrice;
  const trendColor =
    trendPercent !== null && trendPercent !== 0
      ? trendPercent < 0
        ? theme.colors.red400
        : theme.colors.green400
      : theme.colors.gray600;
  const trendLabel = trendAmount !== null
    ? `${trendAmount > 0 ? '+' : trendAmount < 0 ? '−' : ''}${
      formatTrendAmount ? formatTrendAmount(Math.abs(trendAmount)) : `$${Math.abs(trendAmount).toFixed(2)}`
    }`
    : trendPercent !== null
      ? `${trendPercent > 0 ? '+' : ''}${trendPercent.toFixed(2)}%`
      : '';
  // The day-move pill. Shares the penny guard with the percent above for the
  // same reason: a few cents on a $0.04 card is noise wearing a badge.
  const dayChange =
    typeof dayChangeAmount === 'number' && Number.isFinite(dayChangeAmount) && dayChangeAmount !== 0
      ? dayChangeAmount
      : null;
  const showDayChange = dayChange !== null && !isPennyPrice;
  const dayChangeUp = (dayChange ?? 0) > 0;
  const dayChangeLabel = dayChange === null
    ? ''
    : formatDayChange
      ? formatDayChange(Math.abs(dayChange))
      : `$${Math.abs(dayChange).toFixed(2)}`;
  const priceChangeColor = priceChange?.direction === 'up'
    ? theme.colors.green500
    : priceChange?.direction === 'down'
      ? theme.colors.red500
      : theme.colors.gray600;
  const priceChangeLabel = priceChange
    ? `${priceChange.amountLabel}${priceChange.percentLabel ? ` (${priceChange.percentLabel})` : ''}`
    : '';
  const priceChangeSince = (priceChange?.sinceLabel ?? '').trim().toUpperCase();
  // Slabs render their art inside the slab-case frame — keyed by THIS entry's
  // own grader (unknown graders get the neutral label).
  const brandedGrader = kind === 'slab' ? (graderLabel ?? '').trim() || null : null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      delayLongPress={delayLongPress}
      onLongPress={onLongPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pressable,
        {
          backgroundColor: bordered ? theme.colors.gray50 : 'transparent',
          borderColor: bordered ? theme.colors.gray300 : 'transparent',
          borderWidth: bordered ? 1 : 0,
          borderCurve: 'continuous',
          borderRadius: bordered ? theme.radii.md : 0,
          opacity: pressed ? cardGrid.pressedOpacity : 1,
        },
      ]}
      testID={testID}
    >
      <View style={[styles.cardContent, homeCopy ? styles.cardContentHome : null]}>
        <View
          style={[
            styles.imageFrame,
            artAspect === 'card'
              ? styles.imageFrameCard
              : artAspect === 'grid'
                ? styles.imageFrameGrid
                : styles.imageFrameSquare,
            { borderCurve: 'continuous', borderRadius: artRadius },
          ]}
          testID={testID ? `${testID}-image-frame` : undefined}
        >
          {brandedGrader ? (
            // Slab-case frame (Figma 2609:6812): the card art sits inside its
            // grading slab with the grader's own label band on top. The slot is
            // the SLAB's 84:136 ratio (Figma 2609:6977) — NOT the card image's
            // aspect, which is wider and would fatten the case.
            <View style={[styles.artWrap, { aspectRatio: SLAB_FRAME_ASPECT }]}>
              <SlabFrame
                cardNumber={cardNumber}
                detailLine={variantName}
                grade={(gradeLabel ?? '').trim() || null}
                grader={brandedGrader}
                setLine={setName}
                size="md"
                testID={testID ? `${testID}-slab-frame` : undefined}
                title={name}
              >
                {imageUrl ? (
                  <Image
                    accessibilityIgnoresInvertColors
                    onLoad={handleImageLoad}
                    // cover (not contain): the SlabFrame crop scales the art past
                    // the case edges, so it must fill the crop box (Figma 2609:14258).
                    resizeMode="cover"
                    source={{ uri: imageUrl }}
                    style={styles.image}
                    testID={testID ? `${testID}-image` : undefined}
                  />
                ) : (
                  <View style={styles.imagePlaceholder}>
                    <AppText color="textSecondary" variant="micro">
                      CARD
                    </AppText>
                  </View>
                )}
              </SlabFrame>
            </View>
          ) : (
            <View
              style={[
                styles.artWrap,
                artAspect === 'card'
                  ? styles.artWrapFill
                  : { aspectRatio: imageAspect ?? DEFAULT_CARD_ASPECT },
              ]}
            >
              {imageUrl ? (
                <Image
                  accessibilityIgnoresInvertColors
                  onLoad={handleImageLoad}
                  resizeMode="contain"
                  source={{ uri: imageUrl }}
                  style={[
                    styles.image,
                    { borderRadius: artRadius },
                  ]}
                  testID={testID ? `${testID}-image` : undefined}
                />
              ) : (
                <View style={styles.imagePlaceholder}>
                  <AppText color="textSecondary" variant="micro">
                    CARD
                  </AppText>
                </View>
              )}
            </View>
          )}
        </View>

        <View style={[styles.copyStack, collectionCopy ? styles.copyStackCollection : null]}>
          <AppText
            color="textPrimary"
            numberOfLines={1}
            variant={nameVariant}
          >
            {name}
          </AppText>

          <View style={[styles.metaStack, collectionCopy ? styles.metaStackCollection : null]}>
            {setLine ? (
              <AppText
                color="gray600"
                numberOfLines={1}
                variant={metaVariant}
              >
                {setLine}
              </AppText>
            ) : null}

            {(variantName ?? '').trim() ? (
              <AppText
                color="gray600"
                numberOfLines={1}
                variant={metaVariant}
              >
                {/* Printing line is a caps label like the condition line below. */}
                {(variantName ?? '').trim().toUpperCase()}
              </AppText>
            ) : null}

            {qualityLine ? (
              <AppText
                color="gray600"
                numberOfLines={1}
                testID={testID ? `${testID}-quality` : undefined}
                variant={qualityVariant}
              >
                {/* Condition/grade labels are always caps ("NEAR MINT", "PSA 10"). */}
                {qualityLine}
              </AppText>
            ) : null}
          </View>

          {/* Price, then its change line 2pt under it (Figma 7259:5258). */}
          <View style={[styles.priceBlock, collectionCopy ? styles.priceBlockCollection : null]}>
            <View style={[styles.priceRow, collectionCopy ? styles.priceRowCollection : null]}>
              <View style={styles.priceStack}>
                <AppText
                  color="textPrimary"
                  numberOfLines={1}
                  style={styles.price}
                  testID={testID ? `${testID}-price` : undefined}
                  variant={priceVariant}
                >
                  {priceLabel ?? '—'}
                </AppText>
                {showDayChange ? (
                  <View
                    style={[
                      styles.dayChangePill,
                      {
                        backgroundColor: dayChangeUp
                          ? theme.colors.deltaUpSurface
                          : theme.colors.deltaDownSurface,
                      },
                    ]}
                    testID={testID ? `${testID}-day-change` : undefined}
                  >
                    <AppText
                      numberOfLines={1}
                      style={[
                        styles.dayChangeText,
                        {
                          color: dayChangeUp
                            ? theme.colors.deltaUpText
                            : theme.colors.deltaDownText,
                        },
                      ]}
                    >
                      {`${dayChangeUp ? '\u2191' : '\u2193'} ${dayChangeLabel}`}
                    </AppText>
                  </View>
                ) : null}
              </View>
              {/* Quantity sits at the price row's right edge (Figma 2489:6459):
                  count + box icon, replacing the old top-left overlay chip. */}
              {showQuantity && !quantityInQualityLine ? (
                <View
                  style={[styles.quantityGroup, quantityIcon === 'leading' ? styles.quantityGroupLeading : null]}
                  testID={testID ? `${testID}-quantity` : undefined}
                >
                  <AppText color="gray700" variant="label">
                    {String(quantity)}
                  </AppText>
                  <BoxIso color={theme.colors.gray700} height={16} width={16} />
                </View>
              ) : null}
            </View>

            {priceChange && priceChangeLabel ? (
              <View
                style={styles.priceChangeLine}
                testID={testID ? `${testID}-price-change` : undefined}
              >
                {priceChange.direction !== 'flat' ? (
                  <TrendTriangle
                    color={priceChangeColor}
                    direction={priceChange.direction}
                    size={PRICE_CHANGE_TRIANGLE_SIZE}
                    testID={testID ? `${testID}-price-change-arrow-${priceChange.direction}` : undefined}
                  />
                ) : null}
                <AppText
                  numberOfLines={1}
                  style={[styles.priceChangeText, { color: priceChangeColor }]}
                  testID={testID ? `${testID}-price-change-label` : undefined}
                  variant="overlineMedium"
                >
                  {priceChangeLabel}
                  {priceChangeSince ? (
                    <Text style={styles.priceChangeSince}>{` ${priceChangeSince}`}</Text>
                  ) : null}
                </AppText>
              </View>
            ) : null}
          </View>

          {/* Below the price row, not beside the quantity, so it gets the
              tile's full width. */}
          {showTrend ? (
            <View
              style={styles.trendGroup}
              testID={testID ? `${testID}-trend` : undefined}
            >
              {/* Same outlined-triangle glyph as the balance header and
                  PDP position line — one arrow language app-wide. */}
              {trendPercent !== null && trendPercent > 0 ? (
                <TrendTriangle
                  color={trendColor}
                  direction="up"
                  testID={testID ? `${testID}-trend-arrow-up` : undefined}
                />
              ) : trendPercent !== null && trendPercent < 0 ? (
                <TrendTriangle
                  color={trendColor}
                  direction="down"
                  testID={testID ? `${testID}-trend-arrow-down` : undefined}
                />
              ) : null}
              <AppText
                // One line across the full tile width; a big change + suffix
                // shrinks a little rather than wrapping.
                adjustsFontSizeToFit
                minimumFontScale={0.75}
                numberOfLines={1}
                style={[styles.trendText, { color: trendColor }]}
              >
                {trendLabel}
                {trendSuffix ? (
                  // Uppercase Medium 12 suffix, in the percent's color.
                  <Text style={styles.trendSuffix}>{` ${trendSuffix}`}</Text>
                ) : null}
              </AppText>
            </View>
          ) : null}

          {footnote?.trim() ? (
            <AppText
              color="gray600"
              numberOfLines={1}
              testID={testID ? `${testID}-footnote` : undefined}
              variant="label"
            >
              {footnote.trim()}
            </AppText>
          ) : null}

          {footer ? (
            <View testID={testID ? `${testID}-footer` : undefined}>{footer}</View>
          ) : null}

          {liveOnEbay ? (
            <Pressable
              accessibilityLabel="Open eBay listing"
              accessibilityRole="link"
              disabled={!onOpenListing}
              onPress={onOpenListing}
              style={({ pressed }) => [
                styles.ebayFooter,
                {
                  opacity: pressed && onOpenListing ? 0.7 : 1,
                },
              ]}
              testID={testID ? `${testID}-live-on-ebay` : undefined}
            >
              <View
                style={[
                  styles.ebayDot,
                  { backgroundColor: theme.colors.green400 },
                ]}
              />
              <AppText
                color="textMuted"
                numberOfLines={1}
                style={styles.ebayLabel}
                variant="cardMeta"
              >
                Live on eBay
              </AppText>
              <ArrowUpRightSquare
                color={theme.colors.gray600}
                height={12}
                width={12}
              />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* In edit/multi-select mode the selection check-circle takes the
          top-right badge slot (replacing the favorite star) so selection state
          reads in the same spot the star otherwise occupies. */}
      {selectable ? (
        <View
          pointerEvents="none"
          style={styles.starBadge}
          testID={testID ? `${testID}-select` : undefined}
        >
          <SelectionCheckCircle selected={selected} />
        </View>
      ) : null}

      {/* Star sits on the wrapper (not the imageFrame) so it has consistent
          breathing room (8px) from the card art and visually floats in the
          gray padding area at the top-right of the tile. */}
      {!selectable && showFavorite ? (
        <View
          pointerEvents="none"
          style={styles.starBadge}
          testID={testID ? `${testID}-star` : undefined}
        >
          {isFavorite ? (
            <StarSolid
              color={theme.colors.starFavorited}
              height={20}
              testID={testID ? `${testID}-star-filled` : undefined}
              width={20}
            />
          ) : (
            <Star
              color={theme.colors.starOutline}
              height={20}
              testID={testID ? `${testID}-star-outlined` : undefined}
              width={20}
            />
          )}
        </View>
      ) : null}

    </Pressable>
  );
}

const styles = StyleSheet.create({
  cardContent: {
    alignItems: 'center',
    alignSelf: 'stretch',
    flex: 1,
    flexDirection: 'column',
    gap: 12,
    // Padding lives here (not on the Pressable) so the Pressable's absolute
    // children — the star/selection badges — pin to the tile's TRUE corners.
    padding: 16,
  },
  // Home TRENDING CARDS tile: 16 × 12 (Figma 7257:4530).
  cardContentHome: {
    paddingVertical: spacing.xs,
  },
  copyStack: {
    alignItems: 'flex-start',
    alignSelf: 'stretch',
    gap: 2,
    width: '100%',
  },
  image: {
    height: '100%',
    width: '100%',
  },
  // Card-shaped inner wrapper: the image fills it exactly, so children pinned
  // to its corners sit on the CARD, not the letterboxed frame.
  artWrap: {
    alignSelf: 'center',
    height: '100%',
    maxWidth: '100%',
    position: 'relative',
  },
  // 'card' mode: the frame already IS the card's shape, so the wrapper just
  // fills it — no measured-aspect letterboxing.
  artWrapFill: {
    width: '100%',
  },
  imageFrame: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  imageFrameSquare: {
    aspectRatio: 1,
  },
  imageFrameCard: {
    aspectRatio: CARD_FRAME_ASPECT,
  },
  imageFrameGrid: {
    height: cardGrid.artHeight,
  },
  // Pinned to the PRICE line (the row is top-aligned), matching its 21pt line
  // height, so a trend or day-change line under the price doesn't pull it down.
  quantityGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 2,
    minHeight: 21,
  },
  quantityGroupLeading: {
    flexDirection: 'row-reverse',
  },
  imagePlaceholder: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
  },
  metaStack: {
    alignItems: 'flex-start',
    gap: 2,
    width: '100%',
  },
  // Collection copy (Figma 6775:16553): 4 between the name and each meta line,
  // 12 from the last meta line to the price.
  copyStackCollection: {
    gap: spacing.xxxs,
  },
  metaStackCollection: {
    gap: spacing.xxxs,
  },
  priceRowCollection: {
    marginTop: 0,
  },
  priceBlock: {
    alignSelf: 'stretch',
    gap: 2,
  },
  priceBlockCollection: {
    marginTop: spacing.xxs,
  },
  pressable: {
    alignSelf: 'stretch',
    flexDirection: 'column',
    overflow: 'hidden',
    position: 'relative',
    width: '100%',
  },
  // Figma 2489:6459 — Bold price; `feedRowTitle` is the Bold-15 list-price role.
  price: {
    flexShrink: 1,
  },
  priceRow: {
    alignItems: 'flex-start',
    alignSelf: 'stretch',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'space-between',
    marginTop: 4,
    width: '100%',
  },
  // Left column of the price row: price on top, day-change pill under it.
  priceStack: {
    alignItems: 'flex-start',
    flexShrink: 1,
  },
  /* The day-move pill beside the price (Figma 1263:3132 / 1263:3381). */
  dayChangePill: {
    alignSelf: 'flex-start',
    borderCurve: 'continuous',
    borderRadius: 6,
    marginTop: 2,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  // SemiBold 12 — `captionStrong` carries the pill's exact metrics.
  dayChangeText: {
    ...textStyles.captionStrong,
  },
  // Font + size only, so it sits on the percent's line height in its color.
  trendSuffix: {
    fontFamily: textStyles.overlineMedium.fontFamily,
    fontSize: textStyles.overlineMedium.fontSize,
    textTransform: 'uppercase',
  },
  // Matches CardListRow's listTrendLine (triangle + label, gap 2).
  priceChangeLine: {
    alignItems: 'center',
    alignSelf: 'stretch',
    flexDirection: 'row',
    gap: 2,
  },
  priceChangeText: {
    flexShrink: 1,
  },
  // Font + size only, so it sits on the change's line in its color.
  priceChangeSince: {
    fontFamily: textStyles.microStrong.fontFamily,
    fontSize: textStyles.microStrong.fontSize,
  },
  trendGroup: {
    alignItems: 'center',
    alignSelf: 'stretch',
    flexDirection: 'row',
    gap: 2,
  },
  // Signed change under the price: SemiBold 14 (`titleXsmall`, same as
  // CardListRow's trend line so card and list views match), green400/red400,
  // gray600 when flat.
  trendText: {
    ...textStyles.titleXsmall,
    flexShrink: 1,
  },
  starBadge: {
    // Padding moved off the Pressable, so bake it into the offset (16 + 8) to
    // keep the star/selection badge exactly where it was.
    position: 'absolute',
    right: 24,
    top: 24,
  },
  ebayFooter: {
    alignItems: 'center',
    alignSelf: 'stretch',
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: 6,
    marginTop: 8,
    paddingTop: 10,
  },
  ebayDot: {
    borderCurve: 'continuous',
    borderRadius: 999,
    height: 6,
    width: 6,
  },
  ebayLabel: {
    flex: 1,
  },
});
