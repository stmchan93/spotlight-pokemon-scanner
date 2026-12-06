import { Bookmark, BookmarkSolid } from 'iconoir-react-native';
import { Pressable } from 'react-native';

import { spacing, useSpotlightTheme } from '@spotlight/design-system';

const GLYPH_SIZE = 20;
const STROKE_WIDTH = 1.5;

type EventBookmarkButtonProps = {
  saved: boolean;
  onPress: () => void;
  testID?: string;
};

/** The 20pt show bookmark on cards (Figma 7073:25065); solid when saved. */
export function EventBookmarkButton({ saved, onPress, testID }: EventBookmarkButtonProps) {
  const theme = useSpotlightTheme();
  const Glyph = saved ? BookmarkSolid : Bookmark;
  return (
    <Pressable
      accessibilityLabel={saved ? 'Remove from saved shows' : 'Save show'}
      accessibilityRole="button"
      accessibilityState={{ selected: saved }}
      hitSlop={spacing.xs}
      onPress={onPress}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      testID={testID}
    >
      <Glyph color={theme.colors.gray900} height={GLYPH_SIZE} strokeWidth={STROKE_WIDTH} width={GLYPH_SIZE} />
    </Pressable>
  );
}
