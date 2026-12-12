import { Pressable, StyleSheet, View } from 'react-native';

import { Text } from './scaled-text';
import { useSpotlightTheme } from '../theme';

const ACTION_HIT_SLOP = 8;

type SectionEyebrowHeaderProps = {
  title: string;
  /** e.g. "VIEW ALL". Rendered only with `onActionPress`. */
  actionLabel?: string;
  onActionPress?: () => void;
  testID?: string;
};

/**
 * Tracked Medium-13 gray-600 eyebrow ("UPCOMING", "PAST SHOWS") with an
 * optional Medium-12 action, bottom-aligned (Figma 7073:24909). Strings are
 * uppercased in JS (see the casing rule in the README).
 */
export function SectionEyebrowHeader({ title, actionLabel, onActionPress, testID }: SectionEyebrowHeaderProps) {
  const theme = useSpotlightTheme();
  return (
    <View style={styles.row} testID={testID}>
      <Text accessibilityRole="header" numberOfLines={1} style={[theme.typography.sectionEyebrow, styles.title]}>
        {title.toUpperCase()}
      </Text>
      {actionLabel && onActionPress ? (
        <Pressable
          accessibilityRole="button"
          hitSlop={ACTION_HIT_SLOP}
          onPress={onActionPress}
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
          testID={testID ? `${testID}-action` : undefined}
        >
          <Text style={[theme.typography.overlineMedium, { color: theme.colors.gray600 }]}>
            {actionLabel.toUpperCase()}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  title: {
    flexShrink: 1,
  },
});
