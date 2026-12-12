import { memo, useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';

import type { CatalogSearchResult } from '@spotlight/api-client';
import { Text, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';

type SearchRailTileProps = {
  result: CatalogSearchResult;
  onPress: (result: CatalogSearchResult) => void;
  /**
   * `rail` (default): a white tile in a gray scrolling rail. `grid`: a gray-50
   * tile filling its column on a white page (Search's SEALED, Figma 6813:16297).
   */
  placement?: 'rail' | 'grid';
  testID: string;
};

// Figma 6607:7587: card art 102 wide at the trading-card ratio (102×142).
const CARD_ART_WIDTH = 102;
const CARD_ART_HEIGHT = 142;
// Figma 6597:6003: sealed product shot 103×140; the name line is wider (151).
const SEALED_ART_WIDTH = 103;
const SEALED_ART_HEIGHT = 140;
const SEALED_TEXT_WIDTH = 151;

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** "PRE-ORDER · MAR 2027" for a sealed product releasing after `today`; null otherwise. */
export function sealedPreorderLabel(releaseDate: string | null | undefined, today = new Date()): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(releaseDate ?? '');
  if (!match) {
    return null;
  }
  const [, year, month, day] = match;
  const release = new Date(Number(year), Number(month) - 1, Number(day));
  if (release.getTime() <= new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) {
    return null;
  }
  return `PRE-ORDER · ${MONTHS[Number(month) - 1]} ${year}`;
}

/** "271/264 · Perfect Order" — the number without its "#", then the set. */
export function railCardSubtitle(result: CatalogSearchResult): string | null {
  const number = result.cardNumber.trim().replace(/^#/, '');
  const set = result.subtitle?.trim() || result.setName?.trim() || '';
  return [number, set].filter(Boolean).join(' · ') || null;
}

/**
 * One tile in a Search landing rail (Figma 6607:7586 card / 6597:6025 sealed):
 * a white rounded box, the art, then name, (card only) number · set, and price,
 * all centred. Unpriced items drop the price line.
 */
export const SearchRailTile = memo(function SearchRailTile({ result, onPress, placement = 'rail', testID }: SearchRailTileProps) {
  const theme = useSpotlightTheme();
  const [hasImageError, setHasImageError] = useState(false);
  const isSealed = result.productKind === 'sealed';
  const imageUrl = result.smallImageUrl ?? result.imageUrl ?? null;
  const subtitle = isSealed ? null : railCardSubtitle(result);
  const isGrid = placement === 'grid';
  const textWidth = isGrid ? '100%' : isSealed ? SEALED_TEXT_WIDTH : CARD_ART_WIDTH;
  // Sealed grid tile (Figma 7104:36652/53): name Bold 15, price Medium 14.
  const isSealedGrid = isSealed && isGrid;
  const nameType = isSealedGrid ? theme.typography.feedRowTitle : theme.typography.captionMedium;
  const priceType = isSealedGrid ? theme.typography.bodyMedium : theme.typography.captionStrong;
  const showPhoto = Boolean(imageUrl) && !hasImageError;
  // TCGplayer has no photo yet (presale, or a dead CDN link): a drawn box with
  // the set code and product type instead of a blank tile (owner, 2026-12-06).
  const showSealedStandIn = isSealed && !showPhoto;
  const preorder = isSealed ? sealedPreorderLabel(result.sealedReleaseDate) : null;

  return (
    <Pressable
      accessibilityLabel={result.name}
      accessibilityRole="button"
      onPress={() => onPress(result)}
      style={({ pressed }) => [
        styles.tile,
        isSealed ? styles.sealedTile : styles.cardTile,
        isGrid ? styles.gridTile : null,
        { backgroundColor: isGrid ? theme.colors.gray50 : theme.colors.gray0, opacity: pressed ? 0.88 : 1 },
      ]}
      testID={testID}
    >
      <View
        style={[
          isSealed ? styles.sealedArt : styles.cardArt,
          showSealedStandIn ? [styles.sealedStandIn, { backgroundColor: theme.colors.gray0, borderColor: theme.colors.gray200 }] : null,
          { backgroundColor: showSealedStandIn ? theme.colors.gray0 : isSealed ? 'transparent' : theme.colors.gray100 },
        ]}
        testID={`${testID}-art`}
      >
        {showSealedStandIn ? (
          <View style={styles.standInText} testID={`${testID}-stand-in`}>
            {result.sealedSetCode ? (
              <Text numberOfLines={1} style={[theme.typography.feedRowTitle, styles.centered, { color: theme.colors.gray900 }]}>
                {result.sealedSetCode}
              </Text>
            ) : null}
            <Text numberOfLines={3} style={[theme.typography.overlineMedium, styles.centered, { color: theme.colors.gray600 }]}>
              {(result.sealedProductType || 'Sealed').toUpperCase()}
            </Text>
          </View>
        ) : null}
        {showPhoto && imageUrl ? (
          <Image
            accessibilityIgnoresInvertColors
            onError={() => setHasImageError(true)}
            resizeMode={isSealed ? 'contain' : 'cover'}
            source={{ uri: imageUrl }}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
      </View>
      <View style={[isSealed ? styles.sealedDetails : styles.cardDetails, { width: textWidth }]}>
        {preorder ? (
          <View style={[styles.preorderTag, { backgroundColor: theme.colors.gray900 }]} testID={`${testID}-preorder`}>
            <Text numberOfLines={1} style={[theme.typography.overlineMedium, { color: theme.colors.gray0 }]}>
              {preorder}
            </Text>
          </View>
        ) : null}
        <Text
          numberOfLines={isSealed ? 2 : 1}
          style={[styles.centered, nameType, { color: theme.colors.gray900 }]}
        >
          {result.name}
        </Text>
        {subtitle ? (
          <Text
            numberOfLines={1}
            style={[styles.centered, theme.typography.overline, { color: theme.colors.gray600 }]}
          >
            {subtitle}
          </Text>
        ) : null}
        {result.marketPrice != null && (result.currencyCode ?? 'USD') === 'USD' ? (
          <Text
            numberOfLines={1}
            style={[styles.centered, priceType, { color: theme.colors.gray900 }]}
            testID={`${testID}-price`}
          >
            {formatCurrency(result.marketPrice, 'USD')}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  cardArt: {
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    height: CARD_ART_HEIGHT,
    overflow: 'hidden',
    width: CARD_ART_WIDTH,
  },
  cardDetails: {
    alignItems: 'center',
    gap: spacing.xxxs,
  },
  cardTile: {
    gap: 6,
    padding: spacing.sm,
  },
  centered: {
    textAlign: 'center',
    width: '100%',
  },
  // The name line spans the tile, 12 in from each edge.
  gridTile: {
    flex: 1,
    paddingHorizontal: spacing.xs,
  },
  sealedArt: {
    height: SEALED_ART_HEIGHT,
    overflow: 'hidden',
    width: SEALED_ART_WIDTH,
  },
  // The no-photo stand-in: a product-shaped white box with a gray edge.
  sealedStandIn: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    borderWidth: 1,
    justifyContent: 'center',
    padding: spacing.xs,
  },
  standInText: {
    alignItems: 'center',
    gap: spacing.xxxs,
  },
  preorderTag: {
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
  },
  sealedDetails: {
    alignItems: 'center',
    gap: spacing.xxs,
  },
  sealedTile: {
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  tile: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
  },
});
