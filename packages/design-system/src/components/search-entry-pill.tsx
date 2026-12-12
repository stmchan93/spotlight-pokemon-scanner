import { Search } from 'iconoir-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { Text } from './scaled-text';
import { GlassSurface, isLiquidGlassAvailable } from './glass-surface';
import { SlidingText } from './sliding-text';
import { useRotatingPlaceholder } from './use-rotating-placeholder';
import { useSpotlightTheme } from '../theme';
import { gradients } from '../tokens';

type SearchEntryPillProps = {
  /** Placeholder-style copy, e.g. "Search Cards". */
  label: string;
  onPress?: () => void;
  /** Defaults to `label`. */
  accessibilityLabel?: string;
  /**
   * Example queries that take turns with `label` every few seconds (the AI
   * search pill). Static `label` under Reduce Motion. Pair with a fixed
   * `accessibilityLabel` so VoiceOver doesn't read the rotation.
   */
  hints?: readonly string[];
  /**
   * Optional badge at the leading edge (the app mark in the feed top bar). It
   * is an in-flow row item, so badge and label read as ONE left-aligned group
   * — Figma "Home" 3523:15499 starts the mark 8pt in from the pill's left edge
   * and the label 4pt after it, rather than centring the copy in the full pill.
   */
  leading?: ReactNode;
  /** Optional item pinned to the trailing edge (the AI flare on Home, Figma 7118:45358). */
  trailing?: ReactNode;
  /**
   * `solid` — the original `gray50` fill with the 1pt `searchBorder` stroke.
   * `glass` — the same Liquid Glass shell as the `GlassNavBubble`s beside it
   * (Figma 4134:49518): real glass on iOS 26; elsewhere the `glassFallback`
   * fill with the `glassPill` lift and NO stroke — the material's edge (or the
   * fallback's shadow) is what defines the shape, so a border would double it.
   * `ai` — the new Home search (Figma 6977:9951): white fill, a 1pt Ekalight
   * AI gradient border (`gradients.ekalightAi`), a 20pt search glyph and the
   * Light 13 `placeholder` label in `gray500`, 10pt insets with 8 between.
   * `leading` replaces the glyph when given.
   */
  variant?: 'solid' | 'glass' | 'ai';
  /**
   * Glass variant only: what the pill floats over. `onLight` (default) keeps
   * the auto scheme with a dark label; `onDark` pins the dark material with a
   * light label — for a bar resting on a scrimmed cover photo, where a dark
   * label vanishes. Mirrors `GlassNavBubbleSurface`.
   */
  surface?: 'onLight' | 'onDark';
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * Figma 4299:94902 — 44pt tall, level with the 44pt `GlassNavBubble`s
 * (`size="medium"`) either side of it in the profile top bar.
 */
const PILL_HEIGHT = 44;

/**
 * A tappable search ENTRY — a pill that looks like a search field but is a
 * button: pressing it opens a real search surface elsewhere. Use it in top bars
 * where search is a destination, not an inline filter (`SearchField` is the
 * primitive for actually typing into).
 *
 * ───────────────────────────────────────────────────────────────────────────
 * A 1pt `searchBorder` STROKE, NOT A SHADOW. Read this before "fixing" it back.
 * ───────────────────────────────────────────────────────────────────────────
 * This shipped as a 0.5pt `gray200` hairline — 1.23:1 against the white bar it
 * sits on, over a 1.07:1 fill. Nothing described the shape, and testers
 * reported search as "hard to find".
 *
 * The frame (3567:22980) draws the edge as a shadow, `0 8 40 rgba(0,0,0,.12)`,
 * with no stroke, and that was tried. It does not survive the platform: RN
 * collapses a shadow to `elevation` on Android, which derives a RECTANGULAR
 * outline, so a rounded pill came out looking boxed. Reported immediately.
 *
 * So the edge is a real stroke instead: `searchBorder` `#BEBEBE` at 1pt, which
 * is 1.86:1 — visible on both platforms and identical on both, which the
 * shadow could never be. It is the token the design system already keeps for
 * exactly this (`SearchField`'s `compact` variant uses it at the same width).
 *
 * The label is `searchPillLabel` (15 Regular; Figma Body 14, one size up for the
 * main search entry, owner 2026-12-07) in `gray600` for the same
 * reason: the frame specifies 14pt Regular `#717171`. The `label`/`gray500` it
 * drifted to measured 2.44:1, under WCAG AA. The design was already right.
 */
export function SearchEntryPill({
  label,
  onPress,
  accessibilityLabel,
  hints,
  leading,
  trailing,
  variant = 'solid',
  surface = 'onLight',
  style,
  testID,
}: SearchEntryPillProps) {
  const theme = useSpotlightTheme();
  const glass = variant === 'glass';
  const ai = variant === 'ai';
  const onDark = glass && surface === 'onDark';
  const hasGlass = glass && isLiquidGlassAvailable();
  // The gradient ring is an SVG stroke, so it needs the pill's measured width.
  const [width, setWidth] = useState(0);
  const shownLabel = useRotatingPlaceholder(label, hints, true) ?? label;
  const onLayout = ai ? (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width) : undefined;

  const shell = ai
    ? { backgroundColor: theme.colors.gray0 }
    : glass
    ? hasGlass
      ? null
      : onDark
        ? { backgroundColor: 'rgba(255, 255, 255, 0.10)' }
        : [theme.shadows.glassPill, { backgroundColor: theme.colors.glassFallback }]
    : {
        backgroundColor: theme.colors.gray50,
        borderColor: theme.colors.searchBorder,
        borderWidth: 1,
      };

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="button"
      onLayout={onLayout}
      onPress={onPress}
      style={({ pressed }) => [
        styles.pill,
        ai ? styles.aiPill : null,
        { borderCurve: 'continuous', borderRadius: theme.radii.pill },
        shell,
        { opacity: pressed ? 0.84 : 1 },
        style,
      ]}
      testID={testID}
    >
      {glass ? (
        <GlassSurface
          fallbackColor={onDark ? 'rgba(255, 255, 255, 0.10)' : theme.colors.glassFallback}
          glassColorScheme={onDark ? 'dark' : 'auto'}
          glassEffectStyle={onDark ? 'clear' : 'regular'}
          pointerEvents="none"
          style={[styles.glass, { borderCurve: 'continuous', borderRadius: theme.radii.pill }]}
        />
      ) : null}
      {ai && width > 0 ? <GradientRing height={PILL_HEIGHT} testID={testID ? `${testID}-ai-ring` : undefined} width={width} /> : null}
      {ai && !leading ? (
        <View style={styles.leading}>
          <Search color={theme.colors.gray500} height={AI_GLYPH_SIZE} strokeWidth={AI_GLYPH_STROKE} width={AI_GLYPH_SIZE} />
        </View>
      ) : null}
      {leading ? <View style={styles.leading}>{leading}</View> : null}
      {hints && hints.length > 0 ? (
        // Rotating hints slide down into place instead of swapping (owner, 12/6).
        <SlidingText
          style={[styles.label, styles.labelFill]}
          testID={testID ? `${testID}-label` : undefined}
          text={shownLabel}
          textStyle={[
            ai ? theme.typography.searchPlaceholder : theme.typography.searchPillLabel,
            { color: ai ? theme.colors.gray500 : onDark ? theme.colors.gray200 : theme.colors.gray600 },
          ]}
        />
      ) : (
        <Text
          numberOfLines={1}
          style={[
            ai ? theme.typography.searchPlaceholder : theme.typography.searchPillLabel,
            styles.label,
            trailing ? styles.labelFill : null,
            { color: ai ? theme.colors.gray500 : onDark ? theme.colors.gray200 : theme.colors.gray600 },
          ]}
        >
          {shownLabel}
        </Text>
      )}
      {trailing ? <View style={styles.leading}>{trailing}</View> : null}
    </Pressable>
  );
}

// Figma 6977:9953: a 20pt glyph stroked 1.875 on its 20 grid = 2.25 on iconoir's 24.
const AI_GLYPH_SIZE = 20;
const AI_GLYPH_STROKE = 2.25;
const AI_RING_STROKE = 1;

/** The 1pt Ekalight AI gradient border, left (yellow) to right (purple). */
function GradientRing({ height, testID, width }: { height: number; testID?: string; width: number }) {
  return (
    <Svg height={height} pointerEvents="none" style={StyleSheet.absoluteFill} testID={testID} width={width}>
      <Defs>
        <LinearGradient id="searchEntryPillAiRing" x1="0" x2="1" y1="0" y2="0.18">
          {gradients.ekalightAi.map((stop) => (
            <Stop key={stop.offset} offset={stop.offset} stopColor={stop.color} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect
        fill="none"
        height={height - AI_RING_STROKE}
        rx={(height - AI_RING_STROKE) / 2}
        stroke="url(#searchEntryPillAiRing)"
        strokeWidth={AI_RING_STROKE}
        width={width - AI_RING_STROKE}
        x={AI_RING_STROKE / 2}
        y={AI_RING_STROKE / 2}
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  aiPill: {
    gap: 8,
    overflow: 'hidden',
    paddingHorizontal: 10,
  },
  glass: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  // Shrinks rather than pushing the badge off the leading edge when the pill is
  // narrow; `numberOfLines={1}` then truncates the copy.
  label: {
    flexShrink: 1,
  },
  // With a trailing item the label takes the slack so the item sits on the edge.
  labelFill: {
    flex: 1,
  },
  leading: {
    justifyContent: 'center',
  },
  pill: {
    alignItems: 'center',
    flexDirection: 'row',
    // Badge and label are ONE group starting at the leading edge: 8pt inset,
    // 4pt between them (Figma "Home" 3523:15499). It read as centred copy with
    // a badge floating beside it before, which is not what the frame draws.
    gap: 4,
    height: PILL_HEIGHT,
    paddingHorizontal: 8,
  },
});
