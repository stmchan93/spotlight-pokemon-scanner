import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Text } from './scaled-text';
import { useSpotlightTheme } from '../theme';
import { spacing } from '../tokens';

/** Badge edge in pt: a 16pt circle that widens into a pill for two digits. */
export const countBadgeSize = 16;

type CountBadgeProps = {
  count: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * A small purple count pinned to a control's corner (Search's filter button
 * with filters on, Figma 6813:15745). Renders nothing at 0. The caller
 * positions it.
 */
export function CountBadge({ count, style, testID }: CountBadgeProps) {
  const theme = useSpotlightTheme();
  if (count <= 0) {
    return null;
  }
  return (
    <View
      pointerEvents="none"
      style={[
        styles.badge,
        { backgroundColor: theme.colors.purple500, borderCurve: 'continuous', borderRadius: theme.radii.pill },
        style,
      ]}
      testID={testID}
    >
      <Text allowFontScaling={false} style={[theme.typography.countBadge, { color: theme.colors.gray0 }]}>
        {count > 99 ? '99+' : String(count)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignItems: 'center',
    height: countBadgeSize,
    justifyContent: 'center',
    minWidth: countBadgeSize,
    paddingHorizontal: spacing.xxxs,
  },
});
