import { NavArrowRight, Plus } from 'iconoir-react-native';
import { Pressable, StyleSheet, View } from 'react-native';

import { Text, borderWidths, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

// Figma 7085:28553: 1pt gray-200 rule, 42pt outlined plus tile, 20pt glyphs,
// 6 between lines. iconoir's 1.5 on its 24 grid draws Figma's 1.25 at 20pt.
const TILE_SIZE = 42;
const GLYPH_SIZE = 20;
const LINE_GAP = 6;

type FindMoreShowsRowProps = {
  onPress: () => void;
  testID?: string;
};

/** FIND MORE SHOWS / SEE WHAT'S UPCOMING under a hairline (Profile → SHOW). */
export function FindMoreShowsRow({ onPress, testID = 'find-more-shows' }: FindMoreShowsRowProps) {
  const theme = useSpotlightTheme();
  return (
    <View style={[styles.wrap, { borderTopColor: theme.colors.gray200 }]}>
      <Pressable
        accessibilityLabel="Find more shows"
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : 1 }]}
        testID={testID}
      >
        <View style={[styles.tile, { backgroundColor: theme.colors.gray0, borderColor: theme.colors.gray200 }]}>
          <Plus color={theme.colors.gray900} height={GLYPH_SIZE} strokeWidth={1.5} width={GLYPH_SIZE} />
        </View>
        <View style={styles.copy}>
          <Text style={[theme.typography.feedRowTitle, { color: theme.colors.gray900 }]}>FIND MORE SHOWS</Text>
          <Text style={[theme.typography.overline, { color: theme.colors.gray600 }]}>{"SEE WHAT'S UPCOMING"}</Text>
        </View>
        <NavArrowRight color={theme.colors.gray600} height={GLYPH_SIZE} strokeWidth={1.5} width={GLYPH_SIZE} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    borderTopWidth: borderWidths.containerRule,
    paddingTop: spacing.sm,
  },
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
  },
  tile: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.sm,
    borderWidth: borderWidths.containerRule,
    height: TILE_SIZE,
    justifyContent: 'center',
    width: TILE_SIZE,
  },
  copy: {
    flex: 1,
    gap: LINE_GAP,
  },
});
