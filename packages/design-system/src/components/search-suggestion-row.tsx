import { NavArrowRight } from 'iconoir-react-native';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from './scaled-text';
import { useSpotlightTheme } from '../theme';
import { spacing } from '../tokens';

const CHEVRON_SIZE = 20;
const CHEVRON_STROKE = 1.5;
// Figma 6986:16991: card rows sit 6 between title and price (off-scale).
const CARD_TITLE_GAP = 6;

type SearchSuggestionRowProps = {
  /** 32pt wide: a `CardThumbnail size="xs"` or a 32pt `Avatar`. */
  leading: ReactNode;
  title: string;
  /** One line under the title (price, @handle). */
  subtitle?: string | null;
  onPress: () => void;
  accessibilityLabel?: string;
  testID?: string;
  /** `card`: gray-700 title, 6pt to the subtitle (Figma 7021:18225). `default` (collectors): gray-900, 4pt. */
  variant?: 'default' | 'card';
};

/**
 * A compact typing-suggestion row (Figma 6986:16991): 32pt leading art, a
 * Label 14 title over a Regular 12 gray-500 subtitle, and a 20pt chevron.
 * No fill or padding; the list owns the 20pt row gap.
 */
export function SearchSuggestionRow({
  accessibilityLabel,
  leading,
  onPress,
  subtitle,
  testID,
  title,
  variant = 'default',
}: SearchSuggestionRowProps) {
  const theme = useSpotlightTheme();
  const isCard = variant === 'card';
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
      testID={testID}
    >
      {leading}
      <View style={[styles.text, isCard ? styles.cardText : null]}>
        <Text
          numberOfLines={1}
          style={[theme.typography.label, { color: isCard ? theme.colors.gray700 : theme.colors.gray900 }]}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} style={[theme.typography.overline, { color: theme.colors.gray500 }]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <NavArrowRight color={theme.colors.gray900} height={CHEVRON_SIZE} strokeWidth={CHEVRON_STROKE} width={CHEVRON_SIZE} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  cardText: {
    gap: CARD_TITLE_GAP,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xxs,
  },
  text: {
    flex: 1,
    gap: spacing.xxxs,
  },
});
