import { Pressable, StyleSheet, View } from 'react-native';
import { MediaImage, Plus } from 'iconoir-react-native';

import { radii, spacing, Text, useSpotlightTheme } from '@spotlight/design-system';

/** Figma 7132:9791 / 7132:9794: a 24pt plus at 1.5 stroke, a 20pt image glyph at 1.25. */
const PLUS_ICON_SIZE = 24;
const PLUS_ICON_STROKE = 1.5;
const IMAGE_ICON_SIZE = 20;
const IMAGE_ICON_STROKE = 1.25;

/**
 * Home → SOCIAL's composer entry (Figma 7172:10061): a gray-50 band holding a
 * white row — "+ WHATS ON YOUR MIND?" opens the new-post flow, the image glyph
 * opens it straight into the photo picker. Copy has no apostrophe, as drawn.
 * The prompt is Figma 7132:9793's Overline (12pt Regular, gray 600); owner
 * asked for it back down from 15pt on 2026-12-10.
 */
export function ComposePostRow({
  onCompose,
  onComposeWithPhoto,
  testID = 'compose-post-row',
}: {
  onCompose: () => void;
  onComposeWithPhoto: () => void;
  testID?: string;
}) {
  const theme = useSpotlightTheme();
  return (
    <View style={[styles.band, { backgroundColor: theme.colors.gray50 }]} testID={testID}>
      <View style={[styles.row, { backgroundColor: theme.colors.gray0 }]}>
        <Pressable
          accessibilityLabel="Create a post"
          accessibilityRole="button"
          onPress={onCompose}
          style={styles.prompt}
          testID={`${testID}-open`}
        >
          <Plus
            color={theme.colors.gray700}
            height={PLUS_ICON_SIZE}
            strokeWidth={PLUS_ICON_STROKE}
            width={PLUS_ICON_SIZE}
          />
          <Text numberOfLines={1} style={[theme.typography.overline, { color: theme.colors.gray600 }]}>
            WHATS ON YOUR MIND?
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel="Create a post with a photo"
          accessibilityRole="button"
          hitSlop={spacing.xxs}
          onPress={onComposeWithPhoto}
          testID={`${testID}-photo`}
        >
          <MediaImage
            color={theme.colors.gray700}
            height={IMAGE_ICON_SIZE}
            strokeWidth={IMAGE_ICON_STROKE}
            width={IMAGE_ICON_SIZE}
          />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  band: {
    padding: spacing.xxxs,
  },
  prompt: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: spacing.xxxs,
  },
  row: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.xs,
    flexDirection: 'row',
    gap: spacing.xxs,
    justifyContent: 'space-between',
    padding: spacing.xxs,
  },
});
