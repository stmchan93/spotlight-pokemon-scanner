import { Camera, MediaImage, Xmark } from 'iconoir-react-native';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';

import { Text, radii, spacing, useSpotlightTheme } from '@spotlight/design-system';

import type { AssistantPhotoSource } from '@/features/assistant/assistant-photo-scan';

const MENU_GLYPH_SIZE = 20;
const MENU_GLYPH_STROKE = 1.8;
const REMOVE_GLYPH_SIZE = 12;
const REMOVE_SIZE = 22;
// A square thumbnail, as ChatGPT / Claude draw an attached image.
const CHIP_THUMB_SIZE = 64;
const BUBBLE_THUMB_WIDTH = 96;
const BUBBLE_THUMB_HEIGHT = Math.round((BUBBLE_THUMB_WIDTH * 7) / 5);
const PRESSED_OPACITY = 0.7;

/** The "+" menu: Take photo / Choose photo, drawn inline above the field. */
export function AssistantPhotoMenu({ onSelect }: { onSelect: (source: AssistantPhotoSource) => void }) {
  const theme = useSpotlightTheme();
  const rows: { source: AssistantPhotoSource; label: string; Icon: typeof Camera }[] = [
    { source: 'camera', label: 'Take photo', Icon: Camera },
    { source: 'library', label: 'Choose photo', Icon: MediaImage },
  ];
  return (
    <View
      style={[styles.menu, { backgroundColor: theme.colors.gray50 }]}
      testID="assistant-photo-menu"
    >
      {rows.map(({ source, label, Icon }) => (
        <Pressable
          accessibilityRole="button"
          key={source}
          onPress={() => onSelect(source)}
          style={({ pressed }) => [styles.menuRow, { opacity: pressed ? PRESSED_OPACITY : 1 }]}
          testID={`assistant-photo-menu-${source}`}
        >
          <Icon
            color={theme.colors.gray900}
            height={MENU_GLYPH_SIZE}
            strokeWidth={MENU_GLYPH_STROKE}
            width={MENU_GLYPH_SIZE}
          />
          <Text style={[theme.typography.control, { color: theme.colors.gray900 }]}>
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

export type AssistantPhotoChipState = {
  status: 'identifying' | 'failed' | 'ready';
  photoUri: string;
};

/**
 * The attached photo above the field, like ChatGPT / Claude: just the
 * thumbnail with an X on its corner. A spinner covers it while the cards are
 * being found; the chat names them after send. Only a failure adds a line.
 */
export function AssistantPhotoChip({
  state,
  onRemove,
  onRetry,
}: {
  state: AssistantPhotoChipState;
  onRemove: () => void;
  onRetry: () => void;
}) {
  const theme = useSpotlightTheme();
  return (
    <View style={styles.chip} testID="assistant-photo-chip">
      <View style={styles.chipThumbSlot}>
        <View
          style={[styles.chipThumbFrame, { backgroundColor: theme.colors.gray100 }]}
          testID={state.status === 'ready' ? 'assistant-photo-ready' : undefined}
        >
          <Image
            accessibilityIgnoresInvertColors
            accessibilityLabel="Attached photo"
            source={{ uri: state.photoUri }}
            style={styles.chipThumb}
            testID="assistant-photo-chip-thumb"
          />
          {state.status === 'identifying' ? (
            <View style={styles.chipThumbCover} testID="assistant-photo-identifying">
              <View style={[styles.chipThumbWash, { backgroundColor: theme.colors.gray0 }]} />
              <ActivityIndicator color={theme.colors.gray900} size="small" />
            </View>
          ) : null}
        </View>
        <Pressable
          accessibilityLabel="Remove photo"
          accessibilityRole="button"
          hitSlop={spacing.xxs}
          onPress={onRemove}
          style={({ pressed }) => [
            styles.remove,
            { backgroundColor: theme.colors.gray900, borderColor: theme.colors.gray0, opacity: pressed ? PRESSED_OPACITY : 1 },
          ]}
          testID="assistant-photo-remove"
        >
          <Xmark color={theme.colors.gray0} height={REMOVE_GLYPH_SIZE} strokeWidth={2.4} width={REMOVE_GLYPH_SIZE} />
        </Pressable>
      </View>
      {state.status === 'failed' ? (
        <View style={styles.chipBody}>
          <Text style={[theme.typography.caption, { color: theme.colors.gray900 }]} testID="assistant-photo-failed">
            {"Couldn't find a card in this photo."}
          </Text>
          <Pressable accessibilityRole="button" hitSlop={spacing.xxs} onPress={onRetry} testID="assistant-photo-retry">
            <Text style={[theme.typography.caption, styles.link, { color: theme.colors.gray900 }]}>Try again</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/** The photo above the user's bubble: just the image, as sent. */
export function AssistantPhotoBubbleThumb({ photoUri }: { photoUri: string }) {
  return (
    <View style={styles.bubbleColumn} testID="assistant-photo-bubble">
      <View style={styles.bubbleThumbFrame}>
        <Image accessibilityIgnoresInvertColors accessibilityLabel="Attached photo" source={{ uri: photoUri }} style={styles.bubbleThumb} />
      </View>
    </View>
  );
}

/**
 * A photo sent in an earlier session: the image never leaves the phone (only
 * its cards reach the assistant) and the local copy is gone, so a neutral
 * stand-in keeps the turn from looking text-only.
 */
export function AssistantPhotoBubblePlaceholder() {
  const theme = useSpotlightTheme();
  return (
    <View style={styles.bubbleColumn} testID="assistant-photo-bubble-placeholder">
      <View
        accessibilityLabel="Photo"
        accessible
        style={[styles.bubbleThumbFrame, styles.placeholder, { backgroundColor: theme.colors.gray100 }]}
      >
        <MediaImage
          color={theme.colors.gray600}
          height={MENU_GLYPH_SIZE}
          strokeWidth={MENU_GLYPH_STROKE}
          width={MENU_GLYPH_SIZE}
        />
        <Text style={[theme.typography.caption, { color: theme.colors.gray600 }]}>Photo</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  menu: {
    alignSelf: 'flex-start',
    borderCurve: 'continuous',
    borderRadius: radii.lg,
    marginBottom: spacing.xxs,
    paddingVertical: spacing.xxxs,
  },
  menuRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  chip: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: spacing.xs,
    paddingBottom: spacing.xxs,
    // Room for the X that overhangs the thumbnail's corner.
    paddingTop: REMOVE_SIZE / 2,
  },
  chipThumbSlot: {
    height: CHIP_THUMB_SIZE,
    width: CHIP_THUMB_SIZE,
  },
  chipThumbFrame: {
    borderCurve: 'continuous',
    borderRadius: radii.md,
    height: CHIP_THUMB_SIZE,
    overflow: 'hidden',
    width: CHIP_THUMB_SIZE,
  },
  chipThumb: {
    height: '100%',
    width: '100%',
  },
  chipThumbCover: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Washes the photo out under the spinner, which stays fully dark.
  chipThumbWash: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.6,
  },
  chipBody: {
    flex: 1,
    gap: 2,
  },
  link: {
    textDecorationLine: 'underline',
  },
  remove: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: radii.pill,
    borderWidth: 2,
    height: REMOVE_SIZE,
    justifyContent: 'center',
    position: 'absolute',
    right: -REMOVE_SIZE / 3,
    top: -REMOVE_SIZE / 3,
    width: REMOVE_SIZE,
  },
  bubbleColumn: {
    alignItems: 'flex-end',
  },
  bubbleThumbFrame: {
    borderCurve: 'continuous',
    borderRadius: radii.md,
    height: BUBBLE_THUMB_HEIGHT,
    overflow: 'hidden',
    width: BUBBLE_THUMB_WIDTH,
  },
  bubbleThumb: {
    height: '100%',
    width: '100%',
  },
  placeholder: {
    alignItems: 'center',
    gap: spacing.xxxs,
    justifyContent: 'center',
  },
});
