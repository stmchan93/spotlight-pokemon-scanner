import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { glassNavBubbleSizes } from './glass-nav-bubble';
import { Text } from './scaled-text';
import { useSpotlightTheme } from '../theme';
import { layout } from '../tokens';

const TITLE_SUBTITLE_GAP = 2;

type CenteredToolbarProps = {
  title: string;
  /** Second line under the title, e.g. "6 RESULTS". */
  subtitle?: string;
  /** Usually the app's 44pt glass back button. */
  leading?: ReactNode;
  /** Usually a 44pt `GlassNavBubble` (filter). */
  trailing?: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * Pushed-page toolbar: 44pt slots at both gutters and a centred SemiBold-15
 * title over a Regular-12 gray-500 subtitle (Figma 7073:25636, 7037:20029).
 * The slots are fixed width, so the title stays centred with either side empty.
 */
export function CenteredToolbar({ title, subtitle, leading, trailing, style, testID }: CenteredToolbarProps) {
  const theme = useSpotlightTheme();
  return (
    <View style={[styles.bar, style]} testID={testID}>
      <View style={styles.slot}>{leading}</View>
      <View style={styles.copy}>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={[theme.typography.bodyStrong, { color: theme.colors.gray900 }]}
          testID={testID ? `${testID}-title` : undefined}
        >
          {title.toUpperCase()}
        </Text>
        {subtitle ? (
          <Text
            numberOfLines={1}
            style={[theme.typography.overline, { color: theme.colors.gray500 }]}
            testID={testID ? `${testID}-subtitle` : undefined}
          >
            {subtitle.toUpperCase()}
          </Text>
        ) : null}
      </View>
      <View style={[styles.slot, styles.slotTrailing]}>{trailing}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    alignItems: 'center',
    flexDirection: 'row',
    minHeight: glassNavBubbleSizes.medium,
    paddingHorizontal: layout.pageGutter,
  },
  copy: {
    alignItems: 'center',
    flex: 1,
    gap: TITLE_SUBTITLE_GAP,
  },
  slot: {
    minWidth: glassNavBubbleSizes.medium,
  },
  slotTrailing: {
    alignItems: 'flex-end',
  },
});
