import { StyleSheet } from 'react-native';
import { Plus } from 'iconoir-react-native';

import {
  GlassNavBubble,
  glassNavBubbleGlyphSize,
  glassNavBubbleGlyphStrokeWidth,
  layout,
  useSpotlightTheme,
} from '@spotlight/design-system';

import { useFloatingAffordanceBottom } from '@/lib/tab-bar-insets';

/**
 * Home → Social's floating "+" (plan 2026-12-02): bottom-right, one gap above
 * the tab bar, the same frosted bubble the old Social header's "+" used.
 */
export function ComposePostFab({ onPress, testID = 'compose-post-fab' }: { onPress: () => void; testID?: string }) {
  const theme = useSpotlightTheme();
  const bottom = useFloatingAffordanceBottom();
  return (
    <GlassNavBubble
      accessibilityLabel="Create a post"
      material="frost"
      onPress={onPress}
      size="medium"
      style={[styles.fab, { bottom }]}
      surface="onLight"
      testID={testID}
    >
      <Plus
        color={theme.colors.gray900}
        height={glassNavBubbleGlyphSize}
        strokeWidth={glassNavBubbleGlyphStrokeWidth}
        width={glassNavBubbleGlyphSize}
      />
    </GlassNavBubble>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: layout.pageGutter,
  },
});
