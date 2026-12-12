import { IconChevronLeft, IconX } from '@tabler/icons-react-native';
import { NavArrowLeft, Xmark } from 'iconoir-react-native';
import { Platform, type StyleProp, type ViewStyle } from 'react-native';

import {
  GlassNavBubble,
  type GlassNavBubbleSurface,
  glassNavBubbleGlyphSize,
  glassNavBubbleGlyphStrokeWidth,
  glassNavBubbleSizes,
  useSpotlightTheme,
} from '@spotlight/design-system';

/**
 * 44pt Liquid Glass circle, the iOS toolbar button (Figma 6711:5075), the same
 * `GlassNavBubble` medium every other top-bar control uses.
 *
 * NOTE: the scanner does NOT read this. It used to, and that coupling was a
 * hazard — `raw-scanner-capture-surface` derives the reticle's top edge from its
 * header height, so nudging a button's diameter for styling reasons silently
 * moved the scan window and changed the crop sent to matching. It now carries
 * its own frozen constant.
 */
export const chromeBackButtonSize = glassNavBubbleSizes.medium;

type ChromeBackButtonProps = {
  accessibilityLabel?: string;
  /** `back` = chevron (pushed screens), `close` = ✕ (modals and sheets). */
  glyph?: 'back' | 'close';
  /**
   * `frost` on every platform, for bars whose sibling bubbles are frost on iOS
   * too (Home's top bar, card detail, insights). Default: frost on Android
   * (onLight), plain glass on iOS.
   */
  material?: 'frost';
  /**
   * iOS glyph set. Android always draws the iconoir glyph (matching Home's Menu
   * bubble, owner 2026-12-02); iOS keeps what each screen had: tabler by default,
   * iconoir where the screen drew its own iconoir bubble before it adopted this.
   */
  iosGlyphs?: 'tabler' | 'iconoir';
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  /** `onDark` over camera / dark washes: white glyph, dark glass. */
  surface?: GlassNavBubbleSurface;
  testID?: string;
};

export function ChromeBackButton({
  accessibilityLabel,
  glyph = 'back',
  iosGlyphs = 'tabler',
  material,
  onPress,
  style,
  surface = 'onLight',
  testID,
}: ChromeBackButtonProps) {
  const theme = useSpotlightTheme();
  const iconoir = Platform.OS !== 'ios' || iosGlyphs === 'iconoir';
  return (
    <GlassNavBubble
      accessibilityLabel={accessibilityLabel ?? (glyph === 'close' ? 'Close' : 'Back')}
      // Android has no glass: the default falls back to a gray puck, while the
      // header's "+" and bell (frost) fall back to white. Match them there.
      material={material ?? (Platform.OS === 'android' && surface === 'onLight' ? 'frost' : undefined)}
      onPress={onPress}
      size="medium"
      style={style}
      surface={surface}
      testID={testID}
    >
      {iconoir ? (
        // Android: same family, size, stroke and ink as Home's Settings (Menu) bubble.
        glyph === 'close' ? (
          <Xmark color={iconColor(surface, theme)} height={glassNavBubbleGlyphSize} strokeWidth={glassNavBubbleGlyphStrokeWidth} width={glassNavBubbleGlyphSize} />
        ) : (
          <NavArrowLeft color={iconColor(surface, theme)} height={glassNavBubbleGlyphSize} strokeWidth={glassNavBubbleGlyphStrokeWidth} width={glassNavBubbleGlyphSize} />
        )
      ) : glyph === 'close' ? (
        <IconX color={surface === 'onDark' ? theme.colors.gray0 : theme.colors.textPrimary} size={glassNavBubbleGlyphSize} strokeWidth={glassNavBubbleGlyphStrokeWidth} />
      ) : (
        <IconChevronLeft color={surface === 'onDark' ? theme.colors.gray0 : theme.colors.textPrimary} size={glassNavBubbleGlyphSize} strokeWidth={glassNavBubbleGlyphStrokeWidth} />
      )}
    </GlassNavBubble>
  );
}

function iconColor(surface: GlassNavBubbleSurface, theme: ReturnType<typeof useSpotlightTheme>) {
  return surface === 'onDark' ? theme.colors.gray0 : theme.colors.gray900;
}
