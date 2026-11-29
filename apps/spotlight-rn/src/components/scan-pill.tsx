import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { GlassSurface, Text, frostStyle, isLiquidGlassAvailable, useSpotlightTheme, type FrostTone } from '@spotlight/design-system';

// Figma 6769:7848: a 44pt glass pill, 6 side padding around a 92pt-wide
// content row: a 36pt symbol slot holding the 20pt viewfinder, 2 to "SCAN"
// (SemiBold 15).
export const SCAN_PILL_HEIGHT = 44;
const CONTENT_WIDTH = 92;
const SYMBOL_SIZE = 36;
const GLYPH_SIZE = 20;

/** Viewfinder: four corner brackets (the tab bar's Scan glyph). */
export function ViewfinderGlyph({ color, size = GLYPH_SIZE }: { color: string; size?: number }) {
  return (
    <Svg fill="none" height={size} viewBox="0 0 20 20" width={size}>
      <Path
        d="M1 6.5V4a3 3 0 0 1 3-3h2.5M13.5 1H16a3 3 0 0 1 3 3v2.5M19 13.5V16a3 3 0 0 1-3 3h-2.5M6.5 19H4a3 3 0 0 1-3-3v-2.5"
        stroke={color}
        strokeLinecap="round"
        strokeWidth={1.4}
      />
    </Svg>
  );
}

/**
 * The top-left "SCAN" pill on Search and Watchlist (Figma 6769:10710): opens
 * the scanner tab.
 */
export function ScanPill({
  frostTone = 'white',
  style,
  testID = 'scan-pill',
}: {
  /** 'onLight' on a white header (Search, Watchlist). */
  frostTone?: FrostTone;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const theme = useSpotlightTheme();
  const router = useRouter();
  const hasGlass = isLiquidGlassAvailable();
  const frost = frostStyle(theme, frostTone);

  const open = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    router.navigate('/scan' as never);
  }, [router]);

  return (
    <Pressable
      accessibilityLabel="Scan a card"
      accessibilityRole="button"
      hitSlop={8}
      onPress={open}
      style={({ pressed }) => [styles.pill, frost.shadow, { opacity: pressed ? 0.84 : 1 }, style]}
      testID={testID}
    >
      <GlassSurface
        fallbackColor={frost.fallback}
        glassColorScheme="light"
        glassEffectStyle="regular"
        glassTintColor={frost.tint}
        interactive
        style={[styles.glass, hasGlass ? null : { backgroundColor: frost.fallback }]}
      >
        <View style={styles.content}>
          <View style={styles.symbol}>
            <ViewfinderGlyph color={theme.colors.gray900} />
          </View>
          <Text style={[theme.typography.bodyStrong, styles.label, { color: theme.colors.gray900 }]}>SCAN</Text>
        </View>
      </GlassSurface>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  glass: {
    alignItems: 'center',
    borderCurve: 'continuous',
    borderRadius: SCAN_PILL_HEIGHT / 2,
    height: SCAN_PILL_HEIGHT,
    justifyContent: 'center',
    overflow: 'hidden',
    paddingHorizontal: 6,
  },
  content: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 2,
    width: CONTENT_WIDTH,
  },
  label: {
    fontSize: 15,
  },
  pill: {
    alignSelf: 'flex-start',
    borderCurve: 'continuous',
    borderRadius: SCAN_PILL_HEIGHT / 2,
    height: SCAN_PILL_HEIGHT,
  },
  symbol: {
    alignItems: 'center',
    height: SYMBOL_SIZE,
    justifyContent: 'center',
    width: SYMBOL_SIZE,
  },
});
