import { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';

import { ProgressBar, Text, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import { completionCountLabel, formatSetReleaseDate, type SetCompletion } from '@/features/catalog/set-progress';
import { formatCurrency } from '@/features/portfolio/components/portfolio-formatting';

type SearchSetCardProps = {
  name: string;
  releaseDate: string | null;
  logoUrl: string | null;
  completion: SetCompletion | null;
  /** The whole set's value (USD); null hides the value line. */
  setValue?: number | null;
  /**
   * `search` (default): the bordered, rounded Search card (Figma 6607:8854).
   * `masterset`: Home → MASTER SET's full-bleed white block (Figma 6813:14788)
   * — no border or radius, the logo centred at ~100×48, everything under it in
   * one 8-gap stack, and the value reads "MARKET VALUE".
   */
  layout?: 'search' | 'masterset';
  onPress: () => void;
  testID: string;
};

// Figma 6607:8855 set logo slot: 83×40, left-aligned.
const LOGO_WIDTH = 83;
const LOGO_HEIGHT = 40;
// Figma 6813:14789 Master Set logo: 99.6×47.7, centred.
const MASTERSET_LOGO_WIDTH = 100;
const MASTERSET_LOGO_HEIGHT = 48;

/**
 * A set on Search (Figma 6607:8854): logo, name + release date, a 20pt purple
 * progress bar with the percent inside it, then "TOTAL VALUE: $…" and
 * "X of Y CARDS". No logo (or a failed one): the name takes the logo slot and
 * the title row keeps just the date, so the card never shows an empty box or
 * the name twice.
 */
export function SearchSetCard({
  name,
  releaseDate,
  logoUrl,
  completion,
  setValue = null,
  layout = 'search',
  onPress,
  testID,
}: SearchSetCardProps) {
  const theme = useSpotlightTheme();
  const [hasLogoError, setHasLogoError] = useState(false);
  const date = formatSetReleaseDate(releaseDate);
  const showsLogo = Boolean(logoUrl) && !hasLogoError;
  const isMasterSet = layout === 'masterset';

  const footer = completion || setValue != null ? (
    <View style={styles.footer}>
      {setValue != null ? (
        <Text
          numberOfLines={1}
          style={[styles.footerValue, theme.typography.overline, { color: theme.colors.gray900 }]}
          testID={`${testID}-total-value`}
        >
          {`${isMasterSet ? 'MARKET VALUE' : 'TOTAL VALUE'}: ${formatCurrency(setValue, 'USD')}`}
        </Text>
      ) : (
        <View />
      )}
      {completion ? (
        <Text style={[theme.typography.overline, { color: theme.colors.gray600 }]}>
          {completionCountLabel(completion)}
        </Text>
      ) : null}
    </View>
  ) : null;

  return (
    <Pressable
      accessibilityLabel={name}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        isMasterSet ? styles.masterSetCard : styles.card,
        isMasterSet
          ? { backgroundColor: theme.colors.gray0, opacity: pressed ? 0.88 : 1 }
          : { backgroundColor: theme.colors.gray0, borderColor: theme.colors.gray100, opacity: pressed ? 0.88 : 1 },
      ]}
      testID={testID}
    >
      {showsLogo && logoUrl ? (
        <Image
          accessibilityIgnoresInvertColors
          onError={() => setHasLogoError(true)}
          resizeMode="contain"
          source={{ uri: logoUrl }}
          style={isMasterSet ? styles.masterSetLogo : styles.logo}
          testID={`${testID}-logo`}
        />
      ) : (
        <View
          style={isMasterSet ? styles.masterSetLogoNameSlot : styles.logoNameSlot}
          testID={`${testID}-logo-name`}
        >
          <Text
            numberOfLines={2}
            style={[
              theme.typography.titleSmall,
              { color: theme.colors.gray900 },
              isMasterSet ? styles.centeredText : null,
            ]}
          >
            {name}
          </Text>
        </View>
      )}
      <View style={isMasterSet ? styles.masterSetBody : styles.titleBlock}>
        <View style={styles.titleRow}>
          {showsLogo ? (
            <Text
              numberOfLines={1}
              style={[styles.title, theme.typography.feedRowTitle, { color: theme.colors.gray900 }]}
            >
              {name}
            </Text>
          ) : (
            <View style={styles.title} />
          )}
          {date ? (
            <Text numberOfLines={1} style={[theme.typography.overlineMedium, { color: theme.colors.gray600 }]}>
              {date}
            </Text>
          ) : null}
        </View>
        {completion ? (
          <ProgressBar
            accessibilityLabel={`${completion.percent}% complete`}
            label={`${completion.percent}%`}
            size="lg"
            testID={`${testID}-progress`}
            track="accent"
            value={completion.fraction}
          />
        ) : null}
        {isMasterSet ? footer : null}
      </View>
      {isMasterSet ? null : footer}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderCurve: 'continuous',
    borderRadius: radii.md,
    borderWidth: 1,
    gap: spacing.sm,
    padding: spacing.md,
    width: '100%',
  },
  centeredText: {
    textAlign: 'center',
  },
  // Figma 6813:14788: full-bleed white block, 16 padding, logo centred over
  // the text stack with no gap between them.
  masterSetCard: {
    alignItems: 'center',
    padding: spacing.sm,
    width: '100%',
  },
  masterSetLogo: {
    height: MASTERSET_LOGO_HEIGHT,
    width: MASTERSET_LOGO_WIDTH,
  },
  masterSetLogoNameSlot: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: MASTERSET_LOGO_HEIGHT,
  },
  // Title row, bar and footer in one 8-gap stack (Figma 6876:6443).
  masterSetBody: {
    alignSelf: 'stretch',
    gap: spacing.xxs,
  },
  footer: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: spacing.xxs,
    justifyContent: 'space-between',
  },
  footerValue: {
    flexShrink: 1,
  },
  logo: {
    height: LOGO_HEIGHT,
    width: LOGO_WIDTH,
  },
  // Same height as the logo so cards with and without one line up.
  logoNameSlot: {
    justifyContent: 'center',
    minHeight: LOGO_HEIGHT,
  },
  title: {
    flexShrink: 1,
  },
  titleBlock: {
    gap: 6,
  },
  titleRow: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: spacing.xxs,
    justifyContent: 'space-between',
  },
});
